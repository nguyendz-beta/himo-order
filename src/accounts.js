// Tài khoản: đăng ký (chờ duyệt), quên mật khẩu bằng mã 6 số gửi qua email, hồ sơ cá nhân, quản lý người dùng.
import crypto from 'node:crypto';
import { n, audit } from './db.js';
import {
  HttpError, bad, conflict, notFound, str, normPhone, hashPassword, verifyPassword, sha256, newToken,
} from './util.js';

export const RESET_TTL_MS = 10 * 60_000;
export const RESET_MAX_ATTEMPTS = 5;
const RESET_COOLDOWN_MS = 60_000;
const RESET_MAX_PER_HOUR = 3;
const GENERIC_CODE_ERROR = 'Mã không đúng hoặc đã hết hạn';

export function normEmail(v, required = false) {
  const s = str(v, 'email', { required, max: 120 });
  if (!s) return null;
  const e = s.toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) throw bad('Email không hợp lệ');
  return e;
}
// Chính sách mật khẩu (theo hướng NIST: ưu tiên độ dài + chặn mật khẩu phổ biến, không bắt buộc ký tự đặc biệt)
export const MIN_PASSWORD = 8;
const COMMON = new Set(`123456 1234567 12345678 123456789 1234567890 0123456789 987654321 9876543210 0987654321 111111 000000 123123 123321
654321 666666 888888 999999 password password1 password123 passw0rd p@ssw0rd qwerty qwerty123 qwertyuiop 1q2w3e4r 1qaz2wsx abc123 abcd1234
abcdef abc12345 iloveyou admin admin123 administrator root letmein welcome welcome1 monkey dragon football baseball master login princess
sunshine shadow superman trustno1 himo himo123 himo2026 himoorder himoshop matkhau matkhau123 matkhau1234 matkhau12345 mk123456 mk1234567
vietnam vietnam123 hanoi123 saigon123 anhyeuem emyeuanh yeuem123 123456abc 123456aa qazwsx zxcvbnm asdfgh asdfghjkl 1234qwer aaaaaa chuhimo
shop123 shopcuatoi nhanvien nhanvien123 quanly quanly123 dangnhap taikhoan`.split(/\s+/));
const KEY_ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1234567890', 'poiuytrewq', 'lkjhgfdsa', 'mnbvcxz', '0987654321'];
// Quá đơn giản: lặp ký tự, dãy liền nhau (kể cả vòng 9→0), hoặc chạy dọc một hàng phím
const isTrivial = (s) => {
  if (s.length < 2) return true;
  let near = 0;
  for (let i = 1; i < s.length; i++) if (Math.abs(s.charCodeAt(i) - s.charCodeAt(i - 1)) <= 1) near++;
  if (near / (s.length - 1) >= 0.75) return true;
  return KEY_ROWS.some((row) => { for (let i = 0; i + 6 <= row.length; i++) if (s.includes(row.slice(i, i + 6))) return true; return false; });
};
export function checkPassword(pw, ctx = {}) {
  if (typeof pw !== 'string') throw bad('Thiếu mật khẩu');
  if (pw.length < MIN_PASSWORD) throw bad(`Mật khẩu tối thiểu ${MIN_PASSWORD} ký tự`);
  if (pw.length > 200) throw bad('Mật khẩu quá dài');
  const lower = pw.toLowerCase();
  const core = lower.replace(/[^a-z0-9]/g, '');
  const noTail = core.replace(/[0-9]+$/, '');
  if (COMMON.has(lower) || COMMON.has(core) || (noTail.length >= 4 && COMMON.has(noTail))) throw bad('Mật khẩu này quá phổ biến, dễ bị đoán. Hãy chọn mật khẩu khác');
  if (new Set(lower).size < 5 || isTrivial(core)) throw bad('Mật khẩu quá đơn giản (ký tự lặp lại, liền nhau hoặc chạy dọc bàn phím)');
  const bits = [ctx.username, ctx.email?.split('@')[0]].filter((v) => v && String(v).length >= 4).map((v) => String(v).toLowerCase().replace(/[^a-z0-9]/g, ''));
  if (bits.some((b) => b.length >= 4 && core.includes(b))) throw bad('Mật khẩu không được chứa tên đăng nhập hoặc email của bạn');
  return pw;
}
const iso = (ms) => new Date(ms).toISOString();

