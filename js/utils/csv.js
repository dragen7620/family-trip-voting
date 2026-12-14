/**
 * 投票交叉統計表 CSV 產生與下載工具（V2.1）
 * 採用 UTF-8 BOM (\uFEFF)，確保繁體中文可於 Windows Microsoft Excel 直接開啟不亂碼。
 */

export function escapeCsvCell(value) {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCrossTabCsv(matrix) {
  const participants = Array.isArray(matrix?.participants) ? matrix.participants : [];
  const rows = Array.isArray(matrix?.rows) ? matrix.rows : [];
  const grandTotal = Number.isFinite(matrix?.grandTotal)
    ? matrix.grandTotal
    : participants.reduce((sum, p) => sum + (Number(p.validVoteCount) || 0), 0);

  const lines = [];

  const nameFreq = new Map();
  for (const p of participants) {
    const nm = String(p.displayName || '');
    nameFreq.set(nm, (nameFreq.get(nm) || 0) + 1);
  }

  const header = [
    '景點名稱',
    '所在縣市',
    '景點來源',
    '景點狀態',
    ...participants.map((p) => {
      const nm = String(p.displayName || '');
      const shortTag = (nameFreq.get(nm) || 0) > 1 && p.uid
        ? `[#${String(p.shortUid || p.uid).slice(0, 8)}]`
        : '';
      const baseName = `${nm}${shortTag}`;
      if (!p.hasVoted) return `${baseName}（尚未投票）`;
      return p.isSelectionConfirmed ? `${baseName}（已選好）` : baseName;
    }),
    '景點總票數'
  ];
  lines.push(header.map(escapeCsvCell).join(','));

  for (const row of rows) {
    const attr = row?.attraction;
    if (!attr) continue;
    const rowCells = Array.isArray(row.cells) ? row.cells : [];
    const cells = [
      attr.name || '(未命名景點)',
      attr.county || '其他中部縣市',
      attr.isInitial ? '初始景點' : '參與者推薦',
      attr.status === 'active'
        ? (attr.isFinalSelected ? '最終入選' : '有效候選')
        : '已停用',
      ...rowCells.map((cell) => {
        if (cell.state === 'voted') return '✓';
        if (cell.state === 'not_voted') return '未投票';
        return '－';
      }),
      Number(row.totalVotes) || 0
    ];
    lines.push(cells.map(escapeCsvCell).join(','));
  }

  const footer = [
    '個人有效票數',
    '',
    '',
    '',
    ...participants.map((p) => (p.hasVoted ? p.validVoteCount : '尚未投票')),
    grandTotal
  ];
  lines.push(footer.map(escapeCsvCell).join(','));

  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function downloadCsvFile(csvContent, filename) {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
