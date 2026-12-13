import crypto from 'node:crypto';

export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
export const bad = (msg, details) => new HttpError(422, 'validation_error', msg, details);
export const notFound = (what) => new HttpError(404, 'not_found', `Không tìm thấy ${what}`);
export const conflict = (msg, details) => new HttpError(409, 'conflict', msg, details);

// Tiền VND: nhận 1750000 hoặc "1.750.000"
export function money(v, field, { min = 0, required = true } = {}) {
  if (v === undefined || v === null || v === '') {
    if (!required) return null;
    throw bad(`${field} là bắt buộc`);
  }
  const n = typeof v === 'string' ? Number(v.replace(/[.,\s₫đ]/g, '')) : v;
  if (!Number.isInteger(n)) throw bad(`${field} phải là số nguyên (VND)`);
  if (n < min) throw bad(`${field} phải ≥ ${min}`);
  return n;
}

// Ngày: 'YYYY-MM-DD' hoặc 'D/M/YYYY'
export function isoDate(v, field = 'date') {
  if (typeof v !== 'string') throw bad(`${field} không hợp lệ`);
  const s = v.trim();
  let m, y, mo, d;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) [y, mo, d] = [+m[1], +m[2], +m[3]];
  else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s))) [d, mo, y] = [+m[1], +m[2], +m[3]];
  else throw bad(`${field} không hợp lệ (dùng YYYY-MM-DD hoặc D/M/YYYY)`);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d)
    throw bad(`${field} không tồn tại: ${s}`);
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
export const periodOf = (iso) => iso.slice(0, 7);
export function periodStr(v, field = 'period') {
  if (typeof v !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) throw bad(`${field} phải có dạng YYYY-MM`);
  return v;
}
// Ngày hôm nay theo giờ Việt Nam
export const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
export function daysBetween(a, b) {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
}

export function str(v, field, { required = false, max = 500 } = {}) {
  if (v === undefined || v === null || String(v).trim() === '') {
    if (required) throw bad(`${field} là bắt buộc`);
    return null;
  }
  const s = String(v).trim();
  if (s.length > max) throw bad(`${field} quá dài (tối đa ${max} ký tự)`);
  return s;
}
export function oneOf(v, list, field) {
  if (!list.includes(v)) throw bad(`${field} phải là một trong: ${list.join(', ')}`);
  return v;
}
// SĐT: bỏ ký tự lạ; số 9 chữ số (mất số 0 đầu như "901234567") thì thêm 0
export function normPhone(v) {
  if (v === undefined || v === null) return null;
  const d = String(v).replace(/\D/g, '');
  if (!d) return null;
  return d.length === 9 ? '0' + d : d;
}
export const cleanIg = (v) => {
  const s = str(v, 'ig_handle', { max: 60 });
  return s ? s.replace(/^@/, '') : null;
};

// ---- Mật khẩu & token ----
// ---- Băm mật khẩu: scrypt (một chiều, có salt ngẫu nhiên, tốn bộ nhớ nên khó dò bằng card đồ họa) ----
// Định dạng: scrypt$N$r$p$salt$hash — tham số nằm trong chuỗi nên có thể nâng độ khó về sau mà hash cũ vẫn kiểm tra được.
// Hash kiểu cũ (scrypt$salt$hash, N=16384) vẫn đăng nhập được và tự được nâng cấp ở lần đăng nhập kế tiếp.
// N=65536, r=8 (~64 MB RAM mỗi lần băm) theo khuyến nghị OWASP. HIMO_SCRYPT_N chỉ để chạy test cho nhanh.
const scryptTarget = () => ({ N: Number(process.env.HIMO_SCRYPT_N) || 1 << 16, r: 8, p: 1 });
const SCRYPT_MAXMEM = 512 * 1024 * 1024;
export function hashPassword(pw) {
  const { N, r, p } = scryptTarget();
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw, salt, 64, { N, r, p, maxmem: SCRYPT_MAXMEM });
  return `scrypt$${N}$${r}$${p}$${salt.toString('hex')}$${h.toString('hex')}`;
}
function parseHash(stored) {
  const parts = String(stored ?? '').split('$');
  if (parts[0] !== 'scrypt') return null;
  if (parts.length === 3) return { N: 16384, r: 8, p: 1, salt: parts[1], hash: parts[2] }; // kiểu cũ
  if (parts.length !== 6) return null;
  const [, N, r, p, salt, hash] = parts;
  const s = { N: Number(N), r: Number(r), p: Number(p), salt, hash };
  // chặn tham số vô lý (dữ liệu bị sửa có thể làm treo máy chủ vì tốn RAM/CPU)
  if (![s.N, s.r, s.p].every(Number.isInteger) || s.N < 1024 || s.N > 1 << 20 || (s.N & (s.N - 1)) !== 0 || s.r < 1 || s.r > 16 || s.p < 1 || s.p > 4) return null;
  return s;
}
export function verifyPassword(pw, stored) {
  const s = parseHash(stored);
  if (!s || !/^[0-9a-f]+$/i.test(s.hash) || !/^[0-9a-f]+$/i.test(s.salt)) return false;
  const want = Buffer.from(s.hash, 'hex');
  const h = crypto.scryptSync(String(pw), Buffer.from(s.salt, 'hex'), want.length, { N: s.N, r: s.r, p: s.p, maxmem: SCRYPT_MAXMEM });
  return crypto.timingSafeEqual(h, want);
}
// true nếu hash đang yếu hơn mức hiện hành (hoặc kiểu cũ) → nên băm lại ngay khi người dùng vừa nhập đúng mật khẩu
export function needsRehash(stored) {
  const s = parseHash(stored); const t = scryptTarget();
  return !s || s.N < t.N || s.r < t.r || s.p < t.p;
}
// Băm giả để mất thời gian như thật khi tên đăng nhập không tồn tại (chống đoán tài khoản qua thời gian phản hồi)
let dummy = null;
export function dummyVerify(pw) { dummy ??= hashPassword('khong-ai-dung-mat-khau-nay'); verifyPassword(String(pw ?? ''), dummy); return false; }
export const newToken = () => crypto.randomBytes(32).toString('hex');
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
