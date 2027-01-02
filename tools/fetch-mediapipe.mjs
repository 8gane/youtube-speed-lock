#!/usr/bin/env node
// 下載 MediaPipe 3D Face Mesh 所需檔案到 vendor/mediapipe/，逐檔驗證 SHA-256。
// 授權：Apache License 2.0（Google LLC / The MediaPipe Authors），見
// vendor/mediapipe/LICENSE-NOTICE.txt。檔案未修改、原樣使用。
// 用法：node tools/fetch-mediapipe.mjs          下載並驗證（已存在且正確就跳過）
//       node tools/fetch-mediapipe.mjs --check  只驗證現有檔案，不下載
// 驗證失敗的檔案不會落地，腳本以非零狀態結束，人臉偵測不會啟用該檔案。
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PKG = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";
const FILES = [
  {
    path: "vendor/mediapipe/vision_bundle.mjs",
    url: `${PKG}/vision_bundle.mjs`,
    sha256: "e77f281f9619150d937023c355bae170e9120e3b9e43f1e23a2a7bee07197669",
  },
  {
    path: "vendor/mediapipe/wasm/vision_wasm_internal.js",
    url: `${PKG}/wasm/vision_wasm_internal.js`,
    sha256: "9440cf0cc0cea21800e31581ec32aeedcc5fbf9df4509796bbc7d3f99e52ab9c",
  },
  {
    path: "vendor/mediapipe/wasm/vision_wasm_internal.wasm",
    url: `${PKG}/wasm/vision_wasm_internal.wasm`,
    sha256: "f82a8e6c05e08a44cc9f9e7ec5f845935bcbb1b1500ebe8c2f4812fb4e2917dc",
  },
  {
    path: "vendor/mediapipe/face_landmarker.task",
    url: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
    sha256: "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff",
  },
];

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const checkOnly = process.argv.includes("--check");
let failed = 0;

for (const f of FILES) {
  const dest = join(ROOT, f.path);
  try {
    const existing = await readFile(dest).catch(() => null);
    if (existing && sha256(existing) === f.sha256) {
      console.log(`OK（已存在，checksum 正確）${f.path}`);
      continue;
    }
    if (checkOnly) {
      console.error(`FAIL ${f.path}：${existing ? "checksum 不符" : "檔案不存在"}`);
      failed++;
      continue;
    }
    console.log(`下載 ${f.url}`);
    const res = await fetch(f.url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const got = sha256(buf);
    if (got !== f.sha256) {
      console.error(`FAIL ${f.path}：checksum 不符\n  期望 ${f.sha256}\n  實際 ${got}\n  檔案未落地。`);
      failed++;
      continue;
    }
    await mkdir(dirname(dest), { recursive: true });
    const tmp = `${dest}.tmp-${process.pid}`;
    await writeFile(tmp, buf);
    await rename(tmp, dest);
    console.log(`OK ${f.path}（${buf.length} bytes，SHA-256 正確）`);
  } catch (e) {
    console.error(`FAIL ${f.path}：${e.message}`);
    failed++;
  }
}

if (failed) {
  console.error(`\n${failed} 個檔案未就緒，3D Face Mesh 不會啟用（退回膚色輪廓備援）。`);
  process.exit(1);
}
console.log("\n全部就緒：3D Face Mesh 模型檔完整，checksum 全數正確。");
