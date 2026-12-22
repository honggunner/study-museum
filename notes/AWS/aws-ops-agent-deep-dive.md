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

## 추가 학습 (2026-12-22): Jenkins + ArgoCD + EKS Auto Mode에 적용하기

### 전체 구조
Jenkins와 ArgoCD는 그대로 두고, Ops Agent를 옆에서 읽기만 하는 조사자로 붙인다. CodeDeploy는 필요 없다.

```text
앱 저장소 → Jenkins → ECR
              └─ tag 변경 → GitOps 저장소 → ArgoCD → EKS → CloudWatch Alarm
                                │                    │            │
                             ② 배포 이력          ① Pod 상태    ③ 조사 시작
                                └────────── Ops Agent ───────────┘
                                                │
                                    원인 + 조치안 → Slack → 사람이 Git revert
```

| 도구 | 연결 방법 |
|------|----------|
| GitHub, GitLab, Azure DevOps | 기본 연동 |
| **Jenkins** | 공식 기본 연동 목록에서 찾지 못함. GitOps 저장소로 간접 연결하고, 빌드 로그까지 필요하면 MCP 서버(조회 도구만) |
| **ArgoCD** | GitOps 저장소의 커밋이 배포 이력이 된다. Sync 상태는 `Application` 조회 권한으로 보완 |

- 앱 저장소와 GitOps 저장소를 **둘 다** 연결해야 "어떤 tag"에서 "어떤 코드"까지 이어진다.
- GitHub App은 Actions와 Workflows **쓰기 권한**도 요청하므로 필요한 저장소만 고른다.

### Jenkins 커밋에 추적 정보 남기기

```groovy
stage('Update GitOps') {
  steps {
    // GitOps 저장소를 checkout한 디렉터리에서 실행
    // APP_COMMIT: GitOps 저장소를 받기 전에 저장한 앱 저장소의 커밋 SHA
    sh '''
      TAG=$(echo "$APP_COMMIT" | cut -c1-7)
      yq -i ".image.tag = \\"$TAG\\"" apps/my-api/values-prod.yaml
      git commit -am "deploy(my-api): $TAG" \\
        -m "source-commit: $APP_COMMIT" \\
        -m "jenkins-build: $BUILD_NUMBER"
      git push origin HEAD:main
    '''
  }
}
```

