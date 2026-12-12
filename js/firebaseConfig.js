/**
 * Firebase Web SDK 公開設定（V3.0 Firebase Cloud Edition）
 *
 * 【安全說明】
 * - Firebase Web Config（apiKey, authDomain, projectId 等）屬於前端公開識別設定，
 *   真正的資料與管理權限完全由 Cloud Firestore Security Rules 強制執行。
 * - 本檔案絕不包含 Service Account 私密金鑰、OAuth Client Secret、Gemini API Key
 *   或任何後端機密憑證。
 * - 採用官方 Firebase Modular Web SDK 13.5.0（ES Modules CDN），相容純靜態網站與 GitHub Pages 子目錄。
 */

export const FIREBASE_SDK_VERSION = '13.5.0';

export const FIREBASE_CDN_URLS = Object.freeze({
  app: `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-app.js`,
  auth: `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-auth.js`,
  firestore: `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-firestore.js`
});

export const FIREBASE_WEB_CONFIG = Object.freeze({
  apiKey: 'AIzaSyBQXUVZSmTk6ExiJUhahH4p9606JWVqUbg',
  authDomain: 'family-trip-voting.firebaseapp.com',
  projectId: 'family-trip-voting',
  storageBucket: 'family-trip-voting.firebasestorage.app',
  messagingSenderId: '508677869291',
  appId: '1:508677869291:web:78b1cf34889f4f8a4af8ae'
});

export const FIREBASE_EMULATOR_CONFIG = Object.freeze({
  authUrl: 'http://127.0.0.1:9099',
  firestoreHost: '127.0.0.1',
  firestorePort: 8080
});
