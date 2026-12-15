---
title: Systems Manager JIT 노드 접근 - 승인 정책과 권한 완전 정리
date: 2026-12-15
category: AWS
tags: [Systems Manager, JIT, IAM, Session Manager, 보안]
summary: 상시 ssm:StartSession 권한을 없애고, 요청과 승인을 거쳐 시간 제한 토큰으로만 서버에 접속하게 하는 SSM Just-in-time node access. 승인 정책 3종과 관리자·요청자·토큰·승인자·서비스 역할의 권한을 원문 기준으로 정리.
---

## TL;DR

- JIT의 목적은 **상시 권한(Standing Privilege) 제거**다. 요청(사유) → 정책 또는 사람 승인 → 시간 제한 토큰 → 접속.
- 승인 정책은 **SSM Document**(Manual 최대 50개, Auto 1개, Deny는 조직 단위)다. 적용되는 정책이 없는 노드는 **요청 자체가 불가**하다.
- **요청자에게는 `ssm:StartSession`을 주지 않는다.** JIT를 켜도 기존 권한은 그대로라서, StartSession 회수 + SCP + Break-glass까지 해야 전환이 끝난다.

> 출처 메모: AWS 문서 사이트에 직접 접속하지 못해 AWS SDK API 정의(botocore), IAM 액션·조건 키 데이터셋, AWS 관리형 정책 원문, 공식 문서 검색 요약으로 확인했다. 직접 확인하지 못한 부분은 `⚠️ 확인 필요`로 표시했다.

## "AWS JIT"가 가리키는 두 가지

| | 대상 | AWS 기능 |
|---|---|---|
| 노드 접속 JIT | EC2, 온프레미스 서버의 쉘/RDP | **Systems Manager Just-in-time node access** (2025-04 GA) |
| 계정 권한 JIT | AWS 콘솔/API 권한(Permission Set) | IAM Identity Center 기반 Temporary Elevated Access (TEAM, 파트너 제품) |

이 노트는 노드 접속 JIT가 중심이고, 계정 권한 JIT는 마지막에 비교한다.

## 왜 필요한가

```json
{
  "Effect": "Allow",
  "Action": "ssm:StartSession",
  "Resource": ["arn:aws:ec2:*:123456789012:instance/*", "arn:aws:ssm:*:*:document/SSM-SessionManagerRunShell"]
}
```

이 정책이 있으면 365일 언제든 운영 서버 쉘에 들어간다. 자격증명이 털리면 공격자도 마찬가지고, "누가 왜 누구 승인으로 들어갔나"가 남지 않는다.

```text
[Before] 사용자 ──(상시 ssm:StartSession)──▶ 서버
[After]  사용자 ──요청(사유)──▶ 정책 평가/승인 ──▶ 시간 제한 토큰 ──▶ 서버
```

## 전체 흐름

```text
① ssm:StartAccessRequest { Reason, Targets }
② Access Request 생성 (OpsItem, Automation 서브타입 "AccessRequest")
③ 정책 평가
   ├─ Deny-access에 걸림       → 거부
   ├─ Auto-approval에 맞음     → 즉시 승인 (1시간)
   ├─ Manual approval 적용     → 승인자에게 (Pending)
   └─ 적용 정책 없음            → 요청 불가
④ 상태: Pending → Approved / Rejected / Revoked / Expired
⑤ ssm:GetAccessToken(AccessRequestId) → 임시 자격증명
⑥ 토큰으로 ssm:StartSession(쉘) 또는 Fleet Manager RDP
   → Session.AccessType = "JustInTime" (일반 세션은 "Standard")
```

