// Pure-JS Excel (.xlsx), CSV & JSON importer for HIMO Order (zero external dependencies).
// Supports BOTH:
//   1. Native HIMO "BẢNG THU - CHI 2026" multi-month workbooks (THÁNG 1..THÁNG 12 with merged cells,
//      BẢNG CHI + RÚT CỌC + SỐ ĐƠN HÀNG TRONG THÁNG all on one sheet — exact đồng match!)
//   2. Standard flat Excel / CSV / JSON tables and the 3-sheet HIMO template (Don_hang / Bang_chi / Rut_quy).

import { normalizeVN, todayISO } from './utils.js';
import { downloadXlsx, S_STYLE } from './xlsxExport.js';

const dec = new TextDecoder('utf-8');

async function inflateRaw(bytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Trình duyệt quá cũ không hỗ trợ giải nén .xlsx. Hãy lưu file sang .csv hoặc cập nhật trình duyệt.');
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

export async function unzipEntries(arrayBuffer) {
  const u8 = new Uint8Array(arrayBuffer);
  const dv = new DataView(arrayBuffer);

  let eocdOffset = -1;
  const minPos = Math.max(0, u8.length - 65557);
  for (let i = u8.length - 22; i >= minPos; i -= 1) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error('File .xlsx không hợp lệ (không đọc được cấu trúc ZIP)');

  const totalEntries = dv.getUint16(eocdOffset + 10, true);
  let cdOffset = dv.getUint32(eocdOffset + 16, true);
  const files = new Map();

  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (cdOffset + 46 > u8.length || dv.getUint32(cdOffset, true) !== 0x02014b50) break;
    const method = dv.getUint16(cdOffset + 10, true);
    const compSize = dv.getUint32(cdOffset + 20, true);
    const nameLen = dv.getUint16(cdOffset + 28, true);
    const extraLen = dv.getUint16(cdOffset + 30, true);
    const commentLen = dv.getUint16(cdOffset + 32, true);
    const localOffset = dv.getUint32(cdOffset + 42, true);

    const name = dec.decode(u8.subarray(cdOffset + 46, cdOffset + 46 + nameLen));
    cdOffset += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue;
    if (localOffset + 30 > u8.length || dv.getUint32(localOffset, true) !== 0x04034b50) continue;

    const localNameLen = dv.getUint16(localOffset + 26, true);
    const localExtraLen = dv.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const raw = u8.subarray(dataStart, dataStart + compSize);

    let data;
    if (method === 0) data = raw;
    else if (method === 8) data = await inflateRaw(raw);
    else continue;

    files.set(name.replace(/^\/+/, ''), data);
  }
  return files;
}

function colLettersToIndex(letters) {
  const s = (letters || '').replace(/[^A-Za-z]/g, '').toUpperCase();
  let n = 0;
  for (let i = 0; i < s.length; i += 1) n = n * 26 + (s.charCodeAt(i) - 64);
  return Math.max(0, n - 1);
}

function parseCellRef(ref) {
  const m = /^([A-Za-z]+)(\d+)$/.exec((ref || '').trim());
  if (!m) return null;
  return { c: colLettersToIndex(m[1]), r: Number(m[2]) - 1 };
}

function parseXml(bytes) {
  const text = dec.decode(bytes);
  return new DOMParser().parseFromString(text, 'application/xml');
}

function byLocalName(parent, tag) {
  const out = [];
  const list = parent.getElementsByTagName('*');
  for (let i = 0; i < list.length; i += 1) {
    if (list[i].localName === tag) out.push(list[i]);
  }
  return out;
}

export async function readXlsxSheets(arrayBuffer) {
  const files = await unzipEntries(arrayBuffer);

  // 1. Shared strings
  const shared = [];
  const ssBytes = files.get('xl/sharedStrings.xml');
  if (ssBytes) {
    const ssDoc = parseXml(ssBytes);
    for (const si of byLocalName(ssDoc, 'si')) {
      const ts = byLocalName(si, 't');
      shared.push(ts.map((t) => t.textContent || '').join(''));
    }
  }

  // 2. Workbook relationships
  const relMap = new Map();
  const relsBytes = files.get('xl/_rels/workbook.xml.rels');
  if (relsBytes) {
    const relDoc = parseXml(relsBytes);
    for (const rel of byLocalName(relDoc, 'Relationship')) {
      const id = rel.getAttribute('Id');
      let target = (rel.getAttribute('Target') || '').replace(/^\/+/, '');
      if (target && !target.startsWith('xl/')) target = `xl/${target.replace(/^\.\//, '')}`;
      if (id && target) relMap.set(id, target);
    }
  }

  // 3. Sheet list
  const sheetDefs = [];
  const wbBytes = files.get('xl/workbook.xml');
  if (wbBytes) {
    const wbDoc = parseXml(wbBytes);
    for (const sh of byLocalName(wbDoc, 'sheet')) {
      const name = sh.getAttribute('name') || `Sheet${sheetDefs.length + 1}`;
      const rId = sh.getAttribute('r:id') || sh.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      const target = relMap.get(rId) || `xl/worksheets/sheet${sheetDefs.length + 1}.xml`;
      sheetDefs.push({ name, target });
    }
  }
  if (!sheetDefs.length) {
    for (const key of [...files.keys()].sort()) {
      if (/^xl\/worksheets\/sheet\d+\.xml$/i.test(key)) {
        sheetDefs.push({ name: key.split('/').pop().replace(/\.xml$/i, ''), target: key });
      }
    }
  }

  // 4. Parse each worksheet preserving exact 0-based row indices & expanding vertical merges
  const sheets = [];
  for (const def of sheetDefs) {
    const bytes = files.get(def.target);
    if (!bytes) continue;
    const doc = parseXml(bytes);
    const grid = [];

    for (const rowEl of byLocalName(doc, 'row')) {
      const rAttr = Number(rowEl.getAttribute('r'));
      const rIdx = Number.isFinite(rAttr) && rAttr > 0 ? rAttr - 1 : grid.length;
      if (!grid[rIdx]) grid[rIdx] = [];
      let fallbackCol = 0;

      for (const cell of byLocalName(rowEl, 'c')) {
        const ref = cell.getAttribute('r');
        const parsed = ref ? parseCellRef(ref) : null;
        const cIdx = parsed ? parsed.c : fallbackCol;
        fallbackCol = cIdx + 1;
        const type = cell.getAttribute('t') || '';
        let val = '';

        if (type === 's') {
          const vEl = byLocalName(cell, 'v')[0];
          const idx = Number(vEl?.textContent);
          val = Number.isFinite(idx) && shared[idx] !== undefined ? shared[idx] : '';
        } else if (type === 'inlineStr') {
          const ts = byLocalName(cell, 't');
          val = ts.map((t) => t.textContent || '').join('');
        } else if (type === 'b') {
          const vEl = byLocalName(cell, 'v')[0];
          val = vEl?.textContent === '1' ? 'TRUE' : 'FALSE';
        } else {
          const vEl = byLocalName(cell, 'v')[0];
          val = vEl ? vEl.textContent : '';
        }
        grid[rIdx][cIdx] = typeof val === 'string' ? val.trim() : val;
      }
    }

    // Expand vertical single-column merges (e.g. B64:B68 dates, C5:C8 categories, O8:O12 withdrawal dates, D78:D79 IG)
    // WITHOUT duplicating horizontal title banners (like A1:Q1 or A56:D56)
    for (const mc of byLocalName(doc, 'mergeCell')) {
      const ref = mc.getAttribute('ref') || '';
      const [fromStr, toStr] = ref.split(':');
      const a = parseCellRef(fromStr);
      const b = parseCellRef(toStr);
      if (!a || !b) continue;
      if (a.c === b.c && b.r > a.r) {
        const topVal = grid[a.r]?.[a.c];
        if (topVal !== undefined && String(topVal).trim() !== '') {
          for (let r = a.r + 1; r <= b.r; r += 1) {
            if (!grid[r]) grid[r] = [];
            if (grid[r][a.c] === undefined || String(grid[r][a.c]).trim() === '') {
              grid[r][a.c] = topVal;
            }
          }
        }
      }
    }

    // Normalize sparse grid rows
    const normalizedGrid = grid.map((row) => (row ? row.map((c) => (c === undefined ? '' : c)) : []));
    const nonEmptyRows = normalizedGrid.filter((row) => row.some((c) => String(c).trim() !== ''));
    sheets.push({
      name: def.name,
      rows: nonEmptyRows,
      grid: normalizedGrid,
      detectedPeriod: detectSheetPeriod(def.name, normalizedGrid),
      isHimoMonthly: isHimoMonthlySheet(normalizedGrid),
    });
  }
  return sheets;
}

