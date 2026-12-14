// Minh bạch giữa hai chủ shop (ngang quyền, cùng thấy như nhau):
//   • mô tả nhật ký bằng tiếng Việt, tìm/lọc nhật ký
//   • xác định việc nhạy cảm và soạn email báo cho chủ còn lại (kèm mã băm nhật ký làm "neo" chống sửa lén)
//   • đề nghị → chủ kia duyệt cho các thay đổi cần cả hai đồng ý (đổi cài đặt, tỷ lệ chia lợi nhuận, rút quỹ vượt ngưỡng)
import { audit, auditHead, tx } from './db.js';
import * as S from './services.js';
import { HttpError, bad, conflict, notFound } from './util.js';
import { applyEmailRecovery, maskEmail } from './accounts.js';

const money = (v) => `${Math.round(Number(v ?? 0)).toLocaleString('vi-VN').replace(/,/g, '.')}vnd`;
const parse = (d) => { if (d && typeof d === 'object') return d; try { return d ? JSON.parse(d) : {}; } catch { return {}; } };
const nowIso = () => new Date().toISOString();

/* ===================== Mô tả nhật ký ===================== */
const SETTING_LABEL = {
  min_deposit_ratio: 'Tỷ lệ cọc tối thiểu', deposit_rule_mode: 'Quy tắc cọc', enforce_received_before_withdraw: 'Chỉ rút khi khách đã trả',
  vip_threshold: 'Ngưỡng khách VIP', inactive_days: 'Số ngày coi là lâu không quay lại', fund_opening_balance: 'Quỹ đầu kỳ',
  withdrawal_approval_over: 'Ngưỡng rút quỹ cần chủ kia duyệt', tax: 'Cài đặt thuế',
};
function showSetting(key, v) {
  if (key === 'withdrawal_approval_over') return v === null || v === undefined ? 'Tắt (rút quỹ không cần duyệt)' : v === 0 ? 'Mọi lần rút đều cần duyệt' : `Rút trên ${money(v)} cần duyệt`;
  if (key === 'min_deposit_ratio') return `${Math.round(Number(v) * 100)}%`;
  if (['vip_threshold', 'fund_opening_balance'].includes(key)) return money(v);
  if (typeof v === 'boolean') return v ? 'Bật' : 'Tắt';
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}
const FIELD = {
  amount: 'số tiền', ship_fee: 'tiền ship', expense_date: 'ngày chi', period: 'kỳ kế toán', description: 'diễn giải', quantity: 'số lượng',
  category: 'khoản mục', deposit_amount: 'tiền cọc', balance_amount: 'tiền COD', order_date: 'ngày đặt', shipping_address: 'địa chỉ',
  recipient_name: 'người nhận', recipient_phone: 'SĐT người nhận', note: 'ghi chú', customer_id: 'khách hàng', delivery_method: 'hình thức giao',
  warehouse_received_on: 'ngày nhập kho',
};
const MONEY_FIELDS = new Set(['amount', 'ship_fee', 'deposit_amount', 'balance_amount']);
const showField = (f, v) => (v === null || v === undefined || v === '' ? '(trống)' : MONEY_FIELDS.has(f) ? money(v) : String(v));
const changeText = (changes) => Object.entries(changes ?? {}).map(([f, [a, b]]) => `${FIELD[f] ?? f}: ${showField(f, a)} → ${showField(f, b)}`).join('; ');
const WD_KIND = { deposit: 'rút lời đợt 1 (lúc cọc)', balance: 'rút lời đợt 2 (hàng về / COD)', other: 'rút quỹ khác' };
const fmtShortDate = (iso) => (iso && iso.length >= 10 ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso || '?');
const STATUS = { deposited: 'Đã cọc', ordered: 'Đã order hàng', shipping: 'Đang giao', delivered: 'Đã giao', abandoned: 'Bỏ cọc', cancelled: 'Đã hủy' };
const via = (d) => (d.approved_by ? ` — chủ ${d.approved_by.name} đã duyệt` : '');

