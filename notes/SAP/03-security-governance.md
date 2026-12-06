---
title: SAP 03 · 보안·규정 준수·거버넌스 (Domain 2, 25%)
date: 2026-12-06
category: AWS SAP
tags: [SAP-C03, Organizations, ControlTower, 데이터경계, Guardrails]
summary: 멀티 계정 거버넌스(Control Tower·SCP·RCP·위임 관리자), 데이터 경계, 탐지·대응 자동화, 암호화와 생성형 AI 보안까지
---

## TL;DR

- 멀티 계정 보안은 **예방(SCP·RCP·Control Tower 통제) + 탐지(GuardDuty·Config·Security Hub) + 자동 대응(EventBridge → SSM/Lambda)** 3단 구성이다.
- 보안 서비스는 **위임 관리자(delegated administrator) 계정 + 조직 자동 활성화**가 운영 부담 최소 답이다. 관리 계정에서 직접 운영하지 않는다.
- 데이터 경계(data perimeter)는 **신뢰할 수 있는 ID · 신뢰할 수 있는 리소스 · 예상된 네트워크** 3가지를 조건 키로 강제한다.

## 계정 구조와 통제

```text
Root
├─ Security OU      ─ Log Archive, Audit(위임 관리자: GuardDuty, Security Hub, Config 집계)
├─ Infrastructure OU ─ Network(TGW, egress), Shared Services
├─ Workloads OU     ─ Prod / Non-Prod
└─ Sandbox OU       ─ 예산 제한, 넓은 권한
```

| 도구 | 역할 |
| --- | --- |
| Control Tower | 랜딩 존 구성, 계정 팩토리, 예방·탐지·사전(proactive) 통제 |
| SCP | 계정의 IAM 주체가 할 수 있는 **최대 권한**(태그 강제, 리전 제한) |
| RCP(Resource Control Policy) | 리소스에 접근할 수 있는 **최대 권한**(외부 주체 차단) |
| 중앙 루트 접근 관리 | 멤버 계정 루트 자격 증명 제거, 필요 시 권한 있는 작업만 |
| Config 조직 규정 준수 팩 | 조직 전체에 규칙 묶음 배포 |
| Audit Manager | 규정(PCI, SOC 등) 증거 자동 수집 |

## 데이터 경계

| 경계 | 정책 위치 | 조건 키 예 |
| --- | --- | --- |
| 신뢰할 수 있는 ID만 내 리소스에 | RCP·리소스 정책 | `aws:PrincipalOrgID` |
| 내 ID는 신뢰할 수 있는 리소스에만 | SCP·VPC endpoint 정책 | `aws:ResourceOrgID` |
| 예상된 네트워크에서만 | 리소스 정책 | `aws:SourceVpce`, `aws:SourceIp`, `aws:ViaAWSService` |

## 탐지와 대응

| 서비스 | 무엇을 |
| --- | --- |
| GuardDuty | 위협 탐지(CloudTrail, VPC Flow, DNS, EKS, S3, Runtime) |
| Inspector | EC2·ECR·Lambda 취약점 |
| Macie | S3 민감 데이터 |
| Security Hub | 결과 집계·표준 점검 |
| Detective | 조사(그래프 분석) |
| IAM Access Analyzer | 외부 공유·미사용 권한, CloudTrail 기반 **정책 생성** |
| Network Access Analyzer | 의도치 않은 네트워크 경로 |
| Firewall Manager | WAF·SG·Network Firewall 정책을 조직 전체에 |

```text
자동 대응 흐름
Security Hub / GuardDuty 결과 ─▶ EventBridge 규칙 ─▶ SSM Automation(격리 SG, 스냅샷, 키 비활성화)
                                                └─▶ SNS / 티켓
```

침해 대응 기본: **격리(SG 교체) → 증거 보존(EBS 스냅샷, 메모리) → 자격 증명 무효화 → 분석(Detective)**. 인스턴스를 바로 종료하지 않는다.

## 자격 증명

- 사람: **IAM Identity Center** + 권한 세트. 감사인도 별도 권한 세트로.
- 온프레미스 서버·컨테이너: **IAM Roles Anywhere**(X.509 인증서로 임시 자격 증명)
- B2B 고객 사용자: **Cognito user pool + 고객사 SAML/OIDC 페더레이션**

## 암호화

| 요구 | 정답 |
| --- | --- |
| 키 자료를 AWS 밖에 보관해야 함 | KMS **External Key Store(XKS)** |
| 새 EBS 볼륨 강제 암호화 | 리전별 **EBS 기본 암호화** + SCP로 해제 차단 |
| 시크릿을 DR 리전에서도 | Secrets Manager **replica secret** |
| 교차 계정 백업 삭제 방지 | AWS Backup **Vault Lock(compliance mode)** + 교차 계정 복사 |
| 양자 내성 전송 암호화 | **ML-KEM 하이브리드 포스트 양자 TLS** 지원 엔드포인트·클라이언트 |
| 데이터 레이크 열·행 단위 권한 | Lake Formation(LF-Tags) |

## 생성형 AI 보안

- **Bedrock Guardrails**: 주제 거부, 유해 콘텐츠 필터, PII 마스킹, 근거성(grounding) 검사, 프롬프트 공격 탐지
- **VPC interface endpoint(PrivateLink)**로 Bedrock 호출을 인터넷 없이
- **모델 호출 로깅**으로 요청·응답을 S3/CloudWatch에 남겨 감사
- 모델 접근은 SCP·IAM 조건으로 허용 모델만

## 시험 체크리스트

- [ ] SCP와 RCP의 차이를 설명할 수 있다
- [ ] 위임 관리자 + auto-enable 패턴을 GuardDuty·Security Hub·Config에 적용할 수 있다
- [ ] 데이터 경계 3요소와 대표 조건 키를 말할 수 있다
- [ ] 침해 인스턴스 대응 순서를 말할 수 있다
