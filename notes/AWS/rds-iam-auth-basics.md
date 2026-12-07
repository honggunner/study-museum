---
title: RDS와 IAM ① — 네 가지 IAM과 IAM Database Authentication
date: 2026-12-07
category: AWS
tags: [RDS, IAM, EKS, Pod Identity, 보안]
summary: RDS IAM이라고 뭉뚱그려 부르는 네 가지를 호출 방향으로 나누고, DB 비밀번호 없이 Pod가 IAM 토큰으로 로그인하는 IAM Database Authentication을 깊게 본다.
---

## TL;DR
- RDS + IAM은 **호출 방향이 다른 네 가지**다. A 관리 권한, B DB 로그인(`rds-db:connect`), C RDS 엔진이 밖으로 나갈 때, D 부가 기능용 Role.
- IAM DB Auth 토큰은 **로컬에서 계산하는 SigV4 서명**이고 유효기간은 15분이다. 새 연결을 맺을 때만 검사한다.
- 정책 ARN에는 인스턴스 이름이 아니라 **`DbiResourceId`(db-XXXX)** 가 들어간다. 복원하거나 재생성하면 이 값이 바뀐다.

## RDS + IAM 지도: 네 가지를 구분하기

| # | 이름 | 누가 → 누구를 | 핵심 권한/주체 |
|---|---|---|---|
| A | 관리 권한 (Control plane) | 사람/CI → RDS API | `rds:CreateDBInstance`, `rds:ModifyDBCluster` … |
| B | **IAM Database Authentication** | 앱(Pod) → DB 로그인 | `rds-db:connect` |
| C | DB에 붙이는 IAM Role | RDS 엔진 → S3/Lambda 등 | Trust: `rds.amazonaws.com` |
| D | 부가 기능이 쓰는 Role | RDS 서비스 → CloudWatch/Secrets Manager/S3 | Enhanced Monitoring, RDS Proxy, Snapshot Export, Service-linked Role |

