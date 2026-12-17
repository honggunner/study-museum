---
title: ingress-nginx에서 Envoy Gateway로 — 무중단 마이그레이션 플레이북
date: 2026-12-18
category: Kubernetes
tags: [EnvoyGateway, ingress-nginx, GatewayAPI, Migration, Route53]
summary: 유지보수가 끝난 ingress-nginx를 Envoy Gateway로 옮기는 6단계 절차. annotation 인벤토리, ingress2gateway 변환과 정책 CRD 매핑, 조용히 바뀌는 기본 동작, 병행 운영과 Route53 가중치 컷오버, 정리 단계의 함정까지
---

## TL;DR
- 순서는 **인벤토리 → 병행 설치 → 변환 → 검증 → 가중치 컷오버 → 정리**다. ingress-nginx와 Envoy Gateway를 **각자의 LB로 나란히 띄워 두고** DNS 가중치로 옮기면 언제든 되돌릴 수 있다.
- 변환의 80%는 `ingress2gateway`와 표준 HTTPRoute로 끝난다. 시간이 드는 건 **snippet annotation**과 **조용히 바뀌는 기본 동작**(타임아웃, body 크기, HTTPS 리다이렉트, HSTS, 경로 매칭 대소문자, 클라이언트 IP)이다.
- 메트릭·로그 이름이 전부 바뀐다. **대시보드와 알람을 컷오버 전에** 새로 만들어 둬야 컷오버 중에 문제를 볼 수 있다.

## 왜 지금인가

ingress-nginx는 2026년 3월로 유지보수가 끝났다. 이후 발견되는 취약점은 패치되지 않는다. 인터넷에 노출된 진입점이라 계속 쓰는 것 자체가 보안 리스크다.

## 전체 흐름

```text
Phase 0  인벤토리        어떤 annotation을 얼마나 쓰나, snippet·TCP/UDP는 어디 있나
Phase 1  병행 설치        Gateway API CRD, Envoy Gateway, Gateway(+새 NLB)
                          cert-manager·external-dns Gateway API 지원 켜기
Phase 2  변환            ingress2gateway → 사람 검토 → 정책 CRD 보강
Phase 3  검증            DNS 안 바꾸고 새 NLB로 직접 테스트, 동작 차이 체크
Phase 4  컷오버           Route53 가중치 0 → 10 → 50 → 100, 호스트 단위로
Phase 5  정리            유지 기간 → Ingress 삭제(external-dns 주의) → ingress-nginx 제거
         (관측 준비는 Phase 1~3에서 끝낸다)
```

```text
                    Route53 api.example.com (weighted)
                     ├── weight 90 ──▶ NLB-A ──▶ ingress-nginx ──┐
                     └── weight 10 ──▶ NLB-B ──▶ Envoy Gateway ──┼──▶ 같은 앱 Pod
                                                                 ┘
   Ingress와 HTTPRoute가 같은 Service를 동시에 가리킨다 (병행 운영)
```

## Phase 0. 인벤토리

옮길 대상과 난이도를 먼저 숫자로 파악한다. snippet을 쓰는 Ingress와 TCP/UDP 노출은 자동 변환이 안 되니 따로 목록을 뽑는다.

순서는 **내부용·저트래픽·snippet 없는 호스트**부터, snippet이 많거나 TCP/UDP를 쓰는 호스트는 마지막이다.

## Phase 1. 병행 설치

- Gateway API CRD, Envoy Gateway, GatewayClass, Gateway(+EnvoyProxy)를 올린다. Gateway가 **새 NLB**를 만들므로 기존 ingress-nginx NLB와 겹치지 않는다.
- CRD 소유자를 하나로 정한다. ArgoCD라면 CRD Application을 sync-wave `-1`로 먼저 올린다.
- **cert-manager**: Gateway에 `cert-manager.io/cluster-issuer` annotation을 달면 listener의 hostname과 `certificateRefs`를 보고 Certificate를 만든다. cert-manager 쪽에서 Gateway API 지원을 켜야 한다.
- **external-dns**: `--source=gateway-httproute`(필요하면 `gateway-grpcroute` 등)를 추가해야 HTTPRoute hostname으로 레코드를 만든다.

> ⚠️ 확인 필요: cert-manager의 Gateway API 지원을 켜는 방법(설정 파일 옵션 vs feature gate)은 버전마다 다르다. 쓰는 버전 문서를 확인한다.

## Phase 2. 변환

`ingress2gateway`로 초안을 만들고, 나머지는 아래 매핑표대로 손으로 옮긴다.

