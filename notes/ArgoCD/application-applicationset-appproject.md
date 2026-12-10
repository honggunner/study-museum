---
title: Application, AppProject, ApplicationSet - Argo CD의 세 가지 CR
date: 2026-12-11
category: ArgoCD
tags: [ArgoCD, Application, AppProject, ApplicationSet, 멀티테넌시]
summary: 배포 단위인 Application, 경계와 권한을 정하는 AppProject, Application을 찍어내는 공장 ApplicationSet의 역할과 관계를 정리
---

## TL;DR
- **Application**: 무엇을(Git의 어디를) 어디에(어느 클러스터, 네임스페이스) 배포할지 정의한 **배포 단위**
- **AppProject**: Application이 넘으면 안 되는 **울타리**. 쓸 수 있는 repo, 배포 대상, 리소스 종류, 권한을 제한한다
- **ApplicationSet**: 템플릿과 generator로 Application을 자동 생성하는 **공장**. 직접 배포하지 않는다

## 세 CR의 관계

```text
          AppProject (울타리: 어디서 가져와 어디에 무엇을 배포해도 되는가)
         ┌──────────────────────────────────────────────────┐
         │                                                  │
         │   ApplicationSet ──생성/수정/삭제──► Application ×N │
         │   (공장)                             (배포 단위)   │
         │                                                  │
         └──────────────────────────────────────────────────┘

ApplicationSet  → applicationset-controller가 처리 (Application CR만 만든다)
Application     → application-controller가 처리 (실제 diff, sync)
AppProject      → argocd-server(API 요청 시)와 application-controller(reconcile 시)가 검사
```