// Câu mô tả (không gồm tên người làm): "rút quỹ 500.000đ cho đơn HM-…"
export function describe(e) {
  const d = parse(e.data); const k = `${e.entity}:${e.action}`;
  switch (k) {
    case 'fund_withdrawal:create': {
      const roundLabel = d.installment_no ? `lần #${d.installment_no}` : null;
      const custPart = d.customer_name ? ` — ${d.customer_name}` : '';
      const orderPart = d.order_code ? ` cho đơn ${d.order_code}${custPart}` : ' (không gắn đơn)';
      const remPart = d.order_profit_remaining != null
        ? (d.order_profit_remaining > 0
          ? `, còn ${money(d.order_profit_remaining)} lời trong quỹ${d.order_pending_cod_profit > 0 ? ` (chờ hàng về/COD ${money(d.order_pending_cod_profit)})` : ''}`
          : ', đã rút đủ phần lời của đơn')
        : '';
      const dayPart = d.day_total_withdrawn != null && d.on
        ? ` | Tổng rút ngày ${fmtShortDate(d.on)}: ${money(d.day_total_withdrawn)} (${d.day_withdrawal_count ?? 1} lần)`
        : '';
      return `${WD_KIND[d.kind] ?? 'rút quỹ'} ${money(d.amount)}${orderPart}${roundLabel ? ` [${roundLabel}${remPart}]` : ''}${d.note ? ` — ghi chú: ${d.note}` : ''}${via(d)}${dayPart}`;
    }
    case 'fund_withdrawal:delete': return `XÓA lần rút quỹ ${money(d.amount)} ngày ${d.on ?? '?'}${d.order_code ? ` (đơn ${d.order_code})` : ''}${d.note ? ` — ${d.note}` : ''}`;
    case 'expense:create': return `thêm khoản chi ${money((d.amount ?? 0) + (d.ship_fee ?? 0))}${d.category ? ` (${d.category})` : ''}${d.description ? ` — ${d.description}` : ''}${d.order_code ? ` · đơn ${d.order_code}` : ''}`;
    case 'expense:update': return `sửa khoản chi #${e.entity_id}${d.order_code ? ` (đơn ${d.order_code})` : ''}: ${changeText(d.changes) || 'không đổi trường nào'}`;
    case 'expense:delete': return `XÓA khoản chi ${money((d.amount ?? 0) + (d.ship_fee ?? 0))} (${d.category ?? '?'}) ngày ${d.date ?? '?'}${d.description ? ` — ${d.description}` : ''}${d.order_code ? ` · đơn ${d.order_code}` : ''}`;
    case 'expense_category:create': return 'thêm khoản mục chi';
    case 'order:create': return `tạo đơn ${d.code ?? '#' + e.entity_id} — tổng ${money(d.total)}${d.cost ? `, giá vốn ${money(d.cost)}` : ''}`;
    case 'order:update': return `sửa đơn ${d.code ?? '#' + e.entity_id}: ${changeText(d.changes) || (d.items_replaced ? 'thay danh sách sản phẩm' : 'không đổi trường nào')}${d.items_replaced && changeText(d.changes) ? '; thay danh sách sản phẩm' : ''}`;
    case 'order:status': return `đơn ${d.code ?? '#' + e.entity_id}: ${STATUS[d.from] ?? d.from} → ${STATUS[d.to] ?? d.to}${d.note ? ` (${d.note})` : ''}`;
    case 'order:payment': return `${d.kind === 'refund' ? 'HOÀN TIỀN cho khách' : 'ghi nhận thu'} ${money(d.amount)} — đơn ${d.code ?? '#' + e.entity_id}`;
    case 'order:shipment': return `thêm vận đơn ${d.tracking_no ?? ''} — đơn ${d.code ?? '#' + e.entity_id}`;
    case 'order:delete': return `XÓA đơn ${d.code ?? '#' + e.entity_id}${d.customer ? ` của ${d.customer}` : ''}${d.total ? ` — tổng ${money(d.total)}` : ''}`;
    case 'customer:create': return 'thêm khách hàng';
    case 'customer:update': return `sửa khách hàng #${e.entity_id}`;
    case 'customer:merge': return `gộp khách #${d.from} vào khách #${e.entity_id}`;
    case 'product:create': return 'thêm sản phẩm';
    case 'product:update': return `sửa sản phẩm #${e.entity_id}`;
    case 'product:delete': return `XÓA sản phẩm ${d.name ? `"${d.name}"` : '#' + e.entity_id}`;
    case 'settings:update': return `đổi cài đặt "${SETTING_LABEL[d.key] ?? d.key}": ${showSetting(d.key, d.from)} → ${showSetting(d.key, d.to ?? d.value)}${via(d)}`;
    case 'owners:update': {
      const f = new Map((d.from ?? []).map((o) => [o.id, o])); const t = Array.isArray(d.to) ? d.to : [];
      return `đổi tỷ lệ chia lợi nhuận: ${t.map((o) => `${o.name} ${f.get(o.id) ? f.get(o.id).share_bp / 100 + '%' : '?'} → ${o.share_bp / 100}%`).join('; ')}${via(d)}`;
    }
    case 'change_request:propose': return `đề nghị cần chủ kia duyệt: ${d.title}${Array.isArray(d.details) && d.details.length ? ` (${d.details.join('; ')})` : ''}`;
    case 'change_request:approve': return `DUYỆT đề nghị: ${d.title}${d.proposer ? ` (của ${d.proposer})` : ''}`;
    case 'change_request:reject': return `TỪ CHỐI đề nghị: ${d.title}${d.proposer ? ` (của ${d.proposer})` : ''}${d.note ? ` — lý do: ${d.note}` : ''}`;
    case 'change_request:cancel': return `rút lại đề nghị: ${d.title}`;
    case 'user:register': return `đăng ký tài khoản (chờ duyệt)${d.email ? ` ${d.email}` : ''}`;
    case 'user:approve': return `duyệt tài khoản ${d.email ?? d.username ?? '#' + e.entity_id}`;
    case 'user:reject': return `từ chối đăng ký ${d.email ?? d.username ?? '#' + e.entity_id}`;
    case 'user:disable': return `KHÓA tài khoản ${d.email ?? d.username ?? '#' + e.entity_id}`;
    case 'user:enable': return `mở khóa tài khoản ${d.email ?? d.username ?? '#' + e.entity_id}`;
    case 'user:password_change': return 'đổi mật khẩu của mình';
    case 'user:password_change_requested': return 'yêu cầu mã đổi mật khẩu';
    case 'user:password_reset': return 'đặt lại mật khẩu bằng mã gửi email';
    case 'user:reset_requested': return 'yêu cầu mã quên mật khẩu';
    case 'user:email_change_requested': return 'yêu cầu đổi email';
    case 'user:email_changed': return `đổi email đăng nhập ${d.from ? `${d.from} → ` : ''}${d.to ?? ''}${d.via === 'recovery' ? ' (khôi phục khi mất email cũ)' : ''}${via(d)}`;
    case 'user:profile': return 'cập nhật hồ sơ';
    case 'user:email_recovery_requested': return `yêu cầu KHÔI PHỤC email chủ shop (mất quyền vào email cũ) sang ${maskEmail(d.to)} — cần chủ còn lại duyệt`;
    case 'owners:handover': return `BÀN GIAO ghế chủ shop số ${d.seat}: ${d.from_name ?? '?'} → ${d.to_name ?? '?'} (tài khoản cũ: ${d.old_account === 'staff' ? 'giữ làm nhân viên' : 'đã khóa'})${via(d)}`;
    case 'system:import': return `nhập dữ liệu "${d.source}": ${d.orders} đơn, ${d.expenses} khoản chi, ${d.withdrawals} lần rút`;
    case 'system:offline': return `[trên máy chủ, ngoài giao diện web] ${d.summary ?? e.action}`;
    default: return `${e.entity} ${e.action}`;
  }
}