// Tìm tài khoản theo tên đăng nhập, email hoặc số điện thoại (không phân biệt hoa/thường với email, tên)
export function findUserForLogin(db, identifier) {
  const id = String(identifier ?? '').trim();
  if (!id) return { ok: false, reason: 'format' };
  if (id.includes('@')) {
    return { ok: true, user: db.prepare('SELECT * FROM users WHERE email = ?').get(id) ?? null };
  }
  if (/^[\d\s.+()-]+$/.test(id)) {
    const p = normPhone(id);
    if (p) return { ok: true, user: db.prepare('SELECT * FROM users WHERE phone = ?').get(p) ?? null };
  }
  return { ok: false, reason: 'format' };
}

export function findUser(db, identifier) {
  const id = String(identifier ?? '').trim();
  if (!id) return null;
  let u = db.prepare('SELECT * FROM users WHERE username = ?').get(id);
  if (!u && id.includes('@')) u = db.prepare('SELECT * FROM users WHERE email = ?').get(id);
  if (!u && /^[\d\s.+()-]+$/.test(id)) {
    const p = normPhone(id);
    if (p) u = db.prepare('SELECT * FROM users WHERE phone = ?').get(p);
  }
  return u ?? null;
}

export const publicUser = (u) => ({
  id: u.id, username: u.username, role: u.role, owner_id: u.owner_id ?? null,
  full_name: u.full_name ?? null, email: u.email ?? null, phone: u.phone ?? null,
});

// ---------------- Đăng ký (chờ chủ shop duyệt) ----------------
export function registerUser(db, b) {
  const email = normEmail(b.email, true);
  const full_name = str(b.full_name, 'full_name', { required: true, max: 100 });
  const phone = normPhone(b.phone);
  if (phone && !/^0\d{9,10}$/.test(phone)) throw bad('Số điện thoại không hợp lệ');
  checkPassword(b.password, { username: email, email });
  if (db.prepare('SELECT 1 FROM users WHERE email = ? OR username = ?').get(email, email)) throw conflict('Email này đã được đăng ký');
  if (phone && db.prepare('SELECT 1 FROM users WHERE phone = ?').get(phone)) throw conflict('Số điện thoại này đã được đăng ký');
  const r = db.prepare(`INSERT INTO users(username, password_hash, role, active, pending, full_name, email, phone)
                        VALUES (?,?, 'staff', 0, 1, ?,?,?)`).run(email, hashPassword(b.password), full_name, email, n(phone));
  audit(db, null, 'user', Number(r.lastInsertRowid), 'register', { email });
  return { registered: true };
}

// ---------------- Quên mật khẩu ----------------
// Bước 1: tạo mã. Trả về { to, code } để gọi nơi gửi email, hoặc null (không có tài khoản/quá hạn mức) —
// phía API luôn trả lời giống nhau để không lộ email nào có trong hệ thống.
export function requestReset(db, identifier, now = Date.now()) {
  db.prepare('DELETE FROM password_resets WHERE created_at < ?').run(iso(now - 86_400_000));
  const u = findUser(db, identifier);
  if (!u || !u.active || !u.email) return null;
  const rows = db.prepare('SELECT created_at FROM password_resets WHERE user_id = ? AND created_at > ? ORDER BY id DESC').all(u.id, iso(now - 3_600_000));
  if (rows.length >= RESET_MAX_PER_HOUR) return null;
  if (rows[0] && now - Date.parse(rows[0].created_at) < RESET_COOLDOWN_MS) return null;
  db.prepare('UPDATE password_resets SET used = 1 WHERE user_id = ? AND used = 0').run(u.id);
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const salt = crypto.randomBytes(16).toString('hex');
  db.prepare('INSERT INTO password_resets(user_id, salt, code_hash, expires_at, created_at) VALUES (?,?,?,?,?)')
    .run(u.id, salt, sha256(salt + code), iso(now + RESET_TTL_MS), iso(now));
  audit(db, null, 'user', u.id, 'reset_requested');
  return { to: u.email, code, name: u.full_name || u.username };
}

