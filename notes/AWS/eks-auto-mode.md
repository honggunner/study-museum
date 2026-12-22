---
title: EKS Auto Mode 딥다이브 — 노드와 Add-on 운영을 AWS에 넘기기
date: 2026-12-02
category: AWS
tags: [EKS, Auto Mode, Karpenter, NodePool, 운영]
summary: Control Plane뿐 아니라 노드·Karpenter·LB Controller·EBS CSI·VPC CNI까지 AWS가 운영하는 EKS Auto Mode의 구조, 책임 분담, NodePool/NodeClass 설정과 트레이드오프 정리
---

## TL;DR
- Auto Mode는 **Data Plane(노드)과 핵심 Add-on 운영까지 AWS가 맡는 EKS 모드**다. 나는 NodePool 정책과 워크로드만 관리한다.
- AWS API를 부르는 **클러스터 레벨 컨트롤러**(Karpenter, LB Controller, EBS CSI Controller)는 클러스터 밖(off-cluster)에서, 노드를 직접 만져야 하는 **노드 레벨 에이전트**(VPC CNI, kube-proxy, CoreDNS, EBS CSI 노드 기능)는 노드 OS의 데몬으로 돈다. 그래서 `kube-system`이 거의 비어 있다.
- 노드는 Bottlerocket 기반의 Immutable 노드다. SSH가 안 되고 최대 21일마다 교체된다. **PDB, preStop, TSC가 사실상 필수**다.

## 책임 분담

| 영역 | 기존 EKS | Auto Mode |
|------|----------|-----------|
| Control Plane | AWS | AWS |
| 노드 프로비저닝·스케일링 | 나 (MNG/CA/Karpenter) | **AWS** (내장 Karpenter) |
| 노드 OS·AMI 패치 | 나 | **AWS** (노드 교체 방식) |
| VPC CNI, kube-proxy, CoreDNS | 나 (Add-on 버전 관리) | **AWS** |
| EBS CSI, LB Controller | 나 (Helm + IRSA) | **AWS** |
| Pod Identity Agent | 나 | **AWS** |
| 노드 장애 감지·복구 | 나 | **AWS** (Node Monitoring Agent + Auto Repair) |
| Spot 중단 처리 | 나 (SQS + EventBridge) | **AWS** |
| **NodePool 정책, 워크로드, PDB, 앱 보안** | 나 | **나** |

> 발표 한 줄: "클러스터 운영자"에서 "정책 설계자"로. 무엇을 띄울지는 내가 정하고, 어떻게 띄우고 유지할지는 AWS가 맡는다.

## 왜 어떤 건 off-cluster이고 어떤 건 노드 데몬인가

쿠버네티스 API Server는 **의도(desired state)만 저장**한다. 실제 작업은 컨트롤러와 에이전트가 한다.

| 종류 | 하는 일 | 어디서 돌아야 하나 | Auto Mode |
|------|---------|-------------------|-----------|
| 클러스터 레벨 컨트롤러 | API Server를 watch하고 **AWS API 호출** | 어디서든 됨 | **off-cluster** (AWS가 운영) |
| 노드 레벨 에이전트 | **그 노드의 커널·네트워크·디스크 조작** | 반드시 각 노드 위 | **노드 OS 데몬**으로 내장 |

```text
본사 관제센터 (어디서든 API로 지시)      각 층 설비 담당 (그 층에 있어야 배관을 만짐)
 ├─ Karpenter                             ├─ VPC CNI
 ├─ AWS Load Balancer Controller          ├─ kube-proxy
 └─ EBS CSI Controller                    ├─ CoreDNS
                                          └─ EBS CSI Node (포맷·마운트)
```

### 컴포넌트별 역할

