---
title: AWS Ops Agent 기초 — 장애를 먼저 조사하는 AI SRE
date: 2026-12-04
category: AWS
tags: [AWS Ops Agent, DevOps Agent, AIOps, Incident Response, SRE]
summary: AWS DevOps Agent가 이름을 바꾼 AWS Ops Agent의 기초. Agent Space, Topology, 조사(Investigation)부터 Mitigation Plan과 예방 권고까지의 흐름, IAM 3역할 구조, 트리거 연결과 과금 모델을 정리한다.
---

## TL;DR
- **AWS Ops Agent**는 2025-12 re:Invent에서 Preview로 나온 **AWS DevOps Agent**가 2026-03-31 GA 후, 2026-12-02(re:Invent 2026)에 **이름을 바꾸고 범위를 넓힌 서비스**다. 알람·티켓이 들어오면 사람보다 먼저 **조사 → Root Cause 추정 → Mitigation Plan 제시**를 하는 "on-call AI SRE"다.
- 모든 것은 **Agent Space** 안에서 돈다. Agent Space는 "에이전트가 볼 수 있는 계정·통합 도구·사람"을 묶는 **접근 경계이자 조사 기록 단위**다. 보통 서비스/on-call 팀 단위로 만든다.
- 기본은 **읽기 전용 조사자**다. 고치는 건 사람이 한다. 2026-12부터는 **Directed Mitigation Plan**으로 "허용한 액션만, 승인 후 실행"하는 길이 열렸다.

> ⚠️ 헷갈림 주의: **Google Cloud의 "Ops Agent"**(GCE VM에 까는 로그·메트릭 수집기)나 **CloudWatch Agent**와는 전혀 다른 물건이다. AWS Ops Agent는 **에이전트를 설치하는 게 아니라**, AWS가 운영하는 AI 에이전트에게 내 계정을 읽을 권한을 주는 **관리형 서비스**다.

## 이름과 타임라인

| 시점 | 이벤트 |
|------|--------|
| 2025-12-02 | **AWS DevOps Agent** Preview (re:Invent 2025, "frontier agent") |
| 2026-03-31 | **GA**. Private connection(VPC 내부 도구 연결), Azure·온프렘 조사, Custom Skills, 커스텀 차트·리포트 추가. 유료 전환 |
| 2026-06 | **Custom SRE Agent**, BYO Sub-agent(A2A), **MCP/A2A Headless 접근**, Memory |
| 2026-09~10 | Slack·Microsoft Teams 연동, 피드백 학습 Memory 강화. **서울 리전(ap-northeast-2)** 등 리전 확장 |
| 2026-11 | AWS Organizations(OU 단위 연결), GovCloud, Sandbox 코드 실행(Preview), Memory Dreaming |
| 2026-12-02 | **AWS Ops Agent로 Rename**. 네트워킹·AI 워크로드·FinOps·Well-Architected 전문성 추가, Directed Mitigation Plan, Constellations, Code Change Risk Analysis GA |

> 이름이 "DevOps"에서 "Ops"로 바뀐 이유: 장애 대응(DevOps/SRE)만이 아니라 네트워크, 비용(FinOps), 아키텍처 리뷰까지 **IT 운영 전반**으로 범위를 넓혔기 때문이다. 문서 URL은 아직 `docs.aws.amazon.com/devopsagent/`를 쓴다.

## 이 서비스가 푸는 문제

새벽 3시 알람이 울렸을 때 on-call이 하는 일을 떠올려 보면:

```text
알람 수신 → 대시보드 열기 → 어떤 서비스? → 최근 배포 있었나? (GitHub/ArgoCD)
→ 로그 뒤지기 (CloudWatch Logs/Datadog/Splunk) → 의존 서비스 상태 → 가설 → 검증 → 조치
          └──────────────── 이 "조사" 구간이 MTTR의 대부분 ────────────────┘
```

Ops Agent는 **알람이 들어오는 순간 이 조사 구간을 병렬로 먼저 돌려 둔다**. 사람이 노트북을 열 즈음에는 타임라인·가설·근거·조치안이 정리돼 있는 것이 목표다.

## 핵심 개념

