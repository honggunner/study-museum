---
title: Argo CD 내부 구조 - server, application-controller, repo-server
date: 2026-12-11
category: ArgoCD
tags: [ArgoCD, Architecture, repo-server, application-controller, GitOps]
summary: Argo CD를 이루는 세 컴포넌트가 각각 무엇을 책임지고 어떻게 대화하는지, 장애가 나면 어떤 일이 생기는지를 원리부터 정리
---

## TL;DR
- **repo-server**는 Git을 YAML로 바꾸는 일만 한다. 클러스터를 모른다.
- **application-controller**는 비교하고 apply하는 모든 실제 작업을 한다.
- **argocd-server**는 사람과 외부(UI, CLI, Webhook)를 받는 창구다. 직접 실행하지 않는다.

## 큰 그림: Argo CD는 Kubernetes Controller다

Git에 선언된 상태(desired)와 클러스터의 실제 상태(live)를 계속 비교하고, 다르면 맞춰주는 controller다. 이 일을 세 역할로 나눴다.

| 역할 | 담당 컴포넌트 | 비유 |
|---|---|---|
| Git에 원래 뭐가 있어야 하지? (desired state 생성) | repo-server | 설계도를 뽑아주는 도면실 |
| 실제로는 어떻게 돼 있지? 다르면 맞추자 (비교 + sync) | application-controller | 현장 감독 |
| 사람과 CI가 보고 명령하는 창구 (API, UI, 인증) | argocd-server | 안내데스크 + 관제 화면 |

```text
         사람 / CLI / CI / Git Webhook
                     │
                     ▼
            ┌──────────────────┐
            │  argocd-server   │  API(gRPC+REST), UI, SSO, RBAC
            └──────┬───────────┘
                   │ Application CR 생성/수정 (K8s API)
                   ▼
   ┌───────────────────────────────┐        ┌──────────────┐
   │   Kubernetes API (etcd)       │◄──────►│ application- │──► 대상 클러스터들
   │  Application, AppProject CR   │  watch │  controller  │    (watch + apply)
   │  Secret(repo/cluster), CM     │        └──────┬───────┘
   └───────────────────────────────┘               │ 이 커밋으로 manifest 만들어줘
                                                   ▼
                    ┌───────┐              ┌──────────────┐
                    │ Redis │◄────cache───►│  repo-server │──► Git / Helm repo / OCI
                    └───────┘              └──────────────┘
```

**모든 상태는 Kubernetes 리소스에 있다.**
- Application, AppProject: CR
- 저장소·클러스터 접속 정보: `argocd.argoproj.io/secret-type` 라벨이 붙은 Secret
- 설정: `argocd-cm`, `argocd-rbac-cm`, `argocd-cmd-params-cm`
- Redis는 캐시일 뿐이다. 날아가도 다시 채워진다. 그래서 Argo CD 자체도 GitOps로 관리할 수 있다.

## repo-server: Git → 순수 YAML 변환기

controller나 server가 gRPC(8081)로 "repoURL, revision, path, Helm values로 최종 manifest를 만들어 줘"라고 요청하면 다음 순서로 처리한다.

1. **revision 해석**: `git ls-remote`로 `main` → 커밋 SHA를 구한다.
2. **캐시 확인**: Redis에서 `SHA + path + 툴 파라미터` 키로 찾는다. 있으면 바로 반환한다.
3. **캐시 미스**: `/tmp`에 clone/fetch하고 해당 SHA로 checkout한다.
4. **렌더링**: 디렉터리 내용을 보고 툴을 고른다.
   - `kustomization.yaml` → `kustomize build`
   - `Chart.yaml` → `helm template` (`helm install`이 아니다)
   - 그 외 plain YAML, Jsonnet, CMP(Config Management Plugin) sidecar
5. 결과를 Redis에 캐시하고 반환한다.

핵심
- **Kubernetes API에 접근하지 않는다.** 입력은 Git, 출력은 YAML뿐이다. 그래서 ServiceAccount 권한이 없어도 동작하고, replica를 늘려 수평 확장하기 쉽다.
- **보안상 가장 위험한 컴포넌트다.** 남이 작성한 Helm chart, Kustomize plugin, CMP 스크립트를 실행하는 곳이다. 권한이 없으면 악성 코드가 실행돼도 피해가 Pod 안에 갇힌다(최소 권한 원칙). NetworkPolicy로 격리하는 것도 권장된다.
- Git 자격증명을 실제로 쓰는 곳이다. repo Secret은 controller/server가 읽어서 요청에 담아 넘긴다.
- **Hard Refresh**는 이 manifest 캐시를 무시하고 다시 렌더링한다. 같은 버전의 Helm chart를 덮어썼는데 반영이 안 되면 대부분 이 캐시 때문이다.

