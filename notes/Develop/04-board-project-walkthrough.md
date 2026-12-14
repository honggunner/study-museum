---
title: Develop 04 · 게시판 완성본 읽기 - JWT + Refresh Token 전체 흐름
date: 2026-12-15
category: Develop
tags: [Spring Boot, React, JWT, Refresh Token, 프로젝트구조]
summary: React + Spring Boot 게시판을 하나로 합친 코드를 읽는다. Refresh Token Rotation과 FE single-flight가 짝을 이루는 이유, 새로고침해도 로그인이 유지되는 원리를 시나리오로 따라간다.
---

## TL;DR

- Access Token은 JWT(서명 검증, 15분), Refresh Token은 **랜덤 값을 DB에 저장**(14일)한다. Stateless와 Stateful을 섞은 절충안이다.
- **Refresh Token Rotation**(쓸 때마다 새로 발급, 옛것 폐기) 때문에 FE는 refresh를 동시에 두 번 보내면 안 된다. 그래서 `client.js`에 **single-flight**를 둔다.
- Access Token을 메모리에만 두어도 앱 시작 시 refresh를 한 번 시도하므로 **새로고침해도 로그인이 유지**된다.

> 스택: Spring Boot 4.2 (Java 21), jjwt 0.13, H2 / Vite + React 19 + React Router. 2026-12 기준으로 빌드해 회원가입, 로그인, 403, 토큰 위조(401), Rotation 동작을 확인한 코드다.

## 프로젝트 구조

```text
board-api/src/main/java/com/example/board/
├── common/   ApiException, ErrorResponse, GlobalExceptionHandler, SecurityConfig
├── auth/     AuthController, AuthService, JwtProvider, JwtAuthenticationFilter,
│             RefreshToken, RefreshTokenRepository, dto/
├── user/     User, UserRepository, UserController (GET /users/me)
└── post/     Post(authorId), PostRepository, PostService, PostController, dto/

board-web/src/
├── api/      client.js (토큰 첨부, 401 → refresh → 재시도), auth.js, posts.js
├── auth/     AuthContext.jsx (로그인 사용자 공유, 새로고침 복구)
├── pages/    LoginPage, SignupPage, PostListPage, PostDetailPage, PostFormPage
└── App.jsx   라우팅
```

- BE는 **기능(도메인)별 패키지**. 기능 하나를 고칠 때 한 폴더만 본다.
- FE는 `api/`(통신)와 `pages/`(화면)를 분리한다. 화면 코드에 `fetch`가 직접 나오지 않는다.

## 설정

```groovy
dependencies {
    implementation 'org.springframework.boot:spring-boot-starter-webmvc'     // Boot 4에서 -web의 새 이름
    implementation 'org.springframework.boot:spring-boot-starter-data-jpa'
    implementation 'org.springframework.boot:spring-boot-starter-validation'
    implementation 'org.springframework.boot:spring-boot-starter-security'
    implementation 'io.jsonwebtoken:jjwt-api:0.13.0'
    runtimeOnly 'io.jsonwebtoken:jjwt-impl:0.13.0'
    runtimeOnly 'io.jsonwebtoken:jjwt-jackson:0.13.0'
    compileOnly 'org.projectlombok:lombok'
    annotationProcessor 'org.projectlombok:lombok'
    runtimeOnly 'com.h2database:h2'
}
```

```yaml
spring:
  datasource:
    url: jdbc:h2:mem:board
  jpa:
    hibernate:
      ddl-auto: create          # 실습용. 운영에서는 금지
    open-in-view: false
jwt:
  secret: ${JWT_SECRET:local-dev-secret-key-must-be-at-least-32-bytes!!}   # 환경변수 우선
  access-token-ttl: 15m
  refresh-token-ttl: 14d
```

## 에러 명세

예외 클래스를 `ApiException(status, code, message)` 하나로 통일하고, 코드를 모으면 FE에게 줄 명세서가 된다.