/* ===================== Việc nhạy cảm → báo cho chủ còn lại ===================== */
export function sensitivity(db, e) {
  if (e.quiet) return null;
  const d = parse(e.data); const k = `${e.entity}:${e.action}`;
  switch (k) {
    case 'fund_withdrawal:create': return 'Rút quỹ';
    case 'fund_withdrawal:delete': return 'Xóa lần rút quỹ';
    case 'expense:delete': return 'Xóa khoản chi';
    case 'expense:update': return Object.keys(d.changes ?? {}).length ? 'Sửa khoản chi' : null;
    case 'order:delete': return 'Xóa đơn';
    case 'order:update': return Object.keys(d.changes ?? {}).length || d.items_replaced ? 'Sửa đơn' : null;
    case 'order:status': return ['cancelled', 'abandoned'].includes(d.to) ? 'Hủy / bỏ cọc đơn' : null;
    case 'order:payment': return d.kind === 'refund' ? 'Hoàn tiền cho khách' : null;
    case 'settings:update': case 'owners:update': return 'Đổi cài đặt chung';
    case 'change_request:propose': case 'change_request:approve': case 'change_request:reject': case 'change_request:cancel': return 'Đề nghị cần hai chủ đồng ý';
    case 'user:approve': case 'user:reject': case 'user:disable': case 'user:enable': return 'Quản lý tài khoản';
    case 'user:password_change': case 'user:email_changed': case 'user:password_reset': {
      const role = db.prepare('SELECT role FROM users WHERE id = ?').get(e.entity_id)?.role;
      return role === 'owner' ? 'Thay đổi bảo mật tài khoản chủ shop' : null;
    }
    case 'owners:handover': return 'Bàn giao ghế chủ shop';
    case 'user:email_recovery_requested': return 'Yêu cầu khôi phục email chủ shop';
    case 'system:import': return 'Nhập dữ liệu';
    case 'system:offline': return 'Thao tác quản trị trên máy chủ';
    default: return null;
  }
}

