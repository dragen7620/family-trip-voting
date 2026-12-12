# V3.0-A 自動化測試與實機 Emulator 安全驗證報告

> **報告更新日期**：2026-12-12  
> **測試階段**：V3.0-A（已全數通過，正式環境規則與資料維持原狀未部署）  
> **誠實聲明**：以下所有 Emulator 與瀏覽器驗收均係實際連接 **本機 Firebase Auth (`9099`) 與 Cloud Firestore (`8080`) Emulator** 執行之真實結果，**從未碰觸正式雲端資料庫**，亦絕不以 Mock 測試冒充正式雲端測試。

---

## 一、安裝之開發與測試環境工具

| 工具／套件 | 版本 | 來源與用途 | 付費風險 |
| :--- | :--- | :--- | :--- |
| **Node.js / npm** | `v24.21.0` / `11.19.0` | 原已安裝 | 免費開源 |
| **Eclipse Temurin JDK 21** | `21.0.13.1+2-LTS` | 官方 Adoptium OpenJDK 21（安裝於 `%LOCALAPPDATA%\Programs\EclipseAdoptium\jdk-21.0.13.1+2`，無須變更系統安全設定、免重開機），供本機 Cloud Firestore Emulator 執行 | 免費開源 |
| **firebase-tools** | `^13.35.0`（本機 devDependency） | 啟動本機 Auth / Firestore Emulator（`cloud-firestore-emulator-v1.19.8.jar`） | 免費 |
| **@firebase/rules-unit-testing** | `^6.0.0`（本機 devDependency） | 伺服器端 Firestore Security Rules 單元與紅隊測試 | 免費 |
| **firebase** | `13.5.0`（本機 devDependency + 官方 CDN） | 與正式前端同步之 Modular SDK 版本 | 免費 |

---

## 二、既有功能回歸測試結果（36 / 36 全數通過）

- **執行指令**：`node tests/phase1-verification.mjs`
- **結果**：**✅ 36 / 36 項全數通過**（零回歸，完整保留 13 初始景點、25 張圖片、7 票上限、V2.2.2 軟刪除與 V2.3 智慧補全功能）。

---

## 三、Firestore Security Rules Emulator 加強版安全測試（20 / 20 全數通過）

- **測試腳本**：[tests/firestore-rules-emulator.test.mjs](./tests/firestore-rules-emulator.test.mjs)
- **執行指令**：`npx firebase emulators:exec --only firestore "node tests/firestore-rules-emulator.test.mjs"`
- **結果**：**✅ 20 / 20 大組全數通過（Exit Code 0）**

| 編號 | 安全測試項目 | 結果 |
| :--- | :--- | :--- |
| 01 | 未登入訪客禁止讀取或寫入任何集合（預設拒絕） | ✅ PASS |
| 02 | 匿名建立 `users/{uid}`、改暱稱；禁止改 `isDisabled` 或讀取他人個資 | ✅ PASS |
| 03 | 禁止任何前端寫入 `admins` 集合；非授權 Google 帳號禁止進入管理資料 | ✅ PASS |
| 04 | 原子性投票 +1 與取消 -1 成功，票數與投票紀錄完全一致 | ✅ PASS |
| 05 | 多人同時投票同一景點（A、B 同投 `init-tc-01`），總票數累計為 2 | ✅ PASS |
| 06 | 禁止重複投票同一景點，第 8 票被 7 票上限規則嚴格拒絕 | ✅ PASS |
| 07 | 禁止單獨竄改景點票數、單獨修改投票紀錄、產生負數票數 | ✅ PASS |
| 08 | 禁止惡意批次寫入（同一 Batch 同時增加兩個景點票數繞過驗證） | ✅ PASS |
| 09 | 禁止刪除 `votes/{uid}` 繞過上限；一般人禁止讀他人選票，管理者可讀全部 | ✅ PASS |
| 10 | 推薦景點規則（免審核、初始 0 票、本人編輯、禁止竄改他人推薦與初始景點） | ✅ PASS |
| 11 | 景點軟刪除、管理者恢復（`voteEpoch + 1` 不復活舊票）與 `cleanup_withdrawn` 歸還額度 | ✅ PASS |
| 12 | 獨立圖片集合 `attraction_images`：擁有者、最多 2 張（`slot0/slot1`）、大小上限、禁 SVG、主文件防塞 Base64 | ✅ PASS |
| 13 | 截止時間（`request.time`）與手動關閉強制驗證（無法靠修改裝置時間繞過） | ✅ PASS |
| 14 | 新景點已讀狀態更新（`lastViewedNewAt` 與 `readAttractionNoticeIds`） | ✅ PASS |
| 15 | **紅隊測試**：取消投票時禁止偽造重複 `selectedIds` 陣列繞過集合完整性 | ✅ PASS |
| 16 | **紅隊測試**：禁止竄改 `mutationNonce`（跳號／重放）或偽造 `lastMutationType` | ✅ PASS |
| 17 | **紅隊測試**：`cleanup_withdrawn` 不得刪除仍有效投票、不得於同 Batch 改其他景點票數、不可重複退還 | ✅ PASS |
| 18 | **紅隊測試**：被停用使用者（`isDisabled: true`）禁止投票、推薦、改暱稱或上傳圖片 | ✅ PASS |
| 19 | **紅隊測試**：禁止建立孤立圖片、竄改圖片擁有者／景點關聯、或未勾選使用權上傳 | ✅ PASS |
| 20 | 管理者操作 4 張真實照景點（設為最終入選、停用／啟用、編輯）均不觸碰規則表達式上限 | ✅ PASS |

