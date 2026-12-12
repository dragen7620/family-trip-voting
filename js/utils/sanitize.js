/**
 * 安全文字與網址處理工具
 * 防止 XSS、HTML 注入與惡意連結（如 javascript:、data:）。
 */

/**
 * 將任意文字轉換為安全的 HTML 文字（避免 XSS）
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 清理純文字輸入（去除前後空白、移除不可見控制字元並限制長度）
 */
export function sanitizeText(value, maxLength = 300) {
  const cleaned = String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

/**
 * 驗證並淨化外部網址，只允許 http:// 與 https://
 * 若為空回傳空字串；若不合法回傳 null。
 */
export function sanitizeUrl(rawUrl) {
  const trimmed = sanitizeText(rawUrl, 500);
  if (!trimmed) return '';

  // 若使用者未填寫協定，不自動猜測不安全協定，但可提醒補上 https://
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * 正規化景點名稱供疑似重複比對（去除空白、全半形括號與標點、轉小寫）
 */
export function normalizeAttractionName(name) {
  return String(name ?? '')
    .toLowerCase()
    .replace(/[\s\-_・·,，。\.、()（）【】\[\]「」『』!！?？]/g, '');
}

/**
 * 判斷兩個景點名稱是否疑似重複
 */
export function isPotentiallyDuplicateName(inputName, existingName) {
  const a = normalizeAttractionName(inputName);
  const b = normalizeAttractionName(existingName);
  if (!a || !b || a.length < 2 || b.length < 2) return false;
  if (a === b) return true;
  if (a.length >= 3 && b.includes(a)) return true;
  if (b.length >= 3 && a.includes(b)) return true;

  // 計算共同連續二字詞（bigram）比例
  const bigramsA = new Set();
  for (let i = 0; i < a.length - 1; i++) bigramsA.add(a.slice(i, i + 2));
  const bigramsB = new Set();
  for (let i = 0; i < b.length - 1; i++) bigramsB.add(b.slice(i, i + 2));
  let overlap = 0;
  for (const bg of bigramsA) {
    if (bigramsB.has(bg)) overlap++;
  }
  const union = bigramsA.size + bigramsB.size - overlap;
  return union > 0 && overlap / union >= 0.5;
}
