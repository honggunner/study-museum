---
title: SAP 01 · 시험 개요와 Professional 문제 푸는 전략
date: 2026-12-06
category: AWS SAP
tags: [SAP-C03, 자격증, 시험전략, Professional]
summary: SAA 다음 단계인 Solutions Architect – Professional(SAP-C03)의 시험 구조, 5개 도메인, 긴 시나리오에서 오답을 지우는 법과 6주 학습 플랜
---

## TL;DR

- **75문항 / 180분 / 합격 750점(100~1000 환산)**. 문항당 평균 2분 24초인데 지문이 SAA보다 2~3배 길다. **시간 관리가 합격을 가른다.**
- SAP-C03은 **2026-11-17부터 SAP-C02를 대체**했다. 생성형 AI(Bedrock), 포스트 양자 TLS, AWS Transform, 복원력 엔지니어링이 새로 들어왔다.
- SAA가 "어떤 서비스?"를 묻는다면, SAP는 **"여러 계정·여러 리전·기존 시스템이 얽힌 상황에서 제약을 모두 만족하는 조합은?"**을 묻는다. 보기 4개가 다 동작하는데 하나만 제약을 전부 만족한다.

> ⚠️ 확인 필요: 합격선은 750점으로 알려져 있지만 720점이라고 적은 자료도 있다. 문항 구성(채점 65 + 비채점 10)도 C02 기준이다. 응시 전에 AWS Certification 공식 Exam Guide를 반드시 확인한다.

## 시험 구조

| 항목 | 내용 |
| --- | --- |
| 문항 수 | 75 (채점 65 + 비채점 10으로 알려짐) |
| 시간 | 180분 |
| 형식 | 단일 정답(4지선다), 복수 정답(5개 중 2개 이상) |
| 합격 | 750 / 1000 (환산 점수) ⚠️ |
| 감점 | 오답 감점 없음. 모르면 무조건 찍는다 |
| 선수 조건 | 없음. 하지만 SAA 수준 지식은 전제로 깔고 나온다 |

### 도메인별 비중

| 도메인 | 비중 | 핵심 |
| --- | --- | --- |
| 1. Design and Implement Cloud-Native Solutions | 25% | 이벤트 기반·서버리스, 멀티 계정 네트워크(TGW, PrivateLink, VPC Lattice), Bedrock RAG·Agents |
| 2. Security, Compliance, and Governance | 25% | Organizations·Control Tower·SCP·RCP, 데이터 경계, 위임 관리자, Guardrails, 포스트 양자 TLS |
| 3. Cost-Optimized Architecture Design | 15% | Savings Plans 공유, 데이터 전송 비용, 분할 비용 할당, Spot·Graviton, Bedrock 배치 추론 |
| 4. Resilience, Migration, and Business Continuity | 15% | 7R, MGN·DMS·DataSync, ARC·DRS·FIS·Resilience Hub, AWS Transform |
| 5. Operational Excellence and Automation | 20% | StackSets·AFT, 교차 계정 CI/CD, 점진 배포·자동 롤백, 관측성·SLO, AI 워크로드 평가 |

## Professional 문제 푸는 법

### 1. 마지막 문장에서 채점 기준을 먼저 찾는다

SAP 문제의 마지막 문장은 거의 다음 중 하나다. 이 기준이 정답을 결정한다.

| 문구 | 고르는 답의 성격 |
| --- | --- |
| LEAST operational overhead | 관리형 서비스, 서버리스, 조직 단위 자동 적용(위임 관리자, StackSets, Quick Setup) |
| MOST cost-effective | 사용한 만큼 과금, 공유(SP 공유·중앙 egress), 배치 처리, 수명 주기 |
| MOST secure / least privilege | 단기 자격 증명, 조건 키로 범위 제한, 예방 통제(SCP·RCP) + 탐지 통제 |
| LEAST downtime / minimal data loss | 지속 복제(CDC, 블록 복제) 후 짧은 전환 |
| MOST resilient | 다중 AZ 정적 안정성 → 다중 리전, 데이터 평면 기반 장애 조치 |

### 2. 제약 조건에 밑줄을 긋는다

지문 중간의 짧은 문장이 보기를 지운다.

- "코드를 바꿀 수 없다" → refactor 보기는 전부 탈락, rehost/replatform만 남는다
- "기존 IP를 그대로 써야 한다", "온프레미스 DNS로 조회해야 한다" → Route 53 Resolver 엔드포인트, BYOIP
- "계정이 계속 늘어난다", "새 계정에도 자동으로" → OU 대상 자동 배포(StackSets 자동 배포, Control Tower, 위임 관리자 auto-enable)
- "인터넷을 거치면 안 된다" → VPC endpoint, PrivateLink, Direct Connect

### 3. 보기를 비교할 때는 '차이 나는 부분'만 본다

SAP 보기는 앞부분이 똑같고 뒷부분 한두 단어만 다른 경우가 많다. 공통 부분은 무시하고 **다른 단어만 비교**하면 읽는 시간이 절반으로 준다.

### 4. 자주 나오는 오답 패턴

- IAM 사용자 + Access Key를 다른 계정에 주기 → 거의 항상 오답(역할 assume, Identity Center가 정답)
- "Lambda로 직접 만든다" vs 관리형 기능이 있을 때 → 관리형 기능이 정답
- AWS 관리형 KMS 키로 교차 계정 공유 → 불가능, 고객 관리형 키 필요
- Global Tables, 복제를 백업 대신 쓰기 → 삭제도 복제되므로 오답
- 장애 시 콘솔에서 레코드 수정 → 제어 평면 의존, ARC 라우팅 컨트롤이 정답

## 시간 관리

```text
180분 / 75문항
├─ 1회차 풀이: 130분 목표 (문항당 ~1분 45초)
│    └─ 2분이 넘어가면 일단 찍고 'Flag' 후 넘어간다
├─ 2회차 Flag 문항 재검토: 40분
└─ 마지막 10분: 미응답 0개 확인
```

## 6주 학습 플랜 (SAA 합격 이후 기준)

| 주차 | 할 일 |
| --- | --- |
| 1 | 도메인 2(보안·거버넌스) 노트 정리 + SAP LAB 도메인 2 연습 |
| 2 | 도메인 1(클라우드 네이티브·네트워크·생성형 AI) + 도메인 1 연습 |
| 3 | 도메인 4·3(마이그레이션·복원력·비용) + 해당 도메인 연습 |
| 4 | 도메인 5(운영·자동화) + 도메인 5 연습. 첫 75문항 모의고사 |
| 5 | 틀린 문제 다시 풀기, 약한 도메인 Skill Builder 실습, 모의고사 2회 |
| 6 | 공식 연습 문제(Official Practice Question Set)와 모의고사, 80% 이상 2회 연속이면 응시 |

## 공부할 공식 자료

- AWS Certification의 SAP-C03 Exam Guide (범위·비중의 기준 문서)
- AWS Skill Builder의 공식 연습 문제·모의고사
- AWS Well-Architected Framework와 Reliability·Security·Cost Optimization Pillar 백서
- AWS Prescriptive Guidance의 마이그레이션 전략(7R)과 멀티 계정 전략
