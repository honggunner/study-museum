---
title: GitOps와 App of Apps 패턴
date: 2026-11-24
category: ArgoCD
tags: [GitOps, ArgoCD, Helm]
summary: Git을 진실의 원천으로 삼는 원칙과, 수십 개 애플리케이션을 하나의 루트 앱으로 관리하는 App of Apps 구조
---

## GitOps 4원칙

1. **선언적** — 원하는 상태를 YAML로 기술한다
2. **버전 관리** — 그 상태는 Git에 있다
3. **자동 반영** — 승인된 변경은 자동으로 클러스터에 적용된다
4. **지속 조정** — 에이전트가 실제 상태와 Git을 계속 비교하고 맞춘다

> `kubectl apply`를 사람이 치는 순간 GitOps가 아니다.

## App of Apps

```text
gitops-repo/
├── root.yaml              ← 이것 하나만 수동으로 apply
└── apps/
    ├── ingress-nginx.yaml
    ├── cert-manager.yaml
    ├── monitoring.yaml
    └── my-api.yaml
```

```yaml
# root.yaml
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: root
  namespace: argocd
spec:
  project: default
  source:
    repoURL: https://github.com/me/gitops-repo
    path: apps
    targetRevision: main
  destination:
    server: https://kubernetes.default.svc
    namespace: argocd
  syncPolicy:
    automated: { prune: true, selfHeal: true }
```

## syncPolicy 옵션

| 옵션 | 의미 |
| --- | --- |
| `automated` | Git 변경 시 자동 Sync |
| `prune: true` | Git에서 지운 리소스는 클러스터에서도 삭제 |
| `selfHeal: true` | 누가 클러스터를 직접 고치면 Git 상태로 되돌림 |

다음 단계는 **ApplicationSet** — 클러스터·환경별 Application을 템플릿으로 찍어내기.
