# 中部3天2夜小旅行網站 — 開發需求規格書 V2.1 與技術評估

> 本文件依據 V2.1 使用者體驗改版需求更新；與 V2.0 衝突處均以 V2.1 為準。

---

## 一、網站定位與視覺設計（V2.1）

- **定位**：輕鬆、有趣、適合親子透過 LINE 群組用手機操作的旅遊景點探索與投票平台，非行政管理系統。
- **視覺風格**：寶可夢經典配色啟發之原創親子冒險風格：
  - 冒險黃 `#FFCB05`、冒險藍 `#3564AE`、活力紅 `#EE5350`、草地綠 `#70BF78`、奶油白 `#FFF9E8`
  - 大面積淺色背景搭配大圓角卡片與原創指南針／地圖／愛心圖示；**嚴禁使用任何未授權官方角色或商標**。
- **介面簡化**：
  - 一般使用者底部／頂部導覽僅保留 **3 個主要功能**：`探索景點`（即首頁）、`我的投票`、`推薦景點`。
  - 移除一般使用者首頁 KPI 統計卡片，取消獨立「投票結果」公開頁；整體統計、排行榜與管理功能全部集中於「管理後台」。
  - 頂部以 **7 顆愛心**即時顯示已選票數進度，右上角保留通知鈴鐺與個人暱稱入口。

---

## 二、核心功能規則（V2.1）

1. **景點探索**：
   - 保留 13 個初始景點（台中 6、彰化 4、南投 3）與完整 29 項詳細欄位（點擊卡片於彈窗查看），未查證資訊誠實標示為「待查證」。
   - 主篩選僅保留：`全部`、`台中`、`彰化`、`南投`、`其他`；排序保留：`熱門景點`、`最新推薦`（及依縣市）；其他進階條件收進折疊選單。
   - 手機版優先採用雙欄景點卡片（`>= 360px`），超窄螢幕自動切換單欄。
2. **簡化投票機制**：
   - 取消草稿／送出兩階段；點擊「我想去」立即 +1 票並存檔，再點一次立即取消。
   - 每人最多 7 票，不必投滿，截止前可自由增減，截止後禁止修改。
   - 「我的投票」僅顯示自己已選景點，並提供非強制性 **「我選好了！」** 按鈕（不鎖定選票、不影響效力；後續修改選票會自動更新確認狀態）。
   - 舊版 V2.0 資料轉換為 V2.1 時，僅繼承舊版「已正式送出」之去重有效選票，徹底隔離未送出草稿，防止重複計票。
3. **一般使用者身分識別**：
   - 取消一般參與者 Google 登入要求，改採「輸入名字或暱稱 → 開始探險」搭配匿名 UID（正式環境規劃 Firebase Anonymous Authentication）。
   - 同瀏覽器重開自動辨識身分，允許修改暱稱；開發測試用模擬切換區收納於折疊選單。
   - 管理者維持使用指定 Google 帳號登入之正式規劃。
4. **推薦景點簡化與資料補充**：
   - 以單一主要文字輸入框支援名稱、關鍵字、推薦文字、遊記／官網／Google Maps 網址任一項輸入。
   - 透過 `enrichmentService.js` 提供預覽確認與直接發布（第一階段為本機規則模擬，明確標示且絕不捏造資料或使用 AI 風景照）。
5. **新景點通知與 LINE 分享**：
   - 新景點上架即顯示 `NEW` 標記，對已投票者顯示簡潔提醒與直達入口；不要求重新送出原選票，暫停 Gmail 寄信。
   - 管理後台提供「一鍵複製 LINE 群組通知文字」功能（LINE 自動推播列為後續評估）。

---

## 三、關鍵技術與安全架構評估

### A. 推薦景點「自動資料補充」可行性評估（成本、技術、安全）

