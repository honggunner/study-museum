/* SAA LAB 설정 — AWS Certified Solutions Architect – Associate (SAA-C03) */
Lab({
  key: "saa",
  track: "aws",
  short: "SAA",
  code: "SAA-C03",
  level: "Associate",
  name: "AWS Certified Solutions Architect – Associate",
  color: "#3dffa8",
  intro: "문제를 풀고 답을 고르면 채점과 해설이 나옵니다. 실전처럼 65문항·130분으로 풀거나, 한 문제씩 바로 정답을 확인하세요.",
  questions: () => window.SAA_Q,
  noteCategory: "AWS SAA",
  exam: { count: 65, minutes: 130, pass: 72, target: 80 },
  perSet: { 1: 20, 2: 17, 3: 15, 4: 13 }, // 65문항 = 도메인 비중 30/26/24/20%
  domains: {
    1: { name: "보안 아키텍처", en: "Secure", weight: 30, color: "#ff4d6a", note: "SAA-02-secure-architectures" },
    2: { name: "복원력 아키텍처", en: "Resilient", weight: 26, color: "#4da3ff", note: "SAA-03-resilient-architectures" },
    3: { name: "고성능 아키텍처", en: "High-Performing", weight: 24, color: "#b48cff", note: "SAA-04-high-performing-architectures" },
    4: { name: "비용 최적화", en: "Cost-Optimized", weight: 20, color: "#3dffa8", note: "SAA-05-cost-optimized-architectures" },
  },
  facts: ["<b>65</b>문항(채점 50 + 비채점 15)", "<b>130</b>분", "합격 <b>720</b>/1000", "객관식 · 복수 응답"],
  foot: [
    "※ 합격선 720점은 환산 점수라 정답률과 정확히 같지 않아요. 여기서는 정답률 72%를 기준선으로 표시하고, 실전 대비로는 모의고사 80% 이상을 목표로 잡으세요.",
    "※ 문제는 시험 가이드 범위로 직접 만든 연습 문제예요. 실제 시험 버전·범위는 응시 전에 AWS 공식 시험 가이드에서 확인하세요.",
  ],
});
