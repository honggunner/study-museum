---
title: Service는 어떻게 동작하나 — kube-proxy, EndpointSlice, eBPF
date: 2026-12-02
category: Kubernetes
tags: [kube-proxy, EndpointSlice, eBPF, Cilium, Service]
summary: 어디에도 없는 ClusterIP가 실제 Pod로 연결되는 원리(iptables DNAT, conntrack), Pod 목록을 담는 EndpointSlice, 그리고 kube-proxy를 대체하는 eBPF 방식의 차이 정리
---

## TL;DR
- Service의 `selector`는 **트래픽을 받는 쪽(목적지) Pod**를 고른다. 호출하는 쪽 Pod에는 레이블이 필요 없다.
- EndpointSlice Controller가 selector와 readiness를 보고 **현재 Ready인 Pod IP 목록(EndpointSlice)**을 만든다. kube-proxy가 이를 읽어 각 노드 커널에 **DNAT 규칙**을 쓴다.
- iptables 방식은 규칙 탐색이 O(n)이고 패킷마다 NAT를 한다. **eBPF(Cilium 등)는 connect() 시점에 해시 Map으로 O(1) 조회해 목적지를 한 번만 바꾼다.**

> 용어: 이 노트에서 **Service**는 k8s Service 오브젝트만 뜻한다. 워크로드는 **앱/Pod**라고 부른다.

## 누가 누구를 고르나

```text
[checkout Pod]  ──호출──▶  [orders Service]  ──전달──▶  [orders Pod ×3]
  클라이언트                  안내 데스크                   실제로 일하는 서버
  labels:                     selector:                     labels:
    app: checkout               app: orders  ─── 매칭 ───▶    app: orders
```

- Service **이름**(`orders`, DNS 이름이 됨)과 **selector 레이블**(`app: orders`)은 관례상 같게 지을 뿐 완전히 별개다.
- checkout 앱은 Service 이름이나 ClusterIP만 알면 된다. 뒤의 orders Pod가 재배포로 IP가 바뀌어도 Service가 계속 추적한다.

## EndpointSlice

### 관계도

```text
 [Deployment: orders] → [ReplicaSet] → [Pod][Pod][Pod]  labels: app=orders
                                           ▲
 [Service: orders] ◀── watch ── [EndpointSlice Controller]
   selector: app=orders                    │ selector로 Pod 조회 + Ready 확인
        │ ownerReference                   ▼
 [EndpointSlice: orders-abc12]  ← 결과 기록 (label: kubernetes.io/service-name=orders)
        │ watch
        ├──▶ kube-proxy (모든 노드)  → 커널 규칙 갱신
        ├──▶ CoreDNS                → Headless Service일 때 Pod IP 응답
        ├──▶ AWS LB Controller      → ALB Target 등록/해제
        └──▶ Service Mesh           → 라우팅 테이블 갱신
```

- Service와 Pod 사이에는 **직접 연결이 없다.** 레이블과 selector로 느슨하게 매칭된다.
- Service는 조건(검색어)이고, EndpointSlice는 그 **검색 결과(주소록)**다.

### 주요 필드

