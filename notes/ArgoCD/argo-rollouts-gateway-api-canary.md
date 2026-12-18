---
title: Argo Rollouts + Gateway API — HTTPRoute 가중치로 하는 카나리 배포
date: 2026-12-18
category: ArgoCD
tags: [ArgoRollouts, Canary, GatewayAPI, EnvoyGateway, AnalysisTemplate]
summary: Rollouts controller가 Gateway API plugin으로 HTTPRoute 가중치를 바꾸고 Envoy가 실제로 나누는 구조, step별 Pod·가중치 변화, 헤더 라우팅, pod-template-hash로 canary만 보는 AnalysisTemplate, ArgoCD와 가중치 싸움을 막는 설정까지
---

## TL;DR
- Argo Rollouts controller는 **HTTPRoute의 weight 숫자만 바꾸는 control plane**이다. 실제 분배는 Envoy가 한다. stable을 100% 유지한 채 canary를 얹기 때문에 **abort는 가중치를 0으로 돌리는 것이라 수 초 만에 끝난다.**
- canary만의 성공률은 Envoy 메트릭보다 **앱 메트릭을 `rollouts-pod-template-hash` 라벨로 나눠서** 보는 게 구현체와 무관하게 확실하다.
- ArgoCD와 같이 쓰면 Git의 weight(100/0)와 plugin이 바꾼 weight가 싸운다. **`ignoreDifferences` + `RespectIgnoreDifferences=true`가 필수**다.

## Deployment만으로 부족한 이유

Deployment `RollingUpdate`가 조절하는 건 `maxSurge`/`maxUnavailable`, 즉 Pod 교체 속도뿐이다.

| 원하는 것 | Deployment | Argo Rollouts |
| --- | --- | --- |
| 트래픽 10%만 새 버전 | 불가 (Pod 비율 = 트래픽 비율) | HTTPRoute 가중치로 Pod 수와 무관하게 정확히 10% |
| 중간에 멈추고 관찰 | 불가 | `pause` step |
| 메트릭 기반 자동 판단 | 불가 | AnalysisRun이 Prometheus 조회 → 진행 또는 abort |
| 즉시 원복 | `rollout undo` = 다시 롤링 (수 분) | abort = 가중치 0 (수 초), stable Pod는 계속 떠 있음 |
| QA만 새 버전 | 불가 | `setHeaderRoute` |

## 큰 그림: Gateway API · Envoy Gateway · ArgoCD가 만나는 곳

```text
Git: image tag v2
  │ ArgoCD sync
  ▼
Rollout(spec.template 변경)
  │ Argo Rollouts controller
  ├─ ① canary ReplicaSet(v2) 생성, Pod Ready 대기
  ├─ ② canary Service selector → v2 hash
  ├─ ③ setWeight 10 → Gateway API plugin이 HTTPRoute 패치 (stable 90 / canary 10)
  │        └─ Envoy Gateway: watch → 번역 → xDS RDS push → Envoy가 90:10 분배
  ├─ ④ AnalysisRun: Prometheus 조회
  │        ├─ 통과 → 다음 step
  │        └─ 실패 → abort (canary weight 0, v2 축소, Degraded)
  └─ ⑤ promote: stable Service → v2, weight 100/0, v1 RS는 30초 뒤 축소
```

control plane이 두 겹이다.
- **Rollouts controller가 죽으면**: 트래픽은 그 순간의 가중치로 계속 흐르고, 진행만 멈춘다.
- **envoy-gateway가 죽으면**: HTTPRoute는 바뀌는데 Envoy에 반영이 안 된다. Rollouts는 다음 step으로 갔다고 생각하지만 실제 비율은 그대로다.

## 구성 요소