| ingress-nginx annotation | Envoy Gateway / Gateway API |
| --- | --- |
| `ssl-redirect`, `force-ssl-redirect` | http listener에 붙인 HTTPRoute `RequestRedirect` (**기본으로 안 생긴다**) |
| `rewrite-target` (prefix 제거) | 표준 `URLRewrite` + `ReplacePrefixMatch` |
| `rewrite-target` (정규식 캡처 `$2`) | EG `HTTPRouteFilter`의 `ReplaceRegexMatch`를 `ExtensionRef`로 연결 |
| `use-regex` | path `type: RegularExpression` (구현체별 지원) |
| `canary-weight` | `backendRefs[].weight` |
| `canary-by-header` | header 매칭 rule 분리 |
| `proxy-read-timeout`, `proxy-send-timeout` | HTTPRoute `timeouts` 또는 BackendTrafficPolicy `timeout.http.requestTimeout` |
| `proxy-connect-timeout` | BackendTrafficPolicy `timeout.tcp.connectTimeout` |
| `whitelist-source-range` | SecurityPolicy `authorization` (`clientCIDRs`, `defaultAction: Deny`) |
| `limit-rps`, `limit-connections` | BackendTrafficPolicy `rateLimit` (Local 또는 Global) |
| `enable-cors`, `cors-*` | SecurityPolicy `cors` |
| `auth-url` (oauth2-proxy 등) | SecurityPolicy `extAuth` 또는 내장 `oidc` |
| `auth-type: basic` | SecurityPolicy `basicAuth` |
| `affinity: cookie` | BackendTrafficPolicy `loadBalancer` ConsistentHash(Cookie) |
| `upstream-hash-by` | ConsistentHash(Header / SourceIP) |
| `backend-protocol: GRPC` | GRPCRoute, 또는 Service port `appProtocol` |
| `backend-protocol: HTTPS` | BackendTLSPolicy |
| `ssl-passthrough` | listener `tls.mode: Passthrough` + TLSRoute |
| `proxy-buffering`, `proxy-buffer-size` | 대부분 불필요 (Envoy는 기본 스트리밍) |
| TCP/UDP ConfigMap | TCPRoute / UDPRoute (Experimental 채널) |
| `configuration-snippet`, `server-snippet` | 1:1 대응 없음. 아래 참고 |

**snippet 처리 순서**
1. 정말 필요한지 확인한다. 대부분은 헤더 추가라서 `RequestHeaderModifier`/`ResponseHeaderModifier`로 끝난다.
2. 정책 CRD에 같은 기능이 있는지 찾는다.
3. 최후 수단으로 EnvoyExtensionPolicy(Wasm, ext_proc 등)나 EnvoyPatchPolicy(xDS JSON patch)를 쓴다. EnvoyPatchPolicy는 EG 내부 구조에 의존하므로 업그레이드 때 깨질 수 있다.

## 조용히 바뀌는 기본 동작

apply도 되고 status도 정상인데 동작이 달라지는 부분이다. 마이그레이션 사고는 대부분 여기서 난다.

| 항목 | ingress-nginx | Envoy / Gateway API | 조치 |
| --- | --- | --- | --- |
| HTTP → HTTPS | Ingress에 TLS가 있으면 **자동 리다이렉트** | 자동 없음. http listener에 Route가 없으면 404 | 리다이렉트 HTTPRoute를 명시적으로 만든다 |
| HSTS 헤더 | TLS면 기본으로 추가 | 추가 안 함 | 필요하면 `ResponseHeaderModifier`로 추가 |
| 요청 타임아웃 | `proxy-read-timeout` 기본 60초 | Envoy route timeout 자체 기본값은 15초 | 긴 요청(리포트, 업로드)이 있으면 값을 명시적으로 옮긴다 |
| 요청 body 크기 | `proxy-body-size` 기본 1m (넘으면 413) | 기본 스트리밍이라 이 제한이 없음 | 업로드 제한이 필요하면 별도 설정 |
| regex 경로 | `use-regex`면 그 host의 **모든 경로가 regex**, **대소문자 무시** | 대소문자 구분, `PathPrefix`는 세그먼트 단위(`/api`는 `/apix`와 매칭 안 됨) | `/API/...` 같은 요청, 접두사가 겹치는 경로를 테스트 |
| 클라이언트 IP 헤더 | `X-Real-IP`, `X-Forwarded-*` 추가 | `X-Forwarded-For`, `X-Forwarded-Proto`는 있지만 `X-Real-IP` 없음 | 앱이 `X-Real-IP`를 읽으면 XFF 기반으로 바꾼다 |
| 클라이언트 IP 판별 | `use-forwarded-headers`, `use-proxy-protocol` | ClientTrafficPolicy `clientIPDetection`, proxy protocol | NLB와 Envoy 양쪽 설정을 맞춘다. 틀리면 IP allowlist·rate limit이 NLB 기준으로 동작 |
| rate limit 의미 | `limit-rps`는 **클라이언트 IP별 × nginx Pod별** | Local rate limit은 기본이 **Envoy Pod별 전체 한도** | IP별 한도가 필요하면 Global(Redis) + `clientSelectors` 구성 |
| 메트릭 | `nginx_ingress_controller_requests` 등, Ingress·host 단위 | `envoy_cluster_upstream_rq_xx` 등, cluster(`httproute/ns/name/rule/N`) 단위 | 대시보드·알람을 컷오버 **전에** 새로 만든다 |
| 액세스 로그 | nginx 포맷 | Envoy 포맷 | 로그 파서·대시보드 수정. EnvoyProxy `telemetry.accessLog`로 포맷 지정 |

