// Nhập 1 "tờ tháng" của bảng thu chi. Định dạng JSON: xem data/2026-08.json
import { tx, audit } from './db.js';
import { bad, conflict, periodStr, periodOf, isoDate } from './util.js';
import { createOrder, addShipment, createExpense, createWithdrawal } from './services.js';

export function importMonth(db, user, doc, source) {
  const period = periodStr(doc.period);
  const src = source ?? `period:${period}`;
  if (db.prepare('SELECT 1 FROM import_batches WHERE source = ?').get(src))
    throw conflict(`Nguồn "${src}" đã được nhập trước đó`);

  return tx(db, () => {
    db.__quiet = true; // các dòng nhật ký của từng đơn/khoản chi vẫn được ghi, chỉ không gửi từng email một
    try {
    const byN = new Map();
    const report = { period, orders: 0, expenses: 0, withdrawals: 0, warnings: [] };

    for (const o of doc.orders ?? []) {
      const { order, warnings } = createOrder(db, user, {
        customer: o.customer,
        order_date: o.date,
        period,
        deposit_amount: o.deposit,
        balance_amount: o.balance ?? 0,
        ...(o.cost_amount != null || o.cost != null ? { cost_amount: o.cost_amount ?? o.cost } : {}),
        items: o.items,
        recipient_name: o.recipient_name,
        recipient_phone: o.recipient_phone ?? o.customer?.phone,
        shipping_address: o.address,
        delivery_method: o.delivery_method,
        warehouse_received_on: o.warehouse_received_on,
        note: o.note,
        status: o.status ?? 'delivered',
        deposit_received: o.deposit_received !== false,
        balance_received: o.received_in_full !== false,
        balance_paid_on: o.balance_paid_on,
      }, { import: true });
      byN.set(o.n, order.id);
      report.orders++;
      for (const w of warnings) report.warnings.push(`Đơn #${o.n}: ${w}`);
      if (periodOf(isoDate(o.date)) !== period) report.warnings.push(`Đơn #${o.n}: ngày ${o.date} lệch kỳ ${period}`);
      for (const t of o.tracking ?? []) addShipment(db, user, order.id, t);
    }

    for (const e of doc.expenses ?? []) {
      const { warnings } = createExpense(db, user, {
        expense_date: e.date, period: e.period ?? period, category: e.category,
        description: e.description, quantity: e.quantity, amount: e.amount, ship_fee: e.ship_fee ?? 0,
      });
      report.expenses++;
      for (const w of warnings) report.warnings.push(`Chi ${e.date}: ${w}`);
    }

    for (const w of doc.withdrawals ?? []) {
      if (w.order != null && !byN.has(w.order)) throw bad(`Rút quỹ ${w.date}: không có đơn #${w.order} trong file`);
      createWithdrawal(db, user, {
        withdrawn_on: w.date, amount: w.amount, kind: w.kind ?? 'deposit',
        order_id: w.order == null ? null : byN.get(w.order), note: w.note,
      });
      report.withdrawals++;
    }

    db.prepare('INSERT INTO import_batches(source, period, counts) VALUES (?,?,?)')
      .run(src, period, JSON.stringify({ orders: report.orders, expenses: report.expenses, withdrawals: report.withdrawals }));
    db.__quiet = false;
    audit(db, user, 'system', null, 'import', { source: src, period, orders: report.orders, expenses: report.expenses, withdrawals: report.withdrawals });
    return report;
    } finally { db.__quiet = false; }
  });
}
