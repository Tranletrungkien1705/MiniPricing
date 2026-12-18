import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { apiFetch, downloadBinary, exportTablePdf, exportTableXlsx, fmtDate, fmtPct, fmtVnd } from '../api';
import { useVinaPageExport } from '../vinacore-ui';
import { statusBadgeClass } from './OverviewPage';

function fmtDateTime(d) {
  if (!d) return '—';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return String(d);
  return dt.toLocaleString('vi-VN');
}

function roundByRule(raw, rule) {
  const n = Number(raw) || 0;
  if (rule === 'EndWith900') return Math.max(900, Math.floor(n / 1000) * 1000 + 900);
  if (rule === 'EndWith9000') return Math.max(9000, Math.floor(n / 10000) * 10000 + 9000);
  return Math.round(n / 1000) * 1000;
}

function clampVal(v, lo, hi) {
  return Math.min(Math.max(v, lo), hi);
}

export default function RepricingDetailPage({ toast }) {
  const { id } = useParams();
  const decodedId = useMemo(() => (id ? decodeURIComponent(id) : ''), [id]);
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [kind, setKind] = useState(''); // 'rule' | 'outbox'

  const [rule, setRule] = useState(null);
  const [editForm, setEditForm] = useState(null);
  const [outboxEvent, setOutboxEvent] = useState(null);
  const [linkedListDetail, setLinkedListDetail] = useState(null);

  const [competitors, setCompetitors] = useState([]);
  const [skuMap, setSkuMap] = useState({});
  const [allOutbox, setAllOutbox] = useState([]);
  const [draftAutoDetail, setDraftAutoDetail] = useState(null);
  const [auditLogs, setAuditLogs] = useState([]);

  // Server dry-run / execute report
  const [runReport, setRunReport] = useState(null);
  const [showAllProposals, setShowAllProposals] = useState(false);
  const [skuSearch, setSkuSearch] = useState('');
  const [busyAction, setBusyAction] = useState('');

  const loadWorkspace = useCallback(async () => {
    if (!decodedId) return;
    setLoading(true);
    setErr('');
    try {
      const [rulesRes, obRes, compRes, skuRes, auRes, allListsRes] = await Promise.all([
        apiFetch('/api/v2/repricing/rules?page=1&pageSize=50'),
        apiFetch('/api/v2/repricing/outbox?page=1&pageSize=50'),
        apiFetch('/api/v2/competitors?page=1&pageSize=50').catch(() => ({ items: [] })),
        apiFetch('/api/v2/masters/product-costs?page=1&pageSize=100').catch(() => ({ items: [] })),
        apiFetch(`/api/v2/reports/audit?search=${encodeURIComponent(decodedId)}&page=1&pageSize=50`).catch(() => ({ items: [] })),
        apiFetch('/api/spa/pricelists').catch(() => [])
      ]);
      const allLists = Array.isArray(allListsRes) ? allListsRes : (allListsRes?.items || []);
      const hasAutoList = allLists.some((p) => String(p?.code || p?.Code || '').toUpperCase() === 'PL-REPRICE-AUTO');
      const draftRes = hasAutoList
        ? await apiFetch('/api/spa/pricelists/PL-REPRICE-AUTO/items').catch(() => null)
        : null;

      const rulesList = rulesRes?.items || [];
      const outboxList = obRes?.items || [];
      const comps = compRes?.items || [];
      const skus = skuRes?.items || [];
      const lookup = {};
      skus.forEach((s) => {
        if (s?.itemCode) lookup[s.itemCode.toUpperCase()] = s;
      });

      setCompetitors(comps);
      setSkuMap(lookup);
      setAllOutbox(outboxList);
      setDraftAutoDetail(draftRes);
      setAuditLogs(auRes?.items || []);

      const needle = decodedId.trim().toLowerCase();

      // 1. Check Repricing Rule
      const matchedRule = rulesList.find(
        (r) => (r.ruleCode || '').toLowerCase() === needle || String(r.id) === needle
      );
      if (matchedRule) {
        setKind('rule');
        setRule(matchedRule);
        setEditForm({ ...matchedRule });
        setOutboxEvent(null);
        setLinkedListDetail(null);
        return;
      }

      // 2. Check Outbox Event
      const matchedOb = outboxList.find(
        (o) => (o.outboxCode || '').toLowerCase() === needle || String(o.id) === needle
      );
      if (matchedOb) {
        setKind('outbox');
        setOutboxEvent(matchedOb);
        setRule(null);
        setEditForm(null);
        const obCode = String(matchedOb.priceListCode || '').trim();
        const obListExists = obCode && allLists.some((p) => String(p?.code || p?.Code || '').toUpperCase() === obCode.toUpperCase());
        if (obListExists) {
          const plDet = await apiFetch(`/api/spa/pricelists/${encodeURIComponent(obCode)}/items`).catch(() => null);
          setLinkedListDetail(plDet);
        } else {
          setLinkedListDetail(null);
        }
        return;
      }

      setKind('');
      setErr(`Không tìm thấy quy tắc Repricing hoặc sự kiện Outbox "${decodedId}".`);
    } catch (e) {
      setErr(e.message || 'Không tải được dữ liệu Repricing.');
      toast?.(e.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [decodedId, toast]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  // Client-side non-mutating Dry-Run Impact Preview matching Wave23Endpoints.cs formula
  const dryRunRows = useMemo(() => {
    if (kind !== 'rule' || !editForm) return [];
    const activeFormula = editForm.formulaType || 'CompetitorUndercut';
    const paramPct = Number(editForm.formulaParamPct) || 0;
    const fixedVnd = Number(editForm.formulaFixedVnd) || 0;
    const roundRule = editForm.roundingRuleCode || 'EndWith900';
    const maxDaily = Number(editForm.maxDailyChangePct) || 12;
    const respectFloor = Boolean(editForm.minFloorRespect);
    const targetCh = (editForm.targetChannelCode || 'ALL').toUpperCase();

    const filteredComps = competitors.filter((cp) =>
      targetCh === 'ALL' || (cp.competitorChannel || '').toUpperCase() === targetCh
    );

    const list = filteredComps.map((cp) => {
      const pc = skuMap[(cp.itemCode || '').toUpperCase()];
      const currentPrice = Number(cp.ourActivePriceVnd || 0);
      const compPrice = Number(cp.effectiveCompetitorPriceVnd || 0);
      const floorPrice = Number(cp.floorPriceVnd || 0);

      let rawTarget = currentPrice;
      if (activeFormula === 'CompetitorUndercut') {
        rawTarget = compPrice * (1 + paramPct / 100) + fixedVnd;
      } else if ((activeFormula === 'TargetMargin' || activeFormula === 'Clearance') && pc) {
        const landed = Number(pc.landedCostVnd || 0);
        const vat = Number(pc.vatRatePct || 10);
        rawTarget = (landed / Math.max(0.1, 1 - paramPct / 100)) * (1 + vat / 100);
      }
      rawTarget = roundByRule(rawTarget, roundRule);
      const maxDelta = currentPrice * (maxDaily / 100);
      const clamped = roundByRule(clampVal(rawTarget, currentPrice - maxDelta, currentPrice + maxDelta), roundRule);
      const circuitBreakerTripped = respectFloor && clamped < floorPrice;
      const proposedPriceVnd = circuitBreakerTripped ? floorPrice : clamped;
      const deltaVnd = proposedPriceVnd - currentPrice;
      const deltaPct = currentPrice > 0 ? (deltaVnd / currentPrice) * 100 : 0;
      const action = circuitBreakerTripped
        ? 'CIRCUIT_BREAKER_HOLD_FLOOR'
        : proposedPriceVnd === currentPrice
          ? 'NO_CHANGE'
          : 'REPRICE_PROPOSED';

      return {
        itemCode: cp.itemCode,
        skuName: pc?.skuName || cp.itemCode,
        competitorChannel: cp.competitorChannel,
        competitorName: cp.competitorName,
        ruleCode: editForm.ruleCode,
        currentPriceVnd: currentPrice,
        competitorPriceVnd: compPrice,
        floorPriceVnd: floorPrice,
        rawTargetVnd: rawTarget,
        proposedPriceVnd,
        deltaVnd,
        deltaPct,
        circuitBreakerTripped,
        action
      };
    });

    const q = skuSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter((x) =>
      (x.itemCode || '').toLowerCase().includes(q) ||
      (x.skuName || '').toLowerCase().includes(q) ||
      (x.competitorName || '').toLowerCase().includes(q)
    );
  }, [kind, editForm, competitors, skuMap, skuSearch]);

  // Displayed diff rows: prefer server runReport if available, otherwise non-mutating dryRunRows
  const displayedProposals = useMemo(() => {
    if (runReport?.proposals) {
      const q = skuSearch.trim().toLowerCase();
      return runReport.proposals
        .filter((p) => showAllProposals || !rule || (p.ruleCode || '').toUpperCase() === (rule.ruleCode || '').toUpperCase())
        .map((p) => {
          const pc = skuMap[(p.itemCode || '').toUpperCase()];
          const deltaVnd = Number(p.proposedPriceVnd || 0) - Number(p.currentPriceVnd || 0);
          const deltaPct = Number(p.currentPriceVnd) > 0 ? (deltaVnd / Number(p.currentPriceVnd)) * 100 : 0;
          return {
            ...p,
            skuName: pc?.skuName || p.itemCode,
            deltaVnd,
            deltaPct
          };
        })
        .filter((x) => !q || (x.itemCode || '').toLowerCase().includes(q) || (x.skuName || '').toLowerCase().includes(q) || (x.competitorName || '').toLowerCase().includes(q));
    }
    return dryRunRows;
  }, [runReport, showAllProposals, rule, skuMap, skuSearch, dryRunRows]);

  const impactStats = useMemo(() => {
    const src = displayedProposals;
    const total = src.length;
    const proposed = src.filter((x) => x.action === 'REPRICE_PROPOSED').length;
    const tripped = src.filter((x) => x.circuitBreakerTripped).length;
    const avgDeltaPct = total > 0 ? src.reduce((s, x) => s + Number(x.deltaPct || 0), 0) / total : 0;
    return { total, proposed, tripped, avgDeltaPct };
  }, [displayedProposals]);

  useVinaPageExport({
    title: kind === 'rule' ? `Chi tiết Repricing Rule ${rule?.ruleCode || decodedId}` : `Chi tiết Outbox ${outboxEvent?.outboxCode || decodedId}`,
    onExportExcel: kind === 'rule'
      ? () => exportTableXlsx(
          `Impact Preview Repricing ${rule?.ruleCode || decodedId}`,
          'RepricingDiff',
          ['SKU', 'Tên hàng hóa', 'Kênh · Đối thủ', 'Giá hiện tại', 'Giá đối thủ', 'Giá sàn Floor', 'Giá đề xuất', 'Chênh lệch VND', 'Chênh lệch %', 'Trạng thái Cầu chì'],
          displayedProposals.map((p) => [
            p.itemCode, p.skuName || '', `${p.competitorChannel} · ${p.competitorName}`,
            fmtVnd(p.currentPriceVnd), fmtVnd(p.competitorPriceVnd), fmtVnd(p.floorPriceVnd),
            fmtVnd(p.proposedPriceVnd), fmtVnd(p.deltaVnd), fmtPct(p.deltaPct),
            p.circuitBreakerTripped ? 'CIRCUIT_BREAKER_HOLD_FLOOR' : p.action
          ]),
          `repricing-impact-${rule?.ruleCode || decodedId}`
        )
      : kind === 'outbox' && linkedListDetail
        ? () => exportTableXlsx(
            `Dữ liệu Đồng bộ Outbox ${outboxEvent?.outboxCode}`,
            'OutboxItems',
            ['SKU', 'Tên hàng hóa', 'Tier', 'Đơn giá', 'Giá sàn', 'Biên ròng %', 'Guardrail'],
            (linkedListDetail.items || []).map((it) => [it.itemCode, it.skuName || '', it.tier, fmtVnd(it.price), fmtVnd(it.floorPriceVnd), fmtPct(it.netMarginPct), it.guardrailStatus]),
            `outbox-${outboxEvent?.outboxCode}`
          )
        : undefined,
    onExportPdf: kind === 'rule'
      ? () => exportTablePdf(
          `BÁO CÁO TÁC ĐỘNG TÁI ĐỊNH GIÁ — ${rule?.ruleCode || decodedId}`,
          `Kênh: ${rule?.targetChannelCode || 'ALL'} · SKU đánh giá: ${impactStats.total} · Đề xuất đổi giá: ${impactStats.proposed} · Cầu chì chặn: ${impactStats.tripped}`,
          ['SKU', 'Đối thủ', 'Giá hiện tại', 'Giá đối thủ', 'Giá sàn', 'Giá đề xuất', 'Chênh lệch %', 'Cầu chì'],
          displayedProposals.map((p) => [
            p.itemCode, `${p.competitorChannel} · ${p.competitorName}`,
            fmtVnd(p.currentPriceVnd), fmtVnd(p.competitorPriceVnd), fmtVnd(p.floorPriceVnd),
            fmtVnd(p.proposedPriceVnd), fmtPct(p.deltaPct),
            p.circuitBreakerTripped ? 'GIỮ FLOOR' : p.action
          ]),
          true,
          `repricing-impact-${rule?.ruleCode || decodedId}`
        )
      : undefined
  }, [kind, rule, outboxEvent, decodedId, displayedProposals, linkedListDetail, impactStats]);

  async function handleSaveRule(e) {
    e.preventDefault();
    if (!editForm) return;
    setBusyAction('save');
    try {
      await apiFetch('/api/v2/repricing/rules', {
        method: 'POST',
        body: JSON.stringify({
          ...editForm,
          formulaParamPct: Number(editForm.formulaParamPct) || 0,
          formulaFixedVnd: Number(editForm.formulaFixedVnd) || 0,
          maxDailyChangePct: Number(editForm.maxDailyChangePct) || 10,
          priority: Number(editForm.priority) || 100
        })
      });
      toast?.(`Đã cập nhật quy tắc ${editForm.ruleCode}.`, 'ok');
      await loadWorkspace();
    } catch (e2) {
      toast?.(e2.message, 'error');
    } finally {
      setBusyAction('');
    }
  }

  async function handleRunEngine(applyToDraft) {
    setBusyAction(applyToDraft ? 'execute' : 'dryrun');
    try {
      const r = await apiFetch('/api/v2/repricing/run', {
        method: 'POST',
        body: JSON.stringify({ applyToDraft })
      });
      setRunReport(r);
      toast?.(
        applyToDraft
          ? `Đã thực thi Repricing: ${r.evaluatedCount} SKU · Đẩy Draft (${r.draftPriceListCode}): ${r.appliedToDraftCount} · Cầu chì chặn: ${r.circuitTrippedCount}.`
          : `Dry-Run hoàn tất: ${r.evaluatedCount} SKU đánh giá · Cầu chì chặn ${r.circuitTrippedCount} SKU (chưa ghi vào Draft).`,
        'ok'
      );
      await loadWorkspace();
    } catch (e2) {
      toast?.(e2.message, 'error');
    } finally {
      setBusyAction('');
    }
  }

  async function handleRollbackDraft() {
    if (!draftAutoDetail) {
      toast?.('Chưa có bảng giá PL-REPRICE-AUTO để hoàn tác (Rollback).', 'warn');
      return;
    }
    if (!window.confirm(`Xác nhận Rollback bảng giá ${draftAutoDetail.list} (trạng thái ${draftAutoDetail.status})?`)) return;
    setBusyAction('rollback');
    try {
      if (draftAutoDetail.status === 'Active') {
        await apiFetch(`/api/v2/pricelists/${encodeURIComponent(draftAutoDetail.list)}/suspend`, {
          method: 'POST',
          body: JSON.stringify({ reason: `Rollback Repricing từ rule ${rule?.ruleCode || decodedId}`, rollbackPrevious: true })
        });
        toast?.(`Đã đóng băng & Rollback ${draftAutoDetail.list} về phiên bản trước.`, 'ok');
      } else if (draftAutoDetail.status === 'Draft') {
        const items = draftAutoDetail.items || [];
        for (const it of items) {
          await apiFetch(
            `/api/spa/pricelists/${encodeURIComponent(draftAutoDetail.list)}/items/${encodeURIComponent(it.itemCode)}/${encodeURIComponent(it.tier)}?minQty=${it.minQty || 1}`,
            { method: 'DELETE' }
          );
        }
        toast?.(`Đã hoàn tác (xóa ${items.length} dòng đề xuất) trong bảng giá nháp ${draftAutoDetail.list}.`, 'ok');
      } else {
        await apiFetch(`/api/v2/pricelists/${encodeURIComponent(draftAutoDetail.list)}/archive`, { method: 'POST', body: '{}' });
        toast?.(`Đã lưu trữ bảng giá ${draftAutoDetail.list}.`, 'ok');
      }
      setRunReport(null);
      await loadWorkspace();
    } catch (e2) {
      toast?.(e2.message, 'error');
    } finally {
      setBusyAction('');
    }
  }

  async function handleDispatchOutbox(obId) {
    setBusyAction(`dispatch-${obId}`);
    try {
      await apiFetch(`/api/v2/repricing/outbox/${obId}/dispatch`, { method: 'POST' });
      toast?.(`Đã đẩy đồng bộ Outbox #${obId} sang hệ thống đích.`, 'ok');
      await loadWorkspace();
    } catch (e2) {
      toast?.(e2.message, 'error');
    } finally {
      setBusyAction('');
    }
  }

  if (loading) {
    return (
      <div className="card" data-no-row-detail="true" style={{ color: 'var(--muted)' }}>
        Đang tải không gian chi tiết Repricing cho {decodedId}...
      </div>
    );
  }

  if (err || !kind) {
    return (
      <div className="card" data-no-row-detail="true">
        <div className="alert-banner alert-danger">{err || `Không tìm thấy dữ liệu cho ${decodedId}.`}</div>
        <button type="button" className="btn btn-sm" onClick={() => navigate('/repricing')}>
          ← Quay lại Điều chỉnh giá tự động
        </button>
      </div>
    );
  }

  // =========================================================================
  // VIEW A: DYNAMIC REPRICING RULE WORKSPACE
  // =========================================================================
  if (kind === 'rule' && rule && editForm) {
    const draftItemsCount = (draftAutoDetail?.items || []).length;

    return (
      <div data-no-row-detail="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {/* Header & Primary Batch Actions */}
        <div className="card">
          <div className="toolbar" style={{ alignItems: 'flex-start' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                <button type="button" className="btn btn-sm" onClick={() => navigate('/repricing')}>
                  ← Danh sách Quy tắc Repricing
                </button>
                <span className="badge badge-info mono">{rule.ruleCode}</span>
                <span className="badge badge-teal">{rule.targetChannelCode}</span>
                <span className="badge badge-muted">{rule.targetCategoryCode || 'ALL'}</span>
                <span className={`badge ${rule.isActive ? 'badge-ok' : 'badge-warn'}`}>{rule.isActive ? 'Đang bật (Active)' : 'Tạm dừng'}</span>
                <span className={`badge ${rule.minFloorRespect ? 'badge-ok' : 'badge-danger'}`}>
                  {rule.minFloorRespect ? 'Cầu chì Floor: KHÓA CỨNG' : 'Cầu chì Floor: TẮT'}
                </span>
              </div>
              <div style={{ fontSize: 19, fontWeight: 800 }}>
                {rule.ruleCode} — {rule.ruleName}
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 3 }}>
                Công thức: <strong>{rule.formulaType}</strong> ({fmtPct(rule.formulaParamPct)} / {fmtVnd(rule.formulaFixedVnd)}) · Làm tròn: <strong className="mono">{rule.roundingRuleCode}</strong> · Ưu tiên: <strong>{rule.priority}</strong> · Lần chạy cuối: <strong>{fmtDateTime(rule.lastExecutedAt)}</strong>
              </div>
            </div>

            <div className="toolbar-group">
              <button
                type="button"
                className="btn btn-sm"
                disabled={busyAction !== ''}
                onClick={() => handleRunEngine(false)}
              >
                {busyAction === 'dryrun' ? 'Đang Dry-Run...' : '1. Chạy Dry-Run Diff'}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={busyAction !== ''}
                onClick={() => handleRunEngine(true)}
              >
                {busyAction === 'execute' ? 'Đang thực thi...' : '2. Thực thi & Đẩy Draft'}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                disabled={busyAction !== '' || !draftAutoDetail || (draftAutoDetail.status === 'Draft' && draftItemsCount === 0)}
                onClick={handleRollbackDraft}
              >
                {busyAction === 'rollback' ? 'Đang Rollback...' : 'Rollback Draft'}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-excel"
                onClick={() => downloadBinary('/api/v2/repricing/export.xlsx', `minipricing-repricing-${rule.ruleCode}.xlsx`).catch((e) => toast?.(e.message, 'error'))}
              >
                Xuất Excel
              </button>
            </div>
          </div>

          {draftAutoDetail && (
            <div className="alert-banner alert-ok" style={{ marginBottom: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <strong>Bảng giá Đề xuất Tự động ({draftAutoDetail.list}):</strong> Trạng thái <span className={statusBadgeClass(draftAutoDetail.status)}>{draftAutoDetail.status}</span> · Hiện có <strong>{draftItemsCount}</strong> dòng SKU đã áp dụng từ Repricing Engine.
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => navigate(`/pricelists/${encodeURIComponent(draftAutoDetail.list)}`)}
              >
                Mở {draftAutoDetail.list} →
              </button>
            </div>
          )}
        </div>

        {/* 4 KPI Cards */}
        <div className="kpi-grid" style={{ marginBottom: 0 }}>
          <div className="kpi-card">
            <div className="kpi-label">SKU bị ảnh hưởng (Kênh {editForm.targetChannelCode})</div>
            <div className="kpi-value">{impactStats.total}</div>
            <div className="kpi-sub">Đề xuất đổi giá: {impactStats.proposed} SKU</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Cầu chì bảo vệ Giá sàn</div>
            <div className="kpi-value" style={{ color: impactStats.tripped > 0 ? 'var(--danger)' : 'var(--ok)' }}>
              {impactStats.tripped}
            </div>
            <div className="kpi-sub">SKU bị chặn không hạ dưới Floor</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Biến động giá TB (Dry-Run)</div>
            <div className="kpi-value" style={{ color: impactStats.avgDeltaPct < 0 ? 'var(--warn)' : 'var(--primary)' }}>
              {fmtPct(impactStats.avgDeltaPct)}
            </div>
            <div className="kpi-sub">Trần biến động/ngày: ±{fmtPct(editForm.maxDailyChangePct)}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Tổng lượt kích hoạt (HitCount)</div>
            <div className="kpi-value">{rule.hitCount}</div>
            <div className="kpi-sub">Outbox hàng đợi: {allOutbox.length} sự kiện</div>
          </div>
        </div>

        {/* Batch Repricing Rule Parameters Editor */}
        <div className="card">
          <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}>Cấu hình Quy tắc Tái định giá &amp; Tham số Cầu chì (Live Dry-Run)</div>
          <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 12 }}>
            Thay đổi tham số bên dưới để xem trước tác động ngay trên bảng Dry-Run Diff trước khi bấm Lưu Quy tắc hoặc Thực thi.
          </div>
          <form onSubmit={handleSaveRule} className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
            <div className="field">
              <label>Tên quy tắc *</label>
              <input className="input" required value={editForm.ruleName} onChange={(e) => setEditForm({ ...editForm, ruleName: e.target.value })} />
            </div>
            <div className="field">
              <label>Kênh áp dụng</label>
              <select className="select" value={editForm.targetChannelCode} onChange={(e) => setEditForm({ ...editForm, targetChannelCode: e.target.value })}>
                <option value="TIKTOK">TIKTOK</option>
                <option value="SHOPEE">SHOPEE</option>
                <option value="LAZADA">LAZADA</option>
                <option value="SHOWROOM">SHOWROOM</option>
                <option value="B2B">B2B</option>
                <option value="ALL">ALL</option>
              </select>
            </div>
            <div className="field">
              <label>Công thức</label>
              <select className="select" value={editForm.formulaType} onChange={(e) => setEditForm({ ...editForm, formulaType: e.target.value })}>
                <option value="CompetitorUndercut">Bám sát đối thủ (Undercut)</option>
                <option value="TargetMargin">Biên mục tiêu (TargetMargin)</option>
                <option value="Clearance">Xả tồn kho (Clearance)</option>
              </select>
            </div>
            <div className="field">
              <label>Làm tròn giá</label>
              <select className="select" value={editForm.roundingRuleCode} onChange={(e) => setEditForm({ ...editForm, roundingRuleCode: e.target.value })}>
                <option value="EndWith900">Đuôi .900đ</option>
                <option value="EndWith9000">Đuôi .9000đ</option>
                <option value="Nearest1000">Tròn nghìn</option>
              </select>
            </div>
            <div className="field">
              <label>Tham số %</label>
              <input className="input" type="number" step="0.5" value={editForm.formulaParamPct} onChange={(e) => setEditForm({ ...editForm, formulaParamPct: e.target.value })} />
            </div>
            <div className="field">
              <label>Điều chỉnh cố định (VND)</label>
              <input className="input" type="number" value={editForm.formulaFixedVnd} onChange={(e) => setEditForm({ ...editForm, formulaFixedVnd: e.target.value })} />
            </div>
            <div className="field">
              <label>Trần biến động/ngày (%)</label>
              <input className="input" type="number" min="1" max="50" value={editForm.maxDailyChangePct} onChange={(e) => setEditForm({ ...editForm, maxDailyChangePct: e.target.value })} />
            </div>
            <div className="field">
              <label>Độ ưu tiên (Priority)</label>
              <input className="input" type="number" value={editForm.priority} onChange={(e) => setEditForm({ ...editForm, priority: e.target.value })} />
            </div>
            <div className="field full" style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
              <div className="toolbar-group">
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, margin: 0 }}>
                  <input type="checkbox" checked={editForm.minFloorRespect} onChange={(e) => setEditForm({ ...editForm, minFloorRespect: e.target.checked })} />
                  Bật Cầu chì (Circuit Breaker) khóa cứng không giảm dưới Giá sàn
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, margin: 0 }}>
                  <input type="checkbox" checked={editForm.isActive} onChange={(e) => setEditForm({ ...editForm, isActive: e.target.checked })} />
                  Kích hoạt quy tắc (Active)
                </label>
              </div>
              <button type="submit" className="btn btn-primary" disabled={busyAction !== ''}>
                {busyAction === 'save' ? 'Đang lưu...' : 'Lưu cấu hình Quy tắc'}
              </button>
            </div>
          </form>
        </div>

        {/* Affected SKUs Impact Preview & Dry-Run Diff */}
        <div className="card">
          <div className="toolbar">
            <div>
              <div style={{ fontSize: 15, fontWeight: 700 }}>
                Bảng Dự báo Tác động &amp; Dry-Run Diff ({displayedProposals.length} SKU)
              </div>
              <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                {runReport
                  ? `Kết quả thật từ Repricing Engine (${runReport.draftPriceListCode || 'Dry-Run Server'})`
                  : 'Mô phỏng trực tiếp theo giá đối thủ hiện tại & tham số quy tắc phía trên (chưa ghi vào Draft)'}
              </div>
            </div>
            <div className="toolbar-group">
              <input
                className="input"
                placeholder="Lọc mã SKU, tên, đối thủ..."
                value={skuSearch}
                onChange={(e) => setSkuSearch(e.target.value)}
              />
              {runReport && (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                  <input type="checkbox" checked={showAllProposals} onChange={(e) => setShowAllProposals(e.target.checked)} />
                  Hiện toàn bộ lô ({runReport.proposals?.length || 0})
                </label>
              )}
            </div>
          </div>

          <div className="table-wrap">
            <table className="data-table" data-no-row-detail="true">
              <thead>
                <tr>
                  <th>SKU</th>
                  <th>Tên hàng hóa</th>
                  <th>Kênh · Đối thủ</th>
                  <th className="num">Giá hiện tại</th>
                  <th className="num">Giá đối thủ</th>
                  <th className="num">Giá sàn Floor</th>
                  <th className="num">Giá đề xuất</th>
                  <th className="num">Chênh lệch</th>
                  <th>Trạng thái Cầu chì</th>
                </tr>
              </thead>
              <tbody>
                {displayedProposals.length === 0 ? (
                  <tr>
                    <td colSpan={9} style={{ textAlign: 'center', padding: 20, color: 'var(--muted)' }}>
                      Không có SKU đối thủ nào khớp kênh {editForm.targetChannelCode}. Bấm "Chạy Dry-Run Diff" để đánh giá toàn bộ hệ thống.
                    </td>
                  </tr>
                ) : displayedProposals.map((p, idx) => (
                  <tr key={`${p.itemCode}-${p.competitorChannel}-${idx}`}>
                    <td className="mono"><strong>{p.itemCode}</strong></td>
                    <td>{p.skuName || p.itemCode}</td>
                    <td>{p.competitorChannel} · {p.competitorName}</td>
                    <td className="num">{fmtVnd(p.currentPriceVnd)}</td>
                    <td className="num">{fmtVnd(p.competitorPriceVnd)}</td>
                    <td className="num">{fmtVnd(p.floorPriceVnd)}</td>
                    <td className="num"><strong>{fmtVnd(p.proposedPriceVnd)}</strong></td>
                    <td className="num" style={{ color: p.deltaVnd < 0 ? 'var(--danger)' : p.deltaVnd > 0 ? 'var(--ok)' : 'var(--muted)' }}>
                      {fmtVnd(p.deltaVnd)} ({fmtPct(p.deltaPct)})
                    </td>
                    <td>
                      <span className={`badge ${p.circuitBreakerTripped ? 'badge-danger' : p.action === 'REPRICE_PROPOSED' ? 'badge-ok' : 'badge-muted'}`}>
                        {p.circuitBreakerTripped ? 'CIRCUIT BREAKER (GIỮ FLOOR)' : p.action}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Hàng đợi Outbox & Nhật ký theo dõi thay đổi */}
        <div className="grid-2">
          <div className="card">
            <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>Hàng đợi Outbox Đồng bộ gần đây ({allOutbox.length})</div>
            <div className="table-wrap">
              <table className="data-table" data-no-row-detail="true">
                <thead>
                  <tr><th>Mã Outbox</th><th>Bảng giá</th><th>Đích</th><th>Trạng thái</th><th>Thao tác</th></tr>
                </thead>
                <tbody>
                  {allOutbox.slice(0, 8).map((o) => (
                    <tr key={o.id} style={{ cursor: 'pointer' }} onClick={() => navigate(`/repricing/${encodeURIComponent(o.outboxCode)}`)}>
                      <td className="mono"><strong>{o.outboxCode}</strong></td>
                      <td className="mono">{o.priceListCode}</td>
                      <td><span className="badge badge-info">{o.targetApp}</span></td>
                      <td><span className={`badge ${o.status === 'Acked' ? 'badge-ok' : 'badge-warn'}`}>{o.status}</span></td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <div className="toolbar-group" style={{ flexWrap: 'nowrap' }}>
                          {o.status !== 'Acked' && (
                            <button type="button" className="btn btn-sm btn-primary" disabled={busyAction !== ''} onClick={() => handleDispatchOutbox(o.id)}>Đẩy</button>
                          )}
                          <button type="button" className="btn btn-sm" onClick={() => navigate(`/repricing/${encodeURIComponent(o.outboxCode)}`)}>Chi tiết</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {allOutbox.length === 0 && (
                    <tr><td colSpan={5} style={{ textAlign: 'center', color: 'var(--muted)' }}>Chưa có sự kiện Outbox nào.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>Nhật ký Kiểm toán Repricing ({auditLogs.length})</div>
            <div className="table-wrap">
              <table className="data-table" data-no-row-detail="true">
                <thead>
                  <tr><th>Thời gian</th><th>Hành động</th><th>Người chạy</th><th>Chi tiết</th></tr>
                </thead>
                <tbody>
                  {auditLogs.slice(0, 8).map((a) => (
                    <tr key={a.id}>
                      <td className="mono">{fmtDateTime(a.createdAt)}</td>
                      <td><span className="badge badge-info">{a.action}</span></td>
                      <td className="mono">{a.actorId}</td>
                      <td>{a.reason}</td>
                    </tr>
                  ))}
                  {auditLogs.length === 0 && (
                    <tr><td colSpan={4} style={{ textAlign: 'center', color: 'var(--muted)' }}>Chưa có nhật ký kiểm toán khớp {rule.ruleCode}.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // VIEW B: PRICE SYNC OUTBOX EVENT DETAIL
  // =========================================================================
  let parsedPayload = null;
  try {
    parsedPayload = outboxEvent?.payloadJson ? JSON.parse(outboxEvent.payloadJson) : null;
  } catch {
    parsedPayload = null;
  }

  return (
    <div data-no-row-detail="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <div className="toolbar" style={{ alignItems: 'flex-start' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
              <button type="button" className="btn btn-sm" onClick={() => navigate('/repricing?tab=outbox')}>
                ← Hàng đợi Outbox Đồng bộ
              </button>
              <span className="badge badge-info mono">{outboxEvent.outboxCode}</span>
              <span className={`badge ${outboxEvent.status === 'Acked' ? 'badge-ok' : 'badge-warn'}`}>{outboxEvent.status}</span>
              <span className="badge badge-teal">{outboxEvent.targetApp}</span>
            </div>
            <div style={{ fontSize: 19, fontWeight: 800 }}>
              Sự kiện Đồng bộ Giá: {outboxEvent.eventType} ({outboxEvent.priceListCode})
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 3 }}>
              Tạo lúc: <strong>{fmtDateTime(outboxEvent.createdAt)}</strong> · Thời điểm đẩy: <strong>{fmtDateTime(outboxEvent.dispatchedAt)}</strong> · Retry: <strong>{outboxEvent.retryCount}</strong>
            </div>
          </div>
          <div className="toolbar-group">
            {outboxEvent.priceListCode && (
              <button type="button" className="btn btn-sm" onClick={() => navigate(`/pricelists/${encodeURIComponent(outboxEvent.priceListCode)}`)}>
                Mở Bảng giá {outboxEvent.priceListCode} →
              </button>
            )}
            {outboxEvent.status !== 'Acked' && (
              <button type="button" className="btn btn-sm btn-primary" disabled={busyAction !== ''} onClick={() => handleDispatchOutbox(outboxEvent.id)}>
                Đẩy đồng bộ ngay (Dispatch)
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>Thông tin Sự kiện Outbox</div>
          <div className="table-wrap">
            <table className="data-table" data-no-row-detail="true">
              <tbody>
                <tr><td style={{ color: 'var(--muted)', width: '40%' }}>Mã Outbox</td><td className="mono"><strong>{outboxEvent.outboxCode}</strong></td></tr>
                <tr><td style={{ color: 'var(--muted)' }}>Loại sự kiện</td><td>{outboxEvent.eventType}</td></tr>
                <tr><td style={{ color: 'var(--muted)' }}>Bảng giá liên quan</td><td className="mono">{outboxEvent.priceListCode}</td></tr>
                <tr><td style={{ color: 'var(--muted)' }}>Hệ thống Đích</td><td><span className="badge badge-info">{outboxEvent.targetApp}</span></td></tr>
                <tr><td style={{ color: 'var(--muted)' }}>Trạng thái</td><td><span className={`badge ${outboxEvent.status === 'Acked' ? 'badge-ok' : 'badge-warn'}`}>{outboxEvent.status}</span></td></tr>
                <tr><td style={{ color: 'var(--muted)' }}>Số lần thử lại (Retry)</td><td>{outboxEvent.retryCount}</td></tr>
                <tr><td style={{ color: 'var(--muted)' }}>Ngày tạo / Ngày đẩy</td><td>{fmtDate(outboxEvent.createdAt)} / {fmtDate(outboxEvent.dispatchedAt)}</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>Payload Đồng bộ (JSON)</div>
          <pre
            className="mono"
            style={{
              background: '#f8fafc',
              border: '1px solid var(--border)',
              borderRadius: 8,
              padding: 12,
              margin: 0,
              overflowX: 'auto',
              fontSize: 12
            }}
          >
            {parsedPayload ? JSON.stringify(parsedPayload, null, 2) : (outboxEvent.payloadJson || '{}')}
          </pre>
        </div>
      </div>

      {linkedListDetail && (
        <div className="card">
          <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>
            Chi tiết Dòng SKU trong Bảng giá {linkedListDetail.list} ({(linkedListDetail.items || []).length} dòng)
          </div>
          <div className="table-wrap">
            <table className="data-table" data-no-row-detail="true">
              <thead>
                <tr><th>SKU</th><th>Tên hàng hóa</th><th>Tier</th><th className="num">Đơn giá</th><th className="num">Giá sàn</th><th className="num">Biên ròng %</th><th>Guardrail</th></tr>
              </thead>
              <tbody>
                {(linkedListDetail.items || []).map((it) => (
                  <tr key={`${it.itemCode}-${it.tier}-${it.minQty}`}>
                    <td className="mono"><strong>{it.itemCode}</strong></td>
                    <td>{it.skuName || it.itemCode}</td>
                    <td><span className="badge badge-info">{it.tier}</span></td>
                    <td className="num"><strong>{fmtVnd(it.price)}</strong></td>
                    <td className="num">{fmtVnd(it.floorPriceVnd)}</td>
                    <td className="num">{fmtPct(it.netMarginPct)}</td>
                    <td><span className={`badge ${it.guardrailStatus === 'Pass' ? 'badge-ok' : it.guardrailStatus === 'Warning' ? 'badge-warn' : 'badge-danger'}`}>{it.guardrailStatus}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
