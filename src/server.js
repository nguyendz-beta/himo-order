import http from 'node:http';
import { openDb } from './db.js';
import { createApp } from './app.js';
import { createMailer } from './mailer.js';
import { isEncrypted } from './secrets.js';
import { aiConfig } from './ai.js';

const db = openDb();
const mailer = createMailer();
const server = http.createServer(createApp(db, { mailer }));
const port = Number(process.env.PORT) || 3000;
server.listen(port, process.env.HOST || '127.0.0.1', () => {
  console.log(`HIMO API đang chạy: http://${process.env.HOST || '127.0.0.1'}:${port}`);
  if (['1', 'true', 'yes'].includes(String(process.env.TRUST_PROXY ?? '').toLowerCase())) console.log('TRUST_PROXY: bật — lấy IP thật từ X-Forwarded-For (chỉ đúng khi có đúng 1 reverse proxy HTTPS phía trước).');
  if (mailer.configured) {
    console.log(`Email: đã cấu hình (gửi qua ${mailer.cfg.user}, ${mailer.cfg.host}:${mailer.cfg.port} ${mailer.cfg.secure}). Mã 6 số sẽ được gửi vào hộp thư người dùng.`);
    if (!isEncrypted(process.env.SMTP_PASS)) console.log('⚠ SMTP_PASS đang để CHỮ THƯỜNG trong .env. Để mã hóa, chạy:  npm run encrypt-env  (rồi khởi động lại server)');
  }
  else console.log(`⚠ Email: CHƯA cấu hình (${mailer.reason}) — mã 6 số (quên mật khẩu, đổi mật khẩu...) sẽ KHÔNG gửi vào hộp thư mà chỉ hiện ở cửa sổ này.\n  Để gửi qua Gmail thật, chạy:  npm run setup-mail   (hoặc điền SMTP_USER và SMTP_PASS trong file .env)`);
  const ai = aiConfig();
  if (ai.configured) console.log(`Gemini AI: đã bật (model ${ai.model}).`);
});
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => server.close(() => { db.close(); process.exit(0); }));
}
