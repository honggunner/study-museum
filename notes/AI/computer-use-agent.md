---
title: Computer use agent — 화면을 보고 마우스를 움직이는 AI
date: 2026-12-22
category: AI & Claude
tags: [Computer use, Agent, Claude, Prompt Injection]
summary: 스크린샷으로 화면을 보고 클릭·입력하는 agent의 동작 원리(agent loop), 언제 쓰면 좋은지, 잘 시키는 법과 보안 수칙 정리
---

## TL;DR
- 스크린샷으로 화면을 보고 마우스와 키보드로 컴퓨터를 조작하는 agent다. **API가 없는 프로그램도** 다룰 수 있다.
- 모델은 "여기를 클릭해줘"라고 **요청만** 한다. 실제 실행과 통제는 내가 만든 프로그램(harness)이 한다.
- 느리고 실수할 수 있으니 **API, MCP, CLI로 안 될 때 쓰는 마지막 수단**이다.

## 동작 원리: agent loop

```text
목표 전달 → 모델이 다음 동작 결정 → harness가 실행
              ↑                            ↓
              └──── 스크린샷 등 결과 반환 ────┘
         (더 요청할 동작이 없으면 종료)
```

## Claude API의 도구

2026년 12월 기준 버전은 `computer_toolset_20260801`이고 beta header가 필요 없다. 동작은 17개다.

| 분류 | 동작 |
|---|---|
| 보기 | `screenshot`, `zoom`, `cursor_position` |
| 클릭 | `left_click`, `right_click`, `middle_click`, `double_click`, `triple_click` |
| 이동·드래그 | `mouse_move`, `left_click_drag`, `left_mouse_down`, `left_mouse_up` |
| 키보드 | `type`, `key`, `hold_key` |
| 기타 | `scroll`, `wait` |

## 언제 쓰나

| 우선순위 | 방법 | 적합한 경우 |
|---|---|---|
| 1 | API, MCP, CLI | 공식 연동 수단이 있을 때 |
| 2 | 브라우저 전용 도구 | 웹사이트 안에서 끝나는 일 |
| 3 | Computer use | 데스크톱 앱, API 없는 시스템, 여러 앱을 오가는 일 |

피할 일은 결제나 삭제처럼 되돌리기 어려운 무인 작업, 빠른 반응이 필요한 일, 매번 똑같은 대량 작업이다.

## 잘 시키는 법
- **끝나는 조건을 적는다.** "정리해줘"보다 "6월 영수증 5개의 금액을 표에 입력하고 저장까지 확인해줘"가 낫다.
- **확인을 요구한다.** "각 단계 후 스크린샷으로 확인하고, 다르면 다시 시도해."
- **멈출 지점을 정한다.** "제출 버튼을 누르기 전에 멈추고 나에게 물어봐."

## 실습 / 예시

핵심 loop만 단순화한 코드다. `execute`는 직접 구현해야 한다.

```python
import anthropic

client = anthropic.Anthropic()
messages = [{"role": "user", "content": "설정에서 다크 모드를 켜줘"}]

for _ in range(30):  # 무한 반복 방지
    res = client.messages.create(
        model="claude-opus-5-6",
        max_tokens=16000,
        tools=[{"type": "computer_toolset_20260801"}],
        messages=messages,
    )
    messages.append({"role": "assistant", "content": res.content})
    if res.stop_reason != "tool_use":
        break  # 완료 외에 refusal, max_tokens일 수도 있다

    results, failed = [], False
    for call in (b for b in res.content if b.type == "tool_use"):
        if failed:
            content = "Not executed: an earlier computer action in this turn failed."
        else:
            content, failed = execute(call)  # 실제 클릭·입력·캡처
        results.append({
            "type": "tool_result",
            "tool_use_id": call.id,
            "toolset_name": "computer",
            "content": content,
            "is_error": failed,
        })
    messages.append({"role": "user", "content": results})
```

## 실무 포인트
- **Prompt injection이 가장 큰 위험이다.** 웹페이지나 메일에 숨은 문구를 명령으로 착각할 수 있다.
  - 전용 VM이나 container에서 최소 권한으로 실행한다.
  - 접속 도메인을 allowlist로 제한하고, 비밀번호 노출을 피한다.
  - 결제, 전송, 삭제, 약관 동의 전에는 사람이 승인한다.
- **순서대로 실행한다.** 한 응답에 여러 동작이 올 수 있다. 하나가 실패하면 나머지는 멈추되 결과는 모두 돌려준다.
- **좌표를 보정한다.** 스크린샷을 줄여 보냈다면 받은 좌표를 원래 비율로 되돌린다. Retina 화면에서 클릭이 어긋나는 흔한 원인이다.
- **비용:** 스크린샷 한 장이 대략 1,000~1,800 input token이고 대화에 계속 쌓인다.

## 다음에 공부할 것
- [ ] 격리된 container에서 직접 돌려보기
- [ ] 브라우저 전용 도구와 정확도·비용 비교
- [ ] Agent가 만든 코드를 가두는 [Nitro Sandboxes](#/note/AWS-eks-nitro-sandboxes)

## 참고
- [Computer use tool 공식 문서](https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool)
