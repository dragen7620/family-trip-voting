/**
 * V2.1 管理後台（集中所有統計、排行榜、參與者明細、交叉表 CSV、景點管理、截止時間與 LINE 群組通知複製）
 * 僅對管理者顯示與開放，一般參與者完全隱藏且禁止存取。
 */

import { CONFIG } from '../config.js';
import { dataService } from '../services/dataService.js';
import { getConfiguredGasEndpoint, setConfiguredGasEndpoint } from '../services/enrichmentService.js';
import { escapeHtml } from '../utils/sanitize.js';
import {
  formatTaipeiDateTime,
  toTaipeiDateTimeLocalValue,
  fromTaipeiDateTimeLocalValue
} from '../utils/time.js';
import { buildCrossTabCsv, downloadCsvFile } from '../utils/csv.js';
import {
  openAttractionDetailModal,
  openEditAttractionModal,
  openModal,
  closeModal,
  showToast
} from './components.js';

const TRASH_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>`;

let activeTab = 'overview'; // 'overview' | 'participants' | 'crosstab' | 'attractions' | 'settings'
let participantFilter = 'all'; // 'all' | 'voted' | 'not_voted' | 'removed'
let includeDisabledInCrosstab = false;
let lineTemplateType = 'new_attractions';

export function renderAdminPage(container, app) {
  const user = dataService.getCurrentUser();

  if (!user || user.role !== 'admin') {
    container.innerHTML = `
      <div class="empty-state">
        <h3>🔒 權限不足：此頁面僅限管理者使用</h3>
        <p class="text-small">整體統計與個人投票明細僅提供管理者檢視，一般參與者請使用「探索景點」與「我的投票」。</p>
        <button type="button" class="btn btn-primary" data-nav="explore">回到探索景點</button>
      </div>
    `;
    container.querySelector('[data-nav="explore"]')?.addEventListener('click', () => app.navigate('explore'));
    return;
  }

  const connStatus = typeof dataService.getConnectionStatus === 'function'
    ? dataService.getConnectionStatus()
    : { isFirebaseMode: false, mode: 'mock' };

  const securityNoticeHtml = !connStatus.isFirebaseMode
    ? `
      <div class="alert alert-warning">
        <div class="text-small">
          <strong>🔧 本機 Mock 開發測試模式：</strong>目前為獨立本機模擬權限控制（<code>localStorage</code>），僅供開發測試使用，與正式 Firebase 雲端資料庫完全隔離。
        </div>
      </div>
    `
    : connStatus.mode === 'emulator'
      ? `
        <div class="alert alert-info">
          <div class="text-small">
            <strong>🧪 本機 Firebase Emulator 模式：</strong>目前連線至本機 Firebase 模擬環境（Auth / Firestore Emulator），管理權限與個人選票隔離由本機安全規則驗證，不影響正式雲端資料。
          </div>
        </div>
      `
      : `
        <div class="alert alert-success">
          <div class="text-small">
            <strong>🛡️ Firebase 正式雲端安全保護中：</strong>目前為 V3.0 Firebase 正式雲端模式（Spark 免費方案），管理權限與個人選票隱私隔離均由 Cloud Firestore Security Rules 於伺服器端強制執行，一般匿名參與者無法讀取他人個別選票。
          </div>
        </div>
      `;

  container.innerHTML = `
    <div class="section-stack">
      <div>
        <h1 style="margin:0 0 3px;font-size:1.4rem;color:var(--color-blue-dark);">🛠️ 管理者後台</h1>
        <p class="text-small text-muted" style="margin:0;">
          管理者：<strong>${escapeHtml(user.displayName)}</strong>${user.email ? `（${escapeHtml(user.email)}）` : ''}｜所有整體統計與投票明細均集中於此。
        </p>
      </div>

      ${securityNoticeHtml}

      <div class="admin-tabs" role="tablist">
        <button type="button" class="tab-btn ${activeTab === 'overview' ? 'active' : ''}" data-tab="overview">📊 統計與排行榜</button>
        <button type="button" class="tab-btn ${activeTab === 'participants' ? 'active' : ''}" data-tab="participants">👥 參與者管理</button>
        <button type="button" class="tab-btn ${activeTab === 'crosstab' ? 'active' : ''}" data-tab="crosstab">📋 交叉表 & CSV</button>
        <button type="button" class="tab-btn ${activeTab === 'attractions' ? 'active' : ''}" data-tab="attractions">📍 景點與 LINE 通知</button>
        <button type="button" class="tab-btn ${activeTab === 'settings' ? 'active' : ''}" data-tab="settings">⏰ 截止時間設定</button>
      </div>

      <div id="admin-panel"></div>
    </div>
  `;

  container.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTab = btn.getAttribute('data-tab');
      renderAdminPage(container, app);
    });
  });

  const panel = container.querySelector('#admin-panel');
  try {
    if (activeTab === 'overview') renderOverviewTab(panel, app);
    else if (activeTab === 'participants') renderParticipantsTab(panel, app, user);
    else if (activeTab === 'crosstab') renderCrossTab(panel);
    else if (activeTab === 'attractions') renderAttractionsAndLineTab(panel, app);
    else renderSettingsTab(panel);
  } catch (err) {
    console.error('Admin panel render error:', err);
    panel.innerHTML = `
      <section class="card">
        <div class="alert alert-danger">
          <div>
            <strong>載入管理分頁時發生異常：</strong>${escapeHtml(err?.message || '未知錯誤')}<br />
            <span class="text-small">請重新整理頁面或切換其他分頁；若問題持續，請檢視 Console 訊息回報。</span>
          </div>
        </div>
      </section>
    `;
  }
}

function renderOverviewTab(panel, app) {
  const { summary, ranking, byCounty, byCategory } = dataService.adminGetDashboardStats();
  const maxVotes = Math.max(1, ...ranking.map((r) => r.voteCount));
  const maxCounty = Math.max(1, ...byCounty.map((c) => c.totalVotes));
  const maxCat = Math.max(1, ...byCategory.map((c) => c.totalVotes));

  panel.innerHTML = `
    <div class="section-stack">
      <div class="kpi-grid">
        <div class="kpi-card">
          <span class="kpi-label">有效參與者人數</span>
          <span class="kpi-value">${summary.participantCount}</span>
          <span class="text-small text-muted">${summary.removedParticipantCount > 0 ? `已排除移除紀錄 ${summary.removedParticipantCount} 筆` : '有效身分總數'}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">已投票人數</span>
          <span class="kpi-value red">${summary.votedUserCount}</span>
          <span class="text-small text-muted">至少選 1 個景點</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">尚未投票人數</span>
          <span class="kpi-value">${summary.notVotedUserCount}</span>
          <span class="text-small text-muted">尚未點選任何景點</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">投票完成率</span>
          <span class="kpi-value green">${Number.isFinite(summary.votingCompletionRatePct) ? summary.votingCompletionRatePct : 0}%</span>
          <span class="text-small text-muted">已投票 ${summary.votedUserCount} / 有效 ${summary.participantCount} 人</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">已確認「我選好了」</span>
          <span class="kpi-value green">${summary.confirmedUserCount}</span>
          <span class="text-small text-muted">已完成回報人數</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">累計有效票數</span>
          <span class="kpi-value">${summary.totalValidVotes}</span>
          <span class="text-small text-muted">即時生效總票數</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">有效候選景點</span>
          <span class="kpi-value">${summary.activeAttractionCount}</span>
          <span class="text-small text-muted">初始 ${summary.initialAttractionCount} ＋ 推薦 ${summary.recommendedAttractionCount}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">尚未檢視新景點人數</span>
          <span class="kpi-value red">${summary.unseenNewAttractionsUserCount}</span>
          <span class="text-small text-muted">${summary.settingsInitialized === false ? '尚未建立設定檔（待初始化）' : `清單版本 v${Number.isFinite(summary.catalogVersion) && summary.catalogVersion > 0 ? summary.catalogVersion : 1}`}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">最終入選景點數</span>
          <span class="kpi-value green">${ranking.filter((r) => r.isFinalSelected).length}</span>
          <span class="text-small text-muted">管理者已確認</span>
        </div>
      </div>

      <div class="results-layout">
        <section class="card">
          <h2 style="margin:0 0 12px;font-size:1.12rem;color:var(--color-blue-dark);">🏆 景點即時得票排行榜</h2>
          <div style="display:flex;flex-direction:column;gap:8px;">
            ${ranking.map((item, idx) => {
              const rank = idx + 1;
              const width = summary.totalValidVotes > 0 ? Math.round((item.voteCount / maxVotes) * 100) : 0;
              return `
                <div class="rank-item">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                    <div style="display:flex;align-items:center;gap:8px;min-width:0;">
                      <span class="rank-num ${rank <= 3 && item.voteCount > 0 ? 'top' : ''}">${rank}</span>
                      <div style="min-width:0;">
                        <button type="button" class="brand-btn" style="padding:0;" data-open-detail="${escapeHtml(item.id)}">
                          <strong style="color:var(--color-blue-dark);">${escapeHtml(item.name)}</strong>
                        </button>
                        <div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:2px;">
                          <span class="badge badge-blue">${escapeHtml(item.county)}</span>
                          <span class="badge badge-cream">${escapeHtml(item.category)}</span>
                          ${!item.isInitial ? `<span class="badge badge-yellow">推薦</span>` : ''}
                          ${item.isFinalSelected ? `<span class="badge badge-green">★ 入選</span>` : ''}
                        </div>
                      </div>
                    </div>
                    <div style="text-align:right;flex-shrink:0;">
                      <strong style="font-size:1.08rem;color:var(--color-red-dark);">${item.voteCount} 票</strong>
                      <div class="text-small text-muted">佔 ${item.shareOfTotalVotesPct}%</div>
                    </div>
                  </div>
                  <div class="bar-track"><div class="bar-fill ${rank <= 3 ? 'red' : ''}" style="width:${width}%;"></div></div>
                  <div class="text-small text-muted">已投票者支持率：${item.voterSupportPct}%（${item.voteCount} / ${summary.votedUserCount} 人）</div>
                </div>
              `;
            }).join('')}
          </div>
        </section>

        <div class="section-stack">
          <section class="card">
            <h2 style="margin:0 0 12px;font-size:1.08rem;color:var(--color-blue-dark);">📍 各縣市得票統計</h2>
            <div style="display:flex;flex-direction:column;gap:10px;">
              ${byCounty.map((c) => `
                <div>
                  <div style="display:flex;justify-content:space-between;font-size:0.88rem;margin-bottom:4px;">
                    <strong>${escapeHtml(c.county)}（${c.attractionCount} 個）</strong>
                    <span><strong>${c.totalVotes} 票</strong>（${c.sharePct}%）</span>
                  </div>
                  <div class="bar-track"><div class="bar-fill" style="width:${summary.totalValidVotes > 0 ? Math.round((c.totalVotes / maxCounty) * 100) : 0}%;"></div></div>
                </div>
              `).join('')}
            </div>
          </section>

          <section class="card">
            <h2 style="margin:0 0 12px;font-size:1.08rem;color:var(--color-blue-dark);">🏷️ 各景點類型得票統計</h2>
            <div style="display:flex;flex-direction:column;gap:10px;">
              ${byCategory.map((c) => `
                <div>
                  <div style="display:flex;justify-content:space-between;font-size:0.88rem;margin-bottom:4px;">
                    <strong>${escapeHtml(c.category)}（${c.attractionCount} 個）</strong>
                    <span><strong>${c.totalVotes} 票</strong>（${c.sharePct}%）</span>
                  </div>
                  <div class="bar-track"><div class="bar-fill green" style="width:${summary.totalValidVotes > 0 ? Math.round((c.totalVotes / maxCat) * 100) : 0}%;"></div></div>
                </div>
              `).join('')}
            </div>
          </section>
        </div>
      </div>
    </div>
  `;

  panel.querySelectorAll('[data-open-detail]').forEach((btn) => {
    btn.addEventListener('click', () => openAttractionDetailModal(btn.getAttribute('data-open-detail'), app));
  });
}

function openConfirmRemoveParticipantModal(participant, onDone) {
  const shortUid = participant.shortUid || String(participant.uid || '').slice(0, 8);
  openModal({
    title: '確認移除多餘參與者紀錄',
    bodyHtml: `
      <div class="section-stack" style="gap:10px;">
        <div class="alert alert-warning">
          <div class="text-small">
            <strong>此操作採軟刪除機制：</strong>不會永久刪除 Firebase Authentication 帳號或 Firestore 原始文件，亦<strong>不會影響任何既有選票或景點得票數</strong>。
          </div>
        </div>
        <div class="card" style="padding:12px;background:var(--color-cream-soft,#fffdf5);">
          <div style="font-weight:700;color:var(--color-blue-dark);margin-bottom:6px;">
            ${escapeHtml(participant.displayName)}
            <span class="badge badge-blue" style="margin-left:4px;">#${escapeHtml(shortUid)}</span>
          </div>
          <div class="text-small text-muted">登入方式：${escapeHtml(participant.authLabel || '匿名')}</div>
          <div class="text-small text-muted">有效票數：<strong>${participant.validVoteCount}</strong> 票（零票）</div>
          <div class="text-small text-muted">最後活動：${escapeHtml(formatTaipeiDateTime(participant.lastLoginAt))}</div>
        </div>
        <p class="text-small text-muted" style="margin:0;">
          移除後將立即排除於「參與者總人數、投票完成率、交叉統計表與 CSV 匯出」，被移除者再次開啟網站亦不會自動恢復；日後可隨時於「已移除」篩選清單中恢復。
        </p>
        <div id="pm-error-box" class="alert alert-danger" hidden></div>
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-outline" id="pm-cancel-btn">取消</button>
      <button type="button" class="btn btn-danger" id="pm-confirm-btn">${TRASH_ICON_SVG} 確認移除</button>
    `,
    onMount({ bodyEl, footerEl }) {
      const errorBox = bodyEl.querySelector('#pm-error-box');
      footerEl.querySelector('#pm-cancel-btn')?.addEventListener('click', closeModal);
      footerEl.querySelector('#pm-confirm-btn')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        if (btn.disabled) return;
        if (errorBox) {
          errorBox.hidden = true;
          errorBox.textContent = '';
        }
        btn.disabled = true;
        btn.textContent = '移除並複查中…';
        try {
          const res = await dataService.adminRemoveParticipant(participant.uid);
          closeModal();
          showToast(`已移除未投票參與者「${res.displayName}」（#${shortUid}）`);
          if (typeof onDone === 'function') onDone();
        } catch (err) {
          btn.disabled = false;
          btn.innerHTML = `${TRASH_ICON_SVG} 重新檢查並移除`;
          const msg = err?.message || '移除失敗，請重新整理後再試。';
          if (errorBox) {
            errorBox.hidden = false;
            errorBox.innerHTML = `<div class="text-small"><strong>操作未完成：</strong>${escapeHtml(msg)}</div>`;
          }
          showToast(msg, 'danger');
        }
      });
    }
  });
}

