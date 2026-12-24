import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiFetch, downloadBinary, exportTablePdf, exportTableXlsx, fmtPct, fmtVnd, numOr } from '../api';
import { useVinaPageExport } from '../vinacore-ui';

const IMPORT_STORAGE_KEY = 'minipricing_last_import_batch_v1';

export default function VersionDiffImportPage({ toast }) {
  const navigate = useNavigate();
  const [tab, setTab] = useState('diff');
  const [lists, setLists] = useState([]);
  const [baseCode, setBaseCode] = useState('');
  const [targetCode, setTargetCode] = useState('');
  const [diffRows, setDiffRows] = useState([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [diffBusy, setDiffBusy] = useState(false);

  // Bulk import state
  const [importTargetCode, setImportTargetCode] = useState('');
  const [csvText, setCsvText] = useState('ItemCode,Tier,Price,UomCode,MinQty\nDEN-MAN-HINH-PRO,Default,795000,CAI,1\nHUB-USBC-8IN1,Retail-Shopee,569000,CAI,1');
  const [confirmExtreme, setConfirmExtreme] = useState(false);
  const [importResult, setImportResult] = useState(null);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    apiFetch('/api/spa/pricelists')
      .then((r) => {
        const items = r.items || [];
        setLists(items);
        if (items.length >= 2) {
          setBaseCode(items[0].code);
          setTargetCode(items[1].code);
        } else if (items.length === 1) {
          setBaseCode(items[0].code);
          setTargetCode(items[0].code);
        }
        const draft = items.find((x) => x.status === 'Draft') || items[0];
        if (draft) setImportTargetCode(draft.code);
      })
      .catch((e) => toast(e.message, 'error'));
  }, []);

  async function runDiff() {
    if (!baseCode || !targetCode) return;
    setDiffBusy(true);
    try {
      const r = await apiFetch(`/api/v2/pricelists/diff?baseCode=${encodeURIComponent(baseCode)}&targetCode=${encodeURIComponent(targetCode)}`);
      setDiffRows(r.items || []);
      setPage(1);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setDiffBusy(false);
    }
  }

  useEffect(() => {
    if (baseCode && targetCode) runDiff();
  }, [baseCode, targetCode]);

  async function handleBulkImport(e) {
    e.preventDefault();
    if (!importTargetCode) { toast('Vui lòng chọn bảng giá Draft đích.', 'error'); return; }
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
      toast(`Đã import ${r.imported} dòng thành công${r.failed > 0 ? `, lỗi ${r.failed} dòng` : ''}.`, r.failed > 0 ? 'warn' : 'ok');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setImporting(false);
    }
  }

  function openDiffDetail(row = null) {
    if (!baseCode || !targetCode) return;
    const pairId = encodeURIComponent(`${baseCode}__vs__${targetCode}`);
    if (row) {
      navigate(`/version-diff/${pairId}?sku=${encodeURIComponent(row.itemCode)}&tier=${encodeURIComponent(row.tier)}`);
    } else {
      navigate(`/version-diff/${pairId}`);
    }
  }

  function openImportDetail() {
    const code = importTargetCode || lists[0]?.code || 'DRAFT';
    try {
      sessionStorage.setItem(IMPORT_STORAGE_KEY, JSON.stringify({ targetCode: code, csvText, confirmExtreme, importResult }));
    } catch (err) { console.warn('[VinaCore]', err?.message || err); }
    navigate(`/version-diff/${encodeURIComponent(`import-${code}`)}`, {
      state: { csvText, confirmExtreme, importResult }
    });
  }

  const parsedCsvPreview = useMemo(() => {
    return String(csvText || '')
      .split(/\r?\n/)
      .map((raw, idx) => ({ raw: raw.trim(), lineNo: idx + 1 }))
      .filter(({ raw }) => raw && !raw.startsWith('#') && !/^itemcode\b/i.test(raw))
      .map(({ raw, lineNo }) => {
        const parts = raw.split(/[,;\t]/).map((p) => p.trim());
        return {
          lineNo,
          itemCode: (parts[0] || '').toUpperCase(),
          tier: parts.length >= 3 ? parts[1] : 'Default',
          price: Number((parts.length >= 3 ? parts[2] : parts[1] || '').replace(/_/g, '')),
          uomCode: parts[3] || 'CAI',
          minQty: numOr(parts[4], 1)
        };
      });
  }, [csvText]);

  const totalPages = Math.max(1, Math.ceil(diffRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const sliced = diffRows.slice((safePage - 1) * pageSize, safePage * pageSize);

  useVinaPageExport({
    title: tab === 'diff' ? `So sánh Phiên bản Bảng giá (${baseCode} → ${targetCode})` : 'Dữ liệu Import Bảng giá CSV',
    onExportExcel: () => {
      if (tab === 'diff' && baseCode && targetCode) {
        return downloadBinary(`/api/v2/pricelists/diff/export.xlsx?baseCode=${encodeURIComponent(baseCode)}&targetCode=${encodeURIComponent(targetCode)}`, `so-sanh-bang-gia-${baseCode}-vs-${targetCode}.xlsx`);
      }
      const lines = csvText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(1).map((l) => l.split(',').map((c) => c.trim()));
      return exportTableXlsx('Dữ liệu Chuẩn bị Import Bảng giá', 'ImportGia', ['ItemCode', 'Tier', 'Price', 'UomCode', 'MinQty'], lines, 'du-lieu-import-bang-gia');
    },
    onExportPdf: () => {
      if (tab === 'diff' && baseCode && targetCode) {
        return downloadBinary(`/api/v2/pricelists/diff/export.pdf?baseCode=${encodeURIComponent(baseCode)}&targetCode=${encodeURIComponent(targetCode)}`, `so-sanh-bang-gia-${baseCode}-vs-${targetCode}.pdf`);
      }
      const lines = csvText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(1).map((l) => l.split(',').map((c) => c.trim()));
      return exportTablePdf('DỮ LIỆU IMPORT BẢNG GIÁ DỰ THẢO', `Bảng giá đích: ${importTargetCode || '—'}`, ['SKU', 'Tier', 'Giá', 'ĐVT', 'MOQ'], lines, false, 'du-lieu-import-bang-gia');
    }
  }, [tab, baseCode, targetCode, csvText, importTargetCode]);

  return (
    <div data-no-row-detail="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="tabs-row">
        <button type="button" className={`tab-btn${tab === 'diff' ? ' active' : ''}`} onClick={() => setTab('diff')}>
          1. So sánh Phiên bản Bảng giá (Version Diff)
        </button>
        <button type="button" className={`tab-btn${tab === 'import' ? ' active' : ''}`} onClick={() => setTab('import')}>
          2. Import Hàng loạt CSV / JSON vào Draft
        </button>
      </div>

      {tab === 'diff' ? (
        <div className="card">
          <div className="toolbar">
            <div>
              <div style={{ fontSize: 15, fontWeight: 700 }}>Đối chiếu Biến động Giá giữa 2 Phiên bản Bảng giá</div>
              <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                Phát hiện biến động đột biến &gt;= 25% (Anti-Fat-Finger), thêm mới/gỡ bỏ SKU và trạng thái Margin Guardrail.
              </div>
            </div>
          </div>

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
              <button type="button" className="btn btn-sm btn-primary" disabled={diffBusy} onClick={runDiff}>
                {diffBusy ? 'Đang so sánh...' : 'So sánh ngay'}
              </button>
              <button type="button" className="btn btn-sm" disabled={!baseCode || !targetCode} onClick={() => openDiffDetail()}>
                Chi tiết Toàn trang →
              </button>
            </div>
          </div>

          <div className="table-wrap">
            <table className="data-table" data-no-row-detail="true">
              <thead>
                <tr>
                  <th>SKU</th>
                  <th>Tier</th>
                  <th className="num">Giá {baseCode}</th>
                  <th className="num">Giá {targetCode}</th>
                  <th className="num">Chênh lệch</th>
                  <th className="num">%</th>
                  <th className="num">Biên đích</th>
                  <th>Biến động</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {sliced.length === 0 ? (
                  <tr><td colSpan={9} style={{ textAlign: 'center', padding: 20, color: 'var(--muted)' }}>Chưa có dữ liệu so sánh.</td></tr>
                ) : (
                  sliced.map((r, i) => (
                    <tr
                      key={`${r.itemCode}-${r.tier}-${i}`}
                      data-no-row-detail="true"
                      style={{ cursor: 'pointer' }}
                      onClick={() => openDiffDetail(r)}
                    >
                      <td className="mono"><strong style={{ color: 'var(--primary)' }}>{r.itemCode}</strong></td>
                      <td>{r.tier}</td>
                      <td className="num">{r.basePriceVnd != null ? fmtVnd(r.basePriceVnd) : '—'}</td>
                      <td className="num"><strong>{r.targetPriceVnd != null ? fmtVnd(r.targetPriceVnd) : '—'}</strong></td>
                      <td className="num">{r.deltaVnd != null ? fmtVnd(r.deltaVnd) : '—'}</td>
                      <td className="num">{r.deltaPct != null ? fmtPct(r.deltaPct) : '—'}</td>
                      <td className="num">{r.targetMarginPct != null ? fmtPct(r.targetMarginPct) : '—'}</td>
                      <td>
                        <span className={`badge ${
                          r.changeType === 'EXTREME_VARIANCE' ? 'badge-danger'
                            : r.changeType === 'ADDED' || r.changeType === 'CHANGED' ? 'badge-warn'
                              : r.changeType === 'REMOVED' ? 'badge-muted' : 'badge-ok'
                        }`}>
                          {r.changeType}
                        </span>
                      </td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <button type="button" className="btn btn-sm" onClick={() => openDiffDetail(r)}>Chi tiết</button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="pagination-bar">
            <span>Trang {safePage} / {totalPages} · Tổng {diffRows.length} dòng đối chiếu</span>
            <div className="toolbar-group">
              <select className="select" value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}>
                <option value={15}>15 dòng/trang</option>
                <option value={25}>25 dòng/trang</option>
                <option value={50}>50 dòng/trang</option>
              </select>
              <button type="button" className="btn btn-sm" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>Trước</button>
              <button type="button" className="btn btn-sm" disabled={safePage >= totalPages} onClick={() => setPage(safePage + 1)}>Sau</button>
            </div>
          </div>
        </div>
      ) : (
        <div className="card">
          <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}>
            Import Hàng loạt CSV vào Bảng giá Draft (Có Anti-Fat-Finger)
          </div>
          <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 12 }}>
            Định dạng mỗi dòng: <code>ItemCode,Tier,Price[,UomCode,MinQty]</code>. Hệ thống tự tính LandedCost, NetMarginPct, FloorPrice và chặn lỗi gõ nhầm lệch &gt;25%.
          </div>

          <form onSubmit={handleBulkImport} className="form-grid">
            <div className="field">
              <label>Bảng giá Đích (Khuyên dùng trạng thái Draft)</label>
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
                Xác nhận cho phép biến động giá &gt;= 25% (Anti-Fat-Finger Override)
              </label>
            </div>
            <div className="field full">
              <label>Dữ liệu CSV / Dán trực tiếp từ Excel</label>
              <textarea
                className="textarea mono"
                rows={8}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
              />
            </div>
            <div className="field full" style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              <button type="submit" className="btn btn-primary" disabled={importing}>
                {importing ? 'Đang import...' : 'Thực thi Import Hàng loạt'}
              </button>
              <button type="button" className="btn" onClick={openImportDetail}>
                Chi tiết Kiểm định Lô Import →
              </button>
            </div>
          </form>

          {parsedCsvPreview.length > 0 && (
            <div style={{ marginTop: 14 }}>
              <div style={{ fontSize: 13.5, fontWeight: 700, marginBottom: 8 }}>
                Xem trước các dòng CSV sẽ Import ({parsedCsvPreview.length} dòng)
              </div>
              <div className="table-wrap">
                <table className="data-table" data-no-row-detail="true">
                  <thead>
                    <tr>
                      <th className="num">Dòng</th>
                      <th>SKU</th>
                      <th>Tier</th>
                      <th className="num">Đơn giá</th>
                      <th>ĐVT</th>
                      <th className="num">MOQ</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {parsedCsvPreview.map((row) => (
                      <tr
                        key={`${row.lineNo}-${row.itemCode}`}
                        data-no-row-detail="true"
                        style={{ cursor: 'pointer' }}
                        onClick={openImportDetail}
                      >
                        <td className="num mono">{row.lineNo}</td>
                        <td className="mono"><strong style={{ color: 'var(--primary)' }}>{row.itemCode}</strong></td>
                        <td>{row.tier}</td>
                        <td className="num"><strong>{Number.isFinite(row.price) ? fmtVnd(row.price) : 'Lỗi'}</strong></td>
                        <td className="mono">{row.uomCode}</td>
                        <td className="num">{row.minQty}</td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <button type="button" className="btn btn-sm" onClick={openImportDetail}>Chi tiết</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {importResult && (
            <div className={`alert-banner ${importResult.failed > 0 ? 'alert-warn' : 'alert-ok'}`} style={{ marginTop: 14 }}>
              <strong>Kết quả Import ({importResult.priceListCode}): Thành công {importResult.imported} dòng · Lỗi {importResult.failed} dòng</strong>
              {(importResult.errors || []).map((err, i) => (
                <div key={i} style={{ fontSize: 12, marginTop: 4 }}>
                  {err.itemCode} ({err.tier}): {err.error}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
