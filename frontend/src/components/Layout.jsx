import React from 'react';
import himoLogo from '../assets/himo-logo.png';

const NAV_ITEMS = [
  { key: 'dashboard', icon: 'fa-chart-pie', label: 'Tổng quan', owner: true },
  { key: 'orders', icon: 'fa-receipt', label: 'Đơn hàng' },
  { key: 'customers', icon: 'fa-user-friends', label: 'Khách hàng' },
  { key: 'products', icon: 'fa-tshirt', label: 'Sản phẩm' },
  { key: 'fund', icon: 'fa-wallet', label: 'Quỹ & rút cọc', owner: true },
  { key: 'expenses', icon: 'fa-file-invoice-dollar', label: 'Bảng chi' },
  { key: 'profit', icon: 'fa-scale-balanced', label: 'Lợi nhuận', owner: true },
  { key: 'reports', icon: 'fa-file-export', label: 'Báo cáo', owner: true },
  { key: 'tax', icon: 'fa-percent', label: 'Thuế', owner: true },
  { key: 'transparency', icon: 'fa-scale-balanced', label: 'Minh bạch', owner: true, badge: 'approval' },
  { key: 'accounts', icon: 'fa-user-shield', label: 'Tài khoản', owner: true, badge: 'pending' },
];

const PAGE_META = {
  dashboard: ['Tổng quan', 'Toàn cảnh đơn hàng, quỹ và lợi nhuận của HIMO'],
  orders: ['Đơn hàng', 'Theo dõi cọc, thanh toán, vận đơn và rút quỹ từng đơn'],
  customers: ['Khách hàng', 'Theo dõi lịch sử mua, hạng VIP và thông tin liên hệ'],
  products: ['Sản phẩm', 'Danh mục sản phẩm và biên lợi nhuận tham khảo'],
  fund: ['Quỹ & rút cọc', 'Theo dõi tiền vào quỹ, tiền đã rút và các đơn chờ rút'],
  expenses: ['Bảng chi', 'Ghi nhận giá vốn, vận chuyển và các khoản chi khác'],
  profit: ['Lợi nhuận', 'Đối chiếu doanh thu, chi phí và phần chia cho chủ shop'],
  reports: ['Báo cáo doanh thu', 'Phát báo cáo theo ngày (từ ngày → đến ngày), theo tháng, theo năm và xuất Excel / In PDF'],
  tax: ['Thuế', 'Ước tính thuế theo doanh thu và loại hình kinh doanh'],
  transparency: ['Minh bạch', 'Nhật ký chung và các đề nghị cần cả hai chủ đồng ý'],
  accounts: ['Tài khoản', 'Quản lý chủ shop và nhân viên được cấp quyền'],
};

