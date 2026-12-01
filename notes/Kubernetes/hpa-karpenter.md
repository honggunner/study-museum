---
title: 오토스케일링 2단 구조 — HPA와 Karpenter
date: 2026-11-17
category: Kubernetes
tags: [HPA, Karpenter, 오토스케일링, EKS]
summary: 파드는 HPA가, 노드는 Karpenter가. 두 레이어의 스케일링이 어떻게 맞물리는지 정리
---

## 두 개의 레이어

```text
트래픽 증가
  → HPA: 파드 수 증가 (CPU/메모리/커스텀 메트릭 기준)
    → 자리가 없는 파드는 Pending
      → Karpenter: Pending 파드를 보고 딱 맞는 노드를 새로 띄움
```

## HPA

```yaml
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: api
spec:
  scaleTargetRef: { apiVersion: apps/v1, kind: Deployment, name: api }
  minReplicas: 3
  maxReplicas: 30
  metrics:
    - type: Resource
      resource:
        name: cpu
        target: { type: Utilization, averageUtilization: 60 }
```

> HPA의 Utilization은 **requests 기준**이다. requests를 안 적으면 HPA가 동작하지 않는다.

## Karpenter

Cluster Autoscaler가 미리 정의한 노드 그룹을 늘리는 방식이라면, Karpenter는 **Pending 파드의 요구사항을 보고 인스턴스 타입을 직접 고른다.**

```yaml
apiVersion: karpenter.sh/v1
kind: NodePool
metadata:
  name: default
spec:
  template:
    spec:
      requirements:
        - key: karpenter.sh/capacity-type
          operator: In
          values: ["spot", "on-demand"]
  disruption:
    consolidationPolicy: WhenEmptyOrUnderutilized
```

## 체크리스트

- [x] 모든 Deployment에 `resources.requests` 설정
- [x] PodDisruptionBudget으로 consolidation 중 가용성 확보
- [ ] Spot 중단 대응 — SQS 인터럽트 큐 연결
