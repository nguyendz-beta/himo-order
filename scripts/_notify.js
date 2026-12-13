// Dùng chung cho các lệnh quản trị chạy trên máy chủ: ghi nhật ký chung + báo email cho các chủ shop (cố gắng hết sức, không làm hỏng lệnh).
import os from 'node:os';
import { logOfflineAction } from '../src/governance.js';
import { auditHead } from '../src/db.js';
import { createMailer, explainMailError } from '../src/mailer.js';

export async function recordOfflineAction(db, summary, extra = {}) {
  const owners = logOfflineAction(db, os.userInfo().username, summary, extra);
  const head = auditHead(db);
  console.log('  📝 Đã ghi vào nhật ký chung của hai chủ shop (xem tab Minh bạch).');
  if (!owners.length) return;
  const mailer = createMailer();
  if (!mailer.configured) { console.log(`  ✉ Chưa cấu hình email nên không gửi được thông báo tới ${owners.map((o) => o.email).join(', ')}.`); return; }
  const text = `Chào,\n\nCó một thao tác quản trị chạy TRỰC TIẾP trên máy chủ HIMO (dòng lệnh, không qua giao diện web):\n\n• ${summary}\n  (người dùng máy: ${os.userInfo().username}, máy: ${os.hostname()})\n\n`
    + `Hai chủ shop cùng nhận thông báo này. Mã neo nhật ký: #${head.id} · ${head.hash}\n\nNếu bạn không biết việc này, hãy trao đổi ngay với chủ còn lại.\n\nHIMO`;
  const results = await Promise.allSettled(owners.map((o) => mailer.send({ to: o.email, subject: '[HIMO] Thao tác quản trị trên máy chủ', text })));
  results.forEach((r, i) => console.log(r.status === 'fulfilled' ? `  ✉ Đã báo cho ${owners[i].email}` : `  ✉ Không gửi được cho ${owners[i].email}: ${explainMailError(r.reason)}`));
}