| 항목 | 값 (API 정의 기준) |
|---|---|
| 요청 API | `StartAccessRequest`: 필수 `Reason`(1~256자), `Targets`, 선택 `Tags` |
| 토큰 API | `GetAccessToken`: `AccessRequestId` → `Credentials`(AccessKeyId, SecretAccessKey, SessionToken, ExpirationTime) + `AccessRequestStatus` |
| 승인 정책의 정체 | SSM Document, DocumentType `ManualApprovalPolicy` / `AutoApprovalPolicy` |
| 요청의 정체 | OpsItem. `GetAccessToken`의 IAM 리소스 타입이 `opsitem` |
| 세션 필터 | `DescribeSessions`의 `AccessType` 필터 |

JIT는 **Session Manager(접속) + OpsCenter(요청 기록) + Automation(승인 워크플로) + SSM Document(정책)**를 묶은 기능이다. 권한도 이 네 영역에 걸친다.

## 승인 정책 3종

### 평가 규칙

```text
Deny-access    → 항상 Auto-approval보다 우선
Auto-approval  → 맞으면 자동 승인
Manual         → 여러 개가 맞으면 더 구체적인 정책이 이김
아무것도 없음   → 요청 불가 (기본 닫힘)
```

### Manual approval

| 항목 | 값 |
|---|---|
| 대상 지정 | 노드 태그 key-value |
| 승인자 | IAM Role, IAM Identity Center 사용자/그룹 |
| 단계 | 단계당 최대 5명, 최대 5단계. **모든 단계 승인** 후 허용 |
| 접근 기간 | 1~336시간 (승인 후 세션을 **시작할 수 있는** 시간) |
| 개수 | 계정·리전당 최대 50개 |

```text
정책 A: Environment=prod                  → SRE 리드 1단계, 4시간
정책 B: Environment=prod, DataClass=pii   → SRE 리드 → 보안팀 2단계, 2시간
→ prod + pii 서버는 더 구체적인 B 적용
```

### Auto-approval (Cedar)

| 항목 | 값 |
|---|---|
| 개수 | 계정·리전당 1개 (안에 여러 `permit` 문) |
| Document 이름 | `SSM-JustInTimeAccessAutoApprovalPolicy` |
| 접근 기간 | 1시간 고정 |
| 액션 | `getTokenForInstanceAccess` 고정 |
| 조건 재료 | 노드 태그, Identity Center 사용자 속성(사번, cost center, 조직, division), 주체 태그 |

> ⚠️ 확인 필요: Entity 타입 철자는 문서의 "Statement structure and built-in operators for auto-approval and deny-access policies" 페이지에서 확인한다.

```cedar
permit (
  principal in AWS::IdentityStore::Group::"<identity-center-group-id>",
  action == AWS::SSM::Action::"getTokenForInstanceAccess",
  resource
)
when {
  resource.hasTag("Environment") &&
  resource.getTag("Environment") == "dev"
};
```

`hasTag` 없이 `getTag`를 부르면 태그 없는 노드에서 에러가 난다. 항상 `hasTag`로 먼저 확인한다.

### Deny-access (Cedar `forbid`)

- **Organizations 단위**. 위임 관리자 계정에서 작성.
- 실체는 Document `SSM-JustInTimeAccessDenyAccessOrgPolicy`이며, RAM 리소스 공유 `SSMJustInTimeNodeAccessManagedResourceShare`로 멤버 계정에 배포된다 (관리형 정책 원문 기준).
- Manual approval까지 막는지는 확인하지 못했다. ⚠️ 확인 필요

```cedar
forbid (
  principal,
  action == AWS::SSM::Action::"getTokenForInstanceAccess",
  resource
)
when {
  resource.hasTag("System") &&
  resource.getTag("System") == "payment"
};
```

## 권한: 일곱 주체

```text
① 관리자          JIT 활성화, 승인 정책(Document) 작성
② 요청자          요청, 토큰 받기 (StartSession 없음)
③ 토큰 자격증명    승인 후 실제 접속용 임시 권한 (AWS가 범위 제한)
④ 승인자          요청 조회, 승인/거부/회수
⑤ 서비스 연결 역할  정책 평가, OpsItem 관리
⑥ 조직 전파        Deny 정책을 RAM으로 배포
⑦ 노드            SSM Agent 통신
```

