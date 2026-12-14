// Toàn bộ nghiệp vụ nằm ở đây (không phụ thuộc HTTP) để test và tái sử dụng cho script nhập liệu.
import { tx, n, audit } from './db.js';
import {
  HttpError, bad, notFound, conflict, money, isoDate, periodOf, periodStr, str, oneOf,
  today, daysBetween, normPhone, cleanIg,
} from './util.js';

// ====================== Cài đặt ======================
const DEFAULTS = {
  min_deposit_ratio: 0.8,
  deposit_rule_mode: 'warn',
  enforce_received_before_withdraw: true,
  vip_threshold: 10_000_000,
  inactive_days: 60,
  fund_opening_balance: 0,
  // Rút quỹ cần chủ kia duyệt: null = tắt · 0 = mọi lần rút · N = lần rút lớn hơn N đồng (đổi cài đặt này cũng cần cả hai chủ đồng ý)
  withdrawal_approval_over: null,
  // Logic thuế lấy theo bản demo — cần kế toán xác nhận trước khi dùng thật.
  tax: {
    regime: 'household',
    household_exempt_threshold: 1_000_000_000,
    vat_rate: 0.01,
    pit_rate: 0.005,
    company_rates: [
      { upto: 3_000_000_000, rate: 0.15 },
      { upto: 50_000_000_000, rate: 0.17 },
      { upto: null, rate: 0.2 },
    ],
  },
};
// So sánh trước/sau: chỉ giữ các trường đổi, dạng { trường: [cũ, mới] } — để nhật ký cho thấy ĐÚNG cái gì đã đổi
export function diffFields(before, after, fields) {
  const out = {};
  for (const f of fields) if ((before[f] ?? null) !== (after[f] ?? null)) out[f] = [before[f] ?? null, after[f] ?? null];
  return out;
}
const orderCode = (db, id) => (id == null ? null : db.prepare('SELECT code FROM orders WHERE id = ?').get(id)?.code ?? null);

export function getSettings(db) {
  const s = structuredClone(DEFAULTS);
  for (const r of db.prepare('SELECT key, value FROM settings').all()) {
    try { s[r.key] = JSON.parse(r.value); } catch { /* bỏ qua giá trị hỏng */ }
  }
  return s;
}
export function validateSetting(key, value) {
  if (!(key in DEFAULTS)) throw bad(`Khóa cài đặt không hợp lệ: ${key}`);
  if (key === 'deposit_rule_mode') oneOf(value, ['off', 'warn', 'block'], key);
  if (key === 'min_deposit_ratio' && !(typeof value === 'number' && value >= 0 && value <= 1)) throw bad('min_deposit_ratio phải trong [0,1]');
  if (key === 'withdrawal_approval_over' && !(value === null || (Number.isInteger(value) && value >= 0))) throw bad('withdrawal_approval_over phải là null (tắt) hoặc số tiền nguyên >= 0 (0 = mọi lần rút)');
}
export function setSetting(db, user, key, value, meta = {}) {
  validateSetting(key, value);
  const before = getSettings(db)[key];
  db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, JSON.stringify(value));
  audit(db, user, 'settings', null, 'update', { key, from: before, to: value, ...meta });
  return getSettings(db);
}

// ====================== Khách hàng ======================
const CUSTOMER_STATS = `
  SELECT c.*, COALESCE(st.order_count,0) AS order_count, COALESCE(st.lifetime_total,0) AS lifetime_total, st.last_order_date
  FROM customers c
  LEFT JOIN (SELECT customer_id, COUNT(*) AS order_count, SUM(total_amount) AS lifetime_total, MAX(order_date) AS last_order_date
             FROM orders WHERE status <> 'cancelled' GROUP BY customer_id) st ON st.customer_id = c.id`;

function decorateCustomer(c, s) {
  const is_vip = c.vip_override !== null ? c.vip_override === 1 : c.lifetime_total >= s.vip_threshold;
  const is_inactive = !!c.last_order_date && daysBetween(c.last_order_date, today()) > s.inactive_days;
  return { ...c, is_vip, is_inactive };
}

export function listCustomers(db, { q, vip, limit = 50, offset = 0 } = {}) {
  const s = getSettings(db);
  const like = q ? `%${q}%` : null;
  const rows = db.prepare(`${CUSTOMER_STATS}
    WHERE c.merged_into IS NULL AND (? IS NULL OR c.full_name LIKE ? OR c.ig_handle LIKE ? OR c.phone LIKE ?)
    ORDER BY lifetime_total DESC, c.id DESC`).all(n(like), n(like), n(like), n(like));
  let list = rows.map((c) => decorateCustomer(c, s));
  if (vip !== undefined) list = list.filter((c) => c.is_vip === vip);
  return { rows: list.slice(offset, offset + limit), total: list.length };
}

export function getCustomer(db, id) {
  const c = db.prepare(`${CUSTOMER_STATS} WHERE c.id = ?`).get(id);
  if (!c) throw notFound('khách hàng');
  const orders = db.prepare(
    'SELECT id, code, order_date, total_amount, status FROM orders WHERE customer_id = ? ORDER BY order_date DESC, id DESC').all(id);
  return { ...decorateCustomer(c, getSettings(db)), orders };
}

export function createCustomer(db, user, body) {
  const ig = cleanIg(body.ig_handle);
  const phone = normPhone(body.phone);
  if (ig) {
    const dup = db.prepare('SELECT id FROM customers WHERE ig_handle = ? AND merged_into IS NULL').get(ig);
    if (dup) throw conflict('IG này đã có khách hàng', { existing_id: dup.id });
  }
  const r = db.prepare('INSERT INTO customers(full_name, ig_handle, phone, vip_override, note) VALUES (?,?,?,?,?)')
    .run(str(body.full_name, 'full_name', { required: true, max: 120 }), n(ig), n(phone),
      body.vip_override == null ? null : (body.vip_override ? 1 : 0), n(str(body.note, 'note')));
  audit(db, user, 'customer', r.lastInsertRowid, 'create');
  return getCustomer(db, Number(r.lastInsertRowid));
}

