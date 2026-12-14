/**
 * V2.1 第一階段自動化驗證測試腳本
 * 執行方式：node tests/phase1-verification.mjs
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG } from '../js/config.js';
import {
  MockStorageAdapter,
  migrateV2ToV3State,
  migrateV3ToV4State,
  migrateV4ToV5State,
  mergeAttractionContent,
  syncInitialAttractionsContent
} from '../js/services/mockStorageAdapter.js';
import { FirebaseCloudAdapter } from '../js/services/firebaseAdapter.js';
import {
  getInitialAttractions,
  resolvePhotoType,
  sortPhotosPreferReal
} from '../js/data/initialAttractions.js';
import {
  analyzeRecommendationInput,
  scoreCandidateMatch,
  setConfiguredGasEndpoint
} from '../js/services/enrichmentService.js';
import { buildIconCoverPhotos } from '../js/utils/placeholder.js';
import {
  validateImageUploadInput,
  validateCompressedImageOutput,
  estimateDataUrlBinaryBytes,
  computeBoundedDimensions,
  compressWithRenderer,
  buildUploadedPhotoRecord,
  isSafePhotoUrl
} from '../js/utils/imageUpload.js';
import { buildCrossTabCsv } from '../js/utils/csv.js';
import { escapeHtml, sanitizeUrl } from '../js/utils/sanitize.js';

class MemoryStorage {
  constructor() {
    this.map = new Map();
  }
  getItem(k) {
    return this.map.has(k) ? this.map.get(k) : null;
  }
  setItem(k, v) {
    this.map.set(k, String(v));
  }
  removeItem(k) {
    this.map.delete(k);
  }
}

const results = [];
async function runTest(id, title, fn) {
  try {
    await fn();
    results.push({ id, title, pass: true });
    console.log(`✅ [測試 ${String(id).padStart(2, '0')}] ${title}`);
  } catch (err) {
    results.push({ id, title, pass: false, error: err.message });
    console.error(`❌ [測試 ${String(id).padStart(2, '0')}] ${title}\n   原因：${err.message}`);
  }
}

const mem = new MemoryStorage();
const svc = new MockStorageAdapter(mem, 'test_v21_key', { legacyStorageKey: null });

// 測試 01：13 個初始景點正確顯示且排除名單不納入
await runTest(1, '13個初始景點正確顯示（台中6、彰化4、南投3，排除名單未納入）', () => {
  const attrs = svc.getPublicAttractions();
  assert.equal(attrs.length, 13);
  const counties = { '台中市': 0, '彰化縣': 0, '南投縣': 0 };
  for (const a of attrs) counties[a.county] = (counties[a.county] || 0) + 1;
  assert.equal(counties['台中市'], 6);
  assert.equal(counties['彰化縣'], 4);
  assert.equal(counties['南投縣'], 3);

  const excluded = [
    '今夜星辰休閒農場', '鹿芝谷生態景觀園區', '九族文化村', '廣興紙寮',
    '埔里鯉魚潭', '溪頭自然教育園區', '百果山探索樂園', '車埕林班道'
  ];
  for (const ex of excluded) {
    assert.ok(!attrs.some((a) => a.name === ex), `不應包含排除景點：${ex}`);
  }
});

// 測試 02：首次開啟為未設定暱稱狀態，輸入暱稱即可建立匿名 UID 並進入網站（免 Email/密碼）
let newAnonUid = null;
await runTest(2, '首次輸入暱稱自動建立匿名身分（免 Email 與密碼，支援修改暱稱）', () => {
  assert.equal(svc.getCurrentUser(), null, '首次開啟應為 null 引導輸入暱稱');
  const u = svc.startAnonymousAdventure('阿寶媽咪');
  newAnonUid = u.uid;
  assert.equal(u.authType, 'anonymous');
  assert.equal(u.email, '');
  assert.equal(u.role, 'member');
  assert.equal(u.displayName, '阿寶媽咪');

  const renamed = svc.updateMyDisplayName('阿寶媽咪2號');
  assert.equal(renamed.displayName, '阿寶媽咪2號');
  assert.equal(renamed.uid, newAnonUid, '改暱稱不得改變匿名 UID');
});

// 測試 03：點擊「我想去」立即 +1 票生效，再點一次立即取消（無草稿兩階段）
await runTest(3, '點擊「我想去」立即加 1 票並生效，再點一次立即取消', () => {
  const attrs = svc.getPublicAttractions();
  const target = attrs[0];
  const beforeVotes = target.voteCount;

  const r1 = svc.toggleVote(target.id);
  assert.equal(r1.action, 'added');
  assert.equal(r1.attractionVoteCount, beforeVotes + 1);
  assert.equal(svc.getAttractionById(target.id).voteCount, beforeVotes + 1);

  const r2 = svc.toggleVote(target.id);
  assert.equal(r2.action, 'removed');
  assert.equal(r2.attractionVoteCount, beforeVotes);
  assert.equal(svc.getAttractionById(target.id).voteCount, beforeVotes);
});

// 測試 04 & 05：每人最多投 7 票，第 8 票阻擋；不必投滿 7 票即生效
await runTest(4, '每人最多投 7 個不同景點，無法投第 8 個', () => {
  const attrs = svc.getPublicAttractions();
  for (let i = 0; i < 7; i++) {
    svc.toggleVote(attrs[i].id);
  }
  assert.equal(svc.getMyVoteState().voteCount, 7);
  assert.throws(() => svc.toggleVote(attrs[7].id), /已經選滿 7 個景點/);
  assert.equal(svc.getMyVoteState().voteCount, 7);
});

await runTest(5, '不必投滿 7 票即立即計入有效票數', () => {
  svc.loginAsMockAccount('anon-user-04'); // Kevin 叔叔（原本 0 票）
  const attrs = svc.getPublicAttractions();
  const c0 = attrs[0].voteCount;
  svc.toggleVote(attrs[0].id);
  svc.toggleVote(attrs[1].id);
  assert.equal(svc.getMyVoteState().voteCount, 2);
  assert.equal(svc.getAttractionById(attrs[0].id).voteCount, c0 + 1);
});

// 測試 06：「我選好了」不鎖定選票；確認後修改選票自動更新完成確認狀態
await runTest(6, '「我選好了」不影響選票效力且不鎖定，修改選票後自動更新確認狀態', () => {
  const confirmed = svc.confirmMySelectionDone();
  assert.equal(confirmed.isSelectionConfirmed, true);
  assert.equal(confirmed.voteCount, 2);

  // 確認後仍可自由修改選票，且修改後自動重設 isSelectionConfirmed = false
  const attrs = svc.getPublicAttractions();
  svc.toggleVote(attrs[2].id);
  const afterEdit = svc.getMyVoteState();
  assert.equal(afterEdit.voteCount, 3);
  assert.equal(afterEdit.isSelectionConfirmed, false);
});

// 測試 07：不同參與者選票互相獨立
await runTest(7, '不同參與者選票互相獨立', () => {
  svc.loginAsMockAccount('anon-user-01');
  const u1Ids = [...svc.getMyVoteState().selectedIds];
  svc.loginAsMockAccount('anon-user-02');
  const u2Ids = [...svc.getMyVoteState().selectedIds];
  assert.notDeepEqual(u1Ids, u2Ids);
});

// 測試 08：單一輸入框自動解析（支援名稱、推薦文字、Google Maps/官網/遊記網址，阻擋不安全協定，未確認欄位標示待查證）
await runTest(8, '單一輸入框基礎解析（網址分類、縣市偵測、阻擋惡意協定、未確認資訊標示待查證）', async () => {
  const res = await analyzeRecommendationInput(
    '高美濕地木棧道，台中看夕陽抓小螃蟹很棒 https://maps.google.com/?q=高美濕地',
    { offlineOnly: true }
  );
  assert.equal(res.mode, 'offline_manual_fallback');
  assert.equal(res.draft.name, '高美濕地木棧道');
  assert.equal(res.draft.county, '台中市');
  assert.equal(res.draft.ticketPrice, CONFIG.UNVERIFIED_LABEL);
  assert.ok(res.draft.googleMapsUrl.includes('maps.google.com'));

  // 阻擋 javascript: 惡意協定
  await assert.rejects(
    () => analyzeRecommendationInput('測試 javascript:alert(1)', { offlineOnly: true }),
    /不安全的連結/
  );
});

// 測試 09 & 10：推薦景點免審核直接上架、不占 7 票額度、不自動投票，並顯示 NEW 標記與簡潔提醒
let newRecId = null;
await runTest(9, '推薦景點直接上架免審核、不占 7 票額度、不自動投票', () => {
  svc.loginAsMockAccount(newAnonUid); // 已經投滿 7 票仍可推薦！
  assert.equal(svc.getMyVoteState().voteCount, 7);
  const beforeLen = svc.getPublicAttractions().length;
  const res = svc.recommendAttraction({
    name: '高美濕地木棧道',
    county: '台中市',
    recommendReason: '看夕陽很棒'
  });
  newRecId = res.attraction.id;
  assert.equal(svc.getPublicAttractions().length, beforeLen + 1);
  assert.equal(res.attraction.isNewBadge, true);
  assert.equal(svc.getAttractionById(newRecId).voteCount, 0, '推薦不應自動投票');
  assert.equal(svc.getMyVoteState().voteCount, 7, '推薦不應占用 7 票額度');
});

await runTest(10, '新景點提醒已投票者、不影響原有選票，並可追蹤已檢視狀態', () => {
  svc.loginAsMockAccount('anon-user-01'); // 小美媽咪（原有 6 票）
  const st = svc.getMyVoteState();
  assert.equal(st.voteCount, 6, '原選票持續有效');
  assert.equal(st.hasUnseenNewAttractions, true, '應提示尚未檢視新景點');
  assert.ok(svc.getMyNotifications().unreadCount >= 1);

  svc.markNewAttractionsViewed();
  assert.equal(svc.getMyVoteState().hasUnseenNewAttractions, false);
  assert.equal(svc.getMyNotifications().unreadCount, 0);
});

// 測試 11 & 12：截止／關閉投票後禁止修改與推薦，重新開放後恢復
await runTest(11, '投票截止或提前關閉後禁止修改選票與推薦新景點', () => {
  svc.loginAsMockAccount('mock-admin-01');
  svc.adminUpdateVotingSettings({ manualClosed: true });

  svc.loginAsMockAccount('anon-user-01');
  assert.throws(() => svc.toggleVote(newRecId), /投票已截止或關閉/);
  assert.throws(() => svc.recommendAttraction({ name: '截止測試', county: '彰化縣' }), /停止投票/);
});

await runTest(12, '重新開放投票後可繼續投票', () => {
  svc.loginAsMockAccount('mock-admin-01');
  svc.adminUpdateVotingSettings({ manualClosed: false });

  svc.loginAsMockAccount('anon-user-01');
  const res = svc.toggleVote(newRecId);
  assert.equal(res.action, 'added');
  assert.equal(res.voteState.voteCount, 7);
});

// 測試 13 & 14：整體統計集中管理後台，一般使用者禁止存取管理統計與他人明細
await runTest(13, '管理後台可檢視完整統計（含已確認人數、尚未檢視新景點人數）、排行榜與 LINE 通知文字', () => {
  svc.loginAsMockAccount('mock-admin-01');
  const dash = svc.adminGetDashboardStats();
  assert.ok(dash.summary.participantCount >= 6);
  assert.ok(dash.summary.votedUserCount >= 4);
  assert.ok(dash.summary.confirmedUserCount >= 2);
  assert.ok(dash.summary.unseenNewAttractionsUserCount >= 1);
  assert.equal(dash.ranking.length, 14);

  const lineMsg = svc.adminBuildLineNotificationText({ type: 'new_attractions' });
  assert.ok(lineMsg.includes('高美濕地木棧道'));
});

await runTest(14, '一般匿名使用者禁止呼叫管理後台統計與參與者明細 API', () => {
  svc.loginAsMockAccount('anon-user-01');
  assert.throws(() => svc.adminGetDashboardStats(), /權限不足/);
  assert.throws(() => svc.adminGetParticipants(), /權限不足/);
  assert.throws(() => svc.adminGetCrossTabMatrix(), /權限不足/);
  assert.throws(() => svc.adminBuildLineNotificationText(), /權限不足/);
});

// 測試 15：UTF-8 BOM CSV 匯出正常
await runTest(15, '交叉統計表 CSV 匯出正常（UTF-8 BOM、勾選符號、區分未投票與未選、總計列）', () => {
  svc.loginAsMockAccount('mock-admin-01');
  // 新增一位尚未投票的匿名參與者確認「未投票」欄位
  svc.startAnonymousAdventure('還沒投的新朋友');
  svc.loginAsMockAccount('mock-admin-01');
  const matrix = svc.adminGetCrossTabMatrix();
  const csv = buildCrossTabCsv(matrix);
  assert.ok(csv.startsWith('\uFEFF'), '必須包含 UTF-8 BOM');
  assert.ok(csv.includes('✓'));
  assert.ok(csv.includes('未投票'));
  assert.ok(csv.includes('－'));
  assert.ok(csv.includes('個人有效票數'));
});

// 測試 16：舊版 V2.0 資料（含草稿與正式選票）安全轉換至 V2.1，絕不重複計票
await runTest(16, '舊版 V2.0 草稿與正式選票安全轉換至 V2.1（僅繼承正式選票、隔離草稿、不重複計票）', () => {
  const v2MockState = {
    schemaVersion: 2,
    currentUserUid: 'u1',
    catalogVersion: 2,
    settings: { deadlineIso: new Date(Date.now() + 86400000).toISOString(), manualClosed: false, maxVotes: 7 },
    users: [
      { uid: 'u1', email: 'u1@test.local', displayName: '正式投票者', role: 'member', isDisabled: false },
      { uid: 'u2', email: 'u2@test.local', displayName: '只有草稿者', role: 'member', isDisabled: false }
    ],
    attractions: [
      { id: 'a1', name: '景點1', county: '台中市', status: 'active', isInitial: true, photos: [{ isPlaceholder: true }] },
      { id: 'a2', name: '景點2', county: '彰化縣', status: 'active', isInitial: true, photos: [{ isPlaceholder: true }] }
    ],
    votes: {
      // u1 有重複 ID 在 submittedIds，且 draftIds 多了一個未送出項目 a2
      u1: { submittedIds: ['a1', 'a1'], submittedAt: '2026-12-10T10:00:00Z', draftIds: ['a1', 'a2'], confirmedCatalogVersion: 1 },
      // u2 只有未送出草稿，從未正式投票
      u2: { submittedIds: [], submittedAt: null, draftIds: ['a1', 'a2'], confirmedCatalogVersion: 0 }
    }
  };

  const migrated = migrateV2ToV3State(v2MockState);
  assert.equal(migrated.schemaVersion, 3);
  assert.deepEqual(migrated.votes.u1.selectedIds, ['a1'], '應去重並僅保留已正式送出之選票，排除未送出草稿');
  assert.deepEqual(migrated.votes.u2.selectedIds, [], '舊版未送出草稿不得被誤算為有效票');
  assert.equal(migrated.users[0].email, '', '一般參與者不應保留 Email');
});

// 測試 17：輸入安全防護（XSS 逸出與惡意協定阻擋）
await runTest(17, 'XSS 逸出與惡意連結過濾', () => {
  assert.equal(escapeHtml('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
  assert.equal(sanitizeUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeUrl('https://example.com'), 'https://example.com/');
});

// 測試 18：重新整理網頁後自動辨識既有匿名身分與選票資料
await runTest(18, '重新整理瀏覽器後自動辨識既有身分並完整保留選票與推薦景點', () => {
  svc.loginAsMockAccount(newAnonUid);
  const reloaded = new MockStorageAdapter(mem, 'test_v21_key', { legacyStorageKey: null });
  assert.equal(reloaded.getCurrentUser().uid, newAnonUid);
  assert.equal(reloaded.getCurrentUser().displayName, '阿寶媽咪2號');
  assert.equal(reloaded.getMyVoteState().voteCount, 7);
  assert.equal(reloaded.getPublicAttractions().length, 14);
});

// 測試 19：V2.2.1 13 個初始景點欄位允許值、安全網址、16 張真實照與 9 張 AI 示意圖檔驗證
await runTest(19, 'V2.2.1 13個景點資料格式、16張真實照與9張AI示意圖（imageType 分類與授權）驗證', () => {
  const list = getInitialAttractions();
  assert.equal(list.length, 13);
  const expectedIds = [
    'init-tc-01', 'init-tc-02', 'init-tc-03', 'init-tc-04', 'init-tc-05', 'init-tc-06',
    'init-ch-07', 'init-ch-08', 'init-ch-09', 'init-ch-10',
    'init-nt-11', 'init-nt-12', 'init-nt-13'
  ];
  assert.deepEqual(list.map((a) => a.id), expectedIds);

  let realPhotoCount = 0;
  let aiPhotoCount = 0;
  for (const a of list) {
    assert.ok(CONFIG.COUNTIES.includes(a.county), `無效縣市：${a.county}`);
    assert.ok(CONFIG.CATEGORIES.includes(a.category), `無效類型：${a.category}`);
    assert.ok(CONFIG.INDOOR_OUTDOOR_OPTIONS.includes(a.indoorOutdoor), `無效室內外：${a.indoorOutdoor}`);
    for (const k of ['suitability2to5', 'suitability6to8', 'suitability9to12', 'strollerFriendly']) {
      assert.ok(CONFIG.RATING_LEVELS.includes(a[k]), `${a.id}.${k} 非允許評等：${a[k]}`);
    }
    for (const k of ['drivingConvenience', 'parkingConvenience', 'diningConvenience']) {
      assert.ok(CONFIG.CONVENIENCE_LEVELS.includes(a[k]), `${a.id}.${k} 非允許便利性：${a[k]}`);
    }
    assert.ok(CONFIG.RAINY_DAY_LEVELS.includes(a.rainyDayFriendly), `${a.id} 雨天評等無效`);
    for (const u of [a.officialUrl, a.googleMapsUrl, a.blogUrl]) {
      if (u) assert.notEqual(sanitizeUrl(u), null, `${a.id} 網址不安全：${u}`);
    }
    assert.ok(a.photos.length >= 1, `${a.id} 必須至少有 1 張封面圖片`);
    assert.equal(a.photos[0].isPlaceholder, false, `${a.id} 封面不應再為占位圖`);

    for (const p of a.photos) {
      const pType = resolvePhotoType(p);
      assert.ok(['real', 'ai', 'placeholder'].includes(pType));
      const absPath = path.resolve(process.cwd(), p.url.replace(/^\.\//, ''));
      assert.ok(fs.existsSync(absPath), `找不到本機圖片檔：${absPath}`);
      assert.ok(fs.statSync(absPath).size > 5000, `本機圖片檔過小：${absPath}`);

      if (pType === 'real') {
        realPhotoCount += 1;
        assert.equal(p.isPlaceholder, false);
        assert.ok(p.author && p.license && p.sourcePage && p.modifications, `${a.id} 真實照片缺少授權中繼資料`);
      } else if (pType === 'ai') {
        aiPhotoCount += 1;
        assert.equal(p.isPlaceholder, false, 'AI 示意圖須設 isPlaceholder: false');
        assert.equal(p.imageType, 'ai', 'AI 示意圖不得歸類為 real');
        assert.equal(p.source, 'ChatGPT AI 生成');
        assert.ok(p.disclaimer && p.disclaimer.includes('非實景照片'));
      }
    }
  }
  assert.equal(realPhotoCount, 16, '應有 16 張已驗證授權真實照片');
  assert.equal(aiPhotoCount, 9, '應有 9 張 AI 景點示意圖');
});

// 測試 20：空白欄位、待查證欄位、空照片陣列與真實照優先權保護
await runTest(20, 'mergeAttractionContent 與真實照優先權：AI 圖不覆寫真實照、真實照優先當封面', () => {
  const existing = {
    id: 'init-tc-01',
    name: '麗寶樂園',
    address: '台中市后里區福容路8號',
    ticketPrice: '成人899元',
    isFinalSelected: true,
    status: 'active',
    photos: [{ url: './assets/images/init-tc-01/03.jpg', imageType: 'real', isPlaceholder: false, caption: '摩天輪' }]
  };
  const incomingPartial = {
    id: 'init-tc-01',
    name: '麗寶樂園',
    address: '待查證',
    ticketPrice: '',
    isFinalSelected: false,
    status: 'disabled',
    photos: [{ url: './assets/images/init-tc-01/ai-01.jpg', imageType: 'ai', isPlaceholder: false, source: 'ChatGPT AI 生成' }]
  };
  const merged = mergeAttractionContent(existing, incomingPartial);
  assert.equal(merged.address, '台中市后里區福容路8號', '待查證不得覆寫既有地址');
  assert.equal(merged.ticketPrice, '成人899元', '空白不得覆寫既有票價');
  assert.equal(merged.isFinalSelected, true, '不得覆寫最終入選狀態');
  assert.equal(merged.status, 'active', '不得覆寫停用／啟用狀態');
  assert.equal(merged.photos[0].imageType, 'real', 'AI 示意圖絕不得覆寫既有真實照片');

  // 真實照片排序優先當封面
  const mixed = sortPhotosPreferReal([
    { url: './ai.jpg', imageType: 'ai', isPlaceholder: false },
    { url: './placeholder.svg', imageType: 'placeholder', isPlaceholder: true },
    { url: './real.jpg', imageType: 'real', isPlaceholder: false }
  ]);
  assert.equal(mixed[0].imageType, 'real', '未來取得真實照片時須優先作為封面');
  assert.equal(mixed[1].imageType, 'ai');
  assert.equal(mixed[2].imageType, 'placeholder');

  // 既有資料相容性：無 imageType 欄位時可正確推斷
  assert.equal(resolvePhotoType({ isPlaceholder: true }), 'placeholder');
  assert.equal(resolvePhotoType({ isPlaceholder: false }), 'real');
});

// 測試 21：CONTENT_VERSION = 3 自動同步既有 localStorage：9 處占位圖升級為 AI 圖，保留投票與推薦景點
await runTest(21, 'CONTENT_VERSION = 3 自動同步：保留 16 張真實照與投票紀錄，9 處占位圖升級為 AI 示意圖', () => {
  assert.equal(CONFIG.CONTENT_VERSION, 3);
  const memSync = new MemoryStorage();
  const oldV22State = {
    schemaVersion: 3,
    contentVersion: 2,
    currentUserUid: 'anon-user-01',
    settings: { deadlineIso: '2026-12-25T21:00:00+08:00', manualClosed: false, maxVotes: 7 },
    catalogVersion: 2,
    catalogHistory: [],
    users: [{ uid: 'anon-user-01', authType: 'anonymous', email: '', displayName: '小美媽咪', role: 'member', isDisabled: false }],
    attractions: [
      { id: 'init-tc-01', name: '麗寶樂園', county: '台中市', isInitial: true, status: 'active', isFinalSelected: true, photos: [{ url: './assets/images/init-tc-01/03.jpg', isPlaceholder: false }] },
      { id: 'init-tc-06', name: '異想新樂園', county: '台中市', isInitial: true, status: 'active', isFinalSelected: true, photos: [{ url: 'data:image/svg+xml;...', isPlaceholder: true }] },
      { id: 'init-nt-11', name: '妮娜巧克力夢想城堡', county: '南投縣', isInitial: true, status: 'active', isFinalSelected: false, photos: [{ url: 'data:image/svg+xml;...', isPlaceholder: true }] },
      { id: 'rec-user-custom', name: '親友私房秘境', county: '南投縣', isInitial: false, status: 'active', isFinalSelected: false, recommendedByUid: 'anon-user-01', recommendedByName: '小美媽咪', photos: [{ isPlaceholder: true }] }
    ],
    votes: {
      'anon-user-01': { selectedIds: ['init-tc-06', 'rec-user-custom'], updatedAt: '2026-12-11T10:00:00Z', isSelectionConfirmed: true, selectionConfirmedAt: '2026-12-11T10:05:00Z', lastViewedCatalogVersion: 2 }
    },
    notifications: []
  };
  memSync.setItem('test_sync_v3_key', JSON.stringify(oldV22State));

  const syncedAdapter = new MockStorageAdapter(memSync, 'test_sync_v3_key', { legacyStorageKey: null });
  const tc01 = syncedAdapter.getAttractionById('init-tc-01');
  const tc06 = syncedAdapter.getAttractionById('init-tc-06');
  const nt11 = syncedAdapter.getAttractionById('init-nt-11');
  const custom = syncedAdapter.getAttractionById('rec-user-custom');

  assert.equal(tc01.photos.length, 4, '麗寶樂園保留 4 張真實照片');
  assert.equal(tc01.photos[0].imageType, 'real');
  assert.equal(tc06.photos[0].imageType, 'ai', '異想新樂園應升級為 AI 示意圖');
  assert.equal(tc06.photos[0].isPlaceholder, false);
  assert.equal(tc06.isFinalSelected, true, '應保留既有最終入選標記');
  assert.equal(nt11.photos[0].imageType, 'ai', '妮娜巧克力應升級為 AI 示意圖');
  assert.ok(custom && custom.name === '親友私房秘境', '使用者推薦景點應完整保留');
  assert.deepEqual(syncedAdapter.getMyVoteState().selectedIds, ['init-tc-06', 'rec-user-custom'], '投票紀錄應完整保留');
  assert.equal(syncedAdapter.getPublicSettings().deadlineIso, '2026-12-25T21:00:00+08:00', '管理截止設定應完整保留');
});

// 測試 22：本人軟刪除推薦景點＋投票連動＋取消「我選好了」＋通知曾投票者
let softDeletedRecId = null;
await runTest(22, '本人軟刪除推薦景點：同步取消該景點選票、保留其他選票、取消我選好了、通知受影響投票者', () => {
  // 由 anon-user-02（大明爸爸）推薦新景點
  svc.loginAsMockAccount('anon-user-02');
  const created = svc.recommendAttraction({
    name: '撤回測試祕境農場',
    county: '南投縣',
    recommendReason: '測試撤回連動'
  });
  softDeletedRecId = created.attraction.id;

  // 讓 anon-user-03（Yuki 阿姨）投票給這個新景點並按下「我選好了！」
  svc.loginAsMockAccount('anon-user-03');
  const yukiBeforeCount = svc.getMyVoteState().voteCount;
  svc.toggleVote(softDeletedRecId);
  svc.confirmMySelectionDone();
  assert.equal(svc.getMyVoteState().voteCount, yukiBeforeCount + 1);
  assert.equal(svc.getMyVoteState().isSelectionConfirmed, true);

  // 原推薦者（大明爸爸）軟刪除該景點
  svc.loginAsMockAccount('anon-user-02');
  const delRes = svc.softDeleteRecommendedAttraction(softDeletedRecId);
  assert.equal(delRes.attraction.status, 'deleted');
  assert.equal(delRes.attraction.id, softDeletedRecId, '軟刪除須保留原唯一 ID');
  assert.equal(delRes.attraction.deletedByUid, 'anon-user-02');
  assert.ok(delRes.attraction.deletedAt);
  assert.equal(delRes.cancelledVoteCount, 1);
  assert.equal(delRes.notifiedVoterCount, 1);

  // 不再出現在探索清單與公開查詢
  assert.ok(!svc.getPublicAttractions().some((a) => a.id === softDeletedRecId));

  // 驗證 Yuki 阿姨：該景點選票取消、其他選票保留、剩餘票數重算、「我選好了」取消、收到撤回通知
  svc.loginAsMockAccount('anon-user-03');
  const yukiAfter = svc.getMyVoteState();
  assert.equal(yukiAfter.voteCount, yukiBeforeCount, '僅取消該景點 1 票，其餘選票完整保留');
  assert.ok(!yukiAfter.selectedIds.includes(softDeletedRecId));
  assert.equal(yukiAfter.isSelectionConfirmed, false, '受影響使用者須取消「我選好了」完成狀態');
  const yukiNotifs = svc.getMyNotifications();
  assert.ok(
    yukiNotifs.unreadWithdrawals.some((n) => n.attractionId === softDeletedRecId && n.type === 'attraction_withdrawn'),
    '曾投票者應收到撤回通知'
  );
});

// 測試 23：越權刪除阻擋（嚴格以 recommendedByUid 驗證，即使同暱稱也不可刪除！）
await runTest(23, '越權刪除阻擋：不得刪除他人推薦景點，即使同名同暱稱亦禁止（嚴格驗證 UID）', () => {
  // 新建一位與「大明爸爸」完全同暱稱的新匿名帳號
  const imposter = svc.startAnonymousAdventure('大明爸爸');
  assert.notEqual(imposter.uid, 'anon-user-02');
  assert.equal(imposter.displayName, '大明爸爸');

  // 嘗試刪除 newRecId（由 newAnonUid 推薦）與另建由 anon-user-02 推薦的景點
  assert.throws(() => svc.softDeleteRecommendedAttraction(newRecId), /權限不足/);

  // 管理者先恢復 softDeletedRecId 供測試，再讓同暱稱冒充者嘗試刪除（必須被阻擋！）
  svc.loginAsMockAccount('mock-admin-01');
  svc.adminRestoreDeletedAttraction(softDeletedRecId);
  svc.loginAsMockAccount(imposter.uid);
  assert.throws(
    () => svc.softDeleteRecommendedAttraction(softDeletedRecId),
    /權限不足/,
    '即使暱稱完全相同，UID 不同仍必須拒絕刪除'
  );
});

// 測試 24：13 個初始景點保護（一般使用者與管理者皆不得刪除）
await runTest(24, '13個初始景點保護：一般使用者與管理者皆禁止刪除，僅可由管理者停用', () => {
  svc.loginAsMockAccount('anon-user-01');
  assert.throws(() => svc.softDeleteRecommendedAttraction('init-tc-01'), /初始候選景點不得直接刪除/);

  svc.loginAsMockAccount('mock-admin-01');
  assert.throws(() => svc.adminDeleteAttraction('init-tc-01'), /初始候選景點不得直接刪除/);
  assert.throws(() => svc.softDeleteRecommendedAttraction('init-ch-08'), /初始候選景點不得直接刪除/);

  // 管理者仍可正常停用與重新啟用初始景點
  const disabled = svc.adminToggleAttractionDisabled('init-tc-01');
  assert.equal(disabled.status, 'disabled');
  const reenabled = svc.adminToggleAttractionDisabled('init-tc-01');
  assert.equal(reenabled.status, 'active');
});

// 測試 25：投票截止後一般使用者不得自行撤回，僅管理者可處理
await runTest(25, '投票截止時間限制：截止後一般使用者無法自行撤回，管理者仍可軟刪除', () => {
  svc.loginAsMockAccount('mock-admin-01');
  svc.adminUpdateVotingSettings({ manualClosed: true });

  // 原推薦者大明爸爸嘗試於截止後自行刪除 → 必須被阻擋
  svc.loginAsMockAccount('anon-user-02');
  assert.throws(() => svc.softDeleteRecommendedAttraction(softDeletedRecId), /投票已截止或關閉/);

  // 管理者於截止後仍可軟刪除
  svc.loginAsMockAccount('mock-admin-01');
  const adminDel = svc.adminDeleteAttraction(softDeletedRecId);
  assert.equal(adminDel.attraction.status, 'deleted');
  assert.equal(adminDel.attraction.deletedByUid, 'mock-admin-01');

  // 恢復開放狀態
  svc.adminUpdateVotingSettings({ manualClosed: false });
});

// 測試 26：管理者「已刪除景點」管理與恢復（恢復後不自動恢復原選票，防止超過 7 票上限）
await runTest(26, '管理者檢視已刪除景點並恢復：恢復後重新上架，且不自動恢復原選票（保護 7 票上限）', () => {
  svc.loginAsMockAccount('mock-admin-01');
  const deletedList = svc.adminGetDeletedAttractions();
  assert.ok(deletedList.some((a) => a.id === softDeletedRecId));

  // 先讓 Yuki 填滿 7 票，確認恢復後不會讓 Yuki 變 8 票也不會自動加回選票
  svc.loginAsMockAccount('anon-user-03');
  const activeList = svc.getPublicAttractions();
  for (const a of activeList) {
    if (svc.getMyVoteState().voteCount >= 7) break;
    if (!svc.getMyVoteState().selectedIds.includes(a.id)) {
      svc.toggleVote(a.id);
    }
  }
  assert.equal(svc.getMyVoteState().voteCount, 7);

  svc.loginAsMockAccount('mock-admin-01');
  const restored = svc.adminRestoreDeletedAttraction(softDeletedRecId);
  assert.equal(restored.status, 'active');
  assert.equal(svc.getAttractionById(softDeletedRecId).voteCount, 0, '恢復後不應自動恢復原選票');

  svc.loginAsMockAccount('anon-user-03');
  assert.equal(svc.getMyVoteState().voteCount, 7, '不得違反每人最多 7 票上限');
  assert.ok(!svc.getMyVoteState().selectedIds.includes(softDeletedRecId));
});

// 測試 27：schemaVersion 3 → 4 相容性遷移
await runTest(27, 'schemaVersion 3 升級至 4 相容性遷移：保留 13 景點、25 張圖片、投票與管理設定', () => {
  const v3Sample = {
    schemaVersion: 3,
    contentVersion: 3,
    attractions: [{ id: 'init-tc-01', name: '麗寶樂園', status: 'active' }]
  };
  const v4 = migrateV3ToV4State(v3Sample);
  assert.equal(v4.schemaVersion, 4);
  assert.equal(v4.attractions[0].deletedAt, null);
  assert.equal(v4.attractions[0].deletedByUid, null);
  assert.equal(v4.attractions[0].deletedVoteCount, 0);
});

// 測試 28：軟刪除與恢復狀態在重新整理網頁後完整保留
await runTest(28, '重新整理瀏覽器後，軟刪除紀錄、已刪除列表與重新計算之票數皆完整保留', () => {
  svc.loginAsMockAccount('mock-admin-01');
  svc.adminDeleteAttraction(softDeletedRecId);

  const reloaded = new MockStorageAdapter(mem, 'test_v21_key', { legacyStorageKey: null });
  reloaded.loginAsMockAccount('mock-admin-01');
  const deleted = reloaded.adminGetDeletedAttractions();
  assert.ok(deleted.some((a) => a.id === softDeletedRecId && a.status === 'deleted'));
  assert.ok(!reloaded.getPublicAttractions().some((a) => a.id === softDeletedRecId));
});

// ================= V2.3 智慧景點推薦與圖文自動補全驗證 =================

// 測試 29：4 層圖片優先順序與類型圖示式封面（icon_cover）誠實標示
await runTest(29, 'V2.3 圖片 4 層優先順序（real > ai > icon_cover > placeholder）與類型圖示封面誠實標示', () => {
  const iconPhotos = buildIconCoverPhotos({ name: '九九峰動物樂園', county: '南投縣', category: '萌寵動物互動' });
  assert.equal(iconPhotos.length, 1);
  assert.equal(resolvePhotoType(iconPhotos[0]), 'icon_cover');
  assert.equal(iconPhotos[0].isPlaceholder, true);
  assert.ok(iconPhotos[0].source.includes('非實景照片'));
  const decodedSvg = decodeURIComponent(iconPhotos[0].url.split(',')[1]);
  assert.ok(decodedSvg.includes('九九峰動物樂園'));
  assert.ok(decodedSvg.includes('萌寵動物互動'));

  const sorted = sortPhotosPreferReal([
    { url: 'data:image/svg+xml;charset=UTF-8,%3Csvg%3E%3C/svg%3E', imageType: 'placeholder' },
    iconPhotos[0],
    { url: './assets/images/init-tc-03/ai-01.jpg', imageType: 'ai' },
    { url: './assets/images/init-tc-01/01.jpg', imageType: 'real' }
  ]);
  assert.deepEqual(sorted.map((p) => resolvePhotoType(p)), ['real', 'ai', 'icon_cover', 'placeholder']);
});

// 測試 30：圖片上傳安全驗證（格式、使用權勾選、檔案上限、AI 警語與 XSS 防護）
await runTest(30, 'V2.3 上傳圖片驗證（格式白名單、必須確認使用權、過大阻擋、XSS 阻擋與 AI 警語）', () => {
  assert.throws(
    () => validateImageUploadInput({ mimeType: 'image/svg+xml', sizeBytes: 2048, imageType: 'real', hasUsageRightsConfirmed: true }),
    /僅支援上傳/
  );
  assert.throws(
    () => validateImageUploadInput({ mimeType: 'image/jpeg', sizeBytes: 2048, imageType: 'real', hasUsageRightsConfirmed: false }),
    /使用權/
  );
  assert.throws(
    () => validateImageUploadInput({ mimeType: 'image/jpeg', sizeBytes: 20 * 1024 * 1024, imageType: 'real', hasUsageRightsConfirmed: true }),
    /過大/
  );

  assert.equal(isSafePhotoUrl('javascript:alert(1)'), false);
  assert.equal(isSafePhotoUrl('data:image/svg+xml;charset=UTF-8,%3Csvg%3E%3Cscript%3Ealert(1)%3C/script%3E%3C/svg%3E'), false);

  const tinyJpegDataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';
  assert.equal(isSafePhotoUrl(tinyJpegDataUrl), true);

  const aiPhoto = buildUploadedPhotoRecord({
    dataUrl: tinyJpegDataUrl,
    attractionName: '測試樂園',
    imageType: 'ai',
    uploaderName: '小美媽咪',
    width: 800,
    height: 500,
    compressedBytes: 42000,
    hasUsageRightsConfirmed: true
  });
  assert.equal(aiPhoto.imageType, 'ai');
  assert.equal(aiPhoto.isPlaceholder, false);
  assert.ok(aiPhoto.disclaimer.includes('非實景照片'));
});

// 測試 31：景點名稱與縣市比對評分（避免同名景點錯配）
await runTest(31, 'V2.3 候選景點比對評分：精準名稱與中部縣市優先，排除消歧義與跨縣市同名干擾', () => {
  const exactTaichung = scoreCandidateMatch(
    { title: '高美濕地', county: '台中市', summary: '位於臺灣臺中市清水區的濕地生態保護區' },
    '高美濕地',
    '台中市'
  );
  const wrongCounty = scoreCandidateMatch(
    { title: '高美濕地', county: '其他中部縣市', summary: '其他地區同名地點' },
    '高美濕地',
    '台中市'
  );
  const disambig = scoreCandidateMatch(
    { title: '高美（消歧義）', county: '', summary: '消歧義頁面列表' },
    '高美濕地',
    '台中市'
  );
  assert.ok(exactTaichung > wrongCounty);
  assert.ok(wrongCounty > disambig);
});

// 測試 32：真實公開資料補全流程（維基百科 CC BY-SA 4.0 + Wikimedia 合法授權實景照 + 未確認標待查證）
await runTest(32, 'V2.3 公開 API 自動補全：保留維基與 Wikimedia 授權署名、查證日期，未確認欄位絕不捏造', async () => {
  const mockFetch = async (url) => {
    const s = String(url);
    if (s.includes('zh.wikipedia.org') && s.includes('list=search')) {
      return {
        ok: true,
        json: async () => ({
          query: {
            search: [
              { title: '彰化扇形車庫', snippet: '位於彰化縣彰化市的鐵道歷史建築' },
              { title: '彰化車站', snippet: '彰化縣彰化市的鐵路車站' }
            ]
          }
        })
      };
    }
    if (s.includes('zh.wikipedia.org') && s.includes('prop=extracts')) {
      return {
        ok: true,
        json: async () => ({
          query: {
            pages: {
              '101': {
                title: '彰化扇形車庫',
                extract: '彰化扇形車庫位於臺灣彰化縣彰化市彰美路一段1號，建於1922年，是臺灣唯一保存的扇形車庫。',
                fullurl: 'https://zh.wikipedia.org/wiki/%E5%BD%B0%E5%8C%96%E6%89%87%E5%BD%A2%E8%BB%8A%E5%BA%AB',
                coordinates: [{ lat: 24.086, lon: 120.540 }]
              }
            }
          }
        })
      };
    }
    if (s.includes('commons.wikimedia.org')) {
      return {
        ok: true,
        json: async () => ({
          query: {
            pages: {
              '201': {
                title: 'File:彰化扇形車庫 2024.jpg',
                imageinfo: [{
                  mime: 'image/jpeg',
                  thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/demo.jpg/1000px-demo.jpg',
                  descriptionurl: 'https://commons.wikimedia.org/wiki/File:demo.jpg',
                  extmetadata: {
                    LicenseShortName: { value: 'CC BY-SA 4.0' },
                    LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/4.0' },
                    Artist: { value: 'Test Photographer' }
                  }
                }]
              }
            }
          }
        })
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  const res = await analyzeRecommendationInput('彰化扇形車庫', { gasEndpoint: '', fetchImpl: mockFetch });
  assert.equal(res.mode, 'public_live_search');
  assert.equal(res.draft.name, '彰化扇形車庫');
  assert.equal(res.draft.county, '彰化縣');
  assert.equal(res.draft.district, '彰化市');
  assert.ok(res.draft.address.includes('彰美路一段1號'));
  assert.equal(res.draft.ticketPrice, CONFIG.UNVERIFIED_LABEL, '未確認門票不得虛構');
  assert.equal(res.draft.openingHours, CONFIG.UNVERIFIED_LABEL, '未確認營業時間不得虛構');
  assert.equal(res.draft.strollerFriendly, CONFIG.UNVERIFIED_LABEL, '未確認推車友善不得虛構');
  assert.equal(res.availableRealPhotos.length, 1);
  assert.equal(res.availableRealPhotos[0].imageType, 'real');
  assert.equal(res.availableRealPhotos[0].author, 'Test Photographer');
  assert.equal(res.availableRealPhotos[0].license, 'CC BY-SA 4.0');
  assert.ok(res.candidates.length >= 2, '應保留多候選供使用者切換');
  assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(res.verifiedDate), '應保留查證日期');
  assert.ok(res.draft.dataAttribution.includes('CC BY-SA 4.0'));
});

// 測試 33：GAS 免費額度滿（HTTP 429）時自動降級為公開資料，不中斷且不轉付費
await runTest(33, 'V2.3 GAS 後端回傳 429 或離線時，自動優雅降級為公開資料查詢（不轉付費、不卡死）', async () => {
  const mockFetch = async (url) => {
    const s = String(url);
    if (s.includes('script.google.com')) {
      return { ok: false, status: 429, json: async () => ({ ok: false, error: '額度已滿' }) };
    }
    if (s.includes('zh.wikipedia.org') && s.includes('list=search')) {
      return { ok: true, json: async () => ({ query: { search: [] } }) };
    }
    if (s.includes('commons.wikimedia.org')) {
      return { ok: true, json: async () => ({ query: { pages: {} } }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  const res = await analyzeRecommendationInput('南投神祕秘境親子農莊', {
    gasEndpoint: 'https://script.google.com/macros/s/AKfycbxDemoTest123/exec',
    fetchImpl: mockFetch
  });
  assert.equal(res.mode, 'offline_manual_fallback');
  assert.equal(res.draft.county, '南投縣');
  assert.equal(res.draft.category, '親子生態農莊');
  assert.equal(resolvePhotoType(res.draft.photos[0]), 'icon_cover', '查無實景照時自動套用類型圖示封面');
  assert.ok(res.sourceNotes.some((n) => n.includes('自動降級')));
});

// 測試 34：完整 V2.3 預覽卡欄位與圖示封面／實景照上架後重新整理仍完整保留
await runTest(34, 'V2.3 推薦景點支援儲存完整 29 欄位、來源網址、查證日期與合法圖片，重整後保留', () => {
  svc.loginAsMockAccount('anon-user-04');
  const saved = svc.recommendAttraction({
    name: '彰化扇形車庫',
    county: '彰化縣',
    district: '彰化市',
    address: '彰化縣彰化市彰美路一段1號',
    category: '博物館與科普',
    indoorOutdoor: '戶外',
    highlights: '百年鐵道扇形車庫，可近距離看火車頭轉盤調度。',
    ticketPrice: '免費參觀（依現場公告為準）',
    openingHours: '待查證',
    verifiedDate: '2026-12-11',
    sourceUrls: ['https://zh.wikipedia.org/wiki/彰化扇形車庫'],
    dataAttribution: '中文維基百科（CC BY-SA 4.0）',
    photos: buildIconCoverPhotos({ name: '彰化扇形車庫', county: '彰化縣', category: '博物館與科普' })
  });
  const id = saved.attraction.id;
  assert.equal(saved.attraction.address, '彰化縣彰化市彰美路一段1號');
  assert.equal(saved.attraction.ticketPrice, '免費參觀（依現場公告為準）');
  assert.equal(saved.attraction.openingHours, '待查證');
  assert.equal(resolvePhotoType(saved.attraction.photos[0]), 'icon_cover');

  const reloaded = new MockStorageAdapter(mem, 'test_v21_key', { legacyStorageKey: null });
  const fetched = reloaded.getAttractionById(id);
  assert.equal(fetched.address, '彰化縣彰化市彰美路一段1號');
  assert.equal(fetched.verifiedDate, '2026-12-11');
  assert.equal(fetched.sourceUrls.length, 1);
  assert.equal(resolvePhotoType(fetched.photos[0]), 'icon_cover');
});

// 測試 35：schemaVersion 4 → 5 相容性遷移保留原有 13 景點、25 張圖片與軟刪除紀錄
await runTest(35, 'V2.3 schemaVersion 4 升級至 5 相容性遷移：保留原有景點、軟刪除與投票資料', () => {
  const v4Sample = {
    schemaVersion: 4,
    contentVersion: 3,
    attractions: [{ id: 'init-tc-01', name: '麗寶樂園', status: 'active', deletedAt: null }]
  };
  const v5 = migrateV4ToV5State(v4Sample);
  assert.equal(v5.schemaVersion, 5);
  assert.deepEqual(v5.attractions[0].sourceUrls, []);
  assert.equal(v5.attractions[0].dataAttribution, '');
  assert.equal(v5.attractions[0].deletedAt, null);
});

// 測試 36：GAS 端點設定安全驗證（只允許合法 script.google.com Web App 網址）
await runTest(36, 'V2.3 GAS 端點驗證：僅允許 https://script.google.com/macros/s/.../exec，阻擋非法網址', () => {
  assert.throws(() => setConfiguredGasEndpoint('https://evil.example.com/proxy'), /GAS 網址格式/);
  assert.throws(() => setConfiguredGasEndpoint('javascript:alert(1)'), /GAS 網址格式/);
  assert.equal(
    setConfiguredGasEndpoint('https://script.google.com/macros/s/AKfycbxSafeEndpoint123/exec'),
    'https://script.google.com/macros/s/AKfycbxSafeEndpoint123/exec'
  );
  assert.equal(setConfiguredGasEndpoint(''), '');
});

// ================= V3.0.1 交叉表資料結構一致性、邊界情境與 Favicon 驗證 =================

// 測試 37：FirebaseCloudAdapter 與 MockStorageAdapter 交叉表資料結構 100% 一致，且 CSV 匯出無錯
await runTest(37, 'V3.0.1 FirebaseAdapter 與 MockAdapter 交叉表結構完全一致（row.attraction / grandTotal / CSV）', () => {
  const fb = new FirebaseCloudAdapter({ useEmulator: true });
  fb._authUser = { uid: 'admin-1', email: 'owner@example.com' };
  fb._isAdmin = true;
  fb._myUserDoc = { uid: 'admin-1', displayName: '林主辦', role: 'admin', isDisabled: false };
  fb._attractions = [
    { id: 'init-tc-01', name: '麗寶樂園', county: '台中市', isInitial: true, status: 'active', isFinalSelected: true, voteCount: 1, voteEpoch: 1, photos: [] },
    { id: 'rec-01', name: '高美濕地', county: '台中市', isInitial: false, status: 'active', isFinalSelected: false, voteCount: 1, voteEpoch: 1, photos: [] },
    { id: 'init-ch-07', name: '台灣穀堡', county: '彰化縣', isInitial: true, status: 'disabled', isFinalSelected: false, voteCount: 0, voteEpoch: 1, photos: [] },
    { id: 'rec-del', name: '已撤回點', county: '南投縣', isInitial: false, status: 'deleted', isFinalSelected: false, voteCount: 0, voteEpoch: 1, photos: [] }
  ];
  fb._adminUsers = [
    { uid: 'u1', displayName: '小美媽咪', isDisabled: false, isSelectionConfirmed: true },
    { uid: 'u2', displayName: '還沒投夥伴', isDisabled: false, isSelectionConfirmed: false }
  ];
  fb._adminVotes = {
    u1: { selectedIds: ['init-tc-01', 'rec-01'], selectedEpochs: { 'init-tc-01': 1, 'rec-01': 1 } }
  };

  // 驗證 getPublicAttractions({ includeDisabled: true }) 包含停用但排除軟刪除
  const pubActive = fb.getPublicAttractions();
  assert.equal(pubActive.length, 2);
  const pubWithDisabled = fb.getPublicAttractions({ includeDisabled: true });
  assert.equal(pubWithDisabled.length, 3);
  assert.ok(!pubWithDisabled.some((a) => a.status === 'deleted'));

  // 驗證交叉表結構與 MockAdapter 完全對齊
  const fbMatrix = fb.adminGetCrossTabMatrix({ includeDisabledAttractions: false });
  assert.equal(fbMatrix.rows.length, 2);
  assert.equal(fbMatrix.grandTotal, 2);
  assert.ok(fbMatrix.rows.every((r) => r.attraction && typeof r.attraction.name === 'string' && typeof r.attraction.county === 'string'));
  assert.equal(fbMatrix.rows.find((r) => r.attraction.id === 'rec-01').attraction.isInitial, false);
  assert.equal(fbMatrix.rows.find((r) => r.attraction.id === 'init-tc-01').totalVotes, 1);

  const csv = buildCrossTabCsv(fbMatrix);
  assert.ok(csv.startsWith('\uFEFF'), 'CSV 必須含 UTF-8 BOM');
  assert.ok(csv.includes('麗寶樂園'));
  assert.ok(csv.includes('高美濕地'));
  assert.ok(csv.includes('參與者推薦'));
  assert.ok(csv.includes('最終入選'));
  assert.ok(csv.includes('小美媽咪（已選好）'));
  assert.ok(csv.includes('還沒投夥伴（尚未投票）'));
  assert.ok(csv.includes('個人有效票數,,,,2,尚未投票,2'));
});

// 測試 38：交叉表邊界情境（空白資料庫、缺少關聯 users 文件之有效選票不可無聲忽略）
await runTest(38, 'V3.0.1 交叉表邊界情境：空白資料庫不崩潰、缺少使用者檔案之有效投票保留並提示警告', () => {
  const fbEmpty = new FirebaseCloudAdapter({ useEmulator: true });
  fbEmpty._authUser = { uid: 'admin-1', email: 'owner@example.com' };
  fbEmpty._isAdmin = true;
  fbEmpty._myUserDoc = { uid: 'admin-1', displayName: '林主辦', role: 'admin', isDisabled: false };
  fbEmpty._attractions = [];
  fbEmpty._adminUsers = [];
  fbEmpty._adminVotes = {};

  const emptyMatrix = fbEmpty.adminGetCrossTabMatrix();
  assert.equal(emptyMatrix.rows.length, 0);
  assert.equal(emptyMatrix.participants.length, 0);
  assert.equal(emptyMatrix.grandTotal, 0);
  assert.ok(buildCrossTabCsv(emptyMatrix).startsWith('\uFEFF'));

  // 模擬孤立有效選票（votes/{uid} 存在但 users/{uid} 缺失）
  fbEmpty._attractions = [
    { id: 'init-tc-01', name: '麗寶樂園', county: '台中市', isInitial: true, status: 'active', isFinalSelected: false, voteCount: 1, voteEpoch: 1, photos: [] }
  ];
  fbEmpty._adminVotes = {
    'orphan-uid-999': { selectedIds: ['init-tc-01'], selectedEpochs: { 'init-tc-01': 1 } }
  };
  const orphanMatrix = fbEmpty.adminGetCrossTabMatrix();
  assert.equal(orphanMatrix.participants.length, 1);
  assert.equal(orphanMatrix.participants[0].isOrphanUser, true);
  assert.equal(orphanMatrix.grandTotal, 1, '不可無聲忽略有效投票');
  assert.equal(orphanMatrix.rows[0].totalVotes, 1);
  assert.ok(orphanMatrix.warnings.length >= 1, '應提示缺少關聯使用者檔案警告');
});

// 測試 39：指南針 favicon.ico 與 assets/favicon.svg 皆存在且有效
await runTest(39, 'V3.0.1 指南針識別圖示 favicon.ico 與 assets/favicon.svg 完整存在', () => {
  const icoPath = path.resolve(process.cwd(), 'favicon.ico');
  const svgPath = path.resolve(process.cwd(), 'assets', 'favicon.svg');
  assert.ok(fs.existsSync(icoPath), 'favicon.ico 必須存在於根目錄');
  assert.ok(fs.existsSync(svgPath), 'assets/favicon.svg 必須存在');
  const icoBuf = fs.readFileSync(icoPath);
  assert.ok(icoBuf.length > 50 && icoBuf.readUInt16LE(2) === 1, 'favicon.ico 必須為合法 ICO 格式');
  const svgStr = fs.readFileSync(svgPath, 'utf8');
  assert.ok(svgStr.includes('<svg') && svgStr.includes('#FFCB05') && svgStr.includes('#3564AE'));
});

// 測試 40：V3.0.1 統計卡片 catalogVersion（設定檔尚未建立與已建立）及模式狀態檢查（不再出現 vundefined）
await runTest(40, 'V3.0.1 管理後台統計卡片 catalogVersion 與連線模式識別正確（無 vundefined）', () => {
  const fbUninitialized = new FirebaseCloudAdapter({ useEmulator: false });
  fbUninitialized._authUser = { uid: 'admin-1', email: 'owner@example.com' };
  fbUninitialized._isAdmin = true;
  fbUninitialized._myUserDoc = { uid: 'admin-1', displayName: '林主辦', role: 'admin', isDisabled: false };
  fbUninitialized._settings.existsInCloud = false;
  fbUninitialized._attractions = [];
  const d0 = fbUninitialized.adminGetDashboardStats();
  assert.equal(d0.summary.settingsInitialized, false);
  assert.equal(d0.summary.catalogVersion, 0);
  assert.equal(fbUninitialized.getConnectionStatus().mode, 'firebase');

  fbUninitialized._settings.existsInCloud = true;
  fbUninitialized._attractions = [
    { id: 'init-tc-01', name: '麗寶樂園', county: '台中市', isInitial: true, status: 'active', voteCount: 0, voteEpoch: 1, photos: [] },
    { id: 'rec-01', name: '高美濕地', county: '台中市', isInitial: false, status: 'active', voteCount: 0, voteEpoch: 1, photos: [] }
  ];
  const d1 = fbUninitialized.adminGetDashboardStats();
  assert.equal(d1.summary.settingsInitialized, true);
  assert.equal(d1.summary.catalogVersion, 2);
});

// 測試 41：V3.0.2 圖片長邊縮放（橫圖與直圖皆保證 <= 800px，修復原直圖 640x960 超限）
await runTest(41, 'V3.0.2 圖片長邊縮放：橫圖與直圖皆強制 <= 800px（修復直圖高 960px 問題）', () => {
  const portrait = computeBoundedDimensions(1200, 1800, 800);
  assert.equal(portrait.height, 800);
  assert.ok(portrait.width <= 800 && portrait.height <= 800);
  assert.equal(portrait.width, 533);

  const portrait640x960 = computeBoundedDimensions(640, 960, 800);
  assert.equal(portrait640x960.height, 800);
  assert.equal(portrait640x960.width, 533);

  const landscape = computeBoundedDimensions(2400, 1200, 800);
  assert.equal(landscape.width, 800);
  assert.equal(landscape.height, 400);

  const small = computeBoundedDimensions(400, 300, 800);
  assert.equal(small.width, 400);
  assert.equal(small.height, 300);
});

// 測試 42：V3.0.2 Base64 解碼精確位元組計算（含 padding）與迭代壓縮收斂至 <= 112,640 bytes
await runTest(42, 'V3.0.2 精確 Base64 解碼位元組與迭代壓縮收斂至 <= 112,640 bytes（110 KiB）', () => {
  const makeFakeJpegUrl = (byteCount) => `data:image/jpeg;base64,${Buffer.alloc(byteCount, 0x55).toString('base64')}`;
  assert.equal(estimateDataUrlBinaryBytes(makeFakeJpegUrl(1)), 1);
  assert.equal(estimateDataUrlBinaryBytes(makeFakeJpegUrl(2)), 2);
  assert.equal(estimateDataUrlBinaryBytes(makeFakeJpegUrl(112640)), 112640);
  assert.equal(estimateDataUrlBinaryBytes(makeFakeJpegUrl(140730)), 140730);

  // 模擬高複雜度直圖（初始 140,730 bytes，透過降品質／縮尺寸後成功收斂至 <= 112,640 bytes）
  const result = compressWithRenderer((w, h, q) => {
    const simulatedBytes = Math.round(w * h * 0.48 * q);
    return makeFakeJpegUrl(Math.max(1000, simulatedBytes));
  }, 1200, 1800);

  assert.ok(Math.max(result.width, result.height) <= 800, '長邊不得超過 800px');
  assert.ok(result.compressedBytes <= 112640, `實際容量應 <= 112,640 bytes，實得 ${result.compressedBytes}`);
  assert.ok(result.base64Length <= 150211, `Base64 長度應 <= 150,211，實得 ${result.base64Length}`);
});

// 測試 43：V3.0.2 無法壓至 112,640 bytes 時嚴格拋錯拒傳，且 buildUploadedPhotoRecord / isSafePhotoUrl 拒絕超限資料
await runTest(43, 'V3.0.2 壓縮無法達標或超限資料（112,641 bytes / 801px）嚴格拒絕不得上傳', () => {
  const makeFakeJpegUrl = (byteCount) => `data:image/jpeg;base64,${Buffer.alloc(byteCount, 0x55).toString('base64')}`;

  // 模擬極端不可壓縮圖：永遠輸出 140,730 bytes -> 必須拋錯
  assert.throws(
    () => compressWithRenderer(() => makeFakeJpegUrl(140730), 800, 800),
    /112,640 bytes/
  );

  // 超過 112,640 bytes（112,641）必須被 isSafePhotoUrl 與 validateCompressedImageOutput 拒絕
  const overUrl = makeFakeJpegUrl(112641);
  assert.equal(isSafePhotoUrl(overUrl), false);
  assert.throws(() => validateCompressedImageOutput({ dataUrl: overUrl, width: 800, height: 600 }), /超過上限/);

  // 尺寸超過 800px（如舊直圖 640x960）必須被 buildUploadedPhotoRecord 拒絕
  const okSmallUrl = makeFakeJpegUrl(50000);
  assert.throws(() => buildUploadedPhotoRecord({
    dataUrl: okSmallUrl,
    attractionName: '測試景點',
    imageType: 'real',
    uploaderName: '旅伴',
    width: 640,
    height: 960,
    compressedBytes: 50000,
    hasUsageRightsConfirmed: true
  }), /800px/);
});

// 測試 44：V3.0.2/V3.0.3 邊界值恰好 112,640 bytes（150,211 字元）與 800×800px 正常放行，25 張靜態圖完整未受影響
await runTest(44, 'V3.0.3 邊界值 112,640 bytes / 150,211 chars / 800×800px 放行且 25 張靜態圖片無損', () => {
  const exactUrl = `data:image/jpeg;base64,${Buffer.alloc(112640, 0x55).toString('base64')}`;
  assert.equal(exactUrl.length, 150211);
  assert.equal(CONFIG.APP_VERSION, '3.0.3');
  assert.equal(CONFIG.IMAGE_UPLOAD_MAX_BYTES, 112640);
  assert.equal(CONFIG.IMAGE_UPLOAD_MAX_DIMENSION, 800);
  assert.equal(isSafePhotoUrl(exactUrl), true);

  const rec = buildUploadedPhotoRecord({
    dataUrl: exactUrl,
    attractionName: '邊界測試景點',
    imageType: 'real',
    uploaderName: '旅伴',
    width: 800,
    height: 800,
    compressedBytes: 112640,
    hasUsageRightsConfirmed: true
  });
  assert.equal(rec.compressedBytes, 112640);
  assert.equal(rec.width, 800);
  assert.equal(rec.height, 800);

  // 確認 13 個初始景點之 25 張靜態圖片路徑皆存在於磁碟
  const initialList = getInitialAttractions();
  assert.equal(initialList.length, 13);
  let staticCount = 0;
  for (const attr of initialList) {
    for (const p of attr.photos) {
      const diskPath = path.resolve(process.cwd(), p.url.replace(/^\.\//, ''));
      assert.ok(fs.existsSync(diskPath), `缺少靜態圖片：${p.url}`);
      staticCount += 1;
    }
  }
  assert.equal(staticCount, 25);
});

// =========================================================================
// V3.0.3 管理後台－參與者管理功能與安全防護自動化測試（測試 45～52）
// =========================================================================

await runTest(45, 'V3.0.3 零票匿名參與者可軟刪除，且同名使用者分別獨立顯示（絕不自動合併）', () => {
  const store = new MemoryStorage();
  const svc = new MockStorageAdapter(store, 'test_v303_key', { legacyStorageKey: null });

  // 建立三位同／近名使用者：同名「測試旅伴A」兩筆（一筆已投票、一筆未投票）與另一筆零票「測試旅伴B」
  const votedDup = svc.startAnonymousAdventure('測試旅伴A');
  svc.toggleVote('init-tc-01');
  svc.toggleVote('init-tc-02');
  const zeroDup = svc.startAnonymousAdventure('測試旅伴A');
  const zeroOther = svc.startAnonymousAdventure('測試旅伴B');

  svc.loginAsMockAccount('mock-admin-01');
  const beforeList = svc.adminGetParticipants();
  const sameNameRows = beforeList.filter((p) => p.displayName === '測試旅伴A');
  assert.equal(sameNameRows.length, 2, '同名使用者必須分別獨立顯示，不可自動合併');
  assert.notEqual(sameNameRows[0].uid, sameNameRows[1].uid);
  assert.ok(sameNameRows[0].shortUid && sameNameRows[1].shortUid);

  const zeroDupRow = beforeList.find((p) => p.uid === zeroDup.uid);
  assert.equal(zeroDupRow.canRemove, true);
  assert.equal(zeroDupRow.authLabel, '匿名');
  assert.equal(zeroDupRow.accountStatusLabel, '正常');

  // 軟刪除零票同名重複帳號
  const removed = svc.adminRemoveParticipant(zeroDup.uid);
  assert.equal(removed.isDisabled, true);
  assert.ok(removed.removedAt);
  assert.equal(removed.removedByUid, 'mock-admin-01');

  // 原始文件仍存在於清單中（軟刪除，非永久刪除），狀態為已移除
  const afterList = svc.adminGetParticipants();
  const removedRow = afterList.find((p) => p.uid === zeroDup.uid);
  assert.ok(removedRow);
  assert.equal(removedRow.isDisabled, true);
  assert.equal(removedRow.accountStatusLabel, '已移除');
  // 另一筆已投票的同名使用者完全不受影響
  const votedDupRow = afterList.find((p) => p.uid === votedDup.uid);
  assert.equal(votedDupRow.isDisabled, false);
  assert.equal(votedDupRow.validVoteCount, 2);
  assert.ok(afterList.find((p) => p.uid === zeroOther.uid));
});

await runTest(46, 'V3.0.3 移除零票參與者後同步更新統計、投票完成率、交叉表與 CSV，且不影響既有景點得票數', () => {
  const store = new MemoryStorage();
  const svc = new MockStorageAdapter(store, 'test_v303_key', { legacyStorageKey: null });

  const voter = svc.startAnonymousAdventure('有投票旅伴');
  svc.toggleVote('init-tc-01');
  svc.toggleVote('init-tc-02');
  const zero1 = svc.startAnonymousAdventure('重複零票A');
  const zero2 = svc.startAnonymousAdventure('重複零票B');

  svc.loginAsMockAccount('mock-admin-01');
  const statsBefore = svc.adminGetDashboardStats();
  const ctBefore = svc.adminGetCrossTabMatrix();
  const tc01Before = statsBefore.ranking.find((r) => r.id === 'init-tc-01').voteCount;
  const tc02Before = statsBefore.ranking.find((r) => r.id === 'init-tc-02').voteCount;

  // 移除兩筆零票參與者
  svc.adminRemoveParticipant(zero1.uid);
  svc.adminRemoveParticipant(zero2.uid);

  const statsAfter = svc.adminGetDashboardStats();
  const ctAfter = svc.adminGetCrossTabMatrix();
  const csvAfter = buildCrossTabCsv(ctAfter);

  assert.equal(statsAfter.summary.participantCount, statsBefore.summary.participantCount - 2);
  assert.equal(statsAfter.summary.notVotedUserCount, statsBefore.summary.notVotedUserCount - 2);
  assert.equal(statsAfter.summary.votedUserCount, statsBefore.summary.votedUserCount);
  assert.equal(statsAfter.summary.totalValidVotes, statsBefore.summary.totalValidVotes);
  assert.equal(statsAfter.summary.removedParticipantCount, 2);
  const expectedRate = Number(((statsAfter.summary.votedUserCount / statsAfter.summary.participantCount) * 100).toFixed(1));
  assert.equal(statsAfter.summary.votingCompletionRatePct, expectedRate);
  assert.ok(statsAfter.summary.votingCompletionRatePct > statsBefore.summary.votingCompletionRatePct);

  // 既有景點票數與交叉表總票數完全不變
  assert.equal(statsAfter.ranking.find((r) => r.id === 'init-tc-01').voteCount, tc01Before);
  assert.equal(statsAfter.ranking.find((r) => r.id === 'init-tc-02').voteCount, tc02Before);
  assert.equal(ctAfter.grandTotal, ctBefore.grandTotal);
  assert.equal(ctAfter.participants.some((p) => p.uid === zero1.uid || p.uid === zero2.uid), false);
  assert.equal(csvAfter.includes('重複零票A'), false);
  assert.equal(csvAfter.includes('重複零票B'), false);
  assert.equal(csvAfter.includes('有投票旅伴'), true);
});

await runTest(47, 'V3.0.3 恢復已移除參與者後重新列入統計、完成率、交叉表與 CSV，且景點票數不變', () => {
  const store = new MemoryStorage();
  const svc = new MockStorageAdapter(store, 'test_v303_key', { legacyStorageKey: null });

  const zeroUser = svc.startAnonymousAdventure('暫時移除旅伴');
  svc.loginAsMockAccount('mock-admin-01');
  const statsInit = svc.adminGetDashboardStats();

  svc.adminRemoveParticipant(zeroUser.uid);
  const statsRemoved = svc.adminGetDashboardStats();
  assert.equal(statsRemoved.summary.participantCount, statsInit.summary.participantCount - 1);
  assert.equal(statsRemoved.summary.removedParticipantCount, 1);

  const restored = svc.adminRestoreParticipant(zeroUser.uid);
  assert.equal(restored.isDisabled, false);
  assert.ok(restored.restoredAt);
  assert.equal(restored.restoredByUid, 'mock-admin-01');

  const statsRestored = svc.adminGetDashboardStats();
  const ctRestored = svc.adminGetCrossTabMatrix();
  const csvRestored = buildCrossTabCsv(ctRestored);

  assert.equal(statsRestored.summary.participantCount, statsInit.summary.participantCount);
  assert.equal(statsRestored.summary.notVotedUserCount, statsInit.summary.notVotedUserCount);
  assert.equal(statsRestored.summary.totalValidVotes, statsInit.summary.totalValidVotes);
  assert.equal(statsRestored.summary.removedParticipantCount, 0);
  assert.equal(ctRestored.participants.some((p) => p.uid === zeroUser.uid), true);
  assert.equal(csvRestored.includes('暫時移除旅伴'), true);
});

await runTest(48, 'V3.0.3 禁止移除已投票者、正式管理者與 Google 帳號', () => {
  const store = new MemoryStorage();
  const svc = new MockStorageAdapter(store, 'test_v303_key', { legacyStorageKey: null });

  const voter = svc.startAnonymousAdventure('已投票保護者');
  svc.toggleVote('init-tc-01');

  // 新增一筆非管理者但為 Google 登入之帳號
  svc.state.users.push({
    uid: 'google-member-01',
    authType: 'google',
    email: 'member@example.com',
    displayName: 'Google夥伴',
    role: 'member',
    isDisabled: false,
    firstLoginAt: new Date().toISOString(),
    lastLoginAt: new Date().toISOString()
  });

  svc.loginAsMockAccount('mock-admin-01');

  // 1. 禁止移除已投票者
  const evalVoter = svc.adminEvaluateParticipantRemoval(voter.uid);
  assert.equal(evalVoter.canRemove, false);
  assert.throws(() => svc.adminRemoveParticipant(voter.uid), /投票紀錄/);

  // 2. 禁止移除正式管理者本人
  assert.throws(() => svc.adminRemoveParticipant('mock-admin-01'), /管理者/);

  // 3. 禁止移除 Google 帳號
  const evalGoogle = svc.adminEvaluateParticipantRemoval('google-member-01');
  assert.equal(evalGoogle.canRemove, false);
  assert.throws(() => svc.adminRemoveParticipant('google-member-01'), /Google/);
});

await runTest(49, 'V3.0.3 一般使用者禁止執行參與者移除或恢復操作', () => {
  const store = new MemoryStorage();
  const svc = new MockStorageAdapter(store, 'test_v303_key', { legacyStorageKey: null });

  const zeroA = svc.startAnonymousAdventure('一般旅伴甲');
  const zeroB = svc.startAnonymousAdventure('一般旅伴乙');

  // 以一般使用者嘗試移除他人與自己，皆必須被拒絕
  assert.throws(() => svc.adminRemoveParticipant(zeroA.uid), /管理者/);
  assert.throws(() => svc.adminRemoveParticipant(zeroB.uid), /管理者/);

  // 管理者先移除 zeroA 後，一般使用者亦不可恢復
  svc.loginAsMockAccount('mock-admin-01');
  svc.adminRemoveParticipant(zeroA.uid);
  svc.loginAsMockAccount(zeroB.uid);
  assert.throws(() => svc.adminRestoreParticipant(zeroA.uid), /管理者/);
});

await runTest(50, 'V3.0.3 曾推薦景點（含已撤回）或曾上傳圖片的零票匿名參與者受保護，禁止直接移除', () => {
  const store = new MemoryStorage();
  const svc = new MockStorageAdapter(store, 'test_v303_key', { legacyStorageKey: null });

  // 情境 A：零票但曾推薦景點
  const recommender = svc.startAnonymousAdventure('推薦景點零票者');
  svc.recommendAttraction({
    name: '受保護推薦秘境',
    county: '南投縣',
    category: '親子生態農莊',
    indoorOutdoor: '戶外',
    recommendReason: '環境清幽適合親子'
  });

  // 情境 B：零票但曾上傳圖片（無推薦景點的孤立圖片關聯亦受保護）
  const uploader = svc.startAnonymousAdventure('上傳圖片零票者');
  svc.state.uploadedImages = [{ imageId: 'orphan__slot0', ownerUid: uploader.uid }];

  svc.loginAsMockAccount('mock-admin-01');
  const evalRec = svc.adminEvaluateParticipantRemoval(recommender.uid);
  assert.equal(evalRec.canRemove, false);
  assert.equal(evalRec.recommendedCount, 1);
  assert.throws(() => svc.adminRemoveParticipant(recommender.uid), /推薦/);

  const evalUp = svc.adminEvaluateParticipantRemoval(uploader.uid);
  assert.equal(evalUp.canRemove, false);
  assert.equal(evalUp.uploadedImageCount, 1);
  assert.throws(() => svc.adminRemoveParticipant(uploader.uid), /圖片/);
});

await runTest(51, 'V3.0.3 已移除參與者再次開啟／重新登入不得自動恢復身分、不得投票且不重入統計', () => {
  const store = new MemoryStorage();
  const svc = new MockStorageAdapter(store, 'test_v303_key', { legacyStorageKey: null });

  const zeroUser = svc.startAnonymousAdventure('被移除者');
  const origLastLogin = zeroUser.lastLoginAt;

  svc.loginAsMockAccount('mock-admin-01');
  svc.adminRemoveParticipant(zeroUser.uid);

  // 模擬被移除者重新開啟瀏覽器／恢復原 UID 工作階段
  const relogin = svc.loginAsMockAccount(zeroUser.uid);
  assert.equal(relogin.user.isDisabled, true);
  assert.equal(relogin.user.lastLoginAt, origLastLogin, '被移除者不應更新最後活動時間');

  // 被移除者不可投票、不可改名、不可推薦景點
  assert.throws(() => svc.toggleVote('init-tc-01'), /停用/);
  assert.throws(() => svc.updateMyDisplayName('偷改名'), /停用/);
  assert.throws(() => svc.recommendAttraction({ name: '偷推景點', county: '台中市' }), /停用/);

  // 確認仍被排除於管理者統計與交叉表之外
  svc.loginAsMockAccount('mock-admin-01');
  const stats = svc.adminGetDashboardStats();
  const ct = svc.adminGetCrossTabMatrix();
  assert.equal(stats.summary.removedParticipantCount, 1);
  assert.equal(ct.participants.some((p) => p.uid === zeroUser.uid), false);
});

await runTest(52, 'V3.0.3 同名有效參與者匯出 CSV 時自動附掛 UID 簡碼區分，避免欄位撞名', () => {
  const store = new MemoryStorage();
  const svc = new MockStorageAdapter(store, 'test_v303_key', { legacyStorageKey: null });

  const u1 = svc.startAnonymousAdventure('同名旅伴');
  svc.toggleVote('init-tc-01');
  const u2 = svc.startAnonymousAdventure('同名旅伴');
  svc.toggleVote('init-tc-02');

  svc.loginAsMockAccount('mock-admin-01');
  const matrix = svc.adminGetCrossTabMatrix();
  const csv = buildCrossTabCsv(matrix);
  const headerLine = csv.replace(/^\uFEFF/, '').split('\r\n')[0];

  assert.ok(headerLine.includes(`同名旅伴[#${u1.uid.slice(0, 8)}]`), '同名第 1 位應含 UID 簡碼');
  assert.ok(headerLine.includes(`同名旅伴[#${u2.uid.slice(0, 8)}]`), '同名第 2 位應含 UID 簡碼');
});

await runTest(53, 'V3.0.3 選項 A：推薦景點寫入 hasContribution 不可逆標記，既有舊文件無此欄位仍完全相容', () => {
  const store = new MemoryStorage();
  const svc = new MockStorageAdapter(store, 'test_v303_optA', { legacyStorageKey: null });

  // 既有舊文件不含 hasContribution 欄位
  const legacyZero = svc.startAnonymousAdventure('舊版無標記零票者');
  delete svc.state.users.find((u) => u.uid === legacyZero.uid).hasContribution;

  // 新推薦者推薦景點後自動帶有 hasContribution: true
  const contributor = svc.startAnonymousAdventure('新推薦者');
  svc.recommendAttraction({
    name: '選項A測試秘境',
    county: '彰化縣',
    category: '都會公園綠地',
    indoorOutdoor: '戶外',
    recommendReason: '草地寬廣'
  });
  const contribUser = svc.state.users.find((u) => u.uid === contributor.uid);
  assert.equal(contribUser.hasContribution, true);

  svc.loginAsMockAccount('mock-admin-01');
  // 舊版零票無 hasContribution 欄位者可正常移除與恢復
  const rem = svc.adminRemoveParticipant(legacyZero.uid);
  assert.equal(rem.isDisabled, true);
  const res = svc.adminRestoreParticipant(legacyZero.uid);
  assert.equal(res.isDisabled, false);

  // 具備 hasContribution 標記者即使推薦景點被清掉也仍受保護禁止移除
  svc.state.attractions = svc.state.attractions.filter((a) => a.recommendedByUid !== contributor.uid);
  const evalContrib = svc.adminEvaluateParticipantRemoval(contributor.uid);
  assert.equal(evalContrib.canRemove, false);
  assert.throws(() => svc.adminRemoveParticipant(contributor.uid), /貢獻保護標記/);
});

await runTest(54, 'V3.0.3 選項 A：adminRemoveParticipant 強制使用 getDocsFromServer 雙重查核，舊版競態發生時自動補償恢復且絕不回報成功', async () => {
  const adapter = new FirebaseCloudAdapter({ useEmulator: true });
  adapter._isAdmin = true;
  adapter._authUser = { uid: 'admin-1', email: 'admin@example.com' };
  adapter._myUserDoc = { uid: 'admin-1', displayName: '管理者', role: 'admin', isDisabled: false };
  adapter._adminUsers = [
    { uid: 'anon-legacy-race', displayName: '舊版競態者', authType: 'anonymous', role: 'member', isDisabled: false }
  ];

  // 模擬伺服器狀態：交易前 0 推薦、交易提交後（舊版 V3.0.2 搶先推薦）交易後複查偵測到 1 筆推薦！
  const userState = { uid: 'anon-legacy-race', displayName: '舊版競態者', authProvider: 'anonymous', isDisabled: false };
  let serverQueryRound = 0;
  let txCalls = 0;

  adapter._db = {};
  adapter._sdk = {
    fsMod: {
      doc: (_db, col, id) => ({ col, id }),
      collection: (_db, col) => ({ col }),
      where: (f, op, v) => ({ f, op, v }),
      limit: (n) => ({ n }),
      query: (colRef, ...rest) => ({ col: colRef.col, rest }),
      serverTimestamp: () => 'SERVER_TS',
      getDocs: () => { throw new Error('FORBIDDEN_CACHED_GETDOCS_CALLED'); },
      getDocsFromServer: async (q) => {
        // 每輪雙查詢（attractions + attraction_images）
        if (q.col === 'attractions') serverQueryRound += 1;
        // 第 1 輪（交易前）：無推薦無圖片；第 2 輪（交易後）：偵測到舊版 V3.0.2 新增推薦景點！
        if (serverQueryRound >= 2 && q.col === 'attractions') {
          return { empty: false };
        }
        return { empty: true };
      },
      runTransaction: async (_db, fn) => {
        txCalls += 1;
        const tx = {
          get: async (ref) => {
            if (ref.col === 'users') return { exists: () => true, data: () => ({ ...userState }) };
            return { exists: () => false, data: () => null };
          },
          update: (ref, patch) => {
            if (ref.col === 'users') Object.assign(userState, patch);
          }
        };
        return await fn(tx);
      }
    }
  };

  await assert.rejects(
    () => adapter.adminRemoveParticipant('anon-legacy-race'),
    /已自動補償恢復其身分，本次移除未完成/
  );
  assert.equal(txCalls, 2, '應執行 1 次移除交易 ＋ 1 次補償恢復交易');
  assert.equal(userState.isDisabled, false, '補償恢復後帳號必須還原為正常狀態 isDisabled=false');
  assert.equal(userState.restoredByUid, 'admin-1');
});

await runTest(55, 'V3.0.3 選項 A：補償恢復失敗（斷線／權限異常）時絕不回報移除成功，並提示重新檢查與人工恢復指引', async () => {
  const adapter = new FirebaseCloudAdapter({ useEmulator: true });
  adapter._isAdmin = true;
  adapter._authUser = { uid: 'admin-1', email: 'admin@example.com' };
  adapter._myUserDoc = { uid: 'admin-1', displayName: '管理者', role: 'admin', isDisabled: false };
  adapter._adminUsers = [
    { uid: 'anon-rollback-fail', displayName: '斷線異常者', authType: 'anonymous', role: 'member', isDisabled: false }
  ];

  const userState = { uid: 'anon-rollback-fail', displayName: '斷線異常者', authProvider: 'anonymous', isDisabled: false };
  let serverQueryRound = 0;
  let txCalls = 0;

  adapter._db = {};
  adapter._sdk = {
    fsMod: {
      doc: (_db, col, id) => ({ col, id }),
      collection: (_db, col) => ({ col }),
      where: (f, op, v) => ({ f, op, v }),
      limit: (n) => ({ n }),
      query: (colRef, ...rest) => ({ col: colRef.col, rest }),
      serverTimestamp: () => 'SERVER_TS',
      getDocsFromServer: async (q) => {
        if (q.col === 'attractions') serverQueryRound += 1;
        if (serverQueryRound >= 2 && q.col === 'attraction_images') {
          return { empty: false };
        }
        return { empty: true };
      },
      runTransaction: async (_db, fn) => {
        txCalls += 1;
        if (txCalls === 2) {
          throw new Error('NETWORK_DISCONNECTED_DURING_ROLLBACK');
        }
        const tx = {
          get: async (ref) => {
            if (ref.col === 'users') return { exists: () => true, data: () => ({ ...userState }) };
            return { exists: () => false, data: () => null };
          },
          update: (ref, patch) => {
            if (ref.col === 'users') Object.assign(userState, patch);
          }
        };
        return await fn(tx);
      }
    }
  };

  await assert.rejects(
    () => adapter.adminRemoveParticipant('anon-rollback-fail'),
    /自動補償恢復失敗.*已移除.*手動點擊「恢復」/
  );
  assert.equal(txCalls, 2);
});

await runTest(56, 'V3.0.3 選項 A：交易後伺服器查詢斷線失敗時自動回滾並絕不回報移除成功', async () => {
  const adapter = new FirebaseCloudAdapter({ useEmulator: true });
  adapter._isAdmin = true;
  adapter._authUser = { uid: 'admin-1', email: 'admin@example.com' };
  adapter._myUserDoc = { uid: 'admin-1', displayName: '管理者', role: 'admin', isDisabled: false };
  adapter._adminUsers = [
    { uid: 'anon-postquery-fail', displayName: '複查斷線者', authType: 'anonymous', role: 'member', isDisabled: false }
  ];

  const userState = { uid: 'anon-postquery-fail', displayName: '複查斷線者', authProvider: 'anonymous', isDisabled: false };
  let serverQueryRound = 0;

  adapter._db = {};
  adapter._sdk = {
    fsMod: {
      doc: (_db, col, id) => ({ col, id }),
      collection: (_db, col) => ({ col }),
      where: (f, op, v) => ({ f, op, v }),
      limit: (n) => ({ n }),
      query: (colRef, ...rest) => ({ col: colRef.col, rest }),
      serverTimestamp: () => 'SERVER_TS',
      getDocsFromServer: async (q) => {
        if (q.col === 'attractions') serverQueryRound += 1;
        if (serverQueryRound >= 2) throw new Error('OFFLINE_POST_QUERY');
        return { empty: true };
      },
      runTransaction: async (_db, fn) => {
        const tx = {
          get: async (ref) => {
            if (ref.col === 'users') return { exists: () => true, data: () => ({ ...userState }) };
            return { exists: () => false, data: () => null };
          },
          update: (ref, patch) => {
            if (ref.col === 'users') Object.assign(userState, patch);
          }
        };
        return await fn(tx);
      }
    }
  };

  await assert.rejects(
    () => adapter.adminRemoveParticipant('anon-postquery-fail'),
    /交易後伺服器複查失敗.*已自動補償恢復.*本次移除未完成/
  );
  assert.equal(userState.isDisabled, false, '複查失敗後應已自動恢復為正常狀態');
});

const passed = results.filter((r) => r.pass).length;
console.log(`\n========================================`);
console.log(`V3.0.3 自動化驗證結果：${passed} / ${results.length} 項全數通過`);
console.log(`========================================`);

if (passed !== results.length) {
  process.exit(1);
}