### 1. Agent Space
- 에이전트의 **작업 공간이자 접근 경계**. 아래를 묶는다.
  - 연결된 **AWS 계정**(Primary + Secondary, 또는 Organizations OU)
  - **통합 도구**(관측성, 코드, CI/CD, 티켓팅, 채팅)
  - 접근할 **사람**(Operator Web App 권한)
- **리전 리소스**다. 조사 기록·Memory·Skill이 Agent Space별로 격리된다.
- 기본 동시성: 조사 3개, 채팅 10개(조정 가능).

### 2. Topology
- Agent Space를 만들면 연결된 계정의 리소스와 **관계(의존성) 지도**를 자동으로 그린다. ALB → ECS/EKS → RDS/DynamoDB 같은 호출 관계, 배포 파이프라인과 리소스의 연결 등.
- 조사할 때 "이 알람의 리소스가 누구에게 영향을 주고, 무엇에 의존하나"를 이 지도로 좁힌다. **Agent Space 범위가 너무 넓으면 노이즈가 늘고, 너무 좁으면 원인을 놓친다.**

### 3. Investigation (조사)
- 알람·티켓·웹훅·채팅으로 시작된다.
- 메트릭·로그·트레이스·최근 배포/코드 변경·설정 변경(CloudTrail)을 엮어 **가설을 세우고 검증**하는 과정을 **Investigation Timeline**에 단계별로 남긴다.
- 결과: **Root Cause 추정 + 근거 + Mitigation Plan(조치안)**. 결과는 Web App, Slack/Teams, ServiceNow·PagerDuty 티켓에 기록된다.

### 4. Prevention (예방, Ops Backlog)
- 과거 조사들을 모아 주기적으로 **Evaluation**을 돌려 "다시 안 터지게 하려면"을 권고한다.
- 관측성(빠진 알람·메트릭), 코드, 파이프라인, 인프라 아키텍처 범주로 정리돼 Web App의 **Ops Backlog**에 쌓인다.

### 5. 접점
| 접점 | 용도 |
|------|------|
| AWS 콘솔 | 관리자: Agent Space 생성, 계정·통합 연결 |
| **Operator Web App** | on-call: 조사 보기, 채팅, Topology 탐색, 권고 검토, AWS Support 케이스 생성 |
| Slack / Teams | 조사 결과 알림, 채팅으로 질문 |
| MCP / A2A 엔드포인트 | Kiro·Claude Code 같은 IDE/CLI나 다른 에이전트에서 Headless 호출 |

## 동작 흐름 한 장

```text
 [트리거]                          [Agent Space]                                [출력]
 CloudWatch Alarm ─EventBridge─┐
 Datadog/Dynatrace ──webhook───┤    ┌───────────────────────────────┐
 PagerDuty ────────webhook─────┼──▶ │ Investigation                 │ ──▶ Web App 타임라인
 ServiceNow ticket ────────────┤    │  1) Topology로 영향 범위 파악   │ ──▶ Slack/Teams
 Slack/Web App 채팅 ───────────┘    │  2) 메트릭·로그·트레이스 조회    │ ──▶ ServiceNow/PagerDuty 업데이트
                                    │  3) 최근 배포·코드·설정 변경 대조 │
                                    │  4) 가설 → 검증 → Root Cause     │
                                    │  5) Mitigation Plan 작성        │
                                    └──────────────┬────────────────┘
                                                   ▼
                                        Evaluation (주기) → Ops Backlog 예방 권고
```

## IAM 구조: 역할 3종

| 역할 | 위치 | 하는 일 |
|------|------|--------|
| **Primary account role** | Agent Space를 만든 계정 | 에이전트가 이 계정 리소스를 읽고, Secondary 역할을 Assume |
| **Secondary(source) account role** | 연결한 다른 계정들 | 해당 계정 리소스 읽기. Trust Policy로 Primary 쪽 에이전트만 허용 |
| **Web App(Operator) role** | Primary 계정 | **사람**이 Web App에서 볼 수 있는 범위(조사·권고·채팅). AgentSpaceId 조건으로 좁힘 |

- 에이전트 역할의 기본 권한은 AWS 관리형 **읽기 전용** 정책을 붙인다(문서에 `AIOpsAssistantPolicy` 계열 이름이 나온다).
- **에이전트 권한(무엇을 조사하나)과 운영자 권한(누가 결과를 보나)을 분리**하는 것이 핵심 설계 포인트.

