/**
 * 網站集中設定參數（V3.0 Firebase Cloud Edition）
 *
 * 【環境明確隔離原則】
 * - 'firebase' ：正式 Firebase Cloud Firestore + Authentication 模式（失敗絕不靜默切換 Mock）
 * - 'emulator' ：本機 Firebase Auth / Firestore Emulator 測試模式（透過 ?env=emulator，僅限 localhost / 127.0.0.1）
 * - 'mock'     ：獨立本機 localStorage 開發測試環境（透過 ?env=mock 明確進入）
 */

function resolveRuntimeMode() {
  try {
    if (typeof window !== 'undefined' && window.location) {
      const params = new URLSearchParams(window.location.search);
      const env = (params.get('env') || '').trim().toLowerCase();
      const isLocalHost =
        window.location.hostname === 'localhost' ||
        window.location.hostname === '127.0.0.1';
      if (env === 'mock') return 'mock';
      if (env === 'emulator' && isLocalHost) return 'emulator';
      if (env === 'firebase') return 'firebase';
    }
  } catch {
    // Node.js 測試環境忽略 window.location
  }
  return 'firebase';
}

const RUNTIME_MODE = resolveRuntimeMode();

export const CONFIG = Object.freeze({
  APP_NAME: '中部3天2夜小旅行',
  APP_SUBTITLE: '台中・彰化・南投 親子冒險景點探索與投票',
  APP_VERSION: '3.0.3',
  SCHEMA_VERSION: 5,
  CONTENT_VERSION: 3,

  // 明確環境模式：'firebase' | 'emulator' | 'mock'（正式雲端絕不自動回落至 mock）
  RUNTIME_MODE,
  DATA_PROVIDER: RUNTIME_MODE === 'mock' ? 'mock' : 'firebase',
  USE_FIREBASE_EMULATOR: RUNTIME_MODE === 'emulator',
  STORAGE_KEY: 'family_trip_voting_v21',
  LEGACY_V2_STORAGE_KEY: 'family_trip_voting_phase1_v2',

  // V2.3/V3.0 智慧景點補全後端網址（選配，僅填公開 GAS Web App URL，絕不存放任何 API Key 或密鑰）
  GAS_ENRICHMENT_ENDPOINT: '',
  // 本機測試時可由管理者於後台設定，儲存於獨立鍵值（不含任何金鑰）
  GAS_ENDPOINT_STORAGE_KEY: 'family_trip_voting_gas_endpoint_v23',

  // 圖片上傳壓縮參數（對應獨立 Firestore 集合 attraction_images/{imageId}，每景點最多 2 張）
  IMAGE_UPLOAD_MAX_RAW_BYTES: 15 * 1024 * 1024, // 原始檔上限 15MB
  IMAGE_UPLOAD_MAX_DIMENSION: 800, // 長邊上限 800px（直圖與橫圖均適用）
  IMAGE_UPLOAD_MAX_WIDTH: 800, // 相容舊參數別名
  IMAGE_UPLOAD_MAX_BYTES: 110 * 1024, // 壓縮後實際解碼二進位硬性上限：110 × 1024 = 112,640 bytes
  IMAGE_UPLOAD_TARGET_BYTES: 110 * 1024, // 相容舊參數別名（112,640 bytes）
  IMAGE_UPLOAD_MAX_BASE64_CHARS: 150211, // Firestore Rules 硬性上限（23 字元前綴 + ceil(112640/3)*4 = 150,211 字元）
  MAX_UPLOADED_IMAGES_PER_ATTRACTION: 2,

  // 投票核心設定（集中管理）
  MAX_VOTES: 7,

  // 臺灣時區設定
  TIMEZONE: 'Asia/Taipei',
  TIMEZONE_LABEL: '臺灣時間 (UTC+8)',

  // 預設截止時間（首次初始化時以現在往後 7 天的 21:00 UTC+8 計算）
  DEFAULT_DEADLINE_DAYS_AHEAD: 7,
  DEFAULT_DEADLINE_HOUR_TAIPEI: 21,

  // 縣市清單（主篩選顯示：全部、台中、彰化、南投、其他）
  COUNTIES: ['台中市', '彰化縣', '南投縣', '其他中部縣市'],
  COUNTY_SHORT_LABELS: {
    '台中市': '台中',
    '彰化縣': '彰化',
    '南投縣': '南投',
    '其他中部縣市': '其他'
  },
  COUNTY_ORDER: {
    '台中市': 1,
    '彰化縣': 2,
    '南投縣': 3,
    '其他中部縣市': 4
  },

  // 室內外類型
  INDOOR_OUTDOOR_OPTIONS: ['室內', '戶外', '室內外皆有', '待查證'],

  // 景點類型
  CATEGORIES: [
    '主題樂園',
    '博物館與科普',
    '親子生態農莊',
    '室內遊樂與木育',
    '都會公園綠地',
    '觀光工廠與手作',
    '萌寵動物互動',
    '其他類型'
  ],

  // 適合度／便利性評等選項
  RATING_LEVELS: ['非常適合', '適合', '普通', '較不建議', '待查證'],
  CONVENIENCE_LEVELS: ['非常便利', '便利', '普通', '較不便', '待查證'],
  RAINY_DAY_LEVELS: ['非常適合（全室內）', '部分適合（含室內區）', '較不適合（以戶外為主）', '待查證'],

  // 預設標示文字
  UNVERIFIED_LABEL: '待查證',
  UNPROVIDED_LABEL: '尚未補充',

  // 防重複點擊冷卻時間（毫秒）
  SUBMIT_COOLDOWN_MS: 2000
});
