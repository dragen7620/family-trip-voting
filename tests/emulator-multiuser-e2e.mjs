/**
 * V3.0-A 本機 Firebase Auth + Firestore Emulator 多人即時同步、跨使用者讀圖與斷網失敗端對端測試
 *
 * 嚴格只連線至本機 Emulator（127.0.0.1:9099 & 127.0.0.1:8080），絕不碰觸正式雲端資料庫！
 * 同時將 13 個正式初始景點（0 票、25 張靜態圖片路徑、無 Mock 資料）寫入本機 Emulator 供瀏覽器實測使用。
 */

import assert from 'node:assert/strict';
import { initializeApp, deleteApp } from 'firebase/app';
import {
  getAuth,
  connectAuthEmulator,
  signInAnonymously,
  signInWithCredential,
  GoogleAuthProvider
} from 'firebase/auth';
import {
  getFirestore,
  connectFirestoreEmulator,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  deleteDoc,
  collection,
  onSnapshot,
  runTransaction,
  writeBatch,
  serverTimestamp,
  Timestamp,
  disableNetwork,
  enableNetwork
} from 'firebase/firestore';
import { getInitialAttractions } from '../js/data/initialAttractions.js';
import { FIREBASE_WEB_CONFIG, FIREBASE_EMULATOR_CONFIG } from '../js/firebaseConfig.js';

const TINY_JPEG_DATA_URL =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';

// 透過 Firestore Emulator Admin REST 端點（Authorization: Bearer owner）僅於本機初始化測試環境
async function emulatorRestWrite(docPath, fields) {
  const url = `http://${FIREBASE_EMULATOR_CONFIG.firestoreHost}:${FIREBASE_EMULATOR_CONFIG.firestorePort}/v1/projects/${FIREBASE_WEB_CONFIG.projectId}/databases/(default)/documents/${docPath}`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer owner'
    },
    body: JSON.stringify({ fields })
  });
  if (!res.ok) {
    throw new Error(`Emulator REST write failed (${res.status}): ${await res.text()}`);
  }
}

async function clearEmulatorFirestore() {
  const url = `http://${FIREBASE_EMULATOR_CONFIG.firestoreHost}:${FIREBASE_EMULATOR_CONFIG.firestorePort}/emulator/v1/projects/${FIREBASE_WEB_CONFIG.projectId}/databases/(default)/documents`;
  const res = await fetch(url, { method: 'DELETE' });
  if (!res.ok) throw new Error(`Clear emulator failed: ${res.status}`);
}

function createIsolatedClient(appName) {
  const app = initializeApp(FIREBASE_WEB_CONFIG, appName);
  const auth = getAuth(app);
  const db = getFirestore(app);
  connectAuthEmulator(auth, FIREBASE_EMULATOR_CONFIG.authUrl, { disableWarnings: true });
  connectFirestoreEmulator(db, FIREBASE_EMULATOR_CONFIG.firestoreHost, FIREBASE_EMULATOR_CONFIG.firestorePort);
  return { app, auth, db };
}

function waitForCondition(checkFn, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      try {
        const val = checkFn();
        if (val) {
          clearInterval(timer);
          resolve(val);
        } else if (Date.now() - start > timeoutMs) {
          clearInterval(timer);
          reject(new Error('等待即時同步逾時'));
        }
      } catch (e) {
        clearInterval(timer);
        reject(e);
      }
    }, 50);
  });
}

