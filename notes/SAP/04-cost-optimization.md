---
title: SAP 04 · 비용 최적화 설계 (Domain 3, 15%)
date: 2026-12-06
category: AWS SAP
tags: [SAP-C03, SavingsPlans, 데이터전송비용, FinOps, Spot]
summary: 조직 단위 약정 공유, 숨은 비용(AZ 간·NAT·로그), 공유 클러스터 비용 배분, Spot·Graviton·서버리스 전환, 생성형 AI 비용까지
---

## TL;DR

- 약정은 **관리 계정에서 Compute Savings Plans + 할인 공유**. 유연성이 필요하면 Compute SP, 특정 패밀리 고정이면 EC2 Instance SP.
- SAP 비용 문제의 단골은 **숨은 비용**이다. **AZ 간 전송, NAT Gateway 시간·처리 요금, CloudWatch Logs 수집, 유휴 환경**.
- 비용은 **보이게(가시성) → 배분(태그·분할 비용) → 줄이기(적정화·구매 옵션) → 막기(이상 탐지·예산)** 순서로 접근한다.

## 구매 옵션

| 옵션 | 적합 |
| --- | --- |
| Compute Savings Plans | EC2·Fargate·Lambda, 패밀리·리전 변경 잦음 |
| EC2 Instance Savings Plans | 특정 패밀리·리전 고정, 할인 더 큼 |
| Reserved Instances | RDS·ElastiCache·OpenSearch·Redshift 등 SP 미적용 서비스 |
| Spot | 중단 허용(stateless, 배치, CI) — 다양화 + 중단 처리 필수 |
| On-Demand Capacity Reservation | 용량 확보가 목적(할인 아님, SP와 함께 쓰면 할인) |

## 숨은 비용과 해결책

| 비용 | 해결 |
| --- | --- |
| AZ 간 데이터 전송(EKS 서비스 간) | Topology Aware Routing / trafficDistribution, Topology Spread |
| VPC마다 NAT Gateway | 중앙 egress VPC + TGW(트래픽 많은 VPC는 별도 판단) |
| S3·DynamoDB로 가는 NAT 처리 요금 | **Gateway endpoint**(무료) |
| CloudWatch Logs 수집·보존 | Infrequent Access 로그 클래스, 보존 기간, S3 내보내기 |
| 미완료 multipart·이전 버전 | S3 Lifecycle, Storage Lens로 찾기 |
| PR별 임시 환경 | IaC 스택 + TTL 태그 + 자동 삭제 |

## 가시성과 배분

- **CUR 2.0(Data Exports)** + Athena/QuickSight
- **분할 비용 할당 데이터**: ECS 태스크·EKS 파드 단위로 공유 EC2 비용 분할
- **Cost Categories**로 팀·제품 단위 묶기, 비용 할당 태그 활성화
- **Cost Anomaly Detection**(ML 기반 이상 탐지) + **Budgets**(임계값, 예산 조치)

## 워크로드별 최적화

| 대상 | 방법 |
| --- | --- |
| 저사용률 24/7 인스턴스 | t4g 같은 버스트 가능 인스턴스, 통합 |
| vCPU 기준 라이선스(SQL Server, Oracle) | **Optimize CPUs**, License Manager |
| Lambda | arm64 전환, 메모리 적정화(Compute Optimizer, Power Tuning) |
| EKS 노드 | Karpenter(다양한 타입, Spot, 통합 consolidation) |
| 불규칙 분석 쿼리 | Redshift Serverless, Athena |
| 장기 보관 데이터 대량 복원 | Glacier **Bulk** 검색 + S3 Batch Operations |

## 생성형 AI 비용

| 상황 | 선택 |
| --- | --- |
| 실시간 아님, 대량 | **배치 추론**(온디맨드 대비 할인) |
| 꾸준하고 예측 가능한 대량 트래픽, 맞춤 모델 | Provisioned Throughput |
| 반복되는 긴 시스템 프롬프트 | 프롬프트 캐싱(지원 모델) |
| 품질이 충분하면 | 더 작은 모델 선택, 모델 증류 |

> ⚠️ 확인 필요: Bedrock 배치 추론 할인율과 프롬프트 캐싱 지원 모델은 모델마다 다르다. 공식 가격 페이지를 확인한다.

## 시험 체크리스트

- [ ] Compute SP vs EC2 Instance SP vs RI 사용처를 구분한다
- [ ] NAT·AZ 간·로그 비용을 줄이는 방법을 하나씩 말할 수 있다
- [ ] 공유 EKS 클러스터 비용을 팀별로 나누는 방법을 안다
- [ ] Bedrock 배치 추론과 Provisioned Throughput의 차이를 안다
