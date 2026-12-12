import React, { useEffect, useMemo, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  useVinaPageExportContext,
  VinaAppSwitcherButton,
  VinaNotifBell,
  VinaLanguageSwitcher
} from '../vinacore-ui';
import { ModalBackdrop } from './BackdropOverlay';

const MenuIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <line x1="4" x2="20" y1="6" y2="6" />
    <line x1="4" x2="20" y1="12" y2="12" />
    <line x1="4" x2="20" y1="18" y2="18" />
  </svg>
);

const PanelLeftCloseIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect width="18" height="18" x="3" y="3" rx="2" />
    <path d="M9 3v18" />
    <path d="m16 15-3-3 3-3" />
  </svg>
);

const PanelLeftOpenIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect width="18" height="18" x="3" y="3" rx="2" />
    <path d="M9 3v18" />
    <path d="m14 9 3 3-3 3" />
  </svg>
);

const CloseIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M18 6 6 18" />
    <path d="m6 6 12 12" />
  </svg>
);

const ChevronDownIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m6 9 6 6 6-6" />
  </svg>
);

const ChevronRightIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m9 18 6-6-6-6" />
  </svg>
);

const LogOutIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
    <polyline points="16 17 21 12 16 7" />
    <line x1="21" x2="9" y1="12" y2="12" />
  </svg>
);

const NAV_GROUPS = [
  {
    label: 'Giá vốn, Phí sàn & Giá thấp nhất',
    items: [
      { to: '/', label: 'Tổng quan & Quy trình làm việc', end: true },
      { to: '/masters/product-costs', label: 'SKU & Giá vốn Chuẩn (Landed)' },
      { to: '/masters/channel-fees', label: 'Kênh bán & Biểu phí Sàn 2026' },
      { to: '/masters/tax-rules', label: 'Thuế GTGT & TT78 2026' },
      { to: '/masters/guardrails', label: 'Ngưỡng Bảo vệ Biên (Guardrails)' }
    ]
  },
  {
    label: 'Bảng giá, Số lượng tối thiểu & Thử giá',
    items: [
      { to: '/pricelists', label: 'Bảng giá Đa kênh & Vòng đời' },
      { to: '/masters/customer-tiers', label: 'Hạng KH & Bậc số lượng tối thiểu' },
      { to: '/masters/promotions', label: 'Khuyến mãi, Combo & Rebate' },
      { to: '/simulator', label: 'Thử giá & Độ nhạy của khách' },
      { to: '/version-diff', label: 'So sánh Diff & Import Hàng loạt' }
    ]
  },
  {
    label: 'Phê duyệt & Điều chỉnh giá tự động',
    items: [
      { to: '/approvals', label: 'Phê duyệt & Thời hạn xử lý', badgeKey: 'approvals' },
      { to: '/repricing', label: 'Điều chỉnh giá tự động & Khóa giá sàn' },
      { to: '/competitors', label: 'So giá đối thủ & Cảnh báo phá giá', badgeKey: 'alerts' }
    ]
  },
  {
    label: 'Báo cáo & Tổ chức',
    items: [
      { to: '/reports', label: 'Phân tích giá, Thất thoát biên & Nhật ký' },
      { to: '/masters/organizations', label: 'Tổ chức & Đa công ty' }
    ]
  }
];

// Only tabular / report / voucher screens may show page-level export buttons.
const EXPORT_ROUTES = new Set(['/pricelists', '/competitors', '/approvals', '/reports']);

const ROUTE_TITLES = {
  '/': 'Tổng quan Điều hành Chính sách Giá',
  '/pricelists': 'Quản lý Bảng giá & Trạng thái Phê duyệt',
  '/version-diff': 'So sánh Phiên bản Bảng giá (Diff) & Import Hàng loạt',
  '/simulator': 'Thử giá, Biên lợi nhuận & Độ nhạy của khách',
  '/repricing': 'Điều chỉnh giá Tự động & Khóa giá sàn',
  '/competitors': 'So giá Đối thủ & Cảnh báo phá giá',
  '/approvals': 'Trung tâm Phê duyệt Bảng giá & Thời hạn xử lý',
  '/reports': 'Báo cáo Quản trị & Nhật ký thay đổi giá',
  '/masters/product-costs': 'Danh mục: Sản phẩm & Giá vốn chuẩn',
  '/masters/customer-tiers': 'Danh mục: Hạng Khách hàng & Bậc số lượng tối thiểu',
  '/masters/channel-fees': 'Danh mục: Kênh bán & Biểu phí Sàn TMĐT 2026',
  '/masters/guardrails': 'Danh mục: Ngưỡng bảo vệ biên lợi nhuận',
  '/masters/tax-rules': 'Danh mục: Quy tắc Thuế GTGT & TT78 2026',
  '/masters/promotions': 'Danh mục: Khuyến mãi, Combo & Hoàn tiền',
  '/masters/organizations': 'Danh mục: Tổ chức & Đa công ty'
};