// Bước 2: kiểm tra mã. Đúng → trả token đổi mật khẩu (dùng 1 lần). Sai → đếm lần sai (lưu vào DB, nên
// KHÔNG ném lỗi ở đây: lỗi sẽ làm hoàn tác giao dịch và xóa luôn bộ đếm). Trả { ok:false } để API trả 422.
export function verifyResetCode(db, identifier, code, now = Date.now()) {
  const u = findUser(db, identifier);
  const row = u && db.prepare(`SELECT * FROM password_resets WHERE user_id = ? AND used = 0 AND token_hash IS NULL
                               AND expires_at > ? ORDER BY id DESC LIMIT 1`).get(u.id, iso(now));
  if (!row) return { ok: false, message: GENERIC_CODE_ERROR };
  const given = sha256(row.salt + String(code ?? '').trim());
  const good = crypto.timingSafeEqual(Buffer.from(given), Buffer.from(row.code_hash));
  if (!good) {
    const attempts = row.attempts + 1;
    db.prepare('UPDATE password_resets SET attempts = ?, used = ? WHERE id = ?').run(attempts, attempts >= RESET_MAX_ATTEMPTS ? 1 : 0, row.id);
    return { ok: false, message: attempts >= RESET_MAX_ATTEMPTS ? 'Nhập sai quá nhiều lần, hãy yêu cầu mã mới' : GENERIC_CODE_ERROR };
  }
  const token = newToken();
  db.prepare('UPDATE password_resets SET token_hash = ?, expires_at = ? WHERE id = ?').run(sha256(token), iso(now + RESET_TTL_MS), row.id);
  return { ok: true, reset_token: token };
}

// Bước 3: đặt mật khẩu mới bằng token; đăng xuất mọi thiết bị.
export function completeReset(db, token, newPassword, now = Date.now()) {
  const row = typeof token === 'string' && token
    ? db.prepare('SELECT * FROM password_resets WHERE token_hash = ? AND used = 0 AND expires_at > ?').get(sha256(token), iso(now)) : null;
  if (!row) throw new HttpError(400, 'reset_expired', 'Phiên đặt lại mật khẩu đã hết hạn, hãy yêu cầu mã mới');
  const who = db.prepare('SELECT username, email FROM users WHERE id = ?').get(row.user_id);
  const pw = checkPassword(newPassword, who);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(pw), row.user_id);
  db.prepare('UPDATE password_resets SET used = 1 WHERE user_id = ?').run(row.user_id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.user_id);
  audit(db, null, 'user', row.user_id, 'password_reset');
  return { reset: true, to: db.prepare('SELECT email FROM users WHERE id = ?').get(row.user_id)?.email ?? null };
}

// ---------------- Hồ sơ cá nhân ----------------
export const maskEmail = (e) => (e ? e.replace(/^(.)[^@]*(@.*)$/, '$1***$2') : '');

