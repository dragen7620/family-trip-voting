/**
 * 景點圖示式封面與占位圖產生器（V2.3 親子冒險配色）
 *
 * 嚴格遵守圖片來源誠實原則：
 * 1. 圖示式封面（imageType: 'icon_cover'）：無實景照片亦無 AI 示意圖時使用，
 *    依景點類型產生美觀原創向量圖示＋景點名稱＋親子冒險風格背景，並明確標示「圖示封面（非實景照片）」，
 *    絕不冒充真實照片或 AI 實景示意圖。
 * 2. 系統占位圖（imageType: 'placeholder'）：保留既有第一階段相容性。
 * 3. 不使用寶可夢官方角色、商標或未授權圖片。
 */

const COUNTY_PALETTES = {
  '台中市': { bg1: '#EEF4FC', bg2: '#D8E7FA', accent: '#3564AE', secondary: '#FFCB05', soft: '#C8DDF7', text: '#1D3968' },
  '彰化縣': { bg1: '#FFF8E3', bg2: '#FDEBB8', accent: '#C68200', secondary: '#EE5350', soft: '#FCE09B', text: '#654100' },
  '南投縣': { bg1: '#EDF9EF', bg2: '#D3EED8', accent: '#3D8E47', secondary: '#FFCB05', soft: '#BCE4C3', text: '#1C5123' },
  '其他中部縣市': { bg1: '#FEF0EF', bg2: '#FBDAD8', accent: '#C93B38', secondary: '#3564AE', soft: '#F8C6C3', text: '#731E1C' }
};

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * 依景點類型回傳原創向量圖示（置於 96x96 圓形徽章內）
 */
function renderCategoryIconSvg(category, accent, secondary, soft) {
  switch (category) {
    case '主題樂園':
      // 摩天輪原創幾何圖示
      return `
        <circle cx="48" cy="44" r="24" fill="none" stroke="${accent}" stroke-width="3.5" />
        <circle cx="48" cy="44" r="6" fill="${secondary}" stroke="${accent}" stroke-width="2.5" />
        <line x1="48" y1="20" x2="48" y2="68" stroke="${accent}" stroke-width="2.5" />
        <line x1="24" y1="44" x2="72" y2="44" stroke="${accent}" stroke-width="2.5" />
        <line x1="31" y1="27" x2="65" y2="61" stroke="${accent}" stroke-width="2.2" />
        <line x1="65" y1="27" x2="31" y2="61" stroke="${accent}" stroke-width="2.2" />
        <circle cx="48" cy="20" r="4.5" fill="#EE5350" />
        <circle cx="72" cy="44" r="4.5" fill="${secondary}" />
        <circle cx="24" cy="44" r="4.5" fill="#70BF78" />
        <path d="M34 74 L48 50 L62 74 Z" fill="none" stroke="${accent}" stroke-width="3.2" stroke-linejoin="round" />
      `;
    case '博物館與科普':
      // 博物館圓頂與星芒圖示
      return `
        <path d="M22 44 L48 24 L74 44 Z" fill="${secondary}" stroke="${accent}" stroke-width="3.2" stroke-linejoin="round" />
        <rect x="26" y="44" width="44" height="24" rx="2" fill="${soft}" stroke="${accent}" stroke-width="3" />
        <line x1="36" y1="44" x2="36" y2="68" stroke="${accent}" stroke-width="3" />
        <line x1="48" y1="44" x2="48" y2="68" stroke="${accent}" stroke-width="3" />
        <line x1="60" y1="44" x2="60" y2="68" stroke="${accent}" stroke-width="3" />
        <rect x="20" y="68" width="56" height="6" rx="3" fill="${accent}" />
      `;
    case '親子生態農莊':
      // 農場樹苗與山坡圖示
      return `
        <circle cx="64" cy="28" r="8" fill="${secondary}" />
        <path d="M20 68 Q40 50 58 62 T78 60 L78 72 L20 72 Z" fill="#70BF78" />
        <line x1="44" y1="64" x2="44" y2="38" stroke="${accent}" stroke-width="4" stroke-linecap="round" />
        <ellipse cx="36" cy="42" rx="10" ry="6" transform="rotate(-25 36 42)" fill="#70BF78" stroke="${accent}" stroke-width="2.5" />
        <ellipse cx="52" cy="40" rx="10" ry="6" transform="rotate(25 52 40)" fill="#70BF78" stroke="${accent}" stroke-width="2.5" />
      `;
    case '室內遊樂與木育':
      // 積木與小房子圖示
      return `
        <rect x="24" y="48" width="22" height="22" rx="4" fill="${secondary}" stroke="${accent}" stroke-width="3" />
        <rect x="50" y="48" width="22" height="22" rx="4" fill="#70BF78" stroke="${accent}" stroke-width="3" />
        <rect x="37" y="26" width="22" height="22" rx="4" fill="#EE5350" stroke="${accent}" stroke-width="3" />
        <circle cx="48" cy="37" r="4" fill="#FFFFFF" />
      `;
    case '都會公園綠地':
      // 綠樹與公園步道圖示
      return `
        <circle cx="38" cy="42" r="14" fill="#70BF78" stroke="${accent}" stroke-width="3" />
        <circle cx="58" cy="46" r="11" fill="#8CD494" stroke="${accent}" stroke-width="3" />
        <line x1="38" y1="54" x2="38" y2="70" stroke="#8C5A2B" stroke-width="4.5" stroke-linecap="round" />
        <line x1="58" y1="55" x2="58" y2="70" stroke="#8C5A2B" stroke-width="4" stroke-linecap="round" />
        <path d="M20 71 Q48 64 76 71" fill="none" stroke="${secondary}" stroke-width="5" stroke-linecap="round" />
      `;
    case '觀光工廠與手作':
      // 齒輪與手作星形圖示
      return `
        <circle cx="48" cy="48" r="18" fill="${soft}" stroke="${accent}" stroke-width="3.5" />
        <circle cx="48" cy="48" r="8" fill="${secondary}" stroke="${accent}" stroke-width="3" />
        <rect x="44" y="22" width="8" height="9" rx="2" fill="${accent}" />
        <rect x="44" y="65" width="8" height="9" rx="2" fill="${accent}" />
        <rect x="22" y="44" width="9" height="8" rx="2" fill="${accent}" />
        <rect x="65" y="44" width="9" height="8" rx="2" fill="${accent}" />
      `;
    case '萌寵動物互動':
      // 可愛小腳印圖示
      return `
        <ellipse cx="48" cy="56" rx="15" ry="12" fill="#EE5350" stroke="${accent}" stroke-width="3" />
        <circle cx="30" cy="42" r="6" fill="${secondary}" stroke="${accent}" stroke-width="2.5" />
        <circle cx="42" cy="33" r="6" fill="${secondary}" stroke="${accent}" stroke-width="2.5" />
        <circle cx="54" cy="33" r="6" fill="${secondary}" stroke="${accent}" stroke-width="2.5" />
        <circle cx="66" cy="42" r="6" fill="${secondary}" stroke="${accent}" stroke-width="2.5" />
      `;
    default:
      // 冒險指南針圖示
      return `
        <circle cx="48" cy="48" r="24" fill="${soft}" stroke="${accent}" stroke-width="3.5" />
        <polygon points="48,27 56,48 48,69 40,48" fill="${secondary}" stroke="${accent}" stroke-width="2.5" stroke-linejoin="round" />
        <polygon points="48,27 56,48 48,48 40,48" fill="#EE5350" />
        <circle cx="48" cy="48" r="4" fill="#FFFFFF" stroke="${accent}" stroke-width="2" />
      `;
  }
}

