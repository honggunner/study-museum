---
title: SAA 04 · 고성능 아키텍처 (Domain 3, 24%)
date: 2026-12-06
category: AWS SAA
tags: [SAA-C03, EBS, 캐싱, 데이터베이스, 네트워크]
summary: 스토리지(EBS·EFS·FSx·S3) 성능 선택, 캐싱 계층, 워크로드별 DB 고르기, ELB·CloudFront·Global Accelerator 비교
---

## TL;DR

- 스토리지는 **블록(EBS) / 파일(EFS·FSx) / 객체(S3)** 중 무엇이 필요한지부터 고른다.
- 읽기가 느리면 **캐시**: DynamoDB는 DAX, RDS는 ElastiCache나 Read Replica, 정적 콘텐츠는 CloudFront.
- 데이터 모델로 DB를 고른다: 관계형(RDS/Aurora), 키-값(DynamoDB), 분석(Redshift/Athena), 그래프(Neptune), 검색(OpenSearch).

## 컴퓨팅

### EC2 인스턴스 패밀리

| 계열 | 최적화 | 예 |
| --- | --- | --- |
| M / T | 범용 / 버스트 | 웹, 소규모 DB |
| C | 컴퓨팅 | 배치, 인코딩, 게임 서버 |
| R / X | 메모리 | 인메모리 캐시·DB, 실시간 분석 |
| I / D | 스토리지(로컬 NVMe) | NoSQL, 데이터 웨어하우스 |
| P / G / Inf / Trn | 가속기(GPU 등) | ML 학습·추론 |
| `g` 접미사 (m7g 등) | Graviton(ARM) | 가격 대비 성능 |

### 배치 그룹

| 유형 | 배치 | 용도 |
| --- | --- | --- |
| Cluster | 한 AZ, 가깝게 | HPC, 최저 지연·최고 처리량 |
| Spread | 서로 다른 하드웨어(AZ당 그룹별 최대 7개) | 소수의 핵심 인스턴스 장애 격리 |
| Partition | 파티션별 하드웨어 분리 | Hadoop, Cassandra, Kafka |

### 서버리스·컨테이너

- **Lambda**: 최대 15분, 메모리 최대 10,240MB(메모리에 비례해 CPU 증가). 콜드 스타트는 **Provisioned Concurrency**
- **ECS / EKS**: 오케스트레이터. Kubernetes 생태계를 쓰려면 EKS. 노드 관리 없이 하려면 **Fargate**
- **AWS Batch**: 대규모 배치 작업 큐, 수 시간짜리 작업

## 스토리지

### EBS 볼륨 타입

| 타입 | 종류 | 성능 | 용도 |
| --- | --- | --- | --- |
| gp3 | SSD | 기본 3,000 IOPS / 125 MiB/s, 최대 16,000 IOPS / 1,000 MiB/s (용량과 별개로 설정) | 대부분의 워크로드 |
| gp2 | SSD | 용량에 비례(3 IOPS/GB) | 레거시. gp3로 전환 |
| io2 Block Express | SSD | 최대 256,000 IOPS, 지연 시간 1ms 미만 | 미션 크리티컬 DB, Multi-Attach |
| st1 | HDD | 처리량 위주 | 빅데이터, 로그(부팅 불가) |
| sc1 | HDD | 가장 저렴 | 콜드 데이터(부팅 불가) |

- **인스턴스 스토어**: 가장 빠르지만 휘발성(중지·종료 시 삭제). 캐시·스크래치용
- EBS는 **단일 AZ**. 다른 AZ로 옮기려면 스냅샷

### 파일 스토리지

| 서비스 | 프로토콜 | 용도 |
| --- | --- | --- |
| EFS | NFS (Linux) | 여러 AZ 공유, 용량 자동 확장 |
| FSx for Windows | SMB, AD | Windows 파일 공유 |
| FSx for Lustre | Lustre | HPC·ML, **S3 연동** |
| FSx for NetApp ONTAP | NFS·SMB·iSCSI | 멀티 프로토콜, 기존 NetApp 이전 |
| FSx for OpenZFS | NFS | ZFS 기반 이전 |

### S3 성능

- 프리픽스당 초당 **3,500 쓰기 / 5,500 읽기** → 프리픽스를 늘리면 선형 확장
- **Multipart Upload**: 100MB 이상 권장, 5GB 초과 필수
- **Transfer Acceleration**: 먼 거리 업로드를 엣지 경유로 가속
- **Byte-range fetch**: 대용량 객체를 범위별로 병렬 다운로드

