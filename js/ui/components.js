/**
 * V2.1 共用 UI 元件：
 * - 首次開啟暱稱歡迎頁（輸入暱稱 → 開始探險）
 * - 個人冒險檔案與折疊式開發測試切換區（不占用一般使用者主要畫面）
 * - 景點完整 29 欄位詳情彈窗（支援點擊即投票）
 * - 簡潔新景點通知中心
 * - 景點編輯表單（參與者編輯個人推薦 / 管理者編輯全部欄位）
 */

import { CONFIG } from '../config.js';
import { dataService } from '../services/dataService.js';
import { resolvePhotoType, sortPhotosPreferReal } from '../data/initialAttractions.js';
import { escapeHtml } from '../utils/sanitize.js';
import { formatTaipeiDateTime } from '../utils/time.js';

export function showToast(message, type = 'success') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast ${type === 'warning' ? 'toast-warning' : type === 'danger' ? 'toast-danger' : ''}`;
  toast.textContent = message;
  container.appendChild(toast);

  setTimeout(() => {
    toast.remove();
  }, 3000);
}

export function closeModal() {
  const dialog = document.getElementById('app-modal');
  if (dialog && dialog.open) {
    dialog.close();
  }
}

export function openModal({ title, bodyHtml, footerHtml = '', onMount = null }) {
  const dialog = document.getElementById('app-modal');
  const titleEl = document.getElementById('app-modal-title');
  const bodyEl = document.getElementById('app-modal-body');
  const footerEl = document.getElementById('app-modal-footer');
  if (!dialog || !titleEl || !bodyEl || !footerEl) return;

  titleEl.textContent = title;
  bodyEl.innerHTML = bodyHtml;
  footerEl.innerHTML = footerHtml;
  footerEl.hidden = !footerHtml.trim();

  if (!dialog.open) {
    dialog.showModal();
  }
  bodyEl.scrollTop = 0;

  if (typeof onMount === 'function') {
    onMount({ dialog, bodyEl, footerEl });
  }
}

function renderSafeExternalLink(url, label) {
  if (!url) {
    return `<span class="text-muted">${escapeHtml(CONFIG.UNVERIFIED_LABEL)}</span>`;
  }
  return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)} ↗</a>`;
}

/**
 * 首次開啟歡迎頁面：只要輸入名字或暱稱 → 點「開始探險！」即可馬上逛景點投票
 */
