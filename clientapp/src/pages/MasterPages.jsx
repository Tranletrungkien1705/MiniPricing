import React, { useEffect, useState } from 'react';
import { apiFetch, exportTablePdf, exportTableXlsx, fmtDate, fmtDateInput, fmtPct, fmtVnd, slugifyFileName } from '../api';
import { ModalBackdrop } from '../components/BackdropOverlay';
import MasterTable from '../components/MasterTable';
import { useVinaPageExport } from '../vinacore-ui';

const MEDIA_SPLIT_RX = /(?:\r?\n|;\s*(?=https?:|data:|\/)|(?<!base64),\s*(?=https?:|data:|\/))/i;

function splitMediaUrls(raw) {
  if (!raw) return [];
  return String(raw).split(MEDIA_SPLIT_RX).map((x) => x.trim()).filter(Boolean);
}

function buildSkuSvgDataUrl(code = 'SKU', name = 'Sản phẩm', cat = 'ECOM') {
  const safeCode = String(code || 'SKU').replace(/[<>&"']/g, '').slice(0, 18);
  const safeName = String(name || safeCode).replace(/[<>&"']/g, '').slice(0, 22);
  const hex = cat === 'AUTO' ? '#0f766e' : cat === 'PARTS' ? '#0284c7' : '#059669';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100" viewBox="0 0 160 100"><defs><linearGradient id="pg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${hex}"/><stop offset="100%" stop-color="#0f172a"/></linearGradient></defs><rect width="160" height="100" rx="10" fill="url(#pg)"/><text x="12" y="34" font-family="monospace" font-size="11" font-weight="700" fill="#a7f3d0">${safeCode}</text><text x="12" y="64" font-family="sans-serif" font-size="12" font-weight="700" fill="#ffffff">${safeName}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function readSkuMediaDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(new Error('Không đọc được tệp.'));
    r.readAsDataURL(file);
  });
}

function formatMasterCell(col, row) {
  if (col.exportValue) return col.exportValue(row);
  const val = row[col.key];
  if (val === null || val === undefined) return '—';
  if (typeof val === 'boolean') return val ? 'Active' : 'Ngừng';
  const k = String(col.key || '').toLowerCase();
  if (k.endsWith('vnd')) return fmtVnd(val);
  if (k.endsWith('pct')) return fmtPct(val);
  if (k.endsWith('at') || k.includes('date')) return fmtDate(val);
  return String(val);
}

function GenericMasterCrudPage({
  title,
  subtitle,
  endpoint,
  deleteKeyField,
  rowKeyField,
  searchPlaceholder,
  columns,
  fields,
  defaultForm,
  toast,
  addLabel = '+ Thêm mới',
  exportSlug,
  skipPageExport = false
}) {
  const [data, setData] = useState({ items: [], page: 1, pageSize: 15, totalCount: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(defaultForm);
  const [isEditing, setIsEditing] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ search, page: String(page), pageSize: String(pageSize) });
      const res = await apiFetch(`${endpoint}?${qs}`);
      setData(res);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, [endpoint, search, page, pageSize]);

  useVinaPageExport(
    skipPageExport
      ? null
      : {
          title,
          onExportExcel: () => exportTableXlsx(
            title,
            title.slice(0, 28),
            columns.map((c) => c.label),
            (data.items || []).map((r) => columns.map((c) => formatMasterCell(c, r))),
            exportSlug || slugifyFileName(title),
            subtitle || `Tổng ${data.totalCount || (data.items || []).length} bản ghi`
          ),
          onExportPdf: () => exportTablePdf(
            title.toUpperCase(),
            subtitle || `Trang ${data.page || page}/${data.totalPages || 1} · Tổng ${data.totalCount || 0} bản ghi`,
            columns.map((c) => c.label),
            (data.items || []).map((r) => columns.map((c) => formatMasterCell(c, r))),
            columns.length >= 8,
            exportSlug || slugifyFileName(title)
          )
        },
    [skipPageExport, title, subtitle, columns, data, exportSlug, page]
  );

  async function handleSubmit(e) {
    e.preventDefault();
    const payload = { ...form };
    for (const f of fields) {
      if (f.type === 'number') {
        payload[f.name] = payload[f.name] === '' || payload[f.name] === null ? (f.nullable ? null : 0) : Number(payload[f.name]);
      } else if (f.type === 'checkbox') {
        payload[f.name] = Boolean(payload[f.name]);
      } else if (f.type === 'date' && !payload[f.name]) {
        payload[f.name] = null;
      }
    }
    try {
      await apiFetch(endpoint, { method: 'POST', body: JSON.stringify(payload) });
      toast(isEditing ? 'Đã cập nhật bản ghi thành công.' : 'Đã thêm mới bản ghi thành công.', 'ok');
      setModalOpen(false);
      await load();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function handleDelete(row) {
    const key = row[deleteKeyField];
    if (!window.confirm(`Xác nhận xóa bản ghi ${key}?`)) return;
    try {
      await apiFetch(`${endpoint}/${encodeURIComponent(key)}`, { method: 'DELETE' });
      toast(`Đã xóa ${key}.`, 'ok');
      await load();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  return (
    <>
      <MasterTable
        title={title}
        subtitle={subtitle}
        search={search}
        onSearchChange={(v) => { setSearch(v); setPage(1); }}
        searchPlaceholder={searchPlaceholder}
        page={data.page || page}
        pageSize={pageSize}
        totalCount={data.totalCount}
        totalPages={data.totalPages}
        onPageChange={setPage}
        onPageSizeChange={(ps) => { setPageSize(ps); setPage(1); }}
        onAdd={fields.length > 0 ? () => { setForm({ ...defaultForm }); setIsEditing(false); setModalOpen(true); } : undefined}
        addLabel={addLabel}
        loading={loading}
        toast={toast}
        columns={columns}
        rows={data.items || []}
        rowKey={(r) => r[rowKeyField]}
        onEdit={fields.length > 0 ? (r) => {
          const next = { ...defaultForm, ...r };
          for (const f of fields) {
            if (f.type === 'date' && next[f.name]) next[f.name] = fmtDateInput(next[f.name]);
          }
          setForm(next);
          setIsEditing(true);
          setModalOpen(true);
        } : undefined}
        onDelete={deleteKeyField ? handleDelete : undefined}
      />

      {modalOpen && (
        <ModalBackdrop
          className="modal-backdrop"
          onClose={() => setModalOpen(false)}
          label={isEditing ? `Cập nhật ${title}` : `Thêm mới ${title}`}
        >
          <div className="modal-card">
            <div className="modal-header">
              <strong>{isEditing ? `Cập nhật ${title}` : `Thêm mới ${title}`}</strong>
              <button type="button" className="btn btn-sm" onClick={() => setModalOpen(false)}>✕</button>
            </div>
            <form onSubmit={handleSubmit} className="form-grid">
              {fields.map((f) => (
                <div key={f.name} className={`field${f.full ? ' full' : ''}`}>
                  <label>{f.label}{f.required ? ' *' : ''}</label>
                  {f.type === 'select' ? (
                    <select
                      className="select"
                      value={form[f.name] ?? ''}
                      onChange={(e) => setForm({ ...form, [f.name]: e.target.value })}
                    >
                      {(!f.options || f.options.length === 0) && <option value="">-- Chưa có tùy chọn --</option>}
                      {(f.options || []).map((opt) => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  ) : f.type === 'checkbox' ? (
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
                      <input
                        type="checkbox"
                        checked={Boolean(form[f.name])}
                        onChange={(e) => setForm({ ...form, [f.name]: e.target.checked })}
                      />
                      <span>{f.checkLabel || 'Kích hoạt'}</span>
                    </label>
                  ) : (
                    <input
                      className="input"
                      type={f.type || 'text'}
                      step={f.step}
                      required={f.required}
                      disabled={isEditing && f.immutableOnEdit}
                      value={form[f.name] ?? ''}
                      onChange={(e) => setForm({ ...form, [f.name]: e.target.value })}
                      placeholder={f.placeholder || ''}
                    />
                  )}
                </div>
              ))}
              {endpoint === '/api/v2/masters/product-costs' && (
                <div className="field full" style={{ padding: 10, borderRadius: 10, border: '1px solid var(--border)', background: '#f8fafc', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10 }}>
                  <div>
                    <label>Ảnh sản phẩm SKU (URL / Tải tệp)</label>
                    <input className="input" value={form.imageUrl || ''} onChange={(e) => setForm({ ...form, imageUrl: e.target.value })} placeholder="https://... hoặc data:image/..." />
                    <input type="file" accept="image/*" style={{ marginTop: 4 }} onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) setForm({ ...form, imageUrl: await readSkuMediaDataUrl(f) }); }} />
                    <img
                      src={splitMediaUrls(form.imageUrl || '')[0] || buildSkuSvgDataUrl(form.itemCode, form.skuName, form.categoryCode)}
                      alt={form.skuName || form.itemCode || 'SKU'}
                      style={{ width: '100%', maxHeight: 100, objectFit: 'cover', borderRadius: 6, marginTop: 6, border: '1px solid var(--border)' }}
                    />
                  </div>
                  <div>
                    <label>Video giới thiệu / Demo SKU</label>
                    <input className="input" value={form.videoUrl || ''} onChange={(e) => setForm({ ...form, videoUrl: e.target.value })} placeholder="URL video MP4/WebM..." />
                    <input type="file" accept="video/mp4,video/webm,video/*" style={{ marginTop: 4 }} onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) setForm({ ...form, videoUrl: await readSkuMediaDataUrl(f) }); }} />
                    <video controls preload="metadata" src={form.videoUrl || undefined} poster={splitMediaUrls(form.imageUrl || '')[0] || buildSkuSvgDataUrl(form.itemCode, form.skuName, form.categoryCode)} style={{ width: '100%', maxHeight: 100, borderRadius: 6, marginTop: 6, background: '#0f172a' }} />
                  </div>
                  <div>
                    <label>Tài liệu Báo giá / Spec PDF</label>
                    <input className="input" value={form.pdfUrl || ''} onChange={(e) => setForm({ ...form, pdfUrl: e.target.value })} placeholder="URL PDF..." />
                    <input type="file" accept="application/pdf,.pdf" style={{ marginTop: 4 }} onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) setForm({ ...form, pdfUrl: await readSkuMediaDataUrl(f) }); }} />
                    {form.pdfUrl && <a href={form.pdfUrl} target="_blank" rel="noreferrer" className="btn btn-sm" style={{ marginTop: 6 }}>Mở PDF ↗</a>}
                  </div>
                </div>
              )}
              <div className="field full" style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                <button type="button" className="btn" onClick={() => setModalOpen(false)}>Hủy</button>
                <button type="submit" className="btn btn-primary">Lưu vào Cơ sở dữ liệu</button>
              </div>
            </form>
          </div>
        </ModalBackdrop>
      )}
    </>
  );
}

