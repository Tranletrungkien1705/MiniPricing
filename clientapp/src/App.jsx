import React, { useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { apiFetch } from './api';
import Layout from './components/Layout';
import { submitVinaConsent, VinaConsentCheckbox, VinaCopilotDrawer, VinaWorkflowMap } from './vinacore-ui';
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
  const [consentTier1, setConsentTier1] = useState(true);
  const [consentTier2, setConsentTier2] = useState(true);
  const [consentAttempted, setConsentAttempted] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [privFullName, setPrivFullName] = useState('');
  const [privEmail, setPrivEmail] = useState('');
  const [privTier1, setPrivTier1] = useState(false);
  const [privTier2, setPrivTier2] = useState(false);
  const [privAttempted, setPrivAttempted] = useState(false);
  const [privBusy, setPrivBusy] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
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
    setConsentAttempted(true);
    if (!consentTier1) {
      setLoginErr('Vui lòng tích đồng ý Mức 1 theo NĐ 13/2023/NĐ-CP trước khi tiếp tục.');
      return;
    }
    setLoginBusy(true);
    setLoginErr('');
    try {
      await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password })
      });
      submitVinaConsent('', {
        email: email.trim(),
        fullName: email.trim().split('@')[0] || 'MiniPricing User',
        systemCode: 'MiniPricing',
        consentProfileAndLogin: consentTier1,
        consentPreferencesAndAiHistory: consentTier2
      }).catch(() => {});
      toast('Đăng nhập MiniSSO thành công.', 'ok');
      setPassword('');
      await refreshSession();
    } catch (err) {
      setLoginErr(err.message);
    } finally {
      setLoginBusy(false);
    }
  }

  function openPrivacyModal() {
    setPrivFullName(session?.name || '');
    setPrivEmail(session?.email || '');
    setPrivTier1(false);
    setPrivTier2(false);
    setPrivAttempted(false);
    setPrivacyOpen(true);
  }

  async function handleSavePrivacy(e) {
    e.preventDefault();
    setPrivAttempted(true);
    if (!privTier1) return;
    setPrivBusy(true);
    try {
      await submitVinaConsent('', {
        email: privEmail.trim(),
        fullName: privFullName.trim(),
        role: session?.roles?.[0] || 'User',
        systemCode: 'MiniPricing',
        consentProfileAndLogin: privTier1,
        consentPreferencesAndAiHistory: privTier2
      });
      toast('Đã lưu xác nhận đồng thuận dữ liệu cá nhân (NĐ 13/2023).', 'ok');
      setPrivacyOpen(false);
    } catch (err) {
      toast(err.message || 'Không thể lưu đồng thuận.', 'error');
    } finally {
      setPrivBusy(false);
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
        onOpenPrivacy={openPrivacyModal}
        toast={toast}
      >
        {!session.checked ? (
          <div className="card">Đang kiểm tra phiên đăng nhập...</div>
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
              onSelectStep={() => setLoginOpen(true)}
            />
            <div className="card" style={{ maxWidth: 540, margin: '18px auto' }}>
              <h2 style={{ marginTop: 0 }}>MiniPricing Enterprise</h2>
              <p style={{ color: 'var(--muted)' }}>
                Hệ thống Quản trị Bảng giá Đa tầng, Biểu phí Kênh 2026 &amp; Bảo vệ Biên Lợi nhuận.
                Vui lòng đăng nhập qua MiniSSO để tiếp tục.
              </p>
              <button type="button" className="btn btn-primary" onClick={() => setLoginOpen(true)}>
                Đăng nhập bằng Email &amp; Mật khẩu
              </button>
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
              <VinaConsentCheckbox
                consentProfileAndLogin={consentTier1}
                consentPreferencesAndAiHistory={consentTier2}
                onChangeTier1={setConsentTier1}
                onChangeTier2={setConsentTier2}
                showError={consentAttempted}
                disabled={loginBusy}
              />
              <button type="submit" className="btn btn-primary" disabled={loginBusy || !consentTier1}>
                {loginBusy ? 'Đang xác thực...' : 'Đăng nhập'}
              </button>
            </form>
          </div>
        </div>
      )}

      {privacyOpen && (
        <div className="modal-backdrop" onClick={() => setPrivacyOpen(false)}>
          <div className="modal-card" style={{ maxWidth: 540 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>Đồng thuận Dữ liệu Cá nhân (NĐ 13/2023/NĐ-CP)</strong>
              <button type="button" className="btn btn-sm" onClick={() => setPrivacyOpen(false)}>✕</button>
            </div>
            <form onSubmit={handleSavePrivacy} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="form-grid">
                <div className="field">
                  <label>Họ và tên *</label>
                  <input
                    className="input"
                    required
                    value={privFullName}
                    onChange={(e) => setPrivFullName(e.target.value)}
                    placeholder="Nguyễn Pricing Analyst"
                  />
                </div>
                <div className="field">
                  <label>Email *</label>
                  <input
                    className="input"
                    type="email"
                    required
                    value={privEmail}
                    onChange={(e) => setPrivEmail(e.target.value)}
                    placeholder="analyst@minipricing.vn"
                  />
                </div>
              </div>
              <VinaConsentCheckbox
                consentProfileAndLogin={privTier1}
                consentPreferencesAndAiHistory={privTier2}
                onChangeTier1={setPrivTier1}
                onChangeTier2={setPrivTier2}
                showError={privAttempted}
                disabled={privBusy}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn btn-sm" onClick={() => setPrivacyOpen(false)}>Đóng</button>
                <button type="submit" className="btn btn-primary" disabled={privBusy || !privTier1}>
                  {privBusy ? 'Đang lưu...' : 'Xác nhận Đồng thuận'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <VinaCopilotDrawer
        key={session?.authenticated ? 'auth' : 'guest'}
        botName="PricingCopilot"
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
    </BrowserRouter>
  );
}
