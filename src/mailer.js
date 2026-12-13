// Gửi email không cần thư viện ngoài: SMTP tối giản (AUTH LOGIN) qua TLS (cổng 465) hoặc STARTTLS (cổng 587).
// Cấu hình bằng biến môi trường (hoặc file .env), cách viết giống nodemailer:
//   SMTP_USER   địa chỉ gửi, ví dụ shop@gmail.com
//   SMTP_PASS   "Mật khẩu ứng dụng" 16 ký tự của Google (không phải mật khẩu Gmail thường)
//   SMTP_HOST   mặc định smtp.gmail.com        SMTP_PORT   mặc định 465
//   SMTP_SECURE true/tls/ssl = TLS ngay khi kết nối (cổng 465) · false/starttls = nâng cấp bằng STARTTLS (cổng 587)
//               none = không mã hóa (chỉ để thử với máy chủ SMTP nội bộ/giả lập). Bỏ trống: 465 → TLS, 587 → STARTTLS
//   SMTP_FROM (hoặc MAIL_FROM)  tên hiển thị + địa chỉ, ví dụ "HIMO <shop@gmail.com>"
// Không có SMTP_USER/SMTP_PASS → chế độ thử: nội dung email (kèm mã) chỉ in ra cửa sổ chạy server.
import net from 'node:net';
import tls from 'node:tls';
import os from 'node:os';
import crypto from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import { decryptSecret } from './secrets.js';

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const wrap76 = (s) => s.replace(/.{1,76}/g, '$&\r\n').trimEnd();
const encHeader = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);

export function buildMessage({ from, to, subject, text }) {
  const addr = /<([^>]+)>/.exec(from)?.[1] ?? from;
  const name = from.replace(/\s*<[^>]+>\s*$/, '').trim();
  const fromHdr = name && name !== addr ? `${encHeader(name)} <${addr}>` : addr;
  return [
    `From: ${fromHdr}`, `To: ${to}`, `Subject: ${encHeader(subject)}`, `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@${addr.split('@')[1] ?? 'localhost'}>`,
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '',
    wrap76(b64(text)),
  ].join('\r\n');
}

class Conn {
  constructor(sock) {
    this.sock = sock; this.buf = ''; this.waiter = null; this.err = null;
    const dec = new StringDecoder('utf8'); // không dùng setEncoding: socket thô còn phải nâng cấp lên TLS (STARTTLS)
    this.onData = (d) => { this.buf += dec.write(d); this.pump(); };
    this.onError = (e) => this.fail(e);
    this.onClose = () => this.fail(new Error('Máy chủ SMTP đóng kết nối'));
    sock.on('data', this.onData);
    sock.on('error', this.onError);
    sock.on('close', this.onClose);
  }
  detach() { this.sock.off('data', this.onData); this.sock.off('error', this.onError); this.sock.off('close', this.onClose); }
  fail(e) { this.err ??= e; if (this.waiter) { const w = this.waiter; this.waiter = null; w.reject(this.err); } }
  pump() {
    if (!this.waiter) return;
    const lines = this.buf.split('\r\n');
    for (let i = 0; i < lines.length - 1; i++) {
      if (/^\d{3}( |$)/.test(lines[i])) {
        const reply = { code: Number(lines[i].slice(0, 3)), text: lines.slice(0, i + 1).join('\n') };
        this.buf = lines.slice(i + 1).join('\r\n');
        const w = this.waiter; this.waiter = null; w.resolve(reply);
        return;
      }
    }
  }
  read() {
    if (this.err) return Promise.reject(this.err);
    return new Promise((resolve, reject) => { this.waiter = { resolve, reject }; this.pump(); });
  }
  async cmd(line, ok) {
    if (line !== null) this.sock.write(line + '\r\n');
    const r = await this.read();
    if (!ok.includes(r.code)) throw new Error(`SMTP ${r.code}: ${r.text.split('\n').pop()}`);
    return r;
  }
}

const LOCAL = /^(127\.0\.0\.1|localhost|::1)$/;
export async function smtpSend(cfg, { to, subject, text }) {
  const { host, port, secure = 'tls', user, pass, from, tlsOptions = {}, timeoutMs = 15000 } = cfg;
  let sock = secure === 'tls' ? tls.connect({ host, port, servername: host, ...tlsOptions }) : net.connect({ host, port });
  const timer = setTimeout(() => sock.destroy(new Error('SMTP quá thời gian chờ')), timeoutMs);
  let c = new Conn(sock);
  const hello = () => c.cmd(`EHLO ${os.hostname().replace(/[^\w.-]/g, '') || 'localhost'}`, [250]);
  try {
    await c.cmd(null, [220]);
    let ehlo = await hello();
    if (secure === 'starttls') {
      if (!/STARTTLS/i.test(ehlo.text)) throw new Error('Máy chủ thư không hỗ trợ STARTTLS nên không an toàn để gửi mật khẩu');
      await c.cmd('STARTTLS', [220]);
      c.detach();
      const raw = sock;
      sock = tls.connect({ socket: raw, servername: host, ...tlsOptions });
      c = new Conn(sock);
      ehlo = await hello(); // sau khi mã hóa phải chào lại
    }
    if (user) {
      await c.cmd('AUTH LOGIN', [334]);
      await c.cmd(b64(user), [334]);
      await c.cmd(b64(pass), [235]);
    }
    await c.cmd(`MAIL FROM:<${user || /<([^>]+)>/.exec(from)?.[1] || from}>`, [250]);
    await c.cmd(`RCPT TO:<${to}>`, [250, 251]);
    await c.cmd('DATA', [354]);
    sock.write(buildMessage({ from, to, subject, text }) + '\r\n.\r\n');
    await c.cmd(null, [250]);
    await c.cmd('QUIT', [221]).catch(() => {});
  } finally { clearTimeout(timer); sock.destroy(); }
}