export function ProductCostsPage({ toast }) {
  return (
    <GenericMasterCrudPage
      title="Danh mục SKU & Giá vốn Chuẩn (Landed Cost Base)"
      subtitle="Giá vốn nhập kho tự động = Giá gốc × (1 + Thuế NK%) + Cước vận chuyển"
      endpoint="/api/v2/masters/product-costs"
      deleteKeyField="itemCode"
      rowKeyField="itemCode"
      searchPlaceholder="Tìm mã SKU, tên hàng, thương hiệu, ngành..."
      toast={toast}
      addLabel="+ Thêm SKU & Giá vốn"
      defaultForm={{
        itemCode: '', skuName: '', categoryCode: 'ECOM', brand: '', baseUom: 'CAI',
        costingMethod: 'WeightedAvg', baseCostVnd: 0, inboundFreightVnd: 0, importDutyPct: 0,
        vatRatePct: 10, taxCode: 'VAT10', agingDays: 0, costSourceApp: 'MiniWMS',
        imageUrl: '', videoUrl: '', pdfUrl: '', isActive: true
      }}
      columns={[
        {
          key: 'thumb',
          label: 'Ảnh SKU',
          exportValue: (r) => r.itemCode,
          render: (r) => (
            <img
              src={splitMediaUrls(r.imageUrl || '')[0] || buildSkuSvgDataUrl(r.itemCode, r.skuName, r.categoryCode)}
              alt={r.skuName || r.itemCode}
              style={{ width: 46, height: 30, objectFit: 'cover', borderRadius: 6, border: '1px solid var(--border)', display: 'block' }}
              onError={(e) => {
                const fb = buildSkuSvgDataUrl(r.itemCode, r.skuName, r.categoryCode);
                if (e.currentTarget.src !== fb) e.currentTarget.src = fb;
              }}
            />
          )
        },
        { key: 'itemCode', label: 'Mã SKU', mono: true, render: (r) => <strong>{r.itemCode}</strong> },
        { key: 'skuName', label: 'Tên hàng hóa' },
        { key: 'categoryCode', label: 'Ngành hàng', render: (r) => <span className="badge badge-info">{r.categoryCode}</span> },
        { key: 'brand', label: 'Thương hiệu' },
        { key: 'baseUom', label: 'ĐVT' },
        { key: 'baseCostVnd', label: 'Giá vốn gốc', align: 'right', render: (r) => fmtVnd(r.baseCostVnd) },
        { key: 'inboundFreightVnd', label: 'Cước VC', align: 'right', render: (r) => fmtVnd(r.inboundFreightVnd) },
        { key: 'landedCostVnd', label: 'Landed Cost', align: 'right', render: (r) => <strong>{fmtVnd(r.landedCostVnd)}</strong> },
        { key: 'vatRatePct', label: 'VAT', align: 'right', render: (r) => `${r.vatRatePct}%` },
        { key: 'agingDays', label: 'Tuổi tồn', align: 'right', exportValue: (r) => `${r.agingDays} ngày`, render: (r) => r.agingDays > 90 ? <span className="badge badge-warn">{r.agingDays} ngày</span> : `${r.agingDays} ngày` },
        { key: 'isActive', label: 'Trạng thái', render: (r) => <span className={`badge ${r.isActive ? 'badge-ok' : 'badge-muted'}`}>{r.isActive ? 'Active' : 'Ngừng'}</span> }
      ]}
      fields={[
        { name: 'itemCode', label: 'Mã SKU', required: true, immutableOnEdit: true },
        { name: 'categoryCode', label: 'Ngành hàng', type: 'select', options: ['AUTO', 'MOTO', 'PARTS', 'SERVICE', 'INSURANCE', 'ECOM', 'B2B_GIFT', 'GENERAL'] },
        { name: 'skuName', label: 'Tên sản phẩm / Dịch vụ', required: true, full: true },
        { name: 'brand', label: 'Thương hiệu' },
        { name: 'baseUom', label: 'Đơn vị tính (ĐVT)' },
        { name: 'baseCostVnd', label: 'Giá vốn gốc (VND)', type: 'number', required: true },
        { name: 'inboundFreightVnd', label: 'Phí vận chuyển về kho (VND)', type: 'number' },
        { name: 'importDutyPct', label: 'Thuế nhập khẩu (%)', type: 'number', step: '0.1' },
        { name: 'vatRatePct', label: 'Thuế GTGT (%)', type: 'number', step: '1' },
        { name: 'agingDays', label: 'Số ngày tồn kho', type: 'number' },
        { name: 'costSourceApp', label: 'Nguồn đồng bộ', type: 'select', options: ['MiniWMS', 'MiniShowroom', 'MiniParts', 'DropshipOpsVN', 'MiniService'] },
        { name: 'isActive', label: 'Trạng thái sử dụng', type: 'checkbox', checkLabel: 'Đang kinh doanh' }
      ]}
    />
  );
}

