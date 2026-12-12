/**
 * V2.1 探索景點頁面（即首頁！）
 * - 移除繁複 KPI 統計卡片，讓親子旅客一眼看到好玩景點
 * - 主篩選僅保留：全部、台中、彰化、南投、其他
 * - 排序保留：熱門景點、最新推薦（及依縣市）
 * - 進階篩選收納於折疊選單
 * - 手機優先雙欄大圓角卡片，點擊「我想去」立即 +1 票並生效
 */

import { CONFIG } from '../config.js';
import { dataService } from '../services/dataService.js';
import { resolvePhotoType, sortPhotosPreferReal } from '../data/initialAttractions.js';
import { escapeHtml } from '../utils/sanitize.js';
import {
  openAttractionDetailModal,
  showToast
} from './components.js';

const filterState = {
  county: 'all',
  sortBy: 'popular', // 'popular' | 'newest' | 'county'
  showAdvanced: false,
  keyword: '',
  indoorOutdoor: 'all',
  category: 'all',
  ageGroup: 'all',
  strollerFriendly: 'all',
  drivingConvenience: 'all',
  parkingConvenience: 'all',
  diningConvenience: 'all'
};

function matchesAge(attr, ageGroup) {
  if (ageGroup === 'all') return true;
  if (ageGroup === '2to5') return ['非常適合', '適合'].includes(attr.suitability2to5);
  if (ageGroup === '6to8') return ['非常適合', '適合'].includes(attr.suitability6to8);
  if (ageGroup === '9to12') return ['非常適合', '適合'].includes(attr.suitability9to12);
  if (ageGroup === 'unverified') return attr.suitability2to5 === CONFIG.UNVERIFIED_LABEL || attr.suitability2to5 === CONFIG.UNPROVIDED_LABEL;
  return true;
}

