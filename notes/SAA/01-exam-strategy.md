---
title: SAA 01 · 시험 개요와 문제 푸는 전략
date: 2026-12-06
category: AWS SAA
tags: [SAA-C03, 자격증, 시험전략, 키워드맵]
summary: AWS Solutions Architect – Associate 시험 구조, 도메인 비중, 지문 속 키워드로 정답 서비스를 고르는 법, 4주 학습 플랜
---

## TL;DR

- **65문항 / 130분 / 합격 720점(100~1000 환산)**. 65문항 중 15문항은 채점되지 않는 문항이지만 어느 것인지 알 수 없다.
- 도메인 비중: **보안 30% · 복원력 26% · 고성능 24% · 비용 20%**. 보안과 복원력이 절반이 넘는다.
- 대부분의 문제는 "요구사항 + 제약조건(가장 저렴하게, 운영 부담 최소로, 가장 빠르게)"을 읽고 **제약조건에 맞는 서비스 하나**를 고르는 형식이다.

> ⚠️ 확인 필요: 시험 버전(SAA-C03)과 세부 범위는 바뀔 수 있다. 응시 전에 AWS Certification 공식 페이지의 Exam Guide를 꼭 확인한다.

## 시험 구조

| 항목 | 내용 |
| --- | --- |
| 문항 수 | 65 (채점 50 + 비채점 15) |
| 시간 | 130분 (문항당 평균 2분) |
| 형식 | 단일 정답(4지선다), 복수 정답(5개 중 2개 이상 선택) |
| 합격 | 720 / 1000 (환산 점수) |
| 감점 | 오답 감점 없음, **모르면 무조건 찍는다** |

### 도메인별 비중과 핵심 서비스

| 도메인 | 비중 | 자주 나오는 것 |
| --- | --- | --- |
| 1. Design Secure Architectures | 30% | IAM, SCP, KMS, Secrets Manager, VPC 보안(SG/NACL/Endpoint), WAF, Shield, GuardDuty, Macie, Cognito |
| 2. Design Resilient Architectures | 26% | Multi-AZ, ASG+ELB, SQS/SNS/EventBridge, Route 53 라우팅, DR 전략 4가지, Aurora Global, Backup |
| 3. Design High-Performing Architectures | 24% | EBS 타입, EFS/FSx, S3 성능, ElastiCache/DAX, CloudFront, Global Accelerator, DB 선택, Kinesis |
| 4. Design Cost-Optimized Architectures | 20% | 구매 옵션(RI/SP/Spot), S3 스토리지 클래스와 Lifecycle, NAT·데이터 전송 비용, 서버리스 전환 |

## 문제 푸는 법

### 1. 지문 마지막 문장부터 읽는다

"**가장 비용 효율적인** 방법은?", "**운영 오버헤드가 가장 적은** 방법은?"처럼 마지막 문장에 채점 기준이 있다. 기술적으로 다 되는 보기 4개 중에서 이 기준에 가장 잘 맞는 것을 고르는 시험이다.

| 제약조건 키워드 | 대체로 정답 쪽 |
| --- | --- |
| 운영 오버헤드 최소 / 관리형 | 서버리스·관리형(Lambda, Fargate, DynamoDB, Aurora Serverless, S3) |
| 가장 비용 효율적 | 사용한 만큼 과금, Spot, 저렴한 스토리지 클래스, Gateway Endpoint |
| 코드 변경 최소 | 프로토콜 호환 관리형(Amazon MQ, RDS, EFS), 설정만 바꾸는 방식 |
| 가장 빠르게 / 최소 지연 | 캐시(ElastiCache, DAX, CloudFront), 인메모리, io2 |
| 고가용성 | Multi-AZ, ASG를 2개 이상 AZ에, AZ별 NAT Gateway |
| 재해 복구(리전 장애) | Cross-Region 복제, Aurora Global, DynamoDB Global Tables, Route 53 Failover |

### 2. 오답을 먼저 지운다

- **EC2에 직접 설치해서 운영**하는 보기는 "운영 부담 최소" 문제에서 거의 오답이다.
- **Access Key를 코드·user data·앱에 넣는** 보기는 항상 오답이다(→ IAM Role).
- **보안 그룹에 Deny 규칙**, **S3에 보안 그룹**, **Zone Apex에 CNAME** 처럼 AWS에서 불가능한 보기를 지운다.
- 요구사항에 없는 과한 서비스(Active/Active DR, Shield Advanced 등)는 비용 문제에서 오답이다.

