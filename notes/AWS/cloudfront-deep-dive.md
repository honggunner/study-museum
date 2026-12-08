---
title: CloudFront 딥다이브 — 요청 흐름, Cache Key 설계, Origin 잠그기, 트러블슈팅, 비용
date: 2026-12-08
category: AWS
tags: [CloudFront, CDN, Cache Policy, OAC, VPC Origins]
summary: CloudFront를 전 세계에 깔린 L7 reverse proxy로 보고, 계층 캐시 흐름과 세 가지 Policy, TTL 결정 로직, OAC·VPC Origins로 origin 잠그기, 에러 코드별 진단, 비용 구조와 2026년 신기능까지 운영 관점으로 정리한다.
---

## TL;DR
- CloudFront는 캐시만 하는 CDN이 아니다. **TLS 종단 + 연결 재사용 + 보안 경계(WAF·mTLS) + 엣지 컴퓨팅**을 하는 전 세계 L7 reverse proxy라서, 캐시가 안 되는 동적 API도 빨라진다.
- 운영의 핵심은 **Cache Policy(cache key)와 Origin Request Policy(origin으로만 넘길 값)를 구분**하는 것이다. cache key에 header를 다 넣으면 hit ratio가 0이 된다.
- origin에 직접 접근할 수 있으면 WAF·인증이 전부 우회된다. **S3는 OAC, ALB·EC2는 VPC Origins**로 잠근다.

## 1. 멘탈 모델