// Dịch lỗi gửi mail sang lời khuyên tiếng Việt (lỗi thường gặp với Gmail)
export function explainMailError(e) {
  const msg = String(e?.message ?? e);
  const code = e?.code ?? '';
  if (/SMTP 53[45]|Username and Password not accepted|BadCredentials|Application-specific password/i.test(msg)) {
    return 'Gmail từ chối đăng nhập. Hãy kiểm tra: (1) đã bật Xác minh 2 bước cho tài khoản Google; (2) dùng "Mật khẩu ứng dụng" 16 ký tự tạo tại https://myaccount.google.com/apppasswords (KHÔNG dùng mật khẩu Gmail thường); (3) SMTP_USER là địa chỉ Gmail đầy đủ.';
  }
  if (/SMTP 5(50|53|54)/.test(msg)) return `Máy chủ thư từ chối gửi (${msg}). Kiểm tra địa chỉ người nhận hoặc thử lại sau.`;
  if (/SMTP 4\d\d|SMTP 5\d\d/.test(msg)) return `Máy chủ thư báo lỗi: ${msg}`;
  if (/self[- ]signed|certificate|CERT_|UNABLE_TO_VERIFY/i.test(code + ' ' + msg)) {
    return 'Không xác thực được chứng chỉ TLS của Gmail. Thường do phần mềm diệt virus (Kaspersky, ESET, Avast...) đang quét/chặn kết nối bảo mật: hãy tắt tính năng "quét HTTPS/SSL" hoặc cho phép Node.js, rồi thử lại.';
  }
  if (/ENOTFOUND|EAI_AGAIN/.test(code + msg)) return 'Không tìm thấy máy chủ Gmail (smtp.gmail.com): kiểm tra kết nối Internet/DNS của máy chạy server.';
  if (/ETIMEDOUT|quá thời gian|ECONNRESET|EHOSTUNREACH|ENETUNREACH/.test(code + msg)) {
    return 'Không kết nối được tới smtp.gmail.com cổng 465 (quá thời gian). Mạng/tường lửa/antivirus có thể đang chặn cổng 465: thử mạng khác (ví dụ 4G) hoặc tạm tắt tường lửa.';
  }
  if (/ECONNREFUSED/.test(code + msg)) return 'Máy chủ thư từ chối kết nối (sai SMTP_HOST hoặc SMTP_PORT?).';
  return msg;
}

// Đọc cấu hình từ biến môi trường. Trả { cfg } nếu đủ, hoặc { reason } nếu thiếu (để báo rõ thiếu gì).
export function mailConfigFromEnv(env = process.env) {
  const user = (env.SMTP_USER || '').trim();
  let pass = (env.SMTP_PASS || '').trim();
  try { pass = decryptSecret(pass, env).replace(/\s+/g, ''); } // SMTP_PASS có thể ở dạng enc:v1:... (đã mã hóa)
  catch (e) { return { reason: `Không đọc được SMTP_PASS đã mã hóa — ${e.message}` }; }
  if (!user && !pass) return { reason: 'Chưa có SMTP_USER / SMTP_PASS' };
  if (!user) return { reason: 'Thiếu SMTP_USER (địa chỉ Gmail dùng để gửi)' };
  if (!pass) return { reason: 'SMTP_PASS đang trống — hãy điền "Mật khẩu ứng dụng" 16 ký tự của Google (không phải mật khẩu Gmail thường)' };
  const host = (env.SMTP_HOST || 'smtp.gmail.com').trim();
  const port = Number(env.SMTP_PORT) || 465;
  const raw = String(env.SMTP_SECURE ?? '').trim().toLowerCase();
  let secure;
  if (['true', 'tls', 'ssl', '1', 'yes'].includes(raw)) secure = 'tls';
  else if (['false', 'starttls', '0', 'no'].includes(raw)) secure = 'starttls';
  else if (raw === 'none') secure = 'none';
  else secure = port === 587 || port === 25 ? 'starttls' : 'tls'; // bỏ trống: đoán theo cổng
  // Cổng 465 luôn là TLS ngay khi kết nối: tránh cấu hình sai (vd SMTP_SECURE=false với cổng 465)
  if (port === 465 && secure === 'starttls') secure = 'tls';
  const from = (env.SMTP_FROM || env.MAIL_FROM || `HIMO <${user}>`).trim();
  return { cfg: { host, port, secure, user, pass, from } };
}

export function createMailer(env = process.env) {
  const { cfg, reason } = mailConfigFromEnv(env);
  if (!cfg) {
    return {
      configured: false,
      reason,
      async send({ to, subject, text }) {
        console.log(`\n[EMAIL — chưa cấu hình SMTP nên không gửi thật]\n  Tới: ${to}\n  Tiêu đề: ${subject}\n  ${text.split('\n').join('\n  ')}\n`);
      },
    };
  }
  return { configured: true, cfg, send: (m) => smtpSend(cfg, m) };
}
