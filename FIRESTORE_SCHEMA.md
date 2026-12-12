# Cloud Firestore 資料庫架構與免費額度設計文件（V3.0）

本文件說明 `family-trip-voting` 專案在 **Cloud Firestore（`asia-east1` 台灣區、Spark 免費方案）** 下的完整集合結構、為滿足原子性安全規則所做的關鍵設計調整，以及 4 個家庭（10～15 人）的實際用量估算。

---

## 一、集合總覽

| 集合／文件路徑 | 用途 | 誰可讀取 | 誰可寫入 |
| :--- | :--- | :--- | :--- |
| `admins/{uid}` | 專案擁有者手動授權之管理者清單 | 僅本人查驗自己是否為管理者（`get`） | **全面禁止所有前端寫入**（僅 Firebase 控制台） |
| `settings/general` | 投票截止時間（Timestamp）、手動關閉、票數上限（7）、選配 GAS 網址 | 已登入使用者（`get`） | 僅授權管理者 |
| `users/{uid}` | 參與者暱稱、帳號類型、停用狀態、「我選好了」狀態、新景點已讀時間與已讀陣列 | 僅本人或管理者（一般人無法讀他人） | 本人（限暱稱／已讀／我選好了）或管理者（限 `isDisabled`） |
| `votes/{uid}` | 個人有效投票清單與原子對帳欄位（`selectedIds`, `selectedEpochs`, `lastMutatedAttractionId`, `lastMutationType`, `mutationNonce`） | **僅本人或管理者**（嚴格隱私隔離） | 僅本人透過原子 Transaction（禁止刪除） |
| `attractions/{attractionId}` | 13 個初始景點＋使用者推薦景點、即時總票數（`voteCount`）、版本號（`voteEpoch`）、軟刪除審計欄位 | 所有已登入使用者 | 管理者；或一般參與者新增推薦／編輯與撤回本人推薦／原子投票 ±1 |
| `attraction_images/{imageId}` | 獨立儲存使用者上傳之小型壓縮 JPEG（每景點最多 2 張：`__slot0` / `__slot1`） | 所有已登入使用者（前端延遲載入＋快取） | 景點擁有者或管理者（硬上限 210,000 字元 Base64） |

---

## 二、相較於原建議架構的 3 項關鍵安全調整說明

1. **投票防作弊增強欄位（`votes/{uid}` 與 `attractions/{id}`）**
   - **調整內容**：在 `votes/{uid}` 增加 `lastMutatedAttractionId`、`lastMutationType`（`add` / `remove` / `cleanup_withdrawn`）、`mutationNonce`（遞增整數）與 `selectedEpochs`；在 `attractions/{id}` 增加 `voteEpoch`（初始為 `1`，管理者恢復已刪除景點時強制 `+1`）。
   - **調整原因**：若僅靠 `selectedIds` 與 `voteCount` 比對，攻擊者可能用單一 `WriteBatch` 同時修改多個景點票數，或在景點被撤回又恢復後復活舊票。加入單一目標欄位 `lastMutatedAttractionId` 與 `mutationNonce` 後，Firestore Rules 的 `getAfter()` 可於伺服器端證明「同一筆交易只允許變動那唯一一個景點 ±1 票」，徹底堵死批次灌票與刪除重建漏洞。
2. **獨立圖片集合採用決定性文件 ID（`${attractionId}__slot0` 與 `__slot1`）**
   - **調整內容**：不使用隨機亂數 ID，改由安全規則強制文件 ID 只能為 `${attractionId}__slot0` 或 `__slot1`，並在 `firestore.indexes.json` 將 `dataUrl` 豁免單一欄位索引。
   - **調整原因**：Firestore Security Rules 無法用 `count()` 查詢集合數量；採用決定性 Slot ID 即可在零 Cloud Functions 下**數學保證每個推薦景點最多 2 張使用者上傳圖片**，防止惡意寫入大量孤立圖片文件，且透過 `existsAfter()` 確認目標景點屬於本人。
