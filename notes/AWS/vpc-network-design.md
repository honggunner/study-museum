---
title: EKS를 위한 VPC 네트워크 설계
date: 2026-11-29
category: AWS
tags: [VPC, 서브넷, NAT, 보안그룹]
summary: 퍼블릭/프라이빗 서브넷 분리부터 NAT, 보안그룹과 NACL의 차이까지, EKS 클러스터를 올리기 위한 VPC 기본기
---

## 왜 VPC부터인가

EKS든 RDS든 결국 **VPC 위에** 올라간다. 처음 설계를 잘못하면 나중에 CIDR이 모자라거나, 프라이빗 리소스가 인터넷에 노출되는 일이 생긴다.

## 기본 구조

```text
VPC 10.0.0.0/16
├── Public Subnet  (AZ-a 10.0.0.0/20,  AZ-c 10.0.16.0/20)  → ALB, NAT Gateway
├── Private Subnet (AZ-a 10.0.32.0/19, AZ-c 10.0.64.0/19)  → EKS 워커 노드, 파드
└── DB Subnet      (AZ-a 10.0.96.0/24, AZ-c 10.0.97.0/24)  → RDS
```

> EKS(VPC CNI)는 **파드마다 VPC IP를 하나씩** 쓴다. 노드 서브넷은 생각보다 넉넉하게(/19 이상) 잡아두자.

## 서브넷 태그 — ALB가 서브넷을 찾는 방법

AWS Load Balancer Controller는 태그로 서브넷을 자동 탐색한다.

| 서브넷 | 태그 | 값 |
| --- | --- | --- |
| Public | `kubernetes.io/role/elb` | `1` |
| Private | `kubernetes.io/role/internal-elb` | `1` |

## 보안그룹 vs NACL

| 구분 | Security Group | NACL |
| --- | --- | --- |
| 적용 단위 | ENI(인스턴스) | 서브넷 |
| 상태 | **Stateful** (응답 자동 허용) | Stateless (인/아웃 둘 다 열어야 함) |
| 규칙 | 허용만 | 허용 + 거부 |

실무에서는 **보안그룹으로 세밀하게**, NACL은 기본값 유지 + 특정 대역 차단 정도로 쓴다.

## 비용 포인트

- NAT Gateway는 **시간당 + 처리 GB당** 과금 → AZ마다 두면 가용성↑ 비용↑
- S3, ECR 트래픽은 **VPC Endpoint**로 빼면 NAT 비용을 크게 줄일 수 있다

---

- [x] 서브넷 CIDR 계획 세우기
- [ ] Terraform `terraform-aws-modules/vpc`로 직접 구성해보기
