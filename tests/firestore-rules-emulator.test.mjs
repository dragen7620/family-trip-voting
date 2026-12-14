/**
 * V3.0 Firebase Cloud Edition — Cloud Firestore Security Rules Emulator 自動化安全測試
 *
 * 執行方式（需先安裝 Java JDK 21+ 與 devDependencies）：
 *   npm run test:rules
 *   或：firebase emulators:exec --only firestore "node tests/firestore-rules-emulator.test.mjs"
 *
 * 涵蓋所有 V3.0-A 必要安全驗證案例（24 項伺服器端規則與資料一致性測試）：
 * - 未登入讀寫全面拒絕
 * - 匿名建立使用者檔、改暱稱、禁止修改 isDisabled 或讀取他人個資
 * - 管理者與非管理者權限區隔、禁止任何前端寫入 admins 自我提權
 * - 原子性投票 +1 / 取消 -1 / 7 票上限 / 禁止重複投票 / 多人同時投票同一景點
 * - 禁止單獨竄改景點票數、禁止單獨竄改投票紀錄、禁止批次寫入同時改多景點票數
 * - 禁止刪除 votes/{uid} 繞過上限、禁止負數票數、禁止投給已撤回／停用／不存在景點
 * - 截止時間（request.time）與手動關閉強制驗證
 * - 個人選票隱私隔離（一般使用者無法讀他人選票，管理者可讀全部）
 * - 推薦景點規則、編輯與軟刪除權限、13 初始景點不可刪除保護
 * - 撤回景點後 cleanup_withdrawn 與管理者恢復（voteEpoch + 1）不復活舊選票
 * - 獨立圖片集合 attraction_images（大小上限、禁止 SVG、使用權必勾、最多 2 張 slot0/slot1、防覆寫他人圖片、防於主文件偷塞 Base64）
 * - 新景點通知已讀狀態更新
 */

import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails
} from '@firebase/rules-unit-testing';
import {
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  deleteField,
  collection,
  writeBatch,
  runTransaction,
  serverTimestamp,
  Timestamp
} from 'firebase/firestore';

const PROJECT_ID = 'demo-family-trip-voting-security';
const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');

const TINY_JPEG_DATA_URL =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';

function buildAttractionDoc(overrides = {}) {
  const id = overrides.id || 'init-tc-01';
  return {
    id,
    name: overrides.name || '麗寶樂園',
    county: overrides.county || '台中市',
    district: '后里區',
    address: '台中市后里區福容路8號',
    category: '主題樂園',
    indoorOutdoor: '室內外皆有',
    photos: [
      {
        url: './assets/images/init-tc-01/01.jpg',
        caption: '測試照片',
        imageType: 'real',
        isPlaceholder: false,
        source: 'Wikimedia Commons'
      }
    ],
    shortFeature: '大型雙園區親子主題樂園',
    familyHighlight: '探索世界適合各年齡層',
    highlights: '大型雙園區親子主題樂園',
    mainFacilities: '摩天輪、兒童遊樂設施',
    suitability2to5: '適合',
    suitability6to8: '非常適合',
    suitability9to12: '非常適合',
    drivingConvenience: '非常便利',
    parkingConvenience: '非常便利',
    diningConvenience: '非常便利',
    strollerFriendly: '非常適合',
    rainyDayFriendly: '部分適合（含室內區）',
    suggestedDuration: '半天至一天',
    ticketPrice: '待查證',
    openingHours: '待查證',
    parkingInfo: '待查證',
    inParkDining: '待查證',
    nearbyDining: '待查證',
    officialUrl: 'https://www.lihpaoresort.com/',
    googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=麗寶樂園',
    blogUrl: '',
    photoAttribution: 'Wikimedia Commons',
    verifiedDate: '2026-12-11',
    sourceUrls: [],
    dataAttribution: '',
    recommendReason: '',
    extraNotes: '',
    recommendedByUid: overrides.recommendedByUid || 'system-initial',
    recommendedByName: overrides.recommendedByName || '系統初始清單',
    recommendedAt: overrides.recommendedAt || serverTimestamp(),
    updatedAt: overrides.updatedAt || serverTimestamp(),
    isInitial: overrides.isInitial !== undefined ? overrides.isInitial : true,
    status: overrides.status || 'active',
    isFinalSelected: false,
    voteCount: overrides.voteCount !== undefined ? overrides.voteCount : 0,
    voteEpoch: overrides.voteEpoch !== undefined ? overrides.voteEpoch : 1,
    deletedAt: null,
    deletedByUid: null,
    deletedByName: null,
    deletedVoteCount: 0,
    restoredAt: null,
    restoredByUid: null,
    ...overrides
  };
}

function buildUserDoc(uid, displayName, authProvider = 'anonymous') {
  return {
    uid,
    displayName,
    authProvider,
    isDisabled: false,
    isSelectionConfirmed: false,
    selectionConfirmedAt: null,
    lastViewedNewAt: serverTimestamp(),
    readAttractionNoticeIds: [],
    dismissedWithdrawalIds: [],
    createdAt: serverTimestamp(),
    lastSeenAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
}

async function seedBaseWorld(testEnv) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const futureDeadline = Timestamp.fromDate(new Date(Date.now() + 7 * 86400 * 1000));
    await setDoc(doc(db, 'admins', 'admin-uid-1'), {
      enabled: true,
      label: '專案擁有者',
      grantedAt: serverTimestamp()
    });
    await setDoc(doc(db, 'settings', 'general'), {
      deadlineAt: futureDeadline,
      manualClosed: false,
      maxVotes: 7,
      gasEndpoint: '',
      initializedAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    // 建立 8 個初始景點（供測試 7 票上限與第 8 票阻擋）
    for (let i = 1; i <= 8; i++) {
      const id = `init-tc-0${i}`;
      await setDoc(doc(db, 'attractions', id), buildAttractionDoc({
        id,
        name: `初始景點 ${i}`,
        recommendedAt: Timestamp.now(),
        updatedAt: Timestamp.now()
      }));
    }
    await setDoc(doc(db, 'users', 'admin-uid-1'), {
      ...buildUserDoc('admin-uid-1', '林主辦', 'google'),
      lastViewedNewAt: Timestamp.now(),
      createdAt: Timestamp.now(),
      lastSeenAt: Timestamp.now(),
      updatedAt: Timestamp.now()
    });
  });
}

async function atomicVote(db, uid, attractionId, action) {
  await runTransaction(db, async (tx) => {
    const attrRef = doc(db, 'attractions', attractionId);
    const voteRef = doc(db, 'votes', uid);
    const [aSnap, vSnap] = await Promise.all([tx.get(attrRef), tx.get(voteRef)]);
    const aData = aSnap.data();
    const exists = vSnap.exists();
    const vData = exists ? vSnap.data() : { selectedIds: [], selectedEpochs: {}, mutationNonce: 0 };

    const nextIds = action === 'add'
      ? [...vData.selectedIds, attractionId]
      : vData.selectedIds.filter((x) => x !== attractionId);
    const nextEpochs = { ...vData.selectedEpochs };
    if (action === 'add') nextEpochs[attractionId] = aData.voteEpoch;
    else delete nextEpochs[attractionId];

    const votePayload = {
      uid,
      selectedIds: nextIds,
      selectedEpochs: nextEpochs,
      lastMutatedAttractionId: attractionId,
      lastMutationType: action,
      mutationNonce: (vData.mutationNonce || 0) + 1,
      updatedAt: serverTimestamp()
    };

    if (exists) tx.update(voteRef, votePayload);
    else tx.set(voteRef, votePayload);

    tx.update(attrRef, {
      voteCount: action === 'add' ? aData.voteCount + 1 : aData.voteCount - 1,
      updatedAt: serverTimestamp()
    });
  });
}

const results = [];
async function runRuleTest(no, title, fn) {
  try {
    await fn();
    results.push({ no, title, pass: true });
    console.log(`✅ [Rules ${String(no).padStart(2, '0')}] ${title}`);
  } catch (err) {
    results.push({ no, title, pass: false, error: err?.message || String(err) });
    console.error(`❌ [Rules ${String(no).padStart(2, '0')}] ${title}\n   原因：${err?.message || err}`);
  }
}

const testEnv = await initializeTestEnvironment({
  projectId: PROJECT_ID,
  firestore: {
    rules: fs.readFileSync(RULES_PATH, 'utf8'),
    host: '127.0.0.1',
    port: 8080
  }
});