| 리소스 | 역할 |
| --- | --- |
| Rollout | Deployment 대체. `spec.template`은 동일, `strategy`만 다르다. ReplicaSet을 Rollouts controller가 직접 관리 |
| stable / canary Service | 같은 selector로 만들면 controller가 각각에 `rollouts-pod-template-hash`를 주입해 stable RS와 canary RS를 따로 가리키게 한다 |
| HTTPRoute | 한 rule의 `backendRefs`에 stable과 canary Service를 둘 다 넣어 둔다. plugin이 weight를 바꾼다 |
| Traffic router plugin | `argoproj-labs/gatewayAPI`. controller가 별도 프로세스로 띄워 RPC로 호출 |
| AnalysisTemplate / AnalysisRun | 판단 기준(쿼리, 성공 조건)과 실행 기록 |

**traffic routing 유무의 차이**
- 없으면 `setWeight`를 Pod 비율로 흉내 낸다. replicas 5에서 10%는 만들 수 없고 1개(20%)가 된다.
- 있으면 가중치는 HTTPRoute가 정확히 맞추고, canary Pod 수는 `ceil(replicas × weight%)`로 따로 계산한다. **stable은 끝까지 100% 유지**되므로 롤아웃 중 리소스가 더 필요하다.

## step별 상태 (replicas 5, steps 10 → 30 → 60 → pause)

| step | HTTPRoute (stable / canary) | canary Pod | stable Pod |
| --- | --- | --- | --- |
| 평상시 | 100 / 0 | 0 | 5 (v1) |
| `setWeight: 10` | 90 / 10 | 1 | 5 |
| `setWeight: 30` | 70 / 30 | 2 (ceil 1.5) | 5 |
| `setWeight: 60` | 40 / 60 | 3 | 5 |
| `pause: {}` | 사람이 promote할 때까지 대기 | | |
| promote | stable Service → v2, 100 / 0 | 0 | 5 (v2), v1 RS는 30초 뒤 0 |

- **Pod 먼저, 트래픽 나중**: canary Pod가 Ready가 된 뒤 가중치를 올린다(make-before-break).
- promote 후 v1을 30초 뒤에 줄이는 `scaleDownDelaySeconds`(기본 30)는 **stable Service selector 변경 → EndpointSlice → envoy-gateway → EDS push** 전파 시간을 버는 값이다. 바로 죽이면 Envoy가 아직 v1 IP로 보내 503이 난다.

## 헤더 라우팅: 사용자보다 QA가 먼저

`setHeaderRoute`를 쓰면 plugin이 HTTPRoute에 헤더 매칭 rule을 **추가**하고 롤아웃이 끝나면 제거한다. 헤더 매칭이 있는 rule은 Gateway API 구체성 규칙상 일반 rule보다 우선한다. 사용자 트래픽 0% 상태에서 `x-canary: true`만 v2로 보낼 수 있다.

**주의: 앞에 `setCanaryScale`이 필요하다.** traffic routing을 쓰면 canary Pod 수가 `ceil(replicas × weight%)`라서 weight 0이면 canary Pod도 0개다. `setHeaderRoute`를 첫 step에 두면 헤더 요청이 endpoint 없는 canary Service로 가서 503이 난다. `setCanaryScale: { replicas: 1 }`로 트래픽 없이 Pod를 먼저 띄우고, 사용자 트래픽을 넣을 때 `setCanaryScale: { matchTrafficWeight: true }`로 풀어준다.

> ⚠️ 확인 필요: 헤더 라우팅을 쓰면 plugin이 관리 rule 정보를 ConfigMap에 저장하므로 ConfigMap 권한이 추가로 필요한 것으로 알고 있다. `httpRoutes`, `useHeaderRoutes` 필드명도 plugin 버전 README로 확인한다.

## AnalysisTemplate: canary만 골라서 보기

- stable과 canary가 같은 HTTPRoute rule에 있어서, 구현에 따라 Envoy cluster 메트릭에서 둘이 분리되지 않을 수 있다.
- 앱 메트릭(Spring Boot라면 Micrometer `http_server_requests_seconds_count`)을 Pod 라벨 `rollouts-pod-template-hash`로 나누면 구현체와 무관하게 canary만 볼 수 있다. ServiceMonitor/PodMonitor `podTargetLabels`에 이 라벨을 추가해 Prometheus로 가져온다(라벨명은 `rollouts_pod_template_hash`로 바뀜).
- Rollout에서 `valueFrom.podTemplateHashValue: Latest`로 canary hash를 args로 넘긴다.
- **background analysis**는 지정한 step부터 끝까지 계속 감시하고, 실패하면 abort한다. abort하면 canary weight 0 → canary RS 축소 → Rollout `Degraded`.