const SELF_SECURITY = new Set(['password_change', 'email_changed', 'password_reset']);
export const activeOwnersWithEmail = (db) => db.prepare(`SELECT id, email, COALESCE(NULLIF(full_name, ''), username) AS name
  FROM users WHERE role = 'owner' AND active = 1 AND email IS NOT NULL ORDER BY id`).all();

// Mỗi chủ nhận MỘT email gộp các việc nhạy cảm của NGƯỜI KHÁC trong lần thao tác này (việc của chính mình thì không cần báo).
// Việc do nhân viên/hệ thống làm thì cả hai chủ cùng nhận. Hai chủ luôn nhận thông tin như nhau.
export function buildNotifications(db, events, when = new Date()) {
  const items = events.map((e) => ({ e, label: sensitivity(db, e) })).filter((x) => x.label);
  if (!items.length) return [];
  const at = when.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  const head = auditHead(db);
  const out = [];
  for (const o of activeOwnersWithEmail(db)) {
    // Không báo cho người làm; và thay đổi bảo mật của CHÍNH tài khoản này đã có email trực tiếp cho họ rồi → chỉ báo cho chủ còn lại
    const mine = items.filter((x) => x.e.user_id !== o.id && !(x.e.entity === 'user' && x.e.entity_id === o.id && SELF_SECURITY.has(x.e.action)));
    if (!mine.length) continue;
    const lines = mine.map((x) => `• ${x.e.actor_name}: ${describe(x.e)}\n   (nhật ký #${x.e.id}, mã ${x.e.hash.slice(0, 16)})`);
    // Nếu có thao tác rút quỹ, đính kèm bảng tổng hợp các lần rút trong ngày đó để các chủ shop nắm rõ ngay
    const wdDates = [...new Set(mine
      .filter((x) => x.e.entity === 'fund_withdrawal' && x.e.action === 'create')
      .map((x) => parse(x.e.data).on)
      .filter(Boolean))];
    let dailyBlock = '';
    if (wdDates.length) {
      const sections = wdDates.map((day) => {
        const dayRows = db.prepare(`
          SELECT w.amount, w.kind, w.note, w.created_at, o.code AS order_code, c.full_name AS customer_name,
                 COALESCE(NULLIF(u.full_name, ''), u.username, 'Chủ shop') AS actor_name
          FROM fund_withdrawals w
          LEFT JOIN orders o ON o.id = w.order_id
          LEFT JOIN customers c ON c.id = o.customer_id
          LEFT JOIN users u ON u.id = w.created_by
          WHERE w.withdrawn_on = ?
          ORDER BY w.id ASC`).all(day);
        if (!dayRows.length) return '';
        const sumDay = dayRows.reduce((s, r) => s + r.amount, 0);
        const detailLines = dayRows.map((r, idx) => {
          const timeStr = r.created_at ? new Date(r.created_at.includes('T') ? r.created_at : `${r.created_at.replace(' ', 'T')}Z`).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' }) : '';
          return `   ${idx + 1}. [${timeStr}] ${r.actor_name} — ${WD_KIND[r.kind] ?? 'rút quỹ'}: ${money(r.amount)}${r.order_code ? ` (${r.order_code}${r.customer_name ? ` · ${r.customer_name}` : ''})` : ' (không gắn đơn)'}${r.note ? ` — ${r.note}` : ''}`;
        });
        return `TỔNG HỢP RÚT QUỸ NGÀY ${fmtShortDate(day)} (${dayRows.length} lần · Tổng ${money(sumDay)}):\n${detailLines.join('\n')}`;
      }).filter(Boolean);
      if (sections.length) dailyBlock = `\n\n${sections.join('\n\n')}`;
    }
    const subject = mine.length === 1 ? `[HIMO] ${mine[0].e.actor_name}: ${mine[0].label}` : `[HIMO] ${mine.length} thay đổi quan trọng cần bạn biết`;
    out.push({
      to: o.email, subject,
      text: `Chào ${o.name},\n\nLúc ${at}, trên HIMO có thay đổi quan trọng do người khác thực hiện:\n\n${lines.join('\n')}${dailyBlock}\n\n`
        + `Hai chủ shop luôn nhận thông tin này như nhau. Xem chi tiết và đối chiếu ở tab "Quỹ rút cọc" hoặc "Minh bạch" trên HIMO.\n`
        + `Mã neo nhật ký (hãy giữ email này; nếu nhật ký bị sửa lén về sau, mã sẽ không còn khớp): #${head.id} · ${head.hash}\n\n`
        + `Nếu bạn KHÔNG biết hoặc KHÔNG đồng ý với việc trên, hãy trao đổi ngay với chủ còn lại.\n\nHIMO`,
    });
  }
  return out;
}

