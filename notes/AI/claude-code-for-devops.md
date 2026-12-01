---
title: Claude Code를 DevOps 업무에 붙여보기
date: 2026-11-30
category: AI & Claude
tags: [Claude, Claude Code, 자동화, 에이전트]
summary: 터미널에서 일하는 AI 에이전트를 인프라 작업에 쓸 때의 사용법과 안전장치 정리
---

## Claude Code란

터미널(또는 데스크톱 앱, IDE)에서 동작하는 **코딩 에이전트**. 파일을 읽고, 명령을 실행하고, 결과를 보고 다음 행동을 스스로 정한다.

## DevOps에서 써본 곳

| 작업 | 효과 |
| --- | --- |
| Terraform 모듈 리팩터링 | plan 결과를 읽고 diff를 설명해줌 |
| 장애 로그 분석 | `kubectl logs`, `describe` 결과를 요약해 원인 후보 제시 |
| Jenkinsfile / Helm values 작성 | 기존 레포 컨벤션에 맞춰 생성 |
| 런북 문서화 | 실제 명령 이력을 바탕으로 정리 |

## 프로젝트 메모리 — CLAUDE.md

레포 루트에 두면 매 세션마다 읽는다. 팀 규칙을 여기에 적어둔다.

```md
# CLAUDE.md
- terraform은 plan까지만 실행, apply는 사람이 한다
- prod 네임스페이스에는 kubectl 쓰기 명령 금지
- 커밋 메시지는 Conventional Commits
```

## 안전장치가 핵심

- **권한 모드**: 명령 실행 전에 승인받도록 두고, 읽기 전용 명령만 허용 목록에
- **Hooks**: 특정 도구 실행 전후에 스크립트를 돌려 위험 명령을 차단
- 클러스터 자격증명은 **읽기 전용 kubeconfig**로 분리

> AI에게 "무엇을 하라"보다 "무엇을 하지 말라"를 먼저 정해두는 게 운영에서는 더 중요하다.
