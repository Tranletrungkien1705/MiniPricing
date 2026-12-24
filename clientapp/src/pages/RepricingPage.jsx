import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { apiFetch, exportTablePdf, exportTableXlsx, fmtDate, fmtPct, fmtVnd, numOr } from '../api';
import { ModalBackdrop } from '../components/BackdropOverlay';
import { useVinaPageExport } from '../vinacore-ui';

export default function RepricingPage({ toast }) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTab] = useState(searchParams.get('tab') || 'rules');
  useEffect(() => {
    const t = searchParams.get('tab');
    if (t && ['rules', 'outbox'].includes(t)) setTab(t);
  }, [searchParams]);
  const [rules, setRules] = useState({ items: [], totalCount: 0, page: 1, pageSize: 15, totalPages: 1 });
  const [outbox, setOutbox] = useState({ items: [], totalCount: 0, page: 1, pageSize: 15, totalPages: 1 });
  const [search, setSearch] = useState('');
  const [runReport, setRunReport] = useState(null);
  const [running, setRunning] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({
    ruleCode: '',
    ruleName: '',
    targetChannelCode: 'TIKTOK',
    targetCategoryCode: 'ECOM',
    formulaType: 'CompetitorUndercut',
    formulaParamPct: 0,
    formulaFixedVnd: -1000,
    roundingRuleCode: 'EndWith900',
    maxDailyChangePct: 12,
    minFloorRespect: true,
    priority: 100,
    isActive: true
  });

  async function loadRules(p = 1, ps = rules.pageSize, q = search) {
    try {
      const r = await apiFetch(`/api/v2/repricing/rules?page=${p}&pageSize=${ps}&search=${encodeURIComponent(q)}`);
      setRules(r);
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  async function loadOutbox(p = 1, ps = outbox.pageSize) {
    try {
      const r = await apiFetch(`/api/v2/repricing/outbox?page=${p}&pageSize=${ps}`);
      setOutbox(r);
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  useEffect(() => {
    loadRules(1, 15, '');
    loadOutbox(1, 15);
  }, []);

  useVinaPageExport({
    title: tab === 'rules' ? 'Quy tắc Tái định giá Tự động (Repricing Rules)' : 'Hàng đợi Outbox Đồng bộ Giá',
    onExportExcel: () =>
      tab === 'rules'
        ? exportTableXlsx(
            'Danh sách Quy tắc Tái định giá Tự động',
            'RepricingRules',
            ['Mã Rule', 'Tên quy tắc', 'Kênh', 'Công thức', 'Làm tròn', 'Trần/ngày %', 'Khóa Floor', 'Đã chạy'],
            (rules.items || []).map((r) => [r.ruleCode, r.ruleName, r.targetChannelCode, `${r.formulaType} (${r.formulaParamPct}%)`, r.roundingRuleCode, String(r.maxDailyChangePct), r.minFloorRespect ? 'Khóa cứng' : 'Tắt', String(r.hitCount)]),
            'quy-tac-repricing'
          )
        : exportTableXlsx(
            'Hàng đợi Outbox Đồng bộ Giá Đa kênh',
            'PriceOutbox',
            ['Mã Outbox', 'Sự kiện', 'Bảng giá', 'Hệ thống Đích', 'Trạng thái', 'Retry', 'Ngày gửi'],
            (outbox.items || []).map((o) => [o.outboxCode, o.eventType, o.priceListCode, o.targetApp, o.status, String(o.retryCount), fmtDate(o.dispatchedAt || o.createdAt)]),
            'hang-doi-outbox-gia'
          ),
    onExportPdf: () =>
      tab === 'rules'
        ? exportTablePdf(
            'QUY TẮC TÁI ĐỊNH GIÁ TỰ ĐỘNG (REPRICING)',
            `Tổng ${(rules.items || []).length} quy tắc bám giá & cầu chì`,
            ['Mã Rule', 'Tên quy tắc', 'Kênh', 'Công thức', 'Làm tròn', 'Trần/ngày', 'Floor'],
            (rules.items || []).map((r) => [r.ruleCode, r.ruleName, r.targetChannelCode, r.formulaType, r.roundingRuleCode, fmtPct(r.maxDailyChangePct), r.minFloorRespect ? 'Khóa' : 'Tắt']),
            true,
            'quy-tac-repricing'
          )
        : exportTablePdf(
            'HÀNG ĐỢI OUTBOX ĐỒNG BỘ GIÁ',
            `Tổng ${(outbox.items || []).length} sự kiện đồng bộ`,
            ['Mã Outbox', 'Sự kiện', 'Bảng giá', 'Đích', 'Trạng thái', 'Retry', 'Ngày gửi'],
            (outbox.items || []).map((o) => [o.outboxCode, o.eventType, o.priceListCode, o.targetApp, o.status, String(o.retryCount), fmtDate(o.dispatchedAt || o.createdAt)]),
            true,
            'hang-doi-outbox-gia'
          )
  }, [tab, rules.items, outbox.items]);

  async function saveRule(e) {
    e.preventDefault();
    try {
      await apiFetch('/api/v2/repricing/rules', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          formulaParamPct: Number(form.formulaParamPct) || 0,
          formulaFixedVnd: Number(form.formulaFixedVnd) || 0,
          maxDailyChangePct: numOr(form.maxDailyChangePct, 10),
          priority: numOr(form.priority, 100)
        })
      });
      toast(`Đã lưu quy tắc ${form.ruleCode}.`, 'ok');
      setModalOpen(false);
      await loadRules(1, rules.pageSize, search);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function deleteRule(code) {
    if (!window.confirm(`Xóa quy tắc ${code}?`)) return;
    try {
      await apiFetch(`/api/v2/repricing/rules/${encodeURIComponent(code)}`, { method: 'DELETE' });
      toast(`Đã xóa quy tắc ${code}.`, 'ok');
      await loadRules(rules.page, rules.pageSize, search);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function runRepricing(applyToDraft) {
    setRunning(true);
    try {
      const r = await apiFetch('/api/v2/repricing/run', {
        method: 'POST',
        body: JSON.stringify({ applyToDraft })
      });
      setRunReport(r);
      toast(`Đã đánh giá ${r.evaluatedCount} SKU · Cầu chì chặn ${r.circuitTrippedCount} · Áp vào Draft: ${r.appliedToDraftCount}.`, 'ok');
      await Promise.all([loadRules(rules.page, rules.pageSize, search), loadOutbox(1, outbox.pageSize)]);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setRunning(false);
    }
  }

  async function dispatchOutbox(id) {
    try {
      await apiFetch(`/api/v2/repricing/outbox/${id}/dispatch`, { method: 'POST' });
      toast('Đã đẩy đồng bộ sang hệ thống đích thành công.', 'ok');
      await loadOutbox(outbox.page, outbox.pageSize);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  return (
    <div data-no-row-detail="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="tabs-row">
        <button type="button" className={`tab-btn${tab === 'rules' ? ' active' : ''}`} onClick={() => { setTab('rules'); setSearchParams({ tab: 'rules' }); }}>
          Quy tắc Tái định giá &amp; Cầu chì ({rules.totalCount})
        </button>
        <button type="button" className={`tab-btn${tab === 'outbox' ? ' active' : ''}`} onClick={() => { setTab('outbox'); setSearchParams({ tab: 'outbox' }); }}>
          Hàng đợi Outbox Đồng bộ Đa kênh ({outbox.totalCount})
        </button>
      </div>

      {tab === 'rules' ? (
        <>
          <div className="card">
            <div className="toolbar">
              <div>
                <div style={{ fontSize: 15, fontWeight: 700 }}>Quy tắc Dynamic Repricing &amp; Circuit-Breaker Guard</div>
                <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                  Tự động bám giá đối thủ hoặc biên mục tiêu, làm tròn số học (.900đ), giới hạn biến động ngày và khóa không hạ dưới giá sàn.
                </div>
              </div>
              <div className="toolbar-group">
                <button type="button" className="btn btn-sm btn-warn" disabled={running} onClick={() => runRepricing(true)}>
                  {running ? 'Đang chạy Repricing...' : 'Chạy Repricing & Đẩy Draft'}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => {
                    setForm({
                      ruleCode: '',
                      ruleName: '',
                      targetChannelCode: 'TIKTOK',
                      targetCategoryCode: 'ECOM',
                      formulaType: 'CompetitorUndercut',
                      formulaParamPct: 0,
                      formulaFixedVnd: -1000,
                      roundingRuleCode: 'EndWith900',
                      maxDailyChangePct: 12,
                      minFloorRespect: true,
                      priority: 100,
                      isActive: true
                    });
                    setModalOpen(true);
                  }}
                >
                  + Thêm Quy tắc
                </button>
              </div>
            </div>

            <div className="toolbar">
              <input
                className="input"
                placeholder="Tìm mã rule, kênh, tên quy tắc..."
                value={search}
                onChange={(e) => { setSearch(e.target.value); loadRules(1, rules.pageSize, e.target.value); }}
              />
            </div>

            <div className="table-wrap">
              <table className="data-table" data-no-row-detail="true">
                <thead>
                  <tr>
                    <th>Mã Rule</th>
                    <th>Tên quy tắc</th>
                    <th>Kênh</th>
                    <th>Công thức</th>
                    <th>Làm tròn</th>
                    <th className="num">Trần/ngày</th>
                    <th>Khóa Floor</th>
                    <th className="num">Đã chạy</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {(rules.items || []).map((r) => (
                    <tr
                      key={r.ruleCode}
                      data-no-row-detail="true"
                      style={{ cursor: 'pointer' }}
                      onClick={() => navigate(`/repricing/${encodeURIComponent(r.ruleCode)}`)}
                    >
                      <td className="mono"><strong style={{ color: 'var(--primary)' }}>{r.ruleCode}</strong></td>
                      <td>{r.ruleName}</td>
                      <td><span className="badge badge-teal">{r.targetChannelCode}</span></td>
                      <td>{r.formulaType} ({r.formulaParamPct}% / {fmtVnd(r.formulaFixedVnd)})</td>
                      <td className="mono">{r.roundingRuleCode}</td>
                      <td className="num">{fmtPct(r.maxDailyChangePct)}</td>
                      <td>{r.minFloorRespect ? <span className="badge badge-ok">Khóa cứng</span> : <span className="badge badge-warn">Tắt</span>}</td>
                      <td className="num">{r.hitCount}</td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <div className="toolbar-group" style={{ flexWrap: 'nowrap' }}>
                          <button type="button" className="btn btn-sm btn-primary" onClick={() => navigate(`/repricing/${encodeURIComponent(r.ruleCode)}`)}>Chi tiết</button>
                          <button type="button" className="btn btn-sm" onClick={() => { setForm({ ...r }); setModalOpen(true); }}>Sửa</button>
                          <button type="button" className="btn btn-sm btn-danger" onClick={() => deleteRule(r.ruleCode)}>Xóa</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="pagination-bar">
              <span>Trang {rules.page} / {rules.totalPages} · Tổng {rules.totalCount} quy tắc</span>
              <div className="toolbar-group">
                <select className="select" value={rules.pageSize} onChange={(e) => loadRules(1, Number(e.target.value), search)}>
                  <option value={15}>15 dòng/trang</option>
                  <option value={25}>25 dòng/trang</option>
                  <option value={50}>50 dòng/trang</option>
                </select>
                <button type="button" className="btn btn-sm" disabled={rules.page <= 1} onClick={() => loadRules(rules.page - 1, rules.pageSize, search)}>Trước</button>
                <button type="button" className="btn btn-sm" disabled={rules.page >= rules.totalPages} onClick={() => loadRules(rules.page + 1, rules.pageSize, search)}>Sau</button>
              </div>
            </div>
          </div>

          {runReport && (
            <div className="card">
              <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>
                Kết quả Chạy Repricing Tự động ({runReport.draftPriceListCode || 'Preview'})
              </div>
              <div className="table-wrap">
                <table className="data-table" data-no-row-detail="true">
                  <thead>
                    <tr>
                      <th>SKU</th>
                      <th>Kênh · Đối thủ</th>
                      <th>Rule</th>
                      <th className="num">Giá hiện tại</th>
                      <th className="num">Giá đối thủ</th>
                      <th className="num">Giá sàn Floor</th>
                      <th className="num">Giá đề xuất</th>
                      <th>Trạng thái Cầu chì</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(runReport.proposals || []).map((p, idx) => (
                      <tr
                        key={idx}
                        data-no-row-detail="true"
                        style={{ cursor: 'pointer' }}
                        onClick={() => navigate(`/repricing/${encodeURIComponent(p.ruleCode)}`)}
                      >
                        <td className="mono"><strong>{p.itemCode}</strong></td>
                        <td>{p.competitorChannel} · {p.competitorName}</td>
                        <td className="mono">{p.ruleCode}</td>
                        <td className="num">{fmtVnd(p.currentPriceVnd)}</td>
                        <td className="num">{fmtVnd(p.competitorPriceVnd)}</td>
                        <td className="num">{fmtVnd(p.floorPriceVnd)}</td>
                        <td className="num"><strong>{fmtVnd(p.proposedPriceVnd)}</strong></td>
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
          )}
        </>
      ) : (
        <div className="card">
          <div className="toolbar">
            <div>
              <div style={{ fontSize: 15, fontWeight: 700 }}>Hàng đợi Outbox Đồng bộ Giá sang MiniSales / DropshipOpsVN / MiniShowroom</div>
            </div>
          </div>

          <div className="table-wrap">
            <table className="data-table" data-no-row-detail="true">
              <thead>
                <tr>
                  <th>Mã Outbox</th>
                  <th>Sự kiện</th>
                  <th>Bảng giá</th>
                  <th>Hệ thống Đích</th>
                  <th>Trạng thái</th>
                  <th className="num">Retry</th>
                  <th>Ngày gửi</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {(outbox.items || []).map((o) => (
                  <tr
                    key={o.id}
                    data-no-row-detail="true"
                    style={{ cursor: 'pointer' }}
                    onClick={() => navigate(`/repricing/${encodeURIComponent(o.outboxCode)}`)}
                  >
                    <td className="mono"><strong style={{ color: 'var(--primary)' }}>{o.outboxCode}</strong></td>
                    <td>{o.eventType}</td>
                    <td className="mono">{o.priceListCode}</td>
                    <td><span className="badge badge-info">{o.targetApp}</span></td>
                    <td><span className={`badge ${o.status === 'Acked' ? 'badge-ok' : 'badge-warn'}`}>{o.status}</span></td>
                    <td className="num">{o.retryCount}</td>
                    <td>{fmtDate(o.dispatchedAt || o.createdAt)}</td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <div className="toolbar-group" style={{ flexWrap: 'nowrap' }}>
                        <button type="button" className="btn btn-sm" onClick={() => navigate(`/repricing/${encodeURIComponent(o.outboxCode)}`)}>Chi tiết</button>
                        {o.status !== 'Acked' && (
                          <button type="button" className="btn btn-sm btn-primary" onClick={() => dispatchOutbox(o.id)}>Đẩy ngay</button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="pagination-bar">
            <span>Trang {outbox.page} / {outbox.totalPages} · Tổng {outbox.totalCount} sự kiện</span>
            <div className="toolbar-group">
              <select className="select" value={outbox.pageSize} onChange={(e) => loadOutbox(1, Number(e.target.value))}>
                <option value={15}>15 dòng/trang</option>
                <option value={25}>25 dòng/trang</option>
                <option value={50}>50 dòng/trang</option>
              </select>
              <button type="button" className="btn btn-sm" disabled={outbox.page <= 1} onClick={() => loadOutbox(outbox.page - 1, outbox.pageSize)}>Trước</button>
              <button type="button" className="btn btn-sm" disabled={outbox.page >= outbox.totalPages} onClick={() => loadOutbox(outbox.page + 1, outbox.pageSize)}>Sau</button>
            </div>
          </div>
        </div>
      )}

      {modalOpen && (
        <ModalBackdrop onClose={() => setModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>Cấu hình Quy tắc Repricing Tự động</strong>
              <button type="button" className="btn btn-sm" onClick={() => setModalOpen(false)}>✕</button>
            </div>
            <form onSubmit={saveRule} className="form-grid">
              <div className="field">
                <label>Mã Rule *</label>
                <input className="input" required value={form.ruleCode} onChange={(e) => setForm({ ...form, ruleCode: e.target.value })} />
              </div>
              <div className="field">
                <label>Tên quy tắc *</label>
                <input className="input" required value={form.ruleName} onChange={(e) => setForm({ ...form, ruleName: e.target.value })} />
              </div>
              <div className="field">
                <label>Kênh áp dụng</label>
                <select className="select" value={form.targetChannelCode} onChange={(e) => setForm({ ...form, targetChannelCode: e.target.value })}>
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
                <select className="select" value={form.formulaType} onChange={(e) => setForm({ ...form, formulaType: e.target.value })}>
                  <option value="CompetitorUndercut">Bám sát đối thủ</option>
                  <option value="TargetMargin">Biên mục tiêu</option>
                  <option value="Clearance">Xả tồn kho</option>
                </select>
              </div>
              <div className="field">
                <label>Tham số %</label>
                <input className="input" type="number" step="0.5" value={form.formulaParamPct} onChange={(e) => setForm({ ...form, formulaParamPct: e.target.value })} />
              </div>
              <div className="field">
                <label>Điều chỉnh cố định (VND)</label>
                <input className="input" type="number" value={form.formulaFixedVnd} onChange={(e) => setForm({ ...form, formulaFixedVnd: e.target.value })} />
              </div>
              <div className="field">
                <label>Làm tròn giá</label>
                <select className="select" value={form.roundingRuleCode} onChange={(e) => setForm({ ...form, roundingRuleCode: e.target.value })}>
                  <option value="EndWith900">Đuôi .900đ</option>
                  <option value="EndWith9000">Đuôi .9000đ</option>
                  <option value="Nearest1000">Tròn nghìn</option>
                </select>
              </div>
              <div className="field">
                <label>Trần biến động/ngày (%)</label>
                <input className="input" type="number" min="1" max="50" value={form.maxDailyChangePct} onChange={(e) => setForm({ ...form, maxDailyChangePct: e.target.value })} />
              </div>
              <div className="field full" style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <input type="checkbox" id="floorChk" checked={form.minFloorRespect} onChange={(e) => setForm({ ...form, minFloorRespect: e.target.checked })} />
                <label htmlFor="floorChk" style={{ margin: 0 }}>Kích hoạt Cầu chì (Circuit Breaker) khóa cứng không giảm dưới Giá Sàn</label>
              </div>
              <div className="field full" style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setModalOpen(false)}>Hủy</button>
                <button type="submit" className="btn btn-primary">Lưu Quy tắc</button>
              </div>
            </form>
          </div>
        </ModalBackdrop>
      )}
    </div>
  );
}