전부 `argoproj.io/v1alpha1` API 그룹의 CR이고, 기본적으로 `argocd` 네임스페이스에 둔다.
[컴포넌트 노트](#/note/ArgoCD-argocd-core-components)의 원칙과 같다. **ApplicationSet도 창구나 공장일 뿐, 실제 배포는 언제나 application-controller가 한다.**

## Application: 배포 단위

### 구조

```yaml
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: my-api-prod
  namespace: argocd
  finalizers:
    - resources-finalizer.argocd.argoproj.io   # 앱 삭제 시 배포된 리소스도 삭제
spec:
  project: team-a                 # 어느 울타리 안에 있는지 (필수)

  source:                         # 무엇을: desired state의 위치
    repoURL: https://github.com/example/infra.git
    targetRevision: main          # 브랜치, 태그, 커밋 SHA, Helm chart 버전
    path: apps/my-api/overlays/prod
    # helm: / kustomize: / directory: / plugin: 으로 렌더링 옵션 지정

  destination:                    # 어디에
    server: https://kubernetes.default.svc   # 또는 name: prod-cluster
    namespace: my-api

  syncPolicy:                     # 어떻게
    automated:
      prune: true                 # Git에서 지운 리소스는 클러스터에서도 삭제
      selfHeal: true              # 클러스터에서 손으로 바꾸면 되돌림
    syncOptions:
      - CreateNamespace=true
      - ServerSideApply=true
    retry:
      limit: 5
      backoff: {duration: 5s, factor: 2, maxDuration: 3m}

  ignoreDifferences:              # diff에서 무시할 필드
    - group: apps
      kind: Deployment
      jsonPointers: [/spec/replicas]
```

한 줄로 줄이면 **source(무엇을) + destination(어디에) + syncPolicy(어떻게) + project(어느 울타리 안에서)**다.

### 여러 source 쓰기 (`spec.sources`)
Helm chart는 공개 repo에서, values 파일은 우리 Git에서 가져오고 싶을 때 쓴다.

```yaml
spec:
  sources:
    - repoURL: https://charts.example.com
      chart: my-chart
      targetRevision: 1.4.2
      helm:
        valueFiles:
          - $values/apps/my-api/values-prod.yaml
    - repoURL: https://github.com/example/infra.git
      targetRevision: main
      ref: values                 # 위에서 $values로 참조
```

### status: controller가 써 주는 결과

| 필드 | 의미 |
|---|---|
| `status.sync.status` | Synced / OutOfSync |
| `status.sync.revision` | 마지막으로 비교한 커밋 SHA |
| `status.health.status` | Healthy / Progressing / Degraded / Missing / Suspended |
| `status.operationState` | 진행 중이거나 마지막으로 끝난 sync의 결과 |
| `status.history` | 배포 이력 (rollback 대상) |
| `status.resources` | 이 앱이 관리하는 리소스 목록과 각각의 상태 |

### 이 리소스가 어느 앱 소속인지 어떻게 아나 (Resource Tracking)
apply할 때 리소스에 표식을 남긴다.
- **annotation 방식** (v3.0부터 기본): `argocd.argoproj.io/tracking-id: my-api-prod:apps/Deployment:my-api/my-api`
- **label 방식** (예전 기본): `app.kubernetes.io/instance: my-api-prod`

label 방식은 Helm chart가 같은 label을 쓰면 충돌해서 다른 앱의 리소스를 자기 것으로 오해하는 문제가 있었다. 그래서 annotation 방식이 기본이 됐다. 표식이 없는데 같은 네임스페이스에 있는 리소스는 **orphaned resource**로 본다.

### finalizer: 앱을 지우면 배포된 리소스는?

| finalizer | `kubectl delete application my-api-prod` 결과 |
|---|---|
| `resources-finalizer.argocd.argoproj.io` 있음 | Deployment, Service 등 배포된 리소스까지 함께 삭제 (cascade) |
| 없음 | Application CR만 사라지고 리소스는 클러스터에 그대로 남음 |

운영 중인 앱을 다른 Application으로 옮길 때는 finalizer를 먼저 빼고 지워야 서비스가 끊기지 않는다.

## AppProject: 울타리

### 왜 필요한가
Application은 아무 Git이나 가리킬 수 있고, 아무 클러스터와 네임스페이스에나 배포할 수 있다. 팀 A가 `kube-system`에 배포하거나 ClusterRole을 만들면 안 된다. **AppProject가 "이 팀은 여기까지만"을 강제한다.**

### 구조

```yaml
apiVersion: argoproj.io/v1alpha1
kind: AppProject
metadata:
  name: team-a
  namespace: argocd
spec:
  description: 팀 A 서비스

  sourceRepos:                    # 가져와도 되는 repo
    - https://github.com/example/team-a-*

  destinations:                   # 배포해도 되는 곳
    - server: https://kubernetes.default.svc
      namespace: team-a-*

  clusterResourceWhitelist: []    # 클러스터 범위 리소스는 하나도 금지 (Namespace, ClusterRole 등)

  namespaceResourceBlacklist:     # 네임스페이스 리소스 중 금지할 것
    - group: ""
      kind: ResourceQuota
    - group: networking.k8s.io
      kind: NetworkPolicy

  roles:                          # 프로젝트 안에서만 유효한 역할 (CI용 토큰 등)
    - name: ci
      policies:
        - p, proj:team-a:ci, applications, sync, team-a/*, allow
        - p, proj:team-a:ci, applications, get, team-a/*, allow

  syncWindows:                    # 배포 가능 시간대
    - kind: deny
      schedule: '0 22 * * *'      # 매일 22시부터
      duration: 10h               # 10시간 동안 자동 sync 금지
      applications: ['*']

  orphanedResources:
    warn: true                    # 관리 안 되는 리소스가 있으면 경고
```

### 항목별 역할

| 항목 | 막는 것 |
|---|---|
| `sourceRepos` | 승인되지 않은 Git/Helm repo 사용 |
| `destinations` | 남의 네임스페이스나 클러스터에 배포 |
| `clusterResourceWhitelist/Blacklist` | ClusterRole, CRD, Namespace 같은 클러스터 범위 리소스 생성 |
| `namespaceResourceWhitelist/Blacklist` | ResourceQuota, NetworkPolicy처럼 플랫폼팀이 관리하는 리소스 변경 |
| `roles` | 프로젝트 범위의 권한. JWT 토큰을 발급해 CI에서 이 프로젝트만 sync하게 할 수 있음 |
| `syncWindows` | 정해진 시간대의 sync (야간, 변경 동결 기간) |

### 누가 검사하나
- **argocd-server**: 사용자가 앱을 만들거나 수정할 때 RBAC과 project 제약을 검사해 거부한다.
- **application-controller**: reconcile할 때마다 다시 검사한다. `kubectl apply`로 CR을 직접 만들면 server를 거치지 않으므로, 여기서 걸려 `InvalidSpecError`가 되고 sync되지 않는다. project 제약을 나중에 좁히면 기존 앱도 이때 걸린다.

### `default` project 주의
설치하면 생기는 `default` project는 **모든 repo, 모든 대상, 모든 리소스를 허용**한다. 멀티테넌시 환경에서는 `default`를 비워 두거나 제한하고, 팀별 project를 따로 만든다.

## ApplicationSet: Application 공장

### 왜 필요한가
클러스터 10개 × 서비스 20개면 Application이 200개다. 손으로 YAML 200개를 관리할 수 없다. ApplicationSet은 **template 하나 + 값을 만들어 내는 generator**로 Application을 자동으로 찍어낸다.

### 구조

```yaml
apiVersion: argoproj.io/v1alpha1
kind: ApplicationSet
metadata:
  name: my-api
  namespace: argocd
spec:
  goTemplate: true
  goTemplateOptions: ["missingkey=error"]

  generators:                     # 값 목록을 만든다
    - list:
        elements:
          - env: dev
            cluster: https://dev.example.com
          - env: prod
            cluster: https://prod.example.com

  template:                       # 값 하나마다 Application 하나
    metadata:
      name: 'my-api-{{.env}}'
    spec:
      project: team-a
      source:
        repoURL: https://github.com/example/infra.git
        targetRevision: main
        path: 'apps/my-api/overlays/{{.env}}'
      destination:
        server: '{{.cluster}}'
        namespace: my-api
      syncPolicy:
        automated: {prune: true, selfHeal: true}
```

결과로 `my-api-dev`, `my-api-prod` 두 Application이 생긴다.

### Generator 종류

| Generator | 값을 어디서 가져오나 | 대표 용도 |
|---|---|---|
| List | YAML에 직접 적은 목록 | 환경 몇 개를 고정으로 |
| Cluster | Argo CD에 등록된 클러스터 Secret (label selector 가능) | 클러스터를 추가하면 자동으로 공통 애드온 배포 |
| Git (directories) | Git의 디렉터리 목록 | `apps/*` 폴더 하나마다 앱 하나 |
| Git (files) | Git의 JSON/YAML 파일 내용 | `clusters/*/config.json`의 값으로 앱 생성 |
| Matrix | 두 generator의 곱 | 클러스터 × 앱 |
| Merge | 여러 generator 결과를 키로 병합 | 기본값 + 클러스터별 override |
| SCM Provider | GitHub/GitLab 조직의 repo 목록 | repo마다 앱 자동 생성 |
| Pull Request | 열린 PR 목록 | PR마다 미리보기 환경 생성, PR 닫히면 삭제 |

Cluster generator 예시: `env: prod` label이 붙은 클러스터 전부에 모니터링 에이전트 배포

```yaml
generators:
  - clusters:
      selector:
        matchLabels:
          env: prod
template:
  metadata:
    name: 'node-exporter-{{.name}}'
  spec:
    destination:
      server: '{{.server}}'
      namespace: monitoring
```

새 클러스터를 등록하면서 `env: prod` label만 붙이면 Application이 자동으로 생긴다.

### 동작 원리
1. **applicationset-controller**가 generator를 실행해 값 목록을 만든다.
2. 값마다 template을 렌더링해 Application CR을 만든다.
3. 목록에서 빠진 값의 Application은 삭제한다.
4. 그 뒤 배포는 application-controller가 일반 Application과 똑같이 처리한다.

ApplicationSet이 만든 Application을 손으로 수정해도, 다음 reconcile 때 template 기준으로 덮어쓴다. 고치려면 ApplicationSet을 고쳐야 한다.

### 삭제 정책: 가장 위험한 부분
ApplicationSet을 지우면 → 생성된 Application이 지워지고 → finalizer가 있으면 **실제 워크로드까지 지워진다.** generator 값이 잘못 바뀌어 목록에서 빠져도 같은 일이 생긴다(예: Git directory 경로 오타, cluster label 실수).

```yaml
spec:
  syncPolicy:
    preserveResourcesOnDeletion: true   # Application이 지워져도 배포된 리소스는 남긴다
    applicationsSync: create-update     # 생성, 수정만 하고 삭제는 하지 않는다
```

`applicationsSync` 값

| 값 | 생성 | 수정 | 삭제 |
|---|---|---|---|
| `sync` (기본) | O | O | O |
| `create-update` | O | O | X |
| `create-only` | O | X | X |
| `create-delete` | O | X | O |

## App of Apps와 ApplicationSet 비교

[App of Apps 노트](#/note/ArgoCD-gitops-app-of-apps)에서 본 패턴과 목적이 비슷하다.

| | App of Apps | ApplicationSet |
|---|---|---|
| 방식 | 루트 Application이 Application YAML들이 있는 폴더를 배포 | generator + template으로 생성 |
| Application 정의 | 하나하나 YAML 파일로 존재 | template 하나 |
| 앱마다 설정이 크게 다를 때 | 유리 (파일마다 자유롭게) | 불리 (template 분기가 복잡해짐) |
| 클러스터·환경이 늘어날 때 | 파일을 계속 추가 | 값만 추가, 또는 자동 발견 |
| 처리하는 controller | application-controller | applicationset-controller |

실무에서는 섞어 쓴다. 루트 App of Apps로 플랫폼 컴포넌트와 ApplicationSet들을 배포하고, ApplicationSet이 서비스별 Application을 찍어내는 구조가 흔하다.

## 실습 / 예시

```bash
# 목록 보기
kubectl -n argocd get applications,applicationsets,appprojects
argocd app list
argocd proj list

# Application 상태 자세히
argocd app get my-api-prod
kubectl -n argocd get application my-api-prod -o jsonpath='{.status.sync.status} {.status.health.status}'

# ApplicationSet이 어떤 Application을 만들었는지 (ownerReferences로 연결된다)
kubectl -n argocd get applications \
  -o jsonpath='{range .items[?(@.metadata.ownerReferences[0].name=="my-api")]}{.metadata.name}{"\n"}{end}'

# project 제약 확인
argocd proj get team-a

# CI용 project 토큰 발급 (team-a 앱만 sync 가능)
argocd proj role create-token team-a ci
```

## 실무 포인트
- **`default` project를 그대로 쓰지 않는다.** 모든 것을 허용한다. 팀별 project로 repo, 대상, 리소스 종류를 좁힌다.
- **클러스터 범위 리소스는 플랫폼팀 project에만 허용한다.** 서비스팀 project는 `clusterResourceWhitelist: []`로 막는다.
- **finalizer의 의미를 알고 쓴다.** 있으면 앱 삭제가 곧 워크로드 삭제다. Application을 옮기거나 이름을 바꿀 때는 finalizer를 먼저 제거한다.
- **ApplicationSet에는 `preserveResourcesOnDeletion: true`를 기본으로 고려한다.** generator 실수 하나로 여러 클러스터의 워크로드가 동시에 지워질 수 있다.
- **ApplicationSet이 만든 Application은 손으로 고치지 않는다.** 다음 reconcile에 덮어써진다.
- **`goTemplate: true`와 `missingkey=error`를 쓴다.** 오타 난 변수가 빈 문자열로 렌더링되어 엉뚱한 경로나 클러스터를 가리키는 사고를 막는다.
- **변경 동결 기간에는 `syncWindows`를 쓴다.** deny 시간대에도 수동 sync는 허용할지(`manualSync: true`)도 정할 수 있다.

## 대화에서 나온 질문

**Q. Application, ApplicationSet, AppProject가 각각 뭔가?**
A. Application은 Git의 어디를 어느 클러스터와 네임스페이스에 배포할지 정한 배포 단위다. AppProject는 Application이 쓸 수 있는 repo, 배포 대상, 리소스 종류, 권한을 제한하는 울타리다. ApplicationSet은 template과 generator로 Application을 자동으로 만들어 내는 공장이다.

**Q. ApplicationSet이 직접 배포하나?**
A. 아니다. applicationset-controller는 Application CR을 만들고 지울 뿐이다. 실제 diff와 sync는 application-controller가 한다. 앞에서 배운 "누가 무엇을 하는가" 원칙이 그대로 적용된다.

**Q. AppProject 제약은 누가 검사하나?**
A. argocd-server가 API 요청을 받을 때 한 번, application-controller가 reconcile할 때마다 또 한 번 검사한다. 그래서 `kubectl apply`로 server를 우회해 Application을 만들어도 제약을 벗어나면 sync되지 않는다.

## 추가 학습 (2026-12-11)

Application과 ApplicationSet을 "왜 필요한가"부터 다시 정리했다.

### Application = `kubectl apply`를 계속 지켜지는 약속으로 바꾼 것

`kubectl apply -f apps/my-api/ -n my-api`에는 **무엇을**(폴더), **어디에**(클러스터, 네임스페이스), **언제**(친 순간 한 번)가 들어 있다. Application은 앞의 두 개를 YAML로 저장해 두고, "언제"를 **항상**으로 바꾼 것이다.

| | `kubectl apply` | Application |
|---|---|---|
| 실행 시점 | 명령을 친 순간 한 번 | controller가 계속 비교하고 맞춤 |
| Git이 바뀌면 | 다시 쳐야 함 | 자동 반영 (automated) |
| 누가 손으로 바꾸면 | 모름 | 감지하고 되돌림 (selfHeal) |
| Git에서 파일을 지우면 | 클러스터에 그대로 남음 | 클러스터에서도 삭제 (prune) |
| 현재 상태 확인 | 직접 비교해야 함 | `.status`에 Synced / OutOfSync |

Application도 Deployment처럼 클러스터에 저장되는 리소스라서 `kubectl get/describe/delete application`으로 똑같이 다룬다. UI에서 앱을 만드는 것도 server가 이 CR을 대신 만들어 주는 것이다.

### spec은 사람이, status는 controller가 쓴다

```text
spec   (사람)        : 무엇을, 어디에, 어떻게
   ▼ application-controller가 읽고 일함
status (controller)  : sync.status, sync.revision, health.status, resources
```

**Sync와 Health는 다른 질문이다.**
- Sync: Git에 적힌 대로 되어 있나?
- Health: 그게 잘 돌아가고 있나?

그래서 **Synced인데 Degraded**일 수 있다. Git에 적힌 그대로 배포했지만 이미지 태그가 잘못돼 Pod가 CrashLoopBackOff인 경우다.

### Application 하나의 일생

```text
① 생성       kubectl apply, UI, CLI
② 첫 비교     클러스터에 아무것도 없음 → OutOfSync, Missing
③ Sync       controller가 리소스를 apply
④ 진행 중     Pod가 뜨는 중 → Synced, Progressing
⑤ 정상       Synced, Healthy
⑥ Git 변경    새 커밋 감지 → OutOfSync → 자동 sync → ④, ⑤
⑦ 삭제       finalizer가 있으면 배포된 리소스도 함께 삭제
```

### ApplicationSet이 필요한 순간: 복사해서 붙여넣기를 시작할 때

`my-api`를 dev, stage, prod에 배포하려고 Application 3개를 만들면, 서로 다른 곳은 **환경 이름과 클러스터 주소 두 군데뿐**이다. 서비스가 20개면 파일이 60개가 되고, `syncPolicy` 하나를 바꾸려면 60개를 다 고쳐야 한다.

ApplicationSet은 바뀌는 부분을 **generator(값 목록)**로, 나머지를 **template(공통 틀)**으로 나눈다.

```text
generator (바뀌는 값)              template (공통 틀)
env=dev,   cluster=dev..     ×    name: my-api-{{.env}}
env=stage, cluster=stg..          path: overlays/{{.env}}
env=prod,  cluster=prd..          server: {{.cluster}}
               ▼ 값 한 줄마다 Application 하나
      my-api-dev, my-api-stage, my-api-prod
```

### ApplicationSet도 "목록을 계속 맞추는" controller다

Application이 Git ↔ 클러스터를 맞추듯, applicationset-controller는 **generator 결과 ↔ Application 목록**을 맞춘다. 같은 원리를 한 단계 위에서 한다.

```text
           applicationset-controller              application-controller
ApplicationSet ─────────────────► Application ×N ─────────────────► 클러스터 리소스
  (목록을 맞춤)                     (Git을 맞춤)
```

| 이렇게 하면 | 결과 |
|---|---|
| 목록에 `env: qa` 추가 | `my-api-qa` 자동 생성 |
| 목록에서 `stage` 제거 | `my-api-stage` 자동 삭제 |
| template의 `syncPolicy` 수정 | 생성된 Application 전부에 반영 |
| `my-api-prod`를 UI에서 수정 | 다음 확인 때 template 기준으로 되돌아감 |

### Git directory generator: 폴더가 곧 앱 목록

```text
infra/apps/
├── my-api/
├── billing/
└── notification/
```

```yaml
generators:
  - git:
      repoURL: https://github.com/example/infra.git
      revision: main
      directories:
        - path: apps/*
template:
  metadata:
    name: '{{.path.basename}}'     # my-api, billing, notification
  spec:
    source:
      path: '{{.path.path}}'       # apps/my-api, apps/billing, ...
```

새 서비스는 `apps/` 아래에 폴더를 만들어 push하기만 하면 된다. 반대로 **폴더 이름을 바꾸면** generator 입장에서는 기존 앱이 목록에서 사라지고 새 앱이 생긴 것이다. 기존 Application이 삭제되고(finalizer가 있으면 실제 리소스까지), 새 이름으로 다시 배포된다. 그 사이 서비스가 끊길 수 있으니 `preserveResourcesOnDeletion: true`를 걸어 둔다.

### 한 장 요약

```text
kubectl apply    : 무엇을 어디에 → 한 번 실행
Application      : 무엇을 어디에 → 계속 유지하는 계약서 1장
ApplicationSet   : 계약서를 목록만큼 찍고, 목록이 바뀌면 같이 바꾸는 틀
```

**Q. Application이 Synced인데 Degraded다. 무슨 상황인가?**
A. Git에 적힌 그대로 배포는 됐지만, 그 결과물이 정상 동작하지 않는 상황이다. 잘못된 이미지 태그, 설정 오류로 인한 CrashLoopBackOff 등이다.

**Q. ApplicationSet이 만든 Application의 syncPolicy를 UI에서 바꿨는데 원래대로 돌아왔다. 왜?**
A. applicationset-controller가 Application 목록을 template 기준으로 계속 맞추기 때문이다. 바꾸려면 ApplicationSet의 template을 고쳐야 한다.

## 다음에 공부할 것
- [ ] `argocd-rbac-cm`의 전역 RBAC과 AppProject role의 관계
- [ ] Apps in any namespace: Application을 `argocd` 외 네임스페이스에 두는 기능
- [ ] ApplicationSet Progressive Sync (RollingSync)로 환경별 순차 배포
- [ ] Pull Request generator로 PR 미리보기 환경 만들기
