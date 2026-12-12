/**
 * 臺灣時間（UTC+8 / Asia/Taipei）時間處理與倒數計時工具
 * 註：第一階段使用本機系統時間模擬；第三階段正式環境須以 Firestore 伺服器請求時間 (request.time) 驗證。
 */

import { CONFIG } from '../config.js';

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;

/**
 * 將 ISO 時間字串格式化為臺灣時間顯示（YYYY/MM/DD HH:mm）
 */
export function formatTaipeiDateTime(isoString, { withSeconds = false } = {}) {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '—';

  const formatter = new Intl.DateTimeFormat('zh-TW', {
    timeZone: CONFIG.TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    ...(withSeconds ? { second: '2-digit' } : {}),
    hour12: false
  });
  return formatter.format(date);
}

/**
 * 將 ISO 時間轉為 HTML <input type="datetime-local"> 所需的 YYYY-MM-DDTHH:mm（以臺灣時間 UTC+8 呈現）
 */
export function toTaipeiDateTimeLocalValue(isoString) {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';

  const taipeiDate = new Date(date.getTime() + TAIPEI_OFFSET_MS);
  const y = taipeiDate.getUTCFullYear();
  const m = String(taipeiDate.getUTCMonth() + 1).padStart(2, '0');
  const d = String(taipeiDate.getUTCDate()).padStart(2, '0');
  const hh = String(taipeiDate.getUTCHours()).padStart(2, '0');
  const mm = String(taipeiDate.getUTCMinutes()).padStart(2, '0');
  return `${y}-${m}-${d}T${hh}:${mm}`;
}

/**
 * 將來自 <input type="datetime-local"> 的臺灣時間值（YYYY-MM-DDTHH:mm）轉為標準 ISO 字串（帶 +08:00）
 */
export function fromTaipeiDateTimeLocalValue(localValue) {
  if (!localValue || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(localValue)) {
    return null;
  }
  const isoWithOffset = `${localValue}:00+08:00`;
  const parsed = new Date(isoWithOffset);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

/**
 * 計算預設截止時間：目前臺灣時間往後 N 天的指定整點（預設 7 天後 21:00 UTC+8）
 */
export function createDefaultDeadlineIso(daysAhead = CONFIG.DEFAULT_DEADLINE_DAYS_AHEAD, hourTaipei = CONFIG.DEFAULT_DEADLINE_HOUR_TAIPEI) {
  const nowTaipei = new Date(Date.now() + TAIPEI_OFFSET_MS);
  nowTaipei.setUTCDate(nowTaipei.getUTCDate() + daysAhead);
  const y = nowTaipei.getUTCFullYear();
  const m = String(nowTaipei.getUTCMonth() + 1).padStart(2, '0');
  const d = String(nowTaipei.getUTCDate()).padStart(2, '0');
  const hh = String(hourTaipei).padStart(2, '0');
  return new Date(`${y}-${m}-${d}T${hh}:00:00+08:00`).toISOString();
}

/**
 * 計算距離截止時間的倒數天、時、分、秒
 */
export function getCountdownParts(deadlineIso, nowMs = Date.now()) {
  if (!deadlineIso) {
    return { isExpired: true, totalMs: 0, days: 0, hours: 0, minutes: 0, seconds: 0 };
  }
  const targetMs = new Date(deadlineIso).getTime();
  if (Number.isNaN(targetMs)) {
    return { isExpired: true, totalMs: 0, days: 0, hours: 0, minutes: 0, seconds: 0 };
  }
  const diff = targetMs - nowMs;
  if (diff <= 0) {
    return { isExpired: true, totalMs: 0, days: 0, hours: 0, minutes: 0, seconds: 0 };
  }
  const totalSeconds = Math.floor(diff / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return { isExpired: false, totalMs: diff, days, hours, minutes, seconds };
}

/**
 * 檢查目前投票是否開放中（同時考量手動提前關閉與截止時間）
 */
export function getVotingStatus(settings, nowMs = Date.now()) {
  const manualClosed = Boolean(settings?.manualClosed);
  const countdown = getCountdownParts(settings?.deadlineIso, nowMs);
  const isOpen = !manualClosed && !countdown.isExpired;

  let reason = 'open';
  let label = '投票開放中';
  if (manualClosed) {
    reason = 'manual_closed';
    label = '管理者已提前關閉投票';
  } else if (countdown.isExpired) {
    reason = 'expired';
    label = '投票時間已截止';
  }

  return {
    isOpen,
    manualClosed,
    isExpired: countdown.isExpired,
    reason,
    label,
    countdown
  };
}
