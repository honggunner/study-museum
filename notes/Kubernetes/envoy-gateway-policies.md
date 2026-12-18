---
title: Envoy Gateway 정책 CRD 4종 — Client·Backend·Security·Extension이 Envoy의 어디를 바꾸나
date: 2026-12-18
category: Kubernetes
tags: [EnvoyGateway, BackendTrafficPolicy, SecurityPolicy, ClientTrafficPolicy, Envoy]
summary: ClientTrafficPolicy(Listener), BackendTrafficPolicy(Cluster·Route), SecurityPolicy(인증·인가 filter), EnvoyExtensionPolicy(Lua·Wasm·ext_proc)가 요청 경로의 어디를 바꾸는지, route 정책이 Gateway 정책을 통째로 대체하는 규칙과 인증 우회 위험, circuit breaker 1024 같은 기본값 함정, response flag로 원인 찾기까지
---

## TL;DR
- 4종은 **Envoy 요청 경로의 구간별 손잡이**다. ClientTrafficPolicy = 앞단(Listener·HCM), BackendTrafficPolicy = 뒷단(Cluster·Route), SecurityPolicy = 출입 통제(인증·인가 filter), EnvoyExtensionPolicy = 커스텀 로직(filter).
- 정책은 **대상과 같은 namespace**에 두고, **구체적인 쪽(Route)이 Gateway 정책을 필드 단위로 합치지 않고 통째로 대체**한다. 그래서 route 정책을 만들면 플랫폼 기본값이 사라지고, SecurityPolicy는 **인증 우회**가 생길 수 있다.
- 기본값 함정은 **circuit breaker 1024**(503, `UO`), **동시 재시도 3**, **Local rate limit은 Envoy Pod별**이다. 장애를 볼 때는 액세스 로그의 **response flag**부터 본다.

## 요청 경로 위에 겹쳐 보기

```text
Client
  │
  ▼
┌─ Listener / HTTP Connection Manager ─────────────── ClientTrafficPolicy ─┐
│  TLS 버전·mTLS, 클라이언트 IP 판별, 수신 타임아웃, HTTP/1·2·3, 연결 제한   │
└────────────────────────────────────────────────────────────────────────────┘
  │
  ▼
┌─ HTTP filter chain ────────────────────────────────────────────────────────┐
│  CORS → 인증(JWT·OIDC·basic·API key·ext_authz) ────── SecurityPolicy       │
│       → Lua / ext_proc / Wasm ───────────────────── EnvoyExtensionPolicy   │
│       → 인가(authorization) ─────────────────────── SecurityPolicy         │
│       → rate limit ──────────────────────────────── BackendTrafficPolicy   │
│       → router                                                             │
└────────────────────────────────────────────────────────────────────────────┘
  │
  ▼
┌─ Route / Cluster / Endpoint ─────────────────────── BackendTrafficPolicy ─┐
│  타임아웃, 재시도, LB 알고리즘, circuit breaker, health check, fault 주입   │
└────────────────────────────────────────────────────────────────────────────┘
  │
  ▼
백엔드 Pod
```

| 정책 | 구간 | 바꾸는 Envoy 객체 | xDS |
| --- | --- | --- | --- |
| ClientTrafficPolicy (CTP) | 클라이언트 ↔ Envoy | Listener, HCM | LDS |
| BackendTrafficPolicy (BTP) | Envoy ↔ 백엔드 | Cluster, Route | CDS, RDS |
| SecurityPolicy (SP) | 출입 통제 | HCM HTTP filter + route별 설정 | LDS, RDS |
| EnvoyExtensionPolicy (EEP) | 커스텀 로직 | HCM HTTP filter + route별 설정 | LDS, RDS |

- filter 순서에서 확실한 원칙: **CORS는 인증보다 먼저**(preflight는 토큰 없이 옴), **인증은 인가보다 먼저**(인가가 JWT claim을 봄), **router는 마지막**.
- SP와 EEP의 filter는 listener HCM에 한 번 설치되고, route마다 `typed_per_filter_config`로 켜고 끈다. 그래서 route 하나에 붙여도 다른 route에 영향이 없다.

