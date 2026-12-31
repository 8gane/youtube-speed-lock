const DEFAULTS = {
  enabled: true, speed: 2, liveNormal: true,
  subsEnabled: true, bilingual: false, subScale: 1, subEngine: "auto",
  subColor: "#ffffff", subBg: "#000000", subBgOpacity: 0.72,
  subBottom: 11, subAlign: "center", subFont: "pingfang", subBold: true,
  subStyle: "bubble", subBubbleSide: "right", subBubbleTop: 8, subBubbleAuto: true, subBubbleShape: "oval", subVertical: true,
};
const LLM_PRESETS = {
  gemini: { baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-3.8-flash" },
  meta: { baseUrl: "https://api.meta.ai/v1", model: "muse-spark-1.3" },
  claude: { baseUrl: "https://api.anthropic.com/v1", model: "claude-sonnet-5-5" },
  deepseek: { baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" },
  openai: { baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  openrouter: { baseUrl: "https://openrouter.ai/api/v1", model: "google/gemini-2.5-flash" },
  groq: { baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile" },
  ollama: { baseUrl: "http://localhost:11434/v1", model: "qwen3:8b" },
  custom: { baseUrl: "", model: "" },
};
const FONT_STACKS = {
  pingfang: "'PingFang TC','Microsoft JhengHei','Noto Sans TC',sans-serif",
  jhenghei: "'Microsoft JhengHei','PingFang TC','Noto Sans TC',sans-serif",
  noto: "'Noto Sans TC','PingFang TC','Microsoft JhengHei',sans-serif",
  serif: "'Songti TC','PMingLiU','Noto Serif TC',serif",
  kai: "'Kaiti TC','DFKai-SB','BiauKai',serif",
  rounded: "'Yuanti TC','PingFang TC','Microsoft JhengHei',sans-serif",
};
const QUICK = [1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];

const $ = (id) => document.getElementById(id);
const enabledEl = $("enabled");
const currentEl = $("currentSpeed");
const stateEl = $("stateText");
const gridEl = $("quickGrid");
const sliderEl = $("slider");
const liveNormalEl = $("liveNormal");
const subsEnabledEl = $("subsEnabled");
const bilingualEl = $("bilingual");
const subScaleEl = $("subScale");
const subEngineEl = $("subEngine");
const subStatusEl = $("subStatus");
const aiModelBtn = $("aiModelBtn");
const aiModelHint = $("aiModelHint");
const llmProviderEl = $("llmProvider");
const llmKeyEl = $("llmKey");
const llmModelEl = $("llmModel");
const llmBaseEl = $("llmBase");
const llmSaveBtn = $("llmSaveBtn");
const llmHint = $("llmHint");

let settings = { ...DEFAULTS };
let lastSourceLang = "en";

function fmt(n) {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100).replace(/0+$/, "").replace(/\.$/, "");
}

function render() {
  enabledEl.checked = settings.enabled;
  liveNormalEl.checked = settings.liveNormal !== false;
  document.body.classList.toggle("off", !settings.enabled);
  currentEl.textContent = fmt(settings.speed);
  sliderEl.value = settings.speed;
  stateEl.textContent = settings.enabled
    ? "每一支影片都固定這個速度"
    : "已關閉，YouTube 用自己的速度";
  gridEl.querySelectorAll(".speed-btn").forEach((btn) => {
    btn.classList.toggle("active", Math.abs(Number(btn.dataset.speed) - settings.speed) < 0.001);
  });
  subsEnabledEl.checked = settings.subsEnabled !== false;
  bilingualEl.checked = !!settings.bilingual;
  subScaleEl.value = settings.subScale || 1;
  subEngineEl.value = settings.subEngine || "auto";
  document.body.classList.toggle("subs-off", settings.subsEnabled === false);
  $("subBottom").value = settings.subBottom;
  $("subAlign").value = settings.subAlign;
  $("subFont").value = settings.subFont;
  $("subBold").checked = settings.subBold !== false;
  $("subColor").value = settings.subColor;
  $("subBg").value = settings.subBg;
  $("subBgOpacity").value = settings.subBgOpacity;
  $("subStyle").value = settings.subStyle || "bubble";
  $("subBubbleSide").value = settings.subBubbleSide || "right";
  $("subBubbleTop").value = settings.subBubbleTop != null ? settings.subBubbleTop : 8;
  $("subBubbleAuto").checked = settings.subBubbleAuto !== false;
  $("subBubbleShape").value = settings.subBubbleShape || "oval";
  $("subVertical").checked = settings.subVertical !== false;
  renderPreview();
}

function hexToRgba(hex, alpha) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
  if (!m) return "rgba(0,0,0," + alpha + ")";
  const n = parseInt(m[1], 16);
  return "rgba(" + (n >> 16) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + alpha + ")";
}

function renderPreview() {
  const el = $("subPreviewText");
  const box = $("subPreview");
  el.style.fontFamily = FONT_STACKS[settings.subFont] || FONT_STACKS.pingfang;
  el.style.fontSize = Math.round(20 * (settings.subScale || 1)) + "px";
  el.style.fontWeight = settings.subBold === false ? "400" : "700";
  if (settings.subStyle === "bubble") {
    el.style.color = "#111";
    el.style.background = "rgba(255,255,255," +
      (settings.subBgOpacity != null ? settings.subBgOpacity : 0.72) + ")";
    el.style.border = "3px solid #111";
    el.style.borderRadius = "20px";
    el.style.padding = "10px 16px";
  } else {
    el.style.color = settings.subColor;
    el.style.background = hexToRgba(settings.subBg, settings.subBgOpacity);
    el.style.border = "none";
    el.style.borderRadius = "6px";
    el.style.padding = "2px 10px";
  }
  box.style.justifyContent =
    settings.subAlign === "left" ? "flex-start" :
    settings.subAlign === "right" ? "flex-end" : "center";
  box.style.paddingBottom = Math.round(10 + settings.subBottom * 0.8) + "px";
}

function save() {
  chrome.storage.sync.set(settings);
  render();
}

QUICK.forEach((speed) => {
  const btn = document.createElement("button");
  btn.className = "speed-btn" + (speed >= 2 ? " big" : "");
  btn.dataset.speed = speed;
  btn.textContent = fmt(speed) + "x";
  btn.addEventListener("click", () => {
    settings.speed = speed;
    settings.enabled = true;
    save();
  });
  gridEl.appendChild(btn);
});

enabledEl.addEventListener("change", () => { settings.enabled = enabledEl.checked; save(); });
liveNormalEl.addEventListener("change", () => { settings.liveNormal = liveNormalEl.checked; save(); });
sliderEl.addEventListener("input", () => {
  settings.speed = Number(sliderEl.value);
  settings.enabled = true;
  save();
});
subsEnabledEl.addEventListener("change", () => { settings.subsEnabled = subsEnabledEl.checked; save(); });
bilingualEl.addEventListener("change", () => { settings.bilingual = bilingualEl.checked; save(); });
subScaleEl.addEventListener("input", () => { settings.subScale = Number(subScaleEl.value); save(); });
subEngineEl.addEventListener("change", () => { settings.subEngine = subEngineEl.value; save(); });
$("subBottom").addEventListener("input", (e) => { settings.subBottom = Number(e.target.value); save(); });
$("subAlign").addEventListener("change", (e) => { settings.subAlign = e.target.value; save(); });
$("subFont").addEventListener("change", (e) => { settings.subFont = e.target.value; save(); });
$("subBold").addEventListener("change", (e) => { settings.subBold = e.target.checked; save(); });
$("subColor").addEventListener("input", (e) => { settings.subColor = e.target.value; save(); });
$("subBg").addEventListener("input", (e) => { settings.subBg = e.target.value; save(); });
$("subBgOpacity").addEventListener("input", (e) => { settings.subBgOpacity = Number(e.target.value); save(); });
$("subStyle").addEventListener("change", (e) => { settings.subStyle = e.target.value; save(); });
$("subBubbleSide").addEventListener("change", (e) => { settings.subBubbleSide = e.target.value; save(); });
$("subBubbleTop").addEventListener("input", (e) => { settings.subBubbleTop = Number(e.target.value); save(); });
$("subBubbleAuto").addEventListener("change", (e) => { settings.subBubbleAuto = e.target.checked; save(); });
$("subBubbleShape").addEventListener("change", (e) => { settings.subBubbleShape = e.target.value; save(); });
$("subVertical").addEventListener("change", (e) => { settings.subVertical = e.target.checked; save(); });

// ---- AI 精準翻譯設定（金鑰只存本機 storage.local）----
llmProviderEl.addEventListener("change", () => {
  const preset = LLM_PRESETS[llmProviderEl.value];
  if (preset) {
    llmBaseEl.value = preset.baseUrl;
    llmModelEl.value = preset.model;
  }
});
chrome.storage.local.get(["llmConfig"], (items) => {
  const cfg = items.llmConfig;
  if (cfg) {
    llmProviderEl.value = cfg.provider || "gemini";
    llmKeyEl.value = cfg.apiKey || "";
    llmModelEl.value = cfg.model || "";
    llmBaseEl.value = cfg.baseUrl || "";
    llmHint.textContent = "已儲存 AI 設定（" + (cfg.model || "") + "）。開日文或英文影片就會用 AI 精準翻譯成台灣繁體中文。";
  } else {
    const preset = LLM_PRESETS.gemini;
    llmBaseEl.value = preset.baseUrl;
    llmModelEl.value = preset.model;
  }
});
llmSaveBtn.addEventListener("click", async () => {
  const cfg = {
    provider: llmProviderEl.value,
    apiKey: llmKeyEl.value.trim(),
    model: llmModelEl.value.trim(),
    baseUrl: llmBaseEl.value.trim().replace(/\/+$/, ""),
  };
  if (!cfg.baseUrl || !cfg.model || (cfg.provider !== "ollama" && !cfg.apiKey)) {
    llmHint.textContent = "請填金鑰、模型與端點（Ollama 本機可免金鑰，隨便填一個字也可以）。";
    return;
  }
  llmSaveBtn.disabled = true;
  llmSaveBtn.textContent = "測試翻譯中…";
  try {
    // 向使用者申請連到該供應商的權限（只限這個網域）
    const origin = new URL(cfg.baseUrl).origin + "/*";
    const granted = await chrome.permissions.request({ origins: [origin] });
    if (!granted) throw new Error("未授權連到 " + origin);
    const candidates = [cfg.model];
    if (/api\.anthropic\.com/.test(cfg.baseUrl)) {
      for (const m of ["claude-sonnet-5-5", "claude-sonnet-4-6",
                       "claude-sonnet-4-5", "claude-haiku-4-5"]) {
        if (!candidates.includes(m)) candidates.push(m);
      }
    }
    if (/generativelanguage\.googleapis\.com/.test(cfg.baseUrl)) {
      for (const m of ["gemini-3.8-flash", "gemini-3.6-flash",
                       "gemini-3.5-flash-lite", "gemini-2.5-flash",
                       "gemini-2.5-flash-lite"]) {
        if (!candidates.includes(m)) candidates.push(m);
      }
    }
    let out = null;
    let lastError = null;
    for (const model of candidates) {
      llmSaveBtn.textContent = "測試 " + model + " 中…";
      const res = await fetch(cfg.baseUrl + "/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + (cfg.apiKey || "ollama"),
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          max_tokens: 1024,
          messages: [
            { role: "system", content: "把輸入翻成台灣繁體中文，用詞遣詞完全是台灣習慣，不出現簡體字。只輸出譯文。" },
            { role: "user", content: "この動画のソフトウェアは、ネットワークの品質をチェックします。" },
          ],
        }),
      });
      if (res.ok) {
        const data = await res.json();
        out = data.choices && data.choices[0] && data.choices[0].message &&
          data.choices[0].message.content;
        if (out) { cfg.model = model; llmModelEl.value = model; break; }
        lastError = new Error(model + " 沒有回傳譯文");
        continue;
      }
      const detail = (await res.text()).slice(0, 160);
      lastError = new Error("供應商回應 " + res.status + "（" + model + "）：" + detail);
      if (![429, 404, 500, 502, 503].includes(res.status)) break;
      // 模型塞車/限流：自動換下一個
    }
    if (!out) throw lastError || new Error("供應商沒有回傳譯文");
    await chrome.storage.local.set({ llmConfig: cfg });
    llmHint.textContent = "測試成功，已儲存。範例譯文：" + out.trim();
  } catch (e) {
    llmHint.textContent = "測試失敗，未儲存：" + e.message;
  } finally {
    llmSaveBtn.disabled = false;
    llmSaveBtn.textContent = "儲存並測試 AI 翻譯";
  }
});

