/**
 * V3.0.2 圖片上傳、驗證與嚴格壓縮工具（支援手機相簿與桌機選檔）
 *
 * 設計考量：
 * 1. 僅允許安全圖片格式（JPEG / PNG / WebP），拒絕 SVG 或非圖片檔案避免 XSS。
 * 2. 長邊（width 與 height 取最大值）強制等比例縮放至 <= 800px，並以迭代品質／尺寸收斂壓縮為 JPEG，
 *    強制確保實際解碼二進位容量 <= 110 × 1024 = 112,640 bytes、Base64 DataURL <= 150,211 字元。
 * 3. 若圖片壓縮後仍超過上限，嚴格拒絕並拋出明確錯誤，絕不上傳超限資料。
 * 4. 區分使用者上傳的「實景照片（real）」與「AI 示意圖（ai）」，並要求確認具有圖片使用權。
 */

import { CONFIG } from '../config.js';

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp'
]);

export const AI_ILLUSTRATION_DISCLAIMER =
  'AI 生成之景點特色示意圖，非實景照片，實際設施以現場及官方資訊為準。';

export function formatBytes(bytes) {
  const num = Number(bytes) || 0;
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * 精確計算 Base64 DataURL 解碼後的實際二進位位元組數（扣除尾端 '=' padding）
 */
export function estimateDataUrlBinaryBytes(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.includes(',')) return 0;
  const base64 = (dataUrl.split(',')[1] || '').trim();
  if (!base64) return 0;
  let padding = 0;
  if (base64.endsWith('==')) padding = 2;
  else if (base64.endsWith('=')) padding = 1;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

/**
 * 驗證上傳圖片基本規格（可供前端與自動化測試共用）
 */
export function validateImageUploadInput({ mimeType, sizeBytes, imageType, hasUsageRightsConfirmed }) {
  const normalizedMime = String(mimeType || '').toLowerCase();
  if (!ALLOWED_IMAGE_MIME_TYPES.has(normalizedMime)) {
    throw new Error('僅支援上傳 JPG、PNG 或 WebP 格式的圖片檔案。');
  }
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    throw new Error('圖片檔案內容異常或為空檔案。');
  }
  if (sizeBytes > CONFIG.IMAGE_UPLOAD_MAX_RAW_BYTES) {
    throw new Error(`圖片原始檔案過大（上限 ${formatBytes(CONFIG.IMAGE_UPLOAD_MAX_RAW_BYTES)}），請先裁切或換張照片。`);
  }
  if (imageType !== 'real' && imageType !== 'ai') {
    throw new Error('請選擇圖片類型（實景照片或 AI 示意圖）。');
  }
  if (!hasUsageRightsConfirmed) {
    throw new Error('上傳前請先勾選確認您擁有此圖片的使用權（如自拍、合法授權或個人生成之 AI 示意圖）。');
  }
  return true;
}

/**
 * 驗證壓縮後的圖片 DataURL 與尺寸是否嚴格符合 110 KB（112,640 bytes）與長邊 <= 800px 規範
 */
export function validateCompressedImageOutput({ dataUrl, width, height }) {
  const maxDim = CONFIG.IMAGE_UPLOAD_MAX_DIMENSION || CONFIG.IMAGE_UPLOAD_MAX_WIDTH || 800;
  const maxBytes = CONFIG.IMAGE_UPLOAD_MAX_BYTES || CONFIG.IMAGE_UPLOAD_TARGET_BYTES || 112640;
  const maxBase64Chars = CONFIG.IMAGE_UPLOAD_MAX_BASE64_CHARS || 150211;

  if (typeof dataUrl !== 'string' || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(dataUrl)) {
    throw new Error('壓縮後圖片格式不符安全規範（僅支援 JPEG / PNG / WebP）。');
  }

  const binaryBytes = estimateDataUrlBinaryBytes(dataUrl);
  if (binaryBytes <= 0 || binaryBytes > maxBytes) {
    throw new Error(
      `壓縮後圖片實際容量為 ${binaryBytes.toLocaleString('en-US')} bytes，超過上限 ${maxBytes.toLocaleString('en-US')} bytes（110 KB），無法上傳，請改選較小圖片。`
    );
  }
  if (dataUrl.length > maxBase64Chars) {
    throw new Error(
      `壓縮後圖片 Base64 長度為 ${dataUrl.length.toLocaleString('en-US')} 字元，超過上限 ${maxBase64Chars.toLocaleString('en-US')} 字元，無法上傳。`
    );
  }
  const w = Number(width);
  const h = Number(height);
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w > maxDim || h > maxDim) {
    throw new Error(`壓縮後圖片尺寸（${width}×${height}）超過長邊 ${maxDim}px 上限，無法上傳。`);
  }

  return { binaryBytes, base64Length: dataUrl.length, width: w, height: h };
}