export function CustomerTiersPage({ toast }) {
  const [tierSubTab, setTierSubTab] = useState('tiers');

  useVinaPageExport({
    title: tierSubTab === 'brackets' ? 'Bậc Sản lượng MOQ & Chiết khấu Bậc thang' : 'Hạng Khách hàng & Hạn mức Công nợ',
    onExportExcel: async () => {
      if (tierSubTab === 'brackets') {
        const res = await apiFetch('/api/v2/masters/volume-brackets?page=1&pageSize=100');
        const rows = res.items || [];
        return exportTableXlsx(
          'Bậc Sản lượng MOQ & Chiết khấu Bậc thang',
          'BacSanLuongMOQ',
          ['Mã bậc', 'Tên bậc số lượng', 'Kênh', 'Hạng liên kết', 'Từ SL', 'Đến SL', 'CK bậc (%)', 'Trạng thái'],
          rows.map((r) => [r.bracketCode, r.bracketName, r.channelCode || 'Tất cả', r.tierCode, String(r.minQty), String(r.maxQty ?? 'Không giới hạn'), fmtPct(r.extraDiscountPct), r.isActive ? 'Active' : 'Off']),
          'bac-san-luong-moq'
        );
      }
      const res = await apiFetch('/api/v2/masters/customer-tiers?page=1&pageSize=100');
      const rows = res.items || [];
      return exportTableXlsx(
        'Danh mục Hạng Khách hàng & Hạn mức Công nợ',
        'HangKhachHang',
        ['Mã hạng', 'Tên hạng khách hàng', 'Nhóm', 'CK mặc định', 'Công nợ (ngày)', 'KPI Quý tối thiểu', 'Trần Deal Desk', 'Fallback', 'Trạng thái'],
        rows.map((r) => [r.tierCode, r.tierName, r.tierGroup, fmtPct(r.defaultDiscountPct), `${r.creditTermDays} ngày`, fmtVnd(r.minQuarterlyQuotaVnd), fmtPct(r.maxOverridePct), r.fallbackTierCode || '—', r.isActive ? 'Active' : 'Off']),
        'hang-khach-hang-han-muc'
      );
    },
    onExportPdf: async () => {
      if (tierSubTab === 'brackets') {
        const res = await apiFetch('/api/v2/masters/volume-brackets?page=1&pageSize=100');
        const rows = res.items || [];
        return exportTablePdf(
          'BẬC SẢN LƯỢNG MOQ & CHIẾT KHẤU BẬC THANG',
          'Tự động áp dụng chiết khấu khi số lượng đặt hàng chạm ngưỡng MinQty – MaxQty',
          ['Mã bậc', 'Tên bậc số lượng', 'Kênh', 'Hạng LK', 'Từ SL', 'Đến SL', 'CK bậc', 'TT'],
          rows.map((r) => [r.bracketCode, r.bracketName, r.channelCode || 'Tất cả', r.tierCode, String(r.minQty), String(r.maxQty ?? '∞'), fmtPct(r.extraDiscountPct), r.isActive ? 'Active' : 'Off']),
          false,
          'bac-san-luong-moq'
        );
      }
      const res = await apiFetch('/api/v2/masters/customer-tiers?page=1&pageSize=100');
      const rows = res.items || [];
      return exportTablePdf(
        'DANH MỤC HẠNG KHÁCH HÀNG & HẠN MỨC CÔNG NỢ',
        'Phân tầng chiết khấu chuẩn, thời hạn công nợ & trần ngoại lệ Deal Desk',
        ['Mã hạng', 'Tên hạng', 'Nhóm', 'CK', 'Công nợ', 'KPI Quý', 'Trần Deal', 'Trạng thái'],
        rows.map((r) => [r.tierCode, r.tierName, r.tierGroup, fmtPct(r.defaultDiscountPct), `${r.creditTermDays} ngày`, fmtVnd(r.minQuarterlyQuotaVnd), fmtPct(r.maxOverridePct), r.isActive ? 'Active' : 'Off']),
        false,
        'hang-khach-hang-han-muc'
      );
    }
  }, [tierSubTab]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="tabs-row">
        <button type="button" className={`tab-btn${tierSubTab === 'tiers' ? ' active' : ''}`} onClick={() => setTierSubTab('tiers')}>
          Hạng Khách hàng &amp; Công nợ
        </button>
        <button type="button" className={`tab-btn${tierSubTab === 'brackets' ? ' active' : ''}`} onClick={() => setTierSubTab('brackets')}>
          Bậc Sản lượng MOQ
        </button>
      </div>
      {tierSubTab === 'tiers' ? (
      <GenericMasterCrudPage
        skipPageExport
        title="Danh mục Hạng Khách hàng & Hạn mức Công nợ"
        subtitle="Phân tầng chiết khấu chuẩn, thời hạn công nợ & trần ngoại lệ Deal Desk"
        endpoint="/api/v2/masters/customer-tiers"
        deleteKeyField="tierCode"
        rowKeyField="tierCode"
        searchPlaceholder="Tìm mã hạng, tên hạng, nhóm đối tác..."
        toast={toast}
        addLabel="+ Thêm Hạng Khách hàng"
        defaultForm={{
          tierCode: '', tierName: '', tierGroup: 'B2B', defaultDiscountPct: 5,
          creditTermDays: 30, minQuarterlyQuotaVnd: 0, fallbackTierCode: 'Default',
          allowDealDeskOverride: true, maxOverridePct: 10, priority: 50, isActive: true
        }}
        columns={[
          { key: 'tierCode', label: 'Mã hạng', mono: true, render: (r) => <strong>{r.tierCode}</strong> },
          { key: 'tierName', label: 'Tên hạng khách hàng' },
          { key: 'tierGroup', label: 'Nhóm', render: (r) => <span className="badge badge-teal">{r.tierGroup}</span> },
          { key: 'defaultDiscountPct', label: 'CK mặc định', align: 'right', render: (r) => fmtPct(r.defaultDiscountPct) },
          { key: 'creditTermDays', label: 'Công nợ', align: 'right', render: (r) => `${r.creditTermDays} ngày` },
          { key: 'minQuarterlyQuotaVnd', label: 'KPI Quý tối thiểu', align: 'right', render: (r) => fmtVnd(r.minQuarterlyQuotaVnd) },
          { key: 'maxOverridePct', label: 'Trần Deal Desk', align: 'right', render: (r) => fmtPct(r.maxOverridePct) },
          { key: 'fallbackTierCode', label: 'Fallback' },
          { key: 'isActive', label: 'Trạng thái', render: (r) => <span className={`badge ${r.isActive ? 'badge-ok' : 'badge-muted'}`}>{r.isActive ? 'Active' : 'Off'}</span> }
        ]}
        fields={[
          { name: 'tierCode', label: 'Mã hạng (TierCode)', required: true, immutableOnEdit: true },
          { name: 'tierGroup', label: 'Nhóm đối tác', type: 'select', options: ['Retail', 'B2B', 'Dealer', 'Showroom', 'VIP', 'Marketplace'] },
          { name: 'tierName', label: 'Tên hiển thị', required: true, full: true },
          { name: 'defaultDiscountPct', label: 'Chiết khấu mặc định (%)', type: 'number', step: '0.5' },
          { name: 'creditTermDays', label: 'Hạn công nợ (ngày)', type: 'number' },
          { name: 'minQuarterlyQuotaVnd', label: 'Doanh số quý tối thiểu (VND)', type: 'number' },
          { name: 'maxOverridePct', label: 'Trần xin ngoại lệ (%)', type: 'number', step: '0.5' },
          { name: 'fallbackTierCode', label: 'Hạng Fallback' },
          { name: 'priority', label: 'Độ ưu tiên', type: 'number' },
          { name: 'isActive', label: 'Kích hoạt', type: 'checkbox' }
        ]}
      />
      ) : (
      <GenericMasterCrudPage
        skipPageExport
        title="Bậc Sản lượng MOQ & Chiết khấu Bậc thang (Volume Brackets)"
        subtitle="Tự động áp dụng chiết khấu khi số lượng đặt hàng chạm ngưỡng MinQty – MaxQty"
        endpoint="/api/v2/masters/volume-brackets"
        deleteKeyField="bracketCode"
        rowKeyField="bracketCode"
        searchPlaceholder="Tìm mã bậc MOQ, hạng, kênh..."
        toast={toast}
        addLabel="+ Thêm Bậc MOQ"
        defaultForm={{
          bracketCode: '', bracketName: '', channelCode: 'B2B', tierCode: 'B2B-MOQ20',
          minQty: 20, maxQty: 49, extraDiscountPct: 15, priority: 20, isActive: true
        }}
        columns={[
          { key: 'bracketCode', label: 'Mã bậc', mono: true, render: (r) => <strong>{r.bracketCode}</strong> },
          { key: 'bracketName', label: 'Tên bậc số lượng' },
          { key: 'channelCode', label: 'Kênh', render: (r) => r.channelCode || 'Tất cả' },
          { key: 'tierCode', label: 'Hạng liên kết', mono: true },
          { key: 'minQty', label: 'Từ SL', align: 'right' },
          { key: 'maxQty', label: 'Đến SL', align: 'right', render: (r) => r.maxQty ?? 'Không giới hạn' },
          { key: 'extraDiscountPct', label: 'CK bậc (%)', align: 'right', render: (r) => fmtPct(r.extraDiscountPct) },
          { key: 'isActive', label: 'Trạng thái', render: (r) => <span className={`badge ${r.isActive ? 'badge-ok' : 'badge-muted'}`}>{r.isActive ? 'Active' : 'Off'}</span> }
        ]}
        fields={[
          { name: 'bracketCode', label: 'Mã bậc MOQ', required: true, immutableOnEdit: true },
          { name: 'bracketName', label: 'Tên mô tả bậc', required: true },
          { name: 'channelCode', label: 'Kênh áp dụng' },
          { name: 'tierCode', label: 'Hạng liên kết' },
          { name: 'minQty', label: 'Số lượng tối thiểu (MinQty)', type: 'number', required: true },
          { name: 'maxQty', label: 'Số lượng tối đa (để trống = ∞)', type: 'number', nullable: true },
          { name: 'extraDiscountPct', label: 'Chiết khấu bậc (%)', type: 'number', step: '0.5' },
          { name: 'isActive', label: 'Kích hoạt', type: 'checkbox' }
        ]}
      />
      )}
    </div>
  );
}