// 字幕狀態（content script 寫入 storage.local）
function renderStatus(local) {
  if (local.lastSourceLang) lastSourceLang = local.lastSourceLang;
  const s = local.subsStatus;
  if (!s || Date.now() - s.updated > 10 * 60 * 1000) return;
  const engineName = { llm: "AI 精準翻譯", "chrome-ai": "Chrome 內建 AI", youtube: "YouTube 翻譯軌" }[s.engine] || "";
  const fd = local.faceDebug;
  const faceInfo = fd && Date.now() - fd.at < 30000
    ? (fd.unsupported ? "　人臉偵測：此 Chrome 不支援"
       : fd.reason ? "　人臉偵測：" + fd.reason
       : `　人臉：${fd.faces} 張，講話者位置 ${fd.speakerCx}%（${fd.scores}）`)
    : "";
  subStatusEl.textContent =
    (s.sourceLang ? `目前影片字幕：${s.sourceLang}　` : "") +
    (engineName ? `引擎：${engineName}　` : "") +
    (s.message || "") + faceInfo;
}
chrome.storage.local.get(["subsStatus", "lastSourceLang", "faceDebug"], renderStatus);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local") {
    chrome.storage.local.get(["subsStatus", "lastSourceLang", "faceDebug"], renderStatus);
  }
});

