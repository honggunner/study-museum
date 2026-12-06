---
title: SAA 02 · 보안 아키텍처 (Domain 1, 30%)
date: 2026-12-06
category: AWS SAA
tags: [SAA-C03, IAM, KMS, VPC보안, WAF]
summary: IAM 정책 평가와 SCP, 암호화(KMS·CloudHSM·Secrets Manager), VPC 보안, 탐지 서비스 비교까지 보안 도메인 핵심 정리
---

## TL;DR

- **사람은 Identity Center(SSO), 워크로드는 IAM Role**. 장기 Access Key가 정답인 문제는 없다.
- 권한은 **명시적 Deny > 명시적 Allow > 암묵적 Deny**. SCP와 Permissions Boundary는 권한을 **주지 않고 상한만** 정한다.
- 탐지 서비스는 이름으로 외운다: **GuardDuty(위협)**, **Inspector(취약점)**, **Macie(S3 PII)**, **Config(설정 준수)**, **CloudTrail(API 감사)**, **Security Hub(모아 보기)**.

## IAM

### 정책 종류

| 정책 | 붙는 곳 | 역할 |
| --- | --- | --- |
| Identity-based | 사용자·그룹·역할 | 이 주체가 무엇을 할 수 있나 |
| Resource-based | S3 버킷, SQS, KMS 키 등 | 누가 이 리소스에 접근할 수 있나(교차 계정 가능) |
| Permissions Boundary | 사용자·역할 | 그 주체가 가질 수 있는 **최대** 권한 |
| SCP (Organizations) | OU·계정 | 계정 전체의 **최대** 권한. 관리 계정에는 적용 안 됨 |
| Session policy | AssumeRole 세션 | 세션의 권한을 더 줄임 |

```text
요청 평가 순서(단순화)
명시적 Deny 있음? ── 예 → 거부
        │ 아니오
SCP·Boundary·Session 정책이 허용 범위에 포함? ── 아니오 → 거부
        │ 예
Identity 또는 Resource 정책에 Allow? ── 예 → 허용 / 아니오 → 거부(암묵적)
```

### 시험 단골 패턴

- **EC2·Lambda·ECS → AWS API**: IAM Role(인스턴스 프로파일, 실행 역할, 태스크 역할)
- **교차 계정**: 상대 계정에서 Assume할 수 있는 Role + 신뢰 정책. 제3자 SaaS면 **External ID** 추가
- **조직 계정 전체에 S3 공유**: 버킷 정책에 `aws:PrincipalOrgID`
- **역할 생성을 위임하되 권한 상승 방지**: Permissions Boundary 강제
- **특정 리전만 허용**: SCP + `aws:RequestedRegion`(글로벌 서비스 예외)
- **여러 계정 SSO**: IAM Identity Center + 외부 IdP(SAML/SCIM)
- **앱 사용자 로그인**: Cognito **User Pool**(인증) → **Identity Pool**(임시 AWS 자격 증명)

## 데이터 보호 (암호화)

### S3 암호화 옵션

| 방식 | 키 관리 | 특징 |
| --- | --- | --- |
| SSE-S3 | AWS가 전부 | 기본값. 키 통제·감사 불가 |
| SSE-KMS | KMS 키 | 키 정책으로 권한 분리, CloudTrail 감사. 요청량이 많으면 S3 Bucket Key로 KMS 호출 비용 절감 |
| DSSE-KMS | KMS 키 | 이중 계층 암호화(규정 요구 시) |
| SSE-C | 고객이 요청마다 키 전달 | 키 보관 책임이 고객에게 |
| 클라이언트 측 | 고객 | 업로드 전에 암호화 |

- 전송 중 암호화 강제: 버킷 정책 `aws:SecureTransport = false` → Deny
- 삭제·변경 불가(WORM): **Object Lock** — Compliance(root도 불가) / Governance(특별 권한이면 우회)

### KMS vs CloudHSM vs Secrets Manager vs Parameter Store

| 서비스 | 용도 | 기억할 점 |
| --- | --- | --- |
| KMS | 암호화 키 관리 | 대부분 서비스와 통합. 고객 관리형 키는 자동 교체 가능. **Multi-Region Key**로 리전 간 복호화 |
| CloudHSM | 단일 테넌트 HSM | 고객이 키·HSM 사용자를 완전히 통제 |
| Secrets Manager | 비밀값(DB 비밀번호, API 키) | **자동 교체(rotation)**, RDS 연동, 교차 리전 복제 |
| Parameter Store | 설정값 + SecureString | 저렴(표준 무료), 교체 기능 없음 |

### EBS·RDS 기존 리소스 암호화

```text
암호화 안 된 볼륨/DB → 스냅샷 → 스냅샷 복사(암호화 켜기) → 복원/새 볼륨 생성 → 교체
```

