/**
 * 第一階段本機模擬資料層（V2.1：即時投票、暱稱匿名身分、V2→V3 安全遷移）
 *
 * 設計重點：
 * 1. 所有資料保存在瀏覽器 localStorage，重新整理與再次開啟後自動辨識既有身分。
 * 2. 點擊「我想去」立即加 1 票並生效；再次點擊立即取消（取消草稿／送出兩階段）。
 * 3. 提供「我選好了」非強制性完成標記，不鎖定選票；若後續修改選票，自動更新完成確認狀態。
 * 4. 完整支援 V2.0 舊版資料安全遷移至 V2.1，僅轉移舊版已正式送出選票並去重，絕不重複計票。
 * 5. 保留與未來 Firebase 資料層的分離設計（一般參與者為匿名 UID，管理者為 Google 帳號）。
 */

import { CONFIG } from '../config.js';
import {
  getInitialAttractions,
  resolvePhotoType,
  sortPhotosPreferReal
} from '../data/initialAttractions.js';
import { getInitialMockUsers, getInitialMockVotes } from '../data/mockUsers.js';
import {
  sanitizeText,
  sanitizeUrl,
  isPotentiallyDuplicateName
} from '../utils/sanitize.js';
import { createDefaultDeadlineIso, getVotingStatus, formatTaipeiDateTime } from '../utils/time.js';
import { buildDefaultPlaceholderPhotos, buildIconCoverPhotos } from '../utils/placeholder.js';
import { isSafePhotoUrl } from '../utils/imageUpload.js';

