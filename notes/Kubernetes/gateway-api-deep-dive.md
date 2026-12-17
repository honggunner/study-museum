---
title: Gateway API 딥다이브 — Ingress 다음 표준을 운영자 눈으로
date: 2026-12-18
category: Kubernetes
tags: [GatewayAPI, Ingress, HTTPRoute, ReferenceGrant, EnvoyGateway]
summary: Ingress가 frozen되고 ingress-nginx가 은퇴한 이유, GatewayClass·Gateway·Route 역할 분리와 handshake 구조, 규칙 우선순위, ReferenceGrant, Policy Attachment, status로 디버깅하는 법까지 정리
---

## TL;DR
- Ingress API는 deprecated가 아니라 **frozen**(새 기능 없음)이다. 실제로 급한 이유는 **ingress-nginx가 2026년 3월로 유지보수를 끝내** 보안 패치가 더 나오지 않는다는 점이다.
- Gateway API는 **GatewayClass(플랫폼팀) → Gateway(운영자) → Route(앱팀)**로 역할을 나눈다. Route가 `parentRefs`로 Gateway를 가리키고, Gateway가 `allowedRoutes`로 받아줄지 정하는 **handshake** 구조다.
- annotation 대신 **타입이 있는 필드와 Policy CRD**로 확장하고, 문제가 생기면 컨트롤러 로그보다 **Route의 `status.parents[].conditions`**를 먼저 본다.

## "Ingress 이제 안 쓴다"의 정확한 의미

| 대상 | 상태 |
| --- | --- |
| Ingress API (`networking.k8s.io/v1`) | GA 유지, deprecated 아님, 제거 계획 없음. 다만 **frozen**이라 새 기능은 Gateway API에만 들어가고, 공식 문서도 Gateway API를 권고한다. |
| ingress-nginx (커뮤니티 컨트롤러) | 2025년 11월 은퇴 발표, **2026년 3월 유지보수 종료**. 이후 릴리스·보안 패치 없음. F5의 NGINX Ingress Controller는 별개 제품이다. |

Ingress 리소스는 지금도 동작한다. 하지만 가장 많이 쓰던 구현체가 끝났으니, 어차피 옮길 거라면 Gateway API로 가는 게 자연스럽다.

## Ingress가 운영자에게 힘들었던 이유

1. **스펙이 작아서 annotation에 의존했다.** 스펙은 사실상 `host + path → Service`뿐이다. rewrite, redirect, 카나리, 타임아웃, rate limit은 전부 컨트롤러별 annotation이었다.
   - 컨트롤러를 바꾸면 annotation을 다시 써야 한다(`nginx.ingress.kubernetes.io/...` ↔ `alb.ingress.kubernetes.io/...`).
   - annotation은 문자열이라 타입 검증이 없다. 오타가 나도 `apply`는 성공하고 컨트롤러가 조용히 무시한다.
2. **권한 경계가 없다.** LB 설정(TLS, class)과 앱 라우팅이 한 객체에 섞여 있다. ingress-nginx는 snippet annotation으로 nginx 설정을 그대로 주입할 수 있어서 보안 문제가 반복됐다(2025년 IngressNightmare, CVE-2025-1974).
3. **HTTP(S) 전용.** TCP/UDP는 컨트롤러 ConfigMap 꼼수로 열었다.
4. **상태 피드백이 없다.** `status`에는 LB 주소만 있어서 라우팅이 왜 안 먹는지는 로그를 뒤져야 했다.

## 역할 분리: 세 계층

| 리소스 | 관리 주체 | 하는 일 | AWS ALB로 치면 |
| --- | --- | --- | --- |
| GatewayClass | 플랫폼팀 / 벤더 | 어떤 컨트롤러로 만들지 (StorageClass와 같은 개념, cluster-scoped) | ALB를 쓸지 NLB를 쓸지 |
| Gateway | 클러스터 운영자 | LB 인스턴스와 Listener(포트, 프로토콜, hostname, TLS) | ALB + Listener + 인증서 |
| HTTPRoute 등 | 앱팀 | 매칭 조건, 필터, 가중치 → Service | Listener Rule + Target Group |