export function updateCustomer(db, user, id, body) {
  const cur = db.prepare('SELECT * FROM customers WHERE id = ? AND merged_into IS NULL').get(id);
  if (!cur) throw notFound('khách hàng');
  const ig = 'ig_handle' in body ? cleanIg(body.ig_handle) : cur.ig_handle;
  if (ig && ig.toLowerCase() !== (cur.ig_handle ?? '').toLowerCase()) {
    const dup = db.prepare('SELECT id FROM customers WHERE ig_handle = ? AND merged_into IS NULL AND id <> ?').get(ig, id);
    if (dup) throw conflict('IG này đã có khách hàng', { existing_id: dup.id });
  }
  db.prepare(`UPDATE customers SET full_name=?, ig_handle=?, phone=?, vip_override=?, note=?,
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).run(
    'full_name' in body ? str(body.full_name, 'full_name', { required: true, max: 120 }) : cur.full_name,
    n(ig),
    'phone' in body ? n(normPhone(body.phone)) : cur.phone,
    'vip_override' in body ? (body.vip_override == null ? null : (body.vip_override ? 1 : 0)) : cur.vip_override,
    'note' in body ? n(str(body.note, 'note')) : cur.note,
    id);
  audit(db, user, 'customer', id, 'update', body);
  return getCustomer(db, id);
}

// Một người nhiều IG → gộp 2 hồ sơ, chuyển hết đơn sang hồ sơ đích.
export function mergeCustomers(db, user, fromId, toId) {
  if (fromId === toId) throw bad('Không thể gộp một khách vào chính nó');
  return tx(db, () => {
    const from = db.prepare('SELECT * FROM customers WHERE id = ? AND merged_into IS NULL').get(fromId);
    const to = db.prepare('SELECT * FROM customers WHERE id = ? AND merged_into IS NULL').get(toId);
    if (!from || !to) throw notFound('khách hàng');
    db.prepare('UPDATE orders SET customer_id = ? WHERE customer_id = ?').run(toId, fromId);
    db.prepare('UPDATE customers SET merged_into = ? WHERE id = ?').run(toId, fromId);
    if (!to.phone && from.phone) db.prepare('UPDATE customers SET phone = ? WHERE id = ?').run(from.phone, toId);
    const note = [to.note, `Gộp từ #${from.id} ${from.full_name}${from.ig_handle ? ' (@' + from.ig_handle + ')' : ''}`]
      .filter(Boolean).join(' | ');
    db.prepare('UPDATE customers SET note = ? WHERE id = ?').run(note, toId);
    audit(db, user, 'customer', toId, 'merge', { from: fromId });
    return getCustomer(db, toId);
  });
}

function resolveCustomer(db, body) {
  if (body.customer_id != null) {
    const c = db.prepare('SELECT * FROM customers WHERE id = ? AND merged_into IS NULL').get(Number(body.customer_id));
    if (!c) throw notFound('khách hàng');
    return c;
  }
  const ref = body.customer;
  if (!ref || typeof ref !== 'object') throw bad('Cần customer_id hoặc customer {full_name, ig_handle, phone}');
  const ig = cleanIg(ref.ig_handle);
  const phone = normPhone(ref.phone);
  let c = null;
  if (ig) c = db.prepare('SELECT * FROM customers WHERE ig_handle = ? AND merged_into IS NULL').get(ig);
  else if (phone) c = db.prepare('SELECT * FROM customers WHERE phone = ? AND merged_into IS NULL ORDER BY id LIMIT 1').get(phone);
  if (c) {
    if (!c.phone && phone) db.prepare('UPDATE customers SET phone = ? WHERE id = ?').run(phone, c.id);
    return c;
  }
  const r = db.prepare('INSERT INTO customers(full_name, ig_handle, phone) VALUES (?,?,?)')
    .run(str(ref.full_name, 'customer.full_name', { required: true, max: 120 }), n(ig), n(phone));
  return db.prepare('SELECT * FROM customers WHERE id = ?').get(Number(r.lastInsertRowid));
}

// ====================== Sản phẩm ======================
export function listProducts(db, { q } = {}) {
  const like = q ? `%${q}%` : null;
  return db.prepare('SELECT * FROM products WHERE active = 1 AND (? IS NULL OR name LIKE ? OR brand LIKE ?) ORDER BY name')
    .all(n(like), n(like), n(like));
}
function normImageUrl(v) {
  if (v === undefined || v === null || v === '') return null;
  const s = str(v, 'image_url', { max: 300 });
  if (!/^\/uploads\/[a-zA-Z0-9._-]+\.(webp|jpg|jpeg|png)$/.test(s)) {
    throw bad('Đường dẫn ảnh không hợp lệ');
  }
  return s;
}
export function createProduct(db, user, b) {
  const r = db.prepare('INSERT INTO products(name, brand, category, list_price, unit_cost, image_url) VALUES (?,?,?,?,?,?)').run(
    str(b.name, 'name', { required: true, max: 200 }), n(str(b.brand, 'brand', { max: 80 })),
    n(str(b.category, 'category', { max: 80 })), n(money(b.list_price, 'list_price', { required: false })),
    n(money(b.unit_cost, 'unit_cost', { required: false })), normImageUrl(b.image_url));
  audit(db, user, 'product', r.lastInsertRowid, 'create');
  return db.prepare('SELECT * FROM products WHERE id = ?').get(Number(r.lastInsertRowid));
}
export function updateProduct(db, user, id, b) {
  const cur = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  if (!cur) throw notFound('sản phẩm');
  const nextImage = 'image_url' in b ? normImageUrl(b.image_url) : cur.image_url;
  db.prepare('UPDATE products SET name=?, brand=?, category=?, list_price=?, unit_cost=?, image_url=?, active=? WHERE id=?').run(
    'name' in b ? str(b.name, 'name', { required: true, max: 200 }) : cur.name,
    'brand' in b ? n(str(b.brand, 'brand', { max: 80 })) : cur.brand,
    'category' in b ? n(str(b.category, 'category', { max: 80 })) : cur.category,
    'list_price' in b ? n(money(b.list_price, 'list_price', { required: false })) : cur.list_price,
    'unit_cost' in b ? n(money(b.unit_cost, 'unit_cost', { required: false })) : cur.unit_cost,
    nextImage,
    'active' in b ? (b.active ? 1 : 0) : cur.active, id);
  audit(db, user, 'product', id, 'update', b);
  return db.prepare('SELECT * FROM products WHERE id = ?').get(id);
}
export function deleteProduct(db, user, id) {
  const cur = db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(id);
  if (!cur) throw notFound('sản phẩm');
  db.prepare('UPDATE products SET active = 0, image_url = NULL WHERE id = ?').run(id);
  audit(db, user, 'product', id, 'delete', { name: cur.name, brand: cur.brand, category: cur.category });
  return { deleted: true, old_image_url: cur.image_url };
}

// ====================== Đơn hàng ======================
export const ORDER_STATUSES = ['deposited', 'ordered', 'shipping', 'delivered', 'abandoned', 'cancelled'];
const TRANSITIONS = {
  deposited: ['ordered', 'abandoned', 'cancelled'],
  ordered: ['shipping', 'abandoned', 'cancelled'],
  shipping: ['delivered', 'cancelled'],
  delivered: [], abandoned: [], cancelled: [],
};

