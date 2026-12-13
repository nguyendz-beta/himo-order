// Lớp mỏng bọc node:sqlite (Node >= 22.13, không cần cài thư viện).
// Muốn đổi sang better-sqlite3: chỉ sửa file này (API prepare/run/get/all giống nhau).
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCHEMA = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'schema.sql');
const SCHEMA_VERSION = 7;
// Nâng cấp DB cũ: MIGRATIONS[v] đưa DB từ phiên bản v lên v+1 (giữ nguyên dữ liệu).
const MIGRATIONS = {
  1: `
    ALTER TABLE users ADD COLUMN full_name TEXT;
    ALTER TABLE users ADD COLUMN email TEXT COLLATE NOCASE;
    ALTER TABLE users ADD COLUMN phone TEXT;
    ALTER TABLE users ADD COLUMN pending INTEGER NOT NULL DEFAULT 0;
    CREATE UNIQUE INDEX ux_users_email ON users(email) WHERE email IS NOT NULL;
    CREATE UNIQUE INDEX ux_users_phone ON users(phone) WHERE phone IS NOT NULL;
    CREATE TABLE password_resets (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      salt TEXT NOT NULL, code_hash TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
      token_hash TEXT, used INTEGER NOT NULL DEFAULT 0, expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
    CREATE INDEX ix_resets_user ON password_resets(user_id);`,
  2: `
    CREATE TABLE email_changes (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      new_email TEXT NOT NULL, salt TEXT NOT NULL, code_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0, expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
    CREATE INDEX ix_email_changes_user ON email_changes(user_id);`,
  3: `
    ALTER TABLE email_changes ADD COLUMN old_salt TEXT;
    ALTER TABLE email_changes ADD COLUMN old_code_hash TEXT;
    CREATE TABLE password_change_codes (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      salt TEXT NOT NULL, code_hash TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
      used INTEGER NOT NULL DEFAULT 0, expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
    CREATE INDEX ix_pwcodes_user ON password_change_codes(user_id);`,
  // v4 → v5: nhật ký chống sửa + nối băm (các dòng cũ được nối băm ngay lúc nâng cấp), và bảng yêu cầu cần hai chủ đồng ý
  4: (db) => {
    db.exec(`
      ALTER TABLE audit_log ADD COLUMN actor_name TEXT;
      ALTER TABLE audit_log ADD COLUMN prev_hash TEXT;
      ALTER TABLE audit_log ADD COLUMN hash TEXT;
      CREATE TABLE change_requests (
        id INTEGER PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('setting','owners','withdrawal')),
        title TEXT NOT NULL, details TEXT NOT NULL, payload TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled','expired')),
        proposed_by INTEGER NOT NULL REFERENCES users(id), decided_by INTEGER REFERENCES users(id), decided_at TEXT, note TEXT,
        expires_at TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
      CREATE INDEX ix_changes_status ON change_requests(status);`);
    const rows = db.prepare(`SELECT a.id, a.at, a.user_id, a.entity, a.entity_id, a.action, a.data,
        COALESCE(NULLIF(u.full_name, ''), u.username) AS uname FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id`).all();
    const up = db.prepare('UPDATE audit_log SET actor_name = ?, prev_hash = ?, hash = ? WHERE id = ?');
    let prev = '';
    for (const r of rows) {
      const actor = r.uname ?? (r.user_id ? `#${r.user_id}` : 'Hệ thống / khách');
      const h = auditHash(prev, { at: r.at, user_id: r.user_id, actor_name: actor, entity: r.entity, entity_id: r.entity_id, action: r.action, data: r.data });
      up.run(actor, prev, h, r.id); prev = h;
    }
    db.exec(`CREATE TRIGGER trg_audit_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
             CREATE TRIGGER trg_audit_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;`);
  },
  // v5 → v6: bàn giao (thay chủ shop, khôi phục email chủ khi mất email cũ) — mở rộng các loại đề nghị cần hai chủ duyệt
  5: (db) => {
    db.exec(`
      ALTER TABLE email_changes ADD COLUMN recovery INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE change_requests RENAME TO change_requests_old;
      CREATE TABLE change_requests (
        id INTEGER PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('setting','owners','withdrawal','owner_email','owner_handover')),
        title TEXT NOT NULL, details TEXT NOT NULL, payload TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled','expired')),
        proposed_by INTEGER NOT NULL REFERENCES users(id), decided_by INTEGER REFERENCES users(id), decided_at TEXT, note TEXT,
        expires_at TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
      INSERT INTO change_requests SELECT * FROM change_requests_old;
      DROP TABLE change_requests_old;
      CREATE INDEX ix_changes_status ON change_requests(status);`);
  },
  // v6 → v7: ảnh sản phẩm (chỉ lưu đường dẫn ngắn, file WebP nén lưu riêng trên đĩa)
  6: (db) => {
    const cols = db.prepare('PRAGMA table_info(products)').all().map((c) => c.name);
    if (!cols.includes('image_url')) db.exec('ALTER TABLE products ADD COLUMN image_url TEXT;');
  },
};

