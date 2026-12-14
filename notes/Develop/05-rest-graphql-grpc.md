---
title: Develop 05 · REST vs GraphQL vs gRPC
date: 2026-12-15
category: Develop
tags: [REST, GraphQL, gRPC, Protobuf, API설계]
summary: 같은 게시글 상세 화면을 REST, GraphQL, gRPC로 만들면 어떻게 달라질까. 누가 데이터 모양을 정하는가, 무엇으로 주고받는가의 차이와 언제 무엇을 고를지.
---

## TL;DR

- **REST**: 서버가 URL별로 응답 모양을 정한다. 단순하고 HTTP 캐시, 도구, 모니터링이 다 맞물린다. 기본값.
- **GraphQL**: **클라이언트가 필요한 필드를 골라** 한 번에 받는다. 화면이 복잡하고 클라이언트 종류가 많을 때 강하다. 대신 N+1, 캐시, 에러 처리가 어려워진다.
- **gRPC**: `.proto` 계약으로 코드를 생성하고 HTTP/2 + 바이너리(Protobuf)로 주고받는다. 빠르고 타입이 엄격하다. **주로 서버끼리(MSA 내부)** 쓴다. 브라우저에서 직접 부르기 어렵다.

## 출발점: REST의 불편함

게시글 상세 화면에 필요한 것: 글, 작성자 이메일, 댓글 목록, 댓글마다 작성자.

```text
GET /api/v1/posts/1              → {id, authorId, title, content, createdAt}
GET /api/v1/users/7              → 작성자 정보 (공개 프로필 API가 있다고 가정)
GET /api/v1/posts/1/comments     → [{id, authorId, content}, ...]
```

- **Under-fetching**: 화면 하나에 요청이 여러 번 필요하다.
- **Over-fetching**: 목록 화면은 `title`만 필요한데 `content` 전체가 온다.
- 해결하려고 BE가 화면 전용 API(`GET /posts/1/detail-view`)를 계속 만들면, **FE 화면이 바뀔 때마다 BE도 바뀐다.**

GraphQL은 이 문제에서 출발했다.

## GraphQL: 클라이언트가 모양을 정한다

### 스키마 = 계약 (Spring for GraphQL)

```graphql
# src/main/resources/graphql/schema.graphqls
type Query {
  post(id: ID!): Post
  posts(page: Int = 0, size: Int = 20): [Post!]!
}

type Mutation {
  createPost(input: CreatePostInput!): Post!
}

type Post {
  id: ID!
  title: String!
  content: String!
  author: User!
  comments: [Comment!]!
}

type User { id: ID!  email: String! }
type Comment { id: ID!  content: String!  author: User! }

input CreatePostInput { title: String!  content: String! }
```

### Spring 코드: 필드마다 데이터를 어디서 가져올지 연결

```java
@Controller                      // @RestController가 아님
@RequiredArgsConstructor
public class PostGraphqlController {

    private final PostRepository postRepository;
    private final UserRepository userRepository;
    private final CommentRepository commentRepository;

    @QueryMapping                                     // Query.post
    public Post post(@Argument Long id) {
        return postRepository.findById(id).orElse(null);
    }

    @SchemaMapping(typeName = "Post", field = "author")   // Post.author를 요청했을 때만 실행
    public User author(Post post) {
        return userRepository.findById(post.getAuthorId()).orElseThrow();
    }

    @SchemaMapping(typeName = "Post", field = "comments")
    public List<Comment> comments(Post post) {
        return commentRepository.findByPostId(post.getId());
    }
}
```

### React: 필요한 필드만 쿼리로

```js
const GET_POST = `
  query GetPost($id: ID!) {
    post(id: $id) {
      title
      content
      author { email }
      comments { id content author { email } }
    }
  }`;

// GraphQL도 결국 HTTP POST 한 번이다. 엔드포인트는 /graphql 하나뿐
const res = await fetch('/graphql', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
  body: JSON.stringify({ query: GET_POST, variables: { id: 1 } }),
});
const { data, errors } = await res.json();   // 필드 에러는 HTTP 200 + errors 배열로 오는 경우가 많다
```

목록 화면은 `posts { id title }`만 요청하면 끝이다. **BE 코드를 고치지 않고 FE가 화면에 맞춰 쿼리를 바꾼다.** 실무에서는 fetch 대신 Apollo Client 같은 라이브러리로 캐시와 로딩 상태를 관리한다.

### GraphQL의 대가

**① N+1 문제**: 글 목록 20개를 `posts { title author { email } }`로 요청하면, `author` 리졸버가 글마다 한 번씩 실행되어 쿼리가 1 + 20번 나간다. 배치로 묶어 해결한다.

