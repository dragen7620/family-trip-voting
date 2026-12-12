/**
 * 第一階段預設模擬參與者與初始範例投票資料（V2.1）
 *
 * 身分設計：
 * - 一般參與者：暱稱 + 匿名 UID（模擬未來 Firebase Anonymous Authentication，不需要 Email）
 * - 管理者：指定 Google 帳號登入（模擬未來 Firebase Google Authentication）
 */

export function getInitialMockUsers() {
  return [
    {
      uid: 'mock-admin-01',
      authType: 'google',
      email: 'admin@familytrip.local',
      displayName: '林主辦（管理員）',
      role: 'admin',
      isDisabled: false,
      firstLoginAt: '2026-12-08T09:00:00+08:00',
      lastLoginAt: '2026-12-11T09:30:00+08:00'
    },
    {
      uid: 'anon-user-01',
      authType: 'anonymous',
      email: '',
      displayName: '小美媽咪',
      role: 'member',
      isDisabled: false,
      firstLoginAt: '2026-12-08T10:15:00+08:00',
      lastLoginAt: '2026-12-10T20:40:00+08:00'
    },
    {
      uid: 'anon-user-02',
      authType: 'anonymous',
      email: '',
      displayName: '大明爸爸',
      role: 'member',
      isDisabled: false,
      firstLoginAt: '2026-12-08T11:20:00+08:00',
      lastLoginAt: '2026-12-10T21:10:00+08:00'
    },
    {
      uid: 'anon-user-03',
      authType: 'anonymous',
      email: '',
      displayName: 'Yuki 阿姨',
      role: 'member',
      isDisabled: false,
      firstLoginAt: '2026-12-09T14:05:00+08:00',
      lastLoginAt: '2026-12-10T18:22:00+08:00'
    },
    {
      uid: 'anon-user-04',
      authType: 'anonymous',
      email: '',
      displayName: 'Kevin 叔叔',
      role: 'member',
      isDisabled: false,
      firstLoginAt: '2026-12-10T08:50:00+08:00',
      lastLoginAt: '2026-12-10T08:50:00+08:00'
    }
  ];
}

/**
 * V2.1 即時投票初始範例（點擊即投票，無草稿欄位；另外區分是否已點擊「我選好了」）
 */
export function getInitialMockVotes() {
  return {
    'mock-admin-01': {
      selectedIds: ['init-tc-01', 'init-tc-02', 'init-ch-07', 'init-nt-11', 'init-nt-13'],
      updatedAt: '2026-12-08T09:20:00+08:00',
      isSelectionConfirmed: true,
      selectionConfirmedAt: '2026-12-08T09:21:00+08:00',
      lastViewedCatalogVersion: 1
    },
    'anon-user-01': {
      selectedIds: ['init-tc-02', 'init-tc-03', 'init-tc-06', 'init-ch-09', 'init-nt-11', 'init-nt-12'],
      updatedAt: '2026-12-08T10:35:00+08:00',
      isSelectionConfirmed: true,
      selectionConfirmedAt: '2026-12-08T10:36:00+08:00',
      lastViewedCatalogVersion: 1
    },
    'anon-user-02': {
      selectedIds: ['init-tc-01', 'init-tc-05', 'init-ch-08', 'init-ch-10', 'init-nt-13'],
      updatedAt: '2026-12-08T11:45:00+08:00',
      isSelectionConfirmed: true,
      selectionConfirmedAt: '2026-12-08T11:46:00+08:00',
      lastViewedCatalogVersion: 1
    },
    'anon-user-03': {
      // 已點擊 3 個景點（即時生效計票），但尚未按「我選好了」
      selectedIds: ['init-tc-04', 'init-ch-07', 'init-nt-11'],
      updatedAt: '2026-12-10T18:20:00+08:00',
      isSelectionConfirmed: false,
      selectionConfirmedAt: null,
      lastViewedCatalogVersion: 1
    },
    'anon-user-04': {
      // 尚未投任何票
      selectedIds: [],
      updatedAt: null,
      isSelectionConfirmed: false,
      selectionConfirmedAt: null,
      lastViewedCatalogVersion: 1
    }
  };
}
