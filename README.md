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