- **B는 DB 안으로 들어가는 인증**이고, **C와 D는 RDS가 밖으로 나가는 권한**이다.
- B에는 Role을 DB에 붙이지 않는다. 권한은 **앱 쪽 Role**(Pod Identity / IRSA)에 붙는다. ([IRSA와 Pod Identity 노트](#/note/AWS-eks-pod-iam))

## IAM Database Authentication 동작 원리

```text
Pod (Pod Identity / IRSA로 받은 임시 자격증명)
  │ ① SDK가 SigV4로 서명한 presigned URL 생성  ← AWS API 호출 없음, 로컬 계산
  │ ② 그 문자열(토큰)을 password 자리에 넣어 TLS로 접속
  ▼
RDS 엔진 ── ③ 서명을 IAM 쪽에서 검증 → rds-db:connect 허용 여부 확인
```

- 토큰 유효기간은 **15분**이다. **새 연결을 맺을 때만** 검사하므로 이미 맺어진 연결은 토큰이 만료돼도 끊기지 않는다.
- `generate-db-auth-token`은 서명 계산일 뿐이다. 그래서 권한이 없어도 토큰은 만들어지고, **실패는 접속 시점에** 일어난다.
- **SSL/TLS가 필수**다.
- 권한은 두 겹이다. IAM은 **로그인까지만** 책임지고, 테이블 권한은 여전히 **DB의 GRANT**가 책임진다.

```text
ServiceAccount → (Pod Identity Association) → IAM Role → rds-db:connect
  → DB 유저 app_user → DB 안의 GRANT
```

## 실습 / 예시

### ① 인스턴스에서 기능 켜기

```bash
aws rds modify-db-instance \
  --db-instance-identifier my-db \
  --enable-iam-database-authentication \
  --apply-immediately
```

### ② DB 안에 IAM 인증용 유저 만들기

```sql
-- PostgreSQL
CREATE USER app_user;
GRANT rds_iam TO app_user;

-- MySQL
CREATE USER app_user IDENTIFIED WITH AWSAuthenticationPlugin AS 'RDS';
```

### ③ 앱의 IAM Role에 정책 붙이기

```json
{
  "Effect": "Allow",
  "Action": "rds-db:connect",
  "Resource": "arn:aws:rds-db:ap-northeast-2:123456789012:dbuser:db-ABCDEFGHIJKL1234/app_user"
}
```

`DbiResourceId` 확인 방법:

```bash
aws rds describe-db-instances --db-instance-identifier my-db \
  --query 'DBInstances[0].DbiResourceId'
```

Aurora라면 클러스터의 `cluster-XXXX` 값(`DbClusterResourceId`)을 쓴다.

### ④ EKS Pod 안에서 접속하기

```bash
TOKEN=$(aws rds generate-db-auth-token \
  --hostname my-db.xxxx.ap-northeast-2.rds.amazonaws.com \
  --port 5432 --username app_user --region ap-northeast-2)

PGPASSWORD="$TOKEN" psql "host=my-db.xxxx.ap-northeast-2.rds.amazonaws.com port=5432 \
  dbname=app user=app_user sslmode=verify-full sslrootcert=global-bundle.pem"
```

## RDS가 밖으로 나갈 때 쓰는 Role (C, D)

Trust Policy의 Principal만 정확히 기억하면 된다.

| 용도 | Trust Principal | 붙이는 방법 |
|---|---|---|
| Aurora → S3 import/export, Lambda 호출 | `rds.amazonaws.com` | `add-role-to-db-cluster --feature-name s3Import` 등 |
| Enhanced Monitoring | `monitoring.rds.amazonaws.com` | `--monitoring-role-arn` |
| Snapshot → S3 Export (Parquet) | `export.rds.amazonaws.com` | `start-export-task --iam-role-arn` (+ KMS 키) |
| RDS Proxy → Secrets Manager | `rds.amazonaws.com` | Proxy 생성 시 지정 |
| Service-linked Role | 자동 생성 (`AWSServiceRoleForRDS`) | 직접 관리하지 않음 |

## 실무 포인트

- **ARN에는 `DbiResourceId`가 들어간다.** 스냅샷 복원이나 재생성 후 값이 바뀌므로 IaC에서는 하드코딩하지 말고 attribute로 참조한다. 자세한 방법은 2편에서 다룬다.
- **PostgreSQL에서 `rds_iam`을 받은 유저는 비밀번호 로그인이 막힌다.** 마스터 유저에게 주면 비상 접근 경로를 잃는다. 마스터는 비밀번호(Secrets Manager 로테이션)로 남긴다.
- **새 연결 속도에 한계가 있다.** HPA로 Pod가 폭증해 신규 커넥션이 몰리면 인증 단계에서 throttle이 걸린다. 대응은 커넥션 풀링과 RDS Proxy다.
  > ⚠️ 확인 필요: AWS 문서는 IAM 인증 신규 연결이 초당 약 200개 수준을 넘으면 권장하지 않는다고 안내한다(엔진·인스턴스 크기별로 다를 수 있음).
- **DB 로그인 시도는 CloudTrail에 남지 않는다.** CloudTrail에는 control plane(A)만 기록된다. 접속 감사는 `log_connections`, pgaudit, MySQL audit log로 한다.
- **MySQL 클라이언트는 `--enable-cleartext-plugin` 옵션이 필요하다.** TLS 위에서 토큰을 평문으로 넘기기 때문이다.
- Enhanced Monitoring 지표가 안 나오면 Trust Principal을 `rds.amazonaws.com`으로 잘못 넣은 게 흔한 원인이다. 올바른 값은 `monitoring.rds.amazonaws.com`이다.

## 대화에서 나온 질문

**Q. "RDS IAM Role"이라고 하면 정확히 뭘 말하는 건가?**
A. 네 가지가 섞여 있다. 관리 권한(A), DB 로그인 인증(B), RDS 엔진이 S3나 Lambda를 부를 때 쓰는 Role(C), Enhanced Monitoring이나 Proxy 같은 부가 기능이 쓰는 Role(D)이다. 호출 방향으로 나눠 보면 헷갈리지 않는다.

**Q. `generate-db-auth-token`은 성공했는데 접속이 `PAM authentication failed`로 실패한다. 어디를 의심해야 하나?**
A. 토큰 생성은 로컬 서명이라 성공 여부가 의미 없다. 다음을 차례로 확인한다.
1. 정책 Resource의 `DbiResourceId`, 리전, 유저명이 맞는가
2. DB 유저에 `rds_iam`(PostgreSQL)이나 `AWSAuthenticationPlugin`(MySQL)이 설정되어 있는가
3. 인스턴스에 IAM 인증이 켜져 있는가
4. Pod가 의도한 Role을 받았는가 (`aws sts get-caller-identity`)
5. 토큰을 만들 때 쓴 hostname, port, region이 실제 접속 대상과 일치하는가

**Q. 스냅샷에서 복원했더니 앱이 접속하지 못한다. 왜일까?**
A. 복원된 인스턴스는 새 `DbiResourceId`를 받는다. 기존 정책의 ARN이 옛 리소스 ID를 가리키고 있어서 실패한다.

**Q. 토큰이 15분이면 장시간 배치 작업의 커넥션은 15분 뒤에 끊기나?**
A. 끊기지 않는다. 토큰은 연결을 맺을 때만 검사한다. 다만 재연결할 때는 새 토큰이 필요하므로, 커넥션 풀이 **연결을 맺을 때마다 토큰을 새로 생성**하도록 구성해야 한다.

**Q. IAM DB Auth, Enhanced Monitoring, Aurora S3 Import 중 RDS에 Role을 붙이지 않는 것은?**
A. IAM DB Auth다. 권한은 앱 쪽 Role에 `rds-db:connect`로 붙는다. 나머지 둘은 RDS가 밖으로 나가는 것이라 RDS가 assume할 Role이 필요하다.

## 다음에 공부할 것
- [x] RDS Proxy 내부 동작과 Terraform 구성 → [RDS와 IAM ②](#/note/AWS-rds-proxy-iam-terraform)
- [ ] Aurora 클러스터에서의 IAM 인증 (`cluster_resource_id`, reader endpoint)
- [ ] AWS Advanced JDBC/Python Wrapper의 IAM 플러그인으로 토큰 자동 갱신