// 啟用／下載 Chrome AI 語言包：下載需要使用者手勢，所以放在這個按鈕的點擊裡
aiModelBtn.addEventListener("click", async () => {
  if (typeof Translator === "undefined") {
    aiModelHint.textContent = "這個 Chrome 沒有內建 Translator API，請更新到桌面版 Chrome 138 以上，或改用 YouTube 翻譯軌。";
    return;
  }
  const source = lastSourceLang || "en";
  aiModelBtn.disabled = true;
  aiModelBtn.textContent = `檢查 ${source} → 繁體中文模型中…`;
  try {
    const opts = { sourceLanguage: source, targetLanguage: "zh-Hant" };
    const availability = await Translator.availability(opts);
    if (availability === "unavailable") {
      aiModelHint.textContent = `Chrome AI 不支援 ${source} → 繁體中文，會自動退回 YouTube 翻譯軌。`;
      return;
    }
    if (availability === "available") {
      aiModelHint.textContent = `${source} → 繁體中文模型已就緒，開影片就會自動翻譯。`;
      return;
    }
    aiModelBtn.textContent = "下載語言包中…";
    await Translator.create({
      ...opts,
      monitor(m) {
        m.addEventListener("downloadprogress", (e) => {
          const pct = Math.round((e.loaded || 0) * 100);
          aiModelBtn.textContent = `下載語言包中… ${pct}%`;
        });
      },
    });
    aiModelHint.textContent = `${source} → 繁體中文模型下載完成，重新整理影片頁面即可。`;
  } catch (e) {
    aiModelHint.textContent = "模型啟用失敗：" + e.message;
  } finally {
    aiModelBtn.disabled = false;
    aiModelBtn.textContent = "啟用／下載 Chrome AI 翻譯模型";
  }
});