| 方案 | 成本 | 技術與可行性 | 安全與限制 | 建議採用時機 |
| --- | --- | --- | --- | --- |
| **1. 網址資料擷取（Open Graph / HTML Meta）** | 免費 | 純前端 GitHub Pages 受瀏覽器 **CORS** 限制無法直接抓他站網頁；須透過免費無伺服器代理（如 Cloudflare Workers 免費版或 Google Apps Script）代抓 `og:title`、`og:description` | 代理端須防 SSRF（僅允許公開 `http/https`、封鎖內網 IP），且不得未經授權擅自轉存他站照片 | **第二～三階段優先評估**：適合從官網／部落格自動帶出標題與摘要，風險與成本最低 |
| **2. 免費公開資料源（Wikimedia Commons / OpenStreetMap Nominatim / 臺灣觀光開放資料）** | 免費 | 可直接或經輕量快取查詢縣市、座標與 CC 授權圖片；但臺灣新興親子室內樂園或私人觀光工廠收錄覆蓋率不完整 | 須遵守 Nominatim 請求頻率限制（1 req/sec）並標註授權來源 | **第二階段搭配人工查證**：適合補齊合法 CC 授權照片與基本地址座標 |
| **3. Google Places API (New)** | 有每月免費額度（需綁定信用卡帳單帳戶） | 景點名稱、地址、營業時間、Google Maps 連結與評分最完整準確 | **不可將 API Key 寫入前端或公開 GitHub**，且 Google 條款禁止長期永久快取多數 Places 內容與照片，也須綁信用卡有超量計費風險 | **暫不啟用**（遵守不啟用付費服務原則；若未來需要須經使用者明確核准並由後端代理控管配額） |
| **4. AI 搜尋 API（如 Gemini Search Grounding / Perplexity）** | 多數需付費或有限免費額度 | 可自然語言整理親子特色與摘要 | **絕不可將金鑰置於前端**；且有潛在幻覺風險（票價與營業時間可能過時），需人工確認且不可生成假景點照片 | **後續進階選配**：僅在有免費安全後端代理且明標「待人工確認」時評估 |

> **結論**：第一階段先完成純本機規則解析介面（`enrichmentService.js`），完全零費用、無金鑰外洩風險、且保證不捏造資料；後續若需要自動抓網頁標題，建議優先評估免綁卡免費服務（如 Google Apps Script Web App 代理抓取公開網頁標題與摘要）。

---

### B. 匿名登入、即時公開票數與私人選票隔離之安全實作評估

在第三階段串接 Firebase **免費 Spark 方案**（不含 Cloud Functions）時，如何在「一般參與者使用 Firebase Anonymous Auth」「不開放讀取他人選票」「仍能即時顯示每張卡片票數」三者間取得安全平衡：

1. **私人選票嚴格隔離**：
   - 建立 `votes/{uid}` 集合，Firestore 安全規則設定：
     - `allow read, write: if request.auth != null && request.auth.uid == uid`（另允許指定管理者 Google UID 讀取全部 `votes`）。
     - 一般匿名使用者**完全無法讀取任何其他人的 `votes/{otherUid}`**。
2. **即時公開票數的安全同步（無須 Cloud Functions 的免費方案設計）**：
   - 在公開集合 `attractions/{attractionId}` 保留 `voteCount` 整數欄位（所有人可讀）。
   - 使用者點擊「我想去／取消」時，前端透過 Firestore **Transaction / Batched Write** 同時寫入兩筆文件：`votes/{uid}` 與 `attractions/{attractionId}`。
   - **Firestore Security Rules 跨文件驗證（`getAfter` / `get`）**：
     - 驗證 `request.time < get(.../settings/voting).data.deadline` 且 `!manualClosed`。
     - 驗證使用者帳號未被停用。
     - 驗證 `votes/{uid}.selectedIds.size() <= 7` 且無重複項目。
     - 驗證若 `attractions/{id}.voteCount` 變化為 `+1`，則 `votes/{uid}.selectedIds` 在寫入前**不包含** `id` 且寫入後**恰好新增** `id`；若變化為 `-1`，則寫入前**包含** `id` 且寫入後**恰好移除** `id`；禁止一次改動超過 `±1` 或未同步改動 `votes/{uid}` 的單獨灌票！
   - **限制說明**：此規則可在免費 Spark 方案下防堵單人灌票與竄改他人票數；若遇惡意人士刻意以無痕視窗不斷建立大量新匿名帳號刷票，因匿名登入無真實身分門檻，可透過「管理後台停用異常帳號」搭配重新校準票數工具因應（對親友 LINE 群組小範圍使用已相當足夠）。

---

### C. 個人恢復碼機制安全評估（更換裝置／瀏覽器找回選票）