```java
@BatchMapping(typeName = "Post", field = "author")     // 위의 @SchemaMapping author 대신 사용. 20번 → 1번
public Map<Post, User> author(List<Post> posts) {
    List<Long> ids = posts.stream().map(Post::getAuthorId).distinct().toList();
    Map<Long, User> users = userRepository.findAllById(ids).stream()
            .collect(Collectors.toMap(User::getId, u -> u));
    return posts.stream().collect(Collectors.toMap(p -> p, p -> users.get(p.getAuthorId())));
}
```

**② HTTP 캐시가 안 맞는다**: 모든 요청이 `POST /graphql` 하나라서 URL 기반 캐시(브라우저, CDN)를 그대로 못 쓴다. 클라이언트 캐시(Apollo)나 Persisted Query로 보완한다.

**③ 에러와 모니터링**: 일부 필드만 실패해도 HTTP 200에 `data`와 `errors`가 함께 온다. Status Code만 보는 모니터링으로는 장애를 놓친다. REST에서 "에러를 200으로 주지 말라"던 원칙과 정반대 환경이라 별도 대비가 필요하다.

**④ 악의적인 쿼리**: 클라이언트가 쿼리를 마음대로 짜므로 `comments { author { posts { comments { ... } } } }`처럼 깊게 중첩해 서버를 괴롭힐 수 있다. 깊이·복잡도 제한을 건다.

**⑤ 권한 검사가 필드 단위로 흩어진다**: REST는 URL 단위로 막으면 됐지만 GraphQL은 "이 필드는 본인만" 같은 규칙을 리졸버마다 신경 써야 한다.

## gRPC: 함수 호출처럼 쓰는 서버 간 통신

### .proto = 계약, 여기서 코드가 생성된다

```proto
syntax = "proto3";
package board.v1;

option java_multiple_files = true;
option java_package = "com.example.board.grpc";

service PostService {
  rpc GetPost (GetPostRequest) returns (PostReply);
  rpc ListPosts (ListPostsRequest) returns (stream PostReply);   // 서버 스트리밍
}

message GetPostRequest { int64 id = 1; }
message ListPostsRequest { int32 page = 1; int32 size = 2; }

message PostReply {
  int64 id = 1;          // 숫자 = 필드 번호. 바이너리에는 이름이 아니라 번호가 실린다
  int64 author_id = 2;
  string title = 3;
  string content = 4;
}
```

빌드하면 Java(그리고 Go, Python 등 다른 언어) 클래스가 자동 생성된다. **언어가 달라도 같은 계약**을 공유한다.

### 서버 구현 (grpc-java 생성 코드 기준)

```java
public class PostGrpcService extends PostServiceGrpc.PostServiceImplBase {

    private final PostRepository postRepository;

    public PostGrpcService(PostRepository postRepository) {
        this.postRepository = postRepository;
    }

    @Override
    public void getPost(GetPostRequest request, StreamObserver<PostReply> responseObserver) {
        postRepository.findById(request.getId()).ifPresentOrElse(
                post -> {
                    responseObserver.onNext(PostReply.newBuilder()
                            .setId(post.getId())
                            .setAuthorId(post.getAuthorId())
                            .setTitle(post.getTitle())
                            .setContent(post.getContent())
                            .build());
                    responseObserver.onCompleted();
                },
                () -> responseObserver.onError(
                        Status.NOT_FOUND.withDescription("게시글이 없습니다").asRuntimeException()));
    }
}
```

### 클라이언트 (다른 서비스에서 호출)

```java
// 생성된 stub으로 로컬 메서드처럼 호출한다. URL, JSON 파싱이 없다
PostReply reply = postStub.getPost(GetPostRequest.newBuilder().setId(1).build());
String title = reply.getTitle();
```

> ⚠️ 확인 필요: Spring Boot에 gRPC 서버를 붙이는 방법은 공식 Spring gRPC 프로젝트와 커뮤니티 starter(`grpc-spring-boot-starter`)가 있다. 설정 방법은 버전마다 달라서 사용할 때 공식 문서를 확인한다.

### gRPC 특징