chrome.storage.sync.get(DEFAULTS, (items) => {
  settings = {
    ...DEFAULTS,
    ...items,
    speed: Math.min(4, Math.max(0.25, Number(items.speed) || DEFAULTS.speed)),
  };
  render();
});


// 人臉跟隨需要畫面擷取授權（<all_urls>），由使用者按鈕授權
const facePermBtn = $("facePermBtn");
const facePermHint = $("facePermHint");
async function refreshFacePerm() {
  const has = await chrome.permissions.contains({ origins: ["<all_urls>"] });
  facePermBtn.style.display = has ? "none" : "";
  facePermHint.textContent = has
    ? "人臉跟隨已授權（畫面只在本機分析，不上傳）"
    : "你的 Chrome 沒有內建人臉偵測，需要授權擷取畫面才能用膚色偵測找臉，畫面只在本機分析。";
}
facePermBtn.addEventListener("click", async () => {
  let ok = false;
  try {
    ok = await chrome.permissions.request({ origins: ["<all_urls>"] });
  } catch (e) {
    facePermHint.textContent = "授權失敗：" + e.message;
    return;
  }
  facePermHint.textContent = ok
    ? "已授權，重新整理 YouTube 頁面後框就會跟人"
    : "未授權，對話框會固定在手動位置";
  refreshFacePerm();
});
refreshFacePerm();

// 分類頁籤：影片加速／字幕設定
const showTab = (subs) => {
  $("tabSpeed").style.display = subs ? "none" : "";
  $("tabSubs").style.display = subs ? "" : "none";
  $("tabBtnSpeed").classList.toggle("active", !subs);
  $("tabBtnSubs").classList.toggle("active", subs);
};
$("tabBtnSpeed").addEventListener("click", () => showTab(false));
$("tabBtnSubs").addEventListener("click", () => showTab(true));
