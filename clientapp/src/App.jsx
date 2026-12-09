import React, { useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { apiFetch, setUnauthorizedHandler } from './api';
import Layout from './components/Layout';
import { VinaCopilotDrawer, VinaPageExportProvider, VinaWorkflowMap } from './vinacore-ui';
import OverviewPage from './pages/OverviewPage';
import PriceListsPage from './pages/PriceListsPage';
import SimulatorPage from './pages/SimulatorPage';
import RepricingPage from './pages/RepricingPage';
import VersionDiffImportPage from './pages/VersionDiffImportPage';
import CompetitorsPage from './pages/CompetitorsPage';
import ApprovalsPage from './pages/ApprovalsPage';
import ReportsPage from './pages/ReportsPage';
import {
  ChannelFeesPage,
  CustomerTiersPage,
  GuardrailsPage,
  OrganizationsPage,
  ProductCostsPage,
  PromotionsPage,
  TaxRulesPage
} from './pages/MasterPages';

const DEFAULT_SESSION = {
  authenticated: false,
  checked: false,
  name: null,
  email: null,
  tenant: null,
  roles: [],
  ssoAuthority: 'https://minisso.onrender.com',
  ssoLoginUrl: '/api/auth/sso/login',
  ssoRegisterUrl: 'https://minisso.onrender.com/register',
  ssoPortalUrl: 'https://minisso.onrender.com/portal'
};

export default function App() {
  const [session, setSession] = useState(DEFAULT_SESSION);
  const [badges, setBadges] = useState({ alerts: 0, approvals: 0 });
  const [refreshTick, setRefreshTick] = useState(0);
  const [toasts, setToasts] = useState([]);

  const toast = useCallback((message, kind = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, kind }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const startSsoLogin = useCallback(() => {
    const returnTo = `${window.location.pathname}${window.location.search}`;
    const base = session?.ssoLoginUrl || '/api/auth/sso/login';
    window.location.assign(`${base}?returnTo=${encodeURIComponent(returnTo)}`);
  }, [session?.ssoLoginUrl]);

  const refreshSession = useCallback(async () => {
    try {
      const s = await apiFetch('/api/auth/session');
      setSession((prev) => ({ ...prev, ...s, checked: true }));
      if (s.authenticated) {
        apiFetch('/api/spa/dashboard')
          .then((d) => {
            setBadges({
              alerts: d.openPriceWarAlerts || 0,
              approvals: (d.pendingApprovalLists || 0) + (d.pendingOverridesCount || 0)
            });
          })
          .catch(() => {});
      } else {
        setBadges({ alerts: 0, approvals: 0 });
      }
    } catch {
      setSession({ ...DEFAULT_SESSION, checked: true });
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const ssoErr = params.get('sso_error');
    if (ssoErr) {
      toast(`Đăng nhập tập trung MiniSSO chưa hoàn tất (${ssoErr}). Vui lòng bấm Đăng nhập MiniSSO để thử lại.`, 'error');
      params.delete('sso_error');
      const clean = `${window.location.pathname}${params.toString() ? `?${params}` : ''}`;
      window.history.replaceState({}, '', clean);
    }
  }, [toast]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setSession((s) => ({ ...s, authenticated: false }));
      toast('Phiên làm việc đã hết hạn. Vui lòng đăng nhập lại qua MiniSSO.', 'error');
    });
    refreshSession();
  }, [refreshSession, toast]);

  async function handleLogout() {
    let ssoLogoutUrl = null;
    try {
      const res = await apiFetch('/api/auth/logout', { method: 'POST' });
      ssoLogoutUrl = res?.ssoLogoutUrl || null;
    } catch {
      // ignore
    }
    setSession({ ...DEFAULT_SESSION, checked: true });
    setBadges({ alerts: 0, approvals: 0 });
    if (ssoLogoutUrl) {
      window.location.assign(ssoLogoutUrl);
    } else {
      toast('Đã đăng xuất.', 'ok');
    }
  }

  return (
    <BrowserRouter>
      <VinaPageExportProvider>
        <Layout
          session={session}
          badges={badges}
          onLogout={handleLogout}
          onStartSsoLogin={startSsoLogin}
          toast={toast}
        >
          {!session.checked ? (
            <div className="card">Đang đồng bộ phiên định danh tập trung MiniSSO...</div>
          ) : !session.authenticated ? (
            <>
              <VinaWorkflowMap
                title="Chu trình Quản trị Giá Đa kênh & Bảo vệ Biên (7 Bước)"
                subtitle="Đăng nhập qua MiniSSO để xem số liệu trực tiếp và thao tác từng bước từ Giá vốn → Guardrail → Bảng giá → Mô phỏng → Duyệt L1/L2 → Repricing → Waterfall BI."
                steps={[
                  { id: 'b1', stepNo: 1, phase: 'input', title: 'Danh mục SKU, Giá vốn & Phí Sàn 2026', subtitle: 'Chuẩn hóa Landed Cost, thuế VAT và biểu phí TikTok/Shopee/B2B.', role: 'Sản phẩm' },
                  { id: 'b2', stepNo: 2, phase: 'input', title: 'Thiết lập Sàn biên & Quy tắc MarginGuard', subtitle: 'Khóa biên tối thiểu & ngưỡng cảnh báo theo từng kênh.', role: 'Tài chính' },
                  { id: 'b3', stepNo: 3, phase: 'process', title: 'Xây dựng Bảng giá Đa kênh & Bậc số lượng', subtitle: 'Thiết kế bảng giá theo hạng khách & bậc MOQ tự động.', role: 'Pricing' },
                  { id: 'b4', stepNo: 4, phase: 'process', title: 'Mô phỏng What-If & So sánh Diff', subtitle: 'Kiểm tra Waterfall, co giãn cầu & phát hiện biến động đột biến.', role: 'Pricing' },
                  { id: 'b5', stepNo: 5, phase: 'approve', title: 'Trình duyệt Bảng giá Maker-Checker L1/L2', subtitle: 'Phê duyệt bảng giá & Deal Desk theo ma trận SLA.', role: 'Ban GĐ' },
                  { id: 'b6', stepNo: 6, phase: 'finance', title: 'Kích hoạt & Repricing Tự động', subtitle: 'Chạy quy tắc Repricing, cầu chì chống phá giá & đồng bộ Outbox.', role: 'Vận hành' },
                  { id: 'b7', stepNo: 7, phase: 'done', title: 'Price Waterfall & Cảnh báo Rò rỉ Biên', subtitle: 'Theo dõi SKU dưới sàn, chỉ số PPI đối thủ & Audit giá.', role: 'Quản lý' }
                ]}
                activeStepId="b1"
                onSelectStep={startSsoLogin}
              />
              <div className="card" style={{ maxWidth: 520, margin: '24px auto', textAlign: 'center', padding: 28 }}>
                <div
                  className="brand-mark"
                  style={{ width: 52, height: 52, fontSize: 18, margin: '0 auto 14px', borderRadius: 14 }}
                >
                  MP
                </div>
                <h2 style={{ marginTop: 0, marginBottom: 8 }}>MiniPricing Enterprise</h2>
                <p style={{ color: 'var(--muted)', lineHeight: 1.55, marginBottom: 20 }}>
                  Hệ thống sử dụng <strong>MiniSSO Tập trung</strong> để quản trị Tài khoản &amp; Tổ chức dùng chung cho toàn bộ hệ sinh thái VinaCore. Nếu bạn đã đăng nhập trên MiniSSO, hệ thống sẽ tự động kết nối trong 1 lần bấm.
                </p>
                <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-primary" onClick={startSsoLogin} style={{ minWidth: 220 }}>
                    Đăng nhập tập trung qua MiniSSO
                  </button>
                  <a
                    href={session.ssoRegisterUrl || 'https://minisso.onrender.com/register'}
                    className="btn"
                    style={{ textDecoration: 'none' }}
                  >
                    Đăng ký tài khoản mới (Lần đầu)
                  </a>
                </div>
                <div style={{ marginTop: 14, fontSize: 12.5 }}>
                  <a href={session.ssoPortalUrl || 'https://minisso.onrender.com/portal'} style={{ color: 'var(--muted)', textDecoration: 'underline' }}>
                    ← Quay lại Cổng 39 Ứng dụng VinaCore
                  </a>
                </div>
              </div>
            </>
          ) : (
            <Routes>
              <Route path="/" element={<OverviewPage session={session} toast={toast} refreshTick={refreshTick} />} />
              <Route path="/pricelists" element={<PriceListsPage toast={toast} />} />
              <Route path="/version-diff" element={<VersionDiffImportPage toast={toast} />} />
              <Route path="/simulator" element={<SimulatorPage toast={toast} />} />
              <Route path="/repricing" element={<RepricingPage toast={toast} />} />
              <Route path="/competitors" element={<CompetitorsPage toast={toast} />} />
              <Route path="/approvals" element={<ApprovalsPage toast={toast} />} />
              <Route path="/reports" element={<ReportsPage toast={toast} />} />
              <Route path="/masters/product-costs" element={<ProductCostsPage toast={toast} />} />
              <Route path="/masters/customer-tiers" element={<CustomerTiersPage toast={toast} />} />
              <Route path="/masters/channel-fees" element={<ChannelFeesPage toast={toast} />} />
              <Route path="/masters/guardrails" element={<GuardrailsPage toast={toast} />} />
              <Route path="/masters/tax-rules" element={<TaxRulesPage toast={toast} />} />
              <Route path="/masters/promotions" element={<PromotionsPage toast={toast} />} />
              <Route path="/masters/organizations" element={<OrganizationsPage toast={toast} />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          )}
        </Layout>

        <VinaCopilotDrawer
          key={session?.email || 'guest'}
          botName="PricingCopilot"
          ssoLoginUrl="/api/auth/sso/login"
          roleLabel={session?.roles?.length ? session.roles.join(', ') : 'Pricing Analyst · Sales Manager · Admin'}
          providerLabel="Gemini 3.5 Flash"
          suggestedPrompts={[
            'Tra giá SKU DEN-MAN-HINH-PRO trên kênh TIKTOK',
            'Mô phỏng biên lợi nhuận và điểm hòa vốn DEN-MAN-HINH-PRO kênh TIKTOK',
            'Danh sách cảnh báo đối thủ bán phá giá dưới giá sàn',
            'Tạo phiếu ngoại lệ Deal Desk cho QUA-TANG-B2B-SET giá 390.000đ'
          ]}
          welcomeMessage="Xin chào! Tôi là PricingCopilot (Gemini 3.5 Flash AI) — trợ lý Quản trị Giá & Bảo vệ Biên theo luồng 7 bước. Tôi hỗ trợ tra cứu giá SKU đa kênh, mô phỏng điểm hòa vốn, cảnh báo phá giá và tạo phiếu Deal Desk (luôn có Thẻ Xác Nhận)."
          onActionConfirmed={() => {
            setRefreshTick((t) => t + 1);
            refreshSession();
          }}
        />

        <div className="toast-stack" data-refresh={refreshTick}>
          {toasts.map((t) => (
            <div key={t.id} className={`toast-item ${t.kind}`}>
              {t.message}
            </div>
          ))}
        </div>
      </VinaPageExportProvider>
    </BrowserRouter>
  );
}
