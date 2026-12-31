// YouTube 固定倍速 — content script
// 把每一支影片的 playbackRate 鎖定在使用者設定的速度。
// YouTube 是 SPA：換影片不重新載入頁面，且播放器會自己把速度重置回 1x，
// 所以要監聽導航事件、影片事件與 ratechange，隨時把速度拉回設定值。
(() => {
  "use strict";

  const DEFAULTS = { enabled: true, speed: 2, liveNormal: true };
  let settings = { ...DEFAULTS };

  function clampSpeed(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return DEFAULTS.speed;
    return Math.min(4, Math.max(0.25, n));
  }

  // 判斷目前是不是直播。三個訊號任一成立就算直播：
  // 1) 直播串流的 duration 是 Infinity
  // 2) 播放器容器帶 ytp-live 類別
  // 3) 控制列的「直播」徽章（.ytp-live-badge）正在顯示
  // （徽章變灰／disabled 只代表落後直播進度，仍是直播，不能當成非直播）
  function isLive(video) {
    try {
      if (video && video.duration === Infinity) return true;
      const player = (video && video.closest && video.closest(".html5-video-player, #movie_player"))
        || document.querySelector("#movie_player, .html5-video-player");
      if (player && player.classList && player.classList.contains("ytp-live")) return true;
      const badge = document.querySelector(".ytp-live-badge");
      if (badge) {
        const style = getComputedStyle(badge);
        if (style.display !== "none" && style.visibility !== "hidden"
            && badge.offsetWidth > 0 && badge.offsetHeight > 0) return true;
      }
    } catch (_) {}
    return false;
  }

  // 直播就回到一倍速（直播追不上倍速，只會一直緩衝）；
  // 直播結束變成一般影片、或切到一般影片，自動恢復固定倍速。
  function targetSpeed(video) {
    if (settings.liveNormal !== false && isLive(video)) return 1;
    return clampSpeed(settings.speed);
  }

  function applyTo(video) {
    if (!settings.enabled || !video) return;
    const target = targetSpeed(video);
    // defaultPlaybackRate 讓新載入的影片一開始就是目標速度
    if (video.defaultPlaybackRate !== target) {
      try { video.defaultPlaybackRate = target; } catch (_) {}
    }
    if (Math.abs(video.playbackRate - target) > 0.001) {
      try { video.playbackRate = target; } catch (_) {}
    }
  }

  function applyAll() {
    document.querySelectorAll("video").forEach(applyTo);
  }

  function watch(video) {
    if (video.__speedLockWatched) return;
    video.__speedLockWatched = true;
    // 播放器在這些時機常把速度重置，全部攔下來重新套用
    ["loadedmetadata", "loadeddata", "canplay", "play", "playing", "seeked", "durationchange"].forEach((ev) => {
      video.addEventListener(ev, () => applyTo(video), true);
    });
    video.addEventListener("ratechange", () => {
      // 自己設定觸發的 ratechange：速度已等於目標值，applyTo 會直接跳過，不會迴圈。
      // 使用者或播放器改了速度 → 拉回固定值（直播則拉回 1x）。
      // 稍等一下，避免跟 YouTube 自己的邏輯打架
      setTimeout(() => applyTo(video), 50);
    }, true);
    applyTo(video);
  }

  function scan() {
    document.querySelectorAll("video").forEach(watch);
  }

  // YouTube SPA 換頁事件
  document.addEventListener("yt-navigate-finish", () => {
    scan();
    applyAll();
    // 新影片的 metadata 有時晚一點才好，補幾次
    [100, 300, 800, 1500].forEach((ms) => setTimeout(applyAll, ms));
  }, true);
  document.addEventListener("yt-page-data-updated", () => setTimeout(applyAll, 100), true);

  // 影片元素是動態插入的，用 MutationObserver 盯著
  const observer = new MutationObserver(() => scan());
  function startObserver() {
    if (document.documentElement) {
      observer.observe(document.documentElement, { childList: true, subtree: true });
    }
  }
  if (document.documentElement) startObserver();
  else document.addEventListener("DOMContentLoaded", startObserver, { once: true });

  // 保底巡檢：萬一漏了任何事件，每秒校正一次（成本極低）
  setInterval(applyAll, 1000);

  // 讀取設定，並即時反應 popup 的修改（不用重新整理頁面）
  chrome.storage.sync.get(DEFAULTS, (items) => {
    settings = { enabled: items.enabled !== false, speed: clampSpeed(items.speed), liveNormal: items.liveNormal !== false };
    scan();
    applyAll();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync") return;
    if (changes.enabled) settings.enabled = changes.enabled.newValue !== false;
    if (changes.speed) settings.speed = clampSpeed(changes.speed.newValue);
    if (changes.liveNormal) settings.liveNormal = changes.liveNormal.newValue !== false;
    applyAll();
  });

  scan();
})();
