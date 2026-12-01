---
title: 파이썬 컴프리헨션 정리
date: 2026-11-08
category: Python
tags: [문법, 리스트]
---

## 리스트 컴프리헨션

```python
squares = [x * x for x in range(10) if x % 2 == 0]
# [0, 4, 16, 36, 64]
```

## 딕셔너리 / 셋 컴프리헨션

```python
lengths = {word: len(word) for word in ["apple", "kiwi"]}
unique = {c for c in "banana"}
```

**한 줄로 쓸 수 있다고 무조건 좋은 건 아니다.** 중첩이 두 단계를 넘어가면 일반 반복문이 더 읽기 쉽다.
