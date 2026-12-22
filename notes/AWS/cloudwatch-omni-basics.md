---
title: CloudWatch Omni 기초 — 서비스 중심으로 보는 차세대 CloudWatch
date: 2026-12-22
category: AWS
tags: [CloudWatch Omni, Observability, OpenTelemetry, SLO, EKS]
summary: 기존 CloudWatch 데이터 위에서 서비스 지도, 자연어 분석, AI 에이전트 관측을 제공하는 CloudWatch Omni의 구조와 EKS 적용 순서, Space 설계, 권한, SLO 알림, 비용 관리를 정리한다.
---

## TL;DR
- **CloudWatch Omni**는 애플리케이션과 AI 에이전트의 메트릭, 로그, 트레이스를 한곳에서 분석하는 차세대 CloudWatch 경험이다. 2026년 9월에 GA됐고, 콘솔 밖의 **독립 웹 앱과 IDE 확장**으로 제공된다.
- 잘 쓰는 법은 **Space는 적게, 데이터 이름은 표준화, 알림은 SLO 중심**이다.
- **서울 리전은 지원이 확인되지 않았다.** 지금은 OpenTelemetry 계측과 `service.name` 표준화부터 해 둔다.

## 기존 CloudWatch와 차이

| | 기존 CloudWatch | CloudWatch Omni |
|---|---|---|
| 접근 | AWS 콘솔 | 독립 웹 앱, IDE 확장(VS Code, Cursor, Kiro) |
| 로그인 | 주로 IAM | IAM Identity Center SSO |
| 시작점 | 메트릭, Log group 같은 리소스 | 서비스와 의존 관계 |
| 질의 | 쿼리를 직접 작성 | 자연어로 물으면 SQL이나 PromQL 생성 |

별도 저장소를 새로 만드는 제품이 아니라 기존 CloudWatch 데이터 위의 분석 계층에 가깝다. 이미 보내던 텔레메트리도 볼 수 있다.

## 핵심 기능
- **서비스 자동 발견**: 의존성과 RED 메트릭(요청률, 에러, 지연 시간)
- **자연어 분석**: "지난 1시간 my-api 에러가 왜 늘었어?"
- **AI 에이전트 관측**: 동작 추적, evaluator로 응답 품질 채점
- **알림**: SNS, Slack
- **Observations(Preview)**: 이상 징후 선제 탐지

## 구조

```text
EKS / EC2 / AI 에이전트
   │  OpenTelemetry (OTLP)
   ▼
CloudWatch (메트릭·로그·트레이스 저장)
   ▼
Omni space (리전 단위) ── SSO ──▶ 웹 앱
   └─ 원인 조사 ──▶ AWS Ops Agent
```

