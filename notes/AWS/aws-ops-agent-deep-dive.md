---
title: AWS Ops Agent 딥다이브 — Skills·MCP·Custom Agent부터 승인형 자동 조치까지
date: 2026-12-04
category: AWS
tags: [AWS Ops Agent, Agent Skills, MCP, Multi-Account, AIOps]
summary: AWS Ops Agent를 실무에 맞게 키우는 방법. Skills와 MCP로 사내 지식·도구를 붙이고, Organizations·Constellations로 멀티 계정·팀을 묶고, Directed Mitigation Plan으로 승인형 자동 조치를 여는 설계와 비용·보안 가드레일을 정리한다.
---

## TL;DR
- 기본 Ops Agent는 "AWS를 잘 아는 신입 SRE"다. **Skills(우리 런북) + MCP 서버/Private connection(우리 도구) + Memory(우리 사고 이력)** 를 붙여야 "우리 팀 시니어"가 된다.
- 규모가 커지면 **Organizations(OU 연결)** 로 계정을 묶고, **Constellations**로 팀별 Agent Space끼리 의존 관계를 따라 조사를 넘긴다.
- 조치는 **Directed Mitigation Plan**: 허용 액션 목록(allowlist) + 사람 승인. 목록은 짧게, 되돌릴 수 있는 액션부터 연다.

## 1. 확장 레이어 전체 그림

```text
                         ┌──────────────── Agent Space ────────────────┐
  사람/채팅/IDE ──MCP──▶ │  Ops Agent (메인 조사 에이전트)               │
  다른 에이전트 ──A2A──▶ │   ├─ Skills        : 우리 런북·조사 절차 (SKILL.md)│
                         │   ├─ Memory        : 과거 조사에서 배운 사실     │
                         │   ├─ Custom Agents : 스케줄 실행 전용 에이전트   │
                         │   ├─ Sub-agents    : Bedrock/3rd-party (A2A)   │
                         │   └─ Sandbox       : 격리된 코드 실행 (Preview)  │
                         │  Capability providers                        │
                         │   ├─ AWS 계정 (Primary/Secondary/OU)          │
                         │   ├─ 관측성: CloudWatch, Datadog, Splunk ...  │
                         │   ├─ 코드/배포: GitHub, GitLab, CI/CD         │
                         │   ├─ 커스텀 MCP 서버 (Streamable HTTP)        │
                         │   └─ Private connections (VPC Lattice)       │
                         └──────────────────────────────────────────────┘
```

## 2. Skills — 팀의 런북을 에이전트에게

- 폴더 하나가 Skill 하나. 필수 파일은 **`SKILL.md`**. frontmatter의 `name`, `description`이 필수이고, **`description`을 보고 에이전트가 "지금 이 Skill을 쓸지" 판단**한다. (Claude의 Agent Skills와 같은 구조)
- 조사 중 관련 Skill을 불러와 그 절차대로 확인하고, 각 단계를 Investigation Timeline에 남긴다.
- AWS가 `aws/tools-for-devops-agent` 저장소에 샘플 Skill(예: `eks-operation-review`)을 공개해 두었다.

```md
---
name: eks-pod-crashloop-triage
description: EKS에서 Pod CrashLoopBackOff, OOMKilled, 재시작 급증 알람을 조사할 때 사용한다. 배포 직후 발생했는지, 리소스 limit 문제인지, 의존 서비스 문제인지 구분한다.
---

# EKS CrashLoop 조사 절차

1. 알람 대상 Deployment의 최근 30분 Pod 이벤트와 재시작 사유(lastState.terminated.reason)를 확인한다.
2. reason이 OOMKilled면 컨테이너 memory limit과 최근 7일 p99 사용량을 비교한다.
3. 최근 2시간 안에 ArgoCD Sync(이미지 태그 변경)가 있었는지 GitHub 배포 커밋과 대조한다.
   - 있으면 직전 Revision으로의 Rollback을 1순위 조치안으로 제시한다.
4. readinessProbe 실패라면 의존 서비스(RDS, ElastiCache) 연결 에러 로그를 확인한다.
5. 우리 팀 규칙: prod 네임스페이스는 `kubectl delete pod`를 조치안으로 내지 않는다. 원인 제거가 먼저다.
```

> 팁: 사람이 Confluence 런북을 읽고 하던 "판단 기준"을 Skill에 적는다. **"무엇을 하지 마라"** 도 적는다. 이게 tribal knowledge를 코드화하는 지점이다.

## 3. MCP 서버와 Private connection — 우리 도구를 붙이기

