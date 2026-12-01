---
title: Sync Wave와 Hook으로 배포 순서 제어하기
date: 2026-11-12
category: ArgoCD
tags: [ArgoCD, SyncWave, Hook, 마이그레이션]
summary: DB 마이그레이션 → 앱 배포 → 스모크 테스트처럼 순서가 중요한 배포를 ArgoCD로 다루는 법
---

## 문제

ArgoCD는 기본적으로 리소스를 한꺼번에 적용한다. 그런데 **DB 스키마 마이그레이션은 앱보다 먼저** 끝나야 한다.

## Sync Wave

어노테이션의 숫자가 **작은 것부터** 순서대로 적용되고, 각 웨이브가 Healthy가 되어야 다음으로 넘어간다.

```yaml
metadata:
  annotations:
    argocd.argoproj.io/sync-wave: "-1"   # ConfigMap, Secret 먼저
```

## Hook

```yaml
apiVersion: batch/v1
kind: Job
metadata:
  name: db-migrate
  annotations:
    argocd.argoproj.io/hook: PreSync
    argocd.argoproj.io/hook-delete-policy: BeforeHookCreation
spec:
  template:
    spec:
      restartPolicy: Never
      containers:
        - name: migrate
          image: my-api:1.4.2
          command: ["./migrate", "up"]
```

| Hook | 실행 시점 |
| --- | --- |
| `PreSync` | Sync 전 (마이그레이션) |
| `Sync` | 일반 리소스와 함께 |
| `PostSync` | 모두 Healthy 이후 (스모크 테스트, 알림) |
| `SyncFail` | Sync 실패 시 (롤백 알림) |

> 마이그레이션은 **되돌릴 수 있게(backward compatible)** 작성해야 롤백이 안전하다.
