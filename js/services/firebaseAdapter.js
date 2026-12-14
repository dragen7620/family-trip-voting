/**
 * V3.0 Firebase Cloud Edition — 正式雲端資料服務層
 *
 * 【核心架構與安全承諾】
 * 1. 採用官方 Firebase Modular Web SDK 13.5.0（ES Modules CDN），相容純靜態網站與 GitHub Pages 子目錄。
 * 2. 嚴格隔離 Mock 模式：連線失敗、權限拒絕或免費額度耗盡時，絕不偷偷切換至本機 Mock 模式，
 *    亦絕不顯示虛假的投票成功狀態。
 * 3. 身分驗證：
 *    - 一般親友：Firebase Anonymous Authentication（暱稱儲存在 users/{uid}，絕不以暱稱當身分憑證）。
 *    - 管理者：Firebase Google Authentication + 伺服器端 admins/{uid}.enabled == true（Firestore Rules 強制驗證）。
 * 4. 原子性投票：使用 Firestore runTransaction 同步更新 votes/{uid}、attractions/{id}.voteCount 與 users/{uid}。
 * 5. 獨立小型圖片集合：使用者上傳的壓縮 JPEG 存入 attraction_images/${attractionId}__slot{0|1}，
 *    主景點文件只存 imageDocId，搭配前端延遲載入與快取降低 Firestore 讀取流量。
 * 6. 監聽器生命週期管理：防重複初始化與重複監聽，登出或切換帳號時立即解除所有舊有監聽器並清空私人快取。
 */

import { CONFIG } from '../config.js';
import {
  FIREBASE_CDN_URLS,
  FIREBASE_WEB_CONFIG,
  FIREBASE_EMULATOR_CONFIG
} from '../firebaseConfig.js';
import {
  getInitialAttractions,
  resolvePhotoType,
  sortPhotosPreferReal
} from '../data/initialAttractions.js';
import {
  sanitizeText,
  sanitizeUrl,
  isPotentiallyDuplicateName
} from '../utils/sanitize.js';
import {
  createDefaultDeadlineIso,
  getVotingStatus,
  formatTaipeiDateTime
} from '../utils/time.js';
import { buildIconCoverPhotos } from '../utils/placeholder.js';
import {
  isSafePhotoUrl,
  estimateDataUrlBinaryBytes
} from '../utils/imageUpload.js';

