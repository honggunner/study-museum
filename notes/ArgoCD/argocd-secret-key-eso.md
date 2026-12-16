---
title: argocd-secret의 server.secretkey 관리 - 자동 생성 vs ESO Merge
date: 2026-12-16
category: ArgoCD
tags: [ArgoCD, Helm, ExternalSecrets, SecretsManager, JWT]
summary: Helm으로 Argo CD를 설치할 때 server.secretkey를 그냥 둘지, ESO로 관리할지 판단 기준과 ESO creationPolicy 함정(Owner vs Merge)을 정리
---

## TL;DR
- `server.secretkey`는 로컬 계정 세션과 API 토큰을 서명하는 키다. 비어 있으면 argocd-server가 기동 시 **자동 생성**한다.
- 관리 포인트는 **키가 바뀌는 순간**이다. 바뀌면 모든 세션 로그아웃, CI에 넣어둔 Argo CD 토큰이 전부 401이 된다.
- ESO로 관리한다면 **Helm이 Secret을 만들고, ESO는 `creationPolicy: Merge`로 필요한 키만 넣는다**. 기본값 `Owner`는 argocd-server가 써둔 키를 지운다.

## server.secretkey가 하는 일

`argocd-secret` 안에 있는 랜덤 키다. Argo CD 소스(`util/settings`)에서 확인한 용도는 세 가지다.

| 용도 | 키가 바뀌면 |
|---|---|
| 로컬 계정(admin 등) 로그인 세션 JWT 서명 | UI 세션 전부 로그아웃 |
| `argocd account generate-token`, `argocd proj role create-token` 토큰 서명 | CI의 `ARGOCD_AUTH_TOKEN` 전부 401 |
| OIDC state 쿠키 암호화 키, Dex ↔ argocd-server 사이 OAuth2 client secret 유도 | SSO도 다시 로그인 |

### 자동 생성 동작

argocd-server는 기동할 때 `argocd-secret`을 읽고, 빈 키가 있으면 **직접 만들어서 Secret에 써넣는다**.

```text
argocd-server 기동
  ├─ server.secretkey 없음  → 32바이트 랜덤 생성 후 저장
  ├─ tls.crt / tls.key 없음 → self-signed 인증서 생성 후 저장
  └─ admin.password 없음    → 초기 비밀번호 생성 (평문은 argocd-initial-admin-secret)
```

replica가 여러 개면 먼저 쓴 쪽이 이기고, 나머지는 conflict가 나면 그 값을 읽어 쓴다. 그래서 HA에서도 키는 하나로 맞춰진다.

중요한 점: `argocd-secret`은 **Helm(또는 ESO)과 argocd-server가 함께 쓰는 Secret**이다. 이게 뒤에 나오는 ESO 함정의 원인이다.

## 키는 언제 바뀌나

- `argocd-secret` 삭제 후 재생성
- 클러스터 재구축: DR, blue/green 클러스터 교체
- `helm uninstall` 후 재설치

평소 `helm upgrade`에서는 보통 유지된다. Helm 3의 3-way merge는 live에서 추가된 키를 지우지 않는다.
단, values에 secret 값(`extra`, `githubSecret` 등)을 넣었다가 **전부 빼면** 템플릿의 `data:` 블록이 사라지면서 자동 생성된 키까지 지워질 수 있다. 차트 템플릿 주석에도 `Setting a blank data again will wipe admin password/key/cert`라고 적혀 있다.

## 관리 방식 비교

| 방식 | 내용 | 평가 |
|---|---|---|
| A. 자동 생성 (기본값) | 아무것도 안 함 | 가장 단순. 재구축하면 키가 바뀐다 |
| B. values.yaml `configs.secret.extra` | Git에 키를 넣음 | 평문이면 금지. SOPS(helm-secrets)로 암호화하면 가능 |
| C. ESO + AWS Secrets Manager | 원본은 Secrets Manager, ESO가 주입 | 재구축해도 같은 키, 중앙 관리, CloudTrail 감사. EKS면 권장 |

### 판단 기준: 키가 바뀌면 곤란한가?

- SSO만 쓰고 로컬 토큰 없음, 재구축 계획 없음 → **A로 충분**
- CI가 Argo CD 토큰을 씀, DR 때 같은 키 필요, 이미 ESO 운영 중 → **C**

