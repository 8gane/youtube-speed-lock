// MAIN world bridge（跑在 YouTube 頁面自己的 JS 環境）
// 為什麼需要它：
// 1) 字幕軌清單與播放器 API（getPlayerResponse / setOption）只有頁面環境拿得到。
// 2) timedtext 現在要求播放器自己產生的 pot（proof-of-origin）token，
//    直接抓 captionTracks[].baseUrl 會拿到 HTTP 200 空內容；
//    必須攔截播放器自己發出的 timedtext 請求，沿用那個帶 pot 的 URL。
// 3) Chrome 內建 AI Translator API 只在頁面（MAIN）環境可用，
//    isolated content script 拿不到。
// 與 isolated 端用 postMessage 溝通；這裡不接觸任何金鑰或使用者資料。
(() => {
  "use strict";
  if (window.__ytZhTwBridge) return;
  window.__ytZhTwBridge = true;

  const captured = new Map(); // videoId -> timedtext URL（帶 pot）

  function noteTimedtext(url) {
    try {
      const u = new URL(url, location.href);
      if (!u.pathname.includes("/api/timedtext")) return;
      const vid = u.searchParams.get("v") || "";
      captured.set(vid, u.href);
      window.postMessage(
        { source: "ytzhtw-main", event: "timedtext", videoId: vid },
        location.origin
      );
    } catch (_) {}
  }

  // 攔截播放器自己的請求（只記錄 URL，不改內容、不擋請求）
  const origFetch = window.fetch;
  window.fetch = function (...args) {
    try {
      const input = args[0];
      noteTimedtext(typeof input === "string" ? input : input && input.url);
    } catch (_) {}
    return origFetch.apply(this, args);
  };
  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    try { noteTimedtext(url); } catch (_) {}
    return origOpen.call(this, method, url, ...rest);
  };

  function player() {
    return document.getElementById("movie_player");
  }

  function playerResponse() {
    const p = player();
    try {
      const r = p && p.getPlayerResponse && p.getPlayerResponse();
      if (r && r.videoDetails) return r;
    } catch (_) {}
    return window.ytInitialPlayerResponse || null;
  }

  function getTracks() {
    const resp = playerResponse();
    if (!resp) return null;
    const urlVid = new URLSearchParams(location.search).get("v") || "";
    const details = resp.videoDetails || {};
    // SPA 換頁時 ytInitialPlayerResponse 可能是上一支的，videoId 對不上就不用
    if (urlVid && details.videoId && details.videoId !== urlVid) return null;
    const renderer =
      resp.captions && resp.captions.playerCaptionsTracklistRenderer;
    const tracks = ((renderer && renderer.captionTracks) || []).map((t) => ({
      languageCode: t.languageCode || "",
      kind: t.kind || "",
      name:
        (t.name && (t.name.simpleText ||
          (t.name.runs || []).map((r) => r.text).join(""))) || "",
      isTranslatable: !!t.isTranslatable,
    }));
    let current = null;
    try {
      const p = player();
      const opt = p && p.getOption && p.getOption("captions", "track");
      if (opt && opt.languageCode) {
        current = { languageCode: opt.languageCode, kind: opt.kind || "" };
      }
    } catch (_) {}
    return {
      videoId: details.videoId || urlVid,
      isLive: !!(details.isLive || details.isLiveContent),
      title: details.title || "",
      tracks,
      current,
      hasCaptured: captured.has(details.videoId || urlVid),
    };
  }

  function enableCaptions(track) {
    const p = player();
    if (!p) throw new Error("找不到播放器");
    try { p.loadModule && p.loadModule("captions"); } catch (_) {}
    if (p.setOption) {
      p.setOption("captions", "track", {
        languageCode: track.languageCode,
        kind: track.kind || undefined,
      });
      try { p.setOption("captions", "reload", true); } catch (_) {}
    }
    // 保底：CC 按鈕沒開就點開（觸發播放器發 timedtext 請求）
    setTimeout(() => {
      const btn = document.querySelector(".ytp-subtitles-button");
      if (btn && btn.getAttribute("aria-pressed") === "false") btn.click();
    }, 300);
    return true;
  }

  function disableCaptions() {
    const btn = document.querySelector(".ytp-subtitles-button");
    if (btn && btn.getAttribute("aria-pressed") === "true") btn.click();
    return true;
  }

  async function fetchCues({ videoId, tlang }) {
    let url = captured.get(videoId);
    if (!url) {
      // 保底：從 Resource Timing 找播放器發過的 timedtext
      const entries = performance.getEntriesByType("resource");
      for (let i = entries.length - 1; i >= 0; i--) {
        if (entries[i].name.includes("/api/timedtext")) {
          noteTimedtext(entries[i].name);
          url = captured.get(videoId) || entries[i].name;
          break;
        }
      }
    }
    if (!url) throw new Error("尚未攔截到播放器的字幕請求");
    const u = new URL(url);
    u.searchParams.set("fmt", "json3");
    if (tlang) u.searchParams.set("tlang", tlang);
    else u.searchParams.delete("tlang");
    const res = await origFetch(u.href, { credentials: "include" });
    const text = await res.text();
    if (!text) throw new Error("字幕回應是空的（pot 可能已失效）");
    const data = JSON.parse(text);
    return (data.events || [])
      .filter((e) => e.segs && e.segs.length)
      .map((e) => ({
        start: (e.tStartMs || 0) / 1000,
        dur: (e.dDurationMs || 0) / 1000,
        text: e.segs.map((s) => s.utf8 || "").join(""),
      }));
  }

  // ---- Chrome 內建 AI 翻譯（裝置端、免金鑰、免上傳）----
  const translators = new Map(); // sourceLang -> Promise<Translator>
  async function getTranslator(sourceLanguage) {
    if (typeof Translator === "undefined") {
      const err = new Error("此 Chrome 沒有內建 Translator API（需桌面版 Chrome 138+）");
      err.code = "NO_TRANSLATOR";
      throw err;
    }
    const key = sourceLanguage;
    if (!translators.has(key)) {
      translators.set(key, (async () => {
        const opts = { sourceLanguage, targetLanguage: "zh-Hant" };
        const availability = await Translator.availability(opts);
        if (availability === "unavailable") {
          const err = new Error(`Chrome AI 不支援 ${sourceLanguage} → 繁體中文`);
          err.code = "UNAVAILABLE";
          throw err;
        }
        // downloadable/downloading 時 create 會觸發下載；
        // 若瀏覽器要求使用者手勢，這裡會失敗，isolated 端會提示去點插件圖示啟用。
        return Translator.create(opts);
      })());
      translators.get(key).catch(() => translators.delete(key));
    }
    return translators.get(key);
  }

  async function translateBatch({ texts, sourceLanguage }) {
    const translator = await getTranslator(sourceLanguage);
    const out = [];
    for (const text of texts) {
      out.push(text ? await translator.translate(text) : "");
    }
    return out;
  }

  async function translatorAvailability({ sourceLanguage }) {
    if (typeof Translator === "undefined") return "no-api";
    try {
      return await Translator.availability({
        sourceLanguage,
        targetLanguage: "zh-Hant",
      });
    } catch (_) {
      return "unavailable";
    }
  }

  const actions = {
    getTracks,
    enableCaptions,
    disableCaptions,
    fetchCues,
    translateBatch,
    translatorAvailability,
    hasCaptured: ({ videoId }) => captured.has(videoId),
  };

  window.addEventListener("message", async (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const msg = event.data;
    if (!msg || msg.source !== "ytzhtw-iso" || !msg.id) return;
    const fn = actions[msg.action];
    if (!fn) return;
    try {
      const result = await fn(msg.payload || {});
      window.postMessage(
        { source: "ytzhtw-main", id: msg.id, ok: true, result },
        location.origin
      );
    } catch (e) {
      window.postMessage(
        {
          source: "ytzhtw-main",
          id: msg.id,
          ok: false,
          error: String((e && e.message) || e),
          code: (e && e.code) || "",
        },
        location.origin
      );
    }
  });
})();