function decorate(o, received, withdrawn, shipmentCount, cost = 0, costCount = 0) {
  const total = o.total_amount;
  const hasCost = costCount > 0;
  // Quỹ rút cọc chỉ rút phần LỢI NHUẬN (không rút tiền vốn mua hàng):
  //   - Tổng quỹ lợi nhuận của đơn = max(0, Tổng đơn - Giá vốn gắn đơn)
  //   - Lợi nhuận đã về tay hôm nay = max(0, min(Đã thu, Tổng đơn) - Giá vốn)
  //     VD: đơn 2.000k, vốn 1.000k, khách cọc 1.500k → hôm đó đã lời 500k (rút đợt 1),
  //     còn 500k COD khi hàng về khách trả nốt → rút tiếp đợt 2 = 500k.
  //   (Nếu đơn chưa nhập giá vốn thì cost = 0 để tương thích dữ liệu nhập từ Excel cũ.)
  const profitPool = Math.max(0, total - cost);
  const realizedProfit = Math.max(0, Math.min(received, total) - cost);
  const withdrawable = Math.max(0, realizedProfit - withdrawn);
  const fundRemaining = Math.max(0, profitPool - withdrawn);
  const pendingCodProfit = Math.max(0, fundRemaining - withdrawable);
  const open = !['cancelled', 'abandoned', 'delivered'].includes(o.status);
  const todo = [];
  if (open && received < total && o.status !== 'deposited') todo.push('collect_payment');
  if (o.status !== 'cancelled' && withdrawable > 0) todo.push('withdraw_fund');
  if (o.status === 'ordered' && shipmentCount === 0) todo.push('create_shipment');
  // Giá vốn của đơn = tổng các khoản chi (gồm ship) GẮN với đơn (expenses.order_id). Đây chính là các dòng trong
  // Bảng chi nên không bao giờ bị tính hai lần. Doanh thu đơn hủy = 0 (khớp báo cáo lợi nhuận tháng).
  const revenue = o.status === 'cancelled' ? 0 : total;
  return {
    ...o,
    cost_amount: cost,
    has_cost: hasCost,
    revenue_amount: revenue,
    profit_amount: hasCost ? revenue - cost : null,
    margin_pct: hasCost && revenue > 0 ? Math.round(((revenue - cost) / revenue) * 1000) / 10 : null,
    received_amount: received,
    withdrawn_amount: withdrawn,
    amount_due: Math.max(0, total - received),
    is_fully_paid: received >= total,
    profit_pool: profitPool,
    realized_profit: realizedProfit,
    withdrawable_amount: withdrawable,
    fund_remaining: fundRemaining,
    pending_cod_profit: pendingCodProfit,
    deposit_ratio: Math.round((o.deposit_amount / total) * 1000) / 1000,
    todo,
  };
}

const ORDER_LIST_SQL = `
  SELECT o.*, c.full_name AS customer_name, c.ig_handle AS customer_ig, c.phone AS customer_phone,
         COALESCE(pay.received,0) AS _received, COALESCE(w.withdrawn,0) AS _withdrawn,
         (SELECT COUNT(*) FROM shipments s WHERE s.order_id = o.id) AS _shipments,
         (SELECT COALESCE(SUM(e.amount + e.ship_fee),0) FROM expenses e WHERE e.order_id = o.id) AS _cost,
         (SELECT COUNT(*) FROM expenses e WHERE e.order_id = o.id) AS _cost_n,
         (SELECT group_concat(description, ' + ') FROM order_items i WHERE i.order_id = o.id) AS items_text
  FROM orders o JOIN customers c ON c.id = o.customer_id
  LEFT JOIN (SELECT order_id, SUM(CASE kind WHEN 'refund' THEN -amount ELSE amount END) AS received
             FROM order_payments GROUP BY order_id) pay ON pay.order_id = o.id
  LEFT JOIN (SELECT order_id, SUM(amount) AS withdrawn FROM fund_withdrawals WHERE order_id IS NOT NULL GROUP BY order_id) w
         ON w.order_id = o.id`;

function strip(o) {
  const { _received, _withdrawn, _shipments, _cost, _cost_n, ...rest } = o;
  return decorate(rest, _received, _withdrawn, _shipments, _cost, _cost_n);
}

export function listOrders(db, { q, status, period, customer_id, limit = 50, offset = 0 } = {}) {
  const where = [];
  const args = [];
  if (status) { where.push('o.status = ?'); args.push(oneOf(status, ORDER_STATUSES, 'status')); }
  if (period) { where.push('o.period = ?'); args.push(periodStr(period)); }
  if (customer_id) { where.push('o.customer_id = ?'); args.push(Number(customer_id)); }
  if (q) {
    const like = `%${q}%`;
    where.push(`(o.code LIKE ? OR c.full_name LIKE ? OR c.ig_handle LIKE ? OR c.phone LIKE ? OR o.recipient_name LIKE ?
      OR EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id AND i.description LIKE ?)
      OR EXISTS (SELECT 1 FROM shipments s WHERE s.order_id = o.id AND s.tracking_no LIKE ?))`);
    args.push(like, like, like, like, like, like, like);
  }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.prepare(`SELECT COUNT(*) AS c FROM orders o JOIN customers c ON c.id = o.customer_id ${w}`).get(...args).c;
  const rows = db.prepare(`${ORDER_LIST_SQL} ${w} ORDER BY o.order_date DESC, o.id DESC LIMIT ? OFFSET ?`)
    .all(...args, limit, offset).map(strip);
  return { rows, total };
}

export function getOrder(db, id) {
  const base = db.prepare(`${ORDER_LIST_SQL} WHERE o.id = ?`).get(id);
  if (!base) throw notFound('đơn hàng');
  const order = strip(base);
  return {
    ...order,
    items: db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id').all(id),
    payments: db.prepare('SELECT * FROM order_payments WHERE order_id = ? ORDER BY paid_on, id').all(id),
    shipments: db.prepare('SELECT * FROM shipments WHERE order_id = ? ORDER BY id').all(id),
    withdrawals: db.prepare(`${WITHDRAWAL_DETAIL_SQL} WHERE w.order_id = ? ORDER BY w.withdrawn_on, w.id`).all(id),
    costs: db.prepare(`${EXPENSE_SQL} WHERE e.order_id = ? ORDER BY e.expense_date, e.id`).all(id),
  };
}

function readItems(items) {
  if (!Array.isArray(items) || items.length === 0) throw bad('Đơn cần ít nhất 1 sản phẩm (items)');
  return items.map((it, i) => ({
    description: str(it.description, `items[${i}].description`, { required: true, max: 300 }),
    quantity: it.quantity == null ? 1 : money(it.quantity, `items[${i}].quantity`, { min: 1 }),
    unit_price: money(it.unit_price, `items[${i}].unit_price`, { required: false }),
    product_id: it.product_id == null ? null : Number(it.product_id),
  }));
}
function insertItems(db, orderId, items) {
  const st = db.prepare('INSERT INTO order_items(order_id, product_id, description, quantity, unit_price) VALUES (?,?,?,?,?)');
  for (const it of items) st.run(orderId, n(it.product_id), it.description, it.quantity, n(it.unit_price));
}

function depositWarning(s, deposit, total, status) {
  const ratio = deposit / total;
  if (status === 'abandoned' || s.deposit_rule_mode === 'off') return null;
  if (ratio + 1e-9 >= s.min_deposit_ratio) return null;
  return `Cọc ${Math.round(ratio * 100)}% thấp hơn mức tối thiểu ${Math.round(s.min_deposit_ratio * 100)}%`;
}

// Khoản mục dùng cho giá vốn: nhóm 'purchase' (mặc định "Cọc hàng"); chưa có thì tạo
function purchaseCategory(db) {
  const c = db.prepare("SELECT * FROM expense_categories WHERE kind = 'purchase' ORDER BY id LIMIT 1").get();
  if (c) return c;
  const r = db.prepare("INSERT INTO expense_categories(name, kind) VALUES ('Cọc hàng', 'purchase')").run();
  return { id: Number(r.lastInsertRowid), name: 'Cọc hàng', kind: 'purchase' };
}

