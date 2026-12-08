import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch, fmtDate, fmtPct, fmtVnd } from '../api';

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

export default function OverviewPage({ session, toast }) {
  const [dash, setDash] = useState(null);
  const [sku, setSku] = useState('DEN-MAN-HINH-PRO');
  const [tier, setTier] = useState('Retail-TikTok');
  const [qty, setQty] = useState(1);
  const [lookupResult, setLookupResult] = useState(null);

  useEffect(() => {
    if (!session?.authenticated) return;
    apiFetch('/api/spa/dashboard').then(setDash).catch((e) => toast(e.message, 'error'));
  }, [session?.authenticated]);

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
