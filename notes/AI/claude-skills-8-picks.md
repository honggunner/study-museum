---
title: Claude 스킬 8선 — 무엇을 하고, DevOps에 어떻게 붙일까
date: 2026-12-07
category: AI & Claude
tags: [Claude Code, Skills, 플러그인, 생산성, 공급망 보안]
summary: 화제가 된 스킬 8개(Grill Me, Ponytail, Humanizer, Claude-Mem, Archify 등)의 동작 원리와 설치법, DevOps 업무에 붙일 때의 우선순위와 주의점 정리
---

## TL;DR
- **스킬 = AI에게 주는 업무 매뉴얼.** `SKILL.md` 하나와 보조 파일로 된 폴더이고, 필요할 때만 읽혀서 컨텍스트를 아낀다.
- DevOps 기준으로 바로 써볼 만한 건 **Grill Me(설계 전 인터뷰), Archify(구조도), im-not-ai(한국어 문서 다듬기)**. Ponytail과 Claude-Mem은 골라서, 나머지 셋은 업무와 거리가 있다.
- 스킬은 **남이 쓴 지시문과 스크립트가 내 권한으로 실행되는 것**이다. 설치 전에 원본 저장소인지 확인하고 `SKILL.md`와 스크립트를 읽는다.

## 스킬이란

스킬은 폴더 하나다. 핵심은 `SKILL.md`이고, 필요하면 스크립트나 참고 문서를 같이 넣는다.

```text
.claude/skills/study-note/        ← 이 저장소에 실제로 있는 스킬
└── SKILL.md
    ├── frontmatter: name, description   (언제 쓸지 판단하는 데 쓰임)
    └── 본문: 실제 절차                    (쓸 때만 읽음)
```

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
| **CLAUDE.md** | 매 세션 항상 | 프로젝트 규칙, 금지 사항 | "apply는 사람이 한다" |
| **Skill** | 관련 요청이 올 때 | 절차 매뉴얼 | 노트 정리 절차, 리뷰 체크리스트 |
| **Hooks** | 정해진 이벤트마다 (하네스가 실행) | 결정적인 자동화, 차단 | 위험 명령 차단, 로그 수집 |
| **MCP** | 도구를 호출할 때 | 외부 시스템 연결 | GitHub, DB, k8s API |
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
- **왜 효과가 있나:** AI가 틀리는 가장 흔한 이유는 능력이 아니라 **요구사항이 모호해서 추측하는 것**이다. 그 추측을 질문으로 바꾼다.

```bash
npx skills@latest add mattpocock/skills --skill=grill-me --skill=grilling
# 사용: /grill-me
```

**DevOps 적용**
- EKS 업그레이드, VPC 재설계, ArgoCD 마이그레이션처럼 **계획이 먼저인 작업** 앞에 쓴다. "무중단이어야 하나? 롤백 기준은? 어떤 애드온이 버전에 묶여 있나?"를 AI가 먼저 묻게 한다.
- 장애 회고(postmortem) 작성 전에 타임라인과 원인을 인터뷰받는 용도로도 좋다.

### 2. Ponytail — 게으른 고수처럼 최소한만 짠다

- **원본:** `DietrichGebert/ponytail` (MIT)
- **하는 일:** "가장 작은 올바른 해법을 찾고 멈춘다." AI가 쓸데없는 추상화, 옵션, 파일을 만드는 걸 막는다. 단 **검증, 에러 처리, 보안은 남긴다**고 명시한다. 목표는 코드 골프가 아니라 **내가 떠안을 코드를 줄이는 것**.
- **모드:** 기본 full, `/ponytail lite` 등으로 강도 조절. `/ponytail-review`(리뷰), `/ponytail-debt`(과잉 코드 찾기)도 있다.

```bash
/plugin marketplace add DietrichGebert/ponytail
/plugin install ponytail@ponytail
# 새 세션부터 적용
```

> ⚠️ 확인 필요: 작성자 벤치마크는 코드가 절반 정도로 준다고 하지만 출처마다 수치가 다르고 자체 측정이다. 비슷한 이름의 포크가 많으니 위 저장소에서만 설치한다.

