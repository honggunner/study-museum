---
title: SAP 06 · 운영 우수성·자동화 (Domain 5, 20%)
date: 2026-12-06
category: AWS SAP
tags: [SAP-C03, CICD, StackSets, 관측성, AI평가]
summary: 조직 단위 IaC 배포(StackSets·AFT·Service Catalog), 교차 계정 CI/CD와 점진 배포, 관측성·SLO, 운영 자동화와 생성형 AI 워크로드 평가
---

## TL;DR

- 조직 전체 배포는 **StackSets(서비스 관리형 + 자동 배포)**, Terraform 표준이면 **AFT**, 셀프서비스 표준 제품은 **Service Catalog**.
- 배포 안전장치는 **점진 배포(카나리·웨이브) + 베이크 타임 + 경보 기반 자동 롤백**. 코드는 CodeDeploy, 구성은 AppConfig.
- 관측성은 **교차 계정 관측성(모니터링 계정) + X-Ray/OpenTelemetry + Application Signals SLO**.

## 조직 단위 IaC

| 요구 | 정답 |
| --- | --- |
| OU의 새 계정에 기준 리소스 자동 배포·제거 | StackSets 서비스 관리형 권한 + automatic deployment |
| Control Tower 계정 발급을 Terraform·GitOps로 | **Account Factory for Terraform(AFT)** |
| 승인된 아키텍처만 셀프서비스 배포 | **Service Catalog**(포트폴리오 + 실행 제약 역할) |
| 프로그래밍 언어로 재사용 구성 요소 | **CDK** construct 라이브러리 + Aspects(cdk-nag) |
| 콘솔 직접 변경 탐지 | CloudFormation 드리프트 탐지(주기 실행·Config 규칙) |

## 교차 계정 CI/CD

```text
Tools 계정: CodePipeline ─ 아티팩트 버킷(고객 관리형 KMS 키)
   │  assume                       ▲ 키 정책·버킷 정책에서 대상 역할 허용
   ▼
Staging / Prod 계정: 배포 역할 + CloudFormation 실행 역할
```

- AWS 관리형 키(aws/s3)는 교차 계정 공유 불가 → **고객 관리형 KMS 키**
- 이미지 보안 게이트: **Inspector ECR 향상된 스캐닝** 결과로 Critical이면 실패

## 배포 전략

| 대상 | 방법 |
| --- | --- |
| ECS | 블루/그린(대상 그룹 2개, 테스트 리스너, 경보 롤백) |
| Lambda | 별칭 가중치 + CodeDeploy Canary/Linear(SAM DeploymentPreference) |
| 기능 플래그·운영 파라미터 | **AppConfig**(검증기, 배포 전략, 경보 롤백) |
| 다중 리전 | 웨이브 순차 배포 + 베이크 타임 + 자동 롤백 |

## 관측성

| 요구 | 정답 |
| --- | --- |
| 여러 계정 지표·로그·트레이스를 한 곳에서 | CloudWatch **교차 계정 관측성** |
| 요청 구간별 지연 | **X-Ray** / ADOT(OpenTelemetry) |
| SLO·오류 예산 경보 | **Application Signals** |
| 로그 장기 보관·SQL 분석 | 구독 필터 → Firehose → S3(Parquet) → Athena |
| Bedrock 토큰·지연·스로틀 | Bedrock CloudWatch 런타임 지표 + 모델 호출 로깅 |

## 운영 자동화

- **AWS Health 조직 뷰 → EventBridge → SSM Automation**: 예약 유지 관리 자동 대응
- **SSM Quick Setup 패치 정책**: 조직·다중 리전 패치 일정과 규정 준수 집계
- **EventBridge Scheduler**: 대규모·시간대별·일회성 일정, 재시도·DLQ
- **StackSets 동시성·장애 허용 설정**으로 다중 계정 배포 위험 제어

## 생성형 AI 운영

- 프롬프트·모델 변경 시 **Bedrock Evaluations**(자동 지표·LLM-as-a-judge·RAG 평가)를 CI/CD 품질 게이트로
- 운영 중에는 토큰 사용량·지연·스로틀링 지표로 경보, Guardrails 개입 횟수도 모니터링

## 시험 체크리스트

- [ ] StackSets 자동 배포, AFT, Service Catalog 사용처를 구분한다
- [ ] 교차 계정 파이프라인에 필요한 KMS·역할 구성을 말할 수 있다
- [ ] CodeDeploy(코드)와 AppConfig(구성)의 자동 롤백을 설명할 수 있다
- [ ] 교차 계정 관측성과 Application Signals SLO를 설명할 수 있다