| 방식 | 언제 | 핵심 |
|------|------|------|
| 기본 통합 | Datadog, Splunk, New Relic, Dynatrace, GitHub, GitLab, ServiceNow, PagerDuty 등 | 콘솔에서 연결 |
| **커스텀 MCP 서버** | 사내 CMDB, 배포 이력 API, 자체 메트릭 시스템 | **Streamable HTTP**, 인증은 OAuth 2.0 / API key / 커스텀 헤더 시크릿 / **SigV4** |
| **Private connection** | 위 도구가 VPC 안에만 있을 때 (사내 Grafana, Prometheus, private EKS API) | **VPC Lattice** 기반. 내 서브넷에 서비스 관리형 Resource Gateway ENI 생성. 계정 단위로 만들어 여러 provider가 재사용 |

```text
Ops Agent ──▶ VPC Lattice ──▶ Resource Gateway (내 서브넷 ENI) ──▶ prometheus.internal.example.com:443
                                                               └─▶ private EKS API endpoint:443
```

- 콘솔 위치: Capability providers → Private connections.
- 주의: 일부 AZ는 VPC Lattice 미지원(예: `use1-az3`). 서브넷을 고를 때 확인한다.
- Private EKS 엔드포인트는 AWS 공인 인증서라 커스텀 CA가 보통 필요 없다.
- MCP 서버가 노출하는 도구는 **읽기 위주로** 설계한다. 에이전트가 부를 수 있는 쓰기 도구는 곧 자동 조치 권한이다.

## 4. Custom Agent와 Headless 접근 (2026-06~)

### Custom SRE Agent
- Agent Space 안에 **자체 프롬프트 + 도구 + Skills + Memory**를 가진 전용 에이전트를 만들고 **스케줄 실행**한다.
- 예: "매일 08:00 RDS 슬로우 쿼리·파라미터 점검 리포트", "지난 24시간 로그 이상 패턴 리뷰", "주간 EKS 업그레이드 준비도 점검".
- 사고 대응(반응형)이 아니라 **정기 점검(선제형)** 을 맡기는 용도.

### BYO Sub-agent (A2A)
- Bedrock이나 서드파티 프레임워크로 만든 내 에이전트를 **A2A로 Sub-agent로 연결**. 예: 사내 결제 도메인 전용 진단 에이전트.

### Headless: MCP / A2A로 부르기
- 리전 엔드포인트를 원격 서버로 노출: **MCP**(Kiro, Claude Code, Cursor 같은 IDE/CLI), **A2A v1.0**(다른 에이전트가 Sub-agent로 호출). 12월 기준 ACP도 언급된다.
- 쓰임새: Claude Code에서 코드를 고치다 "지금 prod의 my-api 에러율 원인 뭐야?"를 Ops Agent에 위임 → 조사 결과를 보고 수정 PR 작성.

```text
Claude Code ──MCP──▶ AWS Ops Agent (조사·Topology·Memory 보유)
     ▲                         │
     └──── 조사 결과/근거 ◀─────┘   → 개발자는 IDE를 떠나지 않고 prod 상황 파악
```

## 5. Memory — 조사할수록 똑똑해지기

- 과거 조사에서 배운 사실("my-api 5xx는 대개 Redis 커넥션 풀 고갈")을 저장해 다음 조사에서 재사용한다.
- 운영자가 조사 결과에 **교정 피드백**을 주면 Memory로 학습한다.
- 2026-11 강화:
  - 모든 변경에 **이유와 근거**가 기록되고 **버전**이 생겨 리뷰 가능.
  - **Directive**로 특정 사실을 보호하거나 병합을 막을 수 있다.
  - **Memory Dreaming**: 주 1회 최근 조사·Custom Agent 실행에서 Memory가 어떻게 쓰였는지 검토해, 더 이상 맞지 않는 사실 제거·중복 병합·충돌 해소.
- 운영 관점: Memory는 **잘못 학습하면 잘못된 확신**이 된다. 아키텍처를 크게 바꾼 뒤(예: Redis → DynamoDB 이전)에는 관련 Memory를 직접 정리한다.

## 6. Sandbox (Preview, 2026-11)

- 조사·채팅 중 에이전트가 **코드를 작성해 격리 환경에서 실행**(예: 로그를 DuckDB로 집계, 분포 계산).
- 샌드박스는 **조사 1건 단위로 격리**, AWS 호출은 **읽기 전용**, 기본 네트워크는 **AWS 서비스 엔드포인트만**. 외부 호스트는 allowlist로 추가.

## 7. 멀티 계정과 멀티 팀

