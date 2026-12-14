import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { compressProductImage, fmtDate, fmtNumber, fmtTime, isClosed, LEG, MIN_PASSWORD, money, parseMoney, PAY_KIND, PAY_METHOD, STATUS, STATUS_BUTTONS, todayISO, TRANSITIONS, WD_KIND } from '../utils.js';
import { downloadImportTemplate, extractHimoImportData, parseUploadedFile } from '../xlsxImport.js';

function ModalShell({ children, onClose, wide = false }) {
  return (
    <div className="modal-overlay show" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="modal" style={wide ? { maxWidth: 780 } : undefined}>
        <div className="sheet-handle" aria-hidden="true" />
        {children}
      </div>
    </div>
  );
}

function Field({ label, children, hint }) {
  return (
    <div className="form-group">
      <label>{label}</label>
      {children}
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}

function MoneyInput({ value, onChange, placeholder = '0', readOnly = false, style }) {
  return (
    <div className="money-input-wrap">
      <input
        type="text"
        inputMode="numeric"
        value={fmtNumber(value)}
        readOnly={readOnly}
        onChange={readOnly ? undefined : (event) => onChange(event.target.value.replace(/\D/g, ''))}
        placeholder={placeholder}
        style={style}
      />
      <span className="money-suffix">vnd</span>
    </div>
  );
}

function OrderModal({ customers, onClose, onSubmit, onNotify }) {
  const [form, setForm] = useState({ customerId: '', name: '', date: todayISO(), ig: '', phone: '', address: '', total: '', deposit: '', cost: '', note: '' });
  const [items, setItems] = useState([{ description: '', qty: 1, price: '' }]);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiText, setAiText] = useState('');
  const [aiImage, setAiImage] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const selectedCustomer = customers.find((customer) => String(customer.id) === String(form.customerId));
  const itemTotal = items.reduce((sum, item) => sum + (Number(item.qty) || 0) * parseMoney(item.price), 0);
  const total = form.total === '' ? itemTotal : parseMoney(form.total);
  const deposit = parseMoney(form.deposit);
  const remain = Math.max(0, total - deposit);

  useEffect(() => {
    if (selectedCustomer) {
      setForm((current) => ({ ...current, name: selectedCustomer.full_name, ig: selectedCustomer.ig_handle || '', phone: selectedCustomer.phone || '' }));
    }
  }, [selectedCustomer]);

  const update = (key, value) => setForm((current) => ({ ...current, [key]: value }));

  const pickAiImage = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const compressed = await compressProductImage(file, 960, 0.8);
      setAiImage(compressed.dataUrl);
    } catch (err) {
      onNotify?.(err.message || 'Không đọc được ảnh', 'fa-triangle-exclamation');
    }
  };

  const runAiParse = async () => {
    if (!aiText.trim() && !aiImage) {
      onNotify?.('Hãy dán tin nhắn khách hoặc chọn ảnh bill trước', 'fa-triangle-exclamation');
      return;
    }
    setAiBusy(true);
    try {
      const res = await api('POST', '/api/ai/parse-order', {
        text: aiText.trim() || undefined,
        image_data_url: aiImage || undefined,
      });
      const d = res.data;
      setForm((cur) => ({
        ...cur,
        customerId: d.customer_id || '',
        name: d.customer_name || cur.name,
        ig: d.ig_handle || cur.ig,
        phone: d.phone || cur.phone,
        address: d.address || cur.address,
        total: d.total_amount !== '' ? String(d.total_amount) : cur.total,
        deposit: d.deposit_amount !== '' ? String(d.deposit_amount) : cur.deposit,
        cost: d.cost_amount !== '' ? String(d.cost_amount) : cur.cost,
        note: d.note || cur.note,
      }));
      if (Array.isArray(d.items) && d.items.length) {
        setItems(d.items.map((it) => ({
          description: it.description || '',
          qty: it.quantity || 1,
          price: it.unit_price !== '' && it.unit_price != null ? String(it.unit_price) : '',
        })));
      }
      setAiOpen(false);
      onNotify?.('AI đã điền sẵn thông tin đơn — hãy kiểm tra lại rồi bấm Lưu', 'fa-wand-magic-sparkles');
    } catch (err) {
      onNotify?.(err.message || 'AI chưa tách được đơn', 'fa-triangle-exclamation');
    } finally {
      setAiBusy(false);
    }
  };

  return (
    <ModalShell onClose={onClose}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
        <h2>Thêm đơn hàng mới</h2>
        <button className="btn btn-outline btn-sm" type="button" onClick={() => setAiOpen((v) => !v)}>
          <i className="fas fa-wand-magic-sparkles" />{aiOpen ? 'Ẩn AI' : 'AI điền từ tin nhắn / bill'}
        </button>
      </div>
      <div className="modal-sub">Khách cọc trước, phần còn lại thu khi giao (COD). Tổng đơn = tiền cọc (CK) + COD (đã gồm ship).</div>
      {aiOpen && (
        <div className="ai-order-box">
          <div className="ai-order-head">
            <i className="fas fa-wand-magic-sparkles" />
            <span>Dán tin nhắn khách chốt đơn (IG/Zalo) hoặc tải ảnh chụp chuyển khoản để AI tự điền form</span>
          </div>
          <textarea
            rows={3}
            value={aiText}
            onChange={(e) => setAiText(e.target.value)}
            placeholder="VD: Chị Lan @lan.nguyen 0912345678, 12 Lê Lợi Q1. Lấy 1 áo len đen 850k + 1 túi mini 660k, đã ck cọc 1tr2..."
          />
          <div className="ai-order-actions">
            <label className="btn btn-outline btn-sm" style={{ cursor: 'pointer', margin: 0 }}>
              <i className="fas fa-image" />{aiImage ? 'Đã chọn ảnh bill' : 'Thêm ảnh bill'}
              <input type="file" accept="image/*" hidden onChange={pickAiImage} />
            </label>
            {aiImage && (
              <button className="btn btn-danger btn-sm" type="button" onClick={() => setAiImage('')}>
                <i className="fas fa-xmark" />Bỏ ảnh
              </button>
            )}
            <button className="btn btn-gold btn-sm" type="button" disabled={aiBusy} onClick={runAiParse} style={{ marginLeft: 'auto' }}>
              <i className={`fas ${aiBusy ? 'fa-spinner fa-spin' : 'fa-wand-magic-sparkles'}`} />
              {aiBusy ? 'AI đang đọc…' : 'Tự điền form'}
            </button>
          </div>
        </div>
      )}
      <Field label="Khách hàng">
        <select value={form.customerId} onChange={(event) => update('customerId', event.target.value)}>
          <option value="">Khách mới</option>
          {customers.map((customer) => (
            <option value={customer.id} key={customer.id}>
              {customer.full_name}{customer.ig_handle ? ` · @${customer.ig_handle}` : ''}
            </option>
          ))}
        </select>
      </Field>
      <div className="form-row">
        <Field label="Tên khách"><input value={form.name} onChange={(event) => update('name', event.target.value)} placeholder="Họ tên" /></Field>
        <Field label="Ngày đặt"><input type="date" value={form.date} onChange={(event) => update('date', event.target.value)} /></Field>
      </div>
      <div className="form-row">
        <Field label="Instagram khách hàng" hint="Dùng để nhận diện khách (không phân biệt hoa/thường)">
          <input value={form.ig} onChange={(event) => update('ig', event.target.value)} placeholder="@ten.khach" />
        </Field>
        <Field label="Số điện thoại" hint="Có thể để trống">
          <input value={form.phone} onChange={(event) => update('phone', event.target.value)} placeholder="09xx xxx xxx" />
        </Field>
      </div>
      <Field label="Địa chỉ nhận hàng">
        <input value={form.address} onChange={(event) => update('address', event.target.value)} placeholder="Số nhà, đường, quận/huyện, tỉnh/thành" />
      </Field>
      <label style={{ fontWeight: 600, fontSize: 13 }}>Sản phẩm trong đơn</label>
      <div className="item-rows">
        {items.map((item, index) => (
          <div className="item-row" key={index}>
            <input className="it-name" value={item.description} onChange={(event) => setItems(items.map((current, itemIndex) => itemIndex === index ? { ...current, description: event.target.value } : current))} placeholder="Tên sản phẩm / mô tả" />
            <input className="it-qty" type="number" min="1" value={item.qty} onChange={(event) => setItems(items.map((current, itemIndex) => itemIndex === index ? { ...current, qty: event.target.value } : current))} placeholder="SL" />
            <input className="it-price" type="text" inputMode="numeric" value={fmtNumber(item.price)} onChange={(event) => setItems(items.map((current, itemIndex) => itemIndex === index ? { ...current, price: event.target.value.replace(/\D/g, '') } : current))} placeholder="Giá (vnd)" />
            {items.length > 1 && <button className="rm" type="button" onClick={() => setItems(items.filter((_, itemIndex) => itemIndex !== index))}><i className="fas fa-xmark" /></button>}
          </div>
        ))}
      </div>
      <button type="button" className="add-item-link" onClick={() => setItems([...items, { description: '', qty: 1, price: '' }])}>
        <i className="fas fa-plus" />Thêm sản phẩm
      </button>
      <div className="form-row" style={{ marginTop: 16 }}>
        <Field label="Tổng tiền đơn" hint="Tự cộng nếu bạn nhập giá từng món; hoặc nhập thẳng tổng đơn">
          <MoneyInput value={form.total} onChange={(val) => update('total', val)} placeholder="1.510.000" />
        </Field>
        <Field label="Khách đã cọc" hint="Yêu cầu cọc tối thiểu 80% tổng đơn">
          <MoneyInput value={form.deposit} onChange={(val) => update('deposit', val)} placeholder="1.080.000" />
        </Field>
      </div>
      <Field label="Còn lại khách trả khi nhận hàng — COD" hint="Tự tính = Tổng tiền đơn − Khách đã cọc">
        <MoneyInput value={remain} readOnly style={{ background: 'var(--himo-surface-hover)', fontWeight: 600, color: 'var(--himo-danger)' }} />
      </Field>
      <Field label="Giá vốn — tiền shop bỏ ra mua hàng" hint={'Được ghi vào Bảng chi (khoản "Cọc hàng") và gắn với đơn này, nên không bị tính trùng vào lãi tháng.'}>
        <MoneyInput value={form.cost} onChange={(val) => update('cost', val)} placeholder="980.000" />
      </Field>
      <Field label="Ghi chú">
        <input value={form.note} onChange={(event) => update('note', event.target.value)} placeholder="Tùy chọn" />
      </Field>
      <div className="btn-group">
        <button className="btn btn-outline" type="button" onClick={onClose}>Hủy</button>
        <button className="btn btn-gold" type="button" onClick={() => onSubmit({ customer: selectedCustomer ? undefined : { full_name: form.name, ig_handle: form.ig.replace(/^@/, ''), phone: form.phone }, customer_id: selectedCustomer?.id, order_date: form.date, shipping_address: form.address, items: items.filter((item) => item.description.trim()).map((item) => ({ description: item.description.trim(), quantity: Number(item.qty) || 1, unit_price: Number(item.price) || undefined })), total_amount: total, deposit_amount: deposit, balance_amount: remain, cost_amount: Number(form.cost) || undefined, note: form.note || undefined })}>
          <i className="fas fa-check" />Lưu đơn hàng
        </button>
      </div>
    </ModalShell>
  );
}

