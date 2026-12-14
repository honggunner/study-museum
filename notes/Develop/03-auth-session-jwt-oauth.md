---
title: Develop 03 · 인증 - Session, JWT, OAuth (Spring Security + React)
date: 2026-12-15
category: Develop
tags: [인증, JWT, Spring Security, OAuth, Session]
summary: HTTP는 Stateless라서 로그인 증표를 매 요청에 들고 다녀야 한다. 번호표(Session), 신분증(JWT), 외부 보증(OAuth)의 원리와 Spring Security 구현, 토큰 보관 위치까지.
---

## TL;DR

- **인증(401)은 "너 누구야", 인가(403)는 "너 이거 해도 돼".** 인증은 Security 필터가, "작성자만" 같은 인가는 Service가 처리한다.
- Session은 서버가 상태를 갖고 즉시 로그아웃이 쉽다. JWT는 서명만으로 검증해 Stateless지만 취소가 어려워 **짧은 Access + DB에 저장하는 Refresh**로 보완한다.
- OAuth는 JWT/Session의 경쟁자가 아니라 **로그인 입구**다. 구글/카카오가 보증하면 그 뒤는 우리 JWT로 똑같이 돈다.

## 왜 인증이 어려운가

REST는 Stateless라서 서버는 요청 사이를 기억하지 않는다. 로그인에 성공해도 다음 요청에서 서버는 모른다. 그래서 **로그인 증표를 매 요청에 들고 다녀야** 한다.

| 방식 | 증표 | 비유 |
|---|---|---|
| Session | 세션 ID (랜덤 문자열) | 물품보관소 번호표. 짐(사용자 정보)은 서버에 |
| JWT | 사용자 정보 + 서명 | 위조 방지 홀로그램이 있는 신분증 |
| OAuth | 외부 서비스의 확인서 | "카카오가 이 사람 맞다고 보증함" |

## 회원가입: 비밀번호는 BCrypt 해시로

```java
@Transactional
public void signup(SignupRequest req) {
    if (userRepository.existsByEmail(req.email())) {
        throw new ApiException(HttpStatus.CONFLICT, "DUPLICATE_EMAIL", "이미 가입된 이메일입니다");  // 409
    }
    String hashed = passwordEncoder.encode(req.password());   // 단방향, salt 포함, 매번 다른 값
    userRepository.save(new User(req.email(), hashed, "USER"));
}
```

로그인할 때는 복호화하지 않고 `passwordEncoder.matches(입력값, 저장된해시)`로 비교만 한다.

## 방식 ① Session

```text
POST /login {email, pw}   →  비밀번호 OK, 세션 저장소에 abc123 → {userId: 7}
                          ←  Set-Cookie: JSESSIONID=abc123
POST /posts               →  쿠키의 abc123으로 조회 → userId 7
Cookie: JSESSIONID=abc123    (브라우저가 자동 첨부)
```

```java
HttpSession session = request.getSession();    // 응답에 Set-Cookie 자동 추가
session.setAttribute("userId", user.getId());
// 로그아웃: session.invalidate() → 즉시 무효
```

- 장점: 구현이 쉽고 FE가 할 일이 거의 없다. 서버에서 지우면 즉시 로그아웃.
- 단점: 서버가 상태를 가진다(서버 여러 대면 Spring Session + Redis). 쿠키가 자동 전송되므로 **CSRF** 대비가 필요하다. 모바일 앱에서 불편하다.

**CSRF**: 로그인한 사용자가 악성 사이트에 들어가면, 그 사이트가 몰래 우리 서버로 요청을 보낸다. 브라우저가 쿠키를 자동으로 붙여주므로 서버는 정상 요청으로 착각한다.

## 방식 ② JWT

```text
eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiI3Iiwicm9sZSI6IlVTRVIifQ.Xk2f9...
       Header                  Payload                 Signature
```

- **Payload는 Base64일 뿐 암호화가 아니다.** 누구나 읽는다. 비밀번호, 개인정보를 넣지 않는다.
- **Signature 덕분에 위조가 불가능하다.** `role`을 ADMIN으로 바꾸면 서명이 안 맞는다.
- 서버는 DB 조회 없이 서명 검증만으로 사용자를 안다. 이것이 진짜 Stateless.

### JwtProvider (jjwt 0.12+)

