# Firebase Spark 免費雲端操作指南（V3.0 逐步圖文步驟）

本文件專為**沒有程式設計背景的專案擁有者**撰寫，引導您在 **V3.0-B（確認安全規則並同意部署後）** 完成管理者授權、安全規則上架、13 個正式初始景點匯入，以及 Spark 免費額度監控。

> [!CAUTION]
> **零費用原則提醒**
> - 全程維持 **Spark 免費方案**，**切勿**升級 Blaze 方案、**切勿**綁定信用卡、**切勿**啟用 Firebase Storage 或付費 Cloud Functions。
> - 在您尚未完成 V3.0-A 檢視並明確同意前，**請勿**先部署正式安全規則。

---

## 一、三種開啟模式說明（本機與正式環境完全隔離）

| 網址參數 | 執行模式 | 說明 |
| :--- | :--- | :--- |
| `http://127.0.0.1:8081/`（或未來 GitHub Pages 網址） | **Firebase 正式雲端模式** | 預設模式；連線至您的 `family-trip-voting` 專案。連線失敗或權限拒絕時**絕不會**偷偷切換至 Mock 模式。 |
| `http://127.0.0.1:8081/?env=emulator` | **本機 Firebase Emulator 測試模式** | 僅限本機，連線至本地模擬器（Auth `9099` / Firestore `8080`），不影響正式資料庫。 |
| `http://127.0.0.1:8081/?env=mock` | **獨立本機 Mock 開發模式** | 僅寫入瀏覽器 `localStorage`，與 Firebase 正式資料庫完全隔離，絕不互混。 |

---

## 二、V3.0-B：部署正式 Firestore 安全規則與索引（經您確認後執行）

### 方法 A：透過 Firebase 控制台網頁直接貼上（最簡單、免指令）
1. 登入 [Firebase 控制台](https://console.firebase.google.com/)，點選專案 **`family-trip-voting`**。
2. 左側選單點選 **建構 → Firestore Database**。
3. 點選上方分頁 **「規則（Rules）」**。
4. 打開專案根目錄中的 [firestore.rules](./firestore.rules)，全選複製後，取代網頁編輯器內原本的規則。
5. 點選 **「發布（Publish）」**。
6. 接著點選上方分頁 **「索引（Indexes）」→「單一欄位（Single field）」**：
   - 點選 **新增豁免（Add exemption）**。
   - 集合 ID 填入：`attraction_images`；欄位路徑填入：`dataUrl`；查詢範圍選 `集合（Collection）`，將升冪、降冪、陣列包含皆設為 **停用（Disable）** 並儲存（避免大型 Base64 圖片建立無用索引）。

### 方法 B：透過 Firebase CLI 一鍵部署（選配）
若後續已安裝 Firebase CLI 並完成 `firebase login`，於專案目錄執行：
```powershell
firebase deploy --only firestore:rules,firestore:indexes
```

---

## 三、V3.0-B：首次管理者建立安全流程（絕不使用「第一個登入自動變管理者」）

1. 使用 **Chrome 或 Safari**（**請勿使用 LINE 內建瀏覽器**）開啟網站 `http://127.0.0.1:8081/`。
2. 在歡迎畫面下方點開 **「🔐 主辦人／管理者登入（Google 帳號）」**，點選 **「🔑 使用 Google 帳號登入」**，選擇您指定的管理者 Google 帳號完成登入。
3. 登入後，畫面會顯示您的真實 **Firebase UID**（也可點右上角頭像 → 複製 UID），例如：`AbCdEf1234567890...`。
4. 回到 Firebase 控制台 → **Firestore Database → 資料（Data）**：
   - 點選 **「開始集合（Start collection）」**。
   - 集合 ID 填入：**`admins`**（小寫）。
   - 文件 ID 填入：**剛剛複製的您的真實 Firebase UID**。
   - 新增欄位：
     - 欄位名稱：`enabled` ｜ 類型：`boolean` ｜ 值：`true`
     - 欄位名稱：`label` ｜ 類型：`string` ｜ 值：`主辦管理者`
     - 欄位名稱：`grantedAt` ｜ 類型：`timestamp` ｜ 值：（選擇目前時間）
   - 點選 **「儲存（Save）」**。
5. 回到網站重新整理（按 `F5`），此時頂部導覽列即會出現 **「管理後台」**！其他未列於 `admins` 的 Google 帳號或匿名親友，即使登入也無法進入管理後台或讀取他人選票。

---

## 四、V3.0-B：安全匯入 13 個正式初始景點（零假票、可重複執行）

1. 以已授權管理者身分進入 **管理後台 → ⏰ 截止時間設定** 分頁。
2. 捲動至 **「📦 正式資料庫初始化（安全匯入 13 個初始景點）」** 區塊。
3. 先點開 **「檢視 13 個正式初始景點匯入明細」**，確認：
   - 共 13 個景點（台中 6、彰化 4、南投 3），保留原始 ID 與 25 張靜態圖片路徑。
   - 初始票數全部為 `0`，**不含**任何本機模擬帳號或測試票數。
4. 確認無誤後，點擊 **「🚀 確認安全匯入」** 即可完成初始化（重複點擊亦不會覆蓋既有投票或推薦景點）。

---

## 五、V3.0-D：GitHub Pages 部署後的授權網域設定

當網站於 V3.0-D 正式部署至 GitHub Pages（例如 `https://<您的GitHub帳號>.github.io/family-trip-voting/`）時：
1. 開啟 Firebase 控制台 → **Authentication → Settings（設定）→ 授權網域（Authorized domains）**。
2. 點選 **新增網域（Add domain）**，填入 `<您的GitHub帳號>.github.io` 並儲存。
3. 如此即可於正式網址順利使用 Google 管理者登入。

---

## 六、Firebase Spark 免費額度監控操作說明

1. 登入 Firebase 控制台 → 左側選單 **使用量和計費（Usage and billing）**（或進入 **Firestore Database → 使用量（Usage）**）。
2. 每週可快速查看四項 Spark 免費免費額度指標（皆不會自動扣款，達到上限時會自動停止並於網站顯示明確提示）：
   - **每日讀取次數（Reads）**：免費上限 50,000 次／天
   - **每日寫入次數（Writes）**：免費上限 20,000 次／天
   - **每日刪除次數（Deletes）**：免費上限 20,000 次／天
   - **儲存空間（Storage）**：免費上限 1 GiB（另每月網路傳出免費上限 10 GiB）
