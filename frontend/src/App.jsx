import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api, fetchAll, fetchAllPlain, getToken, setToken } from './api.js';
import { availableYears, money } from './utils.js';
import Layout from './components/Layout.jsx';
import Auth from './components/Auth.jsx';
import Dashboard from './components/Dashboard.jsx';
import { CustomersTab, ExpensesTab, OrdersTab, ProductsTab } from './components/DataTabs.jsx';
import { AccountsTab, FundTab, ProfitTab, TaxTab, TransparencyTab } from './components/OwnerTabs.jsx';
import ReportsTab from './components/ReportsTab.jsx';
import Modals, { ConfirmDialog } from './components/Modals.jsx';
import AIAssistant from './components/AIAssistant.jsx';
import himoLogo from './assets/himo-logo.png';

const EMPTY_STATE = {
  user: null,
  customers: [], orders: [], products: [], categories: [], expenses: [],
  settings: null, owners: [], fund: null, pending: [], withdrawals: [],
  dash: {}, monthly: {}, users: [], changes: { waiting_for_me: [], mine_pending: [], recent: [] }, verify: null,
};

function warnMessages(result, notify) {
  (result?.warnings || []).forEach((warning) => notify(warning, 'fa-triangle-exclamation'));
}

export default function App() {
  const [state, setState] = useState(EMPTY_STATE);
  const [selectedYear, setSelectedYear] = useState('');
  const [tab, setTab] = useState('dashboard');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [modal, setModal] = useState(null);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [toasts, setToasts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [auditRefreshKey, setAuditRefreshKey] = useState(0);
  const [theme, setTheme] = useState(() => {
    try {
      return window.localStorage.getItem('himo_theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { window.localStorage.setItem('himo_theme', theme); } catch {}
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'light' ? '#F3F2EF' : '#0E0E10');
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((current) => (current === 'dark' ? 'light' : 'dark'));
  }, []);

  const notify = useCallback((message, icon = 'fa-circle-check') => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((current) => [...current, { id, message, icon }]);
    window.setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), 4200);
  }, []);

  const loadData = useCallback(async (currentUser, preferredYear = '') => {
    setLoading(true);
    setError('');
    try {
      const [customers, orders, expenses, productsResult, categoriesResult] = await Promise.all([
        fetchAll('/api/customers'), fetchAll('/api/orders'), fetchAll('/api/expenses'),
        api('GET', '/api/products'), api('GET', '/api/expense-categories'),
      ]);
      const products = productsResult.data || [];
      const categories = categoriesResult.data || [];
      const years = availableYears(orders, expenses);
      const currentYear = new Date().getFullYear().toString();
      const nextYear = preferredYear && years.includes(preferredYear) ? preferredYear : (years.includes(currentYear) ? currentYear : years[years.length - 1]);
      const next = { ...EMPTY_STATE, user: currentUser, customers, orders, expenses, products, categories };

      if (currentUser.role === 'owner') {
        const [settingsResult, fundResult, pendingResult, withdrawals, usersResult, changesResult] = await Promise.all([
          api('GET', '/api/settings'), api('GET', '/api/fund'), api('GET', '/api/fund/pending'), fetchAllPlain('/api/fund/withdrawals'),
          api('GET', '/api/users'), api('GET', '/api/changes'),
        ]);
        next.settings = settingsResult.data;
        next.owners = settingsResult.data.owners || [];
        next.fund = fundResult.data;
        next.pending = pendingResult.data || [];
        next.withdrawals = withdrawals;
        next.users = usersResult.data || [];
        next.changes = changesResult.data || next.changes;
        // Chỉ tải báo cáo của năm đang chọn + năm liền trước (thay vì tải toàn bộ mọi năm cùng lúc)
        const idx = years.indexOf(nextYear);
        const targetYears = [nextYear, idx > 0 ? years[idx - 1] : null].filter(Boolean);
        const reportYears = targetYears.length ? targetYears : [nextYear];
        const [dashResults, monthlyResults] = await Promise.all([
          Promise.all(reportYears.map((year) => api('GET', `/api/reports/dashboard?year=${year}`).then((result) => [year, result.data]))),
          Promise.all(reportYears.map((year) => api('GET', `/api/reports/monthly?year=${year}`).then((result) => [year, result.data]))),
        ]);
        next.dash = Object.fromEntries(dashResults);
        next.monthly = Object.fromEntries(monthlyResults);
      }
      setState(next);
      setSelectedYear(nextYear || '');
      setTab((current) => (current && (currentUser.role === 'owner' || !['dashboard', 'fund', 'profit', 'reports', 'tax', 'transparency', 'accounts'].includes(current)) ? current : (currentUser.role === 'owner' ? 'dashboard' : 'orders')));
      setAuditRefreshKey((k) => k + 1);
    } catch (loadError) {
      if (loadError.status === 401) {
        setToken('');
        setState(EMPTY_STATE);
      } else {
        setError(loadError.message || 'Không tải được dữ liệu');
      }
      throw loadError;
    } finally {
      setLoading(false);
    }
  }, []);

  const authenticated = useCallback(async (user) => {
    await loadData(user);
  }, [loadData]);

  useEffect(() => {
    let active = true;
    const token = getToken();
    if (!token) {
      setLoading(false);
      return () => { active = false; };
    }
    api('GET', '/api/me')
      .then((result) => active && authenticated(result.data))
      .catch(() => {
        if (!active) return;
        setToken('');
        setLoading(false);
      });
    return () => { active = false; };
  }, [authenticated]);

  useEffect(() => {
    document.body.classList.toggle('role-owner', state.user?.role === 'owner');
    document.body.classList.toggle('role-staff', Boolean(state.user && state.user.role !== 'owner'));
  }, [state.user]);

  // Tải bổ sung báo cáo khi người dùng đổi sang một năm khác chưa có trong bộ nhớ đệm
  useEffect(() => {
    if (state.user?.role !== 'owner' || !selectedYear) return;
    if (state.dash[selectedYear] && state.monthly[selectedYear]) return;
    let cancelled = false;
    Promise.all([
      api('GET', `/api/reports/dashboard?year=${selectedYear}`),
      api('GET', `/api/reports/monthly?year=${selectedYear}`),
    ]).then(([dashRes, monthlyRes]) => {
      if (cancelled) return;
      setState((prev) => ({
        ...prev,
        dash: { ...prev.dash, [selectedYear]: dashRes.data },
        monthly: { ...prev.monthly, [selectedYear]: monthlyRes.data },
      }));
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [selectedYear, state.user?.role, state.dash, state.monthly]);

  const refresh = async () => {
    if (!state.user) return;
    const meResult = await api('GET', '/api/me').catch(() => ({ data: state.user }));
    await loadData(meResult.data || state.user, selectedYear);
  };

  const logout = () => {
    setConfirmDialog({
      tone: 'info',
      icon: 'fa-right-from-bracket',
      title: 'Đăng xuất khỏi HIMO',
      message: 'Bạn có chắc muốn kết thúc phiên đăng nhập hiện tại trên thiết bị này?',
      highlight: state.user?.full_name || state.user?.username,
      confirmText: 'Đăng xuất',
      confirmIcon: 'fa-right-from-bracket',
      onConfirm: async () => {
        try { await api('POST', '/api/auth/logout'); } catch { /* token may already be expired */ }
        setToken('');
        setState(EMPTY_STATE);
        setModal(null);
        setTab('dashboard');
        setLoading(false);
      },
    });
  };

  const submitModal = async ({ type, values, modal: currentModal }) => {
    try {
      let result;
      if (type === 'createOrder') {
        result = await api('POST', '/api/orders', values);
        notify(`Đã tạo đơn ${result.data.code}`, 'fa-receipt');
      } else if (type === 'changeStatus') {
        result = await api('POST', `/api/orders/${currentModal.order.id}/status`, { status: values.status, note: values.note || undefined });
        notify('Đã cập nhật trạng thái đơn');
      } else if (type === 'createShipment') {
        result = await api('POST', `/api/orders/${currentModal.order.id}/shipments`, { leg: values.leg, carrier: values.carrier || undefined, tracking_no: values.tracking_no, shipped_on: values.shipped_on || undefined });
        notify('Đã thêm vận đơn');
      } else if (type === 'createWithdrawal') {
        result = await api('POST', '/api/fund/withdrawals', { order_id: currentModal.order?.id, amount: Number(values.amount), kind: values.kind, withdrawn_on: values.withdrawn_on, note: values.note || undefined });
        notify(result?.data?.pending ? 'Đã gửi đề nghị rút quỹ' : 'Đã ghi nhận lần rút');
      } else if (type === 'createPayment') {
        result = await api('POST', `/api/orders/${currentModal.order.id}/payments`, { kind: values.paymentKind, amount: Number(values.paymentAmount), method: values.paymentMethod, paid_on: values.paid_on });
        notify('Đã ghi nhận thanh toán');
      } else if (type === 'createCost') {
        result = await api('POST', '/api/expenses', { order_id: currentModal.order.id, category_id: Number(values.categoryId), amount: Number(values.amount), ship_fee: 0, expense_date: values.expenseDate, description: values.description || undefined });
        notify('Đã thêm giá vốn');
      } else if (type === 'updateCustomer') {
        result = await api('PATCH', `/api/customers/${currentModal.customer.id}`, {
          full_name: values.name,
          ig_handle: values.ig || null,
          phone: values.phone || null,
          note: values.note || null,
          vip_override: values.vip === 'auto' ? null : values.vip === '1',
        });
        notify('Đã cập nhật khách hàng');
      } else if (type === 'mergeCustomer') {
        const target = state.customers.find((c) => String(c.id) === String(values.targetCustomerId));
        if (!target) throw new Error('Chọn khách đích để gộp');
        setConfirmDialog({
          tone: 'warning',
          icon: 'fa-code-merge',
          title: 'Xác nhận gộp khách hàng',
          message: 'Toàn bộ đơn hàng sẽ được chuyển sang khách đích và hồ sơ cũ sẽ bị ẩn đi. Thao tác này không thể hoàn tác.',
          highlight: `${currentModal.customer.full_name}  →  ${target.full_name}`,
          confirmText: 'Gộp khách',
          confirmIcon: 'fa-code-merge',
          onConfirm: async () => {
            try {
              const res = await api('POST', `/api/customers/${target.id}/merge`, { from_id: currentModal.customer.id });
              notify('Đã gộp khách hàng', 'fa-code-merge');
              warnMessages(res, notify);
              setModal(null);
              await refresh();
            } catch (err) {
              notify(err.message || 'Gộp khách thất bại', 'fa-triangle-exclamation');
            }
          },
        });
        return;
      } else if (type === 'handover') {
        result = await api('POST', '/api/handover', {
          seat: Number(values.seat),
          to_user_id: currentModal.targetUser.id,
          old_account: values.old_account,
          new_name: values.new_name,
        });
        notify(result?.data?.pending ? 'Đã gửi đề nghị bàn giao — chờ chủ còn lại duyệt (tab Minh bạch)' : 'Đã bàn giao ghế chủ shop', result?.data?.pending ? 'fa-hourglass-half' : 'fa-key');
      } else if (type === 'saveProduct') {
        const payload = {
          name: values.name,
          brand: values.brand || undefined,
          category: values.category || undefined,
          list_price: values.list_price === '' ? null : Number(values.list_price),
          unit_cost: values.unit_cost === '' ? null : Number(values.unit_cost),
          image_url: values.image_url || null,
        };
        result = currentModal.product ? await api('PATCH', `/api/products/${currentModal.product.id}`, payload) : await api('POST', '/api/products', payload);
        notify('Đã lưu sản phẩm');
      } else if (type === 'createExpense') {
        result = await api('POST', '/api/expenses', { category_id: Number(values.categoryId), amount: Number(values.amount), ship_fee: Number(values.shipFee) || 0, expense_date: values.expenseDate, period: values.period, order_id: values.orderId ? Number(values.orderId) : undefined, description: values.description || undefined });
        notify('Đã thêm khoản chi');
      } else if (type === 'createCategory') {
        result = await api('POST', '/api/expense-categories', { name: values.name, kind: values.category || 'other' });
        notify('Đã thêm khoản mục');
      } else if (type === 'updateProfile') {
        result = await api('PATCH', '/api/me', {
          full_name: values.fullName || null,
          phone: values.profilePhone || null,
          current_password: values.currentPassword || undefined,
        });
        notify('Đã cập nhật hồ sơ', 'fa-user-check');
      }
      warnMessages(result, notify);
      setModal(null);
      await refresh();
    } catch (actionError) {
      notify(actionError.message || 'Có lỗi xảy ra', 'fa-triangle-exclamation');
    }
  };

  const action = async (payload) => {
    try {
      let result;
      if (payload.type === 'deleteExpense') {
        setConfirmDialog({
          tone: 'danger',
          icon: 'fa-trash',
          title: 'Xóa khoản chi',
          message: 'Khoản chi này sẽ bị xóa khỏi bảng chi và cập nhật lại lợi nhuận kỳ.',
          highlight: `${payload.expense.category}${payload.expense.description ? ` · ${payload.expense.description}` : ''}`,
          confirmText: 'Xóa khoản chi',
          confirmIcon: 'fa-trash',
          onConfirm: async () => {
            try {
              const res = await api('DELETE', `/api/expenses/${payload.expense.id}`);
              notify('Đã xóa khoản chi');
              warnMessages(res, notify);
              await refresh();
            } catch (err) {
              notify(err.message || 'Không xóa được khoản chi', 'fa-triangle-exclamation');
            }
          },
        });
        return;
      } else if (payload.type === 'deleteWithdrawal') {
        setConfirmDialog({
          tone: 'danger',
          icon: 'fa-trash',
          title: 'Xóa lần rút quỹ',
          message: 'Lần rút này sẽ bị xóa và số dư quỹ sẽ được hoàn lại tương ứng.',
          highlight: `${payload.withdrawal.code || 'Rút không gắn đơn'} · ${money(payload.withdrawal.amount)}`,
          confirmText: 'Xóa lần rút',
          confirmIcon: 'fa-trash',
          onConfirm: async () => {
            try {
              const res = await api('DELETE', `/api/fund/withdrawals/${payload.withdrawal.wid}`);
              notify('Đã xóa lần rút');
              warnMessages(res, notify);
              await refresh();
            } catch (err) {
              notify(err.message || 'Không xóa được lần rút', 'fa-triangle-exclamation');
            }
          },
        });
        return;
      } else if (payload.type === 'deleteProduct') {
        setConfirmDialog({
          tone: 'danger',
          icon: 'fa-trash',
          title: 'Xóa sản phẩm',
          message: 'Sản phẩm này sẽ bị xóa khỏi danh mục sản phẩm (các đơn hàng đã tạo trước đó vẫn giữ nguyên).',
          highlight: `${payload.product.name}${payload.product.brand ? ` · ${payload.product.brand}` : ''}`,
          confirmText: 'Xóa sản phẩm',
          confirmIcon: 'fa-trash',
          onConfirm: async () => {
            try {
              const res = await api('DELETE', `/api/products/${payload.product.id}`);
              notify('Đã xóa sản phẩm');
              warnMessages(res, notify);
              await refresh();
            } catch (err) {
              notify(err.message || 'Không xóa được sản phẩm', 'fa-triangle-exclamation');
            }
          },
        });
        return;
      } else if (payload.type === 'directStatus') {
        if (payload.status === 'cancelled' || payload.status === 'abandoned') {
          const label = payload.status === 'cancelled' ? 'Đã hủy' : 'Bỏ cọc';
          setConfirmDialog({
            tone: 'danger',
            icon: payload.status === 'cancelled' ? 'fa-xmark' : 'fa-ban',
            title: `Chuyển đơn sang "${label}"`,
            message: 'Đơn hàng sẽ đóng lại và không thể tiếp tục quy trình giao hàng thông thường.',
            highlight: `${payload.order.code} · ${payload.order.customer_name}`,
            confirmText: `Xác nhận ${label.toLowerCase()}`,
            onConfirm: async () => {
              try {
                const res = await api('POST', `/api/orders/${payload.order.id}/status`, { status: payload.status });
                notify('Đã cập nhật trạng thái đơn');
                warnMessages(res, notify);
                setModal(null);
                await refresh();
              } catch (err) {
                notify(err.message || 'Cập nhật trạng thái thất bại', 'fa-triangle-exclamation');
              }
            },
          });
          return;
        }
        result = await api('POST', `/api/orders/${payload.order.id}/status`, { status: payload.status });
        notify('Đã cập nhật trạng thái đơn');
        setModal(null);
      } else if (payload.type === 'approveUser') {
        result = await api('POST', `/api/users/${payload.user.id}/approve`);
        notify('Đã duyệt tài khoản', 'fa-user-shield');
      } else if (payload.type === 'rejectUser') {
        setConfirmDialog({
          tone: 'danger',
          icon: 'fa-user-xmark',
          title: 'Từ chối đăng ký tài khoản',
          message: 'Yêu cầu đăng ký của người dùng này sẽ bị từ chối và xóa khỏi hệ thống.',
          highlight: payload.user.email || payload.user.username,
          confirmText: 'Từ chối & xóa',
          confirmIcon: 'fa-xmark',
          onConfirm: async () => {
            try {
              const res = await api('DELETE', `/api/users/${payload.user.id}`);
              notify('Đã từ chối đăng ký', 'fa-user-shield');
              warnMessages(res, notify);
              await refresh();
            } catch (err) {
              notify(err.message || 'Không từ chối được đăng ký', 'fa-triangle-exclamation');
            }
          },
        });
        return;
      } else if (payload.type === 'toggleUser') {
        if (payload.user.active) {
          setConfirmDialog({
            tone: 'danger',
            icon: 'fa-lock',
            title: 'Khóa tài khoản',
            message: 'Tài khoản này sẽ bị đăng xuất ngay lập tức khỏi mọi thiết bị và không thể đăng nhập cho đến khi được mở khóa lại.',
            highlight: `${payload.user.full_name || payload.user.username}${payload.user.email ? ` · ${payload.user.email}` : ''}`,
            confirmText: 'Khóa tài khoản',
            confirmIcon: 'fa-lock',
            onConfirm: async () => {
              try {
                const res = await api('PATCH', `/api/users/${payload.user.id}`, { active: false });
                notify('Đã khóa tài khoản', 'fa-user-shield');
                warnMessages(res, notify);
                await refresh();
              } catch (err) {
                notify(err.message || 'Không khóa được tài khoản', 'fa-triangle-exclamation');
              }
            },
          });
          return;
        }
        result = await api('PATCH', `/api/users/${payload.user.id}`, { active: true });
        notify('Đã mở khóa tài khoản', 'fa-user-shield');
      } else if (payload.type === 'approveChange') {
        setConfirmDialog({
          tone: 'success',
          icon: 'fa-circle-check',
          title: 'Duyệt đề nghị thay đổi',
          message: 'Đề nghị này sẽ được áp dụng ngay lập tức và ghi vào nhật ký chung dưới tên cả hai chủ shop.',
          highlight: payload.change.title || payload.change.summary || payload.change.kind,
          confirmText: 'Duyệt & áp dụng',
          confirmIcon: 'fa-check',
          onConfirm: async () => {
            try {
              const res = await api('POST', `/api/changes/${payload.change.id}/approve`);
              notify('Đã duyệt và áp dụng đề nghị');
              warnMessages(res, notify);
              await refresh();
            } catch (err) {
              notify(err.message || 'Không duyệt được đề nghị', 'fa-triangle-exclamation');
            }
          },
        });
        return;
      } else if (payload.type === 'rejectChange') {
        setConfirmDialog({
          tone: 'danger',
          icon: 'fa-xmark',
          title: 'Từ chối đề nghị',
          message: 'Đề nghị này sẽ bị từ chối và ghi lại trong nhật ký chung để người gửi nắm thông tin.',
          highlight: payload.change.title || payload.change.kind,
          inputLabel: 'Lý do từ chối (không bắt buộc)',
          inputPlaceholder: 'vd: chưa thống nhất mức này',
          confirmText: 'Từ chối đề nghị',
          confirmIcon: 'fa-xmark',
          onConfirm: async (note) => {
            try {
              const res = await api('POST', `/api/changes/${payload.change.id}/reject`, { note: note || undefined });
              notify('Đã từ chối đề nghị');
              warnMessages(res, notify);
              await refresh();
            } catch (err) {
              notify(err.message || 'Không từ chối được đề nghị', 'fa-triangle-exclamation');
            }
          },
        });
        return;
      } else if (payload.type === 'cancelChange') {
        setConfirmDialog({
          tone: 'warning',
          icon: 'fa-rotate-left',
          title: 'Rút lại đề nghị',
          message: 'Đề nghị đang chờ duyệt của bạn sẽ bị hủy bỏ.',
          highlight: payload.change.title || payload.change.summary || payload.change.kind,
          confirmText: 'Rút lại',
          confirmIcon: 'fa-rotate-left',
          onConfirm: async () => {
            try {
              const res = await api('POST', `/api/changes/${payload.change.id}/cancel`);
              notify('Đã rút lại đề nghị');
              warnMessages(res, notify);
              await refresh();
            } catch (err) {
              notify(err.message || 'Không rút lại được đề nghị', 'fa-triangle-exclamation');
            }
          },
        });
        return;
      } else if (payload.type === 'saveSettings') {
        const shareTotal = payload.shares.reduce((sum, owner) => sum + owner.share_bp, 0);
        if (shareTotal !== 10000) throw new Error('Tổng tỷ lệ chia lợi nhuận phải bằng đúng 100%');
        const sharesChanged = payload.shares.some((owner) => {
          const cur = state.owners.find((o) => o.id === owner.id);
          return !cur || cur.share_bp !== owner.share_bp || cur.name !== owner.name;
        });
        const threshold = payload.mode === 'off' ? null : payload.mode === 'all' ? 0 : Number((payload.amount || '').replace(/\D/g, ''));
        if (payload.mode === 'over' && (!threshold || threshold <= 0)) throw new Error('Nhập mức số tiền hợp lệ lớn hơn 0');
        const curThreshold = state.settings?.settings?.withdrawal_approval_over ?? null;
        const thresholdChanged = threshold !== curThreshold;
        if (!sharesChanged && !thresholdChanged) {
          notify('Chưa có gì thay đổi so với hiện tại', 'fa-circle-info');
          return;
        }
        let sentCount = 0;
        let appliedCount = 0;
        if (sharesChanged) {
          const r1 = await api('PUT', '/api/owners', { owners: payload.shares });
          if (r1?.data?.pending) sentCount += 1; else appliedCount += 1;
          warnMessages(r1, notify);
        }
        if (thresholdChanged) {
          const r2 = await api('PUT', '/api/settings/withdrawal_approval_over', { value: threshold });
          if (r2?.data?.pending) sentCount += 1; else appliedCount += 1;
          warnMessages(r2, notify);
        }
        notify(
          sentCount ? `Đã gửi ${sentCount} đề nghị — chờ chủ còn lại duyệt` : `Đã áp dụng ${appliedCount} thay đổi cài đặt`,
          sentCount ? 'fa-hourglass-half' : 'fa-circle-check',
        );
        await refresh();
        return;
      }
      warnMessages(result, notify);
      await refresh();
    } catch (actionError) {
      notify(actionError.message || 'Có lỗi xảy ra', 'fa-triangle-exclamation');
    }
  };

  const years = useMemo(() => availableYears(state.orders, state.expenses), [state.orders, state.expenses]);
  const isOwner = state.user?.role === 'owner';
  const pendingCount = state.users.filter((user) => user.pending).length;
  const approvalCount = state.changes.waiting_for_me?.length || 0;

  if (loading && !state.user) return <div className="react-loading-screen"><img src={himoLogo} alt="HIMO" className="react-loading-logo" /><div><strong>HIMO</strong><span>Đang tải sổ quản lý…</span></div></div>;
  if (!state.user) return <Auth onAuthenticated={authenticated} theme={theme} onToggleTheme={toggleTheme} />;
  if (error && !state.orders.length) return <div className="react-error-screen"><div className="react-error-card"><img src={himoLogo} alt="HIMO" className="react-loading-logo" /><h1>Không tải được dữ liệu HIMO</h1><p>{error}</p><button type="button" onClick={() => loadData(state.user)}>Thử lại</button></div></div>;

  const safeTab = !isOwner && ['dashboard', 'fund', 'profit', 'reports', 'tax', 'transparency', 'accounts'].includes(tab) ? 'orders' : tab;
  let content;
  if (safeTab === 'dashboard') content = <Dashboard data={state.dash} orders={state.orders} expenses={state.expenses} categories={state.categories} customers={state.customers} pending={state.pending} monthly={state.monthly} selectedYear={selectedYear} setSelectedYear={setSelectedYear} years={years} settings={state.settings} />;
  else if (safeTab === 'orders') content = <OrdersTab orders={state.orders} customers={state.customers} threshold={state.settings?.settings?.vip_threshold ?? 10_000_000} isOwner={isOwner} onOpen={setModal} onAction={action} />;
  else if (safeTab === 'customers') content = <CustomersTab customers={state.customers} orders={state.orders} threshold={state.settings?.settings?.vip_threshold ?? 10_000_000} isOwner={isOwner} onOpen={setModal} />;
  else if (safeTab === 'products') content = <ProductsTab products={state.products} isOwner={isOwner} onOpen={setModal} onAction={action} />;
  else if (safeTab === 'fund') content = <FundTab fund={state.fund} pending={state.pending} withdrawals={state.withdrawals} orders={state.orders} onOpen={setModal} onAction={action} />;
  else if (safeTab === 'expenses') content = <ExpensesTab expenses={state.expenses} categories={state.categories} orders={state.orders} years={years} selectedYear={selectedYear} setSelectedYear={setSelectedYear} isOwner={isOwner} onOpen={setModal} onAction={action} />;
  else if (safeTab === 'profit') content = <ProfitTab monthly={state.monthly} orders={state.orders} expenses={state.expenses} categories={state.categories} owners={state.owners} years={years} selectedYear={selectedYear} setSelectedYear={setSelectedYear} onOpen={setModal} />;
  else if (safeTab === 'reports') content = <ReportsTab orders={state.orders} expenses={state.expenses} owners={state.owners} years={years} selectedYear={selectedYear} onOpen={setModal} onNotify={notify} />;
  else if (safeTab === 'tax') content = <TaxTab years={years} selectedYear={selectedYear} setSelectedYear={setSelectedYear} />;
  else if (safeTab === 'accounts') content = <AccountsTab users={state.users} currentUser={state.user} onOpen={setModal} onAction={action} />;
  else content = <TransparencyTab owners={state.owners} settings={state.settings} changes={state.changes} users={state.users} auditRefreshKey={auditRefreshKey} onAction={action} />;

  return <>
    <Layout isOwner={isOwner} tab={safeTab} user={state.user} theme={theme} onToggleTheme={toggleTheme} onTab={(nextTab) => { setTab(nextTab); setMobileOpen(false); }} mobileOpen={mobileOpen} onMenu={() => setMobileOpen((value) => !value)} onProfile={() => setModal({ type: 'profile' })} onPassword={() => setModal({ type: 'password' })} onLogout={logout} onQuickAdd={() => setModal({ type: 'quickAdd' })} onOpenAi={() => setAiOpen((v) => !v)} pendingCount={pendingCount} approvalCount={approvalCount} owners={state.owners}>{content}</Layout>
    <Modals modal={modal} customers={state.customers} products={state.products} categories={state.categories} orders={state.orders} owners={state.owners} users={state.users} user={state.user} isOwner={isOwner} onClose={() => setModal(null)} onOpen={setModal} onSubmit={submitModal} onAction={action} onNotify={notify} onRefresh={refresh} />
    <ConfirmDialog dialog={confirmDialog} onClose={() => setConfirmDialog(null)} />
    <AIAssistant isOwner={isOwner} user={state.user} open={aiOpen} setOpen={setAiOpen} />
    <div className="toast-wrap">{toasts.map((toast) => <div className="toast" key={toast.id}><i className={`fas ${toast.icon}`} /><span>{toast.message}</span></div>)}</div>
  </>;
}
