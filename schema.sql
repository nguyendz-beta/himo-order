-- =====================================================================
-- HIMO — Sổ quản lý · SCHEMA v6  (SQLite >= 3.35)
-- Quy ước:
--   • Tiền = số nguyên VND (không dùng số thực).
--   • Ngày = 'YYYY-MM-DD'.
--   • period = 'YYYY-MM' = KỲ KẾ TOÁN (chính là "tờ tháng" trong bảng thu chi).
--     Mặc định = tháng của ngày, nhưng có thể ghi đè: trong bảng gốc có khoản
--     chi ngày 02/07, 03/07 vẫn nằm ở tờ tháng 6.
-- =====================================================================

-- ---------- Người dùng & chủ shop -------------------------------------
CREATE TABLE owners (                       -- 2 chủ chia lợi nhuận
  id        INTEGER PRIMARY KEY,
  name      TEXT    NOT NULL,
  share_bp  INTEGER NOT NULL CHECK (share_bp BETWEEN 0 AND 10000)  -- 5000 = 50%
);

CREATE TABLE users (
  id            INTEGER PRIMARY KEY,
  username      TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT    NOT NULL,
  role          TEXT    NOT NULL CHECK (role IN ('owner','staff')),
  owner_id      INTEGER REFERENCES owners(id),
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  full_name     TEXT,
  email         TEXT    COLLATE NOCASE,        -- đăng nhập + nhận mã quên mật khẩu
  phone         TEXT,                          -- đăng nhập bằng SĐT
  pending       INTEGER NOT NULL DEFAULT 0     -- 1 = tự đăng ký, đang chờ chủ shop duyệt
);
CREATE UNIQUE INDEX ux_users_email ON users(email) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX ux_users_phone ON users(phone) WHERE phone IS NOT NULL;

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,               -- sha256(token); không lưu token gốc
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT    NOT NULL,
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Mã 6 số quên mật khẩu: chỉ lưu bản băm (salt + sha256), hết hạn sau 10 phút, tối đa 5 lần nhập sai.
-- Sau khi nhập đúng mã, token_hash giữ bản băm của token đổi mật khẩu (dùng 1 lần).
CREATE TABLE password_resets (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  salt       TEXT    NOT NULL,
  code_hash  TEXT    NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  token_hash TEXT,
  used       INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT    NOT NULL,
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX ix_resets_user ON password_resets(user_id);

-- Đổi email đăng nhập: mã 6 số gửi tới EMAIL MỚI; chỉ đổi khi nhập đúng mã (hết hạn 10 phút, sai 5 lần thì hủy).
CREATE TABLE email_changes (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  new_email  TEXT    NOT NULL,
  salt       TEXT    NOT NULL,       -- mã gửi tới EMAIL MỚI (chứng minh bạn sở hữu địa chỉ đó)
  code_hash  TEXT    NOT NULL,
  old_salt      TEXT,                -- mã gửi tới EMAIL CŨ (chứng minh chính chủ cho phép đổi); NULL nếu chưa từng có email
  old_code_hash TEXT,
  recovery   INTEGER NOT NULL DEFAULT 0,   -- 1 = khôi phục khi MẤT quyền vào email cũ: mã này CHỈ dùng để lập đề nghị chờ chủ kia duyệt, không tự đổi được email
  attempts   INTEGER NOT NULL DEFAULT 0,
  used       INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT    NOT NULL,
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX ix_email_changes_user ON email_changes(user_id);

-- Đổi mật khẩu: ngoài mật khẩu hiện tại còn cần mã 6 số gửi tới email của tài khoản.
CREATE TABLE password_change_codes (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  salt       TEXT    NOT NULL,
  code_hash  TEXT    NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  used       INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT    NOT NULL,
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX ix_pwcodes_user ON password_change_codes(user_id);

CREATE TABLE settings (                      -- giá trị là JSON
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- ---------- Khách hàng -------------------------------------------------
-- Bảng gốc định danh khách bằng TÊN IG (nhiều dòng không có SĐT; một người có
-- thể có 2–3 IG). Vì vậy: khóa thay thế + IG (unique, nullable) + SĐT (không unique).
CREATE TABLE customers (
  id           INTEGER PRIMARY KEY,
  full_name    TEXT    NOT NULL,
  ig_handle    TEXT    COLLATE NOCASE,
  phone        TEXT,
  vip_override INTEGER CHECK (vip_override IN (0,1)),   -- NULL = tự tính theo ngưỡng
  note         TEXT,
  merged_into  INTEGER REFERENCES customers(id),        -- đã gộp vào khách khác
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX ux_customers_ig ON customers(ig_handle)
  WHERE ig_handle IS NOT NULL AND merged_into IS NULL;
CREATE INDEX ix_customers_phone ON customers(phone);

-- ---------- Sản phẩm (tùy chọn) ---------------------------------------
-- Bảng gốc ghi sản phẩm là văn bản tự do và chỉ có GIÁ CẢ ĐƠN, không có giá từng món,
-- nên order_items.product_id và unit_price đều có thể NULL.
CREATE TABLE products (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  brand      TEXT,
  category   TEXT,
  list_price INTEGER CHECK (list_price >= 0),
  unit_cost  INTEGER CHECK (unit_cost  >= 0),
  image_url  TEXT,
  active     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ---------- Đơn hàng ---------------------------------------------------
-- total_amount = ĐÃ CỌC (chuyển khoản) + KHÁCH CẦN TRẢ (COD, đã gồm ship)
-- = cột "CK + SHIP" của bảng gốc; chính là DOANH THU của đơn.
CREATE TABLE orders (
  id                    INTEGER PRIMARY KEY,
  code                  TEXT    NOT NULL UNIQUE,            -- HM-202608-001
  customer_id           INTEGER NOT NULL REFERENCES customers(id),
  order_date            TEXT    NOT NULL,
  period                TEXT    NOT NULL,
  deposit_amount        INTEGER NOT NULL CHECK (deposit_amount >= 0),
  balance_amount        INTEGER NOT NULL DEFAULT 0 CHECK (balance_amount >= 0),
  total_amount          INTEGER GENERATED ALWAYS AS (deposit_amount + balance_amount) STORED,
  status                TEXT    NOT NULL DEFAULT 'deposited'
                        CHECK (status IN ('deposited','ordered','shipping','delivered','abandoned','cancelled')),
  delivery_method       TEXT    NOT NULL DEFAULT 'carrier' CHECK (delivery_method IN ('carrier','grab','pickup')),
  -- Ảnh chụp người nhận tại thời điểm đặt (có đơn gửi hộ người khác dưới cùng 1 IG)
  recipient_name        TEXT,
  recipient_phone       TEXT,
  shipping_address      TEXT,
  warehouse_received_on TEXT,                               -- "NGÀY NHẬP KHO TRUNG QUỐC"
  note                  TEXT,
  created_by            INTEGER REFERENCES users(id),
  created_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (deposit_amount + balance_amount > 0)
);
CREATE INDEX ix_orders_customer ON orders(customer_id);
CREATE INDEX ix_orders_period   ON orders(period);
CREATE INDEX ix_orders_date     ON orders(order_date);
CREATE INDEX ix_orders_status   ON orders(status);

CREATE TABLE order_items (
  id          INTEGER PRIMARY KEY,
  order_id    INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id  INTEGER REFERENCES products(id),
  description TEXT    NOT NULL,                              -- "Giày Milooey màu nâu size 37"
  quantity    INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_price  INTEGER CHECK (unit_price >= 0)
);
CREATE INDEX ix_items_order ON order_items(order_id);

-- Tiền khách thực trả (cọc, phần COD, hoàn lại "BACK LẠI CHO KHÁCH")
CREATE TABLE order_payments (
  id         INTEGER PRIMARY KEY,
  order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  kind       TEXT    NOT NULL CHECK (kind   IN ('deposit','balance','refund')),
  method     TEXT    NOT NULL DEFAULT 'bank_transfer'
             CHECK (method IN ('bank_transfer','cod','grab','cash','other')),
  amount     INTEGER NOT NULL CHECK (amount > 0),
  paid_on    TEXT    NOT NULL,
  note       TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX ix_payments_order ON order_payments(order_id);

-- Vận đơn (MVĐ). Một đơn có nhiều chặng/nhiều mã (ZTO/STO/J&T/SF ở TQ, rồi YT/SF/JT ở VN)
CREATE TABLE shipments (
  id          INTEGER PRIMARY KEY,
  order_id    INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  leg         TEXT    NOT NULL DEFAULT 'vn_last_mile'
              CHECK (leg IN ('cn_domestic','international','vn_last_mile')),
  carrier     TEXT,
  tracking_no TEXT    NOT NULL,
  shipped_on  TEXT,
  note        TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (order_id, tracking_no)
);

-- ---------- Quỹ (cột "NGÀY RÚT CỌC" / "CÒN TRONG QUỸ SẴN") -------------
-- Quỹ ghi nhận = tổng giá trị đơn (nợ vào) − các lần rút. Không lưu "số dư" mà TÍNH RA,
-- nên không bao giờ lệch. Mỗi lần rút có thể gắn 1 đơn (order_id) hoặc để trống.
CREATE TABLE fund_withdrawals (
  id           INTEGER PRIMARY KEY,
  withdrawn_on TEXT    NOT NULL,
  order_id     INTEGER REFERENCES orders(id),
  kind         TEXT    NOT NULL DEFAULT 'deposit' CHECK (kind IN ('deposit','balance','other')),
  amount       INTEGER NOT NULL CHECK (amount > 0),
  note         TEXT,
  created_by   INTEGER REFERENCES users(id),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX ix_withdrawals_order ON fund_withdrawals(order_id);
CREATE INDEX ix_withdrawals_date  ON fund_withdrawals(withdrawn_on);

-- Chặn rút vượt tổng đơn ngay ở tầng DB (lớp bảo vệ cuối cùng)
CREATE TRIGGER trg_withdrawal_cap BEFORE INSERT ON fund_withdrawals
WHEN NEW.order_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'withdrawal exceeds order total')
  WHERE (SELECT COALESCE(SUM(amount),0) FROM fund_withdrawals WHERE order_id = NEW.order_id) + NEW.amount
        > (SELECT total_amount FROM orders WHERE id = NEW.order_id);
END;

-- ---------- Chi phí (BẢNG CHI) ----------------------------------------
CREATE TABLE expense_categories (
  id   INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  kind TEXT NOT NULL DEFAULT 'other'
       CHECK (kind IN ('purchase','marketing','shipping','packaging','tax','other'))
);

CREATE TABLE expenses (
  id           INTEGER PRIMARY KEY,
  expense_date TEXT    NOT NULL,
  period       TEXT    NOT NULL,
  category_id  INTEGER NOT NULL REFERENCES expense_categories(id),
  description  TEXT,
  quantity     INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  amount       INTEGER NOT NULL CHECK (amount   >= 0),       -- "SỐ TIỀN"
  ship_fee     INTEGER NOT NULL DEFAULT 0 CHECK (ship_fee >= 0), -- "TIỀN SHIP"
  order_id     INTEGER REFERENCES orders(id),                -- bảng gốc KHÔNG gắn chi phí với đơn → để trống
  created_by   INTEGER REFERENCES users(id),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX ix_expenses_period   ON expenses(period);
CREATE INDEX ix_expenses_date     ON expenses(expense_date);
CREATE INDEX ix_expenses_category ON expenses(category_id);

-- ---------- Nhật ký & nhập dữ liệu ------------------------------------
-- NHẬT KÝ CHUNG của hai chủ shop: chỉ THÊM, không sửa/xóa được (trigger bên dưới) và mỗi dòng nối băm với dòng trước
-- (hash = sha256(prev_hash + nội dung)) nên mọi chỉnh sửa/xóa sau đó đều lộ ra khi kiểm tra chuỗi (npm run verify-audit).
CREATE TABLE audit_log (
  id         INTEGER PRIMARY KEY,
  at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  user_id    INTEGER REFERENCES users(id),
  actor_name TEXT,                                            -- tên người làm tại thời điểm đó (đổi tên sau không viết lại lịch sử)
  entity     TEXT NOT NULL,
  entity_id  INTEGER,
  action     TEXT NOT NULL,
  data       TEXT,                                            -- JSON: giá trị cũ → mới, hoặc bản chụp nội dung đã xóa
  prev_hash  TEXT,
  hash       TEXT
);
CREATE INDEX ix_audit_entity ON audit_log(entity, entity_id);
CREATE TRIGGER trg_audit_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER trg_audit_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;

-- Thay đổi cần CẢ HAI chủ đồng ý (đổi cài đặt, tỷ lệ chia lợi nhuận, rút quỹ vượt ngưỡng đã thỏa thuận): một chủ đề nghị,
-- chủ kia duyệt. Nội dung đề nghị được chụp lại lúc gửi để người duyệt thấy đúng thứ mình đang duyệt.
CREATE TABLE change_requests (
  id          INTEGER PRIMARY KEY,
  kind        TEXT NOT NULL CHECK (kind IN ('setting','owners','withdrawal','owner_email','owner_handover')),
  title       TEXT NOT NULL,
  details     TEXT NOT NULL,                                  -- JSON: các dòng mô tả cũ → mới
  payload     TEXT NOT NULL,                                  -- JSON: dữ liệu sẽ áp dụng khi được duyệt
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled','expired')),
  proposed_by INTEGER NOT NULL REFERENCES users(id),
  decided_by  INTEGER REFERENCES users(id),
  decided_at  TEXT,
  note        TEXT,
  expires_at  TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX ix_changes_status ON change_requests(status);

CREATE TABLE import_batches (                                -- chống nhập trùng 1 tháng
  id          INTEGER PRIMARY KEY,
  source      TEXT NOT NULL UNIQUE,
  period      TEXT NOT NULL,
  counts      TEXT NOT NULL,
  imported_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ---------- VIEW báo cáo ----------------------------------------------
-- Tiền đã thu / đã rút theo từng đơn
CREATE VIEW v_order_money AS
SELECT o.id AS order_id, o.period, o.status, o.total_amount,
       COALESCE((SELECT SUM(CASE kind WHEN 'refund' THEN -amount ELSE amount END)
                 FROM order_payments p WHERE p.order_id = o.id), 0) AS received_amount,
       COALESCE((SELECT SUM(amount) FROM fund_withdrawals w WHERE w.order_id = o.id), 0) AS withdrawn_amount
FROM orders o;

-- Lãi lỗ theo kỳ = doanh thu (tổng đơn, trừ đơn hủy) − (chi + ship)  → khớp "TIỀN LỜI" của bảng gốc
CREATE VIEW v_monthly_pnl AS
WITH periods AS (SELECT period FROM orders UNION SELECT period FROM expenses),
rev AS (
  SELECT period, SUM(total_amount) AS revenue, COUNT(*) AS order_count
  FROM orders WHERE status <> 'cancelled' GROUP BY period),
exp AS (
  SELECT period, SUM(amount + ship_fee) AS expense_total FROM expenses GROUP BY period)
SELECT p.period,
       COALESCE(r.revenue, 0)       AS revenue,
       COALESCE(r.order_count, 0)   AS order_count,
       COALESCE(e.expense_total, 0) AS expense_total,
       COALESCE(r.revenue, 0) - COALESCE(e.expense_total, 0) AS profit
FROM periods p
LEFT JOIN rev r ON r.period = p.period
LEFT JOIN exp e ON e.period = p.period;

-- Quỹ theo tháng-đơn: đúng như ô "CÒN TRONG QUỸ SẴN" đầu mỗi tờ tháng
CREATE VIEW v_fund_by_period AS
SELECT period,
       SUM(total_amount)                       AS booked,
       SUM(withdrawn_amount)                   AS withdrawn,
       SUM(total_amount - withdrawn_amount)    AS remaining
FROM v_order_money WHERE status <> 'cancelled' GROUP BY period;

-- ---------- Dữ liệu khởi tạo ------------------------------------------
INSERT INTO owners(id, name, share_bp) VALUES (1, 'Chủ shop 1', 5000), (2, 'Chủ shop 2', 5000);

INSERT INTO expense_categories(name, kind) VALUES
  ('Cọc hàng',            'purchase'),
  ('Chạy QC',             'marketing'),
  ('Vận chuyển về kho',   'shipping'),   -- "Cho hàng vào SG/HCM", "Cân hàng", "Cân ship"
  ('Freeship cho khách',  'shipping'),
  ('Thuế',                'tax'),
  ('Đóng gói',            'packaging'),  -- hộp carton, chống sốc, túi bóng, thiệp, postcard, giấy dán, keo, ghim
  ('Khác',                'other');

INSERT INTO settings(key, value) VALUES
  ('min_deposit_ratio',    '0.8'),
  ('deposit_rule_mode',    '"warn"'),          -- off | warn | block
  ('enforce_received_before_withdraw', 'true'),
  ('vip_threshold',        '10000000'),
  ('inactive_days',        '60'),
  ('fund_opening_balance', '0');
