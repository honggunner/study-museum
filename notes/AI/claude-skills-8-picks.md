---
title: Claude 스킬 8선 — 무엇을 하고, 어떻게 써먹을까
date: 2026-12-07
category: AI & Claude
tags: [Claude Code, Skills, 플러그인, 생산성, AI 활용법]
summary: 화제가 된 스킬 8개(Grill Me, Ponytail, Humanizer, Claude-Mem, Archify 등)의 동작 원리와 설치법, 어떤 상황에 쓰면 좋은지와 쓸 때 주의할 점 정리
---

## TL;DR
- **스킬 = AI에게 주는 업무 매뉴얼.** `SKILL.md` 하나와 보조 파일로 된 폴더이고, 필요할 때만 읽혀서 컨텍스트를 아낀다.
- 8개는 성격이 셋으로 나뉜다. **일하는 방식을 바꾸는 것**(Grill Me, Ponytail, Claude-Mem), **결과물을 만드는 것**(Archify, HyperFrames, UI UX Pro Max), **글을 다듬는 것**(Humanizer, Marketing Skills).
- 스킬은 **남이 쓴 지시문과 스크립트가 내 권한으로 실행되는 것**이다. 설치 전에 원본 저장소인지 확인하고 `SKILL.md`와 스크립트를 읽는다.

## 스킬이란

스킬은 폴더 하나다. 핵심은 `SKILL.md`이고, 필요하면 스크립트나 참고 문서를 같이 넣는다.

```text
.claude/skills/study-note/        ← 이 저장소에 실제로 있는 스킬
└── SKILL.md
    ├── frontmatter: name, description   (언제 쓸지 판단하는 데 쓰임)
    └── 본문: 실제 절차                    (쓸 때만 읽음)
```

프롬프트를 매번 길게 쓰는 대신, **잘 되던 방식을 파일로 굳혀두고 재사용**하는 것이 스킬의 본질이다. "이렇게 시키니까 잘 되더라"를 한 번 정리해두면 다음부터는 한 마디로 같은 품질이 나온다.

### Progressive disclosure — 필요한 만큼만 읽는다

| 단계 | 무엇이 | 언제 컨텍스트에 들어오나 |
| --- | --- | --- |
| 1 | frontmatter의 `name`, `description` | 세션 시작 시 항상 (스킬당 수십~100 토큰 정도) |
| 2 | `SKILL.md` 본문 | 요청이 description과 맞아서 Claude가 스킬을 쓰기로 했을 때 |
| 3 | 보조 파일, 스크립트 | 본문 절차가 그 파일을 읽거나 실행할 때 |

그래서 스킬을 수십 개 깔아도 평소 비용은 description 몇 줄 수준이다. 반대로 **description을 대충 쓰면 스킬이 안 불린다.**

> ⚠️ 확인 필요: 스킬 전체가 시작 시점에 로드된다는 GitHub 이슈 보고도 있다. 버전이나 설치 방식에 따라 다를 수 있으니 `/context`로 직접 확인해 볼 것.

### 비슷한 것들과 비교

| | 언제 동작 | 성격 | 예 |
| --- | --- | --- | --- |
| **CLAUDE.md** | 매 세션 항상 | 프로젝트 규칙, 배경 정보 | "노트는 한국어로 쓴다" |
| **Skill** | 관련 요청이 올 때 | 절차 매뉴얼 | 노트 정리 절차, 리뷰 체크리스트 |
| **Hooks** | 정해진 이벤트마다 (하네스가 실행) | 결정적인 자동화, 차단 | 위험 명령 차단, 로그 수집 |
| **MCP** | 도구를 호출할 때 | 외부 시스템 연결 | GitHub, Google Drive, DB |
| **Plugin** | 설치하면 | 위 것들을 묶은 배포 단위 | 스킬 + 커맨드 + hooks 묶음 |

이번 8개 중 **Ponytail, Claude-Mem은 엄밀히는 플러그인**이다(Claude-Mem은 hooks가 핵심). "스킬"이라는 말이 넓게 쓰이고 있다.

### 설치 위치

| 위치 | 범위 |
| --- | --- |
| `~/.claude/skills/<이름>/` | 나 개인, 모든 프로젝트 |
| `<레포>/.claude/skills/<이름>/` | 그 프로젝트, 커밋하면 팀 공유 |
| `/plugin marketplace add <owner/repo>` → `/plugin install` | 플러그인으로 설치 |
| `npx skills add <owner/repo> --skill <이름>` | skills CLI로 설치 |

## 8가지 스킬