export function createOrder(db, user, body, opts = {}) {
  return tx(db, () => {
    const s = getSettings(db);
    const customer = resolveCustomer(db, body);
    const order_date = body.order_date ? isoDate(body.order_date, 'order_date') : today();
    const period = body.period ? periodStr(body.period) : periodOf(order_date);
    const deposit = money(body.deposit_amount, 'deposit_amount');
    const balance = money(body.balance_amount ?? 0, 'balance_amount');
    if (deposit + balance <= 0) throw bad('Tổng giá trị đơn phải > 0');
    const status = opts.import ? oneOf(body.status ?? 'deposited', ORDER_STATUSES, 'status') : 'deposited';
    const items = readItems(body.items);

    const warnings = [];
    const w = depositWarning(s, deposit, deposit + balance, status);
    if (w) {
      if (s.deposit_rule_mode === 'block' && !opts.import) throw bad(w);
      warnings.push(w);
    }

    const prefix = `HM-${period.replace('-', '')}-`;
    const last = db.prepare('SELECT code FROM orders WHERE code LIKE ? ORDER BY code DESC LIMIT 1').get(prefix + '%');
    const code = prefix + String((last ? Number(last.code.slice(prefix.length)) : 0) + 1).padStart(3, '0');

    const r = db.prepare(`INSERT INTO orders(code, customer_id, order_date, period, deposit_amount, balance_amount, status,
        delivery_method, recipient_name, recipient_phone, shipping_address, warehouse_received_on, note, created_by)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      code, customer.id, order_date, period, deposit, balance, status,
      oneOf(body.delivery_method ?? 'carrier', ['carrier', 'grab', 'pickup'], 'delivery_method'),
      n(str(body.recipient_name, 'recipient_name', { max: 120 })), n(normPhone(body.recipient_phone ?? customer.phone)),
      n(str(body.shipping_address, 'shipping_address', { max: 400 })),
      body.warehouse_received_on ? isoDate(body.warehouse_received_on, 'warehouse_received_on') : null,
      n(str(body.note, 'note', { max: 500 })), n(user?.id));
    const id = Number(r.lastInsertRowid);
    insertItems(db, id, items);

    if (body.deposit_received !== false && deposit > 0) {
      db.prepare(`INSERT INTO order_payments(order_id, kind, method, amount, paid_on, created_by) VALUES (?,?,?,?,?,?)`)
        .run(id, 'deposit', 'bank_transfer', deposit, order_date, n(user?.id));
    }
    if (body.balance_received && balance > 0) {
      db.prepare(`INSERT INTO order_payments(order_id, kind, method, amount, paid_on, note, created_by) VALUES (?,?,?,?,?,?,?)`)
        .run(id, 'balance', 'cod', balance, body.balance_paid_on ? isoDate(body.balance_paid_on) : order_date,
          n(body.balance_paid_on ? null : 'Ngày nhận COD không có trong bảng gốc'), n(user?.id));
    }
    // Giá vốn (tiền shop bỏ ra mua hàng): ghi thành khoản chi "Cọc hàng" gắn với đơn này
    const cost = body.cost_amount == null || body.cost_amount === '' ? 0 : money(body.cost_amount, 'cost_amount');
    if (cost > 0) {
      const cat = purchaseCategory(db);
      db.prepare(`INSERT INTO expenses(expense_date, period, category_id, description, amount, order_id, created_by) VALUES (?,?,?,?,?,?,?)`)
        .run(order_date, period, cat.id, `Giá vốn đơn ${code}`, cost, id, n(user?.id));
      if (cost > deposit + balance) warnings.push(`Giá vốn ${cost.toLocaleString('vi-VN')} lớn hơn tổng đơn — đơn này đang lỗ`);
    }
    audit(db, user, 'order', id, 'create', { code, total: deposit + balance, deposit, cost });
    return { order: getOrder(db, id), warnings };
  });
}

export function updateOrder(db, user, id, body) {
  return tx(db, () => {
    const cur = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
    if (!cur) throw notFound('đơn hàng');
    if (['cancelled'].includes(cur.status)) throw conflict('Đơn đã hủy, không sửa được');
    const s = getSettings(db);
    const deposit = 'deposit_amount' in body ? money(body.deposit_amount, 'deposit_amount') : cur.deposit_amount;
    const balance = 'balance_amount' in body ? money(body.balance_amount, 'balance_amount') : cur.balance_amount;
    const withdrawn = db.prepare('SELECT COALESCE(SUM(amount),0) AS w FROM fund_withdrawals WHERE order_id = ?').get(id).w;
    if (deposit + balance <= 0) throw bad('Tổng giá trị đơn phải > 0');
    if (deposit + balance < withdrawn) throw conflict('Tổng đơn nhỏ hơn số tiền đã rút khỏi quỹ', { withdrawn });
    const order_date = 'order_date' in body ? isoDate(body.order_date, 'order_date') : cur.order_date;
    const period = 'period' in body ? periodStr(body.period) : ('order_date' in body ? periodOf(order_date) : cur.period);
    const customerId = 'customer_id' in body || 'customer' in body ? resolveCustomer(db, body).id : cur.customer_id;
    db.prepare(`UPDATE orders SET customer_id=?, order_date=?, period=?, deposit_amount=?, balance_amount=?,
        delivery_method=?, recipient_name=?, recipient_phone=?, shipping_address=?, warehouse_received_on=?, note=?,
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).run(
      customerId, order_date, period, deposit, balance,
      'delivery_method' in body ? oneOf(body.delivery_method, ['carrier', 'grab', 'pickup'], 'delivery_method') : cur.delivery_method,
      'recipient_name' in body ? n(str(body.recipient_name, 'recipient_name', { max: 120 })) : cur.recipient_name,
      'recipient_phone' in body ? n(normPhone(body.recipient_phone)) : cur.recipient_phone,
      'shipping_address' in body ? n(str(body.shipping_address, 'shipping_address', { max: 400 })) : cur.shipping_address,
      'warehouse_received_on' in body ? (body.warehouse_received_on ? isoDate(body.warehouse_received_on) : null) : cur.warehouse_received_on,
      'note' in body ? n(str(body.note, 'note', { max: 500 })) : cur.note, id);
    if ('items' in body) {
      db.prepare('DELETE FROM order_items WHERE order_id = ?').run(id);
      insertItems(db, id, readItems(body.items));
    }
    const warnings = [];
    const w = depositWarning(s, deposit, deposit + balance, cur.status);
    if (w) warnings.push(w);
    const after = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
    audit(db, user, 'order', id, 'update', {
      code: cur.code,
      changes: diffFields(cur, after, ['customer_id', 'order_date', 'period', 'deposit_amount', 'balance_amount', 'delivery_method', 'recipient_name', 'recipient_phone', 'shipping_address', 'warehouse_received_on', 'note']),
      ...('items' in body ? { items_replaced: true } : {}),
    });
    return { order: getOrder(db, id), warnings };
  });
}