export function ChannelFeesPage({ toast }) {
  return (
    <GenericMasterCrudPage
      title="Kênh bán & Biểu phí Sàn TMĐT 2026"
      subtitle="Phí cố định sàn, phí thanh toán, Freeship Xtra, Affiliate, Thuế khấu trừ tại sàn & Dự phòng Hoàn COD (RTO)"
      endpoint="/api/v2/masters/channel-fees"
      deleteKeyField="channelCode"
      rowKeyField="channelCode"
      searchPlaceholder="Tìm mã kênh, tên kênh, loại kênh..."
      toast={toast}
      addLabel="+ Thêm Kênh & Biểu phí"
      defaultForm={{
        channelCode: '', channelName: '', channelType: 'Marketplace',
        platformCommissionPct: 4.5, paymentFeePct: 3.0, freeshipXtraPct: 4.0, voucherXtraPct: 2.0,
        piShipFixedVnd: 1620, affiliateDefaultPct: 3.0, expectedReturnRtoPct: 4.5,
        returnLogisticsCostVnd: 26000, packagingCostVnd: 8500, platformTaxWithholdingPct: 1.5, isActive: true
      }}
      columns={[
        { key: 'channelCode', label: 'Mã kênh', mono: true, render: (r) => <strong>{r.channelCode}</strong> },
        { key: 'channelName', label: 'Tên kênh bán' },
        { key: 'channelType', label: 'Loại', render: (r) => <span className="badge badge-info">{r.channelType}</span> },
        { key: 'platformCommissionPct', label: 'Sàn %', align: 'right', render: (r) => fmtPct(r.platformCommissionPct) },
        { key: 'paymentFeePct', label: 'TT %', align: 'right', render: (r) => fmtPct(r.paymentFeePct) },
        { key: 'freeshipXtraPct', label: 'Freeship %', align: 'right', render: (r) => fmtPct(r.freeshipXtraPct) },
        { key: 'affiliateDefaultPct', label: 'Affiliate %', align: 'right', render: (r) => fmtPct(r.affiliateDefaultPct) },
        { key: 'platformTaxWithholdingPct', label: 'Thuế sàn %', align: 'right', render: (r) => fmtPct(r.platformTaxWithholdingPct) },
        { key: 'expectedReturnRtoPct', label: 'Hoàn RTO %', align: 'right', render: (r) => fmtPct(r.expectedReturnRtoPct) },
        { key: 'packagingCostVnd', label: 'Đóng gói + PiShip', align: 'right', exportValue: (r) => fmtVnd((r.packagingCostVnd || 0) + (r.piShipFixedVnd || 0)), render: (r) => fmtVnd(r.packagingCostVnd + r.piShipFixedVnd) }
      ]}
      fields={[
        { name: 'channelCode', label: 'Mã kênh (ChannelCode)', required: true, immutableOnEdit: true },
        { name: 'channelType', label: 'Loại kênh', type: 'select', options: ['Marketplace', 'Showroom', 'B2B', 'Dealer', 'POS'] },
        { name: 'channelName', label: 'Tên kênh bán', required: true, full: true },
        { name: 'platformCommissionPct', label: 'Phí cố định sàn (%)', type: 'number', step: '0.1' },
        { name: 'paymentFeePct', label: 'Phí thanh toán (%)', type: 'number', step: '0.1' },
        { name: 'freeshipXtraPct', label: 'Gói Freeship Xtra (%)', type: 'number', step: '0.1' },
        { name: 'voucherXtraPct', label: 'Gói Voucher Xtra (%)', type: 'number', step: '0.1' },
        { name: 'affiliateDefaultPct', label: 'Hoa hồng Affiliate / KOC (%)', type: 'number', step: '0.1' },
        { name: 'platformTaxWithholdingPct', label: 'Thuế khấu trừ tại sàn (%)', type: 'number', step: '0.1' },
        { name: 'expectedReturnRtoPct', label: 'Tỷ lệ hoàn hủy COD (%)', type: 'number', step: '0.1' },
        { name: 'returnLogisticsCostVnd', label: 'Phí ship hoàn đơn (VND)', type: 'number' },
        { name: 'piShipFixedVnd', label: 'Phí PiShip cố định (VND)', type: 'number' },
        { name: 'packagingCostVnd', label: 'Chi phí đóng gói (VND)', type: 'number' },
        { name: 'isActive', label: 'Kích hoạt', type: 'checkbox' }
      ]}
    />
  );
}