### 1. Grill Me — 작업 전에 AI가 나를 면접한다

- **원본:** `mattpocock/skills` (Matt Pocock)
- **하는 일:** 바로 만들기 시작하는 대신, 무엇을 만들지 합의될 때까지 AI가 질문한다. 합의 전에는 실행하지 않는다.
- **규칙:** 한 번에 질문 하나, 질문마다 추천 답을 같이 제시, AI가 직접 찾을 수 있는 정보는 묻지 않는다.
- **왜 효과가 있나:** AI 결과물이 기대와 다른 가장 흔한 이유는 능력이 아니라 **내 요청이 모호해서 AI가 추측하는 것**이다. 그 추측을 질문으로 바꾼다. 사실 내 머릿속도 정리가 안 된 경우가 많은데, 질문에 답하다 보면 내가 원하는 게 선명해진다.

```bash
npx skills@latest add mattpocock/skills --skill=grill-me --skill=grilling
# 사용: /grill-me
```

**이렇게 쓰면 좋다**
- 기능 개발, 설계, 마이그레이션처럼 **계획이 먼저인 작업** 앞에.
- 코딩이 아니어도 된다. 작성자도 코딩 밖에서 쓴다고 한다. 발표 준비, 글 구성, 여행 계획, 이직 고민처럼 **생각 정리가 필요한 모든 일**에 쓸 수 있다.
- 스킬 없이도 흉내 낼 수 있다: "바로 답하지 말고, 내 의도를 파악할 때까지 질문을 하나씩 해줘. 질문마다 네 추천 답도 같이 줘."

### 2. Ponytail — 게으른 고수처럼 최소한만 짠다

- **원본:** `DietrichGebert/ponytail` (MIT)
- **하는 일:** "가장 작은 올바른 해법을 찾고 멈춘다." AI가 쓸데없는 추상화, 옵션, 파일을 만드는 걸 막는다. 단 **검증, 에러 처리, 보안, 접근성은 남긴다**고 명시한다. 목표는 코드 골프가 아니라 **내가 떠안을 코드를 줄이는 것**.
- **모드:** 기본 full, `/ponytail lite` 등으로 강도 조절. `/ponytail-review`(리뷰), `/ponytail-debt`(과잉 코드 찾기)도 있다.

```bash
/plugin marketplace add DietrichGebert/ponytail
/plugin install ponytail@ponytail
# 새 세션부터 적용
```

> ⚠️ 확인 필요: 작성자 벤치마크는 코드가 절반 정도로 준다고 하지만 출처마다 수치가 다르고 자체 측정이다. 비슷한 이름의 포크가 많으니 위 저장소에서만 설치한다.

**이렇게 쓰면 좋다**
- AI가 "혹시 몰라서" 붙이는 설정값, 래퍼 함수, 미래를 위한 확장 포인트가 거슬릴 때.
- 이미 AI로 만든 코드가 있다면 `/ponytail-debt`로 걷어낼 부분부터 찾아본다.
- 주의: "최소"가 **필요한 안전장치 제거**가 되면 안 된다. 리뷰할 때 예외 처리와 검증이 남아 있는지 본다.

### 3. UI UX Pro Max — 업종별 디자인 규칙 사전

- **원본:** `nextlevelbuilder/ui-ux-pro-max-skill` (MIT)
- **하는 일:** UI 스타일, 색 팔레트, 폰트 조합, UX 가이드라인을 데이터로 들고 있고, 화면을 만들 때 업종에 맞는 규칙을 검색해 적용한다. 흔히 말하는 **"AI가 만든 티 나는 디자인"**(보라색 그라데이션, 어디서 본 듯한 카드 레이아웃)을 피하는 게 목적.
- **요구:** 검색 스크립트 때문에 Python이 필요하다.

```bash
npx skills add https://github.com/nextlevelbuilder/ui-ux-pro-max-skill --skill ui-ux-pro-max
```

**이렇게 쓰면 좋다**
- 랜딩 페이지, 포트폴리오, 대시보드, 이 Study Museum 같은 개인 사이트를 만들 때.
- 핵심 아이디어는 다른 데도 통한다: **AI에게 "예쁘게"라고 하지 말고 구체적인 규칙(업종, 색, 폰트, 여백)을 주면** 결과가 확 달라진다.

### 4. Marketing Skills — 마케팅 업무 모음집

- **원본:** `coreyhaines31/marketingskills` (MIT)
- **하는 일:** 스킬 하나가 아니라 **수십 개 묶음**이다. 카피라이팅, 랜딩 페이지 전환율, SEO, 가격 정책, 이메일 시퀀스 등 마케터의 업무 절차를 스킬로 나눠 둔 것.

