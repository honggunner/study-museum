---
title: CKA 05 · 스토리지
date: 2026-12-07
category: CKA
tags: [CKA, PersistentVolume, StorageClass, CSI, StatefulSet]
summary: 도메인 4(10%). PV·PVC 바인딩 조건, WaitForFirstConsumer, access mode 4종, reclaim policy, 볼륨 확장과 스냅샷, Multi-Attach 오류
---

## TL;DR

- PVC가 PV에 붙으려면 **storageClassName·accessModes가 맞고 용량이 요청 이상**이어야 한다. storageClassName을 비우면 기본 StorageClass가 끼어든다.
- `WaitForFirstConsumer`의 Pending은 **정상**이다. Pod가 스케줄되면 그 노드(AZ)에 볼륨이 생긴다.
- RWO는 **한 노드**, RWOP는 **한 Pod**. RWO 블록 볼륨 + RollingUpdate는 Multi-Attach 오류를 낸다.

## 바인딩 흐름

```text
PVC 생성 ─┬─ storageClassName 있음/기본 SC → 프로비저너가 PV 동적 생성 → Bound
          └─ storageClassName: "" 또는 정적 PV 클래스 → 조건 맞는 PV 검색 → Bound
```

```yaml
apiVersion: v1
kind: PersistentVolumeClaim
metadata: { name: data, namespace: app }
spec:
  storageClassName: manual        # 정적 PV와 맞춘다
  accessModes: [ReadWriteOnce]
  resources:
    requests: { storage: 5Gi }
---
apiVersion: v1
kind: Pod
metadata: { name: writer, namespace: app }
spec:
  containers:
  - name: app
    image: busybox:1.36
    command: ["sh", "-c", "date >> /data/log; sleep 3600"]
    volumeMounts:
    - { name: data, mountPath: /data }
  volumes:
  - name: data
    persistentVolumeClaim: { claimName: data }
```

## Access Mode

| 모드 | 약어 | 의미 | 예 |
| --- | --- | --- | --- |
| ReadWriteOnce | RWO | 한 노드에서 읽기/쓰기 (같은 노드의 여러 Pod 가능) | EBS |
| ReadWriteOncePod | RWOP | 한 Pod만 읽기/쓰기 (CSI 전용) | 단일 writer 보장 |
| ReadOnlyMany | ROX | 여러 노드에서 읽기 | 공유 데이터셋 |
| ReadWriteMany | RWX | 여러 노드에서 읽기/쓰기 | NFS, EFS |

## Reclaim Policy

| 정책 | PVC 삭제 후 |
| --- | --- |
| Delete (동적 기본값) | PV와 실제 디스크 삭제 |
| Retain | PV는 Released로 남고 데이터 보존. 재사용하려면 `spec.claimRef` 제거 |

## StorageClass

```yaml
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata:
  name: fast
  annotations:
    storageclass.kubernetes.io/is-default-class: "true"
provisioner: ebs.csi.aws.com
parameters: { type: gp3 }
reclaimPolicy: Delete
volumeBindingMode: WaitForFirstConsumer
allowVolumeExpansion: true
```

- 확장: PVC의 `resources.requests.storage`를 키운다. 축소는 불가. StatefulSet의 volumeClaimTemplates 수정은 기존 PVC에 반영되지 않는다.
- 스냅샷: VolumeSnapshot(CRD + snapshot-controller 필요) → 새 PVC의 `dataSource`로 복원.

## 볼륨 종류 고르기

| 볼륨 | 수명 | 용도 |
| --- | --- | --- |
| emptyDir | Pod와 같음 | 컨테이너 간 임시 공유, 캐시 |
| emptyDir `medium: Memory` | Pod와 같음(tmpfs) | 빠른 임시 파일, 메모리 limit에 포함 |
| hostPath | 노드에 남음 | 노드 에이전트 전용. 일반 앱에는 쓰지 않는다 |
| PVC | Pod·노드와 무관 | 영구 데이터 |

## 자주 나오는 장애

| 증상 | 원인 | 해결 |
| --- | --- | --- |
| PVC Pending + `waiting for first consumer` | WaitForFirstConsumer | Pod를 만들면 해결 (정상) |
| PVC Pending + `no persistent volumes available` | 정적 PV와 클래스·모드·용량 불일치 | `k describe pvc`, `k get pv` 비교 |
| Pod `Multi-Attach error` | RWO 볼륨 + RollingUpdate로 다른 노드에 새 Pod | `strategy.type: Recreate` 또는 StatefulSet |
| Pod Pending + `unbound immediate PersistentVolumeClaims` | PVC가 Bound 아님 | PVC부터 해결 |

## 다음에 공부할 것

- [ ] StatefulSet 축소 후 PVC가 남는 것 확인, `persistentVolumeClaimRetentionPolicy` 실습
- [ ] Retain PV를 Released → Available로 되돌려 재사용
