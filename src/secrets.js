// Mã hóa bí mật lưu trên đĩa (vd mật khẩu ứng dụng Gmail trong .env) bằng AES-256-GCM.
// Khóa nằm ở FILE RIÊNG NGOÀI thư mục dự án (mặc định %USERPROFILE%\.himo\secret.key), nên chia sẻ/nén/đẩy nhầm thư mục dự án
// hay file .env cũng không lộ mật khẩu thật. Giá trị mã hóa có dạng  enc:v1:<iv>:<tag>:<dữ liệu>.
// Lưu ý trung thực: ai vào được tài khoản Windows của bạn và đọc được CẢ file khóa lẫn .env thì vẫn giải mã được
// (máy chủ phải tự dùng được mật khẩu để gửi thư). Đây là lớp bảo vệ khi file .env bị lộ riêng lẻ, không phải két sắt.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PREFIX = 'enc:v1:';
export const isEncrypted = (v) => typeof v === 'string' && v.startsWith(PREFIX);
export const keyFilePath = (env = process.env) => env.HIMO_KEY_FILE || path.join(os.homedir(), '.himo', 'secret.key');

function readKey(env, create) {
  if (env.HIMO_MASTER_KEY) { // cách khác: đưa khóa qua biến môi trường (vd khi chạy trên máy chủ/dịch vụ)
    const k = Buffer.from(env.HIMO_MASTER_KEY, 'base64');
    if (k.length !== 32) throw new Error('HIMO_MASTER_KEY phải là 32 byte mã hóa base64');
    return k;
  }
  const file = keyFilePath(env);
  if (fs.existsSync(file)) {
    const k = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64');
    if (k.length !== 32) throw new Error(`File khóa ${file} bị hỏng (không đủ 32 byte)`);
    return k;
  }
  if (!create) return null;
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const k = crypto.randomBytes(32);
  fs.writeFileSync(file, k.toString('base64') + '\n', { mode: 0o600, flag: 'wx' }); // 'wx': không bao giờ ghi đè khóa đang có
  return k;
}
const b64u = (b) => b.toString('base64url');

export function encryptSecret(plain, env = process.env) {
  const key = readKey(env, true);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return `${PREFIX}${b64u(iv)}:${b64u(c.getAuthTag())}:${b64u(ct)}`;
}

export function decryptSecret(value, env = process.env) {
  if (!isEncrypted(value)) return value; // giá trị chữ thường (kiểu cũ) vẫn dùng được
  const key = readKey(env, false);
  if (!key) throw new Error(`Không tìm thấy khóa giải mã (${keyFilePath(env)}). Máy này chưa từng mã hóa bí mật, hoặc file khóa đã bị xóa: chạy lại "npm run setup-mail" để nhập lại mật khẩu ứng dụng`);
  const [iv, tag, ct] = value.slice(PREFIX.length).split(':').map((s) => Buffer.from(s ?? '', 'base64url'));
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
  } catch {
    throw new Error('Không giải mã được: sai khóa (khóa khác máy/đã tạo lại) hoặc dữ liệu bị sửa. Chạy lại "npm run setup-mail" để nhập lại mật khẩu ứng dụng');
  }
}