export function parseCsvText(rawText) {
  const text = rawText.replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/).find((l) => l.trim()) || '';
  const commaCount = (firstLine.match(/,/g) || []).length;
  const semiCount = (firstLine.match(/;/g) || []).length;
  const tabCount = (firstLine.match(/\t/g) || []).length;
  const delim = tabCount > commaCount && tabCount > semiCount ? '\t' : semiCount > commaCount ? ';' : ',';

  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i += 1; }
        else inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length) {
    row.push(cell.trim());
    if (row.some((c) => c !== '')) rows.push(row);
  }
  return rows;
}

// ---------- Value Normalizers ----------
function clip(val, max) {
  const s = String(val || '').trim();
  return s.length > max ? s.slice(0, max) : s;
}

function clampIsoDate(yearNum, monthNum, dayNum) {
  const y = Math.min(2099, Math.max(2000, Math.trunc(yearNum)));
  const m = Math.min(12, Math.max(1, Math.trunc(monthNum)));
  const maxDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const d = Math.min(maxDay, Math.max(1, Math.trunc(dayNum)));
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function parseMoneyCell(val) {
  if (val == null || val === '') return 0;
  if (typeof val === 'number' && Number.isFinite(val)) return Math.round(val);
  let s = String(val).trim().toLowerCase();
  if (!s || s === '-' || s === '—' || s === 'false' || s === 'true') return 0;
  const kMatch = /^(-?\d+(?:[.,]\d+)?)\s*k\b/.exec(s);
  if (kMatch) return Math.round(Number(kMatch[1].replace(',', '.')) * 1000);
  const trMatch = /^(-?\d+(?:[.,]\d+)?)\s*(?:tr|m)\b/.exec(s);
  if (trMatch) return Math.round(Number(trMatch[1].replace(',', '.')) * 1_000_000);
  s = s.replace(/vnd|vnđ|đ|₫|\*|\s/g, '');
  // Plain JS/Excel float or scientific notation (e.g. "330000.0", "24224226.000000004", "1.5e6")
  // Note: avoid confusing Vietnamese thousand-grouped "1.500" (exactly 3 digits after single dot) with float 1.5!
  if (/^-?\d+\.\d+$/.test(s) && !/^-?\d{1,3}\.\d{3}$/.test(s)) {
    const num = Number(s);
    if (Number.isFinite(num)) return Math.round(num);
  }
  if (/^-?\d+(?:\.\d+)?e[+-]?\d+$/i.test(s)) {
    const num = Number(s);
    if (Number.isFinite(num)) return Math.round(num);
  }
  const digits = s.replace(/[^0-9-]/g, '');
  const n = Number(digits);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

export function parseDateCell(val, fallbackPeriod) {
  const fb = fallbackPeriod || todayISO().slice(0, 7);
  const year = Number(fb.slice(0, 4)) || new Date().getFullYear();
  if (val == null || val === '') return null;
  const str = String(val).trim();
  if (!str) return null;

  // Excel serial date (e.g. 46365 or 46365.0 -> 2026-12-09)
  if (/^\d{5}(?:\.\d+)?$/.test(str)) {
    const serial = Math.floor(Number(str));
    if (serial >= 35000 && serial <= 65000) {
      const d = new Date((serial - 25569) * 86_400_000);
      if (!Number.isNaN(d.getTime())) {
        let yNum = d.getUTCFullYear();
        if (yNum < 2020 || yNum > 2035) yNum = year;
        return clampIsoDate(yNum, d.getUTCMonth() + 1, d.getUTCDate());
      }
    }
  }

  // Typo like "12/312026" -> 12/03/2026
  const typoM = /^(\d{1,2})\/(\d{1,2})(20\d{2})$/.exec(str);
  if (typoM) {
    return clampIsoDate(Number(typoM[3]), Number(typoM[2]), Number(typoM[1]));
  }

  // ISO YYYY-MM-DD
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(str);
  if (m) {
    const yNum = Number(m[1]);
    return clampIsoDate(yNum >= 2020 && yNum <= 2035 ? yNum : year, Number(m[2]), Number(m[3]));
  }

  // Vietnamese DD/MM/YYYY (also catches typos like 01/10/12026 or 30/09/3036)
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,5})$/.exec(str);
  if (m) {
    const yRaw = m[3].length === 2 ? Number(`20${m[3]}`) : Number(m[3]);
    const safeY = yRaw >= 2020 && yRaw <= 2035 ? yRaw : year;
    return clampIsoDate(safeY, Number(m[2]), Number(m[1]));
  }

  // Short DD/MM
  m = /^(\d{1,2})[/.-](\d{1,2})$/.exec(str);
  if (m) {
    return clampIsoDate(year, Number(m[2]), Number(m[1]));
  }

  return null;
}