### Organizations 연결 (2026-11)
- 계정을 하나씩 붙이지 않고 **OU 단위로 Agent Space에 연결**. 새 계정이 OU에 들어오면 따라온다.
- FinOps 기능(Preview)은 관리 계정이나 위임 관리자에서 하나 세팅해 멤버 계정을 읽기 전용으로 본다.

### Agent Space 설계 패턴

| 패턴 | 구조 | 장단점 |
|------|------|--------|
| 팀별 Space | payments-prod, search-prod … | on-call 경계와 일치, 노이즈 적음. 팀 경계 넘는 장애엔 약함 |
| 중앙 Platform Space | 공통 인프라(EKS, 네트워크, 공유 DB) 전담 | 공통 장애 조사에 강함. 범위가 넓어 Topology가 무거움 |
| **팀별 + Constellations** | 팀 Space를 관계로 연결 | 아래 참고. 2026-12 이후 권장 방향 |

### Constellations (2026-12)
- 에이전트가 팀별 Agent Space 사이의 관계를 학습하고, 조사 중 **관련 팀의 Space를 끌어들인다**.
- **Lead Agent Space**: 멤버 Space들을 참여시키고 에스컬레이션을 받는다. 어떤 멤버 조사를 채널에 올릴지 고른다.
- **Consumer Agent Space**: 자기가 의존하는 Space(예: 공유 DB 팀)를 참여시킨다.

```text
           [platform-prod (Lead)]
             ▲ escalation   │ engage
   ┌─────────┴───┐     ┌────▼────────┐
   │payments-prod│────▶│ shared-db   │   payments의 5xx 조사 → 원인이 공유 DB면
   │ (Consumer)  │     │  (Member)   │   shared-db 팀 Space가 이어서 조사
   └─────────────┘     └─────────────┘
```

## 8. Directed Mitigation Plan — 승인형 자동 조치 (2026-12)

- 지금까지: 에이전트는 조치안만 쓰고, 사람이 실행.
- Directed Mitigation Plan: **에이전트가 할 수 있는 액션을 내가 정의**하고, **실행 전 승인**한다. 채팅에서 "이 조사의 조치안 실행해"로 돌릴 수도 있다.
- 예: 최근 배포가 DynamoDB를 과부하시켰으면 Rollback 제안 → 승인 → 실행. API Throttling이 원인이면 Rate limit 상향.

설계 원칙:

| 원칙 | 이유 |
|------|------|
| 허용 액션 목록은 **짧게** | 승인 단계가 유일한 통제 지점이다. 목록이 길면 승인이 형식이 된다 |
| **되돌릴 수 있는 액션부터** | Rollback, Scale out, Feature flag off는 OK. 삭제·데이터 변경·SG 개방은 제외 |
| 실행 역할은 **조사 역할과 분리** | 조사 역할은 계속 읽기 전용으로 두고, 조치 전용 역할에 최소 권한 |
| GitOps와 충돌 확인 | ArgoCD가 관리하는 리소스를 직접 바꾸면 Self-heal로 원복된다. **Git revert PR 생성**이 조치 액션으로 더 맞다 |
| 감사 | CloudTrail에서 조치 역할의 호출을 별도 알람으로 감시 |

## 9. Code Change Risk Analysis (2026-12 GA)

- 구 이름 **Release Readiness Review**. (Preview에 있던 Release Testing은 2026-12-02부로 종료)
- PR 단계에서 **프로덕션 지식(Topology·메트릭·알람)** 으로 변경 위험을 본다.
  - 이 변경이 기존 메트릭/알람을 깨뜨리나 (메트릭 이름 변경 → 알람 무력화)
  - IAM·리소스 정책 변경으로 prod 데이터 흐름이 막히나
- GitHub/GitLab PR, Kiro, Claude Code에서 사용. 리뷰 깊이 설정 가능.
- 과금: **2027-02-02까지 무료**, 이후 $0.0036/agent-second(검증 테스트 포함 $0.0042).

## 10. 2026-12 새 전문 영역

| 영역 | 내용 | 상태 |
|------|------|------|
| 네트워킹 | Automated Reasoning으로 계정·리전 간 연결 문제 진단(라우팅, SG, NACL, TGW) | Preview, 무료 |
| AI 워크로드 | 30,000건 이상 실제 Support 케이스 기반 Skill로 Bedrock, AgentCore, SageMaker 트러블슈팅 | GA |
| FinOps | Organization 단위 비용 분석 | Preview |
| Well-Architected | 비용·보안·복원력·성능 최적화 권고 | Business+ 이상 Support 플랜 무료 포함 |