- **HTTP/2 + Protobuf 바이너리**: JSON보다 작고 파싱이 빠르다. 연결 하나로 여러 요청을 동시에 보낸다(멀티플렉싱).
- **스트리밍 4종류**: 단일 요청·응답(Unary), 서버 스트리밍, 클라이언트 스트리밍, 양방향 스트리밍.
- **자체 Status Code**: `OK`, `INVALID_ARGUMENT`, `NOT_FOUND`, `ALREADY_EXISTS`, `PERMISSION_DENIED`, `UNAUTHENTICATED`, `UNAVAILABLE` 등. HTTP 400/404/409/403/401/503에 대응된다.
- **Deadline**: 클라이언트가 "이 시간 안에 답 없으면 포기"를 요청에 실어 보낸다. 서비스 호출이 여러 단계로 이어지는 MSA에서 유용하다.
- **브라우저 한계**: 브라우저는 gRPC가 요구하는 HTTP/2 제어를 직접 못 한다. gRPC-Web(또는 Connect)과 중계 프록시가 필요해서 React에서 직접 쓰는 경우는 드물다.
- **사람이 읽기 어렵다**: 바이너리라서 curl로 찔러보기 어렵다. `grpcurl` 같은 전용 도구를 쓴다.

## 한눈에 비교

| | REST | GraphQL | gRPC |
|---|---|---|---|
| 계약 | URL + DTO (OpenAPI 문서) | Schema (`.graphqls`) | `.proto` |
| 응답 모양 결정 | 서버 | **클라이언트** | 서버 (proto) |
| 엔드포인트 | 리소스마다 여러 개 | `/graphql` 하나 | 서비스·메서드 |
| 데이터 형식 | JSON (텍스트) | JSON (텍스트) | Protobuf (바이너리) |
| 전송 | HTTP/1.1, 2 | HTTP (주로 POST) | HTTP/2 |
| HTTP 캐시 | ✅ 잘 맞음 | ❌ 어려움 | ❌ |
| 에러 | HTTP Status | 200 + `errors` | gRPC Status |
| 스트리밍 | 제한적 (SSE 등) | Subscription | ✅ 기본 지원 |
| 브라우저 직접 호출 | ✅ | ✅ | ❌ (gRPC-Web 필요) |
| 학습·도구 난이도 | 낮음 | 중간 | 중간 |
| Spring | `@RestController` | `@QueryMapping`, `@SchemaMapping` | `*ImplBase` 상속 |

## 언제 무엇을

| 상황 | 선택 |
|---|---|
| 일반 웹 서비스, 외부 공개 API, CRUD 중심 | **REST** |
| 화면이 복잡하고 웹·iOS·Android가 서로 다른 필드를 원함 | **GraphQL** |
| FE 화면 변경 때마다 BE API를 새로 만드는 일이 반복됨 | **GraphQL** (또는 BFF) |
| MSA 내부 서버 간 호출, 낮은 지연, 많은 트래픽 | **gRPC** |
| 실시간 스트리밍 (위치 추적, 로그 수집) | **gRPC** 스트리밍 |
| Java, Go, Python 서비스가 섞여 있음 | **gRPC** (proto 하나로 각 언어 코드 생성) |

실무에서 흔한 조합은 **바깥은 REST(또는 GraphQL), 안쪽은 gRPC**다.

```text
[React / 모바일 앱]
      │  REST 또는 GraphQL (JSON, 브라우저 친화)
      ▼
[API Gateway / BFF (Spring Boot)]
      │  gRPC (바이너리, 빠름, 엄격한 계약)
      ▼
[주문 서비스]  [회원 서비스]  [결제 서비스]
```

## 실무 포인트

- 처음 시작한다면 **REST가 기본값**이다. GraphQL과 gRPC는 "REST로 이런 문제가 반복된다"는 구체적인 이유가 생겼을 때 도입한다.
- GraphQL 도입 시 체크: N+1(`@BatchMapping`), 쿼리 깊이 제한, 필드 단위 권한, `errors` 기반 모니터링.
- gRPC proto의 **필드 번호는 절대 바꾸거나 재사용하지 않는다.** 바이너리는 번호로 필드를 찾기 때문에 구버전 클라이언트가 엉뚱한 값을 읽는다. 필드를 지우면 `reserved 3;`으로 번호를 막아둔다.
- 세 방식 모두 **계약 파일(OpenAPI, Schema, proto)을 Git으로 관리**하고 리뷰한다. 계약이 곧 API다.

## 대화에서 나온 질문

**Q. 셋 중 뭐가 제일 좋은가?**
A. 우열이 아니라 **누가 데이터 모양을 정하고(서버 vs 클라이언트), 누구와 통신하느냐(브라우저 vs 서버)**의 차이다. 브라우저와 통신하는 일반 서비스는 REST, 화면 요구가 다양하면 GraphQL, 서버끼리는 gRPC가 자연스럽다.

## 다음에 공부할 것

- [ ] OpenAPI(Swagger)로 REST 계약 문서화: springdoc-openapi
- [ ] BFF(Backend For Frontend) 패턴
- [ ] WebSocket, SSE: 서버가 먼저 보내는 실시간 통신
