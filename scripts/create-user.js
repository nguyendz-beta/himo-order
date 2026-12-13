// Dùng: HIMO_PASSWORD='...' node scripts/create-user.js <username> <owner|staff> [owner_id] [email]
import { openDb } from '../src/db.js';
import { hashPassword } from '../src/util.js';
import { normEmail, checkPassword } from '../src/accounts.js';
import { recordOfflineAction } from './_notify.js';

const [username, role, ownerId, emailArg] = process.argv.slice(2);
const password = process.env.HIMO_PASSWORD;
if (!username || !['owner', 'staff'].includes(role) || !password) {
  console.error("Dùng: HIMO_PASSWORD='mật-khẩu' node scripts/create-user.js <username> <owner|staff> [owner_id] [email]");
  process.exit(1);
}
const email = normEmail(emailArg ?? process.env.HIMO_EMAIL);
try { checkPassword(password, { username, email }); } catch (e) { console.error(e.message); process.exit(1); }
const db = openDb();
try {
  db.prepare('INSERT INTO users(username, password_hash, role, owner_id, email) VALUES (?,?,?,?,?)')
    .run(username, hashPassword(password), role, ownerId ? Number(ownerId) : null, email);
} catch (e) {
  if (/UNIQUE/i.test(e.message)) {
    const hit = db.prepare('SELECT username, email FROM users WHERE username = ? OR email = ?').get(username, email ?? '');
    console.error(`Không tạo được: ${hit ? `đã có tài khoản "${hit.username}"${hit.email ? ' (email ' + hit.email + ')' : ''}` : 'tên đăng nhập hoặc email đã tồn tại'}.`);
    console.error('Xem danh sách bằng: npm run list-users');
    console.error('Quên mật khẩu tài khoản đó thì đặt lại bằng: $env:HIMO_PASSWORD=\'mật-khẩu-mới\'; npm run reset-password -- <tên>');
    process.exit(1);
  }
  throw e;
}
await recordOfflineAction(db, `tạo tài khoản "${username}" (${role === 'owner' ? 'chủ shop' : 'nhân viên'}) bằng dòng lệnh`, { username, role });
console.log(`Đã tạo tài khoản ${username} (${role})${email ? ' · email ' + email : ' · chưa có email (cần để dùng "Quên mật khẩu")'}`);
