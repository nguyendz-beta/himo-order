export const MIN_PASSWORD = 8;

export const fmtNumber = (value) => {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (!digits) return '';
  return Number(digits).toLocaleString('vi-VN').replace(/,/g, '.');
};

export const parseMoney = (value) => {
  const digits = String(value ?? '').replace(/\D/g, '');
  return digits ? Number(digits) : 0;
};

export const money = (value) => {
  const num = Math.round(Number(value) || 0);
  const sign = num < 0 ? '-' : '';
  return `${sign}${Math.abs(num).toLocaleString('vi-VN').replace(/,/g, '.')}vnd`;
};

export const fmtDate = (value) => (value
  ? `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)}`
  : '—');

export const fmtDateTime = (value) => {
  if (!value) return '—';
  const d = new Date(value.includes('T') ? value : `${value.replace(' ', 'T')}Z`);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export const fmtTime = (value) => {
  if (!value) return '';
  const d = new Date(value.includes('T') ? value : `${value.replace(' ', 'T')}Z`);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export const todayISO = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Ho_Chi_Minh',
}).format(new Date());

export const addDays = (iso, amount) => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
};

export const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

export const mondayOf = (iso) => addDays(iso, -((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7));

export const pad2 = (value) => String(value).padStart(2, '0');
export const yearOf = (period) => String(period || '').slice(0, 4);

export const normalizeVN = (value) => (value || '').normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/đ/gi, (char) => (char === 'đ' ? 'd' : 'D'))
  .toLowerCase()
  .trim();

export const normalizePhone = (value) => (value || '').replace(/\D/g, '');

export const monthsElapsedInYear = (year) => {
  const today = todayISO();
  const currentYear = Number(today.slice(0, 4));
  const currentMonth = Number(today.slice(5, 7));
  const selected = Number(year);
  return selected < currentYear ? 12 : selected === currentYear ? currentMonth : 0;
};

export const STATUS = {
  deposited: { label: 'Đã cọc', cls: 'info', color: 'var(--himo-info)' },
  ordered: { label: 'Đã order hàng', cls: 'wait', color: 'var(--himo-warning)' },
  shipping: { label: 'Đang giao', cls: 'shipped', color: 'var(--himo-primary)' },
  delivered: { label: 'Đã giao', cls: 'ok', color: 'var(--himo-success)' },
  abandoned: { label: 'Bỏ cọc', cls: 'neutral', color: 'var(--himo-text-muted)' },
  cancelled: { label: 'Đã hủy', cls: 'block', color: 'var(--himo-danger)' },
};

export const STATUS_BUTTONS = {
  ordered: ['fa-cart-shopping', 'Đã order hàng'],
  shipping: ['fa-truck-fast', 'Đang giao'],
  delivered: ['fa-circle-check', 'Đã giao'],
  abandoned: ['fa-ban', 'Bỏ cọc'],
  cancelled: ['fa-xmark', 'Hủy đơn'],
};

export const TRANSITIONS = {
  deposited: ['ordered', 'abandoned', 'cancelled'],
  ordered: ['shipping', 'abandoned', 'cancelled'],
  shipping: ['delivered', 'cancelled'],
  delivered: [],
  abandoned: [],
  cancelled: [],
};

export const KIND_COLOR = {
  purchase: 'var(--himo-primary)',
  marketing: 'var(--himo-secondary)',
  shipping: 'var(--himo-warning)',
  packaging: 'var(--himo-success)',
  tax: 'var(--himo-danger)',
  other: 'var(--himo-text-muted)',
};

export const PAY_KIND = {
  deposit: 'Cọc',
  balance: 'Thanh toán phần còn lại',
  refund: 'Hoàn tiền cho khách',
};

export const PAY_METHOD = {
  bank_transfer: 'Chuyển khoản',
  cod: 'COD',
  grab: 'Grab',
  cash: 'Tiền mặt',
  other: 'Khác',
};

export const LEG = {
  cn_domestic: 'Chặng TQ (nội địa)',
  international: 'Quốc tế TQ → VN',
  vn_last_mile: 'Chặng VN (giao khách)',
};

export const WD_KIND = {
  deposit: 'Rút lời đợt 1 (lúc cọc)',
  balance: 'Rút lời đợt 2 (hàng về / COD)',
  other: 'Rút quỹ khác',
};

export const isClosed = (order) => order?.status === 'cancelled' || order?.status === 'abandoned';

export const availableYears = (orders, expenses) => {
  const years = new Set([todayISO().slice(0, 4)]);
  orders.forEach((order) => years.add(yearOf(order.period)));
  expenses.forEach((expense) => years.add(yearOf(expense.period)));
  return [...years].filter(Boolean).sort();
};

export const customerAddress = (customerId, orders) => {
  let latest = null;
  for (const order of orders) {
    if (order.customer_id !== customerId || !order.shipping_address) continue;
    if (!latest || order.order_date > latest.order_date || (order.order_date === latest.order_date && order.id > latest.id)) {
      latest = order;
    }
  }
  return latest?.shipping_address || '';
};

export const isPurchase = (expense, categories) => categories.find((category) => category.id === expense.category_id)?.kind === 'purchase';

export const sortByDateDesc = (a, b) => b.order_date.localeCompare(a.order_date) || b.id - a.id;


export async function compressProductImage(file, maxSide = 400, quality = 0.72) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Không đọc được file ảnh'));
      el.src = url;
    });
    const ratio = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(1, Math.round(img.naturalWidth * ratio));
    const height = Math.max(1, Math.round(img.naturalHeight * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, width, height);
    let dataUrl = canvas.toDataURL('image/webp', quality);
    if (!dataUrl.startsWith('data:image/webp')) dataUrl = canvas.toDataURL('image/jpeg', quality);
    const base64 = dataUrl.split(',')[1] || '';
    const bytes = Math.round((base64.length * 3) / 4);
    return { dataUrl, bytes, kb: Math.max(1, Math.round(bytes / 1024)), width, height };
  } finally {
    URL.revokeObjectURL(url);
  }
}
