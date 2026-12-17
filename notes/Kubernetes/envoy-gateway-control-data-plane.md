---
title: Envoy Gateway 해부 — Control Plane과 Data Plane, 그리고 xDS
date: 2026-12-18
category: Kubernetes
tags: [EnvoyGateway, Envoy, xDS, GatewayAPI, ControlPlane]
summary: envoy-gateway가 Gateway API 리소스를 IR을 거쳐 xDS로 번역해 Envoy에 push하는 5단계 파이프라인, Envoy Pod 내부와 요청 경로, EDS로 Pod IP에 직접 붙는 이유, control plane 장애 시 무엇이 멈추는지 정리
---

## TL;DR
- **Control plane**(`envoy-gateway`)은 패킷을 만지지 않는다. K8s 리소스를 watch → IR로 번역 → Envoy Deployment·Service를 만들고 → xDS(:18000, Delta ADS, mTLS)로 설정을 push한다.
- **Data plane**(Envoy Pod)은 bootstrap에 xDS 서버 주소만 들고 시작해 Listener/Route/Cluster/Endpoint/Secret을 전부 xDS로 받는다. 백엔드는 ClusterIP가 아니라 **EDS로 받은 Pod IP로 직접** 요청 단위 L7 분산한다.
- control plane이 죽어도 기존 트래픽은 돈다(static stability). 하지만 **Pod 변화(EDS)와 scale-out에 대응하지 못하므로** control plane HA, 앱 Pod `preStop`, Envoy concurrency가 운영 기본기다.

## 전체 구조

```text
 kubectl apply (Gateway, HTTPRoute, Policy…)
        │
        ▼
 ┌───────────── kube-apiserver ─────────────┐
 └───────▲──────────────────────────┬───────┘
  status │                          │ watch
         │   ┌──────────────────────▼──────────────────────────┐
         │   │  envoy-gateway  (CONTROL PLANE)                  │
         └───┤  ① Provider ─▶ ② Gateway API Translator ──┐      │
             │      (watch)        (검증·병합 → IR)        │      │
             │                         ├─ Infra IR ─▶ ③ Infra Manager ──▶ Envoy Deployment/Service 생성
             │                         └─ xDS IR  ─▶ ④ xDS Translator     │
             │                                          ▼                 │
             │                                   ⑤ xDS Server :18000      │
             └──────────────────────────────────────────┬─────────────────┘
                                                        │ gRPC (Delta ADS, mTLS)
                       ┌────────────────────────────────┼──────────────┐
                       ▼                                ▼              ▼
               ┌──────────────┐                 ┌──────────────┐  (Gateway마다
               │ envoy        │   DATA PLANE    │ envoy        │   별도 fleet)
               │ shutdown-mgr │                 │ shutdown-mgr │
               └──────┬───────┘                 └──────┬───────┘
     NLB ─▶ Service ─▶┘                                │
                      └──────────▶ 백엔드 Pod IP로 직접 ◀┘
```

AWS로 비유하면 control plane은 ELB API(생성·수정), data plane은 실제 LB 노드다. control plane이 장애여도 data plane은 마지막 설정으로 계속 동작한다(static stability).

## Control plane: 5단계 파이프라인

컴포넌트들은 `envoy-gateway` 프로세스 안에서 in-memory 메시지 버스로 연결된다. 앞 단계 결과가 바뀌면 다음 단계가 다시 계산한다.

| 단계 | 하는 일 |
| --- | --- |
| ① Provider | 자기 `controllerName`의 GatewayClass와 Gateway, Route, ReferenceGrant, EG 정책 CRD, EnvoyProxy, 그리고 **Service·EndpointSlice·Secret·Namespace**를 watch |
| ② Gateway API Translator | `allowedRoutes`, hostname 교집합, ReferenceGrant 검증 → Route·Policy를 Gateway 단위로 병합 → **Infra IR**과 **xDS IR** 생성. Route/Gateway **status를 쓰는 곳** |
| ③ Infra Manager | Infra IR → Gateway마다 ServiceAccount, **Deployment**(또는 DaemonSet), **Service**(`LoadBalancer`), 설정 시 HPA·PDB 생성 |
| ④ xDS Translator | xDS IR → Envoy의 Listener, Route, Cluster, Endpoint, Secret. 정책은 HTTP filter나 cluster 설정으로 녹아든다 |
| ⑤ xDS Server | `envoy-gateway` Service :18000에서 gRPC 서빙, mTLS(설치 시 `certgen` Job이 인증서 생성). **Gateway별 스냅샷**을 따로 두어 그 Gateway의 Envoy에만 내려준다 |