function todayLabel() {
  try {
    return new Date().toLocaleDateString('vi-VN', {
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
    });
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function Sidebar({ isOwner, tab, onTab, mobileOpen, onCloseMobile, onLogout, pendingCount, approvalCount, owners }) {
  return (
    <>
      {mobileOpen && <div className="sidebar-backdrop" onClick={onCloseMobile} aria-hidden="true" />}
      <aside className={`sidebar${mobileOpen ? ' open' : ''}`}>
        <div className="brand">
          <button type="button" className="brand-home-btn" title="Tải lại trang đầu" onClick={() => window.location.assign('/')}>
            <div className="seal"><img src={himoLogo} alt="HIMO" className="brand-logo-img" /></div>
            <div style={{ textAlign: 'left' }}>
              <div className="name">HIMO</div>
              <div className="tag">Sổ quản lý đơn &amp; quỹ</div>
            </div>
          </button>
          <button className="sidebar-close" type="button" aria-label="Đóng menu" onClick={onCloseMobile}>
            <i className="fas fa-xmark" />
          </button>
        </div>
        <nav>
          <ul>
            {NAV_ITEMS.map((item) => {
              if (item.owner && !isOwner) return null;
              const badge = item.badge === 'pending' ? pendingCount : item.badge === 'approval' ? approvalCount : 0;
              return (
                <li key={item.key}>
                  <a
                    href={`#${item.key}`}
                    className={tab === item.key ? 'active' : ''}
                    onClick={(event) => { event.preventDefault(); onTab(item.key); }}
                  >
                    <i className={`fas ${item.icon}`} />
                    {item.label}
                    {badge > 0 && <span className="nav-badge">{badge}</span>}
                  </a>
                </li>
              );
            })}
          </ul>
        </nav>
        {isOwner && (
          <div className="owners-mini">
            <div className="split-pill"><span /><span /></div>
            <div>{owners.length ? owners.map((owner) => `${owner.name} ${owner.share_bp / 100}%`).join(' · ') : 'Chia lợi nhuận cho chủ shop'}</div>
          </div>
        )}
        <button className="sidebar-mobile-logout" type="button" onClick={() => { onCloseMobile(); onLogout(); }}>
          <i className="fas fa-right-from-bracket" />Đăng xuất
        </button>
      </aside>
    </>
  );
}

export function Topbar({ tab, user, isOwner, theme, onToggleTheme, onMenu, onProfile, onPassword, onLogout, onQuickAdd, onOpenAi, totalBadges }) {
  const [title, subtitle] = PAGE_META[tab] || PAGE_META.dashboard;
  const isLight = theme === 'light';
  return (
    <>
      <header className="mobile-appbar" aria-label="Thanh điều hướng nhanh">
        <div className="mobile-appbar-left">
          <button className="mobile-icon-btn" type="button" aria-label="Mở menu" onClick={onMenu}>
            <i className="fas fa-bars" />
            {totalBadges > 0 && <span className="mobile-dot-badge">{totalBadges > 9 ? '9+' : totalBadges}</span>}
          </button>
          <button type="button" className="mobile-brand-btn" title="Tải lại trang đầu" onClick={() => window.location.assign('/')}>
            <img src={himoLogo} alt="HIMO" className="mobile-brand-logo" />
            <div className="mobile-brand-wrap">
              <span className="mobile-brand-name">HIMO</span>
              <span className="mobile-brand-page">{title}</span>
            </div>
          </button>
        </div>
        <div className="mobile-appbar-right">
          <button
            className="mobile-icon-btn"
            type="button"
            aria-label={isLight ? 'Chuyển sang giao diện tối' : 'Chuyển sang giao diện sáng'}
            title={isLight ? 'Chế độ tối' : 'Chế độ sáng'}
            onClick={onToggleTheme}
          >
            <i className={`fas ${isLight ? 'fa-moon' : 'fa-sun'}`} />
          </button>
          <button className="mobile-icon-btn" type="button" aria-label="Thêm nhanh" title="Thêm nhanh" onClick={onQuickAdd}>
            <i className="fas fa-plus" />
          </button>
          <button className="mobile-icon-btn ai" type="button" aria-label="Trợ lý AI" title="Trợ lý AI" onClick={onOpenAi}>
            <i className="fas fa-wand-magic-sparkles" />
          </button>
          <button className="mobile-icon-btn" type="button" aria-label="Tài khoản" title={user.full_name || user.username} onClick={onProfile}>
            <i className="fas fa-user" />
          </button>
        </div>
      </header>

      <div className="mobile-quick-composer" role="button" tabIndex={0} onClick={onQuickAdd} onKeyDown={(e) => { if (e.key === 'Enter') onQuickAdd(); }}>
        <div className="mqc-avatar">{(user.full_name || user.username || 'H').slice(0, 1).toUpperCase()}</div>
        <div className="mqc-placeholder">Tạo đơn mới, ghi chi phí hoặc dán tin IG cho AI…</div>
        <div className="mqc-icon"><i className="fas fa-plus-circle" /></div>
      </div>

      <div className="topbar">
        <div className="topbar-left">
          <button className="hamburger" type="button" aria-label="Mở menu" onClick={onMenu}>
            <i className="fas fa-bars" />
          </button>
          <div className="titles">
            <h1>{title}</h1>
            <p>{subtitle}</p>
          </div>
        </div>
        <div className="topbar-right">
          <div className="today-chip"><i className="fas fa-calendar-day" /><span>{todayLabel()}</span></div>
          <button className="user-chip" type="button" title="Bấm để sửa hồ sơ (email, SĐT)" onClick={onProfile}>
            <i className="fas fa-user-circle" />
            <span>{user.full_name || user.username}</span>
            <span className="role-tag">{isOwner ? 'Chủ shop' : 'Nhân viên'}</span>
          </button>
          <button
            className="btn btn-outline btn-sm theme-toggle-btn"
            type="button"
            aria-label={isLight ? 'Chuyển sang giao diện tối' : 'Chuyển sang giao diện sáng'}
            title={isLight ? 'Chuyển sang chế độ tối' : 'Chuyển sang chế độ sáng'}
            onClick={onToggleTheme}
          >
            <i className={`fas ${isLight ? 'fa-moon' : 'fa-sun'}`} />
            <span>{isLight ? 'Tối' : 'Sáng'}</span>
          </button>
          <button className="btn btn-outline btn-sm" type="button" title="Đổi mật khẩu" onClick={onPassword}>
            <i className="fas fa-key" />
          </button>
          <button className="btn btn-outline btn-sm" type="button" onClick={onLogout}>
            <i className="fas fa-right-from-bracket" />Thoát
          </button>
        </div>
      </div>
    </>
  );
}

export function MobileDock({ isOwner, tab, onTab, onMenu, onProfile, totalBadges }) {
  const items = isOwner
    ? [
      { key: 'dashboard', icon: 'fa-house', label: 'Tổng quan' },
      { key: 'orders', icon: 'fa-receipt', label: 'Đơn hàng' },
      { key: 'fund', icon: 'fa-wallet', label: 'Quỹ' },
      { key: 'reports', icon: 'fa-file-export', label: 'Báo cáo' },
      { key: '__more__', icon: 'fa-bars', label: 'Thêm', badge: totalBadges },
    ]
    : [
      { key: 'orders', icon: 'fa-receipt', label: 'Đơn hàng' },
      { key: 'customers', icon: 'fa-user-friends', label: 'Khách' },
      { key: 'products', icon: 'fa-tshirt', label: 'Sản phẩm' },
      { key: 'expenses', icon: 'fa-file-invoice-dollar', label: 'Bảng chi' },
      { key: '__profile__', icon: 'fa-user', label: 'Hồ sơ' },
    ];

  return (
    <nav className="mobile-dock" aria-label="Điều hướng nhanh dưới cùng">
      {items.map((item) => {
        const isActive = item.key === tab;
        const handleClick = () => {
          if (item.key === '__more__') onMenu();
          else if (item.key === '__profile__') onProfile();
          else onTab(item.key);
        };
        return (
          <button
            key={item.key}
            type="button"
            className={`mobile-dock-btn${isActive ? ' active' : ''}`}
            aria-label={item.label}
            title={item.label}
            onClick={handleClick}
          >
            <span className="mobile-dock-ico">
              <i className={`fas ${item.icon}`} />
              {item.badge > 0 && <span className="mobile-dock-badge">{item.badge > 9 ? '9+' : item.badge}</span>}
            </span>
            <span className="mobile-dock-lbl">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}

export default function Layout({ children, ...props }) {
  const totalBadges = (props.pendingCount || 0) + (props.approvalCount || 0);
  return (
    <>
      <div className="loading-bar" />
      <Sidebar {...props} onCloseMobile={props.onMenu} />
      <main className="main">
        <Topbar {...props} totalBadges={totalBadges} />
        {children}
      </main>
      <MobileDock
        isOwner={props.isOwner}
        tab={props.tab}
        onTab={props.onTab}
        onMenu={props.onMenu}
        onProfile={props.onProfile}
        totalBadges={totalBadges}
      />
    </>
  );
}
