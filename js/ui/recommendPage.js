/**
 * V2.3 智慧景點推薦與圖文自動補全頁面
 *
 * 功能特色：
 * 1. 保留單一主要輸入框，提供「自動搜尋及產生介紹」按鈕與即時處理進度提示。
 * 2. 真實串接公開資料（中文維基百科 + Wikimedia Commons 合法照；若管理者有設定 GAS 安全後端則升級支援 OSM 地址、白名單網頁擷取與 Gemini 免費文字整理）。
 * 3. 若搜尋到多個可能景點，提供候選景點點選清單，避免同名或跨縣市錯配。
 * 4. 圖片 4 層優先順序：Wikimedia 合法實景照 → 使用者上傳實景照 → 使用者上傳 AI 示意圖（含標籤與警語）→ 類型原創圖示封面（不冒充實景或 AI 圖）。
 * 5. 上傳圖片支援手機相簿、自動壓縮、預覽、更換、移除，且強制勾選確認圖片使用權。
 * 6. 預覽卡全部自動補全欄位皆可手動修改；搜尋失敗仍可手動補充及上架。
 * 7. 完整保留「我的推薦紀錄」、編輯、撤回軟刪除與二次確認功能。
 */

import { CONFIG } from '../config.js';
import { dataService } from '../services/dataService.js';
import {
  analyzeRecommendationInput,
  buildOfflineFallbackPreview,
  getConfiguredGasEndpoint
} from '../services/enrichmentService.js';
import { resolvePhotoType } from '../data/initialAttractions.js';
import { buildIconCoverPhotos } from '../utils/placeholder.js';
import {
  compressImageFile,
  buildUploadedPhotoRecord,
  formatBytes,
  AI_ILLUSTRATION_DISCLAIMER
} from '../utils/imageUpload.js';
import { escapeHtml } from '../utils/sanitize.js';
import { formatTaipeiDateTime } from '../utils/time.js';
import {
  openAttractionDetailModal,
  openEditAttractionModal,
  openModal,
  closeModal,
  showToast
} from './components.js';

