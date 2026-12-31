import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { apiFetch, exportTablePdf, exportTableXlsx, fmtDate, fmtDateInput, fmtPct } from '../api';
import MasterTable from '../components/MasterTable';
import { useVinaPageExport } from '../vinacore-ui';
import { statusBadgeClass } from './OverviewPage';
import './pricing-pricelist-register.css';

export default function PriceListsPage({ toast }) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [lists, setLists] = useState([]);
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

  async function loadLists() {
    setLoading(true);
    try {
      const plRes = await apiFetch('/api/spa/pricelists');
      setLists(plRes.items || []);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setLoading(false);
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
    title: 'Danh sách Bảng giá Đa tầng',
    onExportExcel: () => exportTableXlsx(
      'Danh sách Bảng giá Đa tầng',
      'BangGia',
      ['Mã bảng giá', 'Tên chính sách', 'Loại', 'Kênh', 'Số SKU', 'Biên TB %', 'Vi phạm sàn', 'Trạng thái', 'Hiệu lực từ'],
      filtered.map((l) => [l.code, l.name, l.listType, l.channelCode || 'Omni', String(l.items), String(l.avgNetMarginPct ?? 0), String(l.floorBreaches || 0), l.status, fmtDate(l.effectiveFrom)]),
      'danh-sach-bang-gia'
    ),
    onExportPdf: () => exportTablePdf(
      'DANH SÁCH BẢNG GIÁ ĐA TẦNG',
      `Tổng ${filtered.length} bảng giá theo bộ lọc hiện tại`,
      ['Mã bảng', 'Tên chính sách', 'Kênh', 'SKU', 'Biên TB', 'Vi phạm', 'Trạng thái'],
      filtered.map((l) => [l.code, l.name, l.channelCode || 'Omni', String(l.items), fmtPct(l.avgNetMarginPct), String(l.floorBreaches || 0), l.status]),
      true,
      'danh-sach-bang-gia'
    )
  }, [filtered]);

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
      navigate(`/pricelists/${encodeURIComponent(newCode.toUpperCase())}`);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  return (
    <section className="pricing-price-register" aria-label="Danh sách bảng giá đa tầng">
      <MasterTable
        title="Danh sách Bảng giá Đa tầng"
        subtitle="Nhấp vào bảng giá để mở Không gian toàn trang (Lưới SKU, Mô phỏng Waterfall, Version Diff, Outbox & Audit)"
        search={search}
        onSearchChange={(v) => { setSearch(v); setPage(1); }}
        searchPlaceholder="Tìm mã bảng giá, tên, kênh bán..."
        page={page}
        pageSize={pageSize}
        totalCount={filtered.length}
        totalPages={totalPages}
        onPageChange={setPage}
        onPageSizeChange={(ps) => { setPageSize(ps); setPage(1); }}
        onAdd={() => navigate('/pricelists/new')}
        addLabel="+ Tạo Bảng giá Nháp"
        toast={toast}
        loading={loading}
        noRowDetail
        onRowClick={(r) => navigate(`/pricelists/${encodeURIComponent(r.code)}`)}
        filterSlot={
          <select className="select" aria-label="Trạng thái bảng giá" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
            <option value="">Tất cả trạng thái</option>
            <option value="Draft">Bản nháp</option>
            <option value="MarginSimulated">Mô phỏng biên LN</option>
            <option value="PendingApproval">Chờ phê duyệt</option>
            <option value="Active">Đang hoạt động</option>
            <option value="Scheduled">Đã lên lịch</option>
            <option value="Suspended">Tạm ngưng</option>
            <option value="Expired">Hết hạn</option>
            <option value="Archived">Đã lưu trữ</option>
          </select>
        }
        columns={[
          { key: 'code', label: 'Mã bảng', mono: true, render: (r) => <button type="button" className="pricing-price-code" onClick={(e) => { e.stopPropagation(); navigate(`/pricelists/${encodeURIComponent(r.code)}`); }}>{r.code}</button> },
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
            <button type="button" className="btn btn-sm btn-primary" onClick={() => navigate(`/pricelists/${encodeURIComponent(r.code)}`)}>
              Mở toàn trang
            </button>
            <button type="button" className="btn btn-sm" onClick={() => handleClone(r.code)}>
              Nhân bản
            </button>
          </>
        )}
      />
    </section>
  );
}