function cleanPhone(val) {
  if (val == null || val === '') return '';
  let d = String(val).replace(/\D/g, '');
  if (d.startsWith('84') && d.length === 11) d = `0${d.slice(2)}`;
  if (d.length === 9 && /^[35789]/.test(d)) d = `0${d}`;
  return d;
}

function parseStatusCell(val) {
  const s = normalizeVN(String(val || '').trim());
  if (!s) return null;
  if (s.includes('huy') || s.includes('cancel')) return 'cancelled';
  if (s.includes('bo coc') || s.includes('abandon')) return 'abandoned';
  if (s.includes('da giao') || s.includes('hoan thanh') || s.includes('hoan tat') || s.includes('deliver') || s === 'xong') return 'delivered';
  if (s.includes('dang giao') || s.includes('da gui') || s.includes('ship')) return 'shipping';
  if (s.includes('order') || s.includes('da dat')) return 'ordered';
  if (s.includes('coc') || s.includes('deposit')) return 'deposited';
  return null;
}

function mapHimoExpenseCategory(rawName) {
  const raw = String(rawName || '').trim();
  const s = normalizeVN(raw);
  if (!s) return { category: 'Khác', description: 'Chi phí' };
  if (s.includes('mua hang') || s.includes('coc hang') || s.includes('dat hang') || s.includes('coc ao') || s.includes('coc jellycat') || s.includes('dat charm') || s.includes('tai nghe') || s.includes('may film') || s.includes('card coc')) {
    return { category: 'Cọc hàng', description: raw };
  }
  if (s.includes('chay qc') || s.includes('quang cao') || s === 'qc') {
    return { category: 'Chạy QC', description: raw };
  }
  if (s.includes('freeship')) {
    return { category: 'Freeship cho khách', description: raw };
  }
  if (s.includes('cho hang') || s.includes('cho don') || s.includes('can') || s.includes('ship') || s.includes('van chuyen')) {
    return { category: 'Vận chuyển về kho', description: raw };
  }
  if (s.includes('hop') || s.includes('goi') || s.includes('thiep') || s.includes('postcard') || s.includes('chong soc') || s.includes('keo') || s.includes('ghim') || s.includes('gim') || s.includes('tui bong') || s.includes('tui boc') || s.includes('giay dan')) {
    return { category: 'Đóng gói', description: raw };
  }
  if (s.includes('thue')) {
    return { category: 'Thuế', description: raw };
  }
  return { category: 'Khác', description: raw };
}

function detectSheetPeriod(sheetName, grid) {
  const mMonth = /thang\s*(\d{1,2})/i.exec(normalizeVN(sheetName || ''));
  if (!mMonth) return null;
  const mm = String(Math.min(12, Math.max(1, Number(mMonth[1])))).padStart(2, '0');
  // Detect year from title row 1 ("BẢNG THU - CHI 2026") or fallback to current year
  let year = todayISO().slice(0, 4);
  for (let r = 0; r < Math.min(grid.length, 4); r += 1) {
    const line = (grid[r] || []).join(' ');
    const ym = /\b(20\d{2})\b/.exec(line);
    if (ym) { year = ym[1]; break; }
  }
  return `${year}-${mm}`;
}

function isHimoMonthlySheet(grid) {
  // Detect the signature layout: "BẢNG CHI" near top AND "SỐ ĐƠN HÀNG TRONG THÁNG" or "TÊN KHÁCH" + "ĐÃ CỌC" below
  let hasBangChi = false;
  let hasOrderSection = false;
  for (let r = 0; r < Math.min(grid.length, 90); r += 1) {
    const line = normalizeVN((grid[r] || []).join(' | '));
    if (r < 8 && line.includes('bang chi') && line.includes('bang thu')) hasBangChi = true;
    if (line.includes('so don hang trong thang') || (line.includes('ten khach') && line.includes('da coc') && line.includes('san pham'))) {
      hasOrderSection = true;
    }
  }
  return hasBangChi && hasOrderSection;
}

function isSummaryRow(row) {
  const joined = normalizeVN(row.slice(0, 4).join(' '));
  return /^(tong|tong cong|cong|total|sum|tien loi)\b/.test(joined.trim());
}

