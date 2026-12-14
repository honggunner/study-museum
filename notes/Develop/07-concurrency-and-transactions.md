---
title: Develop 07 · 동시성과 트랜잭션 - 재고 1개를 100명이 주문하면
date: 2026-12-15
category: Develop
tags: [동시성, 트랜잭션, 락, 멱등성, Spring]
summary: @Transactional은 락이 아니다. Lost Update의 원리와 원자적 UPDATE, 비관적 락, 낙관적 락, Redis 분산 락, Idempotency-Key와 Unique 제약, 외부 API를 트랜잭션 밖으로 빼는 설계까지.
---

## TL;DR

- 동시 요청은 기본값이다. **`@Transactional`은 원자성을 보장할 뿐 락이 아니다.** 읽고-계산하고-덮어쓰면 Lost Update가 난다.
- 숫자 증감은 **원자적 UPDATE**, 충돌이 잦으면 **비관적 락**, 드물면 **낙관적 락**, DB 행이 아닌 자원은 **분산 락**.
- 중복 요청은 **Idempotency-Key + DB Unique 제약**. 외부 API와 메일은 **트랜잭션 밖으로** 뺀다.

## 문제: Lost Update

```java
@Transactional
public OrderResponse order(Long userId, Long productId, int quantity) {
    Product product = productRepository.findById(productId).orElseThrow();
    product.decrease(quantity);          // stock < quantity면 예외, 아니면 stock -= quantity
    Order order = orderRepository.save(new Order(userId, product, quantity));
    return OrderResponse.from(order);
}
```

```text
시간  요청 A                              요청 B
t1   SELECT stock → 1
t2                                       SELECT stock → 1   (A 커밋 전)
t3   stock = 0
t4                                       stock = 0
t5   UPDATE SET stock = 0, 주문, COMMIT
t6                                       UPDATE SET stock = 0, 주문, COMMIT
→ 재고 0, 주문 2건 (초과 판매)
```

원인
- Spring은 요청마다 다른 스레드에서 **같은 싱글톤 Service**를 실행한다.
- `@Transactional`은 다른 트랜잭션이 같은 데이터를 읽는 것을 막지 않는다.
- 변경 감지는 `stock = stock - 1`이 아니라 `stock = 0`이라는 **절대값**으로 UPDATE한다.

## 트랜잭션 기초

**ACID**: 원자성(전부 아니면 전무), 일관성(제약 만족), **격리성(간섭 정도)**, 지속성(커밋되면 남음).

| 격리 수준 | Dirty Read | Non-Repeatable Read | Phantom Read |
|---|---|---|---|
| READ UNCOMMITTED | 발생 | 발생 | 발생 |
| READ COMMITTED | 방지 | 발생 | 발생 |
| REPEATABLE READ | 방지 | 방지 | DB마다 다름 |
| SERIALIZABLE | 방지 | 방지 | 방지 |

- 기본값: MySQL(InnoDB) REPEATABLE READ, PostgreSQL READ COMMITTED.
- 격리 수준을 SERIALIZABLE로 올리는 것은 정답이 아니다. 전체가 느려지고 DB마다 동작이 달라 예측이 어렵다. **기본값을 유지하고 문제 지점에만 콕 집어 해결**한다.

## ① 원자적 UPDATE

```java
@Modifying(clearAutomatically = true)
@Query("""
        UPDATE Product p
           SET p.stock = p.stock - :quantity
         WHERE p.id = :id
           AND p.stock >= :quantity
        """)
int decreaseStock(@Param("id") Long id, @Param("quantity") int quantity);
```

```java
int updated = productRepository.decreaseStock(productId, quantity);
if (updated == 0) {
    throw new ApiException(HttpStatus.CONFLICT, "OUT_OF_STOCK", "재고가 부족합니다");
}
```

- UPDATE는 DB가 행 락을 건다. 뒤 요청은 대기했다가 **최신 값으로** 조건을 다시 확인한다.
- 조건 검사와 차감이 SQL 한 줄 안에서 일어나 끼어들 틈이 없다.
- `clearAutomatically`: 벌크 UPDATE는 영속성 컨텍스트를 거치지 않으므로 실행 후 보관함을 비워 옛날 값을 없앤다.
- 재고, 포인트, 좋아요 수처럼 **숫자 증감은 1순위**. 판단 로직이 복잡하면 표현하기 어렵다.

## ② 비관적 락

```java
@Lock(LockModeType.PESSIMISTIC_WRITE)
@QueryHints(@QueryHint(name = "jakarta.persistence.lock.timeout", value = "3000"))
@Query("SELECT p FROM Product p WHERE p.id = :id")
Optional<Product> findByIdForUpdate(@Param("id") Long id);   // SELECT ... FOR UPDATE
```

```java
@Transactional
public OrderResponse order(Long userId, Long productId, int quantity) {
    Product product = productRepository.findByIdForUpdate(productId).orElseThrow();   // 락 획득
    product.decrease(quantity);     // 기존 도메인 로직 그대로
    ...
}                                   // 커밋 시 락 해제
```