> ⚠️ 확인 필요: filter의 정확한 순서는 EG 버전마다 다를 수 있고 EnvoyProxy `filterOrder`로 바꿀 수 있다. 실제 순서는 `egctl config envoy-proxy listener`로 확인한다.

## 공통 규칙

### 붙이는 방법과 소유권

- `targetRefs`에는 namespace 필드가 없다. **정책은 대상과 같은 namespace**에 만든다. Gateway 정책은 `infra`(플랫폼팀), HTTPRoute 정책은 `team-a`(앱팀). 이 제약이 그대로 소유권 경계가 된다.
- `sectionName`으로 특정 listener에만 붙일 수 있다.

| 정책 | 붙일 수 있는 대상 | 보통 소유자 |
| --- | --- | --- |
| CTP | **Gateway(listener)만** (Listener가 listener 단위 객체라서) | 플랫폼팀 |
| BTP | Gateway, Route | 플랫폼팀(기본값) + 앱팀(route별 조정) |
| SP | Gateway, Route | 보안팀 또는 플랫폼팀 |
| EEP | Gateway, Route | 플랫폼팀 (외부 코드가 들어가는 통로) |

### 우선순위: 구체적인 쪽이 이기고, 기본은 합치지 않는다

```text
Gateway에 BTP-A (timeout 60s, retry 2회, circuit breaker)
Route   에 BTP-B (rate limit만)

→ 그 Route에 적용되는 것: BTP-B만
   timeout, retry, circuit breaker는 Envoy 기본값으로 돌아감
```

- 같은 대상에 같은 종류 정책이 둘이면 **먼저 만든 쪽(creationTimestamp)이 이기고** 나머지는 Conflicted.
- Gateway 정책 status의 `Overridden=True`를 보면 어느 route에서 기본값이 빠졌는지 알 수 있다.

> ⚠️ 확인 필요: 최근 버전 BTP에는 Gateway 정책과 route 정책을 병합하는 옵션(`mergeType`)이 있는 것으로 알고 있다. 쓰는 버전 지원 여부와 SP 지원 여부를 확인하고, 없으면 route 정책에 기본값을 다시 적는다.

### 보안 함정: route SP가 Gateway 전체 인증을 무력화

```text
플랫폼팀: Gateway에 SP (모든 요청 JWT 필수)
앱팀:    자기 HTTPRoute에 SP (CORS만)
→ 그 route는 JWT 검증 없이 열림
```

대응:
- 앱팀 RBAC에서 SecurityPolicy 생성 권한을 빼고 보안팀·플랫폼팀만 만든다.
- 앱 AppProject `namespaceResourceWhitelist`에 SecurityPolicy를 넣지 않는다.
- 또는 Kyverno·Gatekeeper로 "route 레벨 SP에는 jwt 필수" 같은 규칙을 건다.

## ClientTrafficPolicy: 클라이언트 ↔ Envoy

| 기능 | 필드 | 쓰는 이유 |
| --- | --- | --- |
| TLS 버전·cipher | `tls.minVersion`, `ciphers` | TLS 1.0/1.1 차단 |
| 클라이언트 인증서 (mTLS) | `tls.clientValidation` | B2B 파트너 연동 |
| 실제 클라이언트 IP | `clientIPDetection` (XFF hop 수, 신뢰 CIDR) | 앞단에 CloudFront 등 프록시 |
| proxy protocol | proxy protocol 설정 | NLB 뒤 IP 보존 |
| 수신 타임아웃 | `timeout.http.requestReceivedTimeout`, `idleTimeout` | slowloris 방어, 유휴 연결 정리 |
| 연결 제한 | `connection.connectionLimit` | Envoy Pod 하나의 최대 연결 수 |
| 프로토콜 | `http1`, `http2`, `http3` | HTTP/2 동시 스트림 수, HTTP/3 활성화 |
| 헤더·경로 정규화 | `headers`, `path` | 언더스코어 헤더, `%2F` 같은 인코딩 슬래시 처리(우회 공격 방어) |

- proxy protocol은 **NLB와 Envoy를 같이** 켠다. 한쪽만 켜면 연결이 깨진다.
- `numTrustedHops`를 실제보다 크게 잡으면 클라이언트가 넣은 `X-Forwarded-For`를 신뢰해서 IP allowlist와 rate limit이 위조 IP로 동작한다. 실제 앞단 프록시 수와 정확히 맞춘다.
- HTTP/3는 UDP 443을 추가로 연다. Service·NLB의 TCP·UDP 혼합 지원을 확인한다.