### ① 관리자: 승인 정책 작성 권한 = 접근 권한

Auto-approval을 고칠 수 있으면 자기에게 자동 승인을 줄 수 있다. `ssm:DocumentType` 조건 키로 분리한다.

```json
{
  "Sid": "ManageJitApprovalPoliciesOnlyForSecurityAdmins",
  "Effect": "Allow",
  "Action": [
    "ssm:CreateDocument", "ssm:UpdateDocument", "ssm:UpdateDocumentDefaultVersion",
    "ssm:DeleteDocument", "ssm:GetDocument", "ssm:DescribeDocument"
  ],
  "Resource": "arn:aws:ssm:*:123456789012:document/*",
  "Condition": {
    "StringEquals": { "ssm:DocumentType": ["ManualApprovalPolicy", "AutoApprovalPolicy"] }
  }
}
```

```json
{
  "Sid": "DenyJitPolicyTamperingExceptSecurityAdmins",
  "Effect": "Deny",
  "Action": ["ssm:CreateDocument", "ssm:UpdateDocument", "ssm:UpdateDocumentDefaultVersion", "ssm:DeleteDocument"],
  "Resource": "*",
  "Condition": {
    "StringEquals": { "ssm:DocumentType": ["ManualApprovalPolicy", "AutoApprovalPolicy"] },
    "ArnNotLike": { "aws:PrincipalArn": "arn:aws:iam::*:role/SecurityJitAdmin" }
  }
}
```

활성화는 Systems Manager 통합 콘솔 + Quick Setup으로 하고, Organizations에서는 위임 관리자 계정에서 한다. 활성화 시 서비스 연결 역할이 생성되므로 첫 설정자에게는 Quick Setup 권한과 `iam:CreateServiceLinkedRole`이 필요하다.

### ② 요청자

| 액션 | 리소스 타입 | 조건 키 |
|---|---|---|
| `ssm:StartAccessRequest` | `instance`, `managed-instance` | `aws:ResourceTag/*`, `ssm:resourceTag/*`, `aws:RequestTag/*`, `aws:TagKeys` |
| `ssm:GetAccessToken` | `opsitem` | `aws:ResourceTag/*` |
| `ssm:ResumeSession`, `ssm:TerminateSession` | `session` | 세션 ID 태그 키 |

