---
title: Kernel부터 이해하는 Pod 격리 — runc, gVisor, Firecracker, shim
date: 2026-12-22
category: Kubernetes
tags: [Kernel, Container, gVisor, Firecracker, RuntimeClass]
summary: Container는 kernel을 공유하는 프로세스라는 사실에서 출발해, gVisor·Firecracker·shim이 각각 무엇을 바꾸는지 RuntimeClass로 연결해서 정리
---

## TL;DR
- Kernel은 앱과 하드웨어 사이를 중개하는 OS의 핵심이다. **일반 container는 Node의 kernel을 함께 쓴다.**
- 그래서 kernel이 뚫리면 같은 Node의 모든 Pod가 위험하다. gVisor는 **가짜 kernel로 걸러서**, microVM은 **kernel을 따로 줘서** 이 문제를 푼다.
- `runtimeClassName`은 결국 **어떤 shim으로 Pod를 실행할지 고르는 스위치**다.

## Kernel이 하는 일

앱은 CPU, 메모리, 디스크, 네트워크를 직접 만지지 못한다. **syscall**로 kernel에 부탁한다.

```text
앱 (nginx, java, python ...)     ← user space: 권한 제한
      │  syscall
══════▼══════════════════════
    Kernel                       ← kernel space: 모든 권한
══════│══════════════════════
      ▼
CPU · 메모리 · 디스크 · 네트워크
```

| 역할 | 내용 | 운영 중에 만나는 모습 |
|---|---|---|
| 프로세스 관리 | CPU를 누가 언제 쓸지 결정 | CPU throttling, load average |
| 메모리 관리 | 할당, 프로세스 간 분리 | `OOMKilled` |
| 파일시스템 | 디스크를 파일로 보이게 함 | EBS 볼륨 mount |
| 네트워크 | TCP/IP 처리, 패킷 전달 | iptables, conntrack, eBPF |
| 장치 관리 | Driver로 하드웨어 제어 | NVMe, ENA driver |
| 권한 검사 | 접근 허용 여부 판단 | `Permission denied` |

Ubuntu, Amazon Linux 같은 배포판은 kernel에 shell, 패키지 관리자, 라이브러리를 묶은 것이다.

## Container는 격리된 프로세스다

| Kernel 기능 | 제한하는 것 |
|---|---|
| Namespace | **보이는 것** (프로세스, 네트워크, 파일시스템) |
| cgroup | **쓰는 양** (Kubernetes의 `limits`가 여기에 적용) |
| Capabilities, seccomp | **할 수 있는 일** |

Container image에는 kernel이 없다. Amazon Linux Node에 Ubuntu container를 띄워도 `uname -r`은 Node의 kernel을 보여준다.

```text
Container                    VM
┌─────┐ ┌─────┐              ┌────────┐ ┌────────┐
│ 앱 A │ │ 앱 B │              │  앱 A   │ │  앱 B   │
└──┬──┘ └──┬──┘              │ kernel │ │ kernel │
┌──┴───────┴──┐              └───┬────┘ └───┬────┘
│ kernel 1개   │              ┌───┴──────────┴───┐
└─────────────┘              │    Hypervisor    │
                             └──────────────────┘
```

Namespace 같은 벽도 kernel이 세운 것이라 kernel이 뚫리면 함께 무너진다. 2022년 Dirty Pipe(CVE-2022-0847)는 읽기 전용 파일을 덮어쓸 수 있게 한 kernel 취약점으로, container 탈출에도 악용될 수 있었다.

## 격리를 강화하는 두 가지 방법

| 방식 | Kernel을 어떻게 하나 | 장점 | 단점 |
|---|---|---|---|
| runc (기본) | Node kernel 공유 | 가볍고 빠름 | Kernel이 뚫리면 Node 전체 위험 |
| **gVisor** | 사용자 공간의 가짜 kernel이 먼저 처리 | VM 불필요 | syscall이 많으면 느림, 일부 앱 비호환 |
| **microVM** | Pod마다 진짜 kernel을 따로 줌 | 격리가 강하고 호환성 좋음 | 메모리와 시작 시간이 더 듦 |

