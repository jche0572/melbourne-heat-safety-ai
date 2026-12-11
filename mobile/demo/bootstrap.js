// 只在作品集演示版（EXPO_PUBLIC_DEMO_MODE=true 的网页构建）中启用。
// 普通开发与手机版不受影响。
import { Platform } from "react-native";

const isDemo =
  process.env.EXPO_PUBLIC_DEMO_MODE === "true" && Platform.OS === "web";

if (isDemo) {
  // 必须在 App 加载前替换 fetch 和定位
  require("soladapt-demo-api").installDemoApi();

  // 页面底部的小提示条，说明这是演示版及数据来源
  if (typeof document !== "undefined") {
    const showBanner = () => {
      if (document.getElementById("soladapt-demo-banner")) return;
      const banner = document.createElement("div");
      banner.id = "soladapt-demo-banner";
      banner.setAttribute("role", "note");
      banner.style.cssText =
        "position:fixed;left:50%;transform:translateX(-50%);bottom:92px;z-index:99999;" +
        "max-width:92vw;padding:5px 10px;border-radius:999px;white-space:nowrap;" +
        "background:rgba(20,32,28,.82);color:#fff;font:11px/1.4 system-ui,sans-serif;" +
        "display:flex;gap:8px;align-items:center;box-shadow:0 2px 8px rgba(0,0,0,.25)";
      banner.innerHTML =
        "<span>Portfolio demo · sample location: Melbourne CBD</span>";
      const close = document.createElement("button");
      close.type = "button";
      close.setAttribute("aria-label", "Dismiss demo notice");
      close.textContent = "×";
      close.style.cssText =
        "background:none;border:0;color:#fff;font-size:16px;line-height:1;cursor:pointer;padding:0 2px";
      close.onclick = () => banner.remove();
      banner.appendChild(close);
      document.body.appendChild(banner);
      // 几秒后自动消失，避免遮挡页面底部按钮
      setTimeout(() => banner.remove(), 9000);
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", showBanner);
    } else {
      showBanner();
    }
  }
}