> ⚠️ 확인 필요: Envoy Gateway가 route timeout 기본값을 따로 지정하는지, 요청 body 크기 제한을 어느 정책 필드로 거는지, Local rate limit에서 IP별(Distinct) 선택자를 지원하는지는 쓰는 버전 문서로 확인한다. 확실한 방법은 기존 값을 전부 명시적으로 옮기는 것이다.

## Phase 3. 검증: DNS를 바꾸지 않고 새 NLB로 직접 테스트

`curl --connect-to`로 hostname과 SNI는 그대로 두고 연결만 새 NLB로 보낸다. 인증서 검증까지 실제와 똑같이 테스트할 수 있다.

체크리스트:
- [ ] 정상 경로 200, 없는 경로 404
- [ ] `http://` → `https://` 301
- [ ] rewrite 결과 (백엔드 액세스 로그로 실제 path 확인)
- [ ] 대문자 경로, 접두사가 겹치는 경로
- [ ] 큰 파일 업로드, 오래 걸리는 요청 (413, 504 여부)
- [ ] IP allowlist 경로를 허용·비허용 IP에서 호출
- [ ] WebSocket, gRPC 같은 긴 연결
- [ ] 앱 로그에 찍히는 클라이언트 IP

## Phase 4. 컷오버: Route53 가중치

- 며칠 전에 TTL을 60초 정도로 낮춘다.
- 0 → 10 → 50 → 100으로 올리고, 단계마다 5xx 비율과 p99 지연을 nginx 쪽과 비교한다.
- **롤백은 가중치를 되돌리는 것**이다. 그래서 nginx를 100% 전환 뒤에도 한동안 살려 둔다.
- DNS 가중치는 요청 단위가 아니라 **resolver 단위**라 비율이 대략적이다. 클라이언트 캐시와 긴 연결 때문에 0%로 내려도 한동안 nginx로 트래픽이 들어온다.
- 같은 hostname을 Ingress와 HTTPRoute가 동시에 내보내면 external-dns가 레코드를 서로 덮어쓸 수 있다. 컷오버 기간에는 **그 hostname을 누가 관리할지(external-dns vs Terraform) 하나로 정한다.**

## Phase 5. 정리

1. 100% 전환 후 유지 기간(예: 1~2주) 동안 nginx 쪽 트래픽이 0으로 수렴하는지 본다.
2. Ingress를 삭제한다. external-dns가 `--policy=sync`이고 그 레코드를 소유하고 있으면 **Ingress 삭제가 DNS 레코드 삭제로 이어진다.** 레코드 소유권이 HTTPRoute나 Terraform으로 넘어갔는지 먼저 확인한다.
3. ingress-nginx Helm release를 지운다. NLB가 같이 지워지는지 확인한다.
4. 앱 Helm chart에서 Ingress 템플릿을 제거하고, AppProject 화이트리스트에서 Ingress를 뺀다.

## 실습 / 예시

### 인벤토리 쿼리

```bash
# 컨트롤러(class)별 Ingress 수
kubectl get ingress -A -o json \
  | jq -r '.items[] | .spec.ingressClassName // .metadata.annotations["kubernetes.io/ingress.class"] // "(none)"' \
  | sort | uniq -c

# nginx annotation 사용 빈도 → 매핑표에서 무엇을 챙길지 결정
kubectl get ingress -A -o json \
  | jq -r '.items[].metadata.annotations // {} | keys[] | select(startswith("nginx.ingress.kubernetes.io/"))' \
  | sort | uniq -c | sort -rn

# snippet을 쓰는 Ingress (수동 이관 대상)
kubectl get ingress -A -o json \
  | jq -r '.items[] | select(.metadata.annotations // {} | keys | any(test("snippet"))) | "\(.metadata.namespace)/\(.metadata.name)"'

# TCP/UDP 노출
kubectl get cm -n ingress-nginx tcp-services udp-services -o yaml
```