// ---------- Parser #1: Native HIMO "BẢNG THU - CHI 2026" Monthly Sheet ----------
function parseHimoMonthlySheet(sheet, periodOverride, warnings) {
  const grid = sheet.grid || sheet.rows;
  const period = periodOverride || sheet.detectedPeriod || todayISO().slice(0, 7);
  const sheetName = sheet.name;
  const expenses = [];
  const withdrawals = [];
  const orders = [];

  // Locate BẢNG CHI total row (boundary of top section) and Orders header row
  let topEndRow = grid.length;
  let ordersHeaderRow = -1;
  let withdrawCol = -1;
  let withdrawDateCol = -1;

  for (let r = 0; r < grid.length; r += 1) {
    const row = grid[r] || [];
    const firstCell = normalizeVN(String(row[0] || ''));
    const fullLine = normalizeVN(row.join(' | '));

    if (r < 6 && withdrawCol < 0) {
      for (let c = 10; c < row.length; c += 1) {
        const cn = normalizeVN(String(row[c] || ''));
        if (cn.includes('rut coc')) {
          withdrawCol = c;
          withdrawDateCol = Math.max(0, c - 1);
          break;
        }
      }
    }

    if (r > 4 && topEndRow === grid.length && (firstCell === 'tong' || firstCell.startsWith('tong '))) {
      topEndRow = r;
    }

    if (ordersHeaderRow < 0 && fullLine.includes('ten khach') && fullLine.includes('da coc') && fullLine.includes('san pham')) {
      ordersHeaderRow = r;
      if (topEndRow === grid.length) topEndRow = Math.max(4, r - 2);
    }
  }

  // A) Parse BẢNG CHI (rows 4 .. topEndRow - 1, cols A..F)
  // Find expense header row (contains CÁC MỤC + SỐ TIỀN)
  let expHeaderRow = 3;
  let expDateCol = 1;
  let expCatCol = 2;
  let expQtyCol = 3;
  let expAmtCol = 4;
  let expShipCol = 5;
  for (let r = 0; r < Math.min(8, topEndRow); r += 1) {
    const row = grid[r] || [];
    const leftNorm = row.slice(0, 7).map((x) => normalizeVN(String(x || '')));
    if (leftNorm.some((x) => x.includes('cac muc')) && leftNorm.some((x) => x.includes('so tien'))) {
      expHeaderRow = r;
      leftNorm.forEach((h, c) => {
        if (h.includes('ngay')) expDateCol = c;
        else if (h.includes('cac muc')) expCatCol = c;
        else if (h.includes('so luong')) expQtyCol = c;
        else if (h.includes('so tien')) expAmtCol = c;
        else if (h.includes('ship')) expShipCol = c;
      });
      break;
    }
  }

  let lastExpDate = `${period}-01`;
  for (let r = expHeaderRow + 1; r < topEndRow; r += 1) {
    const row = grid[r] || [];
    if (isSummaryRow(row)) break;
    const amount = parseMoneyCell(row[expAmtCol]);
    const ship_fee = parseMoneyCell(row[expShipCol]);
    if (amount + ship_fee <= 0) continue;

    const parsedDate = parseDateCell(row[expDateCol], period);
    if (parsedDate) lastExpDate = parsedDate;
    const rawCat = String(row[expCatCol] || '').trim();
    const { category, description } = mapHimoExpenseCategory(rawCat);
    const quantity = Math.max(1, parseInt(String(row[expQtyCol] || '1'), 10) || 1);

    expenses.push({
      date: lastExpDate,
      period,
      category,
      description: clip(description, 300),
      quantity,
      amount: Math.max(0, amount),
      ship_fee: Math.max(0, ship_fee),
    });
  }

  // B) Parse RÚT CỌC (rows expHeaderRow + 1 .. ordersHeaderRow - 1, cols O/P or R/S)
  if (withdrawCol >= 0) {
    let lastWdDate = `${period}-01`;
    const wdStop = ordersHeaderRow > 0 ? ordersHeaderRow - 1 : topEndRow + 1;
    for (let r = expHeaderRow + 1; r < wdStop; r += 1) {
      const row = grid[r] || [];
      const amt = parseMoneyCell(row[withdrawCol]);
      if (amt <= 0) continue;
      const parsedDate = parseDateCell(row[withdrawDateCol], period);
      if (parsedDate) lastWdDate = parsedDate;
      withdrawals.push({
        date: lastWdDate,
        order: null, // Rút tổng hợp theo ngày, khớp chính xác số dư "CÒN TRONG QUỸ"
        amount: amt,
        kind: 'deposit',
        note: `Rút cọc từ bảng ${sheetName.trim()}`,
      });
    }
  }

  // C) Parse SỐ ĐƠN HÀNG TRONG THÁNG (rows ordersHeaderRow + 1 .. end)
  if (ordersHeaderRow >= 0) {
    const hdr = (grid[ordersHeaderRow] || []).map((x) => normalizeVN(String(x || '')));
    const colOf = (...keys) => hdr.findIndex((h) => keys.some((k) => h === k || h.includes(k)));
    const cStt = colOf('stt');
    const cDate = colOf('ngay');
    const cName = colOf('ten khach');
    const cIg = colOf('ten ig', 'ig');
    const cProd = colOf('san pham');
    const cDep = colOf('da coc');
    const cBal = colOf('khach can tra', 'con lai');
    const cTot = colOf('tong tien san pham', 'tong tien');
    const cPhone = colOf('sdt', 'dien thoai');
    const cMvd = colOf('mvd', 'ma van don');
    const cWh = colOf('ngay nhap kho');
    const cAddr = colOf('dia chi');
    const cQty = colOf('so luong');
    const cStatus = colOf('tinh trang');
    const cPaid = colOf('da nhan du');
    const cNote = colOf('ghi chu');

    let lastOrderDate = `${period}-01`;
    let seq = 1;

    for (let r = ordersHeaderRow + 1; r < grid.length; r += 1) {
      const row = grid[r] || [];
      const custName = cName >= 0 ? String(row[cName] || '').trim() : '';
      const igRaw = cIg >= 0 ? clip(String(row[cIg] || '').replace(/\s+/g, '').replace(/^@+/, ''), 60) : '';
      const prodRaw = cProd >= 0 ? String(row[cProd] || '').trim() : '';
      let deposit = cDep >= 0 ? Math.max(0, parseMoneyCell(row[cDep])) : 0;
      let balance = cBal >= 0 ? Math.max(0, parseMoneyCell(row[cBal])) : 0;
      const totalCol = cTot >= 0 ? Math.max(0, parseMoneyCell(row[cTot])) : 0;

      if (!custName && !igRaw && !prodRaw) continue;
      if (deposit === 0 && balance === 0 && totalCol > 0) deposit = totalCol;
      else if (balance === 0 && totalCol > deposit) balance = totalCol - deposit;

      if (deposit + balance <= 0) {
        warnings.push(`[${sheetName.trim()} · dòng ${r + 1}] Bỏ qua "${custName || igRaw || prodRaw}" vì tổng tiền = 0`);
        continue;
      }

      const parsedDate = cDate >= 0 ? parseDateCell(row[cDate], period) : null;
      if (parsedDate) lastOrderDate = parsedDate;

      const phone = cPhone >= 0 ? cleanPhone(row[cPhone]) : '';
      const address = cAddr >= 0 ? String(row[cAddr] || '').trim() : '';
      const note = cNote >= 0 ? String(row[cNote] || '').trim() : '';
      const statusText = cStatus >= 0 ? String(row[cStatus] || '').trim() : '';
      const paidVal = cPaid >= 0 ? String(row[cPaid] || '').trim().toUpperCase() : '';
      const receivedInFull = paidVal === 'TRUE' || paidVal === '1' || balance === 0;

      // Determine status smartly (check note for "bỏ cọc"/"hủy" first!)
      let status = parseStatusCell(note) || parseStatusCell(statusText);
      if (!status) {
        status = receivedInFull ? 'delivered' : 'deposited';
      } else if (status === 'ordered' && receivedInFull) {
        // Keep 'delivered' if fully paid on historical months, or keep 'ordered' if still active
        status = 'delivered';
      }

      // Parse tracking codes & warehouse date across BOTH MVĐ (M) and NGÀY NHẬP KHO (N)
      // because some sheets put tracking numbers in col N or swapped M/N!
      const tracking = [];
      let warehouseDate = undefined;
      const candidateCols = [cMvd, cWh].filter((c) => c >= 0);
      for (const cIdx of candidateCols) {
        const raw = String(row[cIdx] || '').trim();
        if (!raw) continue;
        const lines = raw.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean);
        for (const line of lines) {
          const maybeDate = parseDateCell(line, period);
          if (maybeDate && /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$/.test(line)) {
            if (!warehouseDate) warehouseDate = maybeDate;
            continue;
          }
          // Extract tracking tokens (e.g. YT0000000000001, SF0000000000002, separated by - or space)
          const tokens = line.split(/[\s,;/-]+/).map((t) => t.trim()).filter((t) => /^[A-Za-z]{0,4}\d{10,}$/.test(t));
          for (const tk of tokens) {
            if (!tracking.some((x) => x.tracking_no === tk)) {
              tracking.push({ leg: 'cn_domestic', tracking_no: tk });
            }
          }
        }
      }

      // Split multiline product description cleanly into items
      const itemLines = prodRaw
        .split(/[\r\n]+/)
        .map((l) => clip(l.replace(/^[-•*]\s*/, '').trim(), 300))
        .filter(Boolean);
      const qtyTotal = cQty >= 0 ? Math.max(1, parseInt(String(row[cQty] || '1'), 10) || 1) : 1;
      const items = itemLines.length
        ? itemLines.map((desc) => ({ description: desc, quantity: itemLines.length === 1 ? qtyTotal : 1 }))
        : [{ description: 'Sản phẩm order', quantity: qtyTotal }];

      // Handle "ship <Người nhận>" customer naming convention in HIMO sheets
      let fullName = clip(custName || (igRaw ? `@${igRaw}` : 'Khách lẻ'), 120);
      let recipientName;
      if (/^ship\s+/i.test(fullName)) {
        recipientName = clip(fullName.replace(/^ship\s+/i, '').trim(), 120);
        fullName = clip(igRaw ? `@${igRaw}` : recipientName, 120);
      }

      const safeAddress = address ? clip(address, 400) : '';
      const safeNote = note ? clip(note, 500) : '';
      const canAttachTracking = status !== 'cancelled' && status !== 'abandoned';
      const safeTracking = canAttachTracking
        ? tracking.map((t) => ({ ...t, tracking_no: clip(t.tracking_no, 80) }))
        : [];

      const sttRaw = cStt >= 0 ? String(row[cStt] || '').trim() : '';
      const orderNum = /^\d+$/.test(sttRaw) ? Number(sttRaw) : seq;

      orders.push({
        n: orderNum,
        date: lastOrderDate,
        customer: {
          full_name: fullName,
          ...(igRaw ? { ig_handle: igRaw } : {}),
          ...(phone ? { phone } : {}),
        },
        items,
        deposit,
        balance,
        ...(safeAddress ? { address: safeAddress } : {}),
        ...(recipientName ? { recipient_name: recipientName } : {}),
        ...(warehouseDate ? { warehouse_received_on: warehouseDate } : {}),
        ...(safeNote ? { note: safeNote } : {}),
        status,
        received_in_full: receivedInFull,
        ...(safeTracking.length ? { tracking: safeTracking } : {}),
      });
      seq += 1;
    }
  }

  return { period, orders, expenses, withdrawals };
}