export function changeStatus(db, user, id, status, note) {
  return tx(db, () => {
    oneOf(status, ORDER_STATUSES, 'status');
    const o = getOrder(db, id);
    if (!TRANSITIONS[o.status].includes(status))
      throw new HttpError(409, 'invalid_transition', `Không thể chuyển từ "${o.status}" sang "${status}"`,
        { allowed: TRANSITIONS[o.status] });
    const warnings = [];
    if (status === 'delivered' && !o.is_fully_paid)
      throw bad(`Đơn chưa thu đủ tiền (còn ${o.amount_due}đ). Ghi nhận thanh toán trước khi chuyển "đã giao".`);
    if (status === 'cancelled' && o.received_amount > 0)
      warnings.push(`Đã nhận ${o.received_amount}đ từ khách — nhớ ghi nhận hoàn tiền (refund) nếu có trả lại.`);
    if (status === 'cancelled' && o.withdrawn_amount > 0)
      warnings.push(`Đã rút ${o.withdrawn_amount}đ khỏi quỹ cho đơn này — cần xử lý lại quỹ.`);
    db.prepare(`UPDATE orders SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).run(status, id);
    audit(db, user, 'order', id, 'status', { code: o.code, from: o.status, to: status, note: note ?? null });
    return { order: getOrder(db, id), warnings };
  });
}

export function addPayment(db, user, orderId, b) {
  return tx(db, () => {
    const o = getOrder(db, orderId);
    if (o.status === 'cancelled') throw conflict('Đơn đã hủy');
    const kind = oneOf(b.kind, ['deposit', 'balance', 'refund'], 'kind');
    const amount = money(b.amount, 'amount', { min: 1 });
    if (kind === 'refund' && amount > o.received_amount) throw bad('Hoàn tiền vượt quá số đã nhận');
    if (kind !== 'refund' && o.received_amount + amount > o.total_amount) throw bad('Tổng thu vượt quá giá trị đơn', { amount_due: o.amount_due });
    db.prepare('INSERT INTO order_payments(order_id, kind, method, amount, paid_on, note, created_by) VALUES (?,?,?,?,?,?,?)').run(
      orderId, kind, oneOf(b.method ?? (kind === 'balance' ? 'cod' : 'bank_transfer'), ['bank_transfer', 'cod', 'grab', 'cash', 'other'], 'method'),
      amount, b.paid_on ? isoDate(b.paid_on, 'paid_on') : today(), n(str(b.note, 'note')), n(user?.id));
    audit(db, user, 'order', orderId, 'payment', { code: orderCode(db, orderId), kind, amount, method: b.method ?? null });
    return getOrder(db, orderId);
  });
}

export function addShipment(db, user, orderId, b) {
  return tx(db, () => {
    const o = getOrder(db, orderId);
    if (['cancelled', 'abandoned'].includes(o.status)) throw conflict('Đơn đã hủy/bỏ cọc');
    const leg = oneOf(b.leg ?? 'vn_last_mile', ['cn_domestic', 'international', 'vn_last_mile'], 'leg');
    try {
      db.prepare('INSERT INTO shipments(order_id, leg, carrier, tracking_no, shipped_on, note) VALUES (?,?,?,?,?,?)').run(
        orderId, leg, n(str(b.carrier, 'carrier', { max: 60 })), str(b.tracking_no, 'tracking_no', { required: true, max: 80 }),
        b.shipped_on ? isoDate(b.shipped_on, 'shipped_on') : null, n(str(b.note, 'note')));
    } catch (e) {
      if (/UNIQUE/.test(e.message)) throw conflict('Mã vận đơn này đã có trong đơn');
      throw e;
    }
    if (leg === 'vn_last_mile' && o.status === 'ordered') {
      db.prepare(`UPDATE orders SET status = 'shipping', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).run(orderId);
    }
    audit(db, user, 'order', orderId, 'shipment', { code: orderCode(db, orderId), tracking_no: b.tracking_no });
    return getOrder(db, orderId);
  });
}

// Chỉ xóa được đơn tạo nhầm (chưa có thanh toán, chưa rút quỹ). Còn lại → hủy (cancelled).
export function deleteOrder(db, user, id) {
  return tx(db, () => {
    const o = getOrder(db, id);
    if (o.payments.length || o.withdrawals.length) throw conflict('Đơn đã phát sinh thanh toán/rút quỹ — hãy chuyển sang "hủy" thay vì xóa');
    if (o.costs.length) throw conflict('Đơn đang có chi phí/giá vốn gắn kèm — hãy xóa các khoản chi đó (tab Bảng chi) trước');
    db.prepare('DELETE FROM orders WHERE id = ?').run(id);
    audit(db, user, 'order', id, 'delete', { code: o.code, customer: o.customer_name, order_date: o.order_date, total: o.total_amount, deposit: o.deposit_amount, balance: o.balance_amount, items: o.items.map((i) => i.description), note: o.note });
    return { deleted: id };
  });
}

// ====================== Quỹ ======================
const fmtVnd = (v) => `${Math.round(Number(v ?? 0)).toLocaleString('vi-VN').replace(/,/g, '.')}vnd`;

const WITHDRAWAL_DETAIL_SQL = `
  SELECT w.*,
         o.code AS order_code,
         c.full_name AS customer_name,
         o.total_amount AS order_total,
         COALESCE((SELECT SUM(e.amount + e.ship_fee) FROM expenses e WHERE e.order_id = w.order_id), 0) AS order_cost,
         COALESCE(NULLIF(u.full_name, ''), u.username, 'Chủ shop') AS actor_name,
         CASE WHEN w.order_id IS NOT NULL THEN
           (SELECT COUNT(*) FROM fund_withdrawals w2
            WHERE w2.order_id = w.order_id
              AND (w2.withdrawn_on < w.withdrawn_on OR (w2.withdrawn_on = w.withdrawn_on AND w2.id <= w.id)))
         ELSE NULL END AS installment_no
  FROM fund_withdrawals w
  LEFT JOIN orders o ON o.id = w.order_id
  LEFT JOIN customers c ON c.id = o.customer_id
  LEFT JOIN users u ON u.id = w.created_by`;