```text
                 ┌──────────────────────┐
                 │ GatewayClass: eg     │  ← 플랫폼팀
                 └──────────┬───────────┘
                            │ gatewayClassName
                 ┌──────────▼───────────┐
                 │ Gateway: infra/public│  ← 운영자
                 │  :80  http           │
                 │  :443 https *.example.com
                 └───▲──────────────▲───┘
          parentRefs │              │ parentRefs
       ┌─────────────┴──┐     ┌─────┴──────────┐
       │HTTPRoute team-a│     │HTTPRoute team-b│  ← 앱팀 (각자 ns)
       └───────┬────────┘     └───────┬────────┘
               ▼                      ▼
            Service                Service
```

- **방향이 핵심이다.** Gateway가 Route 목록을 갖지 않고, Route가 Gateway를 가리킨다. 앱팀은 플랫폼팀에 요청하지 않고 자기 namespace에 Route만 만들면 된다.
- 대신 Gateway listener의 `allowedRoutes`가 어떤 namespace의 Route를 받을지 정한다. **양쪽이 동의해야 붙는다.**
- `allowedRoutes.namespaces.from`: `Same`(기본) / `All` / `Selector`. 운영에서는 namespace 라벨로 opt-in하는 `Selector`를 주로 쓴다.

## Route 종류와 채널

- `HTTPRoute`, `GRPCRoute`는 Standard 채널(GA)이다. `TCPRoute`, `UDPRoute`는 Experimental 채널이라 필드가 바뀔 수 있다.
- 어떤 리소스가 Standard에 들어갔는지는 버전마다 다르다. 설치된 CRD의 annotation으로 확인한다(아래 실습).

> ⚠️ 확인 필요: `TLSRoute`가 Standard로 올라간 버전은 설치한 Gateway API 버전의 릴리스 노트로 확인한다.

## 규칙 우선순위와 hostname

- **HTTPRoute 규칙의 우선순위는 작성 순서가 아니라 구체성으로 정해진다.**
  1. Exact path
  2. 더 긴 Prefix path
  3. method 매칭 있음
  4. 헤더 매칭 개수가 많음
  5. query param 매칭 개수가 많음
  6. 그래도 같으면 생성 시각이 오래된 Route → 이름 알파벳 순
- Route의 `hostnames`는 listener의 `hostname`과 **교집합**이 있어야 붙는다. `*.example.com` listener에 `api.other.com` Route는 붙지 않는다.

## Cross-namespace 참조: ReferenceGrant

Route가 다른 namespace의 Service를 `backendRef`로 쓰거나, Gateway가 다른 namespace의 TLS Secret을 참조하려면 **참조당하는 쪽 namespace**에 ReferenceGrant가 있어야 한다. 소유자가 허락하는 구조라서 아무 팀이나 남의 Service로 트래픽을 보낼 수 없다.

## 확장: Policy Attachment

스펙에 없는 기능은 annotation 대신 별도 Policy CRD가 `targetRefs`로 Gateway나 Route를 가리켜서 붙인다.

- 표준 정책: `BackendTLSPolicy` 등
- 구현체 정책(Envoy Gateway): `ClientTrafficPolicy`, `BackendTrafficPolicy`, `SecurityPolicy`, `EnvoyExtensionPolicy`

여전히 구현체에 종속되지만, annotation과 달리 ① schema 검증 ② 객체 단위 RBAC ③ status로 적용 여부 확인이 된다.

기능마다 지원 수준이 나뉜다: **Core**(모든 구현체 필수) / **Extended**(지원하면 동일 동작) / **Implementation-specific**. "구현체를 바꿔도 그대로 돈다"는 말은 Core 범위에서만 참이다.

## GAMMA (참고)

HTTPRoute의 `parentRefs`에 Gateway 대신 **Service**를 넣으면 클러스터 내부 east-west(mesh) 라우팅이 된다(Istio, Linkerd, Cilium 등). Envoy Gateway는 north-south(외부 → 클러스터) 전용이라 GAMMA 대상이 아니다.

## Ingress → Gateway API 매핑

