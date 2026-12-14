import React, { useEffect, useMemo, useState } from 'react';
import { Chart } from './Dashboard.jsx';
import { addDays, KIND_COLOR, mondayOf, STATUS, customerAddress, daysBetween, fmtDate, isClosed, money, normalizePhone, normalizeVN, todayISO, yearOf } from '../utils.js';

export function Pagination({ total, page, pageSize, onPage, onPageSize, unit = 'mục' }) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  if (total <= 10 && pageSize >= total) return null;
  const start = total === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const end = Math.min(total, safePage * pageSize);

  const pages = [];
  const winStart = Math.max(1, safePage - 1);
  const winEnd = Math.min(totalPages, safePage + 1);
  if (winStart > 1) pages.push(1);
  if (winStart > 2) pages.push('…');
  for (let p = winStart; p <= winEnd; p += 1) pages.push(p);
  if (winEnd < totalPages - 1) pages.push('…');
  if (winEnd < totalPages) pages.push(totalPages);

  return (
    <div className="pager-bar">
      <div className="pager-info">
        Hiển thị <strong>{start}–{end}</strong> / <strong>{total}</strong> {unit}
      </div>
      <div className="pager-controls">
        <select
          className="pager-size"
          aria-label="Số dòng mỗi trang"
          value={pageSize}
          onChange={(e) => { onPageSize(Number(e.target.value)); onPage(1); }}
        >
          {[10, 15, 30, 50, 100].map((n) => <option key={n} value={n}>{n} / trang</option>)}
        </select>
        <div className="pager-btns">
          <button type="button" className="pager-btn" disabled={safePage <= 1} onClick={() => onPage(safePage - 1)} aria-label="Trang trước">
            <i className="fas fa-chevron-left" />
          </button>
          {pages.map((p, idx) => (
            p === '…'
              ? <span key={`dots-${idx}`} className="pager-dots">…</span>
              : <button key={p} type="button" className={`pager-btn${p === safePage ? ' active' : ''}`} onClick={() => onPage(p)}>{p}</button>
          ))}
          <button type="button" className="pager-btn" disabled={safePage >= totalPages} onClick={() => onPage(safePage + 1)} aria-label="Trang sau">
            <i className="fas fa-chevron-right" />
          </button>
        </div>
      </div>
    </div>
  );
}

function VipBadge({ visible, threshold }) {
  return visible ? <span className="vip-badge" title={`Khách VIP — tổng đơn từ ${money(threshold)} trở lên`}><i className="fas fa-crown" />VIP</span> : null;
}

export function EmptyRow({ colSpan, children }) {
  return <tr><td colSpan={colSpan}><div className="empty-note">{children}</div></td></tr>;
}

export function CardToolbar({ title, count, children, hint }) {
  return <div className="card-toolbar"><div><h2>{title} {count !== undefined && <span className="count">({count})</span>}</h2>{hint && <div className="hint" style={{ margin: 0 }}>{hint}</div>}</div><div className="toolbar-actions">{children}</div></div>;
}

function orderMatches(order, raw) {
  const query = (raw || '').trim();
  if (!query) return true;
  const normalized = normalizeVN(query);
  const phone = normalizePhone(query);
  const haystack = normalizeVN([order.code, order.customer_name, order.customer_ig, order.items_text, order.shipping_address, order.recipient_name].join(' | '));
  return haystack.includes(normalized) || (phone && normalizePhone(order.customer_phone).includes(phone));
}

function orderFilterMatches(order, filter) {
  if (!filter) return true;
  if (filter === 'block') return !isClosed(order) && order.amount_due > 0;
  if (filter === 'pending_withdraw') return !isClosed(order) && order.todo?.includes('withdraw_fund');
  if (filter === 'no_cost') return !isClosed(order) && !order.has_cost;
  if (filter === 'wait') return order.todo?.includes('create_shipment');
  if (filter === 'ok') return order.status === 'shipping' || order.status === 'delivered';
  if (filter === 'closed') return isClosed(order);
  return true;
}

function CostCell({ order }) {
  if (!order.has_cost) return <span className="chip warn">Chưa nhập giá vốn</span>;
  const loss = order.profit_amount < 0;
  return <><div>Vốn {money(order.cost_amount)}</div><div style={{ color: loss ? 'var(--himo-danger)' : 'var(--himo-profit)', fontWeight: 700 }}>{order.profit_amount >= 0 ? '+' : ''}{money(order.profit_amount)}</div><div className="muted">Biên {order.margin_pct}%</div></>;
}