function generateId(prefix) {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

function toIsoString(ts) {
  if (!ts) return null;
  if (typeof ts === 'string') return ts;
  if (typeof ts.toDate === 'function') return ts.toDate().toISOString();
  if (ts instanceof Date) return ts.toISOString();
  if (typeof ts.seconds === 'number') return new Date(ts.seconds * 1000).toISOString();
  return null;
}

function toMillis(ts) {
  const iso = toIsoString(ts);
  return iso ? new Date(iso).getTime() : 0;
}

export function isLikelyInAppBrowser() {
  if (typeof navigator === 'undefined') return false;
  return /\b(Line|FBAN|FBAV|Instagram|MicroMessenger|WeChat)\b/i.test(navigator.userAgent || '');
}

function translateFirebaseError(err, fallback = '雲端操作失敗，請稍後再試。') {
  const code = err?.code || '';
  if (code === 'permission-denied') {
    return '權限不足或資料庫安全規則拒絕此操作（若尚未完成 V3.0-B 安全規則部署，或投票已截止，皆會觸發此保護）。';
  }
  if (code === 'resource-exhausted') {
    return 'Firebase Spark 免費方案當日額度已達上限，請稍後或明日再試（本系統不會自動升級付費方案）。';
  }
  if (code === 'unavailable' || code === 'failed-precondition') {
    return '目前無法連線至雲端資料庫或網路不穩，請確認網路後重試（不會顯示虛假成功）。';
  }
  if (code === 'auth/popup-blocked') {
    return '瀏覽器封鎖了 Google 登入視窗，請允許彈出視窗或改用外部瀏覽器（Chrome / Safari）開啟。';
  }
  if (code === 'auth/popup-closed-by-user') {
    return '您已取消 Google 登入。';
  }
  if (code === 'auth/operation-not-supported-in-this-environment' || code === 'auth/unauthorized-domain') {
    return '目前瀏覽環境或網域不支援 Google 登入，請確認已加入 Firebase 授權網域並使用 Chrome / Safari 開啟。';
  }
  if (code === 'auth/network-request-failed') {
    return '網路連線失敗，無法完成 Firebase 驗證，請檢查網路狀態。';
  }
  return err?.message || fallback;
}

export class FirebaseCloudAdapter {
  constructor(options = {}) {
    this.useEmulator = Boolean(options.useEmulator ?? CONFIG.USE_FIREBASE_EMULATOR);
    this.listeners = new Set();
    this.lastRecommendTimestamps = new Map();

    // SDK 參考（防止重複初始化）
    this._initPromise = null;
    this._sdk = null;
    this._app = null;
    this._auth = null;
    this._db = null;
    this._emulatorConnected = false;

    // 監聽器解除清單（嚴格避免重複註冊與登出殘留）
    this._authUnsub = null;
    this._globalUnsubs = [];
    this._userUnsubs = [];
    this._adminUnsubs = [];

    // 連線狀態（絕不靜默切換 Mock）
    this.connection = {
      isFirebaseMode: true,
      mode: this.useEmulator ? 'emulator' : 'firebase',
      state: 'initializing', // 'initializing' | 'connected' | 'permission_denied' | 'quota_exceeded' | 'offline' | 'error'
      authReady: false,
      message: '正在連線至 Firebase 雲端服務…',
      detail: '',
      lastSyncedAt: null
    };

    // 反應式記憶體快取（由 Firestore onSnapshot 即時更新）
    this._authUser = null;
    this._isAdmin = false;
    this._myUserDoc = null;
    this._myVoteDoc = null;
    this._settings = {
      deadlineIso: createDefaultDeadlineIso(),
      manualClosed: false,
      maxVotes: CONFIG.MAX_VOTES,
      gasEndpoint: '',
      initializedAt: null,
      existsInCloud: false
    };
    this._attractions = [];
    this._adminUsers = [];
    this._adminVotes = {};

    // 獨立小型圖片延遲載入快取（attraction_images/{imageId}）
    this._imageCache = new Map();
    this._imageLoadingSet = new Set();
    this._reconcilingVotes = false;
    this._withdrawnNoticeList = [];
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  _notify() {
    for (const fn of this.listeners) {
      try {
        fn();
      } catch (err) {
        console.error('FirebaseCloudAdapter listener error:', err);
      }
    }
  }

  _setConnection(patch) {
    this.connection = { ...this.connection, ...patch };
    this._notify();
  }

  getConnectionStatus() {
    return { ...this.connection };
  }

  isFirebaseMode() {
    return true;
  }

  /**
   * 初始化 Firebase Modular SDK 13.5.0（防重複初始化）
   */
  async init() {
    if (this._initPromise) return this._initPromise;
    this._initPromise = this._doInit();
    return this._initPromise;
  }

  async _doInit() {
    try {
      this._setConnection({
        state: 'initializing',
        message: this.useEmulator ? '正在連線至本機 Firebase Emulator…' : '正在連線至 Firebase Cloud…'
      });

      const [appMod, authMod, fsMod] = await Promise.all([
        import(FIREBASE_CDN_URLS.app),
        import(FIREBASE_CDN_URLS.auth),
        import(FIREBASE_CDN_URLS.firestore)
      ]);

      this._sdk = { appMod, authMod, fsMod };
      const existingApps = appMod.getApps();
      this._app = existingApps.length > 0 ? existingApps[0] : appMod.initializeApp(FIREBASE_WEB_CONFIG);
      this._auth = authMod.getAuth(this._app);
      this._db = fsMod.getFirestore(this._app);

      // 必須在任何 Auth/Firestore 呼叫（包含 setPersistence）之前先連接本機 Emulator！
      if (this.useEmulator && !this._emulatorConnected) {
        authMod.connectAuthEmulator(this._auth, FIREBASE_EMULATOR_CONFIG.authUrl, { disableWarnings: true });
        fsMod.connectFirestoreEmulator(
          this._db,
          FIREBASE_EMULATOR_CONFIG.firestoreHost,
          FIREBASE_EMULATOR_CONFIG.firestorePort
        );
        this._emulatorConnected = true;
      }

      // 強制持久化登入狀態（同一瀏覽器重開自動恢復身分）
      await authMod.setPersistence(this._auth, authMod.browserLocalPersistence);

      // 網路離線／上線提示
      if (typeof window !== 'undefined') {
        window.addEventListener('online', () => {
          if (this.connection.state === 'offline') {
            this._setConnection({ state: 'connected', message: '網路已恢復，資料同步中' });
          }
        });
        window.addEventListener('offline', () => {
          this._setConnection({ state: 'offline', message: '目前處於離線狀態，無法寫入投票或推薦' });
        });
      }

      // 註冊單一 Auth 監聽器
      if (this._authUnsub) this._authUnsub();
      this._authUnsub = authMod.onAuthStateChanged(this._auth, async (fbUser) => {
        await this._handleAuthChange(fbUser);
      });
    } catch (err) {
      this._setConnection({
        state: 'error',
        authReady: true,
        message: `Firebase 初始化失敗（${err?.code || err?.message || '請確認網路或 Emulator 連線'}；本模式不會自動切換為 Mock）。`,
        detail: err?.message || ''
      });
    }
  }

  _clearUnsubs(list) {
    while (list.length > 0) {
      const fn = list.pop();
      try {
        if (typeof fn === 'function') fn();
      } catch {
        // 忽略已解除的監聽器
      }
    }
  }

  async _handleAuthChange(fbUser) {
    // 切換身分或登出時，先完整解除舊有使用者的所有監聽器並清空私密快取
    this._clearUnsubs(this._userUnsubs);
    this._clearUnsubs(this._adminUnsubs);
    this._clearUnsubs(this._globalUnsubs);

    this._authUser = fbUser || null;
    this._isAdmin = false;
    this._myUserDoc = null;
    this._myVoteDoc = null;
    this._adminUsers = [];
    this._adminVotes = {};
    this._withdrawnNoticeList = [];

    if (!fbUser) {
      this._attractions = [];
      this._setConnection({
        state: 'connected',
        authReady: true,
        message: this.useEmulator ? 'Firebase Emulator 就緒（尚未登入）' : 'Firebase 雲端就緒（請輸入暱稱開始探險）',
        detail: ''
      });
      return;
    }

    const { fsMod } = this._sdk;
    const uid = fbUser.uid;

    // 1. 檢查是否為 Firebase Console 授權管理者（admins/{uid}.enabled == true）
    try {
      const adminSnap = await fsMod.getDoc(fsMod.doc(this._db, 'admins', uid));
      this._isAdmin = Boolean(adminSnap.exists() && adminSnap.data()?.enabled === true);
    } catch (err) {
      // 非管理者或安全規則尚未部署時安全維持 false
      this._isAdmin = false;
    }

    // 2. 監聽全站設定（settings/general）與景點清單（attractions）
    this._attachGlobalListeners();

    // 3. 監聽本人 users/{uid} 與 votes/{uid}
    this._attachUserListeners(uid);

    // 4. 若確認為授權管理者，才監聽全部 users 與 votes（受 Firestore Security Rules 保護）
    if (this._isAdmin) {
      this._attachAdminListeners();
    }

    this._setConnection({
      authReady: true,
      lastSyncedAt: new Date().toISOString()
    });
  }

  _handleSnapshotError(scope, err) {
    const code = err?.code || '';
    if (code === 'permission-denied') {
      this._setConnection({
        state: 'permission_denied',
        message: 'Cloud Firestore 拒絕存取（目前正式安全規則可能仍為預設拒絕，待 V3.0-B 確認部署）。',
        detail: `${scope}: ${code}`
      });
    } else if (code === 'resource-exhausted') {
      this._setConnection({
        state: 'quota_exceeded',
        message: 'Firebase Spark 免費額度已達上限，請稍後再試（不自動升級付費）。',
        detail: `${scope}: ${code}`
      });
    } else {
      this._setConnection({
        state: 'error',
        message: translateFirebaseError(err, '同步雲端資料時發生錯誤。'),
        detail: `${scope}: ${code || err?.message || ''}`
      });
    }
  }

  _attachGlobalListeners() {
    const { fsMod } = this._sdk;

    const settingsUnsub = fsMod.onSnapshot(
      fsMod.doc(this._db, 'settings', 'general'),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data();
          this._settings = {
            deadlineIso: toIsoString(d.deadlineAt) || createDefaultDeadlineIso(),
            manualClosed: Boolean(d.manualClosed),
            maxVotes: Number(d.maxVotes) || CONFIG.MAX_VOTES,
            gasEndpoint: typeof d.gasEndpoint === 'string' ? d.gasEndpoint : '',
            initializedAt: toIsoString(d.initializedAt),
            existsInCloud: true
          };
        } else {
          this._settings.existsInCloud = false;
        }
        this._setConnection({
          state: 'connected',
          message: this.useEmulator ? '已連線至本機 Firebase Emulator' : '已即時連線至 Firebase 雲端',
          detail: '',
          lastSyncedAt: new Date().toISOString()
        });
      },
      (err) => this._handleSnapshotError('settings/general', err)
    );

    const attractionsUnsub = fsMod.onSnapshot(
      fsMod.collection(this._db, 'attractions'),
      (snap) => {
        const list = [];
        snap.forEach((docSnap) => {
          const raw = docSnap.data();
          list.push(this._normalizeAttractionDoc(docSnap.id, raw));
        });
        this._attractions = list;
        this._setConnection({
          state: 'connected',
          message: this.useEmulator ? '已連線至本機 Firebase Emulator' : '已即時連線至 Firebase 雲端',
          detail: '',
          lastSyncedAt: new Date().toISOString()
        });
        this._reconcileWithdrawnVotes();
      },
      (err) => this._handleSnapshotError('attractions', err)
    );

    this._globalUnsubs.push(settingsUnsub, attractionsUnsub);
  }

  _attachUserListeners(uid) {
    const { fsMod } = this._sdk;

    const userUnsub = fsMod.onSnapshot(
      fsMod.doc(this._db, 'users', uid),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data();
          this._myUserDoc = {
            uid: d.uid || uid,
            displayName: d.displayName || '探險夥伴',
            authType: d.authProvider || (this._authUser?.isAnonymous ? 'anonymous' : 'google'),
            email: this._isAdmin ? (this._authUser?.email || '') : '',
            role: this._isAdmin ? 'admin' : 'member',
            isDisabled: Boolean(d.isDisabled),
            isSelectionConfirmed: Boolean(d.isSelectionConfirmed),
            selectionConfirmedAt: toIsoString(d.selectionConfirmedAt),
            lastViewedNewAt: toIsoString(d.lastViewedNewAt),
            readAttractionNoticeIds: Array.isArray(d.readAttractionNoticeIds) ? d.readAttractionNoticeIds : [],
            dismissedWithdrawalIds: Array.isArray(d.dismissedWithdrawalIds) ? d.dismissedWithdrawalIds : [],
            hasContribution: Boolean(d.hasContribution),
            firstLoginAt: toIsoString(d.createdAt),
            lastLoginAt: toIsoString(d.lastSeenAt),
            removedAt: toIsoString(d.removedAt),
            removedByUid: d.removedByUid || null,
            restoredAt: toIsoString(d.restoredAt),
            restoredByUid: d.restoredByUid || null
          };
        } else {
          this._myUserDoc = null;
        }
        this._notify();
      },
      (err) => this._handleSnapshotError(`users/${uid}`, err)
    );

    const voteUnsub = fsMod.onSnapshot(
      fsMod.doc(this._db, 'votes', uid),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data();
          this._myVoteDoc = {
            uid,
            selectedIds: Array.isArray(d.selectedIds) ? [...d.selectedIds] : [],
            selectedEpochs: d.selectedEpochs && typeof d.selectedEpochs === 'object' ? { ...d.selectedEpochs } : {},
            mutationNonce: Number(d.mutationNonce) || 0,
            updatedAt: toIsoString(d.updatedAt)
          };
        } else {
          this._myVoteDoc = {
            uid,
            selectedIds: [],
            selectedEpochs: {},
            mutationNonce: 0,
            updatedAt: null
          };
        }
        this._reconcileWithdrawnVotes();
        this._notify();
      },
      (err) => this._handleSnapshotError(`votes/${uid}`, err)
    );

    this._userUnsubs.push(userUnsub, voteUnsub);
  }

  _attachAdminListeners() {
    const { fsMod } = this._sdk;

    const usersUnsub = fsMod.onSnapshot(
      fsMod.collection(this._db, 'users'),
      (snap) => {
        const list = [];
        snap.forEach((docSnap) => {
          const d = docSnap.data();
          list.push({
            uid: docSnap.id,
            displayName: d.displayName || '未命名參與者',
            authType: d.authProvider || 'anonymous',
            email: docSnap.id === this._authUser?.uid ? (this._authUser?.email || '') : '',
            role: docSnap.id === this._authUser?.uid && this._isAdmin ? 'admin' : 'member',
            isDisabled: Boolean(d.isDisabled),
            isSelectionConfirmed: Boolean(d.isSelectionConfirmed),
            selectionConfirmedAt: toIsoString(d.selectionConfirmedAt),
            lastViewedNewAt: toIsoString(d.lastViewedNewAt),
            readAttractionNoticeIds: Array.isArray(d.readAttractionNoticeIds) ? d.readAttractionNoticeIds : [],
            hasContribution: Boolean(d.hasContribution),
            firstLoginAt: toIsoString(d.createdAt),
            lastLoginAt: toIsoString(d.lastSeenAt),
            removedAt: toIsoString(d.removedAt),
            removedByUid: d.removedByUid || null,
            restoredAt: toIsoString(d.restoredAt),
            restoredByUid: d.restoredByUid || null
          });
        });
        this._adminUsers = list;
        this._notify();
      },
      (err) => this._handleSnapshotError('admin:users', err)
    );

    const votesUnsub = fsMod.onSnapshot(
      fsMod.collection(this._db, 'votes'),
      (snap) => {
        const map = {};
        snap.forEach((docSnap) => {
          const d = docSnap.data();
          map[docSnap.id] = {
            selectedIds: Array.isArray(d.selectedIds) ? [...d.selectedIds] : [],
            selectedEpochs: d.selectedEpochs && typeof d.selectedEpochs === 'object' ? { ...d.selectedEpochs } : {},
            updatedAt: toIsoString(d.updatedAt)
          };
        });
        this._adminVotes = map;
        this._notify();
      },
      (err) => this._handleSnapshotError('admin:votes', err)
    );

    this._adminUnsubs.push(usersUnsub, votesUnsub);
  }

  _normalizeAttractionDoc(id, raw) {
    const photos = sortPhotosPreferReal(
      (Array.isArray(raw.photos) ? raw.photos : []).map((p) => {
        if (p?.imageDocId) {
          const cached = this._imageCache.get(p.imageDocId);
          if (!cached && !this._imageLoadingSet.has(p.imageDocId)) {
            // 延遲背景載入獨立圖片文件（不阻塞景點列表）
            this._lazyLoadImageDoc(p.imageDocId);
          }
          return {
            ...p,
            url: cached || p.url || buildIconCoverPhotos({
              name: raw.name || '載入圖片中',
              county: raw.county || '台中市',
              category: raw.category || '其他類型'
            })[0].url
          };
        }
        return { ...p };
      })
    );

    return {
      ...raw,
      id: raw.id || id,
      photos,
      voteCount: Number(raw.voteCount) || 0,
      voteEpoch: Number(raw.voteEpoch) || 1,
      deletedVoteCount: Number(raw.deletedVoteCount) || 0,
      recommendedAt: toIsoString(raw.recommendedAt),
      updatedAt: toIsoString(raw.updatedAt),
      deletedAt: toIsoString(raw.deletedAt),
      restoredAt: toIsoString(raw.restoredAt)
    };
  }

  async _lazyLoadImageDoc(imageDocId) {
    if (!this._db || !imageDocId || this._imageCache.has(imageDocId) || this._imageLoadingSet.has(imageDocId)) {
      return;
    }
    this._imageLoadingSet.add(imageDocId);
    try {
      const { fsMod } = this._sdk;
      const snap = await fsMod.getDoc(fsMod.doc(this._db, 'attraction_images', imageDocId));
      if (snap.exists() && snap.data()?.dataUrl) {
        this._imageCache.set(imageDocId, snap.data().dataUrl);
        // 更新記憶體中對應景點的預覽網址並通知畫面重繪
        this._attractions = this._attractions.map((a) => ({
          ...a,
          photos: a.photos.map((p) => (p.imageDocId === imageDocId ? { ...p, url: snap.data().dataUrl } : p))
        }));
        this._notify();
      }
    } catch {
      // 單張圖片讀取失敗不中斷主畫面
    } finally {
      this._imageLoadingSet.delete(imageDocId);
    }
  }

  /**
   * 延遲自動對帳（Lazy Reconciliation）：
   * 當其他使用者或管理者軟刪除／恢復某景點時，若本人選票內仍殘留該景點的舊版本，
   * 以本人權限透過 cleanup_withdrawn 自動歸還愛心額度並取消「我選好了」，不觸碰他人選票。
   */
  async _reconcileWithdrawnVotes() {
    if (this._reconcilingVotes || !this._authUser || !this._myVoteDoc || !this._myUserDoc) return;
    if (this._myUserDoc.isDisabled) return;

    const attrMap = new Map(this._attractions.map((a) => [a.id, a]));
    const staleEntries = (this._myVoteDoc.selectedIds || []).filter((id) => {
      const attr = attrMap.get(id);
      if (!attr) return false; // 景點資料尚未完全載入前不誤刪
      const myEpoch = this._myVoteDoc.selectedEpochs?.[id];
      return attr.status === 'deleted' || (myEpoch !== undefined && myEpoch !== attr.voteEpoch);
    });

    if (staleEntries.length === 0) return;

    this._reconcilingVotes = true;
    try {
      const { fsMod } = this._sdk;
      const uid = this._authUser.uid;
      for (const targetId of staleEntries) {
        const attr = attrMap.get(targetId);
        await fsMod.runTransaction(this._db, async (tx) => {
          const voteRef = fsMod.doc(this._db, 'votes', uid);
          const userRef = fsMod.doc(this._db, 'users', uid);
          const vSnap = await tx.get(voteRef);
          if (!vSnap.exists()) return;
          const vData = vSnap.data();
          const curIds = Array.isArray(vData.selectedIds) ? vData.selectedIds : [];
          if (!curIds.includes(targetId)) return;

          const nextIds = curIds.filter((x) => x !== targetId);
          const nextEpochs = { ...(vData.selectedEpochs || {}) };
          delete nextEpochs[targetId];

          tx.update(voteRef, {
            uid,
            selectedIds: nextIds,
            selectedEpochs: nextEpochs,
            lastMutatedAttractionId: targetId,
            lastMutationType: 'cleanup_withdrawn',
            mutationNonce: (Number(vData.mutationNonce) || 0) + 1,
            updatedAt: fsMod.serverTimestamp()
          });
          tx.update(userRef, {
            isSelectionConfirmed: false,
            selectionConfirmedAt: null,
            updatedAt: fsMod.serverTimestamp()
          });
        });

        if (attr && !this._withdrawnNoticeList.some((w) => w.attractionId === targetId)) {
          this._withdrawnNoticeList.push({
            id: `withdrawn-${targetId}`,
            type: 'attraction_withdrawn',
            attractionId: targetId,
            attractionName: attr.name,
            county: attr.county,
            createdAt: attr.deletedAt || new Date().toISOString()
          });
        }
      }
    } catch (err) {
      console.warn('Withdrawn vote reconciliation skipped:', err?.code || err?.message);
    } finally {
      this._reconcilingVotes = false;
    }
  }

  /* ================= 身分驗證（匿名參與者 + Google 授權管理者） ================= */

  getCurrentUser() {
    if (!this._authUser || !this._myUserDoc) return null;
    return {
      ...this._myUserDoc,
      role: this._isAdmin ? 'admin' : 'member',
      email: this._isAdmin ? (this._authUser.email || '') : ''
    };
  }

  getRawFirebaseAuthUser() {
    if (!this._authUser) return null;
    return {
      uid: this._authUser.uid,
      isAnonymous: Boolean(this._authUser.isAnonymous),
      email: this._authUser.email || '',
      displayName: this._authUser.displayName || '',
      isAdmin: this._isAdmin
    };
  }

  async getFirebaseIdToken() {
    if (!this._authUser || typeof this._authUser.getIdToken !== 'function') return '';
    try {
      return await this._authUser.getIdToken();
    } catch {
      return '';
    }
  }

  listMockAccountsForSwitcher() {
    // 正式雲端模式絕不提供模擬開發帳號
    return [];
  }

  async startAnonymousAdventure(rawNickname) {
    await this.init();
    const nickname = sanitizeText(rawNickname, 30);
    if (!nickname) {
      throw new Error('請輸入你的名字或暱稱，就能立刻開始探險囉！');
    }

    const { authMod, fsMod } = this._sdk;
    try {
      let fbUser = this._auth.currentUser;
      if (!fbUser) {
        const cred = await authMod.signInAnonymously(this._auth);
        fbUser = cred.user;
      }

      const uid = fbUser.uid;
      const userRef = fsMod.doc(this._db, 'users', uid);
      const snap = await fsMod.getDoc(userRef);

      if (!snap.exists()) {
        await fsMod.setDoc(userRef, {
          uid,
          displayName: nickname,
          authProvider: fbUser.isAnonymous ? 'anonymous' : 'google',
          isDisabled: false,
          isSelectionConfirmed: false,
          selectionConfirmedAt: null,
          lastViewedNewAt: fsMod.serverTimestamp(),
          readAttractionNoticeIds: [],
          dismissedWithdrawalIds: [],
          createdAt: fsMod.serverTimestamp(),
          lastSeenAt: fsMod.serverTimestamp(),
          updatedAt: fsMod.serverTimestamp()
        });
      } else {
        if (snap.data()?.isDisabled === true) {
          throw new Error('此參與者紀錄已由管理者移除，不會自動恢復身分；如需重新參與請聯繫管理者恢復，或先登出目前身分。');
        }
        await fsMod.updateDoc(userRef, {
          displayName: nickname,
          lastSeenAt: fsMod.serverTimestamp(),
          updatedAt: fsMod.serverTimestamp()
        });
      }

      return {
        uid,
        displayName: nickname,
        role: this._isAdmin ? 'admin' : 'member'
      };
    } catch (err) {
      throw new Error(translateFirebaseError(err, '匿名登入或建立個人資料失敗，請稍後再試。'));
    }
  }

  async loginWithGoogleAdmin() {
    await this.init();
    const { authMod, fsMod } = this._sdk;

    try {
      const provider = new authMod.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const cred = await authMod.signInWithPopup(this._auth, provider);
      const fbUser = cred.user;
      const uid = fbUser.uid;

      // 檢查是否為專案擁有者手動授權的管理者（admins/{uid}.enabled == true）
      let isAuthorizedAdmin = false;
      try {
        const adminSnap = await fsMod.getDoc(fsMod.doc(this._db, 'admins', uid));
        isAuthorizedAdmin = Boolean(adminSnap.exists() && adminSnap.data()?.enabled === true);
      } catch {
        isAuthorizedAdmin = false;
      }

      // 建立或更新個人參與者檔（不含 email 公開欄位，也不自填 role）
      const userRef = fsMod.doc(this._db, 'users', uid);
      const safeName = sanitizeText(fbUser.displayName || 'Google 參與者', 30) || 'Google 參與者';
      try {
        const uSnap = await fsMod.getDoc(userRef);
        if (!uSnap.exists()) {
          await fsMod.setDoc(userRef, {
            uid,
            displayName: safeName,
            authProvider: 'google',
            isDisabled: false,
            isSelectionConfirmed: false,
            selectionConfirmedAt: null,
            lastViewedNewAt: fsMod.serverTimestamp(),
            readAttractionNoticeIds: [],
            dismissedWithdrawalIds: [],
            createdAt: fsMod.serverTimestamp(),
            lastSeenAt: fsMod.serverTimestamp(),
            updatedAt: fsMod.serverTimestamp()
          });
        } else {
          await fsMod.updateDoc(userRef, {
            authProvider: 'google',
            lastSeenAt: fsMod.serverTimestamp(),
            updatedAt: fsMod.serverTimestamp()
          });
        }
      } catch (uErr) {
        // 若安全規則尚未部署，仍回傳 UID 讓專案擁有者能在 Firebase 控制台設定 admins/{uid}
        console.warn('User profile sync deferred:', uErr?.code);
      }

      this._isAdmin = isAuthorizedAdmin;
      await this._handleAuthChange(fbUser);

      return {
        uid,
        displayName: safeName,
        email: fbUser.email || '',
        isAdmin: isAuthorizedAdmin
      };
    } catch (err) {
      const inAppHint = isLikelyInAppBrowser()
        ? '偵測到您正在使用 LINE 或社群 App 內建瀏覽器，Google 登入可能會被阻擋，請點右上角「以預設瀏覽器（Chrome / Safari）開啟」再試！'
        : '';
      throw new Error(inAppHint || translateFirebaseError(err, 'Google 登入失敗，請稍後再試。'));
    }
  }

  async logout() {
    await this.init();
    const { authMod } = this._sdk;
    this._clearUnsubs(this._userUnsubs);
    this._clearUnsubs(this._adminUnsubs);
    this._clearUnsubs(this._globalUnsubs);
    await authMod.signOut(this._auth);
    this._authUser = null;
    this._isAdmin = false;
    this._myUserDoc = null;
    this._myVoteDoc = null;
    this._adminUsers = [];
    this._adminVotes = {};
    this._notify();
  }

  async updateMyDisplayName(rawName) {
    const user = this._requireUser();
    const name = sanitizeText(rawName, 30);
    if (!name) throw new Error('顯示暱稱不可為空白。');
    const { fsMod } = this._sdk;
    try {
      await fsMod.updateDoc(fsMod.doc(this._db, 'users', user.uid), {
        displayName: name,
        updatedAt: fsMod.serverTimestamp()
      });
      return { ...user, displayName: name };
    } catch (err) {
      throw new Error(translateFirebaseError(err, '更新暱稱失敗。'));
    }
  }

  _requireUser() {
    const user = this.getCurrentUser();
    if (!user) throw new Error('請先輸入暱稱開始探險！');
    if (user.isDisabled) throw new Error('此參與身分已被管理者停用，目前無法操作。');
    return user;
  }

  _requireAdmin() {
    const user = this._requireUser();
    if (!this._isAdmin || user.role !== 'admin') {
      throw new Error('權限不足：此功能僅限經 Firebase 授權之管理者操作。');
    }
    return user;
  }

  /* ================= 公開設定、景點清單與投票狀態（同步讀取快取） ================= */

  getPublicSettings() {
    return { ...this._settings };
  }

  getVotingStatus() {
    return getVotingStatus(this._settings);
  }

  _getValidSelectedIdsForRecord(voteRec) {
    if (!voteRec || !Array.isArray(voteRec.selectedIds)) return [];
    const activeMap = new Map(
      this._attractions.filter((a) => a.status === 'active').map((a) => [a.id, a])
    );
    return [...new Set(voteRec.selectedIds)].filter((id) => {
      const attr = activeMap.get(id);
      if (!attr) return false;
      const myEpoch = voteRec.selectedEpochs?.[id];
      return myEpoch === undefined || myEpoch === attr.voteEpoch;
    });
  }

  _getUnseenNewAttractionsForCurrentUser() {
    const user = this.getCurrentUser();
    if (!user) return [];
    const validSelected = this._getValidSelectedIdsForRecord(this._myVoteDoc);
    const hasVoted = validSelected.length > 0;
    const lastViewedMs = toMillis(user.lastViewedNewAt);
    const readSet = new Set(user.readAttractionNoticeIds || []);

    return this._attractions
      .filter((a) => {
        if (a.status !== 'active' || a.isInitial) return false;
        if (a.recommendedByUid === user.uid) return false;
        if (readSet.has(a.id)) return false;
        return toMillis(a.recommendedAt) > lastViewedMs;
      })
      .sort((a, b) => toMillis(b.recommendedAt) - toMillis(a.recommendedAt))
      .map((a) => ({ ...a, showBannerForVoter: hasVoted }));
  }

  getPublicAttractions({ includeDisabled = false } = {}) {
    const unseenIds = new Set(this._getUnseenNewAttractionsForCurrentUser().map((a) => a.id));
    const user = this.getCurrentUser();
    const recentCutoffMs = Date.now() - 24 * 60 * 60 * 1000;

    return this._attractions
      .filter((a) => a.status !== 'deleted' && (includeDisabled ? true : a.status === 'active'))
      .map((a) => ({
        ...a,
        isNewBadge: Boolean(
          !a.isInitial && a.status === 'active' && (unseenIds.has(a.id) || (a.recommendedByUid !== user?.uid && toMillis(a.recommendedAt) > recentCutoffMs))
        ),
        photos: Array.isArray(a.photos) ? a.photos.map((p) => ({ ...p })) : []
      }));
  }

  getAttractionById(id) {
    const found = this._attractions.find((a) => a.id === id);
    if (!found) return null;
    if (found.status !== 'active' && !this._isAdmin) return null;
    return {
      ...found,
      photos: Array.isArray(found.photos) ? found.photos.map((p) => ({ ...p })) : []
    };
  }

  findPotentialDuplicates(inputName) {
    const cleaned = sanitizeText(inputName, 80);
    if (cleaned.length < 2) return [];
    return this._attractions
      .filter((a) => a.status === 'active' && isPotentiallyDuplicateName(cleaned, a.name))
      .map((a) => ({ id: a.id, name: a.name, county: a.county }));
  }

  getMyVoteState() {
    const user = this.getCurrentUser();
    if (!user) return null;
    const validSelected = this._getValidSelectedIdsForRecord(this._myVoteDoc);
    const unseenNew = this._getUnseenNewAttractionsForCurrentUser();
    const hasVoted = validSelected.length > 0;
    const maxVotes = this._settings.maxVotes || CONFIG.MAX_VOTES;

    return {
      selectedIds: validSelected,
      voteCount: validSelected.length,
      maxVotes,
      remainingVotes: Math.max(0, maxVotes - validSelected.length),
      hasVoted,
      updatedAt: this._myVoteDoc?.updatedAt || null,
      isSelectionConfirmed: Boolean(hasVoted && user.isSelectionConfirmed),
      selectionConfirmedAt: hasVoted && user.isSelectionConfirmed ? user.selectionConfirmedAt : null,
      hasUnseenNewAttractions: hasVoted && unseenNew.length > 0,
      unseenNewAttractions: hasVoted ? unseenNew.map((a) => ({
        id: a.id,
        name: a.name,
        county: a.county,
        recommendedByName: a.recommendedByName
      })) : []
    };
  }

  getMyNotifications() {
    const user = this.getCurrentUser();
    if (!user) return { items: [], unreadCount: 0, unreadWithdrawals: [] };

    const readSet = new Set(user.readAttractionNoticeIds || []);
    const dismissedWithdrawals = new Set(user.dismissedWithdrawalIds || []);
    const lastViewedMs = toMillis(user.lastViewedNewAt);

    const newAttrNotifs = this._attractions
      .filter((a) => !a.isInitial && a.status === 'active' && a.recommendedByUid !== user.uid)
      .sort((a, b) => toMillis(b.recommendedAt) - toMillis(a.recommendedAt))
      .slice(0, 20)
      .map((a) => {
        const isRead = readSet.has(a.id) || toMillis(a.recommendedAt) <= lastViewedMs;
        return {
          id: `new-${a.id}`,
          type: 'new_attraction',
          attractionId: a.id,
          attractionName: a.name,
          county: a.county,
          recommendedByName: a.recommendedByName,
          createdAt: a.recommendedAt,
          isRead,
          attractionStillActive: true
        };
      });

    const withdrawalNotifs = this._withdrawnNoticeList.map((w) => ({
      ...w,
      isRead: dismissedWithdrawals.has(w.attractionId),
      attractionStillActive: false
    }));

    const items = [...withdrawalNotifs, ...newAttrNotifs].sort(
      (a, b) => toMillis(b.createdAt) - toMillis(a.createdAt)
    );
    const unreadWithdrawals = withdrawalNotifs.filter((w) => !w.isRead);
    const unreadCount = items.filter((n) => !n.isRead).length;

    return { items, unreadCount, unreadWithdrawals };
  }

  /* ================= 原子性多人即時投票（Firestore Transaction） ================= */

  async toggleVote(attractionId) {
    const user = this._requireUser();
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('目前處於離線狀態，無法寫入投票（您的票數未變更，請恢復網路後再試）。');
    }
    const status = this.getVotingStatus();
    if (!status.isOpen) {
      throw new Error('投票已截止或關閉，目前無法修改選票。');
    }

    const { fsMod } = this._sdk;
    const uid = user.uid;

    try {
      const txResult = await fsMod.runTransaction(this._db, async (tx) => {
        const settingsRef = fsMod.doc(this._db, 'settings', 'general');
        const attrRef = fsMod.doc(this._db, 'attractions', attractionId);
        const voteRef = fsMod.doc(this._db, 'votes', uid);
        const userRef = fsMod.doc(this._db, 'users', uid);

        const [settingsSnap, attrSnap, voteSnap] = await Promise.all([
          tx.get(settingsRef),
          tx.get(attrRef),
          tx.get(voteRef)
        ]);

        if (!settingsSnap.exists()) {
          throw new Error('系統設定尚未初始化，請聯繫管理者完成初始化。');
        }
        const sData = settingsSnap.data();
        if (sData.manualClosed) {
          throw new Error('管理者已提前關閉投票，目前無法修改選票。');
        }
        const maxVotes = Number(sData.maxVotes) || CONFIG.MAX_VOTES;

        if (!attrSnap.exists() || attrSnap.data().status !== 'active') {
          throw new Error('找不到此有效景點或此景點已撤回／停用。');
        }
        const attrData = attrSnap.data();
        const attrEpoch = Number(attrData.voteEpoch) || 1;
        const currentVoteCount = Number(attrData.voteCount) || 0;

        const voteExists = voteSnap.exists();
        const vData = voteExists ? voteSnap.data() : null;
        const oldIds = voteExists && Array.isArray(vData.selectedIds) ? [...vData.selectedIds] : [];
        const oldEpochs = voteExists && vData.selectedEpochs && typeof vData.selectedEpochs === 'object'
          ? { ...vData.selectedEpochs }
          : {};
        const oldNonce = voteExists ? (Number(vData.mutationNonce) || 0) : 0;

        const alreadyVoted = oldIds.includes(attractionId);
        let action;
        let nextIds;
        let nextEpochs = { ...oldEpochs };
        let nextAttrCount;

        if (alreadyVoted) {
          if (oldEpochs[attractionId] !== undefined && oldEpochs[attractionId] !== attrEpoch) {
            throw new Error('此景點的投票版本已更新，請重新整理後再操作。');
          }
          action = 'removed';
          nextIds = oldIds.filter((x) => x !== attractionId);
          delete nextEpochs[attractionId];
          nextAttrCount = Math.max(0, currentVoteCount - 1);
        } else {
          if (oldIds.length >= maxVotes) {
            throw new Error(`最多只能選 ${maxVotes} 個景點喔！請先取消其他景點再新增。`);
          }
          action = 'added';
          nextIds = [...oldIds, attractionId];
          nextEpochs[attractionId] = attrEpoch;
          nextAttrCount = currentVoteCount + 1;
        }

        const votePayload = {
          uid,
          selectedIds: nextIds,
          selectedEpochs: nextEpochs,
          lastMutatedAttractionId: attractionId,
          lastMutationType: action === 'added' ? 'add' : 'remove',
          mutationNonce: oldNonce + 1,
          updatedAt: fsMod.serverTimestamp()
        };

        if (voteExists) {
          tx.update(voteRef, votePayload);
        } else {
          tx.set(voteRef, votePayload);
        }

        tx.update(attrRef, {
          voteCount: nextAttrCount,
          updatedAt: fsMod.serverTimestamp()
        });

        // 修改選票後自動取消「我選好了」確認狀態
        tx.update(userRef, {
          isSelectionConfirmed: false,
          selectionConfirmedAt: null,
          updatedAt: fsMod.serverTimestamp()
        });

        return {
          action,
          attractionId,
          attractionName: attrData.name,
          newAttractionVoteCount: nextAttrCount,
          selectedCount: nextIds.length,
          maxVotes
        };
      });

      return {
        ...txResult,
        voteState: {
          voteCount: txResult.selectedCount,
          maxVotes: txResult.maxVotes,
          remainingVotes: Math.max(0, txResult.maxVotes - txResult.selectedCount)
        }
      };
    } catch (err) {
      throw new Error(translateFirebaseError(err, '投票寫入失敗，您的票數未變更，請稍後再試。'));
    }
  }

  async confirmMySelectionDone() {
    const user = this._requireUser();
    const status = this.getVotingStatus();
    if (!status.isOpen) throw new Error('投票已截止或關閉。');
    const voteState = this.getMyVoteState();
    if (!voteState || voteState.voteCount === 0) {
      throw new Error('您還沒有點選任何景點喔，先去探索景點挑幾個喜歡的吧！');
    }

    const { fsMod } = this._sdk;
    try {
      await fsMod.updateDoc(fsMod.doc(this._db, 'users', user.uid), {
        isSelectionConfirmed: true,
        selectionConfirmedAt: fsMod.serverTimestamp(),
        updatedAt: fsMod.serverTimestamp()
      });
      return this.getMyVoteState();
    } catch (err) {
      throw new Error(translateFirebaseError(err, '更新「我選好了」狀態失敗。'));
    }
  }

  async markNewAttractionsViewed() {
    const user = this._requireUser();
    const { fsMod } = this._sdk;
    try {
      await fsMod.updateDoc(fsMod.doc(this._db, 'users', user.uid), {
        lastViewedNewAt: fsMod.serverTimestamp(),
        updatedAt: fsMod.serverTimestamp()
      });
    } catch (err) {
      throw new Error(translateFirebaseError(err, '更新通知已讀狀態失敗。'));
    }
  }

  async markNotificationRead(notificationId) {
    const user = this._requireUser();
    const { fsMod } = this._sdk;
    try {
      if (String(notificationId).startsWith('withdrawn-')) {
        const attrId = String(notificationId).slice('withdrawn-'.length);
        const next = [...new Set([...(user.dismissedWithdrawalIds || []), attrId])].slice(-100);
        await fsMod.updateDoc(fsMod.doc(this._db, 'users', user.uid), {
          dismissedWithdrawalIds: next,
          updatedAt: fsMod.serverTimestamp()
        });
      } else if (String(notificationId).startsWith('new-')) {
        const attrId = String(notificationId).slice('new-'.length);
        const next = [...new Set([...(user.readAttractionNoticeIds || []), attrId])].slice(-100);
        await fsMod.updateDoc(fsMod.doc(this._db, 'users', user.uid), {
          readAttractionNoticeIds: next,
          updatedAt: fsMod.serverTimestamp()
        });
      }
    } catch (err) {
      throw new Error(translateFirebaseError(err, '標記已讀失敗。'));
    }
  }

  async markWithdrawalNotificationsRead() {
    const user = this._requireUser();
    const { fsMod } = this._sdk;
    const ids = this._withdrawnNoticeList.map((w) => w.attractionId);
    const next = [...new Set([...(user.dismissedWithdrawalIds || []), ...ids])].slice(-100);
    await fsMod.updateDoc(fsMod.doc(this._db, 'users', user.uid), {
      dismissedWithdrawalIds: next,
      updatedAt: fsMod.serverTimestamp()
    });
  }

  /* ================= 推薦景點、獨立圖片集合寫入與軟刪除 ================= */

  async recommendAttraction(payload) {
    const user = this._requireUser();
    const status = this.getVotingStatus();
    if (!status.isOpen && !this._isAdmin) {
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
    if (!name) throw new Error('請填寫景點名稱或推薦內容。');

    const safeOfficial = sanitizeUrl(payload?.officialUrl || '');
    const safeMaps = sanitizeUrl(payload?.googleMapsUrl || '');
    const safeBlog = sanitizeUrl(payload?.blogUrl || '');
    if (safeOfficial === null || safeMaps === null || safeBlog === null) {
      throw new Error('網址格式不正確，必須以 http:// 或 https:// 開頭。');
    }

    const U = CONFIG.UNVERIFIED_LABEL;
    const pickEnum = (val, allowed, fallback = U) => (allowed.includes(val) ? val : fallback);
    const pickText = (val, maxLen, fallback = U) => sanitizeText(val, maxLen) || fallback;

    const category = pickEnum(payload?.category, CONFIG.CATEGORIES, '其他類型');
    const indoorOutdoor = pickEnum(payload?.indoorOutdoor, CONFIG.INDOOR_OUTDOOR_OPTIONS, U);
    const recommendReason = sanitizeText(payload?.recommendReason, 400) || CONFIG.UNPROVIDED_LABEL;
    const highlights = pickText(payload?.highlights, 450, recommendReason !== CONFIG.UNPROVIDED_LABEL ? recommendReason : U);
    const shortFeature = pickText(payload?.shortFeature, 100, highlights !== U ? sanitizeText(highlights, 80) : U);
    const familyHighlight = pickText(payload?.familyHighlight, 100, `${category}・${indoorOutdoor}`);

    const attractionId = generateId('rec');
    const { fsMod } = this._sdk;
    const batch = fsMod.writeBatch(this._db);

    // 處理照片陣列：使用者上傳的 Base64 小圖寫入獨立 attraction_images/${attractionId}__slot{0|1}（最多 2 張）
    const rawPhotos = Array.isArray(payload?.photos) ? payload.photos.slice(0, 5) : [];
    const cleanPhotosForAttraction = [];
    let uploadedSlot = 0;

    for (const p of rawPhotos) {
      if (!p || !isSafePhotoUrl(p.url)) continue;
      const pType = resolvePhotoType(p);
      const isUploadedRasterDataUrl = /^data:image\/(jpeg|png|webp);base64,/i.test(p.url);

      if (isUploadedRasterDataUrl) {
        if (uploadedSlot >= CONFIG.MAX_UPLOADED_IMAGES_PER_ATTRACTION) continue;
        const maxDim = CONFIG.IMAGE_UPLOAD_MAX_DIMENSION || 800;
        const maxBytes = CONFIG.IMAGE_UPLOAD_MAX_BYTES || 112640;
        const maxBase64Chars = CONFIG.IMAGE_UPLOAD_MAX_BASE64_CHARS || 150211;
        const binaryBytes = estimateDataUrlBinaryBytes(p.url);
        const imgW = Number(p.width);
        const imgH = Number(p.height);

        if (binaryBytes <= 0 || binaryBytes > maxBytes || p.url.length > maxBase64Chars) {
          throw new Error(`上傳圖片壓縮後仍超過 110 KB（${maxBytes.toLocaleString('en-US')} bytes）硬性上限，禁止上傳，請更換較小圖片。`);
        }
        if (!Number.isInteger(imgW) || !Number.isInteger(imgH) || imgW < 1 || imgH < 1 || imgW > maxDim || imgH > maxDim) {
          throw new Error(`上傳圖片尺寸（${p.width}×${p.height}）超過長邊 ${maxDim}px 上限，禁止上傳。`);
        }

        const imageDocId = `${attractionId}__slot${uploadedSlot}`;
        batch.set(fsMod.doc(this._db, 'attraction_images', imageDocId), {
          imageId: imageDocId,
          attractionId,
          slotIndex: uploadedSlot,
          ownerUid: user.uid,
          imageType: pType === 'ai' ? 'ai' : 'real',
          dataUrl: p.url,
          width: imgW,
          height: imgH,
          compressedBytes: binaryBytes,
          rightsConfirmed: true,
          createdAt: fsMod.serverTimestamp(),
          updatedAt: fsMod.serverTimestamp()
        });
        this._imageCache.set(imageDocId, p.url);

        cleanPhotosForAttraction.push({
          imageDocId,
          url: '',
          caption: sanitizeText(p.caption, 120) || `${name} 照片`,
          imageType: pType === 'ai' ? 'ai' : 'real',
          isPlaceholder: false,
          source: sanitizeText(p.source, 160) || '',
          ...(p.author ? { author: sanitizeText(p.author, 80) } : {}),
          ...(p.license ? { license: sanitizeText(p.license, 80) } : {}),
          ...(p.modifications ? { modifications: sanitizeText(p.modifications, 140) } : {}),
          ...(pType === 'ai'
            ? { disclaimer: sanitizeText(p.disclaimer, 160) || 'AI 生成之景點特色示意圖，非實景照片，實際設施以現場及官方資訊為準。' }
            : {})
        });
        uploadedSlot += 1;
      } else {
        cleanPhotosForAttraction.push({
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
        });
      }
    }

    const finalPhotos = cleanPhotosForAttraction.length > 0
      ? sortPhotosPreferReal(cleanPhotosForAttraction)
      : buildIconCoverPhotos({ name, county, category });

    const coverType = resolvePhotoType(finalPhotos[0]);
    const defaultPhotoAttr =
      coverType === 'icon_cover'
        ? '系統依景點類型自動產生之圖示式封面（非實景照片，亦非 AI 實景示意圖）'
        : coverType === 'ai'
          ? (finalPhotos[0].source || 'AI 生成之景點特色示意圖')
          : (finalPhotos[0].source || '合法授權真實照片');

    const safeSourceUrls = Array.isArray(payload?.sourceUrls)
      ? [...new Set(payload.sourceUrls.map((u) => sanitizeUrl(u)).filter(Boolean))].slice(0, 6)
      : [];

    const docData = {
      id: attractionId,
      name,
      county,
      district: pickText(payload?.district, 30, U),
      address: pickText(payload?.address, 180, U),
      category,
      indoorOutdoor,
      photos: finalPhotos,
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
      extraNotes: sanitizeText(payload?.extraNotes, 600) || '',
      recommendedByUid: user.uid,
      recommendedByName: user.displayName,
      recommendedAt: fsMod.serverTimestamp(),
      updatedAt: fsMod.serverTimestamp(),
      isInitial: false,
      status: 'active',
      isFinalSelected: false,
      voteCount: 0,
      voteEpoch: 1,
      deletedAt: null,
      deletedByUid: null,
      deletedByName: null,
      deletedVoteCount: 0,
      restoredAt: null,
      restoredByUid: null
    };

    batch.set(fsMod.doc(this._db, 'attractions', attractionId), docData);
    // V3.0.3 選項 A：於同一原子性批次寫入不可逆貢獻標記 hasContribution: true（涵蓋推薦景點與圖片上傳）
    batch.update(fsMod.doc(this._db, 'users', user.uid), {
      hasContribution: true,
      updatedAt: fsMod.serverTimestamp()
    });

    try {
      await batch.commit();
      this.lastRecommendTimestamps.set(user.uid, nowMs);
      return {
        attraction: { ...docData, voteCount: 0, isNewBadge: true },
        notifiedCount: 0
      };
    } catch (err) {
      throw new Error(translateFirebaseError(err, '推薦景點寫入失敗，請稍後再試。'));
    }
  }

  async updateMyRecommendedAttraction(id, payload) {
    const user = this._requireUser();
    const attr = this._attractions.find((a) => a.id === id);
    if (!attr) throw new Error('找不到指定的景點資料。');
    if (attr.recommendedByUid !== user.uid && !this._isAdmin) {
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

    const category = CONFIG.CATEGORIES.includes(payload?.category) ? payload.category : attr.category;
    const indoorOutdoor = CONFIG.INDOOR_OUTDOOR_OPTIONS.includes(payload?.indoorOutdoor)
      ? payload.indoorOutdoor
      : attr.indoorOutdoor;
    const recommendReason = sanitizeText(payload?.recommendReason, 400) || CONFIG.UNPROVIDED_LABEL;

    const patch = {
      name,
      county,
      district: sanitizeText(payload?.district, 30) || CONFIG.UNVERIFIED_LABEL,
      category,
      indoorOutdoor,
      recommendReason,
      highlights: recommendReason,
      shortFeature: sanitizeText(recommendReason, 80),
      extraNotes: sanitizeText(payload?.extraNotes, 600),
      officialUrl: safeOfficial,
      googleMapsUrl: safeMaps,
      blogUrl: safeBlog,
      updatedAt: this._sdk.fsMod.serverTimestamp()
    };

    if (attr.photos.every((p) => resolvePhotoType(p) === 'icon_cover')) {
      patch.photos = buildIconCoverPhotos({ name, county, category });
    }

    try {
      const { fsMod } = this._sdk;
      if (attr.recommendedByUid === user.uid && !user.hasContribution) {
        const batch = fsMod.writeBatch(this._db);
        batch.update(fsMod.doc(this._db, 'attractions', id), patch);
        batch.update(fsMod.doc(this._db, 'users', user.uid), {
          hasContribution: true,
          updatedAt: fsMod.serverTimestamp()
        });
        await batch.commit();
      } else {
        await fsMod.updateDoc(fsMod.doc(this._db, 'attractions', id), patch);
      }
      return { ...attr, ...patch };
    } catch (err) {
      throw new Error(translateFirebaseError(err, '更新推薦景點失敗。'));
    }
  }

  async softDeleteRecommendedAttraction(attractionId) {
    const user = this._requireUser();
    const attr = this._attractions.find((a) => a.id === attractionId);
    if (!attr) throw new Error('找不到指定的景點資料。');
    if (attr.isInitial) throw new Error('13 個初始候選景點不得直接刪除，僅可由管理者進行停用管理。');
    if (attr.status === 'deleted') throw new Error('此景點已經被撤回刪除。');

    const isOwnerRec = attr.recommendedByUid === user.uid;
    if (!this._isAdmin && !isOwnerRec) {
      throw new Error('權限不足：您只能刪除自己推薦的景點。');
    }
    if (!this._isAdmin && !this.getVotingStatus().isOpen) {
      throw new Error('投票已截止，一般使用者無法自行撤回景點，請聯繫管理者處理。');
    }

    const { fsMod } = this._sdk;
    try {
      const previousVotes = await fsMod.runTransaction(this._db, async (tx) => {
        const ref = fsMod.doc(this._db, 'attractions', attractionId);
        const snap = await tx.get(ref);
        if (!snap.exists()) throw new Error('找不到指定景點。');
        const cur = snap.data();
        const count = Number(cur.voteCount) || 0;
        tx.update(ref, {
          status: 'deleted',
          voteCount: 0,
          deletedVoteCount: count,
          deletedAt: fsMod.serverTimestamp(),
          deletedByUid: user.uid,
          deletedByName: user.displayName,
          updatedAt: fsMod.serverTimestamp()
        });
        return count;
      });

      // 若自己也投過此景點，立即觸發本人選票清理
      await this._reconcileWithdrawnVotes();

      return {
        attraction: { ...attr, status: 'deleted', voteCount: 0, deletedVoteCount: previousVotes },
        cancelledVoteCount: previousVotes
      };
    } catch (err) {
      throw new Error(translateFirebaseError(err, '撤回景點失敗，請稍後再試。'));
    }
  }

  /* ================= 管理者功能（皆受 Firestore Rules 強制保護） ================= */

  getInitialImportPreview() {
    const list = getInitialAttractions();
    const existingIds = new Set(this._attractions.map((a) => a.id));
    return {
      totalCount: list.length,
      taichungCount: list.filter((a) => a.county === '台中市').length,
      changhuaCount: list.filter((a) => a.county === '彰化縣').length,
      nantouCount: list.filter((a) => a.county === '南投縣').length,
      existingCount: list.filter((a) => existingIds.has(a.id)).length,
      missingCount: list.filter((a) => !existingIds.has(a.id)).length,
      settingsExists: Boolean(this._settings.existsInCloud),
      items: list.map((a) => ({
        id: a.id,
        name: a.name,
        county: a.county,
        category: a.category,
        photoCount: a.photos.length,
        coverType: resolvePhotoType(a.photos[0]),
        alreadyExists: existingIds.has(a.id)
      }))
    };
  }

  /**
   * 可重複執行（Idempotent）之 13 個正式初始景點匯入機制（僅限管理者）
   * - 不會覆蓋已存在之景點、投票數、軟刪除狀態、使用者推薦景點或管理設定
   * - 初始票數全部為 0、靜態圖片路徑不轉 Base64、絕不匯入任何 Mock 帳號或假票
   */
  async adminInitializeOfficialAttractions() {
    this._requireAdmin();
    const { fsMod } = this._sdk;
    const officialList = getInitialAttractions();
    const batch = fsMod.writeBatch(this._db);

    let createdAttractions = 0;
    let skippedAttractions = 0;
    let createdSettings = false;

    try {
      // 1. 若 settings/general 尚未建立，建立正式預設設定（絕不覆蓋既有設定）
      const settingsRef = fsMod.doc(this._db, 'settings', 'general');
      const settingsSnap = await fsMod.getDoc(settingsRef);
      if (!settingsSnap.exists()) {
        batch.set(settingsRef, {
          deadlineAt: fsMod.Timestamp.fromDate(new Date(createDefaultDeadlineIso())),
          manualClosed: false,
          maxVotes: CONFIG.MAX_VOTES,
          gasEndpoint: '',
          initializedAt: fsMod.serverTimestamp(),
          updatedAt: fsMod.serverTimestamp()
        });
        createdSettings = true;
      }

      // 2. 逐一檢查 13 個初始景點 ID，僅寫入尚不存在的文件
      for (const item of officialList) {
        const ref = fsMod.doc(this._db, 'attractions', item.id);
        const snap = await fsMod.getDoc(ref);
        if (snap.exists()) {
          skippedAttractions += 1;
          continue;
        }
        batch.set(ref, {
          id: item.id,
          name: item.name,
          county: item.county,
          district: item.district,
          address: item.address,
          category: item.category,
          indoorOutdoor: item.indoorOutdoor,
          photos: item.photos,
          shortFeature: item.shortFeature,
          familyHighlight: item.familyHighlight,
          highlights: item.highlights,
          mainFacilities: item.mainFacilities,
          suitability2to5: item.suitability2to5,
          suitability6to8: item.suitability6to8,
          suitability9to12: item.suitability9to12,
          drivingConvenience: item.drivingConvenience,
          parkingConvenience: item.parkingConvenience,
          diningConvenience: item.diningConvenience,
          strollerFriendly: item.strollerFriendly,
          rainyDayFriendly: item.rainyDayFriendly,
          suggestedDuration: item.suggestedDuration,
          ticketPrice: item.ticketPrice,
          openingHours: item.openingHours,
          parkingInfo: item.parkingInfo,
          inParkDining: item.inParkDining,
          nearbyDining: item.nearbyDining,
          officialUrl: item.officialUrl || '',
          googleMapsUrl: item.googleMapsUrl || '',
          blogUrl: item.blogUrl || '',
          photoAttribution: item.photoAttribution,
          verifiedDate: item.verifiedDate,
          sourceUrls: [],
          dataAttribution: '',
          recommendReason: item.recommendReason || '',
          extraNotes: item.extraNotes || '',
          recommendedByUid: 'system-initial',
          recommendedByName: item.recommendedByName || '系統初始清單',
          recommendedAt: fsMod.Timestamp.fromDate(new Date(item.recommendedAt || Date.now())),
          updatedAt: fsMod.serverTimestamp(),
          isInitial: true,
          status: 'active',
          isFinalSelected: false,
          voteCount: 0,
          voteEpoch: 1,
          deletedAt: null,
          deletedByUid: null,
          deletedByName: null,
          deletedVoteCount: 0,
          restoredAt: null,
          restoredByUid: null
        });
        createdAttractions += 1;
      }

      if (createdAttractions > 0 || createdSettings) {
        await batch.commit();
      }
      return { createdAttractions, skippedAttractions, createdSettings };
    } catch (err) {
      throw new Error(translateFirebaseError(err, '初始化 13 個正式初始景點失敗。'));
    }
  }

  adminGetAllAttractions() {
    this._requireAdmin();
    return this._attractions
      .filter((a) => a.status !== 'deleted')
      .map((a) => ({ ...a, photos: a.photos.map((p) => ({ ...p })) }));
  }

  adminGetDeletedAttractions() {
    this._requireAdmin();
    return this._attractions
      .filter((a) => a.status === 'deleted')
      .sort((a, b) => toMillis(b.deletedAt) - toMillis(a.deletedAt))
      .map((a) => ({ ...a, photos: a.photos.map((p) => ({ ...p })) }));
  }

  adminGetDashboardStats() {
    this._requireAdmin();
    const activeAttractions = this._attractions.filter((a) => a.status === 'active');
    const activeUsers = this._adminUsers.filter((u) => !u.isDisabled);
    const latestRecMs = Math.max(
      0,
      ...activeAttractions.filter((a) => !a.isInitial).map((a) => toMillis(a.recommendedAt))
    );

    let votedUserCount = 0;
    let confirmedUserCount = 0;
    let totalValidVotes = 0;
    let unseenNewAttractionsUserCount = 0;

    for (const u of activeUsers) {
      const validIds = this._getValidSelectedIdsForRecord(this._adminVotes[u.uid]);
      if (validIds.length > 0) {
        votedUserCount += 1;
        totalValidVotes += validIds.length;
        if (u.isSelectionConfirmed) confirmedUserCount += 1;
        if (latestRecMs > 0 && toMillis(u.lastViewedNewAt) < latestRecMs) {
          unseenNewAttractionsUserCount += 1;
        }
      }
    }

    const ranking = activeAttractions
      .map((a) => {
        const voteCount = Number(a.voteCount) || 0;
        return {
          ...a,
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
      .map((c) => ({ ...c, sharePct: totalValidVotes > 0 ? Number(((c.totalVotes / totalValidVotes) * 100).toFixed(1)) : 0 }));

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
      .map((c) => ({ ...c, sharePct: totalValidVotes > 0 ? Number(((c.totalVotes / totalValidVotes) * 100).toFixed(1)) : 0 }));

    const initialCount = activeAttractions.filter((a) => a.isInitial).length;
    const recommendedCount = activeAttractions.filter((a) => !a.isInitial).length;
    const settingsInitialized = Boolean(this._settings.existsInCloud);
    const catalogVersion = !settingsInitialized && this._attractions.length === 0
      ? 0
      : 1 + this._attractions.filter((a) => !a.isInitial && a.status !== 'deleted').length;

    const removedParticipantCount = this._adminUsers.filter((u) => u.isDisabled).length;
    const votingCompletionRatePct = activeUsers.length > 0
      ? Number(((votedUserCount / activeUsers.length) * 100).toFixed(1))
      : 0;

    return {
      summary: {
        activeAttractionCount: activeAttractions.length,
        initialAttractionCount: initialCount,
        recommendedAttractionCount: recommendedCount,
        participantCount: activeUsers.length,
        removedParticipantCount,
        votedUserCount,
        confirmedUserCount,
        notVotedUserCount: Math.max(0, activeUsers.length - votedUserCount),
        votingCompletionRatePct,
        totalValidVotes,
        unseenNewAttractionsUserCount,
        catalogVersion,
        settingsInitialized
      },
      ranking,
      byCounty,
      byCategory
    };
  }

  _countUploadedImagesForUid(uid) {
    let total = 0;
    for (const a of this._attractions) {
      if (a.isInitial || a.recommendedByUid !== uid) continue;
      for (const p of a.photos || []) {
        if (p?.imageDocId || /^data:image\/(jpeg|png|webp);base64,/i.test(String(p?.url || ''))) {
          total += 1;
        }
      }
    }
    return total;
  }

  _buildRemovalEligibility(u, validVoteCount, rawVoteCount, recommendedCount, uploadedImageCount) {
    const reasons = [];
    const isAdminAccount = Boolean(u.role === 'admin' || (u.uid === this._authUser?.uid && this._isAdmin));
    const isGoogleAccount = u.authType === 'google';

    if (isAdminAccount) reasons.push('正式管理者受保護，禁止移除');
    if (isGoogleAccount) reasons.push('Google 登入帳號受保護，禁止移除');
    if (validVoteCount > 0 || rawVoteCount > 0) reasons.push(`已有 ${Math.max(validVoteCount, rawVoteCount)} 筆投票紀錄，禁止移除`);
    if (u.hasContribution) reasons.push('已具備貢獻保護標記（推薦／圖片），受伺服器端保護禁止移除');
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
    const target = this._adminUsers.find((u) => u.uid === targetUid);
    if (!target) {
      return {
        exists: false,
        canRemove: false,
        removalBlockReasons: ['找不到目標參與者'],
        removalBlockReason: '找不到目標參與者'
      };
    }
    const voteRec = this._adminVotes[targetUid];
    const validVoteCount = this._getValidSelectedIdsForRecord(voteRec).length;
    const rawVoteCount = Array.isArray(voteRec?.selectedIds) ? voteRec.selectedIds.length : 0;
    const recommendedCount = this._attractions.filter((a) => !a.isInitial && a.recommendedByUid === targetUid).length;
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
    const attrMap = new Map(this._attractions.map((a) => [a.id, a]));
    const latestRecMs = Math.max(
      0,
      ...this._attractions.filter((a) => a.status === 'active' && !a.isInitial).map((a) => toMillis(a.recommendedAt))
    );

    return this._adminUsers.map((u) => {
      const voteRec = this._adminVotes[u.uid];
      const validIds = this._getValidSelectedIdsForRecord(voteRec);
      const rawVoteCount = Array.isArray(voteRec?.selectedIds) ? voteRec.selectedIds.length : 0;
      const hasVoted = validIds.length > 0;
      const isSelectionConfirmed = Boolean(hasVoted && u.isSelectionConfirmed);
      const recommendedAttractions = this._attractions
        .filter((a) => !a.isInitial && a.recommendedByUid === u.uid)
        .map((a) => ({
          id: a.id,
          name: a.name,
          county: a.county,
          status: a.status,
          recommendedAt: a.recommendedAt
        }));
      const uploadedImageCount = this._countUploadedImagesForUid(u.uid);
      const elig = this._buildRemovalEligibility(u, validIds.length, rawVoteCount, recommendedAttractions.length, uploadedImageCount);
      const authType = u.authType || 'anonymous';

      return {
        ...u,
        authType,
        authLabel: authType === 'google' ? 'Google' : '匿名',
        shortUid: String(u.uid || '').slice(0, 8),
        accountStatusLabel: u.isDisabled ? '已移除' : '正常',
        hasVoted,
        isSelectionConfirmed,
        voteStatusLabel: isSelectionConfirmed
          ? '已確認選好了'
          : hasVoted
            ? '已投票（尚未點選好了）'
            : '尚未投票',
        selectedAttractions: validIds.map((id) => ({
          id,
          name: attrMap.get(id)?.name || '(已移除景點)',
          county: attrMap.get(id)?.county || ''
        })),
        validVoteCount: validIds.length,
        updatedAt: voteRec?.updatedAt || null,
        recommendedAttractions,
        recommendedCount: recommendedAttractions.length,
        uploadedImageCount,
        ...elig,
        hasViewedLatest: !hasVoted || latestRecMs === 0 || toMillis(u.lastViewedNewAt) >= latestRecMs
      };
    });
  }

  adminGetCrossTabMatrix({ includeDisabledAttractions = false } = {}) {
    this._requireAdmin();
    const warnings = [];
    const activeUsers = this._adminUsers.filter((u) => !u.isDisabled);
    const knownUserIds = new Set(this._adminUsers.map((u) => u.uid));

    const attractions = this._attractions
      .filter((a) => a.status !== 'deleted' && (includeDisabledAttractions ? true : a.status === 'active'))
      .sort((a, b) => (CONFIG.COUNTY_ORDER[a.county] || 99) - (CONFIG.COUNTY_ORDER[b.county] || 99) || String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hant'));

    // 與 MockStorageAdapter 完全一致的參與者與有效投票統計（不無聲忽略缺少 users 文件之有效選票）
    const participants = activeUsers.map((u) => {
      const validIds = this._getValidSelectedIdsForRecord(this._adminVotes[u.uid]);
      const hasVoted = validIds.length > 0;
      return {
        uid: u.uid,
        shortUid: String(u.uid || '').slice(0, 8),
        displayName: u.displayName || `未命名參與者(${String(u.uid).slice(0, 6)})`,
        hasVoted,
        isSelectionConfirmed: Boolean(hasVoted && u.isSelectionConfirmed),
        validVoteCount: validIds.length,
        isOrphanUser: false,
        selectedSet: new Set(validIds)
      };
    });

    // 若 votes 集合存在但對應 users/{uid} 缺失，仍保留其有效票數並發出資料提示
    for (const [voteUid, voteRec] of Object.entries(this._adminVotes || {})) {
      if (knownUserIds.has(voteUid)) continue;
      const validIds = this._getValidSelectedIdsForRecord(voteRec);
      if (validIds.length === 0) continue;
      participants.push({
        uid: voteUid,
        shortUid: String(voteUid || '').slice(0, 8),
        displayName: `未建立檔案參與者(${String(voteUid).slice(0, 6)})`,
        hasVoted: true,
        isSelectionConfirmed: false,
        validVoteCount: validIds.length,
        isOrphanUser: true,
        selectedSet: new Set(validIds)
      });
      warnings.push(`偵測到 1 筆投票紀錄（UID: ${String(voteUid).slice(0, 8)}…）缺少對應使用者檔案，已保留其 ${validIds.length} 筆有效票避免遺漏。`);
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

    const grandTotal = participants.reduce((sum, p) => sum + p.validVoteCount, 0);

    return {
      participants: participants.map(({ selectedSet, ...rest }) => rest),
      rows,
      grandTotal,
      warnings
    };
  }

  adminBuildLineNotificationText({ type = 'new_attractions', siteUrl = '' } = {}) {
    this._requireAdmin();
    const url = siteUrl || (typeof window !== 'undefined' ? window.location.origin + window.location.pathname : '（請填入正式網址）');
    const deadlineText = formatTaipeiDateTime(this._settings.deadlineIso);
    const activeRecs = this._attractions
      .filter((a) => !a.isInitial && a.status === 'active')
      .sort((a, b) => toMillis(b.recommendedAt) - toMillis(a.recommendedAt));

    if (type === 'new_attractions') {
      const latestList = activeRecs.slice(0, 5);
      const listLines = latestList.length > 0
        ? latestList.map((a, idx) => `${idx + 1}. ${a.name}（${a.county}）— 由 ${a.recommendedByName} 推薦`).join('\n')
        : '（目前尚未有新增推薦景點）';
      return [
        `🧭【${CONFIG.APP_NAME}】有新推薦景點囉！`,
        '',
        '夥伴們新推薦了以下好去處：',
        listLines,
        '',
        '📌 原本投過的景點都持續有效、不用重投！如果看到心動的新景點，截止前都可以隨時進去調整（每人最多 7 票）～',
        `⏰ 投票截止：${deadlineText}（臺灣時間）`,
        `👉 立即前往查看：${url}`
      ].join('\n');
    }

    const dash = this.adminGetDashboardStats();
    const top5 = dash.ranking.slice(0, 5)
      .map((a, idx) => `${idx + 1}. ${a.name}（${a.county}）♥ ${a.voteCount} 票`)
      .join('\n');
    return [
      `🗺️【${CONFIG.APP_NAME}】投票提醒來囉！`,
      '',
      `目前已有 ${dash.summary.votedUserCount} 位夥伴參與投票，累計 ${dash.summary.totalValidVotes} 票！`,
      '🔥 目前人氣前五名：',
      top5 || '（尚未開始計票）',
      '',
      `⏰ 投票截止：${deadlineText}（臺灣時間）`,
      `👉 不用註冊、輸入暱稱就能直接點愛心：${url}`
    ].join('\n');
  }

  /**
   * 強制向 Firestore 伺服器即時查詢（嚴禁使用可能過期的本機快取）目標 UID 是否已有推薦景點或上傳圖片
   */
  async _queryParticipantContributionsFromServer(targetUid) {
    const { fsMod } = this._sdk;
    if (typeof fsMod.getDocsFromServer !== 'function') {
      throw new Error('缺少伺服器端即時查詢函式（getDocsFromServer），無法確認貢獻關聯。');
    }
    const [recSnap, imgSnap] = await Promise.all([
      fsMod.getDocsFromServer(fsMod.query(
        fsMod.collection(this._db, 'attractions'),
        fsMod.where('recommendedByUid', '==', targetUid),
        fsMod.limit(1)
      )),
      fsMod.getDocsFromServer(fsMod.query(
        fsMod.collection(this._db, 'attraction_images'),
        fsMod.where('ownerUid', '==', targetUid),
        fsMod.limit(1)
      ))
    ]);
    return {
      hasAttraction: !recSnap.empty,
      hasImage: !imgSnap.empty
    };
  }

  /**
   * 交易後競態補償恢復（將剛剛設為 isDisabled: true 的帳號立即還原為 false）
   */
  async _compensateRestoreParticipant(targetUid, adminUid) {
    const { fsMod } = this._sdk;
    await fsMod.runTransaction(this._db, async (tx) => {
      const userRef = fsMod.doc(this._db, 'users', targetUid);
      const userSnap = await tx.get(userRef);
      if (!userSnap.exists() || userSnap.data()?.isDisabled !== true) return;
      tx.update(userRef, {
        isDisabled: false,
        restoredAt: fsMod.serverTimestamp(),
        restoredByUid: adminUid,
        updatedAt: fsMod.serverTimestamp()
      });
    });
  }

  /**
   * 管理者軟刪除（移除）零票匿名參與者（V3.0.3 選項 A 雙重安全補強）
   * - 伺服器端強制保護：votes/{uid} 零票、!exists(admins/uid)、authProvider=='anonymous'、hasContribution!=true。
   * - 針對舊版 V3.0.2 未重整瀏覽器／部署前既有推薦者：於交易前與交易後皆以 getDocsFromServer 強制查核伺服器資料；
   *   若交易後偵測到同時新增推薦或圖片，立即執行補償恢復並回報移除未完成；若查詢或補償恢復失敗，絕不回報成功。
   */
  async adminRemoveParticipant(targetUid) {
    const admin = this._requireAdmin();
    if (!targetUid) throw new Error('請指定要移除的參與者 UID。');
    if (targetUid === admin.uid) throw new Error('禁止移除目前正在操作中的管理者帳號。');

    const { fsMod } = this._sdk;
    const localTarget = this._adminUsers.find((u) => u.uid === targetUid);
    if (localTarget?.role === 'admin') {
      throw new Error('正式管理者帳號受保護，禁止移除。');
    }
    if (localTarget?.authType === 'google') {
      throw new Error('Google 登入帳號受保護，禁止直接移除。');
    }
    if (localTarget?.hasContribution) {
      throw new Error('此參與者已具備推薦景點或圖片上傳貢獻標記，受伺服器端保護禁止移除。');
    }

    // 1. 交易前伺服器即時查詢（嚴禁使用本機快取）
    try {
      const preCheck = await this._queryParticipantContributionsFromServer(targetUid);
      if (preCheck.hasAttraction) {
        throw new Error('此參與者曾推薦景點，為保護景點關聯資料禁止直接移除。');
      }
      if (preCheck.hasImage) {
        throw new Error('此參與者曾上傳圖片，為保護圖片關聯資料禁止直接移除。');
      }
    } catch (err) {
      if (err?.message?.includes('禁止直接移除')) throw err;
      throw new Error(translateFirebaseError(err, '交易前查詢伺服器貢獻關聯失敗，已中止移除。'));
    }

    // 2. 以 Firestore Transaction 原子性檢查 users/{uid}（含 hasContribution）與 votes/{uid}
    let txResult;
    try {
      txResult = await fsMod.runTransaction(this._db, async (tx) => {
        const userRef = fsMod.doc(this._db, 'users', targetUid);
        const voteRef = fsMod.doc(this._db, 'votes', targetUid);
        const [userSnap, voteSnap] = await Promise.all([tx.get(userRef), tx.get(voteRef)]);

        if (!userSnap.exists()) throw new Error('找不到目標參與者資料。');
        const uData = userSnap.data();
        if (uData.isDisabled === true) throw new Error('此參與者已經處於已移除狀態。');
        if (uData.authProvider !== 'anonymous') {
          throw new Error('僅允許移除匿名登入之零票參與者，Google 帳號禁止移除。');
        }
        if (uData.hasContribution === true) {
          throw new Error('此參與者已具備推薦景點或圖片上傳貢獻標記，受伺服器端保護禁止移除。');
        }

        const selectedIds = voteSnap.exists() && Array.isArray(voteSnap.data()?.selectedIds)
          ? voteSnap.data().selectedIds
          : [];
        if (selectedIds.length > 0) {
          throw new Error(`此參與者已有 ${selectedIds.length} 筆投票紀錄，禁止移除。`);
        }

        tx.update(userRef, {
          isDisabled: true,
          removedAt: fsMod.serverTimestamp(),
          removedByUid: admin.uid,
          updatedAt: fsMod.serverTimestamp()
        });

        return {
          uid: targetUid,
          displayName: uData.displayName || '未命名參與者',
          isDisabled: true
        };
      });
    } catch (err) {
      if (err?.message && !err?.code) throw err;
      throw new Error(translateFirebaseError(err, '移除參與者失敗（可能為受保護帳號或該參與者剛剛已完成投票／推薦）。'));
    }

    // 3. 交易後伺服器即時複查（兜底未重整 V3.0.2 舊瀏覽器競態）與自動補償恢復
    const shortUid = String(targetUid).slice(0, 8);
    let postCheck;
    try {
      postCheck = await this._queryParticipantContributionsFromServer(targetUid);
    } catch (queryErr) {
      try {
        await this._compensateRestoreParticipant(targetUid, admin.uid);
        throw new Error(`⚠️ 交易後伺服器複查失敗（${queryErr?.message || '網路異常'}），已自動補償恢復「${txResult.displayName}」（#${shortUid}）身分，本次移除未完成，請確認網路後重新檢查。`);
      } catch (compErr) {
        if (compErr?.message?.includes('已自動補償恢復')) throw compErr;
        throw new Error(`🚨 異常警告：交易後複查與自動補償恢復皆失敗（${compErr?.message || '連線異常'}）！請勿視為移除成功，請立即重新整理並至「參與者管理 → 已移除」檢查「${txResult.displayName}」（#${shortUid}）並視需要手動點擊「恢復」。`);
      }
    }

    if (postCheck.hasAttraction || postCheck.hasImage) {
      const kind = postCheck.hasAttraction && postCheck.hasImage
        ? '推薦景點與上傳圖片'
        : postCheck.hasAttraction ? '推薦景點' : '上傳圖片';
      try {
        await this._compensateRestoreParticipant(targetUid, admin.uid);
      } catch (compErr) {
        throw new Error(`🚨 異常警告：偵測到「${txResult.displayName}」（#${shortUid}）於移除同時新增了${kind}，但自動補償恢復失敗（${compErr?.message || '網路或權限異常'}）！請勿視為移除成功，請立即重新整理並前往「參與者管理 → 已移除」手動點擊「恢復」。`);
      }
      throw new Error(`偵測到「${txResult.displayName}」（#${shortUid}）於移除同時新增了${kind}，已自動補償恢復其身分，本次移除未完成。`);
    }

    return txResult;
  }

  /**
   * 管理者恢復已軟刪除之參與者（V3.0.3）
   */
  async adminRestoreParticipant(targetUid) {
    const admin = this._requireAdmin();
    if (!targetUid) throw new Error('請指定要恢復的參與者 UID。');
    const { fsMod } = this._sdk;

    try {
      const result = await fsMod.runTransaction(this._db, async (tx) => {
        const userRef = fsMod.doc(this._db, 'users', targetUid);
        const userSnap = await tx.get(userRef);
        if (!userSnap.exists()) throw new Error('找不到目標參與者資料。');
        const uData = userSnap.data();
        if (uData.isDisabled !== true) throw new Error('此參與者目前為正常狀態，無須恢復。');

        tx.update(userRef, {
          isDisabled: false,
          restoredAt: fsMod.serverTimestamp(),
          restoredByUid: admin.uid,
          updatedAt: fsMod.serverTimestamp()
        });

        return {
          uid: targetUid,
          displayName: uData.displayName || '未命名參與者',
          isDisabled: false
        };
      });
      return result;
    } catch (err) {
      if (err?.message && !err?.code) throw err;
      throw new Error(translateFirebaseError(err, '恢復參與者失敗，請稍後再試。'));
    }
  }

  async adminToggleUserDisabled(targetUid) {
    const target = this._adminUsers.find((u) => u.uid === targetUid);
    if (!target) throw new Error('找不到目標參與者。');
    return target.isDisabled
      ? this.adminRestoreParticipant(targetUid)
      : this.adminRemoveParticipant(targetUid);
  }

  async adminUpdateVotingSettings({ deadlineIso, manualClosed, gasEndpoint }) {
    this._requireAdmin();
    const { fsMod } = this._sdk;
    const nextDeadline = deadlineIso !== undefined ? new Date(deadlineIso) : new Date(this._settings.deadlineIso);
    if (Number.isNaN(nextDeadline.getTime())) throw new Error('截止時間格式不正確。');
    const nextClosed = manualClosed !== undefined ? Boolean(manualClosed) : this._settings.manualClosed;
    const nextGas = gasEndpoint !== undefined ? String(gasEndpoint || '') : (this._settings.gasEndpoint || '');

    try {
      await fsMod.setDoc(fsMod.doc(this._db, 'settings', 'general'), {
        deadlineAt: fsMod.Timestamp.fromDate(nextDeadline),
        manualClosed: nextClosed,
        maxVotes: this._settings.maxVotes || CONFIG.MAX_VOTES,
        gasEndpoint: nextGas,
        initializedAt: this._settings.initializedAt
          ? fsMod.Timestamp.fromDate(new Date(this._settings.initializedAt))
          : fsMod.serverTimestamp(),
        updatedAt: fsMod.serverTimestamp()
      });
      return { ...this._settings, deadlineIso: nextDeadline.toISOString(), manualClosed: nextClosed, gasEndpoint: nextGas };
    } catch (err) {
      throw new Error(translateFirebaseError(err, '更新投票設定失敗。'));
    }
  }

  async adminQuickAdjustDeadline(deltaHours) {
    this._requireAdmin();
    const curMs = new Date(this._settings.deadlineIso).getTime() || Date.now();
    const baseMs = deltaHours < 0 ? curMs : Math.max(Date.now(), curMs);
    const nextIso = new Date(baseMs + deltaHours * 3600 * 1000).toISOString();
    return this.adminUpdateVotingSettings({
      deadlineIso: nextIso,
      manualClosed: deltaHours > 0 ? false : this._settings.manualClosed
    });
  }

  async adminCreateAttraction(payload) {
    this._requireAdmin();
    return this.recommendAttraction(payload);
  }

  async adminUpdateAttraction(id, payload) {
    this._requireAdmin();
    const attr = this._attractions.find((a) => a.id === id);
    if (!attr) throw new Error('找不到要編輯的景點。');
    const { fsMod } = this._sdk;

    const safeOfficial = sanitizeUrl(payload?.officialUrl ?? attr.officialUrl);
    const safeMaps = sanitizeUrl(payload?.googleMapsUrl ?? attr.googleMapsUrl);
    const safeBlog = sanitizeUrl(payload?.blogUrl ?? attr.blogUrl);
    if (safeOfficial === null || safeMaps === null || safeBlog === null) {
      throw new Error('連結格式不正確，僅允許 http:// 或 https:// 開頭的網址。');
    }

    const patch = {
      name: sanitizeText(payload?.name ?? attr.name, 80),
      county: CONFIG.COUNTIES.includes(payload?.county) ? payload.county : attr.county,
      district: sanitizeText(payload?.district ?? attr.district, 30) || CONFIG.UNVERIFIED_LABEL,
      address: sanitizeText(payload?.address ?? attr.address, 180) || CONFIG.UNVERIFIED_LABEL,
      category: CONFIG.CATEGORIES.includes(payload?.category) ? payload.category : attr.category,
      indoorOutdoor: CONFIG.INDOOR_OUTDOOR_OPTIONS.includes(payload?.indoorOutdoor) ? payload.indoorOutdoor : attr.indoorOutdoor,
      highlights: sanitizeText(payload?.highlights ?? attr.highlights, 450) || CONFIG.UNVERIFIED_LABEL,
      mainFacilities: sanitizeText(payload?.mainFacilities ?? attr.mainFacilities, 250) || CONFIG.UNVERIFIED_LABEL,
      suitability2to5: payload?.suitability2to5 || attr.suitability2to5,
      suitability6to8: payload?.suitability6to8 || attr.suitability6to8,
      suitability9to12: payload?.suitability9to12 || attr.suitability9to12,
      strollerFriendly: payload?.strollerFriendly || attr.strollerFriendly,
      drivingConvenience: payload?.drivingConvenience || attr.drivingConvenience,
      parkingConvenience: payload?.parkingConvenience || attr.parkingConvenience,
      diningConvenience: payload?.diningConvenience || attr.diningConvenience,
      rainyDayFriendly: payload?.rainyDayFriendly || attr.rainyDayFriendly,
      suggestedDuration: sanitizeText(payload?.suggestedDuration ?? attr.suggestedDuration, 60) || CONFIG.UNVERIFIED_LABEL,
      ticketPrice: sanitizeText(payload?.ticketPrice ?? attr.ticketPrice, 120) || CONFIG.UNVERIFIED_LABEL,
      openingHours: sanitizeText(payload?.openingHours ?? attr.openingHours, 120) || CONFIG.UNVERIFIED_LABEL,
      parkingInfo: sanitizeText(payload?.parkingInfo ?? attr.parkingInfo, 150) || CONFIG.UNVERIFIED_LABEL,
      inParkDining: sanitizeText(payload?.inParkDining ?? attr.inParkDining, 150) || CONFIG.UNVERIFIED_LABEL,
      nearbyDining: sanitizeText(payload?.nearbyDining ?? attr.nearbyDining, 150) || CONFIG.UNVERIFIED_LABEL,
      officialUrl: safeOfficial,
      googleMapsUrl: safeMaps,
      blogUrl: safeBlog,
      photoAttribution: sanitizeText(payload?.photoAttribution ?? attr.photoAttribution, 220),
      verifiedDate: sanitizeText(payload?.verifiedDate ?? attr.verifiedDate, 30),
      recommendReason: sanitizeText(payload?.recommendReason ?? attr.recommendReason, 400),
      extraNotes: sanitizeText(payload?.extraNotes ?? attr.extraNotes, 600),
      updatedAt: fsMod.serverTimestamp()
    };

    try {
      await fsMod.updateDoc(fsMod.doc(this._db, 'attractions', id), patch);
      return { ...attr, ...patch };
    } catch (err) {
      throw new Error(translateFirebaseError(err, '更新景點資料失敗。'));
    }
  }

  async adminToggleAttractionDisabled(id) {
    this._requireAdmin();
    const attr = this._attractions.find((a) => a.id === id);
    if (!attr) throw new Error('找不到指定景點。');
    if (attr.status === 'deleted') throw new Error('此景點已軟刪除，請至「已刪除景點」管理區進行恢復。');
    const nextStatus = attr.status === 'active' ? 'disabled' : 'active';
    const { fsMod } = this._sdk;
    try {
      await fsMod.updateDoc(fsMod.doc(this._db, 'attractions', id), {
        status: nextStatus,
        updatedAt: fsMod.serverTimestamp()
      });
      return { ...attr, status: nextStatus };
    } catch (err) {
      throw new Error(translateFirebaseError(err, '切換景點啟用狀態失敗。'));
    }
  }

  async adminDeleteAttraction(id) {
    this._requireAdmin();
    return this.softDeleteRecommendedAttraction(id);
  }

  async adminRestoreDeletedAttraction(id) {
    const admin = this._requireAdmin();
    const attr = this._attractions.find((a) => a.id === id);
    if (!attr) throw new Error('找不到指定的已刪除景點。');
    if (attr.isInitial) throw new Error('初始候選景點不適用刪除恢復流程。');
    if (attr.status !== 'deleted') throw new Error('此景點目前並非已刪除狀態。');

    const { fsMod } = this._sdk;
    try {
      await fsMod.updateDoc(fsMod.doc(this._db, 'attractions', id), {
        status: 'active',
        voteCount: 0,
        voteEpoch: (Number(attr.voteEpoch) || 1) + 1,
        restoredAt: fsMod.serverTimestamp(),
        restoredByUid: admin.uid,
        updatedAt: fsMod.serverTimestamp()
      });
      return { ...attr, status: 'active', voteCount: 0 };
    } catch (err) {
      throw new Error(translateFirebaseError(err, '恢復已刪除景點失敗。'));
    }
  }

  async adminToggleFinalSelected(id) {
    this._requireAdmin();
    const attr = this._attractions.find((a) => a.id === id);
    if (!attr) throw new Error('找不到指定景點。');
    if (attr.status !== 'active') throw new Error('已停用或已刪除的景點無法設為最終入選。');
    const nextVal = !attr.isFinalSelected;
    const { fsMod } = this._sdk;
    try {
      await fsMod.updateDoc(fsMod.doc(this._db, 'attractions', id), {
        isFinalSelected: nextVal,
        updatedAt: fsMod.serverTimestamp()
      });
      return { ...attr, isFinalSelected: nextVal };
    } catch (err) {
      throw new Error(translateFirebaseError(err, '更新最終入選狀態失敗。'));
    }
  }
}
