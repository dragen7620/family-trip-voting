/**
 * 統一資料服務層入口（V3.0 Firebase Cloud Edition）
 *
 * 【嚴格環境隔離】
 * - 當 CONFIG.DATA_PROVIDER === 'firebase'（正式雲端或 Emulator）：一律建立 FirebaseCloudAdapter，
 *   絕不在連線失敗或權限拒絕時偷偷切換至 MockStorageAdapter。
 * - 當 CONFIG.DATA_PROVIDER === 'mock'（透過 ?env=mock 明確進入）：建立獨立本機開發測試環境。
 */

import { CONFIG } from '../config.js';
import {
  MockStorageAdapter,
  migrateV2ToV3State,
  migrateV3ToV4State,
  migrateV4ToV5State,
  mergeAttractionContent,
  syncInitialAttractionsContent
} from './mockStorageAdapter.js';
import { FirebaseCloudAdapter } from './firebaseAdapter.js';

function createAdapter() {
  if (CONFIG.DATA_PROVIDER === 'firebase') {
    return new FirebaseCloudAdapter({ useEmulator: CONFIG.USE_FIREBASE_EMULATOR });
  }
  return new MockStorageAdapter();
}

export const dataService = createAdapter();
export {
  MockStorageAdapter,
  FirebaseCloudAdapter,
  migrateV2ToV3State,
  migrateV3ToV4State,
  migrateV4ToV5State,
  mergeAttractionContent,
  syncInitialAttractionsContent
};