// ---------- Parser #2: Standard Flat Excel / CSV Tables (HIMO Template or Generic) ----------
const ORDER_COLS = {
  n: ['stt', 'so tt', 'no', 'ma don'],
  date: ['ngay dat', 'ngay', 'date', 'order date', 'ngay tao'],
  customer: ['ten khach', 'khach hang', 'ten khach hang', 'ho ten', 'customer', 'nguoi mua'],
  ig: ['ten ig', 'ig', 'instagram', 'nick ig', 'ig handle'],
  phone: ['sdt', 'so dien thoai', 'dien thoai', 'phone', 'tel'],
  items: ['san pham', 'mat hang', 'ten san pham', 'mon hang', 'items', 'product', 'hang hoa'],
  qty: ['so luong', 'sl', 'qty', 'quantity'],
  deposit: ['da coc', 'coc', 'ck', 'chuyen khoan', 'tien coc', 'deposit'],
  balance: ['con lai', 'cod', 'khach can tra', 'con thieu', 'tien cod', 'balance', 'thu ho'],
  total: ['tong tien', 'tong don', 'thanh tien', 'tong gia tri', 'ck + ship', 'total', 'doanh thu'],
  cost: ['gia von', 'tien von', 'von', 'cost', 'gia nhap'],
  address: ['dia chi', 'dia chi giao', 'address', 'noi nhan'],
  recipient: ['nguoi nhan', 'ten nguoi nhan', 'recipient'],
  tracking: ['mvd', 'ma van don', 'van don', 'tracking'],
  status: ['tinh trang', 'trang thai', 'status'],
  paid: ['da thu du', 'da nhan du', 'thu du', 'thanh toan du', 'paid'],
  note: ['ghi chu', 'note', 'luu y'],
};

const EXPENSE_COLS = {
  date: ['ngay chi', 'ngay', 'date', 'expense date'],
  category: ['khoan muc', 'cac muc', 'muc chi', 'loai chi', 'danh muc', 'category', 'muc'],
  description: ['dien giai', 'noi dung', 'mo ta', 'chi tiet', 'ghi chu', 'description', 'note'],
  qty: ['so luong', 'sl', 'qty'],
  amount: ['so tien', 'tien chi', 'chi phi', 'thanh tien', 'amount', 'tien'],
  ship_fee: ['tien ship', 'phi ship', 'ship', 'ship fee'],
};

const WITHDRAW_COLS = {
  date: ['ngay rut', 'ngay rut coc', 'ngay', 'date'],
  order: ['stt don', 'don', 'stt', 'order'],
  amount: ['so tien rut', 'so tien', 'tien rut', 'amount'],
  kind: ['loai', 'loai rut', 'kind'],
  note: ['ghi chu', 'note'],
};