- IR을 두는 이유: 입력(K8s Gateway API)과 출력(Envoy xDS)을 분리한다. K8s 없이 파일을 입력으로 쓰는 standalone 모드도 이 구조 덕분이다.
- Envoy Deployment는 control plane이 소유한다. `kubectl edit`으로 고치면 원래대로 되돌아간다. data plane 설정은 **EnvoyProxy CRD**로만 바꾼다.

## xDS: control plane ↔ data plane 프로토콜

| xDS | 내용 | ALB 비유 |
| --- | --- | --- |
| LDS (Listener) | 포트, filter chain | Listener |
| RDS (Route) | host·path·header 매칭 → cluster | Listener Rule |
| CDS (Cluster) | 백엔드 그룹의 LB 알고리즘, 타임아웃, circuit breaker, health check | Target Group 설정 |
| EDS (Endpoint) | 실제 IP:port 목록 | Target 등록·해제 |
| SDS (Secret) | TLS 인증서·키 | ACM 인증서 |

- **ADS**: 한 gRPC 스트림으로 묶고 **CDS → EDS → LDS → RDS** 순서로 보내 make-before-break를 보장한다. 아직 없는 cluster를 route가 가리켜 요청이 블랙홀로 빠지는 일을 막는다.
- **Delta xDS**: 바뀐 것만 보낸다. Route가 많은 Gateway에서 Pod 하나가 바뀔 때 전체를 다시 보내지 않는다.
- **ACK / NACK**: Envoy가 설정을 적용할 수 없으면 NACK를 보내고 **이전 설정을 유지**한다. 트래픽은 안전하지만 apply는 성공했는데 실제 미반영인 상태가 생길 수 있다.

## Data plane: Envoy Pod 해부

```text
Envoy Pod (기본: envoy-gateway-system ns)
├── envoy               ← bootstrap에는 "xDS 서버 = envoy-gateway:18000(mTLS)"만 있음
│                          admin: 127.0.0.1:19000 (config_dump, stats, clusters)
└── shutdown-manager    ← 종료 시 health check 실패 처리 → 연결 drain 대기
```

- **포트 매핑**: Envoy는 non-root라 1024 미만 포트를 못 연다. 1024 미만은 +10000으로 연다(80 → 10080, 443 → 10443). Service가 `443 → targetPort 10443`으로 연결하므로 NLB target 포트가 10443으로 보인다.
- **shutdown-manager**: Envoy 롤링 업데이트 때 LB가 Pod를 먼저 빼가도록 하고 기존 연결을 drain해서 502/503을 막는다.

### Envoy 안의 요청 경로

```text
Listener (:10443)
  └─ Filter Chain  ← SNI로 선택, TLS 종료(SDS 인증서)
      └─ HTTP Connection Manager
          ├─ HTTP filters: cors → jwt_authn → ext_authz → ratelimit → … → router(마지막)
          └─ Route Config (RDS)
              └─ Virtual Host (api.example.com)
                  └─ Route (/v1 + header 매칭)
                      └─ Cluster (CDS): LB, 타임아웃, 재시도, circuit breaker
                          └─ Endpoints (EDS): 10.0.3.21:8080, 10.0.4.17:8080 …
```

### Gateway API → Envoy 대응

| Gateway API / EG 리소스 | Envoy 객체 | xDS |
| --- | --- | --- |
| Gateway listener (port) | Listener. 같은 포트의 listener는 합쳐지고 filter chain으로 나뉨 | LDS |
| listener `tls.certificateRefs` | TLS 인증서 | SDS |
| HTTPRoute `hostnames` | Virtual Host | RDS |
| HTTPRoute `rules[].matches`, filters | Route 엔트리 | RDS |
| `backendRefs` | Cluster (rule 단위, `httproute/team-a/my-api/rule/0` 형태) | CDS |
| Service의 EndpointSlice | Pod IP 목록 | EDS |
| ClientTrafficPolicy | Listener·HCM 설정 (클라이언트 쪽 타임아웃, TLS, HTTP/3, proxy protocol) | LDS |
| BackendTrafficPolicy | Cluster·Route 설정 (재시도, circuit breaker, health check, rate limit) | CDS/RDS |
| SecurityPolicy | HTTP filter (JWT, OIDC, ext_authz, CORS, basic auth) | LDS(HCM) |

Client / Backend 정책 이름은 **Envoy 앞단(클라이언트 ↔ Envoy)이냐 뒷단(Envoy ↔ 백엔드)이냐**로 나뉜 것이다.

### Envoy는 ClusterIP를 거치지 않는다

| | ClusterIP (kube-proxy) | Envoy (EDS) |
| --- | --- | --- |
| 분산 단위 | 연결 단위 (conntrack이 첫 패킷에서 목적지 고정) | 요청 단위 L7 분산 |
| keep-alive, gRPC | 긴 연결이 한 Pod에 쏠림 | 같은 연결 안에서도 요청마다 분산 |
| 재시도, 장애 Pod 배제 | 없음 | retry, outlier detection |

