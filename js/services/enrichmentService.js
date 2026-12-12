/**
 * V2.3 智慧景點推薦與圖文自動補全服務
 *
 * 【雙模式真實網路架構（零成本、免綁信用卡）】
 * 1. 免金鑰公開 API 直連模式（無須設定後端即可立即運作）：
 *    - 透過 CORS 友善的「中文維基百科 API」搜尋候選景點、比對縣市與摘要（保留 CC BY-SA 4.0 署名與連結）。
 *    - 透過 CORS 友善的「Wikimedia Commons API」搜尋合法 CC 授權真實景點照片（過濾無關圖檔並保留作者、授權條款與原始頁面）。
 *    - 若無合法真實照片，自動依景點類型產生美觀原創「圖示式封面（icon_cover）」，絕不冒充真實照或 AI 示意圖。
 * 2. 進階 Google Apps Script（GAS）安全後端模式（選配，由管理者設定公開 Web App 網址，不含任何 API Key）：
 *    - 同步整合：受白名單保護的官網／網誌 Metadata/OG/JSON-LD 擷取 + OpenStreetMap Nominatim 地址查詢（遵守節流）+ Gemini 免費文字整理。
 *    - 預留 Firebase ID Token 傳遞介面（絕不使用前端硬編碼 APP_SECRET 充當安全驗證）。
 *    - 若 GAS 離線、未設定或 Gemini 免費額度已滿（HTTP 429），自動降級為模式 1（公開 API + 手動補充），絕不轉為付費呼叫。
 *
 * 【誠實不虛構守則】
 * - 絕不以假資料或硬編碼充當真實搜尋結果。
 * - 所有未從真實資料確認的欄位（如門票、營業時間、推車友善、各年齡適合度）一律標示「待查證」。
 */

import { CONFIG } from '../config.js';
import { sanitizeText, sanitizeUrl } from '../utils/sanitize.js';
import { buildIconCoverPhotos } from '../utils/placeholder.js';

const COUNTY_KEYWORDS = [
  { county: '台中市', keywords: ['台中', '臺中', '后里', '大里', '潭子', '北區', '西屯', '北屯', '西區', '南屯', '沙鹿', '清水', '梧棲', '霧峰', '新社', '東勢', '谷關', '麗寶', '科博館', '高美'] },
  { county: '彰化縣', keywords: ['彰化', '鹿港', '溪州', '埤頭', '線西', '員林', '田尾', '社頭', '二水', '芳苑', '王功', '八卦山', '扇形車庫', '穀堡', '緞帶王', '卷木'] },
  { county: '南投縣', keywords: ['南投', '埔里', '魚池', '日月潭', '草屯', '竹山', '鹿谷', '集集', '清境', '仁愛', '名間', '水里', '信義', '溪頭', '杉林溪', '九九峰', '妮娜', '半山夢工廠'] }
];

const CATEGORY_KEYWORDS = [
  { category: '主題樂園', keywords: ['樂園', '遊樂園', '水上樂園', '馬拉灣', '摩天輪', '雲霄飛車', '主題園區'] },
  { category: '博物館與科普', keywords: ['博物館', '美術館', '科博館', '天文館', '故事館', '展覽館', '科學館', '歷史館', '紀念館', '文化館'] },
  { category: '親子生態農莊', keywords: ['農莊', '農場', '牧場', '生態園區', '濕地', '森林遊樂區', '植物園', '採果', '露營'] },
  { category: '室內遊樂與木育', keywords: ['親子館', '木育', '室內樂園', '球池', '溜滑梯', '氣墊', '兒童館', '探索館'] },
  { category: '都會公園綠地', keywords: ['公園', '綠園道', '步道', '河濱', '親水', '草坪', '廣場', '老街', '車庫', '遊客中心'] },
  { category: '觀光工廠與手作', keywords: ['觀光工廠', '工廠', 'DIY', 'diy', '手作', '烘焙', '城堡', '夢工廠', '文創園區', '酒廠', '茶廠'] },
  { category: '萌寵動物互動', keywords: ['動物', '水豚', '梅花鹿', '羊駝', '萌寵', '動物園', '鳥園', '餵食'] }
];

const INDOOR_KEYWORDS = ['室內', '博物館', '美術館', '觀光工廠', '夢工廠', '親子館', '木育', '百貨', '購物中心', '水族館'];
const OUTDOOR_KEYWORDS = ['公園', '農場', '農莊', '生態', '牧場', '步道', '濕地', '湖', '瀑布', '山', '吊橋', '老街'];

// 前端記憶體快取（避免短時間重複查詢同一關鍵字）
const CLIENT_CACHE = new Map();
const CLIENT_CACHE_TTL_MS = 10 * 60 * 1000;

