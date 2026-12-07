---
title: CKA 01 · 시험 개요와 실습형 시험 푸는 전략
date: 2026-12-07
category: CKA
tags: [CKA, 자격증, 시험전략, kubectl]
summary: Certified Kubernetes Administrator의 시험 구조, 5개 도메인 비중, 실습형 시험에서 시간을 버는 kubectl 습관과 4주 학습 플랜
---

## TL;DR

- **120분 / 실습 과제 15~20개 / 합격 66%**. 객관식이 아니라 원격 데스크톱의 터미널에서 실제 클러스터를 고치는 **실습형(performance-based)** 시험이다.
- AWS 자격증과 별개로 **CNCF·Linux Foundation**이 주관한다. 시험 등록 시 **재응시 1회**와 **killer.sh 시뮬레이터 2회**가 포함된다.
- 비중이 가장 큰 건 **Troubleshooting 30%**. 노드 NotReady, 컨트롤 플레인 static Pod 고장, Service 엔드포인트 없음 같은 장애를 빠르게 찾는 게 합격을 가른다.

> ⚠️ 확인 필요: 시험 Kubernetes 버전은 현재 v1.35로 알려져 있고 커리큘럼은 주기적으로 바뀐다. 응시 전에 CNCF의 CKA 커리큘럼(GitHub `cncf/curriculum`)과 Linux Foundation 시험 안내를 반드시 확인한다.

## 시험 구조

| 항목 | 내용 |
| --- | --- |
| 형식 | 실습형. 원격 데스크톱(PSI Secure Browser) 안의 터미널에서 여러 클러스터를 다룬다 |
| 시간 | 120분 |
| 과제 수 | 15~20개 (과제마다 배점이 다르다) |
| 합격 | 66% |
| 참고 자료 | 시험 중 공식 문서(kubernetes.io/docs 등) 열람 가능 ⚠️ 허용 사이트 목록은 시험 안내에서 확인 |
| 유효 기간 | 2년 |
| 포함 혜택 | 재응시 1회, killer.sh 시뮬레이터 2회(각 36시간 접속) |

### 도메인별 비중

| 도메인 | 비중 | 핵심 |
| --- | --- | --- |
| 1. Cluster Architecture, Installation & Configuration | 25% | RBAC, kubeadm 설치·업그레이드, etcd 백업·복원, Helm·Kustomize, CRD·Operator, CNI·CSI·CRI |
| 2. Workloads & Scheduling | 15% | Deployment 롤아웃·롤백, ConfigMap·Secret, HPA, requests·limits, taint·affinity, native sidecar |
| 3. Services & Networking | 20% | Service 타입, CoreDNS, NetworkPolicy, Ingress, **Gateway API** |
| 4. Storage | 10% | StorageClass, 동적 프로비저닝, PV·PVC 바인딩, access mode, reclaim policy |
| 5. Troubleshooting | 30% | 노드·컨트롤 플레인·네트워크 장애, 로그·이벤트·메트릭으로 원인 찾기 |

## 실습형 시험에서 시간을 버는 습관

### 1. 과제 시작마다 컨텍스트부터 바꾼다

과제마다 대상 클러스터가 다르다. 지문 맨 위의 `kubectl config use-context ...`를 복사해 **먼저** 실행한다. 다른 클러스터에서 맞게 풀어도 0점이다.

### 2. YAML은 직접 쓰지 않고 뽑아낸다

```bash
alias k=kubectl
export do="--dry-run=client -o yaml"   # 예: k run web --image=nginx $do > web.yaml

k create deployment web --image=nginx:1.27 --replicas=3 $do > deploy.yaml
k expose deployment web --port=80 --target-port=8080 $do > svc.yaml
k create role pod-reader --verb=get,list,watch --resource=pods -n dev
k create cronjob backup --image=busybox:1.36 --schedule="0 2 * * *" $do -- /bin/sh -c 'echo ok'
```

생성 명령이 없는 리소스(PV, PVC, NetworkPolicy, HTTPRoute)는 공식 문서 예시를 복사해 고친다. 자주 쓰는 문서 페이지 위치를 미리 익혀 둔다.

### 3. 필드가 기억나지 않으면 explain

```bash
k explain pod.spec.containers.startupProbe
k explain networkpolicy.spec.ingress.from --recursive
```

### 4. 노드 작업 뒤에는 반드시 원래 셸로 돌아온다

`ssh node01`로 들어가 kubelet을 고쳤다면 `exit`로 나와서 다음 과제를 한다. 노드 안에서 다음 과제를 하면 kubectl 설정이 없어 헤맨다.

### 5. 어려운 과제는 넘긴다

과제마다 배점이 표시된다. 7분 넘게 막히면 Flag하고 다음으로 간다. 66%만 넘기면 된다.

## 4주 학습 플랜 (실무에서 kubectl을 써 본 DevOps 엔지니어 기준)

| 주차 | 할 일 |
| --- | --- |
| 1 | 도메인 1: kubeadm으로 클러스터 직접 설치(VM 2~3대), etcd 백업·복원, 업그레이드 1회. CKA LAB 도메인 1 |
| 2 | 도메인 2·4: 스케줄링·스토리지 YAML 손으로 만들기. CKA LAB 도메인 2·4 |
| 3 | 도메인 3·5: NetworkPolicy, Gateway API 실습, 일부러 고장 낸 클러스터 고치기. CKA LAB 도메인 3·5 |
| 4 | killer.sh 1회차 → 오답 복습 → 2회차. CKA LAB 모의고사 80% 이상 확인 후 응시 |

## 공부할 공식 자료

- CNCF CKA 커리큘럼 (도메인·비중의 기준 문서)
- kubernetes.io/docs의 Tasks 섹션 (시험 중에도 열람 가능한 문서라 위치를 외워 둘 것)
- killer.sh CKA 시뮬레이터 (실제 시험보다 어렵게 나온다)
- 함께 보면 좋은 노트: [CKA 02 · 클러스터 아키텍처](#/note/CKA-02-cluster-architecture), [CKA 06 · 트러블슈팅](#/note/CKA-06-troubleshooting)
