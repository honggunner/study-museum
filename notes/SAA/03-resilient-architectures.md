---
title: SAA 03 · 복원력 아키텍처 (Domain 2, 26%)
date: 2026-12-06
category: AWS SAA
tags: [SAA-C03, 고가용성, DR, SQS, Route53]
summary: Multi-AZ와 Read Replica의 차이, 디커플링(SQS·SNS·EventBridge·Kinesis), Route 53 라우팅 정책, DR 전략 4가지 비교
---

## TL;DR

- **고가용성 = 여러 AZ**, **재해 복구 = 여러 리전**. 지문에 'AZ 장애'인지 '리전 장애'인지부터 본다.
- 동기 호출로 묶인 구성을 **큐(SQS)로 디커플링**하면 유실과 과부하가 동시에 해결된다.
- DR 전략은 비용과 복구 속도로 줄 세운다: **Backup & Restore < Pilot Light < Warm Standby < Active/Active**.

## 컴퓨팅 고가용성

```text
             Route 53 (Alias)
                   │
                  ALB  ──── Health Check
         ┌─────────┴─────────┐
      AZ-a                 AZ-c
   [EC2][EC2]           [EC2][EC2]     ← Auto Scaling 그룹 (최소 2 AZ)
         └──── 세션은 ElastiCache / DynamoDB ────┘
```

- ASG Health check type은 **ELB**로 둔다(앱 장애도 교체 대상).
- 웹 계층은 **Stateless**로 만든다. Sticky Session은 인스턴스가 사라지면 세션도 사라진다.
- NAT Gateway는 **AZ 범위** 리소스다. AZ마다 하나씩, 라우팅도 AZ별로 둔다.

### Auto Scaling 정책

| 정책 | 언제 |
| --- | --- |
| Target tracking | CPU 50% 유지처럼 목표값 유지(기본 선택) |
| Step / Simple | 경보 크기에 따라 단계별 증감 |
| Scheduled | 매일 9시처럼 예측 가능한 시간 패턴 |
| Predictive | 과거 패턴을 학습해 미리 확장 |
| SQS 기반 | 인스턴스당 백로그(큐 길이 ÷ 인스턴스 수)를 목표로 |

## 데이터베이스 복원력

| 기능 | 복제 | 목적 | 읽기 가능? |
| --- | --- | --- | --- |
| RDS Multi-AZ (인스턴스) | 동기 | 자동 장애 조치(HA) | standby 읽기 불가 |
| RDS Multi-AZ DB 클러스터 | 반동기 | HA + 읽기 | standby 2개 읽기 가능 |
| RDS Read Replica | 비동기 | 읽기 확장, 리전 간 가능 | 가능, 승격은 수동 |
| Aurora | 스토리지 6벌(3 AZ) | 최대 15 Replica, 30초 내외 장애 조치 | Reader 엔드포인트 |
| Aurora Global Database | 스토리지 수준, 보통 1초 미만 | 리전 DR, 원거리 읽기 | 보조 리전 읽기 |
| DynamoDB Global Tables | 다중 리전 | **multi-active** 쓰기 | 모든 리전 읽기·쓰기 |

- **Lambda + RDS 연결 폭주** → RDS Proxy (연결 풀링, 장애 조치 시간 단축)
- DynamoDB 백업: PITR(최근 35일 내 임의 시점 복원), 온디맨드 백업

## 디커플링·이벤트 서비스

| 서비스 | 모델 | 핵심 |
| --- | --- | --- |
| SQS Standard | 큐(pull) | 거의 무제한 처리량, at-least-once, 순서 보장 없음 |
| SQS FIFO | 큐(pull) | 순서 보장(MessageGroupId 단위), 중복 제거, 처리량 제한 있음 |
| SNS | Pub/Sub(push) | 여러 구독자에게 fan-out, 필터 정책 |
| EventBridge | 이벤트 버스 | 이벤트 패턴 규칙, SaaS 파트너 이벤트, 스케줄러, 아카이브·재생 |
| Kinesis Data Streams | 스트림 | 샤드, 순서(샤드 내), **replay**, 다중 소비자, 보존 최대 365일 |
| Amazon MQ | 브로커 | ActiveMQ/RabbitMQ 호환, 기존 프로토콜 그대로 |
| Step Functions | 오케스트레이션 | 상태 머신, Retry/Catch, 사람의 승인 대기 |