AWS 마이그레이션 가이드의 파일럿 정책도 이 네 액션이며, **`ssm:StartSession`은 제거**한다.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "RequestJitAccessOnlyToTaggedNodes",
      "Effect": "Allow",
      "Action": "ssm:StartAccessRequest",
      "Resource": ["arn:aws:ec2:*:123456789012:instance/*", "arn:aws:ssm:*:123456789012:managed-instance/*"],
      "Condition": { "StringEquals": { "aws:ResourceTag/Team": "platform" } }
    },
    {
      "Sid": "GetTokenForOwnRequests",
      "Effect": "Allow",
      "Action": "ssm:GetAccessToken",
      "Resource": "arn:aws:ssm:*:123456789012:opsitem/*"
    },
    {
      "Sid": "ManageOwnSessions",
      "Effect": "Allow",
      "Action": ["ssm:ResumeSession", "ssm:TerminateSession"],
      "Resource": "arn:aws:ssm:*:123456789012:session/${aws:userid}-*"
    }
  ]
}
```

- **IAM으로 요청 범위를 좁히고, 승인 정책으로 승인 방식을 정한다.** 두 겹 구조.
- 콘솔 조회용 `ssm:ListNodes`, `ssm:DescribeInstanceInformation`, `ssm:DescribeSessions`, `ssm:GetOpsItem` 등이 추가로 필요하다. ⚠️ 정확한 목록은 Setting up 페이지 확인.
- JIT 세션 ID가 `${aws:userid}-*` 형식인지는 ⚠️ 확인 필요.

### ③ 토큰 자격증명 (관리형 정책 원문)

`AWSSystemsManagerJustInTimeAccessTokenPolicy`

| Sid | 허용 | 리소스 / 조건 |
|---|---|---|
| SsmStartSession | `ssm:StartSession` | instance, managed-instance, `document/SSM-SessionManagerRunShell` |
| TerminateAndResumeSessionAndOpenDataChannel | `ssm:TerminateSession`, `ssm:ResumeSession`, `ssmmessages:OpenDataChannel` | `session/*` |
| GuiConnect | `ssm-guiconnect:StartConnection/GetConnection/CancelConnection` | `*` |
| SessionManagerKmsPermission | `kms:GenerateDataKey` | 키 태그 `SystemsManagerJustInTimeNodeAccessManaged=true` |
| RdpKmsPermission | `kms:CreateGrant` | 같은 태그 + ssm-guiconnect 경유 |
| RdpStartSession | `ssm:StartSession` | `document/AWS-StartPortForwardingSession`, `aws:CalledViaFirst = ssm-guiconnect.amazonaws.com` |
| SsmRdpSsoSetup(+SendCommand) | `identitystore:DescribeUser`, `ssm:SendCommand`(`AWSSSO-CreateSSOUser`) 등 | ssm-guiconnect 경유 |

`AWSSystemsManagerJustInTimeAccessTokenSessionPolicy`는 같은 구성에서 리소스를 Document로만 좁힌 세션 정책 버전이다.

운영 영향:
1. 쉘은 **기본 세션 문서 `SSM-SessionManagerRunShell`**로만 열린다. Session Manager 기본 설정의 로깅, KMS, Run As, 타임아웃이 JIT 세션에도 적용된다.
2. 포트포워딩은 **RDP(GUI Connect) 경유로만** 허용된다. 정책을 문자 그대로 읽으면 RDS 터널(`AWS-StartPortForwardingSessionToRemoteHost`)이나 커스텀 세션 문서는 범위 밖이다. ⚠️ 실제 지원 범위 확인 필요. DB 터널을 SSM으로 쓰고 있으면 전환 전에 반드시 테스트한다.
3. 세션 암호화 KMS 키에 **`SystemsManagerJustInTimeNodeAccessManaged=true` 태그**가 없으면 승인은 되는데 접속이 실패한다.

### ④ 승인자

- Manual approval 정책에 이름이 있어야 하고, IAM으로 승인 API를 호출할 수 있어야 한다.
- 단서: Automation 서브타입 `AccessRequest`, `SendAutomationSignal`의 SignalType에 `Approve`/`Reject`/**`Revoke`**, 서비스 역할이 `automation-execution`에 JIT 관리 태그를 붙임.

> ⚠️ 확인 필요: 승인이 `ssm:SendAutomationSignal`로 이뤄진다는 것은 위 단서에서 추론한 것이다. "Approving and denying just-in-time node access requests" 문서로 확인한다.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ViewAccessRequests",
      "Effect": "Allow",
      "Action": ["ssm:DescribeOpsItems", "ssm:GetOpsItem", "ssm:ListOpsItemEvents", "ssm:DescribeSessions"],
      "Resource": "*"
    },
    {
      "Sid": "ApproveRejectRevokeJitRequests",
      "Effect": "Allow",
      "Action": ["ssm:SendAutomationSignal", "ssm:DescribeAutomationExecutions", "ssm:GetAutomationExecution"],
      "Resource": "arn:aws:ssm:*:123456789012:automation-execution/*",
      "Condition": { "StringEquals": { "aws:ResourceTag/SystemsManagerJustInTimeNodeAccessManaged": "true" } }
    }
  ]
}
```

- 요청자 그룹과 승인자 그룹을 분리한다 (자기 승인 금지).
- 승인자는 최소 2명, 당번 체계로.
- 승인자 전원 부재에 대비해 Break-glass 역할을 둔다.

### ⑤ 서비스 연결 역할 `AWSServiceRoleForSystemsManagerJustInTimeAccess`

관리형 정책 `AWSSystemsManagerJustInTimeAccessServicePolicy` 원문 요약:

| 권한 | 의미 |
|---|---|
| `ssm:GetDocument/DescribeDocument` (DocumentType이 승인 정책일 때만) | 승인 정책 읽기 |
| `ssm:GetOpsItem/UpdateOpsItem` (같은 계정만) | 요청 상태 갱신 |
| `ssm:CreateOpsItem` + 태그 `...Managed=Replica` | 다른 계정으로 요청 복제 |
| `ssm:AddTagsToResource` on automation-execution | 승인 워크플로 실행에 관리 태그 |
| `ec2:DescribeTags`, `ssm:ListTagsForResource` | 노드 태그 읽기 → 정책 매칭 |
| `identitystore:*`(조회), `sso-directory:IsMemberInGroup`, `sso:ListInstances` | Identity Center 사용자/그룹 확인 |
| `kms:Decrypt` (Identity Center/Identity Store 경유만) | 암호화된 Identity Center 데이터 |
| `ssm:DescribeSessions`, `ssm-guiconnect:ListConnections` | 세션 상태 |
| `cloudwatch:PutMetricData` (namespace `AWS/SSM/JustInTimeAccess`) | 메트릭 발행 |

### ⑥ 조직 전파 `AWSSystemsManagerJustInTimeNodeAccessRolePropagationPolicy`

Quick Setup 구성과 위임 관리자 조회 → 각 계정에 `SSM-JustInTimeAccessDenyAccessOrgPolicy` 생성·갱신 → RAM 공유 `SSMJustInTimeNodeAccessManagedResourceShare`로 배포.

### ⑦ 노드

- SSM 관리형 노드여야 한다. 인스턴스 프로파일 `AmazonSSMManagedInstanceCore` 또는 Default Host Management Configuration(DHMC).
- Private 서브넷이면 `ssm`, `ssmmessages`, `ec2messages` VPC Endpoint (KMS 암호화 시 `kms`도).

## Session Manager에서 전환

**JIT를 켜도 기존 IAM 정책과 Session Manager 설정은 바뀌지 않는다.** StartSession이 남은 사람은 JIT를 우회한다.

```text
1주차  JIT 활성화 + dev Auto-approval, 파일럿 3명 StartSession 회수
2주차  stg Manual approval, 알림·로그·KMS 태그·포트포워딩 점검
3주차  prod Manual approval, 전 인원 전환
4주차  SCP로 StartSession 우회 차단 + Break-glass 예외
```

`ssm:StartSession`에는 조건 키 `ssm:AccessRequestId`가 있다.

> ⚠️ 확인 필요: 아래 SCP는 조건 키 정의에서 추론한 설계다. JIT 세션에 이 키가 채워지는지 파일럿 계정에서 먼저 테스트한다.

```json
{
  "Sid": "DenyStartSessionWithoutJit",
  "Effect": "Deny",
  "Action": "ssm:StartSession",
  "Resource": "*",
  "Condition": {
    "Null": { "ssm:AccessRequestId": "true" },
    "ArnNotLike": {
      "aws:PrincipalArn": ["arn:aws:iam::*:role/BreakGlassAdmin", "arn:aws:iam::*:role/aws-service-role/*"]
    }
  }
}
```

Break-glass 역할은 평소 사용 금지(MFA, 별도 보관), 사용 즉시 CloudTrail + EventBridge 알람.

## 실습 / 예시

```bash
# 1. 요청
aws ssm start-access-request \
  --reason "INC-1234 장애 대응: nginx 로그 확인" \
  --targets Key=InstanceIds,Values=i-0123456789abcdef0

# 2. 승인 후 토큰 (Pending이면 상태만 옴)
aws ssm get-access-token --access-request-id <AccessRequestId>

# 3. 받은 임시 자격증명으로 접속
AWS_ACCESS_KEY_ID=... AWS_SECRET_ACCESS_KEY=... AWS_SESSION_TOKEN=... \
  aws ssm start-session --target i-0123456789abcdef0

# JIT 세션만 조회
aws ssm describe-sessions --state History --filters key=AccessType,value=JustInTime
```

## 실무 포인트

- **세션은 자동 종료되지 않는다.** 접근 기간이 끝나도 열린 세션은 유지된다. Session Manager 기본 설정에서 최대 세션 시간과 유휴 타임아웃을 반드시 설정한다.
- 승인된 요청도 `Revoked`로 회수할 수 있다.
- 접근 요청 기록은 1년 보관. 세션 내용은 Session Manager 로깅(S3/CloudWatch Logs) 설정을 따른다.
- EventBridge로 요청 실패, 수동 승인 상태 변화 이벤트를 받아 Slack 알림·티켓 연동에 쓴다.
- RDP는 Fleet Manager 원격 데스크톱(GUI Connect) 경유로 지원된다.
- 요금은 노드-시간당 과금, 활성화한 달의 남은 기간 + 다음 한 달 무료 체험. 단가는 ⚠️ AWS 요금 페이지 확인.

## 계정 권한 JIT와 비교

| | SSM JIT node access | Identity Center Temporary Elevated Access |
|---|---|---|
| 대상 | 서버 쉘/RDP | AWS 콘솔·API 권한 |
| 구현 | AWS 네이티브 | TEAM(AWS 오픈소스), CyberArk, Okta, Apono, Entra PIM 등 |
| 원리 | 요청 → 정책 평가 → 접속 전용 임시 토큰 | 요청 → 승인 → Account Assignment 생성 → 만료 시 삭제 |
| 핵심 API | `ssm:StartAccessRequest`, `ssm:GetAccessToken` | `sso:CreateAccountAssignment`, `sso:DeleteAccountAssignment` |
| 주의 | 열린 세션 자동 종료 안 됨 | 할당 삭제 후에도 이미 받은 콘솔 세션은 유지될 수 있음 |

두 가지를 함께 쓰면 AWS 권한과 서버 접속 양쪽에서 Zero Standing Privileges가 완성된다.

## 대화에서 나온 질문

**Q. AWS JIT를 권한까지 아주 자세하게 알고 싶다.**
A. 권한은 일곱 주체로 나눠 보면 정리된다. 관리자(승인 정책 = 접근 권한이므로 `ssm:DocumentType`으로 분리), 요청자(`StartAccessRequest`, `GetAccessToken`만, StartSession 없음), 토큰 자격증명(AWS 관리형 정책이 기본 쉘 문서·RDP·태그된 KMS 키로 제한), 승인자(승인 정책 지정 + 승인 API 권한), 서비스 연결 역할(정책·OpsItem·Identity Center 조회), 조직 전파(Deny 정책 RAM 배포), 노드(SSM 관리형 노드).

## 셀프 체크

1. JIT와 Manual 정책을 만들었는데 승인 없는 접속 기록이 있다. 원인은?
2. 승인됐는데 접속이 `AccessDenied`다. KMS 암호화를 켜 둔 상태라면 무엇부터 보나?
3. 개발자에게 `ssm:CreateDocument`를 넓게 주면 JIT 관점에서 어떤 위험이 있나?
4. prod 4시간 승인 후 3시간 59분에 연 세션은 언제 끊기나?
5. dev 자동 승인, prod 2단계 승인, 결제 서버 자동 승인 금지는 각각 어떤 정책 유형으로 구현하나?

## 다음에 공부할 것

- [ ] ⚠️ 표시 항목을 콘솔·공식 문서로 검증 (Cedar Entity 철자, 승인 API, `ssm:AccessRequestId` SCP 동작, 포트포워딩 범위)
- [ ] TEAM 아키텍처와 Identity Center Account Assignment 기반 계정 권한 JIT
- [ ] Session Manager 로깅·KMS·VPC Endpoint 설계
