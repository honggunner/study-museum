---
title: Develop 02 · REST API 설계 (React + Spring Boot)
date: 2026-12-15
category: Develop
tags: [REST, Spring Boot, React, HTTP, API설계]
summary: 요구사항에서 명사(리소스)를 뽑고 동작은 HTTP Method로 표현한다. Spring Controller와 DTO로 계약을 만들고, React는 Status Code를 보고 화면을 분기한다.
---

## TL;DR

- REST = **리소스(명사)는 URL로, 동작(동사)은 HTTP Method로.** 가장 큰 가치는 **예측 가능성**이다.
- BE는 상황에 맞는 **Status Code**를 정확히 주고, 에러 바디 형식을 하나로 통일한다. FE는 Status Code로 화면을 분기한다.
- **DTO = API 계약, Entity = DB 구조.** Entity를 그대로 응답하지 않는다.

## REST식 사고: 명사를 먼저 찾는다

게시판 요구사항(목록, 상세, 쓰기, 수정, 삭제, 댓글, 좋아요)에서 명사를 뽑으면 게시글, 댓글, 좋아요다.

```text
나쁜 예 (기능마다 동사 이름)        REST
POST /getPostList              →  GET    /api/v1/posts
POST /getPostDetail?id=42      →  GET    /api/v1/posts/42
POST /writePost                →  POST   /api/v1/posts
POST /modifyPost               →  PATCH  /api/v1/posts/42
POST /removePost               →  DELETE /api/v1/posts/42
POST /addComment               →  POST   /api/v1/posts/42/comments
POST /doLike                   →  POST   /api/v1/posts/42/likes   (취소는 DELETE)
```

이 표가 BE와 FE가 먼저 합의하는 **API 계약**이다. 합의 후 양쪽이 동시에 개발을 시작한다.

## HTTP Method

| Method | 의미 | 성공 코드 | 멱등 |
|---|---|---|---|
| GET | 조회 | 200 | ✅ |
| POST | 생성 | 201 + Location | ❌ |
| PUT | 통째로 교체 (안 보낸 필드는 비워짐) | 200 | ✅ |
| PATCH | 보낸 필드만 수정 | 200 | 구현에 따라 |
| DELETE | 삭제 | 204 | ✅ |

**멱등성**: 같은 요청을 여러 번 보내도 결과가 같은 성질. POST만 위험하다(더블클릭하면 주문 2건).

## Spring Boot (BE)

```java
@RestController
@RequestMapping("/api/v1/posts")          // 리소스 + 버전
@RequiredArgsConstructor
public class PostController {

    private final PostService postService;

    @GetMapping
    public List<PostResponse> list(@RequestParam(defaultValue = "0") int page,
                                   @RequestParam(defaultValue = "20") int size) {
        return postService.list(page, size);                 // 200
    }

    @GetMapping("/{id}")
    public PostResponse get(@PathVariable Long id) {
        return postService.get(id);
    }

    @PostMapping
    public ResponseEntity<PostResponse> create(@Valid @RequestBody PostCreateRequest request) {
        PostResponse created = postService.create(request);
        return ResponseEntity.created(URI.create("/api/v1/posts/" + created.id())).body(created);  // 201
    }

    @PatchMapping("/{id}")
    public PostResponse update(@PathVariable Long id, @Valid @RequestBody PostUpdateRequest request) {
        return postService.update(id, request);
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable Long id) {
        postService.delete(id);
        return ResponseEntity.noContent().build();           // 204
    }
}
```

| REST 개념 | Spring 코드 |
|---|---|
| 리소스 URL | `@RequestMapping("/api/v1/posts")` |
| Method | `@GetMapping`, `@PostMapping`, `@PatchMapping`, `@DeleteMapping` |
| 경로의 ID | `@PathVariable` |
| 필터, 페이지 | `@RequestParam` |
| 요청 바디 | `@RequestBody` + DTO + `@Valid` |
| Status Code | `ResponseEntity.created()`, `.noContent()`, `@RestControllerAdvice` |

### DTO로 계약 고정

```java
public record PostCreateRequest(
        @NotBlank(message = "제목을 입력하세요")
        @Size(max = 100, message = "제목은 100자 이하여야 합니다")
        String title,
        @NotBlank(message = "내용을 입력하세요")
        String content
) {}

public record PostResponse(Long id, String title, String content, LocalDateTime createdAt) {
    public static PostResponse from(Post post) {
        return new PostResponse(post.getId(), post.getTitle(), post.getContent(), post.getCreatedAt());
    }
}
```

Entity를 그대로 반환하면 안 되는 이유:
- DB 컬럼을 추가하면 API 응답도 바뀐다 (계약 파손).
- `password` 같은 필드가 노출될 수 있다.
- 양방향 연관관계(Post↔Comment)에서 JSON 변환이 무한 루프에 빠진다.

### PATCH 구현: null이면 안 바꾼다

```java
// Post Entity
public void update(String title, String content) {
    if (title != null) this.title = title;
    if (content != null) this.content = content;
}
```

