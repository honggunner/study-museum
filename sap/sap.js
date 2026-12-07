/* SAP LAB 설정 — AWS Certified Solutions Architect – Professional (SAP-C03) */
Lab({
  key: "sap",
  track: "aws",
  short: "SAP",
  code: "SAP-C03",
  level: "Professional",
  name: "AWS Certified Solutions Architect – Professional",
  color: "#ffd166",
  intro: "긴 시나리오 문제에서 '가장 운영 부담이 적은', '가장 비용 효율적인' 답을 고르는 연습입니다. 실전처럼 75문항·180분으로 풀거나, 한 문제씩 바로 해설을 확인하세요.",
  questions: () => window.SAP_Q,
  noteCategory: "AWS SAP",
  exam: { count: 75, minutes: 180, pass: 75, target: 80 },
  perSet: { 1: 19, 2: 19, 3: 11, 4: 11, 5: 15 }, // 75문항 ≈ 도메인 비중 25/25/15/15/20%
  domains: {
    1: { name: "클라우드 네이티브 설계·구현", en: "Cloud-Native Design", weight: 25, color: "#4da3ff", note: "SAP-02-cloud-native-design" },
    2: { name: "보안·규정 준수·거버넌스", en: "Security & Governance", weight: 25, color: "#ff4d6a", note: "SAP-03-security-governance" },
    3: { name: "비용 최적화 설계", en: "Cost-Optimized Design", weight: 15, color: "#3dffa8", note: "SAP-04-cost-optimization" },
    4: { name: "복원력·마이그레이션·BC", en: "Resilience & Migration", weight: 15, color: "#b48cff", note: "SAP-05-resilience-migration" },
    5: { name: "운영 우수성·자동화", en: "Operational Excellence", weight: 20, color: "#ffd166", note: "SAP-06-operations-automation" },
  },
  facts: ["<b>75</b>문항(채점 65 + 비채점 10)", "<b>180</b>분", "합격 <b>750</b>/1000 ⚠️", "객관식 · 복수 응답"],
  foot: [
    "※ SAP-C03은 2026-11-17부터 SAP-C02를 대체했어요. 합격선은 750점으로 알려져 있지만 자료마다 다르니(⚠️ 확인 필요) 응시 전에 AWS 공식 시험 가이드에서 꼭 확인하세요. 여기서는 정답률 75%를 기준선, 80% 이상을 목표로 표시해요.",
    "※ 문제는 시험 가이드 범위로 직접 만든 연습 문제예요. 실제 시험 문제(덤프)가 아닙니다.",
  ],
});