export function OrdersTab({ orders, customers, threshold, isOwner, onOpen, onAction }) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('');
  const [periodFilter, setPeriodFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  const periods = useMemo(() => [...new Set(orders.map((o) => o.period).filter(Boolean))].sort().reverse(), [orders]);
  const rows = useMemo(
    () => orders.filter((order) => (!periodFilter || order.period === periodFilter) && orderMatches(order, search) && orderFilterMatches(order, filter)),
    [orders, search, filter, periodFilter],
  );
  useEffect(() => setPage(1), [search, filter, periodFilter]);
  const pagedRows = useMemo(() => rows.slice((page - 1) * pageSize, page * pageSize), [rows, page, pageSize]);

  return (
    <section className="section active">
      <div className="card">
        <CardToolbar title="Danh sách đơn hàng" count={`${rows.length}/${orders.length}`}>
          <div className="search-box wide"><i className="fas fa-search" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm khách, IG, sản phẩm, mã đơn..." autoComplete="off" /></div>
          {periods.length > 1 && (
            <select className="filter" value={periodFilter} onChange={(event) => setPeriodFilter(event.target.value)}>
              <option value="">Tất cả các tháng</option>
              {periods.map((p) => <option key={p} value={p}>Tháng {Number(p.slice(5, 7))}/{p.slice(0, 4)}</option>)}
            </select>
          )}
          <select className="filter" value={filter} onChange={(event) => setFilter(event.target.value)}>
            <option value="">Tất cả trạng thái</option>
            <option value="block">Chưa đủ tiền</option>
            {isOwner && <><option value="pending_withdraw">Chờ rút cọc</option><option value="no_cost">Chưa nhập giá vốn</option></>}
            <option value="wait">Chờ tạo vận đơn</option><option value="ok">Đã gửi</option><option value="closed">Đã hủy / bỏ cọc</option>
          </select>
          {isOwner && <button className="btn btn-outline" type="button" onClick={() => onOpen({ type: 'import' })}><i className="fas fa-file-import" />Nhập Excel</button>}
          <button className="btn btn-gold" type="button" onClick={() => onOpen({ type: 'order' })}><i className="fas fa-plus" />Thêm đơn</button>
        </CardToolbar>
        <table className="scroll-wrap orders-desktop-table"><thead><tr><th>Đơn</th><th>Khách hàng</th><th>Sản phẩm</th><th>Thanh toán</th>{isOwner && <th>Giá vốn / Lãi</th>}<th>Trạng thái</th><th>Việc cần làm</th><th /></tr></thead>
          <tbody>{pagedRows.length ? pagedRows.map((order) => { const status = STATUS[order.status] || STATUS.deposited; const customer = customers.find((item) => item.id === order.customer_id); const percent = order.total_amount > 0 ? Math.min(100, Math.round((order.received_amount / order.total_amount) * 100)) : 0; return <tr key={order.id}>
            <td><strong>{order.code}</strong><div style={{ fontSize: 11.5, color: 'var(--himo-text-muted)' }}>{fmtDate(order.order_date)}</div></td>
            <td className="cust-cell"><div className="name">{order.customer_name}<VipBadge visible={customer?.is_vip} threshold={threshold} /></div><div className="ig">{order.customer_ig ? `@${order.customer_ig}` : ''}{order.customer_ig && order.customer_phone ? ' · ' : ''}{order.customer_phone || ''}</div></td>
            <td className="wrap" style={{ maxWidth: 240 }}>{order.items_text}{order.recipient_name && <div className="muted" style={{ fontSize: 11.5 }}>Nhận: {order.recipient_name}</div>}</td>
            <td><div className="pay-bar"><span style={{ width: `${percent}%` }} /></div><div className="pay-txt">{money(order.received_amount)} / {money(order.total_amount)}</div><div className="pay-txt">Cọc {money(order.deposit_amount)}{order.balance_amount ? ` · COD ${money(order.balance_amount)}` : ''}</div>{!isClosed(order) && order.amount_due > 0 && <div className="remain-due" style={{ fontSize: 11.5, marginTop: 2 }}>Còn thiếu {money(order.amount_due)}</div>}</td>
            {isOwner && <td><CostCell order={order} /></td>}
            <td><span className={`stamp ${status.cls}`}>{status.label}</span>{!isClosed(order) && order.status !== 'delivered' && <div className="chip-row">{isOwner && order.todo?.includes('withdraw_fund') && <span className="chip info">Chờ rút</span>}{order.todo?.includes('create_shipment') && <span className="chip warn">Chờ vận đơn</span>}</div>}</td>
            <td>{isClosed(order) ? <span className="muted">—</span> : <div className="action-stack">{order.status === 'deposited' && <button className="btn btn-outline btn-sm" type="button" onClick={() => onOpen({ type: 'status', order })}><i className="fas fa-cart-shopping" />Đã order hàng</button>}{order.status === 'ordered' && (order.todo?.includes('create_shipment') ? <button className="btn btn-outline btn-sm" type="button" onClick={() => onOpen({ type: 'shipment', order })}><i className="fas fa-truck-fast" />Tạo vận đơn</button> : <button className="btn btn-outline btn-sm" type="button" onClick={() => onOpen({ type: 'status', order })}><i className="fas fa-truck-fast" />Đang giao</button>)}{order.status === 'shipping' && (order.is_fully_paid ? <button className="btn btn-outline btn-sm" type="button" onClick={() => onOpen({ type: 'status', order })}><i className="fas fa-circle-check" />Đã giao</button> : <button className="btn btn-outline btn-sm" type="button" onClick={() => onOpen({ type: 'payment', order })}><i className="fas fa-money-bill-transfer" />Thu {money(order.amount_due)}</button>)}{isOwner && order.withdrawable_amount > 0 && <button className="btn btn-gold btn-sm" type="button" onClick={() => onOpen({ type: 'withdraw', order })}><i className="fas fa-hand-holding-dollar" />Rút {money(order.withdrawable_amount)}</button>}{order.status === 'delivered' && <span className="muted">Hoàn tất</span>}</div>}</td>
            <td><button className="icon-btn" type="button" title="Xem chi tiết" onClick={() => onOpen({ type: 'detail', order })}><i className="fas fa-eye" /></button></td>
          </tr>; }) : <EmptyRow colSpan={isOwner ? 8 : 7}>Không tìm thấy đơn phù hợp</EmptyRow>}</tbody>
        </table>

        <div className="mobile-order-cards">
          {pagedRows.length ? pagedRows.map((order) => {
            const status = STATUS[order.status] || STATUS.deposited;
            const customer = customers.find((item) => item.id === order.customer_id);
            const percent = order.total_amount > 0 ? Math.min(100, Math.round((order.received_amount / order.total_amount) * 100)) : 0;
            return (
              <div className="moc-card" key={order.id} onClick={() => onOpen({ type: 'detail', order })}>
                <div className="moc-top">
                  <div>
                    <strong className="moc-code">{order.code}</strong>
                    <span className="moc-date"> · {fmtDate(order.order_date)}</span>
                  </div>
                  <span className={`stamp ${status.cls}`}>{status.label}</span>
                </div>
                <div className="moc-cust">
                  <span>{order.customer_name}</span>
                  <VipBadge visible={customer?.is_vip} threshold={threshold} />
                  {order.customer_ig && <span className="muted"> @{order.customer_ig}</span>}
                  {order.customer_phone && <span className="muted"> · {order.customer_phone}</span>}
                </div>
                <div className="moc-items">{order.items_text || '—'}</div>
                <div className="moc-pay">
                  <div className="moc-pay-nums">
                    <span className="num moc-total">{money(order.total_amount)}</span>
                    <span className="muted num">Thu {money(order.received_amount)}</span>
                    {!isClosed(order) && order.amount_due > 0 && <span className="remain-due num">Thiếu {money(order.amount_due)}</span>}
                    {isOwner && order.has_cost && (
                      <span className="num moc-profit" style={{ color: order.profit_amount < 0 ? 'var(--himo-danger)' : 'var(--himo-profit)' }}>
                        Lãi {order.profit_amount >= 0 ? '+' : ''}{money(order.profit_amount)}
                      </span>
                    )}
                  </div>
                  <div className="pay-bar" style={{ width: '100%' }}><span style={{ width: `${percent}%` }} /></div>
                </div>
                <div className="moc-actions" onClick={(e) => e.stopPropagation()}>
                  {!isClosed(order) && order.status === 'deposited' && <button className="btn btn-outline btn-sm" type="button" onClick={() => onOpen({ type: 'status', order })}><i className="fas fa-cart-shopping" />Đã order</button>}
                  {!isClosed(order) && order.status === 'ordered' && (order.todo?.includes('create_shipment')
                    ? <button className="btn btn-outline btn-sm" type="button" onClick={() => onOpen({ type: 'shipment', order })}><i className="fas fa-truck-fast" />Vận đơn</button>
                    : <button className="btn btn-outline btn-sm" type="button" onClick={() => onOpen({ type: 'status', order })}><i className="fas fa-truck-fast" />Đang giao</button>)}
                  {!isClosed(order) && order.status === 'shipping' && (order.is_fully_paid
                    ? <button className="btn btn-outline btn-sm" type="button" onClick={() => onOpen({ type: 'status', order })}><i className="fas fa-circle-check" />Đã giao</button>
                    : <button className="btn btn-outline btn-sm" type="button" onClick={() => onOpen({ type: 'payment', order })}><i className="fas fa-money-bill-transfer" />Thu COD</button>)}
                  {isOwner && !isClosed(order) && order.withdrawable_amount > 0 && <button className="btn btn-gold btn-sm" type="button" onClick={() => onOpen({ type: 'withdraw', order })}><i className="fas fa-hand-holding-dollar" />Rút {money(order.withdrawable_amount)}</button>}
                  <button className="btn btn-outline btn-sm" type="button" style={{ marginLeft: 'auto' }} onClick={() => onOpen({ type: 'detail', order })}>Chi tiết</button>
                </div>
              </div>
            );
          }) : <div className="empty-note">Không tìm thấy đơn phù hợp</div>}
        </div>
        <Pagination total={rows.length} page={page} pageSize={pageSize} onPage={setPage} onPageSize={setPageSize} unit="đơn hàng" />
      </div>
    </section>
  );
}