- **為何不可用暱稱恢復**：暱稱容易重複且可被任意猜測（例如「大明」「小美」），若允許輸入暱稱接管身分，任何人都能冒充他人修改選票，違反基本安全原則。
- **高熵隨機恢復碼的技術限制**：在無後端 Cloud Functions 的純前端 + Firebase Spark 方案中，無法直接在客戶端用一組字串安全「切換至另一個既有的 Firebase Anonymous UID」（Firebase Auth 簽發 Custom Token 需要後端 Admin SDK）。
- **建議的安全替代方案**：
  1. **預設零門檻**：同一支手機／瀏覽器自動維持既有匿名 UID，90% 以上親友不需任何設定。
  2. **選配一鍵綁定（進階備份）**：於「我的冒險檔案」中提供非強制性的「綁定 Google 帳號以防換手機遺失（`linkWithPopup`）」，保留原匿名 UID 與所有選票，免費、零自建後端且安全性最高。

---

## 五、V2.3 智慧景點推薦、後端安全與零成本圖片儲存架構評估

### 1. V2.3 雙模式智慧補全與降級設計
- **模式一（免金鑰公開 API 直連）**：前端直接查詢 CORS 友善的中文維基百科 API 與 Wikimedia Commons API，遵守 CC BY-SA 4.0 與照片作者／授權署名要求。
- **模式二（選配 Google Apps Script 安全後端）**：整合受網域白名單保護之網頁 Metadata/OG/JSON-LD 擷取、遵守 `1 req/sec` 節流與 `User-Agent` 政策之 OpenStreetMap Nominatim 地址查詢，以及 Gemini Free Tier 文字整理（僅整理真實抓回之證據，未確認欄位一律標示「待查證」，絕不虛構）。
- **自動降級保護**：不假設單一 Gemini 模型永久免費或可用；當未設定 Key、模型不支援或免費額度用盡（HTTP 429）時，自動降級回公開資料整理與手動補充，絕不切換為付費 API。

### 2. GAS 後端安全原則
- `GEMINI_API_KEY` 僅保存於 GAS `PropertiesService` 指令碼屬性，絕不寫入前端程式碼或 GitHub。
- **絕不使用前端硬編碼 `APP_SECRET` 當作安全驗證**；已預留 `verifyRequestAuth(firebaseIdToken)` 透過 Google Identity Toolkit 驗證 Firebase Auth 使用者身分，預設 `REQUIRE_FIREBASE_AUTH = true`，在正式完成 Firebase 身分驗證前不對外公開無保護代理。
- 強制實作：每分鐘頻率限制、每日全站上限（預設 60 次）、6 小時快取、SSRF 網域白名單（封鎖私網 IP、非標準 Port、限制 2 層白名單跳轉）、回應大小上限（350 KB）與 `<UNTRUSTED_EVIDENCE_JSON>` Prompt Injection 隔離。

### 3. 獨立 Firestore 文件儲存小型壓縮圖片的可行性評估（Firebase Spark 免費方案、不綁信用卡）

針對第三階段正式上線且**嚴格不開通 Firebase Storage（需升級 Blaze 綁卡）**的前提下，評估將使用者自行上傳之小型壓縮圖片存於獨立 Firestore 集合 `attraction_images/{imageId}`：