### Helm은 템플릿 엔진으로만 쓰인다

```text
helm install   = 렌더링 + 클러스터 apply + release 기록(Secret: sh.helm.release.v1.*)
helm template  = 렌더링만 (YAML 텍스트 출력)
```

repo-server가 `helm template`으로 만든 YAML을 controller가 kustomize 결과물과 똑같이 diff/apply한다. release 관리는 Argo CD가 가져간다.

| 항목 | 순수 Helm | Argo CD + Helm |
|---|---|---|
| `helm ls` | release가 보임 | 아무것도 안 보임 |
| 롤백 | `helm rollback` | Git revert 또는 Argo CD history rollback |
| `lookup` 함수 | 클러스터 조회 가능 | 빈 값 반환 (repo-server는 클러스터 접근 불가) |
| Helm hooks | Helm이 실행 | Argo CD hook으로 매핑되어 실행 (`pre-install` → PreSync 등) |

## application-controller: 실제로 일하는 본체

Deployment가 아니라 **StatefulSet**이다(아래 sharding 참고).

### 두 가지 입력
1. **Desired**: repo-server에게 받은 manifest
2. **Live**: 관리 대상 클러스터의 리소스

Live는 매번 API를 조회하지 않는다. 시작할 때 대상 클러스터의 **모든 리소스 타입에 watch를 걸어 메모리에 cluster cache를 만든다**(gitops-engine 라이브러리). 그래서 controller 메모리는 앱 개수보다 **관리하는 클러스터의 리소스 총량**에 비례한다.

### Reconcile 루프 (Refresh)

```text
① repo-server에 desired manifest 요청
② cluster cache에서 live 객체 조회
③ diff 계산        → Sync Status : Synced / OutOfSync
④ health 판정      → Health      : Healthy / Progressing / Degraded / Missing / Suspended
⑤ Application CR의 .status에 결과 기록
⑥ automated sync가 켜져 있고 OutOfSync면 → sync operation 시작
```

### 언제 reconcile이 도는가

| 트리거 | 감지 방식 | 속도 |
|---|---|---|
| Git 변경 | 주기적 polling(`timeout.reconciliation`, 기본 약 3분) 또는 Webhook | polling이면 최대 몇 분 지연 |
| 클러스터 변경 (누가 `kubectl edit`) | watch 이벤트로 즉시 감지 | 거의 실시간 |
| 사용자의 Refresh / Sync 버튼 | Application CR 변경 감지 | 즉시 |

> **Git → 클러스터는 pull(polling), 클러스터 → Argo CD는 push(watch).**

