// 演示版构建后处理：
// 1. 给 index.html 加上分享预览（Open Graph）信息，LinkedIn 等网站才能显示标题和图片
// 2. 复制预览图，并生成 GitHub Pages 需要的 404.html 与 .nojekyll
const fs = require("fs");
const path = require("path");

const outDir = path.resolve(__dirname, "..", process.argv[2] || "dist-demo");
const siteUrl = "https://jche0572.github.io/melbourne-heat-safety-ai/";
const title = "SolAdapt – Heat & UV planning for older adults in Melbourne";
const description =
  "Live web demo: nearby shade and water map, heat-aware activity planner and an ML thermal-comfort model, using Open-Meteo and City of Melbourne open data.";

fs.copyFileSync(path.join(__dirname, "og-image.png"), path.join(outDir, "og-image.png"));

const indexPath = path.join(outDir, "index.html");
let html = fs.readFileSync(indexPath, "utf8");

const meta = [
  `<meta name="description" content="${description}" />`,
  `<meta property="og:type" content="website" />`,
  `<meta property="og:url" content="${siteUrl}" />`,
  `<meta property="og:title" content="${title}" />`,
  `<meta property="og:description" content="${description}" />`,
  `<meta property="og:image" content="${siteUrl}og-image.png" />`,
  `<meta property="og:image:width" content="1200" />`,
  `<meta property="og:image:height" content="627" />`,
  `<meta name="twitter:card" content="summary_large_image" />`,
].join("\n    ");

html = html
  .replace("<title>SolAdapt</title>", `<title>${title}</title>\n    ${meta}`);

fs.writeFileSync(indexPath, html);
fs.writeFileSync(path.join(outDir, "404.html"), html);
fs.writeFileSync(path.join(outDir, ".nojekyll"), "");

console.log("Demo post-build done:", outDir);