function generateId(prefix) {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

/**
 * 允許隨 contentVersion 更新的景點內容欄位白名單（絕不覆蓋 id、投票紀錄、status、isFinalSelected 或推薦者資訊）
 */
const CONTENT_MERGE_FIELDS = [
  'name', 'county', 'district', 'address', 'category', 'indoorOutdoor',
  'shortFeature', 'familyHighlight', 'highlights', 'mainFacilities',
  'suitability2to5', 'suitability6to8', 'suitability9to12',
  'drivingConvenience', 'parkingConvenience', 'diningConvenience',
  'strollerFriendly', 'rainyDayFriendly', 'suggestedDuration',
  'ticketPrice', 'openingHours', 'parkingInfo', 'inParkDining', 'nearbyDining',
  'officialUrl', 'googleMapsUrl', 'blogUrl',
  'photoAttribution', 'verifiedDate', 'extraNotes'
];

const URL_FIELDS = new Set(['officialUrl', 'googleMapsUrl', 'blogUrl']);

function isBlankOrPendingValue(val) {
  if (val === null || val === undefined) return true;
  const s = String(val).trim();
  return s === '' || s === CONFIG.UNVERIFIED_LABEL || s === CONFIG.UNPROVIDED_LABEL;
}

/**
 * 安全合併單一初始景點的內容欄位：
 * - 以景點 ID 對應，只更新內容白名單欄位。
 * - 空白欄位、待查證欄位及空照片陣列不得覆寫既有有效資料。
 * - 保留既有 status、isFinalSelected、recommendedBy* 等系統與管理狀態。
 */
export function mergeAttractionContent(existing, incoming) {
  if (!existing || !incoming || existing.id !== incoming.id) return existing;

  const merged = { ...existing };

  for (const field of CONTENT_MERGE_FIELDS) {
    const nextVal = incoming[field];
    const currVal = existing[field];

    // 空白或待查證值，若既有已有有效資料，不得覆寫！
    if (isBlankOrPendingValue(nextVal)) {
      if (isBlankOrPendingValue(currVal) && nextVal !== undefined) {
        merged[field] = nextVal;
      }
      continue;
    }

    if (URL_FIELDS.has(field)) {
      const safe = sanitizeUrl(nextVal);
      if (safe) merged[field] = safe;
      continue;
    }

    merged[field] = nextVal;
  }

  // 照片陣列安全合併（優先順序：real > ai > icon_cover > placeholder）
  // 1. 空照片陣列不得覆寫既有照片。
  // 2. 真實照片（real）永遠優先，不得被 AI 示意圖、圖示封面或占位圖覆寫。
  // 3. AI 示意圖可升級取代圖示封面或占位圖，但不得覆寫既有真實照片。
  const PHOTO_RANK = { real: 4, ai: 3, icon_cover: 2, placeholder: 1 };
  const getBestPhotoRank = (arr) => {
    if (!Array.isArray(arr) || arr.length === 0) return 0;
    return Math.max(...arr.map((p) => PHOTO_RANK[resolvePhotoType(p)] || 1));
  };

  const existingRank = getBestPhotoRank(existing.photos);
  const incomingRank = getBestPhotoRank(incoming.photos);

  if (incomingRank > 0 && incomingRank >= existingRank) {
    merged.photos = sortPhotosPreferReal(incoming.photos);
  } else if (Array.isArray(existing.photos) && existing.photos.length > 0) {
    merged.photos = sortPhotosPreferReal(existing.photos);
  }

  // 若名稱或縣市更新且目前仍全為占位圖，確保占位圖文字同步
  if (Array.isArray(merged.photos) && merged.photos.every((p) => resolvePhotoType(p) === 'placeholder')) {
    merged.photos = buildDefaultPlaceholderPhotos(merged.name, merged.county);
  }

  merged.updatedAt = incoming.updatedAt || new Date().toISOString();
  return merged;
}

/**
 * 依據 contentVersion 安全同步既有 localStorage 內的初始景點內容
 * 保留：所有投票紀錄、使用者推薦景點（isInitial === false）、管理設定、停用狀態與最終入選狀態。
 */
export function syncInitialAttractionsContent(state, latestInitialList, targetContentVersion = CONFIG.CONTENT_VERSION) {
  if (!state || !Array.isArray(state.attractions)) return state;
  const incomingMap = new Map(latestInitialList.map((a) => [a.id, a]));

  state.attractions = state.attractions.map((attr) => {
    if (attr.isInitial && incomingMap.has(attr.id)) {
      return mergeAttractionContent(attr, incomingMap.get(attr.id));
    }
    // 使用者推薦景點（isInitial === false）原封不動完整保留
    return attr;
  });

  state.contentVersion = targetContentVersion;
  return state;
}

/**
 * 安全轉換 V2.0（含草稿與正式選票）資料為 V2.1（單一即時選票）結構
 * 原則：只繼承舊版「已正式送出」之去重有效選票，徹底隔離未送出草稿，防止重複計票或灌票。
 */
export function migrateV2ToV3State(v2State) {
  if (!v2State || typeof v2State !== 'object') return null;

  const attractions = Array.isArray(v2State.attractions)
    ? v2State.attractions.map((a) => ({
        ...a,
        photos: Array.isArray(a.photos) && a.photos.every((p) => p.isPlaceholder)
          ? buildDefaultPlaceholderPhotos(a.name, a.county)
          : (a.photos || buildDefaultPlaceholderPhotos(a.name, a.county))
      }))
    : getInitialAttractions();

  const activeSet = new Set(attractions.filter((a) => a.status === 'active').map((a) => a.id));
  const maxVotes = v2State.settings?.maxVotes || CONFIG.MAX_VOTES;
  const catalogVersion = Number(v2State.catalogVersion) || 1;

  const users = Array.isArray(v2State.users)
    ? v2State.users.map((u) => ({
        ...u,
        authType: u.role === 'admin' ? 'google' : 'anonymous',
        email: u.role === 'admin' ? (u.email || 'admin@familytrip.local') : ''
      }))
    : getInitialMockUsers();

  const votes = {};
  const oldVotes = v2State.votes || {};
  for (const u of users) {
    const oldRec = oldVotes[u.uid];
    // 僅轉換已正式送出之選票，嚴格排除未送出草稿並去重、限制於上限內
    const rawSubmitted = oldRec && oldRec.submittedAt && Array.isArray(oldRec.submittedIds)
      ? oldRec.submittedIds
      : [];
    const dedupedValid = [...new Set(rawSubmitted)]
      .filter((id) => activeSet.has(id))
      .slice(0, maxVotes);

    votes[u.uid] = {
      selectedIds: dedupedValid,
      updatedAt: oldRec?.submittedAt || null,
      isSelectionConfirmed: dedupedValid.length > 0,
      selectionConfirmedAt: dedupedValid.length > 0 ? oldRec.submittedAt : null,
      lastViewedCatalogVersion: Number(oldRec?.confirmedCatalogVersion) || catalogVersion
    };
  }

  return {
    schemaVersion: 3,
    migratedFromV2At: new Date().toISOString(),
    currentUserUid: v2State.currentUserUid || null,
    settings: {
      deadlineIso: v2State.settings?.deadlineIso || createDefaultDeadlineIso(),
      manualClosed: Boolean(v2State.settings?.manualClosed),
      maxVotes
    },
    catalogVersion,
    catalogHistory: Array.isArray(v2State.catalogHistory) ? v2State.catalogHistory : [],
    users,
    attractions,
    votes,
    notifications: Array.isArray(v2State.notifications) ? v2State.notifications : []
  };
}

/**
 * 相容性遷移：將 schemaVersion 3 升級至 schemaVersion 4（補齊軟刪除紀錄欄位）
 * 保留所有既有景點、25 張圖片、投票紀錄、使用者資料與管理設定。
 */
export function migrateV3ToV4State(v3State) {
  if (!v3State || typeof v3State !== 'object') return v3State;
  const attractions = Array.isArray(v3State.attractions)
    ? v3State.attractions.map((a) => ({
        deletedAt: null,
        deletedByUid: null,
        deletedByName: null,
        deletedVoteCount: 0,
        restoredAt: null,
        restoredByUid: null,
        ...a
      }))
    : [];
  return {
    ...v3State,
    schemaVersion: 4,
    attractions
  };
}

/**
 * 相容性遷移：將 schemaVersion 4 升級至 schemaVersion 5（補齊 V2.3 智慧補全來源與授權追蹤欄位）
 * 保留所有既有 13 景點、25 張圖片、軟刪除紀錄、投票與管理設定。
 */
export function migrateV4ToV5State(v4State) {
  if (!v4State || typeof v4State !== 'object') return v4State;
  const attractions = Array.isArray(v4State.attractions)
    ? v4State.attractions.map((a) => ({
        sourceUrls: Array.isArray(a.sourceUrls) ? a.sourceUrls : [],
        dataAttribution: typeof a.dataAttribution === 'string' ? a.dataAttribution : '',
        ...a
      }))
    : [];
  return {
    ...v4State,
    schemaVersion: CONFIG.SCHEMA_VERSION,
    attractions
  };
}

function createDefaultState({ mode = 'sample', initialUserUid = null } = {}) {
  const users = getInitialMockUsers();
  const attractions = getInitialAttractions().map((a) => ({
    deletedAt: null,
    deletedByUid: null,
    deletedByName: null,
    deletedVoteCount: 0,
    restoredAt: null,
    restoredByUid: null,
    ...a
  }));
  const votes = mode === 'clean'
    ? Object.fromEntries(
        users.map((u) => [
          u.uid,
          {
            selectedIds: [],
            updatedAt: null,
            isSelectionConfirmed: false,
            selectionConfirmedAt: null,
            lastViewedCatalogVersion: 1
          }
        ])
      )
    : getInitialMockVotes();

  return {
    schemaVersion: CONFIG.SCHEMA_VERSION,
    contentVersion: CONFIG.CONTENT_VERSION,
    currentUserUid: initialUserUid, // 首次開啟為 null，引導輸入暱稱後一鍵「開始探險」
    settings: {
      deadlineIso: createDefaultDeadlineIso(),
      manualClosed: false,
      maxVotes: CONFIG.MAX_VOTES
    },
    catalogVersion: 1,
    catalogHistory: [],
    users,
    attractions,
    votes,
    notifications: []
  };
}

export class MockStorageAdapter {
  constructor(storage = null, storageKey = CONFIG.STORAGE_KEY, options = {}) {
    this.storage = storage || (typeof window !== 'undefined' ? window.localStorage : null);
    this.storageKey = storageKey;
    this.legacyStorageKey = options.legacyStorageKey ?? CONFIG.LEGACY_V2_STORAGE_KEY;
    this.lastRecommendTimestamps = new Map();
    this.listeners = new Set();
    this.state = this._load();
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async init() {
    return true;
  }

  isFirebaseMode() {
    return false;
  }

  getConnectionStatus() {
    return {
      isFirebaseMode: false,
      mode: 'mock',
      state: 'connected',
      authReady: true,
      message: '獨立本機模擬開發模式（資料存於 localStorage，與正式雲端完全隔離）',
      detail: '',
      lastSyncedAt: new Date().toISOString()
    };
  }

  async getFirebaseIdToken() {
    return '';
  }

  getRawFirebaseAuthUser() {
    return null;
  }

  _notify() {
    for (const fn of this.listeners) {
      try {
        fn();
      } catch (err) {
        console.error('State listener error:', err);
      }
    }
  }

  _load() {
    if (!this.storage) {
      return createDefaultState();
    }
    try {
      const rawSaved = this.storage.getItem(this.storageKey);
      if (rawSaved) {
        let parsed = JSON.parse(rawSaved);
        if (parsed && parsed.schemaVersion >= 3 && parsed.schemaVersion <= CONFIG.SCHEMA_VERSION && Array.isArray(parsed.attractions)) {
          let dirty = false;
          if (parsed.schemaVersion < 4) {
            parsed = migrateV3ToV4State(parsed);
            dirty = true;
          }
          if (parsed.schemaVersion < CONFIG.SCHEMA_VERSION) {
            parsed = migrateV4ToV5State(parsed);
            dirty = true;
          }
          if ((parsed.contentVersion || 1) < CONFIG.CONTENT_VERSION) {
            syncInitialAttractionsContent(parsed, getInitialAttractions(), CONFIG.CONTENT_VERSION);
            dirty = true;
          }
          if (dirty) {
            this._saveState(parsed);
          }
          return parsed;
        }
      }

      // 若偵測到舊版 V2.0 資料，安全遷移至最新版（僅繼承正式選票、不重複計票，並同步最新初始景點內容）
      if (this.legacyStorageKey) {
        const rawV2 = this.storage.getItem(this.legacyStorageKey);
        if (rawV2) {
          const parsedV2 = JSON.parse(rawV2);
          if (parsedV2 && parsedV2.schemaVersion === 2) {
            const migratedV3 = migrateV2ToV3State(parsedV2);
            if (migratedV3) {
              const migrated = migrateV4ToV5State(migrateV3ToV4State(migratedV3));
              syncInitialAttractionsContent(migrated, getInitialAttractions(), CONFIG.CONTENT_VERSION);
              this._saveState(migrated);
              return migrated;
            }
          }
        }
      }

      const fresh = createDefaultState();
      this._saveState(fresh);
      return fresh;
    } catch {
      const fresh = createDefaultState();
      this._saveState(fresh);
      return fresh;
    }
  }

  _saveState(stateObj) {
    if (this.storage) {
      this.storage.setItem(this.storageKey, JSON.stringify(stateObj));
    }
  }

  _commit() {
    this._saveState(this.state);
    this._notify();
  }

  _getUserByUid(uid) {
    if (!uid) return null;
    return this.state.users.find((u) => u.uid === uid) || null;
  }

  _requireUser() {
    const user = this._getUserByUid(this.state.currentUserUid);
    if (!user) {
      throw new Error('請先輸入暱稱開始探險，即可立即投票與推薦景點！');
    }
    if (user.isDisabled) {
      throw new Error('此身分目前已被管理者停用，無法執行投票或推薦操作。');
    }
    return user;
  }

  _requireAdmin() {
    const user = this._requireUser();
    if (user.role !== 'admin') {
      throw new Error('權限不足：此功能僅限管理者使用。');
    }
    return user;
  }

  _ensureVoteRecord(uid) {
    if (!this.state.votes[uid]) {
      this.state.votes[uid] = {
        selectedIds: [],
        updatedAt: null,
        isSelectionConfirmed: false,
        selectionConfirmedAt: null,
        lastViewedCatalogVersion: this.state.catalogVersion
      };
    }
    return this.state.votes[uid];
  }

  _getActiveAttractionIdSet() {
    return new Set(
      this.state.attractions
        .filter((a) => a.status === 'active')
        .map((a) => a.id)
    );
  }

  /**
   * 計算各景點目前即時有效票數（僅計算：未停用帳號 + 目前有效選擇 + 該景點仍有效）
   */
  _computeVoteCountMap() {
    const counts = new Map();
    for (const a of this.state.attractions) {
      counts.set(a.id, 0);
    }
    const activeUserUids = new Set(
      this.state.users.filter((u) => !u.isDisabled).map((u) => u.uid)
    );
    for (const [uid, record] of Object.entries(this.state.votes)) {
      if (!activeUserUids.has(uid)) continue;
      if (!record || !Array.isArray(record.selectedIds) || record.selectedIds.length === 0) continue;
      const uniqueIds = new Set(record.selectedIds);
      for (const id of uniqueIds) {
        if (counts.has(id)) {
          counts.set(id, counts.get(id) + 1);
        }
      }
    }
    return counts;
  }

  _getUnseenNewAttractionsForUser(uid) {
    const record = this.state.votes[uid];
    const lastViewed = record?.lastViewedCatalogVersion ?? this.state.catalogVersion;
    if (lastViewed >= this.state.catalogVersion) {
      return [];
    }
    const activeIds = this._getActiveAttractionIdSet();
    const seen = new Set();
    const items = [];
    for (const entry of this.state.catalogHistory) {
      if (entry.version > lastViewed && activeIds.has(entry.attractionId) && !seen.has(entry.attractionId)) {
        seen.add(entry.attractionId);
        const attr = this.state.attractions.find((a) => a.id === entry.attractionId);
        if (attr) {
          items.push({
            id: attr.id,
            name: attr.name,
            county: attr.county,
            recommendedByName: attr.recommendedByName,
            recommendedAt: attr.recommendedAt,
            version: entry.version
          });
        }
      }
    }
    return items;
  }

  // =========================================================================
  // 身分識別（一般參與者：暱稱＋匿名 UID；管理者：模擬 Google 帳號）
  // =========================================================================

  getCurrentUser() {
    const user = this._getUserByUid(this.state.currentUserUid);
    return user ? { ...user } : null;
  }

  /**
   * 首次開啟輸入暱稱並一鍵「開始探險」（自動建立匿名 UID，免 Email/密碼/註冊）
   */
  startAnonymousAdventure(nickname) {
    const cleanName = sanitizeText(nickname, 30);
    if (!cleanName) {
      throw new Error('請輸入您的名字或暱稱（例如：小美、大明爸爸）！');
    }

    const now = new Date().toISOString();
    const newUser = {
      uid: generateId('anon'),
      authType: 'anonymous',
      email: '',
      displayName: cleanName,
      role: 'member', // 嚴禁由前端自行設定管理者權限
      isDisabled: false,
      firstLoginAt: now,
      lastLoginAt: now
    };
    this.state.users.push(newUser);
    this.state.votes[newUser.uid] = {
      selectedIds: [],
      updatedAt: null,
      isSelectionConfirmed: false,
      selectionConfirmedAt: null,
      lastViewedCatalogVersion: this.state.catalogVersion
    };
    this.state.currentUserUid = newUser.uid;
    this._commit();
    return { ...newUser };
  }

  /**
   * 開發測試區專用：列出模擬帳號（供開發人員切換測試一般參與者與管理者）
   */
  listMockAccountsForSwitcher() {
    return this.state.users.map((u) => ({
      uid: u.uid,
      authType: u.authType || (u.role === 'admin' ? 'google' : 'anonymous'),
      email: u.role === 'admin' ? u.email : '',
      displayName: u.displayName,
      role: u.role,
      isDisabled: u.isDisabled
    }));
  }

  loginAsMockAccount(uid) {
    const user = this._getUserByUid(uid);
    if (!user) {
      throw new Error('找不到指定的模擬身分。');
    }
    // 被移除者再次開啟／切回時，絕不自動恢復 isDisabled，亦不篡改最後活動時間
    if (!user.isDisabled) {
      user.lastLoginAt = new Date().toISOString();
    }
    this.state.currentUserUid = user.uid;
    if (!user.isDisabled) {
      this._ensureVoteRecord(user.uid);
    }
    this._commit();

    return {
      user: { ...user },
      unseenNewAttractions: user.isDisabled ? [] : this._getUnseenNewAttractionsForUser(user.uid)
    };
  }

  logout() {
    this.state.currentUserUid = null;
    this._commit();
  }

  updateMyDisplayName(displayName) {
    const user = this._requireUser();
    const cleanName = sanitizeText(displayName, 30);
    if (!cleanName) {
      throw new Error('暱稱不可為空白。');
    }
    user.displayName = cleanName;
    for (const a of this.state.attractions) {
      if (a.recommendedByUid === user.uid) {
        a.recommendedByName = cleanName;
      }
    }
    this._commit();
    return { ...user };
  }

  // =========================================================================
  // 投票截止時間與系統設定
  // =========================================================================

  getPublicSettings() {
    return {
      deadlineIso: this.state.settings.deadlineIso,
      manualClosed: this.state.settings.manualClosed,
      maxVotes: this.state.settings.maxVotes || CONFIG.MAX_VOTES,
      catalogVersion: this.state.catalogVersion
    };
  }

  getVotingStatus(nowMs = Date.now()) {
    return getVotingStatus(this.state.settings, nowMs);
  }

  // =========================================================================
  // 景點瀏覽、推薦與個人編輯
  // =========================================================================

  getPublicAttractions({ includeDisabled = false } = {}) {
    if (includeDisabled) {
      this._requireAdmin();
    }
    const counts = this._computeVoteCountMap();
    const current = this.getCurrentUser();
    const unseenIds = new Set(
      current ? this._getUnseenNewAttractionsForUser(current.uid).map((x) => x.id) : []
    );
    const nowMs = Date.now();
    const RECENT_NEW_MS = 72 * 60 * 60 * 1000;

    return this.state.attractions
      .filter((a) => (includeDisabled ? a.status !== 'deleted' : a.status === 'active'))
      .map((a) => {
        const isRecentRec = !a.isInitial && (nowMs - new Date(a.recommendedAt).getTime() <= RECENT_NEW_MS);
        return {
          ...a,
          photos: Array.isArray(a.photos) ? a.photos.map((p) => ({ ...p })) : [],
          voteCount: counts.get(a.id) || 0,
          isNewBadge: !a.isInitial && (unseenIds.has(a.id) || isRecentRec)
        };
      });
  }

  getAttractionById(id) {
    const attr = this.state.attractions.find((a) => a.id === id);
    if (!attr) return null;
    const current = this.getCurrentUser();
    if (attr.status !== 'active' && current?.role !== 'admin') {
      return null;
    }
    const counts = this._computeVoteCountMap();
    return {
      ...attr,
      photos: Array.isArray(attr.photos) ? attr.photos.map((p) => ({ ...p })) : [],
      voteCount: counts.get(attr.id) || 0
    };
  }

  findPotentialDuplicates(inputName, excludeId = null) {
    const clean = sanitizeText(inputName, 80);
    if (clean.length < 2) return [];
    return this.state.attractions
      .filter((a) => a.status === 'active' && a.id !== excludeId)
      .filter((a) => isPotentiallyDuplicateName(clean, a.name))
      .map((a) => ({ id: a.id, name: a.name, county: a.county }));
  }

  recommendAttraction(payload) {
    const user = this._requireUser();
    const votingStatus = this.getVotingStatus();
    if (!votingStatus.isOpen) {
      throw new Error('目前已停止投票，暫時無法新增推薦景點；待管理者重新開放後即可繼續推薦。');
    }

    // 防連點保護
    const nowMs = Date.now();
    const lastMs = this.lastRecommendTimestamps.get(user.uid) || 0;
    if (nowMs - lastMs < CONFIG.SUBMIT_COOLDOWN_MS) {
      throw new Error('送出速度過快，請稍候 2 秒再試，避免重複建立相同景點。');
    }

    const name = sanitizeText(payload?.name, 80);
    const county = CONFIG.COUNTIES.includes(payload?.county) ? payload.county : '其他中部縣市';
    if (!name) {
      throw new Error('請填寫景點名稱或推薦內容。');
    }

    const safeOfficial = sanitizeUrl(payload?.officialUrl || '');
    const safeMaps = sanitizeUrl(payload?.googleMapsUrl || '');
    const safeBlog = sanitizeUrl(payload?.blogUrl || '');
    if (safeOfficial === null || safeMaps === null || safeBlog === null) {
      throw new Error('網址格式不正確，必須以 http:// 或 https:// 開頭。');
    }

    const U = CONFIG.UNVERIFIED_LABEL;
    const pickEnum = (val, allowed, fallback = U) => (allowed.includes(val) ? val : fallback);
    const pickText = (val, maxLen, fallback = U) => {
      const s = sanitizeText(val, maxLen);
      return s || fallback;
    };

    const district = pickText(payload?.district, 30, U);
    const address = pickText(payload?.address, 180, U);
    const category = pickEnum(payload?.category, CONFIG.CATEGORIES, '其他類型');
    const indoorOutdoor = pickEnum(payload?.indoorOutdoor, CONFIG.INDOOR_OUTDOOR_OPTIONS, U);
    const recommendReason = sanitizeText(payload?.recommendReason, 400) || CONFIG.UNPROVIDED_LABEL;
    const highlights = pickText(
      payload?.highlights,
      450,
      recommendReason !== CONFIG.UNPROVIDED_LABEL ? recommendReason : U
    );
    const shortFeature = pickText(
      payload?.shortFeature,
      100,
      highlights !== U ? sanitizeText(highlights, 80) : U
    );
    const familyHighlight = pickText(payload?.familyHighlight, 100, `${category}・${indoorOutdoor}`);
    const extraNotes = sanitizeText(payload?.extraNotes, 600) || '';

    // 安全處理圖片陣列（優先順序：real > ai > icon_cover > placeholder；絕不接受惡意 URL 或過大檔案）
    let sanitizedPhotos = [];
    if (Array.isArray(payload?.photos) && payload.photos.length > 0) {
      sanitizedPhotos = payload.photos
        .filter((p) => p && isSafePhotoUrl(p.url))
        .slice(0, 5)
        .map((p) => {
          const pType = resolvePhotoType(p);
          return {
            url: String(p.url).trim(),
            caption: sanitizeText(p.caption, 120) || `${name} 照片`,
            imageType: pType,
            isPlaceholder: pType === 'placeholder' || pType === 'icon_cover',
            source: sanitizeText(p.source, 160) || '',
            ...(p.author ? { author: sanitizeText(p.author, 80) } : {}),
            ...(p.license ? { license: sanitizeText(p.license, 80) } : {}),
            ...(p.licenseUrl && sanitizeUrl(p.licenseUrl) ? { licenseUrl: sanitizeUrl(p.licenseUrl) } : {}),
            ...(p.sourcePage && sanitizeUrl(p.sourcePage) ? { sourcePage: sanitizeUrl(p.sourcePage) } : {}),
            ...(p.modifications ? { modifications: sanitizeText(p.modifications, 140) } : {}),
            ...(pType === 'ai'
              ? { disclaimer: sanitizeText(p.disclaimer, 160) || 'AI 生成之景點特色示意圖，非實景照片，實際設施以現場及官方資訊為準。' }
              : {})
          };
        });
    }
    if (sanitizedPhotos.length === 0) {
      sanitizedPhotos = buildIconCoverPhotos({ name, county, category });
    } else {
      sanitizedPhotos = sortPhotosPreferReal(sanitizedPhotos);
    }

    const coverType = resolvePhotoType(sanitizedPhotos[0]);
    const defaultPhotoAttr =
      coverType === 'icon_cover'
        ? '系統依景點類型自動產生之圖示式封面（非實景照片，亦非 AI 實景示意圖）'
        : coverType === 'ai'
          ? (sanitizedPhotos[0].source || 'AI 生成之景點特色示意圖')
          : (sanitizedPhotos[0].source || '合法授權真實照片');

    const safeSourceUrls = Array.isArray(payload?.sourceUrls)
      ? [...new Set(payload.sourceUrls.map((u) => sanitizeUrl(u)).filter(Boolean))].slice(0, 6)
      : [];

    const nowIso = new Date().toISOString();
    const newAttraction = {
      id: generateId('rec'),
      name,
      county,
      district,
      address,
      category,
      indoorOutdoor,
      photos: sanitizedPhotos,
      shortFeature,
      familyHighlight,
      highlights,
      mainFacilities: pickText(payload?.mainFacilities, 250, U),
      suitability2to5: pickEnum(payload?.suitability2to5, CONFIG.RATING_LEVELS, U),
      suitability6to8: pickEnum(payload?.suitability6to8, CONFIG.RATING_LEVELS, U),
      suitability9to12: pickEnum(payload?.suitability9to12, CONFIG.RATING_LEVELS, U),
      drivingConvenience: pickEnum(payload?.drivingConvenience, CONFIG.CONVENIENCE_LEVELS, U),
      parkingConvenience: pickEnum(payload?.parkingConvenience, CONFIG.CONVENIENCE_LEVELS, U),
      diningConvenience: pickEnum(payload?.diningConvenience, CONFIG.CONVENIENCE_LEVELS, U),
      strollerFriendly: pickEnum(payload?.strollerFriendly, CONFIG.RATING_LEVELS, U),
      rainyDayFriendly: pickEnum(payload?.rainyDayFriendly, CONFIG.RAINY_DAY_LEVELS, U),
      suggestedDuration: pickText(payload?.suggestedDuration, 60, U),
      ticketPrice: pickText(payload?.ticketPrice, 120, U),
      openingHours: pickText(payload?.openingHours, 120, U),
      parkingInfo: pickText(payload?.parkingInfo, 150, U),
      inParkDining: pickText(payload?.inParkDining, 150, U),
      nearbyDining: pickText(payload?.nearbyDining, 150, U),
      officialUrl: safeOfficial,
      googleMapsUrl: safeMaps,
      blogUrl: safeBlog,
      photoAttribution: sanitizeText(payload?.photoAttribution, 220) || defaultPhotoAttr,
      verifiedDate: pickText(payload?.verifiedDate, 30, U),
      sourceUrls: safeSourceUrls,
      dataAttribution: sanitizeText(payload?.dataAttribution, 300) || '',
      recommendReason,
      extraNotes,
      recommendedByUid: user.uid,
      recommendedByName: user.displayName,
      recommendedAt: nowIso,
      updatedAt: nowIso,
      isInitial: false,
      status: 'active',
      isFinalSelected: false,
      deletedAt: null,
      deletedByUid: null,
      deletedByName: null,
      deletedVoteCount: 0,
      restoredAt: null,
      restoredByUid: null
    };

    // 1. 立即正式上架（不經審核、不占 7 票額度、不自動投票）
    this.state.attractions.push(newAttraction);
    this.lastRecommendTimestamps.set(user.uid, nowMs);

    // 2. 遞增候選景點清單版本號
    this.state.catalogVersion += 1;
    const newVersion = this.state.catalogVersion;
    this.state.catalogHistory.push({
      version: newVersion,
      attractionId: newAttraction.id,
      attractionName: newAttraction.name,
      county: newAttraction.county,
      recommendedByUid: user.uid,
      recommendedByName: user.displayName,
      createdAt: nowIso
    });

    // 推薦者本人已看過自己推薦的景點
    const recommenderVote = this._ensureVoteRecord(user.uid);
    recommenderVote.lastViewedCatalogVersion = newVersion;

    // 3. 對所有已投票者（不含推薦者自己）產生簡潔站內新景點提醒（不要求重送原選票，不寄 Email）
    let notifiedCount = 0;
    for (const participant of this.state.users) {
      if (participant.isDisabled) continue;
      if (participant.uid === user.uid) continue;
      const voteRecord = this.state.votes[participant.uid];
      const hasVoted = Boolean(voteRecord && Array.isArray(voteRecord.selectedIds) && voteRecord.selectedIds.length > 0);
      if (!hasVoted) continue;

      const alreadyNotified = this.state.notifications.some(
        (n) => n.userUid === participant.uid && n.attractionId === newAttraction.id
      );
      if (alreadyNotified) continue;

      this.state.notifications.push({
        id: generateId('notif'),
        userUid: participant.uid,
        type: 'new_attraction',
        attractionId: newAttraction.id,
        attractionName: newAttraction.name,
        county: newAttraction.county,
        recommendedByName: user.displayName,
        catalogVersion: newVersion,
        createdAt: nowIso,
        isRead: false,
        readAt: null
      });
      notifiedCount += 1;
    }

    // V3.0.3 選項 A：推薦景點與不可逆貢獻保護標記同步寫入
    user.hasContribution = true;

    this._commit();
    return {
      attraction: { ...newAttraction, voteCount: 0, isNewBadge: true },
      notifiedCount,
      catalogVersion: newVersion
    };
  }

  updateMyRecommendedAttraction(id, payload) {
    const user = this._requireUser();
    const attr = this.state.attractions.find((a) => a.id === id);
    if (!attr) throw new Error('找不到指定的景點資料。');
    if (attr.recommendedByUid !== user.uid && user.role !== 'admin') {
      throw new Error('權限不足：您只能編輯自己推薦的景點。');
    }

    const name = sanitizeText(payload?.name, 80);
    const county = sanitizeText(payload?.county, 20);
    if (!name) throw new Error('景點名稱不可為空白。');
    if (!CONFIG.COUNTIES.includes(county)) throw new Error('請選擇有效的所在縣市。');

    const safeOfficial = sanitizeUrl(payload?.officialUrl ?? attr.officialUrl);
    const safeMaps = sanitizeUrl(payload?.googleMapsUrl ?? attr.googleMapsUrl);
    const safeBlog = sanitizeUrl(payload?.blogUrl ?? attr.blogUrl);
    if (safeOfficial === null || safeMaps === null || safeBlog === null) {
      throw new Error('網址格式不正確，僅允許以 http:// 或 https:// 開頭的連結。');
    }

    const metaChanged = attr.name !== name || attr.county !== county || (CONFIG.CATEGORIES.includes(payload?.category) && attr.category !== payload.category);
    attr.name = name;
    attr.county = county;
    attr.district = sanitizeText(payload?.district, 30) || CONFIG.UNPROVIDED_LABEL;
    attr.category = CONFIG.CATEGORIES.includes(payload?.category) ? payload.category : attr.category;
    attr.indoorOutdoor = CONFIG.INDOOR_OUTDOOR_OPTIONS.includes(payload?.indoorOutdoor)
      ? payload.indoorOutdoor
      : attr.indoorOutdoor;
    attr.recommendReason = sanitizeText(payload?.recommendReason, 400) || CONFIG.UNPROVIDED_LABEL;
    attr.highlights = attr.recommendReason;
    attr.extraNotes = sanitizeText(payload?.extraNotes, 600);
    attr.officialUrl = safeOfficial;
    attr.googleMapsUrl = safeMaps;
    attr.blogUrl = safeBlog;
    attr.updatedAt = new Date().toISOString();

    if (metaChanged && attr.photos.every((p) => resolvePhotoType(p) === 'icon_cover')) {
      attr.photos = buildIconCoverPhotos({ name: attr.name, county: attr.county, category: attr.category });
    } else if (metaChanged && attr.photos.every((p) => resolvePhotoType(p) === 'placeholder')) {
      attr.photos = buildDefaultPlaceholderPhotos(attr.name, attr.county);
    }

    if (attr.recommendedByUid === user.uid) {
      user.hasContribution = true;
    }
    this._commit();
    return { ...attr };
  }

  /**
   * 軟刪除使用者推薦景點（資料服務層強制驗證權限＋同步取消相關選票＋通知受影響投票者）
   * - 一般使用者：僅可刪除自己推薦（recommendedByUid === user.uid，嚴禁以暱稱判斷）且於投票截止前之非初始景點。
   * - 管理者：可刪除所有使用者推薦景點（不受截止時間限制）。
   * - 13 個初始景點：一律不得刪除（維持既有停用管理機制）。
   */
  softDeleteRecommendedAttraction(attractionId) {
    const user = this._requireUser();
    const attr = this.state.attractions.find((a) => a.id === attractionId);
    if (!attr) {
      throw new Error('找不到指定的景點資料。');
    }
    if (attr.status === 'deleted') {
      throw new Error('此景點已經被撤回刪除。');
    }
    if (attr.isInitial) {
      throw new Error('13 個初始候選景點不得直接刪除，僅可由管理者進行停用管理。');
    }

    const isAdmin = user.role === 'admin';
    if (!isAdmin) {
      // 嚴格以 UID 驗證擁有權，絕不以暱稱（displayName）判斷
      if (attr.recommendedByUid !== user.uid) {
        throw new Error('權限不足：您只能刪除自己推薦的景點。');
      }
      const votingStatus = this.getVotingStatus();
      if (!votingStatus.isOpen) {
        throw new Error('投票已截止或關閉，一般使用者無法自行撤回推薦景點，請洽管理者處理。');
      }
    }

    const nowIso = new Date().toISOString();
    const activeUserMap = new Map(
      this.state.users.filter((u) => !u.isDisabled).map((u) => [u.uid, u])
    );

    // 同步取消所有對此景點之選票、保留其他景點選票，並取消受影響使用者的「我選好了」完成狀態
    const affectedActiveVoterUids = [];
    for (const [voterUid, rec] of Object.entries(this.state.votes)) {
      if (!rec || !Array.isArray(rec.selectedIds)) continue;
      if (!rec.selectedIds.includes(attractionId)) continue;

      rec.selectedIds = rec.selectedIds.filter((id) => id !== attractionId);
      rec.updatedAt = nowIso;
      if (rec.isSelectionConfirmed) {
        rec.isSelectionConfirmed = false;
        rec.selectionConfirmedAt = null;
      }

      if (activeUserMap.has(voterUid)) {
        affectedActiveVoterUids.push(voterUid);
      }
    }

    // 軟刪除：保留原始景點資料與唯一 ID，記錄刪除狀態、時間、操作者 UID 與原得票數
    attr.status = 'deleted';
    attr.isFinalSelected = false;
    attr.deletedAt = nowIso;
    attr.deletedByUid = user.uid;
    attr.deletedByName = user.displayName;
    attr.deletedVoteCount = affectedActiveVoterUids.length;
    attr.updatedAt = nowIso;

    // 通知曾投票給該景點的使用者（不含刪除操作者本人）
    let notifiedVoterCount = 0;
    for (const voterUid of affectedActiveVoterUids) {
      if (voterUid === user.uid) continue;
      this.state.notifications.push({
        id: generateId('notif'),
        userUid: voterUid,
        type: 'attraction_withdrawn',
        attractionId: attr.id,
        attractionName: attr.name,
        county: attr.county,
        recommendedByName: attr.recommendedByName,
        withdrawnByName: isAdmin && user.uid !== attr.recommendedByUid ? '管理者' : attr.recommendedByName,
        createdAt: nowIso,
        isRead: false,
        readAt: null
      });
      notifiedVoterCount += 1;
    }

    this._commit();
    return {
      attraction: { ...attr },
      cancelledVoteCount: affectedActiveVoterUids.length,
      notifiedVoterCount
    };
  }

  // =========================================================================
  // 簡化即時投票機制（點擊即投票／取消，非強制「我選好了」確認狀態）
  // =========================================================================

  getMyVoteState() {
    const user = this._getUserByUid(this.state.currentUserUid);
    if (!user) return null;

    const record = this._ensureVoteRecord(user.uid);
    const activeSet = this._getActiveAttractionIdSet();
    const validSelectedIds = [...new Set(record.selectedIds || [])].filter((id) => activeSet.has(id));
    const unseenNewAttractions = this._getUnseenNewAttractionsForUser(user.uid);

    return {
      uid: user.uid,
      maxVotes: this.state.settings.maxVotes || CONFIG.MAX_VOTES,
      selectedIds: validSelectedIds,
      voteCount: validSelectedIds.length,
      hasVoted: validSelectedIds.length > 0,
      updatedAt: record.updatedAt,
      isSelectionConfirmed: Boolean(record.isSelectionConfirmed && validSelectedIds.length > 0),
      selectionConfirmedAt: record.selectionConfirmedAt,
      lastViewedCatalogVersion: record.lastViewedCatalogVersion ?? this.state.catalogVersion,
      latestCatalogVersion: this.state.catalogVersion,
      hasUnseenNewAttractions: validSelectedIds.length > 0 && unseenNewAttractions.length > 0,
      unseenNewAttractions
    };
  }

  /**
   * 點擊「我想去」立即投票並生效；再次點擊立即取消投票
   */
  toggleVote(attractionId) {
    const user = this._requireUser();
    const votingStatus = this.getVotingStatus();
    if (!votingStatus.isOpen) {
      throw new Error('投票已截止或關閉，目前無法修改選票。');
    }

    const attr = this.state.attractions.find((a) => a.id === attractionId && a.status === 'active');
    if (!attr) {
      throw new Error('找不到此有效候選景點，可能已被停用或移除。');
    }

    const record = this._ensureVoteRecord(user.uid);
    const activeSet = this._getActiveAttractionIdSet();
    const currentSelected = [...new Set((record.selectedIds || []).filter((id) => activeSet.has(id)))];
    const maxVotes = this.state.settings.maxVotes || CONFIG.MAX_VOTES;

    let action = 'added';
    if (currentSelected.includes(attractionId)) {
      record.selectedIds = currentSelected.filter((id) => id !== attractionId);
      action = 'removed';
    } else {
      if (currentSelected.length >= maxVotes) {
        throw new Error(`已經選滿 ${maxVotes} 個景點囉！請先取消其他景點再新增。`);
      }
      record.selectedIds = [...currentSelected, attractionId];
      action = 'added';
    }

    record.updatedAt = new Date().toISOString();
    // 若使用者先前已按過「我選好了」，修改選票後自動更新完成確認狀態（不鎖定選票）
    if (record.isSelectionConfirmed) {
      record.isSelectionConfirmed = false;
      record.selectionConfirmedAt = null;
    }

    this._commit();
    const updatedCount = this._computeVoteCountMap().get(attractionId) || 0;
    return {
      action,
      attractionName: attr.name,
      attractionVoteCount: updatedCount,
      voteState: this.getMyVoteState()
    };
  }

  /**
   * 非強制性「我選好了」確認按鈕（供管理者掌握是否完成挑選，不影響效力亦不鎖定選票）
   */
  confirmMySelectionDone() {
    const user = this._requireUser();
    const votingStatus = this.getVotingStatus();
    if (!votingStatus.isOpen) {
      throw new Error('投票已截止或關閉。');
    }
    const record = this._ensureVoteRecord(user.uid);
    const activeSet = this._getActiveAttractionIdSet();
    const validSelected = [...new Set(record.selectedIds || [])].filter((id) => activeSet.has(id));
    if (validSelected.length === 0) {
      throw new Error('請先至少選擇 1 個想去的景點，再點擊「我選好了」喔！');
    }
    record.selectedIds = validSelected;
    record.isSelectionConfirmed = true;
    record.selectionConfirmedAt = new Date().toISOString();
    record.lastViewedCatalogVersion = this.state.catalogVersion;
    this._commit();
    return this.getMyVoteState();
  }

  // =========================================================================
  // 簡化新景點通知與檢視狀態
  // =========================================================================

  getMyNotifications() {
    const user = this._getUserByUid(this.state.currentUserUid);
    if (!user) {
      return { items: [], unreadCount: 0, unseenNewAttractions: [], unreadWithdrawals: [] };
    }
    const activeIds = this._getActiveAttractionIdSet();
    const items = this.state.notifications
      .filter((n) => n.userUid === user.uid)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .map((n) => ({
        ...n,
        attractionStillActive: activeIds.has(n.attractionId)
      }));

    return {
      items,
      unreadCount: items.filter((n) => !n.isRead).length,
      unseenNewAttractions: this._getUnseenNewAttractionsForUser(user.uid),
      unreadWithdrawals: items.filter((n) => n.type === 'attraction_withdrawn' && !n.isRead)
    };
  }

  markWithdrawalNotificationsRead() {
    const user = this._requireUser();
    const nowIso = new Date().toISOString();
    let changed = false;
    for (const n of this.state.notifications) {
      if (n.userUid === user.uid && n.type === 'attraction_withdrawn' && !n.isRead) {
        n.isRead = true;
        n.readAt = nowIso;
        changed = true;
      }
    }
    if (changed) this._commit();
  }

  markNewAttractionsViewed() {
    const user = this._requireUser();
    const record = this._ensureVoteRecord(user.uid);
    record.lastViewedCatalogVersion = this.state.catalogVersion;
    const nowIso = new Date().toISOString();
    for (const n of this.state.notifications) {
      if (n.userUid === user.uid && !n.isRead) {
        n.isRead = true;
        n.readAt = nowIso;
      }
    }
    this._commit();
  }

  markNotificationRead(notificationId) {
    const user = this._requireUser();
    const notif = this.state.notifications.find(
      (n) => n.id === notificationId && n.userUid === user.uid
    );
    if (notif && !notif.isRead) {
      notif.isRead = true;
      notif.readAt = new Date().toISOString();
    }
    const record = this._ensureVoteRecord(user.uid);
    if ((record.lastViewedCatalogVersion || 0) < (notif?.catalogVersion || 0)) {
      record.lastViewedCatalogVersion = notif.catalogVersion;
    }
    this._commit();
  }

  // =========================================================================
  // 管理者專屬統計與後台功能（所有整體統計集中於管理後台，嚴格阻擋一般使用者）
  // =========================================================================

  adminGetDashboardStats() {
    this._requireAdmin();
    const activeAttractions = this.state.attractions.filter((a) => a.status === 'active');
    const activeIds = new Set(activeAttractions.map((a) => a.id));
    const counts = this._computeVoteCountMap();
    const activeUsers = this.state.users.filter((u) => !u.isDisabled);

    let votedUserCount = 0;
    let confirmedUserCount = 0;
    let totalValidVotes = 0;
    let unseenNewAttractionsUserCount = 0;

    for (const u of activeUsers) {
      const rec = this.state.votes[u.uid];
      const validIds = rec && Array.isArray(rec.selectedIds)
        ? [...new Set(rec.selectedIds)].filter((id) => activeIds.has(id))
        : [];
      if (validIds.length > 0) {
        votedUserCount += 1;
        totalValidVotes += validIds.length;
        if (rec.isSelectionConfirmed) {
          confirmedUserCount += 1;
        }
        if ((rec.lastViewedCatalogVersion || 0) < this.state.catalogVersion) {
          unseenNewAttractionsUserCount += 1;
        }
      }
    }

    const ranking = activeAttractions
      .map((a) => {
        const voteCount = counts.get(a.id) || 0;
        return {
          id: a.id,
          name: a.name,
          county: a.county,
          category: a.category,
          indoorOutdoor: a.indoorOutdoor,
          isInitial: a.isInitial,
          isFinalSelected: Boolean(a.isFinalSelected),
          voteCount,
          shareOfTotalVotesPct: totalValidVotes > 0 ? Number(((voteCount / totalValidVotes) * 100).toFixed(1)) : 0,
          voterSupportPct: votedUserCount > 0 ? Number(((voteCount / votedUserCount) * 100).toFixed(1)) : 0
        };
      })
      .sort((a, b) => b.voteCount - a.voteCount || (CONFIG.COUNTY_ORDER[a.county] || 99) - (CONFIG.COUNTY_ORDER[b.county] || 99));

    const countyMap = new Map(CONFIG.COUNTIES.map((c) => [c, { county: c, attractionCount: 0, totalVotes: 0 }]));
    for (const item of ranking) {
      if (!countyMap.has(item.county)) countyMap.set(item.county, { county: item.county, attractionCount: 0, totalVotes: 0 });
      const b = countyMap.get(item.county);
      b.attractionCount += 1;
      b.totalVotes += item.voteCount;
    }
    const byCounty = [...countyMap.values()]
      .filter((c) => c.attractionCount > 0)
      .map((c) => ({
        ...c,
        sharePct: totalValidVotes > 0 ? Number(((c.totalVotes / totalValidVotes) * 100).toFixed(1)) : 0
      }));

    const categoryMap = new Map();
    for (const item of ranking) {
      const cat = item.category || '其他類型';
      if (!categoryMap.has(cat)) categoryMap.set(cat, { category: cat, attractionCount: 0, totalVotes: 0 });
      const b = categoryMap.get(cat);
      b.attractionCount += 1;
      b.totalVotes += item.voteCount;
    }
    const byCategory = [...categoryMap.values()]
      .sort((a, b) => b.totalVotes - a.totalVotes || b.attractionCount - a.attractionCount)
      .map((c) => ({
        ...c,
        sharePct: totalValidVotes > 0 ? Number(((c.totalVotes / totalValidVotes) * 100).toFixed(1)) : 0
      }));

    const removedParticipantCount = this.state.users.filter((u) => u.isDisabled).length;
    const votingCompletionRatePct = activeUsers.length > 0
      ? Number(((votedUserCount / activeUsers.length) * 100).toFixed(1))
      : 0;

    return {
      summary: {
        activeAttractionCount: activeAttractions.length,
        initialAttractionCount: activeAttractions.filter((a) => a.isInitial).length,
        recommendedAttractionCount: activeAttractions.filter((a) => !a.isInitial).length,
        participantCount: activeUsers.length,
        removedParticipantCount,
        votedUserCount,
        confirmedUserCount,
        notVotedUserCount: Math.max(0, activeUsers.length - votedUserCount),
        votingCompletionRatePct,
        totalValidVotes,
        unseenNewAttractionsUserCount,
        catalogVersion: Number(this.state.catalogVersion) || 1,
        settingsInitialized: true
      },
      ranking,
      byCounty,
      byCategory
    };
  }

  _countUploadedImagesForUid(uid) {
    let total = 0;
    for (const a of this.state.attractions) {
      if (a.isInitial) continue;
      const isOwner = a.recommendedByUid === uid;
      for (const p of a.photos || []) {
        const isImageOwnedByUid = p?.ownerUid === uid || (isOwner && (p?.imageDocId || /^data:image\/(jpeg|png|webp);base64,/i.test(String(p?.url || ''))));
        if (isImageOwnedByUid) total += 1;
      }
    }
    if (Array.isArray(this.state.uploadedImages)) {
      total += this.state.uploadedImages.filter((img) => img && img.ownerUid === uid).length;
    }
    return total;
  }

  _buildRemovalEligibility(u, validVoteCount, rawVoteCount, recommendedCount, uploadedImageCount) {
    const reasons = [];
    const authType = u.authType || (u.role === 'admin' ? 'google' : 'anonymous');
    const isAdminAccount = u.role === 'admin';
    const isGoogleAccount = authType === 'google';

    if (isAdminAccount) reasons.push('正式管理者受保護，禁止移除');
    if (isGoogleAccount) reasons.push('Google 登入帳號受保護，禁止移除');
    if (validVoteCount > 0 || rawVoteCount > 0) reasons.push(`已有 ${Math.max(validVoteCount, rawVoteCount)} 筆投票紀錄，禁止移除`);
    if (u.hasContribution) reasons.push('已具備貢獻保護標記（推薦／圖片），禁止移除');
    if (recommendedCount > 0) reasons.push(`曾推薦 ${recommendedCount} 個景點，禁止直接移除`);
    if (uploadedImageCount > 0) reasons.push(`曾上傳 ${uploadedImageCount} 張圖片，禁止直接移除`);

    return {
      canRemove: !u.isDisabled && reasons.length === 0,
      removalBlockReasons: reasons,
      removalBlockReason: reasons.join('；')
    };
  }

  adminEvaluateParticipantRemoval(targetUid) {
    this._requireAdmin();
    const target = this._getUserByUid(targetUid);
    if (!target) {
      return {
        exists: false,
        canRemove: false,
        removalBlockReasons: ['找不到目標參與者'],
        removalBlockReason: '找不到目標參與者'
      };
    }
    const activeIds = this._getActiveAttractionIdSet();
    const rec = this.state.votes[targetUid];
    const rawVoteCount = Array.isArray(rec?.selectedIds) ? rec.selectedIds.length : 0;
    const validVoteCount = Array.isArray(rec?.selectedIds)
      ? [...new Set(rec.selectedIds)].filter((id) => activeIds.has(id)).length
      : 0;
    const recommendedCount = this.state.attractions.filter((a) => !a.isInitial && a.recommendedByUid === targetUid).length;
    const uploadedImageCount = this._countUploadedImagesForUid(targetUid);
    const elig = this._buildRemovalEligibility(target, validVoteCount, rawVoteCount, recommendedCount, uploadedImageCount);
    return {
      exists: true,
      uid: targetUid,
      displayName: target.displayName,
      isDisabled: Boolean(target.isDisabled),
      validVoteCount,
      rawVoteCount,
      recommendedCount,
      uploadedImageCount,
      ...elig
    };
  }

  adminGetParticipants() {
    this._requireAdmin();
    const attrMap = new Map(this.state.attractions.map((a) => [a.id, a]));
    const activeIds = this._getActiveAttractionIdSet();

    return this.state.users.map((u) => {
      const rec = this.state.votes[u.uid] || {
        selectedIds: [],
        updatedAt: null,
        isSelectionConfirmed: false,
        selectionConfirmedAt: null,
        lastViewedCatalogVersion: this.state.catalogVersion
      };
      const rawVoteCount = Array.isArray(rec.selectedIds) ? rec.selectedIds.length : 0;
      const validIds = [...new Set(rec.selectedIds || [])].filter((id) => activeIds.has(id));
      const hasVoted = validIds.length > 0;
      const isSelectionConfirmed = Boolean(hasVoted && rec.isSelectionConfirmed);

      const selectedAttractions = validIds.map((id) => ({
        id,
        name: attrMap.get(id)?.name || '(已移除景點)',
        county: attrMap.get(id)?.county || ''
      }));

      const recommendedAttractions = this.state.attractions
        .filter((a) => !a.isInitial && a.recommendedByUid === u.uid)
        .map((a) => ({
          id: a.id,
          name: a.name,
          county: a.county,
          status: a.status,
          recommendedAt: a.recommendedAt
        }));

      const uploadedImageCount = this._countUploadedImagesForUid(u.uid);
      const authType = u.authType || (u.role === 'admin' ? 'google' : 'anonymous');
      const elig = this._buildRemovalEligibility(u, validIds.length, rawVoteCount, recommendedAttractions.length, uploadedImageCount);
      const hasViewedLatest = !hasVoted || (rec.lastViewedCatalogVersion || 0) >= this.state.catalogVersion;

      return {
        ...u,
        authType,
        authLabel: authType === 'google' ? 'Google' : '匿名',
        shortUid: String(u.uid || '').slice(0, 8),
        accountStatusLabel: u.isDisabled ? '已移除' : '正常',
        removedAt: u.removedAt || null,
        removedByUid: u.removedByUid || null,
        restoredAt: u.restoredAt || null,
        restoredByUid: u.restoredByUid || null,
        hasVoted,
        isSelectionConfirmed,
        selectionConfirmedAt: rec.selectionConfirmedAt,
        voteStatusLabel: isSelectionConfirmed
          ? '已確認選好了'
          : hasVoted
            ? '已投票（尚未點選好了）'
            : '尚未投票',
        selectedAttractions,
        validVoteCount: validIds.length,
        updatedAt: rec.updatedAt,
        recommendedAttractions,
        recommendedCount: recommendedAttractions.length,
        uploadedImageCount,
        ...elig,
        lastViewedCatalogVersion: rec.lastViewedCatalogVersion || 0,
        hasViewedLatest
      };
    });
  }

  adminRemoveParticipant(targetUid) {
    const admin = this._requireAdmin();
    const target = this._getUserByUid(targetUid);
    if (!target) throw new Error('找不到目標參與者。');
    if (target.uid === admin.uid || target.role === 'admin') {
      throw new Error('正式管理者帳號受保護，禁止移除。');
    }
    if (target.isDisabled) {
      throw new Error('此參與者已經處於已移除狀態。');
    }
    const evalRes = this.adminEvaluateParticipantRemoval(targetUid);
    if (!evalRes.canRemove) {
      throw new Error(evalRes.removalBlockReason || '此參與者不符合移除條件。');
    }
    const nowIso = new Date().toISOString();
    target.isDisabled = true;
    target.removedAt = nowIso;
    target.removedByUid = admin.uid;
    this._commit();
    return { ...target };
  }

  adminRestoreParticipant(targetUid) {
    const admin = this._requireAdmin();
    const target = this._getUserByUid(targetUid);
    if (!target) throw new Error('找不到目標參與者。');
    if (!target.isDisabled) {
      throw new Error('此參與者目前為正常狀態，無須恢復。');
    }
    const nowIso = new Date().toISOString();
    target.isDisabled = false;
    target.restoredAt = nowIso;
    target.restoredByUid = admin.uid;
    this._commit();
    return { ...target };
  }

  adminToggleUserDisabled(targetUid) {
    const target = this._getUserByUid(targetUid);
    if (!target) throw new Error('找不到目標參與者。');
    return target.isDisabled
      ? this.adminRestoreParticipant(targetUid)
      : this.adminRemoveParticipant(targetUid);
  }

  adminUpdateVotingSettings({ deadlineIso, manualClosed }) {
    this._requireAdmin();
    if (deadlineIso !== undefined) {
      const parsed = new Date(deadlineIso);
      if (Number.isNaN(parsed.getTime())) throw new Error('截止時間格式不正確。');
      this.state.settings.deadlineIso = parsed.toISOString();
    }
    if (manualClosed !== undefined) {
      this.state.settings.manualClosed = Boolean(manualClosed);
    }
    this._commit();
    return this.getPublicSettings();
  }

  adminQuickAdjustDeadline(deltaHours) {
    this._requireAdmin();
    const baseMs = Math.max(Date.now(), new Date(this.state.settings.deadlineIso).getTime() || Date.now());
    const nextMs = deltaHours < 0
      ? (new Date(this.state.settings.deadlineIso).getTime() || Date.now()) + deltaHours * 3600 * 1000
      : baseMs + deltaHours * 3600 * 1000;
    this.state.settings.deadlineIso = new Date(nextMs).toISOString();
    if (deltaHours > 0) this.state.settings.manualClosed = false;
    this._commit();
    return this.getPublicSettings();
  }

  adminCreateAttraction(payload) {
    this._requireAdmin();
    const result = this.recommendAttraction(payload);
    if (payload && Object.keys(payload).length > 5) {
      this.adminUpdateAttraction(result.attraction.id, payload);
    }
    return result;
  }

  adminUpdateAttraction(id, payload) {
    this._requireAdmin();
    const attr = this.state.attractions.find((a) => a.id === id);
    if (!attr) throw new Error('找不到要編輯的景點。');

    const name = sanitizeText(payload?.name ?? attr.name, 80);
    const county = sanitizeText(payload?.county ?? attr.county, 20);
    if (!name) throw new Error('景點名稱不可為空白。');
    if (!CONFIG.COUNTIES.includes(county)) throw new Error('請選擇有效的所在縣市。');

    const safeOfficial = sanitizeUrl(payload?.officialUrl ?? attr.officialUrl);
    const safeMaps = sanitizeUrl(payload?.googleMapsUrl ?? attr.googleMapsUrl);
    const safeBlog = sanitizeUrl(payload?.blogUrl ?? attr.blogUrl);
    if (safeOfficial === null || safeMaps === null || safeBlog === null) {
      throw new Error('連結格式不正確，僅允許 http:// 或 https:// 開頭的網址。');
    }

    const nameOrCountyChanged = attr.name !== name || attr.county !== county;

    const textFields = [
      'district', 'address', 'highlights', 'mainFacilities', 'suggestedDuration',
      'ticketPrice', 'openingHours', 'parkingInfo', 'inParkDining', 'nearbyDining',
      'photoAttribution', 'verifiedDate', 'recommendReason', 'extraNotes'
    ];

    attr.name = name;
    attr.county = county;
    if (CONFIG.CATEGORIES.includes(payload?.category)) attr.category = payload.category;
    if (CONFIG.INDOOR_OUTDOOR_OPTIONS.includes(payload?.indoorOutdoor)) attr.indoorOutdoor = payload.indoorOutdoor;

    for (const key of ['suitability2to5', 'suitability6to8', 'suitability9to12', 'strollerFriendly', 'drivingConvenience', 'parkingConvenience', 'diningConvenience', 'rainyDayFriendly']) {
      if (payload?.[key] !== undefined && sanitizeText(payload[key], 40)) {
        attr[key] = sanitizeText(payload[key], 40);
      }
    }

    for (const key of textFields) {
      if (payload?.[key] !== undefined) {
        const cleaned = sanitizeText(payload[key], 500);
        attr[key] = cleaned || (attr.isInitial ? CONFIG.UNVERIFIED_LABEL : CONFIG.UNPROVIDED_LABEL);
      }
    }

    attr.officialUrl = safeOfficial;
    attr.googleMapsUrl = safeMaps;
    attr.blogUrl = safeBlog;
    attr.updatedAt = new Date().toISOString();

    if (nameOrCountyChanged && attr.photos.every((p) => p.isPlaceholder)) {
      attr.photos = buildDefaultPlaceholderPhotos(attr.name, attr.county);
    }

    this._commit();
    return { ...attr };
  }

  adminToggleAttractionDisabled(id) {
    this._requireAdmin();
    const attr = this.state.attractions.find((a) => a.id === id);
    if (!attr) throw new Error('找不到指定景點。');
    if (attr.status === 'deleted') {
      throw new Error('此景點已軟刪除，請至「已刪除景點」管理區進行恢復。');
    }
    attr.status = attr.status === 'active' ? 'disabled' : 'active';
    attr.updatedAt = new Date().toISOString();
    this._commit();
    return { ...attr };
  }

  adminDeleteAttraction(id) {
    this._requireAdmin();
    return this.softDeleteRecommendedAttraction(id);
  }

  adminGetDeletedAttractions() {
    this._requireAdmin();
    return this.state.attractions
      .filter((a) => a.status === 'deleted')
      .sort((a, b) => new Date(b.deletedAt || 0).getTime() - new Date(a.deletedAt || 0).getTime())
      .map((a) => ({
        ...a,
        photos: Array.isArray(a.photos) ? a.photos.map((p) => ({ ...p })) : []
      }));
  }

  /**
   * 管理者恢復已軟刪除之推薦景點
   * 注意：恢復後「不自動恢復原選票」，避免違反每人最多 7 票限制。
   */
  adminRestoreDeletedAttraction(id) {
    const admin = this._requireAdmin();
    const attr = this.state.attractions.find((a) => a.id === id);
    if (!attr) throw new Error('找不到指定的已刪除景點。');
    if (attr.isInitial) throw new Error('初始候選景點不適用刪除恢復流程。');
    if (attr.status !== 'deleted') throw new Error('此景點目前並非已刪除狀態。');

    const nowIso = new Date().toISOString();
    attr.status = 'active';
    attr.restoredAt = nowIso;
    attr.restoredByUid = admin.uid;
    attr.updatedAt = nowIso;

    this._commit();
    return { ...attr };
  }

  adminToggleFinalSelected(id) {
    this._requireAdmin();
    const attr = this.state.attractions.find((a) => a.id === id);
    if (!attr) throw new Error('找不到指定景點。');
    if (attr.status !== 'active') throw new Error('已停用或已刪除的景點無法設為最終入選，請先恢復或重新啟用。');
    attr.isFinalSelected = !attr.isFinalSelected;
    attr.updatedAt = new Date().toISOString();
    this._commit();
    return { ...attr };
  }

  adminGetCrossTabMatrix({ includeDisabledAttractions = false } = {}) {
    this._requireAdmin();
    const warnings = [];
    const activeUsers = this.state.users.filter((u) => !u.isDisabled);
    const knownUserIds = new Set(this.state.users.map((u) => u.uid));
    const activeIds = this._getActiveAttractionIdSet();

    const attractions = this.state.attractions
      .filter((a) => a.status !== 'deleted' && (includeDisabledAttractions ? true : a.status === 'active'))
      .sort((a, b) => {
        const orderA = CONFIG.COUNTY_ORDER[a.county] || 99;
        const orderB = CONFIG.COUNTY_ORDER[b.county] || 99;
        if (orderA !== orderB) return orderA - orderB;
        return String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hant');
      });

    const participants = activeUsers.map((u) => {
      const rec = this.state.votes[u.uid];
      const validSelected = rec && Array.isArray(rec.selectedIds)
        ? [...new Set(rec.selectedIds)].filter((id) => activeIds.has(id))
        : [];
      const hasVoted = validSelected.length > 0;
      return {
        uid: u.uid,
        shortUid: String(u.uid || '').slice(0, 8),
        displayName: u.displayName || `未命名參與者(${String(u.uid).slice(0, 6)})`,
        hasVoted,
        isSelectionConfirmed: Boolean(hasVoted && rec?.isSelectionConfirmed),
        validVoteCount: validSelected.length,
        isOrphanUser: false,
        selectedSet: new Set(validSelected)
      };
    });

    for (const [voteUid, rec] of Object.entries(this.state.votes || {})) {
      if (knownUserIds.has(voteUid)) continue;
      const validSelected = rec && Array.isArray(rec.selectedIds)
        ? [...new Set(rec.selectedIds)].filter((id) => activeIds.has(id))
        : [];
      if (validSelected.length === 0) continue;
      participants.push({
        uid: voteUid,
        shortUid: String(voteUid || '').slice(0, 8),
        displayName: `未建立檔案參與者(${String(voteUid).slice(0, 6)})`,
        hasVoted: true,
        isSelectionConfirmed: false,
        validVoteCount: validSelected.length,
        isOrphanUser: true,
        selectedSet: new Set(validSelected)
      });
      warnings.push(`偵測到 1 筆投票紀錄（UID: ${String(voteUid).slice(0, 8)}…）缺少對應使用者檔案，已保留其 ${validSelected.length} 筆有效票避免遺漏。`);
    }

    const rows = attractions.map((attr) => {
      let totalVotes = 0;
      const cells = participants.map((p) => {
        if (!p.hasVoted) return { uid: p.uid, state: 'not_voted' };
        if (p.selectedSet.has(attr.id)) {
          totalVotes += 1;
          return { uid: p.uid, state: 'voted' };
        }
        return { uid: p.uid, state: 'not_selected' };
      });
      return {
        attraction: {
          id: attr.id,
          name: attr.name || '(未命名景點)',
          county: attr.county || '其他中部縣市',
          isInitial: Boolean(attr.isInitial),
          status: attr.status || 'active',
          isFinalSelected: Boolean(attr.isFinalSelected)
        },
        cells,
        totalVotes
      };
    });

    const grandTotal = participants.reduce((acc, p) => acc + p.validVoteCount, 0);

    return {
      participants: participants.map(({ selectedSet, ...rest }) => rest),
      rows,
      grandTotal,
      warnings
    };
  }

  /**
   * 產生方便直接貼到 LINE 群組的通知文字
   */
  adminBuildLineNotificationText({ type = 'new_attractions', siteUrl = '' } = {}) {
    this._requireAdmin();
    const url = siteUrl || (typeof window !== 'undefined' ? window.location.origin : 'https://您的網站網址');
    const deadlineText = formatTaipeiDateTime(this.state.settings.deadlineIso);
    const activeAttractions = this.state.attractions.filter((a) => a.status === 'active');
    const recentRecs = activeAttractions
      .filter((a) => !a.isInitial)
      .sort((a, b) => new Date(b.recommendedAt).getTime() - new Date(a.recommendedAt).getTime())
      .slice(0, 5);

    if (type === 'new_attractions' && recentRecs.length > 0) {
      const listLines = recentRecs.map(
        (a, idx) => `${idx + 1}. ${a.name}（${a.county}）— 由 ${a.recommendedByName} 推薦`
      ).join('\n');
      return [
        `🧭【${CONFIG.APP_NAME}】有新景點加入冒險地圖囉！`,
        '',
        '最新推薦的親子景點：',
        listLines,
        '',
        `💛 每人最多可選 ${CONFIG.MAX_VOTES} 個景點，原本投過的票都會完整保留，截止前隨時都可以調整喔！`,
        `⏰ 投票截止：${deadlineText}（臺灣時間）`,
        `👉 快點進來看看：${url}`
      ].join('\n');
    }

    return [
      `🗺️【${CONFIG.APP_NAME}】親子景點投票進行中！`,
      '',
      `目前共有 ${activeAttractions.length} 個中部候選景點（台中・彰化・南投），輸入暱稱就能直接點愛心投票（最多選 ${CONFIG.MAX_VOTES} 個），也可以推薦口袋名單喔！`,
      `⏰ 投票截止：${deadlineText}（臺灣時間）`,
      `👉 立即開始探險：${url}`
    ].join('\n');
  }

  adminResetMockData({ mode = 'sample', keepAdmin = true } = {}) {
    this._requireAdmin();
    this.state = createDefaultState({
      mode,
      initialUserUid: keepAdmin ? 'mock-admin-01' : null
    });
    this._commit();
    return true;
  }
}
