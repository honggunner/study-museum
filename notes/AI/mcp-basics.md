---
title: MCP(Model Context Protocol) 개념 정리
date: 2026-11-14
category: AI & Claude
tags: [MCP, Claude, LLM, 도구연동]
summary: LLM이 외부 도구와 데이터에 접근하는 표준 규약, MCP의 구조와 DevOps 활용 아이디어
---

## 한 줄 요약

> MCP는 **AI 애플리케이션과 외부 도구·데이터를 연결하는 표준 프로토콜**이다. "AI를 위한 USB-C"라는 비유가 자주 쓰인다.

## 구조

```text
Host (Claude 앱, Claude Code 등)
 └── MCP Client ──(JSON-RPC)── MCP Server ── 실제 시스템 (GitHub, DB, k8s API …)
```

MCP 서버가 제공하는 것:

| 종류 | 설명 | 예 |
| --- | --- | --- |
| **Tools** | 모델이 호출하는 함수 | `create_issue`, `query_logs` |
| **Resources** | 읽을 수 있는 데이터 | 파일, 문서, 스키마 |
| **Prompts** | 재사용 프롬프트 템플릿 | "장애 회고 작성" |

## 왜 DevOps에 흥미로운가

- 사내 시스템(배포 이력, 모니터링, 티켓)을 **MCP 서버 하나로 감싸면** 어떤 AI 도구에서든 재사용 가능
- 도구 단위로 권한을 나눌 수 있다 → 조회 도구만 먼저 열어보기

## 해보고 싶은 것

- [ ] ArgoCD 앱 상태를 조회하는 읽기 전용 MCP 서버 만들기
- [ ] CloudWatch 알람 → 원인 분석 초안까지 자동화
