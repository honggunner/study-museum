---
title: EKS에서 Pod를 VM으로 감싸기 — AWS Nitro Sandboxes
date: 2026-12-22
category: AWS
tags: [EKS, Nitro Sandboxes, 격리, 보안, Auto Mode]
summary: Pod마다 전용 kernel을 가진 microVM을 씌우는 Nitro Sandboxes. 일반 Pod·Auto Mode·Fargate와의 차이, isolated와 confidential 모드, 막아주지 않는 것까지 정리
---

## TL;DR
- **Pod마다 전용 미니 VM을 씌워, 뚫려도 Node와 다른 Pod로 번지지 않게 하는 기능**이다. `runtimeClassName` 한 줄로 켠다.
- 평소에는 일반 Pod, **못 믿는 코드**(AI가 만든 코드, 고객 코드, 외부 PR)만 sandbox로 띄운다.
- Sandbox는 **kernel 경계만** 지킨다. 네트워크는 NetworkPolicy, AWS 권한은 IAM으로 따로 막아야 한다.

> ⚠️ 확인 필요: AWS 공식 문서 원문이 아니라 검색 요약을 교차 확인해 정리했다. 버전 요건, 수치, 제약은 적용 전에 아래 참고 문서에서 확인한다.

## 일반 Pod와 무엇이 다른가

```text
┌─ Node (EC2 1대) ──────────────────────────┐
│  일반 Pod A   일반 Pod B     Sandbox Pod C  │
│      └─────┬─────┘          ┌───────────┐ │
│            ▼                │ 전용 kernel │ │
│       Node kernel           └───────────┘ │
│                                미니 VM     │
└───────────────────────────────────────────┘
```

| | 일반 Pod | Sandbox Pod |
|---|---|---|
| Kernel | Node와 공유 | 전용 |
| 뚫렸을 때 | Node와 이웃까지 위험 | 미니 VM 안에 갇힘 |
| Image, Deployment, Service | 같음 | 거의 같음 |
| 메모리 | 요청한 만큼 | Pod당 256 MiB 추가 (isolated) |
| 시작 | 빠름 | Cold 약 5~6초, warm 약 1초로 소개됨 |
| GPU, `hostNetwork` | 가능 | 불가 |