| Status | code | 언제 |
|---|---|---|
| 400 | `VALIDATION_FAILED` | `@Valid` 실패 |
| 401 | `UNAUTHORIZED` | 토큰 없음·만료·위조 |
| 401 | `INVALID_CREDENTIALS` | 로그인 실패 |
| 401 | `INVALID_REFRESH_TOKEN` | Refresh 무효 → 다시 로그인 |
| 403 | `NOT_POST_OWNER` | 남의 글 수정·삭제 |
| 404 | `POST_NOT_FOUND` | 없는 글 |
| 409 | `DUPLICATE_EMAIL` | 이메일 중복 |

## BE 핵심: AuthService

```java
public Tokens refresh(String refreshToken) {
    RefreshToken saved = refreshTokenRepository.findByToken(refreshToken == null ? "" : refreshToken)
            .filter(t -> !t.isExpired())
            .orElseThrow(() -> new ApiException(HttpStatus.UNAUTHORIZED, "INVALID_REFRESH_TOKEN", "다시 로그인해 주세요"));
    User user = userRepository.findById(saved.getUserId()).orElseThrow(...);

    refreshTokenRepository.delete(saved);   // Rotation: 한 번 쓴 Refresh Token은 폐기
    return issueTokens(user);               // 새 Access + 새 Refresh
}

private Tokens issueTokens(User user) {
    String accessToken = jwtProvider.createAccessToken(user.getId(), user.getRole());
    String refreshToken = UUID.randomUUID().toString();
    refreshTokenRepository.save(new RefreshToken(refreshToken, user.getId(), Instant.now().plus(refreshTokenTtl)));
    return new Tokens(accessToken, refreshToken);
}
```

**Rotation의 효과**: 공격자가 훔친 Refresh Token을 먼저 쓰면 진짜 사용자의 다음 refresh가 실패해 이상 징후가 드러난다. 사용자가 먼저 쓰면 훔친 토큰은 이미 폐기된 상태다.

AuthController는 두 토큰을 **다른 통로로** 내려준다.

```text
HTTP/1.1 200
Set-Cookie: refreshToken=5080...; Path=/api/v1/auth; Max-Age=1209600; Secure; HttpOnly; SameSite=Strict
{"accessToken":"eyJhbGciOi..."}
```

로그아웃은 DB에서 Refresh를 지우고 `Max-Age=0` 쿠키로 브라우저 쿠키도 지운다.

## FE 핵심: client.js

```js
let accessToken = null;            // 메모리에만 보관
export function setAccessToken(token) { accessToken = token; }

let refreshing = null;             // single-flight: 진행 중인 refresh Promise
export function refreshAccessToken() {
  if (!refreshing) {
    refreshing = fetch('/api/v1/auth/refresh', { method: 'POST' })   // 쿠키는 브라우저가 자동 첨부
      .then(async (res) => {
        if (!res.ok) { accessToken = null; return null; }
        const data = await res.json();
        accessToken = data.accessToken;
        return accessToken;
      })
      .finally(() => { refreshing = null; });
  }
  return refreshing;
}

function send(path, method, body) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (accessToken) headers['Authorization'] = `Bearer ${accessToken}`;
  return fetch(`/api/v1${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
}