## ArgoCD와 함께 쓸 때

**① 가중치 싸움**: Git의 `weight: 100/0`을 plugin이 `90/10`으로 바꾸면 ArgoCD는 OutOfSync로 본다. `selfHeal: true`면 되돌리고, Rollouts가 다시 바꾸면서 트래픽이 출렁인다.
- `ignoreDifferences`는 diff 표시만 숨긴다. sync 때 실제로 덮어쓰지 않게 하는 건 `RespectIgnoreDifferences=true`다. 둘 다 필요하다.
- 헤더 라우팅을 쓰면 rule 자체가 추가되므로 weight만 무시해서는 부족하다.
- Service selector에 주입되는 hash는 Git에 없는 필드의 **추가**라 보통 diff가 안 잡히고, weight는 Git에 있는 값의 **변경**이라 diff가 된다.

**② 화면**: ArgoCD는 Rollout health를 기본으로 안다. `pause` 중이면 **Suspended**, abort면 **Degraded**. Rollout 리소스 메뉴에 Resume / Promote-Full / Abort / Retry 액션이 있다.

**③ Deployment → Rollout 전환**
- HPA `scaleTargetRef`를 Rollout으로 바꾼다. 그대로 두면 오토스케일이 조용히 멈춘다.
- `workloadRef`로 기존 Deployment의 template을 참조하는 Rollout을 만들 수 있다. `scaleDown: progressively`면 Rollout이 올라오는 만큼 Deployment를 줄인다.

## Blue/Green은 plugin 없이

`blueGreen` 전략은 `activeService`/`previewService`의 selector만 바꾼다. HTTPRoute는 active Service를 가리키고, `preview.api.example.com` 같은 별도 hostname의 HTTPRoute를 preview Service에 연결한다. 가중치가 없으니 ArgoCD diff 문제도 없다.

## 실습 / 예시

### plugin 등록

```yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: argo-rollouts-config
  namespace: argo-rollouts
data:
  trafficRouterPlugins: |-
    - name: "argoproj-labs/gatewayAPI"
      location: "https://github.com/argoproj-labs/rollouts-plugin-trafficrouter-gatewayapi/releases/download/<버전>/gatewayapi-plugin-linux-amd64"
```