function getFilteredAttractions(list) {
  const kw = filterState.keyword.trim().toLowerCase();
  const filtered = list.filter((a) => {
    if (filterState.county !== 'all' && a.county !== filterState.county) return false;
    if (kw) {
      const hay = `${a.name} ${a.county} ${a.category} ${a.highlights} ${a.recommendedByName}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    if (filterState.indoorOutdoor !== 'all' && a.indoorOutdoor !== filterState.indoorOutdoor) return false;
    if (filterState.category !== 'all' && a.category !== filterState.category) return false;
    if (!matchesAge(a, filterState.ageGroup)) return false;
    if (filterState.strollerFriendly !== 'all' && a.strollerFriendly !== filterState.strollerFriendly) return false;
    if (filterState.drivingConvenience !== 'all' && a.drivingConvenience !== filterState.drivingConvenience) return false;
    if (filterState.parkingConvenience !== 'all' && a.parkingConvenience !== filterState.parkingConvenience) return false;
    if (filterState.diningConvenience !== 'all' && a.diningConvenience !== filterState.diningConvenience) return false;
    return true;
  });

  filtered.sort((a, b) => {
    if (filterState.sortBy === 'popular') {
      if (b.voteCount !== a.voteCount) return b.voteCount - a.voteCount;
      return (CONFIG.COUNTY_ORDER[a.county] || 99) - (CONFIG.COUNTY_ORDER[b.county] || 99);
    }
    if (filterState.sortBy === 'newest') {
      const diff = new Date(b.recommendedAt).getTime() - new Date(a.recommendedAt).getTime();
      if (diff !== 0) return diff;
      return b.voteCount - a.voteCount;
    }
    const orderA = CONFIG.COUNTY_ORDER[a.county] || 99;
    const orderB = CONFIG.COUNTY_ORDER[b.county] || 99;
    if (orderA !== orderB) return orderA - orderB;
    return a.name.localeCompare(b.name, 'zh-Hant');
  });

  return filtered;
}

function countAdvancedFilters() {
  let n = 0;
  if (filterState.keyword.trim()) n++;
  if (filterState.indoorOutdoor !== 'all') n++;
  if (filterState.category !== 'all') n++;
  if (filterState.ageGroup !== 'all') n++;
  if (filterState.strollerFriendly !== 'all') n++;
  if (filterState.drivingConvenience !== 'all') n++;
  if (filterState.parkingConvenience !== 'all') n++;
  if (filterState.diningConvenience !== 'all') n++;
  return n;
}

export function renderExplorePage(container, app) {
  const user = dataService.getCurrentUser();
  const votingStatus = dataService.getVotingStatus();
  const voteState = dataService.getMyVoteState();
  const notifData = dataService.getMyNotifications();
  const allAttractions = dataService.getPublicAttractions();
  const filtered = getFilteredAttractions(allAttractions);
  const mySelectedSet = new Set(voteState?.selectedIds || []);
  const advCount = countAdvancedFilters();

  const renderSelectOptions = (options, selected, allLabel = '全部') => {
    const out = [`<option value="all" ${selected === 'all' ? 'selected' : ''}>${allLabel}</option>`];
    for (const opt of options) {
      out.push(`<option value="${escapeHtml(opt)}" ${selected === opt ? 'selected' : ''}>${escapeHtml(opt)}</option>`);
    }
    return out.join('');
  };

  container.innerHTML = `
    <div class="section-stack">
      <!-- 投票截止提示 -->
      ${!votingStatus.isOpen ? `
        <div class="alert alert-danger">
          <div><strong>${escapeHtml(votingStatus.label)}：</strong>目前僅可瀏覽景點介紹，無法再增減選票。</div>
        </div>
      ` : ''}

      <!-- 帳號停用提示 -->
      ${user?.isDisabled ? `
        <div class="alert alert-danger">
          <div>您的身分已被管理者停用，目前僅可瀏覽景點。</div>
        </div>
      ` : ''}

      <!-- 景點撤回選票取消提醒（僅對曾投票給已撤回景點之使用者顯示） -->
      ${notifData.unreadWithdrawals.length > 0 ? `
        <section class="alert alert-warning" aria-label="景點撤回通知">
          <div style="width:100%;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;">
            <div>
              <strong>⚠️ 景點撤回提醒：</strong>
              您先前投票的 ${notifData.unreadWithdrawals.map((w) => `「<strong>${escapeHtml(w.attractionName)}</strong>」`).join('、')} 已被撤回，系統已自動取消該景點選票並歸還愛心，您可以重新選擇其他想去的景點！
            </div>
            <button type="button" class="btn btn-sm btn-outline" id="explore-dismiss-withdraw-btn">知道了</button>
          </div>
        </section>
      ` : ''}

      <!-- 簡潔新景點提醒條（不要求重送原選票，提供直達新景點入口） -->
      ${voteState?.hasUnseenNewAttractions ? `
        <section class="new-spot-banner" aria-label="新景點提醒">
          <div style="font-size:0.9rem;color:#523900;">
            <strong>✨ 有 ${voteState.unseenNewAttractions.length} 個新推薦景點加入囉！</strong>
            <span class="text-small">（原本投過的票一樣有效，不用重投）</span>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;">
            <button type="button" class="btn btn-sm btn-primary" id="explore-jump-new-btn">
              馬上看看「${escapeHtml(voteState.unseenNewAttractions[0].name)}」
            </button>
            <button type="button" class="btn btn-sm btn-outline" id="explore-dismiss-new-btn">知道了</button>
          </div>
        </section>
      ` : ''}

      <!-- 精簡縣市篩選 + 排序 + 折疊式進階篩選 -->
      <section class="explore-toolbar" aria-label="景點篩選與排序">
        <div class="county-pills" role="group" aria-label="縣市篩選">
          <button type="button" class="pill-btn ${filterState.county === 'all' ? 'active' : ''}" data-county="all">全部 (${allAttractions.length})</button>
          ${CONFIG.COUNTIES.map((c) => {
            const shortLabel = CONFIG.COUNTY_SHORT_LABELS[c] || c;
            const count = allAttractions.filter((a) => a.county === c).length;
            if (c === '其他中部縣市' && count === 0 && filterState.county !== c) {
              return `<button type="button" class="pill-btn ${filterState.county === c ? 'active' : ''}" data-county="${escapeHtml(c)}">${escapeHtml(shortLabel)}</button>`;
            }
            return `<button type="button" class="pill-btn ${filterState.county === c ? 'active' : ''}" data-county="${escapeHtml(c)}">${escapeHtml(shortLabel)}${count > 0 ? ` (${count})` : ''}</button>`;
          }).join('')}
        </div>

        <div class="sort-and-adv-row">
          <div class="sort-tabs" role="group" aria-label="景點排序">
            <button type="button" class="sort-tab ${filterState.sortBy === 'popular' ? 'active' : ''}" data-sort="popular">🔥 熱門景點</button>
            <button type="button" class="sort-tab ${filterState.sortBy === 'newest' ? 'active' : ''}" data-sort="newest">🆕 最新推薦</button>
            <button type="button" class="sort-tab ${filterState.sortBy === 'county' ? 'active' : ''}" data-sort="county">📍 依縣市</button>
          </div>

          <div style="display:flex;gap:6px;align-items:center;">
            <button type="button" class="btn btn-sm btn-outline" id="toggle-adv-btn">
              ${filterState.showAdvanced ? '收合進階篩選 ▲' : `進階篩選${advCount > 0 ? ` (${advCount})` : ''} ▾`}
            </button>
            ${advCount > 0 ? `<button type="button" class="btn btn-sm btn-soft" id="clear-adv-btn">清除</button>` : ''}
          </div>
        </div>

        ${filterState.showAdvanced ? `
          <div class="adv-filter-panel">
            <input type="search" id="adv-keyword" class="input" value="${escapeHtml(filterState.keyword)}" placeholder="搜尋景點名稱或關鍵字…" aria-label="搜尋景點" />
            <div class="filter-grid">
              <div class="filter-item">
                <label for="adv-io">室內或戶外</label>
                <select id="adv-io" class="select">${renderSelectOptions(CONFIG.INDOOR_OUTDOOR_OPTIONS, filterState.indoorOutdoor)}</select>
              </div>
              <div class="filter-item">
                <label for="adv-cat">景點類型</label>
                <select id="adv-cat" class="select">${renderSelectOptions(CONFIG.CATEGORIES, filterState.category)}</select>
              </div>
              <div class="filter-item">
                <label for="adv-age">適合年齡</label>
                <select id="adv-age" class="select">
                  <option value="all" ${filterState.ageGroup === 'all' ? 'selected' : ''}>全部年齡</option>
                  <option value="2to5" ${filterState.ageGroup === '2to5' ? 'selected' : ''}>適合 2～5 歲</option>
                  <option value="6to8" ${filterState.ageGroup === '6to8' ? 'selected' : ''}>適合 6～8 歲</option>
                  <option value="9to12" ${filterState.ageGroup === '9to12' ? 'selected' : ''}>適合 9～12 歲</option>
                  <option value="unverified" ${filterState.ageGroup === 'unverified' ? 'selected' : ''}>待查證</option>
                </select>
              </div>
              <div class="filter-item">
                <label for="adv-stroller">嬰兒車友善</label>
                <select id="adv-stroller" class="select">${renderSelectOptions(CONFIG.RATING_LEVELS, filterState.strollerFriendly)}</select>
              </div>
              <div class="filter-item">
                <label for="adv-drive">開車便利性</label>
                <select id="adv-drive" class="select">${renderSelectOptions(CONFIG.CONVENIENCE_LEVELS, filterState.drivingConvenience)}</select>
              </div>
              <div class="filter-item">
                <label for="adv-park">停車便利性</label>
                <select id="adv-park" class="select">${renderSelectOptions(CONFIG.CONVENIENCE_LEVELS, filterState.parkingConvenience)}</select>
              </div>
              <div class="filter-item">
                <label for="adv-dine">用餐便利性</label>
                <select id="adv-dine" class="select">${renderSelectOptions(CONFIG.CONVENIENCE_LEVELS, filterState.diningConvenience)}</select>
              </div>
            </div>
          </div>
        ` : ''}
      </section>

      <!-- 景點圖文卡片（手機雙欄／窄螢幕單欄／桌機三欄） -->
      ${filtered.length === 0 ? (() => {
        const conn = typeof dataService.getConnectionStatus === 'function' ? dataService.getConnectionStatus() : null;
        if (conn?.isFirebaseMode && allAttractions.length === 0) {
          return `
            <div class="empty-state">
              <h3>${conn.state === 'permission_denied' ? '🔒 Cloud Firestore 安全規則保護中' : '📦 正式資料庫尚未匯入初始景點'}</h3>
              <p class="text-small">
                ${conn.state === 'permission_denied'
                  ? '目前正式 Firebase 安全規則維持預設拒絕（等待 V3.0-B 確認部署），本模式不會偷偷切換為本機模擬資料。'
                  : '目前已連線至 Firebase 雲端，請由授權管理者於「管理後台 → 截止時間與系統設定」執行「安全匯入 13 個初始景點」。'}
              </p>
            </div>
          `;
        }
        return `
          <div class="empty-state">
            <h3>這個條件目前沒有景點喔</h3>
            <p class="text-small">試試看切換其他縣市，或按下按鈕瀏覽全部候選景點！</p>
            <button type="button" class="btn btn-primary" id="empty-show-all-btn">顯示全部景點</button>
          </div>
        `;
      })() : `
        <section class="attractions-grid" aria-label="候選景點清單">
          ${filtered.map((attr) => {
            const isVoted = mySelectedSet.has(attr.id);
            const shortCounty = CONFIG.COUNTY_SHORT_LABELS[attr.county] || attr.county;
            const orderedPhotos = sortPhotosPreferReal(attr.photos || []);
            const coverPhoto = orderedPhotos[0];
            const thumb = coverPhoto?.url || '';
            const isAiCover = resolvePhotoType(coverPhoto) === 'ai';
            const shortFeature = attr.shortFeature || attr.highlights || CONFIG.UNPROVIDED_LABEL;
            const familyTag = attr.familyHighlight || `${attr.category}・${attr.indoorOutdoor}`;

            return `
              <article class="attraction-card ${isVoted ? 'is-voted' : ''}">
                <div class="attraction-thumb" data-open-detail="${escapeHtml(attr.id)}" role="button" tabindex="0" aria-label="查看 ${escapeHtml(attr.name)} 完整介紹">
                  <img src="${escapeHtml(thumb)}" alt="${escapeHtml(attr.name)}" loading="lazy" />
                  <div class="thumb-top-left">
                    <span class="badge badge-blue">${escapeHtml(shortCounty)}</span>
                  </div>
                  <div class="thumb-top-right">
                    ${attr.isNewBadge ? `<span class="new-pill">NEW</span>` : ''}
                    ${attr.isFinalSelected ? `<span class="badge badge-yellow">★ 入選</span>` : ''}
                  </div>
                  <span class="vote-live-chip">♥ ${attr.voteCount} 票</span>
                  ${isAiCover ? `<span class="ai-image-badge">AI 示意圖</span>` : ''}
                </div>

                <div class="attraction-body" data-open-detail="${escapeHtml(attr.id)}">
                  <h2 class="attraction-title">${escapeHtml(attr.name)}</h2>
                  <p class="attraction-feature">${escapeHtml(shortFeature)}</p>
                  <div class="attraction-family-tag">${escapeHtml(familyTag)}</div>
                </div>

                <div class="attraction-footer">
                  <button
                    type="button"
                    class="btn vote-toggle-btn ${isVoted ? 'btn-red' : 'btn-yellow'}"
                    data-vote-id="${escapeHtml(attr.id)}"
                    ${!votingStatus.isOpen || user?.isDisabled ? 'disabled' : ''}
                  >
                    ${!votingStatus.isOpen ? '已截止' : (isVoted ? '✓ 已想去' : '♥ 我想去')}
                  </button>
                </div>
              </article>
            `;
          }).join('')}
        </section>
      `}
    </div>
  `;

  const rerender = () => renderExplorePage(container, app);

  container.querySelector('#explore-dismiss-withdraw-btn')?.addEventListener('click', async () => {
    try {
      await dataService.markWithdrawalNotificationsRead();
    } catch (err) {
      showToast(err.message, 'warning');
    }
  });

  // 新景點快捷前往
  container.querySelector('#explore-jump-new-btn')?.addEventListener('click', async () => {
    const firstNew = voteState?.unseenNewAttractions?.[0];
    try {
      await dataService.markNewAttractionsViewed();
    } catch {
      // 不阻礙查看景點
    }
    if (firstNew) {
      openAttractionDetailModal(firstNew.id, app);
    }
  });

  container.querySelector('#explore-dismiss-new-btn')?.addEventListener('click', async () => {
    try {
      await dataService.markNewAttractionsViewed();
    } catch (err) {
      showToast(err.message, 'warning');
    }
  });

  // 縣市主篩選
  container.querySelectorAll('[data-county]').forEach((btn) => {
    btn.addEventListener('click', () => {
      filterState.county = btn.getAttribute('data-county');
      rerender();
    });
  });

  // 排序切換
  container.querySelectorAll('[data-sort]').forEach((btn) => {
    btn.addEventListener('click', () => {
      filterState.sortBy = btn.getAttribute('data-sort');
      rerender();
    });
  });

  // 進階篩選展開與綁定
  container.querySelector('#toggle-adv-btn')?.addEventListener('click', () => {
    filterState.showAdvanced = !filterState.showAdvanced;
    rerender();
  });

  const resetAdvanced = () => {
    filterState.keyword = '';
    filterState.indoorOutdoor = 'all';
    filterState.category = 'all';
    filterState.ageGroup = 'all';
    filterState.strollerFriendly = 'all';
    filterState.drivingConvenience = 'all';
    filterState.parkingConvenience = 'all';
    filterState.diningConvenience = 'all';
  };

  container.querySelector('#clear-adv-btn')?.addEventListener('click', () => {
    resetAdvanced();
    rerender();
  });

  container.querySelector('#empty-show-all-btn')?.addEventListener('click', () => {
    filterState.county = 'all';
    resetAdvanced();
    rerender();
  });

  container.querySelector('#adv-keyword')?.addEventListener('input', (e) => {
    filterState.keyword = e.target.value;
    const pos = e.target.selectionStart;
    rerender();
    const next = container.querySelector('#adv-keyword');
    if (next) {
      next.focus();
      next.setSelectionRange(pos, pos);
    }
  });

  const bindSel = (sel, key) => {
    container.querySelector(sel)?.addEventListener('change', (e) => {
      filterState[key] = e.target.value;
      rerender();
    });
  };
  bindSel('#adv-io', 'indoorOutdoor');
  bindSel('#adv-cat', 'category');
  bindSel('#adv-age', 'ageGroup');
  bindSel('#adv-stroller', 'strollerFriendly');
  bindSel('#adv-drive', 'drivingConvenience');
  bindSel('#adv-park', 'parkingConvenience');
  bindSel('#adv-dine', 'diningConvenience');

  // 點擊卡片開啟完整 29 欄位介紹彈窗
  container.querySelectorAll('[data-open-detail]').forEach((el) => {
    const handler = () => openAttractionDetailModal(el.getAttribute('data-open-detail'), app);
    el.addEventListener('click', handler);
    if (el.getAttribute('role') === 'button') {
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handler();
        }
      });
    }
  });

  // 點擊「我想去」立即投票／再次點擊立即取消（等待雲端交易成功才提示，絕不假裝成功）
  container.querySelectorAll('[data-vote-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      const id = btn.getAttribute('data-vote-id');
      const prevLabel = btn.textContent;
      btn.disabled = true;
      btn.textContent = '同步中…';
      try {
        const res = await dataService.toggleVote(id);
        showToast(
          res.action === 'added'
            ? `♥ 已投「${res.attractionName}」（${res.voteState.voteCount}/${res.voteState.maxVotes} 顆愛心）`
            : `已取消「${res.attractionName}」（${res.voteState.voteCount}/${res.voteState.maxVotes} 顆愛心）`
        );
      } catch (err) {
        btn.disabled = false;
        btn.textContent = prevLabel;
        showToast(err.message, 'warning');
      }
    });
  });
}