function customerMatches(customer, raw, orders) {
  const query = (raw || '').trim();
  if (!query) return true;
  const normalized = normalizeVN(query);
  const phone = normalizePhone(query);
  return normalizeVN([customer.full_name, customer.ig_handle, customerAddress(customer.id, orders)].join(' | ')).includes(normalized) || Boolean(phone && normalizePhone(customer.phone).includes(phone));
}

export function CustomersTab({ customers, orders, threshold, isOwner, onOpen }) {
  const [search, setSearch] = useState('');
  const [inactiveOnly, setInactiveOnly] = useState(false);
  const [sort, setSort] = useState('default');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const rows = useMemo(() => {
    const result = customers.filter((customer) => customerMatches(customer, search, orders)).map((customer) => ({ customer, days: customer.last_order_date ? Math.max(0, daysBetween(customer.last_order_date, todayISO())) : null }));
    const [field, direction] = sort === 'default' ? [] : sort.split(':');
    const dir = direction === 'asc' ? 1 : -1;
    const filtered = inactiveOnly ? result.filter((row) => row.customer.is_inactive) : result;
    if (field === 'name') filtered.sort((a, b) => dir * a.customer.full_name.localeCompare(b.customer.full_name, 'vi'));
    else if (field === 'orders') filtered.sort((a, b) => dir * (a.customer.order_count - b.customer.order_count));
    else if (field === 'spent') filtered.sort((a, b) => dir * (a.customer.lifetime_total - b.customer.lifetime_total));
    else if (field === 'lastOrder') filtered.sort((a, b) => (a.days === null && b.days === null ? 0 : a.days === null ? 1 : b.days === null ? -1 : dir * (a.days - b.days)));
    else filtered.sort((a, b) => (inactiveOnly ? (b.days ?? 0) - (a.days ?? 0) : (b.customer.is_vip - a.customer.is_vip) || (b.customer.lifetime_total - a.customer.lifetime_total)));
    return filtered;
  }, [customers, orders, search, inactiveOnly, sort]);
  useEffect(() => setPage(1), [search, inactiveOnly, sort]);
  const pagedRows = useMemo(() => rows.slice((page - 1) * pageSize, page * pageSize), [rows, page, pageSize]);
  const inactiveCount = customers.filter((customer) => customer.is_inactive).length;

  return <section className="section active"><div className="card"><CardToolbar title="Khách hàng" count={`${rows.length}/${customers.length}`}>
    <button type="button" className={`chip-toggle${inactiveOnly ? ' active' : ''}`} onClick={() => setInactiveOnly((value) => !value)}><i className="fas fa-clock-rotate-left" /><span>Lâu không quay lại</span><span className="chip-count">{inactiveCount}</span></button>
    <div className="sort-select-wrap"><i className="fas fa-arrow-down-wide-short sort-select-ico" /><select className="sort-select" value={sort} onChange={(event) => setSort(event.target.value)}><option value="default">Sắp xếp: Mặc định (VIP trước)</option><option value="name:asc">Tên: A → Z</option><option value="name:desc">Tên: Z → A</option><option value="orders:desc">Số đơn: Nhiều → Ít</option><option value="orders:asc">Số đơn: Ít → Nhiều</option><option value="spent:desc">Chi tiêu: Cao → Thấp</option><option value="spent:asc">Chi tiêu: Thấp → Cao</option><option value="lastOrder:asc">Mua gần nhất: Mới → Cũ</option><option value="lastOrder:desc">Mua gần nhất: Lâu chưa quay lại nhất</option></select></div>
    <div className="search-box wide"><i className="fas fa-search" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Gõ tên, IG hoặc số điện thoại..." autoComplete="off" /></div>
  </CardToolbar><table className="scroll-wrap desktop-only-table"><thead><tr><th>Khách hàng</th><th>Instagram</th><th>SĐT</th><th>Địa chỉ</th><th>Số đơn</th><th>Tổng chi tiêu</th><th>Mua gần nhất</th><th>Hạng</th>{isOwner && <th />}</tr></thead><tbody>{pagedRows.length ? pagedRows.map(({ customer, days }) => <tr key={customer.id} className={customer.is_inactive ? 'inactive-row' : ''}>
    <td className="cust-cell"><div className="name">{customer.full_name}<VipBadge visible={customer.is_vip} threshold={threshold} /></div></td><td>{customer.ig_handle ? `@${customer.ig_handle}` : '—'}</td><td>{customer.phone || '—'}</td><td className="addr-cell">{customerAddress(customer.id, orders) || '—'}</td><td>{customer.order_count}</td><td className="num">{money(customer.lifetime_total)}</td><td className="last-order-cell">{customer.last_order_date ? <><div className="lo-date">{fmtDate(customer.last_order_date)}</div><div className={`lo-days ${customer.is_inactive ? 'inactive' : ''}`}>{customer.is_inactive ? '⚠ ' : ''}{days} ngày trước</div></> : <div className="lo-none">Chưa có đơn</div>}</td><td>{customer.is_vip ? <span className="stamp" style={{ color: 'var(--himo-vip)', borderColor: 'var(--himo-vip)', background: 'var(--himo-vip-soft)' }}>VIP</span> : <span className="stamp neutral">Thường <span style={{ color: 'var(--himo-text-muted)' }}>(còn {money(Math.max(threshold - customer.lifetime_total, 0))} để lên VIP)</span></span>}</td>{isOwner && <td><div className="row-actions"><button className="icon-btn" type="button" title="Sửa khách" onClick={() => onOpen({ type: 'customer', customer })}><i className="fas fa-pen" /></button><button className="icon-btn gold" type="button" title="Gộp khách này vào khách khác" onClick={() => onOpen({ type: 'mergeCustomer', customer })}><i className="fas fa-code-merge" /></button></div></td>}
  </tr>) : <EmptyRow colSpan={isOwner ? 9 : 8}>{inactiveOnly ? 'Không có khách hàng nào lâu không quay lại' : `Không tìm thấy khách phù hợp với "${search}"`}</EmptyRow>}</tbody></table>
  <div className="mobile-data-cards">
    {pagedRows.length ? pagedRows.map(({ customer, days }) => {
      const addr = customerAddress(customer.id, orders);
      return (
        <div className={`mcard${customer.is_inactive ? ' warn-border' : ''}`} key={customer.id}>
          <div className="mcard-top">
            <div className="mcard-title">
              <span>{customer.full_name}</span>
              <VipBadge visible={customer.is_vip} threshold={threshold} />
            </div>
            <div className="mcard-amt num">{money(customer.lifetime_total)}</div>
          </div>
          <div className="mcard-meta">
            {customer.ig_handle && <span><i className="fab fa-instagram" /> @{customer.ig_handle}</span>}
            {customer.phone && <a href={`tel:${customer.phone}`} className="mcard-tel"><i className="fas fa-phone" /> {customer.phone}</a>}
          </div>
          {addr && <div className="mcard-desc"><i className="fas fa-location-dot" /> {addr}</div>}
          <div className="mcard-foot">
            <div className="mcard-tags">
              <span className="chip">{customer.order_count} đơn</span>
              {customer.last_order_date ? (
                <span className={`chip${customer.is_inactive ? ' warn' : ''}`}>
                  {customer.is_inactive ? '⚠ ' : ''}{days} ngày trước
                </span>
              ) : <span className="chip">Chưa có đơn</span>}
            </div>
            {isOwner && (
              <div className="row-actions">
                <button className="icon-btn" type="button" title="Sửa khách" onClick={() => onOpen({ type: 'customer', customer })}><i className="fas fa-pen" /></button>
                <button className="icon-btn gold" type="button" title="Gộp khách" onClick={() => onOpen({ type: 'mergeCustomer', customer })}><i className="fas fa-code-merge" /></button>
              </div>
            )}
          </div>
        </div>
      );
    }) : <div className="empty-note">{inactiveOnly ? 'Không có khách hàng nào lâu không quay lại' : `Không tìm thấy khách phù hợp với "${search}"`}</div>}
  </div>
  <Pagination total={rows.length} page={page} pageSize={pageSize} onPage={setPage} onPageSize={setPageSize} unit="khách hàng" /></div></section>;
}