### 예외를 Status Code로: 한 곳에 모은다

```java
@RestControllerAdvice
public class GlobalExceptionHandler {

    @ExceptionHandler(ApiException.class)
    public ResponseEntity<ErrorResponse> handleApi(ApiException e) {
        return ResponseEntity.status(e.getStatus())
                .body(new ErrorResponse(e.getCode(), e.getMessage()));
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)     // @Valid 실패
    public ResponseEntity<ErrorResponse> handleValidation(MethodArgumentNotValidException e) {
        String message = e.getBindingResult().getFieldErrors().get(0).getDefaultMessage();
        return ResponseEntity.badRequest().body(new ErrorResponse("VALIDATION_FAILED", message));
    }
}
```

```json
HTTP/1.1 404
{ "code": "POST_NOT_FOUND", "message": "게시글이 없습니다. id=42" }
```

Service는 HTTP를 몰라도 된다. 예외만 던지면 Advice가 Status Code로 바꾼다.

## React (FE)

```js
// src/api/client.js
export class ApiError extends Error {
  constructor(status, body) {
    super(body?.message ?? `HTTP ${status}`);
    this.status = status;
    this.code = body?.code;
  }
}

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api/v1${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data);   // fetch는 4xx/5xx에도 예외를 안 던진다!
  return data;
}

// src/api/posts.js: API 설계 표가 그대로 함수가 된다
export const getPosts   = (page = 0) => api(`/posts?page=${page}&size=20`);
export const getPost    = (id)       => api(`/posts/${id}`);
export const createPost = (data)     => api('/posts', { method: 'POST', body: data });
export const updatePost = (id, data) => api(`/posts/${id}`, { method: 'PATCH', body: data });
export const deletePost = (id)       => api(`/posts/${id}`, { method: 'DELETE' });
```

```jsx
async function handleSubmit(e) {
  e.preventDefault();
  setSubmitting(true);                                   // 버튼 잠금: POST 중복 방지
  try {
    const post = await createPost({ title, content });   // 201
    navigate(`/posts/${post.id}`);
  } catch (err) {
    if (err.status === 400) setError(err.message);       // BE @Valid 메시지 그대로 표시
    else if (err.status === 401) navigate('/login');
    else if (err.status === 403) setError('권한이 없습니다');
    else setError('잠시 후 다시 시도해 주세요');
  } finally {
    setSubmitting(false);
  }
}
```

| 코드 | FE 동작 |
|---|---|
| 200 / 201 / 204 | 화면 그리기 / 새 글로 이동 / 목록에서 제거 |
| 400 | 폼 아래 에러 메시지 |
| 401 | 로그인 페이지로 |
| 403 | "권한이 없습니다" |
| 404 | "삭제되었거나 없는 글" |
| 409 | "이미 사용 중인 이메일" |
| 5xx | "잠시 후 다시 시도" |

## 로컬에서 붙일 때: CORS

React 개발 서버(5173)에서 Spring(8080)을 부르면 브라우저가 막는다. 개발 중에는 Vite 프록시로 같은 출처처럼 보이게 하는 것이 가장 간단하다.

```js
// vite.config.js
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': 'http://localhost:8080' } },
})
```

## 실무 포인트

- **에러를 200 + `{"success": false}`로 주지 않는다.** FE 코드가 지저분해지고 모니터링이 장애를 못 잡는다.
- 경로(path)는 리소스 식별, 쿼리는 필터·정렬·페이지: `/posts?status=PUBLISHED&sort=-createdAt&page=2`
- CRUD로 표현이 어색한 동작은 `POST /orders/123/cancel`처럼 동사 하위 경로를 예외적으로 허용하기도 한다. 팀 안에서 일관되기만 하면 된다.
- **Stateless**: `@RestController`, `@Service`는 싱글톤이다. 필드에 "현재 사용자"를 저장하면 동시 요청끼리 섞인다. 사용자 정보는 매 요청의 토큰에서 꺼낸다.
- POST 중복 방지: FE 버튼 `disabled`(1차) + BE `Idempotency-Key`(2차) + DB Unique 제약(3차).
- 모바일 앱은 구버전 사용자가 오래 남는다. 응답 형식을 깨야 하면 `/api/v2`를 새로 만든다.

## 대화에서 나온 질문

**Q. DevOps 비유 말고 개발자 입장에서 REST를 설명하면?**
A. "기획서를 받은 BE 개발자가 API 목록을 설계하는 방법"이다. 요구사항에서 명사를 뽑아 URL을 만들고, 동작은 HTTP Method 5개로만 표현한다. 그러면 FE 개발자는 문서 없이도 `DELETE /posts/42/comments/7` 같은 API를 추측할 수 있다.

**Q. PUT과 PATCH 중 뭘 쓰나?**
A. "제목만 고치기" 같은 일반적인 수정은 PATCH다. PUT은 리소스를 통째로 교체하므로 안 보낸 필드가 비워진다.

## 다음에 공부할 것

- [x] 인증 (Session, JWT, OAuth) → Develop 03