C의 진짜 이득은 secretkey 하나가 아니라 `argocd-secret` 전체(webhook secret, OIDC client secret, admin 해시)를 Git 밖 한 곳에서 관리하는 데 있다.

## ESO 함정: creationPolicy

| creationPolicy | Secret 생성 | 기존 키 | argocd-secret에 쓰면 |
|---|---|---|---|
| `Owner` (기본값) | 만든다, ownerReference 붙임 | **refresh마다 비우고 ESO 키만 다시 채움** | `tls.crt`, `tls.key`, `admin.password`가 지워짐 |
| `Merge` | 만들지 않는다, 없으면 대기 | 유지, ESO 키만 덮어씀 | 권장 |
| `CreateOrMerge` | 없으면 만든다 | 유지 | 최신 ESO에 있는 선택지 |

ESO 컨트롤러 코드에서 `Merge`나 `CreateOrMerge`가 아니면 템플릿을 적용하기 전에 `secret.Data`를 새 map으로 만든다. 즉 ESO가 모르는 키는 사라진다.

> ⚠️ 확인 필요: `CreateOrMerge`는 ESO main 브랜치 코드에서 확인했다. 쓰고 있는 ESO 버전에 있는지 CRD로 확인할 것.

### 권장 구성

```text
argocd-secret 하나에 세 주체가 각자 다른 키를 쓴다

Helm           → Secret 생성, app.kubernetes.io/part-of: argocd 라벨 (data는 비움)
ESO (Merge)    → server.secretkey, webhook.github.secret   ← AWS Secrets Manager argocd/server
argocd-server  → tls.crt, tls.key, admin.password         (없으면 자동 생성)
```

1. Helm: `configs.secret.createSecret: true` 유지. data에 들어가는 values(`extra`, `githubSecret`, `argocdServerAdminPassword`)는 비워 둔다. Helm과 ESO가 같은 키를 두고 서로 덮어쓰지 않게 한다.
2. ESO: `creationPolicy: Merge`로 관리할 키만 넣는다.

이 구성은 설치 순서 문제도 없다. Argo CD가 ESO를 배포하는 구조여도, Argo CD는 자동 생성 키로 먼저 뜨고 ESO가 올라오면 관리 키로 바뀐다. 설치 직후 한 번 바뀌는 건 아직 발급된 토큰이 없으니 영향이 없다.

## 실습 / 예시

### 1. 키 만들어 Secrets Manager에 저장

```bash
aws secretsmanager create-secret \
  --name argocd/server \
  --secret-string "{\"serverSecretKey\":\"$(openssl rand -base64 32)\",\"githubWebhookSecret\":\"$(openssl rand -hex 20)\"}"
```

원본 JSON 키에는 점(.)을 쓰지 않는다. 실제 Secret 키 이름(`server.secretkey`)은 ExternalSecret의 `secretKey`에서 정한다.

> ⚠️ 확인 필요: ESO `property`는 JSON 경로(gjson)로 해석되어 `server.secretkey`처럼 점이 있으면 중첩 경로로 읽힐 수 있다. 헷갈리지 않게 원본 키는 점 없이 둔다.

### 2. Helm values

```yaml
configs:
  secret:
    createSecret: true   # Secret과 app.kubernetes.io/part-of: argocd 라벨은 Helm이 만든다
    # extra, githubSecret, argocdServerAdminPassword는 비워 둔다
```

### 3. ExternalSecret

```yaml
apiVersion: external-secrets.io/v1
kind: ExternalSecret
metadata:
  name: argocd-secret
  namespace: argocd
spec:
  refreshInterval: 1h
  secretStoreRef:
    kind: ClusterSecretStore
    name: aws-secrets-manager      # IRSA 또는 EKS Pod Identity로 인증
  target:
    name: argocd-secret            # Helm이 만든 Secret 이름 그대로
    creationPolicy: Merge          # 기존 키는 두고 아래 키만 덮어씀
  data:
    - secretKey: server.secretkey
      remoteRef:
        key: argocd/server
        property: serverSecretKey
    - secretKey: webhook.github.secret
      remoteRef:
        key: argocd/server
        property: githubWebhookSecret
```

### 4. 확인