### ArgoCD와 Auto Mode 리소스 조회 권한
Access Entry를 만들 때 `--kubernetes-groups ops-agent-readers`를 주고, 그 그룹에 조회 권한을 연결한다.

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: ops-agent-crd-read
rules:
  - apiGroups: ["argoproj.io"]
    resources: ["applications"]
    verbs: ["get", "list", "watch"]
  - apiGroups: ["karpenter.sh"]
    resources: ["nodepools", "nodeclaims"]
    verbs: ["get", "list", "watch"]
  - apiGroups: ["eks.amazonaws.com"]
    resources: ["nodeclasses"]
    verbs: ["get", "list", "watch"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: ops-agent-crd-read
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: ops-agent-crd-read
subjects:
  - apiGroup: rbac.authorization.k8s.io
    kind: Group
    name: ops-agent-readers
```

> ⚠️ 확인 필요: `AmazonAIOpsAssistantPolicy`에 이 CRD 권한이 이미 포함되는지, Agent가 실제로 이 CRD를 조회하는지는 확인하지 못했다. non-prod에서 시험한다.

### EKS Auto Mode에서 더 챙길 것
- Access Entry 방식은 같다. Auto Mode는 이미 EKS API 인증을 쓴다.
- Karpenter와 LB Controller는 클러스터 안에 Pod가 없다. **CloudWatch Vended Logs** 전송을 켜야 로그가 보인다(2026-02~). Compute autoscaling(Karpenter)부터 켠다.
- 앱 로그와 Container Insights는 자동 수집이 아니다. **CloudWatch Observability add-on**을 설치한다.
- 배포가 없었는데 5xx가 잠깐 났다면 **노드 교체**(AMI 갱신, Consolidation)를 의심한다. 조치는 PDB, preStop 추가 PR이다.

### 우리 구조를 알려주는 Skill

```md
---
name: gitops-deploy-triage
description: EKS 서비스의 5xx, 재시작, 지연, Pod Pending 알람을 조사할 때 사용한다.
---
1. GitOps 저장소에서 알람 전 1시간의 image tag, values 변경을 찾는다.
2. 커밋의 source-commit으로 앱 저장소의 변경 내용을 확인한다.
3. 커밋 시각이 아니라 새 Pod 생성 시각을 5xx 시작 시각과 비교한다.
4. 배포가 없었다면 노드 교체 시각(NodeClaim 생성, 삭제)과 비교한다.
5. 조치는 GitOps 저장소의 Git revert 또는 수정 PR로 제안한다.
6. kubectl edit, scale, rollout undo는 제안하지 않는다.
```

3번이 중요하다. 커밋과 ArgoCD Sync 사이에 시간 차가 있어 커밋 시각만 보면 원인을 잘못 짚는다.

### Best practice 보강
- **Agent Space는 on-call 팀 단위, prod와 non-prod 분리**(AWS 권장). VPC, DB, LB 같은 의존 인프라는 포함한다.
- 조사가 실패하면 **SCP**가 `aidevops:*`나 `bedrock:InvokeModel`을 막는지 본다.
- 이미 아는 알람은 **skip skill**로 조사를 건너뛴다.
- 커스텀 MCP는 읽기 도구만 켠다. 로그나 티켓에 섞인 **prompt injection**이 쓰기 작업으로 이어지는 것을 막는다.
- 조치 실행(**directed actions**)은 기본으로 꺼져 있다. Space 활성화, 계정별 IAM Role 등록, 도구 분류를 모두 해야 켜지고 실행할 때도 승인이 필요하다. 승인은 1회용 또는 최대 4시간 재사용인데 prod는 1회용으로 둔다.

### Terraform으로 구성하기 (개념)

```text
IAM Role ──┬──▶ Association ◀── Agent Space
           └──▶ EKS Access Entry ──▶ my-cluster
```

| 항목 | 내용 |
|------|------|
| `aws` provider | IAM Role, EKS Access Entry, EventBridge, Lambda |
| `awscc` provider | Agent Space, Association (AWS 공식 샘플 방식) |
| 콘솔에서 할 일 | GitHub·Slack 최초 승인, Webhook 시크릿 발급 |
| ArgoCD가 관리 | `ops-agent-readers`용 ClusterRole, ClusterRoleBinding |

- **순환 참조**: Trust Policy는 Space ID를, Association은 Role을 참조한다. 처음엔 `agentspace/*`로 열고 나중에 좁힌다.
- **IAM 전파 지연**: 공식 샘플은 Role 생성과 Space 생성 사이에 30초 대기를 둔다.
- 시크릿 값은 Terraform에 넣지 않는다(state에 남는다). Secrets Manager 이름만 참조한다.
- prod Space에는 `prevent_destroy`를 건다.

> ⚠️ 확인 필요: `aws` provider도 Agent Space를 지원한다는 자료가 있다. 작성할 때 최신 provider 문서에서 리소스 이름과 인자를 확인한다. 이 섹션의 내용은 실제로 적용해 검증하지 않았다.

### 첫 검증 방법
non-prod 서비스의 memory limit을 일부러 낮춰 배포한다. Agent가 `OOMKilled`에서 GitOps 커밋까지 찾아내면 연결이 제대로 된 것이다.

## 대화에서 나온 질문

**Q. 기초부터 딥다이브해서 "마스터"하려면 어떤 순서로 봐야 해?**
A. ① 개념(Agent Space·Topology·Investigation·Prevention)과 IAM 3역할을 먼저 잡고([기초 노트](#/note/AWS-aws-ops-agent-basics)) → ② 알람→웹훅 연결로 첫 조사를 띄워 보고 → ③ Skills·MCP·Private connection으로 우리 지식과 도구를 붙이고 → ④ Organizations·Constellations로 멀티 계정·팀 구조를 설계하고 → ⑤ 마지막에 Directed Mitigation Plan으로 승인형 조치를 좁게 연다. 위 "마스터 로드맵" 표가 도입 순서다.

**Q. Jenkins를 써도 Ops Agent를 쓸 수 있어? CodeDeploy 없이도?**
A. 둘 다 된다. Ops Agent는 배포 도구가 아니라 조사 서비스다. 다만 배포와 장애의 관계를 찾으려면 변경 이력이 필요하므로, 앱 저장소와 GitOps 저장소를 연결한다.

**Q. Jenkins + ArgoCD 구조에는 어떻게 적용해?**
A. EKS 읽기 권한 → 저장소 2개 연결 → Jenkins 커밋에 추적 정보 남기기 → 알람 하나 연결 → Skill 작성 순서다. 복구는 항상 Git revert로 한다. `kubectl`로 바꾸면 Self-heal이 켜진 경우 원복되고, 꺼져 있으면 `OutOfSync`로 남는다.

**Q. EKS Auto Mode에서는?**
A. 방식은 같고 설치도 필요 없다. 클러스터 안에서 안 보이는 Karpenter 로그를 Vended Logs로 켜 주는 것이 핵심 차이다.

## 다음에 공부할 것
- [ ] ArgoCD Rollback을 "Git revert PR" 방식의 조치 액션으로 만드는 MCP 서버 설계
- [ ] Claude Code에서 MCP로 Ops Agent 호출해 보기
- [ ] 우리 팀 EKS 런북 3개를 SKILL.md로 옮기기
- [ ] Composite Alarm으로 조사 트리거 중복 줄이기
- [ ] Terraform `awscc` provider로 Agent Space와 Association 실제로 만들어 보기
- [ ] [CloudWatch Omni](#/note/AWS-cloudwatch-omni-basics)와 Ops Agent 역할 나누기