const TRASH_ICON_SVG = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>`;

let currentPreview = null; // Enrichment result object
let lastPublished = null;  // { uid, id, name, notifiedCount }
let rawInputDraft = '';
let isSearching = false;
let searchProgress = { step: '', label: '' };

// 圖片上傳區塊暫存狀態（每個推薦景點最多支援 2 張使用者上傳壓縮圖片）
let uploadUiState = {
  imageType: 'real', // 'real' | 'ai'
  rightsConfirmed: false,
  uploadedPhotos: [], // 最多 CONFIG.MAX_UPLOADED_IMAGES_PER_ATTRACTION (2) 張
  compressionSummary: '',
  selectedRealPhotoIdx: 0
};

function resetUploadUiState() {
  uploadUiState = {
    imageType: 'real',
    rightsConfirmed: false,
    uploadedPhotos: [],
    compressionSummary: '',
    selectedRealPhotoIdx: 0
  };
}

function getEffectivePreviewPhotos(preview) {
  if (!preview) return [];
  if (uploadUiState.uploadedPhotos.length > 0) {
    // 使用者自行上傳的圖片置於前方（最多 2 張），同時保留 Wikimedia 合法照於後方相簿
    const extras = (preview.availableRealPhotos || []).slice(0, 5 - uploadUiState.uploadedPhotos.length);
    return [...uploadUiState.uploadedPhotos, ...extras];
  }
  const realList = preview.availableRealPhotos || [];
  if (realList.length > 0) {
    const idx = Math.min(uploadUiState.selectedRealPhotoIdx, realList.length - 1);
    const chosen = realList[idx];
    const rest = realList.filter((_, i) => i !== idx);
    return [chosen, ...rest];
  }
  return buildIconCoverPhotos({
    name: preview.draft.name,
    county: preview.draft.county,
    category: preview.draft.category
  });
}

function renderSelectOptions(options, selected) {
  return options
    .map((opt) => `<option value="${escapeHtml(opt)}" ${opt === selected ? 'selected' : ''}>${escapeHtml(opt)}</option>`)
    .join('');
}

function renderPhotoTypePill(photo) {
  const pType = resolvePhotoType(photo);
  if (pType === 'real') {
    return `<span class="badge badge-green">📷 合法授權實景照</span>`;
  }
  if (pType === 'ai') {
    return `<span class="badge badge-yellow">🎨 AI 示意圖（非實景）</span>`;
  }
  return `<span class="badge badge-blue">🧭 類型圖示封面（非實景）</span>`;
}

function renderProgressSteps(step) {
  const steps = [
    { key: 'parsing', label: '1. 解析輸入' },
    { key: 'searching', label: '2. 搜尋公開資料' },
    { key: 'disambiguating', label: '3. 比對景點縣市' },
    { key: 'synthesizing', label: '4. 整理介紹' },
    { key: 'fetching_photos', label: '5. 尋找合法實景照' }
  ];
  const order = steps.map((s) => s.key);
  const currentIdx = Math.max(0, order.indexOf(step));
  return `
    <div class="enrichment-progress-box" role="status" aria-live="polite">
      <div class="enrichment-progress-title">⏳ ${escapeHtml(searchProgress.label || '正在自動搜尋並整理景點資訊…')}</div>
      <div class="enrichment-step-pills">
        ${steps.map((s, idx) => `
          <span class="enrichment-step-pill ${idx < currentIdx ? 'done' : idx === currentIdx ? 'active' : ''}">
            ${idx < currentIdx ? '✓ ' : ''}${escapeHtml(s.label)}
          </span>
        `).join('')}
      </div>
    </div>
  `;
}

export function renderRecommendPage(container, app) {
  const user = dataService.getCurrentUser();
  const votingStatus = dataService.getVotingStatus();
  const canRecommend = Boolean(user && !user.isDisabled && votingStatus.isOpen);
  const gasConfigured = Boolean(getConfiguredGasEndpoint());

  const myRecommended = dataService.getPublicAttractions()
    .filter((a) => !a.isInitial && a.recommendedByUid === user?.uid)
    .sort((a, b) => new Date(b.recommendedAt).getTime() - new Date(a.recommendedAt).getTime());

  const previewPhotos = currentPreview ? getEffectivePreviewPhotos(currentPreview) : [];
  const activeCover = previewPhotos[0] || null;
  const activeCoverType = resolvePhotoType(activeCover);

  container.innerHTML = `
    <div class="section-stack">
      <div>
        <h1 style="margin:0 0 3px;font-size:1.38rem;color:var(--color-blue-dark);">✨ 推薦好玩的景點</h1>
        <p class="text-small text-muted" style="margin:0;">
          輸入景點名稱或貼上網址，系統會自動搜尋公開資料與合法照片幫你整理介紹！推薦完<strong>立即上架</strong>、<strong>不扣 7 顆愛心</strong>，也不會自動投票。
        </p>
      </div>

      ${!votingStatus.isOpen ? `
        <div class="alert alert-danger">
          <div><strong>${escapeHtml(votingStatus.label)}：</strong>目前暫時停止新增推薦景點，待管理者重新開放後即可繼續推薦。</div>
        </div>
      ` : ''}

      ${lastPublished && lastPublished.uid === user?.uid ? `
        <div class="alert alert-success">
          <div style="width:100%;">
            <strong>🎉 上架成功！「${escapeHtml(lastPublished.name)}」已加入冒險地圖！</strong>
            <div class="text-small" style="margin:4px 0 10px;">
              未占用您的 7 票額度，也未自動投票。已發送新景點提醒給 ${lastPublished.notifiedCount} 位已投票的夥伴。
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:8px;">
              <button type="button" class="btn btn-sm btn-primary" id="rec-view-new-btn">查看新景點</button>
              <button type="button" class="btn btn-sm btn-red" id="rec-vote-new-btn" ${!canRecommend ? 'disabled' : ''}>♥ 順便投它一票</button>
              <button type="button" class="btn btn-sm btn-outline" id="rec-dismiss-success-btn">關閉提示</button>
            </div>
          </div>
        </div>
      ` : ''}

      <!-- 單一主要輸入框 -->
      <section class="recommend-hero-box">
        <div class="field">
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px;">
            <label for="rec-single-input">想推薦哪裡？直接輸入景點名稱或貼上網址！</label>
            <span class="badge ${gasConfigured ? 'badge-green' : 'badge-cream'}">
              ${gasConfigured ? '⚡ 已連線 GAS + Gemini 免費整理' : '🌐 免費公開資料搜尋模式（免金鑰）'}
            </span>
          </div>
          <textarea
            id="rec-single-input"
            class="textarea"
            maxlength="1200"
            placeholder="例如：&#10;• 高美濕地&#10;• 彰化扇形車庫，帶小朋友看火車頭轉盤超有趣&#10;• 或直接貼上官方網站 / 網友遊記 / Google Maps 網址！"
            ${!canRecommend || isSearching ? 'disabled' : ''}
          >${escapeHtml(rawInputDraft)}</textarea>
          <span class="hint">
            支援：景點名稱、關鍵字、文字描述、官方網站、部落格遊記或 Google Maps 網址（任一項即可）。未查證到的資訊會誠實標示為「待查證」，絕不虛構。
          </span>
          <div id="rec-dup-warning"></div>
        </div>

        <div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:14px;">
          <button type="button" class="btn btn-yellow" id="rec-analyze-btn" ${!canRecommend || isSearching ? 'disabled' : ''}>
            ${isSearching ? '⏳ 正在搜尋與整理中…' : '🔍 自動搜尋及產生介紹'}
          </button>
          <button type="button" class="btn btn-outline" id="rec-manual-preview-btn" ${!canRecommend || isSearching ? 'disabled' : ''}>
            ✏️ 略過搜尋直接手動填寫
          </button>
        </div>

        ${isSearching ? renderProgressSteps(searchProgress.step) : ''}
      </section>

      <!-- V2.3 智慧補全預覽與完整編修卡片 -->
      ${currentPreview ? `
        <section class="preview-card" id="rec-preview-card" aria-label="推薦景點預覽與編修">
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;">
            <h2 style="margin:0;font-size:1.12rem;color:var(--color-blue-dark);">📋 景點預覽卡（所有欄位皆可修改）</h2>
            <span class="badge ${currentPreview.mode === 'offline_manual_fallback' ? 'badge-cream' : 'badge-green'}">
              ${escapeHtml(currentPreview.modeBadge)}
            </span>
          </div>

          <div class="alert alert-info" style="margin-bottom:12px;">
            <div class="text-small">${escapeHtml(currentPreview.modeNotice)}</div>
          </div>

          <!-- 多候選景點選擇（避免同名景點或跨縣市誤判） -->
          ${Array.isArray(currentPreview.candidates) && currentPreview.candidates.length > 1 ? `
            <div class="candidate-picker-box">
              <div class="text-small" style="font-weight:800;color:var(--color-blue-dark);margin-bottom:6px;">
                🎯 找到多個可能景點，若不是您想找的地點，請點選正確項目重新帶入：
              </div>
              <div class="candidate-list">
                ${currentPreview.candidates.slice(0, 5).map((c) => {
                  const isSelected = c.title === currentPreview.draft.name;
                  return `
                    <button
                      type="button"
                      class="candidate-chip ${isSelected ? 'active' : ''}"
                      data-pick-candidate="${escapeHtml(c.title)}"
                      data-pick-county="${escapeHtml(c.county || '')}"
                    >
                      <strong>${escapeHtml(c.title)}</strong>
                      ${c.county ? `<span class="badge badge-blue" style="font-size:0.7rem;">${escapeHtml(c.county)}</span>` : ''}
                      ${c.summary ? `<span class="candidate-snippet">${escapeHtml(c.summary.slice(0, 42))}…</span>` : ''}
                    </button>
                  `;
                }).join('')}
              </div>
            </div>
          ` : ''}

          ${currentPreview.recognizedFields.length > 0 ? `
            <div class="text-small" style="margin-bottom:12px;">
              <strong>已自動帶入：</strong>${currentPreview.recognizedFields.map((f) => `<span class="badge badge-green" style="margin:2px;">${escapeHtml(f)}</span>`).join('')}
            </div>
          ` : ''}

          <!-- 封面圖片預覽與 4 層圖片管理區 -->
          <div class="preview-photo-panel">
            <div class="preview-photo-stage">
              <img id="pv-cover-img" src="${escapeHtml(activeCover?.url || '')}" alt="${escapeHtml(currentPreview.draft.name)} 封面預覽" />
              <div class="preview-photo-top-badge">${renderPhotoTypePill(activeCover)}</div>
              ${activeCoverType === 'ai' ? `<span class="ai-image-badge">AI 示意圖</span>` : ''}
            </div>

            ${activeCoverType === 'ai' ? `
              <div class="ai-disclaimer-box" style="margin-top:8px;">${AI_ILLUSTRATION_DISCLAIMER}</div>
            ` : ''}

            ${activeCoverType === 'icon_cover' ? `
              <div class="text-small text-muted" style="margin-top:6px;">
                ℹ️ 目前查無合法公開實景照，系統已依景點類型自動產生專屬<strong>圖示式封面</strong>（非實景照片，亦非 AI 實景示意圖）。您也可以直接從手機上傳實景照或 AI 示意圖！
              </div>
            ` : `
              <div class="text-small text-muted" style="margin-top:6px;">
                <strong>圖片來源：</strong>${escapeHtml(activeCover?.source || '')}
                ${activeCover?.author ? ` ｜ 作者：${escapeHtml(activeCover.author)}` : ''}
                ${activeCover?.license ? ` ｜ 授權：${escapeHtml(activeCover.license)}` : ''}
                ${activeCover?.sourcePage ? ` ｜ <a href="${escapeHtml(activeCover.sourcePage)}" target="_blank" rel="noopener noreferrer">授權頁 ↗</a>` : ''}
              </div>
            `}

            <!-- 若 Wikimedia 找到多張合法實景照，允許點選切換封面 -->
            ${uploadUiState.uploadedPhotos.length === 0 && (currentPreview.availableRealPhotos?.length || 0) > 1 ? `
              <div style="margin-top:8px;">
                <div class="text-small" style="font-weight:700;margin-bottom:4px;">點選切換合法實景封面（共 ${currentPreview.availableRealPhotos.length} 張）：</div>
                <div class="photo-thumbs">
                  ${currentPreview.availableRealPhotos.map((p, idx) => `
                    <button type="button" class="photo-thumb-btn ${idx === uploadUiState.selectedRealPhotoIdx ? 'active' : ''}" data-pick-photo-idx="${idx}" aria-label="選擇第 ${idx + 1} 張實景照">
                      <img src="${escapeHtml(p.url)}" alt="實景候選照 ${idx + 1}" />
                    </button>
                  `).join('')}
                </div>
              </div>
            ` : ''}

            <!-- 使用者自行上傳實景照片或 AI 示意圖（最多 2 張，支援手機相簿＋自動壓縮） -->
            <div class="upload-box">
              <div style="font-weight:800;font-size:0.9rem;color:var(--color-blue-dark);margin-bottom:6px;">
                📤 上傳自己的實景照片或 AI 示意圖（選填，每景點最多 ${CONFIG.MAX_UPLOADED_IMAGES_PER_ATTRACTION} 張，支援手機相簿自動壓縮）
              </div>

              <div style="display:flex;flex-wrap:wrap;gap:12px;margin-bottom:8px;">
                <label class="upload-radio">
                  <input type="radio" name="pv-upload-type" value="real" ${uploadUiState.imageType === 'real' ? 'checked' : ''} />
                  <span>📷 實景照片（自拍或具授權）</span>
                </label>
                <label class="upload-radio">
                  <input type="radio" name="pv-upload-type" value="ai" ${uploadUiState.imageType === 'ai' ? 'checked' : ''} />
                  <span>🎨 AI 示意圖（自動加註「AI 示意圖」標籤與警語）</span>
                </label>
              </div>

              <label class="upload-rights-check">
                <input type="checkbox" id="pv-rights-confirm" ${uploadUiState.rightsConfirmed ? 'checked' : ''} />
                <span>我確認擁有此圖片的使用權（如自拍照片、合法授權或個人生成之 AI 示意圖），未擅自轉載他人未授權網誌圖片。</span>
              </label>

              ${uploadUiState.uploadedPhotos.length > 0 ? `
                <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:8px;">
                  ${uploadUiState.uploadedPhotos.map((up, idx) => `
                    <div style="display:flex;align-items:center;gap:6px;padding:4px 8px;border:1px solid var(--color-border);border-radius:10px;background:var(--color-cream);">
                      <img src="${escapeHtml(up.url)}" alt="已上傳圖片 ${idx + 1}" style="width:42px;height:30px;object-fit:cover;border-radius:6px;" />
                      <span class="text-small">${idx === 0 ? '封面' : '圖 2'}（${up.imageType === 'ai' ? 'AI' : '實景'}）</span>
                      <button type="button" class="btn btn-sm btn-danger-outline" data-remove-upload-idx="${idx}" style="padding:2px 7px;min-height:24px;">移除</button>
                    </div>
                  `).join('')}
                </div>
              ` : ''}

              <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:8px;">
                <label class="btn btn-sm btn-soft" for="pv-image-file-input" style="cursor:pointer;">
                  ${uploadUiState.uploadedPhotos.length === 0
                    ? '📱 從相簿 / 電腦選擇圖片'
                    : uploadUiState.uploadedPhotos.length < CONFIG.MAX_UPLOADED_IMAGES_PER_ATTRACTION
                      ? `➕ 再新增第 ${uploadUiState.uploadedPhotos.length + 1} 張圖片`
                      : '🔄 更換第 2 張圖片'}
                </label>
                <input
                  type="file"
                  id="pv-image-file-input"
                  accept="image/jpeg,image/png,image/webp"
                  style="display:none;"
                />
                ${uploadUiState.uploadedPhotos.length > 0 ? `
                  <button type="button" class="btn btn-sm btn-danger-outline" id="pv-remove-upload-btn">清除全部上傳圖</button>
                ` : ''}
                ${uploadUiState.compressionSummary ? `
                  <span class="text-small text-muted">${escapeHtml(uploadUiState.compressionSummary)}</span>
                ` : ''}
              </div>
            </div>
          </div>

          <!-- 完整可編輯表單（沿用既有完整景點欄位） -->
          <form id="rec-confirm-form" class="form-grid" style="margin-top:14px;">
            <div class="form-grid-2">
              <div class="field">
                <label for="pv-name">景點名稱 <span class="required">*</span></label>
                <input id="pv-name" type="text" class="input" maxlength="80" required value="${escapeHtml(currentPreview.draft.name)}" />
              </div>
              <div class="field">
                <label for="pv-county">所在縣市 <span class="required">*</span></label>
                <select id="pv-county" class="select">${renderSelectOptions(CONFIG.COUNTIES, currentPreview.draft.county)}</select>
              </div>
              <div class="field">
                <label for="pv-district">行政區</label>
                <input id="pv-district" type="text" class="input" maxlength="30" value="${escapeHtml(currentPreview.draft.district)}" />
              </div>
              <div class="field">
                <label for="pv-address">地址</label>
                <input id="pv-address" type="text" class="input" maxlength="180" value="${escapeHtml(currentPreview.draft.address)}" />
              </div>
              <div class="field">
                <label for="pv-category">景點類型</label>
                <select id="pv-category" class="select">${renderSelectOptions(CONFIG.CATEGORIES, currentPreview.draft.category)}</select>
              </div>
              <div class="field">
                <label for="pv-io">室內或戶外</label>
                <select id="pv-io" class="select">${renderSelectOptions(CONFIG.INDOOR_OUTDOOR_OPTIONS, currentPreview.draft.indoorOutdoor)}</select>
              </div>
              <div class="field">
                <label for="pv-ticket">門票價格</label>
                <input id="pv-ticket" type="text" class="input" maxlength="120" value="${escapeHtml(currentPreview.draft.ticketPrice)}" />
              </div>
              <div class="field">
                <label for="pv-hours">營業時間</label>
                <input id="pv-hours" type="text" class="input" maxlength="120" value="${escapeHtml(currentPreview.draft.openingHours)}" />
              </div>
            </div>

            <div class="field">
              <label for="pv-highlights">景點簡介與親子特色</label>
              <textarea id="pv-highlights" class="textarea" style="min-height:78px;" maxlength="450">${escapeHtml(currentPreview.draft.highlights)}</textarea>
            </div>

            <div class="field">
              <label for="pv-facilities">主要遊玩設施</label>
              <input id="pv-facilities" type="text" class="input" maxlength="250" value="${escapeHtml(currentPreview.draft.mainFacilities)}" />
            </div>

            <div class="form-grid-2">
              <div class="field">
                <label for="pv-official">官方網站連結</label>
                <input id="pv-official" type="url" class="input" placeholder="https://..." value="${escapeHtml(currentPreview.draft.officialUrl)}" />
              </div>
              <div class="field">
                <label for="pv-maps">Google Maps 連結</label>
                <input id="pv-maps" type="url" class="input" placeholder="https://www.google.com/maps/..." value="${escapeHtml(currentPreview.draft.googleMapsUrl)}" />
              </div>
              <div class="field" style="grid-column:1/-1;">
                <label for="pv-blog">網友遊記連結</label>
                <input id="pv-blog" type="url" class="input" placeholder="https://..." value="${escapeHtml(currentPreview.draft.blogUrl)}" />
              </div>
            </div>

            <!-- 折疊式詳細親子評估欄位（讓手機版畫面乾淨，點開即可全部修改） -->
            <details class="dev-panel">
              <summary>📝 展開編輯更多親子欄位（各年齡層、推車、雨天、停車、餐飲、推薦理由）</summary>
              <div class="form-grid-2" style="margin-top:10px;">
                <div class="field"><label for="pv-s25">2 至 5 歲適合程度</label><select id="pv-s25" class="select">${renderSelectOptions(CONFIG.RATING_LEVELS, currentPreview.draft.suitability2to5)}</select></div>
                <div class="field"><label for="pv-s68">6 至 8 歲適合程度</label><select id="pv-s68" class="select">${renderSelectOptions(CONFIG.RATING_LEVELS, currentPreview.draft.suitability6to8)}</select></div>
                <div class="field"><label for="pv-s912">9 至 12 歲適合程度</label><select id="pv-s912" class="select">${renderSelectOptions(CONFIG.RATING_LEVELS, currentPreview.draft.suitability9to12)}</select></div>
                <div class="field"><label for="pv-stroller">嬰兒車友善程度</label><select id="pv-stroller" class="select">${renderSelectOptions(CONFIG.RATING_LEVELS, currentPreview.draft.strollerFriendly)}</select></div>
                <div class="field"><label for="pv-rain">雨天適合程度</label><select id="pv-rain" class="select">${renderSelectOptions(CONFIG.RAINY_DAY_LEVELS, currentPreview.draft.rainyDayFriendly)}</select></div>
                <div class="field"><label for="pv-drive">開車便利性</label><select id="pv-drive" class="select">${renderSelectOptions(CONFIG.CONVENIENCE_LEVELS, currentPreview.draft.drivingConvenience)}</select></div>
                <div class="field"><label for="pv-park">停車便利性</label><select id="pv-park" class="select">${renderSelectOptions(CONFIG.CONVENIENCE_LEVELS, currentPreview.draft.parkingConvenience)}</select></div>
                <div class="field"><label for="pv-dine">用餐便利性</label><select id="pv-dine" class="select">${renderSelectOptions(CONFIG.CONVENIENCE_LEVELS, currentPreview.draft.diningConvenience)}</select></div>
                <div class="field"><label for="pv-duration">建議停留時間</label><input id="pv-duration" type="text" class="input" maxlength="60" value="${escapeHtml(currentPreview.draft.suggestedDuration)}" /></div>
                <div class="field"><label for="pv-parkinfo">停車場及停車費用</label><input id="pv-parkinfo" type="text" class="input" maxlength="150" value="${escapeHtml(currentPreview.draft.parkingInfo)}" /></div>
                <div class="field"><label for="pv-inpark">園區內餐飲資訊</label><input id="pv-inpark" type="text" class="input" maxlength="150" value="${escapeHtml(currentPreview.draft.inParkDining)}" /></div>
                <div class="field"><label for="pv-nearby">附近用餐資訊</label><input id="pv-nearby" type="text" class="input" maxlength="150" value="${escapeHtml(currentPreview.draft.nearbyDining)}" /></div>
              </div>
              <div class="field" style="margin-top:10px;">
                <label for="pv-reason">我的推薦理由</label>
                <textarea id="pv-reason" class="textarea" style="min-height:66px;" maxlength="400">${escapeHtml(currentPreview.draft.recommendReason)}</textarea>
              </div>
              <div class="field" style="margin-top:8px;">
                <label for="pv-notes">其他補充資訊</label>
                <textarea id="pv-notes" class="textarea" style="min-height:60px;" maxlength="600">${escapeHtml(currentPreview.draft.extraNotes || '')}</textarea>
              </div>
            </details>

            <div class="text-small text-muted">
              📅 資料查證日期：<strong>${escapeHtml(currentPreview.verifiedDate)}</strong>
              ${currentPreview.sourceNotes?.length ? `<br />📚 資料來源與授權：${escapeHtml(currentPreview.sourceNotes.join(' ｜ '))}` : ''}
            </div>

            <div style="display:flex;flex-wrap:wrap;gap:8px;">
              <button type="submit" id="pv-submit-btn" class="btn btn-green">✓ 確認立即上架</button>
              <button type="button" class="btn btn-outline" id="pv-cancel-btn">取消預覽</button>
            </div>
          </form>
        </section>
      ` : ''}

      <!-- 我的推薦紀錄（僅限本人 recommendedByUid，支援撤回軟刪除） -->
      <section class="card" id="my-recommendations-section">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px;margin-bottom:10px;">
          <h2 style="margin:0;font-size:1.08rem;color:var(--color-blue-dark);">📌 我的推薦紀錄（${myRecommended.length}）</h2>
          ${!votingStatus.isOpen && user?.role !== 'admin'
            ? `<span class="badge badge-cream">投票已截止，撤回請洽管理者</span>`
            : `<span class="text-small text-muted">僅本人可編輯或撤回自己推薦的景點</span>`}
        </div>
        ${myRecommended.length === 0 ? `
          <p class="text-small text-muted" style="margin:0;">目前還沒有推薦紀錄，歡迎分享任何想去的親子景點！</p>
        ` : `
          <div style="display:flex;flex-direction:column;gap:10px;">
            ${myRecommended.map((attr) => {
              const thumb = attr.photos?.[0]?.url || '';
              const canSelfDelete = Boolean(
                user && !user.isDisabled && (user.role === 'admin' || (attr.recommendedByUid === user.uid && votingStatus.isOpen))
              );
              return `
                <div class="my-vote-item" style="flex-wrap:wrap;">
                  <img
                    class="my-vote-thumb"
                    src="${escapeHtml(thumb)}"
                    alt="${escapeHtml(attr.name)}"
                    data-open-detail="${escapeHtml(attr.id)}"
                  />
                  <div style="flex:1 1 160px;min-width:0;cursor:pointer;" data-open-detail="${escapeHtml(attr.id)}">
                    <div style="font-weight:900;color:var(--color-blue-dark);font-size:0.96rem;">
                      ${escapeHtml(attr.name)}
                      <span class="badge badge-blue" style="margin-left:4px;">${escapeHtml(attr.county)}</span>
                    </div>
                    <div class="text-small text-muted" style="margin-top:2px;">
                      推薦日期：${escapeHtml(formatTaipeiDateTime(attr.recommendedAt))}・<strong style="color:var(--color-red-dark);">♥ ${attr.voteCount} 票</strong>
                    </div>
                  </div>
                  <div style="display:flex;flex-wrap:wrap;gap:6px;flex-shrink:0;">
                    <button type="button" class="btn btn-sm btn-outline" data-open-detail="${escapeHtml(attr.id)}">查看</button>
                    <button type="button" class="btn btn-sm btn-soft" data-edit-rec="${escapeHtml(attr.id)}" ${user?.isDisabled ? 'disabled' : ''}>編輯</button>
                    <button
                      type="button"
                      class="btn btn-sm btn-danger-outline"
                      data-delete-rec="${escapeHtml(attr.id)}"
                      ${!canSelfDelete ? 'disabled' : ''}
                      title="${!votingStatus.isOpen && user?.role !== 'admin' ? '投票截止後一般使用者無法自行撤回，請洽管理者處理' : '撤回並刪除此推薦景點'}"
                    >
                      ${TRASH_ICON_SVG} 刪除
                    </button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        `}
      </section>
    </div>
  `;

  const inputEl = container.querySelector('#rec-single-input');
  const dupBox = container.querySelector('#rec-dup-warning');

  const checkDuplicates = (text) => {
    const firstSegment = text.split(/[\r\n，,。]/)[0] || text;
    const matches = dataService.findPotentialDuplicates(firstSegment);
    if (!dupBox) return;
    if (matches.length === 0) {
      dupBox.innerHTML = '';
      return;
    }
    dupBox.innerHTML = `
      <div class="duplicate-warning">
        💡 溫馨提醒：冒險地圖裡已經有相似的景點（${matches.map((m) => `「${escapeHtml(m.name)}」`).join('、')}），若不同地點仍可直接上架喔！
      </div>
    `;
  };

  inputEl?.addEventListener('input', () => {
    rawInputDraft = inputEl.value;
    checkDuplicates(rawInputDraft);
  });
  if (rawInputDraft) checkDuplicates(rawInputDraft);

  const runLiveEnrichment = async (extraOptions = {}) => {
    const text = inputEl?.value || rawInputDraft || '';
    rawInputDraft = text;
    isSearching = true;
    searchProgress = { step: 'parsing', label: '正在解析輸入文字與網址…' };
    renderRecommendPage(container, app);

    try {
      const publicSettings = dataService.getPublicSettings();
      const cloudGas = publicSettings?.gasEndpoint || '';
      const firebaseIdToken = typeof dataService.getFirebaseIdToken === 'function'
        ? await dataService.getFirebaseIdToken()
        : '';

      const result = await analyzeRecommendationInput(text, {
        ...extraOptions,
        gasEndpoint: cloudGas || getConfiguredGasEndpoint(),
        firebaseIdToken,
        onProgress(progress) {
          searchProgress = progress;
          const progressTitle = container.querySelector('.enrichment-progress-title');
          if (progressTitle) {
            progressTitle.textContent = `⏳ ${progress.label}`;
          }
        }
      });
      currentPreview = result;
      resetUploadUiState();
      isSearching = false;
      renderRecommendPage(container, app);
      container.querySelector('#rec-preview-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      isSearching = false;
      try {
        // 若網路或未知異常，不卡住使用者，優雅降級為手動預覽卡
        if (text.trim()) {
          currentPreview = buildOfflineFallbackPreview(text, `自動搜尋發生錯誤（${err.message}），已切換為手動補充預覽卡。`);
          resetUploadUiState();
        }
      } catch {
        // 輸入為空時僅顯示提示
      }
      renderRecommendPage(container, app);
      showToast(err.message, 'warning');
    }
  };

  // 按鈕 1：真實自動搜尋及產生介紹
  container.querySelector('#rec-analyze-btn')?.addEventListener('click', () => {
    runLiveEnrichment();
  });

  // 按鈕 2：略過搜尋直接手動填寫
  container.querySelector('#rec-manual-preview-btn')?.addEventListener('click', () => {
    try {
      const text = inputEl?.value || '';
      rawInputDraft = text;
      currentPreview = buildOfflineFallbackPreview(text);
      resetUploadUiState();
      renderRecommendPage(container, app);
      container.querySelector('#rec-preview-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      showToast(err.message, 'warning');
    }
  });

  // 多候選景點切換
  container.querySelectorAll('[data-pick-candidate]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pickedTitle = btn.getAttribute('data-pick-candidate');
      const pickedCounty = btn.getAttribute('data-pick-county') || '';
      runLiveEnrichment({ selectedTitle: pickedTitle, preferredCounty: pickedCounty });
    });
  });

  // Wikimedia 多張合法照切換封面
  container.querySelectorAll('[data-pick-photo-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      uploadUiState.selectedRealPhotoIdx = Number(btn.getAttribute('data-pick-photo-idx')) || 0;
      renderRecommendPage(container, app);
    });
  });

  // 即時更新圖示封面預覽（當使用者修改名稱、縣市或類型，且目前使用圖示封面時）
  const syncLiveIconCover = () => {
    if (!currentPreview || uploadUiState.uploadedPhotos.length > 0 || (currentPreview.availableRealPhotos?.length || 0) > 0) return;
    currentPreview.draft.name = container.querySelector('#pv-name')?.value || currentPreview.draft.name;
    currentPreview.draft.county = container.querySelector('#pv-county')?.value || currentPreview.draft.county;
    currentPreview.draft.category = container.querySelector('#pv-category')?.value || currentPreview.draft.category;
    const coverImg = container.querySelector('#pv-cover-img');
    if (coverImg) {
      const updated = buildIconCoverPhotos({
        name: currentPreview.draft.name,
        county: currentPreview.draft.county,
        category: currentPreview.draft.category
      });
      coverImg.src = updated[0].url;
    }
  };
  container.querySelector('#pv-name')?.addEventListener('change', syncLiveIconCover);
  container.querySelector('#pv-county')?.addEventListener('change', syncLiveIconCover);
  container.querySelector('#pv-category')?.addEventListener('change', syncLiveIconCover);

  // 上傳圖片類型切換（實景照片 vs AI 示意圖）
  container.querySelectorAll('input[name="pv-upload-type"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      uploadUiState.imageType = radio.value === 'ai' ? 'ai' : 'real';
    });
  });

  // 圖片使用權確認核取方塊
  container.querySelector('#pv-rights-confirm')?.addEventListener('change', (e) => {
    uploadUiState.rightsConfirmed = Boolean(e.target.checked);
  });

  // 選擇圖片檔案並自動壓縮（每景點最多 2 張）
  container.querySelector('#pv-image-file-input')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!uploadUiState.rightsConfirmed) {
      e.target.value = '';
      showToast('請先勾選「確認擁有此圖片的使用權」，再選擇圖片檔案！', 'warning');
      return;
    }
    try {
      const compressed = await compressImageFile(file);
      const currentName = container.querySelector('#pv-name')?.value || currentPreview?.draft?.name || '推薦景點';
      const photoRec = buildUploadedPhotoRecord({
        dataUrl: compressed.dataUrl,
        attractionName: currentName,
        imageType: uploadUiState.imageType,
        uploaderName: user?.displayName,
        width: compressed.width,
        height: compressed.height,
        compressedBytes: compressed.compressedBytes,
        hasUsageRightsConfirmed: uploadUiState.rightsConfirmed
      });
      if (uploadUiState.uploadedPhotos.length < CONFIG.MAX_UPLOADED_IMAGES_PER_ATTRACTION) {
        uploadUiState.uploadedPhotos.push(photoRec);
      } else {
        uploadUiState.uploadedPhotos[CONFIG.MAX_UPLOADED_IMAGES_PER_ATTRACTION - 1] = photoRec;
      }
      uploadUiState.compressionSummary = `已壓縮（第 ${uploadUiState.uploadedPhotos.length}/${CONFIG.MAX_UPLOADED_IMAGES_PER_ATTRACTION} 張）：${formatBytes(compressed.originalBytes)} → ${formatBytes(compressed.compressedBytes)}（${compressed.width}×${compressed.height}）`;
      showToast(`圖片已壓縮完成（約 ${formatBytes(compressed.compressedBytes)}）！`);
      renderRecommendPage(container, app);
    } catch (err) {
      e.target.value = '';
      showToast(err.message, 'warning');
    }
  });

  container.querySelectorAll('[data-remove-upload-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-remove-upload-idx'));
      uploadUiState.uploadedPhotos.splice(idx, 1);
      if (uploadUiState.uploadedPhotos.length === 0) uploadUiState.compressionSummary = '';
      renderRecommendPage(container, app);
    });
  });

  // 移除全部上傳圖片，恢復自動封面（合法實景照或類型圖示封面）
  container.querySelector('#pv-remove-upload-btn')?.addEventListener('click', () => {
    uploadUiState.uploadedPhotos = [];
    uploadUiState.compressionSummary = '';
    showToast('已清除上傳圖片，恢復自動預覽封面。');
    renderRecommendPage(container, app);
  });

  // 預覽確認送出上架（等待雲端寫入成功才顯示成功，絕不假裝成功）
  let confirmLock = false;
  container.querySelector('#rec-confirm-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (confirmLock || !currentPreview) return;
    confirmLock = true;
    const submitBtn = container.querySelector('#pv-submit-btn');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = '⏳ 正在上架中…';
    }
    try {
      const getVal = (sel, fallback = '') => container.querySelector(sel)?.value ?? fallback;
      const finalName = getVal('#pv-name');
      const finalCounty = getVal('#pv-county');
      const finalCategory = getVal('#pv-category');

      currentPreview.draft.name = finalName;
      currentPreview.draft.county = finalCounty;
      currentPreview.draft.category = finalCategory;

      const finalPhotos = getEffectivePreviewPhotos(currentPreview);
      const cover = finalPhotos[0];
      const coverType = resolvePhotoType(cover);
      const photoAttribution =
        coverType === 'icon_cover'
          ? '系統依景點類型自動產生之圖示式封面（非實景照片，亦非 AI 實景示意圖）'
          : coverType === 'ai'
            ? (cover.source || 'AI 生成之景點特色示意圖')
            : `${cover.source || '實景照片'}${cover.author ? `｜作者：${cover.author}` : ''}${cover.license ? `｜授權：${cover.license}` : ''}`;

      const payload = {
        ...currentPreview.draft,
        name: finalName,
        county: finalCounty,
        district: getVal('#pv-district', currentPreview.draft.district),
        address: getVal('#pv-address', currentPreview.draft.address),
        category: finalCategory,
        indoorOutdoor: getVal('#pv-io', currentPreview.draft.indoorOutdoor),
        highlights: getVal('#pv-highlights', currentPreview.draft.highlights),
        shortFeature: getVal('#pv-highlights', currentPreview.draft.shortFeature).slice(0, 80),
        mainFacilities: getVal('#pv-facilities', currentPreview.draft.mainFacilities),
        ticketPrice: getVal('#pv-ticket', currentPreview.draft.ticketPrice),
        openingHours: getVal('#pv-hours', currentPreview.draft.openingHours),
        officialUrl: getVal('#pv-official', currentPreview.draft.officialUrl),
        googleMapsUrl: getVal('#pv-maps', currentPreview.draft.googleMapsUrl),
        blogUrl: getVal('#pv-blog', currentPreview.draft.blogUrl),
        suitability2to5: getVal('#pv-s25', currentPreview.draft.suitability2to5),
        suitability6to8: getVal('#pv-s68', currentPreview.draft.suitability6to8),
        suitability9to12: getVal('#pv-s912', currentPreview.draft.suitability9to12),
        strollerFriendly: getVal('#pv-stroller', currentPreview.draft.strollerFriendly),
        rainyDayFriendly: getVal('#pv-rain', currentPreview.draft.rainyDayFriendly),
        drivingConvenience: getVal('#pv-drive', currentPreview.draft.drivingConvenience),
        parkingConvenience: getVal('#pv-park', currentPreview.draft.parkingConvenience),
        diningConvenience: getVal('#pv-dine', currentPreview.draft.diningConvenience),
        suggestedDuration: getVal('#pv-duration', currentPreview.draft.suggestedDuration),
        parkingInfo: getVal('#pv-parkinfo', currentPreview.draft.parkingInfo),
        inParkDining: getVal('#pv-inpark', currentPreview.draft.inParkDining),
        nearbyDining: getVal('#pv-nearby', currentPreview.draft.nearbyDining),
        recommendReason: getVal('#pv-reason', currentPreview.draft.recommendReason),
        extraNotes: getVal('#pv-notes', currentPreview.draft.extraNotes),
        photos: finalPhotos,
        photoAttribution,
        verifiedDate: currentPreview.verifiedDate
      };

      const res = await dataService.recommendAttraction(payload);
      rawInputDraft = '';
      currentPreview = null;
      resetUploadUiState();
      lastPublished = {
        uid: user.uid,
        id: res.attraction.id,
        name: res.attraction.name,
        notifiedCount: res.notifiedCount
      };
      showToast(`✨ 「${res.attraction.name}」已立即上架！（未扣 7 票額度）`);
    } catch (err) {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = '✓ 確認立即上架';
      }
      showToast(err.message, 'warning');
      confirmLock = false;
    }
  });

  container.querySelector('#pv-cancel-btn')?.addEventListener('click', () => {
    currentPreview = null;
    resetUploadUiState();
    renderRecommendPage(container, app);
  });

  container.querySelector('#rec-view-new-btn')?.addEventListener('click', () => {
    if (lastPublished) openAttractionDetailModal(lastPublished.id, app);
  });

  container.querySelector('#rec-vote-new-btn')?.addEventListener('click', async () => {
    if (!lastPublished) return;
    try {
      const res = await dataService.toggleVote(lastPublished.id);
      showToast(res.action === 'added' ? `♥ 已投「${res.attractionName}」一票！` : `已取消「${res.attractionName}」`);
    } catch (err) {
      showToast(err.message, 'warning');
    }
  });

  container.querySelector('#rec-dismiss-success-btn')?.addEventListener('click', () => {
    lastPublished = null;
    renderRecommendPage(container, app);
  });

  container.querySelectorAll('[data-open-detail]').forEach((btn) => {
    btn.addEventListener('click', () => openAttractionDetailModal(btn.getAttribute('data-open-detail'), app));
  });

  container.querySelectorAll('[data-edit-rec]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const attr = dataService.getAttractionById(btn.getAttribute('data-edit-rec'));
      if (attr) openEditAttractionModal(attr, false, app);
    });
  });

  // 撤回／刪除本人推薦的景點（含二次確認視窗與得票數提醒）
  container.querySelectorAll('[data-delete-rec]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-delete-rec');
      const attr = dataService.getAttractionById(id);
      if (!attr) return;

      const hasVotes = attr.voteCount > 0;
      openModal({
        title: '確認刪除推薦景點',
        bodyHtml: `
          <p style="margin-bottom:12px;">
            您確定要撤回並刪除自己推薦的「<strong>${escapeHtml(attr.name)}</strong>」（${escapeHtml(attr.county)}）嗎？
          </p>
          ${hasVotes ? `
            <div class="alert alert-warning" style="margin-bottom:10px;">
              <div>
                <strong>⚠️ 此景點目前已有 ${attr.voteCount} 票！</strong><br />
                刪除後系統將<strong>自動取消所有針對此景點的選票</strong>（其他景點的選票會完整保留），並通知曾投票的夥伴可以重新選擇其他景點；若他們先前已按過「我選好了」，完成狀態也會自動取消。
              </div>
            </div>
          ` : `
            <div class="alert alert-info">
              <div>目前此景點尚無人投票（0 票），刪除後將立即從探索清單中移除。</div>
            </div>
          `}
        `,
        footerHtml: `
          <button type="button" class="btn btn-outline" id="rec-del-cancel">取消</button>
          <button type="button" class="btn btn-red" id="rec-del-confirm">${TRASH_ICON_SVG} 確認刪除</button>
        `,
        onMount({ footerEl }) {
          footerEl.querySelector('#rec-del-cancel')?.addEventListener('click', closeModal);
          footerEl.querySelector('#rec-del-confirm')?.addEventListener('click', async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            try {
              const res = await dataService.softDeleteRecommendedAttraction(attr.id);
              if (lastPublished?.id === attr.id) {
                lastPublished = null;
              }
              closeModal();
              showToast(
                res.cancelledVoteCount > 0
                  ? `已撤回「${res.attraction.name}」，並自動取消 ${res.cancelledVoteCount} 筆相關選票及通知投票者。`
                  : `已撤回並刪除「${res.attraction.name}」。`
              );
            } catch (err) {
              closeModal();
              showToast(err.message, 'warning');
            }
          });
        }
      });
    });
  });
}
