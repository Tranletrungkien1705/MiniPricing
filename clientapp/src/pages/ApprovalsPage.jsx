import React, { useEffect, useState } from 'react';
import { apiFetch, fmtDate, fmtPct, fmtVnd } from '../api';
import { statusBadgeClass } from './OverviewPage';

export default function ApprovalsPage({ toast }) {
  const [lists, setLists] = useState([]);
  const [overrides, setOverrides] = useState([]);
  const [skus, setSkus] = useState([]);
  const [showNewOverride, setShowNewOverride] = useState(false);
  const [ovForm, setOvForm] = useState({
    customerName: '',
    customerTierCode: 'B2B-MOQ50',
    channelCode: 'B2B',
    itemCode: 'DEN-MAN-HINH-PRO',
    qty: 50,
    standardPriceVnd: 590000,
    requestedPriceVnd: 540000,
    reasonCode: 'COMPETITOR_MATCH',
    competitorQuoteNote: ''
  });

  async function load() {
    try {
      const [pl, ov, sk] = await Promise.all([
        apiFetch('/api/spa/pricelists'),
        apiFetch('/api/v2/overrides?page=1&pageSize=50'),
        apiFetch('/api/v2/masters/product-costs?page=1&pageSize=50')
      ]);
      setLists((pl.items || []).filter((x) => x.status === 'PendingApproval' || x.status === 'MarginSimulated'));
      setOverrides(ov.items || []);
      setSkus(sk.items || []);
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  useEffect(() => { load(); }, []);

  async function handleListDecision(code, approve) {
    try {
      if (approve) {
        await apiFetch(`/api/v2/pricelists/${encodeURIComponent(code)}/approve`, {
          method: 'POST',
          body: JSON.stringify({ activateNow: true })
        });
        toast(`Đã phê duyệt & kích hoạt ${code}.`, 'ok');
      } else {
        await apiFetch(`/api/v2/pricelists/${encodeURIComponent(code)}/reject`, {
          method: 'POST',
          body: JSON.stringify({ reason: 'Chưa đạt biên mục tiêu, yêu cầu chỉnh sửa lại' })
        });
        toast(`Đã trả về Draft: ${code}.`, 'ok');
      }
      await load();
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  async function handleOverrideDecision(code, approve) {
    try {
      const r = await apiFetch(`/api/v2/overrides/${encodeURIComponent(code)}/decide`, {
        method: 'POST',
        body: JSON.stringify({ approve, note: approve ? 'Phê duyệt Deal Desk' : 'Từ chối vì dưới ngưỡng sàn' })
      });
      toast(`${code} → ${r.status}${r.overrideToken ? ` (Token: ${r.overrideToken})` : ''}`, 'ok');
      await load();
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  async function createOverride(e) {
    e.preventDefault();
    try {
      await apiFetch('/api/v2/overrides', {
        method: 'POST',
        body: JSON.stringify({
          ...ovForm,
          qty: Number(ovForm.qty) || 1,
          standardPriceVnd: Number(ovForm.standardPriceVnd),
          requestedPriceVnd: Number(ovForm.requestedPriceVnd)
        })
      });
      toast('Đã gửi yêu cầu Deal Desk mới.', 'ok');
      setShowNewOverride(false);
      await load();
    } catch (e2) {
      toast(e2.message, 'error');
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <div className="toolbar">
          <div>
            <div style={{ fontSize: 15, fontWeight: 700 }}>Hàng đợi Phê duyệt Bảng giá ({lists.length})</div>
            <div style={{ fontSize: 12, color: 'var(--muted)' }}>
              Kiểm tra Maker ≠ Checker và chặn cứng nếu có SKU vi phạm Margin Floor Guardrail
            </div>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Mã bảng</th>
                <th>Tên chính sách</th>
                <th>Kênh</th>
                <th>Người trình</th>
                <th className="num">SKU</th>
                <th className="num">Biên TB</th>
                <th className="num">Vi phạm sàn</th>
                <th>Trạng thái</th>
                <th>Phê duyệt</th>
              </tr>
            </thead>
            <tbody>
              {lists.length === 0 ? (
                <tr><td colSpan={9} style={{ textAlign: 'center', padding: 20, color: 'var(--muted)' }}>Không có bảng giá nào đang chờ phê duyệt.</td></tr>
              ) : (
                lists.map((l) => (
                  <tr key={l.code}>
                    <td className="mono"><strong>{l.code}</strong></td>
                    <td>{l.name}</td>
                    <td>{l.channelCode || 'Omni'}</td>
                    <td>{l.submittedBy || l.createdBy}</td>
                    <td className="num">{l.items}</td>
                    <td className="num">{fmtPct(l.avgNetMarginPct)}</td>
                    <td className="num">{l.floorBreaches > 0 ? <span className="badge badge-danger">{l.floorBreaches}</span> : <span className="badge badge-ok">0</span>}</td>
                    <td><span className={statusBadgeClass(l.status)}>{l.status}</span></td>
                    <td>
                      <div className="toolbar-group">
                        <button type="button" className="btn btn-sm btn-primary" onClick={() => handleListDecision(l.code, true)}>Duyệt &amp; Kích hoạt</button>
                        <button type="button" className="btn btn-sm btn-danger" onClick={() => handleListDecision(l.code, false)}>Từ chối</button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="toolbar">
          <div>
            <div style={{ fontSize: 15, fontWeight: 700 }}>Deal Desk — Đề nghị Ngoại lệ Giá theo Báo giá ({overrides.length})</div>
            <div style={{ fontSize: 12, color: 'var(--muted)' }}>
              Cấp L1 (SLA 4h) cho đơn dưới mục tiêu · Cấp L2 CFO (SLA 8h) cho đơn chạm giá sàn · Cấp OverrideToken khóa giá 72h
            </div>
          </div>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setShowNewOverride(true)}>
            + Gửi Đề nghị Deal Desk
          </button>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Mã Deal</th>
                <th>Khách hàng</th>
                <th>SKU × SL</th>
                <th className="num">Giá chuẩn</th>
                <th className="num">Giá xin duyệt</th>
                <th className="num">Biên dự kiến</th>
                <th>Mức độ</th>
                <th>Trạng thái / Token</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {overrides.map((o) => (
                <tr key={o.overrideCode}>
                  <td className="mono"><strong>{o.overrideCode}</strong><div style={{ fontSize: 11, color: 'var(--muted)' }}>{o.quoteRefNo}</div></td>
                  <td>{o.customerName}<div style={{ fontSize: 11, color: 'var(--muted)' }}>{o.channelCode} · {o.customerTierCode}</div></td>
                  <td className="mono">{o.itemCode} × {o.qty}</td>
                  <td className="num">{fmtVnd(o.standardPriceVnd)}</td>
                  <td className="num"><strong>{fmtVnd(o.requestedPriceVnd)}</strong></td>
                  <td className="num">{fmtPct(o.projectedNetMarginPct)}</td>
                  <td>
                    <span className={`badge ${o.breachSeverity === 'BelowFloor' ? 'badge-danger' : 'badge-warn'}`}>
                      {o.breachSeverity}
                    </span>
                  </td>
                  <td>
                    <span className={`badge ${o.status === 'Approved' ? 'badge-ok' : o.status === 'Rejected' ? 'badge-danger' : 'badge-warn'}`}>
                      {o.status}
                    </span>
                    {o.overrideToken && <div className="mono" style={{ fontSize: 11, marginTop: 2 }}>{o.overrideToken}</div>}
                  </td>
                  <td>
                    {(o.status === 'PendingL1' || o.status === 'PendingL2') ? (
                      <div className="toolbar-group">
                        <button type="button" className="btn btn-sm btn-primary" onClick={() => handleOverrideDecision(o.overrideCode, true)}>Duyệt</button>
                        <button type="button" className="btn btn-sm btn-danger" onClick={() => handleOverrideDecision(o.overrideCode, false)}>Từ chối</button>
                      </div>
                    ) : (
                      <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>{fmtDate(o.decidedAt)}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {showNewOverride && (
        <div className="modal-backdrop" onClick={() => setShowNewOverride(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>Tạo Đề nghị Ngoại lệ Giá (Deal Desk)</strong>
              <button type="button" className="btn btn-sm" onClick={() => setShowNewOverride(false)}>✕</button>
            </div>
            <form onSubmit={createOverride} className="form-grid">
              <div className="field full">
                <label>Tên khách hàng / Doanh nghiệp *</label>
                <input className="input" required value={ovForm.customerName} onChange={(e) => setOvForm({ ...ovForm, customerName: e.target.value })} />
              </div>
              <div className="field">
                <label>SKU *</label>
                <select className="select" value={ovForm.itemCode} onChange={(e) => setOvForm({ ...ovForm, itemCode: e.target.value })}>
                  {skus.map((s) => <option key={s.itemCode} value={s.itemCode}>{s.itemCode} — {s.skuName}</option>)}
                </select>
              </div>
              <div className="field">
                <label>Số lượng</label>
                <input className="input" type="number" min="1" value={ovForm.qty} onChange={(e) => setOvForm({ ...ovForm, qty: e.target.value })} />
              </div>
              <div className="field">
                <label>Giá chuẩn hiện hành (VND)</label>
                <input className="input" type="number" min="1" value={ovForm.standardPriceVnd} onChange={(e) => setOvForm({ ...ovForm, standardPriceVnd: e.target.value })} />
              </div>
              <div className="field">
                <label>Giá xin phê duyệt (VND) *</label>
                <input className="input" type="number" min="1" required value={ovForm.requestedPriceVnd} onChange={(e) => setOvForm({ ...ovForm, requestedPriceVnd: e.target.value })} />
              </div>
              <div className="field full">
                <label>Ghi chú cạnh tranh / Lý do</label>
                <input className="input" value={ovForm.competitorQuoteNote} onChange={(e) => setOvForm({ ...ovForm, competitorQuoteNote: e.target.value })} />
              </div>
              <div className="field full" style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setShowNewOverride(false)}>Hủy</button>
                <button type="submit" className="btn btn-primary">Gửi Deal Desk</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