**Karpenter: 노드를 만들고 없앤다**
- Scheduler는 **있는 노드**에만 Pod를 배치한다. 자리가 없으면 Pod는 Pending으로 남는다.
- Karpenter가 Pending Pod의 요구사항(CPU, 메모리, arch, AZ, Spot 여부)을 보고 가장 적합한 인스턴스를 `CreateFleet`으로 띄운다.
- Consolidation(노드 합치기), Drift(설정·AMI 변경 시 교체), Expiration(수명), Spot 중단 대응까지 한다.
- 셀프 운영할 때의 **닭과 달걀 문제**(Karpenter Pod를 띄울 전용 MNG가 필요함)가 Auto Mode에서는 사라진다. 노드 0대 클러스터도 가능하다.

**AWS Load Balancer Controller: Ingress/Service를 실제 ALB/NLB로 만든다**
- Ingress를 보고 ALB, Listener, Rule, Target Group을 만들고, **Pod IP를 Target으로 등록·해제**한다.
- 롤링 업데이트 때마다 Target 동기화가 일어나므로, 컨트롤러가 죽은 상태에서 배포하면 장애가 날 수 있다.

**EBS CSI: 디스크를 만들고 붙인다** (두 부분으로 나뉨)
- Controller: `CreateVolume`, `AttachVolume` (AWS API) → off-cluster
- Node: 블록 디바이스 포맷, 노드에 마운트, Pod 경로로 bind mount → 노드 데몬
- EBS는 AZ에 묶이므로 StorageClass에 `WaitForFirstConsumer`를 쓴다.

**VPC CNI: Pod에 VPC IP를 준다**
- ENI의 Secondary IP(또는 Prefix)를 Pod에 할당한다. 오버레이 없이 Pod가 VPC IP를 그대로 쓴다.
- 운영 이슈: 서브넷 IP 고갈, 인스턴스별 Max Pods 제한(→ Prefix Delegation)