```java
@Component
public class JwtProvider {
    private final SecretKey key;
    private final Duration accessTokenTtl;

    public JwtProvider(@Value("${jwt.secret}") String secret,
                       @Value("${jwt.access-token-ttl}") Duration accessTokenTtl) {
        this.key = Keys.hmacShaKeyFor(secret.getBytes(StandardCharsets.UTF_8));   // 32바이트 이상
        this.accessTokenTtl = accessTokenTtl;
    }

    public String createAccessToken(Long userId, String role) {
        Date now = new Date();
        return Jwts.builder()
                .subject(String.valueOf(userId))
                .claim("role", role)
                .issuedAt(now)
                .expiration(new Date(now.getTime() + accessTokenTtl.toMillis()))
                .signWith(key)
                .compact();
    }

    public Claims parse(String token) {   // 서명 불일치·만료 시 JwtException
        return Jwts.parser().verifyWith(key).build().parseSignedClaims(token).getPayload();
    }
}
```

### JwtAuthenticationFilter

```java
// @Component를 붙이지 않는다. SecurityConfig에서 직접 생성해 Security 체인에만 넣는다.
@RequiredArgsConstructor
public class JwtAuthenticationFilter extends OncePerRequestFilter {
    private final JwtProvider jwtProvider;

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
                                    FilterChain chain) throws ServletException, IOException {
        String header = request.getHeader("Authorization");
        if (header != null && header.startsWith("Bearer ")) {
            try {
                Claims claims = jwtProvider.parse(header.substring(7));
                Long userId = Long.valueOf(claims.getSubject());
                String role = claims.get("role", String.class);
                var authentication = new UsernamePasswordAuthenticationToken(
                        userId, null, List.of(new SimpleGrantedAuthority("ROLE_" + role)));
                SecurityContextHolder.getContext().setAuthentication(authentication);   // 요청(스레드)마다 따로 저장
            } catch (JwtException | IllegalArgumentException e) {
                // 위조·만료: 인증 없이 진행 → 보호된 URL이면 401
            }
        }
        chain.doFilter(request, response);
    }
}
```

### SecurityConfig

```java
@Bean
public SecurityFilterChain filterChain(HttpSecurity http, JwtProvider jwtProvider) throws Exception {
    return http
            .csrf(csrf -> csrf.disable())     // 인증을 쿠키가 아닌 Authorization 헤더로 하므로
            .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
            .formLogin(form -> form.disable())
            .httpBasic(basic -> basic.disable())
            .authorizeHttpRequests(auth -> auth
                    .requestMatchers("/api/v1/auth/**").permitAll()
                    .requestMatchers(HttpMethod.GET, "/api/v1/posts/**").permitAll()
                    .requestMatchers("/api/v1/admin/**").hasRole("ADMIN")      // URL 단위 인가
                    .anyRequest().authenticated())
            .exceptionHandling(e -> e.authenticationEntryPoint((request, response, ex) -> {
                response.setStatus(401);                                      // 401도 우리 에러 형식으로
                response.setContentType("application/json;charset=UTF-8");
                response.getWriter().write("{\"code\":\"UNAUTHORIZED\",\"message\":\"로그인이 필요합니다\"}");
            }))
            .addFilterBefore(new JwtAuthenticationFilter(jwtProvider), UsernamePasswordAuthenticationFilter.class)
            .build();
}
```

**왜 JWT에서는 `csrf.disable()`을 해도 되나?** CSRF는 브라우저가 쿠키를 자동으로 붙여주는 점을 악용한다. Authorization 헤더는 FE 코드가 직접 붙여야만 전송되므로 악성 사이트가 흉내 낼 수 없다.

### 인가: 내 글만 수정

```java
@PatchMapping("/{id}")
public PostResponse update(@AuthenticationPrincipal Long userId, @PathVariable Long id,
                           @Valid @RequestBody PostUpdateRequest request) {
    return postService.update(userId, id, request);
}

// PostService
private Post findMyPost(Long userId, Long id) {
    Post post = findPost(id);                     // 없으면 404
    if (!post.isWrittenBy(userId)) {              // 남의 글이면 403
        throw new ApiException(HttpStatus.FORBIDDEN, "NOT_POST_OWNER", "본인 글만 수정·삭제할 수 있습니다");
    }
    return post;
}
```

"관리자만"처럼 URL로 정해지는 규칙은 SecurityConfig에, "작성자만"처럼 데이터를 봐야 아는 규칙은 Service에 둔다.

## JWT의 약점과 Refresh Token

**한 번 발급한 JWT는 서버가 취소할 수 없다.** 그래서 두 개로 나눈다.

| | Access Token | Refresh Token |
|---|---|---|
| 용도 | 매 API 호출 | Access 재발급 |
| 수명 | 짧게 (15분) | 길게 (14일) |
| 형태 | JWT (서버 저장 X) | 랜덤 값, **DB에 저장** → 지우면 무효 |
| React 보관 | 메모리 변수 | **HttpOnly + Secure + SameSite 쿠키** |

