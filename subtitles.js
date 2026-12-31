// YouTube 繁中字幕（isolated content script）
// 流程：偵測字幕軌語言 → 已是繁中就開原生字幕；不是繁中就自動開字幕、
// 抓整軌字幕、用 Chrome 內建 AI（裝置端）翻成繁體中文，
// 在播放器上疊自己的字幕層並隱藏原生層，避免兩層重疊。
// AI 不可用時退回 YouTube 自己的 tlang=zh-TW 翻譯軌；
// 直播或抓軌失敗時退回讀畫面上正在顯示的字幕逐句翻譯。
(() => {
  "use strict";

  const DEFAULTS = {
    subsEnabled: true,
    bilingual: false,
    subScale: 1,
    subEngine: "auto", // auto | llm | chrome | youtube
    subColor: "#ffffff",
    subBg: "#000000",
    subBgOpacity: 0.72,
    subBottom: 11, // 距底部 %
    subAlign: "center", // left | center | right
    subFont: "pingfang",
    subBold: true,
    subStyle: "bubble", // bar 底部字幕 | bubble 漫畫對話框
    subBubbleSide: "right", // 對話框在人頭左邊或右邊
    subBubbleTop: 8, // 對話框距頂部 %
    subBubbleAuto: true, // 自動辨識人頭，對話框放人頭旁邊不遮臉
    subBubbleShape: "oval",
    subVertical: true, // 直排（由右至左） // oval 經典橢圓 | cloud 雲朵思考 | spiky 爆炸 | rect 圓角方框
  };

  // 漫畫對話框款式（SVG 路徑，尾巴朝左下；左邊框時鏡像）
  const BUBBLE_SHAPES = {
    oval: '<path d="M200 8 C310 8 392 62 392 150 C392 238 315 292 205 294 ' +
      'C170 295 140 290 116 282 L54 314 L88 266 C38 246 8 204 8 150 ' +
      'C8 62 90 8 200 8 Z"/>',
    cloud: '<path d="M368,145 A34,30 0 0 1 351,194 A34,30 0 0 1 305,233 ' +
      'A34,30 0 0 1 237,254 A34,30 0 0 1 163,254 A34,30 0 0 1 95,233 ' +
      'A34,30 0 0 1 49,194 A34,30 0 0 1 32,145 A34,30 0 0 1 49,96 ' +
      'A34,30 0 0 1 95,57 A34,30 0 0 1 163,36 A34,30 0 0 1 237,36 ' +
      'A34,30 0 0 1 305,57 A34,30 0 0 1 351,96 A34,30 0 0 1 368,145 Z"/>' +
      '<circle cx="105" cy="278" r="17"/><circle cx="72" cy="302" r="11"/>',
    spiky: '<path d="M385,148 L342,166 L374,193 L325,199 L342,233 L293,227 ' +
      'L292,262 L249,245 L232,278 L200,251 L168,278 L151,245 L108,262 ' +
      'L107,227 L58,233 L75,199 L26,193 L58,166 L15,148 L58,130 L26,103 ' +
      'L75,97 L58,63 L107,69 L107,34 L151,51 L168,18 L200,45 L232,18 ' +
      'L249,51 L292,34 L293,69 L342,63 L325,97 L374,103 L342,130 Z"/>',
    rect: '<path d="M52 22 H348 Q382 22 382 56 V238 Q382 272 348 272 ' +
      'H150 L74 312 L96 272 H52 Q18 272 18 238 V56 Q18 22 52 22 Z"/>',
  };
  const FONT_STACKS = {
    pingfang: "'PingFang TC','Microsoft JhengHei','Noto Sans TC',sans-serif",
    jhenghei: "'Microsoft JhengHei','PingFang TC','Noto Sans TC',sans-serif",
    noto: "'Noto Sans TC','PingFang TC','Microsoft JhengHei',sans-serif",
    serif: "'Songti TC','PMingLiU','Noto Serif TC',serif",
    kai: "'Kaiti TC','DFKai-SB','BiauKai',serif",
    rounded: "'Yuanti TC','PingFang TC','Microsoft JhengHei',sans-serif",
  };
  let settings = { ...DEFAULTS };

  // ---------- 純函式（可單元測試）----------
  function classifyLang(code) {
    const c = String(code || "").toLowerCase();
    if (/^zh-(tw|hk|hant)/.test(c)) return "zh-Hant";
    if (/^zh/.test(c)) return "zh-Hans";
    return "other";
  }

  // Chrome Translator 用的來源語言碼：en-US→en、zh-CN→zh、pt-BR→pt
  function translatorSource(code) {
    const c = String(code || "").toLowerCase();
    if (classifyLang(c) === "zh-Hans") return "zh";
    return c.split("-")[0];
  }

  function pickTrack(tracks, current) {
    if (!tracks || !tracks.length) return null;
    const hant = tracks.filter((t) => classifyLang(t.languageCode) === "zh-Hant");
    if (hant.length) return hant.find((t) => t.kind !== "asr") || hant[0];
    const hans = tracks.filter((t) => classifyLang(t.languageCode) === "zh-Hans");
    if (hans.length) return hans.find((t) => t.kind !== "asr") || hans[0];
    // 目前播放器選的軌通常就是原音語言（自動配音影片避免抓錯語言）
    if (current && current.languageCode) {
      const cur = tracks.find(
        (t) => t.languageCode === current.languageCode && t.kind === (current.kind || "")
      ) || tracks.find((t) => t.languageCode === current.languageCode);
      if (cur) return cur;
    }
    // ASR 軌的語言就是實際說話語言，優先於其他人工字幕
    return tracks.find((t) => t.kind === "asr") || tracks[0];
  }

  function cleanCueText(text) {
    return String(text || "")
      .replace(/\s+/g, " ")
      .trim();
  }

  const SOUND_ONLY = /^\[[^\]]*\]$|^\([^)]*\)$/; // [Music]、(applause) 不翻
  function isSoundOnly(text) {
    return SOUND_ONLY.test(cleanCueText(text));
  }

  // 清理 + 合併碎句：ASR 常把一句話切成很多小段，合併後 AI 翻得比較準。
  function buildCues(raw) {
    const cues = [];
    for (const r of raw || []) {
      const text = cleanCueText(r.text);
      if (!text || isSoundOnly(text)) continue;
      const start = Number(r.start) || 0;
      const end = start + Math.max(Number(r.dur) || 0, 0.5);
      const prev = cues[cues.length - 1];
      if (prev) {
        // 滾動式 ASR：後一句包含前一句 → 延長前一句，不重複顯示
        if (text.startsWith(prev.text) && start < prev.end + 1) {
          prev.text = text;
          prev.end = Math.max(prev.end, end);
          continue;
        }
        if (prev.text === text && start < prev.end + 1) {
          prev.end = Math.max(prev.end, end);
          continue;
        }
        // 碎句合併：間隔小、沒句號、合起來不長
        const gap = start - prev.end;
        if (
          gap < 0.45 &&
          !/[.!?。！？…]$/.test(prev.text) &&
          prev.text.length + text.length <= 90
        ) {
          prev.text = prev.text + " " + text;
          prev.end = end;
          continue;
        }
      }
      cues.push({ start, end, text, translated: "" });
    }
    // 結束時間至少撐到下一句開始前，避免閃爍消失
    for (let i = 0; i < cues.length - 1; i++) {
      if (cues[i].end < cues[i + 1].start) {
        cues[i].end = Math.min(cues[i + 1].start, cues[i].end + 0.8);
      }
    }
    return cues;
  }

  function cueAt(cues, time) {
    let lo = 0, hi = cues.length - 1, ans = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cues[mid].start <= time) { ans = cues[mid]; lo = mid + 1; }
      else hi = mid - 1;
    }
    return ans && time <= ans.end ? ans : null;
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { classifyLang, translatorSource, pickTrack, buildCues, cueAt, isSoundOnly };
    return; // Node 測試環境到此為止
  }

  // ---------- 與 MAIN world 橋溝通 ----------
  let seq = 0;
  const pending = new Map();
  const timedtextWaiters = [];
  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const msg = event.data;
    if (!msg || msg.source !== "ytzhtw-main") return;
    if (msg.event === "timedtext") {
      timedtextWaiters.splice(0).forEach((fn) => fn(msg.videoId));
      return;
    }
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    if (msg.ok) entry.resolve(msg.result);
    else {
      const err = new Error(msg.error || "橋接失敗");
      err.code = msg.code || "";
      entry.reject(err);
    }
  });

  function bridge(action, payload, timeoutMs = 20000) {
    const id = "m" + ++seq;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      window.postMessage(
        { source: "ytzhtw-iso", id, action, payload },
        location.origin
      );
      setTimeout(() => {
        if (pending.delete(id)) reject(new Error(action + " 逾時"));
      }, timeoutMs);
    });
  }

  function waitTimedtext(videoId, timeoutMs) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), timeoutMs);
      const check = async () => {
        try {
          if (await bridge("hasCaptured", { videoId }, 3000)) {
            clearTimeout(timer);
            resolve(true);
            return;
          }
        } catch (_) {}
      };
      timedtextWaiters.push(() => check());
      check();
      const poll = setInterval(async () => {
        try {
          if (await bridge("hasCaptured", { videoId }, 3000)) {
            clearInterval(poll);
            clearTimeout(timer);
            resolve(true);
          }
        } catch (_) {}
      }, 700);
      setTimeout(() => clearInterval(poll), timeoutMs + 100);
    });
  }

  // ---------- 狀態與字幕層 ----------
  const state = {
    videoId: "",
    mode: "idle", // idle | native | cues | dom | none
    cues: [],
    sourceLang: "",
    engineUsed: "",
    weEnabledCaptions: false,
    domText: "",
    title: "",
    llmError: "",
    domTranslated: "",
    inflight: 0,
    fillingYt: false,
    generation: 0,
  };
  const translationCache = new Map();

  function setStatus(stateName, message) {
    try {
      chrome.storage.local.set({
        subsStatus: {
          videoId: state.videoId,
          state: stateName,
          sourceLang: state.sourceLang,
          engine: state.engineUsed,
          message: message || "",
          updated: Date.now(),
        },
        ...(state.sourceLang
          ? { lastSourceLang: translatorSource(state.sourceLang) }
          : {}),
      });
    } catch (_) {}
  }

  let overlay = null;
  let overlayMain = null;
  let overlayOrig = null;
  let overlayTail = null;
  let toastEl = null;

  function ensureOverlay() {
    const player = document.getElementById("movie_player");
    if (!player) return null;
    if (overlay && overlay.parentElement === player) return overlay;
    overlay = document.createElement("div");
    overlay.id = "ytzhtw-overlay";
    overlay.style.cssText = [
      "position:absolute", "left:0", "right:0", "bottom:11%",
      "display:flex", "flex-direction:column", "align-items:center",
      "gap:4px", "pointer-events:none", "z-index:60",
      "padding:0 6%", "text-align:center",
    ].join(";");
    overlayOrig = document.createElement("div");
    overlayOrig.style.cssText =
      "color:#fff;background:rgba(0,0,0,.55);padding:2px 10px;border-radius:6px;" +
      "font-family:'PingFang TC','Microsoft JhengHei',sans-serif;line-height:1.35;" +
      "text-shadow:0 1px 2px #000;max-width:100%;";
    overlayMain = document.createElement("div");
    overlayMain.style.cssText =
      "color:#fff;background:rgba(0,0,0,.72);padding:4px 14px;border-radius:8px;" +
      "font-family:'PingFang TC','Microsoft JhengHei',sans-serif;font-weight:600;" +
      "line-height:1.4;text-shadow:0 1px 2px #000;max-width:100%;";
    overlayTail = document.createElement("div");
    overlayTail.style.cssText =
      "position:absolute;inset:0;z-index:-1;display:none;pointer-events:none;";
    overlayTail.dataset.shape = "";
    overlay.append(overlayTail, overlayOrig, overlayMain);
    player.appendChild(overlay);
    return overlay;
  }

  function hideNativeCaptions(hide) {
    let style = document.getElementById("ytzhtw-hide-native");
    if (hide && !style) {
      style = document.createElement("style");
      style.id = "ytzhtw-hide-native";
      style.textContent =
        "#movie_player .ytp-caption-window-container{opacity:0 !important;}";
      document.documentElement.appendChild(style);
    } else if (!hide && style) {
      style.remove();
    }
  }

  function hexToRgba(hex, alpha) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
    if (!m) return "rgba(0,0,0," + alpha + ")";
    const n = parseInt(m[1], 16);
    return "rgba(" + (n >> 16) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + alpha + ")";
  }


  // ---- 人頭辨識＋誰在講話（Chrome FaceDetector，裝置端）----
  // 多人時追蹤最多 3 張臉，用嘴巴特徵點的移動量判斷誰在講話，
  // 對話框就出現在講話那個人頭旁邊。字幕出現 >>（換人講）也會切換。
  let faceDetector = null;
  let faceUnsupported = false;
  let lastFace = null; // 目前講話者的臉 {left,top,right,bottom,cx,cy,at}
  let trackedFaces = []; // [{...face, mouthY, score}]
  let speakerKey = null; // 講話者識別（以 cx 區分左右位置）
  let challenger = { key: null, count: 0 };
  let detecting = false;

  function faceKey(f) { return Math.round(f.cx * 5); } // 位置分桶

  function faceDbg(obj) {
    if (!faceDbg._t || Date.now() - faceDbg._t > 3000) {
      faceDbg._t = Date.now();
      try { chrome.storage.local.set({ faceDebug: { ...obj, at: Date.now() } }); } catch (_) {}
    }
  }

  // Chrome 不支援 FaceDetector 時的備援：擷取畫面，用膚色區塊找臉，
  // 用臉下半部（嘴巴區）畫面變化判斷誰在講話。全部在本機處理。
  let prevGray = null;
  async function detectFacesBySkin(video) {
    const player = video.closest(".html5-video-player") || video;
    const rect = player.getBoundingClientRect();
    if (rect.width < 200 || rect.height < 120) return;
    const res = await chrome.runtime.sendMessage({ type: "captureTab" })
      .catch(() => null);
    if (!res || !res.dataUrl) {
      faceDbg({ reason: "畫面擷取失敗" + (res && res.error ? "：" + res.error : "") });
      return;
    }
    const img = new Image();
    await new Promise((ok, ng) => { img.onload = ok; img.onerror = ng; img.src = res.dataUrl; });
    const scale = img.width / window.innerWidth;
    const W = 240, H = Math.max(60, Math.round(W * rect.height / rect.width));
    const canvas = document.createElement("canvas");
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, rect.left * scale, rect.top * scale,
      rect.width * scale, rect.height * scale, 0, 0, W, H);
    const data = ctx.getImageData(0, 0, W, H).data;
    const gray = new Uint8Array(W * H);
    const skin = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) {
      const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
      gray[i] = (r + g + b) / 3;
      skin[i] = (r > 95 && g > 40 && b > 20 && r > g && r > b &&
        Math.abs(r - g) > 15 && Math.max(r, g, b) - Math.min(r, g, b) > 15)
        ? 1 : 0;
    }
    // 上半部膚色欄位投影，找臉的左右區塊
    const colCount = new Array(W).fill(0);
    const yMax = Math.floor(H * 0.68);
    for (let y = 0; y < yMax; y++)
      for (let x = 0; x < W; x++) if (skin[y * W + x]) colCount[x]++;
    const thresh = Math.max(4, yMax * 0.12);
    const clusters = [];
    let start = -1;
    for (let x = 0; x <= W; x++) {
      const on = x < W && colCount[x] >= thresh;
      if (on && start < 0) start = x;
      if (!on && start >= 0) {
        if (x - start >= W * 0.05) clusters.push([start, x]);
        start = -1;
      }
    }
    const now = Date.now();
    const cur = clusters.slice(0, 3).map(([x0, x1]) => {
      let top = H, bottom = 0;
      for (let y = 0; y < yMax; y++)
        for (let x = x0; x < x1; x++)
          if (skin[y * W + x]) { if (y < top) top = y; if (y > bottom) bottom = y; }
      const face = {
        left: x0 / W, right: x1 / W,
        top: top / H, bottom: Math.min(1, (bottom + 4) / H),
        at: now, score: 0, mouthY: null,
      };
      face.cx = (face.left + face.right) / 2;
      face.cy = (face.top + face.bottom) / 2;
      // 嘴巴區（臉下 1/3）與上一幀的變化量
      if (prevGray && prevGray.length === gray.length) {
        const my0 = Math.floor(top + (bottom - top) * 0.62);
        let diff = 0, n = 0;
        for (let y = my0; y < bottom; y += 2)
          for (let x = x0 + 2; x < x1 - 2; x += 2) {
            diff += Math.abs(gray[y * W + x] - prevGray[y * W + x]); n++;
          }
        face.motion = n ? diff / n / 255 : 0;
      }
      return face;
    }).filter((f) => f.bottom > f.top);
    prevGray = gray;
    if (!cur.length) { faceDbg({ reason: "膚色偵測不到臉" }); return; }
    updateSpeaker(cur, now, true);
  }

  function updateSpeaker(cur, now, byMotion) {
    for (const face of cur) {
      const prev = trackedFaces.reduce((best, t) =>
        Math.abs(t.cx - face.cx) < Math.abs((best || { cx: 9 }).cx - face.cx)
          ? t : best, null);
      if (prev && Math.abs(prev.cx - face.cx) < 0.18) {
        face.score = prev.score * 0.4 + (byMotion
          ? (face.motion || 0) * 3
          : Math.abs((face.bottom - face.top) - (prev.bottom - prev.top)) * 8 +
            (Math.abs(face.cx - prev.cx) + Math.abs(face.cy - prev.cy)) * 6);
        for (const k of ["left", "top", "right", "bottom", "cx", "cy"]) {
          face[k] = prev[k] * 0.5 + face[k] * 0.5;
        }
      }
    }
    trackedFaces = cur;
    const sorted = [...cur].sort((a, b) => b.score - a.score);
    const top = sorted[0];
    const current = cur.find((f) => faceKey(f) === speakerKey);
    if (!current) speakerKey = faceKey(top);
    else if (faceKey(top) !== speakerKey &&
             top.score > Math.max(0.004, current.score * 1.1)) {
      speakerKey = faceKey(top);
    }
    lastFace = cur.find((f) => faceKey(f) === speakerKey) || top;
    faceDbg({
      faces: cur.length,
      speakerCx: Math.round(lastFace.cx * 100),
      scores: cur.map((f) => Math.round(f.cx * 100) + ":" +
        f.score.toFixed(3)).join(" "),
    });
  }

  async function detectFace() {
    if (detecting) return;
    if (faceUnsupported) { faceDbg({ unsupported: true }); return; }
    if (settings.subStyle !== "bubble" || settings.subBubbleAuto === false ||
        !settings.subsEnabled) {
      faceDbg({ reason: "style=" + settings.subStyle + " auto=" +
        settings.subBubbleAuto + " subs=" + settings.subsEnabled });
      return;
    }
    const video = document.querySelector("video");
    if (!video || video.readyState < 2 || !video.videoWidth) {
      faceDbg({ reason: "影片未就緒" }); return;
    }
    detecting = true;
    try {
      if (typeof FaceDetector === "undefined") {
        await detectFacesBySkin(video);
        return;
      }
      if (!faceDetector) {
        faceDetector = new FaceDetector({ fastMode: false, maxDetectedFaces: 3 });
      }
      const faces = await faceDetector.detect(video);
      if (!faces || !faces.length) { faceDbg({ reason: "偵測不到臉" }); return; }
      const now = Date.now();
      const cur = faces.map((f) => {
        const bb = f.boundingBox;
        const face = {
          left: bb.x / video.videoWidth,
          top: bb.y / video.videoHeight,
          right: (bb.x + bb.width) / video.videoWidth,
          bottom: (bb.y + bb.height) / video.videoHeight,
          at: now, score: 0, mouthY: null,
        };
        face.cx = (face.left + face.right) / 2;
        face.cy = (face.top + face.bottom) / 2;
        const mouth = (f.landmarks || []).find((l) => l.type === "mouth");
        if (mouth && mouth.locations && mouth.locations.length) {
          face.mouthY = mouth.locations[0].y / video.videoHeight;
        }
        // 對應到上一輪同一位置的臉，算嘴巴移動量＝講話分數
        const prev = trackedFaces.reduce((best, t) =>
          Math.abs(t.cx - face.cx) < Math.abs((best || { cx: 9 }).cx - face.cx)
            ? t : best, null);
        if (prev && Math.abs(prev.cx - face.cx) < 0.18) {
          if (face.mouthY != null && prev.mouthY != null) {
            face.score = prev.score * 0.4 +
              Math.abs(face.mouthY - prev.mouthY) * 40;
          } else {
            // 沒有嘴巴特徵點時用臉框大小＋頭部移動代替
            face.score = prev.score * 0.4 +
              Math.abs((face.bottom - face.top) -
                       (prev.bottom - prev.top)) * 8 +
              (Math.abs(face.cx - prev.cx) +
               Math.abs(face.cy - prev.cy)) * 6;
          }
          for (const k of ["left", "top", "right", "bottom", "cx", "cy"]) {
            face[k] = prev[k] * 0.5 + face[k] * 0.5;
          }
        }
        return face;
      });
      trackedFaces = cur;
      // 選講話者：分數最高且明顯高於目前講話者，連續兩輪才切換防跳動
      const sorted = [...cur].sort((a, b) => b.score - a.score);
      const top = sorted[0];
      const current = cur.find((f) => faceKey(f) === speakerKey);
      if (!current) {
        speakerKey = faceKey(top);
      } else if (faceKey(top) !== speakerKey &&
                 top.score > Math.max(0.004, current.score * 1.1)) {
        if (challenger.key === faceKey(top)) challenger.count++;
        else challenger = { key: faceKey(top), count: 1 };
        if (challenger.count >= 1) {
          speakerKey = faceKey(top);
          challenger = { key: null, count: 0 };
        }
      } else {
        challenger = { key: null, count: 0 };
      }
      lastFace = cur.find((f) => faceKey(f) === speakerKey) || top;
      if (!detectFace._dbg || now - detectFace._dbg > 2000) {
        detectFace._dbg = now;
        try {
          chrome.storage.local.set({ faceDebug: {
            faces: cur.length,
            speakerCx: Math.round(lastFace.cx * 100),
            scores: cur.map((f) => Math.round(f.cx * 100) + ":" +
              f.score.toFixed(3)).join(" "),
            mouth: cur.some((f) => f.mouthY != null),
            at: now,
          } });
        } catch (_) {}
      }
    } catch (e) {
      faceDbg({ reason: "偵測錯誤：" + (e && e.message || e) });
      // 暫時性失敗（例如偵測忙碌）不永久停用，下一輪再試
    } finally {
      detecting = false;
    }
  }
  setInterval(detectFace, 600);

  // 字幕出現 >> 代表換人講話：切到下一張臉（由左到右輪替）
  function advanceSpeaker() {
    if (trackedFaces.length < 2) return;
    const sorted = [...trackedFaces].sort((a, b) => a.cx - b.cx);
    const idx = sorted.findIndex((f) => faceKey(f) === speakerKey);
    const next = sorted[(idx + 1) % sorted.length];
    speakerKey = faceKey(next);
    lastFace = next;
  }

  // 對話框放哪：自動模式放人頭旁邊的空位，不遮臉；尾巴朝向人頭
  function bubblePlacement() {
    const manual = {
      side: settings.subBubbleSide === "left" ? "left" : "right",
      top: settings.subBubbleTop != null ? settings.subBubbleTop : 8,
      maxWidth: 42, anchor: null,
    };
    if (settings.subBubbleAuto === false || !lastFace ||
        Date.now() - lastFace.at > 4000) return manual;
    // 框放頭部右上方、不要太靠近：優先右邊，離臉留一段距離；
    // 右邊空間不足才放左上方
    const GAP = 0.07;
    const roomRight = 1 - lastFace.right - GAP;
    const roomLeft = lastFace.left - GAP;
    const side = roomRight >= 0.3 ? "right" : "left"; // 右上會遮臉就改左上
    const room = side === "right" ? roomRight : roomLeft;
    return {
      side,
      top: Math.max(2, Math.min(40, lastFace.top * 100 - 14)),
      maxWidth: Math.max(22, Math.min(42, room * 100)),
      anchor: side === "right"
        ? { left: Math.min(95, (lastFace.right + GAP) * 100) }
        : { right: Math.min(95, (1 - lastFace.left + GAP) * 100) },
    };
  }


  let lastOverlayKey = "";
  function showOverlay(mainText, origText) {
    const key = [mainText, origText, settings.subScale, settings.subBottom,
      settings.subAlign, settings.subFont, settings.subColor, settings.subBg,
      settings.subBgOpacity, settings.subBold, settings.bilingual,
      settings.subStyle, settings.subBubbleSide, settings.subBubbleTop,
      settings.subBubbleAuto, settings.subBubbleShape, settings.subVertical,
      lastFace ? Math.round(lastFace.cx * 20) + ":" + Math.round(lastFace.top * 20) : "-",
      settings.subStyle === "bubble"
        ? (() => { const pl = bubblePlacement();
            return pl.side + ":" + Math.round(pl.top / 3) + ":" +
              Math.round(pl.maxWidth / 4); })()
        : ""].join("|");
    if (key === lastOverlayKey) return;
    lastOverlayKey = key;
    const player = document.getElementById("movie_player");
    if (!player || !ensureOverlay()) return;
    const width = player.clientWidth || 960;
    const base = Math.max(16, Math.min(44, width * 0.032)) * (settings.subScale || 1);
    const font = FONT_STACKS[settings.subFont] || FONT_STACKS.pingfang;
    let fontPx = base;
    if (settings.subStyle === "bubble") {
      // 漫畫對話框：白底黑邊圓框＋指向人頭的尾巴，放在畫面上半部側邊
      const place = bubblePlacement();
      const side = place.side;
      // 動態尺寸：長句折成接近正方形的方塊，不拉成長條、不超出螢幕
      const playerH = player.clientHeight || 540;
      const textLen = (mainText || "").length +
        (settings.bilingual && origText ? origText.length * 0.5 : 0);
      const availPx = Math.max(170, width * place.maxWidth / 100);
      // 字有多少框就多大：寬度貼齊內容，長句才折成方塊
      let bubbleW = Math.round(Math.max(180, Math.min(availPx,
        Math.sqrt(Math.max(textLen, 8)) * base * 1.38 + 70)));
      // 估算高度，太高就縮字，保證框不超出畫面上下
      fontPx = base * 0.74; // 對話框字體縮小，不超出框
      let estLines = Math.max(1,
        Math.ceil(textLen * fontPx * 0.98 / Math.max(bubbleW - 40, 90)));
      let estH = estLines * fontPx * 1.4 + 34;
      if (settings.subVertical !== false) {
        // 直排：先定高度上限，每欄字數固定，欄數決定框寬
        const maxH = playerH * 0.44; // 直排框不要太長，符合對話框比例
        const perColMax = Math.max(6, Math.floor((maxH - 130) / (fontPx * 1.22)));
        const cols = Math.max(1, Math.ceil(textLen / perColMax));
        // 欄位平均分配，避免最後一欄只剩一個字
        const perCol = Math.max(1, Math.ceil(textLen / cols));
        bubbleW = Math.round(Math.min(availPx,
          cols * fontPx * 1.75 + 120));
        estH = Math.min(maxH, Math.min(textLen, perCol) * fontPx * 1.22 + 120);
        estLines = cols;
      }
      if (estH > playerH * 0.62) {
        fontPx = Math.max(15, fontPx * Math.sqrt(playerH * 0.62 / estH));
      }
      const topPx = Math.max(6, Math.min(playerH * place.top / 100,
        playerH - Math.min(estH, playerH * 0.62) - 22));
      const bubbleBg = "rgba(255,255,255," +
        (settings.subBgOpacity != null ? settings.subBgOpacity : 0.72) + ")";
      overlay.style.cssText = [
        "position:absolute", "top:" + Math.round(topPx) + "px",
        place.anchor
          ? (place.anchor.left != null
              ? "left:" + place.anchor.left.toFixed(1) + "%"
              : "right:" + place.anchor.right.toFixed(1) + "%")
          : side + ":3%",
        "width:fit-content",
        "max-width:" + bubbleW + "px",
        settings.subVertical !== false
          ? "height:" + Math.round(estH) + "px" : "",
        "word-break:break-word",
        "display:flex", "flex-direction:column",
        "align-items:flex-start", "gap:2px", "pointer-events:none", "z-index:60",
        "background:transparent", "border:none", "border-radius:0",
        ("padding:" + ({ oval: "40px 56px 52px", cloud: "44px 58px 54px",
          spiky: "52px 66px 58px", rect: "28px 40px 40px" }
          [settings.subBubbleShape] || "40px 56px 52px")),
        "box-sizing:border-box", "text-align:start", "box-shadow:none",
        "isolation:isolate",
      ].join(";");
      for (const el of [overlayMain, overlayOrig]) {
        el.style.fontFamily = font;
        el.style.color = "#111";
        el.style.background = "transparent";
        el.style.textShadow = "none";
        el.style.padding = "0";
      }
      // 尾巴：旋轉方塊，只留兩邊黑邊，指向畫面中央（人頭方向）
      // 經典漫畫橢圓對話框（SVG）：尾巴朝向人頭，右邊框尾巴朝左下
      overlayTail.style.display = "block";
      const shape = BUBBLE_SHAPES[settings.subBubbleShape]
        ? settings.subBubbleShape : "oval";
      if (overlayTail.dataset.shape !== shape) {
        overlayTail.dataset.shape = shape;
        overlayTail.innerHTML =
          '<svg width="100%" height="100%" viewBox="0 0 400 320" ' +
          'preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">' +
          '<g fill="rgba(255,255,255,0.92)" stroke="#111" stroke-width="3" ' +
          'stroke-linejoin="round" vector-effect="non-scaling-stroke">' +
          BUBBLE_SHAPES[shape] + "</g></svg>";
      }
      const svgG = overlayTail.querySelector("g");
      if (svgG) {
        svgG.setAttribute("fill", bubbleBg);
        svgG.setAttribute("transform",
          side === "left" ? "translate(400,0) scale(-1,1)" : "");
      }
    } else {
      overlay.style.cssText = [
        "position:absolute", "left:0", "right:0",
        "bottom:" + (settings.subBottom != null ? settings.subBottom : 11) + "%",
        "display:flex", "flex-direction:column", "gap:4px",
        "pointer-events:none", "z-index:60", "padding:0 6%",
      ].join(";");
      overlay.style.alignItems =
        settings.subAlign === "left" ? "flex-start" :
        settings.subAlign === "right" ? "flex-end" : "center";
      overlay.style.textAlign = settings.subAlign || "center";
      const bg = hexToRgba(settings.subBg || "#000000",
        settings.subBgOpacity != null ? settings.subBgOpacity : 0.72);
      for (const el of [overlayMain, overlayOrig]) {
        el.style.fontFamily = font;
        el.style.color = settings.subColor || "#ffffff";
        el.style.background = bg;
        el.style.textShadow = "0 1px 2px #000";
      }
      overlayMain.style.padding = "4px 14px";
      overlayOrig.style.padding = "2px 10px";
      overlayTail.style.display = "none";
    }
    overlayMain.style.fontWeight = settings.subBold === false ? "400" : "700";
    for (const el of [overlayMain, overlayOrig]) {
      el.style.writingMode = settings.subVertical !== false
        ? "vertical-rl" : "horizontal-tb";
      el.style.textOrientation = "upright";
      el.style.letterSpacing = settings.subVertical !== false ? "0.08em" : "";
      el.style.lineHeight = settings.subVertical !== false ? "1.75" : "";
    }
    const mainPx = settings.subStyle === "bubble" ? fontPx : base;
    overlayMain.style.fontSize = mainPx + "px";
    overlayOrig.style.fontSize = mainPx * 0.72 + "px";
    // 直排時所有括號自動旋轉，匹配直排正常顯示
    const setText = (el, t) => {
      if (settings.subVertical !== false && t && /[（）「」『』【】〔〕〈〉《》\[\]［］]/.test(t)) {
        el.innerHTML = t.replace(/&/g, "&amp;").replace(/</g, "&lt;")
          .replace(/[（）「」『』【】〔〕〈〉《》\[\]［］]/g,
            (c) => '<span style="display:inline-block;transform:rotate(90deg)">' +
              c + "</span>");
      } else el.textContent = t || "";
    };
    setText(overlayMain, mainText || "");
    overlayMain.style.display = mainText ? "" : "none";
    const showOrig = settings.bilingual && origText && origText !== mainText;
    setText(overlayOrig, showOrig ? origText : "");
    overlayOrig.style.display = showOrig ? "" : "none";
    overlay.style.display = mainText || showOrig ? "flex" : "none";
    // 字體自動適應框：量測實際尺寸，超出就縮小直到完整留在框內
    if (settings.subStyle === "bubble" && mainText) {
      let px = mainPx;
      for (let i = 0; i < 14; i++) {
        const overW = overlayMain.scrollWidth > overlay.clientWidth - 8;
        const overH = overlayMain.scrollHeight > overlay.clientHeight - 8;
        if (!overW && !overH) break;
        px *= 0.92;
        if (px < 12) break;
        overlayMain.style.fontSize = px + "px";
        overlayOrig.style.fontSize = px * 0.72 + "px";
      }
    }
  }

  function toast(message, ms = 5000) {
    const player = document.getElementById("movie_player");
    if (!player) return;
    if (!toastEl || toastEl.parentElement !== player) {
      toastEl = document.createElement("div");
      toastEl.style.cssText =
        "position:absolute;top:14px;left:50%;transform:translateX(-50%);" +
        "background:rgba(0,0,0,.82);color:#fff;padding:8px 16px;border-radius:999px;" +
        "font-size:14px;z-index:70;pointer-events:none;" +
        "font-family:'PingFang TC','Microsoft JhengHei',sans-serif;white-space:nowrap;";
      player.appendChild(toastEl);
    }
    toastEl.textContent = message;
    toastEl.style.display = "";
    clearTimeout(toastEl._timer);
    toastEl._timer = setTimeout(() => { toastEl.style.display = "none"; }, ms);
  }

  function isAdShowing() {
    const player = document.getElementById("movie_player");
    return !!(player && player.classList.contains("ad-showing"));
  }

  function isLiveNow(video) {
    if (video && video.duration === Infinity) return true;
    const badge = document.querySelector(".ytp-live-badge");
    if (badge) {
      const s = getComputedStyle(badge);
      if (s.display !== "none" && s.visibility !== "hidden" && badge.offsetWidth > 0) {
        return true;
      }
    }
    return false;
  }

  // ---------- 翻譯 ----------
  // 最精准路線：LLM 帶上下文批次翻譯（主要日文→繁中、英文→繁中）。
  // 金鑰只存 storage.local、只送使用者選的供應商，永遠不進 MAIN world。
  let llmConfig = null;
  let llmCooldownUntil = 0;
  function loadLlmConfig() {
    try {
      chrome.storage.local.get(["llmConfig"], (items) => {
        llmConfig = items.llmConfig || null;
      });
    } catch (_) {}
  }
  loadLlmConfig();

  function hasSimplified(text) {
    // 只檢查明確的簡體專用詞，繁簡同形字不算（注意：清單本身是簡體寫法）
    const words = ["视频","软件","网络","信息","屏幕","鼠标","打印机","出租车","地铁","默认","设置","搜索","汉语","简体","东京","认识","说话","时间","问题","学习","国语","国际","业务","质量"];
    return words.some((w) => text.includes(w));
  }

  function llmPrompt(sourceLang) {
    const src = translatorSource(sourceLang);
    const srcName = { ja: "日文", en: "英文", ko: "韓文", zh: "簡體中文" }[src] || sourceLang;
    return [
      "你是專業影視字幕翻譯，把" + srcName + "字幕翻成台灣繁體中文（zh-TW）。",
      "最高原則：意思精準、用詞遣詞完全是台灣繁體中文的習慣，絕對不出現任何簡體字。",
      "台灣用詞：影片（不用視頻）、軟體（不用軟件）、網路（不用網絡）、品質（不用質量）、透過（不用通過）、資訊（不用信息）、檔案（不用文件指 file 時）、螢幕（不用屏幕）、滑鼠（不用鼠標）、印表機（不用打印機）、計程車（不用出租車）、捷運（不用地鐵）、預設（不用默認）、設定（不用設置）、搜尋（不用搜索）、水準（不用水平指程度時）、專案（不用項目指 project 時）、捷運站、便利商店、機車、腳踏車、冷氣、瓦斯、塑膠袋。",
      src === "ja"
        ? "日文要點：主詞常省略，依上下文補出正確的人稱與指涉；敬語、謙讓語轉成自然的台灣口語，不要直譯腔；語氣詞（ね、よ、じゃん、かも）要把語氣翻出來；片假名外來語與專有名詞用台灣慣用譯名，沒有慣用譯名就音譯或保留原文；動漫、遊戲、偶像用語用台灣圈內慣用說法。"
        : "",
      src === "en"
        ? "英文要點：俚語、慣用語、雙關翻成意思對等的台灣口語，不要逐字直譯；專有名詞用台灣慣用譯名（如諾貝爾獎），沒有慣用譯名保留英文；單位、數字照原文。"
        : "",
      "人名、地名、作品名全程譯法一致；不確定就保留原文，不要亂音譯。",
      "字幕要精簡好讀：一句盡量不超過 24 個全形字，太長就濃縮但不可漏掉意思；標點用台灣全形標點，句尾句號可省略。",
      "保留原文的語氣與情緒（疑問、驚嘆、吐槽、撒嬌都要翻出來），不要翻成平淡的說明文。",
      "輸入是 JSON 陣列（依播放順序的字幕句，附上下文供參考），輸出只能是 JSON 陣列，元素數量與輸入完全相同，每個元素是對應句的繁中譯文，不要編號、不要解釋、不要 markdown。",
    ].filter(Boolean).join("\n");
  }

  function parseLlmArray(content, expected) {
    let text = String(content || "").trim();
    text = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    const start = text.indexOf("[");
    const end = text.lastIndexOf("]");
    if (start >= 0 && end > start) {
      try {
        const arr = JSON.parse(text.slice(start, end + 1));
        if (Array.isArray(arr) && arr.length === expected) {
          return arr.map((x) => String(x || "").trim());
        }
      } catch (_) {}
    }
    // 保底：逐行去編號
    const lines = text.split(/\n+/).map((l) =>
      l.replace(/^\s*\d+[.、)]\s*/, "").trim()).filter(Boolean);
    if (lines.length === expected) return lines;
    throw new Error("AI 回傳格式不符（預期 " + expected + " 句）");
  }

  const GEMINI_FALLBACK_MODELS = [
    "gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite",
    "gemini-2.5-flash", "gemini-2.5-flash-lite",
  ];
  function modelCandidates() {
    const models = [llmConfig.model];
    if (/generativelanguage\.googleapis\.com/.test(llmConfig.baseUrl)) {
      for (const m of GEMINI_FALLBACK_MODELS) {
        if (!models.includes(m)) models.push(m);
      }
    }
    if (/api\.anthropic\.com/.test(llmConfig.baseUrl)) {
      for (const m of ["claude-sonnet-5-5", "claude-sonnet-4-6",
                       "claude-sonnet-4-5", "claude-haiku-4-5"]) {
        if (!models.includes(m)) models.push(m);
      }
    }
    return models;
  }

  // 單一模型塞車（503）/限流（429）/不存在（404）就自動換下一個模型，
  // 成功後把可用模型寫回設定，之後直接用它。
  async function llmChat(messages, temperature) {
    const base = llmConfig.baseUrl.replace(/\/+$/, "");
    let lastError = null;
    for (const model of modelCandidates()) {
      let res;
      try {
        res = await fetch(base + "/chat/completions", {
          method: "POST",
          signal: AbortSignal.timeout(25000),
          headers: {
            "Content-Type": "application/json",
          Authorization: "Bearer " + llmConfig.apiKey,
        },
          body: JSON.stringify({ model, temperature, max_tokens: 8192, messages }),
        });
      } catch (e) {
        // 逾時/網路錯誤：換下一個模型，不要卡死整批字幕
        lastError = new Error("AI 供應商逾時或連線失敗（" + model + "）");
        continue;
      }
      if (res.ok) {
        if (model !== llmConfig.model) {
          llmConfig = { ...llmConfig, model };
          try { chrome.storage.local.set({ llmConfig }); } catch (_) {}
        }
        const data = await res.json();
        const content = data.choices && data.choices[0] &&
          data.choices[0].message && data.choices[0].message.content;
        if (content) return content;
        lastError = new Error("AI 供應商沒有回傳內容");
        continue;
      }
      let detail = "";
      try { detail = (await res.text()).slice(0, 200); } catch (_) {}
      lastError = new Error(
        "AI 供應商回應 " + res.status + "（" + model + "）" +
        (detail ? "：" + detail : ""));
      if (![429, 404, 500, 502, 503].includes(res.status)) throw lastError;
      // 塞車/限流/模型不存在：換下一個候選模型
    }
    if (lastError && /429/.test(lastError.message)) {
      llmCooldownUntil = Date.now() + 60000;
    }
    throw lastError || new Error("AI 翻譯失敗");
  }

  async function llmTranslate(texts, contextTexts) {
    if (!llmConfig || !llmConfig.apiKey || !llmConfig.baseUrl || !llmConfig.model) {
      const err = new Error("尚未設定 AI 金鑰");
      err.code = "NO_LLM_KEY";
      throw err;
    }
    if (Date.now() < llmCooldownUntil) {
      const err = new Error("AI 供應商限流中，稍後自動恢復");
      err.code = "RATE_LIMIT";
      throw err;
    }
    const userContent =
      (state.title ? "影片標題：" + state.title + "\n" : "") +
      (contextTexts && contextTexts.length
        ? "上下文（僅供理解，不要翻譯）：" + JSON.stringify(contextTexts) + "\n"
        : "") +
      "要翻譯的字幕 JSON 陣列：" + JSON.stringify(texts);
    const content = await llmChat([
      { role: "system", content: llmPrompt(state.sourceLang) },
      { role: "user", content: userContent },
    ], 0.2);
    let results = parseLlmArray(content, texts.length);
    // 簡體字檢查：有漏網就要求修正一次
    if (results.some(hasSimplified)) {
      try {
        const fixContent = await llmChat([
          { role: "system", content: "把下列 JSON 陣列的每句改成台灣繁體中文用詞，消除所有簡體字與中國大陸用語，意思不變。只輸出 JSON 陣列，數量相同。" },
          { role: "user", content: JSON.stringify(results) },
        ], 0);
        results = parseLlmArray(fixContent, texts.length);
      } catch (_) {}
    }
    return results;
  }

  async function translateTexts(texts, contextTexts, opts) {
    // 回傳 { results, engine }；auto 模式 AI 失敗會丟錯，由呼叫端退回 YouTube 軌
    const source = translatorSource(state.sourceLang);
    const uncached = texts.filter((t) => !translationCache.has(t));
    if (uncached.length) {
      const wantLlm = settings.subEngine === "llm" ||
        (settings.subEngine === "auto" && llmConfig && llmConfig.apiKey);
      let results = null;
      // 直播逐句要快：先用裝置端 Chrome AI（毫秒級），失敗才退回 LLM。
      // LLM 一句要數秒，3 倍速直播字幕會整段停住等它。
      if (opts && opts.fast && settings.subEngine !== "llm" &&
          Date.now() > (state.chromeAiRetryAt || 0)) {
        try {
          results = await bridge("translateBatch",
            { texts: uncached, sourceLanguage: source }, 8000);
          state.engineUsed = "chrome-ai";
        } catch (_) {
          state.chromeAiRetryAt = Date.now() + 60000;
          results = null;
        }
      }
      if (!results && wantLlm) {
        try {
          results = await llmTranslate(uncached, contextTexts);
          state.engineUsed = "llm";
        } catch (e) {
          if (settings.subEngine === "llm") throw e;
          // auto：AI 金鑰失效/限流就退回 Chrome 內建 AI
          results = null;
          state.llmError = e.message;
        }
      }
      if (!results) {
        if (settings.subEngine === "llm") throw new Error("尚未設定 AI 金鑰");
        results = await bridge(
          "translateBatch",
          { texts: uncached, sourceLanguage: source },
          60000
        );
        if (!state.engineUsed) state.engineUsed = "chrome-ai";
      }
      uncached.forEach((t, i) => translationCache.set(t, results[i] || t));
    }
    return texts.map((t) => translationCache.get(t) || t);
  }

  async function fillFromYouTubeTrack(generation) {
    const raw = await bridge("fetchCues", {
      videoId: state.videoId,
      tlang: "zh-TW",
    });
    if (generation !== state.generation) return false;
    const zhCues = buildCues(raw);
    if (!zhCues.length) return false;
    // 依時間對齊：每句找開始時間最接近的繁中句
    for (const cue of state.cues) {
      let best = null, bestDiff = 1.6;
      for (const z of zhCues) {
        const diff = Math.abs(z.start - cue.start);
        if (diff < bestDiff) { bestDiff = diff; best = z; }
      }
      if (best) cue.translated = best.text;
    }
    state.engineUsed = "youtube";
    return state.cues.some((c) => c.translated);
  }

  async function translateAhead() {
    // 最多 3 批平行預翻：3 倍速以上單批串行追不上播放進度，字幕會卡住
    if (state.mode !== "cues" || state.inflight >= 3) return;
    const video = document.querySelector("video");
    if (!video) return;
    const generation = state.generation;
    const now = video.currentTime || 0;
    const useLlm = settings.subEngine === "llm" ||
      (settings.subEngine === "auto" && llmConfig && llmConfig.apiKey);
    const horizon = now + (useLlm ? 300 : 120) * Math.max(video.playbackRate || 1, 1);
    // 播放點附近還沒譯文時先翻小批快速上字，之後用大批預翻
    const nearReady = state.cues.some(
      (c) => c.translated && c.end >= now - 5 && c.start <= now + 30);
    const batchSize = useLlm ? (nearReady ? 24 : 12) : 14;
    const batch = state.cues
      .filter((c) => !c.translated && !c.pending &&
                     (!c.retryAt || c.retryAt <= Date.now()) &&
                     c.end >= now - 5 && c.start <= horizon)
      .slice(0, batchSize);
    if (!batch.length) return;
    batch.forEach((c) => { c.pending = true; });
    state.inflight++;
    try {
      if (settings.subEngine === "youtube") {
        if (!state.engineUsed && !state.fillingYt) {
          state.fillingYt = true;
          const ok = await fillFromYouTubeTrack(generation);
          setStatus(ok ? "on" : "error",
            ok ? "YouTube 翻譯軌（繁體中文）" : "YouTube 翻譯軌抓取失敗，顯示原文");
          state.fillingYt = false;
        }
        return;
      }
      const firstIdx = state.cues.indexOf(batch[0]);
      const context = state.cues
        .slice(Math.max(0, firstIdx - 4), firstIdx)
        .map((c) => c.text);
      const results = await translateTexts(batch.map((c) => c.text), context);
      if (generation !== state.generation) return;
      batch.forEach((c, i) => { c.translated = results[i]; });
      setStatus("on", state.engineUsed === "llm"
        ? "AI 精準翻譯中（台灣繁體中文）"
        : "Chrome 內建 AI 翻譯中（裝置端）");
    } catch (e) {
      if (generation !== state.generation) return;
      if (settings.subEngine === "auto" && !state.engineUsed) {
        // AI 不可用（沒模型/不支援語言）→ 退回 YouTube 翻譯軌
        try {
          const ok = await fillFromYouTubeTrack(generation);
          setStatus(ok ? "on" : "error",
            ok
              ? "Chrome AI 不可用，改用 YouTube 翻譯軌"
              : "翻譯失敗，顯示原文：" + e.message);
          if (!ok) toast("繁中字幕翻譯失敗，先顯示原文");
          return;
        } catch (_) {}
      }
      setStatus("error", "AI 翻譯失敗：" + e.message);
      if (/download|gesture|user activation/i.test(e.message)) {
        toast("點工具列插件圖示，按「啟用 AI 翻譯模型」下載一次即可", 8000);
      }
      // 失敗先顯示原文，15 秒後自動重試，不要把整批燒成原文永遠不翻
      batch.forEach((c) => { c.retryAt = Date.now() + 15000; });
    } finally {
      batch.forEach((c) => { c.pending = false; });
      state.inflight--;
      // 管線補滿：這批有進展就立刻再抓下一批，不等顯示迴圈；
      // 沒進展（翻譯軌抓取失敗）不重打，避免無限重試
      if (generation === state.generation &&
          batch.some((c) => c.translated)) translateAhead();
    }
  }

  // ---------- DOM 逐句模式（直播 / 抓軌失敗）----------
  let domObserver = null;
  let domTimer = null;
  let domWorkers = 0;
  const domInFlight = new Set();
  async function processDom() {
    // 4 倍速一句不到半秒：2 個 worker 平行翻，只翻最新句，
    // 舊句翻完直接丟棄，不排隊、不等上一句
    if (domWorkers >= 2) return;
    const generation = state.generation;
    domWorkers++;
    try {
      while (generation === state.generation && state.mode === "dom" &&
             state.domText && state.domText !== state.domSourceDone &&
             !domInFlight.has(state.domText)) {
        const text = state.domText;
        if (settings.subEngine === "youtube") {
          state.domTranslated = text; // DOM 模式沒有整軌可對齊
          state.domSourceDone = text;
          break;
        }
        domInFlight.add(text);
        try {
          const [result] = await translateTexts([text], null, { fast: true });
          if (generation === state.generation && state.domText === text) {
            state.domTranslated = result;
            state.domSourceDone = text;
            setStatus("on", state.engineUsed === "llm"
              ? "直播逐句 AI 精準翻譯中"
              : "直播逐句翻譯中（裝置端快速引擎）");
          }
        } catch (e) {
          if (state.domText === text) {
            state.domTranslated = text;
            state.domSourceDone = text;
            setStatus("error", "逐句翻譯失敗：" + e.message);
          }
          break;
        } finally {
          domInFlight.delete(text);
        }
      }
    } finally {
      domWorkers--;
    }
  }
  function startDomMode() {
    state.mode = "dom";
    state.domSourceDone = "";
    hideNativeCaptions(true);
    const read = () => {
      const segs = document.querySelectorAll(
        "#movie_player .ytp-caption-segment"
      );
      const text = cleanCueText(
        Array.from(segs).map((s) => s.textContent).join(" ")
      );
      if (!text || text === state.domText || isSoundOnly(text)) return;
      if (/^>>/.test(text)) advanceSpeaker();
      state.domText = text.replace(/^>>\s*/, "");
      clearTimeout(domTimer);
      domTimer = setTimeout(processDom, Math.max(30, 200 / Math.max(
        (document.querySelector("video") || {}).playbackRate || 1, 1)));
    };
    if (domObserver) domObserver.disconnect();
    domObserver = new MutationObserver(read);
    const player = document.getElementById("movie_player");
    if (player) {
      domObserver.observe(player, { childList: true, subtree: true, characterData: true });
    }
    read();
  }

  // ---------- 主流程 ----------
  function resetForVideo(videoId) {
    state.videoId = videoId;
    state.mode = "idle";
    state.cues = [];
    state.sourceLang = "";
    state.engineUsed = "";
    state.domText = "";
    state.domTranslated = "";
    state.generation++;
    if (domObserver) domObserver.disconnect();
    hideNativeCaptions(false);
    showOverlay("", "");
  }

  async function setup() {
    if (!settings.subsEnabled) return;
    const path = location.pathname;
    if (!/^\/(watch|live)\b/.test(path)) return;
    const videoId =
      new URLSearchParams(location.search).get("v") ||
      (path.startsWith("/live/") ? path.split("/")[2] : "");
    if (!videoId) return;
    if (videoId === state.videoId && state.mode !== "idle") return;
    resetForVideo(videoId);
    const generation = state.generation;
    setStatus("loading", "偵測字幕語言中…");

    // 等播放器與字幕軌清單就緒
    let info = null;
    for (let i = 0; i < 16; i++) {
      if (generation !== state.generation) return;
      try { info = await bridge("getTracks", {}, 4000); } catch (_) {}
      if (info && info.videoId === videoId) break;
      info = null;
      await new Promise((r) => setTimeout(r, 600));
    }
    if (!info) {
      setStatus("error", "讀不到字幕軌資訊");
      return;
    }
    if (!info.tracks.length) {
      state.mode = "none";
      setStatus("none", "這支影片沒有字幕軌，無法翻譯（語音辨識版規劃中）");
      toast("這支影片沒有字幕軌，無法自動翻譯");
      return;
    }

    state.title = info.title || "";
    const track = pickTrack(info.tracks, info.current);
    state.sourceLang = track.languageCode;
    const kind = classifyLang(track.languageCode);

    // 講中文：不用大對話框。有中文字幕軌就顯示底部原生字幕；
    // 影片本身已有內建字幕時外掛不疊加顯示
    const spoken = info.tracks.find((t) => t.kind === "asr") ||
      info.current || track;
    if (/^zh/.test(classifyLang(spoken.languageCode))) {
      const zhTrack = info.tracks.find(
        (t) => /^zh/.test(classifyLang(t.languageCode)));
      if (zhTrack) {
        state.mode = "native";
        state.weEnabledCaptions = true;
        await bridge("enableCaptions", zhTrack).catch(() => {});
        hideNativeCaptions(false);
        showOverlay("", "");
        setStatus("native", "講中文：底部原生字幕，不用對話框");
      } else {
        state.mode = "none";
        showOverlay("", "");
        setStatus("none", "講中文且無字幕軌，不顯示外掛字幕");
      }
      return;
    }

    // 講外語但已有繁中字幕軌：開原生繁中字幕
    if (kind === "zh-Hant") {
      state.mode = "native";
      state.weEnabledCaptions = true;
      await bridge("enableCaptions", track).catch(() => {});
      hideNativeCaptions(false);
      showOverlay("", "");
      setStatus("native", "已是繁體中文，自動開啟字幕");
      return;
    }

    // 非繁中：自動開字幕（觸發播放器抓字幕），再翻成繁中
    state.weEnabledCaptions = true;
    await bridge("enableCaptions", track).catch(() => {});
    toast(`偵測到 ${track.name || track.languageCode} 字幕，翻譯成繁體中文中…`);

    const video = document.querySelector("video");
    if (info.isLive || isLiveNow(video)) {
      startDomMode();
      setStatus("on", "直播：逐句翻譯成繁體中文");
      return;
    }

    const captured = await waitTimedtext(videoId, 6000);
    if (generation !== state.generation) return;
    if (captured) {
      try {
        const raw = await bridge("fetchCues", { videoId });
        if (generation !== state.generation) return;
        state.cues = buildCues(raw);
      } catch (_) {
        state.cues = [];
      }
    }
    if (state.cues.length) {
      state.mode = "cues";
      hideNativeCaptions(true);
      setStatus("on", "繁中字幕翻譯中…");
      translateAhead();
    } else {
      // 抓不到整軌就逐句讀畫面字幕翻譯
      startDomMode();
      setStatus("on", "逐句翻譯成繁體中文");
    }
  }

  // ---------- 顯示迴圈 ----------
  setInterval(() => {
    if (!settings.subsEnabled || state.mode === "idle" ||
        state.mode === "native" || state.mode === "none") return;
    if (isAdShowing()) { showOverlay("", ""); return; }
    if (state.mode === "cues") {
      const video = document.querySelector("video");
      if (!video) return;
      const cue = cueAt(state.cues, video.currentTime || 0);
      if (cue) showOverlay(cue.translated || cue.text, cue.text);
      else showOverlay("", "");
      translateAhead();
    } else if (state.mode === "dom") {
      if (state.domText) {
        showOverlay(state.domTranslated || state.domText, state.domText);
      }
    }
  }, 100);

  // 換影片偵測（SPA）
  let lastHref = location.href;
  setInterval(() => {
    if (location.href !== lastHref) {
      lastHref = location.href;
      setTimeout(setup, 800);
    }
  }, 700);
  document.addEventListener("yt-navigate-finish", () => setTimeout(setup, 500), true);

  // ---------- 設定 ----------
  chrome.storage.sync.get(DEFAULTS, (items) => {
    settings = { ...DEFAULTS, ...items };
    setup();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.llmConfig) {
      llmConfig = changes.llmConfig.newValue || null;
      translationCache.clear();
      state.cues.forEach((c) => { c.translated = ""; });
      state.engineUsed = "";
      translateAhead();
      return;
    }
    if (area !== "sync") return;
    let relevant = false;
    for (const key of Object.keys(DEFAULTS)) {
      if (changes[key]) {
        settings[key] = changes[key].newValue;
        relevant = true;
      }
    }
    if (!relevant) return;
    const styleOnly = Object.keys(changes).every((k) =>
      ["subScale", "subColor", "subBg", "subBgOpacity", "subBottom",
       "subAlign", "subFont", "subBold", "bilingual", "subStyle",
       "subBubbleSide", "subBubbleTop", "subBubbleAuto",
       "subBubbleShape", "subVertical"].includes(k));
    if (styleOnly) return; // 顯示迴圈下一輪就套用新樣式，不重跑翻譯
    if (!settings.subsEnabled) {
      state.generation++;
      state.mode = "idle";
      state.videoId = "";
      hideNativeCaptions(false);
      showOverlay("", "");
      if (domObserver) domObserver.disconnect();
      if (state.weEnabledCaptions) {
        bridge("disableCaptions", {}).catch(() => {});
        state.weEnabledCaptions = false;
      }
      setStatus("off", "繁中字幕已關閉");
    } else {
      // 引擎或開關變更：重跑一次讓新設定生效
      state.videoId = "";
      state.mode = "idle";
      setup();
    }
  });
})();
