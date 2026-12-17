import React, { useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { apiFetch, setUnauthorizedHandler } from './api';
import Layout from './components/Layout';
import { VinaCopilotDrawer, VinaPageExportProvider, VinaI18nProvider, VinaRowDetailHost } from './vinacore-ui';
import OverviewPage from './pages/OverviewPage';
import PriceListsPage from './pages/PriceListsPage';
import PriceListDetailPage from './pages/PriceListDetailPage';
import SimulatorPage from './pages/SimulatorPage';
import RepricingPage from './pages/RepricingPage';
import RepricingDetailPage from './pages/RepricingDetailPage';
import VersionDiffImportPage from './pages/VersionDiffImportPage';
import VersionDiffDetailPage from './pages/VersionDiffDetailPage';
import CompetitorsPage from './pages/CompetitorsPage';
import ApprovalsPage from './pages/ApprovalsPage';
import ApprovalDetailPage from './pages/ApprovalDetailPage';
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
  ssoAuthority: 'https://minisso-pw2f.onrender.com',
  ssoLoginUrl: '/api/auth/sso/login',
  ssoRegisterUrl: 'https://minisso-pw2f.onrender.com/register',
  ssoPortalUrl: 'https://minisso-pw2f.onrender.com/portal'
};

export default function App() {
  return (
    <VinaI18nProvider>
      <AppShell />
    </VinaI18nProvider>
  );
}

function AppShell() {
  const [session, setSession] = useState(DEFAULT_SESSION);
  const [badges, setBadges] = useState({ alerts: 0, approvals: 0 });
  const [refreshTick, setRefreshTick] = useState(0);
  const [toasts, setToasts] = useState([]);
  const [ssoError] = useState(() => new URLSearchParams(window.location.search).get('sso_error') || '');

  const toast = useCallback((message, kind = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, kind }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const startSsoLogin = useCallback(() => {
    const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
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
          .catch((err) => console.warn('[MiniPricing] Dashboard badge sync skipped:', err?.message || err));
      } else {
        setBadges({ alerts: 0, approvals: 0 });
      }
    } catch {
      setSession({ ...DEFAULT_SESSION, checked: true });
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('sso_error')) {
      params.delete('sso_error');
      const clean = `${window.location.pathname}${params.toString() ? `?${params}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', clean);
    }
  }, []);

  const ssoRetrying = Boolean(
    ssoError &&
      (() => {
        try {
          return sessionStorage.getItem('vc_sso_retried') !== '1';
        } catch {
          return false;
        }
      })()
  );

  useEffect(() => {
    if (session.authenticated) {
      try { sessionStorage.removeItem('vc_sso_retried'); } catch (err) { console.warn('[VinaCore]', err?.message || err); }
      return;
    }
    if (!session.checked) return;
    if (!ssoError) {
      startSsoLogin();
      return;
    }
    try {
      if (sessionStorage.getItem('vc_sso_retried') !== '1') {
        const t = setTimeout(() => {
          try { sessionStorage.setItem('vc_sso_retried', '1'); } catch (err) { console.warn('[VinaCore]', err?.message || err); }
          startSsoLogin();
        }, 1200);
        return () => clearTimeout(t);
      }
    } catch (err) { console.warn('[VinaCore]', err?.message || err); }
  }, [session.checked, session.authenticated, ssoError, startSsoLogin]);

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
    } catch (err) { console.warn('[VinaCore]', err?.message || err); }
    setSession({ ...DEFAULT_SESSION, checked: true });
    setBadges({ alerts: 0, approvals: 0 });
    if (ssoLogoutUrl) {
      window.location.assign(ssoLogoutUrl);
    } else {
      toast('Đã đăng xuất.', 'ok');
    }
  }

  if (!session.checked || (!session.authenticated && (!ssoError || ssoRetrying))) {
    return (
      <div
        style={{
          minHeight: '100dvh',
          display: 'grid',
          placeItems: 'center',
          background: '#0f172a',
          color: '#e2e8f0',
          padding: 24,
          textAlign: 'center'
        }}
      >
        <div>Đang đồng bộ phiên đăng nhập tập trung MiniSSO...</div>
      </div>
    );
  }

  if (!session.authenticated) {
    return (
      <div
        style={{
          minHeight: '100dvh',
          display: 'grid',
          placeItems: 'center',
          background: '#0f172a',
          padding: 24
        }}
      >
        <div className="card" style={{ maxWidth: 480, width: '100%', textAlign: 'center', padding: 28 }}>
          <div
            className="brand-mark"
            style={{ width: 52, height: 52, fontSize: 18, margin: '0 auto 14px', borderRadius: 14 }}
          >
            MP
          </div>
          <h2 style={{ marginTop: 0, marginBottom: 8 }}>MiniPricing Enterprise</h2>
          <p style={{ color: 'var(--muted)', lineHeight: 1.55, marginBottom: 20 }}>
            Đăng nhập tập trung MiniSSO chưa hoàn tất ({ssoError}). Vui lòng thử lại.
          </p>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary" onClick={startSsoLogin} style={{ minWidth: 220 }}>
              Đăng nhập qua MiniSSO
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <BrowserRouter>
      <VinaPageExportProvider>
        <VinaRowDetailHost />
        <Layout
          session={session}
          badges={badges}
          onLogout={handleLogout}
          onStartSsoLogin={startSsoLogin}
          toast={toast}
        >
          <Routes>
            <Route path="/" element={<OverviewPage session={session} toast={toast} refreshTick={refreshTick} />} />
            <Route path="/pricelists" element={<PriceListsPage toast={toast} />} />
            <Route path="/pricelists/new" element={<PriceListDetailPage toast={toast} />} />
            <Route path="/pricelists/:code" element={<PriceListDetailPage toast={toast} />} />
            <Route path="/version-diff" element={<VersionDiffImportPage toast={toast} />} />
            <Route path="/version-diff/:id" element={<VersionDiffDetailPage toast={toast} />} />
            <Route path="/simulator" element={<SimulatorPage toast={toast} />} />
            <Route path="/repricing" element={<RepricingPage toast={toast} />} />
            <Route path="/repricing/:id" element={<RepricingDetailPage toast={toast} />} />
            <Route path="/competitors" element={<CompetitorsPage toast={toast} />} />
            <Route path="/approvals" element={<ApprovalsPage toast={toast} />} />
            <Route path="/approvals/:id" element={<ApprovalDetailPage toast={toast} session={session} />} />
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
