// API REST JSON, không phụ thuộc thư viện ngoài. createApp(db) trả về request listener của node:http.
import { HttpError, bad, hashPassword, verifyPassword, needsRehash, dummyVerify, newToken, sha256, str } from './util.js';
import { tx } from './db.js';
import * as S from './services.js';
import { importMonth } from './importer.js';
import * as A from './accounts.js';
import * as G from './governance.js';
import * as AI from './ai.js';
import { verifyAuditChain, auditHead } from './db.js';
import { createMailer, explainMailError } from './mailer.js';
import { normPhone } from './util.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const DEFAULT_STATIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const DEFAULT_UPLOADS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'uploads');
const MAX_UPLOAD_BYTES = 250_000;
// Chỉ cho chạy script của chính trang (chặn XSS); style cho phép inline vì giao diện dùng thuộc tính style
const CSP = ["default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com",
  "font-src 'self' https://fonts.gstatic.com https://cdnjs.cloudflare.com", "img-src 'self' data:", "connect-src 'self'", "object-src 'none'",
  "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"].join('; ');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon', '.webp': 'image/webp', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

const SESSION_DAYS = 30;
const MAX_BODY = 4_500_000;

// TRUST_PROXY=1 khi chạy SAU một reverse proxy HTTPS (Caddy/Nginx): lấy IP thật từ X-Forwarded-For do proxy đó thêm vào.
// Không bật khi truy cập thẳng (nếu bật, kẻ lạ tự gửi header giả để lách giới hạn). Giả định đúng MỘT proxy tin cậy phía trước.
const TRUST_PROXY_ENV = ['1', 'true', 'yes'].includes(String(process.env.TRUST_PROXY ?? '').toLowerCase());
export function createApp(db, { corsOrigin = process.env.CORS_ORIGIN, staticDir = DEFAULT_STATIC, uploadsDir = DEFAULT_UPLOADS, mailer = createMailer(), trustProxy = TRUST_PROXY_ENV } = {}) {
  const clientIp = (req) => {
    const direct = req.socket.remoteAddress ?? '?';
    if (!trustProxy) return direct;
    const last = String(req.headers['x-forwarded-for'] ?? '').split(',').map((s) => s.trim()).filter(Boolean).at(-1); // mục do proxy của MÌNH thêm vào (bên phải nhất)
    return last && /^[0-9a-fA-F:.]{3,45}$/.test(last) ? last : direct;
  };
  const isHttps = (req) => trustProxy && String(req.headers['x-forwarded-proto'] ?? '').split(',').at(-1).trim() === 'https';
  const staticRoot = staticDir ? path.resolve(staticDir) : null;
  const uploadsRoot = uploadsDir ? path.resolve(uploadsDir) : null;
  const removeUploadIfUnused = (url) => {
    if (!uploadsRoot || !url || !url.startsWith('/uploads/')) return;
    const stillUsed = db.prepare('SELECT 1 FROM products WHERE image_url = ? LIMIT 1').get(url);
    if (stillUsed) return;
    const name = path.basename(url);
    const target = path.join(uploadsRoot, name);
    if (target.startsWith(uploadsRoot + path.sep)) fs.promises.unlink(target).catch(() => {});
  };
  const routes = [];
  // access: 'public' | 'any' (đã đăng nhập) | 'owner'
  const route = (method, pattern, access, handler, extra = {}) => {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:([a-z_]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
    routes.push({ method, re, keys, access, handler, ...extra });
  };
  const routeAsync = (method, pattern, access, handler) => route(method, pattern, access, handler, { isAsync: true });
  const ok = (data, extra = {}) => ({ data, ...extra });
  const id = (c) => {
    const v = Number(c.params.id);
    if (!Number.isInteger(v) || v <= 0) throw bad('id không hợp lệ');
    return v;
  };
  const page = (q) => ({
    limit: Math.min(Math.max(Number(q.limit) || 50, 1), 500),
    offset: Math.max(Number(q.offset) || 0, 0),
  });
  const list = (r, { limit, offset }) => ({ data: r.rows, meta: { total: r.total, limit, offset, ...(r.sums ? { sums: r.sums } : {}) } });

  // ---------------- Auth ----------------
  const attempts = new Map(); // chống dò mật khẩu (trong bộ nhớ): 8 lần / 10 phút / (ip+user)
  // Giới hạn tần suất theo khóa (trong bộ nhớ): tối đa `max` lần / `windowMs`
  const hitsMap = new Map();
  const limit = (key, max, windowMs, message = 'Thao tác quá nhiều lần, vui lòng thử lại sau') => {
    const now = Date.now();
    const rec = (hitsMap.get(key) ?? []).filter((t) => now - t < windowMs);
    if (rec.length >= max) throw new HttpError(429, 'too_many_requests', message);
    rec.push(now); hitsMap.set(key, rec);
    if (hitsMap.size > 5000) for (const [k, v] of hitsMap) if (!v.some((t) => now - t < windowMs)) hitsMap.delete(k);
  };

  // Gửi email nền (sau khi giao dịch đã ghi); lỗi gửi chỉ ghi log, không ảnh hưởng người dùng
  const mail = (to, subject, text) => {
    if (!to) return;
    setImmediate(() => Promise.resolve().then(() => mailer.send({ to, subject, text })).catch((e) => console.error(`\n[mail] GỬI EMAIL THẤT BẠI tới ${to}: ${explainMailError(e)}\n  (chi tiết: ${e.message})\n  Chạy "npm run test-mail -- ${to}" để kiểm tra cấu hình email.\n`)));
  };
  // Việc nhạy cảm → email gộp cho chủ còn lại (hai chủ nhận thông tin như nhau). Lỗi gửi chỉ ghi log, không ảnh hưởng thao tác.
  const flushNotifications = () => {
    for (const m of db.__outbox.splice(0)) mail(m.to, m.subject, m.text); // email cụ thể (vd báo cho email CŨ)
    const events = db.__events.splice(0);
    if (!events.length) return;
    try { for (const m of G.buildNotifications(db, events)) mail(m.to, m.subject, m.text); }
    catch (e) { console.error('[thông báo] lỗi soạn email:', e.message); }
  };
  const nowVN = () => new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  const WARN = 'Nếu KHÔNG phải bạn làm, hãy đổi mật khẩu ngay (Quên mật khẩu → nhận mã qua email), báo chủ shop và đăng xuất mọi thiết bị.';

  // Nhập lại mật khẩu hiện tại cho thao tác nhạy cảm. Sai 5 lần/15 phút → đăng xuất phiên đó và khóa thao tác.
  // Trả về null nếu đúng; nếu sai trả về payload lỗi (KHÔNG ném, để việc xóa phiên không bị hoàn tác).
  const reauthFails = new Map();
  const reauth = (c, pw) => {
    const key = `rf|${c.user.id}`; const now = Date.now();
    const rec = (reauthFails.get(key) ?? []).filter((t) => now - t < 900_000);
    const lock = () => {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(c.token));
      return { status: 429, error: { code: 'reauth_locked', message: 'Nhập sai mật khẩu quá nhiều lần. Phiên này đã bị đăng xuất, hãy đăng nhập lại.' } };
    };
    if (rec.length >= 5) return lock();
    const cur = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(c.user.id);
    if (verifyPassword(String(pw ?? ''), cur.password_hash)) { reauthFails.delete(key); return null; }
    rec.push(now); reauthFails.set(key, rec);
    if (rec.length >= 5) return lock();
    return { status: 422, error: { code: 'wrong_password', message: 'Mật khẩu hiện tại không đúng' } };
  };

  route('POST', '/api/auth/login', 'public', (c) => {
    const username = str(c.body.username ?? c.body.identifier, 'username', { required: true, max: 120 });
    const key = `${c.ip}|${username.toLowerCase()}`;
    const now = Date.now();
    const rec = (attempts.get(key) ?? []).filter((t) => now - t < 60_000);
    if (rec.length >= 8) {
      const waitSec = Math.max(1, Math.ceil((60_000 - (now - rec[0])) / 1000));
      throw new HttpError(429, 'too_many_attempts', `Thử sai quá nhiều lần, vui lòng đợi ${waitSec} giây rồi thử lại`);
    }
    const found = A.findUserForLogin(db, username);
    if (!found.ok) throw bad('Chỉ cho phép đăng nhập bằng Email (Gmail) hoặc số điện thoại');
    const u = found.user;
    const valid = u ? verifyPassword(String(c.body.password ?? ''), u.password_hash) : dummyVerify(c.body.password);
    if (valid && !u.active && u.pending) throw new HttpError(403, 'pending_approval', 'Tài khoản đang chờ chủ shop duyệt');
    if (!valid || !u.active) {
      rec.push(now); attempts.set(key, rec);
      throw new HttpError(401, 'invalid_credentials', 'Sai thông tin đăng nhập hoặc mật khẩu');
    }
    attempts.delete(key);
    reauthFails.delete(`rf|${u.id}`);
    // Hash cũ/yếu hơn mức hiện hành: nâng cấp ngay (vừa có mật khẩu đúng trong tay, người dùng không phải làm gì)
    if (needsRehash(u.password_hash)) db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(String(c.body.password)), u.id);
    const token = newToken();
    const exp = new Date(now + SESSION_DAYS * 86400_000).toISOString();
    db.prepare('INSERT INTO sessions(token_hash, user_id, expires_at) VALUES (?,?,?)').run(sha256(token), u.id, exp);
    return ok({ token, expires_at: exp, user: A.publicUser(u) });
  });
  route('POST', '/api/auth/logout', 'any', (c) => {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(c.token));
    return ok({ ok: true });
  });
  route('GET', '/api/me', 'any', (c) => ok(c.user));
  route('PATCH', '/api/me', 'any', (c) => {
    const cur = db.prepare('SELECT phone FROM users WHERE id = ?').get(c.user.id);
    if ('phone' in c.body && (normPhone(c.body.phone) ?? null) !== (cur.phone ?? null)) { // đổi SĐT = đổi định danh đăng nhập
      const e = reauth(c, c.body.current_password); if (e) return e;
    }
    return ok(A.updateMe(db, c.user, c.body));
  });
  // Đổi mật khẩu 2 bước: (1) nhập mật khẩu hiện tại → gửi mã 6 số tới email  (2) mã + mật khẩu mới
  route('POST', '/api/me/password/request', 'any', (c) => {
    limit(`pwr|${c.user.id}`, 10, 3_600_000);
    const e = reauth(c, c.body.current_password); if (e) return e;
    const r = A.requestPasswordChange(db, c.user);
    mail(r.to, `Mã xác nhận đổi mật khẩu HIMO: ${r.code}`, `Có yêu cầu ĐỔI MẬT KHẨU tài khoản HIMO của bạn lúc ${nowVN()} (IP ${c.ip}).\n\nMã xác nhận: ${r.code}\nMã có hiệu lực 10 phút và chỉ dùng một lần.\n\nNếu KHÔNG phải bạn, đừng đưa mã này cho ai — có thể mật khẩu của bạn đã bị lộ: hãy đổi mật khẩu ngay (Quên mật khẩu) và báo chủ shop.\n\nHIMO`);
    return ok({ sent: true, to: A.maskEmail(r.to) });
  });
  route('POST', '/api/me/password', 'any', (c) => {
    limit(`pw|${c.user.id}`, 20, 600_000);
    const e = reauth(c, c.body.current_password); if (e) return e;
    const r = A.changePassword(db, c.user, c.token, c.body);
    if (!r.ok) return { status: r.status, error: { code: 'invalid_code', message: r.message } };
    mail(r.to, 'Mật khẩu HIMO của bạn vừa được đổi', `Mật khẩu tài khoản HIMO của bạn vừa được đổi lúc ${nowVN()} (IP ${c.ip}). Các thiết bị khác đã bị đăng xuất.\n\n${WARN}\n\nHIMO`);
    return ok({ changed: true });
  });
  // Đổi email: nhập lại mật khẩu + mã gửi tới email CŨ (nếu có) + mã gửi tới email MỚI
  route('POST', '/api/me/email/request', 'any', (c) => {
    limit(`em|${c.user.id}`, 5, 3_600_000);
    const e = reauth(c, c.body.current_password); if (e) return e;
    const r = A.requestEmailChange(db, c.user, c.body.new_email);
    mail(r.to, `Mã xác nhận email mới của HIMO: ${r.code}`, `Mã xác nhận dùng email này cho tài khoản HIMO là: ${r.code}\n\nMã có hiệu lực 10 phút. Nếu bạn không yêu cầu, hãy bỏ qua email này.\n\nHIMO`);
    if (r.old) mail(r.old, `Mã cho phép đổi email HIMO: ${r.oldCode}`, `Lúc ${nowVN()} (IP ${c.ip}) có yêu cầu đổi email của tài khoản HIMO sang ${A.maskEmail(r.to)}.\n\nMã cho phép đổi: ${r.oldCode}\nMã có hiệu lực 10 phút. Email chỉ đổi khi nhập cả mã này và mã gửi tới địa chỉ mới.\n\n${WARN}\n\nHIMO`);
    return ok({ sent: true, needs_old_code: !!r.old });
  });
  route('POST', '/api/me/email/confirm', 'any', (c) => {
    limit(`emc|${c.user.id}`, 20, 3_600_000);
    const r = A.confirmEmailChange(db, c.user, { new: c.body.code, old: c.body.code_old }, c.token);
    if (!r.ok) return { status: 422, error: { code: 'invalid_code', message: r.message } };
    mail(r.old, 'Email đăng nhập HIMO đã được đổi', `Email đăng nhập tài khoản HIMO của bạn vừa được đổi sang ${A.maskEmail(r.email)} lúc ${nowVN()} (IP ${c.ip}). Các thiết bị khác đã bị đăng xuất.\n\n${WARN}\n\nHIMO`);
    return ok({ email: r.email });
  });

  // Tự đăng ký: tạo tài khoản nhân viên ở trạng thái CHỜ DUYỆT (chủ shop duyệt rồi mới đăng nhập được)
  route('POST', '/api/auth/register', 'public', (c) => {
    limit(`reg|${c.ip}`, 5, 3_600_000);
    return { status: 201, ...ok(A.registerUser(db, c.body)) };
  });

  // Quên mật khẩu: (1) gửi mã 6 số về email → (2) nhập đúng mã → (3) đặt mật khẩu mới
  route('POST', '/api/auth/forgot', 'public', (c) => {
    limit(`fgi|${c.ip}`, 10, 3_600_000);
    const r = A.requestReset(db, c.body.identifier ?? c.body.email);
    if (r) {
      mail(r.to, `Mã đặt lại mật khẩu HIMO: ${r.code}`,
        `Xin chào ${r.name},\n\nMã xác nhận đặt lại mật khẩu HIMO của bạn là: ${r.code}\n\nMã có hiệu lực trong 10 phút và chỉ dùng được một lần.\nNếu bạn không yêu cầu, hãy bỏ qua email này — mật khẩu của bạn vẫn an toàn.\n\nHIMO`);
    }
    // Luôn trả lời giống nhau, không lộ email nào đã đăng ký. `delivery` chỉ phụ thuộc cấu hình máy chủ (không phụ thuộc người dùng).
    return ok({ sent: true, delivery: mailer.configured === false ? 'console' : 'email' });
  });
  route('POST', '/api/auth/verify-code', 'public', (c) => {
    limit(`fgv|${c.ip}`, 30, 3_600_000);
    const r = A.verifyResetCode(db, c.body.identifier ?? c.body.email, c.body.code);
    // Trả lỗi bằng payload (không ném) để giao dịch vẫn ghi lại số lần nhập sai
    return r.ok ? ok({ reset_token: r.reset_token }) : { status: 422, error: { code: 'invalid_code', message: r.message } };
  });
  route('POST', '/api/auth/reset', 'public', (c) => {
    limit(`fgr|${c.ip}`, 30, 3_600_000);
    const r = A.completeReset(db, c.body.reset_token, c.body.new_password);
    mail(r.to, 'Mật khẩu HIMO đã được đặt lại', `Mật khẩu tài khoản HIMO của bạn vừa được đặt lại bằng mã xác nhận lúc ${nowVN()} (IP ${c.ip}). Mọi thiết bị đã bị đăng xuất.\n\n${WARN}\n\nHIMO`);
    return ok({ reset: true });
  });

  // ---------------- Bàn giao (chủ shop) ----------------
  // Thay người giữ ghế chủ số 1/2 bằng một tài khoản nhân viên đã có: cần CHỦ CÒN LẠI duyệt (HTTP 202). Chủ duy nhất thì áp dụng ngay.
  route('POST', '/api/handover', 'owner', (c) => {
    const payload = { seat: Number(c.body.seat), to_user_id: Number(c.body.to_user_id), old_account: c.body.old_account ?? 'disable', new_name: c.body.new_name };
    G.checkHandover(db, payload);
    if (G.requiresApproval(db, c.user)) return { status: 202, ...ok({ pending: true, request: G.submitChange(db, c.user, 'owner_handover', payload) }) };
    return ok(G.handoverNow(db, c.user, payload));
  });
  // Mất quyền vào email cũ: chứng minh sở hữu email MỚI bằng mã 6 số, rồi lập đề nghị chờ chủ còn lại duyệt
  route('POST', '/api/me/email/recovery/request', 'owner', (c) => {
    limit(`emr|${c.user.id}`, 5, 3_600_000);
    const e = reauth(c, c.body.current_password); if (e) return e;
    const r = A.requestEmailRecovery(db, c.user, c.body.new_email);
    mail(r.to, `Mã xác nhận email mới của HIMO: ${r.code}`, `Mã xác nhận dùng email này cho tài khoản chủ shop HIMO là: ${r.code}\n\nMã có hiệu lực 10 phút. Nếu bạn không yêu cầu, hãy bỏ qua email này.\n\nHIMO`);
    mail(r.old, 'Có yêu cầu KHÔI PHỤC email chủ shop HIMO', `Lúc ${nowVN()} (IP ${c.ip}) có người báo MẤT QUYỀN vào email này và xin đổi email chủ shop sang ${A.maskEmail(r.to)}. Việc chỉ được thực hiện khi chủ còn lại duyệt.\n\n${WARN}\n\nHIMO`);
    return ok({ sent: true });
  });
  route('POST', '/api/me/email/recovery/submit', 'owner', (c) => {
    limit(`emrs|${c.user.id}`, 20, 3_600_000);
    const v = A.verifyEmailRecoveryCode(db, c.user, c.body.code);
    if (!v.ok) return { status: 422, error: { code: 'invalid_code', message: v.message } };
    return { status: 202, ...ok({ pending: true, request: G.submitChange(db, c.user, 'owner_email', { user_id: c.user.id, new_email: v.email, old_email: v.old }) }) };
  });

  // ---------------- Tài khoản (chủ shop) ----------------
  route('GET', '/api/users', 'owner', () => ok(A.listUsers(db)));
  route('POST', '/api/users/:id/approve', 'owner', (c) => ok(A.approveUser(db, c.user, id(c))));
  route('PATCH', '/api/users/:id', 'owner', (c) => ok(A.setUserActive(db, c.user, id(c), !!c.body.active)));
  route('DELETE', '/api/users/:id', 'owner', (c) => ok(A.rejectUser(db, c.user, id(c))));

  // ---------------- Khách hàng ----------------
  route('GET', '/api/customers', 'any', (c) => {
    const p = page(c.query);
    return list(S.listCustomers(db, { q: c.query.q, vip: c.query.vip === undefined ? undefined : c.query.vip === 'true', ...p }), p);
  });
  route('POST', '/api/customers', 'any', (c) => ({ status: 201, ...ok(S.createCustomer(db, c.user, c.body)) }));
  route('GET', '/api/customers/:id', 'any', (c) => ok(S.getCustomer(db, id(c))));
  route('PATCH', '/api/customers/:id', 'any', (c) => ok(S.updateCustomer(db, c.user, id(c), c.body)));
  route('POST', '/api/customers/:id/merge', 'owner', (c) => ok(S.mergeCustomers(db, c.user, Number(c.body.from_id), id(c))));

  // ---------------- Sản phẩm & ảnh nhẹ (WebP lưu ngoài DB) ----------------
  route('GET', '/api/products', 'any', (c) => ok(S.listProducts(db, { q: c.query.q })));
  route('POST', '/api/products', 'any', (c) => ({ status: 201, ...ok(S.createProduct(db, c.user, c.body)) }));
  route('PATCH', '/api/products/:id', 'any', (c) => {
    const pid = id(c);
    const prev = db.prepare('SELECT image_url FROM products WHERE id = ?').get(pid);
    const updated = S.updateProduct(db, c.user, pid, c.body);
    if (prev?.image_url && prev.image_url !== updated.image_url) setImmediate(() => removeUploadIfUnused(prev.image_url));
    return ok(updated);
  });
  route('DELETE', '/api/products/:id', 'owner', (c) => {
    const r = S.deleteProduct(db, c.user, id(c));
    if (r.old_image_url) setImmediate(() => removeUploadIfUnused(r.old_image_url));
    return ok({ deleted: true });
  });
  route('POST', '/api/uploads/product-image', 'any', (c) => {
    if (!uploadsRoot) throw bad('Máy chủ chưa bật lưu ảnh');
    const raw = String(c.body.data_url ?? '');
    const m = /^data:image\/(webp|jpeg|png);base64,([A-Za-z0-9+/=\s]+)$/.exec(raw);
    if (!m) throw bad('Chỉ hỗ trợ ảnh WebP, JPEG hoặc PNG');
    const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
    if (!buf.length || buf.length > MAX_UPLOAD_BYTES) throw bad(`Ảnh sau nén tối đa ${Math.round(MAX_UPLOAD_BYTES / 1000)} KB`);
    const isWebp = buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
    const isJpeg = buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    const isPng = buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    if (!isWebp && !isJpeg && !isPng) throw bad('Tệp tải lên không phải hình ảnh hợp lệ');
    const ext = isWebp ? 'webp' : isJpeg ? 'jpg' : 'png';
    fs.mkdirSync(uploadsRoot, { recursive: true });
    const filename = `sp-${crypto.randomBytes(8).toString('hex')}.${ext}`;
    fs.writeFileSync(path.join(uploadsRoot, filename), buf);
    return { status: 201, ...ok({ url: `/uploads/${filename}`, size: buf.length }) };
  });

  // ---------------- Đơn hàng ----------------
  // Lãi từng đơn là số liệu của chủ shop: nhân viên không nhận profit_amount / margin_pct
  const forRole = (c, o) => (c.user.role === 'owner' ? o : { ...o, profit_amount: null, margin_pct: null });
  route('GET', '/api/orders', 'any', (c) => {
    const p = page(c.query);
    const r = S.listOrders(db, { q: c.query.q, status: c.query.status, period: c.query.period, customer_id: c.query.customer_id, ...p });
    return list({ ...r, rows: r.rows.map((o) => forRole(c, o)) }, p);
  });
  route('POST', '/api/orders', 'any', (c) => {
    const r = S.createOrder(db, c.user, c.body);
    return { status: 201, ...ok(forRole(c, r.order), { warnings: r.warnings }) };
  });
  route('GET', '/api/orders/:id', 'any', (c) => ok(forRole(c, S.getOrder(db, id(c)))));
  route('PATCH', '/api/orders/:id', 'any', (c) => {
    const r = S.updateOrder(db, c.user, id(c), c.body);
    return ok(forRole(c, r.order), { warnings: r.warnings });
  });
  route('DELETE', '/api/orders/:id', 'owner', (c) => ok(S.deleteOrder(db, c.user, id(c))));
  route('POST', '/api/orders/:id/status', 'any', (c) => {
    const r = S.changeStatus(db, c.user, id(c), c.body.status, c.body.note);
    return ok(forRole(c, r.order), { warnings: r.warnings });
  });
  route('POST', '/api/orders/:id/payments', 'any', (c) => ({ status: 201, ...ok(S.addPayment(db, c.user, id(c), c.body)) }));
  route('POST', '/api/orders/:id/shipments', 'any', (c) => ({ status: 201, ...ok(S.addShipment(db, c.user, id(c), c.body)) }));

  // ---------------- Quỹ & rút cọc (chỉ chủ shop) ----------------
  route('GET', '/api/fund', 'owner', () => ok(S.fundSummary(db)));
  route('GET', '/api/fund/pending', 'owner', () => ok(S.fundPending(db)));
  route('GET', '/api/fund/withdrawals', 'owner', (c) => ok(S.listWithdrawals(db, { period: c.query.period, order_id: c.query.order_id, ...page(c.query) })));
  // Rút quỹ: nếu hai chủ đã thỏa thuận ngưỡng cần duyệt (cài đặt withdrawal_approval_over) và lần rút vượt ngưỡng,
  // việc rút KHÔNG thực hiện ngay mà thành đề nghị chờ chủ còn lại duyệt (HTTP 202).
  route('POST', '/api/fund/withdrawals', 'owner', (c) => {
    const w = S.checkWithdrawal(db, c.body);
    const over = S.getSettings(db).withdrawal_approval_over;
    if (over !== null && over !== undefined && w.amount > over && G.requiresApproval(db, c.user)) {
      return { status: 202, ...ok({ pending: true, request: G.submitChange(db, c.user, 'withdrawal', c.body) }) };
    }
    return { status: 201, ...ok(S.createWithdrawal(db, c.user, c.body)) };
  });
  route('DELETE', '/api/fund/withdrawals/:id', 'owner', (c) => ok(S.deleteWithdrawal(db, c.user, id(c))));

  // ---------------- Chi phí ----------------
  route('GET', '/api/expense-categories', 'any', () => ok(S.listCategories(db)));
  route('POST', '/api/expense-categories', 'owner', (c) => ({ status: 201, ...ok(S.createCategory(db, c.user, c.body)) }));
  route('GET', '/api/expenses', 'any', (c) => {
    const p = page(c.query);
    return list(S.listExpenses(db, { period: c.query.period, category_id: c.query.category_id, q: c.query.q, ...p }), p);
  });
  route('GET', '/api/expenses/breakdown', 'any', (c) =>
    ok(S.expenseBreakdown(db, { period: c.query.period, year: Number(c.query.year) || new Date().getFullYear() })));
  route('POST', '/api/expenses', 'any', (c) => {
    const r = S.createExpense(db, c.user, c.body);
    return { status: 201, ...ok(r.expense, { warnings: r.warnings }) };
  });
  route('PATCH', '/api/expenses/:id', 'any', (c) => ok(S.updateExpense(db, c.user, id(c), c.body)));
  route('DELETE', '/api/expenses/:id', 'owner', (c) => ok(S.deleteExpense(db, c.user, id(c))));

  // ---------------- Báo cáo (chỉ chủ shop) ----------------
  const year = (c) => Number(c.query.year) || Number(new Date().getFullYear());
  route('GET', '/api/reports/dashboard', 'owner', (c) => ok(S.dashboard(db, year(c))));
  route('GET', '/api/reports/monthly', 'owner', (c) => ok(S.monthlyReport(db, year(c))));
  route('GET', '/api/reports/tax', 'owner', (c) => ok(S.taxEstimate(db, year(c), c.query.regime, {
    vat_rate: c.query.vat_rate, pit_rate: c.query.pit_rate, extra_deduction: c.query.extra_deduction,
  })));

  // ---------------- Cài đặt (chỉ chủ shop) ----------------
  route('GET', '/api/settings', 'owner', () => ok({ settings: S.getSettings(db), owners: S.listOwners(db) }));
  // Đổi cài đặt chung và tỷ lệ chia lợi nhuận cần CẢ HAI chủ đồng ý: một người đề nghị, người kia duyệt (HTTP 202).
  // Chỉ khi hệ thống còn đúng một chủ đang hoạt động thì mới áp dụng ngay.
  route('PUT', '/api/settings/:key', 'owner', (c) => {
    S.validateSetting(c.params.key, c.body.value);
    if (G.requiresApproval(db, c.user)) return { status: 202, ...ok({ pending: true, request: G.submitChange(db, c.user, 'setting', { key: c.params.key, value: c.body.value }) }) };
    return ok(S.setSetting(db, c.user, c.params.key, c.body.value));
  });
  route('PUT', '/api/owners', 'owner', (c) => {
    S.validateOwners(db, c.body.owners);
    if (G.requiresApproval(db, c.user)) return { status: 202, ...ok({ pending: true, request: G.submitChange(db, c.user, 'owners', { owners: c.body.owners }) }) };
    return ok(S.updateOwners(db, c.user, c.body.owners));
  });

  // ---------------- Minh bạch giữa hai chủ (chỉ chủ shop; cả hai thấy y hệt nhau) ----------------
  route('GET', '/api/audit', 'owner', (c) => {
    const p = page(c.query);
    const r = G.listAudit(db, { ...p, user_id: c.query.user_id, group: c.query.group, q: c.query.q, from: c.query.from, to: c.query.to });
    return list(r, p);
  });
  route('GET', '/api/audit/verify', 'owner', () => {
    const v = verifyAuditChain(db);
    return ok({ ...v, head_short: v.head ? v.head.slice(0, 16) : '', last_id: auditHead(db).id });
  });
  route('GET', '/api/changes', 'owner', (c) => ok(G.listChanges(db, c.user)));
  route('POST', '/api/changes/:id/approve', 'owner', (c) => ok(G.decideChange(db, c.user, id(c), 'approve')));
  route('POST', '/api/changes/:id/reject', 'owner', (c) => ok(G.decideChange(db, c.user, id(c), 'reject', c.body.note)));
  route('POST', '/api/changes/:id/cancel', 'owner', (c) => ok(G.decideChange(db, c.user, id(c), 'cancel')));

  // ---------------- Trợ lý AI Gemini (chỉ đọc & gợi ý, không tự sửa DB) ----------------
  route('GET', '/api/ai/status', 'any', () => {
    const cfg = AI.aiConfig();
    return ok({ configured: cfg.configured, model: cfg.model });
  });
  routeAsync('POST', '/api/ai/parse-order', 'any', async (c) => {
    limit(`ai|${c.user.id}`, 30, 600_000, 'Bạn gọi AI quá nhanh, vui lòng đợi một lát');
    return ok(await AI.parseOrderFromInput(db, c.body));
  });
  routeAsync('POST', '/api/ai/ask', 'any', async (c) => {
    limit(`ai|${c.user.id}`, 30, 600_000, 'Bạn gọi AI quá nhanh, vui lòng đợi một lát');
    return ok(await AI.askAssistant(db, c.user, c.body));
  });
  routeAsync('POST', '/api/ai/draft-message', 'any', async (c) => {
    limit(`ai|${c.user.id}`, 30, 600_000, 'Bạn gọi AI quá nhanh, vui lòng đợi một lát');
    return ok(await AI.draftCustomerMessage(db, c.user, c.body));
  });

  // ---------------- Nhập dữ liệu (chỉ chủ shop) ----------------
  route('POST', '/api/import/month', 'owner', (c) => ok(importMonth(db, c.user, c.body, c.body.source)));

  // ---------------- Máy chủ ----------------
  const send = (res, status, body, origin) => {
    const payload = JSON.stringify(body);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(payload),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
      ...(origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}),
    });
    res.end(payload);
  };
  const readBody = (req) => new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (ch) => {
      size += ch.length;
      if (size > MAX_BODY) { reject(new HttpError(413, 'too_large', 'Dữ liệu gửi lên quá lớn')); req.destroy(); return; }
      chunks.push(ch);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error();
        resolve(v);
      } catch { reject(new HttpError(400, 'invalid_json', 'Body phải là JSON object hợp lệ')); }
    });
    req.on('error', reject);
  });

  function authenticate(req) {
    const m = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '');
    if (!m) return {};
    const row = db.prepare(`SELECT u.id, u.username, u.role, u.owner_id, u.full_name, u.email, u.phone FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`).get(sha256(m[1]), new Date().toISOString());
    return row ? { user: { ...row }, token: m[1] } : {};
  }

  function serveUpload(req, res, pathname) {
    if (!uploadsRoot || !pathname.startsWith('/uploads/')) return false;
    const name = pathname.slice('/uploads/'.length);
    if (!/^[a-zA-Z0-9._-]+\.(webp|jpg|jpeg|png)$/.test(name)) return false;
    const file = path.join(uploadsRoot, name);
    if (!file.startsWith(uploadsRoot + path.sep)) return false;
    let st;
    try { st = fs.statSync(file); } catch { return false; }
    if (!st.isFile()) return false;
    const type = MIME[path.extname(file).toLowerCase()];
    if (!type) return false;
    res.writeHead(200, {
      'Content-Type': type, 'Content-Length': st.size, 'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin',
    });
    if (req.method === 'HEAD') { res.end(); return true; }
    fs.createReadStream(file).pipe(res);
    return true;
  }

  // Giao diện web (thư mục public/) — chỉ phục vụ GET/HEAD, chặn thoát khỏi thư mục gốc và file ẩn.
  function serveStatic(req, res, pathname) {
    let rel;
    try { rel = decodeURIComponent(pathname); } catch { return false; }
    if (rel.includes('\0')) return false;
    const safe = path.posix.normalize('/' + rel);
    if (safe.split('/').some((seg) => seg.startsWith('.'))) return false;
    let file = path.join(staticRoot, safe);
    if (file !== staticRoot && !file.startsWith(staticRoot + path.sep)) return false;
    let st;
    try { st = fs.statSync(file); } catch { return false; }
    if (st.isDirectory()) { file = path.join(file, 'index.html'); try { st = fs.statSync(file); } catch { return false; } }
    const type = MIME[path.extname(file).toLowerCase()];
    if (!type) return false;
    const isHtml = path.extname(file).toLowerCase() === '.html';
    res.writeHead(200, {
      'Content-Type': type, 'Content-Length': st.size, 'Cache-Control': isHtml ? 'no-store, no-cache, must-revalidate' : 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', 'Content-Security-Policy': CSP,
      ...(isHttps(req) ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
    });
    if (req.method === 'HEAD') { res.end(); return true; }
    fs.createReadStream(file).pipe(res);
    return true;
  }

  return async function handler(req, res) {
    const origin = corsOrigin || null;
    try {
      if (origin && req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type',
          'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS', 'Access-Control-Max-Age': '600', Vary: 'Origin',
        });
        return res.end();
      }
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/healthz') return send(res, 200, { ok: true }, origin);
      if (uploadsRoot && url.pathname.startsWith('/uploads/')
          && (req.method === 'GET' || req.method === 'HEAD') && serveUpload(req, res, url.pathname)) return;
      if (staticRoot && !url.pathname.startsWith('/api/') && url.pathname !== '/api'
          && (req.method === 'GET' || req.method === 'HEAD') && serveStatic(req, res, url.pathname)) return;

      let matched = null;
      let pathExists = false;
      for (const r of routes) {
        const m = r.re.exec(url.pathname);
        if (!m) continue;
        pathExists = true;
        if (r.method !== req.method) continue;
        matched = { r, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) };
        break;
      }
      if (!matched) {
        return send(res, pathExists ? 405 : 404,
          { error: { code: pathExists ? 'method_not_allowed' : 'not_found', message: pathExists ? 'Sai phương thức' : 'Không có đường dẫn này' } }, origin);
      }
      const { user, token } = authenticate(req);
      const { access } = matched.r;
      if (access !== 'public' && !user) throw new HttpError(401, 'unauthorized', 'Cần đăng nhập');
      if (access === 'owner' && user.role !== 'owner') throw new HttpError(403, 'forbidden', 'Chỉ chủ shop mới dùng được chức năng này');

      const body = ['POST', 'PATCH', 'PUT'].includes(req.method) ? await readBody(req) : {};
      const call = () => matched.r.handler({
        user, token, body, params: matched.params, query: Object.fromEntries(url.searchParams), ip: clientIp(req),
      });
      if (req.method !== 'GET' && !matched.r.isAsync) { db.__events.length = 0; db.__outbox.length = 0; }
      const result = matched.r.isAsync
        ? await call()
        : req.method === 'GET' ? call() : tx(db, call);
      if (req.method !== 'GET' && !matched.r.isAsync) flushNotifications();
      const { status = 200, ...payload } = result;
      send(res, status, payload, origin);
    } catch (e) {
      if (e instanceof HttpError) {
        return send(res, e.status, { error: { code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) } }, origin);
      }
      const msg = String(e?.message ?? '');
      if (/UNIQUE constraint/.test(msg)) return send(res, 409, { error: { code: 'conflict', message: 'Dữ liệu bị trùng' } }, origin);
      if (/FOREIGN KEY/.test(msg)) return send(res, 409, { error: { code: 'conflict', message: 'Dữ liệu đang được tham chiếu hoặc tham chiếu không tồn tại' } }, origin);
      if (/withdrawal exceeds/.test(msg)) return send(res, 422, { error: { code: 'validation_error', message: 'Rút vượt quá tổng giá trị đơn' } }, origin);
      console.error('[500]', req.method, req.url, e);
      send(res, 500, { error: { code: 'internal_error', message: 'Lỗi hệ thống' } }, origin);
    }
  };
}
