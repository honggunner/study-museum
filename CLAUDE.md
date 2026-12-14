# Study Museum

DevOps 엔지니어의 학습 기록 사이트. `notes/` 아래 md 파일이 https://study.gunners.cloud 에 HUD 스타일로 전시된다.
`main`에 push하면 GitHub Actions(`.github/workflows/deploy.yml`)가 `notes.json`을 만들어 GitHub Pages로 배포한다.

- 사용자: DevOps 엔지니어. 관심 분야는 AWS, Kubernetes, ArgoCD, Jenkins, 그리고 AI/Claude. Developer로도 성장하려고 FE·BE·API 개발을 공부한다.
- 설명은 인프라·운영 관점으로 한다. 프론트엔드·앱 개발 예시는 피한다.
- 단, 개발(Develop) 주제는 예외다. DevOps 비유 대신 API를 만들고 호출하는 개발자 입장에서, React(FE)와 Spring Boot(BE) 코드로 설명한다.
- 단, AI 주제는 예외다. 사용자는 AI를 잘 쓰는 법 자체를 계속 연구한다. AI 노트는 DevOps에 억지로 연결하지 말고 프롬프트, 스킬, 에이전트, 글쓰기, 리서치, 일상 업무 활용까지 폭넓게 다룬다.
- 대화와 노트는 한국어로 쓴다. 기술 용어는 영어 원문을 그대로 둔다(예: Pod, Sync Wave).

## 학습 대화를 노트로 정리할 때

사용자가 "정리해줘", "노트로 올려줘", "기록해줘"라고 하면 `.claude/skills/study-note/SKILL.md`의 절차를 따른다.

## 노트 규칙 (요약)

- 위치: `notes/<전시관 폴더>/<english-kebab-slug>.md`
- 전시관 폴더: `AWS`, `Kubernetes`, `ArgoCD`, `Jenkins`, `Develop`, `AI`(frontmatter의 category는 `AI & Claude`)
  - 맞는 전시관이 없으면 새 폴더를 만든다(예: `Terraform`, `Observability`). 이때 `app.js`의 `HALLS`에 항목을 추가해 색과 소개 문구를 붙인다.
- frontmatter는 아래 형식을 따른다. 값에 큰따옴표로 시작하는 문장은 쓰지 않는다.

```md
---
title: 제목
date: YYYY-MM-DD
category: AWS
tags: [태그1, 태그2, 태그3]
summary: 카드에 보일 한두 문장 요약
---
```

## 공개 저장소 주의

이 저장소는 public이다. 노트에 실제 AWS 계정 ID, 사내 호스트명, IP, 토큰, 회사명, 동료 이름, 개인정보를 절대 넣지 않는다.
예시 값은 `123456789012`, `example.com`, `my-api`처럼 가짜 값을 쓴다.

## 로컬 개발

```bash
npm run dev    # http://localhost:4000
npm run build  # notes.json 생성
```