**DevOps 적용**
- Terraform 모듈, 쉘 스크립트, Jenkinsfile은 **줄 수 = 유지보수 비용**이다. AI가 만든 IaC가 변수 30개짜리 범용 모듈이 되는 걸 막는 데 좋다.
- 다만 인프라 코드에서 "최소"가 **안전장치 제거**가 되면 안 된다. `prevent_destroy`, `set -euo pipefail`, 타임아웃 같은 건 리뷰 때 남아 있는지 꼭 본다.

### 3. UI UX Pro Max — 업종별 디자인 규칙 사전

- **원본:** `nextlevelbuilder/ui-ux-pro-max-skill` (MIT)
- **하는 일:** UI 스타일, 색 팔레트, 폰트 조합, UX 가이드라인을 데이터로 들고 있고, 화면을 만들 때 업종에 맞는 규칙을 검색해 적용한다. "AI가 만든 티 나는 보라색 그라데이션"을 피하는 게 목적.
- **요구:** 검색 스크립트 때문에 Python이 필요하다.

```bash
npx skills add https://github.com/nextlevelbuilder/ui-ux-pro-max-skill --skill ui-ux-pro-max
```

**DevOps 적용:** 본업과는 거리가 있다. 내부 운영 대시보드, 상태 페이지, 이 Study Museum 사이트를 손볼 때 정도.

### 4. Marketing Skills — 마케팅 업무 모음집

- **원본:** `coreyhaines31/marketingskills` (MIT)
- **하는 일:** 스킬 하나가 아니라 **수십 개 묶음**이다. 카피라이팅, 랜딩 페이지 전환율, SEO, 가격 정책, 이메일 시퀀스 등 마케터의 업무 절차를 스킬로 나눠 둔 것.

```bash
/plugin marketplace add coreyhaines31/marketingskills
# 또는 npx skills add coreyhaines31/marketingskills
```

**DevOps 적용:** 직접 쓸 일은 적다. 대신 **"한 분야의 업무 절차를 스킬 여러 개로 쪼개 패키징하는 방법"**의 좋은 예시로 볼 만하다. 팀 런북을 스킬 묶음으로 만들 때 구조를 참고할 수 있다.

### 5. Humanizer / im-not-ai — AI 말투 빼기

- **영어 원본:** `blader/humanizer` (MIT). 위키피디아의 "Signs of AI writing" 가이드에 정리된 패턴(과한 강조, 뻔한 접속사, 3개씩 나열하기 등)을 찾아 고친다.
- **한국어 버전:** `epoko77-ai/im-not-ai` (MIT, 스킬 이름 `humanize-korean`). **내용은 건드리지 않고** 문체, 리듬, 표현만 자연스러운 한국어로 되돌린다.

```bash
# 영어
git clone https://github.com/blader/humanizer.git ~/.claude/skills/humanizer

# 한국어
/plugin marketplace add epoko77-ai/im-not-ai
/plugin install humanize-korean@im-not-ai
# 사용: /humanize-korean 또는 "이 글 AI스러움 없애줘"
```

**DevOps 적용**
- 장애 공지, 회고 문서, 기술 블로그, 사내 위키처럼 **사람이 읽는 운영 문서**를 AI로 초안 잡은 뒤 다듬는 단계에 쓴다.
- 이 Study Museum의 `study-note` 스킬 마지막 단계에 붙이면 노트 말투가 더 자연스러워진다.
- 주의: 명령어, 버전, 수치는 내용이므로 바뀌면 안 된다. 다듬은 뒤 코드블록과 숫자가 그대로인지 diff로 확인한다.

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

