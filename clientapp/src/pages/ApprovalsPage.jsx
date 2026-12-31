import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { apiFetch, exportTablePdf, exportTableXlsx, fmtDate, fmtPct, fmtVnd, numOr } from '../api';
import { ModalBackdrop } from '../components/BackdropOverlay';
import { useVinaPageExport, useVinaPageExportContext } from '../vinacore-ui';
import { statusBadgeClass } from './OverviewPage';


const PAGE_SIZES = [15, 25, 50];
const APPROVAL_KINDS = ['override', 'pricelist', 'matrix'];
const approvalPositive = value => Number.isSafeInteger(value) && value > 0 && value <= 2147483647;
const approvalIntegerParam = value => /^[1-9][0-9]*$/.test(value || '') && approvalPositive(Number(value)) ? Number(value) : null;
export const approvalCode = value => typeof value === 'string' && value.length > 0 && value.length <= 200 && value === value.trim() && !/[/\\\u0000-\u001f\u007f]/.test(value);
export const approvalCodeKey = value => approvalCode(value) ? value.toUpperCase() : null;

export function approvalPageInput(params) {
  const page = params.getAll('page'), size = params.getAll('pageSize');
  if (!page.length && !size.length) return { page: 1, pageSize: 15 };
  const p = page.length === 1 ? approvalIntegerParam(page[0]) : null;
  const ps = size.length === 1 ? approvalIntegerParam(size[0]) : null;
  return p && PAGE_SIZES.includes(ps) ? { page: p, pageSize: ps } : null;
}

// Native PagedResult echoes the clamped request, not an arbitrary page.
export function approvalPage(data, requestedPage, pageSize, allowClamp = false) {
  if (!approvalPositive(requestedPage) || !PAGE_SIZES.includes(pageSize) || !data || data.pageSize !== pageSize ||
      !Number.isSafeInteger(data.totalCount) || data.totalCount < 0 ||
      data.totalPages !== Math.max(1, Math.ceil(data.totalCount / pageSize)) ||
      data.page !== (allowClamp ? Math.min(requestedPage, data.totalPages) : requestedPage) || data.page > data.totalPages ||
      !Array.isArray(data.items) || data.items.length !== Math.min(pageSize, Math.max(0, data.totalCount - (data.page - 1) * pageSize)))
    throw Error('Trang đề nghị trả về không khớp. Đọc lại danh sách.');
  approvalUniqueRows(data.items, 'overrideCode');
  return data;
}

export function approvalUniqueRows(rows, field) {
  if (!Array.isArray(rows)) throw Error('Danh sách hồ sơ không hợp lệ.');
  const keys = rows.map(row => approvalCodeKey(row?.[field]));
  if (keys.some(key => !key) || new Set(keys).size !== keys.length) throw Error('Mã hồ sơ thiếu hoặc trùng. Đọc lại danh sách.');
  return rows;
}

export function approvalDetailHref(kind, code, page, pageSize) {
  if (!APPROVAL_KINDS.includes(kind) || !approvalCode(code)) throw Error('Không xác định được mã hồ sơ.');
  const q = new URLSearchParams({ kind });
  if (kind === 'override') {
    if (!approvalPositive(page) || !PAGE_SIZES.includes(pageSize)) throw Error('Không xác định được trang đề nghị.');
    q.set('page', String(page)); q.set('pageSize', String(pageSize));
  }
  return '/approvals/' + encodeURIComponent(code) + '?' + q.toString();
}

export function approvalDetailRequest(pathname, search) {
  const match = /^\/approvals\/([^/]+)\/?$/i.exec(pathname || '');
  let code;
  try { code = match ? decodeURIComponent(match[1]) : ''; } catch { return null; }
  if (!approvalCode(code)) return null;
  const params = new URLSearchParams(search), kinds = params.getAll('kind');
  if (!kinds.length) return params.has('page') || params.has('pageSize') ? null : { code, kind: '', page: 1, pageSize: 50 };
  if (kinds.length !== 1 || !APPROVAL_KINDS.includes(kinds[0])) return null;
  if (kinds[0] === 'override') {
    if (!params.has('page') || !params.has('pageSize')) return null;
    const p = approvalPageInput(params);
    return p ? { code, kind: 'override', ...p } : null;
  }
  return params.has('page') || params.has('pageSize') ? null : { code, kind: kinds[0], page: 1, pageSize: 50 };
}