> ⚠️ 확인 필요: 관리형 정책 이름이 자료마다 다르다(`AIOpsAssistantPolicy` vs 서드파티 예제의 `AIDevOpsAgentAccessPolicy`). 실제 적용 전에 IAM 콘솔의 AWS 관리형 정책 목록에서 확인한다.

## 실습 / 예시

### 1) 셋업 순서 (콘솔)

```text
1. 리전 선택 (서울 ap-northeast-2 가능) → AWS Ops Agent 콘솔
2. Agent Space 생성 (예: payments-prod) → Primary account role 자동 생성/지정
3. Capabilities > Cloud: Secondary 계정 추가 (각 계정에 역할 + Trust Policy 배포)
   또는 AWS Organizations에서 OU 단위로 연결
4. 통합 연결: CloudWatch(기본) + Datadog/Splunk/New Relic, GitHub/GitLab, ServiceNow/PagerDuty, Slack
5. EKS 클러스터가 있으면 Access Entry 추가 (아래)
6. 트리거 연결: Webhook 생성 → 알람 파이프라인 연결
7. Operator Web App 접근 권한 부여 → on-call에게 공유
8. 일부러 장애 내고(알람 ALARM 강제) 조사 품질 검증
```

### 2) EKS 클러스터 읽기 권한 주기 (Access Entry)

```bash
# 클러스터가 Secondary 계정에 있으면 그 계정의 에이전트 역할 ARN을 쓴다 (Primary 역할 쓰면 인증 실패)
ROLE_ARN=arn:aws:iam::123456789012:role/OpsAgentSecondaryRole

aws eks create-access-entry \
  --cluster-name my-cluster \
  --principal-arn "$ROLE_ARN"

aws eks associate-access-policy \
  --cluster-name my-cluster \
  --principal-arn "$ROLE_ARN" \
  --policy-arn arn:aws:eks::aws:cluster-access-policy/AmazonAIOpsAssistantPolicy \
  --access-scope type=cluster
```

> Primary 역할 ARN은 콘솔의 Agent Space → Capabilities → Cloud → Primary Source → Edit에서 볼 수 있다. Private 전용 API 엔드포인트 클러스터라면 Private connection(VPC Lattice)이 필요하다(딥다이브 노트 참고).

### 3) 웹훅 페이로드 (incident 스키마)

```json
{
  "eventType": "incident",
  "incidentId": "INC-20261204-001",
  "action": "created",
  "priority": "HIGH",
  "title": "my-api 5xx rate > 5% on ALB",
  "description": "ALB HTTPCode_Target_5XX_Count 급증",
  "timestamp": "2026-12-04T03:12:00Z",
  "service": "my-api",
  "data": { "originalEvent": "원본 알람 이벤트를 그대로 넣는다" }
}
```

- `action`: `created | updated | closed | resolved`, `priority`: `CRITICAL | HIGH | MEDIUM | LOW | MINIMAL`
- 인증: **HMAC**(시스템이 서명 시크릿 생성) 또는 **API key** 중 선택. 시크릿은 Secrets Manager에 보관.
- 웹훅은 CloudFormation으로 만들 수 없고 콘솔에서 생성해 시크릿을 받아야 한다는 보고가 있다.

### 4) CloudWatch Alarm → Ops Agent 연결

CloudWatch Alarm에는 Ops Agent를 직접 부르는 액션이 없어서 다리를 놓는다.

```text
CloudWatch Alarm (state=ALARM)
   └─▶ EventBridge Rule (source: aws.cloudwatch, detail-type: CloudWatch Alarm State Change)
          └─▶ Lambda (페이로드 변환 + HMAC 서명) ─▶ Ops Agent Webhook URL
```

```json
{
  "source": ["aws.cloudwatch"],
  "detail-type": ["CloudWatch Alarm State Change"],
  "detail": { "state": { "value": ["ALARM"] } }
}
```

