import React from 'react';
import { downloadBinary } from '../api';

export default function MasterTable({
  title,
  subtitle,
  search,
  onSearchChange,
  searchPlaceholder = 'Tìm kiếm mã, tên...',
  page = 1,
  pageSize = 15,
  totalCount = 0,
  totalPages = 1,
  onPageChange,
  onPageSizeChange,
  onAdd,
  addLabel = '+ Thêm mới',
  filterSlot,
  columns,
  rows,
  rowKey,
  loading,
  emptyText = 'Chưa có dữ liệu phù hợp.',
  onEdit,
  onDelete,
  extraActions,
  toast
}) {
  async function exportNow(type) {
    try {
      if (type === 'xlsx') {
        await downloadBinary('/api/v1/export/pricing.xlsx', 'minipricing-master-2026.xlsx');
        toast?.('Đã xuất Excel (.xlsx).', 'ok');
      } else {
        await downloadBinary('/api/v1/export/pricing.pdf', 'minipricing-master-2026.pdf');
        toast?.('Đã xuất PDF (.pdf).', 'ok');
      }
    } catch (e) {
      toast?.(e.message, 'error');
    }
  }

  return (
    <div className="card">
      <div className="toolbar">
        <div>
          {title && <div style={{ fontSize: 15, fontWeight: 700 }}>{title}</div>}
          {subtitle && <div style={{ fontSize: 12, color: 'var(--muted)' }}>{subtitle}</div>}
        </div>
        <div className="toolbar-group">
          <button type="button" className="btn btn-sm btn-excel" onClick={() => exportNow('xlsx')}>
            Xuất Excel (.xlsx)
          </button>
          <button type="button" className="btn btn-sm btn-pdf" onClick={() => exportNow('pdf')}>
            In / Tải PDF
          </button>
          {onAdd && (
            <button type="button" className="btn btn-sm btn-primary" onClick={onAdd}>
              {addLabel}
            </button>
          )}
        </div>
      </div>

      <div className="toolbar">
        <div className="toolbar-group">
          <input
            className="input"
            style={{ width: '100%', maxWidth: 280, minWidth: 160 }}
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={searchPlaceholder}
          />
          {filterSlot}
        </div>
        <div className="toolbar-group">
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>Hiển thị:</span>
          <select
            className="select"
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
          >
            <option value={15}>15 dòng/trang</option>
            <option value={25}>25 dòng/trang</option>
            <option value={50}>50 dòng/trang</option>
          </select>
        </div>
      </div>

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.key} className={c.align === 'right' ? 'num' : ''}>
                  {c.label}
                </th>
              ))}
              {(onEdit || onDelete || extraActions) && <th>Thao tác</th>}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={columns.length + 1} style={{ textAlign: 'center', padding: 24, color: 'var(--muted)' }}>
                  Đang tải dữ liệu...
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length + 1} style={{ textAlign: 'center', padding: 24, color: 'var(--muted)' }}>
                  {emptyText}
                </td>
              </tr>
            ) : (
              rows.map((r, idx) => (
                <tr key={rowKey ? rowKey(r, idx) : idx}>
                  {columns.map((c) => (
                    <td
                      key={c.key}
                      className={`${c.align === 'right' ? 'num ' : ''}${c.mono ? 'mono' : ''}`}
                    >
                      {c.render ? c.render(r) : r[c.key]}
                    </td>
                  ))}
                  {(onEdit || onDelete || extraActions) && (
                    <td>
                      <div className="toolbar-group" style={{ flexWrap: 'nowrap' }}>
                        {extraActions?.(r)}
                        {onEdit && (
                          <button type="button" className="btn btn-sm" onClick={() => onEdit(r)}>
                            Sửa
                          </button>
                        )}
                        {onDelete && (
                          <button
                            type="button"
                            className="btn btn-sm btn-danger"
                            onClick={() => onDelete(r)}
                          >
                            Xóa
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="pagination-bar">
        <div>
          Trang <strong>{page}</strong> / <strong>{totalPages}</strong> · Tổng{' '}
          <strong>{totalCount}</strong> bản ghi
        </div>
        <div className="toolbar-group">
          <button
            type="button"
            className="btn btn-sm"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
          >
            ← Trước
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
          >
            Sau →
          </button>
        </div>
      </div>
    </div>
  );
}
