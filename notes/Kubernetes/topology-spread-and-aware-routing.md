---
title: 같은 AZ끼리 통신하기 — TSC, podAffinity, Topology Aware Routing, trafficDistribution
date: 2026-12-02
category: Kubernetes
tags: [TSC, Topology Aware Routing, trafficDistribution, podAffinity, AZ]
summary: Pod를 어디에 배치할지(TSC, podAffinity)와 요청을 어느 Pod로 보낼지(Topology Aware Routing, PreferSameZone)는 다른 계층이다. 둘을 함께 써야 가용성과 AZ 간 비용 절감을 동시에 얻는다
---

## TL;DR
- **TSC는 배치**(Pod를 AZ에 고르게), **Topology Aware Routing은 라우팅**(같은 AZ Pod로 우선 전달)이다. 짝꿍처럼 같이 쓴다.
- **podAffinity만으로는 AZ 간 트래픽이 줄지 않는다.** kube-proxy는 배치와 상관없이 EndpointSlice 전체에서 랜덤으로 고르기 때문이다.
- 최신 방식은 Service의 `trafficDistribution: PreferSameZone`이다(`PreferClose`의 새 이름). 노드 단위인 `PreferSameNode`도 있다. 1.34 beta, 1.35 GA.

## 두 계층

| 계층 | 설정 | 하는 일 |
|------|------|---------|
| 배치 | TSC | 같은 앱 Pod를 구역별로 고르게 분산 |
| | podAffinity | 다른 앱 Pod 근처에 배치 |
| | podAntiAffinity | 다른/같은 앱 Pod와 떨어져 배치 |
| 라우팅 | Topology Aware Routing / trafficDistribution | Service 트래픽을 같은 AZ(노드) Pod로 우선 전달 |
| | internalTrafficPolicy: Local | 같은 노드 Pod로만 전달 (없으면 드랍) |
| | Service Mesh locality LB | L7 요청 단위로 가까운 Pod 우선 |

구역은 노드 레이블로 나눈다: `topology.kubernetes.io/region`, `topology.kubernetes.io/zone`, `kubernetes.io/hostname`

## TSC (Topology Spread Constraints)

`maxSkew`는 **가장 많은 구역과 가장 적은 구역의 Pod 개수 차이 허용치**다.

```text
현재 2a=3, 2b=2, 2c=2 / maxSkew 1 / 7번째 Pod 배치
 2a에 놓으면 4,2,2 → 차이 2 ❌
 2b에 놓으면 3,3,2 → 차이 1 ✅
 2c에 놓으면 3,2,3 → 차이 1 ✅
```

| 필드 | 의미 |
|------|------|
| `topologyKey` | 구역을 나누는 노드 레이블 |
| `labelSelector` | 어떤 Pod를 셀지 (보통 자기 자신) |
| `whenUnsatisfiable` | `DoNotSchedule`(Pending) / `ScheduleAnyway`(노력만) |
| `matchLabelKeys` | `pod-template-hash`를 넣어 같은 버전끼리만 센다 |
| `minDomains` | 최소 구역 수 |

**podAntiAffinity와 차이:** antiAffinity로 AZ당 1개만 허용하면 replicas 6, AZ 3개일 때 3개가 Pending이 된다. TSC는 2-2-2로 고르게 배치한다. AZ 분산은 TSC가 표준이다.

## podAffinity

"이 앱 Pod를 저 앱 Pod 근처에 둬라"라는 설정이다. 쓸 만한 경우는 다음과 같다.
- Service를 거치지 않고 Pod IP로 직접 통신할 때 (Headless, StatefulSet)
- 호출 대상 Pod가 적고 특정 AZ에만 있을 때
- 노드 단위로 붙여야 할 때 (로컬 캐시 옆에 앱 배치)

일반 마이크로서비스라면 **양쪽 다 TSC + 호출받는 Service에 Topology Aware Routing**이 정석이고, podAffinity는 대개 필요 없다. 대규모 클러스터에서는 스케줄링 비용이 크다. `required`는 영구 Pending과 배포 순서 문제를 만들 수 있어 `preferred`를 기본으로 쓴다.

