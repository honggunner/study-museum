---
title: CKA 02 · 클러스터 아키텍처·설치·구성
date: 2026-12-07
category: CKA
tags: [CKA, kubeadm, etcd, RBAC, Helm, Kustomize]
summary: 도메인 1(25%). kubeadm 설치·업그레이드 순서, etcd 백업·복원 명령, RBAC 4종 조합, Helm·Kustomize·CRD, CRI·CNI·CSI가 어디에 있는지
---

## TL;DR

- 컨트롤 플레인 컴포넌트(apiserver, controller-manager, scheduler, etcd)는 kubeadm에서 **static Pod**다. 설정은 `/etc/kubernetes/manifests/*.yaml`을 고친다.
- kubelet만 **systemd 서비스**다. 설정은 `/var/lib/kubelet/config.yaml`, 로그는 `journalctl -u kubelet`.
- etcd 백업은 `etcdctl snapshot save` + etcd 전용 인증서 3종, 복원은 `etcdutl snapshot restore`로 **새 data-dir**을 만들고 매니페스트의 hostPath를 바꾼다.

## 컴포넌트 지도

```text
컨트롤 플레인 노드
├─ kubelet (systemd)  ── /var/lib/kubelet/config.yaml, /etc/kubernetes/kubelet.conf
│   └─ staticPodPath: /etc/kubernetes/manifests
│        ├─ kube-apiserver.yaml   (:6443)
│        ├─ kube-controller-manager.yaml
│        ├─ kube-scheduler.yaml
│        └─ etcd.yaml             (:2379, 데이터 /var/lib/etcd)
├─ containerd (systemd)  ── CRI 소켓 /run/containerd/containerd.sock
└─ 인증서 /etc/kubernetes/pki  (etcd 인증서는 pki/etcd/)

워커 노드
├─ kubelet, containerd (systemd)
├─ kube-proxy (DaemonSet)
└─ CNI (DaemonSet) ── /etc/cni/net.d, /opt/cni/bin
```

## etcd 백업·복원

```bash
# 인증서 경로는 매니페스트에서 복사한다
grep -E "trusted-ca-file|cert-file|key-file|listen-client" /etc/kubernetes/manifests/etcd.yaml

ETCDCTL_API=3 etcdctl snapshot save /opt/backup/etcd.db \
  --endpoints=https://127.0.0.1:2379 \
  --cacert=/etc/kubernetes/pki/etcd/ca.crt \
  --cert=/etc/kubernetes/pki/etcd/server.crt \
  --key=/etc/kubernetes/pki/etcd/server.key

etcdutl snapshot status /opt/backup/etcd.db -w table

# 복원: 새 디렉터리에 풀고 etcd.yaml의 data 볼륨 hostPath.path를 바꾼다
etcdutl snapshot restore /opt/backup/etcd.db --data-dir /var/lib/etcd-restore
vi /etc/kubernetes/manifests/etcd.yaml   # hostPath: /var/lib/etcd → /var/lib/etcd-restore
```

- `--cacert`에 클러스터 CA(`pki/ca.crt`)를 넣는 실수가 가장 흔하다. etcd는 자기 CA(`pki/etcd/ca.crt`)를 쓴다.
- HA etcd는 홀수(3, 5)로 구성한다. 3대면 1대 장애까지 견딘다.

## kubeadm 업그레이드 순서

```bash
# 1) 첫 컨트롤 플레인
apt-mark unhold kubeadm && apt-get install -y kubeadm=1.35.1-1.1 && apt-mark hold kubeadm
kubeadm upgrade plan
kubeadm upgrade apply v1.35.1
kubectl drain controlplane --ignore-daemonsets
apt-get install -y kubelet=1.35.1-1.1 kubectl=1.35.1-1.1
systemctl daemon-reload && systemctl restart kubelet
kubectl uncordon controlplane

# 2) 워커: kubeadm 올리고 → kubeadm upgrade node → kubelet 올리고 → 재시작 → uncordon
```

- 마이너 버전은 **하나씩**만 올린다(1.33 → 1.34 → 1.35).
- kubelet은 apiserver보다 새로우면 안 된다. 그래서 항상 컨트롤 플레인 먼저.
- 패키지 저장소가 마이너 버전별로 나뉘어 있어(pkgs.k8s.io) 저장소 주소의 버전도 바꿔야 할 수 있다.

## RBAC 조합 4가지

| 규칙 정의 | 연결 | 효과 |
| --- | --- | --- |
| Role | RoleBinding | 그 네임스페이스에서만 |
| ClusterRole | RoleBinding | 규칙은 재사용, 효과는 RoleBinding의 네임스페이스로 제한 |
| ClusterRole | ClusterRoleBinding | 모든 네임스페이스 + 클러스터 범위 리소스(nodes, pv 등) |
| Role | ClusterRoleBinding | 불가능 |

```bash
k create role pod-reader --verb=get,list,watch --resource=pods -n dev
k create rolebinding app-sa-read --role=pod-reader --serviceaccount=dev:app-sa -n dev
k auth can-i list pods -n dev --as=system:serviceaccount:dev:app-sa   # yes
k api-resources --namespaced=false   # 클러스터 범위 리소스 목록
```

## 인증서·kubeconfig

```bash
kubeadm certs check-expiration
kubeadm certs renew all          # 이후 static Pod 재시작, admin.conf 다시 복사
kubeadm token create --print-join-command
k config get-contexts
k config set-context --current --namespace=dev
```

사용자 인증서는 CertificateSigningRequest(`signerName: kubernetes.io/kube-apiserver-client`) → `k certificate approve` → `.status.certificate` 디코드. CN이 사용자, O가 그룹이다.

## Helm · Kustomize · CRD

```bash
helm repo add bitnami https://charts.bitnami.com/bitnami && helm repo update
helm show values bitnami/nginx | less
helm install web bitnami/nginx -n web --create-namespace --set replicaCount=3
helm list -A
helm history web -n web && helm rollback web 2 -n web
helm template web bitnami/nginx > rendered.yaml   # 설치 없이 렌더링만

k kustomize overlays/prod      # 렌더링 결과 확인
k apply -k overlays/prod

k get crd
k explain <kind>.spec --recursive
```

Operator = CRD + 그 리소스를 reconcile하는 컨트롤러. 시험에서는 설치된 CRD를 찾아 커스텀 리소스를 만드는 형태로 나온다.

## 확장 인터페이스

| 인터페이스 | 누가 쓰나 | 어디에 있나 |
| --- | --- | --- |
| CRI | kubelet → containerd/CRI-O | `/run/containerd/containerd.sock`, 디버깅은 `crictl` |
| CNI | 컨테이너 런타임 → 네트워크 플러그인 | `/etc/cni/net.d`, `/opt/cni/bin` |
| CSI | kubelet·컨트롤러 → 스토리지 드라이버 | CSIDriver 객체, 노드 플러그인 DaemonSet |

## 다음에 공부할 것

- [ ] kubeadm으로 3노드 클러스터를 직접 설치하고 1.34 → 1.35 업그레이드
- [ ] etcd 백업 → 리소스 삭제 → 복원으로 되살리기
- [ ] [CKA 06 · 트러블슈팅](#/note/CKA-06-troubleshooting)에서 static Pod 고장 시나리오 연습