/* ===================== Nhật ký: xem & lọc ===================== */
const GROUPS = {
  quy: ['fund_withdrawal'], chiphi: ['expense', 'expense_category'], don: ['order'], khach: ['customer', 'product'],
  caidat: ['settings', 'owners', 'change_request'], taikhoan: ['user'], hethong: ['system'],
};
export function listAudit(db, { limit = 50, offset = 0, user_id, group, q, from, to } = {}) {
  const w = []; const args = [];
  if (user_id) { w.push('a.user_id = ?'); args.push(Number(user_id)); }
  if (group && GROUPS[group]) { w.push(`a.entity IN (${GROUPS[group].map(() => '?').join(',')})`); args.push(...GROUPS[group]); }
  if (q) { w.push('(a.actor_name LIKE ? OR a.data LIKE ? OR a.entity LIKE ? OR a.action LIKE ?)'); const like = `%${String(q).trim()}%`; args.push(like, like, like, like); }
  if (from) { w.push('a.at >= ?'); args.push(`${from}T00:00:00`); }
  if (to) { w.push('a.at <= ?'); args.push(`${to}T23:59:59.999`); }
  const where = w.length ? `WHERE ${w.join(' AND ')}` : '';
  const total = db.prepare(`SELECT COUNT(*) AS n FROM audit_log a ${where}`).get(...args).n;
  const rows = db.prepare(`SELECT a.* FROM audit_log a ${where} ORDER BY a.id DESC LIMIT ? OFFSET ?`).all(...args, Math.min(Number(limit) || 50, 500), Number(offset) || 0)
    .map((r) => ({
      id: r.id, at: r.at, user_id: r.user_id, actor: r.actor_name ?? 'Hệ thống / khách', entity: r.entity, entity_id: r.entity_id, action: r.action,
      text: describe(r), data: parse(r.data), hash: r.hash, prev_hash: r.prev_hash, sensitive: !!sensitivity(db, { ...r, quiet: false }),
    }));
  return { rows, total };
}

