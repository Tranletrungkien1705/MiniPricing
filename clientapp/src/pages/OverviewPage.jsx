import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { apiFetch, exportTablePdf, exportTableXlsx, fmtDate, fmtPct, fmtVnd } from '../api';
import { useVinaPageExport, VinaWorkflowMap } from '../vinacore-ui';

export function statusBadgeClass(st) {
  switch (st) {
    case 'Active': return 'badge badge-ok';
    case 'MarginSimulated': return 'badge badge-teal';
    case 'PendingApproval': return 'badge badge-warn';
    case 'Scheduled': return 'badge badge-info';
    case 'Suspended':
    case 'Rejected': return 'badge badge-danger';
    default: return 'badge badge-muted';
  }
}

export default function OverviewPage({ session, toast, refreshTick = 0 }) {
  const navigate = useNavigate();
  const [dash, setDash] = useState(null);
  const [sku, setSku] = useState('DEN-MAN-HINH-PRO');
  const [tier, setTier] = useState('Retail-TikTok');
  const [qty, setQty] = useState(1);
  const [lookupResult, setLookupResult] = useState(null);

  useEffect(() => {
    if (!session?.authenticated) return;
    apiFetch('/api/spa/dashboard').then(setDash).catch((e) => toast(e.message, 'error'));
  }, [session?.authenticated, refreshTick]);

  useVinaPageExport({
    title: 'Tổng quan Chính sách Giá & Biên Lợi nhuận',
    onExportExcel: () => {
      const tiers = dash?.tierBreakdown || [];
      return exportTableXlsx(
        'Tổng quan Chính sách Giá & Phân bổ Theo Hạng',
        'TongQuanGia',
        ['Hạng / Kênh', 'Số SKU', 'Biên ròng TB (%)'],
        tiers.map((t) => [t.tier, String(t.count), String(t.avgNetMarginPct ?? 0)]),
        'tong-quan-chinh-sach-gia',
        dash ? `Bảng giá hiệu lực: ${dash.activeLists}/${dash.totalLists} · Biên TB: ${dash.avgNetMarginPct}% · Vi phạm sàn: ${dash.floorBreachCount}` : ''
      );
    },
    onExportPdf: () => {
      const tiers = dash?.tierBreakdown || [];
      return exportTablePdf(
        'TỔNG QUAN ĐIỀU HÀNH CHÍNH SÁCH GIÁ & BIÊN LỢI NHUẬN',
        dash ? `Bảng giá Active: ${dash.activeLists}/${dash.totalLists} · Biên ròng TB: ${dash.avgNetMarginPct}% · Vi phạm sàn: ${dash.floorBreachCount} · Cảnh báo ĐT: ${dash.openPriceWarAlerts}` : 'Phân bổ chính sách giá theo hạng và kênh',
        ['Hạng / Kênh (Tier)', 'Số lượng SKU', 'Biên lợi nhuận ròng TB (%)'],
        tiers.map((t) => [t.tier, String(t.count), `${t.avgNetMarginPct ?? '—'}%`]),
        false,
        'tong-quan-chinh-sach-gia'
      );
    }
  }, [dash]);

  const workflowSteps = useMemo(() => {
    const pendingApprove = (dash?.pendingApprovalLists || 0) + (dash?.pendingOverridesCount || 0);
    const leaks = (dash?.floorBreachCount || 0) + (dash?.warningCount || 0);
    const draftCount = (dash?.draftLists || 0) + (dash?.simulatedLists || 0);
    return [
      {
        id: 'b1', stepNo: 1, phase: 'input',
        title: 'Danh mục SKU, Giá vốn & Phí Sàn 2026',
        subtitle: 'Chuẩn hóa Landed Cost, thuế GTGT & biểu phí sàn Shopee/TikTok/B2B.',
        role: 'Sản phẩm',
        count: dash ? `${dash.distinctSkus} SKU · ${dash.channelFeesCount ?? dash.channelSummary?.length ?? 0} kênh` : '—',
        to: '/masters/product-costs'
      },
      {
        id: 'b2', stepNo: 2, phase: 'input',
        title: 'Thiết lập Sàn biên & Quy tắc MarginGuard',
        subtitle: 'Đặt ngưỡng sàn tối thiểu & vùng cảnh báo chống bán lỗ theo kênh.',
        role: 'Tài chính',
        count: dash ? dash.guardrailRulesCount : '—',
        countLabel: 'quy tắc',
        to: '/masters/guardrails',
        passLabel: 'Soạn Bảng giá',
        passRoute: '/pricelists',
        failLabel: 'Rà soát Quy tắc Sàn',
        failRoute: '/masters/guardrails'
      },
      {
        id: 'b3', stepNo: 3, phase: 'process',
        title: 'Xây dựng Bảng giá Đa kênh & Bậc số lượng',
        subtitle: 'Soạn bảng giá Draft theo hạng đại lý/sàn & bậc sản lượng MOQ.',
        role: 'Pricing',
        count: dash ? dash.totalLists : '—',
        countLabel: draftCount > 0 ? `(${draftCount} đang soạn)` : 'bảng giá',
        pendingCount: draftCount > 0 ? draftCount : undefined,
        to: '/pricelists'
      },
      {
        id: 'b4', stepNo: 4, phase: 'process',
        title: 'Mô phỏng What-If & So sánh Diff',
        subtitle: 'Kiểm tra Price Waterfall, co giãn cầu & phát hiện biến động ≥ 25%.',
        role: 'Pricing',
        count: dash ? `${dash.avgNetMarginPct}%` : '—',
        countLabel: 'biên ròng TB',
        to: '/simulator?tab=waterfall',
        passLabel: 'Trình duyệt L1/L2',
        passRoute: '/approvals?tab=queue',
        failLabel: 'Soi Diff Biến động',
        failRoute: '/version-diff'
      },
      {
        id: 'b5', stepNo: 5, phase: 'approve',
        title: 'Trình duyệt Bảng giá Maker-Checker L1/L2',
        subtitle: 'Duyệt bảng giá PendingApproval & phiếu ngoại lệ Deal Desk theo SLA.',
        role: 'Ban GĐ',
        count: pendingApprove,
        countLabel: pendingApprove > 0 ? 'chờ duyệt' : 'đã duyệt',
        pendingCount: pendingApprove,
        status: pendingApprove > 0 ? 'warn' : 'ok',
        to: '/approvals?tab=queue',
        passLabel: 'Bật Repricing',
        passRoute: '/repricing?tab=rules',
        failLabel: 'Sửa Bảng giá Nháp',
        failRoute: '/pricelists?status=Draft'
      },
      {
        id: 'b6', stepNo: 6, phase: 'finance',
        title: 'Kích hoạt & Repricing Tự động',
        subtitle: 'Vận hành bảng giá Active, quy tắc bám giá & đồng bộ Outbox đa kênh.',
        role: 'Vận hành',
        count: dash ? dash.activeLists : '—',
        countLabel: dash?.outboxPendingCount ? `(${dash.outboxPendingCount} outbox)` : 'đang bật',
        pendingCount: dash?.outboxPendingCount > 0 ? dash.outboxPendingCount : undefined,
        status: dash?.outboxPendingCount > 0 ? 'warn' : 'ok',
        to: '/repricing?tab=rules',
        passLabel: 'Báo cáo Waterfall',
        passRoute: '/reports?tab=violations',
        failLabel: 'Cảnh báo Đối thủ',
        failRoute: '/competitors'
      },
      {
        id: 'b7', stepNo: 7, phase: 'done',
        title: 'Price Waterfall & Cảnh báo Rò rỉ Biên',
        subtitle: 'Giám sát vi phạm giá sàn, cảnh báo Price-War đối thủ & Audit giá.',
        role: 'Quản lý',
        count: leaks,
        countLabel: leaks > 0 ? 'cảnh báo biên' : 'an toàn',
        pendingCount: leaks > 0 ? leaks : undefined,
        status: (dash?.floorBreachCount || 0) > 0 ? 'danger' : leaks > 0 ? 'warn' : 'ok',
        to: '/reports?tab=violations'
      }
    ];
  }, [dash]);

  async function quickLookup(e) {
    e.preventDefault();
    try {
      const res = await apiFetch(
        `/api/spa/price?item=${encodeURIComponent(sku)}&tier=${encodeURIComponent(tier)}&qty=${qty}`
      );
      setLookupResult(res);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  if (!session?.authenticated) {
    return (
      <div className="card">
        <h3>Chào mừng đến MiniPricing Enterprise</h3>
        <p style={{ color: 'var(--muted)' }}>
          Vui lòng đăng nhập qua MiniSSO để điều hành bảng giá đa kênh, mô phỏng biên lợi nhuận và kiểm soát giá sàn.
        </p>
      </div>
    );
  }

  const maxTierCount = Math.max(1, ...(dash?.tierBreakdown || []).map((t) => t.count));

  return (
    <div>
      <VinaWorkflowMap
        title="Chu trình Quản trị Giá Đa kênh & Bảo vệ Biên MarginGuard (7 Bước)"
        subtitle="Từ Giá vốn SKU & Phí Sàn → Quy tắc Sàn biên → Bảng giá MOQ → Mô phỏng What-If → Duyệt L1/L2 → Repricing Tự động → Waterfall & Cảnh báo Rò rỉ Biên."
        steps={workflowSteps}
        activeStepId={dash?.pendingApprovalLists > 0 || dash?.pendingOverridesCount > 0 ? 'b5' : dash?.floorBreachCount > 0 ? 'b7' : 'b4'}
        onSelectStep={(step) => {
          const target = step?.route || step?.to;
          if (target) navigate(target);
        }}
      />

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Bảng giá đang hiệu lực</div>
          <div className="kpi-value">{dash ? `${dash.activeLists} / ${dash.totalLists}` : '—'}</div>
          <div className="kpi-sub">
            {dash ? `${dash.draftLists} Draft · ${dash.pendingApprovalLists} Chờ duyệt · ${dash.scheduledLists} Lên lịch` : ''}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Biên LN ròng TB (Active)</div>
          <div className="kpi-value" style={{ color: 'var(--primary)' }}>
            {dash ? fmtPct(dash.avgNetMarginPct) : '—'}
          </div>
          <div className="kpi-sub">
            {dash ? `${dash.healthyCount} Đạt chuẩn · ${dash.warningCount} Cảnh báo` : ''}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Vi phạm Giá sàn (Floor Breach)</div>
          <div className="kpi-value" style={{ color: dash?.floorBreachCount > 0 ? 'var(--danger)' : 'var(--ok)' }}>
            {dash ? dash.floorBreachCount : '—'}
          </div>
          <div className="kpi-sub">
            {dash ? `${dash.guardrailRulesCount} Quy tắc Guardrail đang bật` : ''}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Cảnh báo Đối thủ &amp; Deal Desk</div>
          <div className="kpi-value" style={{ color: dash?.openPriceWarAlerts > 0 ? 'var(--warn)' : 'var(--text)' }}>
            {dash ? `${dash.openPriceWarAlerts} / ${dash.pendingOverridesCount}` : '—'}
          </div>
          <div className="kpi-sub">
            {dash ? `${dash.circuitBreakerCount} Cầu chì chống phá giá đã bật` : ''}
          </div>
        </div>
      </div>

      {dash && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="toolbar" style={{ marginBottom: 8 }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: 14.5 }}>
                Thác Giá &amp; Kiểm soát Rò rỉ Biên (Price Waterfall &amp; Guardrail Bridge)
              </div>
              <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                Giá niêm yết (VAT) → Doanh thu trước VAT − (Phí Sàn + Thanh toán + Freeship + RTO) − Giá vốn Landed = Biên ròng thực (So sánh Giá sàn MarginGuard)
              </div>
            </div>
            <div className="toolbar-group">
              <span className="badge badge-ok">Đạt chuẩn: {dash.healthyCount}</span>
              <span className="badge badge-warn">Cảnh báo: {dash.warningCount}</span>
              <span className="badge badge-danger">Vi phạm sàn: {dash.floorBreachCount}</span>
              <Link to="/reports?tab=violations" className="btn btn-sm">Soi Rò rỉ Biên →</Link>
            </div>
          </div>
        </div>
      )}

      <div className="grid-2" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="toolbar">
            <div>
              <div style={{ fontWeight: 700, fontSize: 14.5 }}>Phân bổ Chính sách theo Hạng &amp; Kênh</div>
              <div style={{ fontSize: 12, color: 'var(--muted)' }}>Số dòng giá và biên lợi nhuận trung bình</div>
            </div>
            <Link to="/reports" className="btn btn-sm">Xem Báo cáo BI →</Link>
          </div>
          <svg width="100%" height={Math.max(160, (dash?.tierBreakdown?.length || 1) * 28)} viewBox={`0 0 540 ${Math.max(160, (dash?.tierBreakdown?.length || 1) * 28)}`}>
            {(dash?.tierBreakdown || []).map((t, idx) => {
              const y = idx * 28 + 6;
              const w = Math.max(12, Math.round((t.count / maxTierCount) * 240));
              return (
                <g key={t.tier}>
                  <text x="4" y={y + 14} fontSize="11.5" fill="#334155" fontWeight="600">{t.tier}</text>
                  <rect x="135" y={y + 3} width={w} height="16" rx="4" fill="#0f766e" />
                  <text x={142 + w} y={y + 14} fontSize="11" fill="#0f172a" fontWeight="600">
                    {t.count} SKU · Biên {t.avgNetMarginPct ?? '—'}%
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        <div className="card">
          <div className="toolbar">
            <div>
              <div style={{ fontWeight: 700, fontSize: 14.5 }}>Tra cứu Nhanh Giá hiệu lực &amp; MOQ</div>
              <div style={{ fontSize: 12, color: 'var(--muted)' }}>Tự động khớp bậc MOQ &amp; tách thuế VAT</div>
            </div>
            <Link to="/simulator" className="btn btn-sm btn-primary">Mở Mô phỏng Sâu →</Link>
          </div>

          <form onSubmit={quickLookup} className="form-grid" style={{ marginBottom: 12 }}>
            <div className="field">
              <label>Mã SKU</label>
              <input className="input" value={sku} onChange={(e) => setSku(e.target.value)} />
            </div>
            <div className="field">
              <label>Hạng / Kênh (Tier)</label>
              <select className="select" value={tier} onChange={(e) => setTier(e.target.value)}>
                <option value="Default">Default (Niêm yết)</option>
                <option value="Retail-TikTok">Retail-TikTok</option>
                <option value="Retail-Shopee">Retail-Shopee</option>
                <option value="Dealer">Dealer (Đại lý)</option>
                <option value="VIP">VIP</option>
                <option value="Showroom-VIP">Showroom-VIP</option>
                <option value="B2B-MOQ20">B2B-MOQ20</option>
                <option value="B2B-MOQ50">B2B-MOQ50</option>
                <option value="B2B-MOQ200">B2B-MOQ200</option>
              </select>
            </div>
            <div className="field">
              <label>Số lượng (MOQ Auto)</label>
              <input className="input" type="number" min="1" value={qty} onChange={(e) => setQty(Number(e.target.value) || 1)} />
            </div>
            <div className="field" style={{ justifyContent: 'flex-end' }}>
              <button type="submit" className="btn btn-primary">Tra cứu giá</button>
            </div>
          </form>

          {lookupResult && (
            <div className={lookupResult.found ? 'alert-banner alert-ok' : 'alert-banner alert-warn'}>
              {lookupResult.found ? (
                <div>
                  <strong>{lookupResult.item}</strong> ({lookupResult.skuName}) · Áp dụng hạng{' '}
                  <strong>{lookupResult.tier}</strong> trên bảng <strong>{lookupResult.priceList}</strong>
                  <div style={{ marginTop: 4 }}>
                    Đơn giá sau VAT: <strong>{fmtVnd(lookupResult.postTaxUnitPrice)}</strong> · Trước VAT:{' '}
                    {fmtVnd(lookupResult.preTaxUnitPrice)} (VAT {lookupResult.vatRatePct}%) · Thành tiền ({lookupResult.qty} sp):{' '}
                    <strong>{fmtVnd(lookupResult.lineTotalVnd)}</strong>
                  </div>
                </div>
              ) : (
                <div>Không tìm thấy đơn giá hiệu lực cho {lookupResult.item}.</div>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="toolbar">
            <div style={{ fontWeight: 700, fontSize: 14.5 }}>Bảng giá Gần đây</div>
            <Link to="/pricelists" className="btn btn-sm">Quản lý tất cả →</Link>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Mã bảng</th>
                  <th>Tên chính sách</th>
                  <th>Hiệu lực</th>
                  <th className="num">SKU</th>
                  <th>Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {(dash?.lists || []).map((l) => (
                  <tr key={l.code}>
                    <td className="mono"><strong>{l.code}</strong></td>
                    <td>{l.name}</td>
                    <td>{fmtDate(l.effectiveFrom)}</td>
                    <td className="num">{l.items}</td>
                    <td><span className={statusBadgeClass(l.status)}>{l.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <div className="toolbar">
            <div style={{ fontWeight: 700, fontSize: 14.5 }}>Cấu trúc Biểu phí Kênh bán 2026</div>
            <Link to="/masters/channel-fees" className="btn btn-sm">Cấu hình phí kênh →</Link>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Mã kênh</th>
                  <th>Loại</th>
                  <th className="num">Tổng phí %</th>
                  <th className="num">Phí cố định/RTO</th>
                  <th className="num">Tỷ lệ hoàn RTO</th>
                </tr>
              </thead>
              <tbody>
                {(dash?.channelSummary || []).map((c) => (
                  <tr key={c.channelCode}>
                    <td className="mono"><strong>{c.channelCode}</strong></td>
                    <td>{c.channelType}</td>
                    <td className="num">{fmtPct(c.totalFeePct)}</td>
                    <td className="num">{fmtVnd(c.fixedFeeVnd)}</td>
                    <td className="num">{fmtPct(c.rtoPct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