| 評估項目 | 官方技術限制與數值 | 本專案（4 個家庭）實測與試算 | 可行性結論 |
| :--- | :--- | :--- | :--- |
| **單一文件大小上限** | Firestore 單一 Document 最大 **1 MiB（1,048,576 bytes）** | 本專案前端 `imageUpload.js` 強制縮至寬度 ≤ 800px、JPEG 壓縮目標 **60～110 KB** | ✅ 極度充裕（單圖不到上限的 15%） |
| **Base64 編碼膨脹** | Base64 體積約為原始二進位的 **1.33 倍（+33%）** | 110 KB JPEG → Base64 約 **147 KB**（硬上限設為 260 KB） | ✅ 遠低於 1 MiB 文件上限 |
| **列表讀取流量控制** | 若把 Base64 放進 `attractions` 主文件，每次進探索頁就會一次下載所有圖片 | **關鍵設計**：主集合 `attractions/{id}` 只存輕量欄位與 `coverImageRef: imageId`（若為初始 13 景點或 Wikimedia 照則直接用靜態路徑／URL，零 Firestore 圖片讀取）；使用者上傳小圖才存於獨立集合 `attraction_images/{imageId}` 並搭配瀏覽器快取 | ✅ 大幅節省讀取量與頻寬 |
| **Spark 免費儲存空間** | **1 GiB** 免費儲存 | 假設 4 個家庭共上傳 50 張自拍／AI 圖（每張 ~150 KB）＝ **僅 7.5 MB**（不到免費額度的 0.8%） | ✅ 幾乎用不完 |
| **Spark 免費讀寫與流量** | 每日 **50,000 讀 / 20,000 寫**；每月 **10 GiB** 網路傳輸 | 4 個家庭約 10～15 人，每人每天逛 5 次 × 15 張上傳圖 × 150 KB ≈ 11 MB/人/天 → 每月全團總流量不到 **1～2 GiB**（若加瀏覽器 Cache 更降至 < 200 MB） | ✅ 遠低於 10 GiB/月免費上限 |
| **存取權限（Security Rules）** | 可於規則內驗證身分、欄位型別、大小與所有權 | 1. `read`：允許已匿名登入之參與者讀取（`request.auth != null`）。<br>2. `create`：須 `request.auth != null`、`ownerUid == request.auth.uid`、`dataUrl.size() <= 260000`、`dataUrl.matches('^data:image/(jpeg\|webp);base64,.*')`、`imageType in ['real', 'ai']`、`rightsConfirmed == true`。<br>3. `update / delete`：僅限原上傳者 `ownerUid == request.auth.uid` 或管理者。 | ✅ 可於伺服器端嚴格把關，防塞爆資料庫與越權覆寫 |

#### 後續第三階段串接建議（無痛升級路徑）
1. **維持圖片儲存層抽象**：目前第一階段由 `imageUpload.js` 產出 ≤ 110 KB 的壓縮 JPEG DataURL；第三階段只要新增 `FirestoreImageStore`，在送出推薦時先將 DataURL 寫入 `attraction_images/{imageId}` 並取得 `imageId`，景點主文件僅存 `imageDocId` 與小尺寸縮圖（或延遲載入）。
2. **13 個初始景點與 Wikimedia 照片不進 Firestore 圖片集合**：初始 25 張圖片直接由 GitHub Pages 靜態託管（零 Firestore 流量），Wikimedia 合法照直接載入官方 1000px 縮圖網址（零 Firestore 儲存），**只有使用者額外手動上傳的圖片**才會寫入 `attraction_images`，把免費額度用到最極致。
3. **每人上傳總數節制**：於 Firestore Rules 或前端加上單一景點最多 1～2 張使用者上傳小圖的限制，確保即使長期使用也絕不觸碰 Spark 免費上限。

---

## 六、V3.0 Firebase Cloud Edition（Spark 免費方案）實施規格紀錄

- **執行階段劃分**：`V3.0-A`（本機 Firebase Adapter、資料模型、Security Rules、Emulator 測試腳本與完整文件）→ `V3.0-B`（經確認後部署正式規則、Google 管理者手動授權與 13 景點安全匯入）→ `V3.0-C`（真實雲端多人與手機測試）→ `V3.0-D`（GitHub Pages 部署與授權網域設定）。
- **官方 SDK 與設定**：採用官方 Firebase Modular Web SDK `13.5.0` CDN（[js/firebaseConfig.js](./js/firebaseConfig.js)），專案 `family-trip-voting`（`asia-east1` 台灣區），嚴格隔離 `?env=mock`、`?env=emulator` 與正式 `firebase` 模式，連線失敗絕不靜默切換 Mock。
- **詳細文件對應**：
  - 資料庫結構與 Spark 用量估算：[FIRESTORE_SCHEMA.md](./FIRESTORE_SCHEMA.md)
  - 安全規則設計與風險揭露：[SECURITY_RULES_GUIDE.md](./SECURITY_RULES_GUIDE.md)、[firestore.rules](./firestore.rules)
  - 管理者授權與操作指南：[FIREBASE_SETUP_GUIDE.md](./FIREBASE_SETUP_GUIDE.md)
  - 測試狀態與 Emulator 報告：[FIREBASE_TEST_REPORT.md](./FIREBASE_TEST_REPORT.md)
  - 上線檢查清單：[DEPLOYMENT_CHECKLIST.md](./DEPLOYMENT_CHECKLIST.md)
