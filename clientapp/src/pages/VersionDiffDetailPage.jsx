import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { apiFetch, downloadBinary, exportTablePdf, exportTableXlsx, fmtPct, fmtVnd } from '../api';
import { useVinaPageExport } from '../vinacore-ui';
import { statusBadgeClass } from './OverviewPage';

const IMPORT_STORAGE_KEY = 'minipricing_last_import_batch_v1';
const DEFAULT_CSV = 'ItemCode,Tier,Price,UomCode,MinQty\nDEN-MAN-HINH-PRO,Default,795000,CAI,1\nHUB-USBC-8IN1,Retail-Shopee,569000,CAI,1';

function parseCsvRows(csvText) {
  const lines = String(csvText || '').split(/\r?\n/);
  const rows = [];
  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || /^itemcode\b/i.test(line)) return;
    const parts = line.split(/[,;\t]/).map((p) => p.trim());
    const itemCode = (parts[0] || '').toUpperCase();
    const tier = parts.length >= 3 ? parts[1] : 'Default';
    const rawPriceStr = (parts.length >= 3 ? parts[2] : parts[1] || '').replace(/_/g, '');
    const price = Number(rawPriceStr);
    const uomCode = parts.length >= 4 && parts[3] ? parts[3].toUpperCase() : 'CAI';
    const minQty = parts.length >= 5 && Number(parts[4]) > 0 ? Number(parts[4]) : 1;
    rows.push({
      lineNo: idx + 1,
      rawLine: line,
      itemCode,
      tier: tier || 'Default',
      price: Number.isFinite(price) ? price : NaN,
      uomCode,
      minQty
    });
  });
  return rows;
}

function changeBadge(changeType) {
  if (changeType === 'EXTREME_VARIANCE') return <span className="badge badge-danger">EXTREME_VARIANCE</span>;
  if (changeType === 'ADDED') return <span className="badge badge-info">ADDED</span>;
  if (changeType === 'CHANGED') return <span className="badge badge-warn">CHANGED</span>;
  if (changeType === 'REMOVED') return <span className="badge badge-muted">REMOVED</span>;
  return <span className="badge badge-ok">{changeType || 'UNCHANGED'}</span>;
}

function guardrailBadge(status) {
  if (status === 'Pass') return <span className="badge badge-ok">Pass</span>;
  if (status === 'Warning') return <span className="badge badge-warn">Warning</span>;
  if (status === 'FloorBreach' || status === 'CriticalLoss') return <span className="badge badge-danger">{status}</span>;
  return <span className="badge badge-muted">{status || 'Unknown'}</span>;
}