/* ===================== Đề nghị cần cả hai chủ đồng ý ===================== */
export const CHANGE_TTL_DAYS = 7;
const activeOwnerCount = (db, exceptId) => db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'owner' AND active = 1 AND id <> ?").get(exceptId).n;
// Chủ này có cần người kia duyệt không? Có khi còn ít nhất một chủ khác đang hoạt động (chủ duy nhất thì tự quyết).
export const requiresApproval = (db, user) => user?.role === 'owner' && activeOwnerCount(db, user.id) >= 1;

function describeChange(db, kind, payload) {
  if (kind === 'setting') {
    S.validateSetting(payload.key, payload.value);
    const before = S.getSettings(db)[payload.key];
    return { title: `Đổi cài đặt "${SETTING_LABEL[payload.key] ?? payload.key}"`, details: [`Hiện tại: ${showSetting(payload.key, before)}`, `Đề nghị: ${showSetting(payload.key, payload.value)}`] };
  }
  if (kind === 'owners') {
    S.validateOwners(db, payload.owners);
    const cur = new Map(S.listOwners(db).map((o) => [o.id, o]));
    return { title: 'Đổi tỷ lệ chia lợi nhuận', details: payload.owners.map((o) => `${o.name}: ${cur.get(Number(o.id)).share_bp / 100}% → ${Number(o.share_bp) / 100}%`) };
  }
  if (kind === 'withdrawal') {
    const w = S.checkWithdrawal(db, payload);
    const code = w.orderId ? db.prepare('SELECT code FROM orders WHERE id = ?').get(w.orderId).code : null;
    return { title: `Rút quỹ ${money(w.amount)}`, details: [`Số tiền: ${money(w.amount)} (${WD_KIND[w.kind]})`, code ? `Cho đơn: ${code}` : 'Không gắn đơn nào', `Ngày rút: ${w.on}`, ...(w.note ? [`Ghi chú: ${w.note}`] : [])] };
  }
  if (kind === 'owner_email') {
    const u = db.prepare('SELECT id, username, full_name, email, role FROM users WHERE id = ?').get(payload.user_id);
    if (!u || u.role !== 'owner') throw bad('Tài khoản không phải chủ shop');
    return { title: `Khôi phục email của chủ shop ${u.full_name || u.username}`, details: [`Email hiện tại: ${u.email ?? '(chưa có)'}`, `Email mới: ${payload.new_email}`, 'Người đề nghị báo MẤT QUYỀN vào email cũ, và đã nhập đúng mã 6 số gửi tới email mới (chứng minh sở hữu email mới).', 'Hãy gọi điện xác nhận trực tiếp với người đó trước khi duyệt.'] };
  }
  if (kind === 'owner_handover') {
    const h = checkHandover(db, payload);
    return { title: `Bàn giao ghế chủ shop số ${h.seat}`, details: [
      `Người rời ghế: ${h.fromNames.join(', ') || '(ghế đang trống)'}`, `Người nhận ghế: ${h.to.full_name || h.to.username} (${h.to.email})`,
      `Tài khoản cũ: ${payload.old_account === 'staff' ? 'giữ lại làm nhân viên' : 'bị khóa'}`, `Tên hiển thị khi chia lợi nhuận: ${h.fromName ?? '?'} → ${h.newName}`,
      `Tỷ lệ chia lợi nhuận của ghế giữ nguyên (${h.share_bp / 100}%); muốn đổi tỷ lệ phải có đề nghị riêng.`, 'Người nhận ghế sẽ thấy toàn bộ dữ liệu như một chủ shop.'] };
  }
  throw bad('Loại đề nghị không hợp lệ');
}