## 캐싱

| 계층 | 서비스 | 포인트 |
| --- | --- | --- |
| 엣지 | CloudFront | 정적·동적 콘텐츠, OAC, Signed URL/Cookie |
| 엣지 로직 | CloudFront Functions / Lambda@Edge | 경량·1ms 미만 / 네트워크 호출·오리진 이벤트 |
| API | API Gateway 캐싱 | REST API 스테이지 캐시(TTL) |
| DB 앞 | ElastiCache | Redis OSS·Valkey(복제·자료구조·영속성) / Memcached(단순·멀티스레드) |
| DynamoDB 전용 | DAX | API 호환, 마이크로초 읽기 |

## 데이터베이스 고르기

| 요구 | 선택 |
| --- | --- |
| 관계형, 표준 엔진 | RDS (MySQL, PostgreSQL, MariaDB, Oracle, SQL Server, Db2) |
| 관계형, 고성능·고가용성 | Aurora (최대 15 Replica, Reader 엔드포인트) |
| 변동 큰 관계형 | Aurora Serverless v2 |
| 키-값, 무한 확장, 한 자릿수 ms | DynamoDB (온디맨드 / 프로비저닝) |
| 문서(MongoDB 호환) | DocumentDB |
| 그래프 | Neptune |
| 전문 검색·로그 분석 | OpenSearch Service |
| 데이터 웨어하우스(OLAP) | Redshift (+ Spectrum으로 S3 조회) |
| S3 데이터 ad hoc SQL | Athena |
| 원장(변경 불가 이력) | QLDB는 지원 종료 → Aurora PostgreSQL 등으로 이전 권장 |
| Cassandra 호환 | Keyspaces |

## 데이터 수집·분석

| 서비스 | 역할 |
| --- | --- |
| Kinesis Data Streams | 실시간 스트림, 샤드(쓰기 1MB/s·1,000건/s), 온디맨드 모드 |
| Data Firehose | S3·Redshift·OpenSearch로 거의 실시간 적재, 형식 변환 |
| Managed Service for Apache Flink | 스트림 실시간 분석 |
| MSK | 관리형 Kafka |
| Glue | 서버리스 ETL, Data Catalog |
| EMR | Spark·Hadoop 클러스터 |
| QuickSight | BI 대시보드 |
| Lake Formation | 데이터 레이크 권한 관리 |

## 네트워크 성능

### 로드밸런서

| | ALB | NLB | GWLB |
| --- | --- | --- | --- |
| 계층 | L7 HTTP/HTTPS/gRPC | L4 TCP/UDP/TLS | L3 (GENEVE) |
| 라우팅 | 경로·호스트·헤더 | 포트 | 보안 어플라이언스로 투명 전달 |
| 고정 IP | 없음 | AZ별 고정 IP(EIP 가능) | - |
| 특징 | Lambda 대상, WAF 연동 | 초저지연, 초당 수백만 요청 | 서드파티 방화벽 |

### 글로벌

| | CloudFront | Global Accelerator |
| --- | --- | --- |
| 프로토콜 | HTTP/HTTPS | TCP/UDP |
| 캐싱 | 있음 | 없음 |
| IP | 동적 | **고정 Anycast IP 2개** |
| 장애 조치 | 오리진 그룹 | 엔드포인트 헬스 기반, 매우 빠름 |

### 하이브리드·다중 VPC

- **Transit Gateway**: 허브 앤 스포크(VPC Peering은 전이적 라우팅 불가)
- **Direct Connect**: 전용선(일관된 대역폭·지연), 구축에 수 주. 급하면 VPN 먼저
- **Route 53 Resolver**: 온프레미스→AWS는 **Inbound** 엔드포인트, AWS→온프레미스는 **Outbound** 엔드포인트

## 실무 포인트

- gp3 전환은 무중단(Elastic Volumes)으로 할 수 있고, 성능 설정도 나중에 바꿀 수 있다.
- EKS 노드에 Graviton을 쓰려면 멀티 아키텍처 이미지(`docker buildx`)를 먼저 준비한다.
- 캐시를 넣으면 **무효화 전략**(TTL, write-through, lazy loading)을 같이 정해야 한다.

## 다음에 공부할 것

- [ ] DynamoDB 파티션 키 설계와 핫 파티션
- [ ] ElastiCache 캐싱 전략: Lazy loading vs Write-through
- [ ] SAA LAB에서 D3 고성능 연습 30문제