## Topology Aware Routing

### 왜 필요한가
kube-proxy는 AZ를 고려하지 않고 랜덤으로 고른다. AZ가 3개면 약 2/3이 다른 AZ로 간다. AWS는 AZ 간 데이터 전송에 양방향으로 과금한다(대략 GB당 $0.01씩).

> ⚠️ 확인 필요: AZ 간 전송 단가는 리전별 요금표에서 확인한다.

### 동작
```text
① Service에 설정
② EndpointSlice Controller가 각 Pod에 hints.forZones(또는 forNodes) 기록
③ kube-proxy가 자기 노드의 AZ용 hint가 붙은 Pod만 규칙에 넣음
④ 같은 AZ Pod로 전달. 해당 AZ에 Pod가 없으면 전체로 fallback
```

### 설정 방식 비교

| | `topology-mode: Auto` (annotation) | `trafficDistribution: PreferSameZone` |
|---|---|---|
| 분배 | AZ별 노드 CPU 용량에 비례 | 같은 AZ에 ready Pod가 있으면 무조건 거기로 |
| 안전장치 | Pod가 적거나 불균형하면 hint를 안 붙임 | 같은 AZ에 Pod가 0개일 때만 fallback |
| 장점 | 과부하 위험 낮음 | 예측 가능 |
| 단점 | 켜놨는데 동작 안 하는 경우가 많음 | 불균형하면 과부하 → **TSC 필수** |

둘 다 설정하면 annotation이 우선한다.

### trafficDistribution 값

| 값 | 의미 | 상태 |
|----|------|------|
| `PreferClose` | 같은 AZ 우선 | 옛 이름. `PreferSameZone`과 동일 |
| `PreferSameZone` | 같은 AZ 우선 | 1.33 alpha → 1.34 beta(기본 활성) → 1.35 GA |
| `PreferSameNode` | 같은 노드 우선 | 1.33 alpha → 1.34 beta(기본 활성) → 1.35 GA |

EKS 1.34 이상이면 `PreferSameZone`/`PreferSameNode`, 그 이하면 `PreferClose`를 쓴다.

> ⚠️ 확인 필요: `PreferSameNode`에서 같은 노드에 Pod가 없을 때 같은 AZ를 먼저 찾는지, 바로 클러스터 전체로 가는지는 공식 문서에서 확인한다.

### PreferSameNode vs internalTrafficPolicy: Local

| | `internalTrafficPolicy: Local` | `PreferSameNode` |
|---|---|---|
| 같은 노드에 Pod 없음 | **드랍** | 다른 노드로 fallback |
| 용도 | 반드시 로컬이어야 할 때 | DaemonSet 에이전트(OTel Collector, 로컬 캐시) 호출 |

`Local`은 에이전트 Pod가 재시작되는 몇 초 동안 그 노드의 요청이 전부 드랍된다. `PreferSameNode`가 더 안전하다.

## 실습 / 예시

```yaml
# orders Deployment: AZ와 노드 기준으로 분산
apiVersion: apps/v1
kind: Deployment
metadata:
  name: orders
spec:
  replicas: 6
  selector:
    matchLabels:
      app: orders
  template:
    metadata:
      labels:
        app: orders
    spec:
      topologySpreadConstraints:
        - maxSkew: 1
          topologyKey: topology.kubernetes.io/zone
          whenUnsatisfiable: DoNotSchedule
          labelSelector:
            matchLabels:
              app: orders
          matchLabelKeys:
            - pod-template-hash
        - maxSkew: 1
          topologyKey: kubernetes.io/hostname
          whenUnsatisfiable: ScheduleAnyway
          labelSelector:
            matchLabels:
              app: orders
      containers:
        - name: orders
          image: my-registry.example.com/orders:1.0.0
---
# orders Service: 같은 AZ Pod로 우선 전달
apiVersion: v1
kind: Service
metadata:
  name: orders
spec:
  selector:
    app: orders
  ports:
    - port: 80
      targetPort: 8080
  trafficDistribution: PreferSameZone
```

