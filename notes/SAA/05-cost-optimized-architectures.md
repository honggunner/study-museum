---
title: SAA 05 · 비용 최적화 아키텍처 (Domain 4, 20%)
date: 2026-12-06
category: AWS SAA
tags: [SAA-C03, SavingsPlans, Spot, S3스토리지클래스, 비용관리]
summary: EC2 구매 옵션, S3 스토리지 클래스와 Lifecycle, NAT·데이터 전송 비용 함정, 비용 관리 도구 정리
---

## TL;DR

- 상시 사용은 **Savings Plans/RI**, 중단 가능하면 **Spot**, 가끔 쓰면 **서버리스·자동 중지**.
- S3는 **접근 빈도와 조회 속도 요구**로 스토리지 클래스를 고르고, 패턴이 명확하면 Lifecycle, 모르면 Intelligent-Tiering.
- 네트워크 비용 함정: **NAT Gateway 데이터 처리 요금**(→ Gateway Endpoint), **인터넷 송신**(→ CloudFront), **AZ 간 전송**.

## EC2 구매 옵션

| 옵션 | 할인 | 약정 | 언제 |
| --- | --- | --- | --- |
| On-Demand | 0% | 없음 | 단기, 예측 불가 |
| Compute Savings Plans | 최대 약 66% | 1/3년 시간당 금액 | 패밀리·리전·OS 자유, **Fargate·Lambda 포함** |
| EC2 Instance Savings Plans | 최대 약 72% | 1/3년 | 특정 리전의 인스턴스 패밀리 고정 |
| Standard RI | 최대 약 72% | 1/3년 | 인스턴스 속성 고정, Marketplace 판매 가능 |
| Convertible RI | 최대 약 66% | 1/3년 | 속성 교환 가능 |
| Spot | 최대 90% | 없음 | 중단 가능 워크로드(2분 전 통보) |
| Dedicated Hosts | - | 선택 | 소켓·코어 단위 라이선스(BYOL), 규정 |
| On-Demand Capacity Reservation | 0%(SP/RI와 결합 가능) | 없음 | 특정 AZ 용량 보장 |

- **Mixed instances ASG**: 기본 용량 On-Demand(+SP) + 초과분 Spot
- RDS·ElastiCache·OpenSearch·Redshift는 Compute Savings Plans 대상이 아니다 → **서비스별 Reserved** 구매
- Graviton 인스턴스로 바꾸는 것만으로도 가격 대비 성능이 좋아진다.

## S3 스토리지 클래스

| 클래스 | 조회 | 최소 보관 | 특징 |
| --- | --- | --- | --- |
| Standard | ms | - | 자주 접근 |
| Intelligent-Tiering | ms (아카이브 계층 옵션은 더 느림) | - | 자동 계층 이동, 검색 요금 없음, 객체당 모니터링 요금 |
| Standard-IA | ms | 30일 | 가끔 접근, 검색 요금 |
| One Zone-IA | ms | 30일 | 단일 AZ, 재생성 가능 데이터 |
| Glacier Instant Retrieval | ms | 90일 | 분기 1회 접근 |
| Glacier Flexible Retrieval | 분~12시간 (Expedited 1~5분) | 90일 | 백업·아카이브 |
| Glacier Deep Archive | 12시간(Standard) / 48시간(Bulk) | 180일 | 가장 저렴, 장기 규제 보관 |

```text
Lifecycle 예시 (로그)
0일 ── Standard ──30일──▶ Standard-IA ──90일──▶ Glacier Flexible ──365일──▶ 삭제(Expiration)
```

- IA 계열은 객체당 최소 과금 크기(128KB)가 있어 작은 객체가 많으면 오히려 비싸다.
- Versioning을 켰다면 **NoncurrentVersionExpiration**으로 이전 버전도 정리한다.
- 미완료 Multipart Upload 정리 Lifecycle 규칙(AbortIncompleteMultipartUpload)도 비용 절감 포인트다.
- 공유 데이터셋은 **Requester Pays**로 다운로드 비용을 요청자에게 넘긴다.

