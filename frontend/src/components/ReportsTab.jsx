import React, { useEffect, useMemo, useState } from 'react';
import { Chart } from './Dashboard.jsx';
import { CardToolbar, EmptyRow, Pagination } from './DataTabs.jsx';
import { addDays, daysBetween, fmtDate, isClosed, money, STATUS, todayISO } from '../utils.js';
import { downloadXlsx, S_STYLE } from '../xlsxExport.js';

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
  if (m === 1) return `${y - 1}-12`;
  return `${y}-${String(m - 1).padStart(2, '0')}`;
}

function calcGrowth(curr, prev) {
  if (prev === 0 && curr === 0) return { pct: 0, label: '0% (không đổi)', dir: 'flat' };
  if (prev === 0) return { pct: null, label: curr > 0 ? 'Mới phát sinh (kỳ trước 0)' : 'Giảm (kỳ trước 0)', dir: curr > 0 ? 'up' : 'down' };
  const pct = Math.round(((curr - prev) / Math.abs(prev)) * 1000) / 10;
  const sign = pct > 0 ? '+' : '';
  return { pct, label: `${sign}${pct}%`, dir: pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat' };
}

function extractProductsFromOrders(activeOrders) {
  const map = new Map();
  activeOrders.forEach((o) => {
    const raw = (o.items_text || '').trim();
    if (!raw) return;
    const parts = raw.split(/\s*[,;+]\s*/).filter(Boolean);
    const shareRev = parts.length ? Math.round((o.total_amount || 0) / parts.length) : 0;
    parts.forEach((part) => {
      const m = /^(.*?)(?:\s*[×xX]\s*(\d+))?$/.exec(part.trim());
      const name = (m?.[1] || part).trim();
      const qty = Math.max(1, Number(m?.[2]) || 1);
      const key = name.toLowerCase();
      const cur = map.get(key) || { name, qty: 0, orders: 0, revenue: 0 };
      cur.qty += qty;
      cur.orders += 1;
      cur.revenue += shareRev;
      map.set(key, cur);
    });
  });
  return [...map.values()].sort((a, b) => b.qty - a.qty || b.revenue - a.revenue);
}

export default function ReportsTab({ orders, expenses, owners, years, selectedYear, onOpen, onNotify }) {
  const today = todayISO();
  const [mode, setMode] = useState('month'); // 'range' | 'month' | 'year'
  const [fromDate, setFromDate] = useState(() => `${today.slice(0, 7)}-01`);
  const [toDate, setToDate] = useState(() => today);

  const availableMonths = useMemo(() => {
    const set = new Set([today.slice(0, 7)]);
    orders.forEach((o) => {
      if (o.order_date) set.add(o.order_date.slice(0, 7));
      if (o.period) set.add(o.period);
    });
    expenses.forEach((e) => {
      if (e.expense_date) set.add(e.expense_date.slice(0, 7));
      if (e.period) set.add(e.period);
    });
    return [...set].filter(Boolean).sort().reverse();
  }, [orders, expenses, today]);

  const [month, setMonth] = useState(() => availableMonths[0] || today.slice(0, 7));
  const [year, setYear] = useState(() => selectedYear || today.slice(0, 4));
  const [orderPage, setOrderPage] = useState(1);
  const [orderPageSize, setOrderPageSize] = useState(15);
  useEffect(() => setOrderPage(1), [mode, fromDate, toDate, month, year]);

  const applyPreset = (preset) => {
    setMode('range');
    if (preset === 'today') {
      setFromDate(today);
      setToDate(today);
    } else if (preset === '7d') {
      setFromDate(addDays(today, -6));
      setToDate(today);
    } else if (preset === '30d') {
      setFromDate(addDays(today, -29));
      setToDate(today);
    } else if (preset === 'thisMonth') {
      setFromDate(`${today.slice(0, 7)}-01`);
      setToDate(today);
    }
  };

  const report = useMemo(() => {
    const start = mode === 'range' ? (fromDate <= toDate ? fromDate : toDate) : mode === 'month' ? `${month}-01` : `${year}-01-01`;
    const end = mode === 'range' ? (fromDate <= toDate ? toDate : fromDate) : mode === 'month' ? `${month}-31` : `${year}-12-31`;

    // Kỳ trước để so sánh tăng trưởng %
    let prevLabel = '';
    let prevOrders = [];
    let prevExpenses = [];
    if (mode === 'month') {
      const pm = prevMonthStr(month);
      prevLabel = `Tháng ${Number(pm.slice(5, 7))}/${pm.slice(0, 4)}`;
      prevOrders = orders.filter((o) => (o.period || o.order_date?.slice(0, 7)) === pm && o.status !== 'cancelled');
      prevExpenses = expenses.filter((e) => (e.period || e.expense_date?.slice(0, 7)) === pm);
    } else if (mode === 'year') {
      const py = String(Number(year) - 1);
      prevLabel = `Năm ${py}`;
      prevOrders = orders.filter((o) => (o.period || o.order_date || '').startsWith(py) && o.status !== 'cancelled');
      prevExpenses = expenses.filter((e) => (e.period || e.expense_date || '').startsWith(py));
    } else {
      const span = Math.max(1, daysBetween(start, end) + 1);
      const pEnd = addDays(start, -1);
      const pStart = addDays(pEnd, -(span - 1));
      prevLabel = `${fmtDate(pStart)} – ${fmtDate(pEnd)}`;
      prevOrders = orders.filter((o) => o.order_date >= pStart && o.order_date <= pEnd && o.status !== 'cancelled');
      prevExpenses = expenses.filter((e) => e.expense_date >= pStart && e.expense_date <= pEnd);
    }

    const inOrders = orders.filter((o) => {
      if (mode === 'month') return (o.period || o.order_date?.slice(0, 7)) === month;
      if (mode === 'year') return (o.period || o.order_date || '').startsWith(year);
      return o.order_date >= start && o.order_date <= end;
    }).sort((a, b) => b.order_date.localeCompare(a.order_date) || b.id - a.id);

    const inExpenses = expenses.filter((e) => {
      if (mode === 'month') return (e.period || e.expense_date?.slice(0, 7)) === month;
      if (mode === 'year') return (e.period || e.expense_date || '').startsWith(year);
      return e.expense_date >= start && e.expense_date <= end;
    }).sort((a, b) => b.expense_date.localeCompare(a.expense_date) || b.id - a.id);

    const activeOrders = inOrders.filter((o) => o.status !== 'cancelled');
    const cancelledOrders = inOrders.filter((o) => o.status === 'cancelled');
    const revenue = activeOrders.reduce((s, o) => s + (o.total_amount || 0), 0);
    const received = activeOrders.reduce((s, o) => s + (o.received_amount || 0), 0);
    const due = activeOrders.filter((o) => !isClosed(o)).reduce((s, o) => s + Math.max(0, o.amount_due || 0), 0);
    const collectionRate = revenue > 0 ? Math.round((received / revenue) * 1000) / 10 : 0;
    const aov = activeOrders.length ? Math.round(revenue / activeOrders.length) : 0;
    const expenseTotal = inExpenses.reduce((s, e) => s + (e.amount || 0) + (e.ship_fee || 0), 0);
    const profit = revenue - expenseTotal;
    const marginPct = revenue > 0 ? Math.round((profit / revenue) * 1000) / 10 : null;
    const split = splitProfit(profit, owners);

    // Chỉ số kỳ trước & tăng trưởng %
    const prevRevenue = prevOrders.reduce((s, o) => s + (o.total_amount || 0), 0);
    const prevExpense = prevExpenses.reduce((s, e) => s + (e.amount || 0) + (e.ship_fee || 0), 0);
    const prevProfit = prevRevenue - prevExpense;
    const prevCount = prevOrders.length;
    const prevAov = prevCount ? Math.round(prevRevenue / prevCount) : 0;

    const growth = {
      prevLabel,
      prevRevenue,
      prevExpense,
      prevProfit,
      prevCount,
      prevAov,
      revenue: calcGrowth(revenue, prevRevenue),
      expense: calcGrowth(expenseTotal, prevExpense),
      profit: calcGrowth(profit, prevProfit),
      orders: calcGrowth(activeOrders.length, prevCount),
      aov: calcGrowth(aov, prevAov),
    };

    // Top sản phẩm bán chạy nhất trong kỳ
    const topProducts = extractProductsFromOrders(activeOrders).slice(0, 10);

    // Top khách hàng mua nhiều nhất trong kỳ
    const custMap = new Map();
    activeOrders.forEach((o) => {
      const k = o.customer_id || o.customer_name;
      const cur = custMap.get(k) || { name: o.customer_name, ig: o.customer_ig || '', count: 0, total: 0 };
      cur.count += 1;
      cur.total += o.total_amount || 0;
      custMap.set(k, cur);
    });
    const topCustomers = [...custMap.values()].sort((a, b) => b.total - a.total || b.count - a.count).slice(0, 10);

    // Phân bổ chi phí theo khoản mục
    const expCatMap = new Map();
    inExpenses.forEach((e) => {
      const k = e.category || 'Khác';
      const cur = expCatMap.get(k) || { name: k, count: 0, total: 0 };
      cur.count += 1;
      cur.total += (e.amount || 0) + (e.ship_fee || 0);
      expCatMap.set(k, cur);
    });
    const expenseByCategory = [...expCatMap.values()].sort((a, b) => b.total - a.total);

    // Phân bổ trạng thái đơn hàng
    const statusBreakdown = Object.entries(STATUS).map(([key, meta]) => {
      const list = inOrders.filter((o) => o.status === key);
      const total = list.reduce((s, o) => s + (o.total_amount || 0), 0);
      const pct = inOrders.length ? Math.round((list.length / inOrders.length) * 1000) / 10 : 0;
      return { key, label: meta.label, cls: meta.cls, color: meta.color, count: list.length, total, pct };
    });

    // Bảng tổng hợp theo ngày / tháng
    const buckets = new Map();
    if (mode === 'year') {
      for (let m = 1; m <= 12; m += 1) {
        const key = `${year}-${String(m).padStart(2, '0')}`;
        buckets.set(key, { key, label: `Tháng ${m}/${year}`, short: `T${m}`, count: 0, revenue: 0, received: 0, expense: 0, profit: 0 });
      }
    }
    const ensureBucket = (key) => {
      if (!buckets.has(key)) {
        buckets.set(key, {
          key,
          label: mode === 'year' ? `Tháng ${Number(key.slice(5, 7))}/${key.slice(0, 4)}` : fmtDate(key),
          short: mode === 'year' ? `T${Number(key.slice(5, 7))}` : `${key.slice(8, 10)}/${key.slice(5, 7)}`,
          count: 0, revenue: 0, received: 0, expense: 0, profit: 0,
        });
      }
      return buckets.get(key);
    };

    activeOrders.forEach((o) => {
      const k = mode === 'year' ? (o.period || o.order_date.slice(0, 7)) : o.order_date;
      const b = ensureBucket(k);
      b.count += 1;
      b.revenue += o.total_amount || 0;
      b.received += o.received_amount || 0;
    });
    inExpenses.forEach((e) => {
      const k = mode === 'year' ? (e.period || e.expense_date.slice(0, 7)) : e.expense_date;
      const b = ensureBucket(k);
      b.expense += (e.amount || 0) + (e.ship_fee || 0);
    });

    const timeline = [...buckets.values()]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((b) => ({
        ...b,
        profit: b.revenue - b.expense,
        marginPct: b.revenue > 0 ? Math.round(((b.revenue - b.expense) / b.revenue) * 1000) / 10 : null,
      }));

    const bestOrder = activeOrders.slice().sort((a, b) => (b.total_amount || 0) - (a.total_amount || 0))[0] || null;
    const bestProfitOrder = activeOrders.filter((o) => o.has_cost).sort((a, b) => (b.profit_amount || 0) - (a.profit_amount || 0))[0] || null;

    const periodTitle = mode === 'range'
      ? `Từ ${fmtDate(start)} đến ${fmtDate(end)}`
      : mode === 'month'
        ? `Tháng ${Number(month.slice(5, 7))}/${month.slice(0, 4)}`
        : `Năm ${year}`;

    const fileSlug = mode === 'range'
      ? `${start}_den_${end}`
      : mode === 'month'
        ? `thang_${month}`
        : `nam_${year}`;

    return {
      periodTitle,
      fileSlug,
      inOrders,
      activeOrders,
      cancelledOrders,
      inExpenses,
      revenue,
      received,
      due,
      collectionRate,
      aov,
      expenseTotal,
      profit,
      marginPct,
      split,
      growth,
      topProducts,
      topCustomers,
      expenseByCategory,
      statusBreakdown,
      timeline,
      bestOrder,
      bestProfitOrder,
    };
  }, [mode, fromDate, toDate, month, year, orders, expenses, owners]);

  const exportExcel = () => {
    const g = report.growth;
    const growthCell = (gr, neutral = false) => {
      if (gr.pct != null) {
        const s = neutral ? S_STYLE.PCT : gr.dir === 'up' ? S_STYLE.PCT_POS : gr.dir === 'down' ? S_STYLE.PCT_NEG : S_STYLE.PCT;
        return { v: gr.pct / 100, s };
      }
      const s = neutral ? S_STYLE.CELL : gr.dir === 'up' ? S_STYLE.POS : gr.dir === 'down' ? S_STYLE.NEG : S_STYLE.CELL;
      return { v: gr.label, s };
    };
    const totalAllOrdersValue = report.inOrders.reduce((s, o) => s + (o.total_amount || 0), 0);

    // Sheet 1: Tổng quan & Phân tích
    const s1Rows = [
      { height: 28, cells: [{ v: `BÁO CÁO DOANH THU & PHÂN TÍCH HIMO — ${report.periodTitle.toUpperCase()}`, s: S_STYLE.TITLE, span: 5 }] },
      { height: 20, cells: [{ v: `Ngày xuất báo cáo: ${fmtDate(today)}  |  Kỳ đối chiếu: ${g.prevLabel}`, s: S_STYLE.SUB, span: 5 }] },
      { cells: [] },
      { height: 22, cells: [{ v: '1. CHỈ TIÊU TỔNG HỢP & SO SÁNH TĂNG TRƯỞNG', s: S_STYLE.SECTION, span: 5 }] },
      { height: 22, cells: [
        { v: 'Chỉ tiêu', s: S_STYLE.HEADER },
        { v: 'Kỳ báo cáo', s: S_STYLE.HEADER },
        { v: `Kỳ trước (${g.prevLabel})`, s: S_STYLE.HEADER },
        { v: 'Tăng / Giảm', s: S_STYLE.HEADER },
        { v: 'Ghi chú', s: S_STYLE.HEADER },
      ] },
      { cells: [
        { v: 'Tổng doanh thu', s: S_STYLE.CELL },
        { v: report.revenue, s: S_STYLE.MONEY },
        { v: g.prevRevenue, s: S_STYLE.MONEY },
        growthCell(g.revenue),
        { v: `${report.activeOrders.length} đơn hợp lệ`, s: S_STYLE.CELL },
      ] },
      { cells: [
        { v: 'Tổng chi phí (bảng chi)', s: S_STYLE.CELL },
        { v: report.expenseTotal, s: S_STYLE.MONEY },
        { v: g.prevExpense, s: S_STYLE.MONEY },
        growthCell(g.expense, true),
        { v: `${report.inExpenses.length} khoản chi`, s: S_STYLE.CELL },
      ] },
      { cells: [
        { v: 'Lợi nhuận ròng', s: S_STYLE.TOTAL_LABEL },
        { v: report.profit, s: S_STYLE.TOTAL_MONEY },
        { v: g.prevProfit, s: S_STYLE.MONEY },
        growthCell(g.profit),
        { v: report.marginPct != null ? `Biên lợi nhuận ${report.marginPct}%` : '—', s: S_STYLE.CELL },
      ] },
      { cells: [
        { v: 'Số đơn hàng hợp lệ', s: S_STYLE.CELL },
        { v: report.activeOrders.length, s: S_STYLE.INT },
        { v: g.prevCount, s: S_STYLE.INT },
        growthCell(g.orders),
        { v: `${report.cancelledOrders.length} đơn đã hủy`, s: S_STYLE.CELL },
      ] },
      { cells: [
        { v: 'Giá trị đơn trung bình (AOV)', s: S_STYLE.CELL },
        { v: report.aov, s: S_STYLE.MONEY },
        { v: g.prevAov, s: S_STYLE.MONEY },
        growthCell(g.aov),
        { v: 'Doanh thu / số đơn hợp lệ', s: S_STYLE.CELL },
      ] },
      { cells: [
        { v: 'Đã thu của khách', s: S_STYLE.CELL },
        { v: report.received, s: S_STYLE.MONEY },
        { v: '', s: S_STYLE.CELL },
        { v: report.collectionRate / 100, s: S_STYLE.PCT_POS },
        { v: `Còn thiếu (COD): ${money(report.due)}`, s: S_STYLE.CELL },
      ] },
      ...report.split.map((p) => ({
        cells: [
          { v: `Chia lợi nhuận — ${p.name} (${p.share_bp / 100}%)`, s: S_STYLE.CELL },
          { v: p.amount, s: S_STYLE.MONEY },
          { v: '', s: S_STYLE.CELL },
          { v: p.share_bp / 10000, s: S_STYLE.PCT },
          { v: 'Theo tỷ lệ chia chủ shop', s: S_STYLE.CELL },
        ],
      })),
      ...(report.bestOrder ? [{
        cells: [
          { v: 'Đơn giá trị cao nhất kỳ', s: S_STYLE.CELL },
          { v: report.bestOrder.total_amount, s: S_STYLE.MONEY },
          { v: '', s: S_STYLE.CELL },
          { v: report.bestOrder.code, s: S_STYLE.CELL },
          { v: `${report.bestOrder.customer_name} — ${report.bestOrder.items_text || ''}`, s: S_STYLE.CELL },
        ],
      }] : []),
      { cells: [] },
      { height: 22, cells: [{ v: '2. TOP SẢN PHẨM BÁN CHẠY NHẤT TRONG KỲ', s: S_STYLE.SECTION, span: 5 }] },
      { height: 22, cells: [
        { v: 'Hạng', s: S_STYLE.HEADER },
        { v: 'Tên sản phẩm', s: S_STYLE.HEADER },
        { v: 'Số lượng bán', s: S_STYLE.HEADER },
        { v: 'Số đơn có món', s: S_STYLE.HEADER },
        { v: 'Doanh thu ước tính', s: S_STYLE.HEADER },
      ] },
      ...(report.topProducts.length ? report.topProducts.map((p, idx) => ({
        cells: [
          { v: idx + 1, s: S_STYLE.INT },
          { v: p.name, s: S_STYLE.CELL },
          { v: p.qty, s: S_STYLE.INT },
          { v: p.orders, s: S_STYLE.INT },
          { v: p.revenue, s: S_STYLE.MONEY },
        ],
      })) : [{ cells: [{ v: 'Chưa có dữ liệu sản phẩm trong kỳ', s: S_STYLE.CELL, span: 5 }] }]),
      { cells: [] },
      { height: 22, cells: [{ v: '3. TOP KHÁCH HÀNG MUA NHIỀU NHẤT TRONG KỲ', s: S_STYLE.SECTION, span: 5 }] },
      { height: 22, cells: [
        { v: 'Hạng', s: S_STYLE.HEADER },
        { v: 'Khách hàng', s: S_STYLE.HEADER },
        { v: 'Instagram', s: S_STYLE.HEADER },
        { v: 'Số đơn', s: S_STYLE.HEADER },
        { v: 'Tổng chi tiêu', s: S_STYLE.HEADER },
      ] },
      ...(report.topCustomers.length ? report.topCustomers.map((c, idx) => ({
        cells: [
          { v: idx + 1, s: S_STYLE.INT },
          { v: c.name, s: S_STYLE.CELL },
          { v: c.ig ? `@${c.ig}` : '—', s: S_STYLE.CELL },
          { v: c.count, s: S_STYLE.INT },
          { v: c.total, s: S_STYLE.MONEY },
        ],
      })) : [{ cells: [{ v: 'Chưa có dữ liệu khách hàng trong kỳ', s: S_STYLE.CELL, span: 5 }] }]),
      { cells: [] },
      { height: 22, cells: [{ v: '4. PHÂN BỔ CHI PHÍ THEO KHOẢN MỤC', s: S_STYLE.SECTION, span: 5 }] },
      { height: 22, cells: [
        { v: 'Khoản mục', s: S_STYLE.HEADER },
        { v: 'Số khoản chi', s: S_STYLE.HEADER },
        { v: 'Tổng chi (gồm ship)', s: S_STYLE.HEADER },
        { v: 'Tỷ trọng', s: S_STYLE.HEADER },
        { v: 'Ghi chú', s: S_STYLE.HEADER },
      ] },
      ...(report.expenseByCategory.length ? report.expenseByCategory.map((c) => ({
        cells: [
          { v: c.name, s: S_STYLE.CELL },
          { v: c.count, s: S_STYLE.INT },
          { v: c.total, s: S_STYLE.MONEY },
          { v: report.expenseTotal ? c.total / report.expenseTotal : 0, s: S_STYLE.PCT },
          { v: '', s: S_STYLE.CELL },
        ],
      })) : [{ cells: [{ v: 'Chưa có chi phí phát sinh trong kỳ', s: S_STYLE.CELL, span: 5 }] }]),
      { cells: [] },
      { height: 22, cells: [{ v: '5. TRẠNG THÁI ĐƠN HÀNG TRONG KỲ', s: S_STYLE.SECTION, span: 5 }] },
      { height: 22, cells: [
        { v: 'Trạng thái', s: S_STYLE.HEADER },
        { v: 'Số đơn', s: S_STYLE.HEADER },
        { v: 'Tỷ lệ số đơn', s: S_STYLE.HEADER },
        { v: 'Tổng giá trị đơn', s: S_STYLE.HEADER },
        { v: 'Tỷ trọng giá trị', s: S_STYLE.HEADER },
      ] },
      ...report.statusBreakdown.map((st) => ({
        cells: [
          { v: st.label, s: S_STYLE.CELL },
          { v: st.count, s: S_STYLE.INT },
          { v: st.pct / 100, s: S_STYLE.PCT },
          { v: st.total, s: S_STYLE.MONEY },
          { v: totalAllOrdersValue ? st.total / totalAllOrdersValue : 0, s: S_STYLE.PCT },
        ],
      })),
    ];

    // Sheet 2: Theo ngày / tháng
    const s2Rows = [
      { height: 26, cells: [{ v: `${mode === 'year' ? 'TỔNG HỢP DOANH THU THEO THÁNG' : 'TỔNG HỢP DOANH THU THEO NGÀY'} — ${report.periodTitle}`, s: S_STYLE.TITLE, span: 7 }] },
      { cells: [] },
      { height: 22, cells: ['Thời gian', 'Số đơn', 'Doanh thu', 'Đã thu', 'Chi phí', 'Lợi nhuận', 'Biên lãi'].map((v) => ({ v, s: S_STYLE.HEADER })) },
      ...report.timeline.map((r) => ({
        cells: [
          { v: r.label, s: S_STYLE.CELL },
          { v: r.count, s: S_STYLE.INT },
          { v: r.revenue, s: S_STYLE.MONEY },
          { v: r.received, s: S_STYLE.MONEY },
          { v: r.expense, s: S_STYLE.MONEY },
          { v: r.profit, s: S_STYLE.MONEY },
          r.marginPct != null ? { v: r.marginPct / 100, s: S_STYLE.PCT } : { v: '—', s: S_STYLE.CELL },
        ],
      })),
      { height: 22, cells: [
        { v: 'TỔNG CỘNG', s: S_STYLE.TOTAL_LABEL },
        { v: report.activeOrders.length, s: S_STYLE.TOTAL_INT },
        { v: report.revenue, s: S_STYLE.TOTAL_MONEY },
        { v: report.received, s: S_STYLE.TOTAL_MONEY },
        { v: report.expenseTotal, s: S_STYLE.TOTAL_MONEY },
        { v: report.profit, s: S_STYLE.TOTAL_MONEY },
        report.marginPct != null ? { v: report.marginPct / 100, s: S_STYLE.TOTAL_PCT } : { v: '—', s: S_STYLE.TOTAL_LABEL },
      ] },
    ];

    // Sheet 3: Chi tiết đơn hàng
    const s3Rows = [
      { height: 26, cells: [{ v: `CHI TIẾT ĐƠN HÀNG — ${report.periodTitle} (${report.inOrders.length} đơn)`, s: S_STYLE.TITLE, span: 13 }] },
      { cells: [] },
      { height: 22, cells: ['Mã đơn', 'Ngày đặt', 'Kỳ', 'Khách hàng', 'Instagram', 'SĐT', 'Sản phẩm', 'Trạng thái', 'Tổng đơn', 'Đã thu', 'Còn thiếu', 'Giá vốn', 'Lãi đơn'].map((v) => ({ v, s: S_STYLE.HEADER })) },
      ...report.inOrders.map((o) => ({
        cells: [
          { v: o.code, s: S_STYLE.CELL },
          { v: fmtDate(o.order_date), s: S_STYLE.CELL },
          { v: o.period, s: S_STYLE.CELL },
          { v: o.customer_name, s: S_STYLE.CELL },
          { v: o.customer_ig ? `@${o.customer_ig}` : '', s: S_STYLE.CELL },
          { v: o.customer_phone || '', s: S_STYLE.CELL },
          { v: o.items_text || '', s: S_STYLE.CELL },
          { v: STATUS[o.status]?.label || o.status, s: S_STYLE.CELL },
          { v: o.total_amount || 0, s: S_STYLE.MONEY },
          { v: o.received_amount || 0, s: S_STYLE.MONEY },
          { v: isClosed(o) ? 0 : (o.amount_due || 0), s: S_STYLE.MONEY },
          { v: o.has_cost ? (o.cost_amount || 0) : '', s: o.has_cost ? S_STYLE.MONEY : S_STYLE.CELL },
          { v: o.has_cost ? (o.profit_amount || 0) : '', s: o.has_cost ? S_STYLE.MONEY : S_STYLE.CELL },
        ],
      })),
      { height: 22, cells: [
        { v: 'TỔNG CỘNG (đơn chưa hủy)', s: S_STYLE.TOTAL_LABEL },
        { v: '', s: S_STYLE.TOTAL_LABEL },
        { v: '', s: S_STYLE.TOTAL_LABEL },
        { v: '', s: S_STYLE.TOTAL_LABEL },
        { v: '', s: S_STYLE.TOTAL_LABEL },
        { v: '', s: S_STYLE.TOTAL_LABEL },
        { v: `${report.activeOrders.length} đơn`, s: S_STYLE.TOTAL_LABEL },
        { v: '', s: S_STYLE.TOTAL_LABEL },
        { v: report.revenue, s: S_STYLE.TOTAL_MONEY },
        { v: report.received, s: S_STYLE.TOTAL_MONEY },
        { v: report.due, s: S_STYLE.TOTAL_MONEY },
        { v: report.activeOrders.reduce((s, o) => s + (o.has_cost ? (o.cost_amount || 0) : 0), 0), s: S_STYLE.TOTAL_MONEY },
        { v: report.activeOrders.reduce((s, o) => s + (o.has_cost ? (o.profit_amount || 0) : 0), 0), s: S_STYLE.TOTAL_MONEY },
      ] },
    ];

    // Sheet 4: Chi tiết bảng chi
    const s4Rows = [
      { height: 26, cells: [{ v: `CHI TIẾT BẢNG CHI — ${report.periodTitle} (${report.inExpenses.length} khoản)`, s: S_STYLE.TITLE, span: 8 }] },
      { cells: [] },
      { height: 22, cells: ['Ngày chi', 'Kỳ', 'Khoản mục', 'Diễn giải', 'Mã đơn gắn kèm', 'Số tiền', 'Tiền ship', 'Tổng chi'].map((v) => ({ v, s: S_STYLE.HEADER })) },
      ...report.inExpenses.map((e) => {
        const linked = orders.find((o) => o.id === e.order_id);
        return {
          cells: [
            { v: fmtDate(e.expense_date), s: S_STYLE.CELL },
            { v: e.period, s: S_STYLE.CELL },
            { v: e.category || '', s: S_STYLE.CELL },
            { v: e.description || '', s: S_STYLE.CELL },
            { v: linked?.code || '', s: S_STYLE.CELL },
            { v: e.amount || 0, s: S_STYLE.MONEY },
            { v: e.ship_fee || 0, s: S_STYLE.MONEY },
            { v: (e.amount || 0) + (e.ship_fee || 0), s: S_STYLE.MONEY },
          ],
        };
      }),
      { height: 22, cells: [
        { v: 'TỔNG CỘNG', s: S_STYLE.TOTAL_LABEL },
        { v: '', s: S_STYLE.TOTAL_LABEL },
        { v: `${report.inExpenses.length} khoản`, s: S_STYLE.TOTAL_LABEL },
        { v: '', s: S_STYLE.TOTAL_LABEL },
        { v: '', s: S_STYLE.TOTAL_LABEL },
        { v: report.inExpenses.reduce((s, e) => s + (e.amount || 0), 0), s: S_STYLE.TOTAL_MONEY },
        { v: report.inExpenses.reduce((s, e) => s + (e.ship_fee || 0), 0), s: S_STYLE.TOTAL_MONEY },
        { v: report.expenseTotal, s: S_STYLE.TOTAL_MONEY },
      ] },
    ];

    downloadXlsx(`HIMO_bao_cao_${report.fileSlug}.xlsx`, [
      { name: 'Tổng quan & Phân tích', rows: s1Rows, widths: [34, 22, 22, 24, 34], merges: ['A1:E1', 'A2:E2', 'A4:E4'] },
      { name: 'Theo ngày - tháng', rows: s2Rows, widths: [18, 12, 20, 20, 20, 20, 14], merges: ['A1:G1'] },
      { name: 'Chi tiết đơn hàng', rows: s3Rows, widths: [18, 14, 12, 20, 18, 15, 32, 16, 18, 18, 18, 18, 18], merges: ['A1:M1'] },
      { name: 'Chi tiết bảng chi', rows: s4Rows, widths: [14, 12, 18, 32, 18, 18, 16, 18], merges: ['A1:H1'] },
    ]);
    onNotify?.(`Đã xuất file Excel chuẩn (.xlsx) — 4 sheet đầy đủ, tự căn cột!`, 'fa-file-excel');
  };

  const growthColor = (dir) => (dir === 'up' ? 'var(--himo-profit)' : dir === 'down' ? 'var(--himo-danger)' : 'var(--himo-text-muted)');

  return (
    <section className="section active report-page">
      <div className="card no-print" style={{ marginBottom: 18 }}>
        <CardToolbar title="Phát báo cáo doanh thu & phân tích" hint="Chọn theo khoảng ngày tự do, theo tháng hoặc theo năm — xuất Excel chuẩn (.xlsx) 4 sheet tự căn cột">
          <button className="btn btn-outline btn-sm" type="button" onClick={() => window.print()}>
            <i className="fas fa-print" />In / Lưu PDF
          </button>
          <button className="btn btn-gold btn-sm" type="button" onClick={exportExcel}>
            <i className="fas fa-file-excel" />Xuất Excel (.xlsx)
          </button>
        </CardToolbar>

        <div className="report-filter-bar">
          <div className="period-toggle">
            <button type="button" className={`btn btn-sm btn-outline period-btn${mode === 'range' ? ' active' : ''}`} onClick={() => setMode('range')}>
              <i className="fas fa-calendar-week" />Theo ngày
            </button>
            <button type="button" className={`btn btn-sm btn-outline period-btn${mode === 'month' ? ' active' : ''}`} onClick={() => setMode('month')}>
              <i className="fas fa-calendar-days" />Theo tháng
            </button>
            <button type="button" className={`btn btn-sm btn-outline period-btn${mode === 'year' ? ' active' : ''}`} onClick={() => setMode('year')}>
              <i className="fas fa-calendar" />Theo năm
            </button>
          </div>

          {mode === 'range' && (
            <div className="report-range-inputs">
              <label className="report-date-field">
                <span>Từ ngày</span>
                <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
              </label>
              <label className="report-date-field">
                <span>Đến ngày</span>
                <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
              </label>
              <div className="report-presets">
                <button type="button" className="chip-toggle" onClick={() => applyPreset('today')}>Hôm nay</button>
                <button type="button" className="chip-toggle" onClick={() => applyPreset('7d')}>7 ngày</button>
                <button type="button" className="chip-toggle" onClick={() => applyPreset('30d')}>30 ngày</button>
                <button type="button" className="chip-toggle" onClick={() => applyPreset('thisMonth')}>Tháng này</button>
              </div>
            </div>
          )}

          {mode === 'month' && (
            <div className="report-range-inputs">
              <label className="report-date-field">
                <span>Chọn tháng</span>
                <select className="year-select" value={month} onChange={(e) => setMonth(e.target.value)}>
                  {availableMonths.map((m) => (
                    <option key={m} value={m}>Tháng {Number(m.slice(5, 7))}/{m.slice(0, 4)}</option>
                  ))}
                </select>
              </label>
            </div>
          )}

          {mode === 'year' && (
            <div className="report-range-inputs">
              <label className="report-date-field">
                <span>Chọn năm</span>
                <select className="year-select" value={year} onChange={(e) => setYear(e.target.value)}>
                  {years.map((y) => <option key={y} value={y}>Năm {y}</option>)}
                </select>
              </label>
            </div>
          )}
        </div>
      </div>

      <div className="report-print-header">
        <h2>Báo cáo doanh thu &amp; phân tích HIMO — {report.periodTitle}</h2>
        <div className="muted">Ngày xuất: {fmtDate(today)} · Đối chiếu kỳ trước: {report.growth.prevLabel}</div>
      </div>

      <div className="ledger-tape" style={{ marginBottom: 14 }}>
        <div className="tape-item">
          <div className="lbl">Doanh thu ({report.periodTitle})</div>
          <div className="val num" style={{ color: 'var(--himo-revenue)' }}>{money(report.revenue)}</div>
          <div className="sub">
            <span style={{ color: growthColor(report.growth.revenue.dir), fontWeight: 600 }}>{report.growth.revenue.label}</span>
            {' · so với '}
            {report.growth.prevLabel} ({money(report.growth.prevRevenue)})
          </div>
        </div>
        <div className="tape-item">
          <div className="lbl">Chi phí phát sinh</div>
          <div className="val num" style={{ color: 'var(--himo-expense)' }}>{money(report.expenseTotal)}</div>
          <div className="sub">
            {report.inExpenses.length} khoản · {report.growth.expense.label} so với kỳ trước
          </div>
        </div>
        <div className="tape-item">
          <div className="lbl">Lợi nhuận ròng</div>
          <div className="val num" style={{ color: report.profit < 0 ? 'var(--himo-danger)' : 'var(--himo-profit)' }}>{money(report.profit)}</div>
          <div className="sub">
            <span style={{ color: growthColor(report.growth.profit.dir), fontWeight: 600 }}>{report.growth.profit.label}</span>
            {report.marginPct != null ? ` · Biên ${report.marginPct}%` : ''}
          </div>
        </div>
        <div className="tape-item">
          <div className="lbl">Đơn hàng &amp; thu tiền</div>
          <div className="val num">{report.activeOrders.length} đơn <span className="muted" style={{ fontSize: 13 }}>({report.collectionRate}% đã thu)</span></div>
          <div className="sub">
            AOV {money(report.aov)} · Còn thiếu {money(report.due)}
          </div>
        </div>
      </div>

      {report.split.length > 0 && (
        <div className="stat-pills" style={{ marginBottom: 18 }}>
          {report.split.map((p) => (
            <div className="stat-pill" key={p.name}>
              <div className="lbl">Chia {p.name} ({p.share_bp / 100}%)</div>
              <div className="val num" style={{ color: 'var(--himo-profit)' }}>{money(p.amount)}</div>
            </div>
          ))}
          <div className="stat-pill">
            <div className="lbl">Đơn giá trị cao nhất</div>
            <div className="val num">{report.bestOrder ? `${report.bestOrder.code} · ${money(report.bestOrder.total_amount)}` : '—'}</div>
          </div>
          <div className="stat-pill">
            <div className="lbl">Đơn lãi cao nhất</div>
            <div className="val num" style={{ color: 'var(--himo-profit)' }}>{report.bestProfitOrder ? `${report.bestProfitOrder.code} · ${money(report.bestProfitOrder.profit_amount)}` : '—'}</div>
          </div>
        </div>
      )}

      <div className="panels" style={{ marginTop: 0, marginBottom: 18 }}>
        <div className="panel">
          <h3>Sản phẩm bán chạy nhất trong kỳ</h3>
          <div className="panel-sub">Xếp hạng theo số lượng món đã bán trong {report.periodTitle}</div>
          <div className="rank-list">
            {report.topProducts.length ? report.topProducts.map((p, idx) => (
              <div className="rank-row" key={p.name}>
                <div className="rank-num">{idx + 1}</div>
                <div className="rank-info">
                  <div className="rname">{p.name}</div>
                  <div className="rsub">{p.qty} món · xuất hiện trong {p.orders} đơn</div>
                </div>
                <div className="rank-val num">{money(p.revenue)}</div>
              </div>
            )) : <div className="empty-note">Chưa có sản phẩm bán ra trong kỳ này</div>}
          </div>
        </div>

        <div className="panel">
          <h3>Khách hàng mua nhiều nhất trong kỳ</h3>
          <div className="panel-sub">Xếp hạng theo tổng chi tiêu trong {report.periodTitle}</div>
          <div className="rank-list">
            {report.topCustomers.length ? report.topCustomers.map((c, idx) => {
              const share = report.revenue ? Math.round((c.total / report.revenue) * 100) : 0;
              return (
                <div className="rank-row" key={c.name}>
                  <div className="rank-num">{idx + 1}</div>
                  <div className="rank-info">
                    <div className="rname">{c.name}</div>
                    <div className="rsub">{c.count} đơn{c.ig ? ` · @${c.ig}` : ''} · {share}% doanh thu</div>
                  </div>
                  <div className="rank-val num">{money(c.total)}</div>
                </div>
              );
            }) : <div className="empty-note">Chưa có khách mua hàng trong kỳ này</div>}
          </div>
        </div>
      </div>

      <div className="panels" style={{ marginTop: 0, marginBottom: 18 }}>
        <div className="panel">
          <h3>Phân bổ chi phí theo khoản mục</h3>
          <div className="panel-sub">Cơ cấu chi phí (đã gồm ship) trong {report.periodTitle}</div>
          <div className="expense-cat-breakdown">
            {report.expenseByCategory.length ? report.expenseByCategory.map((c) => {
              const pct = report.expenseTotal ? Math.round((c.total / report.expenseTotal) * 100) : 0;
              return (
                <div className="ecb-row" key={c.name}>
                  <div className="ecb-top">
                    <span className="ecb-name">{c.name} <span className="ecb-count">({c.count} khoản)</span></span>
                    <span className="ecb-amt num">{money(c.total)}</span>
                  </div>
                  <div className="ecb-bar-track"><div className="ecb-bar-fill" style={{ width: `${pct}%`, background: 'var(--himo-expense)' }} /></div>
                  <div className="ecb-pct">{pct}% tổng chi phí</div>
                </div>
              );
            }) : <div className="empty-note">Chưa có khoản chi nào trong kỳ</div>}
          </div>
        </div>

        <div className="panel">
          <h3>Đơn hàng theo trạng thái</h3>
          <div className="panel-sub">Tiến độ xử lý toàn bộ {report.inOrders.length} đơn trong {report.periodTitle}</div>
          <div className="status-bars">
            {report.statusBreakdown.map((st) => (
              <div className="status-bar-row" key={st.key}>
                <div className="sb-top">
                  <span className="sb-name"><span className="dot" style={{ background: st.color }} />{st.label}</span>
                  <span className="sb-count">{st.count} đơn <span style={{ color: 'var(--himo-text-muted)', fontWeight: 400, fontFamily: 'Inter, sans-serif' }}>({st.pct}%) · {money(st.total)}</span></span>
                </div>
                <div className="status-bar-track"><div className="status-bar-fill" style={{ width: `${st.pct}%`, background: st.color }} /></div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="panel" style={{ marginBottom: 18 }}>
        <h3>Biểu đồ doanh thu — {report.periodTitle}</h3>
        <div className="panel-sub">{mode === 'year' ? 'Tổng doanh thu từng tháng trong năm' : 'Tổng doanh thu theo từng ngày có phát sinh'}</div>
        {report.timeline.length ? (
          <Chart items={report.timeline.map((r) => ({ label: r.short, value: r.revenue }))} />
        ) : (
          <div className="empty-note">Chưa có dữ liệu doanh thu trong khoảng thời gian này</div>
        )}
      </div>

      <div className="card" style={{ marginBottom: 18 }}>
        <CardToolbar
          title={mode === 'year' ? 'Tổng hợp theo từng tháng' : 'Tổng hợp theo từng ngày'}
          count={report.timeline.length}
        />
        <table className="scroll-wrap">
          <thead>
            <tr><th>Thời gian</th><th>Số đơn</th><th>Doanh thu</th><th>Đã thu</th><th>Chi phí</th><th>Lợi nhuận</th><th>Biên lãi</th></tr>
          </thead>
          <tbody>
            {report.timeline.length ? report.timeline.map((row) => (
              <tr key={row.key}>
                <td><strong>{row.label}</strong></td>
                <td>{row.count || '—'}</td>
                <td className="num">{row.revenue ? money(row.revenue) : '—'}</td>
                <td className="num">{row.received ? money(row.received) : '—'}</td>
                <td className="num" style={{ color: 'var(--himo-expense)' }}>{row.expense ? money(row.expense) : '—'}</td>
                <td className="num" style={{ fontWeight: 600, color: row.profit < 0 ? 'var(--himo-danger)' : row.profit > 0 ? 'var(--himo-profit)' : undefined }}>
                  {row.revenue || row.expense ? money(row.profit) : '—'}
                </td>
                <td className="num">{row.marginPct != null ? `${row.marginPct}%` : '—'}</td>
              </tr>
            )) : <EmptyRow colSpan={7}>Không có phát sinh trong khoảng thời gian đã chọn</EmptyRow>}
          </tbody>
          {report.timeline.length > 0 && (
            <tfoot>
              <tr className="tfoot-row">
                <td>Tổng cộng</td>
                <td>{report.activeOrders.length}</td>
                <td className="num">{money(report.revenue)}</td>
                <td className="num">{money(report.received)}</td>
                <td className="num">{money(report.expenseTotal)}</td>
                <td className="num">{money(report.profit)}</td>
                <td className="num">{report.marginPct != null ? `${report.marginPct}%` : '—'}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      <div className="card">
        <CardToolbar title="Chi tiết đơn hàng trong báo cáo" count={report.inOrders.length} hint="Bấm vào một đơn để xem chi tiết" />
        <table className="scroll-wrap desktop-only-table">
          <thead>
            <tr><th>Đơn</th><th>Khách hàng</th><th>Sản phẩm</th><th>Tổng đơn</th><th>Đã thu</th><th>Giá vốn</th><th>Lãi đơn</th><th>Trạng thái</th></tr>
          </thead>
          <tbody>
            {report.inOrders.length ? report.inOrders.slice((orderPage - 1) * orderPageSize, orderPage * orderPageSize).map((order) => {
              const st = STATUS[order.status] || STATUS.deposited;
              return (
                <tr key={order.id} style={{ cursor: 'pointer' }} onClick={() => onOpen({ type: 'detail', order })}>
                  <td><strong>{order.code}</strong><div className="muted" style={{ fontSize: 11.5 }}>{fmtDate(order.order_date)}</div></td>
                  <td>{order.customer_name}</td>
                  <td className="wrap" style={{ maxWidth: 240 }}>{order.items_text || '—'}</td>
                  <td className="num">{money(order.total_amount)}</td>
                  <td className="num">{money(order.received_amount)}</td>
                  <td className="num">{order.has_cost ? money(order.cost_amount) : <span className="chip warn">Chưa nhập</span>}</td>
                  <td className="num" style={{ fontWeight: 600, color: order.profit_amount < 0 ? 'var(--himo-danger)' : 'var(--himo-profit)' }}>
                    {order.has_cost ? money(order.profit_amount) : '—'}
                  </td>
                  <td><span className={`stamp ${st.cls}`}>{st.label}</span></td>
                </tr>
              );
            }) : <EmptyRow colSpan={8}>Không có đơn hàng nào trong khoảng thời gian này</EmptyRow>}
          </tbody>
        </table>
        <div className="mobile-data-cards">
          {report.inOrders.length ? report.inOrders.slice((orderPage - 1) * orderPageSize, orderPage * orderPageSize).map((order) => {
            const st = STATUS[order.status] || STATUS.deposited;
            return (
              <div className="mcard tappable" key={`mr-${order.id}`} onClick={() => onOpen({ type: 'detail', order })}>
                <div className="mcard-top">
                  <div><strong className="moc-code">{order.code}</strong> <span className="moc-date">· {fmtDate(order.order_date)}</span></div>
                  <span className={`stamp ${st.cls}`}>{st.label}</span>
                </div>
                <div className="mcard-title">{order.customer_name}</div>
                <div className="mcard-desc">{order.items_text || '—'}</div>
                <div className="mcard-foot">
                  <div className="mcard-meta">
                    <span className="num"><strong>{money(order.total_amount)}</strong></span>
                    <span className="num">· Thu {money(order.received_amount)}</span>
                  </div>
                  {order.has_cost ? (
                    <span className={`chip${order.profit_amount < 0 ? ' danger' : ' profit'}`}>
                      Lãi {order.profit_amount >= 0 ? '+' : ''}{money(order.profit_amount)}
                    </span>
                  ) : <span className="chip warn">Chưa vốn</span>}
                </div>
              </div>
            );
          }) : <div className="empty-note">Không có đơn hàng nào trong khoảng thời gian này</div>}
        </div>
        <Pagination total={report.inOrders.length} page={orderPage} pageSize={orderPageSize} onPage={setOrderPage} onPageSize={setOrderPageSize} unit="đơn hàng" />
      </div>
    </section>
  );
}