**kube-proxy: Service의 ClusterIP를 실제로 동작하게 한다**
- 어디에도 붙어 있지 않은 가상 IP(ClusterIP)를 노드 커널 규칙(DNAT)으로 실제 Pod IP로 바꾼다. 자세한 내용은 [kube-proxy·EndpointSlice·eBPF 노트](#/note/Kubernetes-kube-proxy-endpointslice-ebpf)를 참고한다.

**CoreDNS: Service 이름을 ClusterIP로 바꾼다**
- `orders.default.svc.cluster.local` → `172.20.15.3`
- 기존에는 Deployment 2개 Pod가 클러스터 전체 DNS를 처리해서 병목이 되거나 VPC DNS의 패킷 제한에 걸리는 일이 많았다.
- Auto Mode에서는 각 노드의 데몬으로 돌아 NodeLocal DNSCache와 비슷한 구조가 된다.

> ⚠️ 확인 필요: Auto Mode의 DNS·kube-proxy 기능이 노드에서 정확히 어떤 방식(iptables/nftables 등)으로 구현돼 있는지는 공식 문서에서 상세히 확인하지 못했다.

### 요청 하나의 일생

```text
[사용자] → [ALB] ← LB Controller가 생성, Target에 Pod IP 등록
            ↓
        [checkout Pod 10.0.1.11] ← VPC CNI가 IP 부여
            │ orders Service 호출
            ├─ DNS: orders → 172.20.8.9
            ├─ kube-proxy 규칙: 172.20.8.9 → 10.0.2.30
            ↓
        [orders Pod 10.0.2.30]
            └─ /data → EBS CSI가 만들고 붙인 볼륨

트래픽 폭증 → Pod 증설 → Pending → Karpenter가 EC2 추가
```

## Compute: NodePool과 NodeClass

```text
NodePool (karpenter.sh/v1)              ← 어떤 노드를 쓸까 (인스턴스 조건, 용량 타입, 수명, 중단 정책)
   └─ nodeClassRef
        NodeClass (eks.amazonaws.com/v1) ← 어떤 AWS 환경에 띄울까 (서브넷, SG, IAM Role, 디스크)
```

- 셀프 Karpenter의 `EC2NodeClass`(karpenter.k8s.aws) 대신 **`NodeClass`(eks.amazonaws.com)**를 쓴다.
- 인스턴스 레이블 prefix도 `karpenter.k8s.aws/instance-*`가 아니라 **`eks.amazonaws.com/instance-*`**다. 마이그레이션할 때 가장 자주 놓친다.

### 내장 NodePool

| NodePool | 용도 | 특징 |
|----------|------|------|
| `general-purpose` | 일반 워크로드 | C/M/R 계열, On-Demand, amd64 |
| `system` | 클러스터 핵심 Add-on | `CriticalAddonsOnly` taint, amd64 + arm64 |

내장 NodePool을 끄고 Spot용, GPU용, 팀별 NodePool을 직접 만드는 경우가 많다.

> ⚠️ 확인 필요: 내장 NodePool의 정확한 인스턴스 계열·세대 조건은 바뀔 수 있으니 공식 문서에서 확인한다.

### NodeClass로 할 수 없는 것
- 커스텀 AMI, userData, Launch Template
- 노드 부팅 스크립트로 하는 커널 파라미터 튜닝

### Immutable 노드
- Bottlerocket 기반 AWS 전용 AMI를 쓴다. Root FS는 읽기 전용이고 SELinux는 enforcing이다. **SSH/SSM 접속이 불가능**하다.
- 노드 수명은 최대 21일(기본 `expireAfter` 336h = 14일)이다.
- 새 AMI가 나오면 패치하지 않고 **노드를 교체**한다(Drift). 교체할 때는 PDB와 Disruption Budget을 존중한다.

## Networking·LB·Storage 요약

| 영역 | Auto Mode 방식 | 셀프 운영과의 차이 |
|------|---------------|-------------------|
| Custom Networking | NodeClass `podSubnetSelectorTerms` | ENIConfig CRD 불필요 |
| Network Policy | NodeClass `networkPolicy` | VPC CNI의 eBPF 기반 엔진 |
| ALB | IngressClass `controller: eks.amazonaws.com/alb` + `IngressClassParams` | 셀프는 `ingress.k8s.aws/alb` |
| NLB | `loadBalancerClass: eks.amazonaws.com/nlb` | annotation이 전부 호환되지는 않음 |
| EBS | provisioner `ebs.csi.eks.amazonaws.com` | 셀프는 `ebs.csi.aws.com`. **기본 StorageClass 없음** |
| EFS / S3 CSI | 내장 아님 | EKS Add-on으로 별도 설치 |

## 실습 / 예시

### Spot + Graviton NodePool

```yaml
apiVersion: karpenter.sh/v1
kind: NodePool
metadata:
  name: spot-arm
spec:
  template:
    spec:
      nodeClassRef:
        group: eks.amazonaws.com
        kind: NodeClass
        name: default
      requirements:
        - key: karpenter.sh/capacity-type
          operator: In
          values: ["spot"]
        - key: kubernetes.io/arch
          operator: In
          values: ["arm64"]
        - key: eks.amazonaws.com/instance-category
          operator: In
          values: ["c", "m"]
        - key: eks.amazonaws.com/instance-generation
          operator: Gt
          values: ["6"]
      expireAfter: 336h
  limits:
    cpu: "200"
  disruption:
    consolidationPolicy: WhenEmptyOrUnderutilized
    consolidateAfter: 1m
    budgets:
      - nodes: "10%"
```

### NodeClass

```yaml
apiVersion: eks.amazonaws.com/v1
kind: NodeClass
metadata:
  name: private-only
spec:
  role: MyAutoModeNodeRole
  subnetSelectorTerms:
    - tags:
        kubernetes.io/role/internal-elb: "1"
  securityGroupSelectorTerms:
    - tags:
        Name: eks-node-sg
  ephemeralStorage:
    size: 100Gi
  networkPolicy: DefaultAllow
  snatPolicy: Random
```

### ALB / NLB

```yaml
apiVersion: eks.amazonaws.com/v1
kind: IngressClassParams
metadata:
  name: alb-internet
spec:
  scheme: internet-facing
  certificateARNs:
    - arn:aws:acm:ap-northeast-2:123456789012:certificate/example
  group:
    name: shared-alb
---
apiVersion: networking.k8s.io/v1
kind: IngressClass
metadata:
  name: alb
spec:
  controller: eks.amazonaws.com/alb
  parameters:
    apiGroup: eks.amazonaws.com
    kind: IngressClassParams
    name: alb-internet
---
apiVersion: v1
kind: Service
metadata:
  name: my-api
spec:
  type: LoadBalancer
  loadBalancerClass: eks.amazonaws.com/nlb
  selector:
    app: my-api
  ports:
    - port: 443
      targetPort: 8443
```

### 기본 StorageClass

```yaml
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata:
  name: auto-ebs-gp3
  annotations:
    storageclass.kubernetes.io/is-default-class: "true"
provisioner: ebs.csi.eks.amazonaws.com
volumeBindingMode: WaitForFirstConsumer
parameters:
  type: gp3
  encrypted: "true"
```

## 실무 포인트
- **PDB 필수:** 노드가 상시 교체되므로 replicas 2개 이상과 PDB를 기본으로 둔다.
- **장시간 Job 보호:** `karpenter.sh/do-not-disrupt: "true"` annotation을 쓴다.
- **preStop sleep:** 노드 교체 때마다 Pod 종료가 일어난다. EndpointSlice 반영과 ALB deregister가 끝날 시간을 벌어 줘야 5xx를 막을 수 있다.
- **NodeClass 서브넷에 모든 AZ 포함:** TSC가 `DoNotSchedule`인데 특정 AZ 서브넷이 빠져 있으면 Karpenter도 노드를 못 띄워서 영구 Pending이 된다.
- **LB 이관:** 셀프 LB Controller가 만든 ALB/NLB를 Auto Mode가 넘겨받지 않는다. 새 LB가 생성되므로 DNS 전환 계획이 필요하다.
- **PV 이관:** `ebs.csi.aws.com`으로 만든 PV는 Auto Mode 드라이버가 바로 붙이지 못한다. 스냅샷 기반 등 이관 절차가 필요하다.
- **트레이드오프:** Add-on 관리 부담이 사라지는 대신 튜닝 자유도가 줄어든다(CNI 설정, CoreDNS 설정, Cilium 같은 데이터플레인 교체 불가). 컨트롤러 로그는 `kubectl logs`로 볼 수 없고(2026-02부터 CloudWatch Vended Logs 전송을 켜면 볼 수 있다), 인스턴스당 관리 요금이 붙는다.

> ⚠️ 확인 필요: 지원 annotation 목록, 관리 요금 단가는 공식 문서·요금 페이지에서 최신 값을 확인한다.

## 대화에서 나온 질문

**Q. "Karpenter, LB Controller, EBS CSI Controller는 off-cluster, CoreDNS·kube-proxy·VPC CNI는 노드 데몬"이 무슨 뜻이고 왜 나뉘나?**
A. AWS API만 호출하면 되는 컨트롤러는 어디서 돌아도 되므로 AWS가 클러스터 밖에서 운영한다. 노드의 커널(IP, iptables, 마운트)을 직접 만져야 하는 에이전트는 각 노드에 있어야 하므로 DaemonSet 대신 노드 OS에 내장했다. 결과적으로 `kube-system`에 이 Pod들이 보이지 않고, 버전·권한·가용성 관리가 사라진다.

**Q. 셀프 Karpenter NodePool을 Auto Mode로 옮길 때 바꿔야 하는 것은?**
A. `nodeClassRef`를 `eks.amazonaws.com`의 `NodeClass`로 바꾸고, 인스턴스 레이블 prefix를 `eks.amazonaws.com/instance-*`로 바꾼다.

## 다음에 공부할 것
- [ ] IAM: Cluster Role 정책(Compute/BlockStorage/LoadBalancing/Networking), Node Role, Access Entry
- [ ] 운영: SSH 없는 노드 트러블슈팅(NodeDiagnostic, 콘솔 출력), 업그레이드 흐름, 비용 구조
- [ ] 마이그레이션: MNG/셀프 Karpenter 클러스터를 Auto Mode로 전환, ArgoCD로 NodePool 관리
- [ ] ALB cross-zone 설정과 AZ 간 트래픽 비용
