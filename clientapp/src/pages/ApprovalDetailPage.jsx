import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { apiFetch, exportTablePdf, exportTableXlsx, fmtDate, fmtPct, fmtVnd, numOr } from '../api';
import { useVinaPageExport, useVinaPageExportContext } from '../vinacore-ui';
import { approvalCodeKey, approvalDetailHref, approvalDetailRequest, approvalPage, approvalResolve, approvalUniqueRows, APPROVAL_READ, APPROVAL_WORKSPACE_CSS } from './ApprovalsPage';
import { statusBadgeClass } from './OverviewPage';

const OVERRIDE_STEPS = ['PendingL1', 'PendingL2', 'Approved', 'Rejected', 'Expired'];
const PRICELIST_STEPS = ['Draft', 'MarginSimulated', 'PendingApproval', 'Active', 'Rejected'];

function fmtDateTime(d) {
  if (!d) return '—';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return String(d);
  return dt.toLocaleString('vi-VN');
}

function guardrailBadge(status) {
  if (status === 'Pass' || status === 'PASS' || status === 'AboveTarget') {
    return <span className="badge badge-ok">{status}</span>;
  }
  if (status === 'Warning' || status === 'WARNING' || status === 'BelowTarget') {
    return <span className="badge badge-warn">{status}</span>;
  }
  if (status === 'FloorBreach' || status === 'CriticalLoss' || status === 'BLOCK' || status === 'BelowFloor') {
    return <span className="badge badge-danger">{status}</span>;
  }
  return <span className="badge badge-muted">{status || 'Unknown'}</span>;
}

export default function ApprovalDetailPage({ toast, session }) {
  const loc = useLocation(), navigate = useNavigate();
  const key = loc.pathname + loc.search + loc.hash;
  const request = useMemo(() => approvalDetailRequest(loc.pathname, loc.search), [loc.pathname, loc.search]);
  const { setExportConfig } = useVinaPageExportContext();
  useLayoutEffect(() => { setExportConfig(null); }, [key, setExportConfig]);
  return <section className="pricing-approval-workspace" data-no-row-detail="true">
    <style>{APPROVAL_WORKSPACE_CSS}</style>
    {request ? <ApprovalDetailWorkspace key={key} routeKey={key} request={request} toast={toast} session={session} /> :
      <div className="card approval-status" role="alert"><strong>Đường dẫn hồ sơ không xác định.</strong>
        <button type="button" className="btn" onClick={() => navigate('/approvals')}>Quay lại hàng đợi</button></div>}
  </section>;
}

