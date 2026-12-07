---
title: CKA 06 · 트러블슈팅
date: 2026-12-07
category: CKA
tags: [CKA, Troubleshooting, kubelet, crictl, CoreDNS, 장애대응]
summary: 도메인 5(30%). 어디가 고장인지 3단으로 가르는 지도, 노드·컨트롤 플레인·Pod·Service·DNS 장애별 증상과 확인 명령, Pod 상태로 원인 바로 읽기
---

## TL;DR

- **객체가 안 생긴다 → controller-manager / 노드 배정이 안 된다 → scheduler / 컨테이너가 안 뜬다 → kubelet·런타임.** 이 3단 지도로 범위를 먼저 줄인다.
- API 서버가 죽으면 kubectl이 아무것도 못 한다. 노드에서 `crictl`, `/var/log/pods`, `journalctl -u kubelet`으로 본다.
- 에러 메시지를 끝까지 읽는다. 경로 오타(`CA.crt`), 포트 오타(`6433`), 키 이름(`DB_PASSWORD`)이 그대로 적혀 있다.

## 장애 지도

```text
kubectl 자체가 안 됨
├─ connection refused → kubeconfig server 주소/포트 확인 → apiserver 컨테이너 확인(crictl)
└─ x509 오류 → 인증서 만료/잘못된 kubeconfig

노드 NotReady
├─ kubelet 중지/설정 오류 → systemctl status kubelet, journalctl -u kubelet
├─ 런타임 중지 → systemctl status containerd, crictl ps
└─ CNI 미설정 → /etc/cni/net.d, CNI DaemonSet Pod

Pod가 이상함 → 아래 상태표
Service가 안 됨 → 엔드포인트 → targetPort → NetworkPolicy → DNS 순서
```

## Pod 상태로 원인 읽기

| 상태 | 뜻 | 먼저 볼 것 |
| --- | --- | --- |
| Pending (이벤트 있음) | 스케줄 실패 | `Insufficient` → requests / `untolerated taint` → toleration / `didn't match ... selector` → 레이블 / `unbound ... PVC` → PVC |
| Pending (이벤트 없음) | 스케줄러가 안 봄 | kube-scheduler 상태와 매니페스트 |
| ContainerCreating | 볼륨·네트워크 준비 중 | describe 이벤트(Multi-Attach, CNI 오류) |
| ImagePullBackOff | 이미지 못 받음 | `not found` → 이름·태그 / `401`, `denied` → imagePullSecrets |
| CreateContainerConfigError | ConfigMap/Secret 참조 실패 | 객체·키 이름 |
| CrashLoopBackOff | 시작 후 계속 죽음 | `logs --previous`, Exit Code |
| Running, 0/1 Ready | readinessProbe 실패 | probe 경로·포트 |
| Terminating 지속 | kubelet 응답 없음, finalizer | 노드 상태 확인 후 강제 삭제 |
| Evicted | 노드 자원 압박 | 노드 Conditions(DiskPressure, MemoryPressure) |

| Exit Code | 의미 |
| --- | --- |
| 0 | 정상 종료 (Deployment면 바로 끝나는 명령) |
| 1 | 앱 오류 |
| 127 | 명령을 찾을 수 없음 |
| 137 | SIGKILL (OOMKilled 등) |
| 143 | SIGTERM |

## 명령 모음

```bash
# Pod
k describe pod web-6c8f                        # Events, Last State, Exit Code
k logs web-6c8f --previous
k logs web-6c8f -c log-agent / --all-containers
k get events -n prod --field-selector type=Warning --sort-by=.metadata.creationTimestamp
k debug -it web-6c8f --image=busybox:1.36 --target=app

# 노드 (ssh 후)
systemctl status kubelet containerd
journalctl -u kubelet -n 50 --no-pager
crictl ps -a | grep kube-apiserver
crictl logs <container-id>
ls /var/log/pods/
cat /var/lib/kubelet/config.yaml
k debug node/node01 -it --image=busybox:1.36   # 호스트 FS는 /host

# 리소스
k top nodes
k top pod -A --sort-by=memory
k describe node node01 | grep -A8 "Allocated resources"

# Service·DNS
k get endpointslices -l kubernetes.io/service-name=web
k run t --rm -it --restart=Never --image=busybox:1.36 -- nslookup kubernetes.default
k -n kube-system get pods -l k8s-app=kube-dns
k -n kube-system logs -l k8s-app=kube-dns
```

## 단골 시나리오

### 컨트롤 플레인 static Pod 고장

1. `k -n kube-system get pods`(되면)나 `crictl ps -a`로 어느 컴포넌트인지 확인
2. `/etc/kubernetes/manifests/<component>.yaml`에서 오타 찾기: 이미지 태그, `--kubeconfig` 경로, 인증서 경로, `--etcd-servers` 포트
3. 저장하면 kubelet이 다시 띄운다. 1분 정도 기다린 뒤 확인

### Service가 응답하지 않음

1. 엔드포인트가 비었나? → selector와 Pod 레이블 비교
2. 엔드포인트는 있는데 refused? → `targetPort`가 컨테이너 포트와 맞나
3. 타임아웃? → NetworkPolicy
4. 이름으로만 안 되나? → CoreDNS, egress DNS 허용

### CoreDNS CrashLoopBackOff (loop 감지)

노드 `/etc/resolv.conf`가 `127.0.0.53`(systemd-resolved)이면 CoreDNS가 자기 자신에게 포워딩한다. kubelet `resolvConf: /run/systemd/resolve/resolv.conf`로 고친다.

## 다음에 공부할 것

- [ ] 실습 클러스터에서 매니페스트를 일부러 망가뜨리고 5분 안에 고치기 (apiserver, scheduler, kubelet 각각)
- [ ] killer.sh의 트러블슈팅 문제 다시 풀기
- [ ] [Probe 노트](#/note/Kubernetes-probes)로 readiness·liveness·startup 차이 복습
