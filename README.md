# 🏛 Study Museum

공부한 내용을 md 파일로 정리하면, 미술관처럼 전시해주는 개인 웹사이트.

## 사용법

```bash
npm run dev      # http://localhost:4000 에서 미리보기 (md 추가 후 새로고침만 하면 반영)
npm run build    # 배포 전 notes.json 생성
```

## 새 노트 추가

`notes/` 안에 `.md` 파일을 만들면 끝. 하위 폴더 이름이 곧 **전시관(카테고리)** 이 됩니다.

```md
---
title: 노트 제목            # 없으면 첫 번째 # 제목 또는 파일명
date: 2026-12-01           # 없으면 파일 수정일
category: JavaScript       # 없으면 폴더 이름
tags: [태그1, 태그2]
summary: 카드에 보일 한 줄 설명   # 없으면 본문 앞부분 자동 발췌
---

본문...
```

- 이미지는 md 파일 옆에 두고 `![](./image.png)` 처럼 상대경로로 넣으면 됩니다.
- 각 작품의 추상화 그림은 노트 이름으로 자동 생성됩니다 (노트마다 고유).

## 배포 (GitHub Pages 등)

`npm run build` 후 폴더 전체를 정적 호스팅에 올리면 됩니다. 빌드 과정이 필요 없는 순수 HTML/CSS/JS입니다.

## 📱 출퇴근길 학습 → 자동 기록

### 방법 A. Claude 앱의 Code 탭 (추천: push까지 자동)

1. 휴대폰 Claude 앱 → **Code** 탭 (또는 claude.ai/code) → 저장소 `honggunner/study-museum` 선택
2. 평소처럼 질문하며 공부한다. 예: "ArgoCD ApplicationSet 설명해줘"
3. 끝나면 **"오늘 공부한 거 노트로 정리해서 올려줘"** (또는 `/study-note`)
4. Claude가 `.claude/skills/study-note` 규칙대로 md를 만들고 GitHub에 push → 사이트에 반영
   - main에 바로 push가 안 되는 환경이면 PR을 만든다 → GitHub 앱에서 **Merge** 한 번

### 방법 B. 일반 채팅 + 복사·붙여넣기

claude.ai에서 **프로젝트**를 하나 만들고, 프로젝트 지침에 아래를 넣는다.

```text
나는 DevOps 엔지니어이고 AWS, Kubernetes, ArgoCD, Jenkins, AI/Claude를 공부한다.
대화는 한국어로 하고, 인프라·운영 관점으로 설명해줘.
내가 "정리해줘"라고 하면 지금까지의 대화를 아래 형식의 마크다운 노트 하나로 정리해서 코드블록으로 줘.
- frontmatter: title, date(오늘), category(AWS|Kubernetes|ArgoCD|Jenkins|AI & Claude), tags, summary
- 섹션: TL;DR, 개념, 실습/예시(코드블록), 실무 포인트, 대화에서 나온 질문(Q/A), 다음에 공부할 것(체크리스트)
- 틀렸다가 바로잡은 내용은 최종 내용만, 불확실한 건 "확인 필요"로 표시
- 실제 계정 ID·사내 도메인·개인정보는 가짜 값으로
- 파일 경로도 알려줘: notes/<폴더>/<english-kebab-slug>.md
```

받은 노트는 GitHub 앱(또는 github.com)에서 해당 폴더 → **Add file → Create new file** → 붙여넣기 → Commit 하면 끝.