## BackendTrafficPolicy: Envoy ↔ 백엔드

| 기능 | 필드 | 메모 |
| --- | --- | --- |
| 타임아웃 | `timeout.tcp.connectTimeout`, `timeout.http.requestTimeout` | Envoy route 자체 기본값은 15초 |
| 재시도 | `retry` (횟수, 트리거, 상태코드, backoff, per-try 타임아웃) | 비멱등 요청 주의 |
| LB 알고리즘 | `loadBalancer` (RoundRobin, LeastRequest, Random, ConsistentHash) | ConsistentHash로 sticky, `slowStart`로 새 Pod 워밍업 |
| circuit breaker | `circuitBreaker` | 기본 1024 |
| health check | `healthCheck.active`, `healthCheck.passive`(outlier detection) | 5xx 많은 Pod 잠시 제외 |
| rate limit | `rateLimit` (Local / Global) | Local은 Envoy Pod별 |
| 장애 주입 | `faultInjection` (지연, 강제 에러 비율) | 카오스 테스트 |

### BTP 사고 5가지

1. **circuit breaker 기본값 1024**: cluster마다 동시 요청·대기 요청·연결 수 기본 한도가 1024(Envoy Pod 하나 기준)다. 트래픽이 커지면 백엔드가 멀쩡해도 503이 난다. response flag `UO`, 메시지 `reset reason: overflow`. 트래픽이 큰 서비스는 명시적으로 올린다.
2. **동시 재시도 한도 기본값 3**(`maxParallelRetries`): 장애로 재시도가 몰리는 바로 그때 재시도가 조용히 빠진다. 통계 `upstream_rq_retry_overflow`로 확인한다.
3. **비멱등 요청 재시도**: `5xx` 트리거를 걸면 `POST /orders`가 처리된 뒤 응답 직전 실패 시 주문이 두 번 들어간다. 기본은 `connect-failure`, `refused-stream`(요청이 앱에 닿기 전 실패)만, 5xx 재시도는 멱등 route에만.
4. **Local rate limit은 Envoy Pod별**: replicas 3이면 실제 한도는 ×3, HPA로 Pod 수가 바뀌면 한도도 바뀐다. 전체 한도가 정확해야 하면 Global(EnvoyGateway 설정에 Redis → EG가 `envoy-ratelimit` 배포). 요청마다 gRPC hop과 Redis 의존성이 추가되고, rate limit 서비스 장애 시 fail-open/closed를 정해야 한다.
5. **타임아웃 이중 지정**: HTTPRoute 표준 `timeouts`와 BTP `timeout`을 둘 다 쓰면 어느 쪽이 이기는지 헷갈린다. 팀 규칙으로 한 곳만 쓴다. `perRetry.timeout × (재시도 + 1)`이 전체 `requestTimeout` 안에 들어가는지 계산한다.

`faultInjection`으로 "1%는 3초 지연, 0.5%는 503"을 주입하면 코드 수정 없이 클라이언트의 타임아웃·재시도를 스테이징에서 검증할 수 있다.

## SecurityPolicy: 출입 통제

| 기능 | 필드 | 대체하는 것 |
| --- | --- | --- |
| CORS | `cors` | `enable-cors` annotation, 앱 CORS 설정 |
| Basic Auth | `basicAuth` (htpasswd Secret) | 내부 도구 |
| API Key | `apiKeyAuth` | 파트너 API |
| JWT 검증 | `jwt` (issuer, audiences, JWKS, `claimToHeaders`) | 앱마다 짜던 토큰 검증 |
| OIDC 로그인 | `oidc` (리다이렉트, 쿠키 세션) | oauth2-proxy |
| 외부 인가 서버 | `extAuth` (HTTP / gRPC) | `auth-url` annotation |
| 인가 규칙 | `authorization` (`clientCIDRs`, JWT claim·scope로 Allow/Deny) | `whitelist-source-range`, 앱 권한 체크 일부 |

