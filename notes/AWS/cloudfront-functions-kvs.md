---
title: CloudFront Functions + KeyValueStore — Redirect 테이블과 엣지 JWT 검증
date: 2026-12-08
category: AWS
tags: [CloudFront Functions, KeyValueStore, JWT, Edge Computing, GitOps]
summary: CloudFront Functions와 KVS로 redirect 테이블과 HS256 JWT 검증을 엣지에서 처리한다. 실행 모델과 제약, KVS 데이터 설계, header 위조와 캐시 섞임 함정, cf.fetch 패턴, test-function 기반 CI와 Terraform 배포까지 정리한다.
---

## TL;DR
- Viewer Request 함수는 **캐시 조회보다 먼저, 매 요청** 실행된다. 그래서 캐시된 콘텐츠에도 인증을 걸 수 있다. Behavior 하나에 이벤트당 함수는 1개뿐이라 **redirect와 인증은 함수 하나로 합친다.**
- KVS는 **코드와 데이터를 분리**한다. redirect 규칙과 JWT key를 함수 재배포 없이 바꾸고, GitOps 파이프라인으로 관리한다.
- 순서는 **신원 header 삭제 → redirect → 인증**이다. 사용자 정보를 header로 넘길 때는 cache key와 맞물리는 캐시 섞임 사고를 반드시 막는다.

## 1. 실행 모델

```text
Viewer ──► [Viewer Request 함수] ──► Cache 조회 ──► (MISS) ──► Origin
       ◄── [Viewer Response 함수] ◄──────────────────────────┘
```

- 함수가 응답을 직접 반환하면(redirect, 401) origin에도 캐시에도 가지 않는다. 이 응답은 CloudFront가 캐시하지 않는다.
- 같은 behavior의 viewer-request에 CloudFront Function과 Lambda@Edge를 함께 붙일 수 없다.

| 항목 | 값 | 운영상 의미 |
| --- | --- | --- |
| 런타임 | `cloudfront-js-2.0` | KVS, async/await를 쓰려면 2.0이 필요하다 |
| 코드 크기 | 10 KB | 외부 라이브러리를 번들할 수 없다 |
| 메모리 | 2 MB | 큰 테이블은 KVS로 뺀다 |
| 실행 시간 | `ComputeUtilization` 지표로 측정 | 100을 넘으면 throttle |
| 내장 모듈 | `crypto`(hash, HMAC), `Buffer`, `querystring`, `cloudfront` | RSA 검증은 공식 문서에 없다 |
| 처리하지 않은 예외 | viewer에게 503 | 모든 `await`를 try/catch로 감싼다 |
| 로그 | `console.log` → us-east-1의 CloudWatch Logs | 토큰 원문은 절대 찍지 않는다 |

## 2. KeyValueStore

| 항목 | 값 |
| --- | --- |
| 전체 크기 | 5 MB |
| key / value | 512 byte / 1 KB (value는 문자열. JSON은 `format: 'json'`으로 읽는다) |
| 함수당 연결 | KVS 1개 (KVS 하나를 여러 함수가 공유할 수 있다) |
| 함수에서 | 읽기만 가능. 쓰기는 API, CLI, IaC로만 |
| 반영 | eventually consistent. 몇 초 안에 전 엣지에 퍼진다 |
| 없는 key 조회 | `get()`이 예외를 던진다 → try/catch 필수 |

> ⚠️ 확인 필요: KVS 크기 한도와 key·value 길이, `update-keys` 한 번에 보낼 수 있는 key 수는 공식 Quotas 페이지에서 확인할 것.

```js
import cf from 'cloudfront';
const kvs = cf.kvs('<KVS_ID>');           // ARN이 아니라 ID

async function kvsGet(key, format = 'string') {
  try { return await kvs.get(key, { format }); }
  catch (e) { return null; }               // key 없음 → null
}
```

## 3. Redirect 테이블

시나리오: 문서 사이트를 개편해서 옛 URL 수천 개를 새 URL로 보내야 하고, 규칙이 수시로 추가된다.

| key | value |
| --- | --- |
| `/docs/install` | `{"to":"/guide/setup","code":301}` |
| `/event` | `{"to":"https://example.com/2026-winter","code":302}` |
| `prefix:/blog/` | `{"to":"/news/","code":301,"keepRest":true}` |

- KVS는 exact lookup만 지원한다. prefix 규칙은 key 이름에 `prefix:`를 붙이고, 경로를 한 단계씩 올라가며 찾는다.
- 한 KVS를 여러 용도로 쓸 거라면 namespace를 정한다(`prefix:`, `jwt:`, `flag:`).

## 4. JWT 검증 (HS256)

