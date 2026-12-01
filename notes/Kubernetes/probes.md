---
title: Liveness · Readiness · Startup Probe 제대로 쓰기
date: 2026-11-26
category: Kubernetes
tags: [Pod, Probe, 헬스체크]
summary: 세 가지 Probe의 역할 차이와, 잘못 설정했을 때 생기는 재시작 폭풍을 피하는 법
---

## 세 가지 Probe

| Probe | 실패하면 | 용도 |
| --- | --- | --- |
| **startupProbe** | 컨테이너 재시작 | 느리게 뜨는 앱이 다 뜰 때까지 다른 probe를 보류 |
| **livenessProbe** | 컨테이너 재시작 | 데드락 등 "살아있지만 죽은" 상태 복구 |
| **readinessProbe** | Service 엔드포인트에서 제외 | 트래픽 받을 준비가 됐는지 |

## 예시

```yaml
containers:
  - name: api
    image: my-api:1.4.2
    startupProbe:
      httpGet: { path: /healthz, port: 8080 }
      failureThreshold: 30
      periodSeconds: 5        # 최대 150초까지 기동 대기
    livenessProbe:
      httpGet: { path: /healthz, port: 8080 }
      periodSeconds: 10
    readinessProbe:
      httpGet: { path: /ready, port: 8080 }
      periodSeconds: 5
```

## 흔한 실수

- **liveness에 DB 연결 체크를 넣는다** → DB가 잠깐 느려지면 모든 파드가 동시에 재시작 💥
  - 외부 의존성은 **readiness**에서만 보자
- liveness와 readiness를 같은 엔드포인트·같은 주기로 둔다 → 역할 구분이 사라짐
- `initialDelaySeconds`만 길게 잡는다 → startupProbe가 더 정확한 해법

> liveness는 "재시작하면 나아지는 문제"만 감지해야 한다.
