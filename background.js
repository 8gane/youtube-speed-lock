// 在工具列圖示上用徽章顯示目前固定倍速，關閉時不顯示。
const DEFAULTS = { enabled: true, speed: 2 };

function fmt(speed) {
  const n = Number(speed);
  if (!Number.isFinite(n)) return "";
  return (Number.isInteger(n) ? String(n) : String(n).replace(/0+$/, "").replace(/\.$/, "")) + "x";
}

async function refreshBadge() {
  const items = await chrome.storage.sync.get(DEFAULTS);
  const text = items.enabled === false ? "" : fmt(items.speed);
  await chrome.action.setBadgeText({ text });
  await chrome.action.setBadgeBackgroundColor({ color: "#cc0000" });
  await chrome.action.setBadgeTextColor?.({ color: "#ffffff" });
}

chrome.runtime.onInstalled.addListener(async () => {
  const items = await chrome.storage.sync.get(DEFAULTS);
  await chrome.storage.sync.set({
    enabled: items.enabled !== false,
    speed: Number(items.speed) || DEFAULTS.speed,
  });
  refreshBadge();
});
chrome.runtime.onStartup.addListener(refreshBadge);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && (changes.enabled || changes.speed)) refreshBadge();
});
refreshBadge();

// 人臉偵測備援：擷取目前分頁畫面給 content script 分析（只在本機處理）
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "captureTab" && sender.tab) {
    chrome.tabs.captureVisibleTab(sender.tab.windowId,
      { format: "jpeg", quality: 55 })
      .then((dataUrl) => sendResponse({ dataUrl }))
      .catch((e) => sendResponse({ error: String(e && e.message || e) }));
    return true;
  }
});

// 3D Face Mesh：offscreen document 執行（content script 載 ESM/WASM 會被頁面 CSP 擋）
let offscreenPromise = null;
async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  if (!offscreenPromise) {
    offscreenPromise = chrome.offscreen.createDocument({
      url: "mesh.html",
      reasons: ["WORKERS"],
      justification: "MediaPipe Face Landmarker 3D 人臉偵測（本機處理）",
    }).finally(() => { offscreenPromise = null; });
  }
  await offscreenPromise;
}
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "meshDetect" && sender.tab) {
    (async () => {
      await ensureOffscreen();
      return chrome.runtime.sendMessage(
        { type: "meshDetectOffscreen", dataUrl: msg.dataUrl });
    })()
      .then((res) => sendResponse(res || { error: "offscreen 無回應" }))
      .catch((e) => sendResponse(
        { error: String(e && e.message || e).slice(0, 120) }));
    return true;
  }
});