- **Omni space**의 데이터는 선택한 리전에만 저장된다. AI 추론 요청은 같은 지리적 권역의 다른 리전으로 갈 수 있다.
- **Omni는 사람이 데이터를 보고 질문하는 화면**, [Ops Agent](#/note/AWS-aws-ops-agent-basics)는 **원인을 조사하는 에이전트**다.

## 실습 / 예시

### EKS 적용 순서
1. CloudWatch 콘솔에서 Omni space를 만들고 IAM Identity Center를 연결한다.
2. CloudWatch Observability add-on을 OTLP를 켠 상태로 설치한다.
3. Pod Identity로 `cloudwatch-agent` ServiceAccount에 역할을 연결한다. 2~3번은 Omni가 만들어 주는 스크립트로 할 수 있다.
4. 앱을 ADOT(AWS의 OpenTelemetry 배포판)로 계측한다.
5. 서비스마다 `service.name`을 지정한다.

```yaml
env:
  - name: OTEL_SERVICE_NAME
    value: my-api            # 환경 이름은 넣지 않는다
  - name: OTEL_RESOURCE_ATTRIBUTES
    value: deployment.environment.name=prod,service.version=1.4.2
```

Omni는 `service.name`으로 서비스를 구분한다. `my-api`, `myapi-prod`처럼 섞이면 서비스 지도도 갈라지므로 Helm 공통 템플릿에 넣는다.

## Space 설계
- **나눌 때**: prod와 non-prod, 사업부, 규제나 데이터 보관 위치가 다를 때
- **나누지 않을 때**: 같은 데이터를 팀별로 다르게 보여 줄 때. **data scope**로 제한한다.
- Omni는 Space를 넘나드는 질의를 못 한다. 멀티 계정은 Organizations의 **centralization rule**로 한 계정과 리전에 모은다.
- Space는 관리 계정이 아닌 **모니터링 전용 멤버 계정**에 만든다.
- centralization rule은 과거 데이터를 복제하지 않으므로 Space보다 **먼저** 켠다.

```text
prod 계정들     ─ centralization rule ─▶ 모니터링 계정(prod)     ─▶ Space: prod
non-prod 계정들 ─ centralization rule ─▶ 모니터링 계정(non-prod) ─▶ Space: non-prod
```

## 권한

| 대상 | 권한 |
|------|------|
| 대부분의 개발자, 타 팀 장애 대응자 | Viewer |
| 대시보드와 알림을 관리하는 on-call | Editor |
| 플랫폼 담당자 소수 | Space Admin |

- data scope가 없으면 Space의 **모든 텔레메트리**가 보인다. AI 에이전트의 프롬프트와 응답도 포함된다.
- Viewer는 Ops Agent 조사를 시작할 수 없다.
- Ops Agent는 자체 IAM Role로 데이터를 읽으므로, 조사 내용을 통해 **data scope 밖의 정보가 보일 수 있다.** 모든 멤버가 봐도 되는 데이터일 때만 연결한다.

## SLO 알림
CPU 80% 같은 원인 지표보다 사용자 영향에 건다. burn rate 알림은 긴 구간과 짧은 구간이 **모두** 임계치를 넘을 때 울린다.

| 구간 조합 | 대응 예시 |
|----------|----------|
| 1시간 + 5분 | 즉시 호출 |
| 6시간 + 30분 | 호출 또는 긴급 Slack |
| 3일 + 6시간 | 티켓 |

## 비용 (버지니아 기준)

| 항목 | 요금 |
|------|------|
| 앱 로그, OTel 메트릭 수집 | $0.50/GB |
| Span 수집 | $0.35~0.15/GB (사용량 구간별) |
| Standard 저장 | $0.03/GB-월 |
| 로그·트레이스 쿼리 | 월 수집량의 5배까지 포함, 초과분 $0.005/GB |
| Omni UI 쿼리, 대시보드, Omni 알림 | 포함 |

앱 로그 월 1,000GB면 수집만 약 **$500**이다. 호스트나 사용자 수가 아니라 **데이터양**이 비용을 좌우한다.

## 실무 포인트
- prod에서 DEBUG와 health check 로그를 빼고, 에러와 느린 요청 위주로 트레이스를 남긴다.
- 메트릭 attribute에 `user_id`, `request_id`를 넣지 않는다.
- 토큰과 개인정보는 Collector에서 제거한다.
- notification rule이 없는 알림은 상태만 바뀌고 **발송되지 않는다.** 만든 뒤 테스트한다.
- 자연어 질문은 시작점으로만 쓰고, 생성된 쿼리의 시간 범위와 필터를 확인한다.
- 핵심 서비스 1~2개로 시작해 non-prod에서 수집량을 측정한 뒤 넓힌다.

> ⚠️ 확인 필요: AWS 문서를 직접 열지 못하고 검색 결과로 확인했다. 확인한 지원 리전 발표에는 도쿄가 있고 서울은 없었다. 서울 지원 여부와 요금은 공식 문서에서 최종 확인한다.

## 대화에서 나온 질문

**Q. CloudWatch Omni가 뭐야?**
A. 기존 CloudWatch 데이터를 서비스 중심으로 보고 자연어로 질문할 수 있는 새 분석 화면이다. 데이터를 쌓는 곳은 그대로 CloudWatch다.

**Q. 워크로드가 서울에만 있으면?**
A. 지원이 확인될 때까지 미룬다. 도쿄로 복제하는 방법은 비용과 데이터 국외 이전 문제를 먼저 검토한다. OpenTelemetry 계측과 SLO 정의는 Omni 없이도 쓸 수 있으니 먼저 해 둔다.

## 다음에 공부할 것
- [ ] 서울 리전 지원 여부 확인
- [ ] ADOT 계측과 트레이스 샘플링 전략
- [ ] 핵심 API의 가용성, 지연 시간 SLO 정의