| Ingress | Gateway API |
| --- | --- |
| `IngressClass` | `GatewayClass` |
| Ingress의 `tls`, LB 자체 | `Gateway` listener |
| `rules[].http.paths` | `HTTPRoute.rules[].matches` |
| rewrite / redirect / header annotation | HTTPRoute filters (`URLRewrite`, `RequestRedirect`, `RequestHeaderModifier`, `ResponseHeaderModifier`, `RequestMirror`) |
| canary annotation | `backendRefs[].weight` |
| rate limit / auth annotation | Policy CRD (구현체별) |
| TCP/UDP ConfigMap | `TCPRoute` / `UDPRoute` |

변환 도구로 `kubernetes-sigs/ingress2gateway`가 있다. ingress-nginx annotation 일부는 자동 변환되지만 snippet 계열은 직접 Policy로 옮겨야 한다.

## 실습 / 예시

### GatewayClass (Envoy Gateway)

```yaml
apiVersion: gateway.networking.k8s.io/v1
kind: GatewayClass
metadata:
  name: eg
spec:
  controllerName: gateway.envoyproxy.io/gatewayclass-controller
```

### Gateway: 운영자가 listener와 인증서를 관리

```yaml
apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata:
  name: public
  namespace: infra
spec:
  gatewayClassName: eg
  listeners:
  - name: http
    protocol: HTTP
    port: 80
    allowedRoutes:
      namespaces:
        from: Same                 # 80번은 infra ns의 리다이렉트 Route만
  - name: https
    protocol: HTTPS
    port: 443
    hostname: "*.example.com"
    tls:
      mode: Terminate
      certificateRefs:
      - name: wildcard-example-com # 앱팀은 TLS를 몰라도 된다
    allowedRoutes:
      namespaces:
        from: Selector
        selector:
          matchLabels:
            gateway-access: "true"
```

### HTTP → HTTPS 리다이렉트

```yaml
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: https-redirect
  namespace: infra
spec:
  parentRefs:
  - name: public
    sectionName: http              # 특정 listener에만 붙인다
  rules:
  - filters:
    - type: RequestRedirect
      requestRedirect:
        scheme: https
        statusCode: 301
```

### 앱팀 HTTPRoute: 헤더 라우팅 + 90:10 카나리

```yaml
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: my-api
  namespace: team-a                # gateway-access=true 라벨 필요
spec:
  parentRefs:
  - name: public
    namespace: infra
    sectionName: https
  hostnames: ["api.example.com"]
  rules:
  # 헤더 매칭이 하나 더 있어서 아래 규칙보다 우선한다 (작성 순서와 무관)
  - matches:
    - path: { type: PathPrefix, value: /v1 }
      headers:
      - name: x-canary
        value: "true"
    backendRefs:
    - name: my-api-v2
      port: 8080
  - matches:
    - path: { type: PathPrefix, value: /v1 }
    backendRefs:
    - name: my-api-v1
      port: 8080
      weight: 90
    - name: my-api-v2
      port: 8080
      weight: 10
    timeouts:
      request: 10s
```

### ReferenceGrant: 다른 namespace의 Service 참조 허용

```yaml
apiVersion: gateway.networking.k8s.io/v1beta1
kind: ReferenceGrant
metadata:
  name: allow-team-a-routes
  namespace: shared-svc            # 참조 "당하는" 쪽에 만든다
spec:
  from:
  - group: gateway.networking.k8s.io
    kind: HTTPRoute
    namespace: team-a
  to:
  - group: ""
    kind: Service
```

### 상태 확인과 CRD 버전 확인

```bash
kubectl get gatewayclass                      # ACCEPTED=True
kubectl get gateway -A                        # PROGRAMMED=True, ADDRESS 할당
kubectl get httproute -A
kubectl describe httproute my-api -n team-a   # Status.Parents[].Conditions

# 설치된 Gateway API 버전과 채널
kubectl get crd gateways.gateway.networking.k8s.io \
  -o jsonpath='{.metadata.annotations}' | tr ',' '\n' | grep gateway.networking
# gateway.networking.k8s.io/bundle-version, gateway.networking.k8s.io/channel
```

