// Metro 配置：默认行为与 Expo 一致。
// 只有在 EXPO_PUBLIC_DEMO_MODE=true 时（作品集演示版网页），
// 才把 Google Maps 换成 Leaflet + OpenStreetMap，并允许复用 server/ 里的推荐逻辑。
const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
const isDemo = process.env.EXPO_PUBLIC_DEMO_MODE === "true";

// demo/bootstrap.js 通过这个模块名加载演示 API：
// 非演示构建解析到空模块，所以不会把 ../server 打包进普通版本。
const demoApiModule = path.resolve(
  __dirname,
  isDemo ? "demo/demoApi.js" : "demo/demoApiDisabled.js"
);

const aliases = {
  "soladapt-demo-api": demoApiModule,
};

if (isDemo) {
  const serverDir = path.resolve(__dirname, "../server");

  // 允许打包 ../server/utils 与 ../server/services 中的纯 JS 逻辑
  config.watchFolders = [...(config.watchFolders ?? []), serverDir];

  Object.assign(aliases, {
    // 无需 API Key 的地图实现（接口与 @react-google-maps/api 保持一致）
    "@react-google-maps/api": path.resolve(__dirname, "demo/leafletGoogleMaps.js"),
    // 演示版不调用 Gemini；推荐文字使用服务器的确定性兜底逻辑
    "@google/genai": path.resolve(__dirname, "demo/genaiStub.js"),
  });
}

const defaultResolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (aliases[moduleName]) {
    return { type: "sourceFile", filePath: aliases[moduleName] };
  }
  return defaultResolve
    ? defaultResolve(context, moduleName, platform)
    : context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