## 기타 스토리지

- **EBS**: gp2 → **gp3**(약 20% 저렴), 미사용 볼륨 정리, 오래된 스냅샷은 **Snapshots Archive**(최대 75% 저렴, 복원 24~72시간)
- **EFS**: Lifecycle Management로 IA·Archive 클래스 자동 이동
- **DynamoDB**: 예측 가능하면 프로비저닝 + Auto Scaling(+ Reserved Capacity), 예측 불가면 온디맨드. 오래된 항목은 **TTL**로 무료 삭제, 드물게 조회하는 테이블은 Standard-IA 테이블 클래스

## 네트워크 비용

| 흐름 | 비용 |
| --- | --- |
| 인터넷 → AWS(수신) | 무료 |
| 같은 AZ, 사설 IP | 무료 |
| AZ 간 | 양방향 GB당 과금 |
| 리전 간 | GB당 과금 |
| AWS → 인터넷(송신) | GB당 과금 (CloudFront 경유가 보통 더 저렴, S3→CloudFront 전송은 무료) |
| NAT Gateway | 시간당 + **처리 GB당** |
| Gateway Endpoint(S3·DynamoDB) | 무료 |
| Interface Endpoint | 시간당 + GB당 |
| 퍼블릭 IPv4 주소 | 시간당 과금(사용 중 여부와 무관) |

- 프라이빗 서브넷 → S3 대량 트래픽이 NAT를 지나면 **Gateway Endpoint**가 정답(비용 + 보안)
- 하이브리드 대량 전송이 지속되면 VPN보다 Direct Connect의 송신 요금이 저렴하다.

## 아키텍처로 줄이기

| 상황 | 해법 |
| --- | --- |
| 하루 수백 건, 불규칙 호출 API | API Gateway + Lambda |
| 업무 시간만 쓰는 개발 서버 | EventBridge Scheduler / Instance Scheduler로 자동 중지 |
| 변동 큰 관계형 DB | Aurora Serverless v2 |
| 중단 가능한 배치 | Spot (AWS Batch, EMR, EKS Karpenter) |
| Athena 비용 | Parquet/ORC + 압축 + 파티셔닝 |
| 오리진 부하·송신 비용 | CloudFront 캐싱 |

## 비용 관리 도구

| 도구 | 역할 |
| --- | --- |
| Cost Explorer | 비용 시각화·분석, 예측, SP/RI 추천 |
| AWS Budgets | 예산·예측 임계값 알림, Budget Actions |
| Cost Anomaly Detection | ML로 비정상 지출 탐지 |
| Cost and Usage Report / Data Exports | 가장 상세한 사용량 데이터(Athena·QuickSight로 분석) |
| Cost Allocation Tags | 팀·프로젝트별 비용 분리(활성화 필요) |
| Compute Optimizer | EC2·EBS·Lambda·ECS 적정 크기 추천 |
| Trusted Advisor | 유휴·미사용 리소스 점검 |
| Pricing Calculator | 사전 견적 |

## 실무 포인트

- EKS라면 Karpenter로 Spot과 On-Demand를 섞고, Graviton 노드풀을 같이 쓰는 구성이 비용 효율이 좋다(→ Kubernetes 전시관의 HPA·Karpenter 노트).
- 개발 계정은 Budgets 알림 + 야간 자동 중지만 해도 비용이 크게 줄어든다.
- 태그 정책은 처음부터 강제하지 않으면 나중에 소급하기가 매우 어렵다.

## 다음에 공부할 것

- [ ] Savings Plans 구매 추천을 Cost Explorer에서 읽는 법
- [ ] CUR(Data Exports) + Athena로 팀별 비용 대시보드 만들기
- [ ] SAA LAB에서 D4 비용 연습 26문제