function openConfirmRestoreParticipantModal(participant, onDone) {
  const shortUid = participant.shortUid || String(participant.uid || '').slice(0, 8);
  openModal({
    title: '確認恢復參與者紀錄',
    bodyHtml: `
      <div class="section-stack" style="gap:10px;">
        <p class="text-small" style="margin:0;">
          確定要恢復參與者 <strong>${escapeHtml(participant.displayName)}</strong>（UID 簡碼 <code>#${escapeHtml(shortUid)}</code>）嗎？
        </p>
        <p class="text-small text-muted" style="margin:0;">
          恢復後該帳號將重新列入有效參與者統計、投票完成率、交叉表與 CSV 匯出，且不會改變任何既有景點得票數。
        </p>
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-outline" id="pm-restore-cancel">取消</button>
      <button type="button" class="btn btn-primary" id="pm-restore-confirm">↩️ 確認恢復</button>
    `,
    onMount({ footerEl }) {
      footerEl.querySelector('#pm-restore-cancel')?.addEventListener('click', closeModal);
      footerEl.querySelector('#pm-restore-confirm')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        if (btn.disabled) return;
        btn.disabled = true;
        btn.textContent = '恢復處理中…';
        try {
          const res = await dataService.adminRestoreParticipant(participant.uid);
          closeModal();
          showToast(`已恢復參與者「${res.displayName}」（#${shortUid}）`);
          if (typeof onDone === 'function') onDone();
        } catch (err) {
          btn.disabled = false;
          btn.textContent = '↩️ 確認恢復';
          showToast(err.message || '恢復失敗，請稍後再試。', 'warning');
        }
      });
    }
  });
}

