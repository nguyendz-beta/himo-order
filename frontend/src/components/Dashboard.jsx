import React, { useMemo, useState } from 'react';
import { addDays, fmtDate, fmtTime, isPurchase, monthsElapsedInYear, money, STATUS, todayISO, WD_KIND, yearOf } from '../utils.js';

const COLORS = ['var(--himo-primary)', 'var(--himo-secondary)', 'var(--himo-warning)', 'var(--himo-success)'];

export function Chart({ items, signed = false, height = 130 }) {
  if (!items.length) return <div className="empty-note">Chưa có dữ liệu</div>;
  const max = Math.max(...items.map((item) => Math.abs(item.value)), 1);
  return (
    <div className="barchart">
      {items.map((item, idx) => {
        const barHeight = item.value === 0 ? 3 : Math.max(6, (Math.abs(item.value) / max) * height);
        const negative = signed && item.value < 0;
        const abs = Math.abs(item.value);
        const fmtVal = item.value === 0 ? '—' : abs >= 1e6 ? `${(item.value / 1e6).toFixed(1)}M` : `${Math.round(item.value / 1e3)}k`;
        return (
          <div className="bcol" key={`${item.label}-${idx}`}>
            <div style={{ fontSize: 10, color: 'var(--himo-text-muted)' }}>{fmtVal}</div>
            <div className="bar" style={{ height: barHeight, ...(negative ? { background: 'var(--himo-danger)' } : {}), opacity: item.dim || item.value === 0 ? 0.35 : 1 }} />
            <div className="lbl">{item.label}</div>
          </div>
        );
      })}
    </div>
  );
}

function VipBadge({ visible, threshold }) {
  return visible ? <span className="vip-badge" title={`Khách VIP — tổng đơn từ ${money(threshold)} trở lên`}><i className="fas fa-crown" />VIP</span> : null;
}

function DashboardCard({ title, subtitle, children }) {
  return <div className="panel"><h3>{title}</h3><div className="panel-sub">{subtitle}</div>{children}</div>;
}

function splitProfit(profit, owners) {
  if (!owners?.length) return [];
  const totalBp = owners.reduce((sum, o) => sum + (Number(o.share_bp) || 0), 0) || 10000;
  let assigned = 0;
  const parts = owners.map((o, idx) => {
    const amt = idx === 0 ? 0 : Math.round((profit * (Number(o.share_bp) || 0)) / totalBp);
    assigned += amt;
    return { name: o.name, share_bp: o.share_bp, amount: amt };
  });
  parts[0].amount = profit - assigned;
  return parts;
}

