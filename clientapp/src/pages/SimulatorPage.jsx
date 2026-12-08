import React, { useEffect, useState } from 'react';
import { apiFetch, fmtPct, fmtVnd } from '../api';

export default function SimulatorPage({ toast }) {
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

  useEffect(() => {
    runSim();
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

  const verdict = result?.guardrail?.verdict;
  const verdictClass = verdict === 'PASS' ? 'alert-ok' : verdict === 'WARNING' ? 'alert-warn' : 'alert-danger';

  return (
    <div className="grid-2">
      <div className="card">
        <div style={{ fontSize: 15.5, fontWeight: 700, marginBottom: 4 }}>
          Tham số Mô phỏng Giá &amp; Biên Lợi nhuận Động
        </div>
        <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 14 }}>
          Nhập SKU, Kênh bán, Hạng khách, Số lượng MOQ, Khuyến mãi &amp; Giá vốn để tính Price Waterfall và Guardrail Pass/Block.
        </div>

        <form onSubmit={runSim} className="form-grid">
          <div className="field full">
            <label>Sản phẩm (SKU)</label>
            <select
              className="select"
              value={form.itemCode}
              onChange={(e) => setForm({ ...form, itemCode: e.target.value })}
            >
              {skus.map((s) => (
                <option key={s.itemCode} value={s.itemCode}>
                  {s.itemCode} — {s.skuName} (Vốn: {fmtVnd(s.landedCostVnd)})
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label>Kênh bán hàng</label>
            <select
              className="select"
              value={form.channelCode}
              onChange={(e) => setForm({ ...form, channelCode: e.target.value })}
            >
              {channels.map((c) => (
                <option key={c.channelCode} value={c.channelCode}>
                  {c.channelCode} — {c.channelName}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label>Hạng khách hàng (Tier)</label>
            <select
              className="select"
              value={form.customerTierCode}
              onChange={(e) => setForm({ ...form, customerTierCode: e.target.value })}
            >
              {tiers.map((t) => (
                <option key={t.tierCode} value={t.tierCode}>
                  {t.tierCode} — {t.tierName}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label>Số lượng (Tự động nhảy bậc MOQ)</label>
            <input
              className="input"
              type="number"
              min="1"
              value={form.qty}
              onChange={(e) => setForm({ ...form, qty: e.target.value })}
            />
          </div>

          <div className="field">
            <label>Khuyến mãi thêm (%)</label>
            <input
              className="input"
              type="number"
              step="0.5"
              min="0"
              max="80"
              value={form.promoPct}
              onChange={(e) => setForm({ ...form, promoPct: e.target.value })}
            />
          </div>

          <div className="field">
            <label>Voucher / Giảm tiền mặt (VND/sp)</label>
            <input
              className="input"
              type="number"
              min="0"
              value={form.promoFixedVnd}
              onChange={(e) => setForm({ ...form, promoFixedVnd: e.target.value })}
            />
          </div>

          <div className="field">
            <label>Giá bán giả định (tùy chọn, VND)</label>
            <input
              className="input"
              type="number"
              min="0"
              placeholder="Để trống = lấy giá Active"
              value={form.customUnitPriceVnd}
              onChange={(e) => setForm({ ...form, customUnitPriceVnd: e.target.value })}
            />
          </div>

          <div className="field full">
            <label>Giá vốn Landed Cost giả định (tùy chọn, VND)</label>
            <input
              className="input"
              type="number"
              min="0"
              placeholder="Để trống = lấy từ SKU Cost Master"
              value={form.customLandedCostVnd}
              onChange={(e) => setForm({ ...form, customLandedCostVnd: e.target.value })}
            />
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

            <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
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
  );
}