```bash
/plugin marketplace add coreyhaines31/marketingskills
# 또는 npx skills add coreyhaines31/marketingskills
```

**이렇게 쓰면 좋다**
- 사이드 프로젝트 홍보 문구, 블로그 제목, 자기소개처럼 **사람을 설득해야 하는 글**.
- 직접 안 써도 **"한 분야의 업무를 스킬 여러 개로 쪼개 패키징하는 방법"**의 좋은 예시다. 내 업무 절차를 스킬로 만들 때 구조를 참고하자.

### 5. Humanizer / im-not-ai — AI 말투 빼기

- **영어 원본:** `blader/humanizer` (MIT). 위키피디아의 "Signs of AI writing" 가이드에 정리된 패턴(과한 강조, 뻔한 접속사, 무조건 3개씩 나열하기 등)을 찾아 고친다.
- **한국어 버전:** `epoko77-ai/im-not-ai` (MIT, 스킬 이름 `humanize-korean`). **내용은 건드리지 않고** 문체, 리듬, 표현만 자연스러운 한국어로 되돌린다.

```bash
# 영어
git clone https://github.com/blader/humanizer.git ~/.claude/skills/humanizer

# 한국어
/plugin marketplace add epoko77-ai/im-not-ai
/plugin install humanize-korean@im-not-ai
# 사용: /humanize-korean 또는 "이 글 AI스러움 없애줘"
```

**이렇게 쓰면 좋다**
- 블로그 글, 이메일, 자기소개서, 발표 대본처럼 **사람이 읽는 글**을 AI로 초안 잡은 뒤 마지막 단계에.
- 이 Study Museum의 `study-note` 스킬 마지막 단계에 붙이면 노트 말투가 더 자연스러워진다.
- 주의: 숫자, 고유명사, 코드는 내용이므로 바뀌면 안 된다. 다듬은 뒤 diff로 확인한다.
- 배울 점: 이 스킬의 패턴 목록 자체가 **"AI 글이 왜 어색한가"에 대한 좋은 교재**다. 읽어두면 프롬프트에 "이런 표현은 쓰지 마"를 미리 넣을 수 있다.

### 6. Claude-Mem — 지난 작업을 기억한다

- **원본:** `thedotmack/claude-mem`
- **하는 일:** 세션이 끝나도 무엇을 했는지 기억해서, 새 대화에서 이어서 작업할 수 있게 한다.
- **동작 원리** (hooks 기반이라 AI가 기억할지 말지 고르지 않아도 자동으로 돈다):

```text
SessionStart      → 지난 세션 요약과 관찰 목록(인덱스)을 컨텍스트에 주입
UserPromptSubmit  → 요청 기록
PostToolUse       → 도구 실행 결과를 백그라운드 워커로 전송 (non-blocking HTTP)
                    워커가 Claude Agent SDK로 "관찰(observation)"로 요약
Stop / SessionEnd → 세션 요약 저장 (요청 내용, 다음 할 일 등)

저장소: 로컬 SQLite (~/.claude-mem/) + Chroma 벡터 검색
검색: 먼저 ID·제목만 담긴 가벼운 인덱스 → 필요할 때만 상세 로드
```

```bash
/plugin marketplace add thedotmack/claude-mem
/plugin install claude-mem
# 재시작 필요. npm install -g claude-mem 은 라이브러리만 깔리고 hooks는 등록되지 않는다
```

> ⚠️ 주의: 같은 이름에 암호화폐 토큰 링크를 붙인 가짜 저장소가 검색에 나온다. 반드시 `thedotmack/claude-mem`에서 설치한다.

**이렇게 쓰면 좋다 / 주의할 점**
- 며칠에 걸친 프로젝트처럼 **맥락이 긴 작업**에서 "어디까지 했더라?"를 줄여준다.
- 도구 출력을 자동 저장하므로 API 키가 찍힌 출력, `.env` 내용 같은 **민감 정보가 로컬 DB에 남을 수 있다.**
- 백그라운드 워커가 요약에 모델을 쓰므로 **토큰 비용이 추가**된다.
- Claude Code에는 이미 CLAUDE.md와 자체 메모리 기능이 있다. 먼저 그걸 잘 쓰고, 부족할 때 고려한다.

### 7. Archify — 말로 설명하면 클릭 가능한 구조도