시나리오: `/private/*` 파일은 로그인한 사용자만 봐야 한다. 자체 인증 서비스가 HS256 토큰을 발급해 `token` cookie에 넣는다.

보안 포인트:
1. **`alg` 고정**: header의 alg를 믿고 분기하면 `alg: none` 공격에 뚫린다. HS256 하나만 받는다.
2. **`kid`로 key rotation**: 새 key `jwt:k-2027-01`을 KVS에 넣고, 인증 서비스가 새 kid로 발급을 시작하고, 토큰 최대 수명이 지난 뒤 옛 key를 지운다. 함수를 다시 배포하지 않아도 된다.
3. **KVS는 secret store가 아니다**: `cloudfront-keyvaluestore:GetKey`/`ListKeys` 권한이 있으면 값을 읽을 수 있다. IAM을 좁히고, 원본은 Secrets Manager에 두고 파이프라인이 주입한다. Terraform에 평문으로 넣으면 state에 남는다.
4. **폐기(revocation)가 안 된다**: 로컬 검증은 탈취된 토큰을 만료 전에 막지 못한다. 토큰 수명을 짧게(5~15분) 두고, 꼭 필요하면 `cf.fetch()`로 2차 확인한다.
5. 서명 비교는 **constant-time**으로 하고, `exp`·`nbf`에는 시계 오차(30초 정도)를 허용한다.

### RS256(Cognito, OIDC IdP 토큰)을 검증해야 할 때

| 선택지 | 특징 |
| --- | --- |
| Lambda@Edge | 공식적으로 확실한 경로. 비용과 지연이 크다 |
| `cf.fetch()` → 인가 서비스 | 검증을 origin 쪽에 맡긴다. 폐기도 가능하다 |
| 엣지용 HS256 토큰으로 교환 | 로그인 시 IdP 토큰을 검증하고 짧은 HS256 토큰을 따로 발급한다. 흔한 절충안 |
| Functions의 WebCrypto로 RS256 | 아래 확인 필요 |

> ⚠️ 확인 필요: `aws-jwt-verify` 저장소의 제안·PR에서 runtime 2.0의 WebCrypto로 RSA·EC 서명을 검증할 수 있다고 언급한다. 공식 문서로는 확인되지 않았으니 운영에 쓰기 전에 직접 검증할 것.

## 5. 캐시와 맞물리는 함정

검증한 뒤 origin에 사용자 정보를 `x-user-id` header로 넘길 때 생기는 두 가지 사고:

| 사고 | 원인 | 대응 |
| --- | --- | --- |
| header 위조 | 인증을 건너뛰는 경로에서 공격자가 직접 보낸 `x-user-id`가 origin에 도착 | 함수 맨 앞에서 신원 header를 **무조건 삭제**하고, 검증에 성공했을 때만 붙인다 |
| 캐시 섞임 | origin이 `x-user-id`로 응답을 개인화하는데 그 값이 cache key에 없어서, A의 응답이 B에게 나감 | 개인화되는 경로는 `CachingDisabled`로 두고 Origin Request Policy로 header를 넘긴다 |

모두에게 같은 파일이면 **"인증은 엣지에서, 캐시는 공유"**가 성립한다. 이 패턴의 가장 큰 장점이므로, 콘텐츠가 이 조건을 만족하는지 먼저 판단한다.

## 6. `cf.fetch()` 패턴 (2026-11 신규)

| 제약 | 내용 |
| --- | --- |
| 대상 | 같은 distribution의 origin만. origin ID + path로 지정하고 임의 URL은 불가 |
| 횟수 | 함수 호출 1번당 network call 1번 (`cf.fetch` + `cf.beacon` 합산) |
| 타임아웃 | 1초 (origin 설정보다 우선) |
| 테스트 | `TestFunction` API나 콘솔 Test에서는 TypeError. staging distribution에서 검증 |
| 요금제 | flat-rate Free 플랜에서는 사용 불가 |
| 비용 | 100만 건당 $0.10 추가 |

설계 원칙:
- **fail closed**: 인가 서비스가 죽으면 차단한다.
- 하이브리드: 로컬 JWT 검증을 1차로 하고, 민감한 경로만 `cf.fetch()`로 2차 확인한다.
- 인가 origin은 VPC Origin 뒤 internal ALB로 두어 외부에서 직접 부를 수 없게 한다.

> ⚠️ 확인 필요: `cf.fetch()`의 옵션 이름(`includeBody` 등)은 막 나온 기능이라 공식 Developer Guide를 기준으로 할 것.

## 실습 / 예시

### 함수 전체 (redirect + JWT)