export function submitChange(db, user, kind, payload) {
  return tx(db, () => {
    const { title, details } = describeChange(db, kind, payload);
    const dup = kind !== 'withdrawal' && db.prepare("SELECT id, payload FROM change_requests WHERE kind = ? AND status = 'pending' AND expires_at > ?").all(kind, nowIso())
      .some((r) => kind === 'owners' || parse(r.payload).key === payload.key);
    if (dup) throw conflict('Đã có một đề nghị giống vậy đang chờ duyệt. Hãy xử lý hoặc rút lại đề nghị đó trước');
    const exp = new Date(Date.now() + CHANGE_TTL_DAYS * 86_400_000).toISOString();
    const r = db.prepare('INSERT INTO change_requests(kind, title, details, payload, proposed_by, expires_at) VALUES (?,?,?,?,?,?)')
      .run(kind, title, JSON.stringify(details), JSON.stringify(payload), user.id, exp);
    const id = Number(r.lastInsertRowid);
    audit(db, user, 'change_request', id, 'propose', { kind, title, details });
    return getChange(db, id);
  });
}

const changeRow = (db, r) => {
  const names = new Map(db.prepare("SELECT id, COALESCE(NULLIF(full_name, ''), username) AS name FROM users").all().map((u) => [u.id, u.name]));
  const expired = r.status === 'pending' && r.expires_at < nowIso();
  return {
    id: r.id, kind: r.kind, title: r.title, details: parse(r.details), status: expired ? 'expired' : r.status,
    proposed_by: r.proposed_by, proposer: names.get(r.proposed_by) ?? '?', decided_by: r.decided_by, decider: r.decided_by ? names.get(r.decided_by) ?? '?' : null,
    decided_at: r.decided_at, note: r.note, expires_at: r.expires_at, created_at: r.created_at,
  };
};
export function getChange(db, id) {
  const r = db.prepare('SELECT * FROM change_requests WHERE id = ?').get(id);
  if (!r) throw notFound('đề nghị');
  return changeRow(db, r);
}
export function listChanges(db, user) {
  const all = db.prepare('SELECT * FROM change_requests ORDER BY id DESC LIMIT 100').all().map((r) => changeRow(db, r));
  return {
    waiting_for_me: all.filter((c) => c.status === 'pending' && c.proposed_by !== user.id),
    mine_pending: all.filter((c) => c.status === 'pending' && c.proposed_by === user.id),
    recent: all.filter((c) => c.status !== 'pending').slice(0, 20),
  };
}