### ingress2gateway로 초안 만들기

```bash
ingress2gateway print --providers=ingress-nginx -A > draft.yaml
# 변환 못 한 annotation은 경고로 출력된다 → 매핑표로 손으로 옮긴다
```

### prefix 제거 rewrite (표준으로 충분한 경우)

nginx의 `path: /api(/|$)(.*)` + `rewrite-target: /$2` 조합은 대부분 이걸로 끝난다.

```yaml
rules:
- matches:
  - path: { type: PathPrefix, value: /api }
  filters:
  - type: URLRewrite
    urlRewrite:
      path:
        type: ReplacePrefixMatch
        replacePrefixMatch: /       # /api/orders → /orders
  backendRefs:
  - name: my-api
    port: 8080
```

### 정규식 rewrite가 꼭 필요할 때 (EG 전용)

```yaml
apiVersion: gateway.envoyproxy.io/v1alpha1
kind: HTTPRouteFilter
metadata:
  name: legacy-rewrite
  namespace: team-a
spec:
  urlRewrite:
    path:
      type: ReplaceRegexMatch
      replaceRegexMatch:
        pattern: '^/legacy/v(\d+)/(.*)'
        substitution: '/api/v\1/\2'
---
# HTTPRoute rule에서 연결
filters:
- type: ExtensionRef
  extensionRef:
    group: gateway.envoyproxy.io
    kind: HTTPRouteFilter
    name: legacy-rewrite
```

### HSTS 헤더 되살리기

```yaml
filters:
- type: ResponseHeaderModifier
  responseHeaderModifier:
    add:
    - name: Strict-Transport-Security
      value: max-age=31536000; includeSubDomains
```

### IP allowlist (`whitelist-source-range` 대체)

```yaml
apiVersion: gateway.envoyproxy.io/v1alpha1
kind: SecurityPolicy
metadata:
  name: admin-allowlist
  namespace: team-a
spec:
  targetRefs:
  - group: gateway.networking.k8s.io
    kind: HTTPRoute
    name: admin
  authorization:
    defaultAction: Deny
    rules:
    - action: Allow
      principal:
        clientCIDRs:
        - 10.0.0.0/8
        - 203.0.113.0/24
```

### 타임아웃·rate limit·sticky session (BackendTrafficPolicy)

```yaml
apiVersion: gateway.envoyproxy.io/v1alpha1
kind: BackendTrafficPolicy
metadata:
  name: my-api
  namespace: team-a
spec:
  targetRefs:
  - group: gateway.networking.k8s.io
    kind: HTTPRoute
    name: my-api
  timeout:
    tcp:
      connectTimeout: 5s            # proxy-connect-timeout
    http:
      requestTimeout: 60s           # proxy-read-timeout 기본값을 명시적으로 옮김
  rateLimit:
    type: Local                     # Envoy Pod별 전체 한도 (IP별 아님)
    local:
      rules:
      - limit:
          requests: 100
          unit: Second
  loadBalancer:
    type: ConsistentHash
    consistentHash:
      type: Cookie
      cookie:
        name: session-affinity
        ttl: 1h
```

### 클라이언트 IP: 앞에 CloudFront 같은 프록시가 있을 때

```yaml
apiVersion: gateway.envoyproxy.io/v1alpha1
kind: ClientTrafficPolicy
metadata:
  name: client-ip
  namespace: infra
spec:
  targetRefs:
  - group: gateway.networking.k8s.io
    kind: Gateway
    name: public
  clientIPDetection:
    xForwardedFor:
      numTrustedHops: 1             # 신뢰할 앞단 프록시 수
```

NLB 앞단에서 proxy protocol을 쓴다면 NLB(`service.beta.kubernetes.io/aws-load-balancer-proxy-protocol: "*"`)와 ClientTrafficPolicy의 proxy protocol 설정을 **반드시 같이** 켠다. 한쪽만 켜면 연결 자체가 깨진다.

### 검증: DNS를 안 바꾸고 새 NLB로 직접

```bash
ENVOY_LB=$(kubectl get gateway public -n infra -o jsonpath='{.status.addresses[0].value}')

curl -sv --connect-to api.example.com:443:${ENVOY_LB}:443 https://api.example.com/v1/health
curl -sI --connect-to api.example.com:80:${ENVOY_LB}:80   http://api.example.com/        # 301 확인
curl -s  --connect-to api.example.com:443:${ENVOY_LB}:443 https://api.example.com/V1/health -o /dev/null -w '%{http_code}\n'   # 대소문자
```

