---
title: Argo Rollouts AnalysisTemplate 심화 — 판정 규칙, 데이터 없음, 관문 설계
date: 2026-12-18
category: ArgoCD
tags: [ArgoRollouts, AnalysisTemplate, Prometheus, Canary, PromQL]
summary: 측정 결과 4종(Successful·Failed·Inconclusive·Error)이 Rollout에 주는 영향, 트래픽이 적을 때 NaN으로 abort되는 함정을 PromQL 표식값으로 막는 법, smoke test·stable 대비 비교·ClusterAnalysisTemplate·dryRun·알림까지 운영형 분석 설계
---

## TL;DR
- **`successCondition`과 `failureCondition`을 둘 다 써서** 데이터가 없는 상황을 Inconclusive(= Rollout pause, 사람이 판단)로 분리한다. 한쪽만 쓰면 트래픽이 적을 때 엉뚱하게 abort되거나, 아무것도 확인하지 않고 promote된다.
- 쿼리는 **에러율**로 짠다. 분자는 `or on() vector(0)`, 분모는 최소 트래픽 필터(`> 0.5`), 전체는 `or on() vector(-1)`로 감싸서 "데이터 없음"과 "전부 실패"가 섞이지 않게 한다.
- 관문은 층으로 쌓는다: **트래픽 0%에서 smoke test**(inline, `setCanaryScale` 필수) → **10%부터 background 감시**(에러율 + stable 대비 p99). 기준은 **ClusterAnalysisTemplate**으로 플랫폼화하고, 새 기준은 **dryRun**으로 먼저 관찰한다.

## 리소스와 붙이는 위치

| 리소스 | 범위 | 용도 |
| --- | --- | --- |
| AnalysisTemplate | namespace | 앱팀 전용 기준 |
| ClusterAnalysisTemplate | cluster | 플랫폼팀이 표준 기준을 한 번 정의, 모든 팀이 `clusterScope: true`로 참조 |
| AnalysisRun | namespace | 실행 기록. 측정값이 전부 남는다 |
| Experiment | namespace | baseline·canary ReplicaSet을 같은 조건으로 띄워 비교 (고급) |

| 붙이는 위치 | 동작 | 쓰임새 |
| --- | --- | --- |
| inline step (`steps: - analysis:`) | 끝날 때까지 다음 step으로 안 넘어감. 통과하면 진행, 실패하면 abort | 트래픽 전 smoke test, 단계별 관문 |
| background (`canary.analysis`) | `startingStep`부터 롤아웃 끝까지 옆에서 감시. 실패하면 abort | 에러율·지연 상시 감시 |
| Blue/Green `prePromotionAnalysis` / `postPromotionAnalysis` | 전환 전 / 후 | preview 검증, 전환 직후 감시 |

## Metric 하나의 생애

```text
AnalysisRun 생성
  │── initialDelay ──┐      (rate 윈도우가 찰 때까지)
                     ▼
                  측정 #1 ── interval ── 측정 #2 ── … ── 측정 #count
                     │
          각 측정 = Successful / Failed / Inconclusive / Error
                     │
   failureLimit · inconclusiveLimit · consecutiveErrorLimit 초과 시 즉시 종료
```

| 필드 | 의미 | 기본값 |
| --- | --- | --- |
| `initialDelay` | 첫 측정 전 대기 | 0 |
| `interval` | 측정 간격 | 없으면 1회 측정 |
| `count` | 측정 횟수. background에서 생략하면 롤아웃 끝까지 | — |
| `failureLimit` | **허용하는** 실패 횟수 (1이면 두 번째 실패에서 Failed) | 0 |
| `inconclusiveLimit` | 허용하는 판단 불가 횟수 | 0 |
| `consecutiveErrorLimit` | 허용하는 연속 에러 횟수 (Prometheus 접속 불가, 쿼리 오류) | 4 |

`rate(...[2m])` 쿼리를 canary가 뜬 지 30초 만에 돌리면 윈도우에 데이터가 30초 분량뿐이라 노이즈가 크다. **`initialDelay`는 rate 윈도우 길이 이상**으로 잡는다.

## 판정 규칙

### 측정 1회

