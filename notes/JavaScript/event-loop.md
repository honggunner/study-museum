---
title: 이벤트 루프와 비동기
date: 2026-11-20
category: JavaScript
tags: [비동기, Promise, 이벤트루프]
---

## 콜 스택과 태스크 큐

자바스크립트는 싱글 스레드지만, 이벤트 루프 덕분에 비동기 작업을 처리할 수 있다.

```js
console.log("1");
setTimeout(() => console.log("2"), 0);
Promise.resolve().then(() => console.log("3"));
console.log("4");
// 출력: 1 → 4 → 3 → 2
```

### 마이크로태스크 vs 매크로태스크

- **마이크로태스크**: `Promise.then`, `queueMicrotask`
- **매크로태스크**: `setTimeout`, `setInterval`, I/O

마이크로태스크 큐가 **항상 먼저** 비워진다.
