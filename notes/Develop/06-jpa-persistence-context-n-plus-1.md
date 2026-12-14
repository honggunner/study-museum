---
title: Develop 06 · JPA - 영속성 컨텍스트, @Transactional, N+1
date: 2026-12-15
category: Develop
tags: [JPA, Hibernate, Spring Data JPA, N+1, Transactional]
summary: save() 없이 UPDATE가 나가는 이유(변경 감지), @Transactional 프록시의 함정, 연관관계 매핑과 LAZY, N+1을 Fetch Join과 Batch Size로 막는 법, OSIV와 DTO 변환 위치.
---

## TL;DR

- **영속성 컨텍스트**는 트랜잭션 동안 JPA가 들고 있는 Entity 보관함이다. 보관함 안의 Entity는 필드만 바꿔도 커밋 때 **변경 감지**로 UPDATE된다.
- `@Transactional`은 **프록시**로 동작한다. 같은 클래스 내부 호출, Checked Exception, private 메서드에서는 기대대로 동작하지 않는다.
- 연관관계는 **전부 LAZY**. N+1은 단건 연관(`@ManyToOne`)은 **Fetch Join**, 컬렉션 + 페이징은 **`default_batch_fetch_size`**로 막는다.

## JPA란

| 방식 | 특징 |
|---|---|
| JDBC 직접 | SQL + ResultSet 파싱. 반복 코드가 많음 |
| MyBatis | SQL을 XML에 직접 쓰고 객체에 매핑. SQL 완전 통제 |
| **JPA (Hibernate)** | 객체를 다루면 SQL은 JPA가 만든다 |

- **JPA**: Java 표준 인터페이스(`@Entity`, `EntityManager`)
- **Hibernate**: JPA의 실제 구현체
- **Spring Data JPA**: `JpaRepository`만 선언하면 `findById`, `save` 등을 자동 생성

## 영속성 컨텍스트

```text
@Transactional 시작
  ┌──── 영속성 컨텍스트 (트랜잭션마다 하나) ────┐
  │ 1차 캐시: Post#1 → {title: "안녕"}          │
  │ 스냅샷:   Post#1 → {title: "안녕"}  ← 처음 읽은 순간의 복사본
  │ 쓰기 지연 SQL 저장소: [ ]                   │
  └─────────────────────────────────────────────┘
@Transactional 끝 → flush(스냅샷과 비교해 SQL 생성) → commit
```

### ① 변경 감지 (Dirty Checking)

```java
@Transactional
public PostResponse update(Long userId, Long id, PostUpdateRequest request) {
    Post post = findMyPost(userId, id);      // SELECT → 보관함 + 스냅샷
    post.update(request.title(), request.content());   // 자바 필드만 변경
    return PostResponse.from(post);
}   // 커밋 시 스냅샷과 비교 → UPDATE post SET ... WHERE id = ?
```

수정 API에서 `save()`를 부르지 않는 것이 JPA의 정석이다. `List`에서 꺼낸 객체를 고칠 때 다시 `add()`하지 않는 것과 같다.

### ② 1차 캐시와 동일성

같은 트랜잭션에서 `findById(1L)`를 두 번 부르면 SELECT는 한 번만 나가고 `a == b`가 `true`다. 트랜잭션이 끝나면 보관함도 사라지므로 요청 간 캐시는 아니다.

### ③ 쓰기 지연

`persist()`한 INSERT를 모아두었다가 커밋 때 보낸다.

> 예외: `@GeneratedValue(strategy = IDENTITY)`(AUTO_INCREMENT)는 ID를 알아야 하므로 `save()` 순간 바로 INSERT가 나간다.

### ④ Entity 상태

| 상태 | 의미 |
|---|---|
| 비영속 | `new Post(...)` 직후. JPA가 모름 |
| **영속** | 보관함 안. 변경 감지 대상 |
| 준영속 | 트랜잭션이 끝난 뒤. 고쳐도 반영 안 됨 |
| 삭제 | `delete()` 호출 후 |

