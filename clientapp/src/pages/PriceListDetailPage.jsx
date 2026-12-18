import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { apiFetch, downloadBinary, exportTablePdf, exportTableXlsx, fmtDate, fmtDateInput, fmtPct, fmtVnd } from '../api';
import { useVinaPageExport } from '../vinacore-ui';
import { statusBadgeClass } from './OverviewPage';

const STATE_STEPS = ['Draft', 'MarginSimulated', 'PendingApproval', 'Active', 'Scheduled', 'Expired'];

function guardrailBadge(status) {
  if (status === 'Pass') return <span className="badge badge-ok">Pass</span>;
  if (status === 'Warning') return <span className="badge badge-warn">Warning</span>;
  if (status === 'FloorBreach' || status === 'CriticalLoss') return <span className="badge badge-danger">{status}</span>;
  return <span className="badge badge-muted">{status || 'Unknown'}</span>;
}

export default function PriceListDetailPage({ toast }) {
  const { code } = useParams();
  const navigate = useNavigate();
  const isNewMode = !code || code === 'new';

  const [tab, setTab] = useState('grid');
  const [detail, setDetail] = useState(null);
  const [lists, setLists] = useState([]);
  const [skus, setSkus] = useState([]);
  const [tiers, setTiers] = useState([]);
  const [channels, setChannels] = useState([]);
  const [matrix, setMatrix] = useState([]);
  const [outbox, setOutbox] = useState({ items: [], totalCount: 0 });
  const [audit, setAudit] = useState({ items: [], totalCount: 0 });
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  // New price list form (/pricelists/new)
  const [newForm, setNewForm] = useState({
    code: '',
    name: '',
    listType: 'Base',
    channelCode: '',
    customerTierCode: '',
    taxIncluded: true,
    priority: 100,
    effectiveFrom: fmtDateInput(new Date()),
    effectiveTo: ''
  });
  const [creating, setCreating] = useState(false);

  // Tab 1: SKU Grid + Draft item add/edit
  const [detailSearch, setDetailSearch] = useState('');
  const [guardFilter, setGuardFilter] = useState('');
  const [detailPage, setDetailPage] = useState(1);
  const [detailPageSize, setDetailPageSize] = useState(15);
  const [guardrailBlockError, setGuardrailBlockError] = useState(null);
  const [itemForm, setItemForm] = useState({
    itemCode: '',
    tier: 'Default',
    minQty: 1,
    price: '',
    confirmExtremeVariance: false
  });

  // Tab 2: Embedded Margin & Channel Fee Simulator
  const [simForm, setSimForm] = useState({
    itemCode: '',
    channelCode: 'TIKTOK',
    customerTierCode: 'Default',
    qty: 1,
    promoPct: 0,
    promoFixedVnd: 0,
    customUnitPriceVnd: ''
  });
  const [simRes, setSimRes] = useState(null);
  const [simBusy, setSimBusy] = useState(false);

  // Tab 3: Approval & Version Diff
  const [baseCompareCode, setBaseCompareCode] = useState('');
  const [diffRows, setDiffRows] = useState([]);
  const [diffBusy, setDiffBusy] = useState(false);
  const [rejectReason, setRejectReason] = useState('Cần điều chỉnh giá bán trên ngưỡng giá sàn');

  async function loadCore() {
    setLoading(true);
    setErr('');
    try {
      const [plRes, skuRes, tierRes, chRes] = await Promise.all([
        apiFetch('/api/spa/pricelists'),
        apiFetch('/api/v2/masters/product-costs?page=1&pageSize=100'),
        apiFetch('/api/v2/masters/customer-tiers?page=1&pageSize=100'),
        apiFetch('/api/v2/masters/channel-fees?page=1&pageSize=50')
      ]);
      const allLists = plRes.items || [];
      setLists(allLists);
      setSkus(skuRes.items || []);
      setTiers(tierRes.items || []);
      setChannels(chRes.items || []);

      if (isNewMode) {
        setDetail(null);
        setLoading(false);
        return;
      }

      const [detRes, mtxRes, obRes, auRes] = await Promise.all([
        apiFetch(`/api/spa/pricelists/${encodeURIComponent(code)}/items`),
        apiFetch('/api/v2/approval-matrix').catch(() => []),
        apiFetch('/api/v2/repricing/outbox?page=1&pageSize=30').catch(() => ({ items: [], totalCount: 0 })),
        apiFetch(`/api/v2/reports/audit?search=${encodeURIComponent(code)}&page=1&pageSize=50`).catch(() => ({ items: [], totalCount: 0 }))
      ]);

      setDetail(detRes);
      setMatrix(Array.isArray(mtxRes) ? mtxRes : (mtxRes?.items || []));
      setOutbox(obRes || { items: [], totalCount: 0 });
      setAudit(auRes || { items: [], totalCount: 0 });

      const firstItem = detRes?.items?.[0];
      if (firstItem) {
        setSimForm((prev) => ({
          ...prev,
          itemCode: prev.itemCode || firstItem.itemCode,
          channelCode: detRes.channelCode || prev.channelCode || 'TIKTOK',
          customerTierCode: firstItem.tier || prev.customerTierCode || 'Default',
          customUnitPriceVnd: prev.customUnitPriceVnd || String(firstItem.price || '')
        }));
      }

      const otherBase = allLists.find((x) => x.code !== detRes.list && x.status === 'Active')
        || allLists.find((x) => x.code !== detRes.list)
        || allLists[0];
      if (otherBase) {
        setBaseCompareCode((prev) => prev || otherBase.code);
      }
    } catch (e) {
      setErr(e.message || 'Không tải được dữ liệu bảng giá.');
      toast?.(e.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadCore();
  }, [code]);

  async function runDiff(baseC = baseCompareCode, targetC = detail?.list) {
    if (!baseC || !targetC) return;
    setDiffBusy(true);
    try {
      const r = await apiFetch(`/api/v2/pricelists/diff?baseCode=${encodeURIComponent(baseC)}&targetCode=${encodeURIComponent(targetC)}`);
      setDiffRows(r.items || []);
    } catch (e) {
      toast?.(e.message, 'error');
    } finally {
      setDiffBusy(false);
    }
  }

  useEffect(() => {
    if (!isNewMode && detail?.list && baseCompareCode) {
      runDiff(baseCompareCode, detail.list);
    }
  }, [baseCompareCode, detail?.list, isNewMode]);

  async function runSimulator(e, overridePayload = null) {
    if (e) e.preventDefault();
    const src = overridePayload || simForm;
    if (!src.itemCode) return;
    setSimBusy(true);
    try {
      const res = await apiFetch('/api/v2/simulator/calculate', {
        method: 'POST',
        body: JSON.stringify({
          itemCode: src.itemCode,
          channelCode: src.channelCode || 'TIKTOK',
          customerTierCode: src.customerTierCode || 'Default',
          qty: Number(src.qty) || 1,
          promoPct: Number(src.promoPct) || 0,
          promoFixedVnd: Number(src.promoFixedVnd) || 0,
          customUnitPriceVnd: src.customUnitPriceVnd ? Number(src.customUnitPriceVnd) : null
        })
      });
      setSimRes(res);
    } catch (err2) {
      toast?.(err2.message, 'error');
    } finally {
      setSimBusy(false);
    }
  }

  useEffect(() => {
    if (tab === 'simulator' && simForm.itemCode && !simRes) {
      runSimulator();
    }
  }, [tab, simForm.itemCode]);

  async function handleCreateList(e) {
    e.preventDefault();
    setCreating(true);
    try {
      const targetCode = newForm.code.trim().toUpperCase();
      await apiFetch('/api/spa/pricelists', {
        method: 'POST',
        body: JSON.stringify({
          code: targetCode,
          name: newForm.name.trim(),
          listType: newForm.listType,
          channelCode: newForm.channelCode || null,
          customerTierCode: newForm.customerTierCode || null,
          taxIncluded: newForm.taxIncluded,
          priority: Number(newForm.priority) || 100,
          effectiveFrom: newForm.effectiveFrom,
          effectiveTo: newForm.effectiveTo || null
        })
      });
      toast?.(`Đã tạo bảng giá nháp ${targetCode}`, 'ok');
      navigate(`/pricelists/${encodeURIComponent(targetCode)}`, { replace: true });
    } catch (err2) {
      toast?.(err2.message, 'error');
    } finally {
      setCreating(false);
    }
  }

  async function handleSetPrice(e) {
    e.preventDefault();
    if (!detail) return;
    try {
      await apiFetch(`/api/spa/pricelists/${encodeURIComponent(detail.list)}/items`, {
        method: 'POST',
        body: JSON.stringify({
          itemCode: itemForm.itemCode,
          tier: itemForm.tier,
          minQty: Number(itemForm.minQty) || 1,
          price: Number(itemForm.price),
          confirmExtremeVariance: itemForm.confirmExtremeVariance
        })
      });
      toast?.('Đã cập nhật đơn giá & tính toán biên lợi nhuận.', 'ok');
      setItemForm((prev) => ({ ...prev, price: '', confirmExtremeVariance: false }));
      await loadCore();
    } catch (err2) {
      toast?.(err2.message, 'error');
    }
  }

  async function handleDeleteItem(it) {
    if (!detail) return;
    try {
      await apiFetch(
        `/api/spa/pricelists/${encodeURIComponent(detail.list)}/items/${encodeURIComponent(it.itemCode)}/${encodeURIComponent(it.tier)}?minQty=${it.minQty}`,
        { method: 'DELETE' }
      );
      toast?.(`Đã xóa dòng ${it.itemCode} (${it.tier})`, 'ok');
      await loadCore();
    } catch (err2) {
      toast?.(err2.message, 'error');
    }
  }

  async function runStateAction(action, body = {}) {
    if (!detail) return;
    setGuardrailBlockError(null);
    try {
      const res = await apiFetch(
        `/api/v2/pricelists/${encodeURIComponent(detail.list)}/${action}`,
        { method: 'POST', body: JSON.stringify(body) }
      );
      toast?.(`Thao tác ${action} thành công → ${res.status}`, 'ok');
      await loadCore();
    } catch (err2) {
      if (err2.status === 422 || err2.data?.details) {
        setGuardrailBlockError(err2.message);
      }
      toast?.(err2.message, 'error');
    }
  }

  async function handleClone() {
    if (!detail) return;
    const newCode = window.prompt(`Nhập mã bảng giá nháp mới (nhân bản từ ${detail.list}):`, `${detail.list}-COPY`);
    if (!newCode) return;
    try {
      await apiFetch(`/api/spa/pricelists/${encodeURIComponent(detail.list)}/clone`, {
        method: 'POST',
        body: JSON.stringify({ newCode, effectiveFrom: fmtDateInput(new Date()), effectiveTo: null })
      });
      toast?.(`Đã nhân bản sang ${newCode.toUpperCase()}`, 'ok');
      navigate(`/pricelists/${encodeURIComponent(newCode.toUpperCase())}`);
    } catch (err2) {
      toast?.(err2.message, 'error');
    }
  }

  async function dispatchOutbox(id) {
    try {
      await apiFetch(`/api/v2/repricing/outbox/${id}/dispatch`, { method: 'POST' });
      toast?.(`Đã đẩy sự kiện đồng bộ Outbox #${id} sang kênh bán.`, 'ok');
      await loadCore();
    } catch (err2) {
      toast?.(err2.message, 'error');
    }
  }

  async function sendToDealDesk() {
    if (!simRes) return;
    try {
      const r = await apiFetch('/api/v2/overrides', {
        method: 'POST',
        body: JSON.stringify({
          customerName: `Ngoại lệ từ Bảng giá ${detail?.list || ''}`,
          customerTierCode: simRes.customerTierCode,
          channelCode: simRes.channelCode,
          itemCode: simRes.itemCode,
          qty: simRes.qty,
          standardPriceVnd: simRes.baseListPriceVnd,
          requestedPriceVnd: simRes.finalCustomerPriceVnd,
          reasonCode: 'SIMULATOR_ESCALATION',
          competitorQuoteNote: `Đề xuất từ Workspace ${detail?.list} (Biên ${simRes.netMarginPct}%)`
        })
      });
      toast?.(`Đã gửi Deal Desk ${r.overrideCode} (${r.status})`, 'ok');
    } catch (err2) {
      toast?.(err2.message, 'error');
    }
  }

  const detailItemsFiltered = useMemo(() => {
    const items = detail?.items || [];
    const q = detailSearch.trim().toLowerCase();
    return items.filter((x) => {
      if (guardFilter && x.guardrailStatus !== guardFilter) return false;
      if (!q) return true;
      return (
        x.itemCode.toLowerCase().includes(q) ||
        (x.skuName || '').toLowerCase().includes(q) ||
        (x.tier || '').toLowerCase().includes(q)
      );
    });
  }, [detail, detailSearch, guardFilter]);

  const detailTotalPages = Math.max(1, Math.ceil(detailItemsFiltered.length / detailPageSize));
  const detailSlice = detailItemsFiltered.slice((detailPage - 1) * detailPageSize, detailPage * detailPageSize);

  const avgMargin = useMemo(() => {
    const arr = detail?.items || [];
    if (!arr.length) return 0;
    return arr.reduce((s, x) => s + Number(x.netMarginPct || 0), 0) / arr.length;
  }, [detail]);

  const breachCount = useMemo(() => (detail?.items || []).filter((x) => x.guardrailStatus === 'FloorBreach' || x.guardrailStatus === 'CriticalLoss').length, [detail]);
  const warnCount = useMemo(() => (detail?.items || []).filter((x) => x.guardrailStatus === 'Warning').length, [detail]);

  useVinaPageExport({
    title: isNewMode ? 'Tạo Bảng giá Nháp Mới' : `Chi tiết Bảng giá ${detail?.list || code}`,
    onExportExcel: !isNewMode && detail ? () => exportTableXlsx(
      `Chi tiết Bảng giá ${detail.list} (${detail.status})`,
      detail.list,
      ['SKU', 'Tên hàng hóa', 'Hạng / Kênh', 'MOQ', 'Đơn giá', 'Giá vốn', 'Giá sàn', 'Biên ròng %', 'Guardrail'],
      (detail.items || []).map((it) => [it.itemCode, it.skuName, it.tier, String(it.minQty), String(it.price), String(it.landedCostSnapshot), String(it.floorPriceVnd), String(it.netMarginPct), it.guardrailStatus]),
      `bang-gia-${detail.list}`
    ) : undefined,
    onExportPdf: !isNewMode && detail ? () => exportTablePdf(
      `CHI TIẾT BẢNG GIÁ ${detail.list}`,
      `Trạng thái: ${detail.status} · Tổng ${(detail.items || []).length} dòng SKU · Biên TB ${fmtPct(avgMargin)}`,
      ['SKU', 'Tên hàng hóa', 'Hạng', 'MOQ', 'Đơn giá', 'Giá sàn', 'Biên %', 'Guardrail'],
      (detail.items || []).map((it) => [it.itemCode, it.skuName, it.tier, String(it.minQty), fmtVnd(it.price), fmtVnd(it.floorPriceVnd), fmtPct(it.netMarginPct), it.guardrailStatus]),
      true,
      `bang-gia-${detail.list}`
    ) : undefined
  }, [isNewMode, detail, code, avgMargin]);

  // ========================= CREATE FULL-PAGE (/pricelists/new) =========================
  if (isNewMode) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div className="card">
          <div className="toolbar">
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                <button type="button" className="btn btn-sm" onClick={() => navigate('/pricelists')}>← Danh sách Bảng giá</button>
                <span className="badge badge-info">Draft Workspace</span>
              </div>
              <div style={{ fontSize: 18, fontWeight: 800 }}>Khởi tạo Bảng giá Nháp Mới (Multi-Tier Price List)</div>
              <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>
                Thiết lập phạm vi kênh bán, loại chính sách, độ ưu tiên và thời hạn hiệu lực trước khi nạp lưới SKU &amp; chạy Margin Guardrail
              </div>
            </div>
          </div>

          <form onSubmit={handleCreateList} className="form-grid" style={{ marginTop: 12 }}>
            <div className="field">
              <label>Mã bảng giá *</label>
              <input className="input mono" required value={newForm.code} onChange={(e) => setNewForm({ ...newForm, code: e.target.value })} placeholder="VD: PL-TIKTOK-2026-Q3" />
            </div>
            <div className="field">
              <label>Loại bảng giá</label>
              <select className="select" value={newForm.listType} onChange={(e) => setNewForm({ ...newForm, listType: e.target.value })}>
                <option value="Base">Base (Bảng giá cơ sở)</option>
                <option value="Channel">Channel (Theo kênh bán)</option>
                <option value="Promo">Promo (Chiến dịch khuyến mãi)</option>
                <option value="Contract">Contract (Hợp đồng B2B)</option>
              </select>
            </div>
            <div className="field full">
              <label>Tên chính sách giá *</label>
              <input className="input" required value={newForm.name} onChange={(e) => setNewForm({ ...newForm, name: e.target.value })} placeholder="VD: Bảng giá Chiến dịch TikTok Shop Quý 3/2026" />
            </div>
            <div className="field">
              <label>Kênh áp dụng (Trống = Toàn kênh Omni)</label>
              <select className="select" value={newForm.channelCode} onChange={(e) => setNewForm({ ...newForm, channelCode: e.target.value })}>
                <option value="">Omni (Toàn kênh)</option>
                <option value="SHOWROOM">SHOWROOM</option>
                <option value="TIKTOK">TIKTOK</option>
                <option value="SHOPEE">SHOPEE</option>
                <option value="LAZADA">LAZADA</option>
                <option value="B2B">B2B</option>
                <option value="DEALER">DEALER</option>
              </select>
            </div>
            <div className="field">
              <label>Hạng khách hàng mặc định (Tùy chọn)</label>
              <select className="select" value={newForm.customerTierCode} onChange={(e) => setNewForm({ ...newForm, customerTierCode: e.target.value })}>
                <option value="">Tất cả hạng khách hàng</option>
                {tiers.map((t) => <option key={t.tierCode} value={t.tierCode}>{t.tierCode} — {t.tierName}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Độ ưu tiên áp dụng (Priority)</label>
              <input className="input" type="number" value={newForm.priority} onChange={(e) => setNewForm({ ...newForm, priority: e.target.value })} />
            </div>
            <div className="field">
              <label>Chế độ Thuế GTGT</label>
              <select className="select" value={newForm.taxIncluded ? '1' : '0'} onChange={(e) => setNewForm({ ...newForm, taxIncluded: e.target.value === '1' })}>
                <option value="1">Giá đã bao gồm VAT (Tax Included)</option>
                <option value="0">Giá chưa bao gồm VAT (Tax Excluded)</option>
              </select>
            </div>
            <div className="field">
              <label>Hiệu lực từ ngày *</label>
              <input className="input" type="date" required value={newForm.effectiveFrom} onChange={(e) => setNewForm({ ...newForm, effectiveFrom: e.target.value })} />
            </div>
            <div className="field">
              <label>Hiệu lực đến ngày (Để trống = Vô thời hạn)</label>
              <input className="input" type="date" value={newForm.effectiveTo} onChange={(e) => setNewForm({ ...newForm, effectiveTo: e.target.value })} />
            </div>
            <div className="field full" style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
              <button type="button" className="btn" onClick={() => navigate('/pricelists')}>Hủy bỏ</button>
              <button type="submit" className="btn btn-primary" disabled={creating}>
                {creating ? 'Đang khởi tạo...' : 'Tạo Bảng giá Nháp & Mở Lưới SKU →'}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  if (loading && !detail) {
    return <div className="card" style={{ color: 'var(--muted)' }}>Đang tải không gian làm việc bảng giá {code}...</div>;
  }

  if (err || !detail) {
    return (
      <div className="card">
        <div className="alert-banner alert-danger">{err || `Không tìm thấy bảng giá ${code}.`}</div>
        <button type="button" className="btn btn-sm" onClick={() => navigate('/pricelists')}>← Quay lại Danh sách Bảng giá</button>
      </div>
    );
  }

  const verdict = simRes?.guardrail?.verdict;
  const verdictClass = verdict === 'PASS' ? 'alert-ok' : verdict === 'WARNING' ? 'alert-warn' : 'alert-danger';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Header & Lifecycle Stepper */}
      <div className="card">
        <div className="toolbar" style={{ alignItems: 'flex-start' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
              <button type="button" className="btn btn-sm" onClick={() => navigate('/pricelists')}>← Danh sách Bảng giá</button>
              <span className="badge badge-info mono">{detail.list}</span>
              <span className={statusBadgeClass(detail.status)}>{detail.status}</span>
              <span className="badge badge-muted">{detail.channelCode || 'Omni Toàn kênh'}</span>
              <span className="badge badge-muted">{detail.taxIncluded ? 'Giá gồm VAT' : 'Giá chưa VAT'}</span>
            </div>
            <div style={{ fontSize: 19, fontWeight: 800 }}>{detail.list} — {detail.name}</div>
            <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 3 }}>
              Người tạo: <strong>{detail.createdBy}</strong>
              {detail.approvedBy ? <> · Người phê duyệt: <strong>{detail.approvedBy}</strong></> : null}
              {' '}· Tổng <strong>{(detail.items || []).length}</strong> dòng SKU
            </div>
          </div>

          <div className="toolbar-group">
            <button type="button" className="btn btn-sm" onClick={handleClone}>Nhân bản</button>
            {(detail.status === 'Draft' || detail.status === 'MarginSimulated' || detail.status === 'Rejected') && (
              <>
                <button type="button" className="btn btn-sm" onClick={() => runStateAction('simulate')}>
                  1. Mô phỏng Biên (Simulate)
                </button>
                <button type="button" className="btn btn-sm btn-warn" onClick={() => runStateAction('submit')}>
                  2. Trình duyệt (Submit)
                </button>
              </>
            )}
            {(detail.status === 'PendingApproval' || detail.status === 'MarginSimulated') && (
              <>
                <button type="button" className="btn btn-sm btn-primary" onClick={() => runStateAction('approve', { activateNow: true })}>
                  3. Duyệt &amp; Kích hoạt (Active)
                </button>
                <button type="button" className="btn btn-sm btn-danger" onClick={() => runStateAction('reject', { reason: rejectReason })}>
                  Từ chối về Draft
                </button>
              </>
            )}
            {detail.status === 'Active' && (
              <button type="button" className="btn btn-sm btn-danger" onClick={() => runStateAction('suspend', { reason: 'Đóng băng khẩn cấp', rollbackPrevious: true })}>
                Đóng băng &amp; Rollback
              </button>
            )}
            {(detail.status === 'Expired' || detail.status === 'Suspended' || detail.status === 'Draft') && (
              <button type="button" className="btn btn-sm" onClick={() => runStateAction('archive')}>
                Lưu trữ (Archive)
              </button>
            )}
          </div>
        </div>

        <div className="state-stepper">
          {STATE_STEPS.map((st) => (
            <span key={st} className={`step-chip${detail.status === st ? ' current' : ''}`}>{st}</span>
          ))}
        </div>

        {guardrailBlockError && (
          <div className="alert-banner alert-danger" style={{ marginTop: 10 }}>
            <strong>Margin Floor Guardrail Block:</strong> {guardrailBlockError}
          </div>
        )}
      </div>

      {/* KPI Cards */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Tổng số dòng SKU</div>
          <div className="kpi-value">{(detail.items || []).length}</div>
          <div className="kpi-sub">Phạm vi: {detail.channelCode || 'Toàn kênh Omni'}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Biên LN ròng Trung bình</div>
          <div className="kpi-value" style={{ color: avgMargin < 10 ? 'var(--danger)' : 'var(--primary)' }}>{fmtPct(avgMargin)}</div>
          <div className="kpi-sub">Sau phí sàn, RTO &amp; thuế VAT</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Vi phạm Giá sàn (Guardrail)</div>
          <div className="kpi-value" style={{ color: breachCount > 0 ? 'var(--danger)' : 'var(--ok)' }}>{breachCount}</div>
          <div className="kpi-sub">Cảnh báo Warning: {warnCount} SKU</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Đồng bộ Outbox &amp; Audit</div>
          <div className="kpi-value">{(audit.items || []).length}</div>
          <div className="kpi-sub">Outbox hàng đợi: {(outbox.items || []).length} sự kiện</div>
        </div>
      </div>

      {/* 4 Tabs */}
      <div className="card">
        <div className="tabs-row">
          <button type="button" className={`tab-btn${tab === 'grid' ? ' active' : ''}`} onClick={() => setTab('grid')}>
            1. Lưới Đơn giá SKU &amp; Guardrail Biên LN ({(detail.items || []).length})
          </button>
          <button type="button" className={`tab-btn${tab === 'simulator' ? ' active' : ''}`} onClick={() => setTab('simulator')}>
            2. Mô phỏng Biên &amp; Phí Kênh
          </button>
          <button type="button" className={`tab-btn${tab === 'approval' ? ' active' : ''}`} onClick={() => setTab('approval')}>
            3. Phê duyệt &amp; So sánh Phiên bản
          </button>
          <button type="button" className={`tab-btn${tab === 'outbox' ? ' active' : ''}`} onClick={() => setTab('outbox')}>
            4. Đồng bộ Outbox &amp; PriceAuditLog
          </button>
        </div>

        {/* TAB 1: SKU Price Grid & Margin Guardrail */}
        {tab === 'grid' && (
          <div>
            {detail.status === 'Draft' && (
              <form onSubmit={handleSetPrice} className="card" style={{ background: '#f8fafc', marginBottom: 14 }}>
                <div style={{ fontWeight: 700, marginBottom: 8 }}>Thêm / Cập nhật Đơn giá trong Bảng giá Nháp</div>
                <div className="form-grid" style={{ gridTemplateColumns: '2fr 1.5fr 0.7fr 1.2fr auto' }}>
                  <select className="select" value={itemForm.itemCode} onChange={(e) => setItemForm({ ...itemForm, itemCode: e.target.value })} required>
                    <option value="">-- Chọn SKU --</option>
                    {skus.map((s) => (
                      <option key={s.itemCode} value={s.itemCode}>{s.itemCode} — {s.skuName} (Vốn: {fmtVnd(s.landedCostVnd)})</option>
                    ))}
                  </select>
                  <select className="select" value={itemForm.tier} onChange={(e) => setItemForm({ ...itemForm, tier: e.target.value })}>
                    {tiers.length === 0 && <option value="">-- Đang tải hạng --</option>}
                    {tiers.map((t) => <option key={t.tierCode} value={t.tierCode}>{t.tierCode} — {t.tierName}</option>)}
                  </select>
                  <input className="input" type="number" min="1" value={itemForm.minQty} onChange={(e) => setItemForm({ ...itemForm, minQty: e.target.value })} placeholder="MOQ" />
                  <input className="input" type="number" min="1" value={itemForm.price} onChange={(e) => setItemForm({ ...itemForm, price: e.target.value })} placeholder="Đơn giá (VND)" required />
                  <button type="submit" className="btn btn-primary">Lưu giá</button>
                </div>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 8, fontSize: 12 }}>
                  <input type="checkbox" checked={itemForm.confirmExtremeVariance} onChange={(e) => setItemForm({ ...itemForm, confirmExtremeVariance: e.target.checked })} />
                  Xác nhận nếu biến động &gt;35% (bỏ qua cảnh báo Anti-Fat-Finger)
                </label>
              </form>
            )}

            <div className="toolbar">
              <div className="toolbar-group">
                <input
                  className="input"
                  style={{ minWidth: 240 }}
                  placeholder="Lọc mã SKU, tên hàng hoặc Hạng..."
                  value={detailSearch}
                  onChange={(e) => { setDetailSearch(e.target.value); setDetailPage(1); }}
                />
                <select className="select" value={guardFilter} onChange={(e) => { setGuardFilter(e.target.value); setDetailPage(1); }}>
                  <option value="">Tất cả Guardrail</option>
                  <option value="Pass">Pass (Đạt chuẩn)</option>
                  <option value="Warning">Warning (Cảnh báo)</option>
                  <option value="FloorBreach">FloorBreach (Vi phạm sàn)</option>
                  <option value="CriticalLoss">CriticalLoss (Lỗ ròng)</option>
                </select>
              </div>
              <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                Hiển thị {detailSlice.length} / {detailItemsFiltered.length} dòng giá
              </div>
            </div>

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>SKU</th>
                    <th>Tên hàng hóa</th>
                    <th>Hạng / Kênh</th>
                    <th className="num">MOQ</th>
                    <th className="num">Đơn giá</th>
                    <th className="num">Giá vốn</th>
                    <th className="num">Giá sàn</th>
                    <th className="num">Biên ròng</th>
                    <th>Guardrail</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {detailSlice.map((it) => (
                    <tr key={`${it.itemCode}-${it.tier}-${it.minQty}`}>
                      <td className="mono"><strong>{it.itemCode}</strong></td>
                      <td>{it.skuName}</td>
                      <td><span className="badge badge-info">{it.tier}</span></td>
                      <td className="num">{it.minQty}{it.maxQty ? `–${it.maxQty}` : '+'}</td>
                      <td className="num"><strong>{fmtVnd(it.price)}</strong></td>
                      <td className="num">{fmtVnd(it.landedCostSnapshot)}</td>
                      <td className="num">{fmtVnd(it.floorPriceVnd)}</td>
                      <td className="num" style={{ fontWeight: 700, color: it.netMarginPct < 8 ? 'var(--danger)' : 'var(--ok)' }}>
                        {fmtPct(it.netMarginPct)}
                      </td>
                      <td>{guardrailBadge(it.guardrailStatus)}</td>
                      <td>
                        <div className="toolbar-group" style={{ flexWrap: 'nowrap' }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              const next = {
                                ...simForm,
                                itemCode: it.itemCode,
                                channelCode: detail.channelCode || simForm.channelCode || 'TIKTOK',
                                customerTierCode: it.tier || 'Default',
                                qty: it.minQty || 1,
                                customUnitPriceVnd: String(it.price || '')
                              };
                              setSimForm(next);
                              setTab('simulator');
                              runSimulator(null, next);
                            }}
                          >
                            Mô phỏng
                          </button>
                          {detail.status === 'Draft' && (
                            <button type="button" className="btn btn-sm btn-danger" onClick={() => handleDeleteItem(it)}>Xóa</button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {detailSlice.length === 0 && (
                    <tr><td colSpan={10} style={{ textAlign: 'center', padding: 20, color: 'var(--muted)' }}>Chưa có dòng đơn giá nào khớp bộ lọc.</td></tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="pagination-bar">
              <span>Trang {detailPage} / {detailTotalPages} · Tổng {detailItemsFiltered.length} dòng</span>
              <div className="toolbar-group">
                <select className="select" value={detailPageSize} onChange={(e) => { setDetailPageSize(Number(e.target.value)); setDetailPage(1); }}>
                  <option value={15}>15 dòng/trang</option>
                  <option value={25}>25 dòng/trang</option>
                  <option value={50}>50 dòng/trang</option>
                </select>
                <button type="button" className="btn btn-sm" disabled={detailPage <= 1} onClick={() => setDetailPage(detailPage - 1)}>← Trước</button>
                <button type="button" className="btn btn-sm" disabled={detailPage >= detailTotalPages} onClick={() => setDetailPage(detailPage + 1)}>Sau →</button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: Margin & Channel Fee Waterfall Simulator */}
        {tab === 'simulator' && (
          <div className="grid-2">
            <div className="card" style={{ marginBottom: 0 }}>
              <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}>Tham số Mô phỏng Biên LN &amp; Biểu phí Sàn 2026</div>
              <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 12 }}>
                Tính thác giá Waterfall cho SKU trong bảng giá {detail.list} sau khi trừ Phí cố định sàn, Thanh toán, Freeship, Affiliate, Thuế &amp; Hoàn hủy COD (RTO)
              </div>
              <form onSubmit={runSimulator} className="form-grid">
                <div className="field full">
                  <label>Sản phẩm (SKU)</label>
                  <select className="select" value={simForm.itemCode} onChange={(e) => setSimForm({ ...simForm, itemCode: e.target.value })}>
                    {skus.length === 0 && <option value="">-- Đang tải SKU --</option>}
                    {skus.map((s) => <option key={s.itemCode} value={s.itemCode}>{s.itemCode} — {s.skuName} (Vốn: {fmtVnd(s.landedCostVnd)})</option>)}
                  </select>
                </div>
                <div className="field">
                  <label>Kênh bán hàng</label>
                  <select className="select" value={simForm.channelCode} onChange={(e) => setSimForm({ ...simForm, channelCode: e.target.value })}>
                    {channels.length === 0 && <option value="">-- Đang tải kênh --</option>}
                    {channels.map((c) => <option key={c.channelCode} value={c.channelCode}>{c.channelCode} — {c.channelName}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label>Hạng khách hàng</label>
                  <select className="select" value={simForm.customerTierCode} onChange={(e) => setSimForm({ ...simForm, customerTierCode: e.target.value })}>
                    {tiers.length === 0 && <option value="">-- Đang tải hạng --</option>}
                    {tiers.map((t) => <option key={t.tierCode} value={t.tierCode}>{t.tierCode} — {t.tierName}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label>Số lượng (MOQ)</label>
                  <input className="input" type="number" min="1" value={simForm.qty} onChange={(e) => setSimForm({ ...simForm, qty: e.target.value })} />
                </div>
                <div className="field">
                  <label>Giá bán kiểm thử (VND)</label>
                  <input className="input" type="number" value={simForm.customUnitPriceVnd} onChange={(e) => setSimForm({ ...simForm, customUnitPriceVnd: e.target.value })} placeholder="Để trống = lấy giá Active" />
                </div>
                <div className="field">
                  <label>Khuyến mãi thêm (%)</label>
                  <input className="input" type="number" step="0.5" value={simForm.promoPct} onChange={(e) => setSimForm({ ...simForm, promoPct: e.target.value })} />
                </div>
                <div className="field">
                  <label>Voucher tiền mặt (VND/sp)</label>
                  <input className="input" type="number" value={simForm.promoFixedVnd} onChange={(e) => setSimForm({ ...simForm, promoFixedVnd: e.target.value })} />
                </div>
                <div className="field full">
                  <button type="submit" className="btn btn-primary" disabled={simBusy}>
                    {simBusy ? 'Đang tính Waterfall...' : 'Chạy Mô phỏng Biên & Phí Kênh'}
                  </button>
                </div>
              </form>
            </div>

            <div className="card" style={{ marginBottom: 0 }}>
              <div className="toolbar">
                <div>
                  <div style={{ fontSize: 15, fontWeight: 700 }}>Kết quả Price Waterfall &amp; Margin Guard</div>
                  <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                    {simRes ? `${simRes.itemCode} · ${simRes.channelName} · ${simRes.volumeBracketLabel}` : 'Chọn SKU và bấm Chạy Mô phỏng'}
                  </div>
                </div>
                {simRes && (
                  <span className={`badge ${verdict === 'PASS' ? 'badge-ok' : verdict === 'WARNING' ? 'badge-warn' : 'badge-danger'}`}>
                    Guardrail: {verdict}
                  </span>
                )}
              </div>

              {simRes ? (
                <>
                  <div className={`alert-banner ${verdictClass}`}>
                    <strong>{simRes.guardrail?.reason}</strong>
                    <div style={{ fontSize: 12, marginTop: 4 }}>
                      Sàn tối thiểu: {fmtPct(simRes.guardrail?.minFloorMarginPct)} · Cảnh báo: {fmtPct(simRes.guardrail?.warningMarginPct)} · Giá sàn: {fmtVnd(simRes.floorPriceVnd)}
                    </div>
                  </div>
                  <div className="table-wrap" style={{ marginBottom: 12 }}>
                    <table className="data-table">
                      <thead><tr><th>Thành phần Price Waterfall (1 sp)</th><th className="num">Giá trị (VND)</th></tr></thead>
                      <tbody>
                        <tr><td>Giá niêm yết gốc</td><td className="num">{fmtVnd(simRes.baseListPriceVnd)}</td></tr>
                        <tr><td>Chiết khấu Hạng / MOQ + Khuyến mãi</td><td className="num">-{fmtVnd((simRes.tierDiscountVnd || 0) + (simRes.promoDiscountVnd || 0))}</td></tr>
                        <tr><td><strong>Giá khách trả (VAT {simRes.vatRatePct}%)</strong></td><td className="num"><strong>{fmtVnd(simRes.finalCustomerPriceVnd)}</strong></td></tr>
                        <tr><td>Doanh thu thuần trước VAT</td><td className="num">{fmtVnd(simRes.netRevenueExVatVnd)}</td></tr>
                        <tr><td>Giá vốn nhập kho (Landed Cost)</td><td className="num">-{fmtVnd(simRes.landedCostVnd)}</td></tr>
                        <tr><td>Phí cố định sàn + TT + Freeship + Voucher</td><td className="num">-{fmtVnd((simRes.channelFees?.commissionVnd || 0) + (simRes.channelFees?.paymentFeeVnd || 0) + (simRes.channelFees?.freeshipVnd || 0) + (simRes.channelFees?.voucherXtraVnd || 0))}</td></tr>
                        <tr><td>Affiliate + Thuế sàn + PiShip + Đóng gói + RTO</td><td className="num">-{fmtVnd((simRes.channelFees?.affiliateVnd || 0) + (simRes.channelFees?.taxWithholdVnd || 0) + (simRes.channelFees?.piShipVnd || 0) + (simRes.channelFees?.packagingVnd || 0) + (simRes.channelFees?.expectedRtoVnd || 0))}</td></tr>
                        <tr>
                          <td><strong>Lợi nhuận ròng thực thu (Net Contribution)</strong></td>
                          <td className="num" style={{ color: simRes.netContributionVnd < 0 ? 'var(--danger)' : 'var(--ok)' }}>
                            <strong>{fmtVnd(simRes.netContributionVnd)} ({fmtPct(simRes.netMarginPct)})</strong>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  {verdict !== 'PASS' && (
                    <button type="button" className="btn btn-warn" onClick={sendToDealDesk}>
                      Gửi Đề nghị Ngoại lệ Giá lên Deal Desk
                    </button>
                  )}
                </>
              ) : (
                <div style={{ color: 'var(--muted)', padding: 16 }}>Bấm &quot;Chạy Mô phỏng Biên &amp; Phí Kênh&quot; để xem phân rã chi phí chi tiết.</div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: Approval & Version Diff */}
        {tab === 'approval' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="card" style={{ background: '#f8fafc', marginBottom: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 6 }}>Phê duyệt Vòng đời Bảng giá &amp; Ma trận Thẩm quyền</div>
              <div className="form-grid" style={{ gridTemplateColumns: '2fr auto' }}>
                <input
                  className="input"
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="Ghi chú phê duyệt hoặc lý do từ chối trả về Draft..."
                />
                <div className="toolbar-group">
                  {(detail.status === 'Draft' || detail.status === 'MarginSimulated' || detail.status === 'Rejected') && (
                    <>
                      <button type="button" className="btn btn-sm" onClick={() => runStateAction('simulate')}>1. Simulate</button>
                      <button type="button" className="btn btn-sm btn-warn" onClick={() => runStateAction('submit')}>2. Trình duyệt</button>
                    </>
                  )}
                  {(detail.status === 'PendingApproval' || detail.status === 'MarginSimulated') && (
                    <>
                      <button type="button" className="btn btn-sm btn-primary" onClick={() => runStateAction('approve', { activateNow: true })}>Duyệt &amp; Kích hoạt</button>
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => runStateAction('reject', { reason: rejectReason })}>Từ chối về Draft</button>
                    </>
                  )}
                </div>
              </div>
              {matrix.length > 0 && (
                <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {matrix.map((m) => (
                    <span key={m.matrixCode} className="badge badge-info">
                      {m.matrixCode} ({m.scopeChannel}): {fmtPct(m.minMarginPct)}–{fmtPct(m.maxMarginPct)} → {m.requiredLevel} (SLA {m.slaHours}h)
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div>
              <div className="toolbar">
                <div>
                  <div style={{ fontSize: 15, fontWeight: 700 }}>So sánh Biến động Phiên bản (Version Diff) với Bảng giá Gốc</div>
                  <div style={{ fontSize: 12, color: 'var(--muted)' }}>Phát hiện biến động đột biến &gt;= 25% (Anti-Fat-Finger), thêm mới/gỡ bỏ SKU trước khi phê duyệt</div>
                </div>
                <div className="toolbar-group">
                  <select className="select" value={baseCompareCode} onChange={(e) => setBaseCompareCode(e.target.value)}>
                    {lists.length === 0 && <option value="">-- Đang tải bảng giá --</option>}
                    {lists.map((l) => <option key={l.code} value={l.code}>Gốc: {l.code} ({l.status})</option>)}
                  </select>
                  <span>→</span>
                  <span className="badge badge-info mono">Đích: {detail.list}</span>
                  <button type="button" className="btn btn-sm btn-primary" disabled={diffBusy} onClick={() => runDiff(baseCompareCode, detail.list)}>
                    {diffBusy ? 'Đang so sánh...' : 'So sánh lại'}
                  </button>
                  {baseCompareCode && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => downloadBinary(`/api/v2/pricelists/diff/export.xlsx?baseCode=${encodeURIComponent(baseCompareCode)}&targetCode=${encodeURIComponent(detail.list)}`, `diff-${baseCompareCode}-vs-${detail.list}.xlsx`)}
                    >
                      Xuất Diff XLSX
                    </button>
                  )}
                </div>
              </div>

              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>SKU</th>
                      <th>Tier</th>
                      <th className="num">Giá {baseCompareCode || 'Gốc'}</th>
                      <th className="num">Giá {detail.list}</th>
                      <th className="num">Chênh lệch</th>
                      <th className="num">%</th>
                      <th className="num">Biên đích</th>
                      <th>Biến động</th>
                    </tr>
                  </thead>
                  <tbody>
                    {diffRows.slice(0, 30).map((r, i) => (
                      <tr key={`${r.itemCode}-${r.tier}-${i}`}>
                        <td className="mono"><strong>{r.itemCode}</strong></td>
                        <td>{r.tier}</td>
                        <td className="num">{r.basePriceVnd != null ? fmtVnd(r.basePriceVnd) : '—'}</td>
                        <td className="num"><strong>{r.targetPriceVnd != null ? fmtVnd(r.targetPriceVnd) : '—'}</strong></td>
                        <td className="num">{r.deltaVnd != null ? fmtVnd(r.deltaVnd) : '—'}</td>
                        <td className="num">{r.deltaPct != null ? fmtPct(r.deltaPct) : '—'}</td>
                        <td className="num">{r.targetMarginPct != null ? fmtPct(r.targetMarginPct) : '—'}</td>
                        <td>
                          <span className={`badge ${r.changeType === 'EXTREME_VARIANCE' ? 'badge-danger' : r.changeType === 'ADDED' || r.changeType === 'CHANGED' ? 'badge-warn' : r.changeType === 'REMOVED' ? 'badge-muted' : 'badge-ok'}`}>
                            {r.changeType}
                          </span>
                        </td>
                      </tr>
                    ))}
                    {diffRows.length === 0 && (
                      <tr><td colSpan={8} style={{ textAlign: 'center', padding: 18, color: 'var(--muted)' }}>Chưa có dữ liệu so sánh.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: Outbox Sync & PriceAuditLog */}
        {tab === 'outbox' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div>
              <div className="toolbar">
                <div>
                  <div style={{ fontSize: 15, fontWeight: 700 }}>Hàng đợi Đồng bộ Outbox sang Kênh bán / ERP ({(outbox.items || []).length})</div>
                  <div style={{ fontSize: 12, color: 'var(--muted)' }}>Đồng bộ giá Active sang Shopee, TikTok Shop, POS Showroom và ERP qua Transactional Outbox</div>
                </div>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Kênh / Đích</th>
                      <th>SKU / Bảng giá</th>
                      <th className="num">Giá đồng bộ</th>
                      <th>Trạng thái</th>
                      <th>Thời gian</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(outbox.items || []).map((ob) => (
                      <tr key={ob.id}>
                        <td className="mono">#{ob.id}</td>
                        <td><span className="badge badge-info">{ob.targetApp || ob.targetChannel || ob.channelCode || 'OMNI'}</span></td>
                        <td className="mono"><strong>{ob.itemCode || ob.priceListCode || detail.list}</strong></td>
                        <td className="num">{ob.newPriceVnd != null ? fmtVnd(ob.newPriceVnd) : '—'}</td>
                        <td><span className={`badge ${ob.status === 'Acked' || ob.status === 'Dispatched' || ob.status === 'Synced' ? 'badge-ok' : 'badge-warn'}`}>{ob.status}</span></td>
                        <td>{fmtDate(ob.dispatchedAt || ob.createdAt)}</td>
                        <td>
                          {ob.status !== 'Acked' && ob.status !== 'Dispatched' && ob.status !== 'Synced' ? (
                            <button type="button" className="btn btn-sm btn-primary" onClick={() => dispatchOutbox(ob.id)}>Dispatch ngay</button>
                          ) : <span style={{ fontSize: 12, color: 'var(--muted)' }}>Đã đồng bộ</span>}
                        </td>
                      </tr>
                    ))}
                    {(outbox.items || []).length === 0 && (
                      <tr><td colSpan={7} style={{ textAlign: 'center', padding: 18, color: 'var(--muted)' }}>Hàng đợi Outbox hiện đang trống.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>
                Sổ Nhật ký Kiểm toán PriceAuditLog — Bảng giá {detail.list} ({(audit.items || []).length})
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Thời gian</th>
                      <th>Hành động</th>
                      <th>SKU</th>
                      <th>Hạng</th>
                      <th className="num">Giá cũ</th>
                      <th className="num">Giá mới</th>
                      <th className="num">Biến động</th>
                      <th>Người thực hiện</th>
                      <th>Lý do</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(audit.items || []).map((r) => (
                      <tr key={r.id}>
                        <td>{fmtDate(r.createdAt)}</td>
                        <td className="mono"><span className="badge badge-info">{r.action}</span></td>
                        <td className="mono"><strong>{r.itemCode || '—'}</strong></td>
                        <td>{r.tier || '—'}</td>
                        <td className="num">{fmtVnd(r.oldPriceVnd)}</td>
                        <td className="num"><strong>{fmtVnd(r.newPriceVnd)}</strong></td>
                        <td className="num">{r.deltaPct !== null && r.deltaPct !== undefined ? fmtPct(r.deltaPct) : '—'}</td>
                        <td>{r.actorId || '—'}</td>
                        <td>{r.reason || '—'}</td>
                      </tr>
                    ))}
                    {(audit.items || []).length === 0 && (
                      <tr><td colSpan={9} style={{ textAlign: 'center', padding: 18, color: 'var(--muted)' }}>Chưa có nhật ký kiểm toán giá cho bảng {detail.list}.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