Kernel과 microVM의 원리는 [Pod 격리 노트](#/note/Kubernetes-linux-kernel-and-pod-isolation)를 참고한다.

## Auto Mode, Fargate와의 관계

| | 답하는 질문 |
|---|---|
| Auto Mode | Node를 **누가 관리하나?** |
| Fargate | Node가 **필요한가?** |
| Sandbox | Pod를 **얼마나 강하게 격리하나?** |

[Auto Mode](#/note/AWS-eks-auto-mode)와는 **함께 쓴다.** Fargate도 Pod별 격리를 주지만 Node가 보이지 않고 Pod 단위로 과금된다. Sandbox는 내 EC2 Node 위에서 돌고 EC2 비용만 든다.

## Isolated와 Confidential

차이는 **Node를 믿느냐**다. 비유하면 isolated는 감옥, confidential은 감옥이면서 금고다.

| | Isolated | Confidential |
|---|---|---|
| RuntimeClass | `isolated-sandbox` | `confidential-sandbox` |
| 보호 대상 | Node와 이웃 Pod | 왼쪽 + Pod 안의 데이터 |
| Node 신뢰 | 신뢰함 | 신뢰하지 않음 |
| `kubectl exec` | 가능 | 거부 |
| 쓰는 곳 | 못 믿는 **코드** 실행 | Node 관리자에게도 **데이터**를 숨겨야 할 때 |

Confidential의 핵심은 **attestation**이다. Image와 정책의 측정값이 KMS key policy의 조건과 맞을 때만 복호화 key를 받는다. **조건을 걸지 않으면 측정값은 기록만 되고 검증되지 않는다.**

## 실습 / 예시

Kubernetes 1.36 이상의 Auto Mode 클러스터가 가장 쉽다. RuntimeClass가 이미 들어 있고 호환 Node도 알아서 띄운다.

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: code-runner
  namespace: sandbox
spec:
  runtimeClassName: isolated-sandbox
  automountServiceAccountToken: false
  containers:
    - name: runner
      image: python:3.13-slim
      command: ["sleep", "infinity"]
      resources:
        requests: { cpu: 500m, memory: 512Mi }
        limits: { cpu: "1", memory: 1Gi }
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: deny-all
  namespace: sandbox
spec:
  podSelector: {}
  policyTypes: [Ingress, Egress]   # 허용 규칙이 없으므로 모두 차단
```

```bash
kubectl get runtimeclass
kubectl get node -o wide                              # Node의 kernel
kubectl exec -n sandbox code-runner -- uname -r       # 보통 다른 값
```

Managed node group이나 Karpenter에서는 launch template에서 **Nitro Enclaves 활성화**, RuntimeClass 직접 생성이 필요하다.

> ⚠️ 확인 필요: 비공식 자료에 따르면 custom AMI, kernel parameter로 메모리 예약, Karpenter 1.14 이상도 필요하다. Fargate 지원 여부는 확인하지 못했다.

## 실무 포인트
- **Sandbox가 막지 못하는 것을 따로 막는다.**

| 남는 위험 | 대책 |
|---|---|
| IAM role 남용 | Pod Identity 최소 권한 |
| 데이터 유출, 내부망 호출 | NetworkPolicy로 egress 기본 차단 |
| Kubernetes API 접근 | Token 자동 mount 해제, RBAC 최소화 |
| 자원 고갈 | limits, ResourceQuota, `activeDeadlineSeconds` |
| 침해된 Node | Isolated로는 막지 못함 |

- **`runtimeClassName`을 빠뜨리면 일반 Pod로 그냥 뜬다.** Kyverno나 ValidatingAdmissionPolicy로 namespace 단위로 강제한다.
- **NetworkPolicy는 기능이 켜져 있어야 적용된다.** 꺼져 있으면 YAML은 만들어져도 아무것도 막지 않는다.
- **작은 Pod일수록 overhead가 크다.** 128 MiB Pod 100개면 요청 12.5 GiB에 overhead 25 GiB다.
- **밀도 제한:** Sandbox vCPU 합계는 Node vCPU의 5배까지이고, CPU·메모리는 부팅 후 바꿀 수 없다.
- **계속 `Pending`이면** Nitro Enclaves 활성화 여부부터 본다.
- **Agent Sandbox**(`kubernetes-sigs/agent-sandbox`)는 경쟁 제품이 아니다. `SandboxWarmPool` 같은 CRD로 생명주기를 관리하므로 함께 쓸 수 있다.

## 대화에서 나온 질문

**Q. 평소에는 Pod를 어떻게 띄우고, 격리하고 싶을 때만 sandbox를 쓰나?**
A. 그렇다. 평소에는 Deployment로 일반 Pod를 띄운다. 기준은 "이 코드를 우리가 믿을 수 있나?"다.

**Q. Sandbox로 올리면 같은 Node의 Pod끼리 통신이 안 되나?**
A. 된다. 막는 것은 kernel 공유이지 네트워크가 아니다. Pod IP와 Service 이름으로 평소처럼 통신한다.

**Q. 같은 Node를 쓰지만 kernel이 다르다는 건가?**
A. 맞다. Node의 CPU와 메모리는 나눠 쓰지만 kernel은 Pod마다 따로 쓴다.

## 다음에 공부할 것
- [ ] Kyverno로 `runtimeClassName` 강제하기
- [ ] Agent Sandbox warm pool로 cold start 줄이기
- [ ] KMS key policy의 attestation 조건 작성

## 참고
- [Run a pod in isolated mode](https://docs.aws.amazon.com/eks/latest/userguide/sandboxing-isolated-setup.html)
- [Considerations](https://docs.aws.amazon.com/eks/latest/userguide/sandboxing-limitations.html)
- [AWS Containers Blog](https://aws.amazon.com/blogs/containers/aws-nitro-sandboxes-hardware-enforced-workload-isolation-on-amazon-eks/)
