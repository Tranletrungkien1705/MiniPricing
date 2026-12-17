import React, { useEffect, useState } from 'react';
import { apiFetch, exportTablePdf, exportTableXlsx, fmtDate, fmtPct, fmtVnd } from '../api';
import { ModalBackdrop } from '../components/BackdropOverlay';
import MasterTable from '../components/MasterTable';
import { useVinaPageExport } from '../vinacore-ui';

function alertBadge(st, circuitBreaker) {
  if (circuitBreaker || st === 'CompetitorDumping')
    return <span className="badge badge-danger">Cầu chì BẬT · Dumping</span>;
  if (st === 'PriceWarAlert')
    return <span className="badge badge-warn">Price-War Alert</span>;
  if (st === 'UndercutOpportunity')
    return <span className="badge badge-teal">Dư địa tăng giá</span>;
  return <span className="badge badge-ok">Cân bằng</span>;
}

export default function CompetitorsPage({ toast }) {
  const [data, setData] = useState({ items: [], totalCount: 0, totalPages: 1, alertQueueCount: 0, circuitBreakerCount: 0, avgPpi: 100 });
  const [skus, setSkus] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [alertFilter, setAlertFilter] = useState('');
  const [channelFilter, setChannelFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({
    id: 0,
    itemCode: 'DEN-MAN-HINH-PRO',
    competitorName: '',
    competitorChannel: 'SHOPEE',
    observedListPriceVnd: '',
    shippingFeeVnd: 0,
    shopVoucherVnd: 0,
    notes: ''
  });

  async function load() {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        search,
        alertStatus: alertFilter,
        channel: channelFilter,
        page: String(page),
        pageSize: String(pageSize)
      });
      const [res, sRes] = await Promise.all([
        apiFetch(`/api/v2/competitors?${qs}`),
        apiFetch('/api/v2/masters/product-costs?page=1&pageSize=50')
      ]);
      setData(res);
      setSkus(sRes.items || []);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, [search, alertFilter, channelFilter, page, pageSize]);

  useVinaPageExport({
    title: 'Đối chiếu Giá Đối thủ Thị trường',
    onExportExcel: () => exportTableXlsx(
      'Bảng Đối chiếu Giá Đối thủ Thị trường (PPI)',
      'GiaDoiThu',
      ['SKU', 'Đối thủ', 'Kênh', 'Giá hiệu lực ĐT', 'Giá của ta', 'Giá sàn', 'Chênh lệch %', 'PPI', 'Cảnh báo', 'Cập nhật'],
      (data.items || []).map((r) => [
        r.itemCode, r.competitorName, r.competitorChannel,
        fmtVnd(r.effectiveCompetitorPriceVnd), fmtVnd(r.ourActivePriceVnd), fmtVnd(r.floorPriceVnd),
        fmtPct(r.priceGapPct), String(r.ppiIndex ?? ''), r.circuitBreakerTriggered ? 'Cầu chì BẬT' : (r.alertStatus || ''), fmtDate(r.capturedAt)
      ]),
      'doi-chieu-gia-doi-thu',
      `Hàng đợi cảnh báo: ${data.alertQueueCount} · Cầu chì: ${data.circuitBreakerCount} · PPI TB: ${data.avgPpi}`
    ),
    onExportPdf: () => exportTablePdf(
      'ĐỐI CHIẾU GIÁ ĐỐI THỦ THỊ TRƯỜNG & CHỈ SỐ PPI',
      `Cảnh báo Price-War: ${data.alertQueueCount} · Cầu chì chống phá giá: ${data.circuitBreakerCount} · PPI TB: ${data.avgPpi}`,
      ['SKU', 'Đối thủ', 'Kênh', 'Giá ĐT', 'Giá ta', 'Giá sàn', 'Chênh lệch', 'PPI', 'Cảnh báo'],
      (data.items || []).map((r) => [
        r.itemCode, r.competitorName, r.competitorChannel,
        fmtVnd(r.effectiveCompetitorPriceVnd), fmtVnd(r.ourActivePriceVnd), fmtVnd(r.floorPriceVnd),
        fmtPct(r.priceGapPct), String(r.ppiIndex ?? ''), r.circuitBreakerTriggered ? 'Cầu chì BẬT' : (r.alertStatus || '')
      ]),
      true,
      'doi-chieu-gia-doi-thu'
    )
  }, [data]);

  async function saveCompetitor(e) {
    e.preventDefault();
    try {
      const payload = {
        ...form,
        observedListPriceVnd: Number(form.observedListPriceVnd),
        shippingFeeVnd: Number(form.shippingFeeVnd) || 0,
        shopVoucherVnd: Number(form.shopVoucherVnd) || 0
      };
      if (form.id > 0) {
        await apiFetch(`/api/v2/competitors/${form.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        toast('Đã cập nhật dữ liệu giá đối thủ.', 'ok');
      } else {
        await apiFetch('/api/v2/competitors', { method: 'POST', body: JSON.stringify(payload) });
        toast('Đã thêm snapshot giá đối thủ & đánh giá PPI.', 'ok');
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function resolveAlert(row, action) {
    try {
      await apiFetch(`/api/v2/competitors/${row.id}/resolve`, {
        method: 'POST',
        body: JSON.stringify({ action })
      });
      toast('Đã xử lý cảnh báo chiến tranh giá.', 'ok');
      await load();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function handleDelete(row) {
    if (!window.confirm(`Xóa bản ghi đối thủ ${row.competitorName} (${row.itemCode})?`)) return;
    try {
      await apiFetch(`/api/v2/competitors/${row.id}`, { method: 'DELETE' });
      toast('Đã xóa bản ghi đối thủ.', 'ok');
      await load();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  const alertQueue = (data.items || []).filter(
    (x) => x.alertStatus === 'PriceWarAlert' || x.alertStatus === 'CompetitorDumping'
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="kpi-grid kpi-grid-3" style={{ marginBottom: 0 }}>
        <div className="kpi-card">
          <div className="kpi-label">Hàng đợi Cảnh báo Chiến tranh giá</div>
          <div className="kpi-value" style={{ color: data.alertQueueCount > 0 ? 'var(--danger)' : 'var(--ok)' }}>
            {data.alertQueueCount}
          </div>
          <div className="kpi-sub">SKU cần rà soát chống phá giá / điều chỉnh</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Cầu chì Chống phá giá (Circuit Breaker)</div>
          <div className="kpi-value" style={{ color: 'var(--warn)' }}>{data.circuitBreakerCount}</div>
          <div className="kpi-sub">Đã chặn tự động hạ giá dưới FloorPrice</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Chỉ số Định vị Giá Thị trường (PPI TB)</div>
          <div className="kpi-value" style={{ color: 'var(--primary)' }}>{data.avgPpi}</div>
          <div className="kpi-sub">95–105: Cân bằng · &gt;105: Cao hơn đối thủ</div>
        </div>
      </div>

      {alertQueue.length > 0 && (
        <div className="card" style={{ borderColor: '#fecaca', background: '#fffbfb' }}>
          <div style={{ fontWeight: 700, color: '#991b1b', marginBottom: 8 }}>
            Hàng đợi Cảnh báo Price-War &amp; Cầu chì Chống Phá Giá ({alertQueue.length})
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {alertQueue.map((a) => (
              <div
                key={a.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '8px 12px',
                  background: '#fff',
                  border: '1px solid #fee2e2',
                  borderRadius: 8,
                  flexWrap: 'wrap'
                }}
              >
                <div>
                  <strong className="mono">{a.itemCode}</strong> · {a.competitorName} ({a.competitorChannel}) ·{' '}
                  Đối thủ bán <strong>{fmtVnd(a.effectiveCompetitorPriceVnd)}</strong> vs Ta:{' '}
                  <strong>{fmtVnd(a.ourActivePriceVnd)}</strong> (Sàn: {fmtVnd(a.floorPriceVnd)})
                  <div style={{ fontSize: 12, color: 'var(--muted)' }}>{a.notes}</div>
                </div>
                <div className="toolbar-group">
                  <button type="button" className="btn btn-sm btn-warn" onClick={() => resolveAlert(a, 'circuit_breaker')}>
                    Khóa Giá Sàn (Circuit Breaker)
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => resolveAlert(a, 'dismiss')}>
                    Bỏ qua Outlier
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <MasterTable
        title="Bảng Đối chiếu Giá Đối thủ Thị trường (Competitor Benchmark)"
        subtitle="Theo dõi PPI = (Giá của ta / Giá hiệu lực đối thủ) × 100 và kích hoạt cầu chì chống phá giá"
        search={search}
        onSearchChange={(v) => { setSearch(v); setPage(1); }}
        searchPlaceholder="Tìm SKU, tên đối thủ, kênh..."
        page={data.page || page}
        pageSize={pageSize}
        totalCount={data.totalCount}
        totalPages={data.totalPages}
        onPageChange={setPage}
        onPageSizeChange={(ps) => { setPageSize(ps); setPage(1); }}
        onAdd={() => {
          setForm({ id: 0, itemCode: skus[0]?.itemCode || 'DEN-MAN-HINH-PRO', competitorName: '', competitorChannel: 'SHOPEE', observedListPriceVnd: '', shippingFeeVnd: 0, shopVoucherVnd: 0, notes: '' });
          setModalOpen(true);
        }}
        addLabel="+ Thêm Snapshot Đối thủ"
        loading={loading}
        toast={toast}
        filterSlot={
          <>
            <select className="select" value={alertFilter} onChange={(e) => { setAlertFilter(e.target.value); setPage(1); }}>
              <option value="">Tất cả trạng thái</option>
              <option value="CompetitorDumping">CompetitorDumping</option>
              <option value="PriceWarAlert">PriceWarAlert</option>
              <option value="UndercutOpportunity">UndercutOpportunity</option>
              <option value="Normal">Normal</option>
            </select>
            <select className="select" value={channelFilter} onChange={(e) => { setChannelFilter(e.target.value); setPage(1); }}>
              <option value="">Tất cả kênh</option>
              <option value="TIKTOK">TIKTOK</option>
              <option value="SHOPEE">SHOPEE</option>
              <option value="LAZADA">LAZADA</option>
              <option value="SHOWROOM">SHOWROOM</option>
            </select>
          </>
        }
        columns={[
          { key: 'itemCode', label: 'SKU', mono: true, render: (r) => <strong>{r.itemCode}</strong> },
          { key: 'competitorName', label: 'Đối thủ' },
          { key: 'competitorChannel', label: 'Kênh' },
          { key: 'effectiveCompetitorPriceVnd', label: 'Giá hiệu lực ĐT', align: 'right', render: (r) => fmtVnd(r.effectiveCompetitorPriceVnd) },
          { key: 'ourActivePriceVnd', label: 'Giá của ta', align: 'right', render: (r) => <strong>{fmtVnd(r.ourActivePriceVnd)}</strong> },
          { key: 'floorPriceVnd', label: 'Giá sàn', align: 'right', render: (r) => fmtVnd(r.floorPriceVnd) },
          { key: 'priceGapPct', label: 'Chênh lệch', align: 'right', render: (r) => fmtPct(r.priceGapPct) },
          { key: 'ppiIndex', label: 'PPI', align: 'right', render: (r) => <strong>{r.ppiIndex}</strong> },
          { key: 'alertStatus', label: 'Cảnh báo', render: (r) => alertBadge(r.alertStatus, r.circuitBreakerTriggered) },
          { key: 'capturedAt', label: 'Cập nhật', render: (r) => fmtDate(r.capturedAt) }
        ]}
        rows={data.items || []}
        rowKey={(r) => r.id}
        onEdit={(r) => { setForm({ ...r }); setModalOpen(true); }}
        onDelete={handleDelete}
      />

      {modalOpen && (
        <ModalBackdrop
          className="modal-backdrop"
          onClose={() => setModalOpen(false)}
          label={form.id > 0 ? 'Sửa Giá Đối thủ' : 'Ghi nhận Giá Đối thủ Mới'}
        >
          <div className="modal-card">
            <div className="modal-header">
              <strong>{form.id > 0 ? 'Sửa Giá Đối thủ' : 'Ghi nhận Giá Đối thủ Mới'}</strong>
              <button type="button" className="btn btn-sm" onClick={() => setModalOpen(false)}>✕</button>
            </div>
            <form onSubmit={saveCompetitor} className="form-grid">
              <div className="field">
                <label>Mã SKU *</label>
                <select className="select" value={form.itemCode} onChange={(e) => setForm({ ...form, itemCode: e.target.value })}>
                  {skus.length === 0 && <option value="">-- Đang tải SKU --</option>}
                  {skus.map((s) => <option key={s.itemCode} value={s.itemCode}>{s.itemCode} — {s.skuName}</option>)}
                </select>
              </div>
              <div className="field">
                <label>Kênh đối thủ *</label>
                <select className="select" value={form.competitorChannel} onChange={(e) => setForm({ ...form, competitorChannel: e.target.value })}>
                  <option value="SHOPEE">SHOPEE</option>
                  <option value="TIKTOK">TIKTOK</option>
                  <option value="LAZADA">LAZADA</option>
                  <option value="SHOWROOM">SHOWROOM</option>
                </select>
              </div>
              <div className="field full">
                <label>Tên Shop / Đối thủ *</label>
                <input className="input" required value={form.competitorName} onChange={(e) => setForm({ ...form, competitorName: e.target.value })} placeholder="VD: TechZone Official Store" />
              </div>
              <div className="field">
                <label>Giá niêm yết đối thủ (VND) *</label>
                <input className="input" type="number" min="1" required value={form.observedListPriceVnd} onChange={(e) => setForm({ ...form, observedListPriceVnd: e.target.value })} />
              </div>
              <div className="field">
                <label>Phí ship cộng thêm (VND)</label>
                <input className="input" type="number" min="0" value={form.shippingFeeVnd} onChange={(e) => setForm({ ...form, shippingFeeVnd: e.target.value })} />
              </div>
              <div className="field">
                <label>Voucher Shop giảm (VND)</label>
                <input className="input" type="number" min="0" value={form.shopVoucherVnd} onChange={(e) => setForm({ ...form, shopVoucherVnd: e.target.value })} />
              </div>
              <div className="field full">
                <label>Ghi chú</label>
                <input className="input" value={form.notes || ''} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
              </div>
              <div className="field full" style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setModalOpen(false)}>Hủy</button>
                <button type="submit" className="btn btn-primary">Lưu &amp; Đánh giá PPI</button>
              </div>
            </form>
          </div>
        </ModalBackdrop>
      )}
    </div>
  );
}