## 11. 비용 가드레일

```text
월 비용 ≈ Σ(조사 시간 초) × $0.0083 + Σ(Evaluation·Custom Agent 실행 초) × $0.0083
```

- **트리거 필터**: EventBridge 패턴에서 `ALARM` 전환만, 그리고 P1/P2 태그 알람만. 플래핑 알람은 Composite Alarm으로 먼저 정리.
- **중복 제거**: 같은 사고로 알람 10개가 동시에 울리면 조사 10개가 돈다. 상위 Composite Alarm 하나만 연결하거나 Lambda에서 `incidentId`로 dedupe.
- **Custom Agent 스케줄**은 "매시간"이 아니라 필요한 주기로. 1회 5분 × 24회/일 × 30일 ≈ $600/월.
- 동시성 기본값(조사 3개)이 사실상 폭주 방지 장치이기도 하다.
- Agent Space별 월 상한을 정하고 Cost Explorer로 리뷰.

## 12. 마스터 로드맵 (도입 단계)

| 단계 | 할 일 | 졸업 조건 |
|------|------|----------|
| 0. 관측성 정비 | 구조화 로그, 배포 이벤트 연결, 알람 우선순위 태그 | 사람이 봐도 조사 가능한 상태 |
| 1. Shadow 모드 | stg + prod 일부 알람 연결, 사람과 병행 조사 | 과거 사고 10건 재현에서 RCA 적중률 측정 |
| 2. On-call 보조 | P1/P2 알람 전부 연결, Slack으로 결과 공유 | on-call이 "먼저 Agent 결과부터 본다" |
| 3. 지식 주입 | Skills(런북), 커스텀 MCP, Memory 교정 루틴 | 반복 사고 조사 시간 단축 |
| 4. 선제 운영 | Custom Agent 정기 점검, Ops Backlog 처리, Code Change Risk Analysis | 예방 권고가 스프린트 백로그로 흘러감 |
| 5. 승인형 조치 | Directed Mitigation Plan(Rollback·Scale out만) | 승인 후 조치까지 MTTR 측정 |

## 실무 포인트

- **"조사 역할은 읽기 전용, 조치 역할은 따로"** 가 보안 설계의 축이다. Skill에 적은 금지 규칙은 프롬프트일 뿐 권한 경계가 아니다. 진짜 경계는 IAM과 Kubernetes RBAC다.
- 커스텀 MCP 서버·Skill에 **시크릿이나 고객 데이터를 흘리지 않는다.** 조사 결과가 Slack 채널로 그대로 나간다.
- Memory는 **아키텍처 변경 시 같이 정리**한다. 오래된 Memory가 틀린 가설을 1순위로 올린다.
- 리전 리소스다. DR 리전에도 Agent Space가 필요한지, 조사 데이터가 어느 리전에 남는지 확인한다(서울 리전은 2026-10부터 지원).
- 문서는 아직 `devopsagent` 경로, IaC 리소스 타입도 `AWS::DevOpsAgent::AgentSpace`, `AWS::DevOpsAgent::Association` 같은 구 이름이다. 검색할 때 두 이름을 모두 쓴다.

> ⚠️ 확인 필요: Rename 직후(2026-12-02)라 콘솔 메뉴 이름, API/CLI 네임스페이스, Constellations·Directed Mitigation Plan의 세부 설정은 바뀔 수 있다. 공식 What's new와 User Guide를 기준으로 다시 확인한다.

## 대화에서 나온 질문

**Q. 기초부터 딥다이브해서 "마스터"하려면 어떤 순서로 봐야 해?**
A. ① 개념(Agent Space·Topology·Investigation·Prevention)과 IAM 3역할을 먼저 잡고([기초 노트](#/note/AWS-aws-ops-agent-basics)) → ② 알람→웹훅 연결로 첫 조사를 띄워 보고 → ③ Skills·MCP·Private connection으로 우리 지식과 도구를 붙이고 → ④ Organizations·Constellations로 멀티 계정·팀 구조를 설계하고 → ⑤ 마지막에 Directed Mitigation Plan으로 승인형 조치를 좁게 연다. 위 "마스터 로드맵" 표가 도입 순서다.

## 다음에 공부할 것
- [ ] ArgoCD Rollback을 "Git revert PR" 방식의 조치 액션으로 만드는 MCP 서버 설계
- [ ] Claude Code에서 MCP로 Ops Agent 호출해 보기
- [ ] 우리 팀 EKS 런북 3개를 SKILL.md로 옮기기
- [ ] Composite Alarm으로 조사 트리거 중복 줄이기