export function ProductsTab({ products, isOwner, onOpen, onAction }) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const pagedProducts = useMemo(() => products.slice((page - 1) * pageSize, page * pageSize), [products, page, pageSize]);
  return (
    <section className="section active">
      <div className="card">
        <CardToolbar title="Danh mục sản phẩm" count={products.length}>
          <button className="btn btn-gold" type="button" onClick={() => onOpen({ type: 'product' })}>
            <i className="fas fa-plus" />Thêm sản phẩm
          </button>
        </CardToolbar>
        <table className="scroll-wrap desktop-only-table">
          <thead>
            <tr><th>Sản phẩm</th><th>Thương hiệu</th><th>Nhóm</th><th>Giá bán tham khảo</th><th>Giá vốn tham khảo</th><th>Biên lợi nhuận</th><th /></tr>
          </thead>
          <tbody>
            {pagedProducts.length ? pagedProducts.map((product) => {
              const margin = product.list_price != null && product.unit_cost != null ? product.list_price - product.unit_cost : null;
              const percent = margin !== null && product.list_price ? Math.round((margin / product.list_price) * 100) : null;
              return (
                <tr key={product.id}>
                  <td>
                    <div className="prod-cell">
                      {product.image_url ? (
                        <button
                          type="button"
                          className="prod-thumb-btn"
                          title="Bấm để xem ảnh lớn"
                          onClick={() => onOpen({ type: 'imagePreview', product })}
                        >
                          <img className="prod-thumb" src={product.image_url} alt={product.name} loading="lazy" />
                        </button>
                      ) : (
                        <div className="prod-thumb-empty" aria-hidden="true"><i className="fas fa-image" /></div>
                      )}
                      <strong>{product.name}</strong>
                    </div>
                  </td>
                  <td>{product.brand || '—'}</td>
                  <td>{product.category || '—'}</td>
                  <td className="num">{product.list_price != null ? money(product.list_price) : '—'}</td>
                  <td className="num">{product.unit_cost != null ? money(product.unit_cost) : '—'}</td>
                  <td className="num" style={{ color: 'var(--himo-profit)', fontWeight: 600 }}>
                    {margin !== null ? <>{money(margin)} <span style={{ color: 'var(--himo-text-muted)', fontWeight: 400 }}>({percent}%)</span></> : '—'}
                  </td>
                  <td>
                    <div className="row-actions">
                      <button className="icon-btn" type="button" title="Sửa sản phẩm / đổi ảnh" onClick={() => onOpen({ type: 'product', product })}>
                        <i className="fas fa-pen" />
                      </button>
                      {isOwner && (
                        <button className="icon-btn danger" type="button" title="Xóa sản phẩm" onClick={() => onAction({ type: 'deleteProduct', product })}>
                          <i className="fas fa-trash" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            }) : (
              <EmptyRow colSpan={7}>Chưa có sản phẩm. Đơn hàng vẫn ghi sản phẩm bằng văn bản tự do, danh mục này là tùy chọn.</EmptyRow>
            )}
          </tbody>
        </table>
        <div className="mobile-data-cards">
          {pagedProducts.length ? pagedProducts.map((product) => {
            const margin = product.list_price != null && product.unit_cost != null ? product.list_price - product.unit_cost : null;
            const percent = margin !== null && product.list_price ? Math.round((margin / product.list_price) * 100) : null;
            return (
              <div className="mcard" key={product.id}>
                <div className="mcard-prod-row">
                  {product.image_url ? (
                    <button type="button" className="prod-thumb-btn mcard-thumb-btn" onClick={() => onOpen({ type: 'imagePreview', product })}>
                      <img className="prod-thumb mcard-thumb" src={product.image_url} alt={product.name} loading="lazy" />
                    </button>
                  ) : (
                    <div className="prod-thumb-empty mcard-thumb" aria-hidden="true"><i className="fas fa-image" /></div>
                  )}
                  <div className="mcard-prod-info">
                    <div className="mcard-title">{product.name}</div>
                    <div className="mcard-meta">
                      {[product.brand, product.category].filter(Boolean).join(' · ') || 'Chưa phân loại'}
                    </div>
                    <div className="mcard-price-row">
                      <span className="num mcard-amt">{product.list_price != null ? money(product.list_price) : 'Chưa có giá'}</span>
                      {product.unit_cost != null && <span className="muted num">Vốn {money(product.unit_cost)}</span>}
                    </div>
                  </div>
                </div>
                <div className="mcard-foot">
                  <div className="mcard-tags">
                    {margin !== null && (
                      <span className="chip profit">Lãi {money(margin)} ({percent}%)</span>
                    )}
                  </div>
                  <div className="row-actions">
                    <button className="icon-btn" type="button" title="Sửa sản phẩm" onClick={() => onOpen({ type: 'product', product })}><i className="fas fa-pen" /></button>
                    {isOwner && (
                      <button className="icon-btn danger" type="button" title="Xóa sản phẩm" onClick={() => onAction({ type: 'deleteProduct', product })}><i className="fas fa-trash" /></button>
                    )}
                  </div>
                </div>
              </div>
            );
          }) : <div className="empty-note">Chưa có sản phẩm. Đơn hàng vẫn ghi sản phẩm bằng văn bản tự do, danh mục này là tùy chọn.</div>}
        </div>
        <Pagination total={products.length} page={page} pageSize={pageSize} onPage={setPage} onPageSize={setPageSize} unit="sản phẩm" />
      </div>
    </section>
  );
}

function periodKey(dateString, mode) {
  if (mode === 'day') return { key: dateString, label: fmtDate(dateString), short: `${dateString.slice(8, 10)}/${dateString.slice(5, 7)}` };
  if (mode === 'week') { const monday = mondayOf(dateString); const sunday = addDays(monday, 6); return { key: monday, label: `${monday.slice(8, 10)}/${monday.slice(5, 7)} – ${sunday.slice(8, 10)}/${sunday.slice(5, 7)}`, short: `${monday.slice(8, 10)}/${monday.slice(5, 7)}` }; }
  if (mode === 'month') { const month = Number(dateString.slice(5, 7)); return { key: dateString.slice(0, 7), label: `Tháng ${month}/${dateString.slice(0, 4)}`, short: `T${month}` }; }
  return { key: dateString.slice(0, 4), label: `Năm ${dateString.slice(0, 4)}`, short: dateString.slice(0, 4) };
}

export function ExpensesTab({ expenses, categories, orders, years, selectedYear, setSelectedYear, isOwner, onOpen, onAction }) {
  const [period, setPeriod] = useState('month');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const total = expenses.reduce((sum, expense) => sum + expense.amount + expense.ship_fee, 0);
  const filtered = category ? expenses.filter((expense) => String(expense.category_id) === category) : expenses;
  useEffect(() => setPage(1), [category]);
  const pagedExpenses = useMemo(() => filtered.slice((page - 1) * pageSize, page * pageSize), [filtered, page, pageSize]);
  const presentCategories = categories.filter((item) => expenses.some((expense) => expense.category_id === item.id));
  const groups = useMemo(() => {
    const dateOf = (expense) => (period === 'day' || period === 'week' ? expense.expense_date : period === 'month' ? `${expense.period}-01` : expense.period);
    const scope = period === 'year' ? expenses : expenses.filter((expense) => yearOf(dateOf(expense)) === selectedYear);
    const result = {};
    if (period === 'month') {
      for (let month = 1; month <= 12; month += 1) {
        const key = periodKey(`${selectedYear}-${String(month).padStart(2, '0')}-01`, 'month');
        result[key.key] = { ...key, total: 0, byCategory: {} };
      }
    }
    scope.forEach((expense) => {
      const key = periodKey(dateOf(expense), period);
      const group = result[key.key] || { ...key, total: 0, byCategory: {} };
      const amount = expense.amount + expense.ship_fee;
      group.total += amount;
      group.byCategory[expense.category_id] = (group.byCategory[expense.category_id] || 0) + amount;
      result[key.key] = group;
    });
    return Object.keys(result).sort().map((key) => result[key]);
  }, [expenses, period, selectedYear]);
  const visibleGroups = period === 'month' ? groups.filter((group) => group.total > 0 || Number(group.key.slice(5, 7)) <= new Date().getMonth() + 1) : groups;
  const periodTotal = visibleGroups.reduce((sum, group) => sum + group.total, 0);
  const categoryTotals = presentCategories.map((item) => ({ item, amount: expenses.filter((expense) => expense.category_id === item.id).reduce((sum, expense) => sum + expense.amount + expense.ship_fee, 0) })).sort((a, b) => b.amount - a.amount);
  const periodLabel = period === 'month' ? 'tháng (kỳ kế toán)' : period === 'day' ? 'ngày chi' : period === 'week' ? 'tuần theo ngày chi' : 'năm';

  return (
    <section className="section active">
      <div className="dash-controls"><div className="lbl-inline"><i className="fas fa-calendar-days" /> Xem chi phí theo</div><div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}><div className="period-toggle">{['day', 'week', 'month', 'year'].map((item) => <button className={`btn btn-sm btn-outline period-btn${period === item ? ' active' : ''}`} type="button" key={item} onClick={() => setPeriod(item)}>{item === 'day' ? 'Ngày' : item === 'week' ? 'Tuần' : item === 'month' ? 'Tháng' : 'Năm'}</button>)}</div><select className="year-select" value={selectedYear} onChange={(event) => setSelectedYear(event.target.value)} disabled={period === 'year'}>{years.map((year) => <option key={year} value={year}>Năm {year}</option>)}</select></div></div>
      <div className="panels" style={{ marginTop: 0, marginBottom: 22 }}>
        <div className="card" style={{ alignSelf: 'start' }}>
          <CardToolbar title="Chi phí theo thời gian" hint={`Tổng chi phí theo từng khoản mục (gồm ship), nhóm theo ${periodLabel} trong năm ${selectedYear}`} />
          <Chart items={visibleGroups.map((group) => ({ label: group.short, value: group.total }))} height={90} />
          <table className="scroll-wrap"><thead><tr><th>Kỳ</th>{presentCategories.map((item) => <th key={item.id}>{item.name}</th>)}<th>Tổng chi</th></tr></thead><tbody>{visibleGroups.length ? visibleGroups.map((group) => <tr key={group.key}><td><strong>{group.label}</strong></td>{presentCategories.map((item) => <td className="num" key={item.id}>{group.byCategory[item.id] ? money(group.byCategory[item.id]) : '—'}</td>)}<td className="num" style={{ fontWeight: 600 }}>{money(group.total)}</td></tr>) : <EmptyRow colSpan={presentCategories.length + 2}>Chưa có dữ liệu</EmptyRow>}</tbody><tfoot><tr className="tfoot-row"><td>Tổng cộng</td>{presentCategories.map((item) => <td className="num" key={item.id}>{money(categoryTotals.find((entry) => entry.item.id === item.id)?.amount || 0)}</td>)}<td className="num">{money(periodTotal)}</td></tr></tfoot></table>
        </div>
        <div className="panel"><div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}><h3>Theo khoản mục</h3><div className="expense-total-chip">Tổng <strong>{money(total)}</strong></div></div><div className="panel-sub">Toàn bộ dữ liệu (đã gồm tiền ship), không giới hạn theo kỳ ở trên</div><div className="expense-cat-breakdown">{categoryTotals.length ? categoryTotals.map(({ item, amount }) => { const percent = total ? Math.round((amount / total) * 100) : 0; const color = KIND_COLOR[item.kind] || KIND_COLOR.other; return <div className="ecb-row" key={item.id}><div className="ecb-top"><span className="ecb-name"><span className="ecb-dot" style={{ background: color }} />{item.name} <span className="ecb-count">({expenses.filter((expense) => expense.category_id === item.id).length} khoản)</span></span><span className="ecb-amt">{money(amount)}</span></div><div className="ecb-bar-track"><div className="ecb-bar-fill" style={{ width: `${percent}%`, background: color }} /></div><div className="ecb-pct">{percent}% tổng chi phí</div></div>; }) : <div className="empty-note">Chưa có khoản chi nào</div>}</div></div>
      </div>
      <div className="card"><CardToolbar title="Bảng chi" count={filtered.length}><select className="filter" value={category} onChange={(event) => setCategory(event.target.value)}><option value="">Tất cả khoản mục</option>{categories.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select>{isOwner && <button className="btn btn-outline" type="button" onClick={() => onOpen({ type: 'import' })}><i className="fas fa-file-import" />Nhập Excel</button>}{isOwner && <button className="btn btn-outline" type="button" onClick={() => onOpen({ type: 'category' })}><i className="fas fa-tags" />Khoản mục</button>}<button className="btn btn-gold" type="button" onClick={() => onOpen({ type: 'expense' })}><i className="fas fa-plus" />Thêm chi phí</button></CardToolbar><table className="scroll-wrap desktop-only-table"><thead><tr><th>Ngày</th><th>Khoản mục</th><th>Diễn giải</th><th>Kỳ</th><th>Số tiền</th>{isOwner && <th />}</tr></thead><tbody>{pagedExpenses.length ? pagedExpenses.map((expense) => { const kind = categories.find((item) => item.id === expense.category_id)?.kind || 'other'; const order = orders.find((item) => item.id === expense.order_id); return <tr key={expense.id}><td>{fmtDate(expense.expense_date)}</td><td><span className={`stamp ${kind === 'purchase' ? 'info' : 'neutral'}`}>{expense.category}</span></td><td className="wrap">{order && <span className="chip info">{order.code}</span>} {expense.description || '—'}{expense.quantity > 1 && <span className="muted"> × {expense.quantity}</span>}</td><td>{expense.period}{expense.period !== expense.expense_date.slice(0, 7) && <i className="fas fa-circle-info muted" title="Kỳ kế toán khác tháng của ngày chi" />}</td><td className="num">{money(expense.amount + expense.ship_fee)}{expense.ship_fee ? <div className="muted" style={{ fontSize: 11 }}>gồm ship {money(expense.ship_fee)}</div> : null}</td>{isOwner && <td><button className="icon-btn danger" type="button" title="Xóa khoản chi" onClick={() => onAction({ type: 'deleteExpense', expense })}><i className="fas fa-trash" /></button></td>}</tr>; }) : <EmptyRow colSpan={isOwner ? 6 : 5}>Không có khoản chi nào</EmptyRow>}</tbody></table>
      <div className="mobile-data-cards">
        {pagedExpenses.length ? pagedExpenses.map((expense) => {
          const kind = categories.find((item) => item.id === expense.category_id)?.kind || 'other';
          const order = orders.find((item) => item.id === expense.order_id);
          return (
            <div className="mcard" key={expense.id}>
              <div className="mcard-top">
                <div className="mcard-tags">
                  <span className={`stamp ${kind === 'purchase' ? 'info' : 'neutral'}`}>{expense.category}</span>
                  {order && <span className="chip info">{order.code}</span>}
                </div>
                <div className="mcard-amt num" style={{ color: 'var(--himo-expense)' }}>{money(expense.amount + expense.ship_fee)}</div>
              </div>
              <div className="mcard-desc">
                {expense.description || '—'}{expense.quantity > 1 && <span className="muted"> × {expense.quantity}</span>}
              </div>
              <div className="mcard-foot">
                <div className="mcard-meta">
                  <span>{fmtDate(expense.expense_date)}</span>
                  <span>· Kỳ {expense.period}</span>
                  {expense.ship_fee > 0 && <span>· Ship {money(expense.ship_fee)}</span>}
                </div>
                {isOwner && (
                  <button className="icon-btn danger" type="button" title="Xóa khoản chi" onClick={() => onAction({ type: 'deleteExpense', expense })}><i className="fas fa-trash" /></button>
                )}
              </div>
            </div>
          );
        }) : <div className="empty-note">Không có khoản chi nào</div>}
      </div>
      <Pagination total={filtered.length} page={page} pageSize={pageSize} onPage={setPage} onPageSize={setPageSize} unit="khoản chi" /></div>
    </section>
  );
}