/**
 * 取得今日臺灣日期（YYYY-MM-DD）
 */
export function getTodayTaipeiDate() {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: CONFIG.TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date());
    const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    return `${map.year}-${map.month}-${map.day}`;
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

/**
 * 取得目前設定之 GAS 後端公開網址（不含任何金鑰）
 */
export function getConfiguredGasEndpoint() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const saved = window.localStorage.getItem(CONFIG.GAS_ENDPOINT_STORAGE_KEY) || '';
      if (saved.trim()) return saved.trim();
    }
  } catch {
    // 忽略本機存取限制
  }
  return CONFIG.GAS_ENRICHMENT_ENDPOINT || '';
}

/**
 * 儲存 GAS 後端公開網址（僅限 https://script.google.com/... 或清空，絕不存金鑰）
 */
export function setConfiguredGasEndpoint(rawUrl) {
  const cleaned = sanitizeText(rawUrl || '', 500);
  if (!cleaned) {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(CONFIG.GAS_ENDPOINT_STORAGE_KEY);
    }
    return '';
  }
  const safe = sanitizeUrl(cleaned);
  if (!safe || !/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/i.test(safe)) {
    throw new Error('GAS 網址格式須為 https://script.google.com/macros/s/.../exec');
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(CONFIG.GAS_ENDPOINT_STORAGE_KEY, safe);
  }
  return safe;
}

/**
 * 基礎文字與網址解析（離線可用，同步規則輔助）
 */