| 설정 | 결과 |
| --- | --- |
| `successCondition`만 | 참 → Successful, **아니면 전부 Failed** |
| `failureCondition`만 | 참 → Failed, **아니면 전부 Successful** |
| 둘 다 | success 참 → Successful, failure 참 → Failed, **둘 다 거짓 → Inconclusive** |
| 쿼리·접속 실패 | Error |

### AnalysisRun → Rollout

| AnalysisRun | Rollout |
| --- | --- |
| Successful | inline이면 다음 step, background면 계속 |
| Failed | abort (canary 0%) |
| Error (`consecutiveErrorLimit` 초과) | abort |
| Inconclusive | **pause** → 사람이 promote 또는 abort |

메트릭이 여러 개면 **가장 나쁜 결과가 Run 전체 결과**다. 여러 템플릿을 넘기면 AnalysisRun 하나로 합쳐지므로 metric 이름이 겹치면 안 된다.

### success만 쓰면 생기는 일

```yaml
successCondition: result[0] >= 0.99   # success만
```

10% 단계에서 canary 요청이 거의 없으면 `0/0 = NaN`이고, `NaN >= 0.99`는 거짓이라 Failed → abort된다. **코드는 멀쩡한데 트래픽이 적다는 이유로 롤백**된다. 반대로 failure만 쓰면 NaN이 Successful이 되어 아무것도 확인하지 않고 promote된다. 두 조건을 다 써야 "판단할 데이터 없음"이 Inconclusive로 분리된다.

## 데이터 없음을 PromQL에서 처리하기

쿼리 결과가 아예 비어 있으면(시리즈가 없으면) `result[0]` 접근이 Error가 될 수 있다. 쿼리 단계에서 **"데이터 부족"을 -1이라는 표식값**으로 바꾸는 게 가장 확실하다.

```promql
(
  # 분자: 5xx가 없으면 시리즈가 없다 → 0으로 채움
  (sum(rate(http_server_requests_seconds_count{namespace="team-a",
        rollouts_pod_template_hash="CANARY", status=~"5.."}[2m])) or on() vector(0))
  /
  # 분모: 초당 0.5건 미만이면 걸러져서 나눗셈 결과가 비게 된다
  (sum(rate(http_server_requests_seconds_count{namespace="team-a",
        rollouts_pod_template_hash="CANARY"}[2m])) > 0.5)
)
or on() vector(-1)   # 비었으면 -1 = 트래픽 부족
```

| 상황 | 결과 | 판정 |
| --- | --- | --- |
| 트래픽 충분, 에러 0.3% | 0.003 | Successful |
| 트래픽 충분, 에러 5% | 0.05 | Failed |
| 트래픽 충분, 5xx 없음 | 0 | Successful |
| 초당 0.5건 미만 | -1 | Inconclusive |

```yaml
successCondition: result[0] >= 0 && result[0] <= 0.01
failureCondition: result[0] > 0.01
inconclusiveLimit: 2      # 초반 트래픽 부족은 2번까지 허용
```

**성공률(`non-5xx / total`)로 짜면 안 되는 이유**: canary가 전부 500을 반환하면 분자 시리즈가 사라져서 결과가 "데이터 없음"과 똑같아진다. 가장 심각한 장애가 Inconclusive로 보인다. 그래서 에러율로 짜고 분자를 0으로 채운다.

## 패턴 A: 트래픽 0%에서 smoke test

- traffic routing을 쓰면 canary Pod 수는 `ceil(replicas × weight%)`이라 **weight 0이면 Pod도 0개**다. `setCanaryScale: { replicas: 1 }`로 트래픽 없이 Pod를 먼저 띄운다.
- smoke test는 Envoy를 거치지 않고 **canary Service로 직접** 찌른다. 실패하면 사용자는 한 명도 v2를 보지 않은 채 abort된다.
- `setCanaryScale`은 `matchTrafficWeight: true`로 풀 때까지 유지된다. 안 풀면 60% 단계에서도 Pod 1개가 트래픽 60%를 받는다.
- Job은 Rollout과 같은 namespace에 생긴다. egress NetworkPolicy가 있으면 Job Pod도 canary Service에 접근할 수 있어야 한다.

## 패턴 B: stable 대비 상대 비교