export function approvalResolve(request, overrides, lists, matrix) {
  const needle = approvalCodeKey(request?.code);
  if (!needle || (request.kind && !APPROVAL_KINDS.includes(request.kind))) throw Error('Đường dẫn hồ sơ không xác định.');
  const matches = value => request.kind ? value === request.code : approvalCodeKey(value) === needle;
  const legacyNumeric = !request.kind && /^[1-9][0-9]*$/.test(request.code) && Number.isSafeInteger(Number(request.code));
  const candidates = [];
  if (!request.kind || request.kind === 'override')
    overrides.forEach(row => {
      if (matches(row.overrideCode) || (legacyNumeric && Number.isSafeInteger(row.id) && String(row.id) === request.code)) candidates.push({ kind: 'override', row });
    });
  if (!request.kind || request.kind === 'pricelist')
    lists.forEach(row => { if (matches(row.code)) candidates.push({ kind: 'pricelist', row }); });
  if (!request.kind || request.kind === 'matrix')
    matrix.forEach(row => { if (matches(row.matrixCode)) candidates.push({ kind: 'matrix', row }); });
  if (candidates.length !== 1) throw Error(candidates.length ? 'Mã khớp nhiều hồ sơ. Mở đúng loại từ hàng đợi.' : 'Không thấy đúng hồ sơ trong trang đã đọc. Quay lại hàng đợi để chọn lại.');
  return candidates[0];
}
export const APPROVAL_READ = { cache: 'no-store' };

export const APPROVAL_WORKSPACE_CSS = "\n.pricing-approval-workspace { min-width:0; display:grid; gap:14px; }\n.pricing-approval-workspace .card { min-width:0; }\n.pricing-approval-workspace .toolbar { gap:12px; flex-wrap:wrap; }\n.pricing-approval-workspace .toolbar-group { gap:8px; }\n.pricing-approval-workspace .toolbar-group button,.pricing-approval-workspace .pagination-bar button,.pricing-approval-workspace .pagination-bar select,.pricing-approval-workspace .tabs-row button,.pricing-approval-workspace .approval-status button { min-height:45px; min-width:45px; }\n.pricing-approval-workspace button:focus-visible,.pricing-approval-workspace select:focus-visible { outline:2px solid var(--primary); outline-offset:2px; }\n.pricing-approval-workspace .table-wrap { max-width:100%; overflow:auto; }\n.pricing-approval-workspace .approval-status { min-height:60px; display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px; padding:12px 16px; }\n.pricing-approval-workspace .approval-hint { font-size:12px; color:var(--muted); line-height:1.5; }\n.pricing-approval-workspace .approval-open { padding:0; color:var(--primary); font:inherit; font-weight:700; background:none; border:0; text-align:left; min-height:45px; }\n@media(max-width:820px){.pricing-approval-workspace .toolbar-group { flex-wrap:wrap; } .pricing-approval-workspace .pagination-bar { gap:8px; flex-wrap:wrap; }}\n@media(prefers-reduced-motion:reduce){.pricing-approval-workspace button,.pricing-approval-workspace select { transition:none!important; animation:none!important; }}\n";