export function openDb(file = process.env.DB_FILE || './data/himo.db') {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const { user_version } = db.prepare('PRAGMA user_version').get();
  if (user_version === 0) {
    db.exec('BEGIN');
    try {
      db.exec(fs.readFileSync(SCHEMA, 'utf8'));
      db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  } else if (user_version > SCHEMA_VERSION) {
    throw new Error(`DB version ${user_version} mới hơn chương trình (${SCHEMA_VERSION}): hãy cập nhật chương trình`);
  } else {
    for (let v = user_version; v < SCHEMA_VERSION; v++) {
      db.exec('BEGIN');
      try {
        if (typeof MIGRATIONS[v] === 'function') MIGRATIONS[v](db); else db.exec(MIGRATIONS[v]);
        db.exec(`PRAGMA user_version = ${v + 1}`);
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    }
  }
  db.__depth = 0;
  db.__events = []; // sự kiện nhật ký chờ gửi thông báo (xả sau khi giao dịch đã ghi xong)
  db.__outbox = []; // email cụ thể cần gửi sau khi giao dịch ghi xong (vd báo cho email CŨ khi email chủ shop bị đổi)
  return db;
}

// Giao dịch; gọi lồng nhau thì chạy chung giao dịch ngoài cùng.
export function tx(db, fn) {
  if (db.__depth > 0) return fn();
  db.exec('BEGIN IMMEDIATE');
  db.__depth = 1;
  const mark = db.__events?.length ?? 0;
  const markOut = db.__outbox?.length ?? 0;
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    if (db.__events) db.__events.length = mark; // giao dịch bị hoàn tác thì không gửi thông báo cho việc chưa hề xảy ra
    if (db.__outbox) db.__outbox.length = markOut;
    throw e;
  } finally {
    db.__depth = 0;
  }
}

// node:sqlite không nhận undefined/boolean
export const n = (v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);

// ---- Nhật ký chung của hai chủ: chỉ thêm, nối băm (xem schema.sql) ----
export const auditHash = (prev, r) => crypto.createHash('sha256')
  .update(JSON.stringify([prev ?? '', r.at, r.user_id ?? null, r.actor_name ?? null, r.entity, r.entity_id ?? null, r.action, r.data ?? null])).digest('hex');

export function audit(db, user, entity, entityId, action, data) {
  const at = new Date().toISOString();
  const row = {
    at, user_id: user?.id ?? null,
    actor_name: user?.actor_name || (user ? (user.full_name || user.username || user.name || `#${user.id}`) : 'Hệ thống / khách'),
    entity, entity_id: entityId == null ? null : Number(entityId), action, data: data === undefined ? null : JSON.stringify(data),
  };
  const prev = db.prepare('SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1').get()?.hash ?? '';
  const hash = auditHash(prev, row);
  const r = db.prepare('INSERT INTO audit_log(at, user_id, actor_name, entity, entity_id, action, data, prev_hash, hash) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(row.at, row.user_id, row.actor_name, row.entity, row.entity_id, row.action, row.data, prev, hash);
  const entry = { id: Number(r.lastInsertRowid), ...row, prev_hash: prev, hash };
  if (db.__quiet) entry.quiet = true; // nhập hàng loạt: ghi nhật ký nhưng không gửi từng email
  db.__events?.push(entry);
  return entry;
}
export const auditHead = (db) => db.prepare('SELECT id, hash FROM audit_log ORDER BY id DESC LIMIT 1').get() ?? { id: 0, hash: '' };

// Kiểm tra toàn bộ chuỗi: tính lại từng mã băm và đối chiếu với dòng trước. Dòng bị sửa/xóa/chèn sẽ làm đứt chuỗi.
export function verifyAuditChain(db) {
  let prev = ''; let count = 0; let lastId = 0;
  const stmt = db.prepare('SELECT * FROM audit_log WHERE id > ? ORDER BY id LIMIT 2000');
  for (;;) {
    const rows = stmt.all(lastId);
    if (!rows.length) break;
    for (const r of rows) {
      if ((r.prev_hash ?? '') !== prev) return { ok: false, count, head: prev, broken_at: r.id, reason: 'Dòng trước đó đã bị sửa hoặc bị xóa (mã nối không khớp)' };
      if (auditHash(prev, r) !== r.hash) return { ok: false, count, head: prev, broken_at: r.id, reason: 'Nội dung dòng này đã bị sửa (mã băm không khớp)' };
      prev = r.hash; count++; lastId = r.id;
    }
  }
  return { ok: true, count, head: prev };
}
