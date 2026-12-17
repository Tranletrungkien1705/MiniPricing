import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { apiFetch, downloadBinary, exportTablePdf, exportTableXlsx, fmtPct, fmtVnd } from '../api';
import { useVinaPageExport } from '../vinacore-ui';

function buildSimSkuSvgDataUrl(code = 'SKU', name = 'Sản phẩm') {
  const safeCode = String(code || 'SKU').replace(/[<>&"']/g, '').slice(0, 20);
  const safeName = String(name || safeCode).replace(/[<>&"']/g, '').slice(0, 26);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="130" viewBox="0 0 220 130"><defs><linearGradient id="smg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#059669"/><stop offset="100%" stop-color="#0f172a"/></linearGradient></defs><rect width="220" height="130" rx="12" fill="url(#smg)"/><text x="16" y="34" font-family="monospace" font-size="11" font-weight="700" fill="#a7f3d0">${safeCode}</text><text x="16" y="72" font-family="sans-serif" font-size="14" font-weight="800" fill="#ffffff">${safeName}</text><text x="16" y="106" font-family="sans-serif" font-size="11" fill="#cbd5e1">MARGIN SIMULATOR</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export default function SimulatorPage({ toast }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTab] = useState(searchParams.get('tab') || 'waterfall');
  useEffect(() => {
    const t = searchParams.get('tab');
    if (t && ['waterfall', 'elasticity'].includes(t)) setTab(t);
  }, [searchParams]);
  const [skus, setSkus] = useState([]);
  const [channels, setChannels] = useState([]);
  const [tiers, setTiers] = useState([]);

  const [form, setForm] = useState({
    itemCode: 'DEN-MAN-HINH-PRO',
    channelCode: 'TIKTOK',
    customerTierCode: 'Retail-TikTok',
    qty: 1,
    promoPct: 0,
    promoFixedVnd: 0,
    customUnitPriceVnd: '',
    customLandedCostVnd: ''
  });

  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);

  // Elasticity & Scenarios state
  const [elForm, setElForm] = useState({
    itemCode: 'DEN-MAN-HINH-PRO',
    channelCode: 'TIKTOK',
    baseUnitVolume: 400,
    priceElasticityCoeff: -1.5,
    basePriceVnd: ''
  });
  const [elData, setElData] = useState(null);
  const [elBusy, setElBusy] = useState(false);

  const [scenarios, setScenarios] = useState({ items: [], totalCount: 0, page: 1, pageSize: 15, totalPages: 1 });
  const [scSearch, setScSearch] = useState('');

  useEffect(() => {
    Promise.all([
      apiFetch('/api/v2/masters/product-costs?page=1&pageSize=50'),
      apiFetch('/api/v2/masters/channel-fees?page=1&pageSize=50'),
      apiFetch('/api/v2/masters/customer-tiers?page=1&pageSize=50')
    ])
      .then(([s, c, t]) => {
        setSkus(s.items || []);
        setChannels(c.items || []);
        setTiers(t.items || []);
      })
      .catch((e) => toast(e.message, 'error'));
  }, []);

  async function loadScenarios(page = 1, pageSize = scenarios.pageSize, search = scSearch) {
    try {
      const r = await apiFetch(`/api/v2/simulator/scenarios?page=${page}&pageSize=${pageSize}&search=${encodeURIComponent(search)}`);
      setScenarios(r);
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  async function runSim(e) {
    if (e) e.preventDefault();
    setLoading(true);
    try {
      const res = await apiFetch('/api/v2/simulator/calculate', {
        method: 'POST',
        body: JSON.stringify({
          itemCode: form.itemCode,
          channelCode: form.channelCode,
          customerTierCode: form.customerTierCode,
          qty: Number(form.qty) || 1,
          promoPct: Number(form.promoPct) || 0,
          promoFixedVnd: Number(form.promoFixedVnd) || 0,
          customUnitPriceVnd: form.customUnitPriceVnd ? Number(form.customUnitPriceVnd) : null,
          customLandedCostVnd: form.customLandedCostVnd ? Number(form.customLandedCostVnd) : null
        })
      });
      setResult(res);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  async function runElasticity(e) {
    if (e) e.preventDefault();
    setElBusy(true);
    try {
      const res = await apiFetch('/api/v2/simulator/elasticity', {
        method: 'POST',
        body: JSON.stringify({
          itemCode: elForm.itemCode,
          channelCode: elForm.channelCode,
          baseUnitVolume: Number(elForm.baseUnitVolume) || 200,
          priceElasticityCoeff: Number(elForm.priceElasticityCoeff) || -1.4,
          basePriceVnd: elForm.basePriceVnd ? Number(elForm.basePriceVnd) : null
        })
      });
      setElData(res);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setElBusy(false);
    }
  }

  useEffect(() => {
    runSim();
    runElasticity();
    loadScenarios(1, 15, '');
  }, []);

  async function sendToDealDesk() {
    if (!result) return;
    try {
      const r = await apiFetch('/api/v2/overrides', {
        method: 'POST',
        body: JSON.stringify({
          customerName: 'Khách hàng Mô phỏng Giá',
          customerTierCode: result.customerTierCode,
          channelCode: result.channelCode,
          itemCode: result.itemCode,
          qty: result.qty,
          standardPriceVnd: result.baseListPriceVnd,
          requestedPriceVnd: result.finalCustomerPriceVnd,
          reasonCode: 'SIMULATOR_ESCALATION',
          competitorQuoteNote: `Đề xuất từ Simulator (Biên dự kiến ${result.netMarginPct}%)`
        })
      });
      toast(`Đã gửi Đề nghị Deal Desk ${r.overrideCode} (${r.status})`, 'ok');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function saveScenarioFromPoint(pt) {
    if (!elData) return;
    const label = window.prompt('Nhập tên kịch bản mô phỏng:', `Kịch bản ${elData.itemCode} (${pt.priceDeltaPct >= 0 ? '+' : ''}${pt.priceDeltaPct}%)`);
    if (!label) return;
    try {
      await apiFetch('/api/v2/simulator/scenarios', {
        method: 'POST',
        body: JSON.stringify({
          scenarioName: label,
          itemCode: elData.itemCode,
          channelCode: elData.channelCode,
          customerTierCode: elData.channelCode === 'TIKTOK' ? 'Retail-TikTok' : elData.channelCode === 'SHOPEE' ? 'Retail-Shopee' : 'Default',
          qty: 1,
          basePriceVnd: elData.basePriceVnd,
          baseUnitVolume: elData.baseUnitVolume,
          priceElasticityCoeff: elData.elasticityCoeff,
          simulatedPriceVnd: pt.priceVnd,
          projectedVolume: pt.projectedVolume,
          projectedRevenueVnd: pt.projectedRevenueVnd,
          projectedGrossProfitVnd: pt.projectedProfitVnd,
          netMarginPct: pt.netMarginPct,
          guardrailVerdict: pt.verdict,
          note: `Delta ${pt.priceDeltaPct}% · LN ${fmtVnd(pt.projectedProfitVnd)}`
        })
      });
      toast('Đã lưu kịch bản mô phỏng thành công.', 'ok');
      await loadScenarios(1, scenarios.pageSize, scSearch);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function pushToDraft(id) {
    try {
      const r = await apiFetch(`/api/v2/simulator/scenarios/${id}/push-to-draft`, { method: 'POST' });
      toast(`Đã đẩy giá sang Bảng giá Dự thảo ${r.draftPriceListCode}!`, 'ok');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function deleteScenario(id) {
    if (!window.confirm('Xóa kịch bản mô phỏng này?')) return;
    try {
      await apiFetch(`/api/v2/simulator/scenarios/${id}`, { method: 'DELETE' });
      toast('Đã xóa kịch bản.', 'ok');
      await loadScenarios(scenarios.page, scenarios.pageSize, scSearch);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  const verdict = result?.guardrail?.verdict;
  const verdictClass = verdict === 'PASS' ? 'alert-ok' : verdict === 'WARNING' ? 'alert-warn' : 'alert-danger';

  useVinaPageExport({
    title: tab === 'waterfall' ? `Mô phỏng Price Waterfall (${form.itemCode})` : 'Đường cong Co giãn Cầu & Kịch bản Giá',
    onExportExcel: () => {
      if (tab === 'elasticity') {
        return downloadBinary('/api/v2/simulator/scenarios/export.xlsx', 'kich-ban-co-gian-cau.xlsx');
      }
      const wfRows = result
        ? [
            ['Giá niêm yết (VAT)', String(result.baseListPriceVnd ?? 0)],
            ['Giá khách trả sau KM', String(result.finalCustomerPriceVnd ?? 0)],
            ['Doanh thu thuần trước VAT', String(result.netRevenueExVatVnd ?? 0)],
            ['Tổng phí kênh & RTO', String(result.totalChannelAndRtoCostVnd ?? 0)],
            ['Giá vốn Landed', String(result.landedCostVnd ?? 0)],
            ['Lợi nhuận ròng / đơn vị', String(result.netProfitVnd ?? 0)],
            ['Biên lợi nhuận ròng (%)', String(result.netMarginPct ?? 0)],
            ['Đánh giá Guardrail', String(result.guardrail?.verdict ?? '—')]
          ]
        : [];
      return exportTableXlsx(
        `Mô phỏng Price Waterfall — ${form.itemCode} (${form.channelCode})`,
        'PriceWaterfall',
        ['Thành phần Waterfall', 'Giá trị'],
        wfRows,
        `mo-phong-waterfall-${form.itemCode.toLowerCase()}`
      );
    },
    onExportPdf: () => {
      if (tab === 'elasticity') {
        return downloadBinary('/api/v2/simulator/scenarios/export.pdf', 'kich-ban-co-gian-cau.pdf');
      }
      const wfRows = result
        ? [
            ['Giá niêm yết (VAT)', fmtVnd(result.baseListPriceVnd)],
            ['Giá khách trả sau KM', fmtVnd(result.finalCustomerPriceVnd)],
            ['Doanh thu thuần trước VAT', fmtVnd(result.netRevenueExVatVnd)],
            ['Tổng phí kênh & RTO', fmtVnd(result.totalChannelAndRtoCostVnd)],
            ['Giá vốn Landed', fmtVnd(result.landedCostVnd)],
            ['Lợi nhuận ròng / đơn vị', fmtVnd(result.netProfitVnd)],
            ['Biên lợi nhuận ròng', fmtPct(result.netMarginPct)],
            ['Đánh giá Guardrail', String(result.guardrail?.verdict ?? '—')]
          ]
        : [];
      return exportTablePdf(
        `MÔ PHỎNG THÁC GIÁ WATERFALL — ${form.itemCode}`,
        `Kênh: ${form.channelCode} · Hạng: ${form.customerTierCode} · SL: ${form.qty}`,
        ['Chỉ tiêu cấu thành giá', 'Giá trị'],
        wfRows,
        false,
        `mo-phong-waterfall-${form.itemCode.toLowerCase()}`
      );
    }
  }, [tab, form, result]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="tabs-row">
        <button type="button" className={`tab-btn${tab === 'waterfall' ? ' active' : ''}`} onClick={() => setTab('waterfall')}>
          1. Mô phỏng Price Waterfall (1 SKU)
        </button>
        <button type="button" className={`tab-btn${tab === 'elasticity' ? ' active' : ''}`} onClick={() => setTab('elasticity')}>
          2. Đường cong Co giãn Cầu &amp; Kịch bản ({scenarios.totalCount})
        </button>
      </div>

      {tab === 'waterfall' ? (
        <div className="grid-2">
          <div className="card">
            <div style={{ fontSize: 15.5, fontWeight: 700, marginBottom: 4 }}>
              Tham số Mô phỏng Giá &amp; Biên Lợi nhuận Động
            </div>
            <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 14 }}>
              Nhập SKU, Kênh bán, Hạng khách, Số lượng MOQ, Khuyến mãi &amp; Giá vốn để tính Price Waterfall và Guardrail Pass/Block.
            </div>
            {(() => {
              const selSku = skus.find((x) => x.itemCode === form.itemCode);
              return (
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12, padding: 10, borderRadius: 10, border: '1px solid var(--border)', background: '#f8fafc' }}>
                  <img
                    src={selSku?.imageUrl || buildSimSkuSvgDataUrl(form.itemCode, selSku?.skuName)}
                    alt={selSku?.skuName || form.itemCode}
                    style={{ width: 84, height: 52, objectFit: 'cover', borderRadius: 8, border: '1px solid var(--border)', flexShrink: 0 }}
                  />
                  <div>
                    <div className="mono" style={{ fontSize: 12, fontWeight: 700, color: 'var(--primary)' }}>{form.itemCode}</div>
                    <div style={{ fontWeight: 700, fontSize: 13.5 }}>{selSku?.skuName || form.itemCode}</div>
                    <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>Landed Cost: {fmtVnd(selSku?.landedCostVnd ?? result?.landedCostVnd ?? 0)} · Kênh {form.channelCode}</div>
                  </div>
                </div>
              );
            })()}

            <form onSubmit={runSim} className="form-grid">
              <div className="field full">
                <label>Sản phẩm (SKU)</label>
                <select className="select" value={form.itemCode} onChange={(e) => setForm({ ...form, itemCode: e.target.value })}>
                  {skus.length === 0 && <option value="">-- Đang tải SKU --</option>}
                  {skus.map((s) => (
                    <option key={s.itemCode} value={s.itemCode}>
                      {s.itemCode} — {s.skuName} (Vốn: {fmtVnd(s.landedCostVnd)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label>Kênh bán hàng</label>
                <select className="select" value={form.channelCode} onChange={(e) => setForm({ ...form, channelCode: e.target.value })}>
                  {channels.length === 0 && <option value="">-- Đang tải kênh bán --</option>}
                  {channels.map((c) => (
                    <option key={c.channelCode} value={c.channelCode}>
                      {c.channelCode} — {c.channelName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label>Hạng khách hàng (Tier)</label>
                <select className="select" value={form.customerTierCode} onChange={(e) => setForm({ ...form, customerTierCode: e.target.value })}>
                  {tiers.length === 0 && <option value="">-- Đang tải hạng --</option>}
                  {tiers.map((t) => (
                    <option key={t.tierCode} value={t.tierCode}>
                      {t.tierCode} — {t.tierName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label>Số lượng (Tự động nhảy bậc MOQ)</label>
                <input className="input" type="number" min="1" value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} />
              </div>

              <div className="field">
                <label>Khuyến mãi thêm (%)</label>
                <input className="input" type="number" step="0.5" min="0" max="80" value={form.promoPct} onChange={(e) => setForm({ ...form, promoPct: e.target.value })} />
              </div>

              <div className="field">
                <label>Voucher / Giảm tiền mặt (VND/sp)</label>
                <input className="input" type="number" min="0" value={form.promoFixedVnd} onChange={(e) => setForm({ ...form, promoFixedVnd: e.target.value })} />
              </div>

              <div className="field">
                <label>Giá bán giả định (tùy chọn, VND)</label>
                <input className="input" type="number" min="0" placeholder="Để trống = lấy giá Active" value={form.customUnitPriceVnd} onChange={(e) => setForm({ ...form, customUnitPriceVnd: e.target.value })} />
              </div>

              <div className="field full">
                <label>Giá vốn Landed Cost giả định (tùy chọn, VND)</label>
                <input className="input" type="number" min="0" placeholder="Để trống = lấy từ SKU Cost Master" value={form.customLandedCostVnd} onChange={(e) => setForm({ ...form, customLandedCostVnd: e.target.value })} />
              </div>

              <div className="field full">
                <button type="submit" className="btn btn-primary" disabled={loading}>
                  {loading ? 'Đang tính toán Waterfall...' : 'Chạy Mô phỏng Giá & Biên Lợi nhuận'}
                </button>
              </div>
            </form>
          </div>

          <div className="card">
            <div className="toolbar">
              <div>
                <div style={{ fontSize: 15.5, fontWeight: 700 }}>Kết quả Price Waterfall &amp; Margin Guard</div>
                <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                  {result ? `${result.itemCode} · ${result.channelName} · ${result.volumeBracketLabel}` : ''}
                </div>
              </div>
              {result && (
                <span className={`badge ${verdict === 'PASS' ? 'badge-ok' : verdict === 'WARNING' ? 'badge-warn' : 'badge-danger'}`}>
                  Guardrail: {verdict}
                </span>
              )}
            </div>

            {result && (
              <>
                <div className={`alert-banner ${verdictClass}`}>
                  <strong>{result.guardrail.reason}</strong>
                  <div style={{ fontSize: 12, marginTop: 4 }}>
                    Quy tắc: {result.guardrail.ruleCode} · Sàn tối thiểu: {fmtPct(result.guardrail.minFloorMarginPct)} · Cảnh báo: {fmtPct(result.guardrail.warningMarginPct)} · Mục tiêu: {fmtPct(result.guardrail.targetMarginPct)}
                  </div>
                </div>

                <div className="kpi-grid kpi-grid-3">
                  <div className="kpi-card">
                    <div className="kpi-label">Giá Khách hàng trả</div>
                    <div className="kpi-value" style={{ fontSize: 19 }}>{fmtVnd(result.finalCustomerPriceVnd)}</div>
                    <div className="kpi-sub">Tổng đơn ({result.qty} sp): {fmtVnd(result.orderTotalVnd)}</div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">Biên LN ròng (Net Margin)</div>
                    <div className="kpi-value" style={{ fontSize: 19, color: verdict === 'BLOCK' ? 'var(--danger)' : 'var(--primary)' }}>
                      {fmtPct(result.netMarginPct)}
                    </div>
                    <div className="kpi-sub">LN ròng/sp: {fmtVnd(result.netContributionVnd)}</div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">Giá Hòa vốn / Giá Sàn</div>
                    <div className="kpi-value" style={{ fontSize: 19 }}>{fmtVnd(result.floorPriceVnd)}</div>
                    <div className="kpi-sub">Hòa vốn kênh: {fmtVnd(result.breakEvenPriceVnd)}</div>
                  </div>
                </div>

                <div className="table-wrap" style={{ marginBottom: 12 }}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Thành phần Price Waterfall (1 đơn vị)</th>
                        <th className="num">Giá trị (VND)</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr><td>Giá niêm yết gốc (Base List Price)</td><td className="num">{fmtVnd(result.baseListPriceVnd)}</td></tr>
                      <tr><td>Chiết khấu Hạng / Bậc MOQ ({fmtPct(result.tierDiscountPct)})</td><td className="num">-{fmtVnd(result.tierDiscountVnd)}</td></tr>
                      <tr><td>Khuyến mãi &amp; Voucher thêm</td><td className="num">-{fmtVnd(result.promoDiscountVnd)}</td></tr>
                      <tr><td><strong>Giá bán cuối cùng (Đã gồm VAT {result.vatRatePct}%)</strong></td><td className="num"><strong>{fmtVnd(result.finalCustomerPriceVnd)}</strong></td></tr>
                      <tr><td>Doanh thu thuần trước VAT</td><td className="num">{fmtVnd(result.netRevenueExVatVnd)}</td></tr>
                      <tr><td>Giá vốn nhập kho (Landed Cost)</td><td className="num">-{fmtVnd(result.landedCostVnd)}</td></tr>
                      <tr><td>Phí cố định sàn + Thanh toán + Freeship + Voucher</td><td className="num">-{fmtVnd(result.channelFees.commissionVnd + result.channelFees.paymentFeeVnd + result.channelFees.freeshipVnd + result.channelFees.voucherXtraVnd)}</td></tr>
                      <tr><td>Hoa hồng Affiliate + Thuế khấu trừ sàn + PiShip + Đóng gói</td><td className="num">-{fmtVnd(result.channelFees.affiliateVnd + result.channelFees.taxWithholdVnd + result.channelFees.piShipVnd + result.channelFees.packagingVnd)}</td></tr>
                      <tr><td>Dự phòng Hoàn hủy COD (RTO)</td><td className="num">-{fmtVnd(result.channelFees.expectedRtoVnd)}</td></tr>
                      <tr>
                        <td><strong>Lợi nhuận ròng thực thu (Net Contribution)</strong></td>
                        <td className="num" style={{ color: result.netContributionVnd < 0 ? 'var(--danger)' : 'var(--ok)' }}>
                          <strong>{fmtVnd(result.netContributionVnd)} ({fmtPct(result.netMarginPct)})</strong>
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
            )}
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="grid-2">
            <div className="card">
              <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 6 }}>
                Mô phỏng Độ Co giãn Cầu (Price Elasticity Curve)
              </div>
              <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 12 }}>
                Tìm điểm giá tối ưu Lợi nhuận gộp theo hệ số co giãn E (-0.5 đến -2.5) từ -15% đến +15%.
              </div>
              <form onSubmit={runElasticity} className="form-grid">
                <div className="field full">
                  <label>Sản phẩm (SKU)</label>
                  <select className="select" value={elForm.itemCode} onChange={(e) => setElForm({ ...elForm, itemCode: e.target.value })}>
                    {skus.length === 0 && <option value="">-- Đang tải SKU --</option>}
                    {skus.map((s) => (
                      <option key={s.itemCode} value={s.itemCode}>{s.itemCode} — {s.skuName}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Kênh bán</label>
                  <select className="select" value={elForm.channelCode} onChange={(e) => setElForm({ ...elForm, channelCode: e.target.value })}>
                    {channels.length === 0 && <option value="">-- Đang tải kênh --</option>}
                    {channels.map((c) => <option key={c.channelCode} value={c.channelCode}>{c.channelCode}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label>Sản lượng gốc (đơn/tháng)</label>
                  <input className="input" type="number" min="1" value={elForm.baseUnitVolume} onChange={(e) => setElForm({ ...elForm, baseUnitVolume: e.target.value })} />
                </div>
                <div className="field">
                  <label>Hệ số co giãn E (âm)</label>
                  <input className="input" type="number" step="0.1" value={elForm.priceElasticityCoeff} onChange={(e) => setElForm({ ...elForm, priceElasticityCoeff: e.target.value })} />
                </div>
                <div className="field">
                  <label>Giá gốc giả định (VND)</label>
                  <input className="input" type="number" placeholder="Mặc định = giá Active" value={elForm.basePriceVnd} onChange={(e) => setElForm({ ...elForm, basePriceVnd: e.target.value })} />
                </div>
                <div className="field full">
                  <button type="submit" className="btn btn-primary" disabled={elBusy}>
                    {elBusy ? 'Đang chạy đường cong...' : 'Tính Đường cong Lợi nhuận Tối ưu'}
                  </button>
                </div>
              </form>
            </div>

            <div className="card">
              <div className="toolbar">
                <div>
                  <div style={{ fontSize: 15, fontWeight: 700 }}>Đề xuất Điểm giá Tối ưu Lợi nhuận</div>
                  <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                    {elData ? `${elData.itemCode} (${elData.skuName}) · Giá gốc ${fmtVnd(elData.basePriceVnd)}` : ''}
                  </div>
                </div>
              </div>
              {elData?.optimalPoint && (
                <div className="alert-banner alert-ok">
                  <strong>Điểm tối ưu ({elData.optimalPoint.priceDeltaPct >= 0 ? '+' : ''}{elData.optimalPoint.priceDeltaPct}%): {fmtVnd(elData.optimalPoint.priceVnd)}</strong>
                  <div style={{ fontSize: 12, marginTop: 4 }}>
                    Sản lượng dự kiến: {elData.optimalPoint.projectedVolume} sp · Tổng LN ròng: {fmtVnd(elData.optimalPoint.projectedProfitVnd)} ({fmtPct(elData.optimalPoint.netMarginPct)})
                  </div>
                </div>
              )}
              {elData && (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Biến động</th>
                        <th className="num">Giá đề xuất</th>
                        <th className="num">SL dự kiến</th>
                        <th className="num">Tổng LN</th>
                        <th className="num">Biên%</th>
                        <th>Guard</th>
                        <th>Lưu</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(elData.curve || []).map((pt) => (
                        <tr key={pt.priceDeltaPct}>
                          <td className="mono">{pt.priceDeltaPct >= 0 ? `+${pt.priceDeltaPct}%` : `${pt.priceDeltaPct}%`}</td>
                          <td className="num"><strong>{fmtVnd(pt.priceVnd)}</strong></td>
                          <td className="num">{pt.projectedVolume}</td>
                          <td className="num">{fmtVnd(pt.projectedProfitVnd)}</td>
                          <td className="num">{fmtPct(pt.netMarginPct)}</td>
                          <td>
                            <span className={`badge ${pt.verdict === 'PASS' ? 'badge-ok' : pt.verdict === 'WARNING' ? 'badge-warn' : 'badge-danger'}`}>
                              {pt.verdict}
                            </span>
                          </td>
                          <td>
                            <button type="button" className="btn btn-sm" onClick={() => saveScenarioFromPoint(pt)}>Lưu KB</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          <div className="card">
            <div className="toolbar">
              <div>
                <div style={{ fontSize: 15, fontWeight: 700 }}>Thư viện Kịch bản đã lưu &amp; Đẩy sang Draft ({scenarios.totalCount})</div>
              </div>
              <div className="toolbar-group">
                <input
                  className="input"
                  placeholder="Tìm mã KB, SKU..."
                  value={scSearch}
                  onChange={(e) => { setScSearch(e.target.value); loadScenarios(1, scenarios.pageSize, e.target.value); }}
                />
              </div>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Mã KB</th>
                    <th>Tên kịch bản</th>
                    <th>SKU · Kênh</th>
                    <th className="num">Giá mô phỏng</th>
                    <th className="num">SL</th>
                    <th className="num">LN gộp dự kiến</th>
                    <th className="num">Biên%</th>
                    <th>Guardrail</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {(scenarios.items || []).map((s) => (
                    <tr key={s.id}>
                      <td className="mono"><strong>{s.scenarioCode}</strong></td>
                      <td>{s.scenarioName}</td>
                      <td className="mono">{s.itemCode} · {s.channelCode}</td>
                      <td className="num"><strong>{fmtVnd(s.simulatedPriceVnd)}</strong></td>
                      <td className="num">{s.projectedVolume}</td>
                      <td className="num">{fmtVnd(s.projectedGrossProfitVnd)}</td>
                      <td className="num">{fmtPct(s.netMarginPct)}</td>
                      <td>
                        <span className={`badge ${s.guardrailVerdict === 'PASS' ? 'badge-ok' : s.guardrailVerdict === 'WARNING' ? 'badge-warn' : 'badge-danger'}`}>
                          {s.guardrailVerdict}
                        </span>
                      </td>
                      <td>
                        <div className="toolbar-group" style={{ flexWrap: 'nowrap' }}>
                          <button type="button" className="btn btn-sm btn-primary" disabled={s.guardrailVerdict === 'BLOCK'} onClick={() => pushToDraft(s.id)}>Đẩy Draft</button>
                          <button type="button" className="btn btn-sm btn-danger" onClick={() => deleteScenario(s.id)}>Xóa</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="pagination-bar">
              <span>Trang {scenarios.page} / {scenarios.totalPages} · Tổng {scenarios.totalCount} bản ghi</span>
              <div className="toolbar-group">
                <select className="select" value={scenarios.pageSize} onChange={(e) => loadScenarios(1, Number(e.target.value), scSearch)}>
                  <option value={15}>15 dòng/trang</option>
                  <option value={25}>25 dòng/trang</option>
                  <option value={50}>50 dòng/trang</option>
                </select>
                <button type="button" className="btn btn-sm" disabled={scenarios.page <= 1} onClick={() => loadScenarios(scenarios.page - 1, scenarios.pageSize, scSearch)}>Trước</button>
                <button type="button" className="btn btn-sm" disabled={scenarios.page >= scenarios.totalPages} onClick={() => loadScenarios(scenarios.page + 1, scenarios.pageSize, scSearch)}>Sau</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
