import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { apiFetch, exportTablePdf, exportTableXlsx, fmtDate, fmtDateInput, fmtPct, fmtVnd } from '../api';
import { ModalBackdrop } from '../components/BackdropOverlay';
import MasterTable from '../components/MasterTable';
import { useVinaPageExport } from '../vinacore-ui';
import { statusBadgeClass } from './OverviewPage';

const STATE_STEPS = ['Draft', 'MarginSimulated', 'PendingApproval', 'Active', 'Scheduled', 'Expired'];

function guardrailBadge(status) {
  if (status === 'Pass') return <span className="badge badge-ok">Pass</span>;
  if (status === 'Warning') return <span className="badge badge-warn">Warning</span>;
  if (status === 'FloorBreach' || status === 'CriticalLoss') return <span className="badge badge-danger">{status}</span>;
  return <span className="badge badge-muted">{status || 'Unknown'}</span>;
}

export default function PriceListsPage({ toast }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [lists, setLists] = useState([]);
  const [skus, setSkus] = useState([]);
  const [tiers, setTiers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState(searchParams.get('status') || '');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  useEffect(() => {
    const s = searchParams.get('status') || '';
    setStatusFilter(s);
    setPage(1);
  }, [searchParams]);

  const [selectedCode, setSelectedCode] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailPage, setDetailPage] = useState(1);
  const [detailSearch, setDetailSearch] = useState('');

  const [showNewModal, setShowNewModal] = useState(false);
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

  const [itemForm, setItemForm] = useState({
    itemCode: '',
    tier: 'Default',
    minQty: 1,
    price: '',
    confirmExtremeVariance: false
  });
  const [guardrailBlockError, setGuardrailBlockError] = useState(null);

  async function loadLists() {
    setLoading(true);
    try {
      const [plRes, skuRes, tierRes] = await Promise.all([
        apiFetch('/api/spa/pricelists'),
        apiFetch('/api/v2/masters/product-costs?page=1&pageSize=50'),
        apiFetch('/api/v2/masters/customer-tiers?page=1&pageSize=50')
      ]);
      setLists(plRes.items || []);
      setSkus(skuRes.items || []);
      setTiers(tierRes.items || []);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  async function loadDetail(code) {
    if (!code) return;
    setGuardrailBlockError(null);
    try {
      const res = await apiFetch(`/api/spa/pricelists/${encodeURIComponent(code)}/items`);
      setDetail(res);
      setSelectedCode(code);
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  useEffect(() => {
    loadLists();
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return lists.filter((l) => {
      if (statusFilter && l.status !== statusFilter) return false;
      if (!q) return true;
      return (
        l.code.toLowerCase().includes(q) ||
        l.name.toLowerCase().includes(q) ||
        (l.channelCode || '').toLowerCase().includes(q)
      );
    });
  }, [lists, search, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);

  useVinaPageExport({
    title: detail ? `Chi tiết Bảng giá ${detail.list}` : 'Danh sách Bảng giá Đa tầng',
    onExportExcel: () => {
      if (detail?.items?.length) {
        return exportTableXlsx(
          `Chi tiết Bảng giá ${detail.list} (${detail.status})`,
          detail.list,
          ['SKU', 'Tên hàng hóa', 'Hạng / Kênh', 'MOQ', 'Đơn giá', 'Giá vốn', 'Giá sàn', 'Biên ròng %', 'Guardrail'],
          detail.items.map((it) => [it.itemCode, it.skuName, it.tier, String(it.minQty), String(it.price), String(it.landedCostSnapshot), String(it.floorPriceVnd), String(it.netMarginPct), it.guardrailStatus]),
          `bang-gia-${detail.list}`
        );
      }
      return exportTableXlsx(
        'Danh sách Bảng giá Đa tầng',
        'BangGia',
        ['Mã bảng giá', 'Tên chính sách', 'Loại', 'Kênh', 'Số SKU', 'Biên TB %', 'Vi phạm sàn', 'Trạng thái', 'Hiệu lực từ'],
        filtered.map((l) => [l.code, l.name, l.listType, l.channelCode || 'Omni', String(l.items), String(l.avgNetMarginPct ?? 0), String(l.floorBreaches || 0), l.status, fmtDate(l.effectiveFrom)]),
        'danh-sach-bang-gia'
      );
    },
    onExportPdf: () => {
      if (detail?.items?.length) {
        return exportTablePdf(
          `CHI TIẾT BẢNG GIÁ ${detail.list}`,
          `Trạng thái: ${detail.status} · Tổng ${detail.items.length} dòng SKU`,
          ['SKU', 'Tên hàng hóa', 'Hạng', 'MOQ', 'Đơn giá', 'Giá sàn', 'Biên %', 'Guardrail'],
          detail.items.map((it) => [it.itemCode, it.skuName, it.tier, String(it.minQty), fmtVnd(it.price), fmtVnd(it.floorPriceVnd), fmtPct(it.netMarginPct), it.guardrailStatus]),
          true,
          `bang-gia-${detail.list}`
        );
      }
      return exportTablePdf(
        'DANH SÁCH BẢNG GIÁ ĐA TẦNG',
        `Tổng ${filtered.length} bảng giá theo bộ lọc hiện tại`,
        ['Mã bảng', 'Tên chính sách', 'Kênh', 'SKU', 'Biên TB', 'Vi phạm', 'Trạng thái'],
        filtered.map((l) => [l.code, l.name, l.channelCode || 'Omni', String(l.items), fmtPct(l.avgNetMarginPct), String(l.floorBreaches || 0), l.status]),
        true,
        'danh-sach-bang-gia'
      );
    }
  }, [filtered, detail]);

  async function handleCreateList(e) {
    e.preventDefault();
    try {
      await apiFetch('/api/spa/pricelists', {
        method: 'POST',
        body: JSON.stringify({
          code: newForm.code,
          name: newForm.name,
          listType: newForm.listType,
          channelCode: newForm.channelCode || null,
          customerTierCode: newForm.customerTierCode || null,
          taxIncluded: newForm.taxIncluded,
          priority: Number(newForm.priority) || 100,
          effectiveFrom: newForm.effectiveFrom,
          effectiveTo: newForm.effectiveTo || null
        })
      });
      toast(`Đã tạo bảng giá nháp ${newForm.code.toUpperCase()}`, 'ok');
      setShowNewModal(false);
      await loadLists();
      await loadDetail(newForm.code.toUpperCase());
    } catch (err) {
      toast(err.message, 'error');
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
      toast('Đã cập nhật đơn giá & tính toán biên lợi nhuận.', 'ok');
      setItemForm((prev) => ({ ...prev, price: '', confirmExtremeVariance: false }));
      await loadDetail(detail.list);
      await loadLists();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function handleDeleteItem(it) {
    try {
      await apiFetch(
        `/api/spa/pricelists/${encodeURIComponent(detail.list)}/items/${encodeURIComponent(it.itemCode)}/${encodeURIComponent(it.tier)}?minQty=${it.minQty}`,
        { method: 'DELETE' }
      );
      toast(`Đã xóa dòng ${it.itemCode} (${it.tier})`, 'ok');
      await loadDetail(detail.list);
      await loadLists();
    } catch (err) {
      toast(err.message, 'error');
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
      toast(`Thao tác ${action} thành công → ${res.status}`, 'ok');
      await loadDetail(detail.list);
      await loadLists();
    } catch (err) {
      if (err.status === 422 || err.data?.details) {
        setGuardrailBlockError(err.message);
      }
      toast(err.message, 'error');
    }
  }

  async function handleClone(code) {
    const newCode = window.prompt(`Nhập mã bảng giá nháp mới (nhân bản từ ${code}):`, `${code}-COPY`);
    if (!newCode) return;
    try {
      await apiFetch(`/api/spa/pricelists/${encodeURIComponent(code)}/clone`, {
        method: 'POST',
        body: JSON.stringify({
          newCode,
          effectiveFrom: fmtDateInput(new Date()),
          effectiveTo: null
        })
      });
      toast(`Đã nhân bản sang ${newCode.toUpperCase()}`, 'ok');
      await loadLists();
      await loadDetail(newCode.toUpperCase());
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  const detailItemsFiltered = useMemo(() => {
    const items = detail?.items || [];
    const q = detailSearch.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (x) =>
        x.itemCode.toLowerCase().includes(q) ||
        x.skuName.toLowerCase().includes(q) ||
        x.tier.toLowerCase().includes(q)
    );
  }, [detail, detailSearch]);

  const detailTotalPages = Math.max(1, Math.ceil(detailItemsFiltered.length / 15));
  const detailSlice = detailItemsFiltered.slice((detailPage - 1) * 15, detailPage * 15);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <MasterTable
        title="Danh sách Bảng giá Đa tầng"
        subtitle="Vòng đời kiểm soát: Draft → MarginSimulated → PendingApproval → Active / Scheduled → Expired / Archived"
        search={search}
        onSearchChange={(v) => { setSearch(v); setPage(1); }}
        searchPlaceholder="Tìm mã bảng giá, tên, kênh bán..."
        page={page}
        pageSize={pageSize}
        totalCount={filtered.length}
        totalPages={totalPages}
        onPageChange={setPage}
        onPageSizeChange={(ps) => { setPageSize(ps); setPage(1); }}
        onAdd={() => setShowNewModal(true)}
        addLabel="+ Tạo Bảng giá Nháp"
        toast={toast}
        loading={loading}
        filterSlot={
          <select className="select" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
            <option value="">Tất cả trạng thái</option>
            <option value="Draft">Draft</option>
            <option value="MarginSimulated">MarginSimulated</option>
            <option value="PendingApproval">PendingApproval</option>
            <option value="Active">Active</option>
            <option value="Scheduled">Scheduled</option>
            <option value="Suspended">Suspended</option>
            <option value="Expired">Expired</option>
            <option value="Archived">Archived</option>
          </select>
        }
        columns={[
          { key: 'code', label: 'Mã bảng', mono: true, render: (r) => <strong>{r.code}</strong> },
          { key: 'name', label: 'Tên chính sách giá' },
          { key: 'scope', label: 'Kênh / Loại', render: (r) => `${r.channelCode || 'Omni'} · ${r.listType}` },
          { key: 'effective', label: 'Hiệu lực', render: (r) => `${fmtDate(r.effectiveFrom)} → ${fmtDate(r.effectiveTo)}` },
          { key: 'items', label: 'Số dòng', align: 'right' },
          { key: 'avgNetMarginPct', label: 'Biên TB', align: 'right', render: (r) => fmtPct(r.avgNetMarginPct) },
          {
            key: 'floorBreaches',
            label: 'Vi phạm sàn',
            align: 'right',
            render: (r) =>
              r.floorBreaches > 0
                ? <span className="badge badge-danger">{r.floorBreaches} SKU</span>
                : <span className="badge badge-ok">0</span>
          },
          { key: 'status', label: 'Trạng thái', render: (r) => <span className={statusBadgeClass(r.status)}>{r.status}</span> }
        ]}
        rows={paged}
        rowKey={(r) => r.code}
        extraActions={(r) => (
          <>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => loadDetail(r.code)}>
              Mở chi tiết
            </button>
            <button type="button" className="btn btn-sm" onClick={() => handleClone(r.code)}>
              Nhân bản
            </button>
          </>
        )}
      />

      {detail && (
        <div className="card">
          <div className="toolbar">
            <div>
              <div style={{ fontSize: 16, fontWeight: 800 }}>
                {detail.list} — {detail.name}{' '}
                <span className={statusBadgeClass(detail.status)}>{detail.status}</span>
              </div>
              <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>
                Phạm vi: {detail.channelCode || 'Toàn kênh'} · {detail.taxIncluded ? 'Giá đã gồm VAT' : 'Giá chưa VAT'} · Người tạo: {detail.createdBy}
                {detail.approvedBy ? ` · Người duyệt: ${detail.approvedBy}` : ''}
              </div>
            </div>
            <div className="toolbar-group">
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
                  <button type="button" className="btn btn-sm btn-danger" onClick={() => runStateAction('reject', { reason: 'Cần tăng giá trên ngưỡng sàn' })}>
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
              <button type="button" className="btn btn-sm" onClick={() => { setDetail(null); setSelectedCode(null); }}>
                Đóng
              </button>
            </div>
          </div>

          <div className="state-stepper">
            {STATE_STEPS.map((st) => (
              <span key={st} className={`step-chip${detail.status === st ? ' current' : ''}`}>
                {st}
              </span>
            ))}
          </div>

          {guardrailBlockError && (
            <div className="alert-banner alert-danger">
              <strong>Margin Floor Guardrail Block:</strong> {guardrailBlockError}
            </div>
          )}

          {detail.status === 'Draft' && (
            <form onSubmit={handleSetPrice} className="card" style={{ background: '#f8fafc', marginBottom: 14 }}>
              <div style={{ fontWeight: 700, marginBottom: 8 }}>Thêm / Cập nhật Đơn giá trong Draft</div>
              <div className="form-grid" style={{ gridTemplateColumns: '2fr 1.5fr 0.8fr 1.2fr auto' }}>
                <select
                  className="select"
                  value={itemForm.itemCode}
                  onChange={(e) => setItemForm({ ...itemForm, itemCode: e.target.value })}
                  required
                >
                  <option value="">-- Chọn SKU --</option>
                  {skus.map((s) => (
                    <option key={s.itemCode} value={s.itemCode}>
                      {s.itemCode} — {s.skuName} (Vốn: {fmtVnd(s.landedCostVnd)})
                    </option>
                  ))}
                </select>
                <select
                  className="select"
                  value={itemForm.tier}
                  onChange={(e) => setItemForm({ ...itemForm, tier: e.target.value })}
                >
                  {tiers.map((t) => (
                    <option key={t.tierCode} value={t.tierCode}>{t.tierCode} — {t.tierName}</option>
                  ))}
                </select>
                <input
                  className="input"
                  type="number"
                  min="1"
                  value={itemForm.minQty}
                  onChange={(e) => setItemForm({ ...itemForm, minQty: e.target.value })}
                  placeholder="MOQ"
                />
                <input
                  className="input"
                  type="number"
                  min="1"
                  value={itemForm.price}
                  onChange={(e) => setItemForm({ ...itemForm, price: e.target.value })}
                  placeholder="Đơn giá (VND)"
                  required
                />
                <button type="submit" className="btn btn-primary">Lưu giá</button>
              </div>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 8, fontSize: 12 }}>
                <input
                  type="checkbox"
                  checked={itemForm.confirmExtremeVariance}
                  onChange={(e) => setItemForm({ ...itemForm, confirmExtremeVariance: e.target.checked })}
                />
                Xác nhận nếu biến động &gt;35% (bỏ qua cảnh báo Anti-Fat-Finger)
              </label>
            </form>
          )}

          <div className="toolbar">
            <input
              className="input"
              style={{ minWidth: 240 }}
              placeholder="Lọc SKU hoặc Hạng trong bảng giá..."
              value={detailSearch}
              onChange={(e) => { setDetailSearch(e.target.value); setDetailPage(1); }}
            />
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
                  {detail.status === 'Draft' && <th>Xóa</th>}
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
                    <td className="num">{fmtPct(it.netMarginPct)}</td>
                    <td>{guardrailBadge(it.guardrailStatus)}</td>
                    {detail.status === 'Draft' && (
                      <td>
                        <button type="button" className="btn btn-sm btn-danger" onClick={() => handleDeleteItem(it)}>
                          Xóa
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="pagination-bar">
            <span>Trang {detailPage} / {detailTotalPages} · Tổng {detailItemsFiltered.length} dòng</span>
            <div className="toolbar-group">
              <button type="button" className="btn btn-sm" disabled={detailPage <= 1} onClick={() => setDetailPage(detailPage - 1)}>← Trước</button>
              <button type="button" className="btn btn-sm" disabled={detailPage >= detailTotalPages} onClick={() => setDetailPage(detailPage + 1)}>Sau →</button>
            </div>
          </div>
        </div>
      )}

      {showNewModal && (
        <ModalBackdrop onClose={() => setShowNewModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>Tạo Bảng giá Nháp Mới</strong>
              <button type="button" className="btn btn-sm" onClick={() => setShowNewModal(false)}>✕</button>
            </div>
            <form onSubmit={handleCreateList} className="form-grid">
              <div className="field">
                <label>Mã bảng giá *</label>
                <input className="input" required value={newForm.code} onChange={(e) => setNewForm({ ...newForm, code: e.target.value })} placeholder="VD: PL-TIKTOK-2026-06" />
              </div>
              <div className="field">
                <label>Loại bảng giá</label>
                <select className="select" value={newForm.listType} onChange={(e) => setNewForm({ ...newForm, listType: e.target.value })}>
                  <option value="Base">Base (Cơ sở)</option>
                  <option value="Channel">Channel (Theo kênh)</option>
                  <option value="Promo">Promo (Chiến dịch)</option>
                  <option value="Contract">Contract (Hợp đồng B2B)</option>
                </select>
              </div>
              <div className="field full">
                <label>Tên chính sách giá *</label>
                <input className="input" required value={newForm.name} onChange={(e) => setNewForm({ ...newForm, name: e.target.value })} placeholder="Bảng giá Chiến dịch TikTok Shop Tháng 6/2026" />
              </div>
              <div className="field">
                <label>Kênh áp dụng (Để trống = Toàn kênh)</label>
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
                <label>Độ ưu tiên (Priority)</label>
                <input className="input" type="number" value={newForm.priority} onChange={(e) => setNewForm({ ...newForm, priority: e.target.value })} />
              </div>
              <div className="field">
                <label>Hiệu lực từ *</label>
                <input className="input" type="date" required value={newForm.effectiveFrom} onChange={(e) => setNewForm({ ...newForm, effectiveFrom: e.target.value })} />
              </div>
              <div className="field">
                <label>Hiệu lực đến</label>
                <input className="input" type="date" value={newForm.effectiveTo} onChange={(e) => setNewForm({ ...newForm, effectiveTo: e.target.value })} />
              </div>
              <div className="field full" style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
                <button type="button" className="btn" onClick={() => setShowNewModal(false)}>Hủy</button>
                <button type="submit" className="btn btn-primary">Tạo Bảng giá Nháp</button>
              </div>
            </form>
          </div>
        </ModalBackdrop>
      )}
    </div>
  );
}
