// Dùng: node scripts/list-users.js   — liệt kê tài khoản (không hiện mật khẩu; mật khẩu không xem lại được)
import { openDb } from '../src/db.js';
const db = openDb();
for (const u of db.prepare('SELECT username, role, email, phone, active, pending FROM users ORDER BY id').all()) {
  console.log(`${u.username}\t${u.role}\t${u.email ?? '(chưa có email)'}\t${u.phone ?? ''}\t${u.pending ? 'CHỜ DUYỆT' : u.active ? 'đang hoạt động' : 'đã khóa'}`);
}