### 컷오버: Route53 가중치 레코드 (Terraform)

```hcl
resource "aws_route53_record" "api_nginx" {
  zone_id        = var.zone_id
  name           = "api.example.com"
  type           = "A"
  set_identifier = "ingress-nginx"
  weighted_routing_policy { weight = 90 }
  alias {
    name                   = var.nginx_nlb_dns
    zone_id                = var.nlb_zone_id
    evaluate_target_health = true
  }
}

resource "aws_route53_record" "api_envoy" {
  zone_id        = var.zone_id
  name           = "api.example.com"
  type           = "A"
  set_identifier = "envoy-gateway"
  weighted_routing_policy { weight = 10 }
  alias {
    name                   = var.envoy_nlb_dns
    zone_id                = var.nlb_zone_id
    evaluate_target_health = true
  }
}
```

### 앱 Helm chart: 병행 기간 동안 둘 다 켜기

```yaml
# values.yaml
ingress:
  enabled: true                     # 컷오버 끝나면 false
httpRoute:
  enabled: true
  parentRefs:
  - name: public
    namespace: infra
    sectionName: https
  hostnames: [api.example.com]
```

```yaml
# templates/httproute.yaml
{{- if .Values.httpRoute.enabled }}
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: {{ include "my-api.fullname" . }}
spec:
  parentRefs:
    {{- toYaml .Values.httpRoute.parentRefs | nindent 4 }}
  hostnames:
    {{- toYaml .Values.httpRoute.hostnames | nindent 4 }}
  rules:
  - matches:
    - path: { type: PathPrefix, value: / }
    backendRefs:
    - name: {{ include "my-api.fullname" . }}
      port: {{ .Values.service.port }}
{{- end }}
```

## 실무 포인트

- **병행 운영이 핵심이다.** Ingress와 HTTPRoute가 같은 Service를 가리키고, LB가 따로라서 서로 간섭하지 않는다. 롤백이 DNS 가중치 한 줄이다.
- **관측을 먼저 만든다.** Envoy 메트릭은 cluster 이름(`httproute/<ns>/<name>/rule/<N>`) 단위라 기존 Ingress·host 단위 대시보드가 그대로 안 옮겨진다. 컷오버 중 nginx와 Envoy를 나란히 비교할 수 있어야 한다.
- **조용한 동작 차이표를 검증 체크리스트로 쓴다.** 리다이렉트, HSTS, 타임아웃, body 크기, 대소문자, `X-Real-IP`, rate limit 의미가 가장 흔한 사고 원인이다.
- **rate limit 숫자를 그대로 옮기면 안 된다.** nginx는 IP별 × Pod별, EG Local은 Pod별 전체 한도다. 의미를 먼저 맞추고 숫자를 정한다.
- **정리 단계의 Ingress 삭제가 DNS 삭제로 이어질 수 있다.** external-dns 소유권을 먼저 확인한다.
- NLB는 WAF를 붙일 수 없다. WAF가 필요하면 CloudFront를 앞에 두는 구성을 함께 검토한다.

## 대화에서 나온 질문

**Q. ingress-nginx에서 Envoy Gateway로는 실제로 어떻게 옮기나?**
A. 인벤토리(annotation 빈도, snippet, TCP/UDP) → Envoy Gateway를 새 NLB로 병행 설치 → `ingress2gateway`로 초안 변환 후 매핑표로 정책 CRD 보강 → DNS를 바꾸지 않고 `curl --connect-to`로 새 NLB 검증 → Route53 가중치로 호스트별 점진 전환 → 유지 기간 후 Ingress·ingress-nginx 정리 순서다. 변환 자체보다 리다이렉트, HSTS, 타임아웃, body 크기, 경로 대소문자, 클라이언트 IP, rate limit 의미처럼 조용히 바뀌는 기본 동작을 잡는 데 시간이 가장 많이 든다.

## 다음에 공부할 것

- [ ] 정책 CRD 4종 딥다이브: ClientTrafficPolicy / BackendTrafficPolicy / SecurityPolicy / EnvoyExtensionPolicy
- [ ] Global rate limit 구성 (Envoy Ratelimit 서비스 + Redis)
- [ ] Envoy 메트릭으로 Grafana 대시보드와 5xx·지연 알람 만들기
- [ ] Argo Rollouts의 Gateway API 플러그인으로 HTTPRoute 가중치 카나리 자동화
