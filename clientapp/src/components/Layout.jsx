import React, { useEffect, useMemo, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useVinaPageExportContext } from '../vinacore-ui';
import { ModalBackdrop } from './BackdropOverlay';

const NAV_GROUPS = [
  {
    label: '1. Giá vốn, Phí Sàn & Sàn biên (B1–B2)',
    items: [
      { to: '/', label: 'Tổng quan & Luồng 7 Bước', end: true },
      { to: '/masters/product-costs', label: 'SKU & Giá vốn Chuẩn (Landed)' },
      { to: '/masters/channel-fees', label: 'Kênh bán & Biểu phí Sàn 2026' },
      { to: '/masters/tax-rules', label: 'Thuế GTGT & TT78 2026' },
      { to: '/masters/guardrails', label: 'Ngưỡng Bảo vệ Biên (Guardrails)' }
    ]
  },
  {
    label: '2. Bảng giá, MOQ & Mô phỏng (B3–B4)',
    items: [
      { to: '/pricelists', label: 'Bảng giá Đa kênh & Vòng đời' },
      { to: '/masters/customer-tiers', label: 'Hạng KH & Bậc MOQ' },
      { to: '/masters/promotions', label: 'Khuyến mãi, Combo & Rebate' },
      { to: '/simulator', label: 'Mô phỏng What-If & Co giãn Cầu' },
      { to: '/version-diff', label: 'So sánh Diff & Import Hàng loạt' }
    ]
  },
  {
    label: '3. Phê duyệt L1/L2 & Repricing (B5–B6)',
    items: [
      { to: '/approvals', label: 'Phê duyệt, Deal Desk & SLA', badgeKey: 'approvals' },
      { to: '/repricing', label: 'Repricing, Cầu chì & Outbox' },
      { to: '/competitors', label: 'Đối chiếu Đối thủ & Price-War', badgeKey: 'alerts' }
    ]
  },
  {
    label: '4. Waterfall BI & Tổ chức (B7)',
    items: [
      { to: '/reports', label: 'Price Waterfall, Rò rỉ & Audit' },
      { to: '/masters/organizations', label: 'Tổ chức & Multi-Tenant' }
    ]
  }
];

// Only tabular / report / voucher screens may show page-level export buttons.
const EXPORT_ROUTES = new Set(['/pricelists', '/competitors', '/approvals', '/reports']);

const ROUTE_TITLES = {
  '/': 'Tổng quan Điều hành Chính sách Giá',
  '/pricelists': 'Quản lý Bảng giá Đa tầng & Máy trạng thái Phê duyệt',
  '/version-diff': 'So sánh Phiên bản Bảng giá (Diff) & Import Hàng loạt',
  '/simulator': 'Công cụ Mô phỏng Giá, Biên Lợi nhuận & Độ Co giãn Cầu',
  '/repricing': 'Tái định giá Tự động (Repricing Rules), Cầu chì & Hàng đợi Outbox',
  '/competitors': 'Đối chiếu Giá Đối thủ & Hàng đợi Chiến tranh giá',
  '/approvals': 'Trung tâm Phê duyệt Bảng giá, Deal Desk & Ma trận SLA',
  '/reports': 'Báo cáo Quản trị BI & Nhật ký Kiểm toán Giá',
  '/masters/product-costs': 'Master Data: Danh mục SKU & Giá vốn Chuẩn (Landed Cost)',
  '/masters/customer-tiers': 'Master Data: Hạng Khách hàng & Bậc Sản lượng MOQ',
  '/masters/channel-fees': 'Master Data: Kênh bán & Biểu phí Sàn TMĐT 2026',
  '/masters/guardrails': 'Master Data: Ngưỡng Bảo vệ Biên (Margin Floor Guardrails)',
  '/masters/tax-rules': 'Master Data: Quy tắc Thuế GTGT & Tuân thủ TT78 2026',
  '/masters/promotions': 'Master Data: Chiến dịch Khuyến mãi, Combo & Rebate',
  '/masters/organizations': 'Master Data: Tổ chức & Quản trị Multi-Tenant'
};