| 필드 | 의미 |
|------|------|
| `addresses` | Pod IP |
| `conditions.ready` | 트래픽을 받아도 되는가. **kube-proxy는 ready=true만 규칙에 넣는다** |
| `conditions.serving` | 종료 중이어도 readiness는 통과 중인가 |
| `conditions.terminating` | 종료 중인 Pod인가 |
| `zone`, `nodeName` | Topology Aware Routing, externalTrafficPolicy 등에 사용 |
| `hints.forZones` / `hints.forNodes` | 어느 AZ/노드의 클라이언트가 이 Pod를 쓸지 ([TSC·Topology Aware Routing 노트](#/note/Kubernetes-topology-spread-and-aware-routing)) |

### 왜 Slice인가
옛 `Endpoints` 오브젝트는 Pod IP 전체를 한 오브젝트에 담았다. Pod 5,000개짜리 Service라면 Pod 하나만 바뀌어도 거대한 오브젝트 전체가 모든 노드의 kube-proxy로 다시 전송됐다. EndpointSlice는 **기본 100개 단위로 쪼개서** 바뀐 조각만 전송한다.

## kube-proxy: ClusterIP를 실제로 동작하게 하기

ClusterIP(`172.20.15.3`)는 **어떤 네트워크 카드에도 붙어 있지 않은 가상 IP**다. kube-proxy가 각 노드 커널에 규칙을 써서 이 IP로 가는 패킷의 목적지를 실제 Pod IP로 바꾼다(DNAT).

### iptables 규칙 구조

```text
KUBE-SERVICES     : 172.20.15.3:80 → KUBE-SVC-ORDERS
KUBE-SVC-ORDERS   : probability 0.333 → SEP-AAA
                    probability 0.500 → SEP-BBB
                    나머지           → SEP-CCC      (결과적으로 1/3씩 균등)
KUBE-SEP-AAA      : DNAT → 10.0.1.11:8080
```

### 패킷의 여정

```text
① checkout Pod: connect(172.20.15.3:80)
② veth를 거쳐 노드 커널로
③ netfilter nat 테이블에서 DNAT → 10.0.2.7:8080
④ conntrack에 "이 연결은 사실 10.0.2.7" 기록
⑤ VPC 라우팅으로 orders Pod 도착
⑥ 응답: 10.0.2.7 → checkout
⑦ conntrack을 보고 출발지를 172.20.15.3으로 되돌림 (역 NAT)
⑧ checkout은 ClusterIP에서 답이 왔다고 인식
```

⑦이 없으면 checkout 앱의 TCP 스택이 모르는 IP의 응답이라 버린다. **conntrack은 Service 통신의 필수 요소**다.

### iptables 방식의 한계

| 문제 | 설명 |
|------|------|
| 선형 탐색 O(n) | Service가 많으면 패킷마다 수만 줄을 훑는다 |
| 전체 재작성 | Pod 하나만 바뀌어도 규칙 전체를 다시 쓴다 |
| conntrack 고갈 | `nf_conntrack: table full, dropping packet` |
| 디버깅 난이도 | 수만 줄 규칙에서 원인을 찾기 어렵다 |

모드도 진화해 왔다. userspace(제거) → iptables → IPVS(해시 탐색, 최근 deprecated) → nftables(iptables 후속, 최근 GA).

> ⚠️ 확인 필요: IPVS deprecated와 nftables GA의 정확한 버전은 k8s 릴리스 노트에서 확인한다.

## eBPF

**리눅스 커널 안에서 안전하게 실행되는 작은 프로그램**이다. 커널 모듈이나 재컴파일 없이 커널 동작을 바꾸거나 관찰할 수 있다.

| Lambda에 비유하면 | eBPF |
|------------------|------|
| 이벤트에 함수를 붙임 | 패킷 도착, syscall, 함수 진입 같은 **커널 hook**에 프로그램을 붙임 |
| 샌드박스 실행 | **Verifier**가 무한루프나 잘못된 메모리 접근을 검사한 뒤에만 로드 → 커널이 죽지 않음 |
| DynamoDB에 상태 저장 | **eBPF Map**(커널 안 key-value)에 상태 저장 |

### 왜 핫한가

| 분야 | 예시 |
|------|------|
| 네트워킹 | Cilium(kube-proxy 대체), **AWS VPC CNI Network Policy** |
| 관측 | Hubble, Pixie, Grafana Beyla. 코드 수정 없이 HTTP·DNS·TCP 관측 |
| 보안 | Falco, Tetragon, **GuardDuty EKS Runtime Monitoring** |

### kube-proxy(iptables) vs eBPF(Cilium)

```text
iptables: connect() → 패킷 생성 → [netfilter] 패킷마다 DNAT + conntrack → 응답마다 역NAT
eBPF    : connect() 순간 [cgroup/connect4 hook] Map 조회 → 소켓 목적지를 Pod IP로 교체
          → 이후 패킷은 처음부터 Pod IP로 생성 (Pod 간 통신은 NAT·conntrack 불필요)
```

| 항목 | kube-proxy (iptables) | eBPF |
|------|----------------------|------|
| 규칙 탐색 | O(n) | 해시 Map O(1) |
| 변경 반영 | 전체 재작성 | Map 항목만 증분 갱신 |
| NAT 시점 | 패킷마다 | connect() 시 1회 |
| 관측성 | 카운터 정도 | Pod 간 flow, L7 가시성 |
| 요구사항 | 거의 모든 커널 | 최신 커널 |
| 운영 | 익숙하고 단순 | 새 스택 학습 필요 |

Service가 수백 개 이하라면 성능 차이는 체감하기 어렵다. 이때 eBPF의 진짜 가치는 관측성과 보안이다.

## 실습 / 예시

```bash
# Service 뒤에 어떤 Pod가 있는지
kubectl get endpointslices -l kubernetes.io/service-name=orders -o yaml

# "Service가 안 돼요" 트러블슈팅
kubectl get svc orders -o jsonpath='{.spec.selector}'
kubectl get pods -l app=orders          # 0개면 레이블 오타
kubectl describe pod <orders-pod>       # Readiness probe failed 확인

# (셀프 관리 노드에서) kube-proxy 규칙 보기
iptables-save -t nat | grep KUBE-SVC
```

selector 없는 Service로 클러스터 밖 DB를 감싸기:

```yaml
apiVersion: v1
kind: Service
metadata:
  name: legacy-db
spec:
  ports:
    - port: 5432
---
apiVersion: discovery.k8s.io/v1
kind: EndpointSlice
metadata:
  name: legacy-db-1
  labels:
    kubernetes.io/service-name: legacy-db
addressType: IPv4
ports:
  - port: 5432
endpoints:
  - addresses: ["10.20.0.15"]
```

종료 시 레이스 컨디션 방지:

```yaml
spec:
  terminationGracePeriodSeconds: 60
  containers:
    - name: orders
      lifecycle:
        preStop:
          sleep:
            seconds: 15
```

## 실무 포인트
- **kube-proxy는 L4, 연결 단위 분산이다.** HTTP keep-alive나 gRPC 장기 연결은 Pod를 늘려도 새 Pod로 트래픽이 안 갈 수 있다. L7 분산(Service Mesh, gRPC client-side LB)이 필요하다.
- **배포 때마다 5xx가 소량 난다면** 종료 레이스 컨디션을 의심한다. EndpointSlice 반영·ALB deregister와 SIGTERM이 동시에 진행되므로 preStop sleep으로 시간을 번다.
- **Service 장애 1순위 원인은 레이블 오타**다. EndpointSlice가 비어 있는지부터 본다.
- **Auto Mode**에서는 kube-proxy 기능이 노드에 내장돼 Cilium으로 데이터플레인을 바꾸기 어렵다. eBPF 기반 Network Policy(VPC CNI)는 쓸 수 있다. ([EKS Auto Mode 노트](#/note/AWS-eks-auto-mode))

## 대화에서 나온 질문

**Q. "checkout 앱은 172.20.15.3:80(또는 orders)만 알면 된다"가 맞나? checkout Pod에 orders 레이블이 있어야 Service가 추적하는 것 아닌가?**
A. 맞는 말이다. 다만 레이블이 필요한 쪽은 **목적지인 orders Pod**다. Service의 selector는 트래픽을 받을 Pod를 고르는 조건이고, 호출하는 checkout Pod는 Service 이름만 알면 되는 손님이다. Service 이름과 selector 레이블 값은 관례상 같게 지을 뿐 별개다.

**Q. kube-proxy와 eBPF는 뭐가 다른가?**
A. kube-proxy(iptables)는 netfilter에서 패킷마다 규칙을 선형 탐색해 DNAT하고 conntrack으로 되돌린다. eBPF 방식은 connect() 시스템콜 시점에 해시 Map을 조회해 소켓 목적지 자체를 Pod IP로 바꾼다. 그래서 대규모에서 빠르고 conntrack 부담이 적다.

## 다음에 공부할 것
- [ ] conntrack 테이블 고갈 확인과 대응
- [ ] eBPF Verifier가 검사하는 것, XDP hook
- [ ] VPC CNI Network Policy의 eBPF 구현
- [ ] gRPC 장기 연결 부하 분산 해법