### gVisor
```text
일반 container:  앱 ──syscall──▶ Node kernel
gVisor:          앱 ──syscall──▶ Sentry ──제한된 syscall만──▶ Node kernel
```
- **Sentry:** Go로 만든 사용자 공간 kernel. syscall을 가로채 직접 처리한다.
- **Gofer:** 필요한 파일 접근을 대신해 주는 별도 프로세스다.
- **runsc:** `runc` 자리에 들어가는 runtime이다.

### Firecracker
AWS가 Rust로 만든 오픈소스 경량 VM 관리자(VMM)다. Lambda의 격리에 쓰인다. 불필요한 가상 장치를 빼서 부팅은 약 125ms, VMM 메모리 overhead는 5 MiB 이하다. Pod로 쓰면 image pull과 guest OS 준비가 더해져 실제 시작은 이보다 길다.

### shim
containerd와 실제 실행 환경을 이어주는 작은 프로세스다.
- containerd를 재시작해도 container가 죽지 않게 한다.
- 로그 입출력을 연결하고 exit code를 전달한다.
- containerd는 그대로 두고 **실행 방식만 갈아 끼우게** 해준다.

```text
kubelet ─CRI─▶ containerd ─▶ shim 선택 (RuntimeClass의 handler)
                              ├─ runc shim   → 일반 container
                              ├─ runsc shim  → gVisor
                              └─ VM용 shim   → microVM 안의 container
```

## 실습 / 예시

Node에 `runsc`를 설치하고 containerd에 등록한 뒤 사용한다.

```yaml
apiVersion: node.k8s.io/v1
kind: RuntimeClass
metadata:
  name: gvisor
handler: runsc
---
apiVersion: v1
kind: Pod
metadata:
  name: untrusted-app
spec:
  runtimeClassName: gvisor
  containers:
    - name: app
      image: nginx
```

```bash
kubectl get node -o wide                  # KERNEL-VERSION: Node의 kernel
kubectl exec untrusted-app -- uname -r    # 일반 Pod라면 Node와 같은 값
strace cat hello.txt                      # Linux에서 syscall 직접 보기
ps -ef | grep containerd-shim             # Node에서 shim 확인
```

## 실무 포인트
- **Kernel 패치는 Node 단위다.** Image를 새로 빌드해도 kernel 취약점은 그대로다. Node AMI를 교체해야 한다.
- **`privileged: true`는 kernel 앞의 보호막을 대부분 걷어낸다.** 꼭 필요한 node agent에만 쓴다.
- **일반 Pod도 기본 강화를 한다.** `runAsNonRoot`, `allowPrivilegeEscalation: false`, `readOnlyRootFilesystem`, `capabilities.drop: ["ALL"]`. 앱에 따라 뜨지 않을 수 있으니 개발 환경에서 먼저 확인한다.
- **`no runtime for "..." is configured`:** RuntimeClass만 만들고 Node의 containerd에 handler를 등록하지 않은 경우다.
- **원인을 모르는 종료:** Node에서 `dmesg -T | grep -i oom`으로 메모리 부족 종료를 확인한다.

## 대화에서 나온 질문

**Q. 지금 얘기하는 게 container와 VM의 차이인가?**
A. 뿌리는 그 차이다. 핵심은 kernel을 공유하느냐이고, gVisor와 microVM은 container의 편리함을 유지하면서 격리를 높이려는 기술이다.

**Q. Sandbox로 띄우면 container가 아닌가?**
A. Container 맞다. 같은 image를 쓰고, 실행할 때 미니 VM이나 가짜 kernel로 한 번 감쌀 뿐이다.

## 다음에 공부할 것
- [ ] EKS에서 microVM으로 Pod 띄우기: [Nitro Sandboxes 노트](#/note/AWS-eks-nitro-sandboxes)
- [ ] seccomp profile과 Pod Security Standards
- [ ] namespace와 cgroup을 `unshare`로 직접 만들어 보기
