// Dùng: HIMO_PASSWORD='mật-khẩu-mới' node scripts/reset-password.js <username>
import { openDb } from '../src/db.js';
import { hashPassword } from '../src/util.js';
import { checkPassword } from '../src/accounts.js';
import { recordOfflineAction } from './_notify.js';
const [name] = process.argv.slice(2);
const pw = process.env.HIMO_PASSWORD;
if (!name || !pw) { console.error('Cần tên đăng nhập và mật khẩu mới (biến HIMO_PASSWORD)'); process.exit(1); }
const db = openDb();
const u = db.prepare('SELECT username, email FROM users WHERE username = ?').get(name);
try { checkPassword(pw, u ?? { username: name }); } catch (e) { console.error(e.message); process.exit(1); }
const r = db.prepare('UPDATE users SET password_hash = ? WHERE username = ?').run(hashPassword(pw), name);
if (r.changes) db.prepare('DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE username = ?)').run(name);
console.log(r.changes ? 'Đã đặt lại mật khẩu cho ' + name : 'Không có tài khoản ' + name);
if (r.changes) await recordOfflineAction(db, `đặt lại mật khẩu của tài khoản "${name}" bằng dòng lệnh`, { username: name });
