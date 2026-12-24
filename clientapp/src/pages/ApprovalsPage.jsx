import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { apiFetch, exportTablePdf, exportTableXlsx, fmtDate, fmtPct, fmtVnd, numOr } from '../api';
import { ModalBackdrop } from '../components/BackdropOverlay';
import { useVinaPageExport } from '../vinacore-ui';
import { statusBadgeClass } from './OverviewPage';

export default function ApprovalsPage({ toast }) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTab] = useState(searchParams.get('tab') || 'queue');
  useEffect(() => {
    const t = searchParams.get('tab');
    if (t && ['queue', 'matrix'].includes(t)) setTab(t);
  }, [searchParams]);
  const [lists, setLists] = useState([]);
  const [overrides, setOverrides] = useState([]);
  const [matrix, setMatrix] = useState([]);
  const [skus, setSkus] = useState([]);
  const [ovPage, setOvPage] = useState(1);
  const [ovPageSize, setOvPageSize] = useState(15);
  const [ovTotal, setOvTotal] = useState(0);
  const [ovTotalPages, setOvTotalPages] = useState(1);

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

  const [showMatrixModal, setShowMatrixModal] = useState(false);
  const [mForm, setMForm] = useState({
    matrixCode: '',
    scopeChannel: 'ALL',
    minMarginPct: 8,
    maxMarginPct: 18,
    maxDiscountPct: 20,
    requiredLevel: 'L1_ChannelSalesManager',
    slaHours: 4,
    autoEscalateToLevel: 'L2_FinanceDirector',
    isActive: true
  });

  async function load(p = ovPage, ps = ovPageSize) {
    try {
      const [pl, ov, sk, mtx] = await Promise.all([
        apiFetch('/api/spa/pricelists'),
        apiFetch(`/api/v2/overrides?page=${p}&pageSize=${ps}`),
        apiFetch('/api/v2/masters/product-costs?page=1&pageSize=50'),
        apiFetch('/api/v2/approval-matrix')
      ]);
      setLists((pl.items || []).filter((x) => x.status === 'PendingApproval' || x.status === 'MarginSimulated'));
      setOverrides(ov.items || []);
      setOvPage(ov.page || p);
      setOvPageSize(ov.pageSize || ps);
      setOvTotal(ov.totalCount || 0);
      setOvTotalPages(ov.totalPages || 1);
      setSkus(sk.items || []);
      setMatrix(mtx || []);
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  useEffect(() => { load(1, 15); }, []);

  useVinaPageExport({
    title: tab === 'matrix' ? 'Ma trận Phân cấp Phê duyệt & SLA' : 'Phê duyệt Bảng giá & Deal Desk',
    onExportExcel: () => {
      if (tab === 'matrix') {
        return exportTableXlsx(
          'Ma trận Phê duyệt Deal Desk & Quy tắc SLA Leo thang',
          'MaTranPheDuyet',
          ['Mã Ma trận', 'Kênh', 'Biên Từ (%)', 'Biên Đến (%)', 'CK Tối đa (%)', 'Cấp duyệt bắt buộc', 'SLA (Giờ)', 'Leo thang tự động'],
          matrix.map((m) => [
            m.matrixCode, m.scopeChannel, fmtPct(m.minMarginPct), fmtPct(m.maxMarginPct),
            fmtPct(m.maxDiscountPct), m.requiredLevel, `${m.slaHours}h`, m.autoEscalateToLevel || ''
          ]),
          'ma-tran-phan-cap-phe-duyet-sla',
          `Tổng ${matrix.length} quy tắc phân cấp SLA`
        );
      }
      return exportTableXlsx(
        'Hàng đợi Phê duyệt Bảng giá & Deal Desk Ngoại lệ Giá',
        'DealDeskPheDuyet',
        ['Mã Deal', 'Khách hàng', 'Kênh / Hạng', 'SKU', 'SL', 'Giá chuẩn', 'Giá xin duyệt', 'Biên dự kiến', 'Hạn SLA', 'Trạng thái', 'Override Token'],
        overrides.map((o) => [
          o.overrideCode, o.customerName, `${o.channelCode} / ${o.customerTierCode}`, o.itemCode,
          String(o.qty), fmtVnd(o.standardPriceVnd), fmtVnd(o.requestedPriceVnd), fmtPct(o.projectedNetMarginPct),
          fmtDate(o.slaDeadlineAt), o.status, o.overrideToken || ''
        ]),
        'phe-duyet-deal-desk-va-bang-gia',
        `Bảng giá chờ duyệt: ${lists.length} · Hồ sơ Deal Desk: ${ovTotal}`
      );
    },
    onExportPdf: () => {
      if (tab === 'matrix') {
        return exportTablePdf(
          'MA TRẬN PHÂN CẤP PHÊ DUYỆT & SLA LEO THANG',
          `Tổng ${matrix.length} quy tắc định tuyến Deal Desk theo Biên lợi nhuận và Kênh bán`,
          ['Mã', 'Kênh', 'Biên Từ', 'Biên Đến', 'CK Max', 'Cấp duyệt', 'SLA', 'Leo thang'],
          matrix.map((m) => [
            m.matrixCode, m.scopeChannel, fmtPct(m.minMarginPct), fmtPct(m.maxMarginPct),
            fmtPct(m.maxDiscountPct), m.requiredLevel, `${m.slaHours}h`, m.autoEscalateToLevel || ''
          ]),
          true,
          'ma-tran-phan-cap-phe-duyet-sla'
        );
      }
      return exportTablePdf(
        'HÀNG ĐỢI PHÊ DUYỆT BẢNG GIÁ & DEAL DESK SLA',
        `Bảng giá chờ duyệt: ${lists.length} · Đề nghị Deal Desk: ${ovTotal}`,
        ['Mã Deal', 'Khách hàng', 'SKU × SL', 'Giá chuẩn', 'Giá xin duyệt', 'Biên', 'Hạn SLA', 'Trạng thái'],
        overrides.map((o) => [
          o.overrideCode, `${o.customerName} (${o.channelCode})`, `${o.itemCode} × ${o.qty}`,
          fmtVnd(o.standardPriceVnd), fmtVnd(o.requestedPriceVnd), fmtPct(o.projectedNetMarginPct),
          fmtDate(o.slaDeadlineAt), o.status
        ]),
        true,
        'phe-duyet-deal-desk-va-bang-gia'
      );
    }
  }, [tab, lists, overrides, ovTotal, matrix]);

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

  async function runSlaEscalation() {
    try {
      const r = await apiFetch('/api/v2/overrides/escalate-sla', { method: 'POST' });
      toast(`Đã kiểm tra ${r.checkedOverdue} hồ sơ quá hạn · Leo thang ${r.escalatedCount} hồ sơ.`, 'ok');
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
          qty: numOr(ovForm.qty, 1),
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

  async function saveMatrix(e) {
    e.preventDefault();
    try {
      await apiFetch('/api/v2/approval-matrix', {
        method: 'POST',
        body: JSON.stringify({
          ...mForm,
          minMarginPct: Number(mForm.minMarginPct),
          maxMarginPct: Number(mForm.maxMarginPct),
          maxDiscountPct: Number(mForm.maxDiscountPct),
          slaHours: numOr(mForm.slaHours, 4)
        })
      });
      toast(`Đã lưu Ma trận ${mForm.matrixCode}.`, 'ok');
      setShowMatrixModal(false);
      await load();
    } catch (e2) {
      toast(e2.message, 'error');
    }
  }

  async function deleteMatrix(code) {
    if (!window.confirm(`Xóa quy tắc Ma trận ${code}?`)) return;
    try {
      await apiFetch(`/api/v2/approval-matrix/${encodeURIComponent(code)}`, { method: 'DELETE' });
      toast(`Đã xóa ${code}.`, 'ok');
      await load();
    } catch (e2) {
      toast(e2.message, 'error');
    }
  }

  function isOverdue(ov) {
    return (ov.status === 'PendingL1' || ov.status === 'PendingL2') && ov.slaDeadlineAt && new Date(ov.slaDeadlineAt) < new Date();
  }

  return (
    <div data-no-row-detail="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="tabs-row">
        <button type="button" className={`tab-btn${tab === 'queue' ? ' active' : ''}`} onClick={() => { setTab('queue'); setSearchParams({ tab: 'queue' }); }}>
          Hàng đợi Phê duyệt &amp; Deal Desk ({ovTotal})
        </button>
        <button type="button" className={`tab-btn${tab === 'matrix' ? ' active' : ''}`} onClick={() => { setTab('matrix'); setSearchParams({ tab: 'matrix' }); }}>
          Ma trận Phân cấp &amp; SLA Leo thang ({matrix.length})
        </button>
      </div>

      {tab === 'queue' ? (
        <>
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
              <table className="data-table" data-no-row-detail="true">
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
                      <tr
                        key={l.code}
                        data-no-row-detail="true"
                        style={{ cursor: 'pointer' }}
                        onClick={() => navigate(`/approvals/${encodeURIComponent(l.code)}`)}
                      >
                        <td className="mono"><strong style={{ color: 'var(--primary)' }}>{l.code}</strong></td>
                        <td>{l.name}</td>
                        <td>{l.channelCode || 'Omni'}</td>
                        <td>{l.submittedBy || l.createdBy}</td>
                        <td className="num">{l.items}</td>
                        <td className="num">{fmtPct(l.avgNetMarginPct)}</td>
                        <td className="num">{l.floorBreaches > 0 ? <span className="badge badge-danger">{l.floorBreaches}</span> : <span className="badge badge-ok">0</span>}</td>
                        <td><span className={statusBadgeClass(l.status)}>{l.status}</span></td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <div className="toolbar-group" style={{ flexWrap: 'nowrap' }}>
                            <button type="button" className="btn btn-sm" onClick={() => navigate(`/approvals/${encodeURIComponent(l.code)}`)}>Chi tiết</button>
                            <button type="button" className="btn btn-sm btn-primary" onClick={() => handleListDecision(l.code, true)}>Duyệt</button>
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
                <div style={{ fontSize: 15, fontWeight: 700 }}>Deal Desk — Đề nghị Ngoại lệ Giá &amp; SLA ({ovTotal})</div>
                <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                  Cấp L1 (SLA 4h) · Tự động leo thang L2 CFO (SLA 8h) khi quá hạn · Cấp OverrideToken khóa giá 72h
                </div>
              </div>
              <div className="toolbar-group">
                <button type="button" className="btn btn-sm btn-warn" onClick={runSlaEscalation}>Quét Leo thang SLA</button>
                <button type="button" className="btn btn-sm btn-primary" onClick={() => setShowNewOverride(true)}>+ Gửi Deal Desk</button>
              </div>
            </div>

            <div className="table-wrap">
              <table className="data-table" data-no-row-detail="true">
                <thead>
                  <tr>
                    <th>Mã Deal</th>
                    <th>Khách hàng</th>
                    <th>SKU × SL</th>
                    <th className="num">Giá chuẩn</th>
                    <th className="num">Giá xin duyệt</th>
                    <th className="num">Biên dự kiến</th>
                    <th>Hạn SLA</th>
                    <th>Trạng thái / Token</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {overrides.map((o) => (
                    <tr
                      key={o.overrideCode}
                      data-no-row-detail="true"
                      style={{ cursor: 'pointer' }}
                      onClick={() => navigate(`/approvals/${encodeURIComponent(o.overrideCode)}`)}
                    >
                      <td className="mono"><strong style={{ color: 'var(--primary)' }}>{o.overrideCode}</strong><div style={{ fontSize: 11, color: 'var(--muted)' }}>{o.quoteRefNo}</div></td>
                      <td>{o.customerName}<div style={{ fontSize: 11, color: 'var(--muted)' }}>{o.channelCode} · {o.customerTierCode}</div></td>
                      <td className="mono">{o.itemCode} × {o.qty}</td>
                      <td className="num">{fmtVnd(o.standardPriceVnd)}</td>
                      <td className="num"><strong>{fmtVnd(o.requestedPriceVnd)}</strong></td>
                      <td className="num">{fmtPct(o.projectedNetMarginPct)}</td>
                      <td>
                        <div style={{ fontSize: 11.5 }}>{fmtDate(o.slaDeadlineAt)}</div>
                        {isOverdue(o) && <span className="badge badge-danger">Quá hạn SLA</span>}
                      </td>
                      <td>
                        <span className={`badge ${o.status === 'Approved' ? 'badge-ok' : o.status === 'Rejected' || o.status === 'Expired' ? 'badge-danger' : 'badge-warn'}`}>
                          {o.status}
                        </span>
                        {o.overrideToken && <div className="mono" style={{ fontSize: 11, marginTop: 2 }}>{o.overrideToken}</div>}
                      </td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <div className="toolbar-group" style={{ flexWrap: 'nowrap' }}>
                          <button type="button" className="btn btn-sm" onClick={() => navigate(`/approvals/${encodeURIComponent(o.overrideCode)}`)}>Chi tiết</button>
                          {(o.status === 'PendingL1' || o.status === 'PendingL2') ? (
                            <>
                              <button type="button" className="btn btn-sm btn-primary" onClick={() => handleOverrideDecision(o.overrideCode, true)}>Duyệt</button>
                              <button type="button" className="btn btn-sm btn-danger" onClick={() => handleOverrideDecision(o.overrideCode, false)}>Từ chối</button>
                            </>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="pagination-bar">
              <span>Trang {ovPage} / {ovTotalPages} · Tổng {ovTotal} đề nghị</span>
              <div className="toolbar-group">
                <select className="select" value={ovPageSize} onChange={(e) => load(1, Number(e.target.value))}>
                  <option value={15}>15 dòng/trang</option>
                  <option value={25}>25 dòng/trang</option>
                  <option value={50}>50 dòng/trang</option>
                </select>
                <button type="button" className="btn btn-sm" disabled={ovPage <= 1} onClick={() => load(ovPage - 1, ovPageSize)}>Trước</button>
                <button type="button" className="btn btn-sm" disabled={ovPage >= ovTotalPages} onClick={() => load(ovPage + 1, ovPageSize)}>Sau</button>
              </div>
            </div>
          </div>
        </>
      ) : (
        <div className="card">
          <div className="toolbar">
            <div>
              <div style={{ fontSize: 15, fontWeight: 700 }}>Ma trận Phê duyệt Deal Desk &amp; Quy tắc SLA Leo thang</div>
              <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                Phân quyền tự động theo khoảng Biên LN (%) &amp; Kênh bán, định nghĩa thời hạn SLA trước khi leo thang.
              </div>
            </div>
            <div className="toolbar-group">
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  setMForm({ matrixCode: '', scopeChannel: 'ALL', minMarginPct: 8, maxMarginPct: 18, maxDiscountPct: 20, requiredLevel: 'L1_ChannelSalesManager', slaHours: 4, autoEscalateToLevel: 'L2_FinanceDirector', isActive: true });
                  setShowMatrixModal(true);
                }}
              >
                + Thêm Ma trận
              </button>
            </div>
          </div>

          <div className="table-wrap">
            <table className="data-table" data-no-row-detail="true">
              <thead>
                <tr>
                  <th>Mã Ma trận</th>
                  <th>Kênh</th>
                  <th className="num">Biên Từ (%)</th>
                  <th className="num">Biên Đến (%)</th>
                  <th className="num">CK Tối đa (%)</th>
                  <th>Cấp duyệt bắt buộc</th>
                  <th className="num">SLA (Giờ)</th>
                  <th>Leo thang tự động</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {matrix.map((m) => (
                  <tr
                    key={m.matrixCode}
                    data-no-row-detail="true"
                    style={{ cursor: 'pointer' }}
                    onClick={() => navigate(`/approvals/${encodeURIComponent(m.matrixCode)}`)}
                  >
                    <td className="mono"><strong style={{ color: 'var(--primary)' }}>{m.matrixCode}</strong></td>
                    <td><span className="badge badge-teal">{m.scopeChannel}</span></td>
                    <td className="num">{fmtPct(m.minMarginPct)}</td>
                    <td className="num">{fmtPct(m.maxMarginPct)}</td>
                    <td className="num">{fmtPct(m.maxDiscountPct)}</td>
                    <td><span className="badge badge-info">{m.requiredLevel}</span></td>
                    <td className="num">{m.slaHours}h</td>
                    <td className="mono">{m.autoEscalateToLevel}</td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <div className="toolbar-group" style={{ flexWrap: 'nowrap' }}>
                        <button type="button" className="btn btn-sm" onClick={() => navigate(`/approvals/${encodeURIComponent(m.matrixCode)}`)}>Chi tiết</button>
                        <button type="button" className="btn btn-sm" onClick={() => { setMForm({ ...m }); setShowMatrixModal(true); }}>Sửa</button>
                        <button type="button" className="btn btn-sm btn-danger" onClick={() => deleteMatrix(m.matrixCode)}>Xóa</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showNewOverride && (
        <ModalBackdrop
          className="modal-backdrop"
          onClose={() => setShowNewOverride(false)}
          label="Tạo Đề nghị Ngoại lệ Giá (Deal Desk)"
        >
          <div className="modal-card">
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
                  {skus.length === 0 && <option value="">-- Đang tải SKU --</option>}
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
        </ModalBackdrop>
      )}

      {showMatrixModal && (
        <ModalBackdrop
          className="modal-backdrop"
          onClose={() => setShowMatrixModal(false)}
          label="Cấu hình Ma trận Phê duyệt & SLA"
        >
          <div className="modal-card">
            <div className="modal-header">
              <strong>Cấu hình Ma trận Phê duyệt &amp; SLA</strong>
              <button type="button" className="btn btn-sm" onClick={() => setShowMatrixModal(false)}>✕</button>
            </div>
            <form onSubmit={saveMatrix} className="form-grid">
              <div className="field">
                <label>Mã Ma trận *</label>
                <input className="input" required value={mForm.matrixCode} onChange={(e) => setMForm({ ...mForm, matrixCode: e.target.value })} />
              </div>
              <div className="field">
                <label>Kênh áp dụng</label>
                <input className="input" value={mForm.scopeChannel} onChange={(e) => setMForm({ ...mForm, scopeChannel: e.target.value })} />
              </div>
              <div className="field">
                <label>Biên LN từ (%)</label>
                <input className="input" type="number" step="0.5" value={mForm.minMarginPct} onChange={(e) => setMForm({ ...mForm, minMarginPct: e.target.value })} />
              </div>
              <div className="field">
                <label>Biên LN đến (%)</label>
                <input className="input" type="number" step="0.5" value={mForm.maxMarginPct} onChange={(e) => setMForm({ ...mForm, maxMarginPct: e.target.value })} />
              </div>
              <div className="field">
                <label>Cấp phê duyệt</label>
                <select className="select" value={mForm.requiredLevel} onChange={(e) => setMForm({ ...mForm, requiredLevel: e.target.value })}>
                  <option value="AutoApprove">AutoApprove</option>
                  <option value="L1_ChannelSalesManager">L1_ChannelSalesManager</option>
                  <option value="L2_FinanceDirector">L2_FinanceDirector</option>
                  <option value="CEO_Board">CEO_Board</option>
                </select>
              </div>
              <div className="field">
                <label>SLA (Giờ)</label>
                <input className="input" type="number" min="1" value={mForm.slaHours} onChange={(e) => setMForm({ ...mForm, slaHours: e.target.value })} />
              </div>
              <div className="field full" style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setShowMatrixModal(false)}>Hủy</button>
                <button type="submit" className="btn btn-primary">Lưu Ma trận</button>
              </div>
            </form>
          </div>
        </ModalBackdrop>
      )}
    </div>
  );
}
