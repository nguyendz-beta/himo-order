import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { Chart } from './Dashboard.jsx';
import { CardToolbar, EmptyRow, Pagination } from './DataTabs.jsx';
import { daysBetween, fmtDate, fmtDateTime, fmtNumber, fmtTime, isPurchase, money, monthsElapsedInYear, normalizeVN, parseMoney, todayISO, WD_KIND } from '../utils.js';

function fundLedger(orders, withdrawals, opening) {
  const events = [];
  orders.forEach((order) => {
    if (order.status !== 'cancelled') {
      const cap = order.profit_pool ?? Math.max(0, order.total_amount - (order.cost_amount || 0));
      events.push({
        date: order.order_date,
        type: 'in',
        amount: cap,
        orderId: order.id,
        code: order.code,
        customerName: order.customer_name,
        hasCost: order.has_cost,
        totalAmount: order.total_amount,
        costAmount: order.cost_amount || 0,
        key: `${order.order_date}_0_${String(order.id).padStart(8, '0')}`,
      });
    }
  });
  withdrawals.forEach((withdrawal) => {
    const order = orders.find((item) => item.id === withdrawal.order_id);
    events.push({
      date: withdrawal.withdrawn_on,
      type: 'out',
      amount: withdrawal.amount,
      wid: withdrawal.id,
      orderId: withdrawal.order_id,
      code: withdrawal.order_code,
      customerName: withdrawal.customer_name || order?.customer_name || '',
      actorName: withdrawal.actor_name || 'Chủ shop',
      createdAt: withdrawal.created_at,
      installmentNo: withdrawal.installment_no,
      kind: withdrawal.kind,
      note: withdrawal.note,
      key: `${withdrawal.withdrawn_on}_1_${String(withdrawal.id).padStart(8, '0')}`,
    });
  });
  events.sort((a, b) => a.key.localeCompare(b.key));
  let balance = opening;
  return events.map((event, index) => { balance += event.type === 'in' ? event.amount : -event.amount; return { ...event, seq: index + 1, balance }; });
}