/**
 * V2.3 圖示式封面產生器（imageType: 'icon_cover'）
 * 風格符合親子冒險主題，明確標註「圖示封面（非實景照片）」，不冒充真實照片或 AI 示意圖。
 */
export function createIconCoverPhoto({ name, county = '台中市', category = '其他類型' }) {
  const palette = COUNTY_PALETTES[county] || COUNTY_PALETTES['其他中部縣市'];
  const rawName = String(name || '未命名景點').trim();
  const safeName = escapeXml(rawName.length > 15 ? `${rawName.slice(0, 14)}…` : rawName);
  const safeCounty = escapeXml(county || '其他中部縣市');
  const safeCategory = escapeXml(category || '其他類型');
  const iconSvg = renderCategoryIconSvg(category, palette.accent, palette.secondary, palette.soft);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 520" width="800" height="520" role="img" aria-label="${safeName} 圖示封面">
    <defs>
      <linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${palette.bg1}" />
        <stop offset="100%" stop-color="${palette.bg2}" />
      </linearGradient>
    </defs>
    <rect width="800" height="520" fill="url(#bgGrad)" />
    <circle cx="705" cy="88" r="88" fill="${palette.soft}" opacity="0.7" />
    <circle cx="96" cy="442" r="102" fill="${palette.soft}" opacity="0.65" />
    <path d="M0 398 Q210 330 420 388 T800 364 L800 520 L0 520 Z" fill="#FFFFFF" opacity="0.52" />
    <rect x="24" y="24" width="752" height="472" rx="28" fill="none" stroke="${palette.accent}" stroke-width="3" opacity="0.28" />

    <!-- 上方類型徽章 -->
    <rect x="260" y="54" width="280" height="38" rx="19" fill="${palette.accent}" />
    <text x="400" y="79" text-anchor="middle" font-family="'Noto Sans TC','Microsoft JhengHei',sans-serif" font-size="16" font-weight="800" fill="#FFFFFF">${safeCounty} ・ ${safeCategory}</text>

    <!-- 中央類型原創 ICON 徽章 -->
    <g transform="translate(352, 118)">
      <circle cx="48" cy="48" r="50" fill="#FFFFFF" stroke="${palette.accent}" stroke-width="4" />
      ${iconSvg}
    </g>

    <!-- 景點名稱 -->
    <text x="400" y="286" text-anchor="middle" font-family="'Noto Sans TC','Microsoft JhengHei',sans-serif" font-size="38" font-weight="900" fill="${palette.text}">${safeName}</text>

    <!-- 誠實標示：圖示封面，非實景亦非 AI 示意圖 -->
    <rect x="230" y="324" width="340" height="34" rx="17" fill="#FFFFFF" stroke="${palette.accent}" stroke-width="1.8" opacity="0.92" />
    <text x="400" y="346" text-anchor="middle" font-family="'Noto Sans TC','Microsoft JhengHei',sans-serif" font-size="14" font-weight="700" fill="${palette.accent}">類型圖示封面（非實景照片・歡迎補上傳實景照）</text>
  </svg>`;

  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

export function buildIconCoverPhotos({ name, county = '台中市', category = '其他類型' }) {
  return [
    {
      url: createIconCoverPhoto({ name, county, category }),
      caption: `${name}（${category}圖示封面・非實景照片）`,
      imageType: 'icon_cover',
      isPlaceholder: true,
      source: '系統依景點類型自動產生之圖示式封面（非實景照片，亦非 AI 實景示意圖）'
    }
  ];
}

export function createPlaceholderPhoto({ name, county = '台中市', label = '景點照片占位圖', index = 1, total = 3 }) {
  const palette = COUNTY_PALETTES[county] || COUNTY_PALETTES['其他中部縣市'];
  const safeName = escapeXml(name.length > 16 ? `${name.slice(0, 15)}…` : name);
  const safeCounty = escapeXml(county);
  const safeLabel = escapeXml(label);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 520" width="800" height="520" role="img" aria-label="${safeName} ${safeLabel}">
    <rect width="800" height="520" fill="${palette.bg1}" />
    <circle cx="690" cy="96" r="72" fill="${palette.soft}" />
    <circle cx="110" cy="430" r="90" fill="${palette.soft}" opacity="0.7" />
    <path d="M0 400 Q200 315 410 385 T800 365 L800 520 L0 520 Z" fill="${palette.soft}" opacity="0.85" />
    <rect x="26" y="26" width="748" height="468" rx="28" fill="none" stroke="${palette.accent}" stroke-width="3" stroke-dasharray="10 9" opacity="0.35" />

    <g transform="translate(352, 118)">
      <circle cx="48" cy="48" r="46" fill="#FFFFFF" stroke="${palette.accent}" stroke-width="4" />
      <rect x="20" y="34" width="56" height="36" rx="9" fill="${palette.soft}" stroke="${palette.accent}" stroke-width="3.5" />
      <circle cx="48" cy="52" r="10" fill="${palette.secondary}" stroke="${palette.accent}" stroke-width="3" />
      <path d="M35 34 L40 25 L56 25 L61 34" fill="none" stroke="${palette.accent}" stroke-width="3.5" stroke-linejoin="round" />
    </g>

    <rect x="240" y="56" width="320" height="36" rx="18" fill="${palette.accent}" />
    <text x="400" y="80" text-anchor="middle" font-family="'Noto Sans TC','Microsoft JhengHei',sans-serif" font-size="16" font-weight="700" fill="#FFFFFF">照片占位圖（${index} / ${total}）・待補真實照</text>

    <text x="400" y="274" text-anchor="middle" font-family="'Noto Sans TC','Microsoft JhengHei',sans-serif" font-size="34" font-weight="800" fill="${palette.text}">${safeName}</text>
    <text x="400" y="320" text-anchor="middle" font-family="'Noto Sans TC','Microsoft JhengHei',sans-serif" font-size="20" font-weight="700" fill="${palette.accent}">${safeCounty} ・ ${safeLabel}</text>
    <text x="400" y="458" text-anchor="middle" font-family="'Noto Sans TC','Microsoft JhengHei',sans-serif" font-size="15" font-weight="600" fill="#5B6673">第一階段占位圖（非 AI 實景，第二階段補齊合法授權真實照片）</text>
  </svg>`;

  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

export function buildDefaultPlaceholderPhotos(name, county) {
  const slots = [
    { label: '景點外觀（待補實景照）', caption: '照片 1：景點外觀（第一階段占位圖）' },
    { label: '親子設施（待補實景照）', caption: '照片 2：主要遊玩設施（第一階段占位圖）' },
    { label: '環境與停車（待補實景照）', caption: '照片 3：園區環境與停車（第一階段占位圖）' }
  ];

  return slots.map((slot, idx) => ({
    url: createPlaceholderPhoto({
      name,
      county,
      label: slot.label,
      index: idx + 1,
      total: slots.length
    }),
    caption: slot.caption,
    imageType: 'placeholder',
    isPlaceholder: true,
    source: '第一階段系統占位圖（非真實照片，待後續替換授權實景照）'
  }));
}