export function renderWelcomeOnboarding(container, app) {
  const isFirebase = typeof dataService.isFirebaseMode === 'function' && dataService.isFirebaseMode();
  const accounts = isFirebase ? [] : dataService.listMockAccountsForSwitcher();
  const rawAuth = typeof dataService.getRawFirebaseAuthUser === 'function' ? dataService.getRawFirebaseAuthUser() : null;

  container.innerHTML = `
    <div class="onboarding-wrap">
      <section class="onboarding-card">
        <div class="onboarding-badge" aria-hidden="true">
          <svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="9" />
            <polygon points="16 8 14 14 8 16 10 10 16 8" fill="currentColor" />
          </svg>
        </div>

        <h1 class="onboarding-title">歡迎加入親子冒險！</h1>
        <p class="onboarding-desc">
          一起挑選<strong>中部3天2夜小旅行</strong>最想去的景點吧！<br />
          不用註冊帳號、不用填 Email，輸入暱稱就能馬上點愛心投票（最多 7 個）！
        </p>

        <form id="onboarding-form" class="form-grid" style="text-align:left;">
          <div class="field">
            <label for="onboarding-nickname">你的名字或暱稱 <span class="required">*</span></label>
            <input
              id="onboarding-nickname"
              type="text"
              class="input"
              maxlength="30"
              placeholder="例如：小美媽咪、阿寶爸爸、小宇"
              autocomplete="nickname"
              required
            />
            <span class="hint">
              同一瀏覽器再次開啟時會自動恢復您的投票紀錄；<strong>請固定使用同一支手機與同一個瀏覽器</strong>（注意：LINE 內建瀏覽器與 Chrome／Safari 會視為不同身分，清除瀏覽器資料或換裝置也可能無法恢復原匿名身分，且無法只靠輸入相同暱稱找回他人紀錄）。
            </span>
          </div>
          <button type="submit" id="onboarding-submit-btn" class="btn btn-yellow btn-block" style="font-size:1.04rem;min-height:48px;">
            🧭 開始探險！
          </button>
        </form>

        <div class="divider"></div>

        ${isFirebase ? `
          <!-- 正式雲端模式：僅顯示管理者 Google 登入入口（嚴格不顯示任何本機開發測試模擬帳號） -->
          <details class="dev-panel" style="text-align:left;" ${rawAuth && !rawAuth.isAnonymous ? 'open' : ''}>
            <summary>🔐 主辦人／管理者登入（Google 帳號）</summary>
            <p class="text-small text-muted" style="margin:8px 0;">
              僅經專案擁有者於 Firebase 控制台授權之 Google 帳號可進入管理後台。若在 LINE 內建瀏覽器登入失敗，請改用 Chrome 或 Safari 開啟本網頁。
            </p>
            <button type="button" class="btn btn-sm btn-primary btn-block" id="onboarding-google-admin-btn">
              🔑 使用 Google 帳號登入
            </button>
            ${rawAuth && !rawAuth.isAnonymous ? `
              <div class="alert alert-info" style="margin-top:10px;">
                <div class="text-small" style="word-break:break-all;">
                  已登入 Google 帳號（${escapeHtml(rawAuth.email || rawAuth.displayName)}）<br />
                  您的真實 Firebase UID：<code id="auth-uid-value">${escapeHtml(rawAuth.uid)}</code>
                  <button type="button" class="btn btn-sm btn-soft" id="copy-auth-uid-btn" style="margin-left:6px;">複製 UID</button><br />
                  ${rawAuth.isAdmin
                    ? '<strong style="color:var(--color-green-dark);">✓ 已具備管理者授權</strong>'
                    : '<span class="text-muted">目前尚未取得管理者授權（若您是專案擁有者，請於 Firebase 控制台手動建立 admins/此UID 文件）。</span>'}
                </div>
              </div>
            ` : ''}
          </details>
        ` : `
          <!-- 獨立本機 Mock 模式才顯示開發測試區 -->
          <details class="dev-panel" style="text-align:left;">
            <summary>🔧 開發測試區（本機 Mock 模擬身分快速切換）</summary>
            <p class="text-small text-muted" style="margin:8px 0;">
              目前處於獨立本機 Mock 測試環境，供開發切換不同角色使用。
            </p>
            <div style="display:flex;flex-direction:column;gap:6px;">
              ${accounts.map((acc) => `
                <button type="button" class="account-option" data-dev-login="${escapeHtml(acc.uid)}">
                  <div>
                    <strong>${escapeHtml(acc.displayName)}</strong>
                    <span class="badge ${acc.role === 'admin' ? 'badge-red' : 'badge-blue'}" style="margin-left:5px;">
                      ${acc.role === 'admin' ? '管理者（模擬 Google）' : '模擬參與者'}
                    </span>
                  </div>
                  <span class="text-small text-muted">進入 →</span>
                </button>
              `).join('')}
            </div>
          </details>
        `}
      </section>
    </div>
  `;

  container.querySelector('#onboarding-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = container.querySelector('#onboarding-nickname');
    const btn = container.querySelector('#onboarding-submit-btn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ 正在建立探險身分…';
    }
    try {
      const user = await dataService.startAnonymousAdventure(input.value);
      showToast(`歡迎「${user.displayName}」！出發探索中部親子景點吧！`);
      app.navigate('explore');
    } catch (err) {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '🧭 開始探險！';
      }
      showToast(err.message, 'warning');
    }
  });

  container.querySelector('#onboarding-google-admin-btn')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = '⏳ 正在開啟 Google 登入…';
    try {
      const res = await dataService.loginWithGoogleAdmin();
      showToast(
        res.isAdmin
          ? `歡迎管理者「${res.displayName}」！`
          : `已以 Google 帳號登入（尚未授權管理權限，UID：${res.uid.slice(0, 8)}…）`
      );
      app.navigate(res.isAdmin ? 'admin' : 'explore');
    } catch (err) {
      btn.disabled = false;
      btn.textContent = '🔑 使用 Google 帳號登入';
      showToast(err.message, 'warning');
    }
  });

  container.querySelector('#copy-auth-uid-btn')?.addEventListener('click', async () => {
    const uidText = container.querySelector('#auth-uid-value')?.textContent || '';
    try {
      await navigator.clipboard.writeText(uidText);
      showToast('已複製您的 Firebase UID！');
    } catch {
      showToast('請手動選取並複製 UID。', 'warning');
    }
  });

  container.querySelectorAll('[data-dev-login]').forEach((btn) => {
    btn.addEventListener('click', () => {
      try {
        const { user } = dataService.loginAsMockAccount(btn.getAttribute('data-dev-login'));
        showToast(`已切換測試身分：${user.displayName}`);
        app.navigate('explore');
      } catch (err) {
        showToast(err.message, 'warning');
      }
    });
  });
}

/**
 * 右上角個人身分視窗（修改暱稱 + 收合式開發測試區）
 */