- 장점: 기존 Entity 로직을 그대로 쓰면서 확실히 막는다. 충돌이 잦아도 순서대로 처리.
- 주의: 락 동안 다른 요청은 대기 → **트랜잭션을 짧게**, 안에서 외부 API 호출 금지.
- **데드락**: 여러 행을 잠글 때는 항상 같은 순서(ID 오름차순)로.
- **타임아웃 필수**. 없으면 대기가 쌓여 스레드·커넥션 풀이 고갈된다.

## ③ 낙관적 락

```java
@Version
private Long version;
```

```sql
UPDATE product SET stock = 0, version = 6 WHERE id = 1 AND version = 5;
-- 0행 변경이면 ObjectOptimisticLockingFailureException
```

충돌을 막는 게 아니라 **감지**한다. 감지 후 처리:

**사람이 판단해야 하면 409** (게시글, 위키 동시 수정)

```java
@ExceptionHandler(ObjectOptimisticLockingFailureException.class)
public ResponseEntity<ErrorResponse> handleConflict() {
    return ResponseEntity.status(HttpStatus.CONFLICT)
            .body(new ErrorResponse("CONFLICT", "다른 사용자가 먼저 수정했습니다. 새로고침 후 다시 시도하세요"));
}
```

**다시 하면 되면 재시도** (트랜잭션 바깥 Facade에서)

```java
@Component
@RequiredArgsConstructor
public class OrderFacade {
    private final OrderService orderService;

    public OrderResponse order(Long userId, Long productId, int quantity) {
        for (int attempt = 1; attempt <= 3; attempt++) {
            try {
                return orderService.order(userId, productId, quantity);   // 매번 새 트랜잭션
            } catch (ObjectOptimisticLockingFailureException e) {
                if (attempt == 3) throw new ApiException(HttpStatus.CONFLICT, "BUSY", "잠시 후 다시 시도해 주세요");
            }
        }
        throw new IllegalStateException();
    }
}
```

같은 트랜잭션 안에서 재시도하면 영속성 컨텍스트에 옛 version이 남아 계속 실패한다. 그래서 별도 클래스에서 새로 호출한다.

| | 비관적 락 | 낙관적 락 |
|---|---|---|
| 방식 | 읽을 때 잠금 | 저장할 때 version 비교 |
| 충돌 시 | 기다림 | 실패 후 처리 |
| 어울리는 곳 | 충돌이 잦음 (선착순, 인기 상품) | 충돌이 드묾 (게시글·설정 수정) |

선착순에 낙관적 락을 쓰면 99명 실패 → 재시도 → 98명 실패…의 **재시도 폭주**가 난다.

## ④ synchronized와 분산 락

`@Transactional` 메서드에 `synchronized`를 붙이면 안 되는 이유:
1. 프록시 구조상 **synchronized가 커밋보다 먼저 풀린다.** 다음 스레드가 커밋 전 값을 읽는다.
2. `synchronized`는 **JVM 하나 안에서만** 동작한다. 서버가 여러 대면 무의미하다.

먼저 기억할 것: **DB 락(①~③)은 서버가 여러 대여도 동작한다.** 모든 서버가 같은 DB를 보기 때문이다. 분산 락은 잠글 대상이 DB 행이 아니거나(외부 API, 여러 DB, 파일), DB에 락 부하를 주기 싫을 때 쓴다.

```java
@Component
@RequiredArgsConstructor
public class OrderLockFacade {
    private final RedissonClient redissonClient;
    private final OrderService orderService;          // @Transactional은 이 안에

    public OrderResponse order(Long userId, Long productId, int quantity) {
        RLock lock = redissonClient.getLock("lock:product:" + productId);
        try {
            if (!lock.tryLock(3, 10, TimeUnit.SECONDS)) {      // 최대 3초 대기, 10초 후 자동 해제
                throw new ApiException(HttpStatus.CONFLICT, "BUSY", "주문이 몰리고 있습니다");
            }
            return orderService.order(userId, productId, quantity);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "INTERRUPTED", "다시 시도해 주세요");
        } finally {
            if (lock.isHeldByCurrentThread()) lock.unlock();
        }
    }
}
```

**순서: 락 획득 → 트랜잭션 시작 → 커밋 → 락 해제.** 락을 트랜잭션 바깥에서 잡아야 커밋 전에 락이 풀리는 문제를 피한다.

> ⚠️ 자동 해제 시간보다 작업이 길면 작업 중 락이 풀린다. Redisson은 해제 시간을 지정하지 않으면 작업 중 자동 연장(watchdog)하는 방식도 있다.

## ⑤ 멱등성: Idempotency-Key + Unique 제약

```jsx
// React: 화면에서 한 번 생성, 재시도·더블클릭에도 같은 키
const [idempotencyKey] = useState(() => crypto.randomUUID());

await api('/orders', {
  method: 'POST',
  body: { productId, quantity: 1 },
  headers: { 'Idempotency-Key': idempotencyKey },   // client.js에 headers 옵션 추가 필요
});
```