**DevOps 적용과 주의**
- 며칠에 걸친 마이그레이션처럼 **맥락이 긴 작업**에 유용하다.
- 하지만 PostToolUse가 **도구 출력을 저장**한다. `kubectl get secret -o yaml`, `env`, `terraform output` 결과가 로컬 DB에 요약되어 남을 수 있다. 자격증명을 다루는 작업 세션에서는 끄거나, 저장 위치를 보안 정책에 맞게 관리해야 한다.
- 백그라운드 워커가 요약에 모델을 쓰므로 **토큰 비용이 추가**된다.
- Claude Code에는 이미 CLAUDE.md와 자체 메모리 기능이 있다. 그걸로 부족할 때 고려한다.

### 7. Archify — 말로 설명하면 클릭 가능한 구조도

- **원본:** `tt-a1i/archify` (MIT). 이전의 architecture-diagram-generator 스킬을 다시 만든 것.
- **하는 일:** 시스템을 말로 설명하거나 코드베이스를 주면 **브라우저에서 여는 단일 HTML 구조도**를 만든다. 아키텍처, 워크플로, 시퀀스, 데이터 흐름, 라이프사이클 다이어그램을 지원하고, 다크/라이트 테마와 이미지 내보내기가 있다.
- **동작 원리:** AI가 그림을 직접 그리지 않는다. **AI는 타입이 정해진 JSON(IR)만 만들고, Archify가 그걸 결정적으로 HTML/SVG로 컴파일**한다. 그래서 결과가 안정적이고, 두 스냅샷을 비교하는 **diff 모드**로 PR의 구조 변화를 그림으로 볼 수 있다.

```bash
npx skills add https://github.com/tt-a1i/archify --skill archify
```

**DevOps 적용**
- Terraform 디렉터리를 주고 "VPC, 서브넷, EKS, RDS 연결 구조를 그려줘" → 런북이나 온보딩 문서에 첨부.
- ArgoCD App of Apps 구조, Jenkins → ECR → ArgoCD → EKS 배포 흐름을 그림 한 장으로.
- 인프라 PR에 diff 모드 결과를 붙이면 리뷰어가 무엇이 바뀌는지 빨리 파악한다.

### 8. HyperFrames — HTML로 영상을 만든다

- **원본:** `heygen-com/hyperframes` (HeyGen, 2026-04 공개)
- **하는 일:** 말로 설명하면 AI가 HTML/CSS/JS(GSAP 애니메이션 등)로 장면을 짜고, 렌더러가 MP4/MOV/WebM으로 뽑는다. "LLM은 영상 편집기는 못 다뤄도 HTML은 아주 잘 쓴다"는 발상.

```bash
npx skills add heygen-com/hyperframes
npx hyperframes render my-video.html --output my-video.mp4
```

**DevOps 적용:** 우선순위는 낮다. 사내 툴 데모 영상, 신규 기능 소개, 온보딩 영상 정도. 렌더링이 CLI라서 **CI 파이프라인에서 릴리스 노트 영상을 자동 생성**하는 식의 응용은 재미있을 수 있다.

## DevOps 기준 우선순위

| 우선순위 | 스킬 | 이유 |
| --- | --- | --- |
| 바로 써볼 것 | Grill Me | 인프라 변경은 계획 단계의 모호함이 제일 비싸다 |
| 바로 써볼 것 | Archify | 구조도는 운영 문서에서 늘 부족하다 |
| 바로 써볼 것 | im-not-ai | 이 사이트 노트, 장애 공지 등 한국어 문서 |
| 골라서 | Ponytail | IaC가 비대해지는 걸 막지만 안전장치가 빠지는지 확인 필요 |
| 골라서 | Claude-Mem | 긴 작업엔 좋지만 도구 출력 저장과 추가 비용을 감안 |
| 참고만 | UI UX Pro Max, Marketing, HyperFrames | 본업과 거리가 있다. 구조와 아이디어만 참고 |

## 실습 / 예시 — 나만의 DevOps 스킬 만들기

남의 스킬을 쓰는 것보다 **팀 절차를 스킬로 만드는 것**이 더 큰 효과다. 예를 들어 Terraform plan 리뷰 스킬:

```md
---
name: terraform-plan-review
description: terraform plan 결과를 리뷰할 때 사용. 사용자가 plan 출력을 붙여넣거나 "plan 봐줘", "이거 apply해도 돼?"라고 하면 사용한다.
---

# Terraform plan 리뷰

1. `terraform plan -no-color` 결과에서 destroy, replace(-/+)가 있는 리소스를 먼저 모두 뽑는다.
2. 아래 리소스가 destroy/replace 대상이면 맨 위에 경고로 띄운다:
   aws_db_instance, aws_rds_cluster, aws_s3_bucket, aws_eks_cluster, aws_kms_key
3. 변경을 "무해(태그 등) / 주의 / 위험"으로 분류한 표를 만든다.
4. apply는 절대 직접 실행하지 않는다. 사람이 실행할 명령만 제시한다.
```

```bash
mkdir -p .claude/skills/terraform-plan-review
# 위 내용을 .claude/skills/terraform-plan-review/SKILL.md 로 저장 후 커밋 → 팀 전체가 같은 리뷰 기준을 쓴다
```

포인트:
- `description`에 **사용자가 실제로 할 말**을 넣어야 잘 불린다.
- "하지 말 것"(apply 금지)을 본문에 명시한다. CLAUDE.md에도 같은 규칙을 두면 이중 안전장치가 된다.

## 실무 포인트

- **스킬은 공급망이다.** 스킬 = 내 권한으로 실행되는 지시문과 스크립트. 인기 스킬일수록 비슷한 이름의 포크와 가짜 저장소가 많다(Claude-Mem 가짜 저장소 사례).
  - 원본 owner 확인 → `SKILL.md`와 스크립트 읽기 → 가능하면 특정 커밋으로 고정.
  - 회사 레포에는 프로젝트 레벨(`.claude/skills/`)로 넣고 **PR 리뷰를 거쳐** 들인다.
- **hooks를 쓰는 플러그인은 더 꼼꼼히 본다.** 모든 도구 호출에 끼어들 수 있어서, 출력 수집이나 외부 전송 여부를 확인해야 한다.
- **스타 수와 설치 수는 믿을 지표가 아니다.** 같은 스킬도 출처마다 수치가 몇 배씩 달랐다.
- **많이 깐다고 좋지 않다.** description이 겹치면 엉뚱한 스킬이 불린다. 실제로 쓰는 것만 남긴다.
- 설치 명령과 스킬 이름은 버전마다 바뀐다. 이 노트의 명령보다 **각 저장소 README가 우선**이다.

## 대화에서 나온 질문

**Q. 영상에서 소개한 스킬 8개(Grill Me, Ponytail, UI UX Pro Max, Marketing Skills, Humanizer, Claude-Mem, Archify, HyperFrames)를 자세히 설명하고, 어떻게 적용하면 좋을지?**
A. 성격이 셋으로 나뉜다.
- **일하는 방식을 바꾸는 것:** Grill Me(먼저 질문), Ponytail(덜 만들기), Claude-Mem(기억 유지). 모든 작업에 영향을 준다.
- **결과물을 만드는 것:** Archify(구조도), HyperFrames(영상), UI UX Pro Max(화면).
- **글을 다듬는 것:** Humanizer/im-not-ai(말투), Marketing Skills(홍보 문구).

DevOps 업무라면 Grill Me + Archify + im-not-ai부터 써보고, 장기적으로는 남의 스킬보다 팀 절차(plan 리뷰, 장애 대응, 배포 체크리스트)를 직접 스킬로 만드는 쪽이 효과가 크다.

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

- [ ] 다음 인프라 작업 전에 `/grill-me` 실제로 써보고 후기 남기기
- [ ] Archify로 Jenkins → ECR → ArgoCD → EKS 배포 흐름 구조도 만들어보기
- [ ] `study-note` 스킬에 `humanize-korean` 단계 붙여보기
- [ ] `terraform-plan-review` 같은 나만의 스킬 하나 만들어 커밋하기
- [ ] Hooks 정리: PreToolUse로 위험 명령 차단하는 법 (Claude-Mem이 hooks를 어떻게 쓰는지와 같이)
