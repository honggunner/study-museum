---
title: SAP 02 · 클라우드 네이티브 설계·구현 (Domain 1, 25%)
date: 2026-12-06
category: AWS SAP
tags: [SAP-C03, 멀티계정네트워크, 이벤트기반, Bedrock, VPC Lattice]
summary: 멀티 계정 네트워크(TGW·PrivateLink·VPC Lattice·Resolver), 이벤트 기반·서버리스 패턴, Bedrock RAG·Agents를 Professional 관점으로 정리
---

## TL;DR

- 네트워크는 **"무엇을 연결하나"**로 고른다. VPC 전체 라우팅이면 **Transit Gateway**, 서비스 하나만 노출하면 **PrivateLink**, 서비스 간 HTTP/gRPC 연결과 인증까지 원하면 **VPC Lattice**.
- 분산 트랜잭션은 **Saga(Step Functions + 보상 트랜잭션)**, 순서 보장 팬아웃은 **SNS FIFO → SQS FIFO**.
- 생성형 AI는 **RAG = Bedrock Knowledge Bases**, **도구 호출·다단계 작업 = Bedrock Agents**, **처리량 분산 = 교차 리전 추론(inference profile)**.

## 멀티 계정 네트워크

### 연결 방식 비교

| 요구 | 정답 | 포인트 |
| --- | --- | --- |
| VPC 수십~수백 개를 서로 라우팅 | Transit Gateway | 라우팅 테이블로 세그먼트 분리, RAM으로 공유 |
| CIDR이 겹치는 VPC의 서비스 하나 제공 | PrivateLink(NLB 기반 endpoint service) | 소비자 쪽은 interface endpoint, CIDR 충돌 무관 |
| 서비스 간 HTTP 통신 + IAM 인증 + 계정 간 | VPC Lattice | 서비스 네트워크, auth policy, 라우팅 규칙 |
| 중앙 팀이 VPC를 만들고 앱팀이 서브넷만 사용 | VPC Sharing(RAM) | 서브넷 단위 공유, 리소스는 각 계정 소유 |
| 중앙 방화벽 검사 | TGW + 검사 VPC(Network Firewall/GWLB) | **appliance mode**로 대칭 라우팅 |

### 하이브리드 DNS

```text
온프레미스 DNS ──조건부 전달──▶ Inbound Resolver endpoint (공유 서비스 VPC)
VPC 워크로드  ──Resolver 규칙──▶ Outbound Resolver endpoint ──▶ 온프레미스 DNS
                      └─ Resolver 규칙을 RAM으로 모든 계정에 공유
```

- Private Hosted Zone은 여러 계정의 VPC에 연결(association)할 수 있다.
- 중앙 Resolver 엔드포인트 하나를 두고 규칙만 공유하는 것이 운영 부담 최소 답.

### Direct Connect 복원력

| 등급 | 구성 |
| --- | --- |
| 개발·테스트 | 연결 1개 + VPN 백업 |
| High resiliency | 두 DX 로케이션에 연결 1개씩 |
| **Maximum resiliency** | 두 DX 로케이션에 각각 서로 다른 장비로 연결 2개씩(총 4개) |

### EKS 네트워크

- Pod IP 부족 → **보조 CIDR(100.64.0.0/10 등) + VPC CNI custom networking**
- Pod에 AWS 권한 → **EKS Pod Identity**(IRSA보다 설정 단순, 역할 재사용 쉬움)

## 이벤트 기반·서버리스

| 상황 | 패턴 |
| --- | --- |
| 여러 서비스에 걸친 주문 처리, 실패 시 되돌리기 | Saga — Step Functions Standard + 각 단계 보상 작업 |
| 초당 수만 건, 짧은 처리, 정확히 한 번 불필요 | Step Functions **Express** |
| 순서가 중요한 이벤트를 여러 소비자에게 | SNS FIFO → SQS FIFO 팬아웃 |
| SQS → Lambda가 다운스트림 DB를 압도 | 이벤트 소스 매핑 **maximum concurrency** |
| 장시간 배치 작업을 이벤트로 시작 | EventBridge → ECS Fargate RunTask |
| 실시간 양방향 알림 | API Gateway **WebSocket API** + DynamoDB 연결 테이블 |
| 대용량 파일 업로드 | S3 presigned URL(멀티파트) — API를 거치지 않게 |
| 실시간 스트림 집계·윈도 | Managed Service for Apache Flink |

## 데이터 설계

- 다중 리전 읽기 + 가끔 원격 쓰기 → **Aurora Global Database write forwarding**
- 다중 리전 S3 단일 엔드포인트 → **S3 Multi-Region Access Points**(+ 장애 조치 제어)
- 운영 DB → 분석 DW 파이프라인 제거 → **zero-ETL 통합**(Aurora/RDS/DynamoDB → Redshift)
- 테넌트별 행 단위 접근 → DynamoDB `dynamodb:LeadingKeys` 조건 키

## 생성형 AI 아키텍처

| 요구 | 정답 |
| --- | --- |
| 사내 문서 기반 답변(환각 감소), 관리형 | **Bedrock Knowledge Bases**(S3 문서 → 임베딩 → 벡터 스토어) |
| 기존 PostgreSQL에 벡터 검색 추가 | Aurora PostgreSQL **pgvector** |
| 주문 조회·환불처럼 API를 호출하는 대화형 작업 | **Bedrock Agents**(action group = Lambda/OpenAPI) |
| 한 리전 처리량 한계·스로틀링 | **교차 리전 추론 프로필** |
| 유해 응답·PII 차단 | Bedrock **Guardrails**(→ [보안 노트](#/note/SAP-03-security-governance)) |
| 대량 비실시간 처리 | **배치 추론**(→ [비용 노트](#/note/SAP-04-cost-optimization)) |

## 시험 체크리스트

- [ ] TGW vs PrivateLink vs VPC Lattice vs VPC Sharing을 한 문장씩 구분할 수 있다
- [ ] 검사 VPC에서 appliance mode가 왜 필요한지 설명할 수 있다
- [ ] Saga와 Express 워크플로의 사용처를 구분한다
- [ ] RAG와 Agents, Guardrails의 역할을 구분한다
