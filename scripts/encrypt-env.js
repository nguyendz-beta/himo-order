// Dùng: npm run encrypt-env   — mã hóa SMTP_PASS (đang chữ thường) trong file .env tại chỗ.
// Khóa giải mã nằm ngoài thư mục dự án (xem src/secrets.js). Chạy lại nhiều lần vẫn an toàn.
import fs from 'node:fs';
import { encryptSecret, decryptSecret, isEncrypted, keyFilePath } from '../src/secrets.js';

const file = '.env';
if (!fs.existsSync(file)) { console.error('Không thấy file .env trong thư mục hiện tại. Hãy chạy trong thư mục dự án (có package.json), hoặc chạy trước: npm run setup-mail'); process.exit(1); }
const raw = fs.readFileSync(file, 'utf8');
const eol = raw.includes('\r\n') ? '\r\n' : '\n';
let changed = 0; let seen = 0;
const out = raw.split(/\r?\n/).map((line) => {
  const m = /^(\s*SMTP_PASS\s*=\s*)(.*?)\s*$/.exec(line);
  if (!m) return line;
  seen++;
  const val = m[2].replace(/^["']|["']$/g, '');
  if (!val) { console.log('SMTP_PASS đang trống — chưa có gì để mã hóa (chạy npm run setup-mail để nhập mật khẩu ứng dụng).'); return line; }
  if (isEncrypted(val)) { console.log('SMTP_PASS đã được mã hóa từ trước, giữ nguyên.'); return line; }
  const enc = encryptSecret(val);
  if (decryptSecret(enc) !== val) throw new Error('Kiểm tra giải mã ngược thất bại, không ghi file');
  changed++;
  return m[1] + enc;
});
if (!seen) { console.error('Trong .env không có dòng SMTP_PASS.'); process.exit(1); }
if (changed) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, out.join(eol), { mode: 0o600 });
  fs.renameSync(tmp, file); // ghi nguyên tử: lỡ mất điện cũng không hỏng .env
  console.log(`✔ Đã mã hóa SMTP_PASS trong .env (AES-256-GCM).\n  Khóa giải mã nằm ở: ${keyFilePath()}\n  Hãy KHỞI ĐỘNG LẠI server. Đừng đem file khóa đi chung với .env (chia sẻ/sao lưu lên mạng).`);
}
