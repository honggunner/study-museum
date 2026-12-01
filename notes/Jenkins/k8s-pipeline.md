---
title: Kubernetes 위의 Jenkins 파이프라인 → ArgoCD까지
date: 2026-11-19
category: Jenkins
tags: [Jenkins, Pipeline, ECR, CI/CD]
summary: 빌드 에이전트를 파드로 띄우고, 이미지를 ECR에 푸시한 뒤, 매니페스트 레포를 갱신해 ArgoCD가 배포하게 만드는 CI 흐름
---

## 전체 흐름

```text
Git push → Jenkins(빌드 파드) → 테스트 → 이미지 빌드 → ECR push
        → gitops-repo의 image tag 수정 & push → ArgoCD가 감지해 배포
```

CI(Jenkins)는 **이미지까지만**, CD는 **ArgoCD가** 맡는다. Jenkins가 클러스터에 직접 `kubectl`을 하지 않는 게 포인트.

## Jenkinsfile

```groovy
pipeline {
  agent {
    kubernetes {
      yaml '''
        apiVersion: v1
        kind: Pod
        spec:
          serviceAccountName: jenkins-builder
          containers:
            - name: kaniko
              image: gcr.io/kaniko-project/executor:debug
              command: ["sleep"]
              args: ["infinity"]
      '''
    }
  }
  environment {
    REGISTRY = '123456789012.dkr.ecr.ap-northeast-2.amazonaws.com'
    IMAGE    = "${REGISTRY}/my-api:${env.GIT_COMMIT.take(7)}"
  }
  stages {
    stage('Test') {
      steps { sh 'make test' }
    }
    stage('Build & Push') {
      steps {
        container('kaniko') {
          sh '/kaniko/executor --context . --destination $IMAGE'
        }
      }
    }
    stage('Update Manifest') {
      steps {
        sh '''
          git clone https://github.com/me/gitops-repo && cd gitops-repo
          yq -i ".image.tag = \\"${GIT_COMMIT:0:7}\\"" apps/my-api/values.yaml
          git commit -am "deploy my-api ${GIT_COMMIT:0:7}" && git push
        '''
      }
    }
  }
}
```

## 배운 점

- **Kaniko**를 쓰면 Docker 데몬 없이(= privileged 없이) 파드 안에서 이미지 빌드 가능
- ECR 푸시 권한은 빌드 파드의 ServiceAccount에 **IRSA / Pod Identity**로 부여
- 태그는 `latest` 대신 **커밋 SHA** → 어떤 코드가 배포됐는지 추적 가능