export function FundTab({ fund, pending, withdrawals, orders, onOpen, onAction }) {
  const today = todayISO();
  const [typeFilter, setTypeFilter] = useState('');
  const [search, setSearch] = useState('');
  const [dailyDate, setDailyDate] = useState(''); // '' = tất cả ngày gần đây, hoặc YYYY-MM-DD cụ thể
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const ledger = useMemo(() => (fund ? fundLedger(orders, withdrawals, fund.opening_balance) : []), [orders, withdrawals, fund]);

  // Nhóm lịch sử rút quỹ theo từng ngày (mới nhất trước) để các chủ shop nắm ngay ngày hôm đó đã rút như thế nào
  const dailyGroups = useMemo(() => {
    const map = new Map();
    (withdrawals || []).forEach((w) => {
      const d = w.withdrawn_on;
      if (!d) return;
      const cur = map.get(d) || { date: d, total: 0, items: [] };
      cur.total += Number(w.amount) || 0;
      cur.items.push(w);
      map.set(d, cur);
    });
    return [...map.values()].sort((a, b) => b.date.localeCompare(a.date));
  }, [withdrawals]);

  // Đơn đang chờ hàng về / thu COD để rút tiếp đợt 2
  const waitingRound2 = useMemo(
    () => (orders || []).filter((o) => o.status !== 'cancelled' && (o.pending_cod_profit || 0) > 0),
    [orders],
  );

  useEffect(() => setPage(1), [typeFilter, search]);
  if (!fund) return <section className="section active"><div className="panel"><div className="empty-note">Đang tải sổ quỹ…</div></div></section>;

  const balance = ledger.length ? ledger[ledger.length - 1].balance : fund.opening_balance;
  const reconciled = balance === fund.balance;
  const normalizedSearch = normalizeVN(search);
  const filtered = ledger.filter((event) => (!typeFilter || event.type === typeFilter) && (!normalizedSearch || normalizeVN(`${event.code || ''} ${event.customerName} ${event.actorName || ''} ${event.note || ''}`).includes(normalizedSearch)));
  const pagedLedger = filtered.slice((page - 1) * pageSize, page * pageSize);
  const pendingTotal = pending.reduce((sum, order) => sum + order.withdrawable_amount, 0);
  const round2Total = waitingRound2.reduce((sum, order) => sum + (order.pending_cod_profit || 0), 0);
  const todaySummary = fund.today_summary || { date: today, count: 0, total: 0, items: [] };
  const visibleDailyGroups = dailyDate
    ? dailyGroups.filter((g) => g.date === dailyDate)
    : dailyGroups.slice(0, 7);

  const kpis = [
    { label: 'Tổng quỹ lợi nhuận', value: money(fund.booked), icon: 'fa-coins', color: 'var(--himo-success)', sub: fund.booked_cost > 0 ? `DT ${money(fund.booked_gross)} − vốn ${money(fund.booked_cost)}` : 'Tổng phần lời đưa vào quỹ' },
    { label: 'Đã rút', value: money(fund.withdrawn), icon: 'fa-arrow-up', color: 'var(--himo-danger)', sub: `${withdrawals.length} lần rút` },
    { label: 'Rút được hôm nay', value: money(pendingTotal), icon: 'fa-hand-holding-dollar', color: pending.length ? 'var(--himo-warning)' : 'var(--himo-text-muted)', sub: `${pending.length} đơn sẵn sàng rút` },
    { label: 'Chờ hàng về (Đợt 2)', value: money(round2Total), icon: 'fa-truck-fast', color: waitingRound2.length ? 'var(--himo-info)' : 'var(--himo-text-muted)', sub: `${waitingRound2.length} đơn chờ thu COD` },
    { label: 'Hôm nay đã rút', value: money(todaySummary.total), icon: 'fa-calendar-day', color: todaySummary.count ? 'var(--himo-primary)' : 'var(--himo-text-muted)', sub: todaySummary.count ? `${todaySummary.count} lần · ${fmtDate(today)}` : `Chưa có lệnh rút ${fmtDate(today)}` },
  ];

  return (
    <section className="section active">
      <div className="fund-kpi-grid">
        {kpis.map((item) => (
          <div className="fund-kpi-card" key={item.label}>
            <div className="fund-kpi-lbl"><i className={`fas ${item.icon}`} style={{ color: item.color, fontSize: 11 }} />{item.label}</div>
            <div className="num fund-kpi-val" style={{ color: item.color }}>{item.value}</div>
            <div className="fund-kpi-sub">{item.sub}</div>
          </div>
        ))}
      </div>

      {!reconciled && (
        <div style={{ marginBottom: 16, padding: '12px 18px', borderRadius: 'var(--radius-s)', border: '1px solid var(--himo-danger)', background: 'rgba(239,68,68,.08)', color: 'var(--himo-danger)', fontSize: 13.5, fontWeight: 500 }}>
          <i className="fas fa-triangle-exclamation" /> Sổ quỹ không khớp với tổng hợp — kiểm tra lại các lần rút.
        </div>
      )}

      {/* Nhật ký rút quỹ theo ngày — mọi chủ shop thấy rõ hôm đó ai rút, lúc nào, đơn nào, đợt mấy */}
      <div className="card daily-wd-card" style={{ marginBottom: 18 }}>
        <CardToolbar
          title="Nhật ký rút quỹ theo ngày"
          count={dailyDate ? `${visibleDailyGroups[0]?.items.length || 0} lần` : `${dailyGroups.length} ngày`}
          hint="Công khai cho tất cả chủ shop: xem rõ ngày hôm đó ai rút, rút đợt 1 (lúc cọc) hay đợt 2 (hàng về/COD), đơn nào và ghi chú"
        >
          <button
            type="button"
            className={`btn btn-sm ${dailyDate === today ? 'btn-gold' : 'btn-outline'}`}
            onClick={() => setDailyDate(dailyDate === today ? '' : today)}
          >
            <i className="fas fa-calendar-day" />Hôm nay ({todaySummary.count})
          </button>
          <input
            type="date"
            className="year-select"
            value={dailyDate}
            onChange={(e) => setDailyDate(e.target.value)}
            aria-label="Chọn ngày xem nhật ký rút quỹ"
          />
          {dailyDate && (
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setDailyDate('')}>
              Xem gần đây
            </button>
          )}
        </CardToolbar>

        <div className="daily-wd-body">
          {visibleDailyGroups.length ? visibleDailyGroups.map((group) => (
            <div className="daily-wd-group" key={group.date}>
              <div className="daily-wd-head">
                <div className="daily-wd-date">
                  <i className="fas fa-calendar-check" />
                  <strong>{group.date === today ? `Hôm nay · ${fmtDate(group.date)}` : fmtDate(group.date)}</strong>
                  <span className="chip">{group.items.length} lần rút</span>
                </div>
                <div className="daily-wd-total num">Tổng rút: <strong>{money(group.total)}</strong></div>
              </div>
              <div className="daily-wd-list">
                {group.items.map((w) => {
                  const timeStr = fmtTime(w.created_at);
                  const isRound2 = w.kind === 'balance' || (w.installment_no && w.installment_no >= 2);
                  return (
                    <div className="daily-wd-row" key={w.id}>
                      <div className="daily-wd-main">
                        <div className="daily-wd-top">
                          <span className="daily-wd-actor">
                            <i className="fas fa-user-check" />{w.actor_name || 'Chủ shop'}
                          </span>
                          {timeStr && <span className="daily-wd-time">{timeStr}</span>}
                          <span className={`chip ${isRound2 ? 'profit' : 'info'}`}>
                            {w.installment_no ? `Lần #${w.installment_no} · ` : ''}{WD_KIND[w.kind] || 'Rút quỹ'}
                          </span>
                        </div>
                        <div className="daily-wd-desc">
                          {w.order_code ? (
                            <>Đơn <strong>{w.order_code}</strong>{w.customer_name ? ` · ${w.customer_name}` : ''}</>
                          ) : (
                            <span>Rút không gắn đơn</span>
                          )}
                          {w.note && <span className="daily-wd-note"> — {w.note}</span>}
                        </div>
                      </div>
                      <div className="daily-wd-right">
                        <strong className="num daily-wd-amt">−{money(w.amount)}</strong>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )) : (
            <div className="empty-note">
              {dailyDate ? `Ngày ${fmtDate(dailyDate)} chưa có lệnh rút quỹ nào.` : 'Chưa có lần rút quỹ nào được ghi nhận.'}
            </div>
          )}
        </div>
      </div>

      {/* Đơn sẵn sàng rút lời HÔM NAY */}
      <div className="card" style={{ marginBottom: 18 }}>
        <CardToolbar
          title="Đơn có thể rút lợi nhuận ngay hôm nay"
          count={pending.length}
          hint="Chỉ rút phần lợi nhuận đã thu = (Tiền khách đã trả − Giá vốn) − Đã rút. Phần COD còn lại sẽ tự mở rút tiếp đợt 2 khi hàng về."
        >
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 11, color: 'var(--himo-text-muted)' }}>Tổng lời rút được hôm nay</div>
            <div className="num" style={{ fontSize: 18, fontWeight: 700, color: 'var(--himo-warning)' }}>{money(pendingTotal)}</div>
          </div>
        </CardToolbar>
        <div className="desktop-only-table" style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--himo-border)' }}>
                {['Mã đơn', 'Khách hàng', 'Tổng đơn', 'Giá vốn', 'Đã thu', 'Đã rút', 'Chờ đợt 2', ''].map((heading) => (
                  <th
                    key={heading}
                    style={{
                      padding: '8px 14px',
                      color: 'var(--himo-text-muted)',
                      fontWeight: 500,
                      fontSize: 11.5,
                      textAlign: ['Tổng đơn', 'Giá vốn', 'Đã thu', 'Đã rút', 'Chờ đợt 2'].includes(heading) ? 'right' : 'left',
                    }}
                  >
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pending.length ? pending.map((order) => {
                const isRound2 = order.withdrawn_amount > 0 || (order.is_fully_paid && order.balance_amount > 0);
                return (
                  <tr key={order.id}>
                    <td style={{ padding: '10px 14px' }}>
                      <strong>{order.code}</strong>
                      <div className="muted" style={{ fontSize: 11 }}>{fmtDate(order.order_date)}</div>
                    </td>
                    <td style={{ padding: '10px 14px' }}>
                      {order.customer_name}
                      {!order.has_cost && <div><span className="chip warn" style={{ marginTop: 2 }}>Chưa nhập giá vốn</span></div>}
                    </td>
                    <td className="num" style={{ padding: '10px 14px', textAlign: 'right' }}>{money(order.total_amount)}</td>
                    <td className="num" style={{ padding: '10px 14px', textAlign: 'right', color: 'var(--himo-text-muted)' }}>
                      {order.has_cost ? money(order.cost_amount) : '—'}
                    </td>
                    <td className="num" style={{ padding: '10px 14px', textAlign: 'right' }}>{money(order.received_amount)}</td>
                    <td className="num" style={{ padding: '10px 14px', textAlign: 'right', color: 'var(--himo-text-muted)' }}>
                      {order.withdrawn_amount ? money(order.withdrawn_amount) : '0vnd'}
                    </td>
                    <td className="num" style={{ padding: '10px 14px', textAlign: 'right', color: order.pending_cod_profit > 0 ? 'var(--himo-info)' : 'var(--himo-text-muted)' }}>
                      {order.pending_cod_profit > 0 ? money(order.pending_cod_profit) : '—'}
                    </td>
                    <td style={{ padding: '10px 14px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button className="btn btn-gold btn-sm" type="button" onClick={() => onOpen({ type: 'withdraw', order })}>
                        <i className="fas fa-hand-holding-dollar" />
                        {isRound2 ? 'Rút đợt 2: ' : 'Rút đợt 1: '}{money(order.withdrawable_amount)}
                      </button>
                    </td>
                  </tr>
                );
              }) : <EmptyRow colSpan={8}>Không có đơn nào sẵn sàng rút lời hôm nay</EmptyRow>}
            </tbody>
          </table>
        </div>
        <div className="mobile-data-cards">
          {pending.length ? pending.map((order) => {
            const isRound2 = order.withdrawn_amount > 0 || (order.is_fully_paid && order.balance_amount > 0);
            return (
              <div className="mcard" key={`mp-${order.id}`}>
                <div className="mcard-top">
                  <div><strong className="moc-code">{order.code}</strong> <span className="moc-date">· {fmtDate(order.order_date)}</span></div>
                  <span className={`chip ${isRound2 ? 'profit' : 'info'}`}>{isRound2 ? 'Đợt 2 (hàng về)' : 'Đợt 1 (lúc cọc)'}</span>
                </div>
                <div className="mcard-title">
                  {order.customer_name}
                  {!order.has_cost && <span className="chip warn">Chưa có giá vốn</span>}
                </div>
                <div className="mcard-meta">
                  <span className="num">Tổng {money(order.total_amount)}</span>
                  {order.has_cost && <span className="num">· Vốn {money(order.cost_amount)}</span>}
                  <span className="num">· Đã thu {money(order.received_amount)}</span>
                </div>
                {(order.withdrawn_amount > 0 || order.pending_cod_profit > 0) && (
                  <div className="mcard-meta" style={{ marginTop: 2 }}>
                    {order.withdrawn_amount > 0 && <span className="num">Đã rút {money(order.withdrawn_amount)}</span>}
                    {order.pending_cod_profit > 0 && <span className="num" style={{ color: 'var(--himo-info)' }}>Chờ hàng về (đợt 2): {money(order.pending_cod_profit)}</span>}
                  </div>
                )}
                <div className="mcard-foot">
                  <button className="btn btn-gold btn-sm" style={{ width: '100%' }} type="button" onClick={() => onOpen({ type: 'withdraw', order })}>
                    <i className="fas fa-hand-holding-dollar" />{isRound2 ? 'Rút đợt 2: ' : 'Rút đợt 1: '}{money(order.withdrawable_amount)}
                  </button>
                </div>
              </div>
            );
          }) : <div className="empty-note">Không có đơn nào sẵn sàng rút lời hôm nay</div>}
        </div>
      </div>

      {/* Đơn đang chờ hàng về / thu nốt COD để rút đợt 2 */}
      {waitingRound2.length > 0 && (
        <div className="card" style={{ marginBottom: 18 }}>
          <CardToolbar
            title="Đang chờ hàng về / thu COD để rút đợt 2"
            count={waitingRound2.length}
            hint="Khi hàng về và khách thanh toán nốt phần COD, bấm Ghi nhận thu COD để mở rút phần lợi nhuận đợt 2"
          >
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: 11, color: 'var(--himo-text-muted)' }}>Tổng lời chờ đợt 2</div>
              <div className="num" style={{ fontSize: 17, fontWeight: 700, color: 'var(--himo-info)' }}>{money(round2Total)}</div>
            </div>
          </CardToolbar>
          <div className="desktop-only-table" style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--himo-border)' }}>
                  {['Mã đơn', 'Khách hàng', 'Tổng lời đơn', 'Đã rút đợt 1', 'COD khách cần trả', 'Lời sẽ rút đợt 2', ''].map((h) => (
                    <th key={h} style={{ padding: '8px 14px', color: 'var(--himo-text-muted)', fontWeight: 500, fontSize: 11.5, textAlign: ['Tổng lời đơn', 'Đã rút đợt 1', 'COD khách cần trả', 'Lời sẽ rút đợt 2'].includes(h) ? 'right' : 'left' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {waitingRound2.map((order) => (
                  <tr key={`r2-${order.id}`}>
                    <td style={{ padding: '10px 14px' }}><strong>{order.code}</strong><div className="muted" style={{ fontSize: 11 }}>{fmtDate(order.order_date)}</div></td>
                    <td style={{ padding: '10px 14px' }}>{order.customer_name}</td>
                    <td className="num" style={{ padding: '10px 14px', textAlign: 'right' }}>{money(order.profit_pool)}</td>
                    <td className="num" style={{ padding: '10px 14px', textAlign: 'right', color: 'var(--himo-text-muted)' }}>{money(order.withdrawn_amount)}</td>
                    <td className="num" style={{ padding: '10px 14px', textAlign: 'right', color: 'var(--himo-warning)' }}>{money(order.amount_due)}</td>
                    <td className="num" style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 700, color: 'var(--himo-info)' }}>{money(order.pending_cod_profit)}</td>
                    <td style={{ padding: '10px 14px', textAlign: 'right' }}>
                      <button className="btn btn-outline btn-sm" type="button" onClick={() => onOpen({ type: 'payment', order })}>
                        <i className="fas fa-money-bill-transfer" />Thu COD
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mobile-data-cards">
            {waitingRound2.map((order) => (
              <div className="mcard" key={`mr2-${order.id}`}>
                <div className="mcard-top">
                  <div><strong className="moc-code">{order.code}</strong> <span className="moc-date">· {fmtDate(order.order_date)}</span></div>
                  <div className="mcard-amt num" style={{ color: 'var(--himo-info)' }}>{money(order.pending_cod_profit)}</div>
                </div>
                <div className="mcard-title">{order.customer_name}</div>
                <div className="mcard-meta">
                  <span className="num">Đã rút {money(order.withdrawn_amount)}</span>
                  <span className="num">· Chờ COD {money(order.amount_due)}</span>
                </div>
                <div className="mcard-foot">
                  <button className="btn btn-outline btn-sm" style={{ width: '100%' }} type="button" onClick={() => onOpen({ type: 'payment', order })}>
                    <i className="fas fa-money-bill-transfer" />Ghi nhận thu COD khi hàng về
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="fund-split">
        <div className="panel fund-hero-panel">
          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--himo-text-muted)', marginBottom: 6 }}>Quỹ lợi nhuận còn lại</div>
            <div className="display num fund-hero-bal" style={{ color: 'var(--himo-fund)' }}>{money(fund.balance)}</div>
          </div>
          <div style={{ fontSize: 12, color: 'var(--himo-text-muted)', marginBottom: 10 }}>Biến động số dư quỹ lợi nhuận</div>
          <Chart items={ledger.slice(-12).map((event) => ({ label: `${event.date.slice(5, 7)}/${event.date.slice(2, 4)}`, value: event.balance }))} signed height={110} />
          <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--himo-border)', fontSize: 11.5, color: 'var(--himo-text-muted)', lineHeight: 1.65 }}>
            <i className="fas fa-shield-halved" style={{ color: 'var(--himo-primary)', marginRight: 5 }} />
            <strong>Nguyên tắc rút lợi nhuận 2 đợt:</strong> Quỹ chỉ tính phần <em>Lợi nhuận</em> (Tổng đơn − Giá vốn). Hôm khách cọc, chỉ được rút tối đa <em>Tiền cọc − Giá vốn</em>; phần lời còn lại tự động mở để rút đợt 2 khi hàng về và khách thanh toán nốt COD.
          </div>
        </div>

        <div className="card" style={{ alignSelf: 'start' }}>
          <CardToolbar title="Sổ quỹ chi tiết" count={`${filtered.length}/${ledger.length}`}>
            <button className="btn btn-outline btn-sm" type="button" onClick={() => onOpen({ type: 'withdraw' })}><i className="fas fa-plus" />Rút không gắn đơn</button>
            <select className="filter" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)}>
              <option value="">Tất cả giao dịch</option>
              <option value="in">Chỉ ghi nhận lời đơn (+)</option>
              <option value="out">Chỉ các lần rút (−)</option>
            </select>
            <div className="search-box"><i className="fas fa-magnifying-glass" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm đơn, khách, người rút..." /></div>
          </CardToolbar>
          <div className="desktop-only-table" style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--himo-border)' }}>
                  {['#', 'Ngày', 'Mã đơn / Khách', 'Loại & Người rút', 'Vào quỹ (+)', 'Rút (−)', 'Số dư'].map((heading) => (
                    <th key={heading} style={{ padding: '8px 14px', textAlign: ['Vào quỹ (+)', 'Rút (−)', 'Số dư'].includes(heading) ? 'right' : 'left', color: 'var(--himo-text-muted)', fontWeight: 500, fontSize: 11.5 }}>{heading}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {!typeFilter && !search && page === 1 && (
                  <tr style={{ background: 'rgba(167,139,250,.06)' }}>
                    <td style={{ padding: '10px 14px' }}>—</td>
                    <td style={{ padding: '10px 14px', color: 'var(--himo-text-muted)' }}>Đầu kỳ</td>
                    <td style={{ padding: '10px 14px', color: 'var(--himo-text-muted)' }}>Quỹ ban đầu</td>
                    <td />
                    <td />
                    <td />
                    <td className="num" style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 700, color: 'var(--himo-fund)' }}>{money(fund.opening_balance)}</td>
                  </tr>
                )}
                {pagedLedger.length ? pagedLedger.map((event) => {
                  const incoming = event.type === 'in';
                  return (
                    <tr key={`${event.type}-${event.seq}`} style={{ background: incoming ? 'rgba(52,211,153,.035)' : 'rgba(248,113,113,.035)' }}>
                      <td style={{ padding: '10px 14px', color: 'var(--himo-text-disabled)', fontSize: 12 }}>{event.seq}</td>
                      <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--himo-text-muted)', whiteSpace: 'nowrap' }}>
                        {fmtDate(event.date)}
                        {!incoming && event.createdAt && <div style={{ fontSize: 11 }}>{fmtTime(event.createdAt)}</div>}
                      </td>
                      <td style={{ padding: '10px 14px' }}>
                        <strong>{event.code || '—'}</strong>
                        {event.customerName && <div className="muted" style={{ fontSize: 11.5 }}>{event.customerName}</div>}
                      </td>
                      <td style={{ padding: '10px 14px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span className="chip">{incoming ? (event.hasCost ? 'Lời đơn vào quỹ' : 'Ghi nhận đơn') : (WD_KIND[event.kind] || 'Rút')}</span>
                          {!incoming && <button className="icon-btn danger" type="button" title="Xóa lần rút" onClick={() => onAction({ type: 'deleteWithdrawal', withdrawal: event })}><i className="fas fa-trash" /></button>}
                        </div>
                        {!incoming && (
                          <div className="muted" style={{ fontSize: 11.5, marginTop: 3 }}>
                            <i className="fas fa-user" style={{ marginRight: 4 }} />{event.actorName}{event.note ? ` · ${event.note}` : ''}
                          </div>
                        )}
                      </td>
                      <td className="num" style={{ padding: '10px 14px', textAlign: 'right', color: 'var(--himo-success)' }}>{incoming ? money(event.amount) : ''}</td>
                      <td className="num" style={{ padding: '10px 14px', textAlign: 'right', color: 'var(--himo-danger)' }}>{incoming ? '' : money(event.amount)}</td>
                      <td className="num" style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 700, color: 'var(--himo-fund)' }}>{money(event.balance)}</td>
                    </tr>
                  );
                }) : <EmptyRow colSpan={7}>Không có giao dịch khớp bộ lọc</EmptyRow>}
              </tbody>
            </table>
          </div>
          <div className="mobile-data-cards">
            {!typeFilter && !search && page === 1 && (
              <div className="mcard">
                <div className="mcard-top">
                  <div className="mcard-title">Quỹ đầu kỳ</div>
                  <div className="mcard-amt num" style={{ color: 'var(--himo-fund)' }}>{money(fund.opening_balance)}</div>
                </div>
                <div className="mcard-meta">Số dư ban đầu</div>
              </div>
            )}
            {pagedLedger.length ? pagedLedger.map((event) => {
              const incoming = event.type === 'in';
              return (
                <div className="mcard" key={`m-${event.type}-${event.seq}`}>
                  <div className="mcard-top">
                    <div className="mcard-tags">
                      <span className={`chip${incoming ? ' profit' : ' danger'}`}>{incoming ? (event.hasCost ? 'Lời vào quỹ' : 'Vào quỹ') : (WD_KIND[event.kind] || 'Rút quỹ')}</span>
                      {event.code && <strong className="moc-code">{event.code}</strong>}
                    </div>
                    <div className="mcard-amt num" style={{ color: incoming ? 'var(--himo-success)' : 'var(--himo-danger)' }}>
                      {incoming ? '+' : '−'}{money(event.amount)}
                    </div>
                  </div>
                  <div className="mcard-meta">
                    <span>#{event.seq} · {fmtDate(event.date)}{!incoming && event.createdAt ? ` ${fmtTime(event.createdAt)}` : ''}</span>
                    {!incoming && <span>· {event.actorName}</span>}
                    {event.customerName && <span>· {event.customerName}</span>}
                  </div>
                  {!incoming && event.note && <div className="mcard-desc">{event.note}</div>}
                  <div className="mcard-foot">
                    <span className="muted num">Số dư: <strong style={{ color: 'var(--himo-fund)' }}>{money(event.balance)}</strong></span>
                    {!incoming && (
                      <button className="icon-btn danger" type="button" title="Xóa lần rút" onClick={() => onAction({ type: 'deleteWithdrawal', withdrawal: event })}><i className="fas fa-trash" /></button>
                    )}
                  </div>
                </div>
              );
            }) : <div className="empty-note">Không có giao dịch khớp bộ lọc</div>}
          </div>
          <Pagination total={filtered.length} page={page} pageSize={pageSize} onPage={setPage} onPageSize={setPageSize} unit="giao dịch" />
        </div>
      </div>

      <div className="card" style={{ marginTop: 18 }}>
        <CardToolbar title="Quỹ lợi nhuận theo tháng-đơn" hint="Tổng phần lợi nhuận của các đơn trong từng tháng trừ số tiền đã rút" />
        <table className="scroll-wrap">
          <thead><tr><th>Kỳ</th><th>Ghi nhận (lợi nhuận)</th><th>Đã rút</th><th>Còn trong quỹ</th></tr></thead>
          <tbody>
            {fund.by_period?.length ? fund.by_period.map((period) => (
              <tr key={period.period}>
                <td><strong>{period.period}</strong></td>
                <td className="num">{money(period.booked)}</td>
                <td className="num">{money(period.withdrawn)}</td>
                <td className="num" style={{ fontWeight: 600, color: 'var(--himo-fund)' }}>{money(period.remaining)}</td>
              </tr>
            )) : <EmptyRow colSpan={4}>Chưa có dữ liệu</EmptyRow>}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function ProfitTab({ monthly, orders, expenses, categories, owners, years, selectedYear, setSelectedYear, onOpen }) {
  const [period, setPeriod] = useState('month');
  const [orderPage, setOrderPage] = useState(1);
  const [orderPageSize, setOrderPageSize] = useState(15);
  useEffect(() => setOrderPage(1), [selectedYear]);
  const report = monthly[selectedYear];
  const purchaseIn = (prefix) => expenses.filter((expense) => expense.period.startsWith(prefix) && isPurchase(expense, categories)).reduce((sum, expense) => sum + expense.amount + expense.ship_fee, 0);
  const rows = period === 'month' ? (report?.months || []).map((month, index) => ({ label: `Tháng ${index + 1}/${selectedYear}`, short: `T${index + 1}`, count: month.order_count, revenue: month.revenue, expense: month.expense_total, purchase: purchaseIn(month.period), profit: month.profit, split: month.split })).filter((row, index) => index + 1 <= monthsElapsedInYear(selectedYear) || row.count > 0 || row.expense > 0) : years.filter((year) => monthly[year]).map((year) => { const total = monthly[year].totals; return { label: `Năm ${year}`, short: year, count: total.order_count, revenue: total.revenue, expense: total.expense_total, purchase: purchaseIn(year), profit: total.profit, split: total.split }; });
  const columns = rows[0]?.split || owners.map((owner) => ({ name: owner.name, share_bp: owner.share_bp }));
  const totals = rows.reduce((acc, row) => { const other = row.expense - row.purchase; acc.count += row.count; acc.revenue += row.revenue; acc.purchase += row.purchase; acc.other += other; acc.profit += row.profit; row.split.forEach((part, index) => { acc.split[index] = (acc.split[index] || 0) + part.amount; }); return acc; }, { count: 0, revenue: 0, purchase: 0, other: 0, profit: 0, split: [] });
  const inScope = orders.filter((order) => order.period.startsWith(selectedYear) && (order.status !== 'cancelled' || order.has_cost));
  const pagedOrders = inScope.slice((orderPage - 1) * orderPageSize, orderPage * orderPageSize);
  return <section className="section active"><div className="dash-controls"><div className="lbl-inline"><i className="fas fa-chart-column" /> Xem lợi nhuận theo kỳ kế toán</div><div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}><div className="period-toggle"><button className={`btn btn-sm btn-outline period-btn${period === 'month' ? ' active' : ''}`} type="button" onClick={() => setPeriod('month')}>Tháng</button><button className={`btn btn-sm btn-outline period-btn${period === 'year' ? ' active' : ''}`} type="button" onClick={() => setPeriod('year')}>Năm</button></div><select className="year-select" value={selectedYear} onChange={(event) => setSelectedYear(event.target.value)}>{years.map((year) => <option key={year} value={year}>Năm {year}</option>)}</select></div></div><div className="panel" style={{ marginBottom: 22 }}><h3>Lợi nhuận theo thời gian</h3><div className="panel-sub">Doanh thu − Chi phí (gồm cọc hàng và ship) = Lợi nhuận, {period === 'year' ? 'so sánh giữa các năm' : `theo kỳ kế toán trong năm ${selectedYear}`}</div><Chart items={rows.map((row) => ({ label: row.short, value: row.profit }))} signed /></div><div className="card" style={{ marginBottom: 22 }}><CardToolbar title="Bảng lợi nhuận theo kỳ" hint="Lợi nhuận kỳ = tổng giá trị đơn (trừ đơn hủy) − (số tiền + tiền ship) trong bảng chi, rồi chia cho chủ shop theo tỷ lệ" /><table className="scroll-wrap"><thead><tr><th>Kỳ</th><th>Số đơn</th><th>Doanh thu</th><th>Cọc hàng (mua hàng)</th><th>Chi phí khác</th><th>Lợi nhuận</th>{columns.map((column) => <th key={column.name}>{column.name} ({column.share_bp / 100}%)</th>)}</tr></thead><tbody>{rows.length ? rows.map((row) => { const other = row.expense - row.purchase; return <tr key={row.label}><td><strong>{row.label}</strong></td><td>{row.count || '—'}</td><td className="num">{money(row.revenue)}</td><td className="num">{row.purchase ? money(row.purchase) : '—'}</td><td className="num" style={{ color: 'var(--himo-expense)' }}>{other > 0 ? money(other) : '—'}</td><td className="num" style={{ fontWeight: 600, color: row.profit < 0 ? 'var(--himo-danger)' : undefined }}>{money(row.profit)}</td>{row.split.map((part, index) => <td className="num" style={{ color: index % 2 ? 'var(--himo-secondary)' : 'var(--himo-primary)' }} key={part.name || index}>{money(part.amount)}</td>)}</tr>; }) : <EmptyRow colSpan={6 + columns.length}>Chưa có dữ liệu</EmptyRow>}</tbody><tfoot><tr className="tfoot-row"><td>Tổng cộng</td><td>{totals.count}</td><td className="num">{money(totals.revenue)}</td><td className="num">{money(totals.purchase)}</td><td className="num">{money(totals.other)}</td><td className="num">{money(totals.profit)}</td>{totals.split.map((amount, index) => <td className="num" key={index}>{money(amount)}</td>)}</tr></tfoot></table></div><div className="card" style={{ marginBottom: 22 }}><CardToolbar title="Lãi theo từng đơn" count={`${inScope.length}`} hint={`Cả năm ${selectedYear}. Bấm vào một đơn để xem chi tiết.`} /><table className="scroll-wrap desktop-only-table"><thead><tr><th>Đơn</th><th>Khách hàng</th><th>Doanh thu</th><th>Giá vốn</th><th>Lãi đơn</th><th>Biên lãi</th></tr></thead><tbody>{pagedOrders.length ? pagedOrders.map((order) => <tr key={order.id} style={{ cursor: 'pointer' }} onClick={() => onOpen({ type: 'detail', order })}><td><strong>{order.code}</strong><div className="muted" style={{ fontSize: 11.5 }}>{fmtDate(order.order_date)}</div></td><td>{order.customer_name}</td><td className="num">{money(order.revenue_amount)}</td><td className="num">{order.has_cost ? money(order.cost_amount) : <span className="chip warn">Chưa nhập</span>}</td><td className="num" style={{ fontWeight: 700, color: order.profit_amount < 0 ? 'var(--himo-danger)' : 'var(--himo-profit)' }}>{order.has_cost ? money(order.profit_amount) : '—'}</td><td>{order.margin_pct == null ? '—' : `${order.margin_pct}%`}</td></tr>) : <EmptyRow colSpan={6}>Không có đơn phù hợp</EmptyRow>}</tbody></table>
  <div className="mobile-data-cards">
    {pagedOrders.length ? pagedOrders.map((order) => (
      <div className="mcard tappable" key={`mpo-${order.id}`} onClick={() => onOpen({ type: 'detail', order })}>
        <div className="mcard-top">
          <div><strong className="moc-code">{order.code}</strong> <span className="moc-date">· {fmtDate(order.order_date)}</span></div>
          <div className="mcard-amt num" style={{ color: !order.has_cost ? 'var(--himo-text-muted)' : order.profit_amount < 0 ? 'var(--himo-danger)' : 'var(--himo-profit)' }}>
            {order.has_cost ? `${order.profit_amount >= 0 ? '+' : ''}${money(order.profit_amount)}` : 'Chưa nhập vốn'}
          </div>
        </div>
        <div className="mcard-title">{order.customer_name}</div>
        <div className="mcard-foot">
          <div className="mcard-meta">
            <span className="num">DT {money(order.revenue_amount)}</span>
            {order.has_cost && <span className="num">· Vốn {money(order.cost_amount)}</span>}
          </div>
          {order.margin_pct != null && <span className={`chip${order.profit_amount < 0 ? ' danger' : ' profit'}`}>Biên {order.margin_pct}%</span>}
        </div>
      </div>
    )) : <div className="empty-note">Không có đơn phù hợp</div>}
  </div>
  <Pagination total={inScope.length} page={orderPage} pageSize={orderPageSize} onPage={setOrderPage} onPageSize={setOrderPageSize} unit="đơn hàng" /><div style={{ padding: '14px 18px', borderTop: '1px solid var(--himo-border)', fontSize: 13, color: 'var(--himo-text-secondary)', lineHeight: 1.8 }}>Doanh thu <b>{money(inScope.reduce((sum, order) => sum + order.revenue_amount, 0))}</b> − giá vốn gắn đơn <b>{money(inScope.reduce((sum, order) => sum + order.cost_amount, 0))}</b> = lợi nhuận đối chiếu <b>{money(inScope.reduce((sum, order) => sum + order.revenue_amount - order.cost_amount, 0))}</b></div></div><div className="tax-note" style={{ marginTop: 0 }}><i className="fas fa-circle-info" />Giá vốn của một đơn là các khoản chi trong Bảng chi được gắn với đơn đó (không tính trùng). Chi phí chung chưa gắn đơn được trừ riêng ở dòng đối chiếu bên dưới bảng.</div></section>;
}

export function TaxTab({ years, selectedYear, setSelectedYear }) {
  const [type, setType] = useState('household');
  const [industry, setIndustry] = useState('goods');
  const [extra, setExtra] = useState('');
  const [result, setResult] = useState(null);
  useEffect(() => { let cancelled = false; const params = new URLSearchParams({ year: selectedYear, regime: type, extra_deduction: String(Math.max(0, Math.round(parseMoney(extra)))) }); const rates = { goods: [1, .5], service: [5, 2], production: [3, 1.5], other: [2, 1] }; if (type === 'household') { params.set('vat_rate', String(rates[industry][0] / 100)); params.set('pit_rate', String(rates[industry][1] / 100)); } api('GET', `/api/reports/tax?${params}`).then((response) => { if (!cancelled) setResult(response.data); }).catch((error) => { if (!cancelled) setResult({ error: error.message }); }); return () => { cancelled = true; }; }, [selectedYear, type, industry, extra]);
  return <section className="section active"><div className="dash-controls"><div className="lbl-inline"><i className="fas fa-calendar-check" /> Tính thuế cho năm</div><select className="year-select" value={selectedYear} onChange={(event) => setSelectedYear(event.target.value)}>{years.map((year) => <option key={year} value={year}>Năm {year}</option>)}</select></div><div className="tax-grid"><div className="panel"><h3>Loại hình kinh doanh</h3><div className="panel-sub">Chọn loại hình để áp đúng công thức tính thuế</div><div className="form-group"><label>Hình thức</label><select value={type} onChange={(event) => setType(event.target.value)}><option value="household">Hộ kinh doanh / cá nhân kinh doanh</option><option value="company">Doanh nghiệp (công ty)</option></select></div><div className="form-group" hidden={type !== 'household'}><label>Ngành nghề (áp dụng cho hộ kinh doanh)</label><select value={industry} onChange={(event) => setIndustry(event.target.value)}><option value="goods">Phân phối, cung cấp hàng hóa (GTGT 1% · TNCN 0,5%)</option><option value="service">Dịch vụ, xây dựng không bao thầu vật liệu (GTGT 5% · TNCN 2%)</option><option value="production">Sản xuất, vận tải, dịch vụ gắn hàng hóa, xây dựng có bao thầu vật liệu (GTGT 3% · TNCN 1,5%)</option><option value="other">Hoạt động kinh doanh khác (GTGT 2% · TNCN 1%)</option></select><div className="hint">HIMO bán quần áo/phụ kiện nên mặc định chọn "Phân phối, cung cấp hàng hóa"</div></div><div className="form-group"><label>Chi phí được trừ khác (ngoài giá vốn hàng, nếu có)</label><div className="money-input-wrap"><input type="text" inputMode="numeric" value={fmtNumber(extra)} onChange={(event) => setExtra(event.target.value.replace(/\D/g, ''))} placeholder="0" /><span className="money-suffix">vnd</span></div><div className="hint">Dùng khi tính theo lợi nhuận thực tế</div></div></div><div className="panel"><h3>Kết quả ước tính thuế phải nộp</h3><div className="panel-sub">Dựa trên doanh thu và chi phí ghi nhận trong năm đã chọn</div>{result?.error ? <div className="empty-note">{result.error}</div> : result ? <TaxResult data={result} year={selectedYear} /> : <div className="empty-note">Đang tính…</div>}<div className="tax-note"><i className="fas fa-circle-info" />Đây là công cụ ước tính tham khảo theo quy định thuế hiện hành, không phải tư vấn thuế chính thức.</div></div></div></section>;
}

function TaxResult({ data, year }) {
  if (data.regime === 'household') {
    return <><div className="tax-row"><span className="k">Doanh thu năm {year}</span><span className="v num">{money(data.revenue)}</span></div><div className="tax-row"><span className="k">Ngưỡng miễn thuế hộ kinh doanh (2026)</span><span className="v num">{money(data.exempt_threshold)}</span></div>{data.exempt ? <><div className="tax-free-badge"><i className="fas fa-circle-check" />Doanh thu trong ngưỡng miễn thuế — không phải nộp thuế GTGT và thuế TNCN cho năm này</div><div className="tax-row" style={{ marginTop: 10 }}><span className="k">Còn cách ngưỡng</span><span className="v num">{money(data.remaining_to_threshold)}</span></div></> : <><div className="tax-row"><span className="k">Thuế GTGT ({(data.vat_rate * 100).toFixed(2)}% × toàn bộ doanh thu)</span><span className="v num">{money(data.vat)}</span></div><div className="tax-row"><span className="k">Thuế TNCN ({(data.pit_rate * 100).toFixed(2)}% × phần doanh thu vượt ngưỡng)</span><span className="v num">{money(data.pit)}</span></div><div className="tax-row total"><span className="k">Tổng thuế ước tính phải nộp</span><span className="v num">{money(data.tax_total)}</span></div></>}</>;
  }
  return <div><div className="tax-row"><span className="k">Doanh thu năm {year}</span><span className="v num">{money(data.revenue)}</span></div><div className="tax-row"><span className="k">Chi phí được trừ (bảng chi{data.extra_deduction ? ' + khoản trừ thêm' : ''})</span><span className="v num">{money(data.expense_total + data.extra_deduction)}</span></div><div className="tax-row"><span className="k">Thu nhập chịu thuế</span><span className="v num">{money(data.taxable_income)}</span></div><div className="tax-row"><span className="k">Thuế suất áp dụng (theo mức doanh thu)</span><span className="v">{(data.rate * 100).toFixed(2)}%</span></div><div className="tax-row total"><span className="k">Thuế TNDN ước tính phải nộp</span><span className="v num">{money(data.tax_total)}</span></div></div>;
}

export function AccountsTab({ users, currentUser, onOpen, onAction }) {
  return (
    <section className="section active">
      <div className="card">
        <CardToolbar
          title="Tài khoản người dùng"
          count={users.length}
          hint={'Người tự đăng ký ở trạng thái "Chờ duyệt" và chỉ đăng nhập được sau khi bạn bấm Duyệt (vai trò: nhân viên)'}
        />
        <table className="scroll-wrap desktop-only-table">
          <thead>
            <tr><th>Tên</th><th>Email / đăng nhập</th><th>SĐT</th><th>Vai trò</th><th>Trạng thái</th><th>Ngày tạo</th><th /></tr>
          </thead>
          <tbody>
            {users.length ? users.map((user) => {
              const isMe = user.id === currentUser?.id;
              return (
                <tr key={user.id}>
                  <td><strong>{user.full_name || user.username}</strong></td>
                  <td>
                    {user.email || user.username}
                    {!user.email && <> <span className="chip warn">chưa có email</span></>}
                  </td>
                  <td>{user.phone || '—'}</td>
                  <td>{user.role === 'owner' ? 'Chủ shop' : 'Nhân viên'}</td>
                  <td>
                    <span className={`stamp ${user.pending ? 'wait' : user.active ? 'ok' : 'neutral'}`}>
                      {user.pending ? 'Chờ duyệt' : user.active ? 'Hoạt động' : 'Đã khóa'}
                    </span>
                  </td>
                  <td>{fmtDate(user.created_at?.slice(0, 10))}</td>
                  <td>
                    <div className="row-actions">
                      {user.pending ? (
                        <>
                          <button className="btn btn-gold btn-sm" type="button" onClick={() => onAction({ type: 'approveUser', user })}>
                            <i className="fas fa-check" />Duyệt
                          </button>
                          <button className="btn btn-danger btn-sm" type="button" onClick={() => onAction({ type: 'rejectUser', user })}>
                            <i className="fas fa-xmark" />Từ chối
                          </button>
                        </>
                      ) : isMe ? (
                        <span className="muted">Bạn</span>
                      ) : user.role === 'owner' ? (
                        <span className="muted" title="Hai chủ shop ngang quyền: mỗi người tự quản tài khoản của mình">Chủ shop · ngang quyền</span>
                      ) : user.active ? (
                        <>
                          <button className="btn btn-outline btn-sm" type="button" onClick={() => onAction({ type: 'toggleUser', user })}>
                            <i className="fas fa-lock" />Khóa
                          </button>
                          <button className="btn btn-outline btn-sm" type="button" title="Đưa người này lên làm chủ shop, thay một ghế (cần chủ còn lại duyệt)" onClick={() => onOpen({ type: 'handover', targetUser: user })}>
                            <i className="fas fa-key" />Bàn giao ghế chủ
                          </button>
                        </>
                      ) : (
                        <button className="btn btn-outline btn-sm" type="button" onClick={() => onAction({ type: 'toggleUser', user })}>
                          <i className="fas fa-lock-open" />Mở khóa
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            }) : <EmptyRow colSpan={7}>Chưa có tài khoản</EmptyRow>}
          </tbody>
        </table>
        <div className="mobile-data-cards">
          {users.length ? users.map((user) => {
            const isMe = user.id === currentUser?.id;
            return (
              <div className="mcard" key={`mu-${user.id}`}>
                <div className="mcard-top">
                  <div className="mcard-title">
                    <span>{user.full_name || user.username}</span>
                    <span className="role-tag">{user.role === 'owner' ? 'Chủ shop' : 'Nhân viên'}</span>
                  </div>
                  <span className={`stamp ${user.pending ? 'wait' : user.active ? 'ok' : 'neutral'}`}>
                    {user.pending ? 'Chờ duyệt' : user.active ? 'Hoạt động' : 'Đã khóa'}
                  </span>
                </div>
                <div className="mcard-meta">
                  <span><i className="fas fa-envelope" /> {user.email || user.username}</span>
                  {user.phone && <span><i className="fas fa-phone" /> {user.phone}</span>}
                </div>
                <div className="mcard-foot">
                  <span className="muted">Tạo {fmtDate(user.created_at?.slice(0, 10))}</span>
                  <div className="row-actions">
                    {user.pending ? (
                      <>
                        <button className="btn btn-gold btn-sm" type="button" onClick={() => onAction({ type: 'approveUser', user })}><i className="fas fa-check" />Duyệt</button>
                        <button className="btn btn-danger btn-sm" type="button" onClick={() => onAction({ type: 'rejectUser', user })}><i className="fas fa-xmark" />Từ chối</button>
                      </>
                    ) : isMe ? (
                      <span className="chip">Bạn</span>
                    ) : user.role === 'owner' ? (
                      <span className="muted">Ngang quyền</span>
                    ) : user.active ? (
                      <>
                        <button className="btn btn-outline btn-sm" type="button" onClick={() => onAction({ type: 'toggleUser', user })}><i className="fas fa-lock" />Khóa</button>
                        <button className="btn btn-outline btn-sm" type="button" onClick={() => onOpen({ type: 'handover', targetUser: user })}><i className="fas fa-key" />Bàn giao</button>
                      </>
                    ) : (
                      <button className="btn btn-outline btn-sm" type="button" onClick={() => onAction({ type: 'toggleUser', user })}><i className="fas fa-lock-open" />Mở khóa</button>
                    )}
                  </div>
                </div>
              </div>
            );
          }) : <div className="empty-note">Chưa có tài khoản</div>}
        </div>
      </div>
    </section>
  );
}

export function TransparencyTab({ owners, settings, changes, users, auditRefreshKey, onAction }) {
  const [shares, setShares] = useState(owners.map((owner) => ({ ...owner })));
  const thresholdVal = settings?.settings?.withdrawal_approval_over;
  const [mode, setMode] = useState(() => (thresholdVal == null ? 'off' : Number(thresholdVal) === 0 ? 'all' : 'over'));
  const [amount, setAmount] = useState(() => (thresholdVal != null && Number(thresholdVal) > 0 ? String(thresholdVal) : ''));

  const [verify, setVerify] = useState(null);
  const [verifying, setVerifying] = useState(false);
  const [auditUser, setAuditUser] = useState('');
  const [auditGroup, setAuditGroup] = useState('');
  const [auditQuery, setAuditQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [auditRows, setAuditRows] = useState([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditLoading, setAuditLoading] = useState(false);

  const runVerify = async () => {
    setVerifying(true);
    try {
      const res = await api('GET', '/api/audit/verify');
      setVerify(res.data);
    } catch { /* ignore */ } finally {
      setVerifying(false);
    }
  };

  useEffect(() => {
    runVerify();
  }, [auditRefreshKey]);

  useEffect(() => setShares(owners.map((owner) => ({ ...owner }))), [owners]);
  useEffect(() => {
    setMode(thresholdVal == null ? 'off' : Number(thresholdVal) === 0 ? 'all' : 'over');
    setAmount(thresholdVal != null && Number(thresholdVal) > 0 ? String(thresholdVal) : '');
  }, [thresholdVal]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(auditQuery.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [auditQuery]);

  const fetchAudit = async (offset = 0, append = false) => {
    setAuditLoading(true);
    try {
      const params = new URLSearchParams({ limit: '50', offset: String(offset) });
      if (auditUser) params.set('user_id', auditUser);
      if (auditGroup) params.set('group', auditGroup);
      if (debouncedQuery) params.set('q', debouncedQuery);
      const res = await api('GET', `/api/audit?${params}`);
      const data = res.data || [];
      setAuditTotal(res.meta?.total ?? data.length);
      setAuditRows((prev) => (append ? [...prev, ...data] : data));
    } catch {
      if (!append) { setAuditRows([]); setAuditTotal(0); }
    } finally {
      setAuditLoading(false);
    }
  };

  useEffect(() => {
    fetchAudit(0, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auditUser, auditGroup, debouncedQuery, auditRefreshKey]);

  const integrity = verify?.ok !== false;
  return (
    <section className="section active">
      <div className={`tr-banner ${integrity ? 'ok' : 'bad'}`}>
        <i className={`fas ${integrity ? 'fa-shield-halved' : 'fa-triangle-exclamation'}`} />
        <div style={{ flex: 1 }}>
          <strong>{verifying ? 'Đang kiểm tra chuỗi nhật ký…' : integrity ? 'Nhật ký toàn vẹn' : 'Nhật ký cần kiểm tra'}</strong>
          <div className="tr-sub">
            {integrity ? `Chuỗi nhật ký đang khớp · mã neo ${verify?.head_short || '—'}` : 'Phát hiện vấn đề trong chuỗi băm nhật ký.'}
          </div>
        </div>
        <button className="btn btn-outline btn-sm" type="button" disabled={verifying} onClick={runVerify}>
          <i className={`fas ${verifying ? 'fa-spinner fa-spin' : 'fa-rotate'}`} />Kiểm tra lại
        </button>
      </div>

      <div className="grid-2" style={{ marginBottom: 18 }}>
        <ChangeCard title="Chờ bạn duyệt" changes={changes.waiting_for_me} onAction={onAction} waiting />
        <ChangeCard title="Đề nghị của bạn đang chờ" changes={changes.mine_pending} onAction={onAction} />
      </div>

      {changes.recent?.length > 0 && (
        <div className="card" style={{ marginBottom: 18 }}>
          <CardToolbar title="Đề nghị đã xử lý gần đây" count={changes.recent.length} hint="Lưu lại đầy đủ ai đề nghị, ai duyệt hoặc từ chối kèm lý do" />
          <div className="tr-list">
            {changes.recent.map((change) => {
              const statusMeta = {
                approved: { label: 'Đã duyệt', cls: 'ok' },
                rejected: { label: 'Đã từ chối', cls: 'block' },
                cancelled: { label: 'Đã rút lại', cls: 'neutral' },
                expired: { label: 'Hết hạn', cls: 'neutral' },
              }[change.status] || { label: change.status, cls: 'neutral' };
              const details = Array.isArray(change.details) ? change.details : [];
              return (
                <div className="tr-item" key={change.id}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <div className="t">{change.title || change.kind}</div>
                    <span className={`stamp ${statusMeta.cls}`}>{statusMeta.label}</span>
                  </div>
                  <div className="by">
                    Đề nghị bởi <strong>{change.proposer || 'Người dùng'}</strong> · {fmtDateTime(change.created_at)}
                    {change.decider ? <> · Xử lý bởi <strong>{change.decider}</strong> ({fmtDateTime(change.decided_at)})</> : null}
                  </div>
                  {details.length > 0 && <ul>{details.map((line, idx) => <li key={idx}>{line}</li>)}</ul>}
                  {change.note && <div className="tr-sub">Lý do: <strong>{change.note}</strong></div>}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="card" style={{ marginBottom: 18 }}>
        <CardToolbar title="Cài đặt chung — cần cả hai chủ đồng ý" hint="Bạn gửi đề nghị, chủ còn lại duyệt thì mới áp dụng. Không ai đổi được một mình." />
        <div className="tr-form">
          <div className="tr-form-block">
            <div className="tr-form-title">Tỷ lệ chia lợi nhuận</div>
            <div className="tr-shares">
              {shares.map((owner) => (
                <div className="tr-share-row" key={owner.id}>
                  <span>{owner.name}</span>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.5"
                    value={owner.share_bp / 100}
                    onChange={(event) => setShares(shares.map((item) => (item.id === owner.id ? { ...item, share_bp: Math.round(Number(event.target.value) * 100) } : item)))}
                  /> %
                </div>
              ))}
            </div>
            <div className="hint">Tổng phải bằng 100%.</div>
          </div>
          <div className="tr-form-block">
            <div className="tr-form-title">Rút quỹ cần chủ còn lại duyệt</div>
            <select value={mode} onChange={(event) => setMode(event.target.value)}>
              <option value="off">Tắt — rút quỹ không cần duyệt</option>
              <option value="over">Chỉ khi một lần rút lớn hơn mức…</option>
              <option value="all">Mọi lần rút đều cần duyệt</option>
            </select>
            {mode === 'over' && (
              <div className="money-input-wrap" style={{ marginTop: 8 }}>
                <input
                  type="text"
                  inputMode="numeric"
                  value={fmtNumber(amount)}
                  onChange={(event) => setAmount(event.target.value.replace(/\D/g, ''))}
                  placeholder="5.000.000"
                />
                <span className="money-suffix">vnd</span>
              </div>
            )}
            <div className="hint">Lần rút vượt mức sẽ thành đề nghị; chủ còn lại duyệt xong tiền mới được rút.</div>
          </div>
          <div className="tr-form-actions">
            <button className="btn btn-gold" type="button" onClick={() => onAction({ type: 'saveSettings', shares, mode, amount })}>
              <i className="fas fa-paper-plane" />Gửi đề nghị
            </button>
          </div>
        </div>
      </div>

      <div className="card">
        <CardToolbar
          title="Nhật ký hoạt động"
          count={`${auditRows.length}/${auditTotal}`}
          hint="Hai chủ thấy y hệt nhau. Chỉ thêm, không sửa/xóa được; mỗi dòng nối băm với dòng trước."
        >
          <select className="year-select" value={auditUser} onChange={(e) => setAuditUser(e.target.value)}>
            <option value="">Mọi người</option>
            {users.map((user) => <option key={user.id} value={user.id}>{user.full_name || user.username}</option>)}
          </select>
          <select className="year-select" value={auditGroup} onChange={(e) => setAuditGroup(e.target.value)}>
            <option value="">Mọi loại</option>
            <option value="quy">Rút quỹ</option>
            <option value="chiphi">Chi phí</option>
            <option value="don">Đơn hàng</option>
            <option value="khach">Khách &amp; sản phẩm</option>
            <option value="caidat">Cài đặt &amp; duyệt</option>
            <option value="taikhoan">Tài khoản</option>
            <option value="hethong">Hệ thống</option>
          </select>
          <input
            type="text"
            value={auditQuery}
            onChange={(e) => setAuditQuery(e.target.value)}
            placeholder="Tìm trong nhật ký..."
            style={{ minWidth: 170 }}
          />
        </CardToolbar>
        <table className="scroll-wrap desktop-only-table">
          <thead>
            <tr><th>Thời gian</th><th>Người thực hiện</th><th>Việc đã làm</th><th>Mã</th></tr>
          </thead>
          <tbody>
            {auditRows.length ? auditRows.map((row) => (
              <tr key={row.id}>
                <td style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(row.at)}</td>
                <td className="audit-who">{row.actor}</td>
                <td className="wrap">
                  {row.text}
                  {row.sensitive && <> <span className="chip warn" title="Việc quan trọng: chủ còn lại được báo qua email">quan trọng</span></>}
                </td>
                <td className="audit-hash" title={`Mã băm đầy đủ: ${row.hash}`}>#{row.id} · {(row.hash || '').slice(0, 8)}</td>
              </tr>
            )) : (
              <EmptyRow colSpan={4}>{auditLoading ? 'Đang tải nhật ký…' : 'Không có dòng nhật ký phù hợp'}</EmptyRow>
            )}
          </tbody>
        </table>
        <div className="mobile-data-cards">
          {auditRows.length ? auditRows.map((row) => (
            <div className={`mcard${row.sensitive ? ' warn-border' : ''}`} key={`ma-${row.id}`}>
              <div className="mcard-top">
                <div className="mcard-title">
                  <span>{row.actor}</span>
                  {row.sensitive && <span className="chip warn">quan trọng</span>}
                </div>
                <span className="audit-hash">#{row.id} · {(row.hash || '').slice(0, 8)}</span>
              </div>
              <div className="mcard-desc">{row.text}</div>
              <div className="mcard-meta">{fmtDateTime(row.at)}</div>
            </div>
          )) : <div className="empty-note">{auditLoading ? 'Đang tải nhật ký…' : 'Không có dòng nhật ký phù hợp'}</div>}
        </div>
        {auditRows.length < auditTotal && (
          <div style={{ padding: '12px 18px', textAlign: 'center', borderTop: '1px solid var(--himo-border)' }}>
            <button className="btn btn-outline btn-sm" type="button" disabled={auditLoading} onClick={() => fetchAudit(auditRows.length, true)}>
              {auditLoading ? 'Đang tải…' : 'Xem thêm'}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

function ChangeCard({ title, changes = [], onAction, waiting }) {
  return (
    <div className="card">
      <CardToolbar title={title} count={changes.length} />
      <div className="tr-list">
        {changes.length ? changes.map((change) => {
          const details = Array.isArray(change.details) ? change.details : [];
          return (
            <div className="tr-item" key={change.id}>
              <div className="t">{change.title || change.kind || 'Đề nghị thay đổi'}</div>
              <div className="by">
                {change.proposer || 'Người dùng'} · {fmtDateTime(change.created_at)}
                {change.expires_at ? ` · hết hạn ${fmtDate(change.expires_at.slice(0, 10))}` : ''}
              </div>
              {details.length > 0 && (
                <ul>
                  {details.map((line, idx) => <li key={idx}>{line}</li>)}
                </ul>
              )}
              <div className="acts">
                {waiting ? (
                  <>
                    <button className="btn btn-gold btn-sm" type="button" onClick={() => onAction({ type: 'approveChange', change })}>
                      <i className="fas fa-check" />Duyệt
                    </button>
                    <button className="btn btn-danger btn-sm" type="button" onClick={() => onAction({ type: 'rejectChange', change })}>
                      <i className="fas fa-xmark" />Từ chối
                    </button>
                  </>
                ) : (
                  <button className="btn btn-outline btn-sm" type="button" onClick={() => onAction({ type: 'cancelChange', change })}>
                    <i className="fas fa-rotate-left" />Rút lại
                  </button>
                )}
              </div>
            </div>
          );
        }) : <div className="empty-note">Không có đề nghị</div>}
      </div>
    </div>
  );
}