function matchHeaderRow(rows, colMap, requiredGroups) {
  const maxScan = Math.min(rows.length, 15);
  let best = null;
  for (let r = 0; r < maxScan; r += 1) {
    const row = rows[r];
    const mapping = {};
    let hits = 0;
    for (let c = 0; c < row.length; c += 1) {
      const cellNorm = normalizeVN(String(row[c] || '')).replace(/[():]/g, ' ').replace(/\s+/g, ' ').trim();
      if (!cellNorm) continue;
      for (const [field, aliases] of Object.entries(colMap)) {
        if (mapping[field] !== undefined) continue;
        if (aliases.some((a) => cellNorm === a || cellNorm.includes(a))) {
          mapping[field] = c;
          hits += 1;
          break;
        }
      }
    }
    const meetsReq = requiredGroups.every((group) => group.some((f) => mapping[f] !== undefined));
    if (meetsReq && (!best || hits > best.hits)) best = { headerRow: r, mapping, hits };
  }
  return best;
}

function parseOrdersFromRows(rows, defaultPeriod, warnings, sheetName) {
  const found = matchHeaderRow(rows, ORDER_COLS, [['customer', 'ig', 'items'], ['deposit', 'balance', 'total']]);
  if (!found) return [];

  const { headerRow, mapping } = found;
  const orders = [];
  let seq = 1;

  for (let r = headerRow + 1; r < rows.length; r += 1) {
    const row = rows[r];
    if (!row || row.every((c) => String(c || '').trim() === '')) continue;
    if (isSummaryRow(row)) continue;

    const custName = mapping.customer !== undefined ? String(row[mapping.customer] || '').trim() : '';
    const igRaw = mapping.ig !== undefined ? String(row[mapping.ig] || '').trim().replace(/^@+/, '') : '';
    const phone = mapping.phone !== undefined ? cleanPhone(row[mapping.phone]) : '';
    const itemDesc = mapping.items !== undefined ? String(row[mapping.items] || '').trim() : '';

    let deposit = mapping.deposit !== undefined ? parseMoneyCell(row[mapping.deposit]) : 0;
    let balance = mapping.balance !== undefined ? parseMoneyCell(row[mapping.balance]) : 0;
    const totalCol = mapping.total !== undefined ? parseMoneyCell(row[mapping.total]) : 0;
    const costRaw = mapping.cost !== undefined ? row[mapping.cost] : '';
    const hasCost = String(costRaw ?? '').trim() !== '';
    const costAmount = hasCost ? parseMoneyCell(costRaw) : null;

    if (deposit === 0 && balance === 0 && totalCol > 0) deposit = totalCol;
    else if (balance === 0 && totalCol > deposit) balance = totalCol - deposit;

    if (!custName && !igRaw && !itemDesc) continue;
    if (deposit + balance <= 0) {
      warnings.push(`[${sheetName} · dòng ${r + 1}] Bỏ qua "${custName || itemDesc}" vì tổng tiền = 0`);
      continue;
    }

    const rawDate = mapping.date !== undefined ? row[mapping.date] : '';
    const date = parseDateCell(rawDate, defaultPeriod) || `${defaultPeriod}-01`;
    const qty = mapping.qty !== undefined ? Math.max(1, parseInt(String(row[mapping.qty] || '1'), 10) || 1) : 1;
    const parsedStatus = mapping.status !== undefined ? parseStatusCell(row[mapping.status]) : null;
    const paidText = mapping.paid !== undefined ? normalizeVN(String(row[mapping.paid] || '')) : '';
    const explicitPaid = paidText ? ['co', 'yes', 'true', '1', 'du', 'roi', 'x', 'ok'].some((k) => paidText.includes(k)) : null;

    const status = parsedStatus || 'deposited';
    const receivedInFull = explicitPaid !== null ? explicitPaid : (status === 'delivered' || balance === 0);

    const trackingRaw = mapping.tracking !== undefined ? String(row[mapping.tracking] || '').trim() : '';
    const tracking = trackingRaw
      ? trackingRaw.split(/[,;\n]+/).map((t) => t.trim()).filter(Boolean).map((tracking_no) => ({ leg: 'vn_last_mile', tracking_no }))
      : [];

    const orderNum = mapping.n !== undefined && /^\d+$/.test(String(row[mapping.n] || '').trim())
      ? Number(row[mapping.n])
      : seq;

    orders.push({
      n: orderNum,
      date,
      customer: {
        full_name: custName || (igRaw ? `@${igRaw}` : 'Khách lẻ'),
        ...(igRaw ? { ig_handle: igRaw } : {}),
        ...(phone ? { phone } : {}),
      },
      items: [{ description: itemDesc || 'Sản phẩm order', quantity: qty }],
      deposit,
      balance,
      ...(costAmount != null ? { cost_amount: costAmount } : {}),
      address: mapping.address !== undefined ? String(row[mapping.address] || '').trim() || undefined : undefined,
      recipient_name: mapping.recipient !== undefined ? String(row[mapping.recipient] || '').trim() || undefined : undefined,
      note: mapping.note !== undefined ? String(row[mapping.note] || '').trim() || undefined : undefined,
      status,
      received_in_full: receivedInFull,
      ...(tracking.length ? { tracking } : {}),
    });
    seq += 1;
  }
  return orders;
}

function parseExpensesFromRows(rows, defaultPeriod, warnings, sheetName) {
  const found = matchHeaderRow(rows, EXPENSE_COLS, [['category', 'description'], ['amount']]);
  if (!found) return [];

  const { headerRow, mapping } = found;
  const expenses = [];
  for (let r = headerRow + 1; r < rows.length; r += 1) {
    const row = rows[r];
    if (!row || row.every((c) => String(c || '').trim() === '')) continue;
    if (isSummaryRow(row)) continue;

    const category = mapping.category !== undefined ? String(row[mapping.category] || '').trim() : '';
    const description = mapping.description !== undefined ? String(row[mapping.description] || '').trim() : '';
    const amount = mapping.amount !== undefined ? parseMoneyCell(row[mapping.amount]) : 0;
    const ship_fee = mapping.ship_fee !== undefined ? parseMoneyCell(row[mapping.ship_fee]) : 0;
    const quantity = mapping.qty !== undefined ? Math.max(1, parseInt(String(row[mapping.qty] || '1'), 10) || 1) : 1;

    if (!category && !description) continue;
    if (amount + ship_fee <= 0) continue;

    const date = parseDateCell(mapping.date !== undefined ? row[mapping.date] : '', defaultPeriod) || `${defaultPeriod}-01`;
    expenses.push({ date, period: defaultPeriod, category: category || 'Khác', description: description || category || 'Chi phí', quantity, amount, ship_fee });
  }
  return expenses;
}