export function openProfileModal(app) {
  const currentUser = dataService.getCurrentUser();
  const isFirebase = typeof dataService.isFirebaseMode === 'function' && dataService.isFirebaseMode();
  const accounts = isFirebase ? [] : dataService.listMockAccountsForSwitcher();

  if (!currentUser) {
    closeModal();
    app.navigate('explore');
    return;
  }

  const bodyHtml = `
    <div class="card" style="background:var(--color-cream);margin-bottom:14px;">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;">
        <div>
          <div style="font-weight:900;font-size:1.05rem;color:var(--color-blue-dark);">
            ${escapeHtml(currentUser.displayName)}
            <span class="badge ${currentUser.role === 'admin' ? 'badge-red' : 'badge-green'}" style="margin-left:4px;">
              ${currentUser.role === 'admin' ? '授權管理者（Google）' : (currentUser.authType === 'google' ? 'Google 參與者' : '匿名冒險者')}
            </span>
          </div>
          <div class="text-small text-muted" style="word-break:break-all;margin-top:3px;">
            識別碼 UID：<code id="profile-uid-code">${escapeHtml(currentUser.uid)}</code>
            <button type="button" class="btn btn-sm btn-soft" id="profile-copy-uid" style="padding:2px 8px;min-height:24px;margin-left:4px;">複製</button>
          </div>
        </div>
      </div>

      ${!currentUser.isDisabled ? `
        <form id="profile-rename-form" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <input type="text" id="profile-rename-input" class="input" style="flex:1 1 170px;" maxlength="30" value="${escapeHtml(currentUser.displayName)}" aria-label="修改顯示暱稱" />
          <button type="submit" class="btn btn-sm btn-primary" id="profile-rename-btn">修改暱稱</button>
        </form>
      ` : `<div class="alert alert-danger">此身分已被管理者停用，目前無法修改資料或投票。</div>`}
    </div>

    <div class="alert alert-info" style="margin-bottom:14px;">
      <div class="text-small">
        <strong>同瀏覽器自動記住身分：</strong>請固定使用同一支手機與同一瀏覽器開啟網站（注意：LINE 內建瀏覽器與 Chrome／Safari 會視為不同身分；若清除瀏覽器資料或換裝置可能無法恢復原匿名身分，且修改暱稱不會改變 UID）。
      </div>
    </div>

    ${isFirebase ? `
      <details class="dev-panel">
        <summary>🔐 主辦人／管理者 Google 登入與帳號管理</summary>
        <p class="text-small text-muted" style="margin:8px 0;">
          僅經 Firebase 控制台授權之 Google 帳號可進入管理後台。一般親友維持匿名登入即可，不需使用 Google 登入。
        </p>
        <div style="display:flex;flex-wrap:wrap;gap:8px;">
          <button type="button" class="btn btn-sm btn-primary" id="profile-google-login-btn">🔑 切換／登入 Google 帳號</button>
          <button type="button" class="btn btn-sm btn-danger-outline" id="profile-logout-btn">登出目前身分</button>
        </div>
      </details>
    ` : `
      <!-- 獨立本機 Mock 模式才顯示開發測試區 -->
      <details class="dev-panel">
        <summary>🔧 開發測試區（本機 Mock 模擬帳號切換／管理者登入）</summary>
        <p class="text-small text-muted" style="margin:8px 0;">
          目前為獨立本機模擬環境，僅供開發測試使用。
        </p>
        <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:10px;">
          ${accounts.map((acc) => {
            const isCurrent = currentUser.uid === acc.uid;
            return `
              <button type="button" class="account-option ${isCurrent ? 'current' : ''}" data-switch-uid="${escapeHtml(acc.uid)}">
                <div>
                  <strong>${escapeHtml(acc.displayName)}</strong>
                  <span class="badge ${acc.role === 'admin' ? 'badge-red' : 'badge-blue'}" style="margin-left:5px;">
                    ${acc.role === 'admin' ? '管理者（模擬 Google）' : '一般參與者'}
                  </span>
                  ${acc.isDisabled ? `<span class="badge badge-red-soft">已停用</span>` : ''}
                </div>
                <span class="badge ${isCurrent ? 'badge-green' : 'badge-cream'}">${isCurrent ? '目前' : '切換'}</span>
              </button>
            `;
          }).join('')}
        </div>
        <button type="button" class="btn btn-sm btn-outline" id="dev-reset-to-onboarding">
          回到「首次開啟輸入暱稱」畫面
        </button>
      </details>
    `}
  `;

  openModal({
    title: '我的冒險檔案',
    bodyHtml,
    footerHtml: `<button type="button" class="btn btn-outline" id="profile-close-btn">關閉</button>`,
    onMount({ bodyEl, footerEl }) {
      footerEl.querySelector('#profile-close-btn')?.addEventListener('click', closeModal);

      bodyEl.querySelector('#profile-copy-uid')?.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(currentUser.uid);
          showToast('已複製 UID！');
        } catch {
          showToast('請手動複製上方 UID。', 'warning');
        }
      });

      bodyEl.querySelector('#profile-rename-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = bodyEl.querySelector('#profile-rename-btn');
        if (btn) btn.disabled = true;
        try {
          const updated = await dataService.updateMyDisplayName(bodyEl.querySelector('#profile-rename-input').value);
          showToast(`已更新暱稱為「${updated.displayName}」！`);
          openProfileModal(app);
        } catch (err) {
          if (btn) btn.disabled = false;
          showToast(err.message, 'warning');
        }
      });

      bodyEl.querySelector('#profile-google-login-btn')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
          const res = await dataService.loginWithGoogleAdmin();
          closeModal();
          showToast(res.isAdmin ? `歡迎管理者「${res.displayName}」！` : `已以 Google 帳號登入（一般參與者身分）`);
          if (res.isAdmin) app.navigate('admin');
        } catch (err) {
          btn.disabled = false;
          showToast(err.message, 'warning');
        }
      });

      bodyEl.querySelector('#profile-logout-btn')?.addEventListener('click', async () => {
        try {
          await dataService.logout();
          closeModal();
          showToast('已安全登出並解除資料連線監聽。');
          app.navigate('explore');
        } catch (err) {
          showToast(err.message, 'warning');
        }
      });

      bodyEl.querySelectorAll('[data-switch-uid]').forEach((btn) => {
        btn.addEventListener('click', () => {
          try {
            const { user } = dataService.loginAsMockAccount(btn.getAttribute('data-switch-uid'));
            closeModal();
            showToast(`已切換為「${user.displayName}」`);
            if (user.role !== 'admin' && app.getCurrentRoute() === 'admin') {
              app.navigate('explore');
            }
          } catch (err) {
            showToast(err.message, 'danger');
          }
        });
      });

      bodyEl.querySelector('#dev-reset-to-onboarding')?.addEventListener('click', async () => {
        await dataService.logout();
        closeModal();
        showToast('已登出目前測試身分，回到首次歡迎畫面。');
        app.navigate('explore');
      });
    }
  });
}

