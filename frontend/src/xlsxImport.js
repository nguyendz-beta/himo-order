// Pure-JS Excel (.xlsx), CSV & JSON importer for HIMO Order (zero external dependencies).
// Reads .xlsx via ZIP central directory + native DecompressionStream('deflate-raw') + XML DOMParser,
// maps flexible Vietnamese headers to HIMO orders / expenses / withdrawals, and generates a ready-to-use .xlsx template.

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

  // Find End of Central Directory (EOCD) signature 0x06054b50 from end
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

function colLettersToIndex(ref) {
  const letters = (ref || '').replace(/[^A-Za-z]/g, '').toUpperCase();
  let n = 0;
  for (let i = 0; i < letters.length; i += 1) {
    n = n * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, n - 1);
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

  // 1. Shared strings table
  const shared = [];
  const ssBytes = files.get('xl/sharedStrings.xml');
  if (ssBytes) {
    const ssDoc = parseXml(ssBytes);
    for (const si of byLocalName(ssDoc, 'si')) {
      const ts = byLocalName(si, 't');
      shared.push(ts.map((t) => t.textContent || '').join(''));
    }
  }

  // 2. Workbook relationships (rId -> target path)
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

  // 3. Sheet list from workbook.xml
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

  // 4. Parse each worksheet to 2D array of cell values
  const sheets = [];
  for (const def of sheetDefs) {
    const bytes = files.get(def.target);
    if (!bytes) continue;
    const doc = parseXml(bytes);
    const rows = [];
    for (const rowEl of byLocalName(doc, 'row')) {
      const row = [];
      let fallbackCol = 0;
      for (const cell of byLocalName(rowEl, 'c')) {
        const ref = cell.getAttribute('r');
        const colIdx = ref ? colLettersToIndex(ref) : fallbackCol;
        fallbackCol = colIdx + 1;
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
        row[colIdx] = typeof val === 'string' ? val.trim() : val;
      }
      if (row.some((cell) => cell !== undefined && String(cell).trim() !== '')) {
        rows.push(row.map((cell) => (cell === undefined ? '' : cell)));
      }
    }
    sheets.push({ name: def.name, rows });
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

// ---------- Value normalizers (Date, Money, Phone, Status) ----------
export function parseMoneyCell(val) {
  if (val == null || val === '') return 0;
  if (typeof val === 'number' && Number.isFinite(val)) return Math.round(val);
  let s = String(val).trim().toLowerCase();
  if (!s || s === '-' || s === '—') return 0;
  // Support shorthand like "450k" or "1.2tr"
  const kMatch = /^(-?\d+(?:[.,]\d+)?)\s*k\b/.exec(s);
  if (kMatch) return Math.round(Number(kMatch[1].replace(',', '.')) * 1000);
  const trMatch = /^(-?\d+(?:[.,]\d+)?)\s*(?:tr|m)\b/.exec(s);
  if (trMatch) return Math.round(Number(trMatch[1].replace(',', '.')) * 1_000_000);
  // Strip currency & spaces
  s = s.replace(/vnd|vnđ|đ|₫|\s/g, '');
  // Standard numeric string with decimal .00 from Excel (e.g. "1750000" or "1750000.0")
  if (/^-?\d+\.\d{1,2}$/.test(s)) return Math.round(Number(s));
  // Vietnamese thousand separators (dots or commas)
  const digits = s.replace(/[^0-9-]/g, '');
  const n = Number(digits);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

export function parseDateCell(val, fallbackPeriod) {
  const year = (fallbackPeriod || todayISO().slice(0, 7)).slice(0, 4);
  const month = (fallbackPeriod || todayISO().slice(0, 7)).slice(5, 7);
  if (val == null || val === '') return `${year}-${month}-01`;
  const str = String(val).trim();
  if (!str) return `${year}-${month}-01`;

  // Excel serial date number (e.g., 46365 -> 2026-12-09)
  if (/^\d{5}(?:\.\d+)?$/.test(str)) {
    const serial = Math.floor(Number(str));
    if (serial >= 35000 && serial <= 65000) {
      const utcMs = (serial - 25569) * 86_400_000;
      const d = new Date(utcMs);
      if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
    }
  }

  // ISO YYYY-MM-DD or YYYY/MM/DD
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(str);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;

  // Vietnamese DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(str);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }

  // Short DD/MM (fills year from selected period)
  m = /^(\d{1,2})[/.-](\d{1,2})$/.exec(str);
  if (m) return `${year}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;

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

function isSummaryRow(row) {
  const joined = normalizeVN(row.slice(0, 4).join(' '));
  return /^(tong|tong cong|cong|total|sum)\b/.test(joined.trim());
}

// ---------- Header Matching Dictionaries ----------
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
  paid: ['da thu du', 'thu du', 'thanh toan du', 'paid'],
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
    if (meetsReq && (!best || hits > best.hits)) {
      best = { headerRow: r, mapping, hits };
    }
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

    if (deposit === 0 && balance === 0 && totalCol > 0) {
      deposit = totalCol;
    } else if (balance === 0 && totalCol > deposit) {
      balance = totalCol - deposit;
    }

    // Ignore empty filler lines or non-order rows
    if (!custName && !igRaw && !itemDesc) continue;
    if (deposit + balance <= 0) {
      warnings.push(`[${sheetName} · dòng ${r + 1}] Bỏ qua "${custName || itemDesc}" vì tổng tiền = 0`);
      continue;
    }

    const rawDate = mapping.date !== undefined ? row[mapping.date] : '';
    const date = parseDateCell(rawDate, defaultPeriod);
    if (!date) {
      warnings.push(`[${sheetName} · dòng ${r + 1}] Ngày "${rawDate}" không hợp lệ, đã dùng ngày đầu kỳ ${defaultPeriod}-01`);
    }

    const qty = mapping.qty !== undefined ? Math.max(1, parseInt(String(row[mapping.qty] || '1'), 10) || 1) : 1;
    const parsedStatus = mapping.status !== undefined ? parseStatusCell(row[mapping.status]) : null;
    const paidText = mapping.paid !== undefined ? normalizeVN(String(row[mapping.paid] || '')) : '';
    const explicitPaid = paidText ? ['co', 'yes', 'true', '1', 'du', 'roi', 'x', 'ok'].some((k) => paidText.includes(k)) : null;

    const status = parsedStatus || (balance === 0 ? 'deposited' : 'deposited');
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
      date: date || `${defaultPeriod}-01`,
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

    const rawDate = mapping.date !== undefined ? row[mapping.date] : '';
    const date = parseDateCell(rawDate, defaultPeriod) || `${defaultPeriod}-01`;

    expenses.push({
      date,
      period: defaultPeriod,
      category: category || 'Khác',
      description: description || category || 'Chi phí',
      quantity,
      amount,
      ship_fee,
    });
  }
  return expenses;
}

function parseWithdrawalsFromRows(rows, defaultPeriod, warnings, sheetName) {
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

    const rawDate = mapping.date !== undefined ? row[mapping.date] : '';
    const date = parseDateCell(rawDate, defaultPeriod) || `${defaultPeriod}-01`;
    const orderRaw = mapping.order !== undefined ? String(row[mapping.order] || '').trim() : '';
    const order = /^\d+$/.test(orderRaw) ? Number(orderRaw) : null;
    const kindRaw = normalizeVN(mapping.kind !== undefined ? String(row[mapping.kind] || '') : '');
    const kind = kindRaw.includes('cod') || kindRaw.includes('balance') ? 'balance' : kindRaw.includes('khac') || kindRaw.includes('other') ? 'other' : 'deposit';
    const note = mapping.note !== undefined ? String(row[mapping.note] || '').trim() || undefined : undefined;

    withdrawals.push({ date, order, amount, kind, note });
  }
  return withdrawals;
}

export function extractHimoImportData(sheets, defaultPeriod, selectedSheet = '__ALL__') {
  const warnings = [];
  let orders = [];
  let expenses = [];
  let withdrawals = [];
  const sheetSummary = [];

  const targetSheets = selectedSheet === '__ALL__'
    ? sheets
    : sheets.filter((s) => s.name === selectedSheet);

  for (const sh of targetSheets) {
    const nameNorm = normalizeVN(sh.name);
    let shOrders = [];
    let shExpenses = [];
    let shWithdrawals = [];

    if (nameNorm.includes('rut') || nameNorm.includes('withdraw') || nameNorm.includes('quy')) {
      shWithdrawals = parseWithdrawalsFromRows(sh.rows, defaultPeriod, warnings, sh.name);
    } else if (nameNorm.includes('chi') || nameNorm.includes('expense')) {
      shExpenses = parseExpensesFromRows(sh.rows, defaultPeriod, warnings, sh.name);
    } else if (nameNorm.includes('don') || nameNorm.includes('order') || nameNorm.includes('thu')) {
      shOrders = parseOrdersFromRows(sh.rows, defaultPeriod, warnings, sh.name);
    } else {
      // Auto-detect by column signature
      shOrders = parseOrdersFromRows(sh.rows, defaultPeriod, warnings, sh.name);
      if (!shOrders.length) {
        shExpenses = parseExpensesFromRows(sh.rows, defaultPeriod, warnings, sh.name);
      }
      if (!shOrders.length && !shExpenses.length) {
        shWithdrawals = parseWithdrawalsFromRows(sh.rows, defaultPeriod, warnings, sh.name);
      }
    }

    orders = orders.concat(shOrders);
    expenses = expenses.concat(shExpenses);
    withdrawals = withdrawals.concat(shWithdrawals);
    if (shOrders.length || shExpenses.length || shWithdrawals.length) {
      sheetSummary.push({
        name: sh.name,
        orders: shOrders.length,
        expenses: shExpenses.length,
        withdrawals: shWithdrawals.length,
      });
    }
  }

  // Re-index order numbers uniquely if combining multiple sheets
  const seenN = new Set();
  orders.forEach((o, idx) => {
    if (seenN.has(o.n)) o.n = idx + 1;
    seenN.add(o.n);
  });

  const totalRevenue = orders.filter((o) => o.status !== 'cancelled').reduce((s, o) => s + o.deposit + o.balance, 0);
  const totalExpense = expenses.reduce((s, e) => s + e.amount + (e.ship_fee || 0), 0);
  const totalWithdrawn = withdrawals.reduce((s, w) => s + w.amount, 0);

  return {
    period: defaultPeriod,
    orders,
    expenses,
    withdrawals,
    warnings,
    sheetSummary,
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
    return {
      kind: 'json',
      fileName: file.name,
      json,
      sheets: [],
    };
  }
  if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) {
    const text = await file.text();
    const rows = parseCsvText(text);
    return {
      kind: 'csv',
      fileName: file.name,
      sheets: [{ name: file.name.replace(/\.[^.]+$/, ''), rows }],
    };
  }
  if (lower.endsWith('.xlsx')) {
    const buf = await file.arrayBuffer();
    const sheets = await readXlsxSheets(buf);
    if (!sheets.length) throw new Error('Không tìm thấy trang tính (sheet) nào trong file Excel');
    return {
      kind: 'xlsx',
      fileName: file.name,
      sheets,
    };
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