function parseWithdrawalsFromRows(rows, defaultPeriod) {
  const found = matchHeaderRow(rows, WITHDRAW_COLS, [['date'], ['amount']]);
  if (!found) return [];

  const { headerRow, mapping } = found;
  const withdrawals = [];
  for (let r = headerRow + 1; r < rows.length; r += 1) {
    const row = rows[r];
    if (!row || row.every((c) => String(c || '').trim() === '')) continue;
    if (isSummaryRow(row)) continue;

    const amount = mapping.amount !== undefined ? parseMoneyCell(row[mapping.amount]) : 0;
    if (amount <= 0) continue;

    const date = parseDateCell(mapping.date !== undefined ? row[mapping.date] : '', defaultPeriod) || `${defaultPeriod}-01`;
    const orderRaw = mapping.order !== undefined ? String(row[mapping.order] || '').trim() : '';
    const order = /^\d+$/.test(orderRaw) ? Number(orderRaw) : null;
    const kindRaw = normalizeVN(mapping.kind !== undefined ? String(row[mapping.kind] || '') : '');
    const kind = kindRaw.includes('cod') || kindRaw.includes('balance') ? 'balance' : kindRaw.includes('khac') || kindRaw.includes('other') ? 'other' : 'deposit';
    const note = mapping.note !== undefined ? String(row[mapping.note] || '').trim() || undefined : undefined;
    withdrawals.push({ date, order, amount, kind, note });
  }
  return withdrawals;
}

// Returns array of period batches (1 batch for single-month/template, or up to 12 batches if importing all monthly sheets)
export function extractHimoImportData(sheets, defaultPeriod, selectedSheet = '__ALL__') {
  const warnings = [];
  const himoMonthlySheets = sheets.filter((s) => s.isHimoMonthly);

  // Case 1: Native HIMO "BẢNG THU - CHI" workbook!
  if (himoMonthlySheets.length > 0) {
    const targets = selectedSheet === '__ALL__'
      ? himoMonthlySheets
      : sheets.filter((s) => s.name === selectedSheet && s.isHimoMonthly);

    const batches = [];
    for (const sh of targets) {
      // If user picked a single sheet, honor manual period override if they changed it, else use sheet's detectedPeriod
      const batchPeriod = targets.length === 1 ? (defaultPeriod || sh.detectedPeriod) : (sh.detectedPeriod || defaultPeriod);
      const parsed = parseHimoMonthlySheet(sh, batchPeriod, warnings);
      if (parsed.orders.length || parsed.expenses.length || parsed.withdrawals.length) {
        batches.push({ ...parsed, sheetName: sh.name.trim() });
      }
    }

    const orders = batches.flatMap((b) => b.orders);
    const expenses = batches.flatMap((b) => b.expenses);
    const withdrawals = batches.flatMap((b) => b.withdrawals);
    const totalRevenue = orders.filter((o) => o.status !== 'cancelled').reduce((s, o) => s + o.deposit + o.balance, 0);
    const totalExpense = expenses.reduce((s, e) => s + e.amount + (e.ship_fee || 0), 0);
    const totalWithdrawn = withdrawals.reduce((s, w) => s + w.amount, 0);

    return {
      isHimoWorkbook: true,
      period: batches.length === 1 ? batches[0].period : defaultPeriod,
      batches,
      orders,
      expenses,
      withdrawals,
      warnings,
      totalRevenue,
      totalExpense,
      totalWithdrawn,
    };
  }

  // Case 2: Standard flat Excel / 3-sheet HIMO Template / CSV
  let orders = [];
  let expenses = [];
  let withdrawals = [];
  const targetSheets = selectedSheet === '__ALL__'
    ? sheets
    : sheets.filter((s) => s.name === selectedSheet);

  for (const sh of targetSheets) {
    const nameNorm = normalizeVN(sh.name);
    let shOrders = [];
    let shExpenses = [];
    let shWithdrawals = [];

    if (nameNorm.includes('rut') || nameNorm.includes('withdraw') || nameNorm.includes('quy')) {
      shWithdrawals = parseWithdrawalsFromRows(sh.rows, defaultPeriod);
    } else if (nameNorm.includes('chi') || nameNorm.includes('expense')) {
      shExpenses = parseExpensesFromRows(sh.rows, defaultPeriod, warnings, sh.name);
    } else if (nameNorm.includes('don') || nameNorm.includes('order') || nameNorm.includes('thu')) {
      shOrders = parseOrdersFromRows(sh.rows, defaultPeriod, warnings, sh.name);
    } else {
      shOrders = parseOrdersFromRows(sh.rows, defaultPeriod, warnings, sh.name);
      if (!shOrders.length) shExpenses = parseExpensesFromRows(sh.rows, defaultPeriod, warnings, sh.name);
      if (!shOrders.length && !shExpenses.length) shWithdrawals = parseWithdrawalsFromRows(sh.rows, defaultPeriod);
    }
    orders = orders.concat(shOrders);
    expenses = expenses.concat(shExpenses);
    withdrawals = withdrawals.concat(shWithdrawals);
  }

  const seenN = new Set();
  orders.forEach((o, idx) => {
    if (seenN.has(o.n)) o.n = idx + 1;
    seenN.add(o.n);
  });

  const totalRevenue = orders.filter((o) => o.status !== 'cancelled').reduce((s, o) => s + o.deposit + o.balance, 0);
  const totalExpense = expenses.reduce((s, e) => s + e.amount + (e.ship_fee || 0), 0);
  const totalWithdrawn = withdrawals.reduce((s, w) => s + w.amount, 0);

  return {
    isHimoWorkbook: false,
    period: defaultPeriod,
    batches: (orders.length || expenses.length || withdrawals.length)
      ? [{ period: defaultPeriod, sheetName: selectedSheet === '__ALL__' ? defaultPeriod : selectedSheet, orders, expenses, withdrawals }]
      : [],
    orders,
    expenses,
    withdrawals,
    warnings,
    totalRevenue,
    totalExpense,
    totalWithdrawn,
  };
}

