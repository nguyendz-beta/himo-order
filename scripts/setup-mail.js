// Dùng: npm run setup-mail            (hỏi Gmail + mật khẩu ứng dụng, gửi thử, rồi lưu vào .env)
//       npm run setup-mail -- ten@gmail.com "abcd efgh ijkl mnop"   (không hỏi)
import fs from 'node:fs';
import readline from 'node:readline';
import { smtpSend, explainMailError } from '../src/mailer.js';
import { encryptSecret } from '../src/secrets.js';

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
let muted = false;
const origWrite = rl._writeToOutput.bind(rl);
rl._writeToOutput = (s) => { if (muted && !/[\r\n]/.test(s)) origWrite('*'); else origWrite(s); };
const ask = (q, secret = false) => new Promise((res) => { rl.question(q, (a) => { muted = false; res(a.trim()); }); muted = secret; });

console.log(`
=== Cấu hình gửi email (Gmail) để nhận mã 6 số ===
Cần một "Mật khẩu ứng dụng" của Google (16 ký tự). Cách lấy:
  1. Mở https://myaccount.google.com/security  → bật "Xác minh 2 bước" (nếu chưa).
  2. Mở https://myaccount.google.com/apppasswords → đặt tên app (vd: HIMO) → Tạo.
  3. Sao chép dãy 16 ký tự hiện ra (dán vào đây được, có dấu cách cũng không sao).
`);
let [user, pass] = process.argv.slice(2);
user = user || await ask('Địa chỉ Gmail dùng để GỬI mã (vd: shop@gmail.com): ');
pass = pass || await ask('Mật khẩu ứng dụng 16 ký tự (gõ/dán, sẽ hiện dấu *): ', true);
rl.close();
pass = pass.replace(/\s+/g, '');
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user) || pass.length < 8) { console.error('Gmail hoặc mật khẩu ứng dụng chưa hợp lệ.'); process.exit(1); }

console.log(`\nĐang gửi thử một email tới ${user} ...`);
try {
  await smtpSend({ host: process.env.SMTP_HOST || 'smtp.gmail.com', port: Number(process.env.SMTP_PORT) || 465, secure: process.env.SMTP_SECURE || 'tls', user, pass, from: `HIMO <${user}>` },
    { to: user, subject: 'HIMO: cấu hình email thành công', text: 'HIMO đã gửi được email bằng tài khoản này. Từ giờ mã 6 số (quên mật khẩu, đổi mật khẩu, đổi email) sẽ được gửi vào hộp thư của người dùng.\n\nHIMO' });
} catch (e) {
  console.error(`\n✘ Gửi thử thất bại, CHƯA lưu cấu hình.\n${explainMailError(e)}\n(chi tiết: ${e.message})`);
  process.exit(1);
}
// Lưu vào .env (giữ nguyên các dòng khác)
const keep = fs.existsSync('.env') ? fs.readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => l.trim() && !/^\s*(SMTP_USER|SMTP_PASS)\s*=/.test(l)) : [];
// Lưu mật khẩu ứng dụng ở dạng MÃ HÓA (khóa nằm ngoài thư mục dự án); nếu không tạo được khóa thì lưu chữ thường kèm cảnh báo
let stored = pass; let encNote = '';
try { stored = encryptSecret(pass); encNote = '\n  Mật khẩu ứng dụng được lưu dạng MÃ HÓA (AES-256-GCM) trong .env.'; }
catch (e) { encNote = `\n  ⚠ Không mã hóa được (${e.message}) nên lưu chữ thường; thử lại sau bằng: npm run encrypt-env`; }
fs.writeFileSync('.env', [...keep, `SMTP_USER=${user}`, `SMTP_PASS=${stored}`, ''].join('\n'), { mode: 0o600 });
console.log(`\n✔ Thành công! Đã gửi email thử tới ${user} (xem hộp thư, cả mục Spam) và lưu cấu hình vào file .env.${encNote}\n  Hãy KHỞI ĐỘNG LẠI server (Ctrl + C rồi npm start) để áp dụng. File .env chứa mật khẩu ứng dụng — đừng chia sẻ.`);