### 3. 키워드 → 서비스 빠른 매핑

| 지문 키워드 | 서비스 |
| --- | --- |
| PII·민감 정보를 S3에서 찾기 | Macie |
| 위협 탐지, 비정상 API 호출, 채굴 | GuardDuty |
| CVE, 취약점 스캔 | Inspector |
| SQLi, XSS, Rate limit | WAF |
| DDoS + 대응팀 + 비용 보호 | Shield Advanced |
| 비밀번호 자동 교체 | Secrets Manager |
| 단일 테넌트 HSM | CloudHSM |
| 설정 변경 이력, 규정 준수, 자동 수정 | Config |
| 누가 API를 호출했나 | CloudTrail |
| 순서 보장 + 중복 없음 | SQS FIFO |
| 하나의 이벤트를 여러 곳에 | SNS → SQS fan-out |
| 실시간 스트림, 재처리(replay) | Kinesis Data Streams |
| 스트림을 S3/Redshift로 그냥 적재 | Data Firehose |
| SaaS 이벤트, 규칙 라우팅 | EventBridge |
| 워크플로, 재시도, 사람의 승인 | Step Functions |
| 고정 IP + 글로벌 + TCP/UDP | Global Accelerator |
| 정적·동적 콘텐츠 캐싱, 엣지 | CloudFront |
| Lambda + RDS 연결 폭주 | RDS Proxy |
| 마이크로초 DynamoDB 읽기 | DAX |
| 리더보드, Sorted Set | ElastiCache for Redis |
| NFS, Linux 공유, 다중 AZ | EFS |
| SMB, Windows, AD | FSx for Windows File Server |
| HPC, S3 연동 고성능 파일 시스템 | FSx for Lustre |
| 온프레미스 NFS/SMB → S3 + 로컬 캐시 | S3 File Gateway |
| RabbitMQ/ActiveMQ 코드 변경 없이 | Amazon MQ |
| S3에 바로 SQL, 서버리스 | Athena |
| PB급 BI, 데이터 웨어하우스 | Redshift |
| 그래프 관계 탐색 | Neptune |
| 전문 검색 | OpenSearch |
| 수십 개 VPC + 온프레미스 허브 | Transit Gateway |
| 소켓·코어 단위 라이선스(BYOL) | Dedicated Hosts |

## 4주 학습 플랜 (출퇴근 기준)

| 주차 | 학습 | SAA LAB |
| --- | --- | --- |
| 1주 | 보안 노트(SAA 02) 정독 | D1 보안 연습 40문제 |
| 2주 | 복원력 노트(SAA 03) | D2 복원력 연습 34문제 + 오답노트 |
| 3주 | 고성능(SAA 04) + 비용(SAA 05) | D3·D4 연습 + 출퇴근 10문제 |
| 4주 | 오답 노트 반복 | 모의고사 1회 → 오답 → 2회 → 랜덤 모의고사 |

- 모의고사 정답률 **80% 이상이 두 번 연속**이면 응시해도 된다.
- 틀린 문제는 "왜 정답인지"보다 **"왜 다른 보기가 오답인지"**를 말로 설명할 수 있을 때까지 본다.

## SAA LAB 사용법

- 상단 메뉴 **SAA LAB** (`#/saa`)에서 바로 시작한다.
- **모의고사**: 65문항·130분, 끝나고 채점된다. 화면을 떠나면 타이머가 멈추고 이어서 풀 수 있다.
- **연습 모드**: 한 문제씩 바로 채점하고 해설을 보여준다. 틀린 문제는 오답노트에 자동으로 쌓인다.
- 기록은 **이 브라우저의 localStorage에만** 저장된다. 폰과 PC 기록은 따로다.
- 문제는 공식 시험 문제가 아니라 시험 가이드 범위를 바탕으로 직접 만든 연습 문제다.

## 다음에 공부할 것

- [ ] AWS Skill Builder의 공식 연습 문제(Official Practice Question Set)로 실전 감각 확인
- [ ] Well-Architected Framework 6개 기둥 요약
- [ ] 자주 틀리는 도메인의 노트를 다시 정리
