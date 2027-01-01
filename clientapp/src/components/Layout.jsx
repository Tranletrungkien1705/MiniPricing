import React, { useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  useVinaPageExportContext,
  VinaNotifBell,
  VinaLanguageSwitcher,
  VinaSkyTopbar
} from '../vinacore-ui';
import { ModalBackdrop } from './BackdropOverlay';
import { pricingReferenceRoute, usePricingChrome } from './pricingMotion.jsx';

const LogOutIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
    <polyline points="16 17 21 12 16 7" />
    <line x1="21" x2="9" y1="12" y2="12" />
  </svg>
);

const NAV_GROUPS = [
  {
    id: 'costs',
    label: 'Giá vốn & Giá sàn',
    items: [
      { to: '/', label: 'Tổng quan & Quy trình làm việc', end: true },
      { to: '/masters/product-costs', label: 'SKU & Giá vốn Chuẩn (Landed)' },
      { to: '/masters/channel-fees', label: 'Kênh bán & Biểu phí Sàn 2026' },
      { to: '/masters/tax-rules', label: 'Thuế GTGT & TT78 2026' },
      { to: '/masters/guardrails', label: 'Ngưỡng Bảo vệ Biên (Guardrails)' }
    ]
  },
  {
    id: 'pricelists',
    label: 'Bảng giá & Thử giá',
    items: [
      { to: '/pricelists', label: 'Bảng giá Đa kênh & Vòng đời' },
      { to: '/masters/customer-tiers', label: 'Hạng KH & Bậc số lượng tối thiểu' },
      { to: '/masters/promotions', label: 'Khuyến mãi, Combo & Rebate' },
      { to: '/simulator', label: 'Thử giá & Độ nhạy của khách' },
      { to: '/version-diff', label: 'So sánh Diff & Import Hàng loạt' }
    ]
  },
  {
    id: 'approvals',
    label: 'Duyệt & Điều chỉnh',
    items: [
      { to: '/approvals', label: 'Phê duyệt & Thời hạn xử lý', badgeKey: 'approvals' },
      { to: '/repricing', label: 'Điều chỉnh giá tự động & Khóa giá sàn' },
      { to: '/competitors', label: 'So giá đối thủ & Cảnh báo phá giá', badgeKey: 'alerts' }
    ]
  },
  {
    id: 'reports',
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
  const [exporting, setExporting] = useState('');
  const [accountOpen, setAccountOpen] = useState(false);
  const location = useLocation();
  const reference = pricingReferenceRoute(location);
  const pricingChrome = usePricingChrome(reference);
  const navigate = useNavigate();
  const { exportConfig } = useVinaPageExportContext();

  const skyGroups = useMemo(
    () =>
      NAV_GROUPS.map((g) => ({
        id: g.id,
        label: g.label,
        items: g.items.map((item) => {
          const badgeCount = item.badgeKey ? badges[item.badgeKey] || 0 : 0;
          return {
            id: item.to,
            label: item.label,
            to: item.to,
            end: item.end,
            badge: badgeCount > 0 ? badgeCount : undefined
          };
        })
      })),
    [badges]
  );

  const pageTitle = ROUTE_TITLES[location.pathname]
    || (location.pathname === '/pricelists/new'
      ? 'Khởi tạo Bảng giá Nháp Mới'
      : location.pathname.startsWith('/pricelists/')
        ? `Chi tiết Bảng giá ${decodeURIComponent(location.pathname.slice('/pricelists/'.length))}`
        : location.pathname.startsWith('/approvals/')
          ? `Chi tiết Phê duyệt ${decodeURIComponent(location.pathname.slice('/approvals/'.length))}`
          : location.pathname.startsWith('/repricing/')
            ? `Chi tiết Điều chỉnh giá ${decodeURIComponent(location.pathname.slice('/repricing/'.length))}`
            : location.pathname.startsWith('/version-diff/')
              ? `Chi tiết Đối chiếu & Import ${decodeURIComponent(location.pathname.slice('/version-diff/'.length)).replace('__vs__', ' → ')}`
              : 'MiniPricing Enterprise');
  const isExportScreen = EXPORT_ROUTES.has(location.pathname)
    || location.pathname.startsWith('/pricelists/')
    || location.pathname.startsWith('/approvals/')
    || location.pathname.startsWith('/repricing/')
    || location.pathname.startsWith('/version-diff/')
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
    <div ref={reference ? pricingChrome.ref : undefined} className="vsky-shell" data-pricing-motion={reference ? pricingChrome.motion : undefined}>
      <VinaSkyTopbar
        brandName="MiniPricing"
        brandMark="MP"
        onBrandClick={() => navigate('/')}
        groups={skyGroups}
        activePath={location.pathname}
        onNavigate={(item) => {
          if (item.to) navigate(item.to);
        }}
        showAppSwitcher={true}
        rightSlot={
          <>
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
              <button type="button" className="btn btn-primary btn-sm" onClick={onStartSsoLogin}>
                Đăng nhập MiniSSO
              </button>
            )}
          </>
        }
      />

      <main className="vsky-main">
        <div className="page-subbar">
          <div className="topbar-heading">
            <div className="topbar-title">{pageTitle}</div>
            <div className="topbar-sub">
              Quản trị bảng giá đa kênh · Bảo vệ giá sàn · Kiểm soát biên lợi nhuận 2026
            </div>
          </div>
          {(showExportExcel || showExportPdf) && (
            <div className="toolbar-group">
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
        </div>
        <div className="page-body">{children}</div>
      </main>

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
