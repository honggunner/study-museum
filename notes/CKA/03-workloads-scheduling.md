---
title: CKA 03 · 워크로드와 스케줄링
date: 2026-12-07
category: CKA
tags: [CKA, Deployment, Scheduling, Taint, Affinity, HPA]
summary: 도메인 2(15%). 롤아웃·롤백, ConfigMap·Secret 반영 방식, requests·limits와 QoS, taint·toleration·affinity의 차이, HPA·Job·native sidecar
---

## TL;DR

- **taint는 밀어내고, toleration은 허용만 한다.** 특정 노드로 끌어당기는 건 nodeSelector·nodeAffinity다. 전용 노드는 둘을 같이 쓴다.
- 스케줄러는 **requests**로 판단한다. limits는 실행 중 제한(CPU throttling, 메모리 OOMKilled)이다.
- 환경 변수로 주입한 ConfigMap·Secret은 **Pod를 다시 만들어야** 반영된다. `kubectl rollout restart`.

## 롤아웃

```bash
k create deployment web --image=nginx:1.26 --replicas=4
k set image deployment/web nginx=nginx:1.27     # 컨테이너이름=이미지
k rollout status deployment/web
k rollout history deployment/web
k rollout undo deployment/web --to-revision=1
k rollout restart deployment/web                # 같은 스펙으로 Pod 재생성
k scale deployment/web --replicas=6
```

| 설정 | 의미 |
| --- | --- |
| `maxSurge: 1` | replicas보다 1개 더 만들 수 있다 |
| `maxUnavailable: 0` | 항상 replicas만큼 Ready를 유지 |
| `strategy.type: Recreate` | 전부 내리고 새로 띄움 (RWO 볼륨, 버전 공존 불가 앱) |

## ConfigMap · Secret

```bash
k create configmap app-config --from-literal=LOG_LEVEL=info --from-file=app.properties
k create secret generic db --from-literal=password=changeme
k get secret db -o jsonpath='{.data.password}' | base64 -d
```

- 환경 변수(`env`, `envFrom`) → 시작 시 1회 주입. 바꾸면 재시작 필요.
- 볼륨 마운트 → kubelet이 주기적으로 파일 갱신(subPath는 제외). 앱이 다시 읽어야 한다.
- Secret은 base64 인코딩일 뿐이다. 저장 시 암호화는 EncryptionConfiguration으로 켠다.

## 리소스와 QoS

| QoS | 조건 | 노드 메모리 부족 시 |
| --- | --- | --- |
| Guaranteed | 모든 컨테이너 requests = limits (CPU·메모리) | 가장 늦게 축출 |
| Burstable | 일부만 설정 | 중간 |
| BestEffort | 아무것도 없음 | 가장 먼저 축출 |

- ResourceQuota에 compute 리소스가 걸리면 모든 Pod가 값을 명시해야 한다 → LimitRange의 `default`, `defaultRequest`로 자동 주입.

## 스케줄링 도구 비교

| 도구 | 방향 | 예 |
| --- | --- | --- |
| nodeSelector | Pod → 노드 끌어당김(정확히 일치) | `disk: ssd` |
| nodeAffinity | 끌어당김(In, NotIn, Exists, required/preferred) | AZ 선택 |
| taint / toleration | 노드가 밀어냄 / Pod가 허용 | GPU 전용, 컨트롤 플레인 |
| podAffinity / podAntiAffinity | 다른 Pod 기준으로 붙거나 떨어짐 | 레플리카 노드 분산 |
| topologySpreadConstraints | 도메인별 고르게 분산(maxSkew) | AZ 균등 배치 |
| nodeName | 스케줄러를 건너뛰고 직접 지정 | 디버깅 |

```bash
k taint nodes gpu1 gpu=true:NoSchedule
k taint nodes gpu1 gpu=true:NoSchedule-        # 끝의 - 는 제거
k label node gpu1 accelerator=nvidia
```

- `NoSchedule`: 새 Pod만 막음 / `PreferNoSchedule`: 가급적 피함 / `NoExecute`: 실행 중인 Pod도 축출.
- `requiredDuringSchedulingIgnoredDuringExecution`: 스케줄 시점만 검사. 이후 레이블이 바뀌어도 Pod는 그대로.
- 자세한 분산 전략은 [TSC·Topology Aware Routing 노트](#/note/Kubernetes-topology-spread-and-aware-routing).

## 오토스케일링

```bash
k autoscale deployment web --cpu-percent=70 --min=2 --max=10
k get hpa    # TARGETS <unknown>이면: metrics-server 없음 또는 CPU requests 없음
```

## Job · CronJob · DaemonSet · Sidecar

```bash
k create job once --image=busybox:1.36 -- /bin/sh -c 'echo done'
k create cronjob backup --image=busybox:1.36 --schedule="0 2 * * *" -- /bin/sh -c 'echo backup'
```

- Job: `completions`, `parallelism`, `backoffLimit`, `activeDeadlineSeconds`. restartPolicy는 OnFailure/Never만.
- CronJob `concurrencyPolicy`: Allow(기본) / Forbid(겹치면 건너뜀) / Replace(기존 취소).
- DaemonSet이 컨트롤 플레인에 안 뜨면 `node-role.kubernetes.io/control-plane:NoSchedule` toleration을 추가한다.
- **native sidecar**: `initContainers`에 `restartPolicy: Always`. 메인보다 먼저 뜨고 계속 실행되며 Job 완료를 막지 않는다.

```yaml
spec:
  initContainers:
  - name: log-agent
    image: busybox:1.36
    restartPolicy: Always
    command: ["sh", "-c", "tail -F /var/log/app/app.log"]
```

## 다음에 공부할 것

- [ ] PriorityClass와 preemption을 직접 일으켜 보기
- [ ] [Probe 노트](#/note/Kubernetes-probes)와 연결해 startupProbe 실습
