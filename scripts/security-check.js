// Dùng: npm run security-check   — báo cáo tình trạng bảo mật (KHÔNG in ra mật khẩu hay mã băm).
import fs from 'node:fs';
import path from 'node:path';
import { openDb, verifyAuditChain } from '../src/db.js';
import { isEncrypted, keyFilePath } from '../src/secrets.js';

const ok = (s) => console.log('  ✔ ' + s); const warn = (s) => console.log('  ⚠ ' + s); const info = (s) => console.log('    ' + s);
const target = Number(process.env.HIMO_SCRYPT_N) || 65536;
console.log('\n=== Mật khẩu đăng nhập (trong database) ===');
const db = openDb();
const rows = db.prepare('SELECT username, role, password_hash FROM users ORDER BY id').all();
if (!rows.length) info('Chưa có tài khoản nào.');
let legacy = 0;
for (const u of rows) {
  const p = String(u.password_hash).split('$');
  let desc; let good = false;
  if (p[0] === 'scrypt' && p.length === 6) { desc = `scrypt N=${p[1]} r=${p[2]} p=${p[3]}, có salt riêng`; good = Number(p[1]) >= target; }
  else if (p[0] === 'scrypt' && p.length === 3) { desc = 'scrypt kiểu cũ N=16384, có salt riêng'; }
  else desc = 'định dạng lạ';
  if (!good) legacy++;
  (good ? ok : warn)(`${u.username} (${u.role}): ${desc}${good ? '' : ' → sẽ tự nâng cấp khi người này đăng nhập lần tới'}`);
}
info('Mật khẩu được BĂM một chiều (không mã hóa), nên không ai — kể cả quản trị — xem lại được mật khẩu gốc.');
if (legacy) info(`${legacy} tài khoản còn hash mức cũ: không cần làm gì, sẽ được nâng cấp ngay lần đăng nhập kế tiếp.`);

console.log('\n=== Nhật ký chung của hai chủ shop ===');
const chain = verifyAuditChain(db);
(chain.ok ? ok : warn)(chain.ok ? `Toàn vẹn: ${chain.count} dòng, không dòng nào bị sửa/xóa` : `CHUỖI BỊ ĐỨT tại dòng #${chain.broken_at}: ${chain.reason}`);
const owners = rows.filter((u) => u.role === 'owner').length;
(owners >= 2 ? ok : warn)(owners >= 2 ? `Có ${owners} chủ shop: các thay đổi lớn cần cả hai đồng ý, việc nhạy cảm được email chéo` : 'Mới có 1 chủ shop: chưa có người đối trọng. Tạo tài khoản chủ thứ hai để bật cơ chế duyệt/thông báo chéo (npm run create-user -- <tên> owner 2 <email>)');

console.log('\n=== Mật khẩu ứng dụng Gmail (SMTP_PASS) ===');
const pass = process.env.SMTP_PASS;
if (!process.env.SMTP_USER && !pass) info('Chưa cấu hình email (chế độ thử).');
else if (!pass) warn('SMTP_PASS đang trống.');
else if (isEncrypted(pass)) ok('Đang được MÃ HÓA (AES-256-GCM) trong .env');
else warn('Đang để CHỮ THƯỜNG trong .env → chạy:  npm run encrypt-env');
const key = keyFilePath();
if (isEncrypted(pass) || fs.existsSync(key)) {
  if (fs.existsSync(key)) {
    ok(`File khóa: ${key}`);
    if (path.resolve(key).startsWith(path.resolve('.') + path.sep)) warn('File khóa nằm TRONG thư mục dự án: dễ bị chia sẻ/sao lưu chung với .env. Nên đặt ngoài (mặc định là thư mục .himo trong thư mục người dùng).');
  } else warn(`Không thấy file khóa ${key} → không giải mã được SMTP_PASS (chạy lại npm run setup-mail).`);
}

console.log('\n=== Cấu hình chung ===');
const host = process.env.HOST || '127.0.0.1';
(/^(127\.|localhost|::1)/.test(host) ? ok : warn)(`Máy chủ lắng nghe ở ${host}${/^(127\.|localhost|::1)/.test(host) ? ' (chỉ máy này truy cập được)' : ' — cho cả mạng truy cập: BẮT BUỘC đặt sau HTTPS (Caddy/Nginx)'}`);
const proxied = ['1', 'true', 'yes'].includes(String(process.env.TRUST_PROXY ?? '').toLowerCase());
(proxied ? ok : info)(proxied ? 'TRUST_PROXY bật: dùng IP thật từ proxy (đúng khi có đúng 1 reverse proxy HTTPS phía trước)' : 'TRUST_PROXY tắt (đúng khi truy cập thẳng). Khi đưa lên mạng phía sau Caddy/Nginx hãy bật TRUST_PROXY=1, nếu không mọi người dùng cùng một IP');
const gi = fs.existsSync('.gitignore') ? fs.readFileSync('.gitignore', 'utf8') : '';
(/^\.env\s*$/m.test(gi) ? ok : warn)('.env ' + (/^\.env\s*$/m.test(gi) ? 'đã nằm trong .gitignore (không bị đẩy lên git)' : 'CHƯA nằm trong .gitignore'));
info('Database (data/himo.db) KHÔNG được mã hóa. Để bảo vệ khi mất máy: bật BitLocker/Mã hóa thiết bị của Windows.');
console.log('');
db.close();