```js
import cf from 'cloudfront';
import crypto from 'crypto';

const kvs = cf.kvs('<KVS_ID>');
const IDENTITY_HEADERS = ['x-user-id', 'x-user-role'];

async function kvsGet(key, format = 'string') {
  try { return await kvs.get(key, { format }); }
  catch (e) { return null; }
}

// ---------- redirect ----------
function normalize(uri) {
  return uri.length > 1 && uri.endsWith('/') ? uri.slice(0, -1) : uri;
}

function buildQuery(q) {
  const parts = [];
  for (const k in q) {
    const v = q[k];
    const vals = v.multiValue ? v.multiValue.map(m => m.value) : [v.value];
    for (const x of vals) parts.push(x === '' ? k : `${k}=${x}`);
  }
  return parts.length ? '?' + parts.join('&') : '';
}

function redirect(to, code) {
  return {
    statusCode: code,
    statusDescription: code === 301 ? 'Moved Permanently' : 'Found',
    headers: { location: { value: to } },
  };
}

async function findRedirect(req) {
  const path = normalize(req.uri);

  const exact = await kvsGet(path, 'json');
  if (exact) return redirect(exact.to + buildQuery(req.querystring), exact.code || 301);

  // prefix: 최대 3단계까지만 (compute 예산)
  const segs = path.split('/').filter(Boolean);
  for (let i = Math.min(segs.length, 3); i >= 1; i--) {
    const prefix = '/' + segs.slice(0, i).join('/') + '/';
    const rule = await kvsGet('prefix:' + prefix, 'json');
    if (rule) {
      const rest = rule.keepRest ? path.slice(prefix.length) : '';
      return redirect(rule.to + rest + buildQuery(req.querystring), rule.code || 301);
    }
  }
  return null;
}

// ---------- JWT (HS256) ----------
function b64url(s) {
  return s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function decodeSeg(seg) {
  let s = seg.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return JSON.parse(Buffer.from(s, 'base64').toString('utf8'));
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function verifyJwt(token, now) {
  const parts = (token || '').split('.');
  if (parts.length !== 3) return null;
  const [h, p, sig] = parts;

  let header, payload;
  try { header = decodeSeg(h); payload = decodeSeg(p); } catch (e) { return null; }

  if (header.alg !== 'HS256' || !header.kid) return null;

  const secret = await kvsGet('jwt:' + header.kid);
  if (!secret) return null;

  const expected = b64url(
    crypto.createHmac('sha256', secret).update(h + '.' + p).digest('base64'));
  if (!safeEqual(expected, sig)) return null;

  const skew = 30;
  if (typeof payload.exp !== 'number' || payload.exp < now - skew) return null;
  if (payload.nbf && payload.nbf > now + skew) return null;
  return payload;
}

// ---------- handler ----------
async function handler(event) {
  const req = event.request;

  // 0) 신원 header 위조 방지
  for (const h of IDENTITY_HEADERS) delete req.headers[h];

  // 1) redirect (인증 전: 옛 URL에 401이 뜨지 않게)
  const r = await findRedirect(req);
  if (r) return r;

  // 2) 보호 경로만 인증
  if (req.uri.startsWith('/private/')) {
    const token = req.cookies.token && req.cookies.token.value;
    const claims = await verifyJwt(token, Math.floor(Date.now() / 1000));
    if (!claims) return redirect('/login?next=' + encodeURIComponent(req.uri), 302);
    req.headers['x-user-id'] = { value: String(claims.sub) };
  }
  return req;
}
```

> ⚠️ 확인 필요: runtime 2.0에서 `Buffer`를 전역으로 쓸 수 있는지, `crypto`를 `import`로 불러오는지 `require`로 불러오는지는 공식 문서로 확인하지 못했다. 배포 전에 `test-function`으로 확인할 것.

### KVS 데이터를 GitOps로 관리

```text
repo/edge/redirects.json ──PR 리뷰──► CI: 형식·redirect 루프 검사
                                       └► diff 계산 → update-keys (puts/deletes)
```

```bash
ETAG=$(aws cloudfront-keyvaluestore describe-key-value-store \
  --kvs-arn "$KVS_ARN" --query ETag --output text)

aws cloudfront-keyvaluestore update-keys --kvs-arn "$KVS_ARN" --if-match "$ETAG" \
  --puts file://puts.json --deletes file://deletes.json
```

`--if-match ETag`는 optimistic locking이다. 파이프라인 두 개가 동시에 쓰면 하나가 실패하므로 재시도 로직을 둔다.

### 함수 배포와 테스트 (CLI)

