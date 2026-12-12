# 中部3天2夜小旅行 — 親子冒險景點探索與投票網站（V3.0 Firebase Cloud Edition）

> **目前版本**：V3.0-A（Firebase Cloud Adapter、原子投票 Security Rules、獨立小圖架構與完整文件建置完成；待 Emulator 實跑與 V3.0-B 確認部署）  
> **版本備份**：`backups/v2.3-before-v30/`（另保留 V2.0～V2.2.2 歷次備份）。  
> **免費承諾**：全程維持 **Firebase Spark 免費方案** 與 **GitHub Pages 免費靜態託管**，不綁定信用卡、不升級 Blaze、不啟用 Firebase Storage 或付費 Cloud Functions。

---

## 一、快速啟動與三種隔離模式

1. 雙擊 `start-server.bat` 或執行 `node server.js` 啟動本機伺服器（`http://127.0.0.1:8081`）。
2. 三種模式明確區隔，正式雲端模式失敗時**絕不**偷偷切換至本機 Mock 模式：
   - **Firebase 雲端模式（預設）**：`http://127.0.0.1:8081/`
   - **本機 Emulator 測試模式**：`http://127.0.0.1:8081/?env=emulator`
   - **獨立本機 Mock 開發模式**：`http://127.0.0.1:8081/?env=mock`

---

## 二、V3.0 核心功能與架構文件導覽

- 保留既有 **13 個初始景點、25 張圖片、親子冒險風格、手機雙欄卡片、3 項底部導覽（探索景點 → 推薦景點 → 我的投票）** 與 **V2.3 智慧景點搜尋、4 層圖片補充、軟刪除及管理後台**。
- 詳細文件清單：
  - [FIREBASE_SETUP_GUIDE.md](./FIREBASE_SETUP_GUIDE.md)：不懂程式也能一步步完成的管理者授權、規則部署、13 景點匯入與免費額度監控教學
  - [FIRESTORE_SCHEMA.md](./FIRESTORE_SCHEMA.md)：Cloud Firestore 6 大集合設計、原子防作弊欄位調整說明與 Spark 免費流量試算
  - [SECURITY_RULES_GUIDE.md](./SECURITY_RULES_GUIDE.md)：`firestore.rules` 防護總表與匿名登入／圖片驗證邊界之誠實揭露
  - [FIREBASE_TEST_REPORT.md](./FIREBASE_TEST_REPORT.md)：36 項自動化單元測試與 Firestore Rules Emulator 安全測試狀態
  - [DEPLOYMENT_CHECKLIST.md](./DEPLOYMENT_CHECKLIST.md)：V3.0-A 至 V3.0-D 分階段上線檢查清單
  - [gas/GAS_SETUP_GUIDE.md](./gas/GAS_SETUP_GUIDE.md)：選配 Google Apps Script（含 Firebase ID Token 完整驗證）部署教學

---

## 三、測試指令

```powershell
# 1. 執行 36 項功能與 V2.3/V3.0 單元驗證測試
node tests/phase1-verification.mjs

# 2. 執行 Firestore Security Rules Emulator 安全測試（需先安裝 Java JDK 21+ 與 npm install）
npm run test:rules
```