- EBS **기본 암호화** 설정은 이후 새로 만드는 볼륨에만 적용된다.
- RDS는 생성 시에만 암호화를 고를 수 있다. 암호화된 DB의 Read Replica와 스냅샷도 암호화된다.

### 기타

- ACM 인증서: **CloudFront용은 us-east-1**, ALB용은 ALB가 있는 리전
- EC2 메타데이터: **IMDSv2 필수**로 SSRF 자격 증명 탈취 완화

## 네트워크 보안

### Security Group vs NACL

| | Security Group | NACL |
| --- | --- | --- |
| 적용 단위 | ENI(인스턴스) | 서브넷 |
| 상태 | Stateful (응답 자동 허용) | Stateless (응답 포트도 열어야 함, 임시 포트 1024-65535) |
| 규칙 | Allow만 | Allow + **Deny** |
| 평가 | 모든 규칙 | 번호 낮은 순서, 처음 일치 |
| 특기 | 다른 SG를 소스로 참조 | 특정 IP 차단 |

### VPC Endpoint

| | Gateway Endpoint | Interface Endpoint (PrivateLink) |
| --- | --- | --- |
| 대상 | **S3, DynamoDB만** | 대부분의 AWS 서비스, 자체 서비스 |
| 방식 | 라우팅 테이블에 경로 추가 | 서브넷에 ENI(사설 IP) 생성 |
| 비용 | **무료** | 시간당 + GB당 |
| 온프레미스에서 사용 | 불가 | 가능(DX/VPN 경유) |

- 버킷을 엔드포인트 경유로만 허용: 버킷 정책 `aws:SourceVpce`
- Endpoint Policy로 엔드포인트를 통해 접근할 수 있는 리소스를 제한할 수도 있다.

### 경계 보안 서비스

| 서비스 | 계층 | 막는 것 |
| --- | --- | --- |
| AWS WAF | L7 (CloudFront, ALB, API Gateway, AppSync, Cognito) | SQLi, XSS, 봇, Rate limit, 지역 차단 |
| Shield Standard | L3/L4 | 기본 DDoS. 모든 고객 무료 |
| Shield Advanced | L3~L7 | 대규모 DDoS, SRT 지원, 비용 보호 |
| Network Firewall | VPC | Stateful 검사, 도메인 필터, IPS |
| Route 53 Resolver DNS Firewall | DNS | 악성 도메인 질의 차단 |
| Firewall Manager | 조직 | 여러 계정에 WAF·SG·Shield 정책 일괄 적용 |

### 접속

- 프라이빗 EC2 셸 접속: **Session Manager** (포트·Bastion·SSH 키 불필요, 세션 로깅)
- 온프레미스 연결 암호화: Direct Connect는 기본 암호화가 아니다 → **DX 위에 IPsec VPN** 또는 MACsec

## 탐지·감사 서비스 비교

| 서비스 | 한 줄 정의 | 키워드 |
| --- | --- | --- |
| CloudTrail | API 호출 기록 | 누가·언제·무엇을, 조직 트레일, 무결성 검증 |
| Config | 리소스 설정 이력·규정 준수 | 규칙, 자동 수정(SSM Automation) |
| GuardDuty | 위협 탐지(ML) | Flow Logs·DNS·CloudTrail 분석, 채굴, 악성 IP |
| Inspector | 취약점 스캔 | EC2, ECR, Lambda의 CVE |
| Macie | S3 민감 데이터 탐지 | PII, 카드번호 |
| Security Hub | 보안 결과 집계 | CIS·FSBP 표준 점수 |
| Detective | 사건 조사 | 원인 분석, 그래프 시각화 |
| Audit Manager / Artifact | 감사 증적 / AWS 규정 준수 보고서 | SOC, ISO 보고서 다운로드는 Artifact |

## 실무 포인트

- 운영에서도 똑같다. EKS라면 IRSA나 **EKS Pod Identity**로 파드에 Role을 준다(노드 Role 공유 금지).
- SCP는 "막는 것"만 한다. SCP에 Allow를 써도 IAM 정책에 Allow가 없으면 아무 권한이 없다.
- KMS 교차 계정 사용은 **키 정책 + 상대 계정 IAM 정책**이 둘 다 필요하다. 버킷 정책만 열어서는 SSE-KMS 객체를 못 읽는다.

## 다음에 공부할 것

- [ ] IAM 정책 조건 키 모음: `aws:SourceIp`, `aws:SourceVpce`, `aws:PrincipalOrgID`, `aws:RequestedRegion`, `aws:MultiFactorAuthPresent`
- [ ] Control Tower와 Landing Zone 구조
- [ ] SAA LAB에서 D1 보안 연습 40문제