try {
  await testEnv.clearFirestore();
  await seedBaseWorld(testEnv);

  const guestDb = testEnv.unauthenticatedContext().firestore();
  const userADb = testEnv.authenticatedContext('anon-a', { firebase: { sign_in_provider: 'anonymous' } }).firestore();
  const userBDb = testEnv.authenticatedContext('anon-b', { firebase: { sign_in_provider: 'anonymous' } }).firestore();
  const unauthorizedGoogleDb = testEnv.authenticatedContext('google-stranger', {
    email: 'stranger@example.com',
    firebase: { sign_in_provider: 'google.com' }
  }).firestore();
  const adminDb = testEnv.authenticatedContext('admin-uid-1', {
    email: 'owner@example.com',
    firebase: { sign_in_provider: 'google.com' }
  }).firestore();

  await runRuleTest(1, '未登入訪客禁止讀取或寫入任何集合（預設拒絕）', async () => {
    await assertFails(getDoc(doc(guestDb, 'settings', 'general')));
    await assertFails(getDocs(collection(guestDb, 'attractions')));
    await assertFails(getDoc(doc(guestDb, 'admins', 'admin-uid-1')));
    await assertFails(setDoc(doc(guestDb, 'users', 'guest-1'), buildUserDoc('guest-1', '訪客')));
  });

  await runRuleTest(2, '匿名使用者可建立自己的 users/{uid} 與修改暱稱，禁止修改 isDisabled 或讀他人資料', async () => {
    await assertSucceeds(setDoc(doc(userADb, 'users', 'anon-a'), buildUserDoc('anon-a', '小美媽咪')));
    await assertSucceeds(setDoc(doc(userBDb, 'users', 'anon-b'), buildUserDoc('anon-b', '大明爸爸')));
    await assertSucceeds(updateDoc(doc(userADb, 'users', 'anon-a'), {
      displayName: '小美媽咪改名',
      updatedAt: serverTimestamp()
    }));
    await assertFails(updateDoc(doc(userADb, 'users', 'anon-a'), {
      isDisabled: true,
      updatedAt: serverTimestamp()
    }));
    await assertFails(getDoc(doc(userADb, 'users', 'anon-b')));
    await assertFails(getDocs(collection(userADb, 'users')));
  });

  await runRuleTest(3, '管理權限防護：禁止任何前端寫入 admins 集合；非授權 Google 帳號禁止進入管理資料', async () => {
    await assertFails(setDoc(doc(userADb, 'admins', 'anon-a'), { enabled: true }));
    await assertFails(setDoc(doc(unauthorizedGoogleDb, 'admins', 'google-stranger'), { enabled: true }));
    await assertFails(setDoc(doc(adminDb, 'admins', 'another-uid'), { enabled: true }));
    await assertFails(getDocs(collection(unauthorizedGoogleDb, 'votes')));
    await assertFails(updateDoc(doc(unauthorizedGoogleDb, 'settings', 'general'), {
      manualClosed: true,
      updatedAt: serverTimestamp()
    }));
    await assertSucceeds(getDocs(collection(adminDb, 'users')));
  });

  await runRuleTest(4, '原子性投票 +1 與取消 -1 成功，且票數與投票紀錄完全一致', async () => {
    await assertSucceeds(atomicVote(userADb, 'anon-a', 'init-tc-01', 'add'));
    const a1 = await getDoc(doc(userADb, 'attractions', 'init-tc-01'));
    assert.equal(a1.data().voteCount, 1);

    await assertSucceeds(atomicVote(userADb, 'anon-a', 'init-tc-01', 'remove'));
    const a2 = await getDoc(doc(userADb, 'attractions', 'init-tc-01'));
    assert.equal(a2.data().voteCount, 0);
  });

  await runRuleTest(5, '多人同時投票同一景點（A 與 B 同投 init-tc-01），總票數正確累計為 2', async () => {
    await assertSucceeds(atomicVote(userADb, 'anon-a', 'init-tc-01', 'add'));
    await assertSucceeds(atomicVote(userBDb, 'anon-b', 'init-tc-01', 'add'));
    const snap = await getDoc(doc(userADb, 'attractions', 'init-tc-01'));
    assert.equal(snap.data().voteCount, 2);
  });

  await runRuleTest(6, '禁止重複投票同一景點，且第 8 票被 7 票上限規則嚴格拒絕', async () => {
    // 嘗試重複投 init-tc-01
    await assertFails(atomicVote(userADb, 'anon-a', 'init-tc-01', 'add'));
    // 投滿第 2～7 票
    for (let i = 2; i <= 7; i++) {
      await assertSucceeds(atomicVote(userADb, 'anon-a', `init-tc-0${i}`, 'add'));
    }
    // 嘗試投第 8 票 -> 必須被 Rules 拒絕
    await assertFails(atomicVote(userADb, 'anon-a', 'init-tc-08', 'add'));
  });

  await runRuleTest(7, '禁止單獨竄改景點票數、禁止單獨修改投票紀錄、禁止產生負數票數', async () => {
    // 單獨竄改景點票數
    await assertFails(updateDoc(doc(userBDb, 'attractions', 'init-tc-02'), {
      voteCount: 99,
      updatedAt: serverTimestamp()
    }));
    // 單獨寫入投票紀錄不更新票數
    await assertFails(updateDoc(doc(userBDb, 'votes', 'anon-b'), {
      uid: 'anon-b',
      selectedIds: ['init-tc-01', 'init-tc-02'],
      selectedEpochs: { 'init-tc-01': 1, 'init-tc-02': 1 },
      lastMutatedAttractionId: 'init-tc-02',
      lastMutationType: 'add',
      mutationNonce: 2,
      updatedAt: serverTimestamp()
    }));
    // 嘗試把 0 票景點減為 -1
    await assertFails(updateDoc(doc(userBDb, 'attractions', 'init-tc-08'), {
      voteCount: -1,
      updatedAt: serverTimestamp()
    }));
  });

  await runRuleTest(8, '禁止惡意批次寫入（同一 Batch 同時增加兩個景點票數繞過驗證）', async () => {
    const batch = writeBatch(userBDb);
    batch.update(doc(userBDb, 'votes', 'anon-b'), {
      uid: 'anon-b',
      selectedIds: ['init-tc-01', 'init-tc-02'],
      selectedEpochs: { 'init-tc-01': 1, 'init-tc-02': 1 },
      lastMutatedAttractionId: 'init-tc-02',
      lastMutationType: 'add',
      mutationNonce: 2,
      updatedAt: serverTimestamp()
    });
    batch.update(doc(userBDb, 'attractions', 'init-tc-02'), { voteCount: 2, updatedAt: serverTimestamp() });
    batch.update(doc(userBDb, 'attractions', 'init-tc-08'), { voteCount: 1, updatedAt: serverTimestamp() });
    await assertFails(batch.commit());
  });

  await runRuleTest(9, '禁止刪除 votes/{uid} 文件以繞過 7 票上限，且一般使用者無法讀取他人選票', async () => {
    await assertFails(deleteDoc(doc(userADb, 'votes', 'anon-a')));
    await assertFails(getDoc(doc(userBDb, 'votes', 'anon-a')));
    await assertFails(getDocs(collection(userBDb, 'votes')));
    await assertSucceeds(getDoc(doc(adminDb, 'votes', 'anon-a')));
    await assertSucceeds(getDocs(collection(adminDb, 'votes')));
  });

  await runRuleTest(10, '推薦景點規則：本人可自由建立（票數 0）、編輯與軟刪除；禁止竄改他人推薦與初始景點', async () => {
    const recId = 'rec-user-a-01';
    // 一般使用者建立推薦景點（voteCount=0）成功
    await assertSucceeds(setDoc(doc(userADb, 'attractions', recId), buildAttractionDoc({
      id: recId,
      name: '高美濕地',
      isInitial: false,
      recommendedByUid: 'anon-a',
      recommendedByName: '小美媽咪改名',
      voteCount: 0
    })));
    // 禁止灌水建立票數 > 0 之推薦景點
    await assertFails(setDoc(doc(userADb, 'attractions', 'rec-fake-votes'), buildAttractionDoc({
      id: 'rec-fake-votes',
      name: '灌票景點',
      isInitial: false,
      recommendedByUid: 'anon-a',
      recommendedByName: '小美媽咪改名',
      voteCount: 5
    })));
    // 本人編輯內容成功
    await assertSucceeds(updateDoc(doc(userADb, 'attractions', recId), {
      highlights: '木棧道看夕陽抓螃蟹',
      updatedAt: serverTimestamp()
    }));
    // 本人不得竄改 isFinalSelected 或 recommendedByUid
    await assertFails(updateDoc(doc(userADb, 'attractions', recId), {
      isFinalSelected: true,
      updatedAt: serverTimestamp()
    }));
    // 他人（B）不得編輯 A 推薦的景點
    await assertFails(updateDoc(doc(userBDb, 'attractions', recId), {
      highlights: 'B 竄改',
      updatedAt: serverTimestamp()
    }));
    // 一般使用者不得修改初始景點；管理者亦不得將初始景點設為 deleted
    await assertFails(updateDoc(doc(userADb, 'attractions', 'init-tc-01'), {
      highlights: '偷改初始景點',
      updatedAt: serverTimestamp()
    }));
    await assertFails(updateDoc(doc(adminDb, 'attractions', 'init-tc-01'), {
      status: 'deleted',
      voteCount: 0,
      deletedVoteCount: 2,
      deletedAt: serverTimestamp(),
      deletedByUid: 'admin-uid-1',
      deletedByName: '林主辦',
      updatedAt: serverTimestamp()
    }));
  });

  await runRuleTest(11, '景點撤回（軟刪除）、cleanup_withdrawn 歸還額度與管理者恢復（voteEpoch + 1）不復活舊票', async () => {
    const recId = 'rec-user-a-01';
    // B 投給 A 推薦的景點
    await assertSucceeds(atomicVote(userBDb, 'anon-b', recId, 'add'));
    // A 軟刪除自己推薦的景點（status -> deleted, voteCount -> 0, deletedVoteCount -> 1）
    await assertSucceeds(updateDoc(doc(userADb, 'attractions', recId), {
      status: 'deleted',
      voteCount: 0,
      deletedVoteCount: 1,
      deletedAt: serverTimestamp(),
      deletedByUid: 'anon-a',
      deletedByName: '小美媽咪改名',
      updatedAt: serverTimestamp()
    }));
    // 已撤回景點禁止被投票
    await assertFails(atomicVote(userADb, 'anon-a', recId, 'add'));
    // 管理者恢復景點（必須 voteCount=0 且 voteEpoch + 1）
    await assertSucceeds(updateDoc(doc(adminDb, 'attractions', recId), {
      status: 'active',
      voteCount: 0,
      voteEpoch: 2,
      restoredAt: serverTimestamp(),
      restoredByUid: 'admin-uid-1',
      updatedAt: serverTimestamp()
    }));
    // B 原本持有 epoch 1 的過期選票，可安全以 cleanup_withdrawn 清理歸還額度（不減新票數）
    await assertSucceeds(updateDoc(doc(userBDb, 'votes', 'anon-b'), {
      uid: 'anon-b',
      selectedIds: ['init-tc-01'],
      selectedEpochs: { 'init-tc-01': 1 },
      lastMutatedAttractionId: recId,
      lastMutationType: 'cleanup_withdrawn',
      mutationNonce: 3,
      updatedAt: serverTimestamp()
    }));
    const restoredAttr = await getDoc(doc(userBDb, 'attractions', recId));
    assert.equal(restoredAttr.data().voteCount, 0, '恢復後票數維持 0，不復活舊票');
  });

  await runRuleTest(12, '獨立圖片集合 attraction_images：驗證擁有者、最多 2 張（slot0/slot1）、大小上限、禁 SVG 與主文件防塞 Base64', async () => {
    const recId = 'rec-user-a-01';
    // slot0 合法壓縮 JPEG 上傳成功
    await assertSucceeds(setDoc(doc(userADb, 'attraction_images', `${recId}__slot0`), {
      imageId: `${recId}__slot0`,
      attractionId: recId,
      slotIndex: 0,
      ownerUid: 'anon-a',
      imageType: 'real',
      dataUrl: TINY_JPEG_DATA_URL,
      width: 800,
      height: 500,
      compressedBytes: 42000,
      rightsConfirmed: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    }));
    // 禁止第 3 張（slot2）
    await assertFails(setDoc(doc(userADb, 'attraction_images', `${recId}__slot2`), {
      imageId: `${recId}__slot2`,
      attractionId: recId,
      slotIndex: 2,
      ownerUid: 'anon-a',
      imageType: 'real',
      dataUrl: TINY_JPEG_DATA_URL,
      width: 800,
      height: 500,
      compressedBytes: 42000,
      rightsConfirmed: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    }));
    // 禁止 SVG 格式
    await assertFails(setDoc(doc(userADb, 'attraction_images', `${recId}__slot1`), {
      imageId: `${recId}__slot1`,
      attractionId: recId,
      slotIndex: 1,
      ownerUid: 'anon-a',
      imageType: 'real',
      dataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      width: 800,
      height: 500,
      compressedBytes: 100,
      rightsConfirmed: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    }));
    // 禁止超大 Base64（> 210,000 字元）
    const hugeDataUrl = 'data:image/jpeg;base64,' + 'A'.repeat(220000);
    await assertFails(setDoc(doc(userADb, 'attraction_images', `${recId}__slot1`), {
      imageId: `${recId}__slot1`,
      attractionId: recId,
      slotIndex: 1,
      ownerUid: 'anon-a',
      imageType: 'real',
      dataUrl: hugeDataUrl,
      width: 800,
      height: 500,
      compressedBytes: 150000,
      rightsConfirmed: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    }));
    // 禁止 B 覆寫或刪除 A 的圖片
    await assertFails(deleteDoc(doc(userBDb, 'attraction_images', `${recId}__slot0`)));
    // 禁止於 attractions.photos 偷塞上傳 JPEG Base64
    await assertFails(updateDoc(doc(userADb, 'attractions', recId), {
      photos: [{ url: TINY_JPEG_DATA_URL, imageType: 'real', caption: '偷塞' }],
      updatedAt: serverTimestamp()
    }));
  });

  await runRuleTest(13, '截止時間與提前關閉強制驗證（伺服器 request.time，不可透過裝置時間繞過）', async () => {
    // 管理者設為手動關閉
    await assertSucceeds(updateDoc(doc(adminDb, 'settings', 'general'), {
      manualClosed: true,
      updatedAt: serverTimestamp()
    }));
    await assertFails(atomicVote(userBDb, 'anon-b', 'init-tc-02', 'add'));

    // 管理者重新開放但把截止時間設為過去 1 分鐘（伺服器時間已過期）
    await assertSucceeds(updateDoc(doc(adminDb, 'settings', 'general'), {
      manualClosed: false,
      deadlineAt: Timestamp.fromDate(new Date(Date.now() - 60 * 1000)),
      updatedAt: serverTimestamp()
    }));
    await assertFails(atomicVote(userBDb, 'anon-b', 'init-tc-02', 'add'));
  });

  await runRuleTest(14, '新景點已讀狀態更新：參與者可更新本人 lastViewedNewAt 與 readAttractionNoticeIds', async () => {
    await assertSucceeds(updateDoc(doc(userBDb, 'users', 'anon-b'), {
      lastViewedNewAt: serverTimestamp(),
      readAttractionNoticeIds: ['rec-user-a-01'],
      updatedAt: serverTimestamp()
    }));
  });

  // ================= 加強安全驗證（Section 三：紅隊攻擊防堵測試） =================

  await runRuleTest(15, '紅隊測試：禁止於取消投票時偽造重複陣列（selectedIds 含重複項）繞過集合完整性', async () => {
    // 先由管理者重新開放投票
    await assertSucceeds(updateDoc(doc(adminDb, 'settings', 'general'), {
      manualClosed: false,
      deadlineAt: Timestamp.fromDate(new Date(Date.now() + 7 * 86400 * 1000)),
      updatedAt: serverTimestamp()
    }));
    // anon-a 目前持有 init-tc-01..07（7 票，nonce = 9）
    // 嘗試偽造取消 init-tc-07，但把陣列偷偷改為重複 ['init-tc-01','init-tc-01','init-tc-03',...] 偷刪 init-tc-02
    const vSnap = await getDoc(doc(userADb, 'votes', 'anon-a'));
    const vData = vSnap.data();
    const batch = writeBatch(userADb);
    batch.update(doc(userADb, 'votes', 'anon-a'), {
      uid: 'anon-a',
      selectedIds: ['init-tc-01', 'init-tc-01', 'init-tc-03', 'init-tc-04', 'init-tc-05', 'init-tc-06'],
      selectedEpochs: {
        'init-tc-01': 1, 'init-tc-02': 1, 'init-tc-03': 1,
        'init-tc-04': 1, 'init-tc-05': 1, 'init-tc-06': 1
      },
      lastMutatedAttractionId: 'init-tc-07',
      lastMutationType: 'remove',
      mutationNonce: vData.mutationNonce + 1,
      updatedAt: serverTimestamp()
    });
    const a7 = await getDoc(doc(userADb, 'attractions', 'init-tc-07'));
    batch.update(doc(userADb, 'attractions', 'init-tc-07'), {
      voteCount: a7.data().voteCount - 1,
      updatedAt: serverTimestamp()
    });
    await assertFails(batch.commit());
  });

  await runRuleTest(16, '紅隊測試：禁止竄改 mutationNonce（跳號／重放）或偽造 lastMutationType 繞過票數驗證', async () => {
    const vSnap = await getDoc(doc(userBDb, 'votes', 'anon-b'));
    const vData = vSnap.data();
    const a2 = await getDoc(doc(userBDb, 'attractions', 'init-tc-02'));
    // 1. Nonce 跳號（+2）
    const b1 = writeBatch(userBDb);
    b1.update(doc(userBDb, 'votes', 'anon-b'), {
      uid: 'anon-b',
      selectedIds: [...vData.selectedIds, 'init-tc-02'],
      selectedEpochs: { ...vData.selectedEpochs, 'init-tc-02': 1 },
      lastMutatedAttractionId: 'init-tc-02',
      lastMutationType: 'add',
      mutationNonce: vData.mutationNonce + 2,
      updatedAt: serverTimestamp()
    });
    b1.update(doc(userBDb, 'attractions', 'init-tc-02'), {
      voteCount: a2.data().voteCount + 1,
      updatedAt: serverTimestamp()
    });
    await assertFails(b1.commit());

    // 2. 偽造不存在的 lastMutationType
    await assertFails(updateDoc(doc(userBDb, 'votes', 'anon-b'), {
      uid: 'anon-b',
      selectedIds: [...vData.selectedIds, 'init-tc-02'],
      selectedEpochs: { ...vData.selectedEpochs, 'init-tc-02': 1 },
      lastMutatedAttractionId: 'init-tc-02',
      lastMutationType: 'force_add',
      mutationNonce: vData.mutationNonce + 1,
      updatedAt: serverTimestamp()
    }));
  });

  await runRuleTest(17, '紅隊測試：cleanup_withdrawn 不得刪除「仍有效」的投票，亦不得於同一 Batch 修改其他景點票數', async () => {
    const vSnap = await getDoc(doc(userBDb, 'votes', 'anon-b'));
    const vData = vSnap.data();
    // 1. 嘗試用 cleanup_withdrawn 刪除仍為 active 且 voteEpoch 相符的 init-tc-01 -> 必須失敗
    await assertFails(updateDoc(doc(userBDb, 'votes', 'anon-b'), {
      uid: 'anon-b',
      selectedIds: [],
      selectedEpochs: {},
      lastMutatedAttractionId: 'init-tc-01',
      lastMutationType: 'cleanup_withdrawn',
      mutationNonce: vData.mutationNonce + 1,
      updatedAt: serverTimestamp()
    }));

    // 2. 就算真有已撤回景點，也不得於 cleanup_withdrawn 同一 Batch 順便篡改其他景點票數
    const rec2 = 'rec-user-a-02';
    await assertSucceeds(setDoc(doc(userADb, 'attractions', rec2), buildAttractionDoc({
      id: rec2,
      name: '撤回清理測試點',
      isInitial: false,
      recommendedByUid: 'anon-a',
      recommendedByName: '小美媽咪改名',
      voteCount: 0
    })));
    await assertSucceeds(atomicVote(userBDb, 'anon-b', rec2, 'add'));
    await assertSucceeds(updateDoc(doc(userADb, 'attractions', rec2), {
      status: 'deleted',
      voteCount: 0,
      deletedVoteCount: 1,
      deletedAt: serverTimestamp(),
      deletedByUid: 'anon-a',
      deletedByName: '小美媽咪改名',
      updatedAt: serverTimestamp()
    }));

    const vSnap2 = await getDoc(doc(userBDb, 'votes', 'anon-b'));
    const vData2 = vSnap2.data();
    const a2 = await getDoc(doc(userBDb, 'attractions', 'init-tc-02'));
    const evilBatch = writeBatch(userBDb);
    evilBatch.update(doc(userBDb, 'votes', 'anon-b'), {
      uid: 'anon-b',
      selectedIds: ['init-tc-01'],
      selectedEpochs: { 'init-tc-01': 1 },
      lastMutatedAttractionId: rec2,
      lastMutationType: 'cleanup_withdrawn',
      mutationNonce: vData2.mutationNonce + 1,
      updatedAt: serverTimestamp()
    });
    evilBatch.update(doc(userBDb, 'attractions', 'init-tc-02'), {
      voteCount: a2.data().voteCount + 1,
      updatedAt: serverTimestamp()
    });
    await assertFails(evilBatch.commit());

    // 正常的 cleanup_withdrawn（只清理 rec2，不碰其他景點）應成功，且不可重複退還額度
    await assertSucceeds(updateDoc(doc(userBDb, 'votes', 'anon-b'), {
      uid: 'anon-b',
      selectedIds: ['init-tc-01'],
      selectedEpochs: { 'init-tc-01': 1 },
      lastMutatedAttractionId: rec2,
      lastMutationType: 'cleanup_withdrawn',
      mutationNonce: vData2.mutationNonce + 1,
      updatedAt: serverTimestamp()
    }));
    // 重複對同一個已清理的 rec2 執行 cleanup_withdrawn 必須失敗
    await assertFails(updateDoc(doc(userBDb, 'votes', 'anon-b'), {
      uid: 'anon-b',
      selectedIds: ['init-tc-01'],
      selectedEpochs: { 'init-tc-01': 1 },
      lastMutatedAttractionId: rec2,
      lastMutationType: 'cleanup_withdrawn',
      mutationNonce: vData2.mutationNonce + 2,
      updatedAt: serverTimestamp()
    }));
  });

  await runRuleTest(18, '紅隊測試：被停用／移除的使用者（isDisabled: true）禁止投票、推薦景點、上傳圖片或編輯個人資料', async () => {
    // 建立零票匿名測試者 anon-disabled-zero 並由管理者軟刪除（V3.0.3 禁止停用已有投票者）
    const disabledUserDb = testEnv.authenticatedContext('anon-disabled-zero', {
      firebase: { sign_in_provider: 'anonymous' }
    }).firestore();
    await assertSucceeds(setDoc(doc(disabledUserDb, 'users', 'anon-disabled-zero'), buildUserDoc('anon-disabled-zero', '待停用零票者')));
    await assertSucceeds(updateDoc(doc(adminDb, 'users', 'anon-disabled-zero'), {
      isDisabled: true,
      removedAt: serverTimestamp(),
      removedByUid: 'admin-uid-1',
      updatedAt: serverTimestamp()
    }));
    // 被停用後禁止投票
    await assertFails(atomicVote(disabledUserDb, 'anon-disabled-zero', 'init-tc-02', 'add'));
    // 被停用後禁止推薦景點
    await assertFails(setDoc(doc(disabledUserDb, 'attractions', 'rec-disabled-b'), buildAttractionDoc({
      id: 'rec-disabled-b',
      name: '停用者偷推薦',
      isInitial: false,
      recommendedByUid: 'anon-disabled-zero',
      recommendedByName: '待停用零票者',
      voteCount: 0
    })));
    // 被停用後禁止修改自己暱稱或解除停用
    await assertFails(updateDoc(doc(disabledUserDb, 'users', 'anon-disabled-zero'), {
      displayName: '偷改名字',
      updatedAt: serverTimestamp()
    }));
    await assertFails(updateDoc(doc(disabledUserDb, 'users', 'anon-disabled-zero'), {
      isDisabled: false,
      updatedAt: serverTimestamp()
    }));
    // 被停用後禁止上傳圖片
    await assertFails(setDoc(doc(disabledUserDb, 'attraction_images', 'rec-user-a-01__slot1'), {
      imageId: 'rec-user-a-01__slot1',
      attractionId: 'rec-user-a-01',
      slotIndex: 1,
      ownerUid: 'anon-disabled-zero',
      imageType: 'real',
      dataUrl: TINY_JPEG_DATA_URL,
      width: 800,
      height: 500,
      compressedBytes: 42000,
      rightsConfirmed: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    }));
  });

  await runRuleTest(19, '紅隊測試：禁止建立未關聯任何景點的孤立圖片，及禁止修改圖片擁有者或景點關聯', async () => {
    // 1. 關聯不存在的景點 -> 失敗
    await assertFails(setDoc(doc(userADb, 'attraction_images', 'non-existent-attr__slot0'), {
      imageId: 'non-existent-attr__slot0',
      attractionId: 'non-existent-attr',
      slotIndex: 0,
      ownerUid: 'anon-a',
      imageType: 'real',
      dataUrl: TINY_JPEG_DATA_URL,
      width: 800,
      height: 500,
      compressedBytes: 42000,
      rightsConfirmed: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    }));
    // 2. 嘗試篡改既有圖片的 ownerUid 或 attractionId -> 失敗
    await assertFails(updateDoc(doc(userADb, 'attraction_images', 'rec-user-a-01__slot0'), {
      ownerUid: 'anon-b',
      updatedAt: serverTimestamp()
    }));
    await assertFails(updateDoc(doc(userADb, 'attraction_images', 'rec-user-a-01__slot0'), {
      attractionId: 'init-tc-01',
      updatedAt: serverTimestamp()
    }));
    // 3. 禁止未勾選 rightsConfirmed == true
    await assertFails(setDoc(doc(userADb, 'attraction_images', 'rec-user-a-01__slot1'), {
      imageId: 'rec-user-a-01__slot1',
      attractionId: 'rec-user-a-01',
      slotIndex: 1,
      ownerUid: 'anon-a',
      imageType: 'ai',
      dataUrl: TINY_JPEG_DATA_URL,
      width: 800,
      height: 500,
      compressedBytes: 42000,
      rightsConfirmed: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    }));
  });

  await runRuleTest(20, '管理者操作 4 張真實照景點（設為最終入選、停用／重新啟用、編輯內容）完全不觸碰表達式上限', async () => {
    const fourPhotos = [1, 2, 3, 4].map((n) => ({
      url: `./assets/images/init-tc-01/0${n}.jpg`,
      caption: `照片 ${n}`,
      imageType: 'real',
      isPlaceholder: false,
      source: 'Wikimedia Commons'
    }));
    await assertSucceeds(updateDoc(doc(adminDb, 'attractions', 'init-tc-01'), {
      photos: fourPhotos,
      isFinalSelected: true,
      highlights: '管理者更新四張實景照與最終入選狀態',
      updatedAt: serverTimestamp()
    }));
    await assertSucceeds(updateDoc(doc(adminDb, 'attractions', 'init-tc-01'), {
      status: 'disabled',
      updatedAt: serverTimestamp()
    }));
    await assertSucceeds(updateDoc(doc(adminDb, 'attractions', 'init-tc-01'), {
      status: 'active',
      updatedAt: serverTimestamp()
    }));
  });

  await runRuleTest(21, '完整 7 票選滿、阻擋第 8 票、全部取消 7 票後改投另外 7 個不同景點並維持票數完全一致', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      // 補齊第 9～14 個候選景點以進行「更換全部 7 票」完整測試
      for (let i = 9; i <= 14; i += 1) {
        const id = `init-tc-${String(i).padStart(2, '0')}`;
        await setDoc(doc(db, 'attractions', id), buildAttractionDoc({ id, name: `候選景點 ${i}` }));
      }
      await setDoc(doc(db, 'users', 'anon-swap'), buildUserDoc('anon-swap', '換票旅伴'));
    });

    const swapDb = testEnv.authenticatedContext('anon-swap', { firebase: { sign_in_provider: 'anonymous' } }).firestore();
    const firstSeven = ['init-tc-01', 'init-tc-02', 'init-tc-03', 'init-tc-04', 'init-tc-05', 'init-tc-06', 'init-tc-07'];
    const secondSeven = ['init-tc-08', 'init-tc-09', 'init-tc-10', 'init-tc-11', 'init-tc-12', 'init-tc-13', 'init-tc-14'];

    const doSwapVote = async (targetId, isAdd) => {
      await runTransaction(swapDb, async (tx) => {
        const aRef = doc(swapDb, 'attractions', targetId);
        const vRef = doc(swapDb, 'votes', 'anon-swap');
        const [aSnap, vSnap] = await Promise.all([tx.get(aRef), tx.get(vRef)]);
        const oldIds = vSnap.exists() ? [...vSnap.data().selectedIds] : [];
        const oldEpochs = vSnap.exists() ? { ...vSnap.data().selectedEpochs } : {};
        const oldNonce = vSnap.exists() ? vSnap.data().mutationNonce : 0;
        const nextIds = isAdd ? [...oldIds, targetId] : oldIds.filter((x) => x !== targetId);
        const nextEpochs = { ...oldEpochs };
        if (isAdd) nextEpochs[targetId] = aSnap.data().voteEpoch;
        else delete nextEpochs[targetId];
        const payload = {
          uid: 'anon-swap',
          selectedIds: nextIds,
          selectedEpochs: nextEpochs,
          lastMutatedAttractionId: targetId,
          lastMutationType: isAdd ? 'add' : 'remove',
          mutationNonce: oldNonce + 1,
          updatedAt: serverTimestamp()
        };
        if (vSnap.exists()) tx.update(vRef, payload);
        else tx.set(vRef, payload);
        tx.update(aRef, { voteCount: aSnap.data().voteCount + (isAdd ? 1 : -1), updatedAt: serverTimestamp() });
      });
    };

    // 1. 連投前 7 個景點
    for (const id of firstSeven) {
      await assertSucceeds(doSwapVote(id, true));
    }
    // 2. 第 8 票必須被阻擋
    await assertFails(doSwapVote('init-tc-08', true));
    // 3. 取消全部 7 票
    for (const id of firstSeven) {
      await assertSucceeds(doSwapVote(id, false));
    }
    // 4. 改投另外 7 個完全不同的景點
    for (const id of secondSeven) {
      await assertSucceeds(doSwapVote(id, true));
    }
    // 5. 驗證選票明細與 14 個景點票數完全一致
    const finalVoteSnap = await getDoc(doc(swapDb, 'votes', 'anon-swap'));
    assert.deepEqual(finalVoteSnap.data().selectedIds, secondSeven);
    for (const id of secondSeven) {
      const aSnap = await getDoc(doc(swapDb, 'attractions', id));
      assert.ok(aSnap.data().voteCount >= 1, `${id} 應包含換票後之 1 票`);
    }
  });

  await runRuleTest(22, 'V3.0.2 圖片容量硬性上限（112,640 bytes / 150,211 chars / 長邊 800px）嚴格放行與拒絕', async () => {
    const exactMaxBytes = 110 * 1024; // 112,640 bytes
    const exactMaxB64 = Buffer.alloc(exactMaxBytes, 0x41).toString('base64');
    const exactMaxDataUrl = `data:image/jpeg;base64,${exactMaxB64}`;
    assert.equal(exactMaxDataUrl.length, 150211);

    const overMaxB64 = Buffer.alloc(exactMaxBytes + 2, 0x41).toString('base64');
    const overMaxDataUrl = `data:image/jpeg;base64,${overMaxB64}`;
    assert.ok(overMaxDataUrl.length > 150211);

    // 1. 恰好 112,640 bytes / 150,211 chars / 800x800 應通過
    await assertSucceeds(setDoc(doc(userADb, 'attraction_images', 'rec-user-a-01__slot1'), {
      imageId: 'rec-user-a-01__slot1',
      attractionId: 'rec-user-a-01',
      slotIndex: 1,
      ownerUid: 'anon-a',
      imageType: 'real',
      dataUrl: exactMaxDataUrl,
      width: 800,
      height: 800,
      compressedBytes: 112640,
      rightsConfirmed: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    }));

    // 2. 超過 112,640 bytes（112,641）應拒絕
    await assertFails(updateDoc(doc(userADb, 'attraction_images', 'rec-user-a-01__slot1'), {
      compressedBytes: 112641,
      updatedAt: serverTimestamp()
    }));

    // 3. Base64 DataURL 超過 150,211 字元應拒絕
    await assertFails(updateDoc(doc(userADb, 'attraction_images', 'rec-user-a-01__slot1'), {
      dataUrl: overMaxDataUrl,
      updatedAt: serverTimestamp()
    }));

    // 4. 橫邊或直邊任一邊超過 800px（801）應拒絕
    await assertFails(updateDoc(doc(userADb, 'attraction_images', 'rec-user-a-01__slot1'), {
      width: 801,
      updatedAt: serverTimestamp()
    }));
    await assertFails(updateDoc(doc(userADb, 'attraction_images', 'rec-user-a-01__slot1'), {
      height: 801,
      updatedAt: serverTimestamp()
    }));
  });

  await runRuleTest(23, 'manualClosed=true 時即使尚未到期仍禁止一般使用者投票、改票或推薦新景點', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'settings', 'general'), {
        manualClosed: true,
        deadlineAt: Timestamp.fromMillis(Date.now() + 72 * 3600 * 1000),
        updatedAt: serverTimestamp()
      });
    });

    // 1. 禁止新增投票
    await assertFails(runTransaction(userBDb, async (tx) => {
      const aRef = doc(userBDb, 'attractions', 'init-tc-04');
      const vRef = doc(userBDb, 'votes', 'anon-b');
      const [aSnap, vSnap] = await Promise.all([tx.get(aRef), tx.get(vRef)]);
      const oldIds = vSnap.data().selectedIds;
      const oldEpochs = vSnap.data().selectedEpochs;
      tx.update(vRef, {
        uid: 'anon-b',
        selectedIds: [...oldIds, 'init-tc-04'],
        selectedEpochs: { ...oldEpochs, 'init-tc-04': aSnap.data().voteEpoch },
        lastMutatedAttractionId: 'init-tc-04',
        lastMutationType: 'add',
        mutationNonce: vSnap.data().mutationNonce + 1,
        updatedAt: serverTimestamp()
      });
      tx.update(aRef, { voteCount: aSnap.data().voteCount + 1, updatedAt: serverTimestamp() });
    }));

    // 2. 禁止取消既有投票
    await assertFails(runTransaction(userBDb, async (tx) => {
      const aRef = doc(userBDb, 'attractions', 'init-tc-01');
      const vRef = doc(userBDb, 'votes', 'anon-b');
      const [aSnap, vSnap] = await Promise.all([tx.get(aRef), tx.get(vRef)]);
      const nextIds = vSnap.data().selectedIds.filter((x) => x !== 'init-tc-01');
      const nextEpochs = { ...vSnap.data().selectedEpochs };
      delete nextEpochs['init-tc-01'];
      tx.update(vRef, {
        uid: 'anon-b',
        selectedIds: nextIds,
        selectedEpochs: nextEpochs,
        lastMutatedAttractionId: 'init-tc-01',
        lastMutationType: 'remove',
        mutationNonce: vSnap.data().mutationNonce + 1,
        updatedAt: serverTimestamp()
      });
      tx.update(aRef, { voteCount: aSnap.data().voteCount - 1, updatedAt: serverTimestamp() });
    }));

    // 3. 禁止一般使用者新增推薦景點
    await assertFails(setDoc(doc(userADb, 'attractions', 'rec-closed-fail'), buildAttractionDoc({
      id: 'rec-closed-fail',
      name: '暫停中不應建立',
      isInitial: false,
      recommendedByUid: 'anon-a',
      recommendedByName: '旅伴A'
    })));
  });

  // =========================================================================
  // V3.0.3 參與者管理與競態防護安全規則測試（Rules 24～28）
  // =========================================================================

  await runRuleTest(24, 'V3.0.3 零票匿名參與者可由授權管理者軟刪除與恢復，一般使用者與非授權 Google 帳號禁止操作', async () => {
    // 重新開啟投票環境以供後續競態測試使用
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'settings', 'general'), {
        manualClosed: false,
        deadlineAt: Timestamp.fromMillis(Date.now() + 72 * 3600 * 1000),
        updatedAt: serverTimestamp()
      });
    });

    const zeroDb = testEnv.authenticatedContext('anon-zero-v303', {
      firebase: { sign_in_provider: 'anonymous' }
    }).firestore();
    await assertSucceeds(setDoc(doc(zeroDb, 'users', 'anon-zero-v303'), buildUserDoc('anon-zero-v303', '零票匿名者')));

    // 一般匿名者與非授權 Google 皆不可移除
    await assertFails(updateDoc(doc(userADb, 'users', 'anon-zero-v303'), {
      isDisabled: true,
      removedAt: serverTimestamp(),
      removedByUid: 'anon-a',
      updatedAt: serverTimestamp()
    }));
    await assertFails(updateDoc(doc(unauthorizedGoogleDb, 'users', 'anon-zero-v303'), {
      isDisabled: true,
      removedAt: serverTimestamp(),
      removedByUid: 'google-stranger',
      updatedAt: serverTimestamp()
    }));

    // 授權管理者可軟刪除零票匿名者，且禁止永久 delete 文件
    await assertFails(deleteDoc(doc(adminDb, 'users', 'anon-zero-v303')));
    await assertSucceeds(updateDoc(doc(adminDb, 'users', 'anon-zero-v303'), {
      isDisabled: true,
      removedAt: serverTimestamp(),
      removedByUid: 'admin-uid-1',
      updatedAt: serverTimestamp()
    }));

    // 授權管理者可恢復已移除參與者
    await assertSucceeds(updateDoc(doc(adminDb, 'users', 'anon-zero-v303'), {
      isDisabled: false,
      restoredAt: serverTimestamp(),
      restoredByUid: 'admin-uid-1',
      updatedAt: serverTimestamp()
    }));
  });

  await runRuleTest(25, 'V3.0.3 伺服器端規則嚴格禁止管理者移除「已有有效投票」的參與者', async () => {
    // anon-b 目前於 votes/anon-b 有有效選票 init-tc-01 -> 規則必須拒絕移除
    await assertFails(updateDoc(doc(adminDb, 'users', 'anon-b'), {
      isDisabled: true,
      removedAt: serverTimestamp(),
      removedByUid: 'admin-uid-1',
      updatedAt: serverTimestamp()
    }));
    // anon-a 亦已有選票 -> 規則必須拒絕移除
    await assertFails(updateDoc(doc(adminDb, 'users', 'anon-a'), {
      isDisabled: true,
      updatedAt: serverTimestamp()
    }));
  });

  await runRuleTest(26, 'V3.0.3 伺服器端規則禁止移除任何 admins 集合授權帳號與 Google 登入帳號', async () => {
    // 1. admin-uid-1 已於初始種子存在；另建立一般 Google 帳號文件 google-stranger
    await assertSucceeds(setDoc(doc(unauthorizedGoogleDb, 'users', 'google-stranger'), buildUserDoc('google-stranger', 'Google夥伴', 'google')));
    // 2. 另建一筆在 admins 集合內但 authProvider 為 anonymous 的授權帳號，驗證 !exists(admins/uid) 保護
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'admins', 'admin-anon-edge'), { enabled: true });
      await setDoc(doc(db, 'users', 'admin-anon-edge'), buildUserDoc('admin-anon-edge', '特權測試', 'anonymous'));
    });

    await assertFails(updateDoc(doc(adminDb, 'users', 'admin-uid-1'), {
      isDisabled: true,
      removedAt: serverTimestamp(),
      removedByUid: 'admin-uid-1',
      updatedAt: serverTimestamp()
    }));
    await assertFails(updateDoc(doc(adminDb, 'users', 'google-stranger'), {
      isDisabled: true,
      removedAt: serverTimestamp(),
      removedByUid: 'admin-uid-1',
      updatedAt: serverTimestamp()
    }));
    await assertFails(updateDoc(doc(adminDb, 'users', 'admin-anon-edge'), {
      isDisabled: true,
      removedAt: serverTimestamp(),
      removedByUid: 'admin-uid-1',
      updatedAt: serverTimestamp()
    }));
  });

  await runRuleTest(27, 'V3.0.3 雙向競態防護：投票先完成時移除必失敗；移除先完成時投票必失敗且景點票數完全一致', async () => {
    // 情境 A：管理者檢查零票後，於送出移除前該使用者已完成投票 -> 管理者交易與直接寫入皆必失敗
    const raceADb = testEnv.authenticatedContext('anon-race-a', {
      firebase: { sign_in_provider: 'anonymous' }
    }).firestore();
    await assertSucceeds(setDoc(doc(raceADb, 'users', 'anon-race-a'), buildUserDoc('anon-race-a', '競態A')));

    const attrBeforeA = (await getDoc(doc(adminDb, 'attractions', 'init-tc-05'))).data().voteCount;
    // 使用者搶先完成投票
    await assertSucceeds(atomicVote(raceADb, 'anon-race-a', 'init-tc-05', 'add'));
    // 管理者基於過期「零票」檢查嘗試直接移除 -> 規則強制拒絕
    await assertFails(updateDoc(doc(adminDb, 'users', 'anon-race-a'), {
      isDisabled: true,
      removedAt: serverTimestamp(),
      removedByUid: 'admin-uid-1',
      updatedAt: serverTimestamp()
    }));
    // 管理者以 Transaction 檢查並移除 -> 亦因讀到 votes/anon-race-a 有票而安全中止
    await assert.rejects(runTransaction(adminDb, async (tx) => {
      const uRef = doc(adminDb, 'users', 'anon-race-a');
      const vRef = doc(adminDb, 'votes', 'anon-race-a');
      const [uSnap, vSnap] = await Promise.all([tx.get(uRef), tx.get(vRef)]);
      if (vSnap.exists() && vSnap.data().selectedIds.length > 0) {
        throw new Error('RACE_DETECTED_USER_ALREADY_VOTED');
      }
      tx.update(uRef, { isDisabled: true, updatedAt: serverTimestamp() });
    }), /RACE_DETECTED_USER_ALREADY_VOTED/);
    const attrAfterA = (await getDoc(doc(adminDb, 'attractions', 'init-tc-05'))).data().voteCount;
    assert.equal(attrAfterA, attrBeforeA + 1, '競態 A：使用者已成立之投票與景點票數須維持一致');

    // 情境 B：管理者先完成移除零票者，使用者隨後（或同時）送出投票 -> 投票必失敗且景點票數不變
    const raceBDb = testEnv.authenticatedContext('anon-race-b', {
      firebase: { sign_in_provider: 'anonymous' }
    }).firestore();
    await assertSucceeds(setDoc(doc(raceBDb, 'users', 'anon-race-b'), buildUserDoc('anon-race-b', '競態B')));

    const attrBeforeB = (await getDoc(doc(adminDb, 'attractions', 'init-tc-06'))).data().voteCount;
    await assertSucceeds(runTransaction(adminDb, async (tx) => {
      const uRef = doc(adminDb, 'users', 'anon-race-b');
      const vRef = doc(adminDb, 'votes', 'anon-race-b');
      const [uSnap, vSnap] = await Promise.all([tx.get(uRef), tx.get(vRef)]);
      assert.equal(uSnap.data().isDisabled, false);
      assert.equal(vSnap.exists(), false);
      tx.update(uRef, {
        isDisabled: true,
        removedAt: serverTimestamp(),
        removedByUid: 'admin-uid-1',
        updatedAt: serverTimestamp()
      });
    }));
    await assertFails(atomicVote(raceBDb, 'anon-race-b', 'init-tc-06', 'add'));
    const attrAfterB = (await getDoc(doc(adminDb, 'attractions', 'init-tc-06'))).data().voteCount;
    assert.equal(attrAfterB, attrBeforeB, '競態 B：移除先成時投票失敗且景點票數絕不異動');
  });

  await runRuleTest(28, 'V3.0.3 已移除參與者重新開啟／嘗試寫入 lastSeenAt 或自行恢復 isDisabled 皆遭伺服器拒絕', async () => {
    const raceBDb = testEnv.authenticatedContext('anon-race-b', {
      firebase: { sign_in_provider: 'anonymous' }
    }).firestore();
    await assertFails(updateDoc(doc(raceBDb, 'users', 'anon-race-b'), {
      lastSeenAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    }));
    await assertFails(updateDoc(doc(raceBDb, 'users', 'anon-race-b'), {
      isDisabled: false,
      updatedAt: serverTimestamp()
    }));
    // 確認投票數歸零後的參與者（投了又取消全部票）可由管理者安全移除
    const cancelAllDb = testEnv.authenticatedContext('anon-cancel-all', {
      firebase: { sign_in_provider: 'anonymous' }
    }).firestore();
    await assertSucceeds(setDoc(doc(cancelAllDb, 'users', 'anon-cancel-all'), buildUserDoc('anon-cancel-all', '投完取消者')));
    await assertSucceeds(atomicVote(cancelAllDb, 'anon-cancel-all', 'init-tc-06', 'add'));
    await assertFails(updateDoc(doc(adminDb, 'users', 'anon-cancel-all'), {
      isDisabled: true,
      updatedAt: serverTimestamp()
    }));
    await assertSucceeds(atomicVote(cancelAllDb, 'anon-cancel-all', 'init-tc-06', 'remove'));
    await assertSucceeds(updateDoc(doc(adminDb, 'users', 'anon-cancel-all'), {
      isDisabled: true,
      removedAt: serverTimestamp(),
      removedByUid: 'admin-uid-1',
      updatedAt: serverTimestamp()
    }));
  });

  // =========================================================================
  // V3.0.3 選項 A：hasContribution 不可逆標記、雙向推薦/圖片競態與 V3.0.2 向下相容（Rules 29～33）
  // =========================================================================

  await runRuleTest(29, 'V3.0.3 選項 A：推薦景點與圖片上傳可與 hasContribution: true 原子性寫入，且標記不可自行清除或改為 false', async () => {
    const contribDb = testEnv.authenticatedContext('anon-contrib-a', {
      firebase: { sign_in_provider: 'anonymous' }
    }).firestore();
    await assertSucceeds(setDoc(doc(contribDb, 'users', 'anon-contrib-a'), buildUserDoc('anon-contrib-a', '貢獻旅伴A')));

    // 1. V3.0.3 原子性批次：推薦景點 ＋ 圖片上傳 ＋ hasContribution: true
    const recId = 'rec-contrib-a-01';
    const b = writeBatch(contribDb);
    b.set(doc(contribDb, 'attractions', recId), buildAttractionDoc({
      id: recId,
      name: '選項A推薦景點',
      isInitial: false,
      recommendedByUid: 'anon-contrib-a',
      recommendedByName: '貢獻旅伴A',
      photos: [{ imageDocId: `${recId}__slot0`, url: '', caption: '實拍', imageType: 'real', isPlaceholder: false, source: '自行拍攝' }]
    }));
    b.set(doc(contribDb, 'attraction_images', `${recId}__slot0`), {
      imageId: `${recId}__slot0`,
      attractionId: recId,
      slotIndex: 0,
      ownerUid: 'anon-contrib-a',
      imageType: 'real',
      dataUrl: TINY_JPEG_DATA_URL,
      width: 800,
      height: 500,
      compressedBytes: 32000,
      rightsConfirmed: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    b.update(doc(contribDb, 'users', 'anon-contrib-a'), {
      hasContribution: true,
      updatedAt: serverTimestamp()
    });
    await assertSucceeds(b.commit());

    // 2. 不可逆保護：使用者無法改為 false、無法刪除欄位、但仍可正常改暱稱
    await assertFails(updateDoc(doc(contribDb, 'users', 'anon-contrib-a'), {
      hasContribution: false,
      updatedAt: serverTimestamp()
    }));
    await assertFails(updateDoc(doc(contribDb, 'users', 'anon-contrib-a'), {
      hasContribution: deleteField(),
      updatedAt: serverTimestamp()
    }));
    await assertSucceeds(updateDoc(doc(contribDb, 'users', 'anon-contrib-a'), {
      displayName: '貢獻旅伴A改名',
      updatedAt: serverTimestamp()
    }));
  });

  await runRuleTest(30, 'V3.0.3 選項 A：具 hasContribution 標記者不可被管理者移除；既有未含該欄位之舊文件完全相容', async () => {
    // 1. 具備 hasContribution: true 的零票使用者 -> 伺服器規則強制拒絕管理者移除
    await assertFails(updateDoc(doc(adminDb, 'users', 'anon-contrib-a'), {
      isDisabled: true,
      removedAt: serverTimestamp(),
      removedByUid: 'admin-uid-1',
      updatedAt: serverTimestamp()
    }));

    // 2. 既有未含 hasContribution 欄位之舊文件 -> 可正常移除與恢復
    const legacyZeroDb = testEnv.authenticatedContext('anon-legacy-no-field', {
      firebase: { sign_in_provider: 'anonymous' }
    }).firestore();
    await assertSucceeds(setDoc(doc(legacyZeroDb, 'users', 'anon-legacy-no-field'), buildUserDoc('anon-legacy-no-field', '舊格式零票者')));
    await assertSucceeds(updateDoc(doc(adminDb, 'users', 'anon-legacy-no-field'), {
      isDisabled: true,
      removedAt: serverTimestamp(),
      removedByUid: 'admin-uid-1',
      updatedAt: serverTimestamp()
    }));
    await assertSucceeds(updateDoc(doc(adminDb, 'users', 'anon-legacy-no-field'), {
      isDisabled: false,
      restoredAt: serverTimestamp(),
      restoredByUid: 'admin-uid-1',
      updatedAt: serverTimestamp()
    }));
  });

  await runRuleTest(31, 'V3.0.3 選項 A：推薦／圖片上傳與移除之雙向競態（V3.0.3 雙向均受伺服器規則保護）', async () => {
    // 方向 A：V3.0.3 推薦＋傳圖＋hasContribution 先成 -> 管理者移除遭 Rules 拒絕，景點與圖片完整無損
    const recRaceADb = testEnv.authenticatedContext('anon-rec-race-a', {
      firebase: { sign_in_provider: 'anonymous' }
    }).firestore();
    await assertSucceeds(setDoc(doc(recRaceADb, 'users', 'anon-rec-race-a'), buildUserDoc('anon-rec-race-a', '推薦競態A')));

    const recAId = 'rec-race-a-01';
    const bA = writeBatch(recRaceADb);
    bA.set(doc(recRaceADb, 'attractions', recAId), buildAttractionDoc({
      id: recAId,
      name: '競態先成景點',
      isInitial: false,
      recommendedByUid: 'anon-rec-race-a',
      recommendedByName: '推薦競態A',
      photos: [{ imageDocId: `${recAId}__slot0`, url: '', caption: '實拍', imageType: 'real', isPlaceholder: false, source: '自行拍攝' }]
    }));
    bA.set(doc(recRaceADb, 'attraction_images', `${recAId}__slot0`), {
      imageId: `${recAId}__slot0`,
      attractionId: recAId,
      slotIndex: 0,
      ownerUid: 'anon-rec-race-a',
      imageType: 'real',
      dataUrl: TINY_JPEG_DATA_URL,
      width: 640,
      height: 480,
      compressedBytes: 24000,
      rightsConfirmed: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    bA.update(doc(recRaceADb, 'users', 'anon-rec-race-a'), { hasContribution: true, updatedAt: serverTimestamp() });
    await assertSucceeds(bA.commit());

    await assertFails(updateDoc(doc(adminDb, 'users', 'anon-rec-race-a'), {
      isDisabled: true,
      removedAt: serverTimestamp(),
      removedByUid: 'admin-uid-1',
      updatedAt: serverTimestamp()
    }));

    // 方向 B：管理者先移除零票者 -> 同時送出的推薦＋傳圖＋hasContribution 批次整批遭 Rules 原子性拒絕，不留孤立資料
    const recRaceBDb = testEnv.authenticatedContext('anon-rec-race-b', {
      firebase: { sign_in_provider: 'anonymous' }
    }).firestore();
    await assertSucceeds(setDoc(doc(recRaceBDb, 'users', 'anon-rec-race-b'), buildUserDoc('anon-rec-race-b', '推薦競態B')));
    await assertSucceeds(updateDoc(doc(adminDb, 'users', 'anon-rec-race-b'), {
      isDisabled: true,
      removedAt: serverTimestamp(),
      removedByUid: 'admin-uid-1',
      updatedAt: serverTimestamp()
    }));

    const recBId = 'rec-race-b-01';
    const bB = writeBatch(recRaceBDb);
    bB.set(doc(recRaceBDb, 'attractions', recBId), buildAttractionDoc({
      id: recBId,
      name: '移除後不應建立',
      isInitial: false,
      recommendedByUid: 'anon-rec-race-b',
      recommendedByName: '推薦競態B'
    }));
    bB.set(doc(recRaceBDb, 'attraction_images', `${recBId}__slot0`), {
      imageId: `${recBId}__slot0`,
      attractionId: recBId,
      slotIndex: 0,
      ownerUid: 'anon-rec-race-b',
      imageType: 'real',
      dataUrl: TINY_JPEG_DATA_URL,
      width: 640,
      height: 480,
      compressedBytes: 24000,
      rightsConfirmed: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    bB.update(doc(recRaceBDb, 'users', 'anon-rec-race-b'), { hasContribution: true, updatedAt: serverTimestamp() });
    await assertFails(bB.commit());

    assert.equal((await getDoc(doc(adminDb, 'attractions', recBId))).exists(), false);
    assert.equal((await getDoc(doc(adminDb, 'attraction_images', `${recBId}__slot0`))).exists(), false);
  });

  await runRuleTest(32, 'V3.0.3 向下相容：尚未重新整理的 V3.0.2 舊版前端仍可正常投票、改票、推薦景點與上傳圖片', async () => {
    const v302Db = testEnv.authenticatedContext('anon-v302-client', {
      firebase: { sign_in_provider: 'anonymous' }
    }).firestore();
    // 1. V3.0.2 格式建立使用者（不含 hasContribution）
    await assertSucceeds(setDoc(doc(v302Db, 'users', 'anon-v302-client'), buildUserDoc('anon-v302-client', 'V302舊版親友')));
    // 2. V3.0.2 正常投票與取消投票
    await assertSucceeds(atomicVote(v302Db, 'anon-v302-client', 'init-tc-07', 'add'));
    await assertSucceeds(atomicVote(v302Db, 'anon-v302-client', 'init-tc-07', 'remove'));
    // 3. V3.0.2 推薦景點與上傳圖片（批次中「未」寫入 hasContribution）-> 必須仍正常放行
    const legacyRecId = 'rec-v302-legacy-01';
    const b = writeBatch(v302Db);
    b.set(doc(v302Db, 'attractions', legacyRecId), buildAttractionDoc({
      id: legacyRecId,
      name: 'V302舊版推薦點',
      isInitial: false,
      recommendedByUid: 'anon-v302-client',
      recommendedByName: 'V302舊版親友',
      photos: [{ imageDocId: `${legacyRecId}__slot0`, url: '', caption: '舊版照', imageType: 'real', isPlaceholder: false, source: '自行拍攝' }]
    }));
    b.set(doc(v302Db, 'attraction_images', `${legacyRecId}__slot0`), {
      imageId: `${legacyRecId}__slot0`,
      attractionId: legacyRecId,
      slotIndex: 0,
      ownerUid: 'anon-v302-client',
      imageType: 'real',
      dataUrl: TINY_JPEG_DATA_URL,
      width: 640,
      height: 480,
      compressedBytes: 22000,
      rightsConfirmed: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    await assertSucceeds(b.commit());
  });

  await runRuleTest(33, 'V3.0.3 選項 A：舊版 V3.0.2 競態觸發補償恢復時可安全還原 isDisabled=false 且完全不影響景點票數', async () => {
    const attrCountBefore = (await getDoc(doc(adminDb, 'attractions', 'init-tc-01'))).data().voteCount;
    // 模擬舊版 V3.0.2 競態發生後，管理者補償機制將 anon-v302-client 還原
    await assertSucceeds(updateDoc(doc(adminDb, 'users', 'anon-v302-client'), {
      isDisabled: true,
      removedAt: serverTimestamp(),
      removedByUid: 'admin-uid-1',
      updatedAt: serverTimestamp()
    }));
    await assertSucceeds(updateDoc(doc(adminDb, 'users', 'anon-v302-client'), {
      isDisabled: false,
      restoredAt: serverTimestamp(),
      restoredByUid: 'admin-uid-1',
      updatedAt: serverTimestamp()
    }));
    const restoredSnap = await getDoc(doc(adminDb, 'users', 'anon-v302-client'));
    assert.equal(restoredSnap.data().isDisabled, false);
    const attrCountAfter = (await getDoc(doc(adminDb, 'attractions', 'init-tc-01'))).data().voteCount;
    assert.equal(attrCountAfter, attrCountBefore, '移除與補償恢復絕不可影響既有景點得票數');
  });
} finally {
  await testEnv.cleanup();
}

const passed = results.filter((r) => r.pass).length;
console.log(`\n========================================`);
console.log(`V3.0.3 Firestore Rules Emulator 驗證結果：${passed} / ${results.length} 項通過`);
console.log(`========================================`);
if (passed !== results.length) {
  process.exit(1);
}