3. **新景點通知改採「伺服器時間戳比對（`users/{uid}.lastViewedNewAt` + `readAttractionNoticeIds`）」取代獨立 `notifications` 集合**
   - **調整內容**：不額外建立需要跨使用者寫入的 `notifications/{otherUid}` 文件；改由 `attractions` 的即時 `onSnapshot` 比對 `recommendedAt > user.lastViewedNewAt`。
   - **調整原因**：一般推薦者**不應擁有寫入其他參與者通知文件的權限**，且免費 Spark 方案無 Cloud Functions 可代寫通知。改採時間戳比對後：零跨帳號寫入風險、零額外 Firestore 讀取監聽、新景點即時彈出提醒且管理者可直接從 `users` 集合準確掌握「尚未檢視新景點的參與者」。

---

## 三、重要欄位規格摘要

### `users/{uid}`（不含管理者電子郵件等私人敏感資料）
- `uid` (string), `displayName` (string, 1..30), `authProvider` (`'anonymous' | 'google'`), `isDisabled` (bool)
- `isSelectionConfirmed` (bool), `selectionConfirmedAt` (Timestamp | null)
- `lastViewedNewAt` (Timestamp), `readAttractionNoticeIds` (string[], ≤ 100), `dismissedWithdrawalIds` (string[], ≤ 100)
- `createdAt`, `lastSeenAt`, `updatedAt` (均強制 `serverTimestamp()`)

### `attractions/{attractionId}`
- 沿用 V2.3 全部 29 欄位與查證來源欄位（`sourceUrls`, `dataAttribution`, `verifiedDate`）。
- 額外雲端一致性欄位：`voteCount` (int ≥ 0), `voteEpoch` (int ≥ 1), `deletedAt`, `deletedByUid`, `deletedByName`, `deletedVoteCount`, `restoredAt`, `restoredByUid`。
- 圖片欄位 `photos`（最多 5 筆）：初始 13 景點存靜態路徑 `./assets/images/...`；Wikimedia 存官方 HTTPS 縮圖網址；圖示封面存輕量 SVG；使用者上傳圖片**僅存 `imageDocId`**，安全規則禁止在 `attractions` 主文件直接塞入上傳 JPEG/PNG/WebP Base64。

---

## 四、Firebase Spark 免費額度估算（4 個家庭、約 10～15 位親友）

| 項目 | Spark 官方免費額度 | 15 位親友活躍期日／月預估 | 占免費額度比例 | 評估 |
| :--- | :--- | :--- | :--- | :--- |
| **Firestore 讀取** | 50,000 次／天 | 每人每日開啟 5 次 ×（設定 1 + 景點 ~25 + 本人資料 2 + 上傳圖延遲快取 ~3）≈ **~2,325 次／天** | **4.7%** | ✅ 極充裕 |
| **Firestore 寫入** | 20,000 次／天 | 每日修改投票約 40 次 × 3 文件 + 推薦 5 景點 ≈ **~150 次／天** | **0.75%** | ✅ 極充裕 |
| **Firestore 刪除** | 20,000 次／天 | 僅偶發更換上傳圖槽位（景點採軟刪除）≈ **< 10 次／天** | **< 0.1%** | ✅ 極充裕 |
| **Firestore 儲存空間** | 1 GiB | 文字文件 < 1 MB；假設 30 張上傳壓縮圖 × 150 KB ≈ **4.5 MB** | **0.45%** | ✅ 極充裕 |
| **網路傳出流量** | 10 GiB／月 | 每日全團讀文字＋小圖約 35 MB × 30 天 ≈ **~1.05 GiB／月**（初始 25 張圖走 GitHub Pages、Wikimedia 走官方 CDN，不扣 Firestore 流量） | **~10.5%** | ✅ 充裕安全 |