```java
@Entity
@Table(uniqueConstraints = @UniqueConstraint(columnNames = {"user_id", "idempotency_key"}))
public class Order { ... }

@Transactional
public OrderResponse order(Long userId, String idempotencyKey, OrderRequest request) {
    return orderRepository.findByUserIdAndIdempotencyKey(userId, idempotencyKey)
            .map(OrderResponse::from)                         // 이미 처리됨 → 같은 결과 반환
            .orElseGet(() -> createOrder(userId, idempotencyKey, request));
}

@ExceptionHandler(DataIntegrityViolationException.class)       // 동시에 통과한 중복 → Unique 위반
public ResponseEntity<ErrorResponse> handleDuplicate() {
    return ResponseEntity.status(HttpStatus.CONFLICT)
            .body(new ErrorResponse("DUPLICATE_REQUEST", "이미 처리 중인 요청입니다"));
}
```

| 방어선 | 위치 | 막는 것 |
|---|---|---|
| 1차 | React `disabled` | 일반 더블클릭 |
| 2차 | 같은 키면 기존 결과 반환 | 네트워크 재시도, 재전송 |
| 3차 | **DB Unique 제약** | 2차를 동시에 통과한 요청 |

**DB Unique 제약은 동시성의 최후 방어선**이다. 회원가입 `existsByEmail()` 검사도 동시 요청에는 뚫리므로 `email`에 unique를 꼭 건다.

## ⑥ 트랜잭션 범위 설계

```java
// ❌ 외부 API를 트랜잭션 안에서
@Transactional
public void order(...) {
    Product product = productRepository.findByIdForUpdate(id).orElseThrow();
    product.decrease(1);
    paymentClient.pay(...);      // 3초 동안 락·커넥션 점유. 결제 후 커밋 실패하면 결제는 취소 안 됨
    mailClient.send(...);        // 메일 실패로 주문까지 롤백
}
```

```text
① [트랜잭션 1] 재고 차감 + 주문 생성(PENDING) → 커밋
② [트랜잭션 밖] 결제 API 호출
③ [트랜잭션 2] 성공 → PAID / 실패 → CANCELLED + 재고 복구
④ [커밋 이후] 메일 발송
```

```java
@Transactional
public void completeOrder(Long orderId) {
    Order order = orderRepository.findById(orderId).orElseThrow();
    order.markPaid();
    eventPublisher.publishEvent(new OrderPaidEvent(orderId));
}

@Component
public class OrderMailListener {
    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)   // 커밋 성공 후에만
    public void sendMail(OrderPaidEvent event) {
        mailClient.send(...);
    }
}
```

실패 기록처럼 **바깥이 롤백돼도 남겨야 하는** 작업은 `@Transactional(propagation = Propagation.REQUIRES_NEW)`를 **다른 클래스**에 둔다.

## 상황별 선택

| 상황 | 1순위 |
|---|---|
| 숫자 증감 | 원자적 UPDATE |
| 복잡한 판단 + 충돌 잦음 | 비관적 락 + 타임아웃 |
| 충돌 드묾 | 낙관적 락 (`@Version`) + 409 또는 재시도 |
| DB 행이 아닌 자원, DB 부하 분산 | Redis 분산 락 (트랜잭션 바깥) |
| 중복 요청 | Idempotency-Key + Unique 제약 |
| 절대 중복 금지 규칙 | DB Unique 제약은 항상 함께 |
| 외부 API, 메일 | 트랜잭션 밖으로, `AFTER_COMMIT` 이벤트 |

## 대화에서 나온 질문

**Q. 서버가 여러 대면 무조건 Redis 분산 락이 필요한가?**
A. 아니다. 비관적 락, 낙관적 락, 원자적 UPDATE는 모두 DB가 처리하므로 서버 수와 상관없이 동작한다. 분산 락은 잠글 대상이 DB 행이 아니거나 DB 락 부하를 피하고 싶을 때 쓴다. 서버가 여러 대일 때 안 되는 것은 `synchronized`다.

**Q. `@Transactional`을 붙였는데 왜 초과 판매가 나나?**
A. 트랜잭션은 "한 묶음으로 커밋/롤백"을 보장할 뿐, 다른 트랜잭션이 같은 값을 동시에 읽는 것을 막지 않는다. 두 요청이 같은 재고를 읽고 각자 계산한 값으로 덮어쓰면 Lost Update가 난다.

## 셀프 체크

1. 원자적 UPDATE(`WHERE stock >= :quantity`)가 락을 직접 안 걸어도 안전한 이유는?
2. 선착순 100개 이벤트에 낙관적 락을 쓰면?
3. Redis 분산 락을 `@Transactional` 메서드 안에서 잡고 풀면 어떤 문제가?
4. `existsByEmail()` 검사를 했는데 같은 이메일 계정이 2개 생겼다. 원인과 해결은?

## 다음에 공부할 것

- [ ] 테스트 코드: `@WebMvcTest`, `@DataJpaTest`, `@SpringBootTest`
- [ ] 동시성 테스트: `ExecutorService` + `CountDownLatch`로 100명 동시 주문 검증
