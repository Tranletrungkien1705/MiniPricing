import React, { useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { apiFetch } from './api';
import Layout from './components/Layout';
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

export default function App() {
  const [session, setSession] = useState({ authenticated: false, checked: false });
  const [badges, setBadges] = useState({ alerts: 0, approvals: 0 });
  const [loginOpen, setLoginOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginErr, setLoginErr] = useState('');
  const [toasts, setToasts] = useState([]);

  const toast = useCallback((message, kind = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, kind }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      const s = await apiFetch('/api/auth/session');
      setSession({ ...s, checked: true });
      if (s.authenticated) {
        setLoginOpen(false);
        apiFetch('/api/spa/dashboard')
          .then((d) => {
            setBadges({
              alerts: d.openPriceWarAlerts || 0,
              approvals: (d.pendingApprovalLists || 0) + (d.pendingOverridesCount || 0)
            });
          })
          .catch(() => {});
      }
    } catch {
      setSession({ authenticated: false, checked: true });
    }
  }, []);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  async function handleLogin(e) {
    e.preventDefault();
    setLoginBusy(true);
    setLoginErr('');
    try {
      await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password })
      });
      toast('Đăng nhập MiniSSO thành công.', 'ok');
      setPassword('');
      await refreshSession();
    } catch (err) {
      setLoginErr(err.message);
    } finally {
      setLoginBusy(false);
    }
  }

  async function handleLogout() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setSession({ authenticated: false, checked: true });
    setBadges({ alerts: 0, approvals: 0 });
    toast('Đã đăng xuất.', 'ok');
  }

  return (
    <BrowserRouter>
      <Layout
        session={session}
        badges={badges}
        onLogout={handleLogout}
        onOpenLogin={() => setLoginOpen(true)}
        toast={toast}
      >
        {!session.checked ? (
          <div className="card">Đang kiểm tra phiên đăng nhập...</div>
        ) : !session.authenticated ? (
          <div className="card" style={{ maxWidth: 540, margin: '36px auto' }}>
            <h2 style={{ marginTop: 0 }}>MiniPricing Enterprise</h2>
            <p style={{ color: 'var(--muted)' }}>
              Hệ thống Quản trị Bảng giá Đa tầng, Biểu phí Kênh 2026 &amp; Bảo vệ Biên Lợi nhuận.
              Vui lòng đăng nhập qua MiniSSO để tiếp tục.
            </p>
            <button type="button" className="btn btn-primary" onClick={() => setLoginOpen(true)}>
              Đăng nhập bằng Email &amp; Mật khẩu
            </button>
          </div>
        ) : (
          <Routes>
            <Route path="/" element={<OverviewPage session={session} toast={toast} />} />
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

      {loginOpen && (
        <div className="modal-backdrop" onClick={() => setLoginOpen(false)}>
          <div className="modal-card" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>Đăng nhập MiniPricing (MiniSSO)</strong>
              <button type="button" className="btn btn-sm" onClick={() => setLoginOpen(false)}>✕</button>
            </div>
            <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {loginErr && <div className="alert-banner alert-danger">{loginErr}</div>}
              <div className="field">
                <label>Email</label>
                <input
                  className="input"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@..."
                />
              </div>
              <div className="field">
                <label>Mật khẩu</label>
                <input
                  className="input"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <button type="submit" className="btn btn-primary" disabled={loginBusy}>
                {loginBusy ? 'Đang xác thực...' : 'Đăng nhập'}
              </button>
            </form>
          </div>
        </div>
      )}

      <div className="toast-stack">
        {toasts.map((t) => (
          <div key={t.id} className={`toast-item ${t.kind}`}>
            {t.message}
          </div>
        ))}
      </div>
    </BrowserRouter>
  );
}