- 토큰 없음·검증 실패 → **401**, 토큰은 맞는데 권한 없음 → **403** (`RBAC: access denied`).
- **JWKS는 Envoy Pod(data plane)가 직접 가져온다.** Envoy Pod에 egress NetworkPolicy가 있으면 모든 요청이 401이 된다.
- **OIDC로 oauth2-proxy를 없앨 수 있다.** client secret은 Secret으로, 쿠키 도메인과 redirect URL은 IdP 설정과 정확히 맞춘다. 세션이 쿠키에 있어 Envoy replica 간 sticky가 필요 없다.
- **`extAuth`는 요청마다 외부 호출**이라 인가 서버 지연이 모든 요청에 붙는다. 인증에서 `failOpen`은 보통 허용하면 안 된다.
- **`claimToHeaders` + Global rate limit = 사용자별 rate limit.** JWT `sub`를 `x-user-id`로 꺼내 rate limit `clientSelectors`에서 그 헤더를 기준으로 한도를 건다.

> ⚠️ 확인 필요: 앱이 `x-user-id`를 신뢰한다면, 클라이언트가 같은 이름의 헤더를 직접 보냈을 때 Envoy가 덮어쓰는지 테스트한다. 덮어쓰지 않으면 사용자 위장이 가능하다.

## EnvoyExtensionPolicy: 내 로직 끼워 넣기

| 방식 | 실행 위치 | 장점 | 단점 | 맞는 용도 |
| --- | --- | --- | --- | --- |
| Lua | Envoy 안 (인라인 스크립트) | 가장 간단, 배포물 없음 | 언어 제약, 커지면 관리 어려움 | 헤더 조작, 간단한 분기 |
| Wasm | Envoy 안 (샌드박스) | 여러 언어, hop 없음 | 빌드·배포 파이프라인, OCI 이미지 공급망 관리 | 성능이 중요한 커스텀 필터 |
| ext_proc | 별도 서비스 (gRPC) | 아무 언어, 독립 배포·스케일 | 요청마다 네트워크 hop, 장애 시 정책 필요 | body 변환, PII 마스킹, 복잡한 로직 |

- body를 `Buffered`로 받으면 Envoy가 body 전체를 메모리에 쌓는다. 큰 응답 route에 걸면 Envoy 메모리가 튄다.
- `failOpen`은 기능에 따라 정반대로: 마스킹처럼 실패하면 사고 나는 기능은 `false`, 로깅·태깅 같은 부가 기능은 `true`.
- Wasm은 Envoy 프로세스 안에서 돈다. 이미지 digest(sha256) 고정, 사내 레지스트리 미러링, 생성 권한은 플랫폼팀만.

> ⚠️ 확인 필요: Lua 지원은 비교적 최근 버전에 추가된 것으로 알고 있다. 쓰는 버전에서 확인한다.

## 그 아래: EnvoyPatchPolicy와 기타 CRD

| CRD | 용도 | 주의 |
| --- | --- | --- |
| EnvoyPatchPolicy | 생성된 xDS에 JSON patch 직접 적용 (최후 수단) | EnvoyGateway 설정에서 켜야 사용 가능(기본 꺼짐). EG 내부 이름에 의존해 업그레이드 때 깨지기 쉽고, NACK로 조용히 미반영되는 대표 원인 |
| HTTPRouteFilter | 정규식 rewrite, direct response 등 | HTTPRoute 표준 필터로 안 되는 것 |
| Backend | Service가 아닌 백엔드 (외부 FQDN, IP, unix socket) | 설정에서 켜야 사용 가능. 외부로 나가는 통로라 권한 관리 |

**선택 순서**: HTTPRoute 표준 필드·필터 → 정책 CRD 4종 → HTTPRouteFilter → EnvoyExtensionPolicy(Lua → Wasm/ext_proc) → EnvoyPatchPolicy. 아래로 갈수록 이식성이 떨어지고 업그레이드 리스크가 커진다.

## 실습 / 예시

### ClientTrafficPolicy (플랫폼팀, Gateway)

```yaml
apiVersion: gateway.envoyproxy.io/v1alpha1
kind: ClientTrafficPolicy
metadata:
  name: public-client
  namespace: infra
spec:
  targetRefs:
  - group: gateway.networking.k8s.io
    kind: Gateway
    name: public
  tls:
    minVersion: "1.2"
  clientIPDetection:
    xForwardedFor:
      numTrustedHops: 1               # 앞단 CloudFront 1개
  timeout:
    http:
      requestReceivedTimeout: 30s     # 요청 전체를 받는 데 허용하는 시간
      idleTimeout: 300s
```