// Đổi tên / SĐT. Email KHÔNG đổi ở đây (phải qua requestEmailChange + mã xác nhận). Việc nhập lại mật khẩu
// khi đổi SĐT do tầng API kiểm tra trước khi gọi hàm này.
export function updateMe(db, user, b) {
  const cur = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  if ('email' in b && (normEmail(b.email) ?? null) !== (cur.email ?? null)) throw bad('Đổi email cần xác nhận bằng mã gửi tới email mới');
  const phone = 'phone' in b ? normPhone(b.phone) : cur.phone;
  if (phone && !/^0\d{9,10}$/.test(phone)) throw bad('Số điện thoại không hợp lệ');
  if (phone && db.prepare('SELECT 1 FROM users WHERE phone = ? AND id <> ?').get(phone, user.id)) throw conflict('Số điện thoại này đã được dùng cho tài khoản khác');
  const full_name = 'full_name' in b ? str(b.full_name, 'full_name', { max: 100 }) : cur.full_name;
  db.prepare('UPDATE users SET full_name = ?, phone = ? WHERE id = ?').run(n(full_name), n(phone), user.id);
  audit(db, user, 'user', user.id, 'profile');
  return publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(user.id));
}

// Đổi mật khẩu — 2 lớp: (1) mật khẩu hiện tại (tầng API kiểm tra)  (2) mã 6 số gửi tới email của tài khoản.
// Kẻ biết mật khẩu nhưng không vào được hộp thư thì không đổi được. Tài khoản chưa có email phải thêm email trước.
export function requestPasswordChange(db, user, now = Date.now()) {
  const cur = db.prepare('SELECT email, full_name, username FROM users WHERE id = ?').get(user.id);
  if (!cur.email) throw new HttpError(409, 'no_email', 'Tài khoản chưa có email. Hãy thêm email (bấm vào tên của bạn) trước khi đổi mật khẩu');
  db.prepare('DELETE FROM password_change_codes WHERE created_at < ?').run(iso(now - 86_400_000));
  const recent = db.prepare('SELECT created_at FROM password_change_codes WHERE user_id = ? AND created_at > ? ORDER BY id DESC').all(user.id, iso(now - 3_600_000));
  if (recent.length >= RESET_MAX_PER_HOUR + 2) throw new HttpError(429, 'too_many_requests', 'Yêu cầu mã quá nhiều lần, vui lòng thử lại sau');
  if (recent[0] && now - Date.parse(recent[0].created_at) < RESET_COOLDOWN_MS) throw new HttpError(429, 'too_many_requests', 'Vui lòng đợi 1 phút rồi yêu cầu gửi lại mã');
  db.prepare('UPDATE password_change_codes SET used = 1 WHERE user_id = ? AND used = 0').run(user.id);
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const salt = crypto.randomBytes(16).toString('hex');
  db.prepare('INSERT INTO password_change_codes(user_id, salt, code_hash, expires_at, created_at) VALUES (?,?,?,?,?)').run(user.id, salt, sha256(salt + code), iso(now + RESET_TTL_MS), iso(now));
  audit(db, user, 'user', user.id, 'password_change_requested');
  return { to: cur.email, code };
}
// Trả { ok:false, status, message } khi mã sai (không ném lỗi để bộ đếm lần sai được ghi lại). Chính sách mật khẩu được
// kiểm tra TRƯỚC khi tiêu thụ mã, nên mật khẩu yếu chỉ báo lỗi mà không mất mã.
export function changePassword(db, user, currentToken, b, now = Date.now()) {
  const cur = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  checkPassword(b.new_password, cur);
  if (verifyPassword(String(b.new_password), cur.password_hash)) throw bad('Mật khẩu mới phải khác mật khẩu hiện tại');
  const row = db.prepare('SELECT * FROM password_change_codes WHERE user_id = ? AND used = 0 AND expires_at > ? ORDER BY id DESC LIMIT 1').get(user.id, iso(now));
  if (!row) return { ok: false, status: 422, message: 'Chưa có mã hợp lệ. Hãy bấm "Gửi mã xác nhận" để nhận mã mới' };
  const good = crypto.timingSafeEqual(Buffer.from(sha256(row.salt + String(b.code ?? '').trim())), Buffer.from(row.code_hash));
  if (!good) {
    const attempts = row.attempts + 1;
    db.prepare('UPDATE password_change_codes SET attempts = ?, used = ? WHERE id = ?').run(attempts, attempts >= RESET_MAX_ATTEMPTS ? 1 : 0, row.id);
    return { ok: false, status: 422, message: attempts >= RESET_MAX_ATTEMPTS ? 'Nhập sai quá nhiều lần, hãy yêu cầu mã mới' : GENERIC_CODE_ERROR };
  }
  db.prepare('UPDATE password_change_codes SET used = 1 WHERE user_id = ?').run(user.id);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(b.new_password), user.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(user.id, sha256(currentToken));
  audit(db, user, 'user', user.id, 'password_change');
  return { ok: true, to: cur.email };
}

