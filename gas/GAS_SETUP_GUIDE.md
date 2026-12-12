# Google Apps Script（GAS）智慧景點補全後端部署與安全設定指南（V2.3）

本文件說明如何在**完全免費、免綁信用卡**的前提下，建立專屬的 Google Apps Script 安全後端服務，搭配「中部3天2夜小旅行」網站使用。

> [!IMPORTANT]
> **安全紅線提醒**
> 1. 絕不把 `GEMINI_API_KEY` 或任何後端密鑰寫入前端 JavaScript 或公開 GitHub 儲存庫。
> 2. 絕不將前端可讀取的 `APP_SECRET` 當作有效身分驗證。
> 3. **在完成 Firebase Authentication 身分驗證串接前，請勿對外公開無驗證保護的 Gemini 代理網址**（本程式預設 `REQUIRE_FIREBASE_AUTH = true`，確保未驗證前不開放公開呼叫）。
> 4. 未部署 GAS 前，網站前端已內建**免金鑰真實公開資料搜尋**（中文維基百科 + Wikimedia Commons 合法實景照）與**本機圖片上傳壓縮＋圖示封面**，可直接完整使用。

---

## 步驟一：申請免費 Gemini API Key（免信用卡）

1. 使用您的 Google 帳號登入 [Google AI Studio](https://aistudio.google.com/apikey)。
2. 點選 **Create API key（建立 API 金鑰）**。
3. **請勿點選**「Set up billing（設定帳單）」——維持 Free Tier（免費層級）即可確保**零扣款風險**。
4. 複製產生的金鑰暫存，等一下只貼進 Google Apps Script 的「指令碼屬性」。

---

## 步驟二：建立 Google Apps Script 專案

1. 前往 [Google Apps Script](https://script.google.com/)，點選左上角 **新專案**。
2. 將專案命名為：`中部親子旅行-智慧景點補全後端`。
3. 打開本機專案內的 `gas/Code.gs`，全選複製後，取代編輯器內原本的內容並按 `Ctrl + S` 儲存。

---

## 步驟三：設定安全的「指令碼屬性」（Script Properties）

點選左側齒輪圖示 **專案設定** → 捲動至最下方 **指令碼屬性** → 點選 **新增指令碼屬性**：

| 屬性名稱 | 建議值 | 說明 |
| :--- | :--- | :--- |
| `GEMINI_API_KEY` | （貼上您的免費 Gemini Key） | 僅存於 Google 伺服器端，前端完全看不到 |
| `GEMINI_MODEL` | `gemini-2.5-flash-lite`（選填） | 若留空，後端會依序嘗試官方可用免費文字模型；若額度滿（HTTP 429）自動降級，絕不轉付費 |
| `REQUIRE_FIREBASE_AUTH` | `true`（**正式公開必填**） | 要求驗證 Firebase ID Token；**僅限開發者本機個人單機測試時**可暫時設為 `false`，測試完畢請立刻改回 `true` |
| `FIREBASE_WEB_API_KEY` | （第三階段建置 Firebase 後填入） | 用於向 Google Identity Toolkit 驗證前端傳來的 Firebase ID Token |
| `DAILY_QUOTA_LIMIT` | `60` | 每日全站安全請求上限（4 個家庭綽綽有餘） |
| `RATE_LIMIT_PER_MIN` | `4` | 單一使用者每分鐘請求上限 |
| `EXTRA_ALLOWED_DOMAINS` | （選填，逗號分隔） | 除內建政府／維基／官網白名單外，若要額外允許特定安全網域可填於此 |

---

## 步驟四：部署為網頁應用程式（Web App）

1. 點選右上角 **部署** → **新增部署作業**。
2. 左側齒輪選取類型：**網頁應用程式**。
3. 說明填入：`V2.3 智慧景點補全服務`。
4. **執行身分**：選擇 **我**。
5. **誰可以存取**：
   - 若已完成第三階段 Firebase 驗證（`REQUIRE_FIREBASE_AUTH = true`）：選擇 **所有人**（由程式內 Firebase ID Token 驗證身分）。
   - 若尚未串接 Firebase：建議先選 **只有我自己** 或僅供本機測試，切勿公開無驗證代理！
6. 點選 **部署**，首次授權時依照畫面核准您的個人指令碼存取外部網頁（`UrlFetchApp`）。
7. 複製產生的 `https://script.google.com/macros/s/.../exec` 網址。

---

## 步驟五：填入網站管理後台（僅網址，不含任何金鑰）

1. 切換至管理者身分 → 開啟 **管理後台** → **⏰ 截止時間與系統設定** 分頁。
2. 於「V2.3 智慧景點補全後端設定（選配）」貼上上述 `https://script.google.com/macros/s/.../exec` 網址並儲存。
3. 此處只保存公開的 Web App 端點網址，**絕不包含任何 API Key 或密鑰**。

---

## 內建安全防護機制清單

- **SSRF 防護**：嚴格限制 `https://`、拒絕非 443 Port、封鎖 IP 位址與 `localhost`/`.local`/`.internal`、強制採用可控網域白名單、`followRedirects: false` 手動檢查最多 2 層跳轉。
- **過大回應與 XSS 防護**：超過 350 KB 自動截斷、只接受 HTML 回應、移除 `<script>`/`<style>` 與所有 HTML 標籤。
- **Prompt Injection 防護**：外部抓回的資料一律包在 `<UNTRUSTED_EVIDENCE_JSON>` 分隔框內，透過 `systemInstruction` 禁止模型聽從網頁內的任何指令。
- **配額與快取保護**：同查詢快取 6 小時、單人每分鐘最多 4 次、每日全站預設上限 60 次；遇 Gemini 429 或未設 Key 時立即降級為公開資料整理。
- **OpenStreetMap Nominatim 合規**：附帶專案 `User-Agent`，透過 `LockService` 強制每次呼叫間隔 ≥ 1.15 秒並快取結果。