```java
public void rename(Long id, String title) {     // ❌ @Transactional 없음
    Post post = postRepository.findById(id).orElseThrow();   // findById의 짧은 트랜잭션이 끝나면 준영속
    post.update(title, null);                                // 반영 안 됨. 에러도 안 남
}
```

## @Transactional

```text
Controller ──▶ [PostService 프록시] ──▶ [진짜 PostService]
                트랜잭션 시작              메서드 실행
                정상 → commit / RuntimeException → rollback
```

**함정**
1. **같은 클래스 내부 호출**(`this.inner()`)은 프록시를 안 거쳐서 트랜잭션이 안 걸린다. 바깥 메서드에 걸거나 클래스를 분리한다.
2. **Checked Exception은 기본적으로 롤백 안 된다.** RuntimeException과 Error만 롤백. 필요하면 `rollbackFor = Exception.class`.
3. **private 메서드**에는 안 걸린다.

**`readOnly = true`**: 변경 감지용 스냅샷을 만들지 않고 flush하지 않아 가볍다. 클래스에 `@Transactional(readOnly = true)`, 쓰기 메서드에만 `@Transactional`을 덮어쓰는 패턴을 쓴다.

## 연관관계 매핑

```java
@Entity
public class Post {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY)       // 글 N : 작성자 1
    @JoinColumn(name = "author_id")
    private User author;

    @OneToMany(mappedBy = "post", cascade = CascadeType.ALL, orphanRemoval = true)
    private List<Comment> comments = new ArrayList<>();

    public void addComment(Comment comment) {   // 연관관계 편의 메서드
        comments.add(comment);
        comment.setPost(this);                  // 주인 쪽에 값을 넣어야 DB에 반영
    }
}

@Entity
public class Comment {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "post_id")            // FK가 있는 쪽 = 연관관계의 주인
    private Post post;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "author_id")
    private User author;

    private String content;
}
```

- **연관관계의 주인**: FK가 있는 쪽(`@ManyToOne`). `mappedBy` 쪽은 읽기 전용 거울이라 거기에 add해도 DB에 반영되지 않는다.
- **양방향은 필요할 때만.** 기본은 `@ManyToOne` 단방향. 양방향은 관리 부담과 JSON 무한 루프의 원인이 된다 (응답은 DTO로).
- **cascade, orphanRemoval**은 글과 댓글처럼 생명주기를 완전히 같이 할 때만. `User`에 걸면 글 삭제 시 계정까지 지워진다.
- **LAZY**: 연관 객체 자리에 프록시를 두고 실제로 쓸 때 SELECT. `@ManyToOne`의 기본값은 EAGER라서 **직접 LAZY를 써줘야** 한다.

## N+1 문제

```java
postRepository.findAll().stream()
        .map(p -> new PostListItem(p.getId(), p.getTitle(), p.getAuthor().getEmail()))
        .toList();
```

```sql
SELECT * FROM post;                   -- 1번 (글 20개)
SELECT * FROM users WHERE id = 1;     -- 글마다 1번씩
SELECT * FROM users WHERE id = 2;
...                                   -- N번
```

EAGER로 바꿔도 해결되지 않는다. `findAll()`의 JPQL은 Post만 가져온 뒤, EAGER를 채우려고 똑같이 N번 조회한다. 필요 없는 화면에서도 항상 발생해 더 나쁘다.

### 해결

```java
// ① Fetch Join: 단건 연관
@Query("SELECT p FROM Post p JOIN FETCH p.author")
List<Post> findAllWithAuthor();

// ② @EntityGraph: 어노테이션으로 같은 효과 (LEFT JOIN)
@EntityGraph(attributePaths = "author")
@Query("SELECT p FROM Post p")
Page<Post> findAllWithAuthor(Pageable pageable);
```

```yaml
# ③ Batch Size: 컬렉션 + 페이징
spring:
  jpa:
    properties:
      hibernate:
        default_batch_fetch_size: 100
```

```sql
SELECT * FROM post LIMIT 20;
SELECT * FROM comment WHERE post_id IN (1, 2, ..., 20);   -- N번이 1번으로
```

