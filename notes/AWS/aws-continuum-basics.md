---
title: AWS Continuum — 취약점을 찾고, 검증하고, 고치는 보안 서비스
date: 2026-12-22
category: AWS
tags: [Continuum, 보안, 취약점, Penetration Testing]
summary: AI가 보안 위험을 발견부터 수정까지 이어주는 AWS Continuum의 구성, GA와 Preview 구분, Learn·Enforce 모드와 비용 정리
---

## TL;DR
- 보안 위험을 **발견 → 우선순위 → 악용 가능성 검증 → 수정**까지 이어주는 AWS 보안 서비스 묶음이다.
- 2026년 12월 기준 GA는 **Code vulnerabilities**와 **Penetration testing** 두 가지다. 나머지는 Preview다.
- 수정은 사람이 승인하는 **Learn** 모드로 시작하고, 믿을 만해지면 **Enforce**로 바꾼다.

> ⚠️ 확인 필요: AWS 발표의 검색 요약을 바탕으로 정리했다. 리전과 가격은 공식 페이지에서 확인한다.

## 왜 나왔나

```text
기존 scanner:  발견 ─▶ (사람이 분류 ─▶ 확인 ─▶ 수정)
Continuum:    발견 ─▶ 우선순위 ─▶ 악용 가능성 검증 ─▶ 수정안
```

AWS 환경의 연결 관계를 **context graph**로 만들어 판단에 쓴다. 같은 취약점이라도 인터넷에 노출된 서비스와 내부 배치 작업은 급한 정도가 다르다.

## 구성과 출시 상태

| 기능 | 하는 일 | 상태 |
|---|---|---|
| Code vulnerabilities | **소스 코드**의 취약점 발견, 검증, 수정안 | GA (2026-10-22) |
| Penetration testing | **실행 중인 앱**을 공격해 보며 확인. 옛 이름은 AWS Security Agent | On-demand GA (2026-03-31), continuous·threat modeling GA (2026-12-01) |
| Software supply chain | 악성 package와 MCP server를 설치 전에 차단 | Preview |
| Threats | 공격 조사와 대응(자격 증명·EC2 격리) | Gated Preview |
| Agents | AWS, Azure, Google Cloud의 AI agent 찾기 | Gated Preview |
| Web app | 결과를 Security Hub와 함께 한 화면에서 보기 | Gated Preview |

### 출시 단계 용어

| 단계 | 누가 쓰나 | Production |
|---|---|---|
| Gated Preview | 신청해서 승인받은 고객 | 비권장 |
| Preview | 누구나 | 비권장 |
| **GA** (General Availability) | 누구나 | 가능 |

GA라도 모든 리전에서 되는 것은 아니다.

## 기존 서비스와의 관계
- **GuardDuty:** 위협을 탐지한다.
- **Security Hub:** 보안 결과를 모아 보여준다.
- **Continuum:** 이들과 함께 동작하며 검증과 조치까지 이어간다.
- **Nitro Sandboxes:** 역할이 다르다. 뚫려도 번지지 않게 가두는 벽이다. [노트 보기](#/note/AWS-eks-nitro-sandboxes)

## 비용
- Code vulnerabilities: 코드 100만 줄당 월 $200부터 + inference unit당 $10

> ⚠️ 확인 필요: Penetration testing은 작업 시간당 $50로 알려져 있으나 비공식 출처다. 서울 리전 지원 여부도 확인하지 못했다.

## 실무 포인트
- 첫 시도는 **staging에 on-demand penetration testing 한 번**이 부담이 적다. 실제로 공격하는 도구이므로 대상 도메인을 좁게 지정한다.
- Code vulnerabilities는 저장소 하나만 Learn 모드로 연결해 정확도와 비용을 몇 주 지켜본다.
- Enforce로 바꿔도 PR 리뷰와 CI 테스트는 그대로 거치게 한다.
- 코드가 해외 리전에서 처리될 수 있으니 데이터 규정을 먼저 확인한다.

## 대화에서 나온 질문

**Q. GA 단계인 것은 무엇인가?**
A. Code vulnerabilities와 Penetration testing 두 가지다.

**Q. GA는 무엇의 약자인가?**
A. General Availability, 정식 출시다. 누구나 신청 없이 production에서 쓸 수 있는 단계다.

## 다음에 공부할 것
- [ ] Learn 모드에서 수정안이 PR로 오는 흐름
- [ ] GuardDuty, Security Hub, Inspector와 역할 비교

## 참고
- [Introducing AWS Continuum](https://aws.amazon.com/about-aws/whats-new/2026/06/aws-continuum/)
- [Code vulnerabilities GA](https://aws.amazon.com/about-aws/whats-new/2026/10/aws-continuum-for-code-vulnerabilities-is-now-generally-available/)
- [Penetration testing GA](https://aws.amazon.com/about-aws/whats-new/2026/12/continuum-continuous-pentest-ga/)