### Sync 실행
`kubectl apply`와 같은 로직(옵션으로 Server-Side Apply)을 controller가 직접 수행한다. PreSync → Sync → PostSync phase와 Sync Wave 순서를 지키고, 각 wave가 Healthy가 될 때까지 기다린다([Sync Wave 노트](#/note/ArgoCD-sync-waves) 참고).

내부 큐는 두 개다.
- `--status-processors` (기본 20): refresh/비교 담당
- `--operation-processors` (기본 10): 실제 sync 담당

### Sharding: 왜 StatefulSet인가
replica를 늘리면 **클러스터 단위로** 나눠 맡는다. Pod 이름의 ordinal(`-0`, `-1`)로 자기 shard 번호를 안다.

```text
replica 3, 클러스터 1개           replica 3, 클러스터 3개
  controller-0 : cluster-A 전부     controller-0 : cluster-A
  controller-1 : 놀고 있음           controller-1 : cluster-B
  controller-2 : 놀고 있음           controller-2 : cluster-C
```

앱 단위로 나누지 않는 이유는 cluster cache 때문이다. 앱 단위로 나누면 같은 클러스터를 controller 여러 개가 통째로 캐싱해 메모리와 API server 부하가 배로 늘어난다.

클러스터가 1개인 환경에서 부하를 줄이는 방법
- 수직 확장: CPU/메모리 limit 상향
- `--status-processors`, `--operation-processors` 상향
- 불필요한 리소스 watch 제외: `argocd-cm`의 `resource.exclusions` (Event, 대량 CRD 등)

## argocd-server: 창구이지 실행자가 아니다

- **API 서버**: gRPC와 REST(grpc-gateway)를 한 포트로 제공. CLI는 gRPC, UI와 CI 스크립트는 REST
- **Web UI** 정적 파일 서빙
- **인증**: local user, SSO(Dex 경유 또는 OIDC 직결), JWT 발급
- **인가**: `argocd-rbac-cm` RBAC 정책(Casbin)과 AppProject 제한 확인
- **Webhook 수신**: `/api/webhook`으로 GitHub/GitLab 이벤트를 받음

### server는 직접 sync하지 않는다

```text
UI → argocd-server        : my-api sync 해줘
argocd-server             : 인증·RBAC 확인 후 Application CR의 .operation 필드를 patch
application-controller    : CR 변경을 watch로 감지 → 실제 sync → .status 갱신
UI                        : server를 통해 바뀐 status를 받아 화면 갱신
```

Webhook도 같다. server가 해당 repo를 쓰는 Application에 refresh annotation을 붙이면 controller가 그걸 보고 움직인다.

### server가 직접 클러스터나 repo-server에 붙는 경우
- 리소스 트리: controller가 Redis에 써 둔 결과를 읽는다
- Pod 로그, 웹 터미널(exec), Resource Action, 리소스 삭제: 대상 클러스터 API에 직접 요청
- App 생성 시 검증, Diff·Manifest 보기: repo-server 호출

## 전체 흐름: Git push부터 Healthy까지

`apps/my-api`의 image tag를 `v1.2` → `v1.3`으로 바꿔 push했을 때

1. GitHub → **server** `/api/webhook` → `my-api` Application에 refresh annotation
2. **controller**가 감지 → **repo-server**에 manifest 요청
3. **repo-server**: `ls-remote`로 새 SHA 확인 → 캐시 미스 → fetch → `kustomize build` → Redis 캐시 → 반환
4. **controller**: cluster cache의 live Deployment(`v1.2`)와 비교 → OutOfSync
5. automated sync → controller가 Deployment apply
6. watch 이벤트 → cache 갱신 → health Progressing (rollout 중)
7. ReplicaSet 교체 완료 → Healthy / Synced, `.status.sync.revision`에 새 SHA 기록

## 실습 / 예시

컴포넌트별 상태와 로그 확인

```bash
# 세 컴포넌트 확인 (controller는 StatefulSet)
kubectl -n argocd get deploy argocd-server argocd-repo-server
kubectl -n argocd get sts argocd-application-controller

# 컴포넌트별 로그
kubectl -n argocd logs deploy/argocd-server --tail=100
kubectl -n argocd logs deploy/argocd-repo-server --tail=100
kubectl -n argocd logs sts/argocd-application-controller --tail=100

# 캐시를 무시하고 다시 렌더링 (Hard Refresh)
argocd app get my-api --hard-refresh
```

HPA와 replicas 싸움을 막는 `ignoreDifferences`

```yaml
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: my-api
  namespace: argocd
spec:
  ignoreDifferences:
    - group: apps
      kind: Deployment
      jsonPointers:
        - /spec/replicas
```

모노레포에서 관련 경로가 바뀔 때만 재렌더링

```yaml
metadata:
  annotations:
    argocd.argoproj.io/manifest-generate-paths: .
```

## 실무 포인트

### 장애 시 먼저 볼 곳

| 증상 | 먼저 볼 곳 |
|---|---|
| `ComparisonError`, manifest 생성 실패, Helm/Kustomize 에러 | `argocd-repo-server` 로그 |
| OutOfSync인데 sync가 안 됨, 계속 Progressing, 느린 reconcile | `argocd-application-controller` 로그, 메모리 |
| 로그인 불가, `permission denied`, UI 접속 불가 | `argocd-server` 로그, `argocd-rbac-cm`, Dex |
| push 후 반영이 늦음 | Webhook(server) 또는 polling 주기(controller) |

### 컴포넌트가 죽으면

| 죽은 컴포넌트 | 결과 |
|---|---|
| argocd-server | UI, CLI, Webhook, SSO 불가. **auto-sync와 selfHeal은 계속 동작**(polling으로만 반영되어 느려짐) |
| application-controller | 배포, diff, selfHeal 전부 멈춤. **UI는 열리고 마지막 status가 그대로 남아 정상처럼 보임**. Sync 버튼을 눌러도 `.operation`만 기록되고 대기 |
| repo-server | 새 manifest를 못 만들어 ComparisonError. 이미 배포된 리소스는 그대로 |

controller 장애가 가장 위험하다. 겉으로 멀쩡해 보이기 때문이다. 모니터링은 UI가 아니라 controller Pod 상태와 reconcile 메트릭에 건다.

### repo-server 운영 이슈

| 증상 | 원인/대응 |
|---|---|
| `rpc error: ... context deadline exceeded` | 큰 Helm chart나 모노레포에서 렌더링이 느림. `ARGOCD_EXEC_TIMEOUT`(기본 90s)과 controller의 repo-server timeout 조정 |
| repo-server OOMKilled | 동시 렌더링이 많음. `reposerver.parallelism.limit`으로 제한, memory limit 상향 |
| 모노레포 커밋 하나에 전체 앱 재렌더링 | `manifest-generate-paths` annotation |

### Webhook을 붙였는데도 3분 걸릴 때
Webhook을 받는 곳은 **argocd-server**다. repo-server는 외부 요청을 받지 않는다.

1. GitHub Webhook 설정의 Recent Deliveries: 4xx/5xx, timeout이면 Ingress나 방화벽이 `/api/webhook`을 막거나 GitHub에서 도달 불가
2. `argocd-server` 로그: webhook secret 불일치(`argocd-secret`의 `webhook.github.secret`)
3. Application의 `repoURL`과 payload URL 표기 차이: `.git` 유무, `https` ↔ `ssh`
4. `manifest-generate-paths`에 바뀐 경로가 포함되지 않아 의도적으로 무시됨

### Helm `lookup`으로 Secret을 재사용하는 차트

```yaml
{{- $existing := lookup "v1" "Secret" .Release.Namespace "db-secret" }}
password: {{ if $existing }}{{ $existing.data.password }}{{ else }}{{ randAlphaNum 16 | b64enc }}{{ end }}
```

Argo CD에서는 `lookup`이 항상 빈 값이라 렌더링할 때마다 새 비밀번호가 생성된다.
- 매번 diff가 생겨 영원히 OutOfSync
- sync할 때마다 비밀번호가 바뀌어 DB 접속 장애

해결: 차트가 비밀번호를 만들지 않게 한다. External Secrets Operator(AWS Secrets Manager 연동)나 Sealed Secrets로 Secret을 따로 만들고, 차트에는 `existingSecret: db-secret`처럼 참조만 시킨다.

## 대화에서 나온 질문

**Q. argocd-server를 0으로 scale down하면 auto-sync가 켜진 앱은 어떻게 되나?**
A. 아무 일도 없다. Git 확인과 sync는 controller가 하므로 auto-sync는 계속된다. UI, CLI, Webhook, SSO만 안 된다. server 장애는 관제 불능이지 배포 중단이 아니다.

**Q. 누가 `kubectl scale deploy my-api --replicas=10`을 했다. selfHeal이 되돌리는 데 3분이 걸리나?**
A. 아니다. 3분은 Git을 확인하는 polling 주기다. 클러스터 변경은 watch 이벤트로 즉시 controller에 들어오므로 보통 수 초 안에 되돌아간다. 이 때문에 HPA를 쓰면 replicas를 두고 Argo CD와 싸우게 되어 `ignoreDifferences`가 필요하다.

**Q. 클러스터 1개, 앱 300개 환경에서 controller replica를 3으로 늘렸는데 부하가 그대로다. 왜?**
A. sharding 단위가 앱이 아니라 클러스터다. 클러스터가 1개면 controller 하나가 전부 맡는다. cluster cache를 중복으로 들고 있지 않으려는 설계다. 수직 확장과 processor 튜닝으로 대응한다.

**Q. repo-server에 ServiceAccount 권한을 거의 안 주는데 왜 동작하고, 왜 그렇게 하나?**
A. 동작하는 이유: 하는 일이 Git → YAML 변환뿐이라 K8s API가 필요 없다. 그렇게 하는 이유: 신뢰할 수 없는 Helm/Kustomize/플러그인 코드를 실행하는 곳이라, 권한이 없어야 피해가 Pod 안에 갇힌다.

**Q. Helm으로 배포했는데 `helm ls`에 아무것도 없다. 왜?**
A. repo-server가 `helm install`이 아니라 `helm template`만 실행한다. Helm은 렌더링에만 쓰이고 release 관리는 Argo CD가 한다.

**Q. controller가 CrashLoopBackOff인데 UI는 잘 열린다. Git에 push하면?**
A. 아무것도 배포되지 않는다. status를 쓰는 주체가 없어 UI는 마지막 상태(Synced/Healthy)로 멈춰 정상처럼 보인다. Sync 버튼도 `.operation`만 기록되고 처리되지 않는다.

**Q. Webhook을 설정했는데 반영이 여전히 3분 걸린다. 어디부터 보나?**
A. Webhook을 받는 argocd-server부터 본다. GitHub Recent Deliveries → server 로그(secret) → repoURL 표기 → manifest-generate-paths 순서로 확인한다.

**Q. Helm 차트에서 `lookup`으로 기존 Secret을 읽어 재사용하면?**
A. repo-server는 클러스터 권한이 없어 `lookup`이 빈 값을 반환한다. 렌더링할 때마다 새 랜덤 비밀번호가 생겨 영원히 OutOfSync가 되고, sync할 때마다 비밀번호가 바뀐다.

## 다음에 공부할 것
- [ ] kind 클러스터에서 컴포넌트를 하나씩 0으로 줄여 보는 장애 실습
- [ ] diff 계산 원리: last-applied, `ignoreDifferences`, Server-Side Apply
- [ ] Lua로 custom health check 작성하기
- [ ] ApplicationSet controller, Notifications controller의 역할
