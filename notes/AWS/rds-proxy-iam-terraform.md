---
title: RDS와 IAM ② — RDS Proxy 내부 동작과 Terraform 구성
date: 2026-12-07
category: AWS
tags: [RDS, RDS Proxy, IAM, Terraform, EKS]
summary: Proxy의 multiplexing과 pinning을 이해하고, Pod Identity → Proxy(IAM) → DB(Secrets Manager) 구조를 Terraform으로 묶는다. Proxy가 끼면 IAM 정책과 DB 유저 설정이 어떻게 바뀌는지가 핵심이다.
---

## TL;DR
- Proxy는 **트랜잭션 단위로 DB 커넥션을 빌려주는** multiplexing으로 Pod 수와 DB 커넥션 수의 관계를 끊는다. 세션 상태가 바뀌면 **pinning**이 걸려 이 효과가 사라진다.
- Proxy를 쓰면 `rds-db:connect` Resource가 `db-XXXX`에서 **`prx-XXXX`** 로 바뀌고, 토큰도 **Proxy endpoint**로 만들어야 한다.
- SECRETS 방식에서 Proxy는 비밀번호로 DB에 로그인한다. 그래서 DB 유저에게 **`rds_iam`을 주면 안 된다.**

> 1편: [RDS와 IAM ① — 네 가지 IAM과 IAM Database Authentication](#/note/AWS-rds-iam-auth-basics)

## Proxy가 해결하는 문제

```text
[Proxy 없음]                         [Proxy 있음]
Pod × 200, 각 pool 10                Pod × 200, 각 pool 10
 → DB 커넥션 2,000개                  → Client 커넥션 2,000개 (Proxy가 받음)
 → max_connections 초과,              → DB 커넥션은 실제 동시에 쓰이는 만큼만 (예: 80개)
   메모리 압박, IAM 인증 throttle
```

HPA나 Karpenter 환경에서는 DB 커넥션 수가 Pod 수에 비례해 늘어난다. Proxy는 이 비례 관계를 끊는다.

## Multiplexing: 트랜잭션 단위로 빌려준다

```text
Client A ─┐                 ┌─ DB conn 1
Client B ─┼─▶ [RDS Proxy] ──┼─ DB conn 2
Client C ─┤   (pool)        └─ DB conn 3
Client D ─┘
```

- 트랜잭션이 시작되면 DB 커넥션을 **빌려주고(borrow)**, 끝나면(COMMIT/ROLLBACK, autocommit이면 쿼리 하나가 끝날 때) **pool로 돌려받는다.**
- PgBouncer의 transaction mode와 같은 개념이다. 차이는 안전하지 않은 상황을 Proxy가 **스스로 감지해 pinning으로 전환**한다는 점이다.

## Pinning: 커넥션이 한 Client에 묶이는 현상

세션 상태가 바뀌면 그 DB 커넥션을 다른 Client에게 넘길 수 없다. 그래서 Client가 연결을 끊을 때까지 그 커넥션에 고정된다.

| 원인 | PostgreSQL | MySQL |
|---|---|---|
| 세션 변수 변경 | `SET ...` (예: `SET search_path`) | `SET` 세션 변수, user-defined variable |
| Prepared Statement | `PREPARE` / `EXECUTE`, 드라이버의 named prepared statement | prepared statement |
| 임시 객체 | temp table / sequence / view | temp table |
| 기타 | `DECLARE CURSOR`, `LISTEN`, `LOAD` | `LOCK TABLES`, 16KB 넘는 쿼리 |

**가장 흔한 함정은 드라이버의 자동 prepared statement**다.
- PostgreSQL JDBC는 같은 쿼리를 5번 실행하면 자동으로 server-side prepare를 한다(`prepareThreshold=5`).
- psycopg3의 `prepare_threshold`도 기본값이 5다.
- 그래서 부하 테스트 초반에는 괜찮다가 **시간이 지나면 DB 커넥션이 다시 폭증**한다.

대응 방법:
- 드라이버의 자동 prepare를 끈다 (`prepareThreshold=0` 등).
- 모든 커넥션에 공통인 `SET`은 Proxy의 `init_query`로 옮긴다.
- MySQL은 `session_pinning_filters = ["EXCLUDE_VARIABLE_SETS"]`로 변수 SET에 의한 pinning을 무시할 수 있다. 세션 변수가 다른 Client에 섞일 수 있으니 주의해서 쓴다.

## 주요 설정값

| 설정 | 의미 | 운영 포인트 |
|---|---|---|
| `max_connections_percent` | DB `max_connections` 중 Proxy가 쓸 비율 | 마이그레이션 Job이나 관리자 접속용 여유를 남긴다 (예: 80) |
| `max_idle_connections_percent` | 유휴 커넥션을 얼마나 유지할지 | 너무 낮으면 스파이크 때 새 커넥션 생성 비용이 든다 |
| `connection_borrow_timeout` | pool이 꽉 찼을 때 Client가 기다리는 시간 (기본 120초) | 앱 timeout보다 짧게 둬야 원인 파악이 쉽다 |
| `idle_client_timeout` | 유휴 Client를 끊기까지의 시간 (기본 1800초) | 앱 pool의 idle/maxLifetime과 맞춘다 |

## 관측 지표 (CloudWatch `AWS/RDS`)

- `ClientConnections` 대비 `DatabaseConnections`: 비율이 클수록 multiplexing이 잘 되고 있다.
- **`DatabaseConnectionsCurrentlySessionPinned`**: 이 값이 `DatabaseConnections`에 가까우면 Proxy를 쓰는 의미가 없다.
- `DatabaseConnectionsBorrowLatency`: 값이 오르면 pool이 부족하다는 신호다.
- pin이 걸린 이유는 `debug_logging`을 **잠시** 켜서 로그로 확인한다. SQL이 로그에 찍히므로 확인이 끝나면 바로 끈다.

Failover 때도 Proxy는 Client 커넥션을 유지하고, 새 writer를 직접 찾기 때문에 DNS TTL을 기다리지 않는다.

> **Proxy가 맞지 않는 경우**: 세션을 오래 붙잡는 배치나 분석 작업은 처음부터 pin된 상태로 돌아간다. 이때 Proxy는 홉과 latency만 추가하므로 DB endpoint에 직접 붙이는 게 낫다.

## IAM 인증을 어느 구간에 걸 것인가

```text
패턴 1 (직접)   Pod ──IAM──▶ DB
패턴 2 (Proxy)  Pod ──IAM──▶ Proxy ──Secrets Manager 비밀번호──▶ DB
```

| | 패턴 1: 직접 | 패턴 2: Proxy (SECRETS) |
|---|---|---|
| `rds-db:connect` Resource | `dbuser:db-XXXX/app_user` | `dbuser:prx-XXXX/app_user` |
| 토큰 생성 hostname | DB endpoint | **Proxy endpoint** |
| DB 유저 | `GRANT rds_iam` | **`rds_iam` 주면 안 됨** (비밀번호 유저) |
| Secret | 없음 | 유저별 Secret 필요 (username 일치) |

> ⚠️ 확인 필요: 최근에는 Proxy → DB 구간도 IAM 인증으로 처리하는 end-to-end IAM 옵션이 나왔다. 이 옵션을 쓰면 Secret이 필요 없고 DB 유저에 `rds_iam`을 준다. 지원 엔진, 리전, Terraform 속성은 문서에서 확인할 것.

## 실습 / 예시: Terraform

### 전체 구성

```text
EKS Pod (SA: my-api)
  │ Pod Identity Association
  ▼
IAM Role "my-api-rds" ── rds-db:connect on prx-XXXX/app_user
  │ (TLS, IAM 토큰)
  ▼
RDS Proxy ── IAM Role "my-db-proxy" ── secretsmanager:GetSecretValue
  │ (app_user / 비밀번호)
  ▼
RDS PostgreSQL (iam_database_authentication_enabled, master = RDS 관리 Secret)
```

### DB 인스턴스

```hcl
resource "aws_db_instance" "main" {
  identifier        = "my-db"
  engine            = "postgres"
  engine_version    = "16.4"
  instance_class    = "db.t4g.medium"
  allocated_storage = 50
  storage_encrypted = true

  username                    = "dbadmin"
  manage_master_user_password = true # 마스터 비번은 RDS가 Secrets Manager에서 관리 → state에 비번 없음

  iam_database_authentication_enabled = true # 패턴 1 병행 / 비상 접근용
  db_subnet_group_name                = aws_db_subnet_group.main.name
  vpc_security_group_ids              = [aws_security_group.db.id]
}
```

### Proxy용 Secret과 Role

```hcl
resource "random_password" "app_user" {
  length  = 32
  special = false
}

resource "aws_secretsmanager_secret" "app_user" {
  name = "rds/my-db/app_user"
}

resource "aws_secretsmanager_secret_version" "app_user" {
  secret_id = aws_secretsmanager_secret.app_user.id
  secret_string = jsonencode({
    username = "app_user" # 클라이언트가 접속할 DB 유저명과 일치해야 함
    password = random_password.app_user.result
  })
}
# 이 비번은 tfstate에 남는다 → S3 backend + KMS 암호화 필수.

data "aws_iam_policy_document" "proxy_trust" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["rds.amazonaws.com"]
    }
  }
}

data "aws_iam_policy_document" "proxy" {
  statement {
    actions   = ["secretsmanager:GetSecretValue"]
    resources = [aws_secretsmanager_secret.app_user.arn]
  }
  # Secret을 CMK로 암호화했다면 kms:Decrypt + kms:ViaService 조건 추가
}

resource "aws_iam_role" "proxy" {
  name               = "my-db-proxy"
  assume_role_policy = data.aws_iam_policy_document.proxy_trust.json
}

resource "aws_iam_role_policy" "proxy" {
  role   = aws_iam_role.proxy.id
  policy = data.aws_iam_policy_document.proxy.json
}
```

> ⚠️ 확인 필요: Terraform 1.11+와 최신 AWS provider에서는 write-only 속성(`secret_string_wo` 등)으로 비밀번호를 state에 남기지 않는 방법이 있다. 사용하는 버전의 지원 여부를 확인할 것.

### Proxy 본체

```hcl
resource "aws_db_proxy" "main" {
  name                   = "my-db-proxy"
  engine_family          = "POSTGRESQL"
  role_arn               = aws_iam_role.proxy.arn
  vpc_subnet_ids         = var.private_subnet_ids
  vpc_security_group_ids = [aws_security_group.proxy.id]
  require_tls            = true
  idle_client_timeout    = 1800
  debug_logging          = false # pinning 원인 볼 때만 잠깐 true

  auth {
    auth_scheme = "SECRETS"
    iam_auth    = "REQUIRED" # 클라이언트는 IAM 토큰으로만 접속
    secret_arn  = aws_secretsmanager_secret.app_user.arn
  }
}

resource "aws_db_proxy_default_target_group" "main" {
  db_proxy_name = aws_db_proxy.main.name

  connection_pool_config {
    max_connections_percent      = 80
    max_idle_connections_percent = 40
    connection_borrow_timeout    = 30
    # init_query = "SET timezone='UTC'"  # 앱이 매번 하던 SET을 여기로 → pinning 회피
  }
}

resource "aws_db_proxy_target" "main" {
  db_proxy_name          = aws_db_proxy.main.name
  target_group_name      = aws_db_proxy_default_target_group.main.name
  db_instance_identifier = aws_db_instance.main.identifier
}

locals {
  # arn:aws:rds:ap-northeast-2:123456789012:db-proxy:prx-0abc... → "prx-0abc..."
  proxy_resource_id = element(split(":", aws_db_proxy.main.arn), 6)
  db_resource_id    = aws_db_instance.main.resource_id # 패턴 1이면 이 값 (db-XXXX)
}
```

리소스 ID는 하드코딩하지 않고 **attribute로 참조**한다. 그러면 DB를 재생성하거나 복원해도 `terraform apply` 한 번으로 IAM 정책이 따라간다.

### 앱 Role과 Pod Identity

```hcl
data "aws_iam_policy_document" "pod_trust" {
  statement {
    actions = ["sts:AssumeRole", "sts:TagSession"] # Pod Identity는 TagSession 필수
    principals {
      type        = "Service"
      identifiers = ["pods.eks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "app" {
  name               = "my-api-rds"
  assume_role_policy = data.aws_iam_policy_document.pod_trust.json
}

data "aws_iam_policy_document" "rds_connect" {
  statement {
    actions = ["rds-db:connect"]
    resources = [
      "arn:aws:rds-db:${var.region}:${var.account_id}:dbuser:${local.proxy_resource_id}/app_user"
    ]
  }
}

resource "aws_iam_role_policy" "app" {
  role   = aws_iam_role.app.id
  policy = data.aws_iam_policy_document.rds_connect.json
}

resource "aws_eks_pod_identity_association" "app" {
  cluster_name    = var.cluster_name
  namespace       = "my-api"
  service_account = "my-api"
  role_arn        = aws_iam_role.app.arn
}
```

### 응용: ABAC로 Role 하나를 여러 팀이 공유

Pod Identity는 세션에 `kubernetes-namespace` 같은 session tag를 자동으로 붙인다. 이 태그를 정책 변수로 쓰면 namespace 이름과 같은 DB 유저로만 로그인하게 만들 수 있다.

```hcl
resources = [
  "arn:aws:rds-db:${var.region}:${var.account_id}:dbuser:${local.proxy_resource_id}/$${aws:PrincipalTag/kubernetes-namespace}"
]
# $${ } 는 Terraform 보간을 피하기 위한 이스케이프
```

팀이 늘어도 association만 추가하면 된다. namespace에 `-`가 들어가면 PostgreSQL 유저명을 `"my-api"`처럼 따옴표로 감싸야 한다.

### 보안 그룹

```hcl
# Proxy: EKS 노드(또는 Security Groups for Pods)에서만 5432
resource "aws_vpc_security_group_ingress_rule" "proxy_from_eks" {
  security_group_id            = aws_security_group.proxy.id
  referenced_security_group_id = var.eks_node_sg_id
  from_port                    = 5432
  to_port                      = 5432
  ip_protocol                  = "tcp"
}

# DB: Proxy에서만 5432 (+ 마이그레이션 경로)
resource "aws_vpc_security_group_ingress_rule" "db_from_proxy" {
  security_group_id            = aws_security_group.db.id
  referenced_security_group_id = aws_security_group.proxy.id
  from_port                    = 5432
  to_port                      = 5432
  ip_protocol                  = "tcp"
}
```

### Terraform이 못 만드는 것: DB 안의 유저

`CREATE ROLE`은 SQL이라 DB에 네트워크로 닿아야 실행할 수 있다. 선택지는 두 가지다.
1. **Terraform `postgresql` provider**: runner(Atlantis, Jenkins agent)가 VPC 안에 있을 때 쓴다.
2. **ArgoCD Sync Wave / PreSync Hook Job**: wave `-1`에 마스터 Secret(External Secrets로 가져온 값)으로 SQL을 실행하는 Job을 두고, 앱은 wave `0`에 배포한다. ([Sync Wave 노트](#/note/ArgoCD-sync-waves))

```sql
CREATE ROLE app_user LOGIN PASSWORD '<Secret에 넣은 값>';
GRANT CONNECT ON DATABASE app TO app_user;
GRANT USAGE ON SCHEMA public TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
-- 패턴 2이므로 rds_iam 은 GRANT 하지 않는다
```

## 실무 포인트: 트러블슈팅 순서

```bash
# 1) Proxy → DB 구간이 건강한가? (가장 먼저)
aws rds describe-db-proxy-targets --db-proxy-name my-db-proxy \
  --query 'Targets[].TargetHealth'
# AUTH_FAILURE      → Secret 값이 DB와 불일치, 또는 유저에 rds_iam이 붙음
# CONNECTION_FAILED / UNREACHABLE → 보안 그룹, 서브넷

# 2) Pod가 의도한 Role을 받았나?
kubectl -n my-api exec deploy/my-api -- aws sts get-caller-identity

# 3) 토큰을 Proxy endpoint로 만들었나?
aws rds generate-db-auth-token \
  --hostname my-db-proxy.proxy-xxxx.ap-northeast-2.rds.amazonaws.com \
  --port 5432 --username app_user --region ap-northeast-2
```

| 증상 | 원인 |
|---|---|
| Client가 Proxy 접속 시 인증 실패 | 정책 Resource에 `db-XXXX`를 씀 (`prx-XXXX`여야 함) / 토큰 hostname이 DB endpoint |
| Target이 `AUTH_FAILURE` | DB 유저에 `rds_iam` 부여 / Secret username 불일치 / 비밀번호 로테이션 어긋남 |
| 처음엔 괜찮다가 DB 커넥션 폭증 | 드라이버 자동 prepare로 인한 pinning |
| 간헐적 timeout | `connection_borrow_timeout` 도달, pool 부족 (`BorrowLatency` 확인) |

## 대화에서 나온 질문

**Q. Proxy를 도입했는데 IAM 정책은 그대로 뒀다. 어디서, 왜 실패하나?**
A. Client가 Proxy에 접속하는 단계에서 실패한다. Proxy에 IAM으로 접속할 때는 Resource가 Proxy의 리소스 ID(`prx-XXXX`)여야 하는데, 정책이 아직 DB의 `db-XXXX`를 가리키고 있기 때문이다. 토큰 hostname도 Proxy endpoint로 바꿔야 한다.

**Q. `DatabaseConnectionsCurrentlySessionPinned`가 `DatabaseConnections`와 거의 같다. 뭐부터 보나?**
A. 거의 모든 커넥션이 pin된 상태다. 먼저 드라이버의 자동 prepared statement(`prepareThreshold`, `prepare_threshold`)와 앱이 매 커넥션마다 하는 `SET`을 의심한다. `debug_logging`을 잠시 켜서 pin 사유를 확인하고, 공통 `SET`은 `init_query`로 옮긴다.

**Q. 패턴 2에서 DB 유저에게 `GRANT rds_iam`을 하면 어떻게 되나?**
A. PostgreSQL에서 그 유저는 비밀번호 로그인이 막힌다. Proxy는 Secret의 비밀번호로 로그인하므로 실패하고, `describe-db-proxy-targets`의 TargetHealth에 `AUTH_FAILURE`가 보인다.

**Q. 앱 Pod 수를 2배로 늘리면 DB `max_connections` 부담은?**
A. Proxy가 없으면 DB 커넥션도 그대로 2배가 된다. Proxy가 있으면 Client 커넥션만 2배가 되고, DB 커넥션은 실제로 동시에 실행 중인 트랜잭션 수만큼만 쓰인다. 그 상한도 `max_connections_percent`로 막힌다. 단, pinning이 많으면 이 이점은 사라진다.

## 다음에 공부할 것
- [ ] Aurora 클러스터 버전 (`cluster_resource_id`, Proxy read-only endpoint로 reader 분리)
- [ ] RDS Proxy end-to-end IAM 인증으로 Secret 없애기
- [ ] Secrets Manager 로테이션과 Proxy의 비밀번호 동기화
