/**
 * 第三階段預留介面範本：Firebase Anonymous Auth + Google Admin Auth + Cloud Firestore Adapter
 *
 * 本檔案於第一／二階段尚未啟用，不連線至任何外部 Firebase 服務，亦不包含任何金鑰或憑證。
 *
 * 【V2.2.2 安全雲端架構與軟刪除一致性規劃（免費 Spark 方案可行設計）】
 * 1. 雙軌身分驗證：
 *    - 一般參與者：Firebase Anonymous Authentication（以匿名 UID 作為資料庫識別鍵）。
 *    - 管理者：Firebase Google Authentication（於 Firestore 安全規則比對指定管理者 UID / Email）。
 * 2. 個人選票隱私隔離 + 即時公開票數：
 *    - `votes/{uid}`：僅限本人（`request.auth.uid == uid`）與管理者讀寫；一般參與者完全無法讀取他人選票。
 *    - `attractions/{id}`：儲存公開景點資訊與 `voteCount`；投票時透過 Firestore Transaction
 *      同步更新 `votes/{uid}` 與 `attractions/{id}.voteCount`（±1），並由安全規則跨文件驗證。
 * 3. V2.2.2 推薦景點軟刪除（Soft Delete）之 Firestore Security Rules 規劃：
 *    - `allow delete: if false;`（全面禁止客戶端永久刪除景點文件，確保保留原始紀錄與唯一 ID）。
 *    - 13 個初始景點（`resource.data.isInitial == true`）：僅管理者可切換 `status: 'active' | 'disabled'`，
 *      禁止寫入 `status: 'deleted'`。
 *    - 使用者推薦景點軟刪除（`resource.data.isInitial == false && request.resource.data.status == 'deleted'`）：
 *      (a) 一般使用者：`request.auth.uid == resource.data.recommendedByUid`（嚴禁比對 displayName）
 *          且 `request.time < get(.../settings/voting).data.deadline && !manualClosed`
 *          且 `request.resource.data.deletedByUid == request.auth.uid`。
 *      (b) 管理者：`isAdmin()`（不受截止時間限制），亦可將 `status` 由 `'deleted'` 恢復為 `'active'`。
 * 4. 跨使用者選票連動清理的安全架構（不違反私人選票隔離原則）：
 *    - 一般使用者**絕對不可**直接寫入其他人的 `votes/{otherUid}`！
 *    - 免費 Spark 方案可行作法（Lazy Reconciliation + Read-time Filtering）：
 *      (a) 當景點被軟刪除（`status == 'deleted'`）時，公開列表與排行榜自動過濾不顯示該景點；
 *      (b) 受影響的投票者下次開啟網站載入個人 `votes/{myUid}` 時，前端檢查其 `selectedIds` 是否包含
 *          `status == 'deleted'` 的景點，若包含則由**本人權限**自動移除該 ID、取消 `isSelectionConfirmed`
 *          並顯示「該景點已被撤回，已歸還愛心」站內通知！
 *      (c) 管理者端於統計與交叉表計算時亦只計入 `status == 'active'` 之景點，保持數據 100% 一致；
 *          若未來升級含 Cloud Functions 之方案，亦可於 `onDocumentUpdated('attractions/{id}')` 觸發
 *          伺服器端即時批次清理 `votes/*` 並寫入 `notifications/{uid}`。
 */

export class FirebaseAdapterStub {
  constructor() {
    throw new Error('Firebase 資料層將於第三階段實作，目前請使用本機模擬模式（DATA_PROVIDER = "mock"）。');
  }
}