`p99 < 500ms` 같은 절대 기준은 시간대에 따라 깨진다(피크에는 stable도 600ms). **같은 시간, 같은 트래픽을 받는 stable과 비교**하면 노이즈가 상쇄된다. Rollout에서 `podTemplateHashValue: Latest`와 `Stable`로 두 hash를 넘긴다.

- `histogram_quantile`은 데이터가 0이면 빈 결과가 아니라 **NaN**을 반환한다. NaN은 두 조건 모두 거짓이라 Inconclusive가 된다.
- `_bucket` 메트릭은 Spring Boot 기본값으로는 안 나온다. `management.metrics.distribution.percentiles-histogram.http.server.requests=true`가 필요하다.
- canary는 표본이 작아 p99가 튄다. 윈도우를 5m으로 길게, `failureLimit`에 여유를 둔다.

> ⚠️ 확인 필요: 오래 떠서 캐시가 warm하고 Pod가 많은 stable과 방금 뜬 canary는 엄밀히 공정한 비교가 아니다. `Experiment` step으로 같은 크기의 baseline(v1)·canary(v2)를 새로 띄워 비교하는 방식(Kayenta 방식)이 있다. Gateway API plugin에서 Experiment에 트래픽 가중치를 주는 기능이 지원되는지는 버전 문서로 확인한다.

## 패턴 C: 조합과 dryRun

```text
step 0  canary Pod 1개 (트래픽 0%)
step 1  smoke-test Job + health 체크 ── 실패 → abort (사용자 영향 0)
step 2  10% ─────────────────────────────────────────────┐
        background: error-rate (판정 반영)                 │ 실패 → abort
                    p99-ratio  (dryRun: 기록만)            │ Inconclusive → pause
step 4~ 30% → 60% → promote  ◀───────────────────────────┘
```

**dryRun으로 기준 도입하기**: 새 기준을 바로 판정에 넣으면 임계값이 틀렸을 때 정상 배포가 줄줄이 abort된다.
1. `dryRun`으로 몇 주간 측정값만 쌓는다(결과는 AnalysisRun status의 `dryRunSummary`).
2. 실제 배포들의 값 분포를 보고 임계값을 정한다.
3. dryRun을 푼다.

## 플랫폼화: ClusterAnalysisTemplate

팀마다 PromQL을 따로 짜면 NaN, 빈 결과, 전부 500 같은 함정을 팀마다 다시 밟는다.
- 플랫폼 repo에서 ClusterAnalysisTemplate을 ArgoCD로 배포하고, 앱팀은 `clusterScope: true`로 참조만 한다.
- 임계값처럼 팀마다 다른 값만 args로 열고 기본값을 둔다.
- 인증이 필요한 백엔드(Datadog 등) 토큰은 args의 `valueFrom.secretKeyRef`로 넣는다.

> ⚠️ 확인 필요: Amazon Managed Prometheus(AMP)는 Prometheus provider의 SigV4 인증 옵션으로 조회할 수 있는 것으로 알고 있다. controller ServiceAccount에 IRSA나 Pod Identity로 AMP 조회 권한을 준다. 버전별 필드명은 문서로 확인한다.

## 알림

Inconclusive는 Rollout을 pause시키고 사람을 기다린다. 아무도 모르면 배포가 반쯤 걸친 채 방치된다. Argo Rollouts에는 notifications 엔진과 기본 trigger(`on-rollout-aborted`, `on-rollout-paused`, `on-analysis-run-failed`, `on-analysis-run-error` 등)가 내장돼 있어서 Rollout에 annotation만 달면 된다. Slack 토큰은 `argo-rollouts-notification-secret`, 서비스 설정은 `argo-rollouts-notification-configmap`에 둔다.

`on-rollout-paused`는 일반 `pause: { duration }` step에서도 울릴 수 있어서 시끄럽다. 채널을 분리하거나 무기한 pause를 쓰는 서비스만 구독한다.

## 실습 / 예시

### smoke test 템플릿 (Job + Web provider)

