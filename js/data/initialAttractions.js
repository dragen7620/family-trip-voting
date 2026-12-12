/**
 * 初始候選景點清單（V2.2.1｜共 13 個：台中 6、彰化 4、南投 3）
 *
 * 圖片來源分類（imageType）：
 * - 'real'（16 張｜4 個景點各 4 張）：Wikimedia Commons 合法授權真實照片，完整保留作者、來源、授權與壓縮紀錄。
 * - 'ai'（9 張｜其餘 9 個景點各 1 張）：ChatGPT AI 生成之景點特色示意圖（非實景照片），isPlaceholder: false，明確標示「AI 示意圖」。
 * - 'placeholder'：系統占位圖（無實景或 AI 圖時使用）。
 *
 * 封面優先規則：若未來取得合法授權真實照片（imageType: 'real'），一律優先排序作為封面主圖。
 */

import { CONFIG } from '../config.js';
import { buildDefaultPlaceholderPhotos } from '../utils/placeholder.js';

const U = CONFIG.UNVERIFIED_LABEL; // '待查證'
const INITIAL_CREATED_AT = '2026-12-01T09:00:00+08:00';
const PHASE2_1_UPDATED_AT = '2026-12-11T15:35:00+08:00';
const PHOTO_MOD_NOTE = '已依手機瀏覽需求將原圖等比例縮放至寬度 1000px 並適度壓縮為 JPEG（品質 78%）';
const AI_DISCLAIMER = 'AI 生成之景點特色示意圖，非實景照片，實際設施以現場及官方資訊為準。';

const IMAGE_TYPE_PRIORITY = {
  real: 4,
  ai: 3,
  icon_cover: 2,
  placeholder: 1
};

export function resolvePhotoType(photo) {
  if (!photo) return 'placeholder';
  if (
    photo.imageType === 'real' ||
    photo.imageType === 'ai' ||
    photo.imageType === 'icon_cover' ||
    photo.imageType === 'placeholder'
  ) {
    return photo.imageType;
  }
  return photo.isPlaceholder ? 'placeholder' : 'real';
}

/**
 * 確保真實照片優先於 AI 示意圖與占位圖作為封面（保持同類型原順序）
 */
export function sortPhotosPreferReal(photos) {
  if (!Array.isArray(photos)) return [];
  return photos
    .map((p, idx) => ({
      ...p,
      imageType: resolvePhotoType(p),
      _idx: idx
    }))
    .sort((a, b) => {
      const diff = (IMAGE_TYPE_PRIORITY[b.imageType] || 0) - (IMAGE_TYPE_PRIORITY[a.imageType] || 0);
      return diff !== 0 ? diff : a._idx - b._idx;
    })
    .map(({ _idx, ...clean }) => clean);
}

function buildAiIllustrationPhoto(id, name) {
  return [
    {
      url: `./assets/images/${id}/ai-01.jpg`,
      caption: `${name}特色示意圖（非實景照片）`,
      imageType: 'ai',
      isPlaceholder: false,
      source: 'ChatGPT AI 生成',
      disclaimer: AI_DISCLAIMER
    }
  ];
}

function buildAttraction(data) {
  const photos = Array.isArray(data.photos) && data.photos.length > 0
    ? sortPhotosPreferReal(data.photos)
    : buildDefaultPlaceholderPhotos(data.name, data.county);

  return {
    id: data.id,
    name: data.name,
    county: data.county,
    district: data.district || U,
    address: data.address || U,
    category: data.category,
    indoorOutdoor: data.indoorOutdoor || U,
    photos,
    shortFeature: data.shortFeature,
    familyHighlight: data.familyHighlight,
    highlights: data.highlights,
    mainFacilities: data.mainFacilities || U,
    suitability2to5: data.suitability2to5 || U,
    suitability6to8: data.suitability6to8 || U,
    suitability9to12: data.suitability9to12 || U,
    drivingConvenience: data.drivingConvenience || U,
    parkingConvenience: data.parkingConvenience || U,
    diningConvenience: data.diningConvenience || U,
    strollerFriendly: data.strollerFriendly || U,
    rainyDayFriendly: data.rainyDayFriendly || U,
    suggestedDuration: data.suggestedDuration || U,
    ticketPrice: data.ticketPrice || U,
    openingHours: data.openingHours || U,
    parkingInfo: data.parkingInfo || U,
    inParkDining: data.inParkDining || U,
    nearbyDining: data.nearbyDining || U,
    officialUrl: data.officialUrl || '',
    googleMapsUrl: data.googleMapsUrl || '',
    blogUrl: data.blogUrl || '',
    photoAttribution: data.photoAttribution || '尚未取得合法授權真實照片，保留占位圖',
    verifiedDate: data.verifiedDate || U,
    recommendReason: '初始候選景點清單',
    extraNotes: data.extraNotes || '',
    recommendedByUid: 'system-initial',
    recommendedByName: '初始候選清單',
    recommendedAt: INITIAL_CREATED_AT,
    updatedAt: PHASE2_1_UPDATED_AT,
    isInitial: true,
    status: 'active',
    isFinalSelected: false
  };
}