export function parseRawRecommendationInput(rawInput) {
  const text = sanitizeText(rawInput, 1200);
  if (!text) {
    throw new Error('請先輸入景點名稱、關鍵字、推薦文字，或貼上官網／遊記／Google Maps 網址。');
  }

  if (/(?:javascript|vbscript|data):/i.test(text)) {
    throw new Error('偵測到不安全的連結協定，僅允許 http:// 或 https:// 網址。');
  }

  const urlRegex = /https?:\/\/[^\s<>"{}|\\^`[\]]+/gi;
  const rawUrls = text.match(urlRegex) || [];
  const validUrls = [];
  for (const u of rawUrls) {
    const clean = sanitizeUrl(u);
    if (clean && !validUrls.includes(clean)) validUrls.push(clean);
  }

  let googleMapsUrl = '';
  let officialUrl = '';
  let blogUrl = '';

  for (const url of validUrls) {
    const lower = url.toLowerCase();
    if (
      lower.includes('google.com/maps') ||
      lower.includes('maps.google.') ||
      lower.includes('maps.app.goo.gl') ||
      lower.includes('goo.gl/maps')
    ) {
      if (!googleMapsUrl) googleMapsUrl = url;
    } else if (
      lower.includes('pixnet.net') ||
      lower.includes('blogspot.') ||
      lower.includes('wordpress.') ||
      lower.includes('medium.com') ||
      lower.includes('abic.com.tw') ||
      lower.includes('walkerland') ||
      lower.includes('popdaily') ||
      lower.includes('klook.com') ||
      lower.includes('kkday.com') ||
      lower.includes('blog') ||
      lower.includes('travel')
    ) {
      if (!blogUrl) blogUrl = url;
    } else if (!officialUrl) {
      officialUrl = url;
    } else if (!blogUrl) {
      blogUrl = url;
    }
  }

  const textWithoutUrls = text.replace(urlRegex, ' ').replace(/\s+/g, ' ').trim();

  let guessedName = '';
  if (textWithoutUrls) {
    const firstPart = textWithoutUrls.split(/[\r\n，,。!！?？]/)[0].trim();
    guessedName = sanitizeText(firstPart, 60);
  } else if (validUrls.length > 0) {
    try {
      const parsed = new URL(validUrls[0]);
      const segs = parsed.pathname.split('/').filter(Boolean);
      const lastSeg = decodeURIComponent(segs[segs.length - 1] || '');
      const cleanSeg = sanitizeText(lastSeg.replace(/[-_]+/g, ' ').replace(/\.(html?|php)$/i, ''), 50);
      guessedName = cleanSeg && !/^[0-9a-zA-Z]{1,6}$/.test(cleanSeg) ? cleanSeg : `${parsed.hostname} 推薦景點`;
    } catch {
      guessedName = '推薦新景點';
    }
  }

  const county = inferCountyFromText(textWithoutUrls) || '';
  const category = inferCategoryFromText(textWithoutUrls) || '其他類型';
  const indoorOutdoor = inferIndoorOutdoorFromText(textWithoutUrls) || CONFIG.UNVERIFIED_LABEL;

  return {
    rawText: text,
    textWithoutUrls,
    validUrls,
    guessedName: guessedName || '推薦新景點',
    county,
    category,
    indoorOutdoor,
    googleMapsUrl,
    officialUrl,
    blogUrl
  };
}

export function inferCountyFromText(text) {
  const s = String(text || '');
  for (const item of COUNTY_KEYWORDS) {
    if (item.keywords.some((kw) => s.includes(kw))) return item.county;
  }
  return '';
}

export function inferCategoryFromText(text) {
  const s = String(text || '');
  for (const item of CATEGORY_KEYWORDS) {
    if (item.keywords.some((kw) => s.includes(kw))) return item.category;
  }
  return '其他類型';
}

export function inferIndoorOutdoorFromText(text) {
  const s = String(text || '');
  const hasIn = INDOOR_KEYWORDS.some((kw) => s.includes(kw));
  const hasOut = OUTDOOR_KEYWORDS.some((kw) => s.includes(kw));
  if (hasIn && hasOut) return '室內外皆有';
  if (hasIn) return '室內';
  if (hasOut) return '戶外';
  return CONFIG.UNVERIFIED_LABEL;
}

/**
 * 計算候選景點與使用者查詢的吻合分數（景點名稱、縣市與地址比對，避免同名或錯配）
 */
export function scoreCandidateMatch(candidate, queryTerm, preferredCounty = '') {
  const q = String(queryTerm || '').toLowerCase().replace(/\s+/g, '');
  const title = String(candidate?.title || '').toLowerCase().replace(/\s+/g, '');
  const summary = String(candidate?.summary || candidate?.extract || candidate?.address || '').toLowerCase();
  const candCounty = String(candidate?.county || '');

  let score = 0;
  if (!title) return -10;

  if (q && title === q) score += 100;
  else if (q && (title.includes(q) || q.includes(title))) score += 65;
  else if (q) {
    // 計算字元重疊率
    const chars = [...new Set(q.split(''))];
    const hit = chars.filter((ch) => title.includes(ch)).length;
    score += Math.round((hit / Math.max(1, chars.length)) * 40);
  }

  // 縣市吻合加權（中部優先，避免撞名到外縣市或國外地點）
  if (preferredCounty && candCounty === preferredCounty) {
    score += 35;
  } else if (preferredCounty && candCounty && candCounty !== preferredCounty && candCounty !== '其他中部縣市') {
    score -= 25;
  } else if (['台中市', '彰化縣', '南投縣'].includes(candCounty)) {
    score += 18;
  }

  // 台灣景點特徵加權
  if (/台灣|臺灣|台中|臺中|彰化|南投/.test(summary + title)) {
    score += 12;
  }
  // 明顯非地點條目降權
  if (/消歧義|列表|電視劇|專輯|電影|人物/.test(title + summary.slice(0, 60))) {
    score -= 40;
  }

  return score;
}

function stripHtmlTags(raw) {
  return String(raw || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTaiwanAddressSnippet(text) {
  const s = String(text || '').replace(/臺/g, '台');
  const m = s.match(/((?:台中市|彰化縣|南投縣)[^\s，。、；（）()]{3,35}(?:路|街|巷|道|號)[^\s，。、；（）()]{0,12})/);
  return m ? sanitizeText(m[1], 120) : '';
}

function extractDistrictFromText(text) {
  const m = String(text || '').match(/(?:台中市|臺中市|彰化縣|南投縣)\s*([\u4e00-\u9fa5]{1,3}(?:區|鎮|鄉|市))/);
  return m ? m[1] : '';
}

/**
 * 免費公開 API #1：直接查詢中文維基百科（支援瀏覽器 CORS origin=*）
 */
async function fetchWikipediaCandidatesDirect(queryTerm, preferredCounty, fetchImpl) {
  if (!queryTerm || queryTerm.length < 2) return [];
  const searchQuery = preferredCounty && !queryTerm.includes(preferredCounty.slice(0, 2))
    ? `${queryTerm} ${preferredCounty.slice(0, 2)}`
    : queryTerm;

  const trySearch = async (qStr) => {
    const url = `https://zh.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(qStr)}&srlimit=5&format=json&origin=*`;
    const res = await fetchImpl(url);
    if (!res.ok) return [];
    const data = await res.json();
    return data?.query?.search || [];
  };

  let hits = await trySearch(searchQuery);
  if (hits.length === 0 && searchQuery !== queryTerm) {
    hits = await trySearch(queryTerm);
  }
  if (hits.length === 0) return [];

  const titles = hits.slice(0, 4).map((h) => h.title).join('|');
  const detailUrl = `https://zh.wikipedia.org/w/api.php?action=query&prop=extracts|info|coordinates&exintro=1&explaintext=1&exchars=450&inprop=url&titles=${encodeURIComponent(titles)}&format=json&origin=*`;
  let pagesByTitle = {};
  try {
    const dRes = await fetchImpl(detailUrl);
    if (dRes.ok) {
      const dData = await dRes.json();
      const pages = dData?.query?.pages || {};
      for (const key of Object.keys(pages)) {
        const p = pages[key];
        if (p?.title) pagesByTitle[p.title] = p;
      }
    }
  } catch {
    // 僅用搜尋摘要降級
  }

  return hits.slice(0, 4).map((h) => {
    const p = pagesByTitle[h.title] || {};
    const extract = sanitizeText(p.extract || stripHtmlTags(h.snippet || ''), 450);
    const fullText = `${h.title} ${extract}`;
    const county = inferCountyFromText(fullText) || preferredCounty || '';
    const district = extractDistrictFromText(fullText);
    const address = extractTaiwanAddressSnippet(fullText);
    const coord = Array.isArray(p.coordinates) ? p.coordinates[0] : null;
    const googleMapsUrl = coord && coord.lat && coord.lon
      ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${coord.lat},${coord.lon}`)}`
      : '';

    const item = {
      source: 'wikipedia',
      title: sanitizeText(h.title, 80),
      county,
      district,
      address,
      extract,
      summary: extract.slice(0, 110),
      url: sanitizeUrl(p.fullurl || `https://zh.wikipedia.org/wiki/${encodeURIComponent(h.title)}`) || '',
      googleMapsUrl,
      license: 'CC BY-SA 4.0（維基百科）'
    };
    item.matchScore = scoreCandidateMatch(item, queryTerm, preferredCounty);
    return item;
  }).sort((a, b) => b.matchScore - a.matchScore);
}

/**
 * 免費公開 API #2：直接查詢 Wikimedia Commons 合法授權實景照片（支援瀏覽器 CORS origin=*）
 * 嚴格篩選：僅收錄具明確自由授權（CC / Public Domain / Attribution）且檔名／描述與景點相關之點陣圖。
 */
async function fetchWikimediaPhotosDirect(queryTerm, countyHint, fetchImpl) {
  if (!queryTerm || queryTerm.length < 2) return [];

  const q = encodeURIComponent(`${queryTerm} filetype:bitmap`);
  const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrlimit=8&gsrsearch=${q}&prop=imageinfo&iiprop=url|extmetadata|mime&iiurlwidth=1000&format=json&origin=*`;

  let data;
  try {
    const res = await fetchImpl(url);
    if (!res.ok) return [];
    data = await res.json();
  } catch {
    return [];
  }

  const pages = data?.query?.pages || {};
  const keyTokens = queryTerm
    .replace(/(風景區|觀光工廠|遊樂區|休閒農場|國家公園)/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  const coreKeyword = queryTerm.slice(0, Math.min(4, queryTerm.length));

  const photos = [];
  for (const k of Object.keys(pages)) {
    const page = pages[k];
    const info = Array.isArray(page?.imageinfo) ? page.imageinfo[0] : null;
    if (!info) continue;

    const mime = String(info.mime || '').toLowerCase();
    if (mime !== 'image/jpeg' && mime !== 'image/png' && mime !== 'image/webp') continue;

    const meta = info.extmetadata || {};
    const license = stripHtmlTags(meta.LicenseShortName?.value || '');
    if (!license || !/(CC|Public domain|Attribution|PD)/i.test(license)) continue;

    const fileTitle = String(page.title || '');
    const imgDesc = stripHtmlTags(meta.ImageDescription?.value || '');
    const haystack = `${fileTitle} ${imgDesc}`;

    // 基本相關性比對（避免抓到完全無關的地圖、Logo 或他地圖片）
    if (/\.svg|logo|icon|map\b|flag|seal/i.test(fileTitle)) continue;
    const isRelevant =
      haystack.includes(coreKeyword) ||
      keyTokens.some((tok) => haystack.includes(tok)) ||
      (countyHint && haystack.includes(countyHint.slice(0, 2)));
    if (!isRelevant) continue;

    const thumbUrl = sanitizeUrl(info.thumburl || info.url || '');
    const sourcePage = sanitizeUrl(info.descriptionurl || '');
    const licenseUrl = sanitizeUrl(meta.LicenseUrl?.value || '');
    if (!thumbUrl) continue;

    const author = sanitizeText(stripHtmlTags(meta.Artist?.value || 'Wikimedia Commons 貢獻者'), 80) || 'Wikimedia Commons 貢獻者';
    photos.push({
      url: thumbUrl,
      caption: sanitizeText(`${queryTerm} 實景照片（Wikimedia Commons）`, 100),
      imageType: 'real',
      isPlaceholder: false,
      source: 'Wikimedia Commons',
      author,
      license,
      licenseUrl: licenseUrl || '',
      sourcePage: sourcePage || '',
      modifications: '透過 Wikimedia Commons 公開縮圖 API 載入（寬度 1000px）'
    });
  }

  return photos.slice(0, 4);
}

/**
 * 選配呼叫 Google Apps Script 安全後端（包含 Firebase ID Token 預留參數；失敗即自動降級）
 */
async function tryCallGasBackend({ endpoint, inputText, selectedTitle, preferredCounty, firebaseIdToken, fetchImpl }) {
  if (!endpoint) return { ok: false, reason: '未設定 GAS 後端網址' };

  try {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 14000) : null;

    const res = await fetchImpl(endpoint, {
      method: 'POST',
      // 使用 text/plain 避免觸發瀏覽器 CORS preflight（GAS 不支援自訂 OPTIONS 回應）
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'enrich',
        inputText,
        selectedTitle: selectedTitle || '',
        preferredCounty: preferredCounty || '',
        firebaseIdToken: firebaseIdToken || ''
      }),
      signal: controller ? controller.signal : undefined
    });

    if (timer) clearTimeout(timer);
    if (!res.ok) {
      return { ok: false, reason: `GAS 後端回應 HTTP ${res.status}` };
    }
    const json = await res.json();
    if (!json || !json.ok) {
      return { ok: false, reason: json?.error || 'GAS 後端未能完成查詢' };
    }
    return { ok: true, data: json };
  } catch (err) {
    return { ok: false, reason: err?.name === 'AbortError' ? 'GAS 連線逾時' : '無法連線至 GAS 後端' };
  }
}

function buildEmptyUnverifiedDraft(parsed, verifiedDate) {
  const U = CONFIG.UNVERIFIED_LABEL;
  const name = parsed.guessedName;
  const county = parsed.county || '台中市';
  const category = parsed.category || '其他類型';

  return {
    name,
    county,
    district: U,
    address: U,
    category,
    indoorOutdoor: parsed.indoorOutdoor || U,
    shortFeature: parsed.textWithoutUrls && parsed.textWithoutUrls !== name
      ? sanitizeText(parsed.textWithoutUrls, 90)
      : U,
    familyHighlight: U,
    highlights: parsed.textWithoutUrls && parsed.textWithoutUrls !== name
      ? sanitizeText(parsed.textWithoutUrls, 400)
      : U,
    mainFacilities: U,
    suitability2to5: U,
    suitability6to8: U,
    suitability9to12: U,
    drivingConvenience: U,
    parkingConvenience: U,
    diningConvenience: U,
    strollerFriendly: U,
    rainyDayFriendly: U,
    suggestedDuration: U,
    ticketPrice: U,
    openingHours: U,
    parkingInfo: U,
    inParkDining: U,
    nearbyDining: U,
    officialUrl: parsed.officialUrl || '',
    googleMapsUrl: parsed.googleMapsUrl || '',
    blogUrl: parsed.blogUrl || '',
    recommendReason: parsed.textWithoutUrls ? sanitizeText(parsed.textWithoutUrls, 400) : '',
    extraNotes: '',
    verifiedDate,
    sourceUrls: [...parsed.validUrls],
    dataAttribution: '',
    photos: buildIconCoverPhotos({ name, county, category }),
    photoAttribution: '系統依景點類型自動產生之圖示式封面（非實景照片）'
  };
}

/**
 * 同步基礎預覽（供離線／直接發布或快速降級時使用，絕不假裝已上網查證）
 */
export function buildOfflineFallbackPreview(rawInput, reasonNotice = '') {
  const parsed = parseRawRecommendationInput(rawInput);
  const verifiedDate = CONFIG.UNVERIFIED_LABEL;
  const draft = buildEmptyUnverifiedDraft(parsed, verifiedDate);

  const recognizedFields = [];
  if (parsed.guessedName) recognizedFields.push('景點名稱（輸入擷取）');
  if (parsed.county) recognizedFields.push(`所在縣市（${parsed.county}）`);
  if (parsed.category !== '其他類型') recognizedFields.push(`景點類型（${parsed.category}）`);
  if (parsed.googleMapsUrl) recognizedFields.push('Google Maps 連結');
  if (parsed.blogUrl) recognizedFields.push('網友遊記連結');
  if (parsed.officialUrl) recognizedFields.push('官方網站連結');

  return {
    mode: 'offline_manual_fallback',
    modeBadge: '手動補充模式（未取得線上資料）',
    modeNotice: reasonNotice || '尚未取得線上公開資料，已依您的輸入先填入基本項目；未確認欄位皆標示為「待查證」，您可自由修改或上傳圖片後上架。',
    recognizedFields,
    candidates: [],
    availableRealPhotos: [],
    verifiedDate,
    sourceNotes: [],
    draft
  };
}

/**
 * V2.3 主入口：真實網路智慧搜尋與景點圖文自動補全
 *
 * @param {string} rawInput 使用者輸入文字或網址
 * @param {object} options
 * @param {string} [options.selectedTitle] 使用者從多候選清單中點選的精準景點名稱
 * @param {string} [options.preferredCounty] 使用者偏好的縣市
 * @param {function} [options.onProgress] 進度回呼 ({ step, label })
 * @param {string} [options.gasEndpoint] 覆寫 GAS 後端網址（預設讀取設定）
 * @param {string} [options.firebaseIdToken] 第三階段傳入的 Firebase ID Token
 * @param {function} [options.fetchImpl] 供自動化測試注入 fetch
 * @param {boolean} [options.offlineOnly] 若為 true 則不發送外部網路請求
 */
export async function analyzeRecommendationInput(rawInput, options = {}) {
  const parsed = parseRawRecommendationInput(rawInput);
  const notify = (step, label) => {
    if (typeof options.onProgress === 'function') {
      options.onProgress({ step, label });
    }
  };

  if (options.offlineOnly) {
    return buildOfflineFallbackPreview(rawInput);
  }

  const fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
  if (!fetchImpl) {
    return buildOfflineFallbackPreview(rawInput, '目前執行環境不支援網路請求，已切換為手動補充模式。');
  }

  const selectedTitle = sanitizeText(options.selectedTitle || '', 80);
  const preferredCounty = sanitizeText(options.preferredCounty || parsed.county || '', 20);
  const queryTerm = selectedTitle || parsed.guessedName;
  const gasEndpoint = options.gasEndpoint !== undefined ? options.gasEndpoint : getConfiguredGasEndpoint();

  const cacheKey = `${gasEndpoint}|${parsed.rawText}|${selectedTitle}|${preferredCounty}`;
  const cached = CLIENT_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.savedAt < CLIENT_CACHE_TTL_MS) {
    return structuredClone(cached.result);
  }

  const todayDate = getTodayTaipeiDate();
  const draft = buildEmptyUnverifiedDraft(parsed, todayDate);
  const recognizedFields = [];
  const sourceNotes = [];
  let candidates = [];
  let realPhotos = [];
  let mode = 'public_live_search';
  let modeBadge = '公開資料即時補全（免金鑰・零費用）';
  let modeNotice = '';

  notify('parsing', '正在解析您輸入的景點名稱與網址…');

  // 路徑 A：若有設定 GAS 後端，優先嘗試 GAS（含白名單網頁擷取 + OSM 地址 + Gemini 免費文字整理）
  let gasSucceeded = false;
  if (gasEndpoint) {
    notify('searching', '正在透過安全後端查詢公開景點資料與地址…');
    const gasRes = await tryCallGasBackend({
      endpoint: gasEndpoint,
      inputText: parsed.rawText,
      selectedTitle,
      preferredCounty,
      firebaseIdToken: options.firebaseIdToken || '',
      fetchImpl
    });

    if (gasRes.ok && gasRes.data) {
      gasSucceeded = true;
      const d = gasRes.data;
      notify('synthesizing', d.geminiUsed ? '正在整理繁體中文景點介紹（Gemini 免費方案）…' : '正在整理公開資料欄位…');

      const fields = d.structuredFields || {};
      const applyIfValid = (key, val) => {
        if (val && val !== CONFIG.UNVERIFIED_LABEL && val !== CONFIG.UNPROVIDED_LABEL) {
          draft[key] = val;
        }
      };

      applyIfValid('name', fields.name);
      if (CONFIG.COUNTIES.includes(fields.county)) draft.county = fields.county;
      applyIfValid('district', fields.district);
      applyIfValid('address', fields.address);
      if (CONFIG.CATEGORIES.includes(fields.category)) draft.category = fields.category;
      if (CONFIG.INDOOR_OUTDOOR_OPTIONS.includes(fields.indoorOutdoor)) draft.indoorOutdoor = fields.indoorOutdoor;
      applyIfValid('shortFeature', fields.shortFeature);
      applyIfValid('familyHighlight', fields.familyHighlight);
      applyIfValid('highlights', fields.highlights);
      applyIfValid('mainFacilities', fields.mainFacilities);
      applyIfValid('suitability2to5', fields.suitability2to5);
      applyIfValid('suitability6to8', fields.suitability6to8);
      applyIfValid('suitability9to12', fields.suitability9to12);
      applyIfValid('drivingConvenience', fields.drivingConvenience);
      applyIfValid('parkingConvenience', fields.parkingConvenience);
      applyIfValid('diningConvenience', fields.diningConvenience);
      applyIfValid('strollerFriendly', fields.strollerFriendly);
      applyIfValid('rainyDayFriendly', fields.rainyDayFriendly);
      applyIfValid('suggestedDuration', fields.suggestedDuration);
      applyIfValid('ticketPrice', fields.ticketPrice);
      applyIfValid('openingHours', fields.openingHours);
      applyIfValid('parkingInfo', fields.parkingInfo);
      applyIfValid('inParkDining', fields.inParkDining);
      applyIfValid('nearbyDining', fields.nearbyDining);
      if (fields.officialUrl && !draft.officialUrl) draft.officialUrl = fields.officialUrl;
      if (fields.googleMapsUrl && !draft.googleMapsUrl) draft.googleMapsUrl = fields.googleMapsUrl;
      if (fields.blogUrl && !draft.blogUrl) draft.blogUrl = fields.blogUrl;

      draft.verifiedDate = d.verifiedDate || todayDate;
      candidates = Array.isArray(d.candidates) ? d.candidates : [];
      realPhotos = Array.isArray(d.photos) ? d.photos : [];

      if (d.selectedEvidence?.wikipedia?.url) {
        draft.sourceUrls.push(d.selectedEvidence.wikipedia.url);
        sourceNotes.push(`中文維基百科（CC BY-SA 4.0）：${d.selectedEvidence.wikipedia.title}`);
      }
      if (d.selectedEvidence?.osm?.address) {
        sourceNotes.push('OpenStreetMap Nominatim 地址資料（© OpenStreetMap contributors）');
      }
      if (Array.isArray(d.selectedEvidence?.fetchedPages) && d.selectedEvidence.fetchedPages.length > 0) {
        d.selectedEvidence.fetchedPages.forEach((p) => {
          sourceNotes.push(`白名單網頁 Metadata：${p.title || p.url}`);
        });
      }
      if (Array.isArray(d.selectedEvidence?.skippedUrls) && d.selectedEvidence.skippedUrls.length > 0) {
        d.selectedEvidence.skippedUrls.forEach((sk) => {
          sourceNotes.push(`未自動抓取之網址（已保留連結）：${sk.skippedReason}`);
        });
      }

      if (d.geminiUsed) {
        mode = 'gas_gemini_free';
        modeBadge = `GAS + Gemini 免費整理（${d.geminiModel || '免費文字模型'}）`;
        modeNotice = '已透過安全後端整合公開資料並以 Gemini 免費方案整理欄位；未出現在資料中的項目一律標示「待查證」，絕不虛構。';
      } else {
        mode = 'gas_public_fallback';
        modeBadge = 'GAS 公開資料補全（已自動降級）';
        modeNotice = `${d.geminiFallbackReason || 'Gemini 免費方案暫不可用'} 已自動降級改用公開資料整理，所有欄位均可手動修改。`;
      }
    } else {
      sourceNotes.push(`安全後端未回應（${gasRes.reason}），已自動降級為前端免費公開資料搜尋。`);
    }
  }

  // 路徑 B：未設定 GAS 或 GAS 降級時，直接以瀏覽器呼叫免費 CORS 公開 API（中文維基百科 + Wikimedia Commons）
  if (!gasSucceeded) {
    notify('searching', '正在搜尋中文維基百科公開景點資料…');
    let wikiCandidates = [];
    try {
      wikiCandidates = await fetchWikipediaCandidatesDirect(queryTerm, preferredCounty, fetchImpl);
    } catch {
      wikiCandidates = [];
    }

    notify('disambiguating', '正在比對景點名稱、縣市與地址…');
    candidates = wikiCandidates;

    const topCandidate = selectedTitle
      ? wikiCandidates.find((c) => c.title === selectedTitle) || wikiCandidates[0]
      : wikiCandidates[0];

    // 只有吻合度達門檻（>= 25）才自動套用，防止同名無關條目污染資料
    if (topCandidate && topCandidate.matchScore >= 25) {
      draft.name = topCandidate.title;
      if (CONFIG.COUNTIES.includes(topCandidate.county)) {
        draft.county = topCandidate.county;
      }
      if (topCandidate.district) draft.district = topCandidate.district;
      if (topCandidate.address) draft.address = topCandidate.address;

      const combinedText = `${topCandidate.title} ${topCandidate.extract}`;
      const inferredCat = inferCategoryFromText(combinedText);
      if (inferredCat !== '其他類型') draft.category = inferredCat;
      const inferredIo = inferIndoorOutdoorFromText(combinedText);
      if (inferredIo !== CONFIG.UNVERIFIED_LABEL) draft.indoorOutdoor = inferredIo;

      if (topCandidate.extract) {
        draft.highlights = sanitizeText(topCandidate.extract, 420);
        draft.shortFeature = sanitizeText(topCandidate.extract.split(/[。！？]/)[0] || topCandidate.extract, 80);
        if (!draft.recommendReason) {
          draft.recommendReason = draft.shortFeature;
        }
      }

      if (topCandidate.googleMapsUrl && !draft.googleMapsUrl) {
        draft.googleMapsUrl = topCandidate.googleMapsUrl;
      }
      if (topCandidate.url && !draft.sourceUrls.includes(topCandidate.url)) {
        draft.sourceUrls.push(topCandidate.url);
      }

      sourceNotes.push(`文字資料參考：中文維基百科「${topCandidate.title}」（依 CC BY-SA 4.0 授權署名）`);
    } else if (parsed.validUrls.length > 0 && !parsed.textWithoutUrls) {
      sourceNotes.push('您貼上了外部網址，因瀏覽器安全限制（CORS）無法直接讀取非公開 API 網頁；建議補輸入景點名稱或啟用 GAS 安全後端。');
    }

    notify('fetching_photos', '正在 Wikimedia Commons 搜尋合法授權真實景點照片…');
    const photoTerm = (topCandidate && topCandidate.matchScore >= 25) ? topCandidate.title : queryTerm;
    try {
      realPhotos = await fetchWikimediaPhotosDirect(photoTerm, draft.county, fetchImpl);
    } catch {
      realPhotos = [];
    }

    if (topCandidate && topCandidate.matchScore >= 25) {
      mode = 'public_live_search';
      modeBadge = '免費公開資料即時補全（中文維基 + Wikimedia）';
      modeNotice = '已從中文維基百科與 Wikimedia Commons 取得真實公開資料；門票、營業時間、推車與年齡適合度等未確認資訊一律標示「待查證」，絕不虛構。';
    } else if (realPhotos.length > 0) {
      mode = 'public_live_search';
      modeBadge = '公開圖庫補全（Wikimedia Commons）';
      modeNotice = '已從 Wikimedia Commons 找到具合法授權的實景照片；文字介紹未找到完全相符條目，您可直接手動補充欄位後上架。';
    } else {
      mode = 'offline_manual_fallback';
      modeBadge = '查無公開條目・已切換手動補充';
      modeNotice = '公開資料庫中暫未找到完全吻合的景點條目或合法授權照片，已先為您套用專屬類型圖示封面並保留輸入資訊，您可直接手動補充或上傳照片後上架。';
    }
  }

  // 補齊預設 Google Maps 搜尋連結（若尚未提供連結且有明確名稱）
  if (!draft.googleMapsUrl && draft.name) {
    draft.googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${draft.name} ${draft.county}`)}`;
  }

  // 圖片優先順序處理：1. Wikimedia 合法真實照片 → 4. 依景點類型自動產生美觀圖示式封面（2/3 由使用者在預覽卡上傳實景或 AI 示意圖）
  if (realPhotos.length > 0) {
    draft.photos = realPhotos;
    const p0 = realPhotos[0];
    draft.photoAttribution = `Wikimedia Commons 真實照片｜作者：${p0.author}｜授權：${p0.license}`;
    sourceNotes.push(`照片來源：Wikimedia Commons（${p0.license}，作者：${p0.author}）`);
  } else {
    draft.photos = buildIconCoverPhotos({
      name: draft.name,
      county: draft.county,
      category: draft.category
    });
    draft.photoAttribution = '系統依景點類型自動產生之圖示式封面（非實景照片，亦非 AI 實景示意圖）';
  }

  draft.dataAttribution = sourceNotes.join('；');

  // 彙整已自動識別之欄位標籤
  if (draft.name) recognizedFields.push('景點名稱');
  if (draft.county) recognizedFields.push(`縣市：${draft.county}`);
  if (draft.district && draft.district !== CONFIG.UNVERIFIED_LABEL) recognizedFields.push(`行政區：${draft.district}`);
  if (draft.address && draft.address !== CONFIG.UNVERIFIED_LABEL) recognizedFields.push('地址');
  if (draft.highlights && draft.highlights !== CONFIG.UNVERIFIED_LABEL) recognizedFields.push('景點簡介');
  if (realPhotos.length > 0) recognizedFields.push(`合法實景照 ${realPhotos.length} 張`);
  else recognizedFields.push('類型圖示封面');
  if (draft.googleMapsUrl) recognizedFields.push('Google Maps');
  if (draft.officialUrl) recognizedFields.push('官方網站');
  if (draft.blogUrl) recognizedFields.push('網友遊記');

  notify('done', '景點資料整理完成！');

  const result = {
    mode,
    modeBadge,
    modeNotice,
    recognizedFields,
    candidates,
    availableRealPhotos: realPhotos,
    verifiedDate: draft.verifiedDate,
    sourceNotes,
    draft
  };

  CLIENT_CACHE.set(cacheKey, { savedAt: Date.now(), result: structuredClone(result) });
  return result;
}