| 상황 | 해결 |
|---|---|
| `@ManyToOne`, `@OneToOne` | Fetch Join 또는 `@EntityGraph` (페이징과 같이 써도 안전) |
| `@OneToMany` + 페이징 | `default_batch_fetch_size`. **컬렉션 Fetch Join + 페이징은 금지** (행이 뻥튀기되어 Hibernate가 전체를 메모리에 올려 페이징한다 → OOM 위험) |
| 기본 설정 | 전부 LAZY + `default_batch_fetch_size: 100` |

> Fetch Join과 `Page`를 같이 쓸 때 count 쿼리 자동 생성이 실패하면 `@Query(value = "...", countQuery = "SELECT count(p) FROM Post p")`로 따로 적는다.

## OSIV와 LazyInitializationException

`spring.jpa.open-in-view`(기본 true)가 켜져 있으면 영속성 컨텍스트가 HTTP 응답 끝까지 살아 있다. Controller에서도 LAZY 로딩이 되지만 **DB 커넥션을 응답이 끝날 때까지 붙잡고**, 쿼리가 어디서 나가는지 추적하기 어렵다.

`false`로 끄면 트랜잭션 밖에서 LAZY 필드를 건드릴 때 `LazyInitializationException`이 난다. 해결은 **Service 트랜잭션 안에서 DTO 변환을 끝내고 반환**하는 것.

```text
[Controller]  ← DTO만 받음
[Service]     ← @Transactional 안에서 Entity 조회 → 연관관계 로딩 → DTO 변환
[Repository]
```

API 계약 관점(Develop 02)과 JPA 관점 모두 "Entity를 Controller 밖으로 내보내지 말라"는 같은 결론이다.

## 실무 포인트

- **SQL 로그를 보면서 개발한다.** `show-sql`은 파라미터가 `?`로 나오므로 p6spy 같은 도구로 실제 값까지 본다. N+1은 로그를 안 보면 모른다.
- `ddl-auto`는 개발용. 운영은 `validate`/`none` + Flyway·Liquibase로 스키마 버전 관리.
- Entity에 `@Setter`를 열지 않는다. `post.update(...)`처럼 의미 있는 메서드로만 상태를 바꾼다.
- 기본 생성자는 `@NoArgsConstructor(access = AccessLevel.PROTECTED)`. JPA 프록시에는 필요하지만 외부에서 빈 객체를 막 만들지 못하게.
- 복잡한 목록, 동적 검색, 통계는 JPA를 고집하지 않는다. QueryDSL이나 네이티브 SQL. "등록·수정·단건은 JPA, 복잡한 조회는 QueryDSL"이 흔한 조합.

## 대화에서 나온 질문

**Q. 게시판 수정 코드에서 save()를 안 했는데 왜 DB에 반영되나?**
A. `@Transactional` 안에서 `findById`로 꺼낸 Entity는 영속 상태다. 커밋 직전 flush 때 JPA가 처음 읽은 스냅샷과 현재 값을 비교해 바뀐 필드가 있으면 UPDATE를 만든다(변경 감지).

**Q. @ManyToOne을 EAGER로 하면 N+1이 해결되지 않나?**
A. 안 된다. JPQL은 EAGER 설정을 무시하고 일단 Post만 조회한 뒤, EAGER를 채우려고 작성자를 하나씩 조회한다. 오히려 작성자가 필요 없는 화면에서도 항상 N번 조회가 나간다.

## 셀프 체크

1. `@Transactional` 없이 `findById` 후 필드를 바꾸면 DB에 반영될까?
2. `this.method()`로 부른 `@Transactional`이 동작하지 않는 이유는?
3. 글 목록(페이징)에 작성자 이메일과 댓글 수를 같이 보여주려면 각각 어떻게 N+1을 막나?
4. `open-in-view: false`에서 `LazyInitializationException`이 나면 어디를 고치나?

## 다음에 공부할 것

- [x] 동시성과 트랜잭션 → Develop 07
- [ ] QueryDSL로 동적 검색 조건 목록 만들기
- [ ] Flyway로 스키마 마이그레이션