export function GuardrailsPage({ toast }) {
  return (
    <GenericMasterCrudPage
      title="Ngưỡng Bảo vệ Biên Lợi nhuận (Margin Floor Guardrails)"
      subtitle="Chặn cứng kích hoạt bảng giá nếu biên ròng bất kỳ SKU nào tụt dưới MinFloorMarginPct"
      endpoint="/api/v2/masters/guardrails"
      deleteKeyField="ruleCode"
      rowKeyField="ruleCode"
      searchPlaceholder="Tìm mã quy tắc, phạm vi, kênh..."
      toast={toast}
      addLabel="+ Thêm Margin Guardrail"
      defaultForm={{
        ruleCode: '', scopeType: 'Global', scopeValue: '*', channelCode: '',
        minFloorMarginPct: 8, warningMarginPct: 14, targetMarginPct: 22,
        maxDiscountFromMsrpPct: 30, hardBlockBelowFloor: true,
        requireL1BelowPct: 14, requireL2BelowPct: 8, autoFreezeOnBreach: false, isActive: true
      }}
      columns={[
        { key: 'ruleCode', label: 'Mã quy tắc', mono: true, render: (r) => <strong>{r.ruleCode}</strong> },
        { key: 'scopeType', label: 'Cấp độ', render: (r) => <span className="badge badge-info">{r.scopeType}</span> },
        { key: 'scopeValue', label: 'Giá trị phạm vi', mono: true },
        { key: 'minFloorMarginPct', label: 'Sàn tối thiểu', align: 'right', render: (r) => <strong style={{ color: 'var(--danger)' }}>{fmtPct(r.minFloorMarginPct)}</strong> },
        { key: 'warningMarginPct', label: 'Cảnh báo', align: 'right', render: (r) => fmtPct(r.warningMarginPct) },
        { key: 'targetMarginPct', label: 'Mục tiêu', align: 'right', render: (r) => <strong style={{ color: 'var(--ok)' }}>{fmtPct(r.targetMarginPct)}</strong> },
        { key: 'hardBlockBelowFloor', label: 'Chặn cứng', render: (r) => <span className={`badge ${r.hardBlockBelowFloor ? 'badge-danger' : 'badge-muted'}`}>{r.hardBlockBelowFloor ? 'HARD BLOCK' : 'Warn Only'}</span> },
        { key: 'isActive', label: 'Trạng thái', render: (r) => <span className={`badge ${r.isActive ? 'badge-ok' : 'badge-muted'}`}>{r.isActive ? 'Active' : 'Off'}</span> }
      ]}
      fields={[
        { name: 'ruleCode', label: 'Mã Guardrail', required: true, immutableOnEdit: true },
        { name: 'scopeType', label: 'Phạm vi áp dụng', type: 'select', options: ['Global', 'Category', 'Channel', 'SKU', 'Brand'] },
        { name: 'scopeValue', label: 'Giá trị phạm vi (*, AUTO, TIKTOK, SKU...)', required: true },
        { name: 'channelCode', label: 'Kênh (tùy chọn)' },
        { name: 'minFloorMarginPct', label: 'Biên Sàn tối thiểu (%)', type: 'number', step: '0.5', required: true },
        { name: 'warningMarginPct', label: 'Biên Cảnh báo (%)', type: 'number', step: '0.5', required: true },
        { name: 'targetMarginPct', label: 'Biên Mục tiêu (%)', type: 'number', step: '0.5', required: true },
        { name: 'maxDiscountFromMsrpPct', label: 'Giảm tối đa vs Niêm yết (%)', type: 'number', step: '1' },
        { name: 'hardBlockBelowFloor', label: 'Chính sách bảo vệ', type: 'checkbox', checkLabel: 'Chặn cứng kích hoạt nếu dưới Giá sàn' },
        { name: 'isActive', label: 'Kích hoạt quy tắc', type: 'checkbox' }
      ]}
    />
  );
}

