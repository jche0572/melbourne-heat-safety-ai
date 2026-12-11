// 演示版占位：浏览器里不调用 Gemini。
// 推荐文字走 server/services/activityRecommendationLlm.js 的确定性兜底逻辑。
class GoogleGenAI {
  constructor() {
    throw new Error("Gemini is not available in the static demo");
  }
}

const ThinkingLevel = {};

module.exports = { GoogleGenAI, ThinkingLevel };