### BackendTrafficPolicy: 플랫폼 기본값 (Gateway)

```yaml
apiVersion: gateway.envoyproxy.io/v1alpha1
kind: BackendTrafficPolicy
metadata:
  name: default-backend
  namespace: infra
spec:
  targetRefs:
  - group: gateway.networking.k8s.io
    kind: Gateway
    name: public
  timeout:
    tcp:  { connectTimeout: 5s }
    http: { requestTimeout: 60s }
  retry:
    numRetries: 2
    retryOn:
      triggers: ["connect-failure", "refused-stream"]   # 앱에 닿기 전 실패만
    perRetry:
      backOff: { baseInterval: 100ms, maxInterval: 1s }
  circuitBreaker:
    maxConnections: 4096
    maxPendingRequests: 4096
    maxParallelRequests: 4096
  healthCheck:
    passive:                          # outlier detection
      consecutive5XxErrors: 5
      interval: 10s
      baseEjectionTime: 30s
      maxEjectionPercent: 30
```

### BackendTrafficPolicy: 앱팀 override (Route, 기본값을 다시 적는다)

```yaml
apiVersion: gateway.envoyproxy.io/v1alpha1
kind: BackendTrafficPolicy
metadata:
  name: report-api
  namespace: team-a
spec:
  targetRefs:
  - group: gateway.networking.k8s.io
    kind: HTTPRoute
    name: report-api
  timeout:
    tcp:  { connectTimeout: 5s }      # Gateway 기본값을 다시 적음 (안 적으면 사라짐)
    http: { requestTimeout: 300s }    # 리포트 생성은 오래 걸림
  retry:
    numRetries: 0                     # 무거운 요청은 재시도 안 함
  rateLimit:
    type: Local
    local:
      rules:
      - limit: { requests: 20, unit: Second }
```

### SecurityPolicy: CORS + JWT + scope 인가

```yaml
apiVersion: gateway.envoyproxy.io/v1alpha1
kind: SecurityPolicy
metadata:
  name: api-auth
  namespace: team-a
spec:
  targetRefs:
  - group: gateway.networking.k8s.io
    kind: HTTPRoute
    name: my-api
  cors:
    allowOrigins: ["https://app.example.com"]
    allowMethods: [GET, POST, PUT, DELETE]
    allowHeaders: [Authorization, Content-Type]
    maxAge: 600s
  jwt:
    providers:
    - name: idp
      issuer: https://idp.example.com
      audiences: [my-api]
      remoteJWKS:
        uri: https://idp.example.com/.well-known/jwks.json
      claimToHeaders:
      - claim: sub
        header: x-user-id
  authorization:
    defaultAction: Deny
    rules:
    - name: orders-reader
      action: Allow
      principal:
        jwt:
          provider: idp
          scopes: ["orders:read"]
```

### EnvoyExtensionPolicy: ext_proc로 응답 PII 마스킹

```yaml
apiVersion: gateway.envoyproxy.io/v1alpha1
kind: EnvoyExtensionPolicy
metadata:
  name: pii-mask
  namespace: team-a
spec:
  targetRefs:
  - group: gateway.networking.k8s.io
    kind: HTTPRoute
    name: my-api
  extProc:
  - backendRefs:
    - name: pii-masker
      port: 9002
    processingMode:
      response:
        body: Buffered               # 응답 body 전체를 모아서 전달
    messageTimeout: 200ms
    failOpen: false                  # 마스킹 서비스가 죽으면 응답 차단
```

### 확인 명령어

