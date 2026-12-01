---
title: 시간 복잡도와 Big-O 표기법
date: 2026-11-15
category: CS
tags: [알고리즘, 자료구조]
---

## Big-O란?

입력 크기 `n`이 커질 때 연산 횟수가 **얼마나 빠르게 증가하는지**를 나타낸다.

| 표기 | 이름 | 예시 |
| --- | --- | --- |
| O(1) | 상수 | 배열 인덱스 접근 |
| O(log n) | 로그 | 이진 탐색 |
| O(n) | 선형 | 배열 순회 |
| O(n log n) | 선형로그 | 병합 정렬 |
| O(n²) | 이차 | 이중 반복문 |

## 이진 탐색

```python
def binary_search(arr, target):
    lo, hi = 0, len(arr) - 1
    while lo <= hi:
        mid = (lo + hi) // 2
        if arr[mid] == target:
            return mid
        if arr[mid] < target:
            lo = mid + 1
        else:
            hi = mid - 1
    return -1
```

> 매 단계마다 탐색 범위가 절반으로 줄어든다 → **O(log n)**