- **원본:** `tt-a1i/archify` (MIT). 이전의 architecture-diagram-generator 스킬을 다시 만든 것.
- **하는 일:** 시스템을 말로 설명하거나 코드베이스를 주면 **브라우저에서 여는 단일 HTML 구조도**를 만든다. 아키텍처, 워크플로, 시퀀스, 데이터 흐름, 라이프사이클 다이어그램을 지원하고, 다크/라이트 테마와 이미지 내보내기가 있다.
- **동작 원리:** AI가 그림을 직접 그리지 않는다. **AI는 타입이 정해진 JSON(IR)만 만들고, Archify가 그걸 결정적으로 HTML/SVG로 컴파일**한다. 그래서 결과가 안정적이고, 두 스냅샷을 비교하는 **diff 모드**로 변경 전후를 그림으로 볼 수 있다.

```bash
npx skills add https://github.com/tt-a1i/archify --skill archify
```

**이렇게 쓰면 좋다**
- 처음 보는 코드베이스 파악: "이 프로젝트 구조 그려줘" 한 마디로 전체 그림부터 본다.
- 업무 프로세스, 학습한 개념의 흐름도. 공부한 내용을 그림 한 장으로 정리할 때도 좋다.
- 배울 점: **"AI는 구조화된 데이터만 만들고, 그리는 건 결정적인 도구에 맡긴다"**는 설계. AI 결과물의 품질이 들쭉날쭉할 때 쓸 수 있는 일반적인 패턴이다.

### 8. HyperFrames — HTML로 영상을 만든다

- **원본:** `heygen-com/hyperframes` (HeyGen, 2026-04 공개)
- **하는 일:** 말로 설명하면 AI가 HTML/CSS/JS(GSAP 애니메이션 등)로 장면을 짜고, 렌더러가 MP4/MOV/WebM으로 뽑는다.
- **발상:** "LLM은 영상 편집기는 못 다뤄도 HTML은 아주 잘 쓴다." 학습 데이터에 HTML, CSS, 애니메이션 코드가 엄청 많기 때문.

```bash
npx skills add heygen-com/hyperframes
npx hyperframes render my-video.html --output my-video.mp4
```

**이렇게 쓰면 좋다**
- 제품 소개 영상, 인스타 릴스용 짧은 영상, 발표용 애니메이션.
- 배울 점: Archify와 같은 패턴이다. **AI가 잘하는 형식(HTML)으로 바꿔서 시키고, 나머지는 도구가 처리한다.** AI가 못하는 일을 만나면 "AI가 잘하는 형식으로 바꿀 수 없을까?"를 먼저 생각해 보자.

## 어떤 걸 먼저 써볼까

| 상황 | 추천 | 이유 |
| --- | --- | --- |
| AI 결과물이 자꾸 내 의도와 다르다 | Grill Me | 문제는 대부분 요청의 모호함이다 |
| AI로 쓴 글이 어색하다 | im-not-ai / Humanizer | 내용은 두고 말투만 고친다 |
| 구조를 한눈에 보고 싶다 | Archify | 설명 한 줄로 그림이 나온다 |
| AI가 만든 코드가 너무 장황하다 | Ponytail | 덜 만들게 강제한다 |
| 긴 작업에서 맥락이 끊긴다 | Claude-Mem | 단, 기본 메모리부터 먼저 써보고 |
| 화면, 홍보, 영상 작업 | UI UX Pro Max, Marketing, HyperFrames | 필요할 때 골라서 |

## 8개에서 공통으로 배울 점

스킬을 깔지 않아도 프롬프트에 바로 쓸 수 있는 원칙들:

1. **AI가 추측하게 두지 말고 묻게 하라** (Grill Me)
2. **"더 하지 마"도 지시다** — 범위를 줄이라고 명시하면 결과가 좋아진다 (Ponytail)
3. **"예쁘게, 자연스럽게" 대신 구체적인 규칙을 줘라** (UI UX Pro Max, Humanizer)
4. **AI가 잘하는 형식으로 바꿔서 시켜라** — JSON, HTML (Archify, HyperFrames)
5. **잘 된 방식은 파일로 남겨 재사용하라** — 그게 스킬이다

## 실습 / 예시 — 나만의 스킬 만들기

남의 스킬을 쓰는 것보다 **내가 반복하는 일을 스킬로 만드는 것**이 더 큰 효과다. 예를 들어 이번 노트를 만들 때 쓴 리서치 방식을 스킬로 굳히면:

```md
---
name: research-brief
description: 어떤 도구, 서비스, 개념을 조사해서 정리해 달라고 할 때 사용. "이거 조사해줘", "자세히 알아봐줘", "비교해줘"라고 하면 사용한다.
---

# 리서치 정리

1. 공식 저장소, 공식 문서를 먼저 찾는다. 블로그와 미러 사이트는 보조로만 쓴다.
2. 이름이 비슷한 포크, 가짜 저장소가 있는지 확인하고 원본을 명시한다.
3. 출처마다 숫자(스타 수, 성능 수치)가 다르면 숫자를 쓰지 않고 "출처마다 다름"이라고 쓴다.
4. 각 항목을 [무엇인가 / 어떻게 동작하나 / 설치·사용법 / 언제 쓰면 좋나 / 주의점]으로 정리한다.
5. 확실하지 않은 내용은 "확인 필요"로 표시한다. 지어내지 않는다.
6. 마지막에 상황별 추천 표와 출처 링크를 붙인다.
```

```bash
mkdir -p ~/.claude/skills/research-brief
# 위 내용을 ~/.claude/skills/research-brief/SKILL.md 로 저장 → 모든 프로젝트에서 사용
```

포인트:
- `description`에 **내가 실제로 할 말**을 넣어야 잘 불린다.
- 결과가 마음에 안 들 때마다 본문에 한 줄씩 추가하며 키운다. 스킬은 한 번에 완성하는 게 아니라 쓰면서 다듬는 것이다.

## 쓸 때 주의할 점

- **스킬은 공급망이다.** 스킬 = 내 권한으로 실행되는 지시문과 스크립트. 인기 스킬일수록 비슷한 이름의 포크와 가짜 저장소가 많다(Claude-Mem 가짜 저장소 사례).
  - 원본 owner 확인 → `SKILL.md`와 스크립트 읽기 → 가능하면 특정 커밋으로 고정.
  - 팀 레포에는 프로젝트 레벨(`.claude/skills/`)로 넣고 리뷰를 거쳐 들인다.
- **hooks를 쓰는 플러그인은 더 꼼꼼히 본다.** 모든 도구 호출에 끼어들 수 있어서, 출력 수집이나 외부 전송 여부를 확인해야 한다.
- **스타 수와 설치 수는 믿을 지표가 아니다.** 같은 스킬도 출처마다 수치가 몇 배씩 달랐다.
- **많이 깐다고 좋지 않다.** description이 겹치면 엉뚱한 스킬이 불린다. 실제로 쓰는 것만 남긴다.
- 설치 명령과 스킬 이름은 버전마다 바뀐다. 이 노트의 명령보다 **각 저장소 README가 우선**이다.

## 대화에서 나온 질문

**Q. 영상에서 소개한 스킬 8개를 자세히 설명하고, 어떻게 적용하면 좋을지?**
A. 성격이 셋으로 나뉜다.
- **일하는 방식을 바꾸는 것:** Grill Me(먼저 질문), Ponytail(덜 만들기), Claude-Mem(기억 유지). 모든 작업에 영향을 준다.
- **결과물을 만드는 것:** Archify(구조도), HyperFrames(영상), UI UX Pro Max(화면).
- **글을 다듬는 것:** Humanizer/im-not-ai(말투), Marketing Skills(홍보 문구).

가장 먼저 써볼 건 Grill Me와 im-not-ai. 그리고 길게 보면 남의 스킬을 모으는 것보다 **내가 반복하는 일을 직접 스킬로 만드는 것**이 AI를 잘 쓰는 지름길이다.

## 참고 링크

- [mattpocock/skills (Grill Me)](https://github.com/mattpocock/skills)
- [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail)
- [nextlevelbuilder/ui-ux-pro-max-skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill)
- [coreyhaines31/marketingskills](https://github.com/coreyhaines31/marketingskills)
- [blader/humanizer](https://github.com/blader/humanizer) · [epoko77-ai/im-not-ai](https://github.com/epoko77-ai/im-not-ai)
- [thedotmack/claude-mem](https://github.com/thedotmack/claude-mem)
- [tt-a1i/archify](https://github.com/tt-a1i/archify)
- [heygen-com/hyperframes](https://github.com/heygen-com/hyperframes)
- [Claude Code Skills 공식 문서](https://code.claude.com/docs/en/skills)

## 다음에 공부할 것

- [ ] `/grill-me` 실제로 써보고 후기 남기기 (코딩 말고 다른 일에도)
- [ ] `study-note` 스킬에 `humanize-korean` 단계 붙여보기
- [ ] `research-brief` 같은 나만의 스킬 하나 만들어서 써보기
- [ ] Archify로 이 Study Museum 사이트 구조 그려보기
- [ ] Hooks 정리: Claude-Mem처럼 hooks로 무엇을 자동화할 수 있는지