export default function Layout({ session, badges = {}, onLogout, onStartSsoLogin, toast, children }) {
  const [menuQuery, setMenuQuery] = useState('');
  const [exporting, setExporting] = useState('');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const location = useLocation();
  const { exportConfig } = useVinaPageExportContext();
  const [openGroups, setOpenGroups] = useState({}); // mặc định đóng hết, không tự mở theo route

  useEffect(() => {
    setMobileNavOpen(false);
  }, [location.pathname]);

  function toggleGroup(label) {
    setOpenGroups((prev) => ({ ...prev, [label]: !prev[label] }));
  }

  const filteredGroups = useMemo(() => {
    const q = menuQuery.trim().toLowerCase();
    if (!q) return NAV_GROUPS;
    return NAV_GROUPS.map((g) => ({
      ...g,
      items: g.items.filter((i) => i.label.toLowerCase().includes(q))
    })).filter((g) => g.items.length > 0);
  }, [menuQuery]);

  const pageTitle = ROUTE_TITLES[location.pathname]
    || (location.pathname === '/pricelists/new'
      ? 'Khởi tạo Bảng giá Nháp Mới'
      : location.pathname.startsWith('/pricelists/')
        ? `Chi tiết Bảng giá ${decodeURIComponent(location.pathname.slice('/pricelists/'.length))}`
        : 'MiniPricing Enterprise');
  const isExportScreen = EXPORT_ROUTES.has(location.pathname)
    || location.pathname.startsWith('/pricelists/')
    || location.pathname.startsWith('/masters/');
  const showExportExcel = isExportScreen && !!exportConfig?.onExportExcel;
  const showExportPdf = isExportScreen && !!exportConfig?.onExportPdf;

  async function handleExport(kind) {
    if (!session?.authenticated) {
      toast('Vui lòng đăng nhập MiniSSO để xuất tệp dữ liệu.', 'error');
      onStartSsoLogin?.();
      return;
    }
    const handler = kind === 'xlsx' ? exportConfig?.onExportExcel : exportConfig?.onExportPdf;
    if (!handler) {
      toast(`Màn hình "${pageTitle}" đang nạp dữ liệu để xuất ${kind.toUpperCase()}.`, 'error');
      return;
    }
    setExporting(kind);
    try {
      await handler();
      toast(`Đã xuất ${kind === 'xlsx' ? 'Excel (.xlsx)' : 'PDF (.pdf)'}: ${exportConfig?.title || pageTitle}.`, 'ok');
    } catch (e) {
      if (e?.message !== 'AUTH_REQUIRED') toast(e?.message || 'Xuất tệp thất bại.', 'error');
    } finally {
      setExporting('');
    }
  }

  const ssoAuthority = session?.ssoAuthority || 'https://minisso-pw2f.onrender.com';

  return (
    <div className={`app-shell${sidebarCollapsed ? ' sidebar-collapsed' : ''}`}>
      {mobileNavOpen && (
        <div
          className="mobile-nav-backdrop"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}
      <aside className={`sidebar${sidebarCollapsed ? ' collapsed' : ''}${mobileNavOpen ? ' mobile-open open' : ''}`} aria-label="Điều hướng MiniPricing">
        <div className="brand-box" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div className="brand-block">
            <span className="brand-mark">MP</span>
            <div style={{ minWidth: 0 }}>
              <div className="brand-title">MiniPricing</div>
              <div className="brand-sub">Quản lý giá &amp; bảo vệ biên</div>
            </div>
          </div>
          <button
            type="button"
            className="sidebar-close-btn"
            aria-label="Đóng menu"
            onClick={() => setMobileNavOpen(false)}
          >
            <CloseIcon />
          </button>
        </div>

        <div className="nav-filter-wrap">
          <input
            className="nav-filter"
            placeholder="Lọc nhanh menu..."
            aria-label="Lọc nhanh menu..."
            value={menuQuery}
            onChange={(e) => setMenuQuery(e.target.value)}
          />
        </div>

        <nav className="nav-scroll">
          {filteredGroups.map((g) => {
            const isOpen = menuQuery.trim() !== '' || Boolean(openGroups[g.label]);
            return (
              <div key={g.label} className="nav-group">
                <button
                  type="button"
                  className="nav-group-btn"
                  aria-expanded={isOpen}
                  onClick={() => toggleGroup(g.label)}
                >
                  <span className="nav-group-label-text">{g.label}</span>
                  <span className="nav-group-chev" aria-hidden="true">
                    {isOpen ? <ChevronDownIcon /> : <ChevronRightIcon />}
                  </span>
                </button>
                {isOpen && g.items.map((item) => {
                  const badgeCount = item.badgeKey ? badges[item.badgeKey] || 0 : 0;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.end}
                      onClick={() => setMobileNavOpen(false)}
                      className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
                      title={item.label}
                    >
                      <span className="nav-label-text">{item.label}</span>
                      {badgeCount > 0 && <span className="nav-badge">{badgeCount}</span>}
                    </NavLink>
                  );
                })}
              </div>
            );
          })}
        </nav>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="mobile-menu-btn"
              aria-label="Mở menu"
              aria-expanded={mobileNavOpen}
              onClick={() => setMobileNavOpen((v) => !v)}
            >
              <MenuIcon />
            </button>
            <button
              type="button"
              className="desktop-collapse-btn"
              aria-label={sidebarCollapsed ? 'Mở rộng menu trái' : 'Thu gọn menu trái'}
              title={sidebarCollapsed ? 'Mở rộng menu trái' : 'Thu gọn menu trái'}
              onClick={() => setSidebarCollapsed((c) => !c)}
            >
              {sidebarCollapsed ? <PanelLeftOpenIcon /> : <PanelLeftCloseIcon />}
            </button>
            <VinaAppSwitcherButton />
            <div className="topbar-heading">
              <div className="topbar-title">{pageTitle}</div>
              <div className="topbar-sub">
                Quản trị bảng giá đa kênh · Bảo vệ giá sàn · Kiểm soát biên lợi nhuận 2026
              </div>
            </div>
          </div>

          <div className="topbar-actions">
            <VinaNotifBell />
            <VinaLanguageSwitcher />
            {session?.authenticated ? (
              <div className="toolbar-group topbar-user-group">
                <button
                  type="button"
                  className="btn btn-sm topbar-user-btn"
                  onClick={() => setAccountOpen(true)}
                  title="Thông tin tài khoản & Tổ chức MiniSSO"
                >
                  {session.tenant ? `[${session.tenant}] ` : ''}{session.name || session.email || 'Tài khoản'}
                </button>
                <button type="button" className="btn btn-sm topbar-logout-btn" onClick={onLogout}>
                  <LogOutIcon />
                  <span className="btn-label">Đăng xuất</span>
                </button>
              </div>
            ) : (
              <button type="button" className="btn btn-primary" onClick={onStartSsoLogin}>
                Đăng nhập MiniSSO
              </button>
            )}
          </div>
        </header>

        <main className="page-body">
          {(showExportExcel || showExportPdf) && (
            <div className="page-subbar toolbar-group" style={{ justifyContent: 'flex-end', marginBottom: 12 }}>
              {showExportExcel && (
                <button
                  type="button"
                  className="btn btn-excel"
                  disabled={exporting !== ''}
                  onClick={() => handleExport('xlsx')}
                  data-testid="page-export-xlsx"
                  title={`Xuất Excel (.xlsx) · ${exportConfig?.title || pageTitle}`}
                >
                  {exporting === 'xlsx' ? 'Đang xuất Excel...' : 'Xuất Excel (.xlsx)'}
                </button>
              )}
              {showExportPdf && (
                <button
                  type="button"
                  className="btn btn-pdf"
                  disabled={exporting !== ''}
                  onClick={() => handleExport('pdf')}
                  data-testid="page-export-pdf"
                  title={`In / Tải PDF · ${exportConfig?.title || pageTitle}`}
                >
                  {exporting === 'pdf' ? 'Đang tạo PDF...' : 'In / Tải PDF'}
                </button>
              )}
            </div>
          )}
          {children}
        </main>
      </div>

      {accountOpen && session?.authenticated && (
        <ModalBackdrop onClose={() => setAccountOpen(false)}>
          <div className="modal-card" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>Tài khoản &amp; Tổ chức (MiniSSO Tập trung)</strong>
              <button type="button" className="btn btn-sm" onClick={() => setAccountOpen(false)}>✕</button>
            </div>
            <div style={{ display: 'grid', gap: 8, marginBottom: 14, fontSize: 13 }}>
              <div><span style={{ color: 'var(--muted)' }}>Tổ chức:</span> <strong>{session.tenant || 'VinaCore'}</strong></div>
              <div><span style={{ color: 'var(--muted)' }}>Người dùng:</span> <strong>{session.name || '—'}</strong></div>
              <div><span style={{ color: 'var(--muted)' }}>Email:</span> <span className="mono">{session.email || '—'}</span></div>
              <div><span style={{ color: 'var(--muted)' }}>Vai trò:</span> <span className="mono">{(session.roles || []).join(', ') || 'User'}</span></div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <a
                href={`${ssoAuthority}/privacy-consent`}
                target="_blank"
                rel="noreferrer"
                className="btn btn-sm"
                style={{ textDecoration: 'none' }}
              >
                Quản trị tài khoản &amp; NĐ 13
              </a>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() => {
                  setAccountOpen(false);
                  onLogout?.();
                }}
              >
                Đăng xuất SSO
              </button>
            </div>
          </div>
        </ModalBackdrop>
      )}
    </div>
  );
}
