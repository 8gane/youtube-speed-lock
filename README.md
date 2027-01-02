# YouTube 固定倍速＋繁中字幕（Chrome 插件）

固定 YouTube 播放速度，並把日文／英文等非繁中字幕用 AI 翻成台灣繁體中文，
以漫畫對話框直排顯示在講話者頭旁邊。

## 功能

- 倍速鎖定 0.25x–4x，開新影片自動套用；直播自動回到 1x
- 日／英字幕自動翻繁體中文（台灣用詞）：LLM 精準翻譯（自備金鑰）／
  Chrome 內建 AI／YouTube 翻譯軌，自動退回
- 漫畫對話框字幕：四種款式、直排由右至左、每欄字數平均分配、
  字體自動適應框、自動感應講話者位置（右上方優先，會遮臉改左上方）
- 字幕大小、位置、顏色、字體、透明度可調

## 安裝

1. 下載本 repo（Code → Download ZIP）並解壓縮，放在不會刪掉的位置
2. 下載人臉偵測模型檔（3D Face Mesh，約 13 MB，需 Node.js 18 以上）：
   在解壓的資料夾執行 `node tools/fetch-mediapipe.mjs`。
   腳本從官方來源下載 MediaPipe 檔案並逐檔驗證 SHA-256，
   驗證失敗的檔案不會落地。沒跑這步插件也能用，
   但人臉偵測會退回膚色輪廓備援，對話框避臉較不準。
3. Chrome 網址列輸入 `chrome://extensions`
4. 打開「開發人員模式」→「載入未封裝項目」→ 選解壓的資料夾
5. 點工具列圖示設定倍速；要用 AI 翻譯，在彈出視窗填自己的 API 金鑰
   （金鑰只存在自己電腦，不會上傳）

驗證模型檔是否完整：`node tools/fetch-mediapipe.mjs --check`

## 授權

MIT License

人臉偵測使用 Google MediaPipe Tasks Vision 0.10.14 與
Face Landmarker 模型（float16 v1），Apache License 2.0，
未修改、原樣使用，詳見 `vendor/mediapipe/LICENSE-NOTICE.txt`。
模型檔不附在 repo 裡，安裝時由 `tools/fetch-mediapipe.mjs`
從官方來源下載並以 SHA-256 驗證完整性。