export function TaxRulesPage({ toast }) {
  return (
    <GenericMasterCrudPage
      title="Quy tắc Thuế GTGT & Tuân thủ Hóa đơn TT78 2026"
      subtitle="Phân tách thuế suất 0% / 5% / 8% / 10% theo Nghị định 2026 và chế độ niêm yết giá"
      endpoint="/api/v2/masters/tax-rules"
      deleteKeyField="taxCode"
      rowKeyField="taxCode"
      searchPlaceholder="Tìm mã thuế, tên, văn bản pháp lý..."
      toast={toast}
      addLabel="+ Thêm Quy tắc Thuế"
      defaultForm={{
        taxCode: '', taxName: '', vatRatePct: 8, isVatReduction2026: true,
        legalReferenceNo: '', applicableSector: '', priceDisplayMode: 'TaxInclusive', isActive: true
      }}
      columns={[
        { key: 'taxCode', label: 'Mã thuế', mono: true, render: (r) => <strong>{r.taxCode}</strong> },
        { key: 'taxName', label: 'Tên quy tắc thuế' },
        { key: 'vatRatePct', label: 'Thuế suất', align: 'right', render: (r) => <strong>{r.vatRatePct}%</strong> },
        { key: 'isVatReduction2026', label: 'Giảm VAT 2026', render: (r) => r.isVatReduction2026 ? <span className="badge badge-teal">Có (8%)</span> : 'Không' },
        { key: 'legalReferenceNo', label: 'Căn cứ pháp lý' },
        { key: 'priceDisplayMode', label: 'Chế độ hiển thị' },
        { key: 'isActive', label: 'Trạng thái', render: (r) => <span className={`badge ${r.isActive ? 'badge-ok' : 'badge-muted'}`}>{r.isActive ? 'Active' : 'Off'}</span> }
      ]}
      fields={[
        { name: 'taxCode', label: 'Mã thuế', required: true, immutableOnEdit: true },
        { name: 'vatRatePct', label: 'Thuế suất (%)', type: 'number', step: '1', required: true },
        { name: 'taxName', label: 'Tên mô tả', required: true, full: true },
        { name: 'legalReferenceNo', label: 'Số văn bản / Nghị định' },
        { name: 'priceDisplayMode', label: 'Chế độ giá', type: 'select', options: ['TaxInclusive', 'TaxExclusive'] },
        { name: 'applicableSector', label: 'Ngành hàng áp dụng', full: true },
        { name: 'isVatReduction2026', label: 'Giảm VAT 2026', type: 'checkbox', checkLabel: 'Hưởng chính sách giảm VAT 2026' },
        { name: 'isActive', label: 'Kích hoạt', type: 'checkbox' }
      ]}
    />
  );
}