export async function api(path, { method = 'GET', body } = {}) {
  let res = await send(path, method, body);
  if (res.status === 401 && !path.startsWith('/auth/')) {   // 로그인 실패(401)에는 refresh하지 않음
    const newToken = await refreshAccessToken();
    if (newToken) res = await send(path, method, body);      // 원래 요청 재시도
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}
```

single-flight가 없으면:

```text
요청 A, B, C 동시 401
A → refresh(R1) 성공, R1 폐기 → R2
B → refresh(R1) 실패!   (이미 폐기됨)
C → refresh(R1) 실패!
```

있으면 refresh는 한 번만 나가고 A, B, C가 같은 결과를 기다렸다가 재시도한다. **BE의 Rotation과 FE의 single-flight는 짝이다.**

## FE 핵심: AuthContext

```jsx
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // 새로고침 직후: 메모리 토큰은 사라졌지만 Refresh 쿠키는 남아 있다 → 복구
    refreshAccessToken()
      .then((token) => (token ? authApi.getMe().then(setUser) : null))
      .catch(() => setUser(null))
      .finally(() => setReady(true));
  }, []);

  async function login(email, password) {
    await authApi.login(email, password);
    setUser(await authApi.getMe());
  }
  async function logout() {
    await authApi.logout();
    setUser(null);
  }

  if (!ready) return <p>로딩 중...</p>;
  return <AuthContext.Provider value={{ user, login, logout }}>{children}</AuthContext.Provider>;
}
```

개발 모드의 StrictMode는 `useEffect`를 두 번 실행한다. single-flight가 없으면 Rotation 때문에 개발 중 로그인이 계속 풀리는 버그가 난다.

## 시나리오

```text
A. 로그인
   POST /auth/login ← Set-Cookie R1 + {accessToken: A1} → 메모리에 A1
   GET /users/me (Bearer A1) → user 설정 → 헤더·글쓰기 버튼 표시

B. 20분 뒤 글쓰기 (A1 만료)
   POST /posts (Bearer A1) ← 401
   POST /auth/refresh (Cookie R1) ← R2 쿠키 + A2   (R1 폐기)
   POST /posts (Bearer A2) ← 201   ※ 사용자는 모름

C. 새로고침
   메모리 초기화 → POST /auth/refresh (Cookie R2) ← R3 + A3 → GET /users/me → 복구

D. 로그아웃
   POST /auth/logout (Cookie R3) → DB에서 R3 삭제 + 쿠키 삭제
   ※ A3는 만료(최대 15분)까지 유효 → Access를 짧게 두는 이유

E. lee가 kim의 글 수정
   JwtFilter: 서명 OK, userId=2 (인증 통과)
   PostService: authorId 1 ≠ 2 → 403 NOT_POST_OWNER (인가 실패)
   ※ 토큰 sub를 "1"로 위조하면 서명 불일치로 401. 인가까지 가지도 못한다.
```

## 실무 포인트

- `GET /users/me`: FE는 자기 ID를 모르고, `/users/{id}`로 만들면 남의 ID 요청을 막는 코드가 또 필요하다. `/me`는 토큰에서 ID를 꺼내므로 애초에 남의 정보를 요청할 수 없다.
- 남의 글에서 수정 버튼을 숨기는 것은 UX다. 진짜 권한 검사는 BE의 403이 한다.
- Security 필터에서 나는 401은 `@RestControllerAdvice`가 못 잡는다. `authenticationEntryPoint`에서 JSON으로 만든다.
- `JwtAuthenticationFilter`에 `@Component`를 붙이지 않는다 (서블릿 필터로 중복 등록).
- 서버 로그의 `Using generated security password` 경고는 JWT를 직접 쓰는 구조에서는 무시해도 된다.

## 셀프 체크

1. Refresh Token은 왜 JWT가 아니라 랜덤 UUID로 만들어 DB에 저장했나?
2. `client.js`의 `refreshing`을 지우면 어떤 버그가 나나?
3. Access Token을 메모리에만 두는데 새로고침 후에도 로그인이 유지되는 이유는?
4. 시나리오 D에서 로그아웃 직후 A3를 즉시 막으려면? 그 대가는?

## 다음에 공부할 것

- [x] REST vs GraphQL vs gRPC → Develop 05
- [ ] 댓글 API를 Spring + React로 추가해 보기 (없는 글에 댓글 → 404 재사용)
- [ ] H2를 MySQL/PostgreSQL로 바꾸고 `ddl-auto` 대신 Flyway로 스키마 관리
