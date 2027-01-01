// 3D Face Mesh 在 offscreen document 執行：
// content script isolated world 的 dynamic import ESM/WASM 會被
// YouTube 頁面 CSP 擋下，offscreen 是擴充功能頁面，
// manifest 的 extension_pages CSP（含 wasm-unsafe-eval）才管得到。
let landmarker = null, initPromise = null;

async function initMesh() {
  if (landmarker) return landmarker;
  if (!initPromise) {
    initPromise = (async () => {
      const mod = await import(
        chrome.runtime.getURL("vendor/mediapipe/vision_bundle.mjs"));
      const fileset = await mod.FilesetResolver.forVisionTasks(
        chrome.runtime.getURL("vendor/mediapipe/wasm"));
      landmarker = await mod.FaceLandmarker.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath: chrome.runtime.getURL(
            "vendor/mediapipe/face_landmarker.task"),
        },
        runningMode: "IMAGE",
        numFaces: 6,
        minFaceDetectionConfidence: 0.35,
        minFacePresenceConfidence: 0.35,
      });
      return landmarker;
    })().catch((e) => { initPromise = null; throw e; });
  }
  return initPromise;
}

async function detect(dataUrl) {
  const lm = await initMesh();
  const img = new Image();
  await new Promise((ok, ng) => {
    img.onload = ok; img.onerror = ng; img.src = dataUrl;
  });
  const canvas = document.createElement("canvas");
  canvas.width = img.width; canvas.height = img.height;
  canvas.getContext("2d").drawImage(img, 0, 0);
  const result = lm.detect(canvas);
  const all = (result && result.faceLandmarks) || [];
  return all.slice(0, 6).map((pts) => {
    let left = 1, top = 1, right = 0, bottom = 0;
    for (const pt of pts) {
      if (pt.x < left) left = pt.x;
      if (pt.x > right) right = pt.x;
      if (pt.y < top) top = pt.y;
      if (pt.y > bottom) bottom = pt.y;
    }
    const eyeCx = (pts[33].x + pts[263].x) / 2;
    const eyeDist = Math.max(0.01, Math.abs(pts[263].x - pts[33].x));
    const yaw = (pts[1].x - eyeCx) / eyeDist;
    const fh = Math.max(0.01, bottom - top);
    return {
      left, top, right, bottom, yaw,
      facing: yaw < -0.18 ? "left" : yaw > 0.18 ? "right" : "front",
      mouthOpen: Math.abs(pts[14].y - pts[13].y) / fh,
      mouthY: (pts[13].y + pts[14].y) / 2,
    };
  }).filter((f) => f.right > f.left && f.bottom > f.top);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "meshDetectOffscreen") {
    detect(msg.dataUrl)
      .then((faces) => sendResponse({ faces }))
      .catch((e) => sendResponse({
        error: String(e && e.message || e).slice(0, 120),
      }));
    return true;
  }
});