export default function VersionDiffDetailPage({ toast }) {
  const { id } = useParams();
  const decodedId = useMemo(() => (id ? decodeURIComponent(id) : ''), [id]);
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();

  const isImportRoute = decodedId.toLowerCase().startsWith('import-');
  const initialFocusSku = searchParams.get('sku') || '';
  const initialFocusTier = searchParams.get('tier') || '';

  const [tab, setTab] = useState(isImportRoute ? 'import' : 'diff');
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const [lists, setLists] = useState([]);
  const [skuMap, setSkuMap] = useState({});
  const [baseCode, setBaseCode] = useState('');
  const [targetCode, setTargetCode] = useState('');
  const [baseDetail, setBaseDetail] = useState(null);
  const [targetDetail, setTargetDetail] = useState(null);
  const [diffRows, setDiffRows] = useState([]);
  const [diffBusy, setDiffBusy] = useState(false);

  // Filters & focus row for Side-by-Side Diff
  const [search, setSearch] = useState('');
  const [changeFilter, setChangeFilter] = useState('');
  const [guardFilter, setGuardFilter] = useState('');
  const [selectedKey, setSelectedKey] = useState(
    initialFocusSku ? `${initialFocusSku.toUpperCase()}__${initialFocusTier}` : ''
  );

  // Import batch workspace state
  const [importTargetCode, setImportTargetCode] = useState(() => {
    if (isImportRoute) return decodedId.slice('import-'.length);
    return '';
  });
  const [csvText, setCsvText] = useState(() => {
    if (location.state?.csvText) return location.state.csvText;
    try {
      const saved = JSON.parse(sessionStorage.getItem(IMPORT_STORAGE_KEY) || 'null');
      if (saved?.csvText) return saved.csvText;
    } catch (err) { console.warn('[VinaCore]', err?.message || err); }
    return DEFAULT_CSV;
  });
  const [confirmExtreme, setConfirmExtreme] = useState(() => Boolean(location.state?.confirmExtreme));
  const [importResult, setImportResult] = useState(() => {
    if (location.state?.importResult) return location.state.importResult;
    try {
      const saved = JSON.parse(sessionStorage.getItem(IMPORT_STORAGE_KEY) || 'null');
      if (saved?.importResult) return saved.importResult;
    } catch (err) { console.warn('[VinaCore]', err?.message || err); }
    return null;
  });
  const [importing, setImporting] = useState(false);
  const [importTargetDetail, setImportTargetDetail] = useState(null);

  // Load core metadata & resolve base/target from :id
  useEffect(() => {
    let alive = true;
    async function init() {
      setLoading(true);
      setErr('');
      try {
        const [plRes, skuRes] = await Promise.all([
          apiFetch('/api/spa/pricelists'),
          apiFetch('/api/v2/masters/product-costs?page=1&pageSize=100').catch(() => ({ items: [] }))
        ]);
        if (!alive) return;
        const allLists = plRes?.items || [];
        setLists(allLists);

        const lookup = {};
        (skuRes?.items || []).forEach((s) => {
          if (s?.itemCode) lookup[s.itemCode.toUpperCase()] = s;
        });
        setSkuMap(lookup);

        if (isImportRoute) {
          const tCode = decodedId.slice('import-'.length);
          const matchedT = allLists.find((x) => x.code.toLowerCase() === tCode.toLowerCase())
            || allLists.find((x) => x.status === 'Draft')
            || allLists[0];
          const activeBase = allLists.find((x) => x.status === 'Active' && x.code !== matchedT?.code) || allLists[0];
          if (matchedT) {
            setImportTargetCode(matchedT.code);
            setTargetCode(matchedT.code);
          }
          if (activeBase) setBaseCode(activeBase.code);
          setTab('import');
        } else if (decodedId.includes('__vs__')) {
          const [rawBase, rawTarget] = decodedId.split('__vs__');
          const bMatch = allLists.find((x) => x.code.toLowerCase() === (rawBase || '').toLowerCase());
          const tMatch = allLists.find((x) => x.code.toLowerCase() === (rawTarget || '').toLowerCase());
          setBaseCode(bMatch?.code || rawBase || allLists[0]?.code || '');
          setTargetCode(tMatch?.code || rawTarget || allLists[1]?.code || allLists[0]?.code || '');
          setImportTargetCode(tMatch?.code || allLists.find((x) => x.status === 'Draft')?.code || allLists[0]?.code || '');
          setTab('diff');
        } else {
          const matchedSingle = allLists.find((x) => x.code.toLowerCase() === decodedId.toLowerCase());
          if (matchedSingle) {
            const activeBase = allLists.find((x) => x.status === 'Active' && x.code !== matchedSingle.code)
              || allLists.find((x) => x.code !== matchedSingle.code)
              || matchedSingle;
            setBaseCode(activeBase.code);
            setTargetCode(matchedSingle.code);
            setImportTargetCode(matchedSingle.code);
          } else if (allLists.length >= 2) {
            setBaseCode(allLists[0].code);
            setTargetCode(allLists[1].code);
            setImportTargetCode(allLists.find((x) => x.status === 'Draft')?.code || allLists[0].code);
          } else if (allLists.length === 1) {
            setBaseCode(allLists[0].code);
            setTargetCode(allLists[0].code);
            setImportTargetCode(allLists[0].code);
          } else {
            setErr(`Không tìm thấy bảng giá cho mã đối chiếu "${decodedId}".`);
          }
        }
      } catch (e) {
        if (alive) {
          setErr(e.message || 'Không tải được dữ liệu đối chiếu phiên bản.');
          toast?.(e.message, 'error');
        }
      } finally {
        if (alive) setLoading(false);
      }
    }
    init();
    return () => { alive = false; };
  }, [decodedId, isImportRoute, toast]);

  // Fetch diff + both full price list details whenever baseCode or targetCode changes
  const runDiffWorkspace = useCallback(async (b = baseCode, t = targetCode) => {
    if (!b || !t) return;
    setDiffBusy(true);
    try {
      const [diffRes, bDet, tDet] = await Promise.all([
        apiFetch(`/api/v2/pricelists/diff?baseCode=${encodeURIComponent(b)}&targetCode=${encodeURIComponent(t)}`),
        apiFetch(`/api/spa/pricelists/${encodeURIComponent(b)}/items`).catch(() => null),
        apiFetch(`/api/spa/pricelists/${encodeURIComponent(t)}/items`).catch(() => null)
      ]);
      setDiffRows(diffRes?.items || []);
      setBaseDetail(bDet);
      setTargetDetail(tDet);
    } catch (e) {
      toast?.(e.message, 'error');
    } finally {
      setDiffBusy(false);
    }
  }, [baseCode, targetCode, toast]);

  useEffect(() => {
    if (baseCode && targetCode) {
      runDiffWorkspace(baseCode, targetCode);
    }
  }, [baseCode, targetCode, runDiffWorkspace]);

  // Fetch target price list detail for import validator
  useEffect(() => {
    if (!importTargetCode) return;
    let alive = true;
    apiFetch(`/api/spa/pricelists/${encodeURIComponent(importTargetCode)}/items`)
      .then((res) => { if (alive) setImportTargetDetail(res); })
      .catch(() => { if (alive) setImportTargetDetail(null); });
    return () => { alive = false; };
  }, [importTargetCode]);

  // Enriched side-by-side diff rows with full column details from baseDetail, targetDetail, and skuMap
  const enrichedDiffRows = useMemo(() => {
    const bLookup = {};
    (baseDetail?.items || []).forEach((it) => {
      bLookup[`${(it.itemCode || '').toUpperCase()}__${it.tier || ''}`] = it;
    });
    const tLookup = {};
    (targetDetail?.items || []).forEach((it) => {
      tLookup[`${(it.itemCode || '').toUpperCase()}__${it.tier || ''}`] = it;
    });

    return diffRows.map((r) => {
      const key = `${(r.itemCode || '').toUpperCase()}__${r.tier || ''}`;
      const bi = bLookup[key];
      const ti = tLookup[key];
      const pc = skuMap[(r.itemCode || '').toUpperCase()];
      return {
        ...r,
        rowKey: key,
        skuName: ti?.skuName || bi?.skuName || pc?.skuName || r.itemCode,
        uomCode: ti?.uomCode || bi?.uomCode || pc?.baseUom || 'CAI',
        minQty: ti?.minQty || bi?.minQty || 1,
        baseMarginPct: bi?.netMarginPct ?? null,
        baseGuardrail: bi?.guardrailStatus ?? null,
        landedCostVnd: ti?.landedCostSnapshot ?? bi?.landedCostSnapshot ?? pc?.landedCostVnd ?? null,
        floorPriceVnd: ti?.floorPriceVnd ?? bi?.floorPriceVnd ?? null
      };
    });
  }, [diffRows, baseDetail, targetDetail, skuMap]);

  const filteredDiffRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedDiffRows.filter((r) => {
      if (changeFilter && r.changeType !== changeFilter) return false;
      if (guardFilter && r.guardrailStatus !== guardFilter) return false;
      if (!q) return true;
      return (
        (r.itemCode || '').toLowerCase().includes(q) ||
        (r.skuName || '').toLowerCase().includes(q) ||
        (r.tier || '').toLowerCase().includes(q) ||
        (r.changeType || '').toLowerCase().includes(q)
      );
    });
  }, [enrichedDiffRows, search, changeFilter, guardFilter]);

  const diffSummary = useMemo(() => {
    const total = enrichedDiffRows.length;
    const extreme = enrichedDiffRows.filter((x) => x.changeType === 'EXTREME_VARIANCE').length;
    const changed = enrichedDiffRows.filter((x) => x.changeType === 'CHANGED').length;
    const added = enrichedDiffRows.filter((x) => x.changeType === 'ADDED').length;
    const removed = enrichedDiffRows.filter((x) => x.changeType === 'REMOVED').length;
    const breaches = enrichedDiffRows.filter((x) => x.guardrailStatus === 'FloorBreach' || x.guardrailStatus === 'CriticalLoss').length;
    return { total, extreme, changed, added, removed, breaches };
  }, [enrichedDiffRows]);

  const focusRow = useMemo(() => {
    if (!enrichedDiffRows.length) return null;
    if (selectedKey) {
      const exact = enrichedDiffRows.find((r) => r.rowKey === selectedKey);
      if (exact) return exact;
      const bySku = enrichedDiffRows.find((r) => (r.itemCode || '').toUpperCase() === selectedKey.split('__')[0]);
      if (bySku) return bySku;
    }
    return enrichedDiffRows[0];
  }, [enrichedDiffRows, selectedKey]);

  // Validation rows for Import Batch (pre-flight + post-import server errors)
  const importValidationRows = useMemo(() => {
    const parsed = parseCsvRows(csvText);
    const existingLookup = {};
    (importTargetDetail?.items || []).forEach((it) => {
      existingLookup[`${(it.itemCode || '').toUpperCase()}__${it.tier || ''}`] = it;
    });
    const serverErrMap = {};
    (importResult?.errors || []).forEach((er) => {
      serverErrMap[`${(er.itemCode || '').toUpperCase()}__${er.tier || ''}`] = er.error;
    });

    return parsed.map((r) => {
      const key = `${r.itemCode}__${r.tier}`;
      const pc = skuMap[r.itemCode];
      const cur = existingLookup[key];
      const oldPrice = cur ? Number(cur.price) : null;
      const validPrice = Number.isFinite(r.price) && r.price > 0;
      const deltaVnd = validPrice && oldPrice != null ? r.price - oldPrice : null;
      const deltaPct = validPrice && oldPrice && oldPrice > 0 ? ((r.price - oldPrice) / oldPrice) * 100 : null;
      const extremeFlag = deltaPct != null && Math.abs(deltaPct) >= 25;
      const landed = pc ? Number(pc.landedCostVnd) : null;
      const vat = pc ? Number(pc.vatRatePct || 10) : 10;
      const preTax = validPrice ? r.price / (1 + vat / 100) : 0;
      const estMarginPct = validPrice && landed != null && preTax > 0 ? ((preTax - landed) / preTax) * 100 : null;

      const issues = [];
      if (!r.itemCode) issues.push('Thiếu mã SKU');
      if (!validPrice) issues.push('Đơn giá không hợp lệ (phải > 0)');
      if (r.itemCode && !pc) issues.push('SKU chưa có trong danh mục Giá vốn (ProductCosts)');
      if (extremeFlag && !confirmExtreme) issues.push(`Lệch giá ${fmtPct(deltaPct)} (>=25% Anti-Fat-Finger)`);
      if (estMarginPct != null && estMarginPct < 8) issues.push(`Biên ước tính ${fmtPct(estMarginPct)} dưới ngưỡng sàn 8%`);
      if (importTargetDetail && importTargetDetail.status !== 'Draft') {
        issues.push(`Bảng giá đích đang ở trạng thái ${importTargetDetail.status} (cần Draft)`);
      }
      if (serverErrMap[key]) issues.push(`Server: ${serverErrMap[key]}`);

      const status = serverErrMap[key]
        ? 'ERROR'
        : !r.itemCode || !validPrice || (importTargetDetail && importTargetDetail.status !== 'Draft')
          ? 'INVALID'
          : issues.length > 0
            ? 'WARNING'
            : 'VALID';

      return {
        ...r,
        skuName: pc?.skuName || '—',
        oldPrice,
        deltaVnd,
        deltaPct,
        landedCostVnd: landed,
        estMarginPct,
        extremeFlag,
        issues,
        status
      };
    });
  }, [csvText, importTargetDetail, importResult, skuMap, confirmExtreme]);

  const importStats = useMemo(() => {
    const total = importValidationRows.length;
    const valid = importValidationRows.filter((x) => x.status === 'VALID').length;
    const warn = importValidationRows.filter((x) => x.status === 'WARNING').length;
    const invalid = importValidationRows.filter((x) => x.status === 'INVALID' || x.status === 'ERROR').length;
    return { total, valid, warn, invalid };
  }, [importValidationRows]);

  useVinaPageExport({
    title: tab === 'diff'
      ? `Đối chiếu Phiên bản ${baseCode} → ${targetCode}`
      : `Kiểm định Lô Import ${importTargetCode || decodedId}`,
    onExportExcel: () => {
      if (tab === 'diff' && baseCode && targetCode) {
        return downloadBinary(
          `/api/v2/pricelists/diff/export.xlsx?baseCode=${encodeURIComponent(baseCode)}&targetCode=${encodeURIComponent(targetCode)}`,
          `so-sanh-bang-gia-${baseCode}-vs-${targetCode}.xlsx`
        );
      }
      return exportTableXlsx(
        `Kiểm định Lô Import Bảng giá ${importTargetCode}`,
        'ImportValidation',
        ['Dòng', 'SKU', 'Tên hàng hóa', 'Tier', 'ĐVT', 'MOQ', 'Giá hiện tại', 'Giá Import', 'Biến động %', 'Giá vốn', 'Biên ước tính %', 'Trạng thái', 'Chi tiết kiểm tra'],
        importValidationRows.map((r) => [
          String(r.lineNo), r.itemCode, r.skuName, r.tier, r.uomCode, String(r.minQty),
          r.oldPrice != null ? fmtVnd(r.oldPrice) : '—',
          Number.isFinite(r.price) ? fmtVnd(r.price) : 'Lỗi',
          r.deltaPct != null ? fmtPct(r.deltaPct) : '—',
          r.landedCostVnd != null ? fmtVnd(r.landedCostVnd) : '—',
          r.estMarginPct != null ? fmtPct(r.estMarginPct) : '—',
          r.status, r.issues.join(' | ') || 'Hợp lệ'
        ]),
        `kiem-dinh-import-${importTargetCode || 'draft'}`
      );
    },
    onExportPdf: () => {
      if (tab === 'diff' && baseCode && targetCode) {
        return downloadBinary(
          `/api/v2/pricelists/diff/export.pdf?baseCode=${encodeURIComponent(baseCode)}&targetCode=${encodeURIComponent(targetCode)}`,
          `so-sanh-bang-gia-${baseCode}-vs-${targetCode}.pdf`
        );
      }
      return exportTablePdf(
        `KIỂM ĐỊNH LÔ IMPORT BẢNG GIÁ ${importTargetCode}`,
        `Tổng ${importStats.total} dòng · Hợp lệ: ${importStats.valid} · Cảnh báo: ${importStats.warn} · Lỗi: ${importStats.invalid}`,
        ['Dòng', 'SKU', 'Tier', 'Giá cũ', 'Giá Import', 'Lệch %', 'Biên %', 'Trạng thái'],
        importValidationRows.map((r) => [
          String(r.lineNo), r.itemCode, r.tier,
          r.oldPrice != null ? fmtVnd(r.oldPrice) : '—',
          Number.isFinite(r.price) ? fmtVnd(r.price) : 'Lỗi',
          r.deltaPct != null ? fmtPct(r.deltaPct) : '—',
          r.estMarginPct != null ? fmtPct(r.estMarginPct) : '—',
          r.status
        ]),
        true,
        `kiem-dinh-import-${importTargetCode || 'draft'}`
      );
    }
  }, [tab, baseCode, targetCode, importTargetCode, decodedId, importValidationRows, importStats]);

  async function handleExecuteImport(e) {
    e.preventDefault();
    if (!importTargetCode) {
      toast?.('Vui lòng chọn bảng giá đích.', 'error');
      return;
    }
    setImporting(true);
    try {
      const r = await apiFetch(`/api/v2/pricelists/${encodeURIComponent(importTargetCode)}/bulk-import`, {
        method: 'POST',
        body: JSON.stringify({ csvText, confirmExtremeVariance: confirmExtreme })
      });
      setImportResult(r);
      try {
        sessionStorage.setItem(IMPORT_STORAGE_KEY, JSON.stringify({ targetCode: importTargetCode, csvText, confirmExtreme, importResult: r }));
      } catch (err) { console.warn('[VinaCore]', err?.message || err); }
      toast?.(`Đã import ${r.imported} dòng thành công${r.failed > 0 ? `, lỗi ${r.failed} dòng` : ''}.`, r.failed > 0 ? 'warn' : 'ok');
      if (baseCode && targetCode) {
        await runDiffWorkspace(baseCode, targetCode);
      }
      const freshTarget = await apiFetch(`/api/spa/pricelists/${encodeURIComponent(importTargetCode)}/items`).catch(() => null);
      if (freshTarget) setImportTargetDetail(freshTarget);
    } catch (e2) {
      toast?.(e2.message, 'error');
    } finally {
      setImporting(false);
    }
  }

  if (loading) {
    return (
      <div className="card" data-no-row-detail="true" style={{ color: 'var(--muted)' }}>
        Đang tải không gian đối chiếu phiên bản &amp; kiểm định import...
      </div>
    );
  }

  if (err) {
    return (
      <div className="card" data-no-row-detail="true">
        <div className="alert-banner alert-danger">{err}</div>
        <button type="button" className="btn btn-sm" onClick={() => navigate('/version-diff')}>
          ← Quay lại So sánh Diff &amp; Import
        </button>
      </div>
    );
  }

  return (
    <div data-no-row-detail="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Header & Version Pair Switcher */}
      <div className="card">
        <div className="toolbar" style={{ alignItems: 'flex-start' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
              <button type="button" className="btn btn-sm" onClick={() => navigate('/version-diff')}>
                ← So sánh Diff &amp; Import
              </button>
              {baseCode && <span className="badge badge-muted mono">Gốc: {baseCode}</span>}
              <span>→</span>
              {targetCode && <span className="badge badge-info mono">Đích: {targetCode}</span>}
              {targetDetail?.status && <span className={statusBadgeClass(targetDetail.status)}>{targetDetail.status}</span>}
            </div>
            <div style={{ fontSize: 19, fontWeight: 800 }}>
              Không gian Đối chiếu Phiên bản &amp; Kiểm định Lô Import
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 3 }}>
              Đối chiếu từng cột giữa 2 phiên bản bảng giá (Giá cũ/mới, Biên LN, Giá sàn, Anti-Fat-Finger) và kiểm định từng dòng lô Import CSV
            </div>
          </div>

          <div className="toolbar-group">
            {targetCode && (
              <button type="button" className="btn btn-sm" onClick={() => navigate(`/pricelists/${encodeURIComponent(targetCode)}`)}>
                Mở Bảng giá {targetCode} →
              </button>
            )}
            {baseCode && targetCode && (
              <button
                type="button"
                className="btn btn-sm btn-excel"
                onClick={() => downloadBinary(`/api/v2/pricelists/diff/export.xlsx?baseCode=${encodeURIComponent(baseCode)}&targetCode=${encodeURIComponent(targetCode)}`, `diff-${baseCode}-vs-${targetCode}.xlsx`).catch((e) => toast?.(e.message, 'error'))}
              >
                Xuất Diff Excel
              </button>
            )}
          </div>
        </div>

        <div className="tabs-row" style={{ marginBottom: 0 }}>
          <button type="button" className={`tab-btn${tab === 'diff' ? ' active' : ''}`} onClick={() => setTab('diff')}>
            1. Đối chiếu Song song Phiên bản ({diffSummary.total} dòng)
          </button>
          <button type="button" className={`tab-btn${tab === 'import' ? ' active' : ''}`} onClick={() => setTab('import')}>
            2. Kiểm định Chi tiết Lô Import ({importStats.total} dòng)
          </button>
        </div>
      </div>

      {tab === 'diff' ? (
        <>
          {/* 4 KPI Cards */}
          <div className="kpi-grid" style={{ marginBottom: 0 }}>
            <div className="kpi-card">
              <div className="kpi-label">Tổng dòng SKU đối chiếu</div>
              <div className="kpi-value">{diffSummary.total}</div>
              <div className="kpi-sub">Thêm mới: {diffSummary.added} · Thay đổi: {diffSummary.changed} · Gỡ bỏ: {diffSummary.removed}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Biến động đột biến (&gt;=25%)</div>
              <div className="kpi-value" style={{ color: diffSummary.extreme > 0 ? 'var(--danger)' : 'var(--ok)' }}>
                {diffSummary.extreme}
              </div>
              <div className="kpi-sub">Cảnh báo Anti-Fat-Finger</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Vi phạm Giá sàn (Guardrail)</div>
              <div className="kpi-value" style={{ color: diffSummary.breaches > 0 ? 'var(--danger)' : 'var(--ok)' }}>
                {diffSummary.breaches}
              </div>
              <div className="kpi-sub">FloorBreach / CriticalLoss ở bản đích</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Phiên bản đang đối chiếu</div>
              <div className="kpi-value" style={{ fontSize: 15 }}>{baseCode || '—'} → {targetCode || '—'}</div>
              <div className="kpi-sub">Đích: {targetDetail?.name || '—'}</div>
            </div>
          </div>

          {/* Highlighted Side-by-Side Detail Card for Selected SKU */}
          {focusRow && (
            <div className="card">
              <div className="toolbar" style={{ marginBottom: 10 }}>
                <div>
                  <div style={{ fontSize: 15, fontWeight: 700 }}>
                    So sánh Trực quan Song song: <span className="mono">{focusRow.itemCode}</span> — {focusRow.skuName} ({focusRow.tier})
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                    Nhấp vào bất kỳ dòng nào ở bảng bên dưới để chuyển SKU đối chiếu song song
                  </div>
                </div>
                <div className="toolbar-group">
                  {changeBadge(focusRow.changeType)}
                  {guardrailBadge(focusRow.guardrailStatus)}
                </div>
              </div>

              <div className="grid-2">
                <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12, background: '#f8fafc' }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--muted)', marginBottom: 8 }}>
                    PHIÊN BẢN GỐC (BASE): <span className="mono">{baseCode}</span> {baseDetail?.status ? `(${baseDetail.status})` : ''}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, fontSize: 13 }}>
                    <div><span style={{ color: 'var(--muted)' }}>Đơn giá gốc:</span> <strong>{focusRow.basePriceVnd != null ? fmtVnd(focusRow.basePriceVnd) : 'Chưa có'}</strong></div>
                    <div><span style={{ color: 'var(--muted)' }}>Biên ròng gốc:</span> <strong>{focusRow.baseMarginPct != null ? fmtPct(focusRow.baseMarginPct) : '—'}</strong></div>
                    <div><span style={{ color: 'var(--muted)' }}>ĐVT / MOQ:</span> <span className="mono">{focusRow.uomCode} / {focusRow.minQty}+</span></div>
                    <div><span style={{ color: 'var(--muted)' }}>Guardrail gốc:</span> {focusRow.baseGuardrail ? guardrailBadge(focusRow.baseGuardrail) : '—'}</div>
                  </div>
                </div>

                <div style={{ border: '1px solid #a7f3d0', borderRadius: 10, padding: 12, background: '#ecfdf5' }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--primary)', marginBottom: 8 }}>
                    PHIÊN BẢN ĐÍCH (TARGET): <span className="mono">{targetCode}</span> {targetDetail?.status ? `(${targetDetail.status})` : ''}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, fontSize: 13 }}>
                    <div><span style={{ color: 'var(--muted)' }}>Đơn giá đích:</span> <strong>{focusRow.targetPriceVnd != null ? fmtVnd(focusRow.targetPriceVnd) : 'Đã gỡ bỏ'}</strong></div>
                    <div><span style={{ color: 'var(--muted)' }}>Biên ròng đích:</span> <strong>{focusRow.targetMarginPct != null ? fmtPct(focusRow.targetMarginPct) : '—'}</strong></div>
                    <div><span style={{ color: 'var(--muted)' }}>Chênh lệch:</span> <strong style={{ color: focusRow.deltaVnd < 0 ? 'var(--danger)' : 'var(--ok)' }}>{focusRow.deltaVnd != null ? `${fmtVnd(focusRow.deltaVnd)} (${fmtPct(focusRow.deltaPct)})` : '—'}</strong></div>
                    <div><span style={{ color: 'var(--muted)' }}>Vốn / Giá sàn:</span> <strong>{fmtVnd(focusRow.landedCostVnd)} / {fmtVnd(focusRow.floorPriceVnd)}</strong></div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Full Side-by-Side Diff Table */}
          <div className="card">
            <div className="toolbar">
              <div className="toolbar-group">
                <select className="select" value={baseCode} onChange={(e) => setBaseCode(e.target.value)}>
                  {lists.length === 0 && <option value="">-- Đang tải bảng giá gốc --</option>}
                  {lists.map((l) => <option key={l.code} value={l.code}>Gốc: {l.code} ({l.status})</option>)}
                </select>
                <span>→</span>
                <select className="select" value={targetCode} onChange={(e) => setTargetCode(e.target.value)}>
                  {lists.length === 0 && <option value="">-- Đang tải bảng giá đích --</option>}
                  {lists.map((l) => <option key={l.code} value={l.code}>Đích: {l.code} ({l.status})</option>)}
                </select>
                <button type="button" className="btn btn-sm btn-primary" disabled={diffBusy} onClick={() => runDiffWorkspace(baseCode, targetCode)}>
                  {diffBusy ? 'Đang đối chiếu...' : 'Đối chiếu lại'}
                </button>
              </div>
              <div className="toolbar-group">
                <input
                  className="input"
                  placeholder="Tìm mã SKU, tên, tier..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <select className="select" value={changeFilter} onChange={(e) => setChangeFilter(e.target.value)}>
                  <option value="">Tất cả biến động</option>
                  <option value="EXTREME_VARIANCE">EXTREME_VARIANCE (&gt;=25%)</option>
                  <option value="CHANGED">CHANGED</option>
                  <option value="ADDED">ADDED</option>
                  <option value="REMOVED">REMOVED</option>
                  <option value="UNCHANGED">UNCHANGED</option>
                </select>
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
                    <th className="num">Giá gốc ({baseCode})</th>
                    <th className="num">Giá đích ({targetCode})</th>
                    <th className="num">Chênh lệch</th>
                    <th className="num">%</th>
                    <th className="num">Giá vốn</th>
                    <th className="num">Giá sàn</th>
                    <th className="num">Biên đích</th>
                    <th>Guardrail</th>
                    <th>Biến động</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredDiffRows.length === 0 ? (
                    <tr><td colSpan={13} style={{ textAlign: 'center', padding: 20, color: 'var(--muted)' }}>Không có dòng đối chiếu nào khớp bộ lọc.</td></tr>
                  ) : filteredDiffRows.map((r) => {
                    const isSel = focusRow && r.rowKey === focusRow.rowKey;
                    return (
                      <tr
                        key={r.rowKey}
                        style={{ cursor: 'pointer', background: isSel ? '#ecfdf5' : undefined }}
                        onClick={() => {
                          setSelectedKey(r.rowKey);
                          setSearchParams({ sku: r.itemCode, tier: r.tier });
                        }}
                      >
                        <td className="mono"><strong>{r.itemCode}</strong></td>
                        <td>{r.skuName}</td>
                        <td><span className="badge badge-info">{r.tier}</span></td>
                        <td className="num">{r.minQty}</td>
                        <td className="num">{r.basePriceVnd != null ? fmtVnd(r.basePriceVnd) : '—'}</td>
                        <td className="num"><strong>{r.targetPriceVnd != null ? fmtVnd(r.targetPriceVnd) : '—'}</strong></td>
                        <td className="num" style={{ color: r.deltaVnd < 0 ? 'var(--danger)' : r.deltaVnd > 0 ? 'var(--ok)' : 'var(--muted)' }}>
                          {r.deltaVnd != null ? fmtVnd(r.deltaVnd) : '—'}
                        </td>
                        <td className="num">{r.deltaPct != null ? fmtPct(r.deltaPct) : '—'}</td>
                        <td className="num">{r.landedCostVnd != null ? fmtVnd(r.landedCostVnd) : '—'}</td>
                        <td className="num">{r.floorPriceVnd != null ? fmtVnd(r.floorPriceVnd) : '—'}</td>
                        <td className="num" style={{ fontWeight: 700, color: r.targetMarginPct != null && r.targetMarginPct < 8 ? 'var(--danger)' : 'var(--ok)' }}>
                          {r.targetMarginPct != null ? fmtPct(r.targetMarginPct) : '—'}
                        </td>
                        <td>{guardrailBadge(r.guardrailStatus)}</td>
                        <td>{changeBadge(r.changeType)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        <>
          {/* Import Batch KPIs */}
          <div className="kpi-grid" style={{ marginBottom: 0 }}>
            <div className="kpi-card">
              <div className="kpi-label">Tổng dòng CSV kiểm định</div>
              <div className="kpi-value">{importStats.total}</div>
              <div className="kpi-sub">Đích: {importTargetCode || 'Chưa chọn'}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Dòng Hợp lệ (VALID)</div>
              <div className="kpi-value" style={{ color: 'var(--ok)' }}>{importStats.valid}</div>
              <div className="kpi-sub">Sẵn sàng ghi vào Draft</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Cảnh báo biên / Fat-Finger</div>
              <div className="kpi-value" style={{ color: importStats.warn > 0 ? 'var(--warn)' : 'var(--text)' }}>{importStats.warn}</div>
              <div className="kpi-sub">Lệch &gt;=25% hoặc biên &lt;8%</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Dòng Lỗi / Bị chặn</div>
              <div className="kpi-value" style={{ color: importStats.invalid > 0 ? 'var(--danger)' : 'var(--ok)' }}>{importStats.invalid}</div>
              <div className="kpi-sub">Cần sửa trước khi nạp</div>
            </div>
          </div>

          {/* Import Controls & CSV Editor */}
          <div className="card">
            <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>
              Cấu hình &amp; Chỉnh sửa Lô Import CSV (Đích: {importTargetCode || '—'})
            </div>
            <form onSubmit={handleExecuteImport} className="form-grid">
              <div className="field">
                <label>Bảng giá Đích (Draft)</label>
                <select className="select" value={importTargetCode} onChange={(e) => setImportTargetCode(e.target.value)}>
                  {lists.length === 0 && <option value="">-- Đang tải bảng giá Draft --</option>}
                  {lists.map((l) => (
                    <option key={l.code} value={l.code}>{l.code} — {l.name} ({l.status})</option>
                  ))}
                </select>
              </div>
              <div className="field" style={{ justifyContent: 'flex-end' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input type="checkbox" checked={confirmExtreme} onChange={(e) => setConfirmExtreme(e.target.checked)} />
                  Cho phép biến động &gt;= 25% (Anti-Fat-Finger Override)
                </label>
              </div>
              <div className="field full">
                <label>Dữ liệu CSV (ItemCode,Tier,Price,UomCode,MinQty)</label>
                <textarea
                  className="textarea mono"
                  rows={6}
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                />
              </div>
              <div className="field full" style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                <button type="submit" className="btn btn-primary" disabled={importing}>
                  {importing ? 'Đang thực thi Import...' : `Thực thi Import (${importStats.total} dòng)`}
                </button>
                {importTargetCode && (
                  <button type="button" className="btn" onClick={() => navigate(`/pricelists/${encodeURIComponent(importTargetCode)}`)}>
                    Mở Bảng giá {importTargetCode} →
                  </button>
                )}
              </div>
            </form>

            {importResult && (
              <div className={`alert-banner ${importResult.failed > 0 ? 'alert-warn' : 'alert-ok'}`} style={{ marginTop: 12, marginBottom: 0 }}>
                <strong>Kết quả Thực thi Server ({importResult.priceListCode}): Thành công {importResult.imported} dòng · Thất bại {importResult.failed} dòng</strong>
              </div>
            )}
          </div>

          {/* Full Column Import Validation Table */}
          <div className="card">
            <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>
              Chi tiết Kiểm định từng Dòng Import ({importValidationRows.length} dòng)
            </div>
            <div className="table-wrap">
              <table className="data-table" data-no-row-detail="true">
                <thead>
                  <tr>
                    <th className="num">Dòng</th>
                    <th>SKU</th>
                    <th>Tên hàng hóa</th>
                    <th>Tier</th>
                    <th>ĐVT</th>
                    <th className="num">MOQ</th>
                    <th className="num">Giá hiện tại</th>
                    <th className="num">Giá Import</th>
                    <th className="num">Chênh lệch %</th>
                    <th className="num">Giá vốn</th>
                    <th className="num">Biên ước tính</th>
                    <th>Trạng thái</th>
                    <th>Ghi chú kiểm định</th>
                  </tr>
                </thead>
                <tbody>
                  {importValidationRows.length === 0 ? (
                    <tr><td colSpan={13} style={{ textAlign: 'center', padding: 20, color: 'var(--muted)' }}>Chưa có dòng dữ liệu CSV nào để kiểm định.</td></tr>
                  ) : importValidationRows.map((r) => (
                    <tr key={`${r.lineNo}-${r.itemCode}-${r.tier}`}>
                      <td className="num mono">{r.lineNo}</td>
                      <td className="mono"><strong>{r.itemCode || '—'}</strong></td>
                      <td>{r.skuName}</td>
                      <td><span className="badge badge-info">{r.tier}</span></td>
                      <td className="mono">{r.uomCode}</td>
                      <td className="num">{r.minQty}</td>
                      <td className="num">{r.oldPrice != null ? fmtVnd(r.oldPrice) : 'Mới'}</td>
                      <td className="num"><strong>{Number.isFinite(r.price) ? fmtVnd(r.price) : 'Lỗi'}</strong></td>
                      <td className="num" style={{ color: r.extremeFlag ? 'var(--danger)' : undefined }}>
                        {r.deltaPct != null ? fmtPct(r.deltaPct) : '—'}
                      </td>
                      <td className="num">{r.landedCostVnd != null ? fmtVnd(r.landedCostVnd) : '—'}</td>
                      <td className="num" style={{ fontWeight: 700, color: r.estMarginPct != null && r.estMarginPct < 8 ? 'var(--danger)' : 'var(--ok)' }}>
                        {r.estMarginPct != null ? fmtPct(r.estMarginPct) : '—'}
                      </td>
                      <td>
                        <span className={`badge ${r.status === 'VALID' ? 'badge-ok' : r.status === 'WARNING' ? 'badge-warn' : 'badge-danger'}`}>
                          {r.status}
                        </span>
                      </td>
                      <td style={{ fontSize: 12, color: r.issues.length > 0 ? 'var(--danger)' : 'var(--ok)' }}>
                        {r.issues.length > 0 ? r.issues.join(' · ') : 'Đạt chuẩn kiểm định'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