/**
 * 景點完整介紹彈窗（點擊景點卡片開啟，保留全部 29 欄位與即時投票按鈕）
 */
export function openAttractionDetailModal(attractionId, app) {
  const attr = dataService.getAttractionById(attractionId);
  if (!attr) {
    showToast('找不到此景點資料。', 'warning');
    return;
  }

  const currentUser = dataService.getCurrentUser();
  const voteState = dataService.getMyVoteState();
  const votingStatus = dataService.getVotingStatus();
  const isVoted = Boolean(voteState?.selectedIds?.includes(attr.id));
  const canEdit = Boolean(
    currentUser && !currentUser.isDisabled && (currentUser.role === 'admin' || attr.recommendedByUid === currentUser.uid)
  );

  const photos = sortPhotosPreferReal(attr.photos || []);
  const mainPhoto = photos[0];
  const mainPhotoType = resolvePhotoType(mainPhoto);

  const AI_DISCLAIMER_TEXT = 'AI 生成之景點特色示意圖，非實景照片，實際設施以現場及官方資訊為準。';

  const formatPhotoMeta = (photo) => {
    if (!photo) return '';
    const pType = resolvePhotoType(photo);
    if (pType === 'icon_cover') {
      return escapeHtml(photo.source || '系統依景點類型自動產生之圖示式封面（非實景照片，亦非 AI 實景示意圖）');
    }
    if (pType === 'placeholder') {
      return escapeHtml(photo.source || '第一階段系統占位圖（待補合法授權實景照）');
    }
    if (pType === 'ai') {
      return `圖片來源：${escapeHtml(photo.source || 'ChatGPT AI 生成')}${photo.modifications ? ` ｜ ${escapeHtml(photo.modifications)}` : ''}`;
    }
    const parts = [];
    if (photo.author) parts.push(`作者：${escapeHtml(photo.author)}`);
    if (photo.license) {
      parts.push(
        photo.licenseUrl
          ? `授權：<a href="${escapeHtml(photo.licenseUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(photo.license)}</a>`
          : `授權：${escapeHtml(photo.license)}`
      );
    }
    if (photo.sourcePage) {
      parts.push(`<a href="${escapeHtml(photo.sourcePage)}" target="_blank" rel="noopener noreferrer">原始授權頁 ↗</a>`);
    }
    if (photo.modifications) parts.push(`修改紀錄：${escapeHtml(photo.modifications)}`);
    return parts.join(' ｜ ') || escapeHtml(photo.source || '');
  };

  const bodyHtml = `
    <div class="photo-gallery">
      <div class="photo-main">
        <img id="detail-main-photo" src="${escapeHtml(mainPhoto?.url || '')}" alt="${escapeHtml(attr.name)} 照片" />
        <span id="detail-ai-badge" class="ai-image-badge" ${mainPhotoType === 'ai' ? '' : 'hidden'}>AI 示意圖</span>
      </div>
      <div id="detail-ai-disclaimer" class="ai-disclaimer-box" ${mainPhotoType === 'ai' ? '' : 'hidden'}>${AI_DISCLAIMER_TEXT}</div>
      <div class="text-small" style="font-weight:700;color:var(--color-blue-dark);" id="detail-photo-caption">${escapeHtml(mainPhoto?.caption || '')}</div>
      <div class="text-small text-muted" id="detail-photo-credit">${formatPhotoMeta(mainPhoto)}</div>
      ${photos.length > 1 ? `
        <div class="photo-thumbs">
          ${photos.map((p, idx) => `
            <button type="button" class="photo-thumb-btn ${idx === 0 ? 'active' : ''}" data-photo-idx="${idx}" aria-label="檢視第 ${idx + 1} 張照片">
              <img src="${escapeHtml(p.url)}" alt="${escapeHtml(p.caption || `照片 ${idx + 1}`)}" />
            </button>
          `).join('')}
        </div>
      ` : ''}
    </div>

    <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;">
      <span class="badge badge-blue">${escapeHtml(attr.county)}・${escapeHtml(attr.district)}</span>
      <span class="badge badge-cream">${escapeHtml(attr.category)}</span>
      <span class="badge badge-green">${escapeHtml(attr.indoorOutdoor)}</span>
      <span class="badge badge-red">♥ 目前 ${attr.voteCount} 票</span>
      ${attr.isFinalSelected ? `<span class="badge badge-yellow">★ 最終入選</span>` : ''}
      ${!attr.isInitial ? `<span class="badge badge-yellow">參與者推薦</span>` : ''}
    </div>

    <div class="detail-section">
      <h4>基本與親子特色</h4>
      <dl class="detail-dl">
        <div class="detail-row"><dt>景點名稱</dt><dd>${escapeHtml(attr.name)}</dd></div>
        <div class="detail-row"><dt>所在縣市及行政區</dt><dd>${escapeHtml(attr.county)} ${escapeHtml(attr.district)}</dd></div>
        <div class="detail-row"><dt>地址</dt><dd>${escapeHtml(attr.address)}</dd></div>
        <div class="detail-row"><dt>景點類型 / 室內外</dt><dd>${escapeHtml(attr.category)}（${escapeHtml(attr.indoorOutdoor)}）</dd></div>
        <div class="detail-row" style="grid-column:1/-1;"><dt>景點特色</dt><dd>${escapeHtml(attr.highlights)}</dd></div>
        <div class="detail-row" style="grid-column:1/-1;"><dt>主要遊玩設施</dt><dd>${escapeHtml(attr.mainFacilities)}</dd></div>
        ${attr.extraNotes ? `<div class="detail-row" style="grid-column:1/-1;"><dt>其他補充資訊</dt><dd>${escapeHtml(attr.extraNotes)}</dd></div>` : ''}
      </dl>
    </div>

    <div class="detail-section">
      <h4>親子適齡、嬰兒車與便利性</h4>
      <dl class="detail-dl">
        <div class="detail-row"><dt>2 至 5 歲適合程度</dt><dd>${escapeHtml(attr.suitability2to5)}</dd></div>
        <div class="detail-row"><dt>6 至 8 歲適合程度</dt><dd>${escapeHtml(attr.suitability6to8)}</dd></div>
        <div class="detail-row"><dt>9 至 12 歲適合程度</dt><dd>${escapeHtml(attr.suitability9to12)}</dd></div>
        <div class="detail-row"><dt>嬰兒車友善程度</dt><dd>${escapeHtml(attr.strollerFriendly)}</dd></div>
        <div class="detail-row"><dt>開車便利性</dt><dd>${escapeHtml(attr.drivingConvenience)}</dd></div>
        <div class="detail-row"><dt>停車便利性</dt><dd>${escapeHtml(attr.parkingConvenience)}</dd></div>
        <div class="detail-row"><dt>用餐便利性</dt><dd>${escapeHtml(attr.diningConvenience)}</dd></div>
        <div class="detail-row"><dt>雨天適合程度</dt><dd>${escapeHtml(attr.rainyDayFriendly)}</dd></div>
        <div class="detail-row"><dt>建議停留時間</dt><dd>${escapeHtml(attr.suggestedDuration)}</dd></div>
      </dl>
    </div>

    <div class="detail-section">
      <h4>門票、營業時間、停車與餐飲</h4>
      <dl class="detail-dl">
        <div class="detail-row"><dt>門票價格</dt><dd>${escapeHtml(attr.ticketPrice)}</dd></div>
        <div class="detail-row"><dt>營業時間</dt><dd>${escapeHtml(attr.openingHours)}</dd></div>
        <div class="detail-row"><dt>停車場及停車費用</dt><dd>${escapeHtml(attr.parkingInfo)}</dd></div>
        <div class="detail-row"><dt>園區內餐飲資訊</dt><dd>${escapeHtml(attr.inParkDining)}</dd></div>
        <div class="detail-row"><dt>附近用餐資訊</dt><dd>${escapeHtml(attr.nearbyDining)}</dd></div>
      </dl>
    </div>

    <div class="detail-section">
      <h4>參考連結、照片授權與推薦紀錄</h4>
      <dl class="detail-dl">
        <div class="detail-row"><dt>官方網站連結</dt><dd>${renderSafeExternalLink(attr.officialUrl, '前往官方網站')}</dd></div>
        <div class="detail-row"><dt>Google Maps 連結</dt><dd>${renderSafeExternalLink(attr.googleMapsUrl, '在 Google Maps 查看')}</dd></div>
        <div class="detail-row"><dt>網友遊記連結</dt><dd>${renderSafeExternalLink(attr.blogUrl, '查看網友遊記')}</dd></div>
        <div class="detail-row"><dt>資訊查證日期</dt><dd>${escapeHtml(attr.verifiedDate)}</dd></div>
        <div class="detail-row" style="grid-column:1/-1;"><dt>照片來源及授權資訊</dt><dd>${escapeHtml(attr.photoAttribution)}</dd></div>
        ${attr.dataAttribution ? `<div class="detail-row" style="grid-column:1/-1;"><dt>資料來源與授權署名</dt><dd>${escapeHtml(attr.dataAttribution)}</dd></div>` : ''}
        ${Array.isArray(attr.sourceUrls) && attr.sourceUrls.length > 0 ? `
          <div class="detail-row" style="grid-column:1/-1;">
            <dt>查證來源網址</dt>
            <dd>${attr.sourceUrls.map((u, i) => renderSafeExternalLink(u, `參考來源 ${i + 1}`)).join(' ｜ ')}</dd>
          </div>
        ` : ''}
        <div class="detail-row"><dt>推薦者</dt><dd>${escapeHtml(attr.recommendedByName)}</dd></div>
        <div class="detail-row"><dt>推薦時間（臺灣時間）</dt><dd>${escapeHtml(formatTaipeiDateTime(attr.recommendedAt))}</dd></div>
      </dl>
    </div>
  `;

  const footerHtml = `
    ${canEdit ? `<button type="button" class="btn btn-outline" id="detail-edit-btn">編輯景點</button>` : ''}
    ${attr.status === 'active' ? `
      <button type="button" class="btn ${isVoted ? 'btn-danger-outline' : 'btn-red'}" id="detail-vote-btn" ${!votingStatus.isOpen ? 'disabled' : ''}>
        ${!votingStatus.isOpen ? '投票已截止' : (isVoted ? '✓ 已想去（再點一下取消）' : '♥ 我想去（立即 +1 票）')}
      </button>
    ` : ''}
    <button type="button" class="btn btn-outline" id="detail-close-btn">關閉</button>
  `;

  openModal({
    title: attr.name,
    bodyHtml,
    footerHtml,
    onMount({ bodyEl, footerEl }) {
      bodyEl.querySelectorAll('[data-photo-idx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.getAttribute('data-photo-idx'));
          const photo = photos[idx];
          if (!photo) return;
          bodyEl.querySelector('#detail-main-photo').src = photo.url;
          bodyEl.querySelector('#detail-photo-caption').textContent = photo.caption || '';
          const creditEl = bodyEl.querySelector('#detail-photo-credit');
          if (creditEl) creditEl.innerHTML = formatPhotoMeta(photo);
          const isAi = resolvePhotoType(photo) === 'ai';
          const aiBadge = bodyEl.querySelector('#detail-ai-badge');
          const aiDisc = bodyEl.querySelector('#detail-ai-disclaimer');
          if (aiBadge) aiBadge.hidden = !isAi;
          if (aiDisc) aiDisc.hidden = !isAi;
          bodyEl.querySelectorAll('[data-photo-idx]').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
        });
      });

      footerEl.querySelector('#detail-close-btn')?.addEventListener('click', closeModal);

      footerEl.querySelector('#detail-edit-btn')?.addEventListener('click', () => {
        openEditAttractionModal(attr, currentUser.role === 'admin', app);
      });

      footerEl.querySelector('#detail-vote-btn')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        if (btn.disabled) return;
        btn.disabled = true;
        try {
          const res = await dataService.toggleVote(attr.id);
          showToast(
            res.action === 'added'
              ? `♥ 已投票給「${attr.name}」（目前 ${res.voteState.voteCount}/${res.voteState.maxVotes} 顆愛心）`
              : `已取消「${attr.name}」（目前 ${res.voteState.voteCount}/${res.voteState.maxVotes} 顆愛心）`
          );
          openAttractionDetailModal(attr.id, app);
        } catch (err) {
          btn.disabled = false;
          showToast(err.message, 'warning');
        }
      });
    }
  });
}