// Đổi email: cần mã gửi tới EMAIL CŨ (chứng minh chính chủ cho phép) VÀ mã gửi tới EMAIL MỚI (chứng minh sở hữu địa chỉ đó).
// Nếu chỉ cần mã ở email mới thì kẻ biết mật khẩu sẽ đổi sang email của hắn rồi bấm "Quên mật khẩu" để chiếm tài khoản.
const newCode = () => { const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0'); const salt = crypto.randomBytes(16).toString('hex'); return { code, salt, hash: sha256(salt + code) }; };
export function requestEmailChange(db, user, rawNewEmail, now = Date.now()) {
  const nextEmail = normEmail(rawNewEmail, true);
  const cur = db.prepare('SELECT email FROM users WHERE id = ?').get(user.id);
  if (nextEmail === cur.email) throw bad('Email mới trùng với email hiện tại');
  // Báo chung chung, không cho biết email đó đã thuộc về ai
  if (db.prepare('SELECT 1 FROM users WHERE email = ? OR username = ?').get(nextEmail, nextEmail)) throw conflict('Không thể dùng email này');
  db.prepare('UPDATE email_changes SET used = 1 WHERE user_id = ? AND used = 0').run(user.id);
  const nw = newCode(); const old = cur.email ? newCode() : null;
  db.prepare('INSERT INTO email_changes(user_id, new_email, salt, code_hash, old_salt, old_code_hash, expires_at, created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(user.id, nextEmail, nw.salt, nw.hash, old?.salt ?? null, old?.hash ?? null, iso(now + RESET_TTL_MS), iso(now));
  audit(db, user, 'user', user.id, 'email_change_requested', { to: nextEmail });
  return { to: nextEmail, code: nw.code, old: cur.email, oldCode: old?.code ?? null };
}
// codes = { new, old }. Sai: trả { ok:false } (không ném lỗi) để bộ đếm lần sai được ghi lại.
export function confirmEmailChange(db, user, codes, currentToken, now = Date.now()) {
  const row = db.prepare('SELECT * FROM email_changes WHERE user_id = ? AND used = 0 AND recovery = 0 AND expires_at > ? ORDER BY id DESC LIMIT 1').get(user.id, iso(now));
  if (!row) return { ok: false, message: GENERIC_CODE_ERROR };
  const same = (salt, hash, given) => crypto.timingSafeEqual(Buffer.from(sha256(salt + String(given ?? '').trim())), Buffer.from(hash));
  const goodNew = same(row.salt, row.code_hash, codes.new);
  const goodOld = row.old_code_hash ? same(row.old_salt, row.old_code_hash, codes.old) : true;
  if (!goodNew || !goodOld) {
    const attempts = row.attempts + 1;
    db.prepare('UPDATE email_changes SET attempts = ?, used = ? WHERE id = ?').run(attempts, attempts >= RESET_MAX_ATTEMPTS ? 1 : 0, row.id);
    return { ok: false, message: attempts >= RESET_MAX_ATTEMPTS ? 'Nhập sai quá nhiều lần, hãy yêu cầu mã mới' : GENERIC_CODE_ERROR };
  }
  if (db.prepare('SELECT 1 FROM users WHERE (email = ? OR username = ?) AND id <> ?').get(row.new_email, row.new_email, user.id)) {
    db.prepare('UPDATE email_changes SET used = 1 WHERE id = ?').run(row.id);
    return { ok: false, message: 'Không thể dùng email này' };
  }
  const prev = db.prepare('SELECT email FROM users WHERE id = ?').get(user.id).email;
  db.prepare('UPDATE users SET email = ? WHERE id = ?').run(row.new_email, user.id);
  db.prepare('UPDATE email_changes SET used = 1 WHERE user_id = ?').run(user.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(user.id, sha256(currentToken));
  audit(db, user, 'user', user.id, 'email_changed', { from: prev, to: row.new_email });
  return { ok: true, old: prev, email: row.new_email };
}

// ---------------- Khôi phục email chủ shop khi MẤT quyền vào email cũ ----------------
// Không có mã từ email cũ nên KHÔNG được tự đổi: chủ phải chứng minh sở hữu email MỚI bằng mã 6 số, rồi lập đề nghị
// để chủ CÒN LẠI duyệt (nên gọi điện xác nhận trực tiếp). Mã loại này (recovery=1) không dùng được cho đường đổi email thường.
export function requestEmailRecovery(db, user, rawNewEmail, now = Date.now()) {
  if (user.role !== 'owner') throw new HttpError(403, 'forbidden', 'Chỉ chủ shop dùng được chức năng này');
  const others = db.prepare("SELECT COUNT(*) n FROM users WHERE role = 'owner' AND active = 1 AND id <> ?").get(user.id).n;
  if (!others) throw conflict('Hệ thống chỉ còn một chủ shop nên không có ai để duyệt. Người quản trị máy chủ dùng lệnh "npm run set-email" (có ghi nhật ký)');
  const nextEmail = normEmail(rawNewEmail, true);
  const cur = db.prepare('SELECT email FROM users WHERE id = ?').get(user.id);
  if (nextEmail === cur.email) throw bad('Email mới trùng với email hiện tại');
  if (db.prepare('SELECT 1 FROM users WHERE email = ? OR username = ?').get(nextEmail, nextEmail)) throw conflict('Không thể dùng email này');
  db.prepare('UPDATE email_changes SET used = 1 WHERE user_id = ? AND used = 0').run(user.id);
  const nw = newCode();
  db.prepare('INSERT INTO email_changes(user_id, new_email, salt, code_hash, recovery, expires_at, created_at) VALUES (?,?,?,?,1,?,?)')
    .run(user.id, nextEmail, nw.salt, nw.hash, iso(now + RESET_TTL_MS), iso(now));
  audit(db, user, 'user', user.id, 'email_recovery_requested', { to: nextEmail });
  return { to: nextEmail, code: nw.code, old: cur.email };
}
// Nhập đúng mã gửi tới email mới → trả { ok:true, old, email } để tầng trên lập đề nghị chờ chủ kia duyệt. Sai mã: { ok:false } (không ném lỗi, để đếm lần sai).
export function verifyEmailRecoveryCode(db, user, code, now = Date.now()) {
  const row = db.prepare('SELECT * FROM email_changes WHERE user_id = ? AND used = 0 AND recovery = 1 AND expires_at > ? ORDER BY id DESC LIMIT 1').get(user.id, iso(now));
  if (!row) return { ok: false, message: GENERIC_CODE_ERROR };
  const good = crypto.timingSafeEqual(Buffer.from(sha256(row.salt + String(code ?? '').trim())), Buffer.from(row.code_hash));
  if (!good) {
    const attempts = row.attempts + 1;
    db.prepare('UPDATE email_changes SET attempts = ?, used = ? WHERE id = ?').run(attempts, attempts >= RESET_MAX_ATTEMPTS ? 1 : 0, row.id);
    return { ok: false, message: attempts >= RESET_MAX_ATTEMPTS ? 'Nhập sai quá nhiều lần, hãy yêu cầu mã mới' : GENERIC_CODE_ERROR };
  }
  db.prepare('UPDATE email_changes SET used = 1 WHERE id = ?').run(row.id);
  return { ok: true, email: row.new_email, old: db.prepare('SELECT email FROM users WHERE id = ?').get(user.id).email };
}
// Áp dụng khi chủ kia đã duyệt (gọi từ governance.decideChange)
export function applyEmailRecovery(db, proposer, payload, meta = {}) {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(payload.user_id);
  if (!u || u.role !== 'owner') throw conflict('Tài khoản không còn là chủ shop');
  if (db.prepare('SELECT 1 FROM users WHERE (email = ? OR username = ?) AND id <> ?').get(payload.new_email, payload.new_email, u.id)) throw conflict('Email này đã được dùng cho tài khoản khác');
  db.prepare('UPDATE users SET email = ? WHERE id = ?').run(payload.new_email, u.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
  audit(db, proposer, 'user', u.id, 'email_changed', { from: u.email, to: payload.new_email, via: 'recovery', ...meta });
  if (u.email) db.__outbox?.push({ to: u.email, subject: 'Email đăng nhập HIMO của bạn đã được thay bằng email khác', text: `Email đăng nhập tài khoản chủ shop HIMO của bạn vừa được đổi từ địa chỉ này sang ${maskEmail(payload.new_email)} theo quy trình khôi phục (có chủ còn lại duyệt). Mọi thiết bị đang đăng nhập đã bị đăng xuất.\n\nNếu bạn không biết việc này, hãy liên hệ ngay chủ còn lại.\n\nHIMO` });
}

// ---------------- Quản lý tài khoản (chủ shop) ----------------
export function listUsers(db) {
  return db.prepare(`SELECT id, username, full_name, email, phone, role, owner_id, active, pending, created_at
                     FROM users ORDER BY pending DESC, active DESC, id`).all();
}
const activeOwners = (db) => db.prepare("SELECT COUNT(*) c FROM users WHERE role = 'owner' AND active = 1").get().c;
export function approveUser(db, actor, id) {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!u) throw notFound('tài khoản');
  db.prepare('UPDATE users SET active = 1, pending = 0 WHERE id = ?').run(id);
  audit(db, actor, 'user', id, 'approve', { username: u.username, email: u.email, role: u.role });
  return listUsers(db);
}
export function setUserActive(db, actor, id, active) {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!u) throw notFound('tài khoản');
  if (u.pending) throw conflict('Tài khoản đang chờ duyệt — hãy bấm Duyệt hoặc Từ chối');
  if (!active) {
    // Hai chủ shop NGANG QUYỀN: không ai được khóa tài khoản chủ còn lại (kể cả khi người kia vắng mặt)
    if (u.role === 'owner' && u.id !== actor.id) throw conflict('Hai chủ shop ngang quyền: không ai được khóa tài khoản của chủ còn lại. Mỗi người tự quản tài khoản của mình');
    if (u.id === actor.id) throw conflict('Không thể tự khóa tài khoản của mình');
    if (u.role === 'owner' && u.active && activeOwners(db) <= 1) throw conflict('Không thể khóa chủ shop cuối cùng');
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  }
  db.prepare('UPDATE users SET active = ? WHERE id = ?').run(active ? 1 : 0, id);
  audit(db, actor, 'user', id, active ? 'enable' : 'disable', { username: u.username, email: u.email, role: u.role });
  return listUsers(db);
}
export function rejectUser(db, actor, id) {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!u) throw notFound('tài khoản');
  if (!u.pending) throw conflict('Chỉ xóa được tài khoản đang chờ duyệt (tài khoản đã dùng thì hãy khóa)');
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  audit(db, actor, 'user', id, 'reject', { email: u.email });
  return listUsers(db);
}