function DetailModal({ order, customers, isOwner, onClose, onOpen, onAction, onNotify }) {
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState('');
  const [draftBusy, setDraftBusy] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api('GET', `/api/orders/${order.id}`)
      .then((res) => { if (active) setDetail(res.data); })
      .catch(() => { if (active) setDetail(order); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [order]);

  const o = detail || order;
  const status = STATUS[o.status] || STATUS.deposited;
  const customer = customers.find((c) => c.id === o.customer_id);
  const next = TRANSITIONS[o.status] || [];
  const items = o.items || [];
  const costs = o.costs || [];
  const payments = o.payments || [];
  const shipments = o.shipments || [];
  const withdrawals = o.withdrawals || [];

  return (
    <ModalShell onClose={onClose} wide>
      <h2>
        {o.code} — {o.customer_name}
        {customer?.is_vip && <span className="vip-badge" style={{ marginLeft: 8 }}><i className="fas fa-crown" />VIP</span>}
      </h2>
      <div className="modal-sub">
        {fmtDate(o.order_date)} · kỳ {o.period} · {o.customer_ig ? `@${o.customer_ig}` : '—'} · {o.customer_phone || '—'}
        <br />
        {o.shipping_address || 'Chưa có địa chỉ'}
        {o.recipient_name ? ` · Người nhận: ${o.recipient_name}${o.recipient_phone ? ` ${o.recipient_phone}` : ''}` : ''}
      </div>

      {loading ? (
        <div className="empty-note">Đang tải chi tiết đơn…</div>
      ) : (
        <>
          <div className="flow-step">
            <div className="flow-num">1</div>
            <div>
              <div className="flow-title">Sản phẩm</div>
              {items.length ? (
                <div className="detail-list">
                  {items.map((item, idx) => (
                    <div key={item.id || idx}>
                      <b>{item.description}</b>
                      {item.quantity > 1 ? ` × ${item.quantity}` : ''}
                      {item.unit_price != null ? ` — ${money(item.unit_price)}` : ''}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flow-val">{o.items_text || '—'}</div>
              )}
            </div>
          </div>

          <div className="flow-step">
            <div className="flow-num">2</div>
            <div>
              <div className="flow-title">Giá trị đơn</div>
              <div className="flow-val">
                Cọc {money(o.deposit_amount)} + COD {money(o.balance_amount)} = <b style={{ color: 'var(--himo-text-primary)' }}>{money(o.total_amount)}</b>
                {o.deposit_amount && o.deposit_ratio != null ? ` (cọc ${Math.round(o.deposit_ratio * 100)}%)` : ''}
              </div>
            </div>
          </div>

          <div className="flow-step">
            <div className="flow-num">3</div>
            <div>
              <div className="flow-title">Giá vốn{isOwner ? ' & lãi' : ''}</div>
              <div className="flow-val">
                {o.has_cost ? (
                  <>
                    Giá vốn / chi phí của đơn: <b style={{ color: 'var(--himo-text-primary)' }}>{money(o.cost_amount)}</b>
                    {isOwner && (
                      <>
                        {' · Lãi '}
                        <b style={{ color: o.profit_amount < 0 ? 'var(--himo-danger)' : 'var(--himo-profit)' }}>{money(o.profit_amount)}</b>
                        {o.margin_pct != null ? ` (biên ${o.margin_pct}%)` : ''}
                      </>
                    )}
                  </>
                ) : (
                  <span className="chip warn">Chưa nhập giá vốn</span>
                )}
              </div>
              {costs.length > 0 && (
                <div className="detail-list">
                  {costs.map((x) => (
                    <div key={x.id}>
                      {fmtDate(x.expense_date)} · <b>{x.category}</b> {money(x.amount + x.ship_fee)}
                      {x.ship_fee ? ` (gồm ship ${money(x.ship_fee)})` : ''}
                      {x.description ? ` · ${x.description}` : ''}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="flow-step">
            <div className="flow-num">4</div>
            <div>
              <div className="flow-title">Thanh toán của khách</div>
              <div className="flow-val">
                Đã thu {money(o.received_amount)} / {money(o.total_amount)}
                {o.amount_due > 0 && !isClosed(o) ? <> — <span className="remain-due">còn thiếu {money(o.amount_due)}</span></> : null}
              </div>
              {payments.length ? (
                <div className="detail-list">
                  {payments.map((p) => (
                    <div key={p.id}>
                      {fmtDate(p.paid_on)} · <b>{PAY_KIND[p.kind] || p.kind}</b> {p.kind === 'refund' ? '−' : '+'}{money(p.amount)} · {PAY_METHOD[p.method] || p.method}
                      {p.note ? ` · ${p.note}` : ''}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flow-val">Chưa có khoản thu nào</div>
              )}
            </div>
          </div>

          <div className="flow-step">
            <div className="flow-num">5</div>
            <div>
              <div className="flow-title">Vận đơn</div>
              {shipments.length ? (
                <div className="detail-list">
                  {shipments.map((s) => (
                    <div key={s.id}>
                      <b>{s.tracking_no}</b> · {LEG[s.leg] || s.leg}
                      {s.carrier ? ` · ${s.carrier}` : ''}
                      {s.shipped_on ? ` · ${fmtDate(s.shipped_on)}` : ''}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flow-val">Chưa có vận đơn</div>
              )}
            </div>
          </div>

          {isOwner && (
            <div className="flow-step">
              <div className="flow-num">6</div>
              <div>
                <div className="flow-title">Quỹ lợi nhuận &amp; lịch sử rút (chỉ rút phần lời)</div>
                <div className="flow-val">
                  {o.has_cost
                    ? <>Tổng lời <b>{money(o.profit_pool)}</b> · Đã rút <b>{money(o.withdrawn_amount)}</b> · Rút được hôm nay <b style={{ color: 'var(--himo-profit)' }}>{money(o.withdrawable_amount)}</b>{o.pending_cod_profit > 0 ? <> · Chờ hàng về/COD (đợt 2): <b>{money(o.pending_cod_profit)}</b></> : null}</>
                    : <>Đã rút {money(o.withdrawn_amount)} · còn trong quỹ {money(o.fund_remaining)} · rút được ngay {money(o.withdrawable_amount)} <span className="chip warn" style={{ marginLeft: 4 }}>Chưa nhập giá vốn</span></>}
                </div>
                {withdrawals.length ? (
                  <div className="detail-list">
                    {withdrawals.map((w) => (
                      <div key={w.id}>
                        {fmtDate(w.withdrawn_on)}{w.created_at ? ` ${fmtTime(w.created_at)}` : ''} · <b>{w.actor_name || 'Chủ shop'}</b> · {w.installment_no ? `Lần #${w.installment_no} · ` : ''}<b>{WD_KIND[w.kind] || w.kind}</b> {money(w.amount)}
                        {w.note ? ` · ${w.note}` : ''}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flow-val">Chưa rút lần nào</div>
                )}
              </div>
            </div>
          )}

          <div className="flow-step">
            <div className="flow-num">{isOwner ? 7 : 6}</div>
            <div>
              <div className="flow-title">Trạng thái</div>
              <div className="flow-val">
                <span className={`stamp ${status.cls}`}>{status.label}</span>
                {o.note ? <span className="muted"> · {o.note}</span> : null}
              </div>
            </div>
          </div>

          <div className="detail-actions">
            {o.status !== 'cancelled' && (
              <button className="btn btn-outline btn-sm" type="button" onClick={() => onOpen({ type: 'payment', order: o })}>
                <i className="fas fa-money-bill-transfer" />Ghi nhận thanh toán
              </button>
            )}
            <button className="btn btn-outline btn-sm" type="button" onClick={() => onOpen({ type: 'cost', order: o })}>
              <i className="fas fa-coins" />Thêm giá vốn / chi phí
            </button>
            {!isClosed(o) && (
              <button className="btn btn-outline btn-sm" type="button" onClick={() => onOpen({ type: 'shipment', order: o })}>
                <i className="fas fa-truck-fast" />Thêm vận đơn
              </button>
            )}
            {isOwner && o.status !== 'cancelled' && (
              <button className="btn btn-gold btn-sm" type="button" onClick={() => onOpen({ type: 'withdraw', order: o })}>
                <i className="fas fa-hand-holding-dollar" />Rút quỹ
              </button>
            )}
            {next.map((s) => (
              <button
                key={s}
                className={`btn ${s === 'cancelled' || s === 'abandoned' ? 'btn-danger' : 'btn-outline'} btn-sm`}
                type="button"
                onClick={() => onAction({ type: 'directStatus', order: o, status: s })}
              >
                <i className={`fas ${STATUS_BUTTONS[s]?.[0] || 'fa-forward'}`} />{STATUS_BUTTONS[s]?.[1] || STATUS[s]?.label}
              </button>
            ))}
          </div>
          <div className="ai-draft-box">
            <div className="ai-order-head">
              <i className="fas fa-wand-magic-sparkles" />
              <span>AI soạn tin nhắn gửi khách (1 bấm)</span>
            </div>
            <div className="ai-draft-btns">
              {[
                ['arrived', 'Báo hàng về'],
                ['remind_cod', 'Nhắc thanh toán COD'],
                ['confirm', 'Xác nhận đơn'],
              ].map(([kind, label]) => (
                <button
                  key={kind}
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={draftBusy}
                  onClick={async () => {
                    setDraftBusy(true);
                    try {
                      const res = await api('POST', '/api/ai/draft-message', { order_id: o.id, kind });
                      setDraft(res.data.message || '');
                    } catch (err) {
                      onNotify?.(err.message || 'AI không soạn được tin nhắn', 'fa-triangle-exclamation');
                    } finally {
                      setDraftBusy(false);
                    }
                  }}
                >
                  <i className={`fas ${draftBusy ? 'fa-spinner fa-spin' : 'fa-comment-dots'}`} />{label}
                </button>
              ))}
            </div>
            {draft && (
              <div style={{ marginTop: 10 }}>
                <textarea rows={4} value={draft} onChange={(e) => setDraft(e.target.value)} />
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                  <button className="btn btn-outline btn-sm" type="button" onClick={() => setDraft('')}>Đóng mẫu</button>
                  <button
                    className="btn btn-gold btn-sm"
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(draft);
                      onNotify?.('Đã sao chép tin nhắn — chỉ việc dán sang IG!', 'fa-copy');
                    }}
                  >
                    <i className="fas fa-copy" />Sao chép tin nhắn
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="btn-group">
            <button className="btn btn-outline" type="button" onClick={onClose}>Đóng</button>
          </div>
        </>
      )}
    </ModalShell>
  );
}

function PasswordModal({ user, onClose, onOpen, onNotify }) {
  const [step, setStep] = useState(1);
  const [currentPassword, setCurrentPassword] = useState('');
  const [maskedTo, setMaskedTo] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newPassword2, setNewPassword2] = useState('');
  const [busy, setBusy] = useState(false);

  if (!user?.email) {
    return (
      <ModalShell onClose={onClose}>
        <h2>Đổi mật khẩu</h2>
        <div className="modal-sub">Hãy thêm email trước: hệ thống cần email để gửi mã xác nhận 6 số khi đổi mật khẩu.</div>
        <div className="btn-group">
          <button className="btn btn-outline" type="button" onClick={onClose}>Đóng</button>
          <button className="btn btn-gold" type="button" onClick={() => onOpen({ type: 'email' })}>
            <i className="fas fa-envelope" />Thêm email ngay
          </button>
        </div>
      </ModalShell>
    );
  }

  const sendCode = async (isResend = false) => {
    if (!currentPassword) { onNotify('Nhập mật khẩu hiện tại', 'fa-triangle-exclamation'); return; }
    setBusy(true);
    try {
      const res = await api('POST', '/api/me/password/request', { current_password: currentPassword });
      setMaskedTo(res.data.to || user.email);
      setStep(2);
      onNotify(isResend ? 'Đã gửi mã mới (mã cũ hết hiệu lực)' : `Đã gửi mã xác nhận tới ${res.data.to}`, 'fa-paper-plane');
    } catch (err) {
      if (err.code === 'no_email') onOpen({ type: 'email' });
      onNotify(err.message || 'Không gửi được mã xác nhận', 'fa-triangle-exclamation');
    } finally {
      setBusy(false);
    }
  };

  const confirmChange = async () => {
    if (!/^\d{6}$/.test(code)) { onNotify('Mã xác nhận gồm 6 chữ số', 'fa-triangle-exclamation'); return; }
    if (newPassword.length < MIN_PASSWORD) { onNotify(`Mật khẩu mới tối thiểu ${MIN_PASSWORD} ký tự`, 'fa-triangle-exclamation'); return; }
    if (newPassword !== newPassword2) { onNotify('Hai mật khẩu mới không giống nhau', 'fa-triangle-exclamation'); return; }
    setBusy(true);
    try {
      await api('POST', '/api/me/password', { current_password: currentPassword, code, new_password: newPassword });
      onNotify('Đã đổi mật khẩu', 'fa-key');
      onClose();
    } catch (err) {
      onNotify(err.message || 'Đổi mật khẩu thất bại', 'fa-triangle-exclamation');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell onClose={onClose}>
      <h2>Đổi mật khẩu</h2>
      {step === 1 ? (
        <>
          <div className="modal-sub">Bước 1/2: nhập mật khẩu hiện tại. Hệ thống sẽ gửi mã 6 số tới email của bạn để chắc chắn đúng là bạn.</div>
          <Field label="Mật khẩu hiện tại">
            <input type="password" name="pw_change_current" autoComplete="new-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} autoFocus />
          </Field>
          <div className="btn-group">
            <button className="btn btn-outline" type="button" onClick={onClose}>Hủy</button>
            <button className="btn btn-gold" type="button" disabled={busy} onClick={() => sendCode(false)}>
              {busy ? 'Đang gửi…' : 'Gửi mã xác nhận'}
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="modal-sub">Bước 2/2: nhập mã 6 số đã gửi tới {maskedTo} (hết hạn sau 10 phút, kiểm tra cả mục Spam), rồi đặt mật khẩu mới. Các thiết bị khác sẽ bị đăng xuất.</div>
          <Field label="Mã xác nhận 6 số">
            <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="123456" autoFocus />
          </Field>
          <Field label={`Mật khẩu mới (tối thiểu ${MIN_PASSWORD} ký tự)`}>
            <input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
          </Field>
          <Field label="Nhập lại mật khẩu mới">
            <input type="password" value={newPassword2} onChange={(e) => setNewPassword2(e.target.value)} />
          </Field>
          <div className="btn-group">
            <button className="btn btn-outline" type="button" disabled={busy} onClick={() => sendCode(true)}>
              <i className="fas fa-rotate" />Gửi lại mã
            </button>
            <button className="btn btn-outline" type="button" onClick={onClose}>Hủy</button>
            <button className="btn btn-gold" type="button" disabled={busy} onClick={confirmChange}>
              {busy ? 'Đang lưu…' : 'Đổi mật khẩu'}
            </button>
          </div>
        </>
      )}
    </ModalShell>
  );
}

function EmailModal({ user, users, isOwner, onClose, onOpen, onNotify, onRefresh }) {
  const [step, setStep] = useState(1);
  const [newEmail, setNewEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [needsOld, setNeedsOld] = useState(false);
  const [codeOld, setCodeOld] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  const canRecover = isOwner && user?.email && users.filter((u) => u.role === 'owner' && u.active).length > 1;

  const sendRequest = async () => {
    if (!newEmail.trim()) { onNotify('Nhập email mới', 'fa-triangle-exclamation'); return; }
    setBusy(true);
    try {
      const res = await api('POST', '/api/me/email/request', { new_email: newEmail.trim(), current_password: currentPassword });
      setNeedsOld(Boolean(res.data.needs_old_code));
      setStep(2);
      onNotify('Đã gửi mã xác nhận qua email', 'fa-paper-plane');
    } catch (err) {
      onNotify(err.message || 'Không gửi được mã xác nhận', 'fa-triangle-exclamation');
    } finally {
      setBusy(false);
    }
  };

  const confirmEmail = async () => {
    if (!/^\d{6}$/.test(code) || (needsOld && !/^\d{6}$/.test(codeOld))) {
      onNotify('Mỗi mã gồm 6 chữ số', 'fa-triangle-exclamation');
      return;
    }
    setBusy(true);
    try {
      await api('POST', '/api/me/email/confirm', { code, code_old: needsOld ? codeOld : undefined });
      onNotify('Đã cập nhật email', 'fa-envelope-circle-check');
      onClose();
      await onRefresh();
    } catch (err) {
      onNotify(err.message || 'Xác nhận email thất bại', 'fa-triangle-exclamation');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell onClose={onClose}>
      <h2>{user?.email ? 'Đổi email' : 'Thêm email'}</h2>
      {step === 1 ? (
        <>
          <div className="modal-sub">
            {user?.email
              ? `Hiện tại: ${user.email}. Cần mật khẩu hiện tại, mã gửi tới email CŨ (để chắc chính bạn cho phép) và mã gửi tới email MỚI (để chắc bạn sở hữu địa chỉ đó).`
              : 'Bạn chưa có email. Cần mật khẩu hiện tại và mã gửi tới email mới để xác nhận bạn sở hữu địa chỉ đó.'}
          </div>
          <Field label="Email mới">
            <input type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="ten@gmail.com" autoFocus />
          </Field>
          <Field label="Mật khẩu hiện tại">
            <input type="password" name="email_change_current" autoComplete="new-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} />
          </Field>
          <div className="btn-group">
            {canRecover && (
              <button className="btn btn-outline" type="button" onClick={() => onOpen({ type: 'emailRecovery' })}>
                <i className="fas fa-life-ring" />Mất quyền vào email cũ?
              </button>
            )}
            <button className="btn btn-outline" type="button" onClick={onClose}>Hủy</button>
            <button className="btn btn-gold" type="button" disabled={busy} onClick={sendRequest}>
              {busy ? 'Đang gửi…' : 'Gửi mã xác nhận'}
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="modal-sub">
            {needsOld
              ? `Mã thứ nhất đã gửi tới email CŨ (${user.email}); mã thứ hai gửi tới ${newEmail}. `
              : `Mã đã gửi tới ${newEmail}. `}
            Hết hạn sau 10 phút, kiểm tra cả mục Spam.
          </div>
          {needsOld && (
            <Field label="Mã từ email cũ">
              <input value={codeOld} onChange={(e) => setCodeOld(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="123456" autoFocus />
            </Field>
          )}
          <Field label="Mã từ email mới">
            <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="123456" autoFocus={!needsOld} />
          </Field>
          <div className="btn-group">
            <button className="btn btn-outline" type="button" onClick={onClose}>Hủy</button>
            <button className="btn btn-gold" type="button" disabled={busy} onClick={confirmEmail}>
              {busy ? 'Đang xác nhận…' : 'Xác nhận'}
            </button>
          </div>
        </>
      )}
    </ModalShell>
  );
}

function EmailRecoveryModal({ onClose, onNotify, onRefresh }) {
  const [step, setStep] = useState(1);
  const [newEmail, setNewEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  const sendRequest = async () => {
    if (!newEmail.trim()) { onNotify('Nhập email mới', 'fa-triangle-exclamation'); return; }
    setBusy(true);
    try {
      await api('POST', '/api/me/email/recovery/request', { new_email: newEmail.trim(), current_password: currentPassword });
      setStep(2);
      onNotify(`Đã gửi mã 6 số tới ${newEmail.trim()}`, 'fa-paper-plane');
    } catch (err) {
      onNotify(err.message || 'Không gửi được mã xác nhận', 'fa-triangle-exclamation');
    } finally {
      setBusy(false);
    }
  };

  const submitRecovery = async () => {
    if (!/^\d{6}$/.test(code)) { onNotify('Mã gồm 6 chữ số', 'fa-triangle-exclamation'); return; }
    setBusy(true);
    try {
      await api('POST', '/api/me/email/recovery/submit', { code });
      onNotify('Đã gửi đề nghị khôi phục email — chờ chủ còn lại duyệt (tab Minh bạch)', 'fa-hourglass-half');
      onClose();
      await onRefresh();
    } catch (err) {
      onNotify(err.message || 'Gửi đề nghị thất bại', 'fa-triangle-exclamation');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell onClose={onClose}>
      <h2>Khôi phục email chủ shop</h2>
      {step === 1 ? (
        <>
          <div className="modal-sub">
            Dùng khi bạn không còn vào được email cũ. Bạn nhập email mới và mật khẩu, xác nhận mã 6 số gửi tới email MỚI, rồi chủ còn lại phải duyệt (họ sẽ gọi hỏi bạn để chắc là đúng bạn).
          </div>
          <Field label="Email mới">
            <input type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="ten@gmail.com" autoFocus />
          </Field>
          <Field label="Mật khẩu hiện tại">
            <input type="password" name="email_change_current" autoComplete="new-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} />
          </Field>
          <div className="btn-group">
            <button className="btn btn-outline" type="button" onClick={onClose}>Hủy</button>
            <button className="btn btn-gold" type="button" disabled={busy} onClick={sendRequest}>
              {busy ? 'Đang gửi…' : 'Gửi mã xác nhận'}
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="modal-sub">Mã 6 số đã gửi tới {newEmail} (hết hạn sau 10 phút, kiểm tra cả mục Spam).</div>
          <Field label="Mã từ email mới">
            <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="123456" autoFocus />
          </Field>
          <div className="btn-group">
            <button className="btn btn-outline" type="button" onClick={onClose}>Hủy</button>
            <button className="btn btn-gold" type="button" disabled={busy} onClick={submitRecovery}>
              {busy ? 'Đang gửi…' : 'Gửi đề nghị cho chủ còn lại'}
            </button>
          </div>
        </>
      )}
    </ModalShell>
  );
}

export function ConfirmDialog({ dialog, onClose }) {
  const [busy, setBusy] = useState(false);
  const [inputValue, setInputValue] = useState('');

  useEffect(() => {
    setInputValue('');
    if (!dialog) return undefined;
    const onKey = (event) => { if (event.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialog, busy, onClose]);

  if (!dialog) return null;
  const tone = dialog.tone || 'danger';
  const icon = dialog.icon || (tone === 'danger' ? 'fa-triangle-exclamation' : tone === 'warning' ? 'fa-circle-exclamation' : tone === 'success' ? 'fa-circle-check' : 'fa-circle-info');
  const confirmCls = tone === 'danger' ? 'btn btn-danger-solid' : tone === 'warning' ? 'btn btn-warning-solid' : 'btn btn-gold';

  const handleConfirm = async () => {
    setBusy(true);
    try {
      await dialog.onConfirm(inputValue.trim());
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="confirm-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <div className="confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title">
        <div className="confirm-head">
          <div className={`confirm-icon ${tone}`}>
            <i className={`fas ${icon}`} />
          </div>
          <div className="confirm-body">
            <div className="confirm-title" id="confirm-title">{dialog.title}</div>
            <div className="confirm-desc">{dialog.message}</div>
            {dialog.highlight && <div className="confirm-highlight">{dialog.highlight}</div>}
          </div>
        </div>
        {dialog.inputLabel && (
          <div className="form-group" style={{ marginTop: 14, marginBottom: 0 }}>
            <label>{dialog.inputLabel}</label>
            <input
              value={inputValue}
              onChange={(event) => setInputValue(event.target.value)}
              placeholder={dialog.inputPlaceholder || ''}
              autoFocus
            />
          </div>
        )}
        <div className="confirm-actions">
          <button className="btn btn-outline" type="button" disabled={busy} onClick={onClose}>
            {dialog.cancelText || 'Hủy'}
          </button>
          <button className={confirmCls} type="button" disabled={busy} onClick={handleConfirm}>
            {busy ? <><i className="fas fa-spinner fa-spin" />Đang xử lý…</> : <>{dialog.confirmIcon && <i className={`fas ${dialog.confirmIcon}`} />}{dialog.confirmText || 'Xác nhận'}</>}
          </button>
        </div>
      </div>
    </div>
  );
}

function ImportModal({ onClose, onNotify, onRefresh }) {
  const defaultPeriod = todayISO().slice(0, 7);
  const [period, setPeriod] = useState(defaultPeriod);
  const [parsedFile, setParsedFile] = useState(null);
  const [selectedSheet, setSelectedSheet] = useState('__ALL__');
  const [parseError, setParseError] = useState('');
  const [busy, setBusy] = useState(false);
  const [progressText, setProgressText] = useState('');

  const himoMonthlySheets = useMemo(
    () => (parsedFile?.kind === 'xlsx' ? parsedFile.sheets.filter((s) => s.isHimoMonthly) : []),
    [parsedFile],
  );
  const isHimoWorkbook = himoMonthlySheets.length > 0;
  const isMultiMonthSelected = isHimoWorkbook && selectedSheet === '__ALL__' && himoMonthlySheets.length > 1;

  const preview = useMemo(() => {
    if (!parsedFile) return null;
    if (parsedFile.kind === 'json') {
      const doc = parsedFile.json || {};
      const orders = Array.isArray(doc.orders) ? doc.orders : [];
      const expenses = Array.isArray(doc.expenses) ? doc.expenses : [];
      const withdrawals = Array.isArray(doc.withdrawals) ? doc.withdrawals : [];
      const p = doc.period || period;
      return {
        isHimoWorkbook: false,
        period: p,
        batches: (orders.length || expenses.length || withdrawals.length)
          ? [{ period: p, sheetName: p, orders, expenses, withdrawals }]
          : [],
        orders,
        expenses,
        withdrawals,
        warnings: [],
        totalRevenue: orders.filter((o) => o.status !== 'cancelled').reduce((s, o) => s + (Number(o.deposit) || 0) + (Number(o.balance) || 0), 0),
        totalExpense: expenses.reduce((s, e) => s + (Number(e.amount) || 0) + (Number(e.ship_fee) || 0), 0),
        totalWithdrawn: withdrawals.reduce((s, w) => s + (Number(w.amount) || 0), 0),
      };
    }
    return extractHimoImportData(parsedFile.sheets, period, selectedSheet);
  }, [parsedFile, period, selectedSheet]);

  const handleFile = async (file) => {
    if (!file) return;
    setParseError('');
    try {
      const res = await parseUploadedFile(file);
      setParsedFile(res);
      const monthly = res.kind === 'xlsx' ? res.sheets.filter((s) => s.isHimoMonthly) : [];
      if (monthly.length > 0) {
        // Default to the first monthly sheet (e.g. THÁNG 12) so client can test 1 month immediately or pick "Tất cả"
        setSelectedSheet(monthly[0].name);
        if (monthly[0].detectedPeriod) setPeriod(monthly[0].detectedPeriod);
      } else {
        setSelectedSheet('__ALL__');
        if (res.kind === 'json' && res.json?.period && /^\d{4}-\d{2}$/.test(res.json.period)) {
          setPeriod(res.json.period);
        }
      }
    } catch (err) {
      setParsedFile(null);
      setParseError(err.message || 'Không đọc được file này');
    }
  };

  const handleSheetChange = (nextSheet) => {
    setSelectedSheet(nextSheet);
    if (nextSheet !== '__ALL__' && parsedFile?.sheets) {
      const found = parsedFile.sheets.find((s) => s.name === nextSheet);
      if (found?.detectedPeriod) setPeriod(found.detectedPeriod);
    }
  };

  const confirmImport = async () => {
    if (!preview) return;
    const batches = (preview.batches || []).slice().sort((a, b) => a.period.localeCompare(b.period));
    const totalCount = preview.orders.length + preview.expenses.length + preview.withdrawals.length;
    if (totalCount === 0 || batches.length === 0) {
      onNotify?.('Không tìm thấy đơn hàng hoặc khoản chi hợp lệ trong file', 'fa-triangle-exclamation');
      return;
    }
    setBusy(true);
    setProgressText('');
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      let sumOrders = 0;
      let sumExpenses = 0;
      let sumWithdrawals = 0;
      for (let i = 0; i < batches.length; i += 1) {
        const b = batches[i];
        if (batches.length > 1) {
          setProgressText(`Đang nhập ${b.sheetName || b.period} (${i + 1}/${batches.length})…`);
        }
        const source = `${parsedFile?.fileName || 'upload'}:${b.sheetName || b.period}#${stamp}`;
        const res = await api('POST', '/api/import/month', {
          period: b.period || period,
          source,
          orders: b.orders,
          expenses: b.expenses,
          withdrawals: b.withdrawals,
        });
        sumOrders += res.data.orders || 0;
        sumExpenses += res.data.expenses || 0;
        sumWithdrawals += res.data.withdrawals || 0;
      }
      const monthLabel = batches.length > 1 ? ` (${batches.length} tháng)` : ` · kỳ ${batches[0].period}`;
      onNotify?.(`Đã nhập${monthLabel}: ${sumOrders} đơn hàng, ${sumExpenses} khoản chi${sumWithdrawals ? `, ${sumWithdrawals} lần rút quỹ` : ''}`, 'fa-circle-check');
      await onRefresh?.();
      onClose();
    } catch (err) {
      onNotify?.(err.message || 'Nhập dữ liệu thất bại', 'fa-triangle-exclamation');
    } finally {
      setBusy(false);
      setProgressText('');
    }
  };

  const hasData = preview && (preview.orders.length > 0 || preview.expenses.length > 0 || preview.withdrawals.length > 0);
  const netProfit = preview ? preview.totalRevenue - preview.totalExpense : 0;
  const fundLeft = preview ? preview.totalRevenue - preview.totalWithdrawn : 0;

  return (
    <ModalShell onClose={onClose} wide>
      <h2>Nhập số liệu từ file Excel / CSV</h2>
      <div className="modal-sub">
        Tải lên trực tiếp file <strong>BẢNG THU - CHI HIMO (.xlsx)</strong> hoặc file mẫu Excel/CSV — hệ thống tự đọc đơn hàng, bảng chi, rút cọc và cho xem trước trước khi lưu.
      </div>

      <div className="import-top-bar">
        <div className="form-group" style={{ marginBottom: 0, flex: '0 0 180px' }}>
          <label>Kỳ kế toán (Tháng)</label>
          {isMultiMonthSelected ? (
            <input type="text" value="Tự theo từng sheet" disabled />
          ) : (
            <input type="month" value={period} onChange={(e) => setPeriod(e.target.value || defaultPeriod)} />
          )}
        </div>
        {parsedFile?.kind === 'xlsx' && (isHimoWorkbook ? himoMonthlySheets.length > 1 : parsedFile.sheets.length > 1) && (
          <div className="form-group" style={{ marginBottom: 0, flex: '1 1 200px' }}>
            <label>{isHimoWorkbook ? 'Chọn tháng cần nhập' : 'Trang tính (Sheet)'}</label>
            <select value={selectedSheet} onChange={(e) => handleSheetChange(e.target.value)}>
              {isHimoWorkbook ? (
                <>
                  {himoMonthlySheets.map((s) => (
                    <option key={s.name} value={s.name}>
                      {s.name.trim()}{s.detectedPeriod ? ` (${s.detectedPeriod})` : ''}
                    </option>
                  ))}
                  <option value="__ALL__">Tất cả các tháng ({himoMonthlySheets.length} tháng)</option>
                </>
              ) : (
                <>
                  <option value="__ALL__">Tất cả ({parsedFile.sheets.length} sheet)</option>
                  {parsedFile.sheets.map((s) => <option key={s.name} value={s.name}>{s.name} ({s.rows.length} dòng)</option>)}
                </>
              )}
            </select>
          </div>
        )}
        <button
          type="button"
          className="btn btn-outline btn-sm"
          style={{ marginLeft: 'auto', alignSelf: 'flex-end', minHeight: 40 }}
          onClick={() => {
            downloadImportTemplate(period);
            onNotify?.('Đã tải file Excel mẫu chuẩn HIMO', 'fa-file-excel');
          }}
        >
          <i className="fas fa-file-excel" />Tải file Excel mẫu
        </button>
      </div>

      <label
        className="import-dropzone"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer?.files?.[0];
          if (f) handleFile(f);
        }}
      >
        <input
          type="file"
          accept=".xlsx,.csv,.tsv,.json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv,text/plain,application/json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) handleFile(f);
          }}
        />
        <i className="fas fa-cloud-arrow-up import-dz-ico" />
        <div className="import-dz-title">
          {parsedFile ? `Đã chọn: ${parsedFile.fileName}` : 'Bấm để chọn file hoặc kéo thả vào đây'}
        </div>
        <div className="import-dz-sub">
          Hỗ trợ trực tiếp file BẢNG THU - CHI HIMO (.xlsx nhiều tháng), file mẫu .xlsx, .csv hoặc .json · Hoạt động trên cả điện thoại
        </div>
      </label>

      {parseError && (
        <div className="import-warn-box err">
          <i className="fas fa-triangle-exclamation" /> {parseError}
        </div>
      )}

      {preview && (
        <>
          {preview.isHimoWorkbook && (
            <div className="import-detect-banner">
              <i className="fas fa-circle-check" />
              <div>
                <strong>Đã nhận diện đúng mẫu BẢNG THU - CHI HIMO</strong>
                <span>
                  {preview.batches.length > 1
                    ? `Đang chọn nhập cả ${preview.batches.length} tháng (tự bỏ qua trang tổng hợp TỔNG / KHÁCH VIP / GHI CHÚ).`
                    : `Đang chọn ${preview.batches[0]?.sheetName || selectedSheet} · Kỳ ${preview.period}. Đổi tháng khác hoặc chọn "Tất cả các tháng" ở ô phía trên.`}
                </span>
              </div>
            </div>
          )}

          <div className="import-summary-grid four">
            <div className="import-stat">
              <span>Đơn hàng · Doanh thu</span>
              <strong className="num">{money(preview.totalRevenue)}</strong>
              <small className="num">{preview.orders.length} đơn hàng</small>
            </div>
            <div className="import-stat">
              <span>Bảng chi · Tổng chi</span>
              <strong className="num">{money(preview.totalExpense)}</strong>
              <small className="num">{preview.expenses.length} khoản chi (gồm ship)</small>
            </div>
            <div className="import-stat">
              <span>Lợi nhuận ước tính</span>
              <strong className={`num ${netProfit >= 0 ? 'pos' : 'neg'}`}>{money(netProfit)}</strong>
              <small className="num">DT − Chi phí</small>
            </div>
            <div className="import-stat">
              <span>Rút cọc · Còn quỹ</span>
              <strong className="num">{money(fundLeft)}</strong>
              <small className="num">{preview.withdrawals.length} lần rút ({money(preview.totalWithdrawn)})</small>
            </div>
          </div>

          {!hasData && (
            <div className="import-warn-box">
              <i className="fas fa-circle-info" /> Chưa nhận diện được dòng đơn hàng/chi phí nào. Hãy bấm <strong>Tải file Excel mẫu</strong> ở trên để xem tên cột chuẩn (Ngày đặt, Tên khách, Sản phẩm, Đã cọc, Còn lại…).
            </div>
          )}

          {preview.warnings.length > 0 && (
            <div className="import-warn-box">
              <strong>Lưu ý khi đọc file ({preview.warnings.length}):</strong>
              <ul>
                {preview.warnings.slice(0, 6).map((w, i) => <li key={i}>{w}</li>)}
                {preview.warnings.length > 6 && <li>…và {preview.warnings.length - 6} lưu ý khác</li>}
              </ul>
            </div>
          )}

          {preview.batches.length > 1 && (
            <div className="import-preview-block">
              <div className="import-preview-head">Tổng hợp theo từng tháng ({preview.batches.length} tháng sẽ được nhập)</div>
              <div className="import-preview-scroll">
                <table className="import-preview-table">
                  <thead>
                    <tr><th>Tháng</th><th>Kỳ</th><th className="num">Đơn</th><th className="num">Doanh thu</th><th className="num">Chi phí</th><th className="num">Lợi nhuận</th><th className="num">Rút cọc</th></tr>
                  </thead>
                  <tbody>
                    {preview.batches.map((b) => {
                      const rev = b.orders.filter((o) => o.status !== 'cancelled').reduce((s, o) => s + o.deposit + o.balance, 0);
                      const exp = b.expenses.reduce((s, e) => s + e.amount + (e.ship_fee || 0), 0);
                      const wd = b.withdrawals.reduce((s, w) => s + w.amount, 0);
                      return (
                        <tr key={`${b.sheetName}-${b.period}`}>
                          <td><strong>{b.sheetName}</strong></td>
                          <td>{b.period}</td>
                          <td className="num">{b.orders.length}</td>
                          <td className="num">{money(rev)}</td>
                          <td className="num">{money(exp)}</td>
                          <td className="num">{money(rev - exp)}</td>
                          <td className="num">{money(wd)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {preview.orders.length > 0 && (
            <div className="import-preview-block">
              <div className="import-preview-head">Xem trước Đơn hàng ({preview.orders.length} đơn{preview.orders.length > 15 ? ', hiện 15 dòng đầu' : ''})</div>
              <div className="import-preview-scroll">
                <table className="import-preview-table">
                  <thead>
                    <tr><th>#</th><th>Ngày</th><th>Khách hàng</th><th>Sản phẩm</th><th>Cọc</th><th>COD</th><th>Trạng thái</th></tr>
                  </thead>
                  <tbody>
                    {preview.orders.slice(0, 15).map((o, idx) => (
                      <tr key={idx}>
                        <td>{o.n}</td>
                        <td>{fmtDate(o.date)}</td>
                        <td><strong>{o.customer?.full_name}</strong>{o.customer?.ig_handle ? <div className="muted">@{o.customer.ig_handle}</div> : null}</td>
                        <td className="wrap">{o.items?.map((it) => `${it.description}${it.quantity > 1 ? ` ×${it.quantity}` : ''}`).join(', ')}</td>
                        <td className="num">{money(o.deposit)}</td>
                        <td className="num">{money(o.balance)}</td>
                        <td><span className={`stamp ${(STATUS[o.status] || STATUS.deposited).cls}`}>{(STATUS[o.status] || STATUS.deposited).label}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {preview.expenses.length > 0 && (
            <div className="import-preview-block">
              <div className="import-preview-head">Xem trước Bảng chi ({preview.expenses.length} khoản{preview.expenses.length > 15 ? ', hiện 15 dòng đầu' : ''})</div>
              <div className="import-preview-scroll">
                <table className="import-preview-table">
                  <thead>
                    <tr><th>Ngày</th><th>Khoản mục</th><th>Diễn giải</th><th>Số tiền</th><th>Ship</th></tr>
                  </thead>
                  <tbody>
                    {preview.expenses.slice(0, 15).map((e, idx) => (
                      <tr key={idx}>
                        <td>{fmtDate(e.date)}</td>
                        <td><span className="chip">{e.category}</span></td>
                        <td className="wrap">{e.description}</td>
                        <td className="num">{money(e.amount)}</td>
                        <td className="num">{e.ship_fee ? money(e.ship_fee) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      <div className="btn-group">
        <button className="btn btn-outline" type="button" disabled={busy} onClick={onClose}>Đóng</button>
        <button className="btn btn-gold" type="button" disabled={busy || !hasData} onClick={confirmImport}>
          <i className={`fas ${busy ? 'fa-spinner fa-spin' : 'fa-file-import'}`} />
          {busy
            ? (progressText || 'Đang nhập dữ liệu…')
            : hasData
              ? `Xác nhận nhập (${preview.orders.length} đơn · ${preview.expenses.length} chi${preview.withdrawals.length ? ` · ${preview.withdrawals.length} rút` : ''})`
              : 'Xác nhận nhập'}
        </button>
      </div>
    </ModalShell>
  );
}

export default function Modals({ modal, ...props }) {
  if (!modal) return null;
  if (modal.type === 'order') return <OrderModal customers={props.customers} onClose={props.onClose} onNotify={props.onNotify} onSubmit={(values) => props.onSubmit({ type: 'createOrder', values })} />;
  if (modal.type === 'detail') return <DetailModal order={modal.order} customers={props.customers} isOwner={props.isOwner} onClose={props.onClose} onOpen={props.onOpen} onAction={props.onAction} onNotify={props.onNotify} />;
  if (modal.type === 'password') return <PasswordModal user={props.user} onClose={props.onClose} onOpen={props.onOpen} onNotify={props.onNotify} />;
  if (modal.type === 'email') return <EmailModal user={props.user} users={props.users} isOwner={props.isOwner} onClose={props.onClose} onOpen={props.onOpen} onNotify={props.onNotify} onRefresh={props.onRefresh} />;
  if (modal.type === 'emailRecovery') return <EmailRecoveryModal onClose={props.onClose} onNotify={props.onNotify} onRefresh={props.onRefresh} />;
  if (modal.type === 'import') return <ImportModal onClose={props.onClose} onNotify={props.onNotify} onRefresh={props.onRefresh} />;
  if (modal.type === 'quickAdd') {
    return (
      <ModalShell onClose={props.onClose}>
        <h2>Thao tác nhanh</h2>
        <div className="modal-sub">Chọn việc bạn muốn tạo ngay trên điện thoại</div>
        <div className="quick-add-grid">
          <button type="button" className="quick-add-item primary" onClick={() => props.onOpen({ type: 'order' })}>
            <div className="qa-ico"><i className="fas fa-receipt" /></div>
            <div>
              <strong>Thêm đơn hàng mới</strong>
              <span>Nhập tay hoặc dán tin nhắn IG / bill cho AI tự điền</span>
            </div>
          </button>
          <button type="button" className="quick-add-item" onClick={() => props.onOpen({ type: 'expense' })}>
            <div className="qa-ico warn"><i className="fas fa-file-invoice-dollar" /></div>
            <div>
              <strong>Thêm khoản chi</strong>
              <span>Ghi cọc hàng, phí ship, quảng cáo, đóng gói</span>
            </div>
          </button>
          <button type="button" className="quick-add-item" onClick={() => props.onOpen({ type: 'product' })}>
            <div className="qa-ico info"><i className="fas fa-tshirt" /></div>
            <div>
              <strong>Thêm sản phẩm</strong>
              <span>Thêm mẫu mới kèm ảnh WebP siêu nhẹ</span>
            </div>
          </button>
          {props.isOwner && (
            <>
              <button type="button" className="quick-add-item" onClick={() => props.onOpen({ type: 'withdraw' })}>
                <div className="qa-ico fund"><i className="fas fa-hand-holding-dollar" /></div>
                <div>
                  <strong>Rút quỹ nhanh</strong>
                  <span>Ghi nhận lần rút tiền khỏi quỹ shop</span>
                </div>
              </button>
              <button type="button" className="quick-add-item" onClick={() => props.onOpen({ type: 'import' })}>
                <div className="qa-ico info"><i className="fas fa-file-import" /></div>
                <div>
                  <strong>Nhập từ file Excel / CSV</strong>
                  <span>Tải báo cáo lên để tự đọc và điền số liệu hàng loạt</span>
                </div>
              </button>
            </>
          )}
        </div>
        <div className="btn-group">
          <button className="btn btn-outline" type="button" onClick={props.onClose}>Đóng</button>
        </div>
      </ModalShell>
    );
  }
  if (modal.type === 'imagePreview') {
    return (
      <ModalShell onClose={props.onClose}>
        <h2>{modal.product?.name || 'Ảnh sản phẩm'}</h2>
        <div className="modal-sub">
          {[modal.product?.brand, modal.product?.category, modal.product?.list_price != null ? money(modal.product.list_price) : null].filter(Boolean).join(' · ') || 'Xem ảnh sản phẩm'}
        </div>
        <div className="lightbox-wrap">
          <img src={modal.product?.image_url} alt={modal.product?.name || ''} className="lightbox-img" />
        </div>
        <div className="btn-group">
          <button className="btn btn-outline" type="button" onClick={() => props.onOpen({ type: 'product', product: modal.product })}>
            <i className="fas fa-pen" />Sửa sản phẩm
          </button>
          <button className="btn btn-gold" type="button" onClick={props.onClose}>Đóng</button>
        </div>
      </ModalShell>
    );
  }
  return <ActionModal key={`${modal.type}-${modal.order?.id || modal.customer?.id || modal.product?.id || modal.targetUser?.id || ''}`} modal={modal} {...props} />;
}

function ActionModal({ modal, customers, categories, orders, owners, user, onClose, onSubmit, onOpen, onNotify }) {
  const order = modal.order;
  const [uploading, setUploading] = useState(false);
  const [uploadMeta, setUploadMeta] = useState('');
  const otherCustomers = modal.type === 'mergeCustomer'
    ? customers.filter((c) => c.id !== modal.customer?.id).sort((a, b) => a.full_name.localeCompare(b.full_name, 'vi'))
    : [];

  const [value, setValue] = useState(() => ({
    status: order?.status && TRANSITIONS[order.status]?.[0] || '',
    leg: 'vn_last_mile',
    tracking_no: '',
    carrier: '',
    shipped_on: todayISO(),
    amount: order?.withdrawable_amount || '',
    kind: order ? ((order.withdrawn_amount > 0 || (order.is_fully_paid && order.balance_amount > 0)) ? 'balance' : 'deposit') : 'other',
    withdrawn_on: todayISO(),
    note: modal.customer?.note || '',
    vip: modal.customer?.vip_override == null ? 'auto' : modal.customer.vip_override ? '1' : '0',
    paymentKind: 'balance',
    paymentAmount: order?.amount_due || '',
    paymentMethod: 'bank_transfer',
    paid_on: todayISO(),
    name: modal.customer?.full_name || modal.product?.name || '',
    ig: modal.customer?.ig_handle || '',
    phone: modal.customer?.phone || '',
    targetCustomerId: otherCustomers[0]?.id ? String(otherCustomers[0].id) : '',
    description: '',
    brand: modal.product?.brand || '',
    category: modal.product?.category || '',
    list_price: modal.product?.list_price ?? '',
    unit_cost: modal.product?.unit_cost ?? '',
    image_url: modal.product?.image_url || '',
    categoryId: categories[0]?.id || '',
    expenseDate: todayISO(),
    period: todayISO().slice(0, 7),
    shipFee: '',
    orderId: order?.id || '',
    fullName: user?.full_name || '',
    profilePhone: user?.phone || '',
    currentPassword: '',
    seat: String(user?.owner_id ?? owners?.[0]?.id ?? 1),
    old_account: 'disable',
    new_name: modal.targetUser?.full_name || modal.targetUser?.username || '',
  }));

  const set = (key, next) => setValue((current) => ({ ...current, [key]: next }));
  const submit = (type, extra = {}) => onSubmit({ type, values: { ...value, ...extra }, modal });

  const title = {
    status: 'Cập nhật trạng thái đơn',
    shipment: 'Thêm vận đơn',
    withdraw: 'Rút tiền khỏi quỹ',
    payment: 'Ghi nhận thanh toán',
    cost: 'Thêm giá vốn / chi phí',
    customer: 'Sửa khách hàng',
    mergeCustomer: `Gộp "${modal.customer?.full_name || ''}" vào…`,
    handover: `Bàn giao ghế chủ shop cho ${modal.targetUser?.full_name || modal.targetUser?.username || ''}`,
    product: modal.product ? 'Sửa sản phẩm' : 'Thêm sản phẩm',
    expense: 'Thêm chi phí',
    category: 'Thêm khoản mục',
    profile: 'Tài khoản của tôi',
  }[modal.type] || 'HIMO';

  if (modal.type === 'customer') {
    return (
      <ModalShell onClose={onClose}>
        <h2>{title}</h2>
        <div className="modal-sub">Cập nhật thông tin khách hàng</div>
        <Field label="Tên khách"><input value={value.name} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label="Instagram"><input value={value.ig} onChange={(e) => set('ig', e.target.value)} /></Field>
        <Field label="Số điện thoại"><input value={value.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
        <Field label="Hạng VIP">
          <select value={value.vip} onChange={(e) => set('vip', e.target.value)}>
            <option value="auto">Tự động theo tổng chi tiêu</option>
            <option value="1">Luôn là VIP</option>
            <option value="0">Không phải VIP</option>
          </select>
        </Field>
        <Field label="Ghi chú"><input value={value.note} onChange={(e) => set('note', e.target.value)} /></Field>
        <div className="btn-group">
          <button className="btn btn-outline" type="button" onClick={onClose}>Hủy</button>
          <button className="btn btn-gold" type="button" onClick={() => submit('updateCustomer')}>Lưu</button>
        </div>
      </ModalShell>
    );
  }

  if (modal.type === 'mergeCustomer') {
    return (
      <ModalShell onClose={onClose}>
        <h2>{title}</h2>
        <div className="modal-sub">Toàn bộ đơn của khách này được chuyển sang khách đích; hồ sơ này sẽ ẩn đi. Không hoàn tác được.</div>
        {otherCustomers.length ? (
          <>
            <Field label="Khách đích (giữ lại)">
              <select value={value.targetCustomerId} onChange={(e) => set('targetCustomerId', e.target.value)}>
                {otherCustomers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.full_name}{c.ig_handle ? ` — @${c.ig_handle}` : ''}{c.phone ? ` — ${c.phone}` : ''}
                  </option>
                ))}
              </select>
            </Field>
            <div className="btn-group">
              <button className="btn btn-outline" type="button" onClick={onClose}>Hủy</button>
              <button className="btn btn-gold" type="button" onClick={() => submit('mergeCustomer')}>
                <i className="fas fa-code-merge" />Gộp khách
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="empty-note">Chưa có khách nào khác để gộp.</div>
            <div className="btn-group"><button className="btn btn-outline" type="button" onClick={onClose}>Đóng</button></div>
          </>
        )}
      </ModalShell>
    );
  }

  if (modal.type === 'handover') {
    return (
      <ModalShell onClose={onClose}>
        <h2>{title}</h2>
        <div className="modal-sub">
          Người này sẽ thay một chủ shop hiện tại và thấy toàn bộ dữ liệu như chủ. Cần chủ CÒN LẠI duyệt (người rời ghế cũng là một bên đồng ý). Tỷ lệ chia lợi nhuận của ghế giữ nguyên.
        </div>
        <Field label="Ghế được thay">
          <select value={value.seat} onChange={(e) => set('seat', e.target.value)}>
            {(owners || []).map((o) => (
              <option key={o.id} value={o.id}>
                Ghế {o.id} — {o.name} ({o.share_bp / 100}% lợi nhuận){o.id === user?.owner_id ? ' · ghế của bạn' : ''}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Tài khoản của người rời ghế">
          <select value={value.old_account} onChange={(e) => set('old_account', e.target.value)}>
            <option value="disable">Khóa tài khoản (không đăng nhập được nữa)</option>
            <option value="staff">Giữ lại làm nhân viên</option>
          </select>
        </Field>
        <Field label="Tên hiển thị khi chia lợi nhuận" hint="Hiện ở bảng lợi nhuận và nhật ký">
          <input value={value.new_name} onChange={(e) => set('new_name', e.target.value)} />
        </Field>
        <div className="btn-group">
          <button className="btn btn-outline" type="button" onClick={onClose}>Hủy</button>
          <button className="btn btn-gold" type="button" onClick={() => submit('handover')}>
            <i className="fas fa-key" />Gửi đề nghị bàn giao
          </button>
        </div>
      </ModalShell>
    );
  }

  if (modal.type === 'product') {
    const handleImagePick = async (event) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file) return;
      setUploading(true);
      try {
        const compressed = await compressProductImage(file, 400, 0.72);
        const uploaded = await api('POST', '/api/uploads/product-image', { data_url: compressed.dataUrl });
        set('image_url', uploaded.data.url);
        setUploadMeta(`Đã nén còn ${Math.max(1, Math.round(uploaded.data.size / 1024))} KB (${compressed.width}×${compressed.height} WebP)`);
      } catch (err) {
        onNotify?.(err.message || 'Không tải được ảnh', 'fa-triangle-exclamation');
      } finally {
        setUploading(false);
      }
    };
    return (
      <ModalShell onClose={onClose}>
        <h2>{title}</h2>
        <div className="modal-sub">Ảnh được tự động nén siêu nhẹ (WebP ~10–25 KB) và lưu riêng ngoài database.</div>
        <Field label="Ảnh sản phẩm (không bắt buộc)">
          <div className="prod-upload-box">
            {value.image_url ? (
              <img className="prod-upload-preview" src={value.image_url} alt={value.name || 'Xem trước'} />
            ) : (
              <div className="prod-upload-placeholder"><i className="fas fa-image" /></div>
            )}
            <div className="prod-upload-controls">
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <label className="btn btn-outline btn-sm" style={{ cursor: uploading ? 'wait' : 'pointer', margin: 0 }}>
                  <i className={`fas ${uploading ? 'fa-spinner fa-spin' : 'fa-upload'}`} />
                  {uploading ? 'Đang nén & tải…' : value.image_url ? 'Đổi ảnh' : 'Chọn ảnh'}
                  <input type="file" accept="image/*" hidden disabled={uploading} onChange={handleImagePick} />
                </label>
                {value.image_url && (
                  <button className="btn btn-danger btn-sm" type="button" disabled={uploading} onClick={() => { set('image_url', ''); setUploadMeta(''); }}>
                    <i className="fas fa-trash" />Xóa ảnh
                  </button>
                )}
              </div>
              <div className="hint" style={{ marginTop: 6 }}>
                {uploadMeta || 'Tự thu nhỏ tối đa 400×400px sang WebP để tải cực nhanh.'}
              </div>
            </div>
          </div>
        </Field>
        <Field label="Tên sản phẩm"><input value={value.name} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label="Thương hiệu"><input value={value.brand} onChange={(e) => set('brand', e.target.value)} /></Field>
        <Field label="Nhóm"><input value={value.category} onChange={(e) => set('category', e.target.value)} /></Field>
        <div className="form-row">
          <Field label="Giá bán tham khảo"><MoneyInput value={value.list_price} onChange={(val) => set('list_price', val)} placeholder="1.000.000" /></Field>
          <Field label="Giá vốn tham khảo"><MoneyInput value={value.unit_cost} onChange={(val) => set('unit_cost', val)} placeholder="650.000" /></Field>
        </div>
        <div className="btn-group">
          <button className="btn btn-outline" type="button" onClick={onClose}>Hủy</button>
          <button className="btn btn-gold" type="button" disabled={uploading} onClick={() => submit('saveProduct')}>Lưu</button>
        </div>
      </ModalShell>
    );
  }

  if (modal.type === 'expense') {
    return (
      <ModalShell onClose={onClose}>
        <h2>{title}</h2>
        <Field label="Khoản mục">
          <select value={value.categoryId} onChange={(e) => set('categoryId', e.target.value)}>
            {categories.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}
          </select>
        </Field>
        <Field label="Ngày chi"><input type="date" value={value.expenseDate} onChange={(e) => set('expenseDate', e.target.value)} /></Field>
        <div className="form-row">
          <Field label="Số tiền"><MoneyInput value={value.amount} onChange={(val) => set('amount', val)} placeholder="500.000" /></Field>
          <Field label="Tiền ship"><MoneyInput value={value.shipFee} onChange={(val) => set('shipFee', val)} placeholder="0" /></Field>
        </div>
        <Field label="Diễn giải"><input value={value.description} onChange={(e) => set('description', e.target.value)} /></Field>
        <Field label="Gắn với đơn (không bắt buộc)">
          <select value={value.orderId} onChange={(e) => set('orderId', e.target.value)}>
            <option value="">Không gắn đơn</option>
            {orders.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.customer_name}</option>)}
          </select>
        </Field>
        <div className="btn-group">
          <button className="btn btn-outline" type="button" onClick={onClose}>Hủy</button>
          <button className="btn btn-gold" type="button" onClick={() => submit('createExpense')}>Lưu khoản chi</button>
        </div>
      </ModalShell>
    );
  }

  if (modal.type === 'category') {
    return (
      <ModalShell onClose={onClose}>
        <h2>{title}</h2>
        <Field label="Tên khoản mục"><input value={value.name} onChange={(e) => set('name', e.target.value)} placeholder="vd: Quảng cáo" /></Field>
        <Field label="Nhóm">
          <select value={value.category} onChange={(e) => set('category', e.target.value)}>
            <option value="other">Khác</option>
            <option value="purchase">Cọc hàng</option>
            <option value="marketing">Marketing</option>
            <option value="shipping">Vận chuyển</option>
            <option value="packaging">Đóng gói</option>
            <option value="tax">Thuế</option>
          </select>
        </Field>
        <div className="btn-group">
          <button className="btn btn-outline" type="button" onClick={onClose}>Hủy</button>
          <button className="btn btn-gold" type="button" onClick={() => submit('createCategory')}>Lưu</button>
        </div>
      </ModalShell>
    );
  }

  if (modal.type === 'profile') {
    return (
      <ModalShell onClose={onClose}>
        <h2>{title}</h2>
        <div className="modal-sub">Email: {user?.email || 'chưa có'} · SĐT: {user?.phone || 'chưa có'}</div>
        <Field label="Họ và tên"><input value={value.fullName} onChange={(e) => set('fullName', e.target.value)} autoComplete="name" /></Field>
        <Field label="Số điện thoại (đăng nhập được bằng SĐT)"><input type="tel" value={value.profilePhone} onChange={(e) => set('profilePhone', e.target.value)} autoComplete="tel" /></Field>
        <Field label="Mật khẩu hiện tại" hint="Chỉ cần nhập khi đổi số điện thoại">
          <input type="password" name="profile_confirm_pw" autoComplete="new-password" placeholder="Nhập khi đổi SĐT" value={value.currentPassword} onChange={(e) => set('currentPassword', e.target.value)} />
        </Field>
        <div className="btn-group" style={{ flexWrap: 'wrap' }}>
          <button className="btn btn-outline" type="button" onClick={() => onOpen({ type: 'email' })}>
            <i className="fas fa-envelope" />{user?.email ? 'Đổi email' : 'Thêm email'}
          </button>
          <button className="btn btn-outline" type="button" onClick={() => onOpen({ type: 'password' })}>
            <i className="fas fa-key" />Đổi mật khẩu
          </button>
          <button className="btn btn-outline" type="button" onClick={onClose}>Hủy</button>
          <button className="btn btn-gold" type="button" onClick={() => submit('updateProfile')}>Lưu</button>
        </div>
      </ModalShell>
    );
  }

  if (modal.type === 'status') {
    return (
      <ModalShell onClose={onClose}>
        <h2>{title}</h2>
        <div className="modal-sub">Đơn {order.code} · trạng thái hiện tại: {STATUS[order.status]?.label}</div>
        <Field label="Trạng thái mới">
          <select value={value.status} onChange={(e) => set('status', e.target.value)}>
            {(TRANSITIONS[order.status] || []).map((status) => <option key={status} value={status}>{STATUS[status]?.label}</option>)}
          </select>
        </Field>
        <Field label="Ghi chú"><input value={value.note} onChange={(e) => set('note', e.target.value)} /></Field>
        <div className="btn-group">
          <button className="btn btn-outline" type="button" onClick={onClose}>Hủy</button>
          <button className="btn btn-gold" type="button" onClick={() => submit('changeStatus')}>Cập nhật</button>
        </div>
      </ModalShell>
    );
  }

  if (modal.type === 'shipment') {
    return (
      <ModalShell onClose={onClose}>
        <h2>{title}</h2>
        <Field label="Chặng vận chuyển">
          <select value={value.leg} onChange={(e) => set('leg', e.target.value)}>
            {Object.entries(LEG).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
          </select>
        </Field>
        <div className="form-row">
          <Field label="Đơn vị vận chuyển"><input value={value.carrier} onChange={(e) => set('carrier', e.target.value)} placeholder="vd: J&T, Grab" /></Field>
          <Field label="Mã vận đơn"><input value={value.tracking_no} onChange={(e) => set('tracking_no', e.target.value)} /></Field>
        </div>
        <Field label="Ngày gửi"><input type="date" value={value.shipped_on} onChange={(e) => set('shipped_on', e.target.value)} /></Field>
        <div className="btn-group">
          <button className="btn btn-outline" type="button" onClick={onClose}>Hủy</button>
          <button className="btn btn-gold" type="button" onClick={() => submit('createShipment')}>Lưu vận đơn</button>
        </div>
      </ModalShell>
    );
  }

  if (modal.type === 'withdraw') {
    const isRound2 = order && (order.withdrawn_amount > 0 || (order.is_fully_paid && order.balance_amount > 0));
    const profitPool = order ? (order.profit_pool ?? Math.max(0, order.total_amount - (order.cost_amount || 0))) : 0;
    const realizedProfit = order ? (order.realized_profit ?? Math.max(0, Math.min(order.received_amount, order.total_amount) - (order.cost_amount || 0))) : 0;
    const pendingCod = order ? (order.pending_cod_profit ?? Math.max(0, (order.fund_remaining || 0) - (order.withdrawable_amount || 0))) : 0;
    return (
      <ModalShell onClose={onClose}>
        <h2>{order ? (isRound2 ? 'Rút lợi nhuận đợt 2 (hàng về)' : 'Rút lợi nhuận đợt 1 (lúc cọc)') : title}</h2>
        <div className="modal-sub">
          {order
            ? `Đơn ${order.code} · ${order.customer_name || ''} — Quỹ chỉ cho rút phần LỢI NHUẬN, giữ nguyên tiền vốn mua hàng.`
            : 'Rút một khoản không gắn đơn hàng. Mọi chủ shop đều thấy chi tiết lần rút theo ngày.'}
        </div>
        {order && (
          <>
            {!order.has_cost && (
              <div className="import-warn-box" style={{ marginTop: 0, marginBottom: 12 }}>
                <i className="fas fa-triangle-exclamation" /> Đơn này <strong>chưa nhập giá vốn</strong> nên hệ thống chưa tách riêng được tiền vốn và tiền lời.
                <div style={{ marginTop: 8 }}>
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => onOpen({ type: 'cost', order })}>
                    <i className="fas fa-coins" />Nhập giá vốn trước
                  </button>
                </div>
              </div>
            )}
            <div className="wd-breakdown">
              <div className="wd-b-row"><span>Tổng đơn (Cọc + COD)</span><strong className="num">{money(order.total_amount)}</strong></div>
              <div className="wd-b-row"><span>Giá vốn mua hàng (giữ lại)</span><strong className="num">{order.has_cost ? `−${money(order.cost_amount)}` : 'Chưa nhập'}</strong></div>
              <div className="wd-b-row"><span>Tổng lợi nhuận của đơn</span><strong className="num">{money(profitPool)}</strong></div>
              <div className="wd-b-row"><span>Khách đã trả ({money(order.received_amount)}) − Vốn</span><strong className="num">{money(realizedProfit)}</strong></div>
              {order.withdrawn_amount > 0 && (
                <div className="wd-b-row"><span>Đã rút trước đó</span><strong className="num">−{money(order.withdrawn_amount)}</strong></div>
              )}
              <div className="wd-b-row highlight">
                <span>Có thể rút ngay hôm nay</span>
                <strong className="num">{money(order.withdrawable_amount)}</strong>
              </div>
              {pendingCod > 0 && (
                <div className="wd-b-row wait">
                  <span>Còn lại chờ hàng về / thu COD (đợt 2)</span>
                  <strong className="num">{money(pendingCod)}</strong>
                </div>
              )}
            </div>
          </>
        )}
        <Field label="Đợt rút">
          <select value={value.kind} onChange={(e) => set('kind', e.target.value)}>
            {Object.entries(WD_KIND).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
          </select>
        </Field>
        <Field label="Số tiền rút" hint={order ? `Tối đa ${money(order.withdrawable_amount)} (chỉ phần lời đã thu)` : undefined}>
          <MoneyInput value={value.amount} onChange={(val) => set('amount', val)} placeholder="500.000" />
        </Field>
        <Field label="Ngày rút"><input type="date" value={value.withdrawn_on} onChange={(e) => set('withdrawn_on', e.target.value)} /></Field>
        <Field label="Ghi chú (hiển thị cho các chủ shop)" hint="VD: Rút lời đợt 1 hôm khách cọc / Rút nốt đợt 2 hàng đã về">
          <input value={value.note} onChange={(e) => set('note', e.target.value)} placeholder="Ghi rõ lý do hoặc cách chia..." />
        </Field>
        <div className="wd-transparency-note">
          <i className="fas fa-bell" /> Khi lưu, lần rút này sẽ hiện ngay trong <strong>Nhật ký rút quỹ theo ngày</strong> (kèm tên bạn &amp; giờ rút) và tự động gửi email tổng hợp cho chủ shop còn lại.
        </div>
        <div className="btn-group">
          <button className="btn btn-outline" type="button" onClick={onClose}>Hủy</button>
          <button className="btn btn-gold" type="button" disabled={order && order.withdrawable_amount <= 0} onClick={() => submit('createWithdrawal')}>
            <i className="fas fa-hand-holding-dollar" />Lưu lần rút
          </button>
        </div>
      </ModalShell>
    );
  }

  if (modal.type === 'payment') {
    return (
      <ModalShell onClose={onClose}>
        <h2>{title}</h2>
        <Field label="Loại thanh toán">
          <select value={value.paymentKind} onChange={(e) => set('paymentKind', e.target.value)}>
            {Object.entries(PAY_KIND).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
          </select>
        </Field>
        <div className="form-row">
          <Field label="Số tiền"><MoneyInput value={value.paymentAmount} onChange={(val) => set('paymentAmount', val)} placeholder="500.000" /></Field>
          <Field label="Phương thức">
            <select value={value.paymentMethod} onChange={(e) => set('paymentMethod', e.target.value)}>
              {Object.entries(PAY_METHOD).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Ngày nhận"><input type="date" value={value.paid_on} onChange={(e) => set('paid_on', e.target.value)} /></Field>
        <div className="btn-group">
          <button className="btn btn-outline" type="button" onClick={onClose}>Hủy</button>
          <button className="btn btn-gold" type="button" onClick={() => submit('createPayment')}>Lưu thanh toán</button>
        </div>
      </ModalShell>
    );
  }

  if (modal.type === 'cost') {
    return (
      <ModalShell onClose={onClose}>
        <h2>{title}</h2>
        <Field label="Khoản mục">
          <select value={value.categoryId} onChange={(e) => set('categoryId', e.target.value)}>
            {categories.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}
          </select>
        </Field>
        <Field label="Số tiền"><MoneyInput value={value.amount} onChange={(val) => set('amount', val)} placeholder="800.000" /></Field>
        <Field label="Ngày chi"><input type="date" value={value.expenseDate} onChange={(e) => set('expenseDate', e.target.value)} /></Field>
        <Field label="Diễn giải"><input value={value.description} onChange={(e) => set('description', e.target.value)} placeholder={`Giá vốn đơn ${order?.code || ''}`} /></Field>
        <div className="btn-group">
          <button className="btn btn-outline" type="button" onClick={onClose}>Hủy</button>
          <button className="btn btn-gold" type="button" onClick={() => submit('createCost')}>Lưu giá vốn</button>
        </div>
      </ModalShell>
    );
  }

  return null;
}