## 실무 포인트

**Route status 트러블슈팅표** (status는 붙으려는 parent Gateway별로 따로 나온다)

| Condition | Reason | 원인 / 조치 |
| --- | --- | --- |
| `Accepted=False` | `NotAllowedByListeners` | `allowedRoutes`에 걸림 → namespace 라벨 확인 |
| `Accepted=False` | `NoMatchingListenerHostname` | listener hostname과 교집합 없음 |
| `Accepted=False` | `NoMatchingParent` | `sectionName`, port, Gateway 이름·namespace 오타 |
| `ResolvedRefs=False` | `RefNotPermitted` | cross-namespace 참조인데 ReferenceGrant 없음 |
| `ResolvedRefs=False` | `BackendNotFound` | Service 이름 또는 port 오류 |

Gateway는 `Accepted` → `Programmed` 순서로 본다. `Programmed=False`면 데이터 플레인(Envoy Pod, LB)이 아직 안 떴거나 실패한 것이다.

- **CRD는 Kubernetes에 내장되어 있지 않다.** Envoy Gateway Helm chart, 클라우드 애드온 등이 각자 CRD를 설치하려 하면 버전이 충돌한다. CRD 소유자를 하나로 정하고, ArgoCD라면 CRD 전용 Application을 sync-wave `-1`로 먼저 올린다.
- **GitOps 소유권 분리.** GatewayClass·Gateway·인증서는 플랫폼 repo/AppProject, HTTPRoute는 앱 Helm chart에 둔다. 앱 AppProject의 `namespaceResourceWhitelist`에 HTTPRoute만 허용해 앱팀이 Gateway를 만들지 못하게 한다.
- **Gateway 하나는 보통 LB 하나다.** Envoy Gateway는 Gateway마다 Envoy Deployment와 `type: LoadBalancer` Service를 만든다(EKS면 NLB 1개). 팀별로 Gateway를 따로 만들면 LB 비용이 늘어나므로 **공유 Gateway + `allowedRoutes`**가 기본 패턴이다.
- Gateway API는 인터페이스다. 구현체(Envoy Gateway, Istio, Cilium, NGINX Gateway Fabric, Kong, Traefik, GKE Gateway, AWS Gateway API Controller 등)가 없으면 apply해도 아무 일도 일어나지 않는다.

## 대화에서 나온 질문

**Q. 요즘 Ingress는 안 쓰고 Gateway API를 표준으로 권고하던데, 정확히 어떤 상황인가?**
A. Ingress API는 GA 그대로이고 제거 계획도 없지만 frozen이라 새 기능이 들어가지 않는다. 공식 문서는 Gateway API를 권고한다. 마이그레이션이 급해진 직접적인 이유는 ingress-nginx가 2026년 3월로 유지보수를 끝낸 것이다. annotation 의존, 권한 경계 부재, HTTP 전용, 상태 피드백 부족이라는 Ingress의 구조적 한계를 Gateway API가 역할 분리·타입 있는 필드·Policy CRD·status conditions로 해결한다.

**Q. Envoy Gateway를 보려면 Gateway API부터 알아야 하나?**
A. 그렇다. Envoy Gateway는 Gateway API의 구현체다. Gateway API 리소스를 watch해서 Envoy 설정(xDS)으로 번역하고, Gateway마다 Envoy Proxy를 띄워 설정을 push하는 control plane이다. 사용자가 다루는 입력은 Gateway API 리소스와 Envoy Gateway 정책 CRD이므로 스펙을 먼저 알아야 한다.

## 다음에 공부할 것

- [ ] Envoy Gateway 아키텍처: control plane / data plane, Gateway API → IR → xDS 번역 파이프라인
- [ ] EnvoyProxy CRD로 데이터 플레인 커스터마이즈 (EKS NLB annotation, replica, HPA, PDB)
- [ ] 정책 CRD 4종이 Envoy의 어느 부분을 건드리는지
- [ ] ingress-nginx → Envoy Gateway 마이그레이션 시나리오 (ingress2gateway 포함)