```python
# lambda_function.py — 알람 이벤트를 incident 스키마로 바꿔 HMAC 서명 후 전송
import base64, hashlib, hmac, json, os, time, urllib.request
import boto3

secret = boto3.client("secretsmanager").get_secret_value(
    SecretId=os.environ["WEBHOOK_SECRET_ID"])["SecretString"]

def handler(event, context):
    d = event["detail"]
    body = json.dumps({
        "eventType": "incident",
        "incidentId": f'{d["alarmName"]}-{event["time"]}',
        "action": "created",
        "priority": "HIGH",
        "title": d["alarmName"],
        "description": d["state"].get("reason", ""),
        "timestamp": event["time"],
        "data": event,
    })
    ts = str(int(time.time()))
    sig = base64.b64encode(
        hmac.new(secret.encode(), f"{ts}:{body}".encode(), hashlib.sha256).digest()
    ).decode()
    req = urllib.request.Request(os.environ["WEBHOOK_URL"], data=body.encode(), method="POST",
        headers={"Content-Type": "application/json",
                 "x-amzn-event-timestamp": ts,      # ⚠️ 헤더 이름은 문서 확인
                 "x-amzn-event-signature": sig})    # ⚠️ 헤더 이름·인코딩은 문서 확인
    with urllib.request.urlopen(req, timeout=10) as r:
        return {"status": r.status}
```

> ⚠️ 확인 필요: 서명 대상이 `timestamp:payload` 문자열의 HMAC-SHA256이라는 점은 여러 샘플에서 일치하지만, **헤더 이름과 인코딩(base64/hex)** 은 공식 웹훅 문서(Invoking Ops Agent through Webhook)에서 확인하고 맞춘다.

## 과금

- **Agent-second 단위 종량제**: Investigation, Evaluation, 온디맨드 SRE 작업 모두 **$0.0083/agent-second**(≈ 시간당 $29.88). 유휴 시간·좌석·Agent Space 개수 요금은 없다.
- 신규 고객은 GA 이후 첫 작업부터 **2개월 무료 체험**. AWS Support 플랜 사용액에 따라 월 크레딧이 붙는다.
- 감 잡기: 조사 1건 10분 ≈ **$5**. 시끄러운 알람이 하루 100번 조사를 띄우면 하루 **$500**이다. → **트리거 필터링이 곧 비용 관리**다.

## 실무 포인트

- **Agent Space = on-call 경계**로 설계한다. prod와 non-prod를 섞지 않는다. 한 팀이 받는 알람의 원인을 볼 수 있을 만큼만 넓게.
- **모든 알람을 연결하지 않는다.** 사람이 깨어나서 조사하는 알람(P1/P2, 사용자 영향)만 보낸다. `OK` 상태 전환, 플래핑 알람은 EventBridge 패턴에서 걸러낸다.
- **조사 품질 = 관측성 품질.** 로그가 구조화돼 있지 않거나, 배포 이벤트가 연결 안 돼 있으면 "최근 변경" 가설을 못 세운다. GitHub/GitLab·CI/CD 연결은 거의 필수.
- **결과를 맹신하지 않는다.** AWS도 "중요 프로덕션에 의존하기 전에 실제 사고 샘플로 정확도를 평가하라"고 권한다. 도입 초기엔 과거 사고를 재현해 답을 비교한다.
- **EKS는 Access Entry를 잊기 쉽다.** IAM만 주면 kubectl 레벨 정보(Pod 이벤트, 재시작, OOMKilled)를 못 본다.

## 대화에서 나온 질문

**Q. AWS Ops Agent가 뭐야? DevOps Agent랑 다른 거야?**
A. 같은 서비스다. 2025-12 Preview, 2026-03 GA된 **AWS DevOps Agent**가 2026-12-02에 **AWS Ops Agent**로 이름을 바꿨다. 장애 조사(Incident Response)라는 핵심은 그대로이고, 네트워킹·AI 워크로드·FinOps·Well-Architected까지 범위를 넓히면서 "DevOps"를 뺐다. 설치형 수집 에이전트(GCP Ops Agent, CloudWatch Agent)와는 다른 관리형 AI 서비스다.

## 다음에 공부할 것
- [ ] 딥다이브: Skills, MCP 서버, Custom Agent, Memory → [딥다이브 노트](#/note/AWS-aws-ops-agent-deep-dive)
- [ ] Directed Mitigation Plan으로 "승인 후 자동 조치" 범위 설계
- [ ] ArgoCD 배포 이벤트를 Ops Agent가 "최근 변경"으로 인식하게 연결하는 방법
