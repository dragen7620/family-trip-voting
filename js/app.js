/**
 * V2.1 應用程式主控制器
 * - 一般使用者底部／頂部導覽只保留 3 個主要功能：探索景點、我的投票、推薦景點
 * - 首頁直接進入探索景點（首次未輸入暱稱時顯示一步式「開始探險」歡迎頁）
 * - 頂部顯示 7 顆愛心計票條與精簡截止倒數
 * - 管理後台入口僅對管理者顯示
 */

import { CONFIG } from './config.js';
import { dataService } from './services/dataService.js';
import { renderExplorePage } from './ui/explorePage.js';
import { renderMyVotesPage } from './ui/myVotesPage.js';
import { renderRecommendPage } from './ui/recommendPage.js';
import { renderAdminPage } from './ui/adminPage.js';
import {
  renderWelcomeOnboarding,
  openProfileModal,
  openNotificationsModal,
  closeModal
} from './ui/components.js';

const BASE_NAV_ITEMS = [
  {
    id: 'explore',
    label: '探索景點',
    // 冒險地圖／指南針圖示
    icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21 3 6"/><line x1="9" y1="3" x2="9" y2="18"/><line x1="15" y1="6" x2="15" y2="21"/></svg>`
  },
  {
    id: 'recommend',
    label: '推薦景點',
    // 星星加號圖示
    icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></svg>`
  },
  {
    id: 'my-votes',
    label: '我的投票',
    // 愛心背包圖示
    icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/></svg>`
  }
];

const ADMIN_NAV_ITEM = {
  id: 'admin',
  label: '管理後台',
  isAdmin: true,
  icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M18 20V10M12 20V4M6 20v-6"/></svg>`
};

const VALID_ROUTES = new Set(['explore', 'my-votes', 'recommend', 'admin']);

let currentRoute = 'explore';
let lastVotingOpenState = null;

