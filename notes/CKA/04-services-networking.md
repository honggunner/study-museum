---
title: CKA 04 · 서비스와 네트워킹
date: 2026-12-07
category: CKA
tags: [CKA, Service, NetworkPolicy, Ingress, GatewayAPI, CoreDNS]
summary: 도메인 3(20%). Service 타입과 port·targetPort, DNS 이름 규칙, NetworkPolicy AND/OR 함정과 DNS 허용, Ingress에서 Gateway API로
---

## TL;DR

- Service는 selector로 Pod를 고르고, EndpointSlice가 실제 목적지 목록이다. **엔드포인트가 비면 selector부터** 의심한다.
- NetworkPolicy의 `from` 안에서 **같은 `-` 항목에 namespaceSelector와 podSelector를 같이 쓰면 AND, 따로 쓰면 OR**.
- Egress default deny를 걸면 **DNS(53)도 막힌다**. 세트로 열어 준다.
- Gateway API: GatewayClass(인프라) → Gateway(운영자, 리스너) → HTTPRoute(앱 팀, 경로·가중치).

## Service

| 타입 | 접근 범위 | 메모 |
| --- | --- | --- |
| ClusterIP | 클러스터 내부 | 기본값. 가상 IP라 ping은 의미 없음 |
| NodePort | 모든 노드 IP:30000~32767 | ClusterIP 포함 |
| LoadBalancer | 외부 LB | NodePort 포함, 클라우드 컨트롤러 필요 |
| ExternalName | DNS CNAME | 프록시 없음 |
| Headless (`clusterIP: None`) | Pod IP를 DNS로 직접 | StatefulSet과 짝 |

```bash
k expose deployment api --port=80 --target-port=8080 --name=api
k get endpointslices -l kubernetes.io/service-name=api
```

- `externalTrafficPolicy: Local` → 클라이언트 IP 보존, Pod 없는 노드는 트래픽 버림.
- Service CIDR: kube-apiserver의 `--service-cluster-ip-range`. Pod CIDR: controller-manager `--cluster-cidr` 또는 CNI 설정.
- kube-proxy가 Service 규칙을 만드는 원리는 [kube-proxy·EndpointSlice·eBPF 노트](#/note/Kubernetes-kube-proxy-endpointslice-ebpf).

## DNS

```text
<service>.<namespace>.svc.cluster.local
<pod-name>.<headless-service>.<namespace>.svc.cluster.local   # StatefulSet
```

- 같은 네임스페이스면 `orders`, 다른 네임스페이스면 최소 `orders.backend`.
- CoreDNS 설정은 `kube-system`의 ConfigMap `coredns`(Corefile). 특정 도메인 포워딩:

```text
corp.example.com:53 {
    errors
    cache 30
    forward . 10.0.0.53
}
```

## NetworkPolicy

```yaml
# 1) prod 네임스페이스 ingress default deny
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: { name: default-deny-ingress, namespace: prod }
spec:
  podSelector: {}
  policyTypes: [Ingress]
---
# 2) team=web 네임스페이스의 app=frontend Pod만 db:5432 허용 (AND)
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: { name: allow-frontend, namespace: prod }
spec:
  podSelector: { matchLabels: { app: db } }
  policyTypes: [Ingress]
  ingress:
  - from:
    - namespaceSelector: { matchLabels: { team: web } }
      podSelector: { matchLabels: { app: frontend } }
    ports:
    - { protocol: TCP, port: 5432 }
---
# 3) egress를 막았다면 DNS 허용
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: { name: allow-dns, namespace: prod }
spec:
  podSelector: {}
  policyTypes: [Egress]
  egress:
  - to:
    - namespaceSelector: { matchLabels: { kubernetes.io/metadata.name: kube-system } }
      podSelector: { matchLabels: { k8s-app: kube-dns } }
    ports:
    - { protocol: UDP, port: 53 }
    - { protocol: TCP, port: 53 }
```

- 정책은 **허용 규칙의 합집합**이다. 거부 규칙은 없다.
- 실제 차단은 CNI가 한다. Flannel 단독처럼 지원하지 않는 CNI에서는 효과가 없다.
- 검증은 같은 레이블을 단 임시 Pod로: `k run t --rm -it --restart=Never --image=busybox:1.36 -l app=frontend -n web -- wget -qO- -T 3 db.prod:5432`

## Ingress

```bash
k create ingress shop --class=nginx --rule="shop.example.com/*=shop:80,tls=shop-tls"
k create secret tls shop-tls --cert=tls.crt --key=tls.key
```

- ADDRESS가 비어 있으면: Ingress Controller가 있는지, `ingressClassName`이 맞는지 (`k get ingressclass`).
- `pathType`: Exact / Prefix / ImplementationSpecific.

## Gateway API

```yaml
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata: { name: api, namespace: shop }
spec:
  parentRefs:
  - { name: public-gw, namespace: infra }
  hostnames: ["api.example.com"]
  rules:
  - matches:
    - path: { type: PathPrefix, value: / }
    backendRefs:
    - { name: api-v1, port: 80, weight: 90 }
    - { name: api-v2, port: 80, weight: 10 }
```

| 증상(Route status) | 원인 | 해결 |
| --- | --- | --- |
| `NotAllowedByListeners` | 리스너 `allowedRoutes.namespaces.from: Same`(기본) | `All` 또는 `Selector` |
| `RefNotPermitted` | 다른 네임스페이스 Service 참조 | 대상 네임스페이스에 ReferenceGrant |
| `NoMatchingParent` | parentRefs 이름·네임스페이스·sectionName 오타 | 확인 후 수정 |

## 다음에 공부할 것

- [ ] Ingress 하나를 Gateway + HTTPRoute로 옮겨 보기
- [ ] Calico를 설치하고 default deny → 단계별 허용 실습