export function PromotionsPage({ toast }) {
  return (
    <GenericMasterCrudPage
      title="Chiến dịch Khuyến mãi, Combo & Rebate Cuối kỳ"
      subtitle="Kiểm tra trần khuyến mãi 50% theo Nghị định 81/2018 & 128/2024 (bắt buộc số văn bản SCT nếu >50%)"
      endpoint="/api/v2/masters/promotions"
      deleteKeyField="promoCode"
      rowKeyField="promoCode"
      searchPlaceholder="Tìm mã khuyến mãi, tên chiến dịch, kênh..."
      toast={toast}
      addLabel="+ Thêm Chiến dịch KM"
      defaultForm={{
        promoCode: '', promoName: '', promoType: 'FlashSale', channelCode: 'ALL',
        stackableGroup: 'EXCLUSIVE', isStackable: false, discountType: 'Pct', discountValue: 5,
        minOrderValueVnd: 0, budgetCapVnd: 50000000, burnedBudgetVnd: 0, govNotificationNo: '',
        startAt: fmtDateInput(new Date()), endAt: fmtDateInput(new Date(Date.now() + 30 * 86400000)),
        approvalStatus: 'Approved', isActive: true
      }}
      columns={[
        { key: 'promoCode', label: 'Mã KM', mono: true, render: (r) => <strong>{r.promoCode}</strong> },
        { key: 'promoName', label: 'Tên chiến dịch' },
        { key: 'promoType', label: 'Loại', render: (r) => <span className="badge badge-info">{r.promoType}</span> },
        { key: 'channelCode', label: 'Kênh' },
        { key: 'discountValue', label: 'Mức giảm', align: 'right', render: (r) => r.discountType === 'Pct' ? `${r.discountValue}%` : fmtVnd(r.discountValue) },
        { key: 'budget', label: 'Ngân sách đã đốt', align: 'right', exportValue: (r) => `${fmtVnd(r.burnedBudgetVnd)} / ${fmtVnd(r.budgetCapVnd)}`, render: (r) => `${fmtVnd(r.burnedBudgetVnd)} / ${fmtVnd(r.budgetCapVnd)}` },
        { key: 'govNotificationNo', label: 'Số TB SCT', render: (r) => r.govNotificationNo || '—' },
        { key: 'startAt', label: 'Thời gian', exportValue: (r) => `${fmtDate(r.startAt)} → ${fmtDate(r.endAt)}`, render: (r) => `${fmtDate(r.startAt)} → ${fmtDate(r.endAt)}` }
      ]}
      fields={[
        { name: 'promoCode', label: 'Mã khuyến mãi', required: true, immutableOnEdit: true },
        { name: 'promoType', label: 'Loại', type: 'select', options: ['FlashSale', 'BundleCombo', 'TieredRebate', 'Voucher'] },
        { name: 'promoName', label: 'Tên chiến dịch', required: true, full: true },
        { name: 'channelCode', label: 'Kênh áp dụng', type: 'select', options: ['ALL', 'TIKTOK', 'SHOPEE', 'LAZADA', 'SHOWROOM', 'DEALER', 'B2B'] },
        { name: 'discountType', label: 'Kiểu giảm', type: 'select', options: ['Pct', 'FixedVnd'] },
        { name: 'discountValue', label: 'Giá trị giảm (% hoặc VND)', type: 'number', required: true },
        { name: 'budgetCapVnd', label: 'Ngân sách trần (VND)', type: 'number' },
        { name: 'govNotificationNo', label: 'Số xác nhận SCT (Bắt buộc nếu giảm >50%)' },
        { name: 'startAt', label: 'Ngày bắt đầu', type: 'date', required: true },
        { name: 'endAt', label: 'Ngày kết thúc', type: 'date', required: true },
        { name: 'isStackable', label: 'Xếp chồng', type: 'checkbox', checkLabel: 'Cho phép cộng dồn khuyến mãi' },
        { name: 'isActive', label: 'Kích hoạt', type: 'checkbox' }
      ]}
    />
  );
}