function renderParticipantsTab(panel, app, currentAdmin) {
  const allParticipants = dataService.adminGetParticipants();
  const activeParticipants = allParticipants.filter((p) => !p.isDisabled);
  const votedParticipants = activeParticipants.filter((p) => p.hasVoted);
  const notVotedParticipants = activeParticipants.filter((p) => !p.hasVoted);
  const removedParticipants = allParticipants.filter((p) => p.isDisabled);

  // 同名使用者偵測（絕不自動合併，僅標示提醒以 UID 簡碼辨識）
  const nameCounts = new Map();
  for (const p of allParticipants) {
    const nm = String(p.displayName || '').trim();
    nameCounts.set(nm, (nameCounts.get(nm) || 0) + 1);
  }

  const filtered = participantFilter === 'voted'
    ? votedParticipants
    : participantFilter === 'not_voted'
      ? notVotedParticipants
      : participantFilter === 'removed'
        ? removedParticipants
        : activeParticipants;

  const participantMap = new Map(allParticipants.map((p) => [p.uid, p]));
  const maxVotes = dataService.getPublicSettings?.()?.maxVotes || CONFIG.MAX_VOTES;

  panel.innerHTML = `
    <section class="card">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:12px;">
        <div>
          <h2 style="margin:0;font-size:1.12rem;color:var(--color-blue-dark);">👥 參與者管理（有效 ${activeParticipants.length} 位｜已移除 ${removedParticipants.length} 位）</h2>
          <p class="text-small text-muted" style="margin:4px 0 0;">
            僅允許軟刪除「匿名登入、0 票、無推薦景點與圖片關聯」之多餘紀錄；同名帳號分別列出，請以 <code>UID 簡碼</code> 辨識，絕不自動合併。
          </p>
        </div>
        <span class="text-small text-muted">表格可左右滑動檢視</span>
      </div>

      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px;" role="group" aria-label="參與者篩選">
        <button type="button" class="btn btn-sm ${participantFilter === 'all' ? 'btn-primary' : 'btn-outline'}" data-pfilter="all">
          全部參與者（${activeParticipants.length}）
        </button>
        <button type="button" class="btn btn-sm ${participantFilter === 'voted' ? 'btn-primary' : 'btn-outline'}" data-pfilter="voted">
          已投票（${votedParticipants.length}）
        </button>
        <button type="button" class="btn btn-sm ${participantFilter === 'not_voted' ? 'btn-primary' : 'btn-outline'}" data-pfilter="not_voted">
          未投票（${notVotedParticipants.length}）
        </button>
        <button type="button" class="btn btn-sm ${participantFilter === 'removed' ? 'btn-danger' : 'btn-danger-outline'}" data-pfilter="removed">
          已移除（${removedParticipants.length}）
        </button>
      </div>

      ${filtered.length === 0 ? `
        <div class="empty-state" style="padding:24px;">
          <h3>此篩選條件目前沒有參與者紀錄</h3>
          <p class="text-small text-muted">
            ${participantFilter === 'removed' ? '目前尚無已移除的參與者紀錄。' : '可切換其他篩選條件檢視所有參與者。'}
          </p>
        </div>
      ` : `
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th>暱稱 / UID 簡碼</th>
                <th>登入方式</th>
                <th>有效投票數</th>
                <th>投票確認狀態 / 已選景點</th>
                <th>最後活動時間（臺灣時間）</th>
                <th>關聯資料（推薦／圖片）</th>
                <th>帳號狀態</th>
                <th>移除／恢復操作</th>
              </tr>
            </thead>
            <tbody>
              ${filtered.map((p) => {
                const shortUid = p.shortUid || String(p.uid || '').slice(0, 8);
                const isDupName = (nameCounts.get(String(p.displayName || '').trim()) || 0) > 1;
                const authLabel = p.authLabel || (p.authType === 'google' ? 'Google' : '匿名');
                const isAdminRow = p.role === 'admin' || p.uid === currentAdmin.uid;

                let actionHtml = '';
                if (p.isDisabled) {
                  actionHtml = `
                    <button type="button" class="btn btn-sm btn-soft" data-restore-participant="${escapeHtml(p.uid)}">
                      ↩️ 恢復
                    </button>
                  `;
                } else if (p.canRemove && !isAdminRow) {
                  actionHtml = `
                    <button type="button" class="btn btn-sm btn-danger-outline" data-remove-participant="${escapeHtml(p.uid)}">
                      ${TRASH_ICON_SVG} 移除
                    </button>
                  `;
                } else {
                  const lockText = isAdminRow
                    ? '🔒 正式管理者'
                    : p.authType === 'google'
                      ? '🔒 Google 帳號'
                      : p.validVoteCount > 0
                        ? `🔒 已有 ${p.validVoteCount} 票`
                        : (p.hasContribution || p.recommendedCount > 0 || p.uploadedImageCount > 0)
                          ? '🔒 有推薦／圖片關聯'
                          : '🔒 受保護';
                  actionHtml = `
                    <span class="badge badge-cream" title="${escapeHtml(p.removalBlockReason || '受保護帳號，禁止移除')}">${escapeHtml(lockText)}</span>
                    ${p.removalBlockReason ? `<div class="text-small text-muted" style="margin-top:4px;max-width:170px;">${escapeHtml(p.removalBlockReason)}</div>` : ''}
                  `;
                }

                return `
                  <tr ${p.isDisabled ? 'style="opacity:0.86;background:#fff8f8;"' : ''}>
                    <td>
                      <div style="display:flex;flex-wrap:wrap;align-items:center;gap:4px;">
                        <strong>${escapeHtml(p.displayName)}</strong>
                        ${isDupName ? `<span class="badge badge-yellow" title="偵測到相同暱稱，請以 UID 簡碼區分">同名</span>` : ''}
                      </div>
                      <div class="text-small text-muted" style="margin-top:3px;" title="完整 UID：${escapeHtml(p.uid)}">
                        UID 簡碼：<code>#${escapeHtml(shortUid)}</code>
                      </div>
                    </td>
                    <td>
                      <span class="badge ${p.authType === 'google' || isAdminRow ? 'badge-red' : 'badge-blue'}">
                        ${escapeHtml(authLabel)}${isAdminRow ? '（管理者）' : ''}
                      </span>
                      ${p.role === 'admin' && p.email ? `<div class="text-small text-muted" style="margin-top:3px;">${escapeHtml(p.email)}</div>` : ''}
                    </td>
                    <td>
                      <strong style="font-size:1.02rem;color:${p.validVoteCount > 0 ? 'var(--color-red-dark)' : 'var(--color-text-muted)'};">
                        ${p.validVoteCount}
                      </strong>
                      <span class="text-small text-muted"> / ${maxVotes} 票</span>
                    </td>
                    <td>
                      <span class="badge ${p.isSelectionConfirmed ? 'badge-green' : p.hasVoted ? 'badge-yellow' : 'badge-cream'}">
                        ${escapeHtml(p.voteStatusLabel)}
                      </span>
                      ${p.selectedAttractions.length > 0 ? `
                        <div style="display:flex;flex-wrap:wrap;gap:4px;max-width:230px;margin-top:6px;">
                          ${p.selectedAttractions.map((a) => `<span class="badge badge-blue">${escapeHtml(a.name)}</span>`).join('')}
                        </div>
                      ` : ''}
                    </td>
                    <td class="text-small">
                      <div><strong>${escapeHtml(formatTaipeiDateTime(p.lastLoginAt))}</strong></div>
                      <div class="text-muted">首次：${escapeHtml(formatTaipeiDateTime(p.firstLoginAt))}</div>
                      ${p.updatedAt ? `<div class="text-muted">投票：${escapeHtml(formatTaipeiDateTime(p.updatedAt))}</div>` : ''}
                    </td>
                    <td class="text-small">
                      ${p.recommendedAttractions.length === 0 && (p.uploadedImageCount || 0) === 0
                        ? `<span class="text-muted">無關聯</span>`
                        : `
                          ${p.recommendedAttractions.map((a) => `<div>• ${escapeHtml(a.name)}${a.status === 'disabled' ? '（停用）' : a.status === 'deleted' ? '（已刪）' : ''}</div>`).join('')}
                          ${(p.uploadedImageCount || 0) > 0 ? `<div class="text-muted">🖼️ 上傳圖片：${p.uploadedImageCount} 張</div>` : ''}
                        `}
                    </td>
                    <td>
                      <span class="badge ${p.isDisabled ? 'badge-red-soft' : 'badge-green'}">
                        ${p.isDisabled ? '已移除' : '正常'}
                      </span>
                      ${p.isDisabled && p.removedAt ? `<div class="text-small text-muted" style="margin-top:3px;">${escapeHtml(formatTaipeiDateTime(p.removedAt))}</div>` : ''}
                      ${!p.isDisabled && p.restoredAt ? `<div class="text-small text-muted" style="margin-top:3px;">已恢復</div>` : ''}
                    </td>
                    <td>${actionHtml}</td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      `}
    </section>
  `;

  panel.querySelectorAll('[data-pfilter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      participantFilter = btn.getAttribute('data-pfilter') || 'all';
      renderParticipantsTab(panel, app, currentAdmin);
    });
  });

  panel.querySelectorAll('[data-remove-participant]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const uid = btn.getAttribute('data-remove-participant');
      const target = participantMap.get(uid);
      if (!target) return;
      openConfirmRemoveParticipantModal(target, () => renderParticipantsTab(panel, app, currentAdmin));
    });
  });

  panel.querySelectorAll('[data-restore-participant]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const uid = btn.getAttribute('data-restore-participant');
      const target = participantMap.get(uid);
      if (!target) return;
      openConfirmRestoreParticipantModal(target, () => renderParticipantsTab(panel, app, currentAdmin));
    });
  });
}

function renderCrossTab(panel) {
  let matrix;
  try {
    matrix = dataService.adminGetCrossTabMatrix({
      includeDisabledAttractions: includeDisabledInCrosstab
    });
  } catch (err) {
    console.error('renderCrossTab error:', err);
    panel.innerHTML = `
      <section class="card">
        <div class="alert alert-danger">
          <div><strong>無法產生投票交叉統計表：</strong>${escapeHtml(err?.message || '資料讀取異常')}</div>
        </div>
      </section>
    `;
    return;
  }

  const participants = Array.isArray(matrix?.participants) ? matrix.participants : [];
  const rows = Array.isArray(matrix?.rows) ? matrix.rows : [];
  const warnings = Array.isArray(matrix?.warnings) ? matrix.warnings : [];
  const grandTotal = Number.isFinite(matrix?.grandTotal)
    ? matrix.grandTotal
    : participants.reduce((sum, p) => sum + (Number(p.validVoteCount) || 0), 0);

  panel.innerHTML = `
    <section class="card">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;margin-bottom:12px;">
        <div>
          <h2 style="margin:0;font-size:1.12rem;color:var(--color-blue-dark);">📋 投票交叉統計表（景點 × 參與者）</h2>
          <p class="text-small text-muted" style="margin:4px 0 0;">
            <span class="badge badge-green">✓ 有投票</span>
            <span class="badge badge-cream">－ 已投票但未選此景點</span>
            <span class="badge badge-cream">未投票 尚未選擇任何景點</span>
          </p>
        </div>
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;">
          <label class="text-small" style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;">
            <input type="checkbox" id="ct-disabled" ${includeDisabledInCrosstab ? 'checked' : ''} />
            顯示已停用景點
          </label>
          <button type="button" class="btn btn-yellow" id="ct-export-csv" ${rows.length === 0 ? 'disabled' : ''}>⬇ 匯出 CSV（Excel 繁中相容）</button>
        </div>
      </div>

      ${warnings.length > 0 ? `
        <div class="alert alert-warning" style="margin-bottom:12px;">
          <div class="text-small">
            <strong>⚠️ 資料完整性提醒：</strong><br />
            ${warnings.map((w) => `• ${escapeHtml(w)}`).join('<br />')}
          </div>
        </div>
      ` : ''}

      ${rows.length === 0 ? `
        <div class="empty-state" style="padding:24px;">
          <h3>目前沒有可統計的景點資料</h3>
          <p class="text-small text-muted">請先於「截止時間設定」匯入 13 個正式初始景點，或勾選「顯示已停用景點」。</p>
        </div>
      ` : `
        ${participants.length === 0 ? `
          <div class="alert alert-info" style="margin-bottom:12px;">
            <div class="text-small">目前尚無有效參與者資料，以下先列出所有候選景點清單（待親友加入後會自動即時出現）。</div>
          </div>
        ` : ''}
        <div class="table-scroll">
          <table class="data-table crosstab-table">
            <thead>
              <tr>
                <th class="sticky-col">景點名稱（縣市）</th>
                ${(() => {
                  const ctNameFreq = new Map();
                  for (const item of participants) {
                    const nm = String(item.displayName || '');
                    ctNameFreq.set(nm, (ctNameFreq.get(nm) || 0) + 1);
                  }
                  return participants.map((p) => {
                    const isDup = (ctNameFreq.get(String(p.displayName || '')) || 0) > 1;
                    const shortUid = p.shortUid || String(p.uid || '').slice(0, 8);
                    return `
                      <th class="cell-center">
                        <div>${escapeHtml(p.displayName)}</div>
                        ${isDup ? `<div class="text-small text-muted"><code>#${escapeHtml(shortUid)}</code></div>` : ''}
                        <div class="text-small text-muted" style="font-weight:600;">
                          ${p.hasVoted ? `${p.validVoteCount} 票${p.isSelectionConfirmed ? ' ✓選好' : ''}` : '尚未投票'}
                        </div>
                      </th>
                    `;
                  }).join('');
                })()}
                <th class="cell-center">總票數</th>
              </tr>
            </thead>
            <tbody>
              ${rows.map((row) => {
                const attr = row?.attraction;
                if (!attr) return '';
                const cells = Array.isArray(row.cells) ? row.cells : [];
                return `
                  <tr>
                    <td class="sticky-col">
                      <strong>${escapeHtml(attr.name)}</strong>
                      <div class="text-small text-muted">
                        ${escapeHtml(attr.county)}
                        ${attr.isInitial ? '' : '・推薦'}
                        ${attr.isFinalSelected ? '・★入選' : ''}
                        ${attr.status === 'disabled' ? '・(停用)' : ''}
                      </div>
                    </td>
                    ${cells.map((cell) => {
                      if (cell.state === 'voted') return `<td class="cell-center cell-voted">✓</td>`;
                      if (cell.state === 'not_voted') return `<td class="cell-center cell-not-submitted">未投票</td>`;
                      return `<td class="cell-center cell-not-selected">－</td>`;
                    }).join('')}
                    <td class="cell-center"><strong>${Number(row.totalVotes) || 0}</strong></td>
                  </tr>
                `;
              }).join('')}
            </tbody>
            <tfoot>
              <tr>
                <td class="sticky-col">個人有效票數</td>
                ${participants.map((p) => `<td class="cell-center">${p.hasVoted ? `${p.validVoteCount} 票` : '尚未投票'}</td>`).join('')}
                <td class="cell-center">${grandTotal} 票</td>
              </tr>
            </tfoot>
          </table>
        </div>
      `}
    </section>
  `;

  panel.querySelector('#ct-disabled')?.addEventListener('change', (e) => {
    includeDisabledInCrosstab = e.target.checked;
    renderCrossTab(panel);
  });

  panel.querySelector('#ct-export-csv')?.addEventListener('click', () => {
    try {
      const csv = buildCrossTabCsv({ participants, rows, grandTotal });
      const stamp = new Date().toISOString().slice(0, 10);
      downloadCsvFile(csv, `中部3天2夜小旅行_投票交叉統計表_${stamp}.csv`);
      showToast('已匯出 UTF-8 BOM CSV 檔案，可用 Excel 直接開啟！');
    } catch (err) {
      showToast(`CSV 匯出失敗：${err?.message || '未知錯誤'}`, 'warning');
    }
  });
}

function renderAttractionsAndLineTab(panel, app) {
  const allAttractions = dataService.getPublicAttractions({ includeDisabled: true });
  const deletedAttractions = dataService.adminGetDeletedAttractions();
  const lineText = dataService.adminBuildLineNotificationText({ type: lineTemplateType });

  panel.innerHTML = `
    <div class="section-stack">
      <!-- LINE 群組通知文字一鍵複製 -->
      <section class="card">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;">
          <div>
            <h2 style="margin:0;font-size:1.12rem;color:var(--color-blue-dark);">📱 複製 LINE 群組通知文字</h2>
            <p class="text-small text-muted" style="margin:3px 0 0;">
              一般參與者不需留 Email，已暫停 Gmail 自動寄信；管理者可一鍵複製公告直接貼進 LINE 群組！
            </p>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm ${lineTemplateType === 'new_attractions' ? 'btn-primary' : 'btn-outline'}" data-line-type="new_attractions">新景點通知範本</button>
            <button type="button" class="btn btn-sm ${lineTemplateType === 'reminder' ? 'btn-primary' : 'btn-outline'}" data-line-type="reminder">投票催票範本</button>
          </div>
        </div>

        <pre id="line-msg-preview" class="line-preview-box">${escapeHtml(lineText)}</pre>
        <div style="margin-top:10px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
          <button type="button" class="btn btn-green" id="copy-line-msg-btn">📋 一鍵複製 LINE 通知文字</button>
          <span class="text-small text-muted">（LINE 自動推播列為後續評估功能）</span>
        </div>
      </section>

      <!-- 景點管理表格 -->
      <section class="card">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-bottom:12px;">
          <div>
            <h2 style="margin:0;font-size:1.12rem;color:var(--color-blue-dark);">
              📍 景點管理（共 ${allAttractions.length} 個｜最終入選 ${allAttractions.filter((a) => a.status === 'active' && a.isFinalSelected).length} 個）
            </h2>
            <p class="text-small text-muted" style="margin:3px 0 0;">
              13 個初始景點僅支援停用／啟用管理（不得刪除）；使用者推薦景點可由本人（截止前）或管理者進行軟刪除。
            </p>
          </div>
          <button type="button" class="btn btn-primary" id="admin-add-attr-btn">＋ 新增景點</button>
        </div>

        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th>最終入選</th>
                <th>景點名稱 / 縣市</th>
                <th>來源 / 推薦者</th>
                <th>即時票數</th>
                <th>狀態</th>
                <th>管理操作</th>
              </tr>
            </thead>
            <tbody>
              ${allAttractions.map((a) => `
                <tr>
                  <td class="cell-center">
                    <button type="button" class="btn btn-sm ${a.isFinalSelected ? 'btn-yellow' : 'btn-outline'}" data-toggle-final="${escapeHtml(a.id)}" ${a.status !== 'active' ? 'disabled' : ''}>
                      ${a.isFinalSelected ? '★ 已入選' : '☆ 設為入選'}
                    </button>
                  </td>
                  <td>
                    <strong>${escapeHtml(a.name)}</strong>
                    <div class="text-small text-muted">${escapeHtml(a.county)}・${escapeHtml(a.category)}</div>
                  </td>
                  <td class="text-small">
                    <span class="badge ${a.isInitial ? 'badge-cream' : 'badge-yellow'}">${a.isInitial ? '初始' : '推薦'}</span>
                    <div class="text-muted">${escapeHtml(a.recommendedByName)}</div>
                  </td>
                  <td><strong>${a.voteCount} 票</strong></td>
                  <td><span class="badge ${a.status === 'active' ? 'badge-green' : 'badge-red-soft'}">${a.status === 'active' ? '有效' : '已停用'}</span></td>
                  <td>
                    <div style="display:flex;flex-wrap:wrap;gap:6px;">
                      <button type="button" class="btn btn-sm btn-outline" data-view-attr="${escapeHtml(a.id)}">檢視</button>
                      <button type="button" class="btn btn-sm btn-soft" data-edit-attr="${escapeHtml(a.id)}">編輯</button>
                      <button type="button" class="btn btn-sm btn-outline" data-toggle-disable="${escapeHtml(a.id)}">${a.status === 'active' ? '停用' : '啟用'}</button>
                      ${!a.isInitial ? `
                        <button type="button" class="btn btn-sm btn-danger-outline" data-delete-attr="${escapeHtml(a.id)}" data-attr-name="${escapeHtml(a.name)}" data-attr-votes="${a.voteCount}">
                          ${TRASH_ICON_SVG} 刪除
                        </button>
                      ` : ''}
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </section>

      <!-- 已刪除景點管理區（軟刪除紀錄與安全恢復） -->
      <section class="card" id="admin-deleted-attractions-section">
        <div style="margin-bottom:12px;">
          <h2 style="margin:0;font-size:1.12rem;color:var(--color-blue-dark);">
            🗑️ 已刪除景點管理區（${deletedAttractions.length}）
          </h2>
          <p class="text-small text-muted" style="margin:3px 0 0;">
            所有撤回或刪除的推薦景點皆採軟刪除保留紀錄與唯一 ID；恢復後將重新上架，但<strong>不會自動恢復原選票</strong>（避免超過每人 7 票上限）。
          </p>
        </div>

        ${deletedAttractions.length === 0 ? `
          <div class="empty-state" style="padding:20px;">目前沒有已刪除的推薦景點。</div>
        ` : `
          <div class="table-scroll">
            <table class="data-table">
              <thead>
                <tr>
                  <th>景點名稱 / 縣市</th>
                  <th>原推薦者</th>
                  <th>刪除者</th>
                  <th>刪除時間（臺灣時間）</th>
                  <th>刪除時原得票數</th>
                  <th>管理操作</th>
                </tr>
              </thead>
              <tbody>
                ${deletedAttractions.map((a) => `
                  <tr>
                    <td>
                      <strong>${escapeHtml(a.name)}</strong>
                      <div class="text-small text-muted">${escapeHtml(a.county)}・ID: <code>${escapeHtml(a.id)}</code></div>
                    </td>
                    <td class="text-small">${escapeHtml(a.recommendedByName)}</td>
                    <td class="text-small">
                      <strong>${escapeHtml(a.deletedByName || '—')}</strong>
                      <div class="text-muted"><code>${escapeHtml(a.deletedByUid || '')}</code></div>
                    </td>
                    <td class="text-small" style="white-space:nowrap;">${escapeHtml(formatTaipeiDateTime(a.deletedAt))}</td>
                    <td><strong>${a.deletedVoteCount || 0} 票</strong></td>
                    <td>
                      <button type="button" class="btn btn-sm btn-green" data-restore-attr="${escapeHtml(a.id)}" data-attr-name="${escapeHtml(a.name)}">
                        ↩ 恢復景點
                      </button>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `}
      </section>
    </div>
  `;

  panel.querySelectorAll('[data-line-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      lineTemplateType = btn.getAttribute('data-line-type');
      renderAttractionsAndLineTab(panel, app);
    });
  });

  panel.querySelector('#copy-line-msg-btn')?.addEventListener('click', async () => {
    const text = dataService.adminBuildLineNotificationText({ type: lineTemplateType });
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      showToast('✅ 已複製 LINE 群組通知文字，直接貼上即可！');
    } catch {
      showToast('瀏覽器限制自動複製，請手動選取上方綠框文字複製。', 'warning');
    }
  });

  panel.querySelector('#admin-add-attr-btn')?.addEventListener('click', () => openEditAttractionModal(null, true, app));
  panel.querySelectorAll('[data-view-attr]').forEach((btn) => {
    btn.addEventListener('click', () => openAttractionDetailModal(btn.getAttribute('data-view-attr'), app));
  });
  panel.querySelectorAll('[data-edit-attr]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const attr = dataService.getAttractionById(btn.getAttribute('data-edit-attr'));
      if (attr) openEditAttractionModal(attr, true, app);
    });
  });
  panel.querySelectorAll('[data-toggle-final]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        const updated = await dataService.adminToggleFinalSelected(btn.getAttribute('data-toggle-final'));
        showToast(updated.isFinalSelected ? `★ 已確認「${updated.name}」為最終入選！` : `已取消「${updated.name}」最終入選`);
      } catch (err) {
        btn.disabled = false;
        showToast(err.message, 'warning');
      }
    });
  });
  panel.querySelectorAll('[data-toggle-disable]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        const updated = await dataService.adminToggleAttractionDisabled(btn.getAttribute('data-toggle-disable'));
        showToast(updated.status === 'disabled' ? `已停用「${updated.name}」（保留紀錄）` : `已啟用「${updated.name}」`);
      } catch (err) {
        btn.disabled = false;
        showToast(err.message, 'warning');
      }
    });
  });
  panel.querySelectorAll('[data-delete-attr]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-delete-attr');
      const name = btn.getAttribute('data-attr-name');
      const votes = Number(btn.getAttribute('data-attr-votes') || 0);
      openModal({
        title: `確認軟刪除推薦景點：${name}`,
        bodyHtml: votes > 0
          ? `<div class="alert alert-warning">
               <div>此推薦景點目前已有 <strong>${votes} 票</strong>！軟刪除後將保留原始紀錄於「已刪除景點管理區」，系統會同步歸零該景點票數，並於受影響投票者載入或即時同步時自動歸還愛心與取消「我選好了」狀態。</div>
             </div>`
          : `<p>確定要軟刪除推薦景點「<strong>${escapeHtml(name)}</strong>」嗎？之後仍可於下方「已刪除景點管理區」恢復上架。</p>`,
        footerHtml: `
          <button type="button" class="btn btn-outline" id="del-cancel">取消</button>
          <button type="button" class="btn btn-red" id="del-confirm">${TRASH_ICON_SVG} 確認軟刪除</button>
        `,
        onMount({ footerEl }) {
          footerEl.querySelector('#del-cancel')?.addEventListener('click', closeModal);
          footerEl.querySelector('#del-confirm')?.addEventListener('click', async (e) => {
            e.currentTarget.disabled = true;
            try {
              const res = await dataService.adminDeleteAttraction(id);
              closeModal();
              showToast(`已軟刪除「${name}」（同步取消 ${res.cancelledVoteCount} 筆選票）。`);
            } catch (err) {
              closeModal();
              showToast(err.message, 'warning');
            }
          });
        }
      });
    });
  });

  panel.querySelectorAll('[data-restore-attr]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-restore-attr');
      const name = btn.getAttribute('data-attr-name');
      openModal({
        title: `確認恢復景點：${name}`,
        bodyHtml: `
          <p>確定要將「<strong>${escapeHtml(name)}</strong>」恢復至探索景點清單嗎？</p>
          <div class="alert alert-info">
            <div>提醒：恢復後將重新開放大家瀏覽與投票，但<strong>不會自動恢復先前取消的選票</strong>，以避免違反每人最多 7 票的限制。</div>
          </div>
        `,
        footerHtml: `
          <button type="button" class="btn btn-outline" id="restore-cancel">取消</button>
          <button type="button" class="btn btn-green" id="restore-confirm">↩ 確認恢復上架</button>
        `,
        onMount({ footerEl }) {
          footerEl.querySelector('#restore-cancel')?.addEventListener('click', closeModal);
          footerEl.querySelector('#restore-confirm')?.addEventListener('click', async (e) => {
            e.currentTarget.disabled = true;
            try {
              await dataService.adminRestoreDeletedAttraction(id);
              closeModal();
              showToast(`已恢復「${name}」至探索清單（原選票未自動恢復）。`);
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

function renderSettingsTab(panel) {
  const settings = dataService.getPublicSettings();
  const votingStatus = dataService.getVotingStatus();

  panel.innerHTML = `
    <div class="section-stack">
      <section class="card">
        <h2 style="margin:0 0 12px;font-size:1.12rem;color:var(--color-blue-dark);">⏰ 投票截止時間與開關管理</h2>
        <div class="alert ${votingStatus.isOpen ? 'alert-success' : 'alert-danger'}" style="margin-bottom:14px;">
          <div>
            <strong>目前狀態：${escapeHtml(votingStatus.label)}</strong><br />
            截止時間（${escapeHtml(CONFIG.TIMEZONE_LABEL)}）：<strong>${escapeHtml(formatTaipeiDateTime(settings.deadlineIso))}</strong>
          </div>
        </div>

        <form id="deadline-form" class="form-grid" style="margin-bottom:14px;">
          <div class="field">
            <label for="deadline-input">設定截止日期與時間（臺灣時間 UTC+8）</label>
            <input id="deadline-input" type="datetime-local" class="input" value="${escapeHtml(toTaipeiDateTimeLocalValue(settings.deadlineIso))}" required />
          </div>
          <div><button type="submit" class="btn btn-primary">儲存截止時間</button></div>
        </form>

        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px;">
          <button type="button" class="btn btn-sm btn-soft" data-adj="24">延長 +1 天</button>
          <button type="button" class="btn btn-sm btn-soft" data-adj="72">延長 +3 天</button>
          <button type="button" class="btn btn-sm btn-outline" data-adj="-24">縮短 -1 天</button>
          <button type="button" class="btn btn-sm btn-danger-outline" id="btn-expire-now">設為立即到期（測試用）</button>
        </div>

        <div class="divider"></div>
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;">
          <div>
            <strong>提前關閉 / 重新開放投票</strong>
            <div class="text-small text-muted">關閉後立即停止投票與推薦，重新開放後可繼續操作。</div>
          </div>
          ${settings.manualClosed
            ? `<button type="button" class="btn btn-green" id="btn-reopen">▶ 重新開放投票</button>`
            : `<button type="button" class="btn btn-danger-outline" id="btn-close-early">⏸ 提前關閉投票</button>`}
        </div>
      </section>

      <section class="card">
        <h2 style="margin:0 0 8px;font-size:1.08rem;color:var(--color-blue-dark);">✨ V2.3 / V3.0 智慧景點補全後端設定（選配 Google Apps Script）</h2>
        <p class="text-small text-muted" style="margin-bottom:10px;">
          未設定時，網站會直接使用免費免金鑰的「中文維基百科 + Wikimedia Commons」公開 API；設定您的 GAS Web App 公開網址後，可升級支援 OpenStreetMap 地址、白名單官網 Metadata 擷取與 Gemini 免費文字整理。
        </p>
        <div class="alert alert-warning" style="margin-bottom:12px;">
          <div class="text-small">
            <strong>安全原則：</strong>此處僅填入 GAS Web App 公開網址，<strong>切勿</strong>將任何 Gemini API Key 或密鑰寫入前端。正式公開前請確認 GAS 指令碼屬性 <code>REQUIRE_FIREBASE_AUTH=true</code>，由後端真正驗證 Firebase ID Token。
          </div>
        </div>
        <form id="gas-endpoint-form" class="form-grid" style="margin-bottom:8px;">
          <div class="field">
            <label for="gas-endpoint-input">Google Apps Script Web App 網址（留空即使用免金鑰公開 API）</label>
            <input
              id="gas-endpoint-input"
              type="url"
              class="input"
              placeholder="https://script.google.com/macros/s/.../exec"
              value="${escapeHtml((typeof dataService.isFirebaseMode === 'function' && dataService.isFirebaseMode()) ? (settings.gasEndpoint || '') : getConfiguredGasEndpoint())}"
            />
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:8px;">
            <button type="submit" class="btn btn-sm btn-primary">儲存後端網址</button>
            <button type="button" class="btn btn-sm btn-outline" id="btn-clear-gas">清除（改用免金鑰公開 API）</button>
          </div>
        </form>
      </section>

      ${(typeof dataService.isFirebaseMode === 'function' && dataService.isFirebaseMode()) ? (() => {
        const preview = dataService.getInitialImportPreview();
        return `
          <section class="card" id="admin-official-init-section">
            <h2 style="margin:0 0 8px;font-size:1.08rem;color:var(--color-blue-dark);">📦 正式資料庫初始化（安全匯入 13 個初始景點）</h2>
            <p class="text-small text-muted" style="margin-bottom:10px;">
              可重複執行（Idempotent）且<strong>絕不覆蓋</strong>既有投票、使用者推薦景點、軟刪除狀態或管理設定；初始票數全為 0，25 張圖片維持靜態路徑，絕不匯入任何 Mock 帳號或假票。
            </p>
            <div class="alert alert-info" style="margin-bottom:10px;">
              <div class="text-small">
                預計匯入清單：共 <strong>${preview.totalCount}</strong> 個正式初始景點（台中 ${preview.taichungCount}、彰化 ${preview.changhuaCount}、南投 ${preview.nantouCount}）｜
                資料庫已存在：<strong>${preview.existingCount}</strong> 筆｜尚待建立：<strong>${preview.missingCount}</strong> 筆｜
                全站設定檔（settings/general）：<strong>${preview.settingsExists ? '已建立' : '待建立'}</strong>
              </div>
            </div>
            <details class="dev-panel" style="margin-bottom:10px;">
              <summary>檢視 13 個正式初始景點匯入明細（確認後再點擊匯入）</summary>
              <div class="table-scroll" style="margin-top:8px;">
                <table class="data-table" style="min-width:520px;">
                  <thead>
                    <tr>
                      <th>景點 ID</th>
                      <th>名稱</th>
                      <th>縣市</th>
                      <th>圖片數</th>
                      <th>狀態</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${preview.items.map((it) => `
                      <tr>
                        <td><code>${escapeHtml(it.id)}</code></td>
                        <td><strong>${escapeHtml(it.name)}</strong></td>
                        <td>${escapeHtml(it.county)}</td>
                        <td>${it.photoCount} 張（${it.coverType === 'real' ? '實景照' : 'AI 示意圖'}）</td>
                        <td><span class="badge ${it.alreadyExists ? 'badge-green' : 'badge-yellow'}">${it.alreadyExists ? '已存在（跳過）' : '待建立'}</span></td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            </details>
            <button type="button" class="btn btn-green" id="btn-init-official-13" ${preview.missingCount === 0 && preview.settingsExists ? 'disabled' : ''}>
              ${preview.missingCount === 0 && preview.settingsExists ? '✓ 13 個初始景點與設定皆已就緒' : `🚀 確認安全匯入（補建 ${preview.missingCount} 個景點）`}
            </button>
          </section>
        `;
      })() : `
        <section class="card">
          <h2 style="margin:0 0 8px;font-size:1.08rem;color:var(--color-blue-dark);">🧪 本機 Mock 模擬資料重設</h2>
          <p class="text-small text-muted" style="margin-bottom:10px;">僅影響目前瀏覽器的 localStorage 獨立測試資料（不會影響 Firebase 正式資料庫）。</p>
          <div style="display:flex;flex-wrap:wrap;gap:8px;">
            <button type="button" class="btn btn-sm btn-outline" id="btn-reset-sample">重設為初始範例資料</button>
            <button type="button" class="btn btn-sm btn-danger-outline" id="btn-reset-clean">重設為零票乾淨狀態</button>
          </div>
        </section>
      `}
    </div>
  `;

  panel.querySelector('#deadline-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const iso = fromTaipeiDateTimeLocalValue(panel.querySelector('#deadline-input').value);
    if (!iso) return showToast('請輸入有效日期時間', 'warning');
    try {
      await dataService.adminUpdateVotingSettings({ deadlineIso: iso });
      showToast(`已更新截止時間為 ${formatTaipeiDateTime(iso)}`);
    } catch (err) {
      showToast(err.message, 'warning');
    }
  });

  panel.querySelectorAll('[data-adj]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const next = await dataService.adminQuickAdjustDeadline(Number(btn.getAttribute('data-adj')));
        showToast(`已調整截止時間為 ${formatTaipeiDateTime(next.deadlineIso)}`);
      } catch (err) {
        showToast(err.message, 'warning');
      }
    });
  });

  panel.querySelector('#btn-expire-now')?.addEventListener('click', async () => {
    try {
      await dataService.adminUpdateVotingSettings({ deadlineIso: new Date(Date.now() - 60000).toISOString() });
      showToast('已設為立即到期，可測試截止鎖定效果！', 'warning');
    } catch (err) {
      showToast(err.message, 'warning');
    }
  });

  panel.querySelector('#btn-close-early')?.addEventListener('click', async () => {
    try {
      await dataService.adminUpdateVotingSettings({ manualClosed: true });
      showToast('已提前關閉投票。', 'warning');
    } catch (err) {
      showToast(err.message, 'warning');
    }
  });

  panel.querySelector('#btn-reopen')?.addEventListener('click', async () => {
    try {
      const st = dataService.getVotingStatus();
      if (st.isExpired) {
        await dataService.adminQuickAdjustDeadline(72);
        showToast('已重新開放投票並自動延長 3 天！');
      } else {
        await dataService.adminUpdateVotingSettings({ manualClosed: false });
        showToast('已重新開放投票！');
      }
    } catch (err) {
      showToast(err.message, 'warning');
    }
  });

  panel.querySelector('#gas-endpoint-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const saved = setConfiguredGasEndpoint(panel.querySelector('#gas-endpoint-input').value);
      if (typeof dataService.isFirebaseMode === 'function' && dataService.isFirebaseMode()) {
        await dataService.adminUpdateVotingSettings({ gasEndpoint: saved });
      }
      showToast(saved ? '已儲存 GAS 智慧補全後端網址！' : '已清除 GAS 網址，將使用免費公開資料模式。');
      renderSettingsTab(panel);
    } catch (err) {
      showToast(err.message, 'warning');
    }
  });

  panel.querySelector('#btn-clear-gas')?.addEventListener('click', async () => {
    try {
      setConfiguredGasEndpoint('');
      if (typeof dataService.isFirebaseMode === 'function' && dataService.isFirebaseMode()) {
        await dataService.adminUpdateVotingSettings({ gasEndpoint: '' });
      }
      showToast('已清除 GAS 網址，改回免費公開資料模式。');
      renderSettingsTab(panel);
    } catch (err) {
      showToast(err.message, 'warning');
    }
  });

  panel.querySelector('#btn-init-official-13')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = '⏳ 正在安全匯入 13 個正式初始景點…';
    try {
      const res = await dataService.adminInitializeOfficialAttractions();
      showToast(`✅ 初始化完成！新建 ${res.createdAttractions} 個景點、跳過已存在 ${res.skippedAttractions} 個。`);
      renderSettingsTab(panel);
    } catch (err) {
      btn.disabled = false;
      showToast(err.message, 'warning');
    }
  });

  panel.querySelector('#btn-reset-sample')?.addEventListener('click', () => {
    dataService.adminResetMockData({ mode: 'sample', keepAdmin: true });
    showToast('已重設為本機初始範例資料。');
  });

  panel.querySelector('#btn-reset-clean')?.addEventListener('click', () => {
    dataService.adminResetMockData({ mode: 'clean', keepAdmin: true });
    showToast('已重設為零票乾淨狀態。');
  });
}
