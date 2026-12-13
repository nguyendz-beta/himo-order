// Dùng: npm run test-mail -- ten@gmail.com   — gửi thử 1 email bằng cấu hình trong .env để chắc chắn mã 6 số sẽ tới hộp thư
import { createMailer, explainMailError } from '../src/mailer.js';
const to = process.argv[2];
if (!to) { console.error('Dùng: npm run test-mail -- ten@gmail.com'); process.exit(1); }
const mailer = createMailer();
if (!mailer.configured) {
  console.error(`Chưa cấu hình email: ${mailer.reason}. Chạy trước:  npm run setup-mail  (hoặc điền file .env)`);
  process.exit(1);
}
try {
  await mailer.send({ to, subject: 'HIMO: email thử nghiệm', text: 'Nếu bạn đọc được email này, HIMO đã gửi được thư. Mã quên mật khẩu 6 số sẽ về hộp thư này.\n\nHIMO' });
  console.log(`✔ Đã gửi email thử tới ${to}. Hãy kiểm tra hộp thư (cả mục Spam).`);
} catch (e) {
  console.error(`✘ Gửi thất bại: ${explainMailError(e)}\n  (chi tiết: ${e.message})`);
  process.exit(1);
}