```bash
# ESO 동기화 상태 (Merge인데 Secret이 없으면 SecretMissing)
kubectl -n argocd get externalsecret argocd-secret

# 키가 Secrets Manager 값과 같은지 (값을 화면에 찍지 않고 해시만 비교)
kubectl -n argocd get secret argocd-secret -o jsonpath='{.data.server\.secretkey}' | base64 -d | sha256sum
aws secretsmanager get-secret-value --secret-id argocd/server --query SecretString --output text \
  | jq -r .serverSecretKey | tr -d '\n' | sha256sum

# 자동 생성 키가 살아 있는지 (tls.crt, admin.password 등이 보여야 함)
kubectl -n argocd get secret argocd-secret -o json | jq '.data | keys'
```

## 실무 포인트

- **Owner로 통째로 소유하는 방법**(`createSecret: false` + ESO `Owner`)도 있다. 그러면 `tls.crt`, `tls.key`, `admin.password`까지 전부 Secrets Manager에 넣어야 하고, `app.kubernetes.io/part-of: argocd` 라벨도 `target.template.metadata.labels`로 직접 붙여야 한다. 이 라벨이 있어야 Secret이 바뀔 때 Argo CD가 설정을 다시 읽는다. 관리할 게 많아 `Merge`가 낫다.
- **Merge는 Secret이 없으면 기다린다.** Argo CD를 Helm으로 먼저 설치해 `argocd-secret`이 생긴 뒤에 ESO가 채운다.
- **Rotation은 수동으로.** secretkey 교체는 모든 토큰 강제 만료와 같다. Secrets Manager 자동 rotation(Lambda)은 켜지 않는다. 바꿀 때는 CI 토큰 재발급 계획을 세우고, 바꾼 뒤 `argocd-server`, `argocd-dex-server`를 재시작한다.
- 거꾸로 **토큰 유출이 의심되면** secretkey를 바꿔 전체 토큰을 한 번에 무효화할 수 있다.
- **키 관리 부담 자체를 줄이기**: `configs.cm."admin.enabled": false`로 admin을 끄고 SSO로만 로그인. CI 토큰은 project role token으로 권한 범위를 최소화한다.
- 앱 차트의 비밀번호 관리도 같은 원리다. Argo CD에서는 Helm `lookup`이 동작하지 않으니 ESO로 Secret을 따로 만들고 `existingSecret`으로 참조한다. ([Argo CD 내부 구조 노트](#/note/ArgoCD-argocd-core-components))

## 대화에서 나온 질문

**Q. Argo CD를 Helm으로 설치할 때 `server.secretkey`는 어떻게 관리해야 하나?**
A. 아무것도 안 하면 argocd-server가 자동 생성한다. 관리 여부는 "키가 바뀌면 곤란한가"로 정한다. SSO만 쓰고 재구축 계획이 없으면 자동 생성으로 충분하고, CI 토큰을 쓰거나 DR 때 같은 키가 필요하면 ESO로 관리한다.

**Q. ESO를 쓰면 좋다던데 best practice는?**
A. Helm이 `argocd-secret`을 만들고(data values는 비움), ESO는 `creationPolicy: Merge`로 필요한 키만 넣는다. 기본값 `Owner`는 refresh마다 Secret data를 비워서 argocd-server가 써둔 `tls.crt`, `admin.password`를 지운다.

**Q. (복습) `helm upgrade`를 하면 자동 생성된 키가 날아가나?**
A. 보통 유지된다. 3-way merge는 live에서 추가된 키를 지우지 않는다. 단 values의 secret 값을 넣었다가 전부 빼면 `data:` 블록이 사라지면서 지워질 수 있다.

**Q. (복습) Secrets Manager 자동 rotation을 켜도 되나?**
A. 안 된다. 키가 바뀌는 순간 모든 세션과 API 토큰이 무효가 된다. 교체는 계획된 수동 작업으로 한다.

## 다음에 공부할 것
- [ ] ClusterSecretStore + EKS Pod Identity 구성 실습
- [ ] Argo CD SSO(OIDC 직결 vs Dex)와 `$secret:key` 참조 문법
- [ ] Argo CD가 자기 자신을 관리할 때(self-managed) Secret drift 처리
- [ ] SOPS + helm-secrets와 ESO 비교