export function getInitialAttractions() {
  return [
    // ===== 台中（6 個）=====
    buildAttraction({
      id: 'init-tc-01',
      name: '麗寶樂園',
      county: '台中市',
      district: '后里區',
      address: '台中市后里區福容路8號',
      category: '主題樂園',
      indoorOutdoor: '室內外皆有',
      shortFeature: '大型主題樂園與親子遊樂設施',
      familyHighlight: '親子遊具與主題探索',
      highlights: '大型主題樂園與親子遊樂設施。探索世界親子乘騎設施、主題拍照區；馬拉灣季節開放。建議同行親友依孩子年齡分配活動，出發前確認當日開放及團體安排。',
      mainFacilities: '探索世界親子乘騎設施、主題拍照區；馬拉灣季節開放',
      suitability2to5: '適合',
      suitability6to8: '適合',
      suitability9to12: '適合',
      drivingConvenience: '便利',
      parkingConvenience: '便利',
      diningConvenience: '便利',
      strollerFriendly: U,
      rainyDayFriendly: '部分適合（含室內區）',
      suggestedDuration: '半天至一天',
      ticketPrice: '探索世界成人899元、學童699元、博幼449元（2026-12-07公告，資格依官網）',
      openingHours: '一般資料 09:30–17:00，依日期公告',
      parkingInfo: '渡假區停車場，費率待查',
      inParkDining: '園內餐飲',
      nearbyDining: '麗寶Outlet美食街',
      officialUrl: 'https://www.lihpaoresort.com/',
      googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=%E5%8F%B0%E4%B8%AD%E5%B8%82%20%E9%BA%97%E5%AF%B6%E6%A8%82%E5%9C%92',
      blogUrl: '',
      photos: [
        {
          url: './assets/images/init-tc-01/03.jpg',
          caption: '麗寶樂園渡假區「天空之夢」摩天輪與歐風建築',
          imageType: 'real',
          isPlaceholder: false,
          author: 'LIHPAO LAND',
          license: 'CC BY-SA 4.0',
          licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
          sourcePage: 'https://commons.wikimedia.org/wiki/File:Sky_Dream_in_Lihpao_Land_20170423.jpg',
          modifications: PHOTO_MOD_NOTE,
          source: 'Wikimedia Commons｜作者：LIHPAO LAND｜授權：CC BY-SA 4.0'
        },
        {
          url: './assets/images/init-tc-01/01.jpg',
          caption: '麗寶樂園渡假區全景',
          imageType: 'real',
          isPlaceholder: false,
          author: 'LIHPAO LAND',
          license: 'CC BY-SA 4.0',
          licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
          sourcePage: 'https://commons.wikimedia.org/wiki/File:LIHPAO_RESORT.jpg',
          modifications: PHOTO_MOD_NOTE,
          source: 'Wikimedia Commons｜作者：LIHPAO LAND｜授權：CC BY-SA 4.0'
        },
        {
          url: './assets/images/init-tc-01/02.jpg',
          caption: '麗寶樂園園區景觀',
          imageType: 'real',
          isPlaceholder: false,
          author: 'Yuriy kosygin',
          license: 'CC BY-SA 4.0',
          licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
          sourcePage: 'https://commons.wikimedia.org/wiki/File:View_of_Lihpao_Land.jpg',
          modifications: PHOTO_MOD_NOTE,
          source: 'Wikimedia Commons｜作者：Yuriy kosygin｜授權：CC BY-SA 4.0'
        },
        {
          url: './assets/images/init-tc-01/04.jpg',
          caption: '天空之夢摩天輪近景',
          imageType: 'real',
          isPlaceholder: false,
          author: 'Yuriy kosygin',
          license: 'CC BY-SA 4.0',
          licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
          sourcePage: 'https://commons.wikimedia.org/wiki/File:Sky_Dream_in_Lihpao_Land_20170429.jpg',
          modifications: PHOTO_MOD_NOTE,
          source: 'Wikimedia Commons｜作者：Yuriy kosygin｜授權：CC BY-SA 4.0'
        }
      ],
      photoAttribution: 'Wikimedia Commons（LIHPAO LAND、Yuriy kosygin），授權：CC BY-SA 4.0；已調整為 1000px 寬並壓縮供行動裝置快速瀏覽。',
      verifiedDate: '2026-12-11',
      extraNotes: '適齡、便利性及停留時間為規劃估計，非官方保證；票價、團體座位及無障礙動線行前確認。'
    }),

    buildAttraction({
      id: 'init-tc-02',
      name: '國立自然科學博物館',
      county: '台中市',
      district: '北區',
      address: '台中市北區館前路1號',
      category: '博物館與科普',
      indoorOutdoor: '室內',
      shortFeature: '恐龍與自然科學探索的室內展館',
      familyHighlight: '恐龍展覽與科學探索',
      highlights: '恐龍與自然科學探索的室內展館。生命科學廳、地球環境廳、人類文化廳、科學中心及劇場。建議同行親友依孩子年齡分配活動，出發前確認當日開放及團體安排。',
      mainFacilities: '生命科學廳、地球環境廳、人類文化廳、科學中心及劇場',
      suitability2to5: '適合',
      suitability6to8: '適合',
      suitability9to12: '適合',
      drivingConvenience: '便利',
      parkingConvenience: '便利',
      diningConvenience: '便利',
      strollerFriendly: U,
      rainyDayFriendly: '非常適合（全室內）',
      suggestedDuration: '2～4 小時',
      ticketPrice: '展示場120元、太空劇場100元、科學中心20元（各館分別收費）',
      openingHours: '週二至日 09:00–17:00，週一原則休館',
      parkingInfo: '有停車場，費率待查',
      inParkDining: '館內餐廳及指定餐飲區',
      nearbyDining: '館前路及健行路商圈',
      officialUrl: 'https://www.nmns.edu.tw/ch/visit/hours/index.html',
      googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=%E5%8F%B0%E4%B8%AD%E5%B8%82%20%E5%9C%8B%E7%AB%8B%E8%87%AA%E7%84%B6%E7%A7%91%E5%AD%B8%E5%8D%9A%E7%89%A9%E9%A4%A8',
      blogUrl: '',
      photos: [
        {
          url: './assets/images/init-tc-02/01.jpg',
          caption: '國立自然科學博物館外觀與入口廣場',
          imageType: 'real',
          isPlaceholder: false,
          author: 'Tbatb',
          license: 'CC BY-SA 4.0',
          licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
          sourcePage: 'https://commons.wikimedia.org/wiki/File:National_Museum_of_Natural_Science_(Taichung)_01.jpg',
          modifications: PHOTO_MOD_NOTE,
          source: 'Wikimedia Commons｜作者：Tbatb｜授權：CC BY-SA 4.0'
        },
        {
          url: './assets/images/init-tc-02/02.jpg',
          caption: '國立自然科學博物館戶外庭園景觀',
          imageType: 'real',
          isPlaceholder: false,
          author: 'WC-QHS',
          license: 'CC BY-SA 4.0',
          licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
          sourcePage: 'https://commons.wikimedia.org/wiki/File:Garden_of_the_National_Museum_of_Natural_Science_(Taichung)_01.jpg',
          modifications: PHOTO_MOD_NOTE,
          source: 'Wikimedia Commons｜作者：WC-QHS｜授權：CC BY-SA 4.0'
        },
        {
          url: './assets/images/init-tc-02/04.jpg',
          caption: '科博館博館路側主要展區建築',
          imageType: 'real',
          isPlaceholder: false,
          author: 'WC-QHS',
          license: 'CC BY-SA 4.0',
          licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
          sourcePage: 'https://commons.wikimedia.org/wiki/File:A_building_of_National_Museum_of_Natural_Science_(Taichung).jpg',
          modifications: PHOTO_MOD_NOTE,
          source: 'Wikimedia Commons｜作者：WC-QHS｜授權：CC BY-SA 4.0'
        },
        {
          url: './assets/images/init-tc-02/03.jpg',
          caption: '科博館入口（2006年歷史照片）',
          imageType: 'real',
          isPlaceholder: false,
          author: 'David Villa',
          license: 'CC BY 2.0',
          licenseUrl: 'https://creativecommons.org/licenses/by/2.0',
          sourcePage: 'https://commons.wikimedia.org/wiki/File:National_Museum_of_Natural_Science_Taichung_01.jpg',
          modifications: PHOTO_MOD_NOTE,
          source: 'Wikimedia Commons｜作者：David Villa｜授權：CC BY 2.0'
        }
      ],
      photoAttribution: 'Wikimedia Commons（Tbatb、WC-QHS｜CC BY-SA 4.0；David Villa｜CC BY 2.0）；已調整為 1000px 寬並壓縮。',
      verifiedDate: '2026-12-11',
      extraNotes: '適齡、便利性及停留時間為規劃估計，非官方保證；票價、團體座位及無障礙動線行前確認。'
    }),

    buildAttraction({
      id: 'init-tc-03',
      name: '赤腳丫生態農莊',
      county: '台中市',
      district: '大雅區',
      address: '台中市大雅區雅潭路三段500號',
      category: '親子生態農莊',
      indoorOutdoor: '室內外皆有',
      shortFeature: '草地沙坑與室內遊戲的親子農莊',
      familyHighlight: '樹屋滑梯、玩沙戲水',
      highlights: '草地沙坑與室內遊戲的親子農莊。設有雙層樹屋溜滑梯、綠草皮、沙坑、夏季戲水池、室內球池積木屋及可愛動物區（開放項目依現場）。建議同行親友依孩子年齡分配活動，出發前確認當日開放與公休公告。',
      mainFacilities: '雙層樹屋溜滑梯、草地、沙坑、戲水池、室內球池、可愛動物觀察（開放依現場）',
      suitability2to5: '適合',
      suitability6to8: '適合',
      suitability9to12: '普通',
      drivingConvenience: '便利',
      parkingConvenience: '便利',
      diningConvenience: '便利',
      strollerFriendly: U,
      rainyDayFriendly: '部分適合（含室內區）',
      suggestedDuration: '2～3 小時',
      ticketPrice: '參考票價：平日約100元、假日全票約150元／半票約100元（含部分消費折抵，最新收費與幼童免費標準以官方粉專現場公告為準）',
      openingHours: '09:30–17:30（公休日依官方粉專公告，行前請確認）',
      parkingInfo: '園區附設免費專屬停車場',
      inParkDining: '園內親子餐廳（簡餐、火鍋、點心）',
      nearbyDining: '大雅市區',
      officialUrl: 'https://www.facebook.com/bear500',
      googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=%E5%8F%B0%E4%B8%AD%E5%B8%82%20%E8%B5%A4%E8%85%B3%E4%B8%AB%E7%94%9F%E6%85%8B%E8%BE%B2%E8%8E%8A',
      blogUrl: '',
      photos: buildAiIllustrationPhoto('init-tc-03', '赤腳丫生態農莊'),
      photoAttribution: 'ChatGPT AI 生成（景點特色示意圖，非實景照片；未來若取得合法授權真實照片將優先替換為封面）。',
      verifiedDate: '2026-12-11',
      extraNotes: '適齡、便利性及停留時間為規劃估計；公休日、戲水區開放季節與最新門票折抵規則行前請至官方粉專確認。'
    }),

    buildAttraction({
      id: 'init-tc-04',
      name: '木育森林（Wooderful life 臺中麗寶門市）',
      county: '台中市',
      district: '后里區',
      address: '台中市后里區福容路201號二期D區一樓1001',
      category: '室內遊樂與木育',
      indoorOutdoor: '室內',
      shortFeature: '木製遊戲與創意手作的室內空間',
      familyHighlight: '木育遊戲與手作體驗',
      highlights: '木製遊戲與創意手作的室內空間。木育遊戲、木器及音樂鈴DIY。建議同行親友依孩子年齡分配活動，出發前確認當日開放及場次預約。',
      mainFacilities: '木育遊戲、木器及音樂鈴DIY',
      suitability2to5: '適合',
      suitability6to8: '適合',
      suitability9to12: '適合',
      drivingConvenience: '便利',
      parkingConvenience: '便利',
      diningConvenience: U,
      strollerFriendly: U,
      rainyDayFriendly: '非常適合（全室內）',
      suggestedDuration: '1～2 小時',
      ticketPrice: U,
      openingHours: '木育課程 11:00–20:00，最後場次 18:00；門市時間另見官網',
      parkingInfo: '麗寶Outlet停車場，費率待查',
      inParkDining: U,
      nearbyDining: '麗寶Outlet美食街',
      officialUrl: 'https://www.wooderfulland.com/Shop',
      googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=%E5%8F%B0%E4%B8%AD%E5%B8%82%20%E6%9C%A8%E8%82%B2%E6%A3%AE%E6%9E%97%EF%BC%88Wooderful%20life%20%E8%87%BA%E4%B8%AD%E9%BA%97%E5%AF%B6%E9%96%80%E5%B8%82%EF%BC%89',
      blogUrl: '',
      photos: buildAiIllustrationPhoto('init-tc-04', '木育森林（Wooderful life 臺中麗寶門市）'),
      photoAttribution: 'ChatGPT AI 生成（景點特色示意圖，非實景照片；未來若取得合法授權真實照片將優先替換為封面）。',
      verifiedDate: '2026-12-11',
      extraNotes: '適齡、便利性及停留時間為規劃估計；票價、場次預約及無障礙動線行前請確認官網。'
    }),

    buildAttraction({
      id: 'init-tc-05',
      name: '台中中央公園',
      county: '台中市',
      district: '西屯區',
      address: '台中市西屯區水湳經貿園區（入口依停車場）',
      category: '都會公園綠地',
      indoorOutdoor: '戶外',
      shortFeature: '廣闊綠地與感官體驗的都市公園',
      familyHighlight: '草地跑跳與感官探索',
      highlights: '廣闊綠地與感官體驗的都市公園。十二感官互動設施、步道、綠地。建議同行親友依孩子年齡分配活動，出發前確認當日開放及停車位置。',
      mainFacilities: '十二感官互動設施、步道、綠地',
      suitability2to5: '適合',
      suitability6to8: '適合',
      suitability9to12: '適合',
      drivingConvenience: '便利',
      parkingConvenience: '便利',
      diningConvenience: U,
      strollerFriendly: '適合',
      rainyDayFriendly: '較不適合（以戶外為主）',
      suggestedDuration: '1～2 小時',
      ticketPrice: '公園一般入場免費',
      openingHours: '06:00–22:00，颱風天不開放',
      parkingInfo: '北側、南側、地下三處停車場，有無障礙車位，費率待查',
      inParkDining: U,
      nearbyDining: '水湳及逢甲商圈',
      officialUrl: 'https://cpark.taichung.gov.tw/',
      googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=%E5%8F%B0%E4%B8%AD%E5%B8%82%20%E5%8F%B0%E4%B8%AD%E4%B8%AD%E5%A4%AE%E5%85%AC%E5%9C%92',
      blogUrl: '',
      photos: [
        {
          url: './assets/images/init-tc-05/01.jpg',
          caption: '台中中央公園園區綠地與白色建築結構（2022年）',
          imageType: 'real',
          isPlaceholder: false,
          author: 'SSJF01',
          license: 'CC BY-SA 4.0',
          licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
          sourcePage: 'https://commons.wikimedia.org/wiki/File:2022_Taichung_Central_Park.jpg',
          modifications: PHOTO_MOD_NOTE,
          source: 'Wikimedia Commons｜作者：SSJF01｜授權：CC BY-SA 4.0'
        },
        {
          url: './assets/images/init-tc-05/02.jpg',
          caption: '台中中央公園與周邊景觀',
          imageType: 'real',
          isPlaceholder: false,
          author: 'WC-QHS',
          license: 'CC BY-SA 4.0',
          licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
          sourcePage: 'https://commons.wikimedia.org/wiki/File:2021-11-11_Taichung_Central_Park_and_its_surroundings_04.jpg',
          modifications: PHOTO_MOD_NOTE,
          source: 'Wikimedia Commons｜作者：WC-QHS｜授權：CC BY-SA 4.0'
        },
        {
          url: './assets/images/init-tc-05/03.jpg',
          caption: '中央公園步道與天際線景致',
          imageType: 'real',
          isPlaceholder: false,
          author: 'WC-QHS',
          license: 'CC BY-SA 4.0',
          licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
          sourcePage: 'https://commons.wikimedia.org/wiki/File:View_at_Taichung_Central_Park_2021-10-19_02.jpg',
          modifications: PHOTO_MOD_NOTE,
          source: 'Wikimedia Commons｜作者：WC-QHS｜授權：CC BY-SA 4.0'
        },
        {
          url: './assets/images/init-tc-05/04.jpg',
          caption: '中央公園夕陽草坡景觀',
          imageType: 'real',
          isPlaceholder: false,
          author: 'WC-QHS',
          license: 'CC BY-SA 4.0',
          licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
          sourcePage: 'https://commons.wikimedia.org/wiki/File:View_at_Taichung_Central_Park_2021-10-19_01.jpg',
          modifications: PHOTO_MOD_NOTE,
          source: 'Wikimedia Commons｜作者：WC-QHS｜授權：CC BY-SA 4.0'
        }
      ],
      photoAttribution: 'Wikimedia Commons（SSJF01、WC-QHS），授權：CC BY-SA 4.0；已調整為 1000px 寬並壓縮。',
      verifiedDate: '2026-12-11',
      extraNotes: '適齡、便利性及停留時間為規劃估計；戶外園區建議留意防曬與補水。'
    }),

    buildAttraction({
      id: 'init-tc-06',
      name: '異想新樂園',
      county: '台中市',
      district: '大里區',
      address: '台中市大里區科技路1號B2（Dali Art 藝術廣場 B2）',
      category: '室內遊樂與木育',
      indoorOutdoor: '室內',
      shortFeature: '全台大型室內多主題親子放電樂園',
      familyHighlight: '淘氣堡、雪景、家家酒',
      highlights: '位於台中軟體園區 Dali Art 藝術廣場 B2 的大型室內親子樂園，規劃九大主題區域，涵蓋學齡前家家酒到大童體能攀爬與光影體驗，完全不受天氣影響。建議同行親友依孩子年齡分區遊玩，入場多數區域大人小孩皆須著襪。',
      mainFacilities: '無敵淘氣堡（球池／積木／滑梯）、迷你家家酒、繩網迷宮、VR彈跳床、冰雪奇園、宙影幻鏡、探索樂園（高空挑戰）、F2卡丁車、運動農場',
      suitability2to5: '非常適合',
      suitability6to8: '非常適合',
      suitability9to12: '適合',
      drivingConvenience: '便利',
      parkingConvenience: '便利',
      diningConvenience: '便利',
      strollerFriendly: U,
      rainyDayFriendly: '非常適合（全室內）',
      suggestedDuration: '2～4 小時',
      ticketPrice: '採分區售票、任選三區套票或全區暢玩票，另設家長陪同票（平假日與最新票價依官網公告為準）',
      openingHours: '週一至週五 10:00–20:00（最後售票19:00）；週六、日 10:00–21:00（最後售票20:00），依官網公告',
      parkingInfo: 'Dali Art 藝術廣場附設地下收費停車場（由科技路進入），費率依現場公告',
      inParkDining: '廣場內設有餐廳與美食街空間',
      nearbyDining: '大里軟體園區周邊及中興路商圈',
      officialUrl: 'https://www.daliartplaza.com.tw/',
      googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=%E5%8F%B0%E4%B8%AD%E5%B8%82%20%E7%95%B0%E6%83%B3%E6%96%B0%E6%A8%82%E5%9C%92',
      blogUrl: '',
      photos: buildAiIllustrationPhoto('init-tc-06', '異想新樂園'),
      photoAttribution: 'ChatGPT AI 生成（景點特色示意圖，非實景照片；未來若取得合法授權真實照片將優先替換為封面）。',
      verifiedDate: '2026-12-11',
      extraNotes: '入園與多數設施規定大人小孩均須穿著襪子；部分動態設施（探索樂園、卡丁車、冰雪奇園）有身高／年齡與額外購票規範，行前請確認官網最新票價。'
    }),

    // ===== 彰化（4 個）=====
    buildAttraction({
      id: 'init-ch-07',
      name: '台灣穀堡',
      county: '彰化縣',
      district: '埤頭鄉',
      address: '彰化縣埤頭鄉彰水路二段526號',
      category: '觀光工廠與手作',
      indoorOutdoor: '室內',
      shortFeature: '從稻米認識台灣飲食文化的免門票展館',
      familyHighlight: '稻米體驗、免費試吃DIY',
      highlights: '中興米旗下稻米主題觀光工廠，免門票參觀，包含世界米食文化展示、稻米製程認識、免費米餅米茶試吃，並規劃兒童沙坑與遊戲區及爆米香／米餅等付費DIY活動。',
      mainFacilities: '世界米食文化牆、稻米製程展區、免費試吃賣場、兒童遊戲區與遮陽沙坑、付費DIY教室（場次依官網）',
      suitability2to5: '適合',
      suitability6to8: '適合',
      suitability9to12: '適合',
      drivingConvenience: '便利',
      parkingConvenience: '便利',
      diningConvenience: U,
      strollerFriendly: U,
      rainyDayFriendly: '非常適合（全室內）',
      suggestedDuration: '1～2 小時',
      ticketPrice: '免門票、免費參觀（DIY手作體驗另計，依現場公告）',
      openingHours: '週一至週五 08:00–17:00；週六、日 08:00–18:00（特殊公告除外，行前建議確認）',
      parkingInfo: '園區附設免費停車場',
      inParkDining: '館內賣場提供免費米點試吃試喝及輕食販售',
      nearbyDining: '埤頭或北斗市區',
      officialUrl: 'https://www.ricecastle.com.tw/',
      googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=%E5%BD%B0%E5%8C%96%E7%B8%A3%20%E5%8F%B0%E7%81%A3%E7%A9%80%E5%A0%A1',
      blogUrl: '',
      photos: buildAiIllustrationPhoto('init-ch-07', '台灣穀堡'),
      photoAttribution: 'ChatGPT AI 生成（景點特色示意圖，非實景照片；未來若取得合法授權真實照片將優先替換為封面）。',
      verifiedDate: '2026-12-11',
      extraNotes: 'DIY課程建議行前確認場次與預約規定；適齡與停留時間為規劃估計。'
    }),

    buildAttraction({
      id: 'init-ch-08',
      name: '溪州公園',
      county: '彰化縣',
      district: '溪州鄉',
      address: '彰化縣溪州鄉中央路三段138號',
      category: '都會公園綠地',
      indoorOutdoor: '戶外',
      shortFeature: '全台最大平地公園與大片草皮木棧道',
      familyHighlight: '大片草地、餵魚散步',
      highlights: '面積約 123 公頃的平地大型公園（分為公園區、苗木區與森林區），免門票且附設超大免費停車場。園內有大片草坪適合野餐跑跳、生態水池賞魚、歐式花架觀景台與森林木棧道，動線平緩適合親子推車漫步。',
      mainFacilities: '公園區大片草坪、生態景觀池、歐式花架觀景台、森林區芬多精木棧道、遊客服務中心、無障礙坡道與自行車租賃',
      suitability2to5: '適合',
      suitability6to8: '適合',
      suitability9to12: '適合',
      drivingConvenience: '便利',
      parkingConvenience: '非常便利',
      diningConvenience: '普通',
      strollerFriendly: '適合',
      rainyDayFriendly: '較不適合（以戶外為主）',
      suggestedDuration: '1～2 小時',
      ticketPrice: '一般期間免門票入園（春節等大型花展活動期間依主辦公告）',
      openingHours: '公園區正門 05:30–17:30；東門 07:00–17:30（特殊活動期間依公告調整）',
      parkingInfo: '園區附設超大坪數免費停車場',
      inParkDining: '一般平日餐飲選擇較少，建議自備點心野餐或至鄰近市區用餐',
      nearbyDining: '溪州或北斗市區（北斗肉圓等在地小吃）',
      officialUrl: 'https://tourism.chcg.gov.tw/',
      googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=%E5%BD%B0%E5%8C%96%E7%B8%A3%20%E6%BA%AA%E5%B7%9E%E5%85%AC%E5%9C%92',
      blogUrl: '',
      photos: [
        {
          url: './assets/images/init-ch-08/01.jpg',
          caption: '溪州公園（曾稱費茲洛公園）花樹與園區景觀',
          imageType: 'real',
          isPlaceholder: false,
          author: 'Mk2010',
          license: 'CC BY-SA 4.0',
          licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
          sourcePage: 'https://commons.wikimedia.org/wiki/File:Changhua_Fitzroy_Gardens_(Taiwan).jpg',
          modifications: PHOTO_MOD_NOTE,
          source: 'Wikimedia Commons｜作者：Mk2010｜授權：CC BY-SA 4.0'
        },
        {
          url: './assets/images/init-ch-08/02.jpg',
          caption: '溪州公園園區綠意與花壇風景',
          imageType: 'real',
          isPlaceholder: false,
          author: 'lienyuan lee',
          license: 'CC BY 3.0',
          licenseUrl: 'https://creativecommons.org/licenses/by/3.0',
          sourcePage: 'https://commons.wikimedia.org/wiki/File:Fitzroy_Gardens_%E8%B2%BB%E8%8C%B2%E6%B4%9B%E5%85%AC%E5%9C%92_-_panoramio_(2).jpg',
          modifications: PHOTO_MOD_NOTE,
          source: 'Wikimedia Commons｜作者：lienyuan lee｜授權：CC BY 3.0'
        },
        {
          url: './assets/images/init-ch-08/03.jpg',
          caption: '溪州公園景觀苗木區風光',
          imageType: 'real',
          isPlaceholder: false,
          author: 'lienyuan lee',
          license: 'CC BY 3.0',
          licenseUrl: 'https://creativecommons.org/licenses/by/3.0',
          sourcePage: 'https://commons.wikimedia.org/wiki/File:Landscape_Nursery_Stock_Production_Area_%E6%99%AF%E8%A7%80%E8%8B%97%E6%9C%A8%E7%94%9F%E7%94%A2%E5%8D%80_-_panoramio.jpg',
          modifications: PHOTO_MOD_NOTE,
          source: 'Wikimedia Commons｜作者：lienyuan lee｜授權：CC BY 3.0'
        },
        {
          url: './assets/images/init-ch-08/04.jpg',
          caption: '溪州公園步道與庭園造景',
          imageType: 'real',
          isPlaceholder: false,
          author: 'lienyuan lee',
          license: 'CC BY 3.0',
          licenseUrl: 'https://creativecommons.org/licenses/by/3.0',
          sourcePage: 'https://commons.wikimedia.org/wiki/File:Fitzrou_Gardens_%E8%B2%BB%E8%8C%B2%E6%B4%9B%E5%85%AC%E5%9C%92_-_panoramio.jpg',
          modifications: PHOTO_MOD_NOTE,
          source: 'Wikimedia Commons｜作者：lienyuan lee｜授權：CC BY 3.0'
        }
      ],
      photoAttribution: 'Wikimedia Commons（Mk2010｜CC BY-SA 4.0；lienyuan lee｜CC BY 3.0）；已調整為 1000px 寬並壓縮。',
      verifiedDate: '2026-12-11',
      extraNotes: '戶外園區建議防曬防蚊；照片拍攝於舊稱費茲洛公園時期，實際花季景觀依當季為準。'
    }),

    buildAttraction({
      id: 'init-ch-09',
      name: '緞帶王觀光工廠',
      county: '彰化縣',
      district: '鹿港鎮',
      address: '彰化縣鹿港鎮鹿工路15號',
      category: '觀光工廠與手作',
      indoorOutdoor: '室內',
      shortFeature: '認識緞帶製程與彩色編織體驗',
      familyHighlight: '彩虹編織與免費參觀',
      highlights: '亞洲首座緞帶主題觀光工廠，免門票參觀並附設免費停車場。可參觀緞帶生產線、緞帶博物館、繽紛彩虹打卡牆，並體驗織帶與DIY手作。',
      mainFacilities: '緞帶博物館、織帶生產線參觀、編織及穿紗體驗、彩虹主題拍照區、DIY教室',
      suitability2to5: '適合',
      suitability6to8: '適合',
      suitability9to12: '適合',
      drivingConvenience: '便利',
      parkingConvenience: '便利',
      diningConvenience: U,
      strollerFriendly: U,
      rainyDayFriendly: '非常適合（全室內）',
      suggestedDuration: '1～2 小時',
      ticketPrice: '免門票、免費參觀（付費DIY課程依現場公告）',
      openingHours: '每日 09:30–18:00（另有資料列 09:00 開館，特殊休館依官網公告）',
      parkingInfo: '園區內附設免費停車場',
      inParkDining: U,
      nearbyDining: '鹿港市區',
      officialUrl: 'https://www.ribbon888.com/',
      googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=%E5%BD%B0%E5%8C%96%E7%B8%A3%20%E7%B7%9E%E5%B8%B6%E7%8E%8B%E8%A7%80%E5%85%89%E5%B7%A5%E5%BB%A0',
      blogUrl: '',
      photos: buildAiIllustrationPhoto('init-ch-09', '緞帶王觀光工廠'),
      photoAttribution: 'ChatGPT AI 生成（景點特色示意圖，非實景照片；未來若取得合法授權真實照片將優先替換為封面）。',
      verifiedDate: '2026-12-11',
      extraNotes: '適齡、便利性及停留時間為規劃估計；開館時間與DIY費用行前請確認官網。'
    }),

    buildAttraction({
      id: 'init-ch-10',
      name: '卷木森活館',
      county: '彰化縣',
      district: '鹿港鎮',
      address: '彰化縣鹿港鎮工業東三路6號',
      category: '觀光工廠與手作',
      indoorOutdoor: '室內',
      shortFeature: '木皮工藝與魔法森林主題體驗',
      familyHighlight: '木作恐龍與創意手作',
      highlights: '位於彰濱工業區的木皮主題室內觀光工廠，包含魔法森林展示、工藝市集、木皮拼板DIY及咖啡廳。假日免預約可直接入館，平日須提前預約。',
      mainFacilities: '木皮拼板DIY、魔法森林展示、工藝市集、館內咖啡廳',
      suitability2to5: '適合',
      suitability6to8: '適合',
      suitability9to12: '適合',
      drivingConvenience: '便利',
      parkingConvenience: '便利',
      diningConvenience: '便利',
      strollerFriendly: U,
      rainyDayFriendly: '非常適合（全室內）',
      suggestedDuration: '1～2 小時',
      ticketPrice: '全票150元、半票100元（120公分含以下兒童／65歲以上）、未滿3歲免費（門票可全額折抵消費，依官網公告）',
      openingHours: '09:00–17:00（最後入館16:30），週四休館；平日須提前線上預約，假日免預約',
      parkingInfo: '館區附設免費停車場',
      inParkDining: '館內設有咖啡廳與輕食飲品',
      nearbyDining: '鹿港市區',
      officialUrl: 'https://www.omnywood.com/',
      googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=%E5%BD%B0%E5%8C%96%E7%B8%A3%20%E5%8D%B7%E6%9C%A8%E6%A3%AE%E6%B4%BB%E9%A4%A8',
      blogUrl: '',
      photos: buildAiIllustrationPhoto('init-ch-10', '卷木森活館'),
      photoAttribution: 'ChatGPT AI 生成（景點特色示意圖，非實景照片；未來若取得合法授權真實照片將優先替換為封面）。',
      verifiedDate: '2026-12-11',
      extraNotes: '平日參觀請務必於前一天透過官方管道預約；門票折抵與DIY價格行前請確認官網。'
    }),

    // ===== 南投（3 個）=====
    buildAttraction({
      id: 'init-nt-11',
      name: '妮娜巧克力夢想城堡',
      county: '南投縣',
      district: '埔里鎮',
      address: '南投縣埔里鎮桃米路32號',
      category: '觀光工廠與手作',
      indoorOutdoor: '室內外皆有',
      shortFeature: '童話城堡與巧克力製作體驗',
      familyHighlight: '城堡探索與巧克力DIY',
      highlights: '童話城堡與巧克力製作體驗。巧克力製程展示、歐式庭園、DIY教室。建議同行親友依孩子年齡分配活動，出發前確認當日開放及DIY場次。',
      mainFacilities: '巧克力製程展示、庭園、DIY教室',
      suitability2to5: '適合',
      suitability6to8: '適合',
      suitability9to12: '適合',
      drivingConvenience: '便利',
      parkingConvenience: '便利',
      diningConvenience: U,
      strollerFriendly: '適合',
      rainyDayFriendly: '部分適合（含室內區）',
      suggestedDuration: '1～2 小時',
      ticketPrice: '套票220元、優惠160元；未達國小年齡孩童免費，資格依官網',
      openingHours: '官網 10:00–17:55，最後入園 17:30；另列門市至 17:30',
      parkingInfo: '有停車場、無障礙車位，費率待查',
      inParkDining: U,
      nearbyDining: '埔里市區',
      officialUrl: 'https://www.conas-choc.com/',
      googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=%E5%8D%97%E6%8A%95%E7%B8%A3%20%E5%A6%AE%E5%A8%9C%E5%B7%A7%E5%85%8B%E5%8A%9B%E5%A4%A2%E6%83%B3%E5%9F%8E%E5%A0%A1',
      blogUrl: '',
      photos: buildAiIllustrationPhoto('init-nt-11', '妮娜巧克力夢想城堡'),
      photoAttribution: 'ChatGPT AI 生成（景點特色示意圖，非實景照片；未來若取得合法授權真實照片將優先替換為封面）。',
      verifiedDate: '2026-12-11',
      extraNotes: '適齡、便利性及停留時間為規劃估計；票價、DIY場次及停車費率行前請確認官網。'
    }),

    buildAttraction({
      id: 'init-nt-12',
      name: '半山夢工廠',
      county: '南投縣',
      district: '南投市',
      address: '南投縣南投市工業南六路6號',
      category: '觀光工廠與手作',
      indoorOutdoor: '室內',
      shortFeature: '巨型木構生命樹與大型室內學旅場館',
      familyHighlight: '十層生命樹、室內探索',
      highlights: '樹德半山夢工廠結合綠建築、巨型室內木構「生命樹」與 386 公尺環樹步道、灣島文化館與手作展售空間，並設有攀岩與垂降等付費冒險設施（具身高年齡限制）。全室內環境雨天也能安心參觀。',
      mainFacilities: '30.8公尺生命樹與環樹步道、灣島文化館、文創市集與手作體驗、付費極限設施（攀岩／垂降，依現場年齡身高規定）',
      suitability2to5: '適合',
      suitability6to8: '適合',
      suitability9to12: '非常適合',
      drivingConvenience: '便利',
      parkingConvenience: '便利',
      diningConvenience: U,
      strollerFriendly: U,
      rainyDayFriendly: '非常適合（全室內）',
      suggestedDuration: '2～3 小時',
      ticketPrice: '一般區域常態免門票；生命樹環樹步道與灣島文化館套票約150元上下、極限設施另計（最新票價以官網公告為準）',
      openingHours: '週一至週四 10:00–18:00；週五至週日 10:00–19:00（公休日與連假公告以官網為準）',
      parkingInfo: '廠區附設付費停車場，費率依現場公告',
      inParkDining: '館內設有輕食與飲品空間（詳見官網）',
      nearbyDining: '南投市區',
      officialUrl: 'https://www.babbuza.com/',
      googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=%E5%8D%97%E6%8A%95%E7%B8%A3%20%E5%8D%8A%E5%B1%B1%E5%A4%A2%E5%B7%A5%E5%BB%A0',
      blogUrl: '',
      photos: buildAiIllustrationPhoto('init-nt-12', '半山夢工廠'),
      photoAttribution: 'ChatGPT AI 生成（景點特色示意圖，非實景照片；未來若取得合法授權真實照片將優先替換為封面）。',
      verifiedDate: '2026-12-11',
      extraNotes: '不同來源對週二休館與營業時間記載略有差異，出發前請務必確認官網最新公告；極限設施另有身高體重限制。'
    }),

    buildAttraction({
      id: 'init-nt-13',
      name: '水与松萌萌園',
      county: '南投縣',
      district: '埔里鎮',
      address: '南投縣埔里鎮南村路9-7號',
      category: '萌寵動物互動',
      indoorOutdoor: '戶外',
      shortFeature: '戶外萌寵觀察與自然互動園區',
      familyHighlight: '萌寵觀察與親子互動',
      highlights: '戶外萌寵觀察與自然互動園區。動物觀察及互動，依園方規則。建議同行親友依孩子年齡分配活動，出發前確認當日開放及團體預約。',
      mainFacilities: '動物觀察及互動，依園方規則',
      suitability2to5: '適合',
      suitability6to8: '適合',
      suitability9to12: '適合',
      drivingConvenience: '便利',
      parkingConvenience: U,
      diningConvenience: '便利',
      strollerFriendly: U,
      rainyDayFriendly: '較不適合（以戶外為主）',
      suggestedDuration: '1～2 小時',
      ticketPrice: '全票250元（網路230元）；幼兒100元（網路80元）；未滿3歲免費；12人以上團體200元須預約',
      openingHours: '每日 09:00–17:00',
      parkingInfo: U,
      inParkDining: '官方套票列有咖啡及甜點',
      nearbyDining: '埔里市區',
      officialUrl: 'https://www.mong-garden.com/',
      googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=%E5%8D%97%E6%8A%95%E7%B8%A3%20%E6%B0%B4%E4%B8%8E%E6%9D%BE%E8%90%8C%E8%90%8C%E5%9C%92',
      blogUrl: '',
      photos: buildAiIllustrationPhoto('init-nt-13', '水与松萌萌園'),
      photoAttribution: 'ChatGPT AI 生成（景點特色示意圖，非實景照片；未來若取得合法授權真實照片將優先替換為封面）。',
      verifiedDate: '2026-12-11',
      extraNotes: '適齡、便利性及停留時間為規劃估計；團體人數達 12 人以上須事先預約，停車資訊行前請確認。'
    })
  ];
}
