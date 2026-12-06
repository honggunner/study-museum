---
title: SAP 05 · 복원력·마이그레이션·업무 연속성 (Domain 4, 15%)
date: 2026-12-06
category: AWS SAP
tags: [SAP-C03, 마이그레이션, DR, 복원력엔지니어링, AWSTransform]
summary: 7R 마이그레이션 전략과 도구(MGN·DMS·DataSync·Transfer Family·AWS Transform), DR 전략과 ARC·DRS, 정적 안정성·셀 아키텍처·FIS까지
---

## TL;DR

- 마이그레이션은 **기한·코드 변경 가능 여부**로 전략이 정해진다. 기한 촉박 + 코드 변경 불가 → **Rehost(MGN)**. 라이선스 비용 제거·현대화 → **Replatform/Refactor(AWS Transform)**.
- DB는 **동종이면 네이티브 도구(물리 백업·복제), 이종이면 DMS Schema Conversion + DMS CDC**.
- 복원력 엔지니어링은 **설계(정적 안정성, 셀) → 검증(FIS, Resilience Hub) → 장애 조치(ARC, 데이터 평면)** 흐름으로 묻는다.

## 7R 전략

| 전략 | 의미 | 도구 |
| --- | --- | --- |
| Retire | 폐기 | — |
| Retain | 유지(나중에) | — |
| Rehost | lift-and-shift | **Application Migration Service(MGN)** |
| Relocate | 하이퍼바이저 수준 이동 | VMware Cloud on AWS 등 |
| Replatform | 일부 최적화(관리형 DB 등) | DMS, Elastic Beanstalk, 컨테이너 |
| Repurchase | SaaS로 교체 | — |
| Refactor | 클라우드 네이티브 재설계 | AWS Transform(.NET·메인프레임), 컨테이너·서버리스 |

## 데이터 이동 도구

| 요구 | 정답 |
| --- | --- |
| NFS/SMB → S3·EFS·FSx 대량 온라인 전송, 검증·일정·대역폭 제한 | **DataSync** |
| 외부 협력사 SFTP 수신 → S3 | **Transfer Family** |
| 온프레미스에서 S3를 파일 공유처럼 계속 사용 | Storage Gateway(File Gateway) |
| 이종 DB(Oracle → Aurora PostgreSQL) | DMS Schema Conversion(또는 SCT) + DMS 전체 로드 + CDC |
| 대용량 MySQL → Aurora MySQL | XtraBackup → S3 → Aurora 복원 + binlog 복제 |
| .NET Framework → 크로스 플랫폼 .NET(Linux) | **AWS Transform for .NET** |

## DR 전략

| 전략 | RPO/RTO | 비용 |
| --- | --- | --- |
| Backup & Restore | 시간 단위 | 최저 |
| Pilot Light | 분~시간 | 낮음(데이터만 복제, 컴퓨팅 최소) |
| Warm Standby | 분 | 중간(축소 운영) |
| Multi-site Active/Active | 거의 0 | 최고 |

| 서비스 | 용도 |
| --- | --- |
| **Elastic Disaster Recovery(DRS)** | 서버 블록 지속 복제, 초 단위 RPO, 분 단위 RTO, 평상시 비용 낮음 |
| **Route 53 ARC** | 라우팅 컨트롤(데이터 평면 기반 장애 조치), readiness check, zonal shift |
| Aurora Global Database | 계획된 **switchover(RPO 0)** vs 장애 시 **failover** |
| S3 Replication Time Control | 15분 내 99.99% 복제 SLA + 지표 |
| DynamoDB | PITR + deletion protection(Global Tables는 백업이 아님) |
| AWS Backup | 교차 리전·교차 계정 복사, Vault Lock |

## 복원력 설계 원칙

- **정적 안정성**: 장애 중 새 조치 없이 버티도록 미리 용량 확보. 3 AZ면 AZ당 피크의 50%.
- **제어 평면 vs 데이터 평면**: 장애 조치 경로는 데이터 평면만 쓰게 설계(ARC 라우팅 컨트롤, 헬스 체크 기반 DNS).
- **셀 기반 아키텍처**: 독립 셀 + 얇은 라우팅 계층으로 blast radius 제한. **셔플 샤딩**으로 고객 간 장애 전파 확률 감소.
- **검증**: **Fault Injection Service**로 AZ 장애·지연 주입(중지 조건 = CloudWatch 경보), **Resilience Hub**로 RTO/RPO 대비 평가.

## 시험 체크리스트

- [ ] 지문의 기한·코드 변경 조건으로 7R을 고를 수 있다
- [ ] DataSync / Transfer Family / Storage Gateway / DMS를 구분한다
- [ ] DR 4전략과 DRS·ARC의 위치를 설명할 수 있다
- [ ] switchover와 failover 차이, 정적 안정성 계산을 할 수 있다