/**
 * 驗證圖片 URL 是否可安全存入景點 photos 陣列
 * 允許：相對路徑 ./assets/...、https://...、http://...、壓縮後安全 data:image/(jpeg|png|webp) 或系統 SVG
 */
export function isSafePhotoUrl(url) {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('./assets/images/')) return true;
  if (/^https?:\/\/[^\s<>"]+$/i.test(trimmed)) return true;
  if (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    const maxBytes = CONFIG.IMAGE_UPLOAD_MAX_BYTES || 112640;
    const maxBase64Chars = CONFIG.IMAGE_UPLOAD_MAX_BASE64_CHARS || 150211;
    const binaryBytes = estimateDataUrlBinaryBytes(trimmed);
    return binaryBytes > 0 && binaryBytes <= maxBytes && trimmed.length <= maxBase64Chars;
  }
  if (/^data:image\/svg\+xml;charset=UTF-8,/i.test(trimmed)) {
    // 僅允許系統內建安全 SVG（不含 <script 或事件屬性）
    const decoded = decodeURIComponent(trimmed.slice(trimmed.indexOf(',') + 1));
    if (/<script|on\w+\s*=|javascript:/i.test(decoded)) return false;
    return trimmed.length <= 40 * 1024;
  }
  return false;
}

/**
 * 等比例計算長邊限制後的目標寬高（橫圖與直圖皆保證 Math.max(w, h) <= maxDimension）
 */
export function computeBoundedDimensions(naturalWidth, naturalHeight, maxDimension = 800) {
  const w0 = Number(naturalWidth);
  const h0 = Number(naturalHeight);
  if (!Number.isFinite(w0) || !Number.isFinite(h0) || w0 <= 0 || h0 <= 0) {
    throw new Error('無法取得有效的圖片尺寸。');
  }
  const longest = Math.max(w0, h0);
  const scale = longest > maxDimension ? maxDimension / longest : 1;
  return {
    width: Math.max(1, Math.min(maxDimension, Math.round(w0 * scale))),
    height: Math.max(1, Math.min(maxDimension, Math.round(h0 * scale)))
  };
}

/**
 * 可測試之迭代壓縮收斂核心：
 * - 先將長邊壓至 <= 800px
 * - 依序調整 JPEG 品質與縮小長邊，確保實際解碼容量 <= 112,640 bytes 且 Base64 <= 150,211 字元
 * - 若所有步驟皆無法達標，強制拋錯絕不回傳超限圖片
 */
export function compressWithRenderer(renderJpegFn, naturalWidth, naturalHeight, options = {}) {
  const maxDim = options.maxDimension || options.maxWidth || CONFIG.IMAGE_UPLOAD_MAX_DIMENSION || 800;
  const maxBytes = options.maxBytes || options.targetBytes || CONFIG.IMAGE_UPLOAD_MAX_BYTES || 112640;
  const maxBase64Chars = options.maxBase64Chars || CONFIG.IMAGE_UPLOAD_MAX_BASE64_CHARS || 150211;
  const minDimension = options.minDimension || 240;

  let { width, height } = computeBoundedDimensions(naturalWidth, naturalHeight, maxDim);

  const initialQualities = [0.76, 0.66, 0.56, 0.46, 0.38];
  const shrinkQualities = [0.62, 0.50, 0.40, 0.32];

  let lastDataUrl = '';
  let lastBytes = 0;
  let lastQuality = initialQualities[0];

  // 第一階段：於初始長邊（<= 800px）嘗試多段品質收斂
  for (const q of initialQualities) {
    lastQuality = q;
    lastDataUrl = renderJpegFn(width, height, q);
    lastBytes = estimateDataUrlBinaryBytes(lastDataUrl);
    if (lastBytes > 0 && lastBytes <= maxBytes && lastDataUrl.length <= maxBase64Chars) {
      return { dataUrl: lastDataUrl, width, height, quality: q, compressedBytes: lastBytes, base64Length: lastDataUrl.length };
    }
  }

  // 第二階段：逐步等比例縮減長邊並重試壓縮，直至符合 112,640 bytes 或達最小安全尺寸
  let curLongEdge = Math.max(width, height);
  while (curLongEdge > minDimension) {
    const nextLongEdge = Math.max(minDimension, Math.round(curLongEdge * 0.8));
    if (nextLongEdge === curLongEdge) break;
    curLongEdge = nextLongEdge;
    ({ width, height } = computeBoundedDimensions(naturalWidth, naturalHeight, curLongEdge));

    for (const q of shrinkQualities) {
      lastQuality = q;
      lastDataUrl = renderJpegFn(width, height, q);
      lastBytes = estimateDataUrlBinaryBytes(lastDataUrl);
      if (lastBytes > 0 && lastBytes <= maxBytes && lastDataUrl.length <= maxBase64Chars) {
        return { dataUrl: lastDataUrl, width, height, quality: q, compressedBytes: lastBytes, base64Length: lastDataUrl.length };
      }
    }
  }

  throw new Error(
    `圖片壓縮失敗：壓縮後仍為 ${lastBytes.toLocaleString('en-US')} bytes（上限 ${maxBytes.toLocaleString('en-US')} bytes / 110 KB），禁止上傳超限檔案，請改選較小圖片。`
  );
}

/**
 * 在瀏覽器中將上傳的 File 等比例縮小並壓縮為小型 JPEG DataURL（嚴格 <= 800px 長邊、<= 112,640 bytes）
 */
export async function compressImageFile(file, options = {}) {
  if (!file) throw new Error('請選擇圖片檔案。');
  const mime = String(file.type || '').toLowerCase();
  if (!ALLOWED_IMAGE_MIME_TYPES.has(mime)) {
    throw new Error('僅支援 JPG、PNG 或 WebP 圖片檔案。');
  }
  if (file.size > CONFIG.IMAGE_UPLOAD_MAX_RAW_BYTES) {
    throw new Error(`圖片大小超過 ${formatBytes(CONFIG.IMAGE_UPLOAD_MAX_RAW_BYTES)} 上限。`);
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('無法讀取此圖片檔案，請更換其他圖片。'));
      el.src = objectUrl;
    });

    const naturalWidth = img.naturalWidth || img.width;
    const naturalHeight = img.naturalHeight || img.height;
    if (!naturalWidth || !naturalHeight) throw new Error('無法取得圖片尺寸。');

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('您的瀏覽器不支援圖片壓縮畫布。');

    const renderJpeg = (w, h, quality) => {
      canvas.width = w;
      canvas.height = h;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      return canvas.toDataURL('image/jpeg', quality);
    };

    const result = compressWithRenderer(renderJpeg, naturalWidth, naturalHeight, options);
    validateCompressedImageOutput({
      dataUrl: result.dataUrl,
      width: result.width,
      height: result.height
    });

    return {
      ...result,
      originalBytes: file.size,
      fileName: file.name || 'uploaded-photo.jpg'
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * 依據壓縮結果與圖片類型建立標準照片物件（強制檢查 112,640 bytes 與長邊 <= 800px）
 */
export function buildUploadedPhotoRecord({
  dataUrl,
  attractionName,
  imageType,
  uploaderName,
  width,
  height,
  compressedBytes,
  hasUsageRightsConfirmed
}) {
  const actualBytes = estimateDataUrlBinaryBytes(dataUrl);
  validateImageUploadInput({
    mimeType: 'image/jpeg',
    sizeBytes: actualBytes || compressedBytes || 0,
    imageType,
    hasUsageRightsConfirmed
  });

  const safeW = Number.isInteger(Number(width)) && Number(width) > 0 ? Number(width) : 800;
  const safeH = Number.isInteger(Number(height)) && Number(height) > 0 ? Number(height) : 500;
  const checked = validateCompressedImageOutput({ dataUrl, width: safeW, height: safeH });

  const isAi = imageType === 'ai';
  const sizeNote = `前端自動縮放至 ${checked.width}×${checked.height} JPEG（${formatBytes(checked.binaryBytes)}）`;

  return {
    url: dataUrl,
    width: checked.width,
    height: checked.height,
    compressedBytes: checked.binaryBytes,
    caption: isAi
      ? `${attractionName || '景點'}特色示意圖（使用者上傳 AI 示意圖，非實景照片）`
      : `${attractionName || '景點'}實景照片（參與者上傳）`,
    imageType,
    isPlaceholder: false,
    source: isAi
      ? `參與者（${uploaderName || '旅伴'}）上傳之 AI 生成示意圖（已確認使用權）`
      : `參與者（${uploaderName || '旅伴'}）上傳之實景照片（已確認使用權）`,
    author: uploaderName || '參與者提供',
    license: '參與者確認具使用權供本次旅遊規劃使用',
    modifications: sizeNote,
    ...(isAi ? { disclaimer: AI_ILLUSTRATION_DISCLAIMER } : {})
  };
}