대신 Pod 변화가 Envoy에 닿기까지 지연이 있다(EndpointSlice → 번역 → EDS push). 종료 중인 Pod로 요청이 가서 503이 나지 않도록 **앱 Pod에 `preStop` sleep**을 둔다.

## 요청 하나 따라가기

```text
1. Client ── DNS ──▶ NLB (Envoy Service가 만든 것)
2. NLB ──▶ Envoy Pod :10443
3. Listener :10443 → SNI api.example.com → filter chain 선택
4. TLS 종료 (SDS 인증서)
5. HTTP filters 통과 (SecurityPolicy가 있으면 JWT 검증 등)
6. RDS: vhost api.example.com → route /v1
     x-canary 헤더 있음 → rule/0 cluster (v2)
     없음 → rule/1 cluster (v1:v2 = 90:10)
7. Cluster LB가 EDS 목록에서 Pod 선택
8. Pod IP로 직접 전송 (ClusterIP, kube-proxy 안 거침)
```

## 설정 변경 반영: nginx reload와의 차이

| 변경 | ingress-nginx | Envoy Gateway |
| --- | --- | --- |
| Pod 증감 | Lua로 동적 반영 | EDS push |
| 새 host·path | **nginx reload**: worker 교체, 메모리 스파이크, WebSocket 같은 긴 연결이 timeout 후 끊김 | RDS push, 라우트 테이블 원자적 교체, 재시작 없음 |
| 리스너(포트·TLS) | reload | 새 Listener 생성, 기존 Listener drain |

`kubectl apply` → watch 이벤트 → Translator(검증, status) → 스냅샷 갱신 → 해당 Gateway의 Envoy에 Delta RDS push → ACK → 새 요청부터 새 라우트 적용, 처리 중인 요청은 기존 라우트로 끝난다.

## EnvoyGateway vs EnvoyProxy

| | EnvoyGateway | EnvoyProxy (CRD) |
| --- | --- | --- |
| 대상 | control plane 자신 | data plane (Envoy fleet) |
| 형태 | ConfigMap `envoy-gateway-config` (Helm values로 관리) | K8s CRD |
| 내용 | controllerName, provider, 로그 레벨, rate limit 백엔드(Redis), extension 서버 | replicas, 리소스, Service annotation, HPA, PDB, 로그·메트릭·트레이싱, 배포 토폴로지 |
| 연결 | 설치 시 | GatewayClass `parametersRef`(class 전체) 또는 Gateway `infrastructure.parametersRef`(개별) |

**배포 토폴로지**
- 기본: Gateway 1개 = Envoy fleet 1개 = LB 1개. 장애·부하 격리.
- `mergeGateways`: 같은 GatewayClass의 Gateway들이 fleet·LB 하나를 공유. 비용은 줄지만 포트 충돌 불가, 격리 없음.
- Gateway namespace 모드: Envoy를 Gateway의 namespace에 배포. 팀별 쿼터·NetworkPolicy 적용에 유리.

> ⚠️ 확인 필요: Gateway namespace 모드는 비교적 최근 기능이다. 쓰는 버전에서 지원 여부와 성숙도를 릴리스 노트로 확인한다.

**Threading과 CPU**: Envoy는 main thread(xDS, admin) + worker thread N개로 돈다. 연결은 worker 하나에 고정되고 worker끼리 lock 없이 event loop로 처리한다. worker 수 기본값은 보이는 CPU 코어 수라서, 컨테이너에서 노드 코어 수를 보고 worker를 과하게 띄워 CPU throttling에 걸릴 수 있다. EnvoyProxy의 concurrency 설정을 CPU request·limit에 맞춘다.

## 실습 / 예시

### EKS에서 data plane 커스터마이즈

```yaml
apiVersion: gateway.envoyproxy.io/v1alpha1
kind: EnvoyProxy
metadata:
  name: public-proxy
  namespace: infra                 # Gateway와 같은 ns
spec:
  provider:
    type: Kubernetes
    kubernetes:
      envoyDeployment:
        replicas: 3
        container:
          resources:
            requests: { cpu: "1", memory: 1Gi }
            limits:   { memory: 1Gi }
      envoyService:
        annotations:
          service.beta.kubernetes.io/aws-load-balancer-type: external
          service.beta.kubernetes.io/aws-load-balancer-scheme: internet-facing
          service.beta.kubernetes.io/aws-load-balancer-nlb-target-type: ip
      envoyPDB:
        minAvailable: 2
---
apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata:
  name: public
  namespace: infra
spec:
  gatewayClassName: eg
  infrastructure:
    parametersRef:
      group: gateway.envoyproxy.io
      kind: EnvoyProxy
      name: public-proxy
  listeners: []                    # 실제로는 http/https listener 정의
```