/**
 * 簡潔新景點通知視窗（不要求重新送出原選票，直接提供前往新景點入口）
 */
export function openNotificationsModal(app) {
  const currentUser = dataService.getCurrentUser();
  if (!currentUser) {
    showToast('請先輸入暱稱開始探險！', 'warning');
    return;
  }

  const notifData = dataService.getMyNotifications();

  const bodyHtml = `
    ${notifData.items.length === 0 ? `
      <div class="empty-state">
        <h3>目前沒有新景點通知</h3>
        <p class="text-small">當有親友推薦新景點時，會在這裡通知您，您原本投過的票都會一直有效喔！</p>
      </div>
    ` : `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:8px;">
        <span class="text-small text-muted">原本投過的景點都持續有效，不用重投喔！</span>
        ${notifData.unreadCount > 0 ? `<button type="button" class="btn btn-sm btn-soft" id="notif-mark-viewed-btn">全部標為已看過</button>` : ''}
      </div>
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${notifData.items.map((n) => {
          if (n.type === 'attraction_withdrawn') {
            return `
              <div class="notif-item ${n.isRead ? '' : 'unread'}">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <span class="badge ${n.isRead ? 'badge-cream' : 'badge-red'}">${n.isRead ? '已讀' : '景點已撤回'}</span>
                  <span class="text-small text-muted">${escapeHtml(formatTaipeiDateTime(n.createdAt))}</span>
                </div>
                <div>
                  <strong>${escapeHtml(n.attractionName)}</strong>（${escapeHtml(n.county)}）已撤回
                  <div class="text-small text-muted">系統已自動取消您對此景點的選票並歸還愛心，您可重新選擇其他景點！</div>
                </div>
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                  <button type="button" class="btn btn-sm btn-yellow" data-notif-reselect="${escapeHtml(n.id)}">前往探索重新選擇 →</button>
                  ${!n.isRead ? `<button type="button" class="btn btn-sm btn-outline" data-notif-read-only="${escapeHtml(n.id)}">標為已讀</button>` : ''}
                </div>
              </div>
            `;
          }
          return `
            <div class="notif-item ${n.isRead ? '' : 'unread'}">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <span class="badge ${n.isRead ? 'badge-cream' : 'badge-red'}">${n.isRead ? '已檢視' : 'NEW 新景點'}</span>
                <span class="text-small text-muted">${escapeHtml(formatTaipeiDateTime(n.createdAt))}</span>
              </div>
              <div>
                <strong>${escapeHtml(n.attractionName)}</strong>（${escapeHtml(n.county)}）
                <div class="text-small text-muted">由 ${escapeHtml(n.recommendedByName)} 推薦</div>
              </div>
              <div>
                ${n.attractionStillActive
                  ? `<button type="button" class="btn btn-sm btn-primary" data-notif-open="${escapeHtml(n.id)}" data-attr-id="${escapeHtml(n.attractionId)}">馬上看看這個景點 →</button>`
                  : `<span class="text-small text-muted">此景點目前已停用或撤回</span>`}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `}
  `;

  openModal({
    title: '新景點提醒',
    bodyHtml,
    footerHtml: `<button type="button" class="btn btn-outline" id="notif-close-btn">關閉</button>`,
    onMount({ bodyEl, footerEl }) {
      footerEl.querySelector('#notif-close-btn')?.addEventListener('click', closeModal);

      bodyEl.querySelector('#notif-mark-viewed-btn')?.addEventListener('click', async () => {
        try {
          await dataService.markNewAttractionsViewed();
          showToast('已標記檢視過最新景點！');
          openNotificationsModal(app);
        } catch (err) {
          showToast(err.message, 'warning');
        }
      });

      bodyEl.querySelectorAll('[data-notif-open]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await dataService.markNotificationRead(btn.getAttribute('data-notif-open'));
          } catch {
            // 不阻礙查看
          }
          openAttractionDetailModal(btn.getAttribute('data-attr-id'), app);
        });
      });

      bodyEl.querySelectorAll('[data-notif-reselect]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await dataService.markNotificationRead(btn.getAttribute('data-notif-reselect'));
          } catch {
            // 不阻礙導覽
          }
          closeModal();
          app.navigate('explore');
        });
      });

      bodyEl.querySelectorAll('[data-notif-read-only]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await dataService.markNotificationRead(btn.getAttribute('data-notif-read-only'));
            openNotificationsModal(app);
          } catch (err) {
            showToast(err.message, 'warning');
          }
        });
      });
    }
  });
}

/**
 * 編輯／新增景點彈窗
 */
export function openEditAttractionModal(attraction, isAdminMode, app) {
  const isCreate = !attraction;
  const data = attraction || {
    name: '',
    county: '台中市',
    district: '',
    address: '',
    category: '其他類型',
    indoorOutdoor: '待查證',
    highlights: '',
    mainFacilities: '',
    suitability2to5: '待查證',
    suitability6to8: '待查證',
    suitability9to12: '待查證',
    drivingConvenience: '待查證',
    parkingConvenience: '待查證',
    diningConvenience: '待查證',
    strollerFriendly: '待查證',
    rainyDayFriendly: '待查證',
    suggestedDuration: '',
    ticketPrice: '',
    openingHours: '',
    parkingInfo: '',
    inParkDining: '',
    nearbyDining: '',
    officialUrl: '',
    googleMapsUrl: '',
    blogUrl: '',
    photoAttribution: '',
    verifiedDate: '',
    recommendReason: '',
    extraNotes: ''
  };

  const renderOptions = (options, current) =>
    options
      .map((opt) => `<option value="${escapeHtml(opt)}" ${opt === current ? 'selected' : ''}>${escapeHtml(opt)}</option>`)
      .join('');

  const bodyHtml = `
    <form id="edit-attraction-form" class="form-grid">
      <div class="form-grid-2">
        <div class="field">
          <label for="ea-name">景點名稱 <span class="required">*</span></label>
          <input id="ea-name" class="input" type="text" required maxlength="80" value="${escapeHtml(data.name)}" />
        </div>
        <div class="field">
          <label for="ea-county">所在縣市 <span class="required">*</span></label>
          <select id="ea-county" class="select">${renderOptions(CONFIG.COUNTIES, data.county)}</select>
        </div>
        <div class="field">
          <label for="ea-district">行政區</label>
          <input id="ea-district" class="input" type="text" maxlength="30" value="${escapeHtml(data.district)}" placeholder="未確認可留空" />
        </div>
        <div class="field">
          <label for="ea-category">景點類型</label>
          <select id="ea-category" class="select">${renderOptions(CONFIG.CATEGORIES, data.category)}</select>
        </div>
        <div class="field">
          <label for="ea-io">室內或戶外</label>
          <select id="ea-io" class="select">${renderOptions(CONFIG.INDOOR_OUTDOOR_OPTIONS, data.indoorOutdoor)}</select>
        </div>
        <div class="field">
          <label for="ea-official">官方網站連結</label>
          <input id="ea-official" class="input" type="url" value="${escapeHtml(data.officialUrl)}" placeholder="https://..." />
        </div>
        <div class="field">
          <label for="ea-maps">Google Maps 連結</label>
          <input id="ea-maps" class="input" type="url" value="${escapeHtml(data.googleMapsUrl)}" placeholder="https://maps.google.com/..." />
        </div>
        <div class="field">
          <label for="ea-blog">網友遊記連結</label>
          <input id="ea-blog" class="input" type="url" value="${escapeHtml(data.blogUrl)}" placeholder="https://..." />
        </div>
      </div>

      <div class="field">
        <label for="ea-reason">景點特色 / 推薦理由</label>
        <textarea id="ea-reason" class="textarea" maxlength="400">${escapeHtml(isAdminMode ? data.highlights : data.recommendReason)}</textarea>
      </div>

      <div class="field">
        <label for="ea-notes">其他補充資訊</label>
        <textarea id="ea-notes" class="textarea" maxlength="600">${escapeHtml(data.extraNotes || '')}</textarea>
      </div>

      ${isAdminMode ? `
        <div class="divider"></div>
        <h4 style="margin:0;color:var(--color-blue-dark);">管理者完整資料欄位（第二階段查證後可逐項補齊）</h4>
        <div class="form-grid-2">
          <div class="field"><label for="ea-address">地址</label><input id="ea-address" class="input" type="text" value="${escapeHtml(data.address)}" /></div>
          <div class="field"><label for="ea-facilities">主要遊玩設施</label><input id="ea-facilities" class="input" type="text" value="${escapeHtml(data.mainFacilities)}" /></div>
          <div class="field"><label for="ea-s25">2 至 5 歲適合程度</label><select id="ea-s25" class="select">${renderOptions(CONFIG.RATING_LEVELS, data.suitability2to5)}</select></div>
          <div class="field"><label for="ea-s68">6 至 8 歲適合程度</label><select id="ea-s68" class="select">${renderOptions(CONFIG.RATING_LEVELS, data.suitability6to8)}</select></div>
          <div class="field"><label for="ea-s912">9 至 12 歲適合程度</label><select id="ea-s912" class="select">${renderOptions(CONFIG.RATING_LEVELS, data.suitability9to12)}</select></div>
          <div class="field"><label for="ea-stroller">嬰兒車友善程度</label><select id="ea-stroller" class="select">${renderOptions(CONFIG.RATING_LEVELS, data.strollerFriendly)}</select></div>
          <div class="field"><label for="ea-drive">開車便利性</label><select id="ea-drive" class="select">${renderOptions(CONFIG.CONVENIENCE_LEVELS, data.drivingConvenience)}</select></div>
          <div class="field"><label for="ea-park">停車便利性</label><select id="ea-park" class="select">${renderOptions(CONFIG.CONVENIENCE_LEVELS, data.parkingConvenience)}</select></div>
          <div class="field"><label for="ea-dine">用餐便利性</label><select id="ea-dine" class="select">${renderOptions(CONFIG.CONVENIENCE_LEVELS, data.diningConvenience)}</select></div>
          <div class="field"><label for="ea-rain">雨天適合程度</label><select id="ea-rain" class="select">${renderOptions(CONFIG.RAINY_DAY_LEVELS, data.rainyDayFriendly)}</select></div>
          <div class="field"><label for="ea-duration">建議停留時間</label><input id="ea-duration" class="input" type="text" value="${escapeHtml(data.suggestedDuration)}" /></div>
          <div class="field"><label for="ea-ticket">門票價格</label><input id="ea-ticket" class="input" type="text" value="${escapeHtml(data.ticketPrice)}" /></div>
          <div class="field"><label for="ea-hours">營業時間</label><input id="ea-hours" class="input" type="text" value="${escapeHtml(data.openingHours)}" /></div>
          <div class="field"><label for="ea-parkinfo">停車場及停車費用</label><input id="ea-parkinfo" class="input" type="text" value="${escapeHtml(data.parkingInfo)}" /></div>
          <div class="field"><label for="ea-inpark">園區內餐飲資訊</label><input id="ea-inpark" class="input" type="text" value="${escapeHtml(data.inParkDining)}" /></div>
          <div class="field"><label for="ea-nearby">附近用餐資訊</label><input id="ea-nearby" class="input" type="text" value="${escapeHtml(data.nearbyDining)}" /></div>
          <div class="field"><label for="ea-verified">資訊查證日期</label><input id="ea-verified" class="input" type="text" value="${escapeHtml(data.verifiedDate)}" /></div>
          <div class="field"><label for="ea-photo-attr">照片來源及授權資訊</label><input id="ea-photo-attr" class="input" type="text" value="${escapeHtml(data.photoAttribution)}" /></div>
        </div>
      ` : ''}
    </form>
  `;

  openModal({
    title: isCreate ? '管理者新增景點' : `編輯景點：${data.name}`,
    bodyHtml,
    footerHtml: `
      <button type="button" class="btn btn-outline" id="ea-cancel-btn">取消</button>
      <button type="submit" form="edit-attraction-form" class="btn btn-primary">${isCreate ? '立即新增並上架' : '儲存變更'}</button>
    `,
    onMount({ bodyEl, footerEl }) {
      footerEl.querySelector('#ea-cancel-btn')?.addEventListener('click', closeModal);

      bodyEl.querySelector('#edit-attraction-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const getVal = (sel) => bodyEl.querySelector(sel)?.value ?? '';
        const payload = {
          name: getVal('#ea-name'),
          county: getVal('#ea-county'),
          district: getVal('#ea-district'),
          category: getVal('#ea-category'),
          indoorOutdoor: getVal('#ea-io'),
          officialUrl: getVal('#ea-official'),
          googleMapsUrl: getVal('#ea-maps'),
          blogUrl: getVal('#ea-blog'),
          recommendReason: getVal('#ea-reason'),
          highlights: getVal('#ea-reason'),
          extraNotes: getVal('#ea-notes')
        };

        if (isAdminMode) {
          Object.assign(payload, {
            address: getVal('#ea-address'),
            mainFacilities: getVal('#ea-facilities'),
            suitability2to5: getVal('#ea-s25'),
            suitability6to8: getVal('#ea-s68'),
            suitability9to12: getVal('#ea-s912'),
            strollerFriendly: getVal('#ea-stroller'),
            drivingConvenience: getVal('#ea-drive'),
            parkingConvenience: getVal('#ea-park'),
            diningConvenience: getVal('#ea-dine'),
            rainyDayFriendly: getVal('#ea-rain'),
            suggestedDuration: getVal('#ea-duration'),
            ticketPrice: getVal('#ea-ticket'),
            openingHours: getVal('#ea-hours'),
            parkingInfo: getVal('#ea-parkinfo'),
            inParkDining: getVal('#ea-inpark'),
            nearbyDining: getVal('#ea-nearby'),
            verifiedDate: getVal('#ea-verified'),
            photoAttribution: getVal('#ea-photo-attr')
          });
        }

        try {
          if (isCreate) {
            const res = await dataService.adminCreateAttraction(payload);
            closeModal();
            showToast(`已新增景點「${res.attraction.name}」並立即上架！`);
          } else if (isAdminMode) {
            await dataService.adminUpdateAttraction(data.id, payload);
            closeModal();
            showToast(`已更新景點「${payload.name}」資料。`);
          } else {
            await dataService.updateMyRecommendedAttraction(data.id, payload);
            closeModal();
            showToast(`已更新您推薦的景點「${payload.name}」。`);
          }
        } catch (err) {
          showToast(err.message, 'warning');
        }
      });
    }
  });
}