| 역할 | 내용 |
| --- | --- |
| 캐시 | 정적 파일, cache 가능한 API 응답 |
| TLS 종단·연결 재사용 | 사용자 가까운 엣지에서 handshake를 끝내고, origin까지는 AWS 백본의 기존 연결을 재사용한다 |
| 보안 경계 | WAF, Shield, Geo 차단, Signed URL/Cookie, mTLS |
| 엣지 컴퓨팅 | CloudFront Functions, Lambda@Edge (→ [CloudFront Functions + KVS 노트](#/note/AWS-cloudfront-functions-kvs)) |

## 2. 요청 흐름 (계층 캐시)

```text
Viewer
  │  DNS → 가장 가까운 Edge PoP
  ▼
Edge Location (L1)  ── HIT → 바로 응답
  │ MISS
  ▼
Regional Edge Cache (L2, 자동, 추가 비용 없음)
  │ MISS
  ▼
Origin Shield (L3, 선택, origin과 같은 리전 1곳)
  │ MISS
  ▼
Origin (S3 / ALB / NLB / EC2 / API GW / 외부 HTTP)
```

- **Regional Edge Cache**: L1에서 밀려난 객체도 L2에 남아 있어서 origin까지 가는 요청이 줄어든다.
- **Origin Shield**가 효과적인 경우 (요청당 추가 요금 있음)
  - origin이 약할 때 (온프레미스, 작은 DB를 뒤에 둔 API)
  - 같은 origin을 여러 distribution이 공유할 때
  - 라이브 스트리밍처럼 miss가 한꺼번에 몰릴 때 (request collapsing)

## 3. Distribution 구조: Behavior와 세 가지 Policy

```text
Distribution
 ├─ Origins:   s3-assets, alb-api
 └─ Behaviors (path pattern, 위에서부터 첫 매칭)
     ├─ /api/*     → alb-api   [CachingDisabled + AllViewerExceptHostHeader]
     ├─ /static/*  → s3-assets [CachingOptimized]
     └─ Default(*) → s3-assets
```

| Policy | 결정하는 것 | 주의할 점 |
| --- | --- | --- |
| **Cache Policy** | cache key(무엇이 다르면 다른 객체로 볼지)와 TTL | 여기에 넣은 값은 origin으로도 전달된다 |
| **Origin Request Policy** | cache key에는 넣지 않고 origin으로만 넘길 값 | origin에 필요한 값은 여기서 넘겨야 hit ratio가 유지된다 |
| **Response Headers Policy** | CORS, HSTS, CSP 같은 응답 header | origin 코드를 고치지 않고 엣지에서 붙인다 |

cache key 원칙:
- 응답 내용이 **정말 달라지는 값**만 cache key에 넣는다.
- query string은 `All` 대신 **allowlist**로 지정한다. utm_*, fbclid 같은 추적 파라미터가 key를 쪼갠다.
- API Gateway나 Lambda Function URL을 origin으로 쓸 때는 `AllViewerExceptHostHeader`를 쓴다. Host header를 그대로 넘기면 403이나 421이 난다.

## 4. TTL 결정 로직

| Origin 응답 | CloudFront가 쓰는 TTL |
| --- | --- |
| `Cache-Control: max-age=N` / `s-maxage=N` | N을 [Min TTL, Max TTL] 범위로 잘라서 사용 |
| header 없음 | Default TTL |
| `no-cache` / `no-store` / `private` | Min TTL이 0이면 캐시하지 않음. **Min TTL이 0보다 크면 Min TTL만큼 캐시함** |
| 4xx / 5xx | Error caching TTL (기본 10초). 장애 때 에러가 캐시되어 남는 이유 |

- `s-maxage`는 CDN용, `max-age`는 브라우저용이다. "CDN에는 길게, 브라우저에는 짧게"가 가능하다.
- `stale-while-revalidate`와 `stale-if-error`를 쓰면 origin이 죽어도 오래된 객체로 버틸 수 있다.
- 압축(gzip, Brotli)은 Cache Policy에서 encoding을 켜야 엣지에서 압축한다.

## 5. 캐시 무효화: Versioning 우선

| 방법 | 특징 |
| --- | --- |
| Versioned 파일명 (`app.3f9a1c.js`) | 즉시 반영, 무료, 롤백 쉬움. 정적 자산의 정석 |
| Invalidation | 매달 1,000 path까지 무료, 이후 path당 과금. `/*`는 1 path로 계산 |
| Tag-based invalidation (2026-05) | origin 응답 header나 S3 metadata로 tag를 붙이고 tag 단위로 무효화 |

배포 패턴: 해시가 붙은 자산은 `max-age=31536000, immutable`로 두고, `index.html`만 짧은 TTL로 두거나 배포 때 invalidation한다.

## 6. Origin 잠그기

| Origin | 권장 방식 |
| --- | --- |
| S3 | **OAC** (OAI는 legacy). bucket policy에 `aws:SourceArn`으로 distribution ARN을 제한한다. 2026-08부터 S3 Multi-Region Access Point도 OAC 지원 |
| ALB / NLB / EC2 | **VPC Origins**: origin을 private subnet에 두고 CloudFront로만 접근하게 한다. 2026-05부터 WebSocket도 지원 |
| 공개 ALB를 유지해야 할 때 | SG를 prefix list `com.amazonaws.global.cloudfront.origin-facing`으로 제한하고, **비밀 custom header를 ALB listener rule로 검사**한다. prefix list만으로는 부족하다(다른 사람의 CloudFront도 같은 IP 대역을 쓴다) |
| 높은 보안 요구 | Origin mTLS (2026-11부터 WebSocket, gRPC도 지원) |

Viewer 쪽 보안:
- **Signed URL / Signed Cookie**: Key Group(공개키)을 등록해서 쓴다. 유료 콘텐츠, 개인 파일 다운로드용이다.
- **Viewer mTLS**: 엣지에서 client 인증서를 검증한다. 2026-05에 Passthrough mode가 추가되어 검증 없이 origin으로 넘기는 것도 가능하다.
- **WAF**: distribution용 WAF는 global(us-east-1) scope다.

## 7. Functions vs Lambda@Edge

| | CloudFront Functions | Lambda@Edge |
| --- | --- | --- |
| 실행 위치 | Edge PoP | Regional Edge Cache |
| 이벤트 | Viewer Request/Response | Viewer, Origin Request/Response (4가지) |
| 런타임 | JS (경량) | Node.js, Python |
| 실행 시간 | 1ms 미만 수준 | viewer 5초, origin 30초 |
| 외부 호출 | `cf.fetch()` (2026-11 신규, 제약 많음) | 가능 |
| 상태 | KeyValueStore | 외부 DB 호출 |
| 가격 | 100만 건당 약 $0.10 | 요청 + duration, 몇 배 비쌈 |

판단 기준: header 조작, redirect, JWT(HS256) 검증은 **Functions + KVS**로 하고, origin 이벤트나 body 조작, 무거운 로직은 **Lambda@Edge**로 한다. 자세한 실습은 [CloudFront Functions + KVS 노트](#/note/AWS-cloudfront-functions-kvs)에 있다.

## 8. 가용성과 배포 안전장치

- **Origin Group (failover)**: primary가 지정한 status code(500, 502, 503, 504, 403, 404 등)를 반환하거나 연결에 실패하면 secondary로 넘어간다. **GET, HEAD, OPTIONS에서만 동작**하고 POST는 failover되지 않는다.
- **Continuous Deployment (Staging distribution)**: 설정 변경을 트래픽 일부(weight, 최대 15%)나 특정 header를 가진 요청에만 먼저 적용한다.
- distribution 변경은 `Deployed` 상태가 되기까지 몇 분 걸린다. 롤백도 같은 시간이 걸린다.

## 실습 / 예시

캐시 상태를 응답 header로 확인하기:

```bash
curl -sI https://cdn.example.com/static/app.js | grep -iE 'x-cache|x-amz-cf-pop|age|cache-control'
# x-cache: Hit from cloudfront        ← Hit / Miss / RefreshHit / Error
# x-amz-cf-pop: ICN57-P1              ← 응답한 엣지 (ICN = 인천)
# age: 1834                           ← 엣지 캐시에 머문 시간(초)
```

지원 문의를 할 때는 응답의 `x-amz-cf-id` 값을 함께 전달한다.

ACM 인증서용 provider 분리 (Terraform):

```hcl
provider "aws" {
  alias  = "use1"
  region = "us-east-1"   # CloudFront용 ACM 인증서는 반드시 us-east-1
}

resource "aws_acm_certificate" "cdn" {
  provider          = aws.use1
  domain_name       = "cdn.example.com"
  validation_method = "DNS"
}
```

## 실무 포인트

**에러 코드별 원인**

| 에러 | 주된 원인 |
| --- | --- |
| 502 | origin과 TLS 실패(인증서 CN/SAN 불일치, SNI, 만료), 또는 origin keep-alive가 CloudFront 설정보다 짧아 연결이 끊긴 경우 |
| 503 | origin 용량 부족, 또는 Lambda@Edge·Functions 실행 에러나 throttle |
| 504 | origin 응답 timeout(기본 30초), SG나 NACL에서 막힘 |
| 403 | OAC·bucket policy, WAF 차단, Geo 제한, Signed URL 만료. 응답 body로 구분 |

**관측**
- Standard logs v2는 CloudWatch Logs, S3, Data Firehose로 보낼 수 있다. 몇 초 지연으로 받으려면 Real-time logs(Kinesis Data Streams)를 쓴다.
- 추가 메트릭(유료)을 켜서 **Cache Hit Rate와 Origin Latency에 알람**을 건다.
- 2026-11부터 CloudFront quota 28개를 Service Quotas에서 직접 증설 요청할 수 있다.

**비용**
- AWS origin에서 CloudFront로 가는 전송은 무료다. 그래서 S3나 ALB에서 직접 인터넷으로 내보내는 것보다 보통 싸다.
- 과금 항목은 세 가지다: 엣지 → viewer 송신(지역별 단가), 요청 수(HTTPS가 더 비쌈), 부가 기능(Origin Shield, Functions, invalidation, real-time logs, 추가 메트릭).
- Price Class 100은 아시아 대부분이 빠진다. 한국 사용자가 중요하면 피한다.
- 비용 최적화의 1순위는 hit ratio다. 요청 비용, origin 비용, origin 부하가 함께 줄어든다.

> ⚠️ 확인 필요: Flat-rate 요금제(Free, Pro, Business, Premium)는 tier별로 WAF·DDoS 보호·DNS·로그 등을 월정액으로 묶는다. tier별 포함 범위와 가격은 공식 가격 페이지에서 확인할 것.

**기타**
- Anycast Static IP: 고정 IP allowlist가 필요한 고객용이다. 2026-03부터 BYOIP(IPv4 /24, IPv6 /48)도 지원한다.
- Multi-tenant distribution(SaaS Manager): 고객 도메인 다수를 템플릿 하나로 관리한다. 2026-11에 도메인 이전(OnDomainTakeover)과 IP 기반 tenant 라우팅이 추가됐다.
- EKS 앞단: AWS Load Balancer Controller가 만든 **internal ALB를 VPC Origin**으로 연결하면 공개 ALB 없이 CloudFront → private ALB → Pod 구조가 된다.

## 대화에서 나온 질문

**Q. SAA에서 본 CloudFront 이후에, 딥다이브하면 무엇을 봐야 하나?**
A. 시험 범위(OAC, ACM us-east-1, Global Accelerator와의 비교)를 넘어서 운영자가 실제로 부딪히는 다섯 가지다. 계층 캐시 흐름, cache key 설계(세 가지 Policy 구분), origin 잠그기(OAC, VPC Origins, custom header), 에러 코드별 진단, hit ratio 중심의 비용 구조.

**Q. origin이 header를 못 받는다고 cache key에 header를 다 넣으면 왜 안 되나?**
A. 요청마다 cache key가 달라져 hit ratio가 0에 가까워진다. 사실상 비싼 proxy가 된다. origin에만 필요한 값은 Origin Request Policy로 넘긴다.

## 다음에 공부할 것
- [ ] cache key 설계 실습: API 응답 중 무엇을 캐시하고 무엇을 key로 쓸지 시나리오로 보기
- [ ] EKS + VPC Origin + WAF 구성을 Terraform으로 짜 보기
- [ ] 장애 시나리오: stale-if-error, Origin Group, error caching이 어떻게 맞물리는지