```yaml
apiVersion: argoproj.io/v1alpha1
kind: AnalysisTemplate
metadata: { name: smoke-test, namespace: team-a }
spec:
  args:
  - name: service
  metrics:
  - name: api-smoke                 # Job이 exit 0이면 통과
    provider:
      job:
        spec:
          backoffLimit: 0
          activeDeadlineSeconds: 120
          template:
            spec:
              restartPolicy: Never
              containers:
              - name: smoke
                image: curlimages/curl:8.11.0
                command: [sh, -c]
                args:
                - |
                  set -e
                  BASE=http://{{args.service}}:8080
                  curl -fsS $BASE/actuator/health
                  curl -fsS "$BASE/v1/orders?limit=1" -o /dev/null
  - name: health-up                 # HTTP 응답 필드로 판정
    successCondition: result == "UP"
    provider:
      web:
        url: "http://{{args.service}}:8080/actuator/health"
        timeoutSeconds: 10
        jsonPath: "{$.status}"
```

### stable 대비 p99 비교

```yaml
apiVersion: argoproj.io/v1alpha1
kind: AnalysisTemplate
metadata: { name: latency-vs-stable, namespace: team-a }
spec:
  args:
  - name: canary-hash
  - name: stable-hash
  metrics:
  - name: p99-ratio
    initialDelay: 5m
    interval: 1m
    count: 10
    failureLimit: 2
    inconclusiveLimit: 3
    successCondition: result[0] >= 0 && result[0] <= 1.2   # stable보다 20% 넘게 느리면 실패
    failureCondition: result[0] > 1.2
    provider:
      prometheus:
        address: http://prometheus.monitoring.svc:9090
        query: |
          (
            histogram_quantile(0.99, sum by (le) (rate(http_server_requests_seconds_bucket{namespace="team-a",
              rollouts_pod_template_hash="{{args.canary-hash}}"}[5m])))
            /
            histogram_quantile(0.99, sum by (le) (rate(http_server_requests_seconds_bucket{namespace="team-a",
              rollouts_pod_template_hash="{{args.stable-hash}}"}[5m])))
          )
          or on() vector(-1)
```

### 플랫폼 표준 에러율 (ClusterAnalysisTemplate)

```yaml
apiVersion: argoproj.io/v1alpha1
kind: ClusterAnalysisTemplate
metadata:
  name: error-rate
spec:
  args:
  - name: namespace
  - name: canary-hash
  - name: max-error-rate
    value: "0.01"                   # 기본값, 팀이 덮어쓸 수 있다
  metrics:
  - name: error-rate
    initialDelay: 2m
    interval: 1m
    count: 10
    inconclusiveLimit: 2
    successCondition: result[0] >= 0 && result[0] <= {{args.max-error-rate}}
    failureCondition: result[0] > {{args.max-error-rate}}
    provider:
      prometheus:
        address: http://prometheus.monitoring.svc:9090
        query: |
          (
            (sum(rate(http_server_requests_seconds_count{namespace="{{args.namespace}}",
                rollouts_pod_template_hash="{{args.canary-hash}}", status=~"5.."}[2m])) or on() vector(0))
            /
            (sum(rate(http_server_requests_seconds_count{namespace="{{args.namespace}}",
                rollouts_pod_template_hash="{{args.canary-hash}}"}[2m])) > 0.5)
          )
          or on() vector(-1)
```

### 전부 조합한 Rollout strategy

```yaml
strategy:
  canary:
    stableService: my-api-stable
    canaryService: my-api-canary
    trafficRouting:
      plugins:
        argoproj-labs/gatewayAPI: { httpRoute: my-api, namespace: team-a }
    analysis:                                  # background: 10% 진입부터 끝까지
      templates:
      - templateName: error-rate
        clusterScope: true
      - templateName: latency-vs-stable
      startingStep: 2
      args:
      - name: namespace
        valueFrom: { fieldRef: { fieldPath: metadata.namespace } }
      - name: canary-hash
        valueFrom: { podTemplateHashValue: Latest }
      - name: stable-hash
        valueFrom: { podTemplateHashValue: Stable }
      dryRun:
      - metricName: p99-ratio                  # 새 기준은 관찰만
    steps:
    - setCanaryScale: { replicas: 1 }          # 0  트래픽 0%, Pod 1개
    - analysis:                                # 1  smoke test (inline)
        templates: [{ templateName: smoke-test }]
        args: [{ name: service, value: my-api-canary }]
    - setWeight: 10                            # 2  background 시작
    - setCanaryScale: { matchTrafficWeight: true }
    - pause: { duration: 10m }
    - setWeight: 30
    - pause: { duration: 10m }
    - setWeight: 60
    - pause: { duration: 10m }
```