export function OrganizationsPage({ toast }) {
  const [data, setData] = useState({ items: [], page: 1, pageSize: 15, totalCount: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [showNew, setShowNew] = useState(false);
  const [name, setName] = useState('');
  const [planTier, setPlanTier] = useState('Enterprise');
  const [createdKey, setCreatedKey] = useState(null);

  async function load() {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ search, page: String(page), pageSize: String(pageSize) });
      setData(await apiFetch(`/api/v2/masters/organizations?${qs}`));
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, [search, page, pageSize]);

  useVinaPageExport({
    title: 'Quản trị Tổ chức & Đa tổ chức',
    onExportExcel: () => exportTableXlsx(
      'Danh sách Tổ chức',
      'ToChuc',
      ['Org ID', 'Tên Tổ chức / Doanh nghiệp', 'API Key (Masked)', 'Gói dịch vụ', 'Trạng thái', 'Ngày tạo'],
      (data.items || []).map((r) => [String(r.id), r.name, r.maskedApiKey || '', r.planTier, r.isActive ? 'Active' : 'Suspended', fmtDate(r.createdAt)]),
      'to-chuc-multi-tenant'
    ),
    onExportPdf: () => exportTablePdf(
      'QUẢN TRỊ TỔ CHỨC',
      `Tổng ${data.totalCount || (data.items || []).length} tổ chức`,
      ['Org ID', 'Tên Tổ chức / Doanh nghiệp', 'API Key (Masked)', 'Gói dịch vụ', 'Trạng thái', 'Ngày tạo'],
      (data.items || []).map((r) => [String(r.id), r.name, r.maskedApiKey || '', r.planTier, r.isActive ? 'Active' : 'Suspended', fmtDate(r.createdAt)]),
      false,
      'to-chuc-multi-tenant'
    )
  }, [data]);

  async function registerOrg(e) {
    e.preventDefault();
    try {
      const res = await apiFetch('/api/orgs/register', {
        method: 'POST',
        body: JSON.stringify({ name, planTier })
      });
      setCreatedKey(res);
      setShowNew(false);
      setName('');
      toast(`Đã tạo Tổ chức ${res.name} (Bảo vệ bởi Admin Guard)`, 'ok');
      await load();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {createdKey && (
        <div className="alert-banner alert-ok">
          <strong>Tổ chức mới đã tạo:</strong> {createdKey.name} · OrgId: <span className="mono">{createdKey.orgId}</span> · API Key (lưu lại ngay): <span className="mono">{createdKey.apiKey}</span>
        </div>
      )}

      <MasterTable
        title="Quản trị Tổ chức & Đa tổ chức"
        subtitle="API Key được che dấu (masked) trên giao diện; chỉ Admin mới được đăng ký Tổ chức mới"
        search={search}
        onSearchChange={(v) => { setSearch(v); setPage(1); }}
        searchPlaceholder="Tìm tên tổ chức..."
        page={data.page || page}
        pageSize={pageSize}
        totalCount={data.totalCount}
        totalPages={data.totalPages}
        onPageChange={setPage}
        onPageSizeChange={(ps) => { setPageSize(ps); setPage(1); }}
        onAdd={() => setShowNew(true)}
        addLabel="+ Đăng ký Tổ chức (Admin)"
        loading={loading}
        toast={toast}
        columns={[
          { key: 'id', label: 'Org ID', mono: true },
          { key: 'name', label: 'Tên Tổ chức / Doanh nghiệp', render: (r) => <strong>{r.name}</strong> },
          { key: 'maskedApiKey', label: 'API Key (Masked)', mono: true },
          { key: 'planTier', label: 'Gói dịch vụ', render: (r) => <span className="badge badge-teal">{r.planTier}</span> },
          { key: 'isActive', label: 'Trạng thái', render: (r) => <span className={`badge ${r.isActive ? 'badge-ok' : 'badge-muted'}`}>{r.isActive ? 'Active' : 'Suspended'}</span> },
          { key: 'createdAt', label: 'Ngày tạo', render: (r) => fmtDate(r.createdAt) }
        ]}
        rows={data.items || []}
        rowKey={(r) => r.id}
      />

      {showNew && (
        <ModalBackdrop
          className="modal-backdrop"
          onClose={() => setShowNew(false)}
          label="Đăng ký Tổ chức Mới"
        >
          <div className="modal-card">
            <div className="modal-header">
              <strong>Đăng ký Tổ chức Mới (Admin Authorization Required)</strong>
              <button type="button" className="btn btn-sm" onClick={() => setShowNew(false)}>✕</button>
            </div>
            <form onSubmit={registerOrg} className="form-grid">
              <div className="field full">
                <label>Tên Doanh nghiệp / Tổ chức *</label>
                <input className="input" required value={name} onChange={(e) => setName(e.target.value)} placeholder="VD: Công ty TNHH Phân phối Miền Nam" />
              </div>
              <div className="field full">
                <label>Gói triển khai</label>
                <select className="select" value={planTier} onChange={(e) => setPlanTier(e.target.value)}>
                  <option value="Enterprise">Enterprise</option>
                  <option value="Growth">Growth</option>
                  <option value="Standard">Standard</option>
                </select>
              </div>
              <div className="field full" style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setShowNew(false)}>Hủy</button>
                <button type="submit" className="btn btn-primary">Đăng ký Tổ chức</button>
              </div>
            </form>
          </div>
        </ModalBackdrop>
      )}
    </div>
  );
}