```bash
aws cloudfront create-function --name edge-router \
  --function-config '{"Comment":"redirect+jwt","Runtime":"cloudfront-js-2.0",
    "KeyValueStoreAssociations":{"Quantity":1,"Items":[{"KeyValueStoreARN":"'"$KVS_ARN"'"}]}}' \
  --function-code fileb://edge-router.js

# DEVELOPMENT 스테이지에서 테스트
aws cloudfront test-function --name edge-router --if-match "$FN_ETAG" \
  --stage DEVELOPMENT --event-object fileb://events/private-expired.json
# → FunctionOutput, FunctionExecutionLogs, ComputeUtilization 확인

# LIVE로 승격
aws cloudfront publish-function --name edge-router --if-match "$FN_ETAG"
```

CI에서는 `events/`에 시나리오별 이벤트를 둔다: redirect 정확 일치, prefix 일치, 토큰 없음, 만료, 서명 위조, `alg: none`, header 위조. `ComputeUtilization`이 상한(예: 70)을 넘으면 실패시켜 성능 회귀도 잡는다.

### Terraform

```hcl
resource "aws_cloudfront_key_value_store" "edge" {
  name = "edge-config"
}

resource "aws_cloudfront_function" "edge_router" {
  name    = "edge-router"
  runtime = "cloudfront-js-2.0"
  publish = true
  code    = templatefile("${path.module}/edge-router.js.tftpl", {
    kvs_id = aws_cloudfront_key_value_store.edge.id   # 코드에 KVS ID 주입
  })
  key_value_store_associations = [aws_cloudfront_key_value_store.edge.arn]
}

# distribution의 behavior 안
function_association {
  event_type   = "viewer-request"
  function_arn = aws_cloudfront_function.edge_router.arn
}
```

Terraform은 함수 코드와 KVS 껍데기까지만 관리하고, **KVS 데이터(redirect 규칙, secret)는 별도 파이프라인**으로 넣는다. 데이터가 바뀔 때마다 apply를 돌리지 않아도 되고 secret이 state에 남지 않는다.

## 실무 포인트

- **301은 브라우저가 사실상 영구 캐시한다.** 새 규칙은 302로 검증한 뒤 301로 올린다.
- **redirect 루프**(`/a → /b → /a`)는 반영 전에 CI에서 그래프 순환 검사로 막는다.
- **query string 보존**을 빠뜨리면 utm 파라미터가 사라진다.
- KVS 조회도 compute를 쓴다. prefix 탐색 깊이를 제한한다.
- 브라우저 대상 경로는 로그인 페이지로 302를 보내고, API 경로는 `401` + `www-authenticate`를 반환하도록 behavior를 나눈다.
- 모니터링(us-east-1):

| 지표 | 알람 기준 |
| --- | --- |
| `FunctionExecutionErrors` | > 0 (곧바로 503) |
| `FunctionValidationErrors` | > 0 (반환 객체 형식 오류) |
| `FunctionThrottles` | > 0 |
| `FunctionComputeUtilization` | 70~80 이상이면 코드나 KVS 조회 횟수 점검 |

## 대화에서 나온 질문

**Q. 모든 로그인 사용자에게 같은 `/private/report.pdf`를 제공한다. Cache Policy는 무엇으로 두고, 왜 안전한가?**
A. `CachingOptimized`처럼 사용자 정보가 key에 없는 정책을 써도 된다. Viewer Request 함수가 캐시 조회보다 먼저 매 요청 실행되므로, 토큰이 없는 요청은 캐시에 닿기 전에 차단된다. 응답이 사용자마다 같으니 캐시를 공유해도 정보가 섞이지 않는다.

**Q. 공격자가 `/public/` 요청에 `x-user-id: admin` header를 넣으면 어떻게 막나?**
A. handler 맨 앞의 `for (const h of IDENTITY_HEADERS) delete req.headers[h];`가 막는다. 이 줄이 없으면 인증을 건너뛰는 경로에서 위조된 header가 그대로 origin에 도착하고, origin이 그 값을 믿으면 권한 상승이 된다.

**Q. JWT secret이 유출됐다. 함수를 재배포하지 않고 어떻게 대응하나?**
A. 새 kid로 새 key를 KVS에 넣고 인증 서비스가 새 kid로 발급하게 한 뒤, **유출된 kid의 key를 KVS에서 즉시 삭제**한다. 몇 초 안에 전 엣지에 반영되고, 옛 kid로 서명된 토큰은 key 조회에 실패해 모두 거부된다. 그래서 정상 사용자도 재로그인해야 한다. 평소 rotation과 달리 옛 key를 남겨 두지 않는 게 차이점이다.

## 다음에 공부할 것
- [ ] `cf.fetch()`로 토큰 폐기 목록 확인하는 하이브리드 구조를 실제로 만들어 보기
- [ ] RS256 검증: Lambda@Edge 버전과 WebCrypto 가능 여부 직접 확인
- [ ] KVS를 feature flag, A/B 테스트, maintenance mode에 쓰는 패턴