### 알림 구독

```yaml
metadata:
  annotations:
    notifications.argoproj.io/subscribe.on-rollout-aborted.slack: deploy-alerts
    notifications.argoproj.io/subscribe.on-analysis-run-failed.slack: deploy-alerts
    notifications.argoproj.io/subscribe.on-analysis-run-error.slack: deploy-alerts
    notifications.argoproj.io/subscribe.on-rollout-paused.slack: deploy-alerts
```

### 디버깅

```bash
kubectl argo rollouts get rollout my-api -n team-a

# metric별 요약
kubectl get analysisrun <name> -n team-a -o json \
  | jq '.status.metricResults[] | {name, phase, count, successful, failed, inconclusive, error, message}'

# 측정값 하나하나
kubectl get analysisrun <name> -n team-a -o json \
  | jq '.status.metricResults[] | {name, m: [.measurements[] | {phase, value, message}]}'

# 실제로 들어간 args → 쿼리에 대입해 Prometheus UI에서 직접 실행
kubectl get analysisrun <name> -n team-a -o jsonpath='{.spec.args}'

# 긴급: 남은 step과 analysis를 건너뛰고 100%
kubectl argo rollouts promote my-api -n team-a --full
```

## 실무 포인트

- 조건은 **항상 success + failure 한 쌍**으로 쓴다. 표식값(-1)과 NaN이 자연스럽게 Inconclusive로 빠진다.
- **에러율 쿼리 3종 세트**: 분자 `or on() vector(0)`, 분모 `> 최소 rps`, 전체 `or on() vector(-1)`.
- **`initialDelay` ≥ rate 윈도우**. canary가 뜬 직후의 반쪽짜리 윈도우로 판단하지 않는다.
- **Error는 판단 기준 문제가 아니라 접근 문제**다(주소, 인증, NetworkPolicy). 측정값의 `message`부터 본다. 기본적으로 4번 연속 에러면 abort된다.
- smoke test 앞에는 **`setCanaryScale: { replicas: 1 }`**, 트래픽을 넣은 뒤에는 **`matchTrafficWeight: true`**.
- 기준은 ClusterAnalysisTemplate으로 한 곳에서 관리하고, 새 기준은 dryRun으로 먼저 관찰한 뒤 임계값을 정한다.
- Inconclusive pause에는 반드시 알림을 붙인다.

## 대화에서 나온 질문

**Q. AnalysisTemplate을 실제 운영 수준으로 쓰려면 무엇을 더 챙겨야 하나?**
A. 첫째, success와 failure 조건을 둘 다 써서 데이터가 없는 상황을 Inconclusive로 분리한다. 둘째, 쿼리를 에러율로 짜고 분자 0 채우기, 최소 트래픽 필터, -1 표식값으로 "데이터 없음"과 "전부 실패"를 구분한다. 셋째, 트래픽 0%에서 `setCanaryScale`로 Pod를 띄워 Job·Web provider로 smoke test를 하고, 10%부터 에러율과 stable 대비 p99를 background로 감시한다. 넷째, ClusterAnalysisTemplate으로 기준을 표준화하고 새 기준은 dryRun으로 도입한다. 다섯째, Inconclusive로 멈춘 Rollout을 사람이 알 수 있게 notifications를 붙인다.

**Q. 지난 Rollouts 예시에서 헤더 라우팅을 첫 step에 두면 왜 안 되나?**
A. traffic routing을 쓰면 canary Pod 수가 weight 비율로 정해져서 weight 0이면 Pod가 0개다. 헤더 요청이 endpoint 없는 canary Service로 가서 503이 난다. 앞에 `setCanaryScale: { replicas: 1 }`을 둬야 한다.

## 다음에 공부할 것

- [ ] Experiment step으로 baseline vs canary 공정 비교 (Gateway API plugin 지원 여부 확인)
- [ ] 저트래픽 서비스용 전략: 합성 트래픽(k6 Job)으로 canary에 부하를 넣고 판정
- [ ] notifications custom trigger로 무기한 pause만 알림 보내기
- [ ] Envoy Gateway 정책 CRD 4종 딥다이브