### SQS 기억할 숫자·설정

- 메시지 보존: 기본 4일, 최대 14일
- **Visibility Timeout**: 소비자가 처리하는 동안 다른 소비자에게 안 보이게. 처리 시간보다 길게
- **Long Polling**(ReceiveMessageWaitTimeSeconds 최대 20초): 빈 응답·비용 감소
- **DLQ** + maxReceiveCount: 독(poison) 메시지 격리
- Delay Queue: 메시지 전달 지연(최대 15분)

## Route 53

| 라우팅 정책 | 동작 | 사용처 |
| --- | --- | --- |
| Simple | 값 하나(여러 IP면 무작위) | 단일 리소스 |
| Weighted | 가중치 비율 | 카나리, 블루/그린 |
| Latency | 가장 지연이 짧은 리전 | 멀티 리전 성능 |
| Failover | Primary 비정상이면 Secondary | Active-Passive DR |
| Geolocation | 사용자 위치(국가·대륙) | 현지화, 규제 |
| Geoproximity | 거리 + bias | 트래픽 영역 조정 |
| Multivalue answer | 정상인 값 최대 8개 | 간단한 클라이언트 측 분산 |
| IP-based | 클라이언트 CIDR | ISP별 라우팅 |

- **Zone apex(example.com)에는 CNAME 불가 → Alias 레코드**
- Health Check는 엔드포인트, 다른 Health Check(계산된 상태), CloudWatch 경보를 대상으로 할 수 있다.

## DR 전략 4가지

| 전략 | 보조 리전 상태 | RPO / RTO | 비용 |
| --- | --- | --- | --- |
| Backup & Restore | 백업만 복사 | 시간 / 시간~일 | $ |
| Pilot Light | 데이터 복제 + 핵심만 켬, 앱 서버는 꺼짐(AMI·IaC 준비) | 분 / 수십 분 | $$ |
| Warm Standby | 축소된 **전체 스택**이 항상 실행 | 초 / 분 | $$$ |
| Multi-site Active/Active | 전체 규모로 동시 서비스 | 거의 0 / 거의 0 | $$$$ |

- **RPO**: 얼마만큼의 데이터 손실을 허용하나(시점) / **RTO**: 얼마 만에 복구해야 하나(시간)
- 관리형 도구: **AWS Backup**(교차 리전·계정 복사, Vault Lock), **Elastic Disaster Recovery**(서버 블록 복제 기반 DR)

## 스토리지 복원력

| 스토리지 | 복원력 |
| --- | --- |
| S3 Standard | 최소 3 AZ, 99.999999999% 내구성 |
| S3 One Zone-IA | 단일 AZ(재생성 가능한 데이터만) |
| EBS | 단일 AZ 안에서 복제. AZ 장애 대비는 **스냅샷** |
| EFS (Regional) | 여러 AZ에 저장, 여러 AZ에서 마운트 |
| FSx for Windows | Multi-AZ 배포 옵션 |

- S3 실수 방지: **Versioning** (+ MFA Delete), 리전 복제: **CRR**(양쪽 Versioning 필수, 기존 객체는 Batch Replication)
- 하이브리드: **Storage Gateway** — S3 File Gateway(NFS/SMB→S3), Volume Gateway(iSCSI), Tape Gateway(가상 테이프)

## 실무 포인트

- EKS에서도 원리는 같다. 노드 그룹을 여러 AZ에 두고 **Topology Spread Constraints**로 파드를 분산한다(→ Kubernetes 전시관 노트).
- 큐 기반 워커는 KEDA나 ASG의 SQS 지표 스케일링과 잘 맞는다.
- DR은 문서만 있고 **훈련하지 않으면 없는 것**이다. Route 53 Failover는 Health Check 설정과 TTL을 같이 확인한다.

## 다음에 공부할 것

- [ ] SQS FIFO 처리량 한도와 High throughput 모드
- [ ] Aurora Global Database의 Switchover(계획) vs Failover(비계획)
- [ ] SAA LAB에서 D2 복원력 연습 34문제
