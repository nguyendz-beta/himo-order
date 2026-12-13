// Dùng: node scripts/set-email.js <username> <email>   — gán email cho tài khoản cũ để dùng "Quên mật khẩu"
import { openDb } from '../src/db.js';
import { normEmail } from '../src/accounts.js';
import { recordOfflineAction } from './_notify.js';
const [name, mail] = process.argv.slice(2);
if (!name || !mail) { console.error('Dùng: node scripts/set-email.js <username> <email>'); process.exit(1); }
const db = openDb();
const r = db.prepare('UPDATE users SET email = ? WHERE username = ?').run(normEmail(mail), name);
console.log(r.changes ? `Đã gán email ${normEmail(mail)} cho ${name}` : 'Không có tài khoản ' + name);
if (r.changes) await recordOfflineAction(db, `gán email ${normEmail(mail)} cho tài khoản "${name}" bằng dòng lệnh`, { username: name });