export async function parseUploadedFile(file) {
  const lower = (file.name || '').toLowerCase();
  if (lower.endsWith('.json')) {
    const text = await file.text();
    const json = JSON.parse(text);
    return { kind: 'json', fileName: file.name, json, sheets: [] };
  }
  if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) {
    const text = await file.text();
    const rows = parseCsvText(text);
    return { kind: 'csv', fileName: file.name, sheets: [{ name: file.name.replace(/\.[^.]+$/, ''), rows, grid: rows, isHimoMonthly: false, detectedPeriod: null }] };
  }
  if (lower.endsWith('.xlsx')) {
    const buf = await file.arrayBuffer();
    const sheets = await readXlsxSheets(buf);
    if (!sheets.length) throw new Error('Không tìm thấy trang tính (sheet) nào trong file Excel');
    return { kind: 'xlsx', fileName: file.name, sheets };
  }
  throw new Error('Chỉ hỗ trợ file .xlsx (Excel), .csv hoặc .json');
}

export function downloadImportTemplate(period = todayISO().slice(0, 7)) {
  const day1 = `${period}-05`;
  const day2 = `${period}-10`;
  const sheets = [
    {
      name: 'Don_hang',
      widths: [6, 13, 20, 18, 14, 34, 6, 15, 15, 15, 30, 14, 22],
      rows: [
        { height: 24, cells: [
          { v: 'STT', s: S_STYLE.HEADER },
          { v: 'Ngày đặt', s: S_STYLE.HEADER },
          { v: 'Tên khách', s: S_STYLE.HEADER },
          { v: 'IG', s: S_STYLE.HEADER },
          { v: 'SĐT', s: S_STYLE.HEADER },
          { v: 'Sản phẩm', s: S_STYLE.HEADER },
          { v: 'SL', s: S_STYLE.HEADER },
          { v: 'Đã cọc', s: S_STYLE.HEADER },
          { v: 'Còn lại (COD)', s: S_STYLE.HEADER },
          { v: 'Giá vốn', s: S_STYLE.HEADER },
          { v: 'Địa chỉ', s: S_STYLE.HEADER },
          { v: 'Trạng thái', s: S_STYLE.HEADER },
          { v: 'Ghi chú', s: S_STYLE.HEADER },
        ] },
        { cells: [
          { v: 1, s: S_STYLE.NUM },
          { v: day1, s: S_STYLE.CENTER },
          { v: 'Nguyễn Minh Anh', s: S_STYLE.CELL },
          { v: 'minhanh.ig', s: S_STYLE.CELL },
          { v: '0901234567', s: S_STYLE.CELL },
          { v: 'Giày sneaker trắng size 37', s: S_STYLE.CELL },
          { v: 1, s: S_STYLE.NUM },
          { v: 1200000, s: S_STYLE.MONEY },
          { v: 300000, s: S_STYLE.MONEY },
          { v: 950000, s: S_STYLE.MONEY },
          { v: '123 Lê Lợi, Q1, TP.HCM', s: S_STYLE.CELL },
          { v: 'Đã cọc', s: S_STYLE.CENTER },
          { v: 'Đơn mẫu — xóa hoặc sửa dòng này', s: S_STYLE.CELL },
        ] },
        { cells: [
          { v: 2, s: S_STYLE.NUM },
          { v: day2, s: S_STYLE.CENTER },
          { v: 'Trần Thu Hà', s: S_STYLE.CELL },
          { v: 'thuha.order', s: S_STYLE.CELL },
          { v: '0912345678', s: S_STYLE.CELL },
          { v: 'Túi xách da đen size S', s: S_STYLE.CELL },
          { v: 1, s: S_STYLE.NUM },
          { v: 1800000, s: S_STYLE.MONEY },
          { v: 0, s: S_STYLE.MONEY },
          { v: 1150000, s: S_STYLE.MONEY },
          { v: '45 Nguyễn Huệ, Đà Nẵng', s: S_STYLE.CELL },
          { v: 'Đã giao', s: S_STYLE.CENTER },
          { v: 'Đã thanh toán đủ', s: S_STYLE.CELL },
        ] },
      ],
    },
    {
      name: 'Bang_chi',
      widths: [13, 20, 34, 6, 15, 15],
      rows: [
        { height: 24, cells: [
          { v: 'Ngày chi', s: S_STYLE.HEADER },
          { v: 'Khoản mục', s: S_STYLE.HEADER },
          { v: 'Diễn giải', s: S_STYLE.HEADER },
          { v: 'SL', s: S_STYLE.HEADER },
          { v: 'Số tiền', s: S_STYLE.HEADER },
          { v: 'Tiền ship', s: S_STYLE.HEADER },
        ] },
        { cells: [
          { v: day1, s: S_STYLE.CENTER },
          { v: 'Chạy QC', s: S_STYLE.CELL },
          { v: 'Chạy quảng cáo Instagram đợt 1', s: S_STYLE.CELL },
          { v: 1, s: S_STYLE.NUM },
          { v: 500000, s: S_STYLE.MONEY },
          { v: 0, s: S_STYLE.MONEY },
        ] },
        { cells: [
          { v: day2, s: S_STYLE.CENTER },
          { v: 'Đóng gói', s: S_STYLE.CELL },
          { v: 'Mua hộp carton + túi chống sốc', s: S_STYLE.CELL },
          { v: 1, s: S_STYLE.NUM },
          { v: 180000, s: S_STYLE.MONEY },
          { v: 25000, s: S_STYLE.MONEY },
        ] },
      ],
    },
    {
      name: 'Rut_quy',
      widths: [13, 10, 16, 14, 28],
      rows: [
        { height: 24, cells: [
          { v: 'Ngày rút', s: S_STYLE.HEADER },
          { v: 'STT đơn', s: S_STYLE.HEADER },
          { v: 'Số tiền rút', s: S_STYLE.HEADER },
          { v: 'Loại', s: S_STYLE.HEADER },
          { v: 'Ghi chú', s: S_STYLE.HEADER },
        ] },
        { cells: [
          { v: day2, s: S_STYLE.CENTER },
          { v: 2, s: S_STYLE.NUM },
          { v: 1800000, s: S_STYLE.MONEY },
          { v: 'deposit', s: S_STYLE.CENTER },
          { v: 'Rút tiền đơn #2', s: S_STYLE.CELL },
        ] },
      ],
    },
  ];
  downloadXlsx(`HIMO_Mau_Nhap_Lieu_${period}.xlsx`, sheets);
}
