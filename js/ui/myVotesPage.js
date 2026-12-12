/**
 * V2.1 我的投票頁面（冒險背包風格）
 * - 只顯示自己已選擇的景點（點擊即生效，無草稿／正式送出兩階段）
 * - 提供非強制性的「我選好了！」按鈕，不鎖定選票；後續修改選票會自動更新確認狀態
 */

import { dataService } from '../services/dataService.js';
import { escapeHtml } from '../utils/sanitize.js';
import { formatTaipeiDateTime } from '../utils/time.js';
import { openAttractionDetailModal, showToast } from './components.js';

export function renderMyVotesPage(container, app) {
  const user = dataService.getCurrentUser();
  const votingStatus = dataService.getVotingStatus();
  const voteState = dataService.getMyVoteState();
  const allAttractions = dataService.getPublicAttractions();
  const attrMap = new Map(allAttractions.map((a) => [a.id, a]));
  const selectedAttractions = (voteState?.selectedIds || [])
    .map((id) => attrMap.get(id))
    .filter(Boolean);

  container.innerHTML = `
    <div class="section-stack">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;">
        <div>
          <h1 style="margin:0 0 2px;font-size:1.38rem;color:var(--color-blue-dark);">🎒 我的投票清單</h1>
          <p class="text-small text-muted" style="margin:0;">
            ${escapeHtml(user?.displayName || '')} 目前已選 <strong>${selectedAttractions.length} / ${voteState?.maxVotes || 7}</strong> 個景點（點「我想去」就會即時計算，不用額外送出喔！）
          </p>
        </div>
        <button type="button" class="btn btn-sm btn-outline" data-nav="explore">＋ 繼續逛景點</button>
      </div>

      ${!votingStatus.isOpen ? `
        <div class="alert alert-danger">
          <div><strong>${escapeHtml(votingStatus.label)}：</strong>目前無法再修改選票，以下為您已投的景點紀錄。</div>
        </div>
      ` : ''}

      ${selectedAttractions.length === 0 ? `
        <div class="empty-state">
          <h3>你的冒險背包還是空的！</h3>
          <p class="text-small">去「探索景點」點選想去的地點，最多可以選 7 個（不必投滿喔）～</p>
          <button type="button" class="btn btn-yellow" data-nav="explore">🧭 前往探索景點</button>
        </div>
      ` : `
        <!-- 已選景點列表 -->
        <div style="display:flex;flex-direction:column;gap:10px;">
          ${selectedAttractions.map((attr) => `
            <div class="my-vote-item">
              <img
                class="my-vote-thumb"
                src="${escapeHtml(attr.photos?.[0]?.url || '')}"
                alt="${escapeHtml(attr.name)}"
                data-open-detail="${escapeHtml(attr.id)}"
              />
              <div style="flex:1 1 auto;min-width:0;cursor:pointer;" data-open-detail="${escapeHtml(attr.id)}">
                <div style="font-weight:900;color:var(--color-blue-dark);font-size:0.98rem;">
                  ${escapeHtml(attr.name)}
                </div>
                <div class="text-small text-muted" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:2px;">
                  <span>${escapeHtml(attr.county)}</span>
                  <span>・♥ 目前 ${attr.voteCount} 票</span>
                  ${attr.isFinalSelected ? `<span class="badge badge-yellow">★ 入選</span>` : ''}
                </div>
              </div>
              <button
                type="button"
                class="btn btn-sm btn-danger-outline"
                data-cancel-vote="${escapeHtml(attr.id)}"
                ${!votingStatus.isOpen || user?.isDisabled ? 'disabled' : ''}
              >
                取消
              </button>
            </div>
          `).join('')}
        </div>

        <!-- 非強制性的「我選好了」確認按鈕（不鎖定選票、不影響效力） -->
        <section class="confirm-done-box" aria-label="完成挑選確認">
          <div style="flex:1 1 240px;">
            ${voteState.isSelectionConfirmed ? `
              <div style="font-weight:900;color:var(--color-green-dark);font-size:1.02rem;margin-bottom:3px;">
                ✅ 已幫你標記「我選好了！」
              </div>
              <div class="text-small" style="color:#2D5E33;">
                確認時間：${escapeHtml(formatTaipeiDateTime(voteState.selectionConfirmedAt))}。截止前如果改變心意，隨時還是可以自由增減景點喔！
              </div>
            ` : `
              <div style="font-weight:900;color:var(--color-blue-dark);font-size:1rem;margin-bottom:3px;">
                挑選差不多了嗎？（選填回報）
              </div>
              <div class="text-small text-muted">
                你選的景點都已經即時算票囉！按一下「我選好了」可以讓主辦人知道你挑完了（不會鎖住，截止前隨時還能改）。
              </div>
            `}
          </div>
          ${voteState.isSelectionConfirmed ? `
            <span class="badge badge-green" style="padding:7px 14px;font-size:0.86rem;">✓ 主辦人已收到完成狀態</span>
          ` : `
            <button
              type="button"
              class="btn btn-green"
              id="confirm-done-btn"
              ${!votingStatus.isOpen || user?.isDisabled ? 'disabled' : ''}
            >
              ✓ 我選好了！
            </button>
          `}
        </section>
      `}
    </div>
  `;

  container.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => app.navigate(btn.getAttribute('data-nav')));
  });

  container.querySelectorAll('[data-open-detail]').forEach((el) => {
    el.addEventListener('click', () => openAttractionDetailModal(el.getAttribute('data-open-detail'), app));
  });

  container.querySelectorAll('[data-cancel-vote]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        const res = await dataService.toggleVote(btn.getAttribute('data-cancel-vote'));
        showToast(`已取消「${res.attractionName}」`);
      } catch (err) {
        btn.disabled = false;
        showToast(err.message, 'warning');
      }
    });
  });

  container.querySelector('#confirm-done-btn')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      await dataService.confirmMySelectionDone();
      showToast('🎉 太棒了！已更新為「我選好了」（截止前隨時仍可修改喔）');
    } catch (err) {
      btn.disabled = false;
      showToast(err.message, 'warning');
    }
  });
}
