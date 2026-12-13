// Chạy thử nhanh trên máy cá nhân: tạo DB riêng data/demo.db, nhập dữ liệu tháng 8, tạo 2 tài khoản mẫu, bật server.
// KHÔNG dùng cho môi trường thật (mật khẩu mẫu công khai; chỉ lắng nghe 127.0.0.1).
import fs from 'node:fs';
import http from 'node:http';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { importMonth } from '../src/importer.js';
import { hashPassword } from '../src/util.js';

const file = './data/demo.db';
const fresh = !fs.existsSync(file);
const db = openDb(file);
if (fresh) {
  importMonth(db, null, JSON.parse(fs.readFileSync('./data/2026-08.json', 'utf8')), '2026-08.json');
  const add = db.prepare('INSERT INTO users(username, password_hash, role, owner_id, email, phone) VALUES (?,?,?,?,?,?)');
  add.run('chu', hashPassword('demo-chu-123'), 'owner', 1, 'chu@himo.local', '0901000001');
  add.run('nhanvien', hashPassword('demo-nv-123'), 'staff', null, 'nv@himo.local', '0901000002');
}
const port = Number(process.env.PORT) || 3000;
http.createServer(createApp(db)).listen(port, '127.0.0.1', () => {
  console.log(`HIMO demo: http://127.0.0.1:${port}`);
  console.log('  Chủ shop : chu@himo.local (hoặc 0901000001) / demo-chu-123');
  console.log('  Nhân viên: nv@himo.local  (hoặc 0901000002) / demo-nv-123');
  console.log('  Thử "Quên mật khẩu" với email chu@himo.local — chưa cấu hình SMTP nên mã 6 số sẽ hiện ngay tại cửa sổ này.');
  console.log('  (xóa data/demo.db để làm lại từ đầu)');
});