export function fundSummary(db) {
  const s = getSettings(db);
  const agg = db.prepare(`
    SELECT COALESCE(SUM(o.total_amount), 0) AS gross,
           COALESCE(SUM(COALESCE(ec.cost, 0)), 0) AS cost,
           COALESCE(SUM(MAX(0, o.total_amount - COALESCE(ec.cost, 0))), 0) AS booked
    FROM orders o
    LEFT JOIN (SELECT order_id, SUM(amount + ship_fee) AS cost FROM expenses WHERE order_id IS NOT NULL GROUP BY order_id) ec
           ON ec.order_id = o.id
    WHERE o.status <> 'cancelled'`).get();
  const withdrawn = db.prepare('SELECT COALESCE(SUM(amount),0) AS v FROM fund_withdrawals').get().v;
  const unassigned = db.prepare('SELECT COALESCE(SUM(amount),0) AS v FROM fund_withdrawals WHERE order_id IS NULL').get().v;
  const by_period = db.prepare(`
    SELECT o.period,
           COALESCE(SUM(MAX(0, o.total_amount - COALESCE(ec.cost, 0))), 0) AS booked,
           COALESCE(SUM(COALESCE(wd.withdrawn, 0)), 0) AS withdrawn,
           COALESCE(SUM(MAX(0, o.total_amount - COALESCE(ec.cost, 0)) - COALESCE(wd.withdrawn, 0)), 0) AS remaining
    FROM orders o
    LEFT JOIN (SELECT order_id, SUM(amount + ship_fee) AS cost FROM expenses WHERE order_id IS NOT NULL GROUP BY order_id) ec
           ON ec.order_id = o.id
    LEFT JOIN (SELECT order_id, SUM(amount) AS withdrawn FROM fund_withdrawals WHERE order_id IS NOT NULL GROUP BY order_id) wd
           ON wd.order_id = o.id
    WHERE o.status <> 'cancelled'
    GROUP BY o.period
    ORDER BY o.period`).all();
  const todayDate = today();
  const todayItems = db.prepare(`${WITHDRAWAL_DETAIL_SQL} WHERE w.withdrawn_on = ? ORDER BY w.id DESC`).all(todayDate);
  const todayTotal = todayItems.reduce((sum, item) => sum + item.amount, 0);
  return {
    opening_balance: s.fund_opening_balance,
    booked: agg.booked,
    booked_gross: agg.gross,
    booked_cost: agg.cost,
    withdrawn,
    unassigned_withdrawn: unassigned,
    balance: s.fund_opening_balance + agg.booked - withdrawn,
    by_period,
    today_summary: {
      date: todayDate,
      count: todayItems.length,
      total: todayTotal,
      items: todayItems,
    },
  };
}
export function fundPending(db) {
  return db.prepare(`${ORDER_LIST_SQL} WHERE o.status <> 'cancelled' ORDER BY o.order_date, o.id`).all().map(strip)
    .filter((o) => o.withdrawable_amount > 0);
}
export function listWithdrawals(db, { period, order_id, limit = 100, offset = 0 } = {}) {
  const where = [];
  const args = [];
  if (period) { where.push('substr(w.withdrawn_on,1,7) = ?'); args.push(periodStr(period)); }
  if (order_id) { where.push('w.order_id = ?'); args.push(Number(order_id)); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  return db.prepare(`${WITHDRAWAL_DETAIL_SQL} ${w} ORDER BY w.withdrawn_on DESC, w.id DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
}
// Kiểm tra một lần rút quỹ (dùng cả khi rút ngay lẫn khi gửi đề nghị chờ chủ kia duyệt, và kiểm tra lại lúc duyệt)
export function checkWithdrawal(db, b) {
  const s = getSettings(db);
  const amount = money(b.amount, 'amount', { min: 1 });
  const on = b.withdrawn_on ? isoDate(b.withdrawn_on, 'withdrawn_on') : today();
  let orderId = null;
  if (b.order_id != null) {
    const o = getOrder(db, Number(b.order_id));
    orderId = o.id;
    if (o.status === 'cancelled') throw conflict('Đơn đã hủy');
    if (amount > o.fund_remaining) {
      throw bad(o.has_cost
        ? `Rút vượt phần lợi nhuận còn lại của đơn (${fmtVnd(o.fund_remaining)}) — quỹ chỉ cho rút tiền lời, không rút tiền vốn (${fmtVnd(o.cost_amount)})`
        : `Rút vượt phần còn lại trong quỹ của đơn (${fmtVnd(o.fund_remaining)})`);
    }
    if (s.enforce_received_before_withdraw && amount > o.withdrawable_amount) {
      throw bad(o.has_cost
        ? `Khách mới thanh toán ${fmtVnd(o.received_amount)} (trừ giá vốn ${fmtVnd(o.cost_amount)} → lời đã thu ${fmtVnd(o.realized_profit)}, đã rút ${fmtVnd(o.withdrawn_amount)}). Chỉ rút được tối đa ${fmtVnd(o.withdrawable_amount)} hôm nay${o.pending_cod_profit > 0 ? `; còn ${fmtVnd(o.pending_cod_profit)} chờ hàng về thu COD để rút đợt tiếp theo` : ''}`
        : `Khách mới thanh toán ${fmtVnd(o.received_amount)}, chỉ rút được tối đa ${fmtVnd(o.withdrawable_amount)}`, { withdrawable: o.withdrawable_amount });
    }
  }
  return { amount, on, orderId, kind: oneOf(b.kind ?? 'deposit', ['deposit', 'balance', 'other'], 'kind'), note: n(str(b.note, 'note')) };
}
export function createWithdrawal(db, user, b, meta = {}) {
  return tx(db, () => {
    const w = checkWithdrawal(db, b);
    const r = db.prepare('INSERT INTO fund_withdrawals(withdrawn_on, order_id, kind, amount, note, created_by) VALUES (?,?,?,?,?,?)').run(
      w.on, n(w.orderId), w.kind, w.amount, w.note, n(user?.id));
    const newId = Number(r.lastInsertRowid);
    const created = db.prepare(`${WITHDRAWAL_DETAIL_SQL} WHERE w.id = ?`).get(newId);
    const orderAfter = w.orderId != null ? getOrder(db, w.orderId) : null;
    const dayStats = db.prepare('SELECT COUNT(*) AS cnt, COALESCE(SUM(amount), 0) AS total FROM fund_withdrawals WHERE withdrawn_on = ?').get(w.on);
    audit(db, user, 'fund_withdrawal', newId, 'create', {
      amount: w.amount,
      kind: w.kind,
      order_id: w.orderId,
      order_code: created?.order_code ?? orderCode(db, w.orderId),
      customer_name: created?.customer_name ?? null,
      installment_no: created?.installment_no ?? null,
      order_total: orderAfter?.total_amount ?? null,
      order_cost: orderAfter?.has_cost ? orderAfter.cost_amount : null,
      order_profit: orderAfter?.has_cost ? orderAfter.profit_pool : null,
      order_withdrawn_after: orderAfter?.withdrawn_amount ?? null,
      order_profit_remaining: orderAfter?.fund_remaining ?? null,
      order_pending_cod_profit: orderAfter?.pending_cod_profit ?? null,
      day_total_withdrawn: dayStats.total,
      day_withdrawal_count: dayStats.cnt,
      on: w.on,
      note: w.note,
      ...meta,
    });
    return created;
  });
}
export function deleteWithdrawal(db, user, id) {
  const cur = db.prepare('SELECT * FROM fund_withdrawals WHERE id = ?').get(id);
  if (!cur) throw notFound('lần rút');
  db.prepare('DELETE FROM fund_withdrawals WHERE id = ?').run(id);
  // Lưu NGUYÊN NỘI DUNG đã xóa để người còn lại biết chính xác đã xóa cái gì
  audit(db, user, 'fund_withdrawal', id, 'delete', { amount: cur.amount, kind: cur.kind, order_id: cur.order_id, order_code: orderCode(db, cur.order_id), on: cur.withdrawn_on, note: cur.note, created_by: cur.created_by, created_at: cur.created_at });
  return { deleted: id };
}

// ====================== Chi phí ======================
export function listCategories(db) {
  return db.prepare('SELECT * FROM expense_categories ORDER BY id').all();
}
export function createCategory(db, user, b) {
  try {
    const r = db.prepare('INSERT INTO expense_categories(name, kind) VALUES (?,?)').run(
      str(b.name, 'name', { required: true, max: 80 }),
      oneOf(b.kind ?? 'other', ['purchase', 'marketing', 'shipping', 'packaging', 'tax', 'other'], 'kind'));
    audit(db, user, 'expense_category', r.lastInsertRowid, 'create');
    return db.prepare('SELECT * FROM expense_categories WHERE id = ?').get(Number(r.lastInsertRowid));
  } catch (e) {
    if (/UNIQUE/.test(e.message)) throw conflict('Khoản mục đã tồn tại');
    throw e;
  }
}
function resolveCategory(db, b) {
  if (b.category_id != null) {
    const c = db.prepare('SELECT * FROM expense_categories WHERE id = ?').get(Number(b.category_id));
    if (!c) throw notFound('khoản mục');
    return c;
  }
  const name = str(b.category, 'category', { required: true, max: 80 });
  const c = db.prepare('SELECT * FROM expense_categories WHERE name = ?').get(name);
  if (!c) throw bad(`Chưa có khoản mục "${name}". Tạo mới ở /api/expense-categories hoặc dùng: ${listCategories(db).map((x) => x.name).join(', ')}`);
  return c;
}
const EXPENSE_SQL = `SELECT e.*, c.name AS category FROM expenses e JOIN expense_categories c ON c.id = e.category_id`;

export function createExpense(db, user, b) {
  return tx(db, () => {
    const date = b.expense_date ? isoDate(b.expense_date, 'expense_date') : today();
    const period = b.period ? periodStr(b.period) : periodOf(date);
    const cat = resolveCategory(db, b);
    if (b.order_id != null && b.order_id !== '' && !db.prepare('SELECT 1 FROM orders WHERE id = ?').get(Number(b.order_id))) throw notFound('đơn hàng');
    const warnings = period !== periodOf(date) ? [`Ngày ${date} nằm ở kỳ ${period} (khác tháng của ngày)`] : [];
    const r = db.prepare(`INSERT INTO expenses(expense_date, period, category_id, description, quantity, amount, ship_fee, order_id, created_by)
        VALUES (?,?,?,?,?,?,?,?,?)`).run(
      date, period, cat.id, n(str(b.description, 'description', { max: 300 })),
      b.quantity == null ? 1 : money(b.quantity, 'quantity', { min: 1 }),
      money(b.amount, 'amount'), money(b.ship_fee ?? 0, 'ship_fee'), n(b.order_id == null || b.order_id === '' ? null : Number(b.order_id)), n(user?.id));
    audit(db, user, 'expense', r.lastInsertRowid, 'create', { amount: money(b.amount, 'amount'), ship_fee: 'ship_fee' in b ? money(b.ship_fee, 'ship_fee') : 0, category: cat.name, description: b.description ?? null, date, order_code: orderCode(db, b.order_id ?? null) });
    return { expense: db.prepare(`${EXPENSE_SQL} WHERE e.id = ?`).get(Number(r.lastInsertRowid)), warnings };
  });
}
export function updateExpense(db, user, id, b) {
  const cur = db.prepare('SELECT * FROM expenses WHERE id = ?').get(id);
  if (!cur) throw notFound('khoản chi');
  const date = 'expense_date' in b ? isoDate(b.expense_date) : cur.expense_date;
  const period = 'period' in b ? periodStr(b.period) : ('expense_date' in b ? periodOf(date) : cur.period);
  const catId = 'category_id' in b || 'category' in b ? resolveCategory(db, b).id : cur.category_id;
  db.prepare(`UPDATE expenses SET expense_date=?, period=?, category_id=?, description=?, quantity=?, amount=?, ship_fee=?,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).run(
    date, period, catId,
    'description' in b ? n(str(b.description, 'description', { max: 300 })) : cur.description,
    'quantity' in b ? money(b.quantity, 'quantity', { min: 1 }) : cur.quantity,
    'amount' in b ? money(b.amount, 'amount') : cur.amount,
    'ship_fee' in b ? money(b.ship_fee, 'ship_fee') : cur.ship_fee, id);
  const after = db.prepare('SELECT * FROM expenses WHERE id = ?').get(id);
  const catName = (cid) => db.prepare('SELECT name FROM expense_categories WHERE id = ?').get(cid)?.name ?? null;
  const changes = diffFields(cur, after, ['expense_date', 'period', 'description', 'quantity', 'amount', 'ship_fee']);
  if (cur.category_id !== after.category_id) changes.category = [catName(cur.category_id), catName(after.category_id)];
  audit(db, user, 'expense', id, 'update', { changes, order_code: orderCode(db, cur.order_id) });
  return db.prepare(`${EXPENSE_SQL} WHERE e.id = ?`).get(id);
}
export function deleteExpense(db, user, id) {
  const cur = db.prepare(`${EXPENSE_SQL} WHERE e.id = ?`).get(id);
  if (!cur) throw notFound('khoản chi');
  db.prepare('DELETE FROM expenses WHERE id = ?').run(id);
  audit(db, user, 'expense', id, 'delete', { date: cur.expense_date, period: cur.period, category: cur.category, description: cur.description, amount: cur.amount, ship_fee: cur.ship_fee, order_code: orderCode(db, cur.order_id) });
  return { deleted: id };
}
export function listExpenses(db, { period, category_id, q, limit = 100, offset = 0 } = {}) {
  const where = [];
  const args = [];
  if (period) { where.push('e.period = ?'); args.push(periodStr(period)); }
  if (category_id) { where.push('e.category_id = ?'); args.push(Number(category_id)); }
  if (q) { where.push('e.description LIKE ?'); args.push(`%${q}%`); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.prepare(`SELECT COUNT(*) AS c FROM expenses e ${w}`).get(...args).c;
  const sums = db.prepare(`SELECT COALESCE(SUM(amount),0) AS amount, COALESCE(SUM(ship_fee),0) AS ship_fee FROM expenses e ${w}`).get(...args);
  const rows = db.prepare(`${EXPENSE_SQL} ${w} ORDER BY e.expense_date DESC, e.id DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
  return { rows, total, sums: { ...sums, total: sums.amount + sums.ship_fee } };
}
export function expenseBreakdown(db, { period, year }) {
  const cond = period ? 'e.period = ?' : 'e.period BETWEEN ? AND ?';
  const args = period ? [periodStr(period)] : [`${year}-01`, `${year}-12`];
  return db.prepare(`SELECT c.id AS category_id, c.name AS category, c.kind, SUM(e.amount) AS amount, SUM(e.ship_fee) AS ship_fee,
      SUM(e.amount + e.ship_fee) AS total FROM expenses e JOIN expense_categories c ON c.id = e.category_id
      WHERE ${cond} GROUP BY c.id ORDER BY total DESC`).all(...args);
}

// ====================== Báo cáo ======================
export function splitProfit(db, profit) {
  const owners = db.prepare('SELECT id, name, share_bp FROM owners ORDER BY id').all();
  let rest = profit;
  const out = owners.map((o) => {
    const amount = Math.trunc((profit * o.share_bp) / 10000);
    rest -= amount;
    return { owner_id: o.id, name: o.name, share_bp: o.share_bp, amount };
  });
  if (out.length) out[0].amount += rest; // phần lẻ về chủ đầu tiên để tổng luôn khớp
  return out;
}

export function monthlyReport(db, year) {
  const y = Number(year);
  if (!Number.isInteger(y) || y < 2000 || y > 2100) throw bad('year không hợp lệ');
  const rows = db.prepare('SELECT * FROM v_monthly_pnl WHERE period BETWEEN ? AND ?').all(`${y}-01`, `${y}-12`);
  const map = new Map(rows.map((r) => [r.period, r]));
  const t = { revenue: 0, expense_total: 0, profit: 0, order_count: 0 };
  const months = [];
  for (let m = 1; m <= 12; m++) {
    const p = `${y}-${String(m).padStart(2, '0')}`;
    const r = map.get(p) ?? { period: p, revenue: 0, order_count: 0, expense_total: 0, profit: 0 };
    t.revenue += r.revenue; t.expense_total += r.expense_total; t.profit += r.profit; t.order_count += r.order_count;
    months.push({ ...r, split: splitProfit(db, r.profit) });
  }
  return { year: y, months, totals: { ...t, split: splitProfit(db, t.profit) } };
}

export function dashboard(db, year) {
  const rep = monthlyReport(db, year);
  const y = rep.year;
  const received = db.prepare(`SELECT COALESCE(SUM(received_amount),0) AS v FROM v_order_money
    WHERE period BETWEEN ? AND ? AND status <> 'cancelled'`).get(`${y}-01`, `${y}-12`).v;
  const s = getSettings(db);
  const top = db.prepare(`SELECT c.id, c.full_name, c.ig_handle, COUNT(*) AS order_count, SUM(o.total_amount) AS total
    FROM orders o JOIN customers c ON c.id = o.customer_id
    WHERE o.period BETWEEN ? AND ? AND o.status <> 'cancelled' GROUP BY c.id ORDER BY total DESC LIMIT 5`).all(`${y}-01`, `${y}-12`);
  const vip = listCustomers(db, { vip: true, limit: 1 }).total;
  const itemWhere = `o.period BETWEEN ? AND ? AND o.status <> 'cancelled'`;
  const top_products = db.prepare(`SELECT MIN(TRIM(i.description)) AS name, SUM(i.quantity) AS qty,
      SUM(COALESCE(i.unit_price,0) * i.quantity) AS revenue
    FROM order_items i JOIN orders o ON o.id = i.order_id WHERE ${itemWhere}
    GROUP BY LOWER(TRIM(i.description)) ORDER BY qty DESC, name LIMIT 5`).all(`${y}-01`, `${y}-12`);
  const units_sold = db.prepare(`SELECT COALESCE(SUM(i.quantity),0) AS v FROM order_items i JOIN orders o ON o.id = i.order_id
    WHERE ${itemWhere}`).get(`${y}-01`, `${y}-12`).v;
  return {
    year: y,
    kpi: { ...rep.totals, received, avg_order_value: rep.totals.order_count ? Math.round(rep.totals.revenue / rep.totals.order_count) : 0,
      margin_pct: rep.totals.revenue ? Math.round((rep.totals.profit / rep.totals.revenue) * 1000) / 10 : 0 },
    months: rep.months,
    fund: fundSummary(db),
    top_customers: top,
    top_products,
    units_sold,
    vip_count: vip,
    recent_orders: listOrders(db, { limit: 10 }).rows,
    vip_threshold: s.vip_threshold,
  };
}

// Ước tính thuế theo logic của bản demo (CẦN kế toán xác nhận).
// opts (tùy chọn): vat_rate / pit_rate (0..1) ghi đè thuế suất theo ngành; extra_deduction (VND) = chi phí được trừ thêm.
export function taxEstimate(db, year, regimeOverride, opts = {}) {
  const s = getSettings(db);
  const t = s.tax;
  const rep = monthlyReport(db, year);
  const revenue = rep.totals.revenue;
  const regime = regimeOverride ? oneOf(regimeOverride, ['household', 'company'], 'regime') : t.regime;
  const rate01 = (v, field, dflt) => {
    if (v === undefined || v === null || v === '') return dflt;
    const x = Number(v);
    if (!Number.isFinite(x) || x < 0 || x > 1) throw bad(`${field} phải trong [0,1]`);
    return x;
  };
  const extra = money(opts.extra_deduction ?? 0, 'extra_deduction');
  if (regime === 'company') {
    const taxable_income = Math.max(0, rep.totals.profit - extra);
    const band = t.company_rates.find((b) => b.upto === null || revenue <= b.upto);
    return {
      year: rep.year, regime, revenue, expense_total: rep.totals.expense_total, extra_deduction: extra,
      profit: Math.max(0, rep.totals.profit), taxable_income, rate: band.rate,
      tax_total: Math.round(taxable_income * band.rate), disclaimer: 'Ước tính — cần kế toán xác nhận',
    };
  }
  const vat_rate = rate01(opts.vat_rate, 'vat_rate', t.vat_rate);
  const pit_rate = rate01(opts.pit_rate, 'pit_rate', t.pit_rate);
  const taxable = revenue > t.household_exempt_threshold;
  const vat = taxable ? Math.round(revenue * vat_rate) : 0;
  const pit = taxable ? Math.round((revenue - t.household_exempt_threshold) * pit_rate) : 0;
  return {
    year: rep.year, regime, revenue, exempt_threshold: t.household_exempt_threshold, exempt: !taxable,
    vat_rate, pit_rate, vat, pit, tax_total: vat + pit, remaining_to_threshold: Math.max(0, t.household_exempt_threshold - revenue),
    disclaimer: 'Ước tính theo logic bản demo — cần kế toán xác nhận',
  };
}

// Chủ shop
export function listOwners(db) { return db.prepare('SELECT * FROM owners ORDER BY id').all(); }
export function validateOwners(db, list) {
  if (!Array.isArray(list) || !list.length) throw bad('Cần danh sách chủ shop');
  const sum = list.reduce((a, o) => a + Number(o.share_bp), 0);
  if (sum !== 10000) throw bad('Tổng share_bp phải bằng 10000 (100%)');
  const ids = new Set(listOwners(db).map((o) => o.id));
  for (const o of list) {
    if (!ids.has(Number(o.id))) throw bad(`Không có chủ shop số ${o.id}`);
    str(o.name, 'name', { required: true, max: 80 }); money(o.share_bp, 'share_bp');
  }
}
export function updateOwners(db, user, list, meta = {}) {
  validateOwners(db, list);
  return tx(db, () => {
    const before = listOwners(db);
    for (const o of list) {
      db.prepare('UPDATE owners SET name = ?, share_bp = ? WHERE id = ?')
        .run(str(o.name, 'name', { required: true, max: 80 }), money(o.share_bp, 'share_bp'), Number(o.id));
    }
    audit(db, user, 'owners', null, 'update', { from: before, to: listOwners(db), ...meta });
    return listOwners(db);
  });
}
