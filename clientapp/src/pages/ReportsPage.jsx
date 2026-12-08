import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { apiFetch, downloadBinary, fmtDate, fmtPct, fmtVnd } from '../api';
import MasterTable from '../components/MasterTable';

export default function ReportsPage({ toast }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTab] = useState(searchParams.get('tab') || 'margin');
  useEffect(() => {
    const t = searchParams.get('tab');
    if (t && ['margin', 'violations', 'ppi', 'audit'].includes(t)) setTab(t);
  }, [searchParams]);
  const [bi, setBi] = useState(null);
  const [audit, setAudit] = useState({ items: [], page: 1, pageSize: 15, totalCount: 0, totalPages: 1 });
  const [auditSearch, setAuditSearch] = useState('');
  const [auditPage, setAuditPage] = useState(1);
  const [auditSize, setAuditSize] = useState(15);

  useEffect(() => {
    apiFetch('/api/v2/reports/bi').then(setBi).catch((e) => toast(e.message, 'error'));
  }, []);

  useEffect(() => {
    const qs = new URLSearchParams({ search: auditSearch, page: String(auditPage), pageSize: String(auditSize) });
    apiFetch(`/api/v2/reports/audit?${qs}`).then(setAudit).catch((e) => toast(e.message, 'error'));
  }, [auditSearch, auditPage, auditSize]);

  async function doExport(kind) {
    try {
      if (kind === 'xlsx') {
        await downloadBinary('/api/v1/export/pricing.xlsx', 'minipricing-bi-reports-2026.xlsx');
        toast('Đã xuất Báo cáo BI Excel (.xlsx).', 'ok');
      } else {
        await downloadBinary('/api/v1/export/pricing.pdf', 'minipricing-bi-reports-2026.pdf');
        toast('Đã xuất Báo cáo BI PDF (.pdf).', 'ok');
      }
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  const tierRows = bi?.marginByTier || [];
  const channelRows = bi?.marginByChannel || [];
  const hb = bi?.healthBuckets || { criticalLoss: 0, floorBreach: 0, warning: 0, healthy: 0 };
  const totalHealth = Math.max(1, hb.criticalLoss + hb.floorBreach + hb.warning + hb.healthy);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <div className="toolbar" style={{ marginBottom: 4 }}>
          <div className="tabs-row" style={{ marginBottom: 0, borderBottom: 'none' }}>
            <button type="button" className={`tab-btn${tab === 'margin' ? ' active' : ''}`} onClick={() => { setTab('margin'); setSearchParams({ tab: 'margin' }); }}>
              1. Phân bổ Biên theo Hạng &amp; Kênh
            </button>
            <button type="button" className={`tab-btn${tab === 'violations' ? ' active' : ''}`} onClick={() => { setTab('violations'); setSearchParams({ tab: 'violations' }); }}>
              2. Vi phạm Ngưỡng Giá sàn ({(bi?.violations || []).length})
            </button>
            <button type="button" className={`tab-btn${tab === 'ppi' ? ' active' : ''}`} onClick={() => { setTab('ppi'); setSearchParams({ tab: 'ppi' }); }}>
              3. Chỉ số Cạnh tranh PPI
            </button>
            <button type="button" className={`tab-btn${tab === 'audit' ? ' active' : ''}`} onClick={() => { setTab('audit'); setSearchParams({ tab: 'audit' }); }}>
              4. Nhật ký Kiểm toán Lịch sử Giá
            </button>
          </div>
          <div className="toolbar-group">
            <button type="button" className="btn btn-sm btn-excel" onClick={() => doExport('xlsx')}>Xuất Excel (.xlsx)</button>
            <button type="button" className="btn btn-sm btn-pdf" onClick={() => doExport('pdf')}>In / Tải PDF</button>
          </div>
        </div>
      </div>

      {tab === 'margin' && (
        <div className="grid-2">
          <div className="card">
            <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 10 }}>
              Biểu đồ SVG: Biên LN ròng Trung bình theo Hạng Khách hàng (%)
            </div>
            <svg width="100%" height={Math.max(180, tierRows.length * 30)} viewBox={`0 0 540 ${Math.max(180, tierRows.length * 30)}`}>
              {tierRows.map((t, idx) => {
                const y = idx * 30 + 6;
                const w = Math.max(8, Math.min(260, Math.round(Math.max(0, t.avgNetMarginPct) * 6)));
                const fill = t.avgNetMarginPct < 8 ? '#dc2626' : t.avgNetMarginPct < 14 ? '#d97706' : '#0f766e';
                return (
                  <g key={t.tier}>
                    <text x="4" y={y + 14} fontSize="11.5" fontWeight="600" fill="#334155">{t.tier}</text>
                    <rect x="135" y={y + 3} width={w} height="17" rx="4" fill={fill} />
                    <text x={142 + w} y={y + 15} fontSize="11.5" fontWeight="700" fill="#0f172a">
                      {t.avgNetMarginPct}% ({t.skuCount} SKU)
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          <div className="card">
            <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 10 }}>
              Biên Lợi nhuận &amp; Chi phí Sàn theo Kênh bán 2026
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Kênh</th>
                    <th>Loại</th>
                    <th className="num">SKU</th>
                    <th className="num">Phí kênh %</th>
                    <th className="num">RTO %</th>
                    <th className="num">Biên ròng TB</th>
                  </tr>
                </thead>
                <tbody>
                  {channelRows.map((c) => (
                    <tr key={c.channelCode}>
                      <td className="mono"><strong>{c.channelCode}</strong></td>
                      <td>{c.channelType}</td>
                      <td className="num">{c.skuCount}</td>
                      <td className="num">{fmtPct(c.totalFeePct)}</td>
                      <td className="num">{fmtPct(c.expectedRtoPct)}</td>
                      <td className="num"><strong>{fmtPct(c.avgNetMarginPct)}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'violations' && (
        <div className="grid-2">
          <div className="card">
            <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 10 }}>
              Sức khỏe Danh mục (Donut SVG: Đạt chuẩn vs Cảnh báo vs Vi phạm sàn)
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 24, flexWrap: 'wrap' }}>
              <svg width="180" height="180" viewBox="0 0 180 180">
                <circle cx="90" cy="90" r="64" fill="none" stroke="#e2e8f0" strokeWidth="22" />
                <circle
                  cx="90" cy="90" r="64" fill="none" stroke="#15803d" strokeWidth="22"
                  strokeDasharray={`${(hb.healthy / totalHealth) * 402} 402`}
                  transform="rotate(-90 90 90)"
                />
                <circle
                  cx="90" cy="90" r="64" fill="none" stroke="#d97706" strokeWidth="22"
                  strokeDasharray={`${(hb.warning / totalHealth) * 402} 402`}
                  strokeDashoffset={-((hb.healthy / totalHealth) * 402)}
                  transform="rotate(-90 90 90)"
                />
                <circle
                  cx="90" cy="90" r="64" fill="none" stroke="#dc2626" strokeWidth="22"
                  strokeDasharray={`${((hb.floorBreach + hb.criticalLoss) / totalHealth) * 402} 402`}
                  strokeDashoffset={-(((hb.healthy + hb.warning) / totalHealth) * 402)}
                  transform="rotate(-90 90 90)"
                />
                <text x="90" y="86" textAnchor="middle" fontSize="20" fontWeight="800" fill="#0f172a">{totalHealth}</text>
                <text x="90" y="104" textAnchor="middle" fontSize="11" fill="#64748b">Dòng giá</text>
              </svg>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div><span className="badge badge-ok">Đạt chuẩn (Healthy): {hb.healthy}</span></div>
                <div><span className="badge badge-warn">Cảnh báo (Warning): {hb.warning}</span></div>
                <div><span className="badge badge-danger">Vi phạm sàn (Floor Breach): {hb.floorBreach}</span></div>
                <div><span className="badge badge-danger">Lỗ ròng (Critical Loss): {hb.criticalLoss}</span></div>
              </div>
            </div>
          </div>

          <div className="card">
            <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 10 }}>
              Danh sách SKU Dưới Ngưỡng Mục tiêu / Vi phạm Giá sàn
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Bảng giá</th>
                    <th>SKU</th>
                    <th>Hạng</th>
                    <th className="num">Đơn giá</th>
                    <th className="num">Giá sàn</th>
                    <th className="num">Biên ròng</th>
                    <th>Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {(bi?.violations || []).length === 0 ? (
                    <tr><td colSpan={7} style={{ textAlign: 'center', padding: 18, color: 'var(--muted)' }}>100% dòng giá đạt chuẩn biên an toàn.</td></tr>
                  ) : (
                    (bi?.violations || []).map((v, i) => (
                      <tr key={`${v.priceListCode}-${v.itemCode}-${v.tier}-${i}`}>
                        <td className="mono">{v.priceListCode}</td>
                        <td className="mono"><strong>{v.itemCode}</strong></td>
                        <td>{v.tier}</td>
                        <td className="num">{fmtVnd(v.priceVnd)}</td>
                        <td className="num">{fmtVnd(v.floorPriceVnd)}</td>
                        <td className="num"><strong>{fmtPct(v.netMarginPct)}</strong></td>
                        <td><span className={`badge ${v.guardrailStatus === 'Warning' ? 'badge-warn' : 'badge-danger'}`}>{v.guardrailStatus}</span></td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'ppi' && (
        <div className="card">
          <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 10 }}>
            Chỉ số Định vị Giá Cạnh tranh (PPI) — 100 = Bằng giá Đối thủ
          </div>
          <svg width="100%" height={Math.max(180, (bi?.ppiRows?.length || 1) * 32)} viewBox={`0 0 720 ${Math.max(180, (bi?.ppiRows?.length || 1) * 32)}`} style={{ marginBottom: 12 }}>
            <line x1="360" y1="0" x2="360" y2={Math.max(180, (bi?.ppiRows?.length || 1) * 32)} stroke="#0f766e" strokeDasharray="4 4" />
            {(bi?.ppiRows || []).map((p, idx) => {
              const y = idx * 32 + 8;
              const barW = Math.min(240, Math.round((p.ppiIndex / 180) * 240));
              const fill = p.circuitBreakerTriggered ? '#dc2626' : p.ppiIndex > 105 ? '#d97706' : '#0f766e';
              return (
                <g key={`${p.itemCode}-${idx}`}>
                  <text x="6" y={y + 13} fontSize="11.5" fontWeight="600" fill="#334155">{p.itemCode}</text>
                  <rect x="175" y={y + 2} width={barW} height="16" rx="4" fill={fill} />
                  <text x={182 + barW} y={y + 14} fontSize="11" fontWeight="700" fill="#0f172a">
                    PPI {p.ppiIndex} ({p.competitorName} · {p.alertStatus})
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      )}

      {tab === 'audit' && (
        <MasterTable
          title="Sổ Nhật ký Kiểm toán Biến động Giá (Price Audit Ledger)"
          subtitle="Truy vết bất biến mọi thay đổi giá, phê duyệt, Deal Desk và kích hoạt cầu chì"
          search={auditSearch}
          onSearchChange={(v) => { setAuditSearch(v); setAuditPage(1); }}
          searchPlaceholder="Tìm SKU, bảng giá, hành động, người thực hiện..."
          page={audit.page || auditPage}
          pageSize={auditSize}
          totalCount={audit.totalCount}
          totalPages={audit.totalPages}
          onPageChange={setAuditPage}
          onPageSizeChange={(ps) => { setAuditSize(ps); setAuditPage(1); }}
          toast={toast}
          columns={[
            { key: 'createdAt', label: 'Thời gian', render: (r) => fmtDate(r.createdAt) },
            { key: 'action', label: 'Hành động', mono: true, render: (r) => <span className="badge badge-info">{r.action}</span> },
            { key: 'priceListCode', label: 'Bảng giá', mono: true },
            { key: 'itemCode', label: 'SKU', mono: true },
            { key: 'tier', label: 'Hạng' },
            { key: 'oldPriceVnd', label: 'Giá cũ', align: 'right', render: (r) => fmtVnd(r.oldPriceVnd) },
            { key: 'newPriceVnd', label: 'Giá mới', align: 'right', render: (r) => fmtVnd(r.newPriceVnd) },
            { key: 'deltaPct', label: 'Biến động', align: 'right', render: (r) => r.deltaPct !== null ? fmtPct(r.deltaPct) : '—' },
            { key: 'actorId', label: 'Người thực hiện' },
            { key: 'reason', label: 'Lý do / Chi tiết' }
          ]}
          rows={audit.items || []}
          rowKey={(r) => r.id}
        />
      )}
    </div>
  );
}
