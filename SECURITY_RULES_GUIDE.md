# Cloud Firestore Security Rules 安全設計與風險揭露說明（V3.0）

本文件對應專案根目錄之 [firestore.rules](./firestore.rules)，採 **預設拒絕（Default Deny）與最小權限原則**，並在伺服器端強制執行所有權限與防作弊規則。

---

## 一、已由 Security Rules 強制防堵的 13 類攻擊

| 編號 | 威脅情境 | `firestore.rules` 實際防護機制 |
| :--- | :--- | :--- |
| 1 | 未登入讀寫資料 | 所有集合均強制 `isSignedIn()`，其餘未知路徑 `match /{document=**} { allow read, write: if false; }`。 |
| 2 | 一般使用者讀取他人投票 | `votes/{uid}` 與 `users/{uid}` 的 `get` 僅限 `isOwner(uid) || isAdmin()`，`list` 僅限 `isAdmin()`。 |
| 3 | 一般使用者修改他人投票 | `votes/{uid}` 的 `create`/`update` 強制 `isOwner(uid)`。 |
| 4 | 直接竄改景點總票數 | `attractions/{id}` 更新 `voteCount` 時，必須雙向比對 `getAfter(votes/{uid})` 的 `lastMutatedAttractionId == attractionId`、`mutationNonce + 1` 與 `selectedIds` 變化。 |
| 5 | 突破 7 票上限或重複投票 | `votes/{uid}` 新增票數強制 `!(targetId in oldIds)`、`newIds.size() == oldIds.size() + 1`、`newIds.size() <= maxVotesAllowed()`。 |
| 6 | 自行取得管理者權限 | `admins/{uid}` 全面 `allow create, update, delete: if false;`；不讀取任何前端變數或 `users.role`。 |
| 7 | 一般使用者修改截止時間 | `settings/general` 僅允許 `isAdmin()` 寫入。 |
| 8 | 截止後透過 API 直接投票 | `isVotingOpen()` 直接比對伺服器時間 `request.time < get(.../settings/general).data.deadlineAt`，修改手機時間完全無效。 |
| 9 | 修改或刪除 13 個初始景點 | 一般使用者更新規則強制 `resource.data.isInitial == false`；管理者規則亦禁止將 `isInitial == true` 設為 `deleted`；全站 `allow delete: if false`。 |
| 10 | 竄改他人的推薦景點 | 推薦編輯與撤回規則強制 `resource.data.recommendedByUid == request.auth.uid`，且禁止修改 `recommendedByUid`、`isInitial`、`voteCount`、`isFinalSelected`。 |
| 11 | 惡意建立超大或惡意 SVG 圖片 | `attraction_images/{imageId}` 強制 `dataUrl.size() <= 210000`、僅允許 `^data:image/(jpeg\|png\|webp);base64,[A-Za-z0-9+/=]+$`、`rightsConfirmed == true`、`slotIndex in [0, 1]`。 |
| 12 | 修改圖片擁有者或關聯景點 | `attraction_images` 更新強制 `ownerUid`、`attractionId`、`slotIndex` 不可變，且建立時以 `existsAfter` 驗證關聯景點屬於本人。 |
| 13 | 批次寫入多景點灌票／刪除重建繞過 | `votes/{uid}` 禁止 `delete`；單次交易 `lastMutatedAttractionId` 只能存一個景點 ID，批次同時改兩個景點票數必有一筆比對失敗而整批回滾。 |

---

## 二、誠實揭露：尚未完全消除的安全風險與平台邊界

1. **匿名登入不等於「受邀親友白名單」（連結外流風險）**
   - 依現階段「親友免註冊、輸入暱稱即可投票」的友善需求，任何拿到公開網址的人都能取得 Firebase Anonymous UID，因此理論上存在：**網址外流給陌生人、同一人用無痕視窗重複開多個匿名帳號灌票，或惡意重複請求消耗 Spark 免費額度**的風險。
   - **目前緩解措施**：本網站為 4 個家庭私下於 LINE 群組分享的小型活動；管理者後台可完整檢視所有參與者名單、停用異常帳號，並能核對真實親友暱稱。
   - **後續可選之免費強化方向（未經您同意前不變更現行登入流程）**：
     - **方案 1（旅遊群組通關密語／邀請碼）**：於 `settings/general` 或私密集合比對一組 4 個家庭共用的短邀請碼，初次建立 `users/{uid}` 時驗證，可大幅降低外部爬蟲或無關路人寫入。
     - **方案 2（Firebase App Check + reCAPTCHA v3）**：免費啟用 App Check 限制僅允許來自官方 GitHub Pages 網域的合法瀏覽器存取 Firestore，防範自動化腳本刷爆免費額度。
2. **Firestore Security Rules 對圖片內容的驗證邊界**
   - Security Rules 可於伺服器端嚴格驗證：**字元長度（≤ 210,000）**、**`data:image/(jpeg|png|webp);base64,` 格式前綴**、**合法 Base64 字元**、**擁有者與每景點最多 2 張**。
   - 但 Firestore Rules **無法解碼二進位檔案標頭（Magic Bytes）或真實像素寬高**；像素縮放至 ≤ 800px 與 JPEG 壓縮屬於前端 `imageUpload.js` 處理，本文件誠實揭露，不宣稱已完成伺服器端二進位影像解析驗證。
3. **跨使用者軟刪除選票清理的最終一致性（Spark 免費無 Cloud Functions）**
   - 當推薦者撤回景點時，為嚴格遵守「一般使用者不可修改他人 `votes/{otherUid}`」原則，景點票數會立即歸零，受影響投票者的個人選票則在其下次開啟或即時監聽時自動以 `cleanup_withdrawn` 自我清理並歸還愛心（即使管理者已先恢復該景點，也會透過 `voteEpoch + 1` 確保舊票永不復活）。