### 최소 권한 RBAC (README 예시의 `*/*/*` 대신)

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: argo-rollouts-gatewayapi
rules:
- apiGroups: ["gateway.networking.k8s.io"]
  resources: ["httproutes", "grpcroutes"]
  verbs: ["get", "list", "watch", "update", "patch"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: argo-rollouts-gatewayapi
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: argo-rollouts-gatewayapi
subjects:
- kind: ServiceAccount
  name: argo-rollouts
  namespace: argo-rollouts
```

### Service 2개 + HTTPRoute

```yaml
apiVersion: v1
kind: Service
metadata: { name: my-api-stable, namespace: team-a }
spec:
  selector: { app: my-api }        # hash는 controller가 주입
  ports: [{ port: 8080, targetPort: 8080 }]
---
apiVersion: v1
kind: Service
metadata: { name: my-api-canary, namespace: team-a }
spec:
  selector: { app: my-api }
  ports: [{ port: 8080, targetPort: 8080 }]
---
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata: { name: my-api, namespace: team-a }
spec:
  parentRefs:
  - { name: public, namespace: infra, sectionName: https }
  hostnames: ["api.example.com"]
  rules:
  - backendRefs:
    - name: my-api-stable
      port: 8080
      weight: 100                  # 생략하면 기본값 1/1 = 50:50
    - name: my-api-canary
      port: 8080
      weight: 0
```

### Rollout: 가중치 step + background analysis

```yaml
apiVersion: argoproj.io/v1alpha1
kind: Rollout
metadata: { name: my-api, namespace: team-a }
spec:
  replicas: 5
  selector:
    matchLabels: { app: my-api }
  template:
    metadata:
      labels: { app: my-api }
    spec:
      containers:
      - name: app
        image: example.com/my-api:v2
        ports: [{ containerPort: 8080 }]
  strategy:
    canary:
      stableService: my-api-stable
      canaryService: my-api-canary
      trafficRouting:
        plugins:
          argoproj-labs/gatewayAPI:
            httpRoute: my-api
            namespace: team-a
      analysis:
        templates:
        - templateName: success-rate
        startingStep: 1            # 10% 들어간 뒤부터 감시
        args:
        - name: canary-hash
          valueFrom:
            podTemplateHashValue: Latest
      steps:
      - setWeight: 10
      - pause: { duration: 5m }
      - setWeight: 30
      - pause: { duration: 5m }
      - setWeight: 60
      - pause: {}                  # 사람이 promote
```

### 헤더 라우팅 step

```yaml
strategy:
  canary:
    trafficRouting:
      managedRoutes:
      - name: qa-header
      plugins:
        argoproj-labs/gatewayAPI:
          httpRoutes:
          - name: my-api
            useHeaderRoutes: true
          namespace: team-a
    steps:
    - setCanaryScale: { replicas: 1 }   # weight 0이라도 canary Pod 1개 (없으면 헤더 요청이 503)
    - setHeaderRoute:
        name: qa-header
        match:
        - headerName: x-canary
          headerValue: { exact: "true" }
    - pause: {}                    # QA 확인 후 promote
    - setWeight: 10
    - setCanaryScale: { matchTrafficWeight: true }   # 이후 Pod 수는 weight 비율대로
```

### AnalysisTemplate: canary 성공률

> 개념을 보여주는 최소 구성이다. `successCondition`만 있어서 트래픽이 적으면 `0/0 = NaN` → Failed → abort되고, canary가 전부 500이면 분자 시리즈가 사라지는 함정도 있다. 운영용 쿼리와 조건은 [AnalysisTemplate 심화 노트](#/note/ArgoCD-argo-rollouts-analysis-template)를 따른다.

```yaml
apiVersion: argoproj.io/v1alpha1
kind: AnalysisTemplate
metadata: { name: success-rate, namespace: team-a }
spec:
  args:
  - name: canary-hash
  metrics:
  - name: success-rate
    interval: 1m
    count: 5
    failureLimit: 1
    successCondition: result[0] >= 0.99
    provider:
      prometheus:
        address: http://prometheus.monitoring.svc:9090
        query: |
          sum(rate(http_server_requests_seconds_count{namespace="team-a",
                rollouts_pod_template_hash="{{args.canary-hash}}", status!~"5.."}[2m]))
          /
          sum(rate(http_server_requests_seconds_count{namespace="team-a",
                rollouts_pod_template_hash="{{args.canary-hash}}"}[2m]))
```

### ArgoCD Application: 가중치 싸움 방지

```yaml
spec:
  ignoreDifferences:
  - group: gateway.networking.k8s.io
    kind: HTTPRoute
    name: my-api
    namespace: team-a
    jqPathExpressions:
    - .spec.rules[].backendRefs[].weight
  syncPolicy:
    syncOptions:
    - RespectIgnoreDifferences=true
```

### HPA와 workloadRef

```yaml
# HPA는 Rollout을 가리켜야 한다
scaleTargetRef:
  apiVersion: argoproj.io/v1alpha1
  kind: Rollout
  name: my-api
---
# 기존 Deployment template을 그대로 쓰는 Rollout
apiVersion: argoproj.io/v1alpha1
kind: Rollout
metadata: { name: my-api, namespace: team-a }
spec:
  replicas: 5
  selector:
    matchLabels: { app: my-api }
  workloadRef:
    apiVersion: apps/v1
    kind: Deployment
    name: my-api
    scaleDown: progressively
  strategy:
    canary: {}                     # 위 Rollout의 canary 설정과 동일하게
```

### 명령어

```bash
kubectl argo rollouts get rollout my-api -n team-a --watch
kubectl argo rollouts promote my-api -n team-a          # pause: {} 다음 step으로
kubectl argo rollouts promote my-api -n team-a --full   # 남은 step 건너뛰고 100%
kubectl argo rollouts abort my-api -n team-a            # 즉시 원복
kubectl argo rollouts retry rollout my-api -n team-a    # abort 후 재시도

# 가중치를 세 층에서 확인: Rollouts 의도 → K8s 기록 → Envoy 실제
kubectl get httproute my-api -n team-a \
  -o jsonpath='{range .spec.rules[*].backendRefs[*]}{.name}={.weight}{"\n"}{end}'
egctl config envoy-proxy route -n envoy-gateway-system <envoy-pod>

kubectl get analysisrun -n team-a
kubectl describe analysisrun <name> -n team-a
```

## 실무 포인트

| 상황 | 무슨 일이 생기나 | 대응 |
| --- | --- | --- |
| ArgoCD selfHeal과 가중치 싸움 | 트래픽 출렁임 | `ignoreDifferences` + `RespectIgnoreDifferences=true` |
| envoy-gateway 장애 중 롤아웃 | HTTPRoute 패치만 성공하고 Envoy 비율은 그대로 → analysis가 엉뚱하게 판단 | envoy-gateway HA, analysis에 최소 요청 수 조건 |
| 트래픽이 적은 서비스 | 10% 단계 결과가 NaN이거나 노이즈 | 최소 요청 수 조건, 첫 step 비율 상향 |
| plugin 다운로드 실패 | controller가 안 떠서 모든 Rollout 진행 중단 | 바이너리를 이미지에 넣고 `file://` 사용 |
| 리소스 | stable 100% + canary 동시 실행 | 노드 여유 확보. `dynamicStableScale: true`는 리소스를 아끼지만 abort 때 stable을 다시 늘려야 해 원복이 느려짐 |
| v1·v2 동시 서빙 | DB 스키마가 v2 전용이면 v1이 깨짐 | DB 마이그레이션은 expand → contract 2단계 |
| 요청마다 버전이 바뀜 | 같은 사용자가 v1과 v2를 오감 | API 하위 호환 유지, 필요하면 헤더·쿠키 기반 라우팅 |

- controller Pod가 plugin을 내려받으려면 github.com egress가 필요하다. ConfigMap은 시작할 때만 읽으니 plugin을 바꾸면 controller를 재시작한다.
- 가중치가 이상하면 **`get rollout` → `get httproute` → `egctl`** 세 층을 비교해 어느 control plane에서 막혔는지 찾는다.

> ⚠️ 확인 필요: 프록시에 가중치가 실제로 반영됐는지 확인하는 weight verification은 AWS ALB 연동에만 있는 것으로 알고 있다. Gateway API plugin은 HTTPRoute 패치까지만 책임진다고 보고 반영 지연은 `pause` 시간으로 흡수한다.

## 대화에서 나온 질문

**Q. Argo Rollouts로 Gateway API(HTTPRoute) 가중치 카나리를 자동화하려면 어떻게 구성하나?**
A. controller에 `argoproj-labs/gatewayAPI` plugin을 등록하고 HTTPRoute 패치 권한을 준다. stable/canary Service 두 개를 같은 selector로 만들고, HTTPRoute 한 rule에 둘 다 `backendRefs`로 넣는다(100/0). Rollout의 `trafficRouting.plugins`에 그 HTTPRoute를 지정하고 `setWeight`/`pause` step과 AnalysisTemplate을 붙인다. controller는 weight만 바꾸고 실제 분배는 Envoy가 한다. ArgoCD로 배포한다면 HTTPRoute weight에 `ignoreDifferences`와 `RespectIgnoreDifferences=true`를 반드시 건다.

## 다음에 공부할 것

- [ ] AnalysisTemplate 심화: 여러 메트릭 조합, Job provider로 smoke test, 최소 요청 수 조건
- [ ] Argo Rollouts notifications로 abort·promote를 Slack에 알리기
- [ ] Envoy Gateway 정책 CRD 4종 딥다이브
- [ ] `workloadRef`로 기존 Deployment 하나를 Rollout으로 전환해 보기