### 들여다보기

```bash
# 설치 (버전은 릴리스 페이지에서 확인)
helm install eg oci://docker.io/envoyproxy/gateway-helm \
  --version <버전> -n envoy-gateway-system --create-namespace

# control plane 1개 + Gateway별 data plane
kubectl get deploy,svc -n envoy-gateway-system

# 특정 Gateway의 Envoy Pod
kubectl get pods -n envoy-gateway-system \
  -l gateway.envoyproxy.io/owning-gateway-name=public,gateway.envoyproxy.io/owning-gateway-namespace=infra

# Envoy가 실제로 받은 설정
egctl config envoy-proxy listener -n envoy-gateway-system <envoy-pod>
egctl config envoy-proxy route    -n envoy-gateway-system <envoy-pod>
egctl config envoy-proxy cluster  -n envoy-gateway-system <envoy-pod>

# 클러스터 없이 YAML → xDS 번역 결과 보기 (학습용으로 가장 좋다)
egctl x translate --from gateway-api --to xds -t route -f my-gateway.yaml

# Envoy admin (127.0.0.1 바인딩이라 port-forward로 접근)
kubectl port-forward -n envoy-gateway-system <envoy-pod> 19000:19000
curl -s localhost:19000/config_dump | jq '.configs[]["@type"]'
curl -s localhost:19000/clusters | grep -E 'health_flags|cx_active'
```

## 실무 포인트

**장애 시나리오**

| 상황 | 기존 트래픽 | 영향 | 대응 |
| --- | --- | --- | --- |
| control plane 다운 | 계속 처리 | 새 Route·정책 미반영, **EDS 미반영**(롤아웃 중 503), **새 Envoy Pod는 설정을 못 받아 빈 상태**(scale-out·노드 교체 시 용량 부족) | control plane replicas ≥ 2, PDB, 리소스 여유 |
| Envoy Pod 일부 다운 | 나머지가 처리 | NLB health check가 뺄 때까지 일부 실패 | replicas ≥ 3, PDB, AZ 분산 |
| 잘못된 리소스 apply | 기존 설정 유지 | Translator가 거부하면 status에 False | `kubectl describe`로 status 확인 |
| Envoy가 NACK | 기존 설정 유지 | apply 성공·status 정상처럼 보이는데 실제 미반영 (주로 EnvoyPatchPolicy) | control plane 로그에서 NACK 검색 |
| 앱 Pod 롤아웃 | — | EDS 전파 지연으로 종료 중 Pod에 요청 → 503 | 앱 Pod `preStop` sleep, 정확한 readinessProbe |

> ⚠️ 확인 필요: control plane을 여러 replica로 띄우면 leader election으로 리더만 인프라 생성·status 갱신을 하고, xDS 서빙은 모든 replica가 하는 것으로 알고 있다. 쓰는 버전 문서에서 확인한다.

- control plane 장애는 당장 트래픽을 끊지 않지만 **변화에 대응하는 능력**을 잃는다. 배포나 오토스케일 중에 겹치면 실제 장애가 된다.
- Envoy Deployment를 직접 고치지 않는다. EnvoyProxy CRD로 바꾼다.
- 정책 이름의 Client / Backend는 Envoy 앞단 / 뒷단이다. 어떤 설정이 어디 붙는지 헷갈리면 이 기준으로 찾는다.

## 대화에서 나온 질문

**Q. Envoy Gateway의 control plane과 data plane은 정확히 어떻게 나뉘나?**
A. control plane(`envoy-gateway`)은 K8s 리소스를 watch해서 IR을 거쳐 xDS로 번역하고, Gateway마다 Envoy Deployment·Service를 만들고, 설정을 gRPC(:18000, Delta ADS, mTLS)로 push한다. 트래픽은 만지지 않는다. data plane(Envoy Pod)은 K8s를 모르고 xDS로 받은 설정만으로 트래픽을 처리하며, 백엔드는 EDS로 받은 Pod IP에 직접 연결한다. 그래서 control plane이 죽어도 기존 트래픽은 계속 처리되지만, Pod 변화와 scale-out에는 대응하지 못한다.

## 다음에 공부할 것

- [ ] 정책 CRD 4종(ClientTrafficPolicy, BackendTrafficPolicy, SecurityPolicy, EnvoyExtensionPolicy)이 Envoy의 어디를 건드리는지
- [ ] `egctl x translate`로 HTTPRoute 하나를 번역해 보고 cluster 이름과 route 구조 확인
- [ ] control plane HA 구성과 Envoy 메트릭(`envoy_cluster_upstream_rq_xx` 등)으로 대시보드 만들기