async function seed13InitialAttractionsAsAdmin(adminDb) {
  const official = getInitialAttractions();
  const batch = writeBatch(adminDb);
  const deadline = Timestamp.fromDate(new Date(Date.now() + 7 * 86400 * 1000));

  const sRef = doc(adminDb, 'settings', 'general');
  if (!(await getDoc(sRef)).exists()) {
    batch.set(sRef, {
      deadlineAt: deadline,
      manualClosed: false,
      maxVotes: 7,
      gasEndpoint: '',
      initializedAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  }

  let created = 0;
  let skipped = 0;
  for (const item of official) {
    const ref = doc(adminDb, 'attractions', item.id);
    if ((await getDoc(ref)).exists()) {
      skipped += 1;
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
      recommendedAt: Timestamp.fromDate(new Date(item.recommendedAt || Date.now())),
      updatedAt: serverTimestamp(),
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
    created += 1;
  }

  if (created > 0) await batch.commit();
  return { created, skipped };
}

const results = [];
async function runStep(no, title, fn) {
  try {
    await fn();
    results.push({ no, title, pass: true });
    console.log(`✅ [E2E ${String(no).padStart(2, '0')}] ${title}`);
  } catch (err) {
    results.push({ no, title, pass: false, error: err?.message || String(err) });
    console.error(`❌ [E2E ${String(no).padStart(2, '0')}] ${title}\n   原因：${err?.message || err}`);
  }
}

await clearEmulatorFirestore();

const adminClient = createIsolatedClient('emul-admin');
const clientA = createIsolatedClient('emul-user-a');
const clientB = createIsolatedClient('emul-user-b');

let unsubB = null;

try {
  let adminUid = '';
  let uidA = '';
  let uidB = '';
  const liveMapB = new Map();

  await runStep(1, '管理者於 Emulator Google 登入＋手動授權 admins/{uid}＋安全匯入 13 個初始景點（0 票、無 Mock）', async () => {
    const fakeGoogleIdToken = JSON.stringify({
      sub: 'owner-google-emul-001',
      email: 'owner@example.com',
      name: '林主辦',
      email_verified: true
    });
    const cred = await signInWithCredential(adminClient.auth, GoogleAuthProvider.credential(fakeGoogleIdToken));
    adminUid = cred.user.uid;
    await emulatorRestWrite(`admins/${adminUid}`, {
      enabled: { booleanValue: true },
      label: { stringValue: 'Emulator 測試管理者' }
    });
    const res1 = await seed13InitialAttractionsAsAdmin(adminClient.db);
    assert.equal(res1.created, 13);
    assert.equal(res1.skipped, 0);
  });

  await runStep(2, 'A 與 B 獨立匿名登入建立各自 UID 與 users/{uid}，B 開啟即時監聽 onSnapshot', async () => {
    const credA = await signInAnonymously(clientA.auth);
    const credB = await signInAnonymously(clientB.auth);
    uidA = credA.user.uid;
    uidB = credB.user.uid;
    assert.notEqual(uidA, uidB);

    const makeUser = (uid, name) => ({
      uid,
      displayName: name,
      authProvider: 'anonymous',
      isDisabled: false,
      isSelectionConfirmed: false,
      selectionConfirmedAt: null,
      lastViewedNewAt: serverTimestamp(),
      readAttractionNoticeIds: [],
      dismissedWithdrawalIds: [],
      createdAt: serverTimestamp(),
      lastSeenAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    await setDoc(doc(clientA.db, 'users', uidA), makeUser(uidA, '小美媽咪'));
    await setDoc(doc(clientB.db, 'users', uidB), makeUser(uidB, '大明爸爸'));

    unsubB = onSnapshot(collection(clientB.db, 'attractions'), (snap) => {
      liveMapB.clear();
      snap.forEach((d) => liveMapB.set(d.id, d.data()));
    });

    await waitForCondition(() => liveMapB.size === 13);
    assert.equal(liveMapB.get('init-tc-01').voteCount, 0);
  });

  await runStep(3, 'A 投票給麗寶樂園後，B 透過 onSnapshot 即時看到票數變為 1 票', async () => {
    await runTransaction(clientA.db, async (tx) => {
      const aRef = doc(clientA.db, 'attractions', 'init-tc-01');
      const vRef = doc(clientA.db, 'votes', uidA);
      const aSnap = await tx.get(aRef);
      tx.set(vRef, {
        uid: uidA,
        selectedIds: ['init-tc-01'],
        selectedEpochs: { 'init-tc-01': aSnap.data().voteEpoch },
        lastMutatedAttractionId: 'init-tc-01',
        lastMutationType: 'add',
        mutationNonce: 1,
        updatedAt: serverTimestamp()
      });
      tx.update(aRef, { voteCount: aSnap.data().voteCount + 1, updatedAt: serverTimestamp() });
    });

    await waitForCondition(() => liveMapB.get('init-tc-01')?.voteCount === 1);
    assert.equal(liveMapB.get('init-tc-01').voteCount, 1);
  });

  await runStep(4, 'A 推薦新景點並上傳壓縮圖片至 attraction_images，B 即時看到新景點且成功讀取該圖片', async () => {
    const recId = 'rec-e2e-sync-01';
    const imgId = `${recId}__slot0`;
    const batch = writeBatch(clientA.db);
    batch.set(doc(clientA.db, 'attraction_images', imgId), {
      imageId: imgId,
      attractionId: recId,
      slotIndex: 0,
      ownerUid: uidA,
      imageType: 'real',
      dataUrl: TINY_JPEG_DATA_URL,
      width: 800,
      height: 500,
      compressedBytes: 1200,
      rightsConfirmed: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    batch.set(doc(clientA.db, 'attractions', recId), {
      id: recId,
      name: '高美濕地即時同步點',
      county: '台中市',
      district: '清水區',
      address: '待查證',
      category: '親子生態農莊',
      indoorOutdoor: '戶外',
      photos: [{ imageDocId: imgId, url: '', caption: '實景', imageType: 'real', isPlaceholder: false, source: '參與者上傳' }],
      shortFeature: '看夕陽抓小螃蟹',
      familyHighlight: '木棧道生態',
      highlights: '看夕陽抓小螃蟹',
      mainFacilities: '木棧道',
      suitability2to5: '待查證',
      suitability6to8: '待查證',
      suitability9to12: '待查證',
      drivingConvenience: '待查證',
      parkingConvenience: '待查證',
      diningConvenience: '待查證',
      strollerFriendly: '待查證',
      rainyDayFriendly: '待查證',
      suggestedDuration: '待查證',
      ticketPrice: '待查證',
      openingHours: '待查證',
      parkingInfo: '待查證',
      inParkDining: '待查證',
      nearbyDining: '待查證',
      officialUrl: '',
      googleMapsUrl: '',
      blogUrl: '',
      photoAttribution: '參與者上傳',
      verifiedDate: '2026-12-12',
      sourceUrls: [],
      dataAttribution: '',
      recommendReason: '夕陽很美',
      extraNotes: '',
      recommendedByUid: uidA,
      recommendedByName: '小美媽咪',
      recommendedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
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
    });
    await batch.commit();

    await waitForCondition(() => liveMapB.has(recId));
    const imgSnapB = await getDoc(doc(clientB.db, 'attraction_images', imgId));
    assert.equal(imgSnapB.exists(), true);
    assert.equal(imgSnapB.data().dataUrl, TINY_JPEG_DATA_URL);
  });

  await runStep(5, '權限隔離：B 無法讀取或修改 A 的投票與上傳圖片；管理者可讀取全部參與者個別投票', async () => {
    let blockedReadVote = false;
    try { await getDoc(doc(clientB.db, 'votes', uidA)); } catch { blockedReadVote = true; }
    assert.equal(blockedReadVote, true, 'B 不得讀取 A 的投票');

    let blockedDeleteImg = false;
    try { await deleteDoc(doc(clientB.db, 'attraction_images', 'rec-e2e-sync-01__slot0')); } catch { blockedDeleteImg = true; }
    assert.equal(blockedDeleteImg, true, 'B 不得刪除 A 的圖片');

    const adminVotes = await getDocs(collection(adminClient.db, 'votes'));
    assert.ok(adminVotes.size >= 1, '授權管理者可讀取所有參與者的個別投票');
  });

  await runStep(6, '重複執行 13 初始景點匯入保護：不覆蓋既有投票數（init-tc-01 維持 1 票）與推薦景點', async () => {
    const res2 = await seed13InitialAttractionsAsAdmin(adminClient.db);
    assert.equal(res2.created, 0);
    assert.equal(res2.skipped, 13);
    const check = await getDoc(doc(adminClient.db, 'attractions', 'init-tc-01'));
    assert.equal(check.data().voteCount, 1);
  });

  await runStep(7, '網路中斷、寫入失敗與恢復連線處理：離線讀取與無效寫入均明確失敗（不出現假成功），恢復連線後正常同步', async () => {
    // (a) 斷網後強制向伺服器讀取必須失敗
    await disableNetwork(clientB.db);
    let failedOfflineRead = false;
    try {
      await getDocFromServer(doc(clientB.db, 'attractions', 'init-tc-02'));
    } catch {
      failedOfflineRead = true;
    }
    assert.equal(failedOfflineRead, true, '離線時向伺服器請求必須明確失敗');

    // (b) 模擬伺服器連線中斷（連線至不可達之連接埠）時投票 Transaction 必須逾時／失敗且不產生假票
    const brokenApp = initializeApp(FIREBASE_WEB_CONFIG, 'emul-offline-broken');
    const brokenDb = getFirestore(brokenApp);
    connectFirestoreEmulator(brokenDb, '127.0.0.1', 18089);
    let failedUnreachableWrite = false;
    try {
      await Promise.race([
        runTransaction(brokenDb, async (tx) => {
          await tx.get(doc(brokenDb, 'attractions', 'init-tc-02'));
        }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('network-unreachable-timeout')), 2500))
      ]);
    } catch {
      failedUnreachableWrite = true;
    }
    await deleteApp(brokenApp);
    assert.equal(failedUnreachableWrite, true, '後端無法連線時投票 Transaction 必須明確失敗');

    // (c) 恢復 clientB 網路後正常向伺服器讀取最新資料，且 init-tc-02 維持 0 票
    await enableNetwork(clientB.db);
    const liveAfterReconnect = await getDocFromServer(doc(clientB.db, 'attractions', 'init-tc-02'));
    assert.equal(liveAfterReconnect.data().voteCount, 0, '失敗的離線操作不得增加票數');
  });

  // 測試完畢後將本機 Emulator 重置回乾淨的 13 初始景點（0 票），方便接下來瀏覽器直接實測！
  await clearEmulatorFirestore();
  await emulatorRestWrite(`admins/${adminUid}`, {
    enabled: { booleanValue: true },
    label: { stringValue: 'Emulator 測試管理者' }
  });
  await seed13InitialAttractionsAsAdmin(adminClient.db);
} finally {
  if (unsubB) unsubB();
  await Promise.all([deleteApp(adminClient.app), deleteApp(clientA.app), deleteApp(clientB.app)]);
}

const passed = results.filter((r) => r.pass).length;
console.log(`\n========================================`);
console.log(`V3.0 Emulator 多人即時同步與斷網驗證結果：${passed} / ${results.length} 項通過`);
console.log(`========================================`);
if (passed !== results.length) process.exit(1);