export default function ApprovalsPage({ toast }) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTab] = useState(searchParams.get('tab') === 'matrix' ? 'matrix' : 'queue');
  useEffect(() => {
    const t = searchParams.get('tab');
    setTab(t === 'matrix' ? 'matrix' : 'queue');
  }, [searchParams]);
  const [lists, setLists] = useState([]);
  const [overrides, setOverrides] = useState([]);
  const [matrix, setMatrix] = useState([]);
  const [skus, setSkus] = useState([]);
  const [ovPage, setOvPage] = useState(1);
  const [ovPageSize, setOvPageSize] = useState(15);
  const [ovTotal, setOvTotal] = useState(0);
  const [ovTotalPages, setOvTotalPages] = useState(1);
  const [loading, setLoading] = useState(true), [loadError, setLoadError] = useState('');
  const mounted = useRef(false), epoch = useRef(0), readyOwner = useRef(null);
  const { setExportConfig } = useVinaPageExportContext();
  const live = () => mounted.current && /^\/approvals\/?$/i.test(window.location.pathname);
  const current = owner => live() && !!owner && readyOwner.current === owner && owner.epoch === epoch.current;
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; ++epoch.current; readyOwner.current = null; }; }, []);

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
    if (!live() || !approvalPositive(p) || !PAGE_SIZES.includes(ps)) return;
    const n = ++epoch.current;
    readyOwner.current = null; setExportConfig(null);
    setLoading(true); setLoadError(''); setOvPage(p); setOvPageSize(ps);
    setLists([]); setOverrides([]); setSkus([]); setMatrix([]);
    setShowNewOverride(false); setShowMatrixModal(false);
    const owns = () => live() && n === epoch.current;
    try {
      const [pl, ov, sk, mtx] = await Promise.all([
        apiFetch('/api/spa/pricelists', APPROVAL_READ),
        apiFetch('/api/v2/overrides?page=' + p + '&pageSize=' + ps, APPROVAL_READ),
        apiFetch('/api/v2/masters/product-costs?page=1&pageSize=50', APPROVAL_READ),
        apiFetch('/api/v2/approval-matrix', APPROVAL_READ)
      ]);
      if (!owns()) return;
      const rows = approvalPage(ov, p, ps, true);
      const ls = approvalUniqueRows(pl?.items, 'code'), rules = approvalUniqueRows(mtx, 'matrixCode');
      if (!Array.isArray(sk?.items)) throw Error('Danh mục SKU không trả về danh sách.');
      readyOwner.current = { epoch: n, page: rows.page, pageSize: rows.pageSize };
      setLists(ls.filter(x => x.status === 'PendingApproval' || x.status === 'MarginSimulated'));
      setOverrides(rows.items); setOvPage(rows.page); setOvPageSize(rows.pageSize);
      setOvTotal(rows.totalCount); setOvTotalPages(rows.totalPages);
      setSkus(sk.items); setMatrix(rules);
    } catch (e) {
      if (!owns()) return;
      setLoadError(e.message || 'Không đọc được hàng đợi.'); setOvTotal(0); setOvTotalPages(1);
    } finally { if (owns()) setLoading(false); }
  }
  useEffect(() => {
    const initial = approvalPageInput(searchParams);
    if (initial) load(initial.page, initial.pageSize);
    else { setLoadError('Trang yêu cầu không hợp lệ. Chọn Đọc lại để trở về trang đầu.'); setLoading(false); }
  }, []);
  const queueReady = !loading && !loadError && current(readyOwner.current);
  const exportOwner = readyOwner.current;
  const exportGuard = fn => (...args) => {
    if (!current(exportOwner)) throw Error('Hàng đợi đã đổi. Đọc lại trước khi xuất.');
    return fn(...args);
  };
  const open = (kind, code) => {
    const owner = exportOwner;
    if (current(owner)) navigate(approvalDetailHref(kind, code, owner.page, owner.pageSize));
  };

  useVinaPageExport(queueReady ? {
    title: tab === 'matrix' ? 'Ma trận Phân cấp Phê duyệt & SLA' : 'Phê duyệt Bảng giá & Deal Desk',
    onExportExcel: exportGuard(() => {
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
    }),
    onExportPdf: exportGuard(() => {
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
    })
  } : null, [tab, lists, overrides, ovTotal, matrix, queueReady]);

  async function handleListDecision(code, approve) {
    const owner = exportOwner; if (!current(owner)) return;
    try {
      if (approve) {
        await apiFetch(`/api/v2/pricelists/${encodeURIComponent(code)}/approve`, {
          method: 'POST',
          body: JSON.stringify({ activateNow: true })
        });
        if (!current(owner)) return;
        toast(`Đã phê duyệt & kích hoạt ${code}.`, 'ok');
      } else {
        await apiFetch(`/api/v2/pricelists/${encodeURIComponent(code)}/reject`, {
          method: 'POST',
          body: JSON.stringify({ reason: 'Chưa đạt biên mục tiêu, yêu cầu chỉnh sửa lại' })
        });
        if (!current(owner)) return;
        toast(`Đã trả về Draft: ${code}.`, 'ok');
      }
      await load();
    } catch (e) {
      if (current(owner)) toast(e.message, 'error');
    }
  }

  async function handleOverrideDecision(code, approve) {
    const owner = exportOwner; if (!current(owner)) return;
    try {
      const r = await apiFetch(`/api/v2/overrides/${encodeURIComponent(code)}/decide`, {
        method: 'POST',
        body: JSON.stringify({ approve, note: approve ? 'Phê duyệt Deal Desk' : 'Từ chối vì dưới ngưỡng sàn' })
      });
      if (!current(owner)) return;
      toast(`${code} → ${r.status}${r.overrideToken ? ` (Token: ${r.overrideToken})` : ''}`, 'ok');
      await load();
    } catch (e) {
      if (current(owner)) toast(e.message, 'error');
    }
  }

  async function runSlaEscalation() {
    const owner = exportOwner; if (!current(owner)) return;
    try {
      const r = await apiFetch('/api/v2/overrides/escalate-sla', { method: 'POST' });
      if (!current(owner)) return;
      toast(`Đã kiểm tra ${r.checkedOverdue} hồ sơ quá hạn · Leo thang ${r.escalatedCount} hồ sơ.`, 'ok');
      await load();
    } catch (e) {
      if (current(owner)) toast(e.message, 'error');
    }
  }

  async function createOverride(e) {
    e.preventDefault();
    const owner = exportOwner; if (!current(owner)) return;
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
      if (!current(owner)) return;
      toast('Đã gửi yêu cầu Deal Desk mới.', 'ok');
      setShowNewOverride(false);
      await load();
    } catch (e2) {
      if (current(owner)) toast(e2.message, 'error');
    }
  }

  async function saveMatrix(e) {
    e.preventDefault();
    const owner = exportOwner; if (!current(owner)) return;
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
      if (!current(owner)) return;
      toast(`Đã lưu Ma trận ${mForm.matrixCode}.`, 'ok');
      setShowMatrixModal(false);
      await load();
    } catch (e2) {
      if (current(owner)) toast(e2.message, 'error');
    }
  }

  async function deleteMatrix(code) {
    const owner = exportOwner; if (!current(owner)) return;
    if (!window.confirm(`Xóa quy tắc Ma trận ${code}?`)) return;
    try {
      await apiFetch(`/api/v2/approval-matrix/${encodeURIComponent(code)}`, { method: 'DELETE' });
      if (!current(owner)) return;
      toast(`Đã xóa ${code}.`, 'ok');
      await load();
    } catch (e2) {
      if (current(owner)) toast(e2.message, 'error');
    }
  }

  function isOverdue(ov) {
    return (ov.status === 'PendingL1' || ov.status === 'PendingL2') && ov.slaDeadlineAt && new Date(ov.slaDeadlineAt) < new Date();
  }

  return (
    <div className="pricing-approval-workspace" data-no-row-detail="true">
      <style>{APPROVAL_WORKSPACE_CSS}</style>
      <div className="tabs-row">
        <button type="button" className={`tab-btn${tab === 'queue' ? ' active' : ''}`} onClick={() => { setTab('queue'); setSearchParams({ tab: 'queue' }); }}>
          Hàng đợi Phê duyệt &amp; Deal Desk ({queueReady ? ovTotal : '…'})
        </button>
        <button type="button" className={`tab-btn${tab === 'matrix' ? ' active' : ''}`} onClick={() => { setTab('matrix'); setSearchParams({ tab: 'matrix' }); }}>
          Ma trận Phân cấp &amp; SLA Leo thang ({queueReady ? matrix.length : '…'})
        </button>
      </div>

      {!queueReady && <div className="card approval-status" role={loadError ? 'alert' : 'status'}><div><strong>{loadError || 'Đang đọc hồ sơ…'}</strong><div className="approval-hint">Chỉ thao tác trên hồ sơ đúng trang đã đọc.</div></div>{loadError && <button type="button" className="btn" onClick={() => load(ovPage, ovPageSize)}>Đọc lại</button>}</div>}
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
                    <tr><td colSpan={9} style={{ textAlign: 'center', padding: 20, color: 'var(--muted)' }}>{queueReady ? 'Không có bảng giá nào đang chờ phê duyệt.' : 'Chưa xác minh danh sách.'}</td></tr>
                  ) : (
                    lists.map((l) => (
                      <tr
                        key={l.code}
                        data-no-row-detail="true"
                        style={{ cursor: 'pointer' }}
                        onClick={() => open('pricelist', l.code)}
                      >
                        <td className="mono"><button type="button" className="approval-open" onClick={e => { e.stopPropagation(); open('pricelist', l.code); }}>{l.code}</button></td>
                        <td>{l.name}</td>
                        <td>{l.channelCode || 'Omni'}</td>
                        <td>{l.submittedBy || l.createdBy}</td>
                        <td className="num">{l.items}</td>
                        <td className="num">{fmtPct(l.avgNetMarginPct)}</td>
                        <td className="num">{l.floorBreaches > 0 ? <span className="badge badge-danger">{l.floorBreaches}</span> : <span className="badge badge-ok">0</span>}</td>
                        <td><span className={statusBadgeClass(l.status)}>{l.status}</span></td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <div className="toolbar-group" style={{ flexWrap: 'nowrap' }}>
                            <button type="button" className="btn btn-sm" onClick={() => open('pricelist', l.code)}>Chi tiết</button>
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
                <div style={{ fontSize: 15, fontWeight: 700 }}>Deal Desk — Đề nghị Ngoại lệ Giá &amp; SLA ({queueReady ? ovTotal : '…'})</div>
                <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                  Cấp L1 (SLA 4h) · Tự động leo thang L2 CFO (SLA 8h) khi quá hạn · Cấp OverrideToken khóa giá 72h
                </div>
              </div>
              <div className="toolbar-group">
                <button type="button" className="btn btn-sm btn-warn" disabled={!queueReady} onClick={runSlaEscalation}>Quét Leo thang SLA</button>
                <button type="button" className="btn btn-sm btn-primary" disabled={!queueReady} onClick={() => setShowNewOverride(true)}>+ Gửi Deal Desk</button>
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
                  {queueReady && overrides.length === 0 && <tr><td colSpan={9} style={{padding:20,textAlign:'center'}}>Không có đề nghị trong trang này.</td></tr>}
                  {overrides.map((o) => (
                    <tr
                      key={o.overrideCode}
                      data-no-row-detail="true"
                      style={{ cursor: 'pointer' }}
                      onClick={() => open('override', o.overrideCode)}
                    >
                      <td className="mono"><button type="button" className="approval-open" onClick={e => { e.stopPropagation(); open('override', o.overrideCode); }}>{o.overrideCode}</button><div style={{ fontSize: 11, color: 'var(--muted)' }}>{o.quoteRefNo}</div></td>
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
                          <button type="button" className="btn btn-sm" onClick={() => open('override', o.overrideCode)}>Chi tiết</button>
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
              <span>Trang {ovPage} / {queueReady ? ovTotalPages : '…'} · Tổng {queueReady ? ovTotal : '…'} đề nghị</span>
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
                disabled={!queueReady}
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
                    onClick={() => open('matrix', m.matrixCode)}
                  >
                    <td className="mono"><button type="button" className="approval-open" onClick={e => { e.stopPropagation(); open('matrix', m.matrixCode); }}>{m.matrixCode}</button></td>
                    <td><span className="badge badge-teal">{m.scopeChannel}</span></td>
                    <td className="num">{fmtPct(m.minMarginPct)}</td>
                    <td className="num">{fmtPct(m.maxMarginPct)}</td>
                    <td className="num">{fmtPct(m.maxDiscountPct)}</td>
                    <td><span className="badge badge-info">{m.requiredLevel}</span></td>
                    <td className="num">{m.slaHours}h</td>
                    <td className="mono">{m.autoEscalateToLevel}</td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <div className="toolbar-group" style={{ flexWrap: 'nowrap' }}>
                        <button type="button" className="btn btn-sm" onClick={() => open('matrix', m.matrixCode)}>Chi tiết</button>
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