```java
ResponseCookie.from("refreshToken", refreshToken)
        .httpOnly(true)          // JS가 못 읽음 → XSS로 탈취 불가
        .secure(true)            // HTTPS에서만 (브라우저는 localhost 예외 허용)
        .sameSite("Strict")      // 다른 사이트발 요청엔 안 붙음 → CSRF 방어
        .path("/api/v1/auth")    // refresh, logout 요청에만 전송
        .maxAge(Duration.ofDays(14))
        .build();
```

**토큰 저장 위치**
- `localStorage`: 간단하지만 XSS가 성공하면 JS로 바로 탈취된다.
- 권장 패턴: Access는 메모리, Refresh는 HttpOnly 쿠키. 새로고침으로 Access가 사라지면 Refresh로 다시 받는다.

## 방식 ③ OAuth 2.0 (소셜 로그인)

OAuth의 원래 목적은 **권한 위임**("이 앱이 사용자 대신 구글 캘린더를 읽어도 된다")이다. 로그인 용도로 표준화한 것이 **OIDC**다.

```text
1. React "구글로 로그인" → /oauth2/authorization/google
2. Spring → 구글 로그인 페이지로 리다이렉트
3. 사용자 로그인 + 동의
4. 구글 → /login/oauth2/code/google?code=abc   (브라우저는 일회용 code만 받음)
5. Spring ↔ 구글: code + client_secret으로 토큰 교환 (서버끼리)
6. Spring → 구글 사용자 정보 조회
7. Spring: 회원 조회/가입 → 우리 JWT(Refresh 쿠키) 발급
8. React 콜백 페이지 → /auth/refresh로 Access 받기
```

```yaml
spring:
  security:
    oauth2:
      client:
        registration:
          google:                       # 구글은 내장. 카카오/네이버는 provider 설정 추가 필요
            client-id: ${GOOGLE_CLIENT_ID}
            client-secret: ${GOOGLE_CLIENT_SECRET}
            scope: [openid, email, profile]
```

```java
.oauth2Login(oauth -> oauth.successHandler(oAuth2SuccessHandler))   // 7번: 회원 처리 + 우리 토큰 발급
```

토큰을 URL 쿼리(`?token=...`)로 넘기면 브라우저 히스토리와 로그에 남는다. 쿠키로 넘기고 refresh로 받는 방식이 더 안전하다.

## 정리

| | Session | JWT (+Refresh) | OAuth |
|---|---|---|---|
| 서버 상태 | 있음 | Refresh만 저장 | 로그인 입구일 뿐 |
| 즉시 로그아웃 | 가능 | Access 만료까지 대기 | - |
| FE 할 일 | 거의 없음 | 저장, 첨부, 재발급 | 버튼 + 콜백 |
| 주의할 공격 | CSRF | XSS (저장 위치) | redirect_uri 검증 |
| 어울리는 곳 | 웹 전용, 관리자 페이지 | 웹+앱, 여러 서비스 | 소셜 로그인 |

React + Spring Boot 실무에서 흔한 조합은 **JWT(Access + Refresh) + 소셜 로그인 OAuth**다. 다만 웹만 있고 강제 로그아웃이 중요하면 Session + Redis가 더 단순하고 안전할 수 있다.

## 실무 포인트

- 로그인 실패 시 "이메일 없음"과 "비밀번호 틀림"을 **같은 메시지**로 준다. 다르면 가입 여부가 새어 나간다.
- JWT 비밀키는 코드에 넣지 않는다. `${JWT_SECRET:기본값}`처럼 환경변수로 주입한다.
- `JwtAuthenticationFilter`에 `@Component`를 붙이면 서블릿 필터로도 자동 등록되어 두 번 등록된다. Security 체인에만 직접 넣는다.
- 401(토큰 문제)은 Controller 도달 전에 필터에서 나므로 `@RestControllerAdvice`가 못 잡는다. `authenticationEntryPoint`에서 같은 에러 형식으로 만든다.

## 대화에서 나온 질문

**Q. 401과 403은 어떻게 다른가?**
A. 401은 "인증 안 됨"(토큰 없음, 만료, 위조), 403은 "인증은 됐지만 권한 없음"(남의 글 수정). 이름이 Unauthorized라 헷갈리지만 401이 인증 실패다.

**Q. 퇴사자를 지금 당장 막으려면?**
A. Access Token만 쓰면 만료까지 못 막는다. Refresh Token을 DB에서 지우면 최대 Access 수명(15분) 후 차단된다. 즉시 막으려면 Access Token 블랙리스트(Redis)를 두는데, 그러면 매 요청 조회가 생겨 Stateless의 장점이 줄어든다.

## 다음에 공부할 것

- [x] 게시판 완성본 코드로 전체 흐름 따라가기 → Develop 04