export default function Layout({ session, badges = {}, onLogout, onStartSsoLogin, toast, children }) {
  const [menuQuery, setMenuQuery] = useState('');
  const [exporting, setExporting] = useState('');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const location = useLocation();
  const { exportConfig } = useVinaPageExportContext();
  const activeGroupLabel = useMemo(() => {
    const g = NAV_GROUPS.find((grp) => grp.items.some((i) => i.to === location.pathname));
    return (g || NAV_GROUPS[0]).label;
  }, [location.pathname]);
  const [openGroups, setOpenGroups] = useState(() => [activeGroupLabel]);

  useEffect(() => {
    setOpenGroups((prev) => (prev.includes(activeGroupLabel) ? prev : [...prev, activeGroupLabel]));
  }, [activeGroupLabel]);

  function toggleGroup(label) {
    setOpenGroups((prev) => (prev.includes(label) ? prev.filter((l) => l !== label) : [...prev, label]));
  }

  const filteredGroups = useMemo(() => {
    const q = menuQuery.trim().toLowerCase();
    if (!q) return NAV_GROUPS;
    return NAV_GROUPS.map((g) => ({
      ...g,
      items: g.items.filter((i) => i.label.toLowerCase().includes(q))
    })).filter((g) => g.items.length > 0);
  }, [menuQuery]);

  const pageTitle = ROUTE_TITLES[location.pathname] || 'MiniPricing Enterprise';
  const isExportScreen = EXPORT_ROUTES.has(location.pathname) || location.pathname.startsWith('/masters/');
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

  const ssoAuthority = session?.ssoAuthority || 'https://minisso.onrender.com';
  const ssoPortalUrl = session?.ssoPortalUrl || `${ssoAuthority}/portal`;

  return (
    <div className={`app-shell${sidebarCollapsed ? ' sidebar-collapsed' : ''}`}>
      {mobileNavOpen && (
        <div
          className="mobile-nav-backdrop"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}
      <aside className={`sidebar${sidebarCollapsed ? ' collapsed' : ''}${mobileNavOpen ? ' open' : ''}`}>
        <div className="brand-box" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ minWidth: 0 }}>
            <div className="brand-title">
              <span className="brand-mark">MP</span>
              <span className="sidebar-brand-text">MiniPricing</span>
            </div>
            <div className="brand-sub">Dynamic Pricing &amp; Margin Guardrail</div>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="sidebar-close-btn"
              aria-label="Đóng menu"
              onClick={() => setMobileNavOpen(false)}
            >
              ✕
            </button>
          </div>
        </div>

        <div className="nav-filter-wrap">
          <input
            className="nav-filter"
            placeholder="Lọc nhanh menu Master..."
            value={menuQuery}
            onChange={(e) => setMenuQuery(e.target.value)}
          />
        </div>

        <nav className="nav-scroll">
          {filteredGroups.map((g) => {
            const isOpen = menuQuery.trim() !== '' || openGroups.includes(g.label);
            return (
            <div key={g.label}>
              <button
                type="button"
                className="nav-group-btn"
                aria-expanded={isOpen}
                onClick={() => toggleGroup(g.label)}
              >
                <span className="nav-group-label-text">{g.label}</span>
                <span aria-hidden="true">{isOpen ? '▾' : '▸'}</span>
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

        <div style={{ padding: '10px 14px', borderTop: '1px solid #1e293b', fontSize: 11.5 }}>
          <a href={ssoPortalUrl} target="_blank" rel="noreferrer" style={{ color: '#5eead4', textDecoration: 'none', fontWeight: 600 }}>
            ← Cổng Ứng dụng VinaCore
          </a>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="mobile-menu-btn"
              aria-label="Mở menu"
              onClick={() => setMobileNavOpen((v) => !v)}
            >
              ☰
            </button>
            <button
              type="button"
              className="desktop-collapse-btn"
              aria-label={sidebarCollapsed ? 'Mở rộng menu' : 'Thu gọn menu'}
              title={sidebarCollapsed ? 'Mở rộng menu' : 'Thu gọn menu'}
              onClick={() => setSidebarCollapsed((c) => !c)}
            >
              {sidebarCollapsed ? '☰' : '⇄'}
            </button>
            <div style={{ minWidth: 0 }}>
              <div className="topbar-title">{pageTitle}</div>
              <div className="topbar-sub">
                Quản trị bảng giá đa kênh · Bảo vệ giá sàn · Kiểm soát biên lợi nhuận 2026
              </div>
            </div>
          </div>

          <div className="topbar-actions">
            {session?.authenticated ? (
              <div className="toolbar-group">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setAccountOpen(true)}
                  title="Thông tin tài khoản & Tổ chức MiniSSO"
                >
                  {session.tenant ? `[${session.tenant}] ` : ''}{session.name || session.email || 'Tài khoản'}
                </button>
                <button type="button" className="btn btn-sm" onClick={onLogout}>
                  Đăng xuất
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
              <div><span style={{ color: 'var(--muted)' }}>Tổ chức (Tenant):</span> <strong>{session.tenant || 'VinaCore'}</strong></div>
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
