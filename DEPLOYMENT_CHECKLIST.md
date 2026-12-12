# V3.0 分階段上線檢查清單（Deployment Checklist）

本清單嚴格區分四個執行階段，確保每一步都在**零費用、不綁信用卡、安全規則經驗證**的前提下推進。

---

## 階段 V3.0-A：本機開發、安全規則與 Emulator 驗證（目前階段）
- [x] 建立完整備份 `backups/v2.3-before-v30/`
- [x] 建立 `firebase.json`、`.firebaserc`、`firestore.rules`、`firestore.indexes.json`
- [x] 建立官方 Modular Web SDK `13.5.0` 設定檔 `js/firebaseConfig.js`（無任何機密金鑰）
- [x] 實作 `js/services/firebaseAdapter.js`（匿名登入、Google 管理者登入、Transaction 原子投票、獨立小圖延遲載入、監聽器生命週期管理、不靜默降級 Mock）
- [x] 整合前端非同步寫入、連線狀態條、LINE 內建瀏覽器提示與 GAS Firebase ID Token 真正驗證
- [x] 既有 36 項自動化測試全數通過（36 / 36）
- [x] 撰寫完整 20 大組 Firestore Security Rules Emulator 測試腳本（含紅隊防作弊案例）
- [x] 已於授權下安裝官方 Eclipse Temurin JDK 21 + 本機開發測試依賴，並實跑 `npm run test:rules` 取得 **20 / 20 全數通過**
- [x] 實跑 Emulator 多人即時同步／跨使用者讀圖／斷網失敗測試（**7 / 7 全數通過**）與實機瀏覽器（1280×800 與 390×844）驗收（**0 Console 錯誤、0 水平溢出**）
- [x] 嚴格遵守停止點：**尚未部署正式規則、尚未匯入正式資料、尚未推送 GitHub**

---

## 階段 V3.0-B：正式規則部署、管理者授權與 13 景點初始化（待您確認後執行）
- [ ] 於 Firebase 控制台發布經 Emulator 驗證通過之 `firestore.rules`
- [ ] 於 Firebase 控制台設定 `attraction_images.dataUrl` 單一欄位索引豁免（或部署 `firestore.indexes.json`）
- [ ] 專案擁有者於 Chrome / Safari 以指定 Google 帳號登入網站取得真實 UID
- [ ] 專案擁有者於 Firebase 控制台手動建立 `admins/{uid}`（`enabled: true`）
- [ ] 管理者登入「管理後台 → 截止時間設定」，核對 13 景點預覽清單後點擊「確認安全匯入」
- [ ] 確認 13 景點初始票數全為 0、25 張靜態圖片顯示正常、資料庫內無任何 Mock 測試資料

---

## 階段 V3.0-C：真實 Firebase 雲端多人同步與權限測試
- [ ] 雙獨立瀏覽器（桌機 1280×800 + 手機 390×844）模擬兩位真實匿名參與者（A 與 B）
- [ ] 驗證 A 投票後 B 即時看到票數更新、A 推薦景點後 B 即時收到 NEW 提醒
- [ ] 驗證 B 無法修改 A 的投票或推薦景點、一般使用者無法進入管理後台
- [ ] 驗證授權管理者可看所有參與者個別投票明細、交叉表與 CSV 匯出
- [ ] 驗證手機上傳壓縮圖片（存入 `attraction_images`）後其他裝置可正常載入顯示
- [ ] 驗證重新整理後匿名身分與投票紀錄完整保留、手機版零水平溢出、Console 錯誤為 0
- [ ] 測試完畢後清理測試匿名資料，恢復乾淨正式狀態

---

## 階段 V3.0-D：GitHub Pages 正式部署與上線前最終確認
- [ ] 檢查儲存庫絕無 Service Account Key、OAuth Secret、Gemini API Key、`node_modules/` 或敏感測試紀錄
- [ ] 設定 `.gitignore` 排除 `node_modules/`、`backups/` 等非部署檔案
- [ ] 推送至 GitHub 並啟用 GitHub Pages（確認所有 `./assets/...` 與 ES Module 相對路徑相容子目錄）
- [ ] 於 Firebase Console → Authentication → 授權網域新增 `<username>.github.io`
- [ ] （選配）若啟用 GAS 智慧補全後端，確認 GAS 指令碼屬性已設 `REQUIRE_FIREBASE_AUTH=true`、`FIREBASE_WEB_API_KEY`、`FIREBASE_PROJECT_ID=family-trip-voting`
- [ ] 確認 Firebase 專案仍維持 **Spark 免費方案**（無綁卡、無 Blaze）並將網址分享至 4 個家庭 LINE 群組