```bash
# 정책 상태 (Accepted / Conflicted / Overridden)
kubectl get clienttrafficpolicy,backendtrafficpolicy,securitypolicy,envoyextensionpolicy -A
kubectl describe backendtrafficpolicy default-backend -n infra

# 정책이 Envoy에 어떻게 들어갔나
egctl config envoy-proxy cluster -n envoy-gateway-system <envoy-pod> \
  | grep -A8 -E 'circuit_breakers|outlier_detection'
egctl config envoy-proxy listener -n envoy-gateway-system <envoy-pod> \
  | grep -E '"name": "envoy.filters.http'        # 설치된 HTTP filter와 순서

# 클러스터 없이 정책 + Route → xDS 미리 보기
egctl x translate --from gateway-api --to xds -t all -f gateway-and-policies.yaml

# Envoy 통계
kubectl port-forward -n envoy-gateway-system <envoy-pod> 19000:19000
curl -s localhost:19000/stats \
  | grep -E 'upstream_rq_pending_overflow|upstream_rq_retry_overflow|outlier_detection.ejections_active'
```

## 실무 포인트

**response flag로 범인 찾기** (액세스 로그 `%RESPONSE_FLAGS%`)

| Flag | 의미 | 의심할 곳 |
| --- | --- | --- |
| `UO` | upstream overflow (circuit breaker 초과) | BTP `circuitBreaker` (기본 1024) |
| `UT` | upstream 응답 타임아웃 | BTP `timeout` / HTTPRoute `timeouts` |
| `URX` | 재시도 한도 초과 | BTP `retry`, 백엔드 장애 |
| `UH` | 건강한 endpoint 없음 | outlier detection 전부 제외, Pod 0개(Rollouts weight 0 + 헤더 라우팅) |
| `UF` | upstream 연결 실패 | `connectTimeout`, 백엔드 Pod·NetworkPolicy |
| `RL` | rate limit (429) | BTP `rateLimit` |
| `UAEX` | 외부 인가 서버 거부 | SP `extAuth` |
| `NR` | route 없음 (404) | HTTPRoute hostname·path |
| `DC` | 클라이언트가 먼저 끊음 | 클라이언트 타임아웃이 서버보다 짧음 |
| (flag 없음) 401 / 403 | JWT 실패 / RBAC 거부 | SP `jwt` / `authorization` |

- route 정책을 만들 때는 **Gateway 기본값을 다시 적었는지** 확인한다. Gateway 정책의 `Overridden` 조건이 단서다.
- **SecurityPolicy 생성 권한은 보안팀·플랫폼팀만.** route SP 하나로 Gateway 전체 인증이 빠질 수 있다.
- 트래픽이 큰 서비스는 circuit breaker와 `maxParallelRetries`를 명시적으로 올린다.
- Local rate limit 숫자는 Envoy replicas를 곱해서 생각한다.
- JWKS·OIDC·extAuth는 **Envoy Pod에서** 외부로 나가는 egress가 필요하다.
- 확장은 표준 → 정책 CRD → HTTPRouteFilter → EEP → EnvoyPatchPolicy 순서로 내려간다.

## 대화에서 나온 질문

**Q. Envoy Gateway 정책 CRD 4종은 각각 Envoy의 어디를 바꾸고, 운영에서 무엇을 조심해야 하나?**
A. ClientTrafficPolicy는 Listener·HCM(TLS, 클라이언트 IP, 수신 타임아웃, 프로토콜)을 바꾸고 Gateway에만 붙는다. BackendTrafficPolicy는 Cluster·Route(타임아웃, 재시도, LB, circuit breaker, health check, rate limit)를 바꾼다. SecurityPolicy는 인증·인가 HTTP filter(CORS, JWT, OIDC, extAuth, authorization)를, EnvoyExtensionPolicy는 Lua·Wasm·ext_proc filter를 넣는다. 정책은 대상과 같은 namespace에 두고, route 정책은 Gateway 정책을 통째로 대체한다. 그래서 기본값이 사라지는 사고와 SecurityPolicy 인증 우회를 RBAC로 막아야 한다. circuit breaker 1024, 동시 재시도 3, Local rate limit의 Pod별 동작이 대표적인 기본값 함정이고, 장애는 response flag로 원인을 좁힌다.

## 다음에 공부할 것

- [ ] Global rate limit 구성: envoy-ratelimit + Redis, JWT claim 기반 사용자별 한도
- [ ] SecurityPolicy OIDC로 oauth2-proxy 대체 실습
- [ ] Kyverno로 route 레벨 SecurityPolicy 규칙 강제하기
- [ ] EKS에 Envoy Gateway + Argo Rollouts를 처음부터 올리는 통합 실습
