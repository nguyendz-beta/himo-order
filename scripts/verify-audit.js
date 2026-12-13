// Dùng: npm run verify-audit [mã-neo]
//   Kiểm tra TOÀN BỘ chuỗi nhật ký chung của hai chủ shop (mỗi dòng nối băm với dòng trước). Báo dòng nào bị sửa/xóa.
//   Truyền thêm "mã neo" (dãy ký tự trong email thông báo) để đối chiếu: chuỗi phải chứa đúng mã đó, nếu không là nhật ký đã bị viết lại.
import { openDb, verifyAuditChain } from '../src/db.js';
const anchor = (process.argv[2] ?? '').trim().toLowerCase();
const db = openDb();
const v = verifyAuditChain(db);
console.log(`\nNhật ký chung: ${v.count} dòng${v.ok ? ' — TOÀN VẸN ✔' : ' — BỊ ĐỨT CHUỖI ✘'}`);
if (v.ok) console.log(`Mã đầu chuỗi hiện tại: ${v.head || '(chưa có dòng nào)'}`);
else console.log(`Hỏng tại dòng #${v.broken_at}: ${v.reason}`);
if (anchor) {
  const hit = db.prepare('SELECT id FROM audit_log WHERE hash LIKE ? ORDER BY id LIMIT 1').get(anchor + '%');
  console.log(hit ? `Mã neo ${anchor} KHỚP với dòng #${hit.id} ✔ (nhật ký không bị viết lại tới thời điểm đó)` : `Mã neo ${anchor} KHÔNG tồn tại trong nhật ký ✘ — nhật ký có thể đã bị sửa/viết lại, hoặc đây là database của một máy khác`);
  if (!hit) process.exitCode = 2;
}
if (!v.ok) process.exitCode = 1;
console.log('Lưu ý: chuỗi băm phát hiện sửa/xóa GIỮA chừng. Nếu ai xóa các dòng CUỐI cùng thì chuỗi vẫn liền mạch: hãy đối chiếu với "mã neo" trong các email thông báo đã nhận.\n');
db.close();