```yaml
# podAffinity (필요한 경우만): checkout을 orders가 있는 AZ에 우선 배치
affinity:
  podAffinity:
    preferredDuringSchedulingIgnoredDuringExecution:
      - weight: 100
        podAffinityTerm:
          labelSelector:
            matchLabels:
              app: orders
          topologyKey: topology.kubernetes.io/zone
```

```bash
# hints가 실제로 붙었는지 확인
kubectl get endpointslices -l kubernetes.io/service-name=orders -o yaml | grep -A3 hints
```

## 실무 포인트
- **Routing만 켜고 TSC가 없으면 과부하가 난다.** 예: orders가 2a=1, 2b=4이고 checkout이 2a=5면, 2a의 orders Pod 1개에 트래픽이 몰린다.
- **TSC는 생성 시점에만 적용된다.** 스케일 인이나 장애 이후 불균형은 Descheduler로 재조정한다.
- **롤링 업데이트 꼬임:** `matchLabelKeys: [pod-template-hash]`를 넣는다.
- **`DoNotSchedule` + AZ 장애:** 장애 AZ가 구역으로 계속 계산되면 남은 AZ에 재배치가 막힐 수 있다. 가용성 최우선 앱은 `ScheduleAnyway`를 검토한다.
- **Auto Mode:** 내장 Karpenter는 TSC와 podAffinity를 보고 필요한 AZ에 노드를 띄운다. 단, NodeClass 서브넷에 그 AZ가 없으면 영구 Pending이다. 노드 교체가 잦아 AZ별 분포가 흔들리므로 TSC가 더 중요하다. ([EKS Auto Mode 노트](#/note/AWS-eks-auto-mode))
- **연결 단위 한계:** TAR도 kube-proxy 기반이라 L4 연결 단위로 분산된다. 요청 단위 locality가 필요하면 Service Mesh locality LB를 쓴다.

> ⚠️ 확인 필요: Auto Mode에서 trafficDistribution이 지원되는지 공식 문서에 명시된 내용은 확인하지 못했다. 테스트 클러스터에서 EndpointSlice hints로 검증한다.

## 대화에서 나온 질문

**Q. TSC랑 Topology Aware Routing은 다른 건가?**
A. 다르다. TSC는 Pod를 **어디에 배치할지**(스케줄러, Pod spec), Topology Aware Routing은 요청을 **어느 Pod로 보낼지**(kube-proxy, Service)를 정한다. 매장을 동네마다 고르게 여는 것과 손님을 가까운 매장으로 안내하는 것의 차이다. 매장이 고르게 있어야 안내가 의미 있으므로 같이 쓴다.

**Q. Pod끼리 같은 AZ를 우선하는 설정(podAffinity)과 TAR은 뭐가 다른가?**
A. podAffinity는 배치 계층이라 "가까이 있게"만 만든다. kube-proxy는 배치와 무관하게 랜덤으로 보내므로 podAffinity만으로는 AZ 간 트래픽이 줄지 않는다. 실제로 가까운 데로 보내려면 라우팅 계층인 TAR이 필요하다.

**Q. trafficDistribution PreferSameZone은 뭔가?**
A. Topology Aware Routing을 설정하는 최신 spec 필드 값이다. `PreferClose`의 새 이름이고, 노드 단위인 `PreferSameNode`와 함께 1.34에서 beta(기본 활성), 1.35에서 GA가 됐다.

## 다음에 공부할 것
- [ ] ALB cross-zone load balancing과 ALB → Pod 구간의 AZ 간 비용
- [ ] AZ 간 트래픽 측정 (Cost Explorer, VPC Flow Logs)
- [ ] Descheduler와 Auto Mode에서의 필요성
- [ ] StatefulSet + EBS(AZ 고정)와 TSC의 관계
- [ ] PDB와 Auto Mode 노드 교체 보호
