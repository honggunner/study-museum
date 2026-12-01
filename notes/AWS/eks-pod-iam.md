---
title: 파드에 IAM 권한 주기 — IRSA와 Pod Identity
date: 2026-11-21
category: AWS
tags: [EKS, IAM, IRSA, 보안]
summary: 노드 롤에 권한을 몰아주지 않고, 파드 단위로 최소 권한을 부여하는 두 가지 방법 비교
---

## 문제: 노드 롤에 다 붙이면 안 되는 이유

노드 IAM 롤에 S3 권한을 주면 **그 노드의 모든 파드**가 S3에 접근할 수 있다. 파드 하나가 털리면 전부 털린다.

## 방법 1 — IRSA (IAM Roles for Service Accounts)

OIDC를 통해 **ServiceAccount ↔ IAM Role**을 연결한다.

```yaml
apiVersion: v1
kind: ServiceAccount
metadata:
  name: s3-reader
  namespace: app
  annotations:
    eks.amazonaws.com/role-arn: arn:aws:iam::123456789012:role/app-s3-reader
```

IAM Role의 신뢰 정책에는 클러스터 OIDC Provider와 `system:serviceaccount:app:s3-reader` 조건이 들어간다.

## 방법 2 — EKS Pod Identity

클러스터에 **Pod Identity Agent 애드온**을 설치하고, 연결(association)만 만들면 된다. OIDC 설정이나 신뢰 정책의 클러스터별 조건이 필요 없다.

```bash
aws eks create-pod-identity-association \
  --cluster-name prod \
  --namespace app \
  --service-account s3-reader \
  --role-arn arn:aws:iam::123456789012:role/app-s3-reader
```

## 비교

| | IRSA | Pod Identity |
| --- | --- | --- |
| 설정 위치 | SA 어노테이션 + OIDC | EKS API (association) |
| 여러 클러스터 재사용 | 클러스터마다 신뢰 정책 수정 | 롤 그대로 재사용 |
| 지원 환경 | EKS 외(self-managed)도 가능 | EKS 전용 |

> 새로 만드는 EKS라면 Pod Identity, 기존에 IRSA가 잘 돌고 있다면 굳이 갈아탈 필요는 없다.
