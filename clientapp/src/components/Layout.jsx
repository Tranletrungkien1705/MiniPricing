import React, { useMemo, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { downloadBinary } from '../api';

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

export default function Layout({ session, badges = {}, onLogout, onOpenLogin, onOpenPrivacy, toast, children }) {
  const [menuQuery, setMenuQuery] = useState('');
  const [exporting, setExporting] = useState('');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const location = useLocation();

  const filteredGroups = useMemo(() => {
    const q = menuQuery.trim().toLowerCase();
    if (!q) return NAV_GROUPS;
    return NAV_GROUPS.map((g) => ({
      ...g,
      items: g.items.filter((i) => i.label.toLowerCase().includes(q))
    })).filter((g) => g.items.length > 0);
  }, [menuQuery]);

  const pageTitle = ROUTE_TITLES[location.pathname] || 'MiniPricing Enterprise';

  async function handleExport(kind) {
    if (!session?.authenticated) {
      toast('Vui lòng đăng nhập để xuất tệp dữ liệu.', 'error');
      onOpenLogin();
      return;
    }
    setExporting(kind);
    try {
      if (kind === 'xlsx') {
        await downloadBinary('/api/v1/export/pricing.xlsx', 'minipricing-bieu-gia-2026.xlsx');
        toast('Đã tải xuống file Excel (.xlsx) thành công.', 'ok');
      } else {
        await downloadBinary('/api/v1/export/pricing.pdf', 'minipricing-bang-gia-2026.pdf');
        toast('Đã xuất file PDF tiếng Việt chuẩn thành công.', 'ok');
      }
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setExporting('');
    }
  }

  return (
    <div className="app-shell">
      {mobileNavOpen && (
        <div
          className="mobile-nav-backdrop"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}
      <aside className={`sidebar${mobileNavOpen ? ' open' : ''}`}>
        <div className="brand-box">
          <div className="brand-title">
            <span className="brand-mark">MP</span>
            <span>MiniPricing</span>
          </div>
          <div className="brand-sub">Dynamic Pricing &amp; Margin Guardrail</div>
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
          {filteredGroups.map((g) => (
            <div key={g.label}>
              <div className="nav-group-label">{g.label}</div>
              {g.items.map((item) => {
                const badgeCount = item.badgeKey ? badges[item.badgeKey] || 0 : 0;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    onClick={() => setMobileNavOpen(false)}
                    className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
                  >
                    <span>{item.label}</span>
                    {badgeCount > 0 && <span className="nav-badge">{badgeCount}</span>}
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>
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
            <div style={{ minWidth: 0 }}>
              <div className="topbar-title">{pageTitle}</div>
              <div className="topbar-sub">
                Quản trị bảng giá đa kênh · Bảo vệ giá sàn · Kiểm soát biên lợi nhuận 2026
              </div>
            </div>
          </div>

          <div className="topbar-actions">
            <button
              type="button"
              className="btn btn-excel"
              disabled={exporting !== ''}
              onClick={() => handleExport('xlsx')}
              data-testid="global-export-xlsx"
            >
              {exporting === 'xlsx' ? 'Đang xuất Excel...' : 'Xuất Excel (.xlsx)'}
            </button>
            <button
              type="button"
              className="btn btn-pdf"
              disabled={exporting !== ''}
              onClick={() => handleExport('pdf')}
              data-testid="global-export-pdf"
            >
              {exporting === 'pdf' ? 'Đang tạo PDF...' : 'In / Tải PDF'}
            </button>

            <button type="button" className="btn btn-sm" onClick={onOpenPrivacy}>
              NĐ 13/2023
            </button>

            {session?.authenticated ? (
              <div className="toolbar-group">
                <span className="badge badge-teal" title={session.email || session.name}>
                  {session.name || session.email || 'Đã đăng nhập'}
                </span>
                <button type="button" className="btn btn-sm" onClick={onLogout}>
                  Đăng xuất
                </button>
              </div>
            ) : (
              <button type="button" className="btn btn-primary" onClick={onOpenLogin}>
                Đăng nhập
              </button>
            )}
          </div>
        </header>

        <main className="page-body">{children}</main>
      </div>
    </div>
  );
}