function parseRouteFromHash() {
  const raw = window.location.hash.replace(/^#\/?/, '').trim();
  // 首頁與舊版 results 路徑統一導回探索景點
  if (!raw || raw === 'home' || raw === 'results') return 'explore';
  return VALID_ROUTES.has(raw) ? raw : 'explore';
}

function getVisibleNavItems() {
  const user = dataService.getCurrentUser();
  return user?.role === 'admin' ? [...BASE_NAV_ITEMS, ADMIN_NAV_ITEM] : [...BASE_NAV_ITEMS];
}

function renderHeartStrip() {
  const user = dataService.getCurrentUser();
  const wrap = document.getElementById('heart-bar-wrap');
  const iconsEl = document.getElementById('hearts-icons');
  const countEl = document.getElementById('hearts-count-text');
  if (!wrap || !iconsEl || !countEl) return;

  if (!user) {
    wrap.hidden = true;
    return;
  }

  const voteState = dataService.getMyVoteState();
  const maxVotes = voteState?.maxVotes || CONFIG.MAX_VOTES;
  const count = voteState?.voteCount || 0;

  wrap.hidden = false;
  let heartsHtml = '';
  for (let i = 0; i < maxVotes; i++) {
    const filled = i < count;
    heartsHtml += `
      <svg class="heart-icon ${filled ? 'filled' : 'empty'}" viewBox="0 0 24 24" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2.3" aria-hidden="true">
        <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>
      </svg>
    `;
  }
  iconsEl.innerHTML = heartsHtml;
  countEl.textContent = `${count}/${maxVotes}`;
  updateDeadlineChip();
}

function updateDeadlineChip() {
  const chip = document.getElementById('header-deadline-chip');
  if (!chip) return;
  const st = dataService.getVotingStatus();
  if (!st.isOpen) {
    chip.className = 'deadline-chip closed';
    chip.textContent = `⏸ ${st.label}`;
    return;
  }
  const cd = st.countdown;
  chip.className = 'deadline-chip';
  if (cd.days > 0) {
    chip.textContent = `⏰ 剩 ${cd.days}天 ${cd.hours}時 ${String(cd.minutes).padStart(2, '0')}分`;
  } else {
    chip.textContent = `⏰ 剩 ${cd.hours}時 ${String(cd.minutes).padStart(2, '0')}分 ${String(cd.seconds).padStart(2, '0')}秒`;
  }
}

function renderChrome() {
  const user = dataService.getCurrentUser();
  const voteState = dataService.getMyVoteState();
  const notif = dataService.getMyNotifications();
  const items = getVisibleNavItems();

  // 桌機頂部導覽（首次歡迎頁時隱藏）
  const desktopNav = document.getElementById('desktop-nav');
  if (desktopNav) {
    desktopNav.hidden = !user;
    desktopNav.innerHTML = user
      ? items.map((item) => `
          <button
            type="button"
            class="nav-link ${item.id === currentRoute ? 'active' : ''} ${item.isAdmin ? 'nav-admin' : ''}"
            data-route="${item.id}"
            aria-current="${item.id === currentRoute ? 'page' : 'false'}"
          >
            ${item.label}
          </button>
        `).join('')
      : '';
  }

  // 手機底部 3 項導覽列（首次歡迎頁時隱藏）
  const mobileNav = document.getElementById('mobile-bottom-nav');
  if (mobileNav) {
    mobileNav.hidden = !user;
    mobileNav.innerHTML = user
      ? items.map((item) => {
          const voteBadge = item.id === 'my-votes' && (voteState?.voteCount || 0) > 0
            ? `<span class="bottom-nav-badge">${voteState.voteCount}</span>`
            : '';
          return `
            <button
              type="button"
              class="bottom-nav-item ${item.id === currentRoute ? 'active' : ''} ${item.isAdmin ? 'nav-admin' : ''}"
              data-route="${item.id}"
              aria-current="${item.id === currentRoute ? 'page' : 'false'}"
            >
              <span aria-hidden="true">${item.icon}</span>
              <span>${item.label}</span>
              ${voteBadge}
            </button>
          `;
        }).join('')
      : '';
  }

  // 通知鈴鐺紅點
  const notifBtn = document.getElementById('notif-bell-btn');
  const notifBadge = document.getElementById('notif-badge');
  if (notifBtn && notifBadge) {
    notifBtn.hidden = !user;
    const count = notif.unreadCount;
    notifBadge.hidden = count === 0;
    notifBadge.textContent = count > 99 ? '99+' : String(count);
  }

  // 右上角個人暱稱按鈕
  const avatarEl = document.getElementById('account-avatar');
  const nameEl = document.getElementById('account-name');
  if (avatarEl && nameEl) {
    if (user) {
      avatarEl.textContent = user.displayName.slice(0, 1);
      avatarEl.className = `account-avatar ${user.role === 'admin' ? 'is-admin' : ''}`;
      nameEl.textContent = user.displayName;
    } else {
      avatarEl.textContent = '探';
      avatarEl.className = 'account-avatar';
      nameEl.textContent = '開始探險';
    }
  }

  renderHeartStrip();

  document.querySelectorAll('[data-route]').forEach((btn) => {
    btn.addEventListener('click', () => app.navigate(btn.getAttribute('data-route')));
  });
}

function renderConnectionBanner() {
  const banner = document.getElementById('connection-status-banner');
  const pill = document.getElementById('conn-pill');
  const text = document.getElementById('conn-text');
  if (!banner || !pill || !text) return;

  const status = typeof dataService.getConnectionStatus === 'function'
    ? dataService.getConnectionStatus()
    : { isFirebaseMode: false, mode: 'mock', state: 'connected', message: '本機模擬模式' };

  banner.className = 'mock-banner';
  if (!status.isFirebaseMode) {
    pill.textContent = '本機 Mock 開發模式';
    text.innerHTML = '獨立測試環境：資料存於此瀏覽器 <code>localStorage</code>，與正式 Firebase 資料庫完全隔離。';
    return;
  }

  if (status.state === 'connected') {
    banner.classList.add('conn-ok');
    pill.textContent = status.mode === 'emulator' ? 'V3.0 Emulator 模式' : 'V3.0 Firebase 雲端';
    text.textContent = status.message || '已即時連線至 Cloud Firestore';
  } else if (status.state === 'initializing') {
    pill.textContent = status.mode === 'emulator' ? 'V3.0 Emulator' : 'V3.0 雲端連線中';
    text.textContent = status.message || '正在連線至 Firebase…';
  } else {
    banner.classList.add('conn-error');
    pill.textContent =
      status.state === 'permission_denied'
        ? '權限保護中'
        : status.state === 'quota_exceeded'
          ? '免費額度上限'
          : status.state === 'offline'
            ? '離線模式'
            : '連線異常';
    text.textContent = status.message || '無法連線至雲端資料庫（不會自動切換至本機模擬模式）';
  }
}

function renderCurrentPage() {
  const main = document.getElementById('app-main');
  if (!main) return;

  renderConnectionBanner();
  renderChrome();
  const conn = typeof dataService.getConnectionStatus === 'function' ? dataService.getConnectionStatus() : { authReady: true };
  if (conn.isFirebaseMode && !conn.authReady) {
    main.innerHTML = `
      <div class="empty-state" style="margin-top:24px;">
        <h3>🧭 正在連線至親子冒險地圖…</h3>
        <p class="text-small text-muted">正在恢復您的身分與即時投票資料，請稍候片刻。</p>
      </div>
    `;
    return;
  }

  const user = dataService.getCurrentUser();

  // 首次開啟網站尚未設定暱稱：顯示一步式「輸入暱稱 → 開始探險」畫面
  if (!user) {
    renderWelcomeOnboarding(main, app);
    return;
  }

  // 已被管理者軟刪除（移除）的參與者再次開啟網站時，絕不自動恢復身分或重新計入統計
  if (user.isDisabled) {
    const shortUid = String(user.uid || '').slice(0, 8);
    main.innerHTML = `
      <div class="welcome-wrap">
        <section class="welcome-card" style="text-align:center;">
          <div class="welcome-badge" aria-hidden="true" style="background:var(--color-red-soft);color:var(--color-red-dark);">🚫</div>
          <h1 style="margin:0 0 10px;font-size:1.35rem;color:var(--color-blue-dark);">此參與者紀錄已由管理者移除</h1>
          <p class="text-small" style="color:var(--color-text-muted);line-height:1.7;margin:0 0 14px;">
            您此瀏覽器原本的匿名紀錄（<strong>${user.displayName ? user.displayName.replace(/[<>&"']/g, '') : '匿名參與者'}</strong>，UID 簡碼 <code>#${shortUid}</code>）已被管理者移出本次參與者統計。<br />
            為維持統計正確，系統不會自動恢復此紀錄；如需恢復請聯繫主辦人，或登出後以全新身分參與投票。
          </p>
          <button type="button" id="removed-user-logout-btn" class="btn btn-primary" style="width:100%;">
            登出此已移除身分
          </button>
        </section>
      </div>
    `;
    main.querySelector('#removed-user-logout-btn')?.addEventListener('click', async () => {
      await dataService.logout();
      app.navigate('explore');
    });
    return;
  }

  switch (currentRoute) {
    case 'explore':
      renderExplorePage(main, app);
      break;
    case 'my-votes':
      renderMyVotesPage(main, app);
      break;
    case 'recommend':
      renderRecommendPage(main, app);
      break;
    case 'admin':
      renderAdminPage(main, app);
      break;
    default:
      renderExplorePage(main, app);
  }
}

const app = {
  getCurrentRoute() {
    return currentRoute;
  },
  navigate(route) {
    const target = VALID_ROUTES.has(route) ? route : 'explore';
    currentRoute = target;
    if (window.location.hash !== `#${target}`) {
      window.location.hash = `#${target}`;
    } else {
      renderCurrentPage();
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  },
  rerender() {
    renderCurrentPage();
  }
};

async function init() {
  currentRoute = parseRouteFromHash();
  lastVotingOpenState = dataService.getVotingStatus().isOpen;

  document.querySelectorAll('.site-header [data-nav]').forEach((el) => {
    el.addEventListener('click', () => app.navigate(el.getAttribute('data-nav')));
  });
  document.getElementById('heart-bar-btn')?.addEventListener('click', () => app.navigate('my-votes'));
  document.getElementById('notif-bell-btn')?.addEventListener('click', () => openNotificationsModal(app));
  document.getElementById('account-switch-btn')?.addEventListener('click', () => openProfileModal(app));

  const dialog = document.getElementById('app-modal');
  document.getElementById('app-modal-close')?.addEventListener('click', closeModal);
  dialog?.addEventListener('click', (e) => {
    if (e.target === dialog) closeModal();
  });

  window.addEventListener('hashchange', () => {
    currentRoute = parseRouteFromHash();
    renderCurrentPage();
  });

  dataService.subscribe(() => {
    renderCurrentPage();
  });

  setInterval(() => {
    const isNowOpen = dataService.getVotingStatus().isOpen;
    if (isNowOpen !== lastVotingOpenState) {
      lastVotingOpenState = isNowOpen;
      renderCurrentPage();
      return;
    }
    updateDeadlineChip();
  }, 1000);

  renderCurrentPage();
  if (typeof dataService.init === 'function') {
    await dataService.init();
  }
  renderCurrentPage();

  window.__FAMILY_TRIP_APP__ = {
    mode: CONFIG.RUNTIME_MODE,
    provider: CONFIG.DATA_PROVIDER,
    version: CONFIG.APP_VERSION
  };
}

document.addEventListener('DOMContentLoaded', init);
