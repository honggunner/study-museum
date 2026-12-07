/* CKA LAB 설정 — Certified Kubernetes Administrator (CNCF · Linux Foundation) */
Lab({
  key: "cka",
  track: "k8s",
  short: "CKA",
  code: "CKA",
  level: "Administrator",
  name: "Certified Kubernetes Administrator (CNCF · Linux Foundation)",
  color: "#7aa2ff",
  intro: "실제 CKA는 터미널에서 직접 클러스터를 고치는 실습형 시험이에요. 여기서는 '어떤 명령어·어떤 YAML이 맞는가'를 고르면서 개념과 문법을 다지고, 손 연습은 노트의 치트시트와 killer.sh로 합니다.",
  questions: () => window.CKA_Q,
  noteCategory: "CKA",
  exam: { count: 40, minutes: 80, pass: 66, target: 80 },
  perSet: { 1: 10, 2: 6, 3: 8, 4: 4, 5: 12 }, // 40문항 = 도메인 비중 25/15/20/10/30%
  domains: {
    1: { name: "클러스터 아키텍처·설치·구성", en: "Cluster Architecture, Installation & Configuration", weight: 25, color: "#4da3ff", note: "CKA-02-cluster-architecture" },
    2: { name: "워크로드·스케줄링", en: "Workloads & Scheduling", weight: 15, color: "#b48cff", note: "CKA-03-workloads-scheduling" },
    3: { name: "서비스·네트워킹", en: "Services & Networking", weight: 20, color: "#3dffa8", note: "CKA-04-services-networking" },
    4: { name: "스토리지", en: "Storage", weight: 10, color: "#ffb547", note: "CKA-05-storage" },
    5: { name: "트러블슈팅", en: "Troubleshooting", weight: 30, color: "#ff4d6a", note: "CKA-06-troubleshooting" },
  },
  facts: ["실습 과제 <b>15~20</b>개", "<b>120</b>분", "합격 <b>66%</b>", "터미널 실습형 · Kubernetes <b>v1.35</b> ⚠️"],
  foot: [
    "※ 실제 시험은 객관식이 아니라 원격 데스크톱 터미널에서 여러 클러스터를 직접 다루는 실습형이에요. 여기 모의고사(40문항·80분)는 개념·명령어 점검용이고, 시험 등록 시 주어지는 killer.sh 시뮬레이터 2회로 실전 감각을 꼭 익히세요.",
    "※ 시험 Kubernetes 버전(현재 v1.35로 알려짐 ⚠️)과 도메인 비중은 바뀔 수 있으니 응시 전에 CNCF·Linux Foundation 공식 커리큘럼에서 확인하세요.",
    "※ 문제는 공식 커리큘럼 범위로 직접 만든 연습 문제예요. 실제 시험 문제(덤프)가 아닙니다.",
  ],
});