function ApprovalDetailWorkspace({ toast, session, request, routeKey }) {
  const decodedId = request.code;
  const navigate = useNavigate();
  const mounted = useRef(false), epoch = useRef(0), readyOwner = useRef(null);
  const { setExportConfig } = useVinaPageExportContext();
  const live = useCallback(() => mounted.current && window.location.pathname + window.location.search + window.location.hash === routeKey, [routeKey]);
  const current = owner => live() && !!owner && readyOwner.current === owner && owner.epoch === epoch.current;
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; ++epoch.current; readyOwner.current = null; }; }, []);
  const backToQueue = () => navigate(request.kind === 'override'
    ? '/approvals?tab=queue&page=' + request.page + '&pageSize=' + request.pageSize
    : request.kind === 'matrix' ? '/approvals?tab=matrix' : '/approvals');

  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [kind, setKind] = useState(''); // 'override' | 'pricelist' | 'matrix'

  // Loaded domain entities
  const [overrideReq, setOverrideReq] = useState(null);
  const [priceListMeta, setPriceListMeta] = useState(null);
  const [priceListDetail, setPriceListDetail] = useState(null);
  const [diffRows, setDiffRows] = useState([]);
  const [baselineCode, setBaselineCode] = useState('');
  const [matrixRule, setMatrixRule] = useState(null);
  const [allMatrix, setAllMatrix] = useState([]);
  const [allOverrides, setAllOverrides] = useState([]);
  const [guardrails, setGuardrails] = useState([]);
  const [skuMap, setSkuMap] = useState({});
  const [auditLogs, setAuditLogs] = useState([]);

  // Live Waterfall simulation for Deal Desk override
  const [simRes, setSimRes] = useState(null);
  const [simBusy, setSimBusy] = useState(false);

  // Maker-Checker workflow state
  const [decisionNote, setDecisionNote] = useState('');
  const [activateNow, setActivateNow] = useState(true);
  const [actionBusy, setActionBusy] = useState(false);
  const [guardrailBlockError, setGuardrailBlockError] = useState('');

  // Filters for PriceList Old vs New matrix
  const [matrixSearch, setMatrixSearch] = useState('');
  const [guardFilter, setGuardFilter] = useState('');

  // Editable Matrix Rule form (when viewing a matrix rule)
  const [matrixForm, setMatrixForm] = useState(null);

  const loadWorkspace = useCallback(async () => {
    if (!live()) return;
    const n = ++epoch.current;
    const owns = () => live() && n === epoch.current;
    readyOwner.current = null; setExportConfig(null);
    setLoading(true); setErr(''); setGuardrailBlockError('');
    setKind(''); setOverrideReq(null); setPriceListMeta(null); setPriceListDetail(null); setMatrixRule(null);
    setMatrixForm(null); setAllMatrix([]); setAllOverrides([]); setGuardrails([]); setSkuMap({}); setAuditLogs([]);
    setDiffRows([]); setBaselineCode(''); setSimRes(null); setSimBusy(false); setDecisionNote('');
    try {
      const [plRes, ovRes, mtxRes, grRes, skuRes] = await Promise.all([
        apiFetch('/api/spa/pricelists', APPROVAL_READ),
        apiFetch('/api/v2/overrides?page=' + request.page + '&pageSize=' + request.pageSize, APPROVAL_READ),
        apiFetch('/api/v2/approval-matrix', APPROVAL_READ),
        apiFetch('/api/v2/masters/guardrails?page=1&pageSize=50', APPROVAL_READ).catch(() => ({ items: [] })),
        apiFetch('/api/v2/masters/product-costs?page=1&pageSize=100', APPROVAL_READ).catch(() => ({ items: [] }))
      ]);
      if (!owns()) return;
      const lists = approvalUniqueRows(plRes?.items, 'code'), matrix = approvalUniqueRows(mtxRes, 'matrixCode');
      const first = approvalPage(ovRes, request.page, request.pageSize);
      let candidates = first.items;
      // shortcut: legacy bookmarks only, read at most ten actual pages to prove no cross-kind ambiguity; typed links never scan.
      if (!request.kind && first.totalPages > 1) {
        if (first.totalPages > 10) throw Error('Kho hồ sơ quá lớn để xác định đường dẫn cũ. Hãy mở từ đúng trang hàng đợi.');
        for (let p = 2; p <= first.totalPages; p++) {
          if (!owns()) return;
          const next = approvalPage(await apiFetch('/api/v2/overrides?page=' + p + '&pageSize=' + request.pageSize, APPROVAL_READ), p, request.pageSize);
          if (!owns()) return;
          if (next.totalCount !== first.totalCount || next.totalPages !== first.totalPages) throw Error('Hàng đợi thay đổi trong khi tra cứu. Hãy chọn lại.');
          candidates = candidates.concat(next.items);
        }
        approvalUniqueRows(candidates, 'overrideCode');
      }
      const selected = approvalResolve(request, candidates, lists, matrix);
      const record = selected.row, selectedCode = selected.kind === 'override' ? record.overrideCode : selected.kind === 'pricelist' ? record.code : record.matrixCode;
      let detail = null, base = '', diff = [], sim = null;
      if (selected.kind === 'pricelist') {
        detail = await apiFetch('/api/spa/pricelists/' + encodeURIComponent(selectedCode) + '/items', APPROVAL_READ);
        if (!owns()) return;
        if (detail?.list !== selectedCode || !Array.isArray(detail.items)) throw Error('Chi tiết bảng giá không khớp mã đang chọn.');
        const b = lists.find(x => x.code !== selectedCode && x.status === 'Active') || lists.find(x => x.code !== selectedCode);
        if (b) {
          try {
            const r = await apiFetch('/api/v2/pricelists/diff?baseCode=' + encodeURIComponent(b.code) + '&targetCode=' + encodeURIComponent(selectedCode), APPROVAL_READ);
            if (!owns()) return;
            if (r?.baseCode === b.code && r.targetCode === selectedCode && Array.isArray(r.items)) { base = b.code; diff = r.items; }
          } catch { if (!owns()) return; }
        }
      }
      if (selected.kind === 'override' && record.itemCode && record.channelCode && record.customerTierCode &&
          Number.isSafeInteger(record.qty) && record.qty > 0 && Number.isFinite(record.requestedPriceVnd) && record.requestedPriceVnd > 0) {
        const body = { itemCode: record.itemCode, channelCode: record.channelCode, customerTierCode: record.customerTierCode,
          qty: record.qty, promoPct: 0, promoFixedVnd: 0, customUnitPriceVnd: record.requestedPriceVnd };
        setSimBusy(true);
        try {
          const r = await apiFetch('/api/v2/simulator/calculate', { method: 'POST', cache: 'no-store', _vcRefreshRetried: true, redirect: 'error', body: JSON.stringify(body) });
          if (!owns()) return;
          if (r?.itemCode === body.itemCode && r.channelCode === body.channelCode && r.customerTierCode === body.customerTierCode && r.qty === body.qty) sim = r;
        } catch { if (!owns()) return; }
      }
      if (!owns()) return;
      const auRes = await apiFetch('/api/v2/reports/audit?search=' + encodeURIComponent(selectedCode) + '&page=1&pageSize=50', APPROVAL_READ).catch(() => ({ items: [] }));
      if (!owns()) return;
      const skuLookup = {};
      (skuRes?.items || []).forEach(s => { if (s?.itemCode) skuLookup[s.itemCode.toUpperCase()] = s; });
      const key = approvalCodeKey(selectedCode);
      const audit = (auRes?.items || []).filter(row => selected.kind === 'pricelist'
        ? approvalCodeKey(row.priceListCode) === key || (row.entityName === 'PriceList' && approvalCodeKey(row.entityId) === key)
        : row.entityName === (selected.kind === 'override' ? 'PriceOverrideRequest' : 'ApprovalMatrixRule') && approvalCodeKey(row.entityId) === key);
      setAllMatrix(matrix); setAllOverrides(first.items); setGuardrails(grRes?.items || []); setSkuMap(skuLookup); setAuditLogs(audit);
      setKind(selected.kind);
      if (selected.kind === 'override') { setOverrideReq(record); setDecisionNote(record.decisionNote || ''); setSimRes(sim); }
      else if (selected.kind === 'pricelist') { setPriceListMeta(record); setPriceListDetail(detail); setBaselineCode(base); setDiffRows(diff); }
      else { setMatrixRule(record); setMatrixForm({ ...record }); }
      readyOwner.current = { epoch: n, code: selectedCode, kind: selected.kind, page: first.page, pageSize: first.pageSize };
    } catch (e) {
      if (owns()) { setKind(''); setErr(e.message || 'Không đọc được đúng hồ sơ.'); }
    } finally { if (owns()) { setLoading(false); setSimBusy(false); } }
  }, [request, live, setExportConfig]);

  useEffect(() => { loadWorkspace(); }, [loadWorkspace]);
  const detailReady = !loading && !err && current(readyOwner.current);
  const exportOwner = readyOwner.current;
  const exportGuard = fn => (...args) => {
    if (!current(exportOwner)) throw Error('Hồ sơ đã đổi. Đọc lại trước khi xuất.');
    return fn(...args);
  };

  const currentActor = session?.email || session?.name || 'current-user';

  // PriceList combined Old vs New matrix rows
  const combinedPriceRows = useMemo(() => {
    if (kind !== 'pricelist' || !priceListDetail) return [];
    const items = priceListDetail.items || [];
    const diffLookup = {};
    diffRows.forEach((d) => {
      diffLookup[`${(d.itemCode || '').toUpperCase()}__${d.tier || ''}`] = d;
    });

    const q = matrixSearch.trim().toLowerCase();
    return items
      .map((it) => {
        const key = `${(it.itemCode || '').toUpperCase()}__${it.tier || ''}`;
        const d = diffLookup[key];
        const basePrice = d?.basePriceVnd ?? null;
        const deltaVnd = d?.deltaVnd ?? (basePrice != null ? Number(it.price) - Number(basePrice) : null);
        const deltaPct = d?.deltaPct ?? (basePrice && basePrice > 0 ? ((Number(it.price) - Number(basePrice)) / Number(basePrice)) * 100 : null);
        const changeType = d?.changeType || 'UNKNOWN';
        return {
          ...it,
          basePriceVnd: basePrice,
          deltaVnd,
          deltaPct,
          changeType
        };
      })
      .filter((row) => {
        if (guardFilter && row.guardrailStatus !== guardFilter) return false;
        if (!q) return true;
        return (
          (row.itemCode || '').toLowerCase().includes(q) ||
          (row.skuName || '').toLowerCase().includes(q) ||
          (row.tier || '').toLowerCase().includes(q) ||
          (row.changeType || '').toLowerCase().includes(q)
        );
      });
  }, [kind, priceListDetail, diffRows, matrixSearch, guardFilter]);

  const plStats = useMemo(() => {
    const items = priceListDetail?.items || [];
    const total = items.length;
    const avgMargin = total > 0
      ? items.reduce((sum, x) => sum + Number(x.netMarginPct || 0), 0) / total
      : 0;
    const breaches = items.filter((x) => x.guardrailStatus === 'FloorBreach' || x.guardrailStatus === 'CriticalLoss').length;
    const warnings = items.filter((x) => x.guardrailStatus === 'Warning').length;
    const passCount = items.filter((x) => x.guardrailStatus === 'Pass').length;
    const extremeChanges = diffRows.filter((x) => x.changeType === 'EXTREME_VARIANCE').length;
    return { total, avgMargin, breaches, warnings, passCount, extremeChanges };
  }, [priceListDetail, diffRows]);

  const matchingGuardrails = useMemo(() => {
    if (kind === 'override' && overrideReq) {
      return guardrails.filter((g) => {
        const chMatch = !g.channelCode || g.channelCode === 'ALL' || g.channelCode === overrideReq.channelCode;
        const scopeMatch = g.scopeType === 'Global'
          || (g.scopeType === 'SKU' && g.scopeValue === overrideReq.itemCode)
          || (g.scopeType === 'Channel' && g.scopeValue === overrideReq.channelCode);
        return chMatch && scopeMatch;
      });
    }
    if (kind === 'pricelist' && priceListDetail) {
      return guardrails.filter((g) =>
        !g.channelCode || g.channelCode === 'ALL' || !priceListDetail.channelCode || g.channelCode === priceListDetail.channelCode
      );
    }
    return guardrails;
  }, [kind, overrideReq, priceListDetail, guardrails]);

  const matchingMatrixRule = useMemo(() => {
    if (kind !== 'override' || !overrideReq) return null;
    const margin = Number(overrideReq.projectedNetMarginPct ?? 0);
    return allMatrix.find((m) =>
      m.isActive &&
      (m.scopeChannel === 'ALL' || m.scopeChannel === overrideReq.channelCode) &&
      margin >= Number(m.minMarginPct) &&
      margin <= Number(m.maxMarginPct)
    ) || allMatrix.find((m) => m.isActive && (m.scopeChannel === 'ALL' || m.scopeChannel === overrideReq.channelCode)) || null;
  }, [kind, overrideReq, allMatrix]);

  const matrixMatchedOverrides = useMemo(() => {
    if (kind !== 'matrix' || !matrixRule) return [];
    return allOverrides.filter((o) => {
      const m = Number(o.projectedNetMarginPct ?? 0);
      const chOk = matrixRule.scopeChannel === 'ALL' || o.channelCode === matrixRule.scopeChannel;
      return chOk && m >= Number(matrixRule.minMarginPct) && m <= Number(matrixRule.maxMarginPct);
    });
  }, [kind, matrixRule, allOverrides]);

  useVinaPageExport(detailReady ? {
    title: kind === 'override'
      ? `Hồ sơ Phê duyệt Deal Desk ${overrideReq?.overrideCode || decodedId}`
      : kind === 'pricelist'
        ? `Hồ sơ Phê duyệt Bảng giá ${priceListDetail?.list || decodedId}`
        : `Chi tiết Phê duyệt ${decodedId}`,
    onExportExcel: kind === 'pricelist' && priceListDetail
      ? exportGuard(() => exportTableXlsx(
          `Ma trận Giá Cũ - Mới Phê duyệt ${priceListDetail.list}`,
          'PheDuyetBangGia',
          ['SKU', 'Tên hàng hóa', 'Tier', 'MOQ', `Giá cũ (${baselineCode || 'Gốc'})`, 'Giá mới', 'Chênh lệch VND', 'Chênh lệch %', 'Giá vốn', 'Giá sàn', 'Biên ròng %', 'Guardrail', 'Biến động'],
          combinedPriceRows.map((r) => [
            r.itemCode, r.skuName || '', r.tier, String(r.minQty),
            r.basePriceVnd != null ? fmtVnd(r.basePriceVnd) : '—',
            fmtVnd(r.price),
            r.deltaVnd != null ? fmtVnd(r.deltaVnd) : '—',
            r.deltaPct != null ? fmtPct(r.deltaPct) : '—',
            fmtVnd(r.landedCostSnapshot), fmtVnd(r.floorPriceVnd), fmtPct(r.netMarginPct),
            r.guardrailStatus, r.changeType
          ]),
          `phe-duyet-bang-gia-${priceListDetail.list}`
        ))
      : kind === 'override' && overrideReq
        ? exportGuard(() => exportTableXlsx(
            `Chi tiết Phê duyệt Deal Desk ${overrideReq.overrideCode}`,
            'DealDeskDetail',
            ['Chỉ tiêu', 'Giá chuẩn hiện hành', 'Giá xin phê duyệt', 'Chênh lệch'],
            [
              ['Đơn giá (VND)', fmtVnd(overrideReq.standardPriceVnd), fmtVnd(overrideReq.requestedPriceVnd), fmtVnd(Number(overrideReq.requestedPriceVnd) - Number(overrideReq.standardPriceVnd))],
              ['Tổng giá trị đơn hàng', fmtVnd(Number(overrideReq.standardPriceVnd) * Number(overrideReq.qty)), fmtVnd(Number(overrideReq.requestedPriceVnd) * Number(overrideReq.qty)), fmtVnd((Number(overrideReq.requestedPriceVnd) - Number(overrideReq.standardPriceVnd)) * Number(overrideReq.qty))],
              ['Giá vốn nhập kho', fmtVnd(overrideReq.landedCostSnapshotVnd), fmtVnd(overrideReq.landedCostSnapshotVnd), '0 đ'],
              ['Biên lợi nhuận dự kiến', '—', fmtPct(overrideReq.projectedNetMarginPct), overrideReq.breachSeverity]
            ],
            `phe-duyet-deal-desk-${overrideReq.overrideCode}`
          ))
        : undefined,
    onExportPdf: kind === 'pricelist' && priceListDetail
      ? exportGuard(() => exportTablePdf(
          `HỒ SƠ PHÊ DUYỆT BẢNG GIÁ ${priceListDetail.list}`,
          `Trạng thái: ${priceListDetail.status} · Tổng ${plStats.total} SKU · Biên TB ${fmtPct(plStats.avgMargin)} · Vi phạm sàn: ${plStats.breaches}`,
          ['SKU', 'Tier', 'Giá cũ', 'Giá mới', 'Chênh lệch %', 'Giá sàn', 'Biên %', 'Guardrail'],
          combinedPriceRows.map((r) => [
            r.itemCode, r.tier,
            r.basePriceVnd != null ? fmtVnd(r.basePriceVnd) : '—',
            fmtVnd(r.price),
            r.deltaPct != null ? fmtPct(r.deltaPct) : '—',
            fmtVnd(r.floorPriceVnd), fmtPct(r.netMarginPct), r.guardrailStatus
          ]),
          true,
          `phe-duyet-bang-gia-${priceListDetail.list}`
        ))
      : kind === 'override' && overrideReq
        ? exportGuard(() => exportTablePdf(
            `HỒ SƠ PHÊ DUYỆT DEAL DESK ${overrideReq.overrideCode}`,
            `Khách hàng: ${overrideReq.customerName} · SKU: ${overrideReq.itemCode} × ${overrideReq.qty} · Trạng thái: ${overrideReq.status}`,
            ['Chỉ tiêu', 'Giá chuẩn', 'Giá xin duyệt', 'Chênh lệch'],
            [
              ['Đơn giá', fmtVnd(overrideReq.standardPriceVnd), fmtVnd(overrideReq.requestedPriceVnd), fmtVnd(Number(overrideReq.requestedPriceVnd) - Number(overrideReq.standardPriceVnd))],
              ['Thành tiền', fmtVnd(Number(overrideReq.standardPriceVnd) * Number(overrideReq.qty)), fmtVnd(Number(overrideReq.requestedPriceVnd) * Number(overrideReq.qty)), fmtVnd((Number(overrideReq.requestedPriceVnd) - Number(overrideReq.standardPriceVnd)) * Number(overrideReq.qty))],
              ['Biên LN dự kiến', '—', fmtPct(overrideReq.projectedNetMarginPct), overrideReq.breachSeverity]
            ],
            false,
            `phe-duyet-deal-desk-${overrideReq.overrideCode}`
          ))
        : undefined
  } : null, [kind, overrideReq, priceListDetail, decodedId, baselineCode, combinedPriceRows, plStats, detailReady]);

  async function handleOverrideDecide(approve) {
    const owner = exportOwner; if (!current(owner)) return;
    if (!overrideReq) return;
    setActionBusy(true);
    try {
      const note = decisionNote.trim() || (approve ? 'Phê duyệt ngoại lệ giá Deal Desk' : 'Từ chối vì chưa đạt ngưỡng biên tối thiểu');
      const r = await apiFetch(`/api/v2/overrides/${encodeURIComponent(overrideReq.overrideCode)}/decide`, {
        method: 'POST',
        body: JSON.stringify({ approve, note })
      });
      if (!current(owner)) return;
      toast?.(`${overrideReq.overrideCode} → ${r.status}${r.overrideToken ? ` (Token: ${r.overrideToken})` : ''}`, 'ok');
      await loadWorkspace();
    } catch (e) {
      if (current(owner)) toast?.(e.message, 'error');
    } finally {
      if (live()) setActionBusy(false);
    }
  }

  async function handleEscalateSla() {
    const owner = exportOwner; if (!current(owner)) return;
    setActionBusy(true);
    try {
      const r = await apiFetch('/api/v2/overrides/escalate-sla', { method: 'POST' });
      if (!current(owner)) return;
      toast?.(`Đã kiểm tra ${r.checkedOverdue} hồ sơ quá hạn · Leo thang ${r.escalatedCount} hồ sơ.`, 'ok');
      await loadWorkspace();
    } catch (e) {
      if (current(owner)) toast?.(e.message, 'error');
    } finally {
      if (live()) setActionBusy(false);
    }
  }

  async function handlePriceListAction(action) {
    const owner = exportOwner; if (!current(owner)) return;
    if (!priceListDetail) return;
    setActionBusy(true);
    setGuardrailBlockError('');
    try {
      let body = {};
      if (action === 'approve') {
        body = { activateNow, note: decisionNote.trim() || 'Phê duyệt Maker-Checker hợp lệ' };
      } else if (action === 'reject') {
        body = { reason: decisionNote.trim() || 'Yêu cầu điều chỉnh đơn giá để đạt ngưỡng biên mục tiêu' };
      }
      const res = await apiFetch(`/api/v2/pricelists/${encodeURIComponent(priceListDetail.list)}/${action}`, {
        method: 'POST',
        body: JSON.stringify(body)
      });
      if (!current(owner)) return;
      toast?.(`Thao tác ${action} thành công → ${res.status}`, 'ok');
      await loadWorkspace();
    } catch (e) {
      if (current(owner) && (e.status === 422 || e.data?.details)) {
        setGuardrailBlockError(e.message);
      }
      if (current(owner)) toast?.(e.message, 'error');
    } finally {
      if (live()) setActionBusy(false);
    }
  }

  async function handleSaveMatrix(e) {
    e.preventDefault();
    const owner = exportOwner; if (!current(owner)) return;
    if (!matrixForm) return;
    setActionBusy(true);
    try {
      await apiFetch('/api/v2/approval-matrix', {
        method: 'POST',
        body: JSON.stringify({
          ...matrixForm,
          minMarginPct: Number(matrixForm.minMarginPct),
          maxMarginPct: Number(matrixForm.maxMarginPct),
          maxDiscountPct: Number(matrixForm.maxDiscountPct),
          slaHours: numOr(matrixForm.slaHours, 4)
        })
      });
      if (!current(owner)) return;
      toast?.(`Đã cập nhật quy tắc ma trận ${matrixForm.matrixCode}.`, 'ok');
      await loadWorkspace();
    } catch (e2) {
      if (current(owner)) toast?.(e2.message, 'error');
    } finally {
      if (live()) setActionBusy(false);
    }
  }

  async function handleDeleteMatrix() {
    const owner = exportOwner; if (!current(owner)) return;
    if (!matrixRule) return;
    if (!window.confirm(`Xóa quy tắc Ma trận ${matrixRule.matrixCode}?`)) return;
    setActionBusy(true);
    try {
      await apiFetch(`/api/v2/approval-matrix/${encodeURIComponent(matrixRule.matrixCode)}`, { method: 'DELETE' });
      if (!current(owner)) return;
      toast?.(`Đã xóa ma trận ${matrixRule.matrixCode}.`, 'ok');
      navigate('/approvals?tab=matrix');
    } catch (e2) {
      if (current(owner)) toast?.(e2.message, 'error');
    } finally {
      if (live()) setActionBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="card approval-status" data-no-row-detail="true" role="status" style={{ color: 'var(--muted)' }}>
        Đang tải không gian phê duyệt chi tiết cho {decodedId}...
      </div>
    );
  }

  if (err || !kind || !detailReady) {
    return (
      <div className="card" data-no-row-detail="true">
        <div className="alert-banner alert-danger" role="alert">{err || `Không tìm thấy hồ sơ phê duyệt ${decodedId}.`}</div>
        <button type="button" className="btn" onClick={loadWorkspace}>Đọc lại hồ sơ</button>
        <button type="button" className="btn btn-sm" onClick={backToQueue}>
          ← Quay lại Hàng đợi Phê duyệt
        </button>
      </div>
    );
  }

  // =========================================================================
  // VIEW A: DEAL DESK OVERRIDE REQUEST DETAIL
  // =========================================================================
  if (kind === 'override' && overrideReq) {
    const skuInfo = skuMap[(overrideReq.itemCode || '').toUpperCase()];
    const stdPrice = Number(overrideReq.standardPriceVnd || 0);
    const reqPrice = Number(overrideReq.requestedPriceVnd || 0);
    const qty = Number(overrideReq.qty || 1);
    const deltaUnit = reqPrice - stdPrice;
    const discountPct = stdPrice > 0 ? ((stdPrice - reqPrice) / stdPrice) * 100 : 0;
    const totalStd = stdPrice * qty;
    const totalReq = reqPrice * qty;
    const totalDelta = totalReq - totalStd;
    const isPending = overrideReq.status === 'PendingL1' || overrideReq.status === 'PendingL2';
    const isOverdue = isPending && overrideReq.slaDeadlineAt && new Date(overrideReq.slaDeadlineAt) < new Date();
    const isSameActor = overrideReq.requestedBy && currentActor && overrideReq.requestedBy.toLowerCase() === currentActor.toLowerCase();

    return (
      <div data-no-row-detail="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {/* Header & Stepper */}
        <div className="card">
          <div className="toolbar" style={{ alignItems: 'flex-start' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                <button type="button" className="btn btn-sm" onClick={backToQueue}>
                  ← Hàng đợi Phê duyệt
                </button>
                <span className="badge badge-info mono">{overrideReq.overrideCode}</span>
                <span className={`badge ${overrideReq.status === 'Approved' ? 'badge-ok' : overrideReq.status === 'Rejected' || overrideReq.status === 'Expired' ? 'badge-danger' : 'badge-warn'}`}>
                  {overrideReq.status}
                </span>
                {guardrailBadge(overrideReq.breachSeverity)}
                {isOverdue && <span className="badge badge-danger">Quá hạn SLA</span>}
                {overrideReq.overrideToken && <span className="badge badge-teal mono">Token: {overrideReq.overrideToken}</span>}
              </div>
              <div style={{ fontSize: 19, fontWeight: 800 }}>
                Deal Desk Ngoại lệ Giá — {overrideReq.customerName}
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 3 }}>
                Số báo giá: <strong className="mono">{overrideReq.quoteRefNo || '—'}</strong> · Nguồn: <strong>{overrideReq.sourceApp}</strong> · Kênh/Hạng: <strong>{overrideReq.channelCode} / {overrideReq.customerTierCode}</strong> · Người đề nghị: <strong>{overrideReq.requestedBy}</strong>
              </div>
            </div>
            <div className="toolbar-group">
              {isPending && (
                <button type="button" className="btn btn-sm btn-warn" disabled={actionBusy} onClick={handleEscalateSla}>
                  Quét leo thang SLA
                </button>
              )}
              <button type="button" className="btn btn-sm" onClick={() => loadWorkspace()}>Làm mới</button>
            </div>
          </div>

          <div className="state-stepper">
            {OVERRIDE_STEPS.map((st) => (
              <span key={st} className={`step-chip${overrideReq.status === st ? ' current' : ''}`}>{st}</span>
            ))}
          </div>

          {isSameActor && isPending && (
            <div className="alert-banner alert-warn" style={{ marginBottom: 0 }}>
              <strong>Cảnh báo Maker-Checker:</strong> Người đăng nhập hiện tại (<span className="mono">{currentActor}</span>) trùng với Người trình đề nghị (<span className="mono">{overrideReq.requestedBy}</span>). Theo chuẩn quản trị, người duyệt cần khác người tạo.
            </div>
          )}
        </div>

        {/* 4 KPI Cards */}
        <div className="kpi-grid" style={{ marginBottom: 0 }}>
          <div className="kpi-card">
            <div className="kpi-label">Giá xin duyệt / Giá chuẩn</div>
            <div className="kpi-value">{fmtVnd(reqPrice)}</div>
            <div className="kpi-sub">Chuẩn: {fmtVnd(stdPrice)} · Giảm {fmtPct(discountPct)}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Biên LN dự kiến</div>
            <div className="kpi-value" style={{ color: Number(overrideReq.projectedNetMarginPct) < 8 ? 'var(--danger)' : 'var(--primary)' }}>
              {fmtPct(overrideReq.projectedNetMarginPct)}
            </div>
            <div className="kpi-sub">Vốn Landed: {fmtVnd(overrideReq.landedCostSnapshotVnd)} · {overrideReq.breachSeverity}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Tổng giá trị đơn ({qty} sp)</div>
            <div className="kpi-value">{fmtVnd(totalReq)}</div>
            <div className="kpi-sub">Chênh lệch doanh thu: {fmtVnd(totalDelta)}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Thời hạn SLA &amp; Cấp duyệt</div>
            <div className="kpi-value" style={{ fontSize: 16, color: isOverdue ? 'var(--danger)' : 'var(--text)' }}>
              {fmtDateTime(overrideReq.slaDeadlineAt)}
            </div>
            <div className="kpi-sub">
              {matchingMatrixRule ? `${matchingMatrixRule.requiredLevel} (SLA ${matchingMatrixRule.slaHours}h)` : 'Định tuyến mặc định'}
            </div>
          </div>
        </div>

        {/* Metadata + Guardrail Check */}
        <div className="grid-2">
          <div className="card">
            <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 10 }}>Thông tin Hồ sơ Đề nghị Ngoại lệ</div>
            <div className="table-wrap">
              <table className="data-table" data-no-row-detail="true">
                <tbody>
                  <tr><td style={{ color: 'var(--muted)', width: '38%' }}>Mã Deal Desk</td><td className="mono"><strong>{overrideReq.overrideCode}</strong></td></tr>
                  <tr><td style={{ color: 'var(--muted)' }}>Số Báo giá / Ứng dụng</td><td><span className="mono">{overrideReq.quoteRefNo || '—'}</span> · {overrideReq.sourceApp}</td></tr>
                  <tr><td style={{ color: 'var(--muted)' }}>Khách hàng</td><td><strong>{overrideReq.customerName}</strong></td></tr>
                  <tr><td style={{ color: 'var(--muted)' }}>Kênh bán / Hạng KH</td><td><span className="badge badge-teal">{overrideReq.channelCode}</span> <span className="badge badge-info">{overrideReq.customerTierCode}</span></td></tr>
                  <tr><td style={{ color: 'var(--muted)' }}>SKU &amp; Tên sản phẩm</td><td><strong className="mono">{overrideReq.itemCode}</strong>{skuInfo ? ` — ${skuInfo.skuName}` : ''}</td></tr>
                  <tr><td style={{ color: 'var(--muted)' }}>Số lượng (MOQ)</td><td><strong>{qty}</strong> {skuInfo?.baseUom || 'CAI'}</td></tr>
                  <tr><td style={{ color: 'var(--muted)' }}>Mã lý do</td><td className="mono">{overrideReq.reasonCode || '—'}</td></tr>
                  <tr><td style={{ color: 'var(--muted)' }}>Ghi chú cạnh tranh</td><td>{overrideReq.competitorQuoteNote || '—'}</td></tr>
                  <tr><td style={{ color: 'var(--muted)' }}>Người đề nghị (Maker)</td><td className="mono">{overrideReq.requestedBy} · {fmtDateTime(overrideReq.createdAt)}</td></tr>
                  <tr><td style={{ color: 'var(--muted)' }}>Người phê duyệt (Checker)</td><td className="mono">{overrideReq.approverId || 'Chưa duyệt'}{overrideReq.decidedAt ? ` · ${fmtDateTime(overrideReq.decidedAt)}` : ''}</td></tr>
                  {overrideReq.overrideToken && (
                    <tr><td style={{ color: 'var(--muted)' }}>Override Token (72h)</td><td className="mono"><strong>{overrideReq.overrideToken}</strong> (HSD: {fmtDateTime(overrideReq.tokenExpiresAt)})</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <div className="toolbar" style={{ marginBottom: 8 }}>
              <div style={{ fontSize: 15, fontWeight: 700 }}>Kiểm tra Margin Floor &amp; Guardrails</div>
              {simRes?.guardrail?.verdict && guardrailBadge(simRes.guardrail.verdict)}
            </div>

            {simBusy ? (
              <div style={{ color: 'var(--muted)', padding: '12px 0' }}>Đang mô phỏng Waterfall &amp; phí kênh...</div>
            ) : simRes ? (
              <>
                <div className={`alert-banner ${simRes.guardrail?.verdict === 'PASS' ? 'alert-ok' : simRes.guardrail?.verdict === 'WARNING' ? 'alert-warn' : 'alert-danger'}`}>
                  <strong>{simRes.guardrail?.reason}</strong>
                  <div style={{ fontSize: 12, marginTop: 4 }}>
                    Sàn tối thiểu: {fmtPct(simRes.guardrail?.minFloorMarginPct)} · Cảnh báo: {fmtPct(simRes.guardrail?.warningMarginPct)} · Giá sàn Floor: <strong>{fmtVnd(simRes.floorPriceVnd)}</strong>
                  </div>
                </div>
                <div className="table-wrap" style={{ marginBottom: 12 }}>
                  <table className="data-table" data-no-row-detail="true">
                    <thead>
                      <tr><th>Thành phần Waterfall (1 sp)</th><th className="num">Giá trị</th></tr>
                    </thead>
                    <tbody>
                      <tr><td>Giá xin duyệt (gồm VAT {simRes.vatRatePct}%)</td><td className="num"><strong>{fmtVnd(simRes.finalCustomerPriceVnd)}</strong></td></tr>
                      <tr><td>Doanh thu thuần trước VAT</td><td className="num">{fmtVnd(simRes.netRevenueExVatVnd)}</td></tr>
                      <tr><td>Giá vốn nhập kho (Landed Cost)</td><td className="num">-{fmtVnd(simRes.landedCostVnd)}</td></tr>
                      <tr>
                        <td>Tổng phí kênh, đóng gói &amp; RTO</td>
                        <td className="num">
                          -{fmtVnd(
                            (simRes.channelFees?.commissionVnd || 0) +
                            (simRes.channelFees?.paymentFeeVnd || 0) +
                            (simRes.channelFees?.freeshipVnd || 0) +
                            (simRes.channelFees?.voucherXtraVnd || 0) +
                            (simRes.channelFees?.affiliateVnd || 0) +
                            (simRes.channelFees?.taxWithholdVnd || 0) +
                            (simRes.channelFees?.piShipVnd || 0) +
                            (simRes.channelFees?.packagingVnd || 0) +
                            (simRes.channelFees?.expectedRtoVnd || 0)
                          )}
                        </td>
                      </tr>
                      <tr>
                        <td><strong>Lợi nhuận ròng thực thu</strong></td>
                        <td className="num" style={{ color: simRes.netContributionVnd < 0 ? 'var(--danger)' : 'var(--ok)', fontWeight: 700 }}>
                          {fmtVnd(simRes.netContributionVnd)} ({fmtPct(simRes.netMarginPct)})
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <div className="alert-banner alert-warn">Không khả dụng mô phỏng Waterfall chi tiết cho SKU này; đối chiếu theo quy tắc Guardrail cấu hình bên dưới.</div>
            )}

            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>Quy tắc Guardrail &amp; Ma trận SLA áp dụng</div>
            <div className="table-wrap">
              <table className="data-table" data-no-row-detail="true">
                <thead>
                  <tr><th>Mã Rule</th><th>Phạm vi</th><th className="num">Sàn %</th><th className="num">Cảnh báo %</th><th className="num">Mục tiêu %</th><th>Chặn cứng</th></tr>
                </thead>
                <tbody>
                  {matchingGuardrails.length === 0 ? (
                    <tr><td colSpan={6} style={{ textAlign: 'center', color: 'var(--muted)' }}>Chưa có quy tắc Guardrail riêng.</td></tr>
                  ) : matchingGuardrails.map((g) => (
                    <tr key={g.ruleCode}>
                      <td className="mono"><strong>{g.ruleCode}</strong></td>
                      <td>{g.scopeType}: {g.scopeValue}</td>
                      <td className="num">{fmtPct(g.minFloorMarginPct)}</td>
                      <td className="num">{fmtPct(g.warningMarginPct)}</td>
                      <td className="num">{fmtPct(g.targetMarginPct)}</td>
                      <td>{g.hardBlockBelowFloor ? <span className="badge badge-danger">Hard Block</span> : <span className="badge badge-muted">Soft</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Old vs New Price Matrix */}
        <div className="card">
          <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 10 }}>Ma trận So sánh Giá Cũ (Chuẩn) vs Giá Mới (Xin duyệt)</div>
          <div className="table-wrap">
            <table className="data-table" data-no-row-detail="true">
              <thead>
                <tr>
                  <th>SKU</th>
                  <th>Tên hàng hóa</th>
                  <th>Kênh / Hạng</th>
                  <th className="num">SL</th>
                  <th className="num">Giá chuẩn (Cũ)</th>
                  <th className="num">Giá xin duyệt (Mới)</th>
                  <th className="num">Chênh lệch / sp</th>
                  <th className="num">% Chiết khấu</th>
                  <th className="num">Thành tiền Cũ</th>
                  <th className="num">Thành tiền Mới</th>
                  <th className="num">Biên dự kiến</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="mono"><strong>{overrideReq.itemCode}</strong></td>
                  <td>{skuInfo?.skuName || overrideReq.itemCode}</td>
                  <td>{overrideReq.channelCode} · {overrideReq.customerTierCode}</td>
                  <td className="num">{qty}</td>
                  <td className="num">{fmtVnd(stdPrice)}</td>
                  <td className="num"><strong>{fmtVnd(reqPrice)}</strong></td>
                  <td className="num" style={{ color: deltaUnit < 0 ? 'var(--danger)' : 'var(--ok)' }}>{fmtVnd(deltaUnit)}</td>
                  <td className="num">{fmtPct(discountPct)}</td>
                  <td className="num">{fmtVnd(totalStd)}</td>
                  <td className="num"><strong>{fmtVnd(totalReq)}</strong></td>
                  <td className="num" style={{ fontWeight: 700, color: Number(overrideReq.projectedNetMarginPct) < 8 ? 'var(--danger)' : 'var(--ok)' }}>
                    {fmtPct(overrideReq.projectedNetMarginPct)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Maker-Checker Approve / Reject Panel */}
        <div className="card">
          <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>Luồng Phê duyệt Maker-Checker</div>
          {isPending ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="field">
                <label>Ghi chú / Ý kiến phê duyệt của Checker ({currentActor})</label>
                <textarea
                  className="textarea"
                  rows={3}
                  value={decisionNote}
                  onChange={(e) => setDecisionNote(e.target.value)}
                  placeholder="Nhập lý do phê duyệt (kèm điều kiện khóa giá 72h) hoặc lý do từ chối..."
                />
              </div>
              <div className="toolbar-group">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={actionBusy}
                  onClick={() => handleOverrideDecide(true)}
                >
                  {actionBusy ? 'Đang xử lý...' : 'Phê duyệt & Cấp Override Token (72h)'}
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={actionBusy}
                  onClick={() => handleOverrideDecide(false)}
                >
                  Từ chối đề nghị
                </button>
              </div>
            </div>
          ) : (
            <div className={`alert-banner ${overrideReq.status === 'Approved' ? 'alert-ok' : 'alert-danger'}`} style={{ marginBottom: 0 }}>
              <strong>Kết quả: {overrideReq.status}</strong> — Người xử lý: <span className="mono">{overrideReq.approverId || 'Hệ thống'}</span> · Thời điểm: {fmtDateTime(overrideReq.decidedAt)}
              <div style={{ marginTop: 4 }}>Ghi chú: {overrideReq.decisionNote || '—'}</div>
              {overrideReq.overrideToken && (
                <div style={{ marginTop: 4 }}>Override Token: <strong className="mono">{overrideReq.overrideToken}</strong> (Hiệu lực đến {fmtDateTime(overrideReq.tokenExpiresAt)})</div>
              )}
            </div>
          )}
        </div>

        {/* Nhật ký theo dõi thay đổi */}
        <div className="card">
          <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>Nhật ký theo dõi thay đổi ({auditLogs.length})</div>
          <div className="table-wrap">
            <table className="data-table" data-no-row-detail="true">
              <thead>
                <tr><th>Thời gian</th><th>Hành động</th><th>Đối tượng</th><th>Người thực hiện</th><th>Vai trò</th><th>Chi tiết / Lý do</th></tr>
              </thead>
              <tbody>
                {auditLogs.length === 0 ? (
                  <tr><td colSpan={6} style={{ textAlign: 'center', padding: 18, color: 'var(--muted)' }}>Chưa có bản ghi kiểm toán cho mã {overrideReq.overrideCode}.</td></tr>
                ) : auditLogs.map((a) => (
                  <tr key={a.id}>
                    <td className="mono">{fmtDateTime(a.createdAt)}</td>
                    <td><span className="badge badge-info">{a.action}</span></td>
                    <td className="mono">{a.entityName} #{a.entityId}</td>
                    <td className="mono">{a.actorId}</td>
                    <td>{a.actorRole}</td>
                    <td>{a.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // VIEW B: PRICE LIST APPROVAL REQUEST DETAIL
  // =========================================================================
  if (kind === 'pricelist' && priceListDetail) {
    const maker = priceListMeta?.submittedBy || priceListDetail.createdBy || '—';
    const isSameActor = maker && currentActor && maker.toLowerCase() === currentActor.toLowerCase();
    const canDecide = priceListDetail.status === 'PendingApproval' || priceListDetail.status === 'MarginSimulated' || priceListDetail.status === 'Draft';

    return (
      <div data-no-row-detail="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {/* Header & Stepper */}
        <div className="card">
          <div className="toolbar" style={{ alignItems: 'flex-start' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                <button type="button" className="btn btn-sm" onClick={backToQueue}>
                  ← Hàng đợi Phê duyệt
                </button>
                <span className="badge badge-info mono">{priceListDetail.list}</span>
                <span className={statusBadgeClass(priceListDetail.status)}>{priceListDetail.status}</span>
                <span className="badge badge-muted">{priceListDetail.channelCode || 'Omni Toàn kênh'}</span>
                <span className="badge badge-muted">{priceListDetail.taxIncluded ? 'Giá gồm VAT' : 'Giá chưa VAT'}</span>
              </div>
              <div style={{ fontSize: 19, fontWeight: 800 }}>
                Phê duyệt Bảng giá: {priceListDetail.list} — {priceListDetail.name}
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 3 }}>
                Người tạo/trình (Maker): <strong>{maker}</strong>
                {priceListDetail.approvedBy ? <> · Người phê duyệt (Checker): <strong>{priceListDetail.approvedBy}</strong></> : null}
                {' '}· Hiệu lực: <strong>{fmtDate(priceListMeta?.effectiveFrom)} → {fmtDate(priceListMeta?.effectiveTo)}</strong>
              </div>
            </div>
            <div className="toolbar-group">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => navigate(`/pricelists/${encodeURIComponent(priceListDetail.list)}`)}
              >
                Mở Workspace Bảng giá →
              </button>
              <button type="button" className="btn btn-sm" disabled={actionBusy} onClick={() => handlePriceListAction('simulate')}>
                Chạy lại Mô phỏng Biên
              </button>
            </div>
          </div>

          <div className="state-stepper">
            {PRICELIST_STEPS.map((st) => (
              <span key={st} className={`step-chip${priceListDetail.status === st ? ' current' : ''}`}>{st}</span>
            ))}
          </div>

          {guardrailBlockError && (
            <div className="alert-banner alert-danger" style={{ marginBottom: 8 }}>
              <strong>Margin Floor Guardrail Block:</strong> {guardrailBlockError}
            </div>
          )}

          {isSameActor && canDecide && (
            <div className="alert-banner alert-warn" style={{ marginBottom: 0 }}>
              <strong>Kiểm soát Maker ≠ Checker:</strong> Tài khoản hiện tại (<span className="mono">{currentActor}</span>) trùng với người trình bảng giá (<span className="mono">{maker}</span>). Hệ thống sẽ áp dụng quy tắc phân tách quyền khi phê duyệt.
            </div>
          )}
        </div>

        {/* 4 KPI Cards */}
        <div className="kpi-grid" style={{ marginBottom: 0 }}>
          <div className="kpi-card">
            <div className="kpi-label">Tổng số dòng SKU</div>
            <div className="kpi-value">{plStats.total}</div>
            <div className="kpi-sub">Đạt chuẩn Pass: {plStats.passCount} · Warning: {plStats.warnings}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Biên LN ròng TB</div>
            <div className="kpi-value" style={{ color: plStats.avgMargin < 10 ? 'var(--danger)' : 'var(--primary)' }}>
              {fmtPct(plStats.avgMargin)}
            </div>
            <div className="kpi-sub">So với giá vốn &amp; biểu phí kênh</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Vi phạm Giá sàn (Guardrail)</div>
            <div className="kpi-value" style={{ color: plStats.breaches > 0 ? 'var(--danger)' : 'var(--ok)' }}>
              {plStats.breaches}
            </div>
            <div className="kpi-sub">{plStats.breaches > 0 ? 'Chặn kích hoạt nếu Hard Block bật' : 'Tất cả SKU trên ngưỡng sàn'}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Biến động &gt;=25% vs {baselineCode || 'Gốc'}</div>
            <div className="kpi-value" style={{ color: plStats.extremeChanges > 0 ? 'var(--warn)' : 'var(--text)' }}>
              {plStats.extremeChanges}
            </div>
            <div className="kpi-sub">Đối chiếu với bảng giá chuẩn Active</div>
          </div>
        </div>

        {/* Metadata & Guardrail Policy */}
        <div className="grid-2">
          <div className="card">
            <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>Thông tin Chính sách Giá</div>
            <div className="table-wrap">
              <table className="data-table" data-no-row-detail="true">
                <tbody>
                  <tr><td style={{ color: 'var(--muted)', width: '40%' }}>Mã bảng giá</td><td className="mono"><strong>{priceListDetail.list}</strong></td></tr>
                  <tr><td style={{ color: 'var(--muted)' }}>Tên chính sách</td><td>{priceListDetail.name}</td></tr>
                  <tr><td style={{ color: 'var(--muted)' }}>Loại / Kênh áp dụng</td><td>{priceListMeta?.listType || 'Base'} · {priceListDetail.channelCode || 'Omni'}</td></tr>
                  <tr><td style={{ color: 'var(--muted)' }}>Hiệu lực áp dụng</td><td>{fmtDate(priceListMeta?.effectiveFrom)} → {fmtDate(priceListMeta?.effectiveTo)}</td></tr>
                  <tr><td style={{ color: 'var(--muted)' }}>Người tạo / Trình duyệt</td><td className="mono">{priceListDetail.createdBy} / {priceListMeta?.submittedBy || '—'}</td></tr>
                  <tr><td style={{ color: 'var(--muted)' }}>Người phê duyệt</td><td className="mono">{priceListDetail.approvedBy || 'Chưa duyệt'}</td></tr>
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>Kiểm tra Margin Floor Guardrails</div>
            <div className={`alert-banner ${plStats.breaches > 0 ? 'alert-danger' : plStats.warnings > 0 ? 'alert-warn' : 'alert-ok'}`}>
              {plStats.breaches > 0
                ? `Phát hiện ${plStats.breaches} dòng SKU dưới ngưỡng giá sàn (FloorBreach/CriticalLoss). Không thể kích hoạt trước khi xử lý.`
                : plStats.warnings > 0
                  ? `Không có lỗi sàn. Có ${plStats.warnings} dòng SKU ở vùng cảnh báo biên (Warning).`
                  : '100% dòng SKU đạt chuẩn Margin Floor Guardrail, sẵn sàng phê duyệt.'}
            </div>
            <div className="table-wrap">
              <table className="data-table" data-no-row-detail="true">
                <thead>
                  <tr><th>Mã Guardrail</th><th>Phạm vi</th><th className="num">Sàn %</th><th className="num">Cảnh báo %</th><th>Chặn cứng</th></tr>
                </thead>
                <tbody>
                  {matchingGuardrails.slice(0, 6).map((g) => (
                    <tr key={g.ruleCode}>
                      <td className="mono"><strong>{g.ruleCode}</strong></td>
                      <td>{g.scopeType}: {g.scopeValue}</td>
                      <td className="num">{fmtPct(g.minFloorMarginPct)}</td>
                      <td className="num">{fmtPct(g.warningMarginPct)}</td>
                      <td>{g.hardBlockBelowFloor ? <span className="badge badge-danger">Bật</span> : <span className="badge badge-muted">Tắt</span>}</td>
                    </tr>
                  ))}
                  {matchingGuardrails.length === 0 && (
                    <tr><td colSpan={5} style={{ textAlign: 'center', color: 'var(--muted)' }}>Áp dụng ngưỡng mặc định hệ thống (8%).</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Old vs New Price Matrix */}
        <div className="card">
          <div className="toolbar">
            <div>
              <div style={{ fontSize: 15, fontWeight: 700 }}>
                Ma trận Giá Cũ ({baselineCode || 'Chưa có bảng gốc'}) vs Giá Mới ({priceListDetail.list})
              </div>
              <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                Hiển thị {combinedPriceRows.length} / {plStats.total} dòng SKU kèm giá vốn, giá sàn và biên ròng
              </div>
            </div>
            <div className="toolbar-group">
              <input
                className="input"
                placeholder="Lọc mã SKU, tên, tier..."
                value={matrixSearch}
                onChange={(e) => setMatrixSearch(e.target.value)}
              />
              <select className="select" value={guardFilter} onChange={(e) => setGuardFilter(e.target.value)}>
                <option value="">Tất cả Guardrail</option>
                <option value="Pass">Pass</option>
                <option value="Warning">Warning</option>
                <option value="FloorBreach">FloorBreach</option>
                <option value="CriticalLoss">CriticalLoss</option>
              </select>
            </div>
          </div>

          <div className="table-wrap">
            <table className="data-table" data-no-row-detail="true">
              <thead>
                <tr>
                  <th>SKU</th>
                  <th>Tên hàng hóa</th>
                  <th>Tier</th>
                  <th className="num">MOQ</th>
                  <th className="num">Giá cũ ({baselineCode || '—'})</th>
                  <th className="num">Giá mới</th>
                  <th className="num">Chênh lệch</th>
                  <th className="num">Giá sàn</th>
                  <th className="num">Biên ròng</th>
                  <th>Guardrail</th>
                  <th>Biến động</th>
                </tr>
              </thead>
              <tbody>
                {combinedPriceRows.length === 0 ? (
                  <tr><td colSpan={11} style={{ textAlign: 'center', padding: 20, color: 'var(--muted)' }}>Không có dòng SKU phù hợp bộ lọc.</td></tr>
                ) : combinedPriceRows.map((r) => (
                  <tr key={`${r.itemCode}-${r.tier}-${r.minQty}`}>
                    <td className="mono"><strong>{r.itemCode}</strong></td>
                    <td>{r.skuName || r.itemCode}</td>
                    <td><span className="badge badge-info">{r.tier}</span></td>
                    <td className="num">{r.minQty}{r.maxQty ? `–${r.maxQty}` : '+'}</td>
                    <td className="num">{r.basePriceVnd != null ? fmtVnd(r.basePriceVnd) : '—'}</td>
                    <td className="num"><strong>{fmtVnd(r.price)}</strong></td>
                    <td className="num" style={{ color: r.deltaVnd > 0 ? 'var(--ok)' : r.deltaVnd < 0 ? 'var(--danger)' : 'var(--muted)' }}>
                      {r.deltaVnd != null ? `${fmtVnd(r.deltaVnd)} (${fmtPct(r.deltaPct)})` : 'Mới'}
                    </td>
                    <td className="num">{fmtVnd(r.floorPriceVnd)}</td>
                    <td className="num" style={{ fontWeight: 700, color: Number(r.netMarginPct) < 8 ? 'var(--danger)' : 'var(--ok)' }}>
                      {fmtPct(r.netMarginPct)}
                    </td>
                    <td>{guardrailBadge(r.guardrailStatus)}</td>
                    <td>
                      <span className={`badge ${r.changeType === 'EXTREME_VARIANCE' ? 'badge-danger' : r.changeType === 'ADDED' || r.changeType === 'CHANGED' ? 'badge-warn' : 'badge-muted'}`}>
                        {r.changeType}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Maker-Checker Approve / Reject Workflow */}
        <div className="card">
          <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>Quyết định Phê duyệt Maker-Checker</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="field">
              <label>Ghi chú phê duyệt / Lý do từ chối (Checker: {currentActor})</label>
              <textarea
                className="textarea"
                rows={3}
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
                placeholder="Nhập ý kiến kiểm soát biên lợi nhuận, điều kiện kích hoạt hoặc lý do trả về Draft..."
              />
            </div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input type="checkbox" checked={activateNow} onChange={(e) => setActivateNow(e.target.checked)} />
              Kích hoạt ngay sang trạng thái Active sau khi phê duyệt
            </label>
            <div className="toolbar-group">
              <button
                type="button"
                className="btn btn-primary"
                disabled={actionBusy || (priceListDetail.status !== 'PendingApproval' && priceListDetail.status !== 'MarginSimulated')}
                onClick={() => handlePriceListAction('approve')}
              >
                {actionBusy ? 'Đang xử lý...' : 'Phê duyệt & Kích hoạt Bảng giá'}
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={actionBusy || (priceListDetail.status !== 'PendingApproval' && priceListDetail.status !== 'MarginSimulated')}
                onClick={() => handlePriceListAction('reject')}
              >
                Từ chối trả về Draft
              </button>
            </div>
          </div>
        </div>

        {/* Nhật ký theo dõi thay đổi */}
        <div className="card">
          <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>Nhật ký theo dõi thay đổi ({auditLogs.length})</div>
          <div className="table-wrap">
            <table className="data-table" data-no-row-detail="true">
              <thead>
                <tr><th>Thời gian</th><th>Hành động</th><th>SKU / Bảng giá</th><th>Người thực hiện</th><th>Lý do / Ghi chú</th></tr>
              </thead>
              <tbody>
                {auditLogs.length === 0 ? (
                  <tr><td colSpan={5} style={{ textAlign: 'center', padding: 18, color: 'var(--muted)' }}>Chưa có nhật ký kiểm toán cho {priceListDetail.list}.</td></tr>
                ) : auditLogs.map((a) => (
                  <tr key={a.id}>
                    <td className="mono">{fmtDateTime(a.createdAt)}</td>
                    <td><span className="badge badge-info">{a.action}</span></td>
                    <td className="mono">{a.itemCode || a.priceListCode || a.entityId}</td>
                    <td className="mono">{a.actorId}</td>
                    <td>{a.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // VIEW C: APPROVAL MATRIX RULE DETAIL
  // =========================================================================
  return (
    <div data-no-row-detail="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <div className="toolbar">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <button type="button" className="btn btn-sm" onClick={backToQueue}>
                ← Ma trận Phân cấp Phê duyệt
              </button>
              <span className="badge badge-info mono">{matrixRule.matrixCode}</span>
              <span className="badge badge-teal">{matrixRule.scopeChannel}</span>
              <span className={`badge ${matrixRule.isActive ? 'badge-ok' : 'badge-muted'}`}>{matrixRule.isActive ? 'Active' : 'Paused'}</span>
            </div>
            <div style={{ fontSize: 19, fontWeight: 800 }}>Quy tắc Định tuyến Phê duyệt {matrixRule.matrixCode}</div>
          </div>
          <button type="button" className="btn btn-sm btn-danger" disabled={actionBusy} onClick={handleDeleteMatrix}>
            Xóa quy tắc
          </button>
        </div>

        {matrixForm && (
          <form onSubmit={handleSaveMatrix} className="form-grid" style={{ marginTop: 12 }}>
            <div className="field">
              <label>Mã Ma trận</label>
              <input className="input mono" disabled value={matrixForm.matrixCode} />
            </div>
            <div className="field">
              <label>Kênh áp dụng</label>
              <input className="input" value={matrixForm.scopeChannel} onChange={(e) => setMatrixForm({ ...matrixForm, scopeChannel: e.target.value })} />
            </div>
            <div className="field">
              <label>Biên LN từ (%)</label>
              <input className="input" type="number" step="0.5" value={matrixForm.minMarginPct} onChange={(e) => setMatrixForm({ ...matrixForm, minMarginPct: e.target.value })} />
            </div>
            <div className="field">
              <label>Biên LN đến (%)</label>
              <input className="input" type="number" step="0.5" value={matrixForm.maxMarginPct} onChange={(e) => setMatrixForm({ ...matrixForm, maxMarginPct: e.target.value })} />
            </div>
            <div className="field">
              <label>Chiết khấu tối đa (%)</label>
              <input className="input" type="number" step="0.5" value={matrixForm.maxDiscountPct} onChange={(e) => setMatrixForm({ ...matrixForm, maxDiscountPct: e.target.value })} />
            </div>
            <div className="field">
              <label>Cấp phê duyệt bắt buộc</label>
              <select className="select" value={matrixForm.requiredLevel} onChange={(e) => setMatrixForm({ ...matrixForm, requiredLevel: e.target.value })}>
                <option value="AutoApprove">AutoApprove</option>
                <option value="L1_ChannelSalesManager">L1_ChannelSalesManager</option>
                <option value="L2_FinanceDirector">L2_FinanceDirector</option>
                <option value="CEO_Board">CEO_Board</option>
              </select>
            </div>
            <div className="field">
              <label>SLA (Giờ)</label>
              <input className="input" type="number" min="1" value={matrixForm.slaHours} onChange={(e) => setMatrixForm({ ...matrixForm, slaHours: e.target.value })} />
            </div>
            <div className="field">
              <label>Leo thang tự động lên cấp</label>
              <input className="input" value={matrixForm.autoEscalateToLevel || ''} onChange={(e) => setMatrixForm({ ...matrixForm, autoEscalateToLevel: e.target.value })} />
            </div>
            <div className="field full" style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
              <button type="submit" className="btn btn-primary" disabled={actionBusy}>
                {actionBusy ? 'Đang lưu...' : 'Lưu cấu hình Ma trận'}
              </button>
            </div>
          </form>
        )}
      </div>

      <div className="card">
        <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>
          Hồ sơ Deal Desk thuộc ngưỡng biên quy tắc này ({matrixMatchedOverrides.length})
        </div>
        <div className="table-wrap">
          <table className="data-table" data-no-row-detail="true">
            <thead>
              <tr><th>Mã Deal</th><th>Khách hàng</th><th>SKU × SL</th><th className="num">Giá xin duyệt</th><th className="num">Biên %</th><th>Trạng thái</th><th>Thao tác</th></tr>
            </thead>
            <tbody>
              {matrixMatchedOverrides.length === 0 ? (
                <tr><td colSpan={7} style={{ textAlign: 'center', padding: 18, color: 'var(--muted)' }}>Chưa có hồ sơ Deal Desk nào nằm trong khoảng biên này.</td></tr>
              ) : matrixMatchedOverrides.map((o) => (
                <tr key={o.overrideCode} style={{ cursor: 'pointer' }} onClick={() => current(exportOwner) && navigate(approvalDetailHref('override', o.overrideCode, exportOwner.page, exportOwner.pageSize))}>
                  <td className="mono"><strong>{o.overrideCode}</strong></td>
                  <td>{o.customerName}</td>
                  <td className="mono">{o.itemCode} × {o.qty}</td>
                  <td className="num">{fmtVnd(o.requestedPriceVnd)}</td>
                  <td className="num">{fmtPct(o.projectedNetMarginPct)}</td>
                  <td><span className="badge badge-info">{o.status}</span></td>
                  <td onClick={(e) => e.stopPropagation()}>
                    <button type="button" className="btn btn-sm" onClick={() => current(exportOwner) && navigate(approvalDetailHref('override', o.overrideCode, exportOwner.page, exportOwner.pageSize))}>Chi tiết</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