---

## 四、本機 Emulator 多人即時同步與斷網寫入失敗測試（7 / 7 全數通過）

- **測試腳本**：[tests/emulator-multiuser-e2e.mjs](./tests/emulator-multiuser-e2e.mjs)（2 組獨立匿名客戶端 + 1 組授權管理者客戶端）
- **結果**：**✅ 7 / 7 項全數通過**
  1. 管理者登入、手動授權 `admins/{uid}`、安全匯入 13 初始景點（初始 0 票、無 Mock）。
  2. A、B 兩獨立匿名身分各自建立 `users/{uid}`，B 註冊即時監聽 `onSnapshot`。
  3. A 投票給麗寶樂園 → B 即時收到 `voteCount === 1`。
  4. A 推薦新景點並上傳壓縮圖至 `attraction_images/${id}__slot0` → B 即時收到新景點並成功讀取該圖片。
  5. B 無法讀取 A 的選票、無法刪除 A 的圖片；管理者可讀取所有參與者個別投票。
  6. 重複執行 13 景點初始化，跳過已存在 13 筆，絕不覆蓋既有票數與推薦景點。
  7. 模擬斷網與不可達伺服器時，強制讀取與投票 Transaction 皆明確失敗（不出現假成功、票數維持 0），恢復連線後正常同步。

---

## 五、電腦版（`1280×800`）與手機版（`390×844`）實機瀏覽器 Emulator 驗收

- **測試網址**：`http://127.0.0.1:8081/?env=emulator`（實際載入官方 Firebase SDK `13.5.0` CDN 並連線至本機 Emulator）
- **全程 Console 錯誤數**：**0**（網路失敗請求數：**0**）
- **電腦版（`1280×800`）**：
  - 首次歡迎頁無任何本機 Mock 測試帳號，僅顯示暱稱輸入與「管理者 Google 登入」折疊入口。
  - 匿名登入 `小美媽咪` → 綠色狀態條「V3.0 Emulator 模式 · 已連線至本機 Firebase Emulator」、開放倒數正常、13 個初始景點與圖片全數載入（0 破圖）、頂部導覽為 `探索景點 → 推薦景點 → 我的投票`（無管理後台）。
  - 點擊 `麗寶樂園`「♥ 我想去」→ 愛心變 `1/7`、卡片變 `♥ 1 票`；按重新整理（`page.reload()`）後**無連線異常**，完整自動恢復 `小美媽咪`、`1/7` 愛心與 `♥ 1 票`。
  - 推薦新景點並上傳實景圖片 → 前端自動壓縮（`106.7 KB → 60.6 KB`，`800×298`）→ 成功寫入 Firestore `attractions` + `attraction_images` 並顯示於「📌 我的推薦紀錄」。
- **手機版（`390×844`）**：
  - 探索頁正確呈現 14 個景點（13 初始＋1 含上傳實景圖之推薦景點），0 破圖。
  - 底部導覽列順序維持 `探索景點 → 推薦景點 → 我的投票`，頁面零水平溢出（`scrollWidth <= innerWidth`）。

---

## 六、官方 CDN 與 GAS 安全驗證檢查

1. **Firebase Modular Web SDK 13.5.0 官方 CDN 實測**：
   - `https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js` → **HTTP 200**（26,293 bytes）
   - `https://www.gstatic.com/firebasejs/13.5.0/firebase-auth.js` → **HTTP 200**（44,163 bytes）
   - `https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js` → **HTTP 200**（187,085 bytes）
2. **GAS Firebase ID Token 安全狀態**：
   - [gas/Code.gs](./gas/Code.gs) 已完成 JWT `exp` / `iss` / `aud` / `sub` 檢核＋Google Identity Toolkit `accounts:lookup` 伺服器端真正驗證，且預設 `REQUIRE_FIREBASE_AUTH = 'true'`。
   - 因尚未部署 GAS 並設定 `FIREBASE_WEB_API_KEY`，目前 GAS 維持**安全停用狀態**，網站預設使用 V2.3 免費公開 API（中文維基百科＋Wikimedia Commons），完全不影響 V3.0 核心雲端投票功能。

---

## 七、本次實測發現並立即修正之問題紀錄（透明揭露）

1. **Firestore Rules CEL 表達式預算與型別修正**：初版 `firestore.rules` 於初跑 Emulator 時發現 `selectedIds.toSet() == selectedEpochs.keys()` 缺少 `.toSet()` 轉型，且 `attractions` 規則逼近 Firestore 單次 1,000 表達式上限；已在**不放寬任何安全規則**的前提下改採 `let` 區域變數、短路順序優化與精確 `.toSet().difference()` 集合差集檢查，並通過全部 20 大組測試（含 4 張實景照管理操作）。
2. **`firebaseAdapter.js` `getVotingStatus()` 參數傳遞修正**：實機瀏覽器驗收揪出傳入參數應為物件 `this._settings` 而非兩參數，導致誤判投票已截止；修正後倒數與投票按鈕完全正常。
3. **`firebaseAdapter.js` Emulator 初始化順序修正**：實機瀏覽器重整驗收揪出 `connectAuthEmulator()` 必須早於 `setPersistence()` 呼叫，否則已登入使用者重整時會觸發 `auth/emulator-config-failed`；修正順序後 F5 重整完美恢復匿名身分與選票。