// ---- Bàn giao ghế chủ shop: thay người giữ ghế (chủ số 1 hoặc 2) bằng một tài khoản nhân viên đã có sẵn ----
export function checkHandover(db, p) {
  const seat = Number(p.seat);
  const o = S.listOwners(db).find((x) => x.id === seat);
  if (!o) throw bad('Không có ghế chủ shop này');
  const to = db.prepare('SELECT id, username, full_name, email, role, active, pending, owner_id FROM users WHERE id = ?').get(Number(p.to_user_id));
  if (!to) throw notFound('tài khoản nhận ghế');
  if (to.role !== 'staff' || !to.active || to.pending) throw bad('Người nhận ghế phải là một tài khoản nhân viên đang hoạt động (đã được duyệt)');
  if (!to.email) throw bad('Người nhận ghế cần có email (để nhận mã và thông báo)');
  if (!['staff', 'disable'].includes(p.old_account)) throw bad('old_account phải là "staff" (giữ làm nhân viên) hoặc "disable" (khóa)');
  const holders = db.prepare("SELECT id, username, full_name FROM users WHERE role = 'owner' AND owner_id = ? AND active = 1").all(seat);
  const newName = String(p.new_name ?? '').trim().slice(0, 80) || to.full_name || to.username;
  return { seat, to, share_bp: o.share_bp, fromName: o.name, newName, holders, fromNames: holders.map((h) => h.full_name || h.username) };
}
function applyHandover(db, proposer, p, meta) {
  const h = checkHandover(db, p);
  for (const old of h.holders) {
    db.prepare("UPDATE users SET role = 'staff', owner_id = NULL, active = ? WHERE id = ?").run(p.old_account === 'staff' ? 1 : 0, old.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(old.id); // đăng xuất để quyền mới có hiệu lực ngay
  }
  db.prepare("UPDATE users SET role = 'owner', owner_id = ? WHERE id = ?").run(h.seat, h.to.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(h.to.id);
  db.prepare('UPDATE owners SET name = ? WHERE id = ?').run(h.newName, h.seat);
  audit(db, proposer, 'owners', h.seat, 'handover', { seat: h.seat, from_name: h.fromName, to_name: h.newName, from_accounts: h.fromNames, to_user: h.to.full_name || h.to.username, to_email: h.to.email, old_account: p.old_account, ...meta });
}

function applyChange(db, proposer, kind, payload, meta) {
  if (kind === 'owner_email') return applyEmailRecovery(db, proposer, payload, meta);
  if (kind === 'owner_handover') return applyHandover(db, proposer, payload, meta);
  if (kind === 'setting') return S.setSetting(db, proposer, payload.key, payload.value, meta);
  if (kind === 'owners') return S.updateOwners(db, proposer, payload.owners, meta);
  if (kind === 'withdrawal') return S.createWithdrawal(db, proposer, payload, meta);
  throw bad('Loại đề nghị không hợp lệ');
}

// decision: 'approve' | 'reject' | 'cancel'. Không ai tự duyệt đề nghị của chính mình.
export function decideChange(db, user, id, decision, note) {
  return tx(db, () => {
    const r = db.prepare('SELECT * FROM change_requests WHERE id = ?').get(id);
    if (!r) throw notFound('đề nghị');
    const c = changeRow(db, r);
    if (c.status !== 'pending') throw conflict(c.status === 'expired' ? 'Đề nghị đã quá hạn (7 ngày), hãy gửi lại' : 'Đề nghị này không còn chờ duyệt');
    const proposer = db.prepare("SELECT id, username, full_name, role FROM users WHERE id = ?").get(r.proposed_by);
    const base = { title: r.title, kind: r.kind, proposer: c.proposer };
    const finish = (status, extra = {}) => db.prepare('UPDATE change_requests SET status = ?, decided_by = ?, decided_at = ?, note = ? WHERE id = ?')
      .run(status, user.id, nowIso(), extra.note ?? null, id);
    if (decision === 'cancel') {
      if (r.proposed_by !== user.id) throw new HttpError(403, 'forbidden', 'Chỉ người đã gửi đề nghị mới rút lại được');
      finish('cancelled');
      audit(db, user, 'change_request', id, 'cancel', base);
    } else {
      if (r.proposed_by === user.id) throw new HttpError(403, 'forbidden', 'Bạn không thể tự duyệt đề nghị của chính mình: cần chủ shop còn lại duyệt');
      if (decision === 'reject') {
        finish('rejected', { note: note ? String(note).slice(0, 300) : null });
        audit(db, user, 'change_request', id, 'reject', { ...base, note: note ? String(note).slice(0, 300) : null });
      } else if (decision === 'approve') {
        const approver = { id: user.id, name: user.full_name || user.username };
        // Việc thật được áp dụng dưới danh nghĩa người đề nghị, ghi rõ "chủ X đã duyệt"; kiểm tra lại mọi ràng buộc ở thời điểm duyệt
        applyChange(db, proposer, r.kind, parse(r.payload), { approved_by: approver });
        finish('approved');
        audit(db, user, 'change_request', id, 'approve', base);
      } else throw bad('decision phải là approve / reject / cancel');
    }
    return getChange(db, id);
  });
}

/* ===================== Thao tác ngoài giao diện (dòng lệnh trên máy chủ) ===================== */
// Ghi vào nhật ký chung để không có thao tác nào "vô hình"; trả về danh sách email của các chủ để báo (script tự gửi).
export function logOfflineAction(db, osUser, summary, extra = {}) {
  audit(db, { actor_name: `Quản trị máy chủ (${osUser})` }, 'system', null, 'offline', { summary, ...extra });
  return activeOwnersWithEmail(db);
}

// Chủ DUY NHẤT (không còn ai để duyệt) bàn giao ghế: áp dụng ngay nhưng vẫn ghi nhật ký
export function handoverNow(db, user, payload) {
  return tx(db, () => { checkHandover(db, payload); applyHandover(db, user, payload, {}); return { applied: true }; });
}