function prevMonthStr(ym) {
  const [y, m] = ym.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

function topProductsFromOrders(liveOrders) {
  const map = new Map();
  let units = 0;
  liveOrders.forEach((o) => {
    const raw = (o.items_text || '').trim();
    if (!raw) return;
    const parts = raw.split(/\s*[,;+]\s*/).filter(Boolean);
    const shareRev = parts.length ? Math.round((o.total_amount || 0) / parts.length) : 0;
    parts.forEach((part) => {
      const m = /^(.*?)(?:\s*[×xX]\s*(\d+))?$/.exec(part.trim());
      const name = (m?.[1] || part).trim();
      const qty = Math.max(1, Number(m?.[2]) || 1);
      units += qty;
      const key = name.toLowerCase();
      const cur = map.get(key) || { name, qty: 0, revenue: 0 };
      cur.qty += qty;
      cur.revenue += shareRev;
      map.set(key, cur);
    });
  });
  return { list: [...map.values()].sort((a, b) => b.qty - a.qty || b.revenue - a.revenue).slice(0, 6), units };
}

export default function Dashboard({ data, orders, expenses, categories, customers, pending, monthly, selectedYear, setSelectedYear, years, settings }) {
  const today = todayISO();
  const [scope, setScope] = useState('year'); // 'day' | 'month' | 'year'
  const [selectedDate, setSelectedDate] = useState(today);
  const [selectedMonth, setSelectedMonth] = useState(() => today.slice(5, 7));

  const dashboard = data?.[selectedYear];
  const threshold = settings?.settings?.vip_threshold ?? 10_000_000;
  const owners = settings?.owners || [];

  const capital = useMemo(() => {
    const ranges = [
      ['Hôm nay', today],
      ['Tuần này', (() => { const date = new Date(`${today}T00:00:00Z`); date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7)); return date.toISOString().slice(0, 10); })()],
      ['Tháng này', `${today.slice(0, 7)}-01`],
      ['Năm nay', `${today.slice(0, 4)}-01-01`],
    ];
    return ranges.map(([label, from]) => ({
      label,
      value: expenses.filter((expense) => expense.expense_date >= from && expense.expense_date <= today).reduce((sum, expense) => sum + expense.amount + expense.ship_fee, 0),
    }));
  }, [expenses, today]);

  const periodKey = `${selectedYear}-${selectedMonth}`;
  const scopeLabel = scope === 'year'
    ? `Năm ${selectedYear}`
    : scope === 'month'
      ? `Tháng ${Number(selectedMonth)}/${selectedYear}`
      : (selectedDate === today ? `Hôm nay (${fmtDate(selectedDate)})` : `Ngày ${fmtDate(selectedDate)}`);

  // Lọc đơn & chi phí theo chế độ Ngày / Tháng / Năm (khai báo trước mọi lệnh return để không vi phạm Rules of Hooks)
  const scopedOrders = useMemo(() => {
    if (scope === 'year') return orders.filter((o) => yearOf(o.period) === selectedYear);
    if (scope === 'month') return orders.filter((o) => (o.period || o.order_date?.slice(0, 7)) === periodKey);
    return orders.filter((o) => o.order_date === selectedDate);
  }, [orders, scope, selectedYear, periodKey, selectedDate]);

  const scopedExpenses = useMemo(() => {
    if (scope === 'year') return expenses.filter((e) => yearOf(e.period) === selectedYear);
    if (scope === 'month') return expenses.filter((e) => (e.period || e.expense_date?.slice(0, 7)) === periodKey);
    return expenses.filter((e) => e.expense_date === selectedDate);
  }, [expenses, scope, selectedYear, periodKey, selectedDate]);

  if (!dashboard) {
    return <section className="section active"><div className="panel"><div className="empty-note">Đang tải dữ liệu tổng quan…</div></div></section>;
  }

  const liveOrders = scopedOrders.filter((o) => o.status !== 'cancelled');
  const pendingWithdraw = liveOrders.filter((o) => o.todo?.includes('withdraw_fund')).length;
  const needShipment = scopedOrders.filter((o) => o.todo?.includes('create_shipment')).length;
  const customerCount = new Set(liveOrders.map((o) => o.customer_id)).size;
  const noCost = liveOrders.filter((o) => !o.has_cost && o.status !== 'abandoned').length;
  const purchase = scopedExpenses.filter((e) => isPurchase(e, categories)).reduce((s, e) => s + e.amount + e.ship_fee, 0);

  let kpi;
  let growth = null;
  let prevLabel = '';
  let topCustomers = [];
  let topProducts = [];
  let unitsSold = 0;

  if (scope === 'year') {
    kpi = dashboard.kpi;
    const previousYear = years[years.indexOf(selectedYear) - 1];
    const previousRevenue = previousYear ? monthly[previousYear]?.totals?.revenue : null;
    if (previousYear && previousRevenue > 0) {
      growth = Math.round(((kpi.revenue - previousRevenue) / previousRevenue) * 100);
      prevLabel = previousYear;
    }
    topCustomers = dashboard.top_customers || [];
    topProducts = dashboard.top_products || [];
    unitsSold = dashboard.units_sold || 0;
  } else {
    const revenue = liveOrders.reduce((s, o) => s + (o.total_amount || 0), 0);
    const received = liveOrders.reduce((s, o) => s + (o.received_amount || 0), 0);
    const expense_total = scopedExpenses.reduce((s, e) => s + (e.amount || 0) + (e.ship_fee || 0), 0);
    const profit = revenue - expense_total;
    const margin_pct = revenue > 0 ? Math.round((profit / revenue) * 1000) / 10 : 0;
    const avg_order_value = liveOrders.length ? Math.round(revenue / liveOrders.length) : 0;
    kpi = {
      revenue,
      received,
      expense_total,
      profit,
      margin_pct,
      avg_order_value,
      order_count: liveOrders.length,
      split: splitProfit(profit, owners),
    };

    // So sánh với tháng trước / ngày hôm qua
    if (scope === 'month') {
      const pm = prevMonthStr(periodKey);
      const prevRev = orders.filter((o) => (o.period || o.order_date?.slice(0, 7)) === pm && o.status !== 'cancelled').reduce((s, o) => s + (o.total_amount || 0), 0);
      if (prevRev > 0) {
        growth = Math.round(((revenue - prevRev) / prevRev) * 100);
        prevLabel = `T${Number(pm.slice(5, 7))}/${pm.slice(0, 4)}`;
      }
    } else {
      const prevDay = addDays(selectedDate, -1);
      const prevRev = orders.filter((o) => o.order_date === prevDay && o.status !== 'cancelled').reduce((s, o) => s + (o.total_amount || 0), 0);
      if (prevRev > 0) {
        growth = Math.round(((revenue - prevRev) / prevRev) * 100);
        prevLabel = fmtDate(prevDay);
      }
    }

    // Top khách trong kỳ
    const cmap = new Map();
    liveOrders.forEach((o) => {
      const k = o.customer_id || o.customer_name;
      const cur = cmap.get(k) || { id: o.customer_id || k, full_name: o.customer_name, ig_handle: o.customer_ig, order_count: 0, total: 0 };
      cur.order_count += 1;
      cur.total += o.total_amount || 0;
      cmap.set(k, cur);
    });
    topCustomers = [...cmap.values()].sort((a, b) => b.total - a.total).slice(0, 6);

    const tp = topProductsFromOrders(liveOrders);
    topProducts = tp.list;
    unitsSold = tp.units;
  }

  const other = kpi.expense_total - purchase;
  const statusTotal = scopedOrders.length || 1;

  // Biểu đồ trái thích ứng theo chế độ Năm / Tháng / Ngày
  let primaryChartTitle = 'Doanh thu theo tháng';
  let primaryChartSub = 'Doanh thu (tổng giá trị đơn) của năm đã chọn, nhóm theo kỳ kế toán (tờ tháng)';
  let primaryChartItems = (dashboard.months || [])
    .map((m, index) => ({ m, index }))
    .filter(({ m, index }) => index + 1 <= monthsElapsedInYear(selectedYear) || m.order_count > 0 || m.expense_total > 0)
    .map(({ m, index }) => ({ label: `T${index + 1}`, value: m.revenue }));

  if (scope === 'month') {
    primaryChartTitle = `Doanh thu từng ngày — Tháng ${Number(selectedMonth)}/${selectedYear}`;
    primaryChartSub = 'Các ngày có phát sinh đơn hàng trong tháng đã chọn';
    const dayMap = new Map();
    liveOrders.forEach((o) => {
      dayMap.set(o.order_date, (dayMap.get(o.order_date) || 0) + (o.total_amount || 0));
    });
    primaryChartItems = [...dayMap.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([d, v]) => ({ label: `${d.slice(8, 10)}/${d.slice(5, 7)}`, value: v }));
  } else if (scope === 'day') {
    primaryChartTitle = `Doanh thu 7 ngày quanh ${fmtDate(selectedDate)}`;
    primaryChartSub = 'So sánh ngày đang chọn với 6 ngày liền trước';
    const days7 = [];
    for (let i = 6; i >= 0; i -= 1) {
      const d = addDays(selectedDate, -i);
      const rev = orders.filter((o) => o.order_date === d && o.status !== 'cancelled').reduce((s, o) => s + (o.total_amount || 0), 0);
      days7.push({ label: `${d.slice(8, 10)}/${d.slice(5, 7)}`, value: rev, dim: d !== selectedDate });
    }
    primaryChartItems = days7;
  }

  return (
    <section className="section active">
      <div className="dash-controls">
        <div className="period-toggle">
          <button type="button" className={`btn btn-sm btn-outline period-btn${scope === 'day' ? ' active' : ''}`} onClick={() => setScope('day')}>
            <i className="fas fa-calendar-day" />Ngày
          </button>
          <button type="button" className={`btn btn-sm btn-outline period-btn${scope === 'month' ? ' active' : ''}`} onClick={() => setScope('month')}>
            <i className="fas fa-calendar-days" />Tháng
          </button>
          <button type="button" className={`btn btn-sm btn-outline period-btn${scope === 'year' ? ' active' : ''}`} onClick={() => setScope('year')}>
            <i className="fas fa-calendar" />Năm
          </button>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {scope === 'day' && (
            <>
              <input
                type="date"
                className="year-select"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value || today)}
              />
              {selectedDate !== today && (
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setSelectedDate(today)}>Hôm nay</button>
              )}
            </>
          )}
          {scope === 'month' && (
            <select className="year-select" value={selectedMonth} onChange={(e) => setSelectedMonth(e.target.value)}>
              {Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0')).map((m) => (
                <option key={m} value={m}>Tháng {Number(m)}</option>
              ))}
            </select>
          )}
          {scope !== 'day' && (
            <select className="year-select" value={selectedYear} onChange={(event) => setSelectedYear(event.target.value)}>
              {years.map((year) => <option value={year} key={year}>Năm {year}</option>)}
            </select>
          )}
        </div>
      </div>

      <div className="ledger-tape">
        <div className="tape-item">
          <div className="lbl">Doanh thu — {scopeLabel}</div>
          <div className="val num">{money(kpi.revenue)}</div>
          <div className="sub">
            {kpi.order_count} đơn · đã thu {money(kpi.received)}
            {growth === null ? '' : (
              <span className={growth >= 0 ? 'grow-up' : 'grow-down'}>
                {' · '}{growth >= 0 ? '▲' : '▼'} {Math.abs(growth)}% so với {prevLabel}
              </span>
            )}
          </div>
        </div>
        <div className="tape-item">
          <div className="lbl">Chi phí — {scopeLabel}</div>
          <div className="val num">{money(kpi.expense_total)}</div>
          <div className={`sub ${other > 0 ? 'warn' : ''}`}>Cọc hàng {money(purchase)} · khác {money(other)}</div>
        </div>
        <div className="tape-item">
          <div className="lbl">Lợi nhuận — {scopeLabel}</div>
          <div className="val num">{money(kpi.profit)}</div>
          <div className={`sub ${kpi.profit < 0 ? 'warn' : ''}`}>
            Biên {kpi.margin_pct}%{kpi.split.length ? ` · ${kpi.split.map((split) => `${split.name} ${money(split.amount)}`).join(' · ')}` : ''}
          </div>
        </div>
        <div className="tape-item">
          <div className="lbl">Quỹ lợi nhuận còn lại</div>
          <div className="val num">{money(dashboard.fund?.balance ?? 0)}</div>
          <div className="sub">Đã rút {money(dashboard.fund?.withdrawn ?? 0)} · {pending.length} đơn rút được hôm nay</div>
        </div>
      </div>

      {dashboard.fund?.today_summary?.count > 0 && (
        <div className="today-wd-banner">
          <div className="today-wd-head">
            <div className="today-wd-title">
              <i className="fas fa-bell" />
              <span>
                Biến động rút quỹ hôm nay ({fmtDate(dashboard.fund.today_summary.date)}):
                {' '}<strong>{dashboard.fund.today_summary.count} lần · Tổng {money(dashboard.fund.today_summary.total)}</strong>
              </span>
            </div>
            <a href="#fund" className="btn btn-outline btn-sm">
              <i className="fas fa-vault" />Xem nhật ký quỹ
            </a>
          </div>
          <div className="today-wd-items">
            {dashboard.fund.today_summary.items.slice(0, 4).map((w) => (
              <div className="today-wd-chip" key={w.id}>
                <span>
                  {w.created_at ? <b>{fmtTime(w.created_at)}</b> : null} <strong>{w.actor_name || 'Chủ shop'}</strong> · {WD_KIND[w.kind] || 'Rút quỹ'}
                  {w.order_code ? ` (${w.order_code}${w.customer_name ? ` · ${w.customer_name}` : ''})` : ''}
                  {w.note ? ` — ${w.note}` : ''}
                </span>
                <strong className="num">−{money(w.amount)}</strong>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="stat-pills">
        {[
          [`Số đơn (${scopeLabel})`, `${kpi.order_count} đơn`],
          ['Giá trị đơn trung bình', money(kpi.avg_order_value)],
          ['Chờ rút cọc', `${pendingWithdraw} đơn`, pendingWithdraw > 0],
          ['Chờ tạo vận đơn', `${needShipment} đơn`, needShipment > 0],
          ['Khách có đơn', `${customerCount} khách`],
          ['Đơn chưa nhập giá vốn', `${noCost} đơn`, noCost > 0],
          ['Sản phẩm đã bán', `${unitsSold} món`],
        ].map(([label, value, warning]) => (
          <div className="stat-pill" key={label}>
            <div className="lbl">{label}</div>
            <div className="val" style={warning ? { color: 'var(--himo-warning)' } : undefined}>{value}</div>
          </div>
        ))}
      </div>

      <div className="panels">
        <DashboardCard title="Vốn đã bỏ ra" subtitle="Tổng chi trong bảng chi (mua hàng, QC, ship, đóng gói…) theo ngày chi, tính đến hôm nay">
          <div className="mini-grid">{capital.map((item) => <div className="mini-card" key={item.label}><div className="lbl">{item.label}</div><div className="val num">{money(item.value)}</div></div>)}</div>
        </DashboardCard>
        <DashboardCard title="Chia lợi nhuận cho chủ shop" subtitle={`Lợi nhuận trong ${scopeLabel}, chia theo tỷ lệ của từng chủ`}>
          <div className="donut-wrap">
            <svg width="120" height="120" viewBox="0 0 42 42">
              {(() => {
                let offset = 25;
                return kpi.split.map((split, index) => {
                  const length = split.share_bp / 100;
                  const current = <circle key={split.name} cx="21" cy="21" r="15.9" fill="transparent" stroke={COLORS[index % COLORS.length]} strokeWidth="6" strokeDasharray={`${length} ${100 - length}`} strokeDashoffset={offset} />;
                  offset -= length;
                  return current;
                });
              })()}
            </svg>
            <div className="donut-legend">
              {kpi.split.map((split, index) => (
                <div className="legend-row" key={split.name}>
                  <span><span className="dot" style={{ background: COLORS[index % COLORS.length] }} />{split.name} ({split.share_bp / 100}%)</span>
                  <span className="amt num">{money(split.amount)}</span>
                </div>
              ))}
            </div>
          </div>
        </DashboardCard>
      </div>

      <div className="panels">
        <DashboardCard title={primaryChartTitle} subtitle={primaryChartSub}>
          <Chart items={primaryChartItems} />
        </DashboardCard>
        <DashboardCard title="Doanh thu qua các năm" subtitle="So sánh doanh thu giữa các năm để thấy xu hướng tăng trưởng">
          <Chart items={years.map((year) => ({ label: year, value: monthly[year]?.totals?.revenue || 0, dim: year !== selectedYear }))} />
        </DashboardCard>
      </div>

      <div className="panels">
        <DashboardCard title="Đơn hàng theo trạng thái" subtitle={`Toàn bộ đơn trong ${scopeLabel}, phân theo tiến độ xử lý (cọc → order → giao)`}>
          <div className="status-bars">
            {scopedOrders.length ? Object.entries(STATUS).map(([key, status]) => {
              const count = scopedOrders.filter((order) => order.status === key).length;
              const percent = Math.round((count / statusTotal) * 100);
              return (
                <div className="status-bar-row" key={key}>
                  <div className="sb-top">
                    <span className="sb-name"><span className="dot" style={{ background: status.color }} />{status.label}</span>
                    <span className="sb-count">{count} đơn <span style={{ color: 'var(--himo-text-muted)', fontWeight: 400, fontFamily: 'Inter, sans-serif' }}>({percent}%)</span></span>
                  </div>
                  <div className="status-bar-track"><div className="status-bar-fill" style={{ width: `${percent}%`, background: status.color }} /></div>
                </div>
              );
            }) : <div className="empty-note">Chưa có đơn hàng trong {scopeLabel}</div>}
          </div>
        </DashboardCard>
        <DashboardCard title="Khách hàng mua nhiều nhất" subtitle={`Xếp hạng theo tổng giá trị đơn trong ${scopeLabel}`}>
          <div className="rank-list">
            {topCustomers.length ? topCustomers.map((customer, index) => (
              <div className="rank-row" key={customer.id}>
                <div className="rank-num">{index + 1}</div>
                <div className="rank-info">
                  <div className="rname">{customer.full_name}<VipBadge visible={customers.find((item) => item.id === customer.id)?.is_vip} threshold={threshold} /></div>
                  <div className="rsub">{customer.order_count} đơn hàng{customer.ig_handle ? ` · @${customer.ig_handle}` : ''}</div>
                </div>
                <div className="rank-val num">{money(customer.total)}</div>
              </div>
            )) : <div className="empty-note">Chưa có dữ liệu trong {scopeLabel}</div>}
          </div>
        </DashboardCard>
      </div>

      <div className="panels">
        <DashboardCard title="Sản phẩm bán chạy" subtitle={`Xếp hạng theo số lượng đã bán trong ${scopeLabel}`}>
          <div className="rank-list">
            {topProducts.length ? topProducts.map((product, index) => (
              <div className="rank-row" key={product.name}>
                <div className="rank-num">{index + 1}</div>
                <div className="rank-info">
                  <div className="rname">{product.name}</div>
                  <div className="rsub">{product.qty} món đã bán</div>
                </div>
                <div className="rank-val num">{product.revenue > 0 ? money(product.revenue) : '—'}</div>
              </div>
            )) : <div className="empty-note">Chưa có dữ liệu trong {scopeLabel}</div>}
          </div>
        </DashboardCard>
        <DashboardCard title="Đơn hàng gần đây" subtitle="5 đơn hàng mới nhất, không phân biệt kỳ">
          <div>
            {dashboard.recent_orders?.length ? dashboard.recent_orders.slice(0, 5).map((order) => {
              const status = STATUS[order.status];
              const customer = customers.find((item) => item.id === order.customer_id);
              return (
                <div className="recent-order-row" key={order.id}>
                  <div className="ro-id" style={{ fontSize: 10 }}>{order.code.slice(-3)}</div>
                  <div className="ro-info">
                    <div className="ro-name">{order.customer_name}<VipBadge visible={customer?.is_vip} threshold={threshold} /></div>
                    <div className="ro-sub">{fmtDate(order.order_date)} <span className={`stamp ${status.cls}`} style={{ padding: '2px 8px', fontSize: 10.5 }}>{status.label}</span></div>
                  </div>
                  <div className="ro-right"><div className="ro-amt num">{money(order.total_amount)}</div></div>
                </div>
              );
            }) : <div className="empty-note">Chưa có đơn hàng</div>}
          </div>
        </DashboardCard>
      </div>
    </section>
  );
}
