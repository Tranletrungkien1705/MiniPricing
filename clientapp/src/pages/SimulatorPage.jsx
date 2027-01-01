import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { apiFetch, downloadBinary, exportTablePdf, exportTableXlsx, fmtPct, fmtVnd, numOr } from '../api';
import { useVinaPageExport, useVinaPageExportContext } from '../vinacore-ui';
import { PricingPending } from '../components/pricingMotion.jsx';

function buildSimSkuSvgDataUrl(code = 'SKU', name = 'Sản phẩm') {
  const safeCode = String(code || 'SKU').replace(/[<>&"']/g, '').slice(0, 20);
  const safeName = String(name || safeCode).replace(/[<>&"']/g, '').slice(0, 26);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="130" viewBox="0 0 220 130"><defs><linearGradient id="smg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#059669"/><stop offset="100%" stop-color="#0f172a"/></linearGradient></defs><rect width="220" height="130" rx="12" fill="url(#smg)"/><text x="16" y="34" font-family="monospace" font-size="11" font-weight="700" fill="#a7f3d0">${safeCode}</text><text x="16" y="72" font-family="sans-serif" font-size="14" font-weight="800" fill="#ffffff">${safeName}</text><text x="16" y="106" font-family="sans-serif" font-size="11" fill="#cbd5e1">MARGIN SIMULATOR</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}


const REF_GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const REF_MASTERS = [
  { name: 'items', field: 'itemCode', label: 'skuName', uppercase: true, url: '/api/v2/masters/product-costs?page=1&pageSize=50' },
  { name: 'channels', field: 'channelCode', label: 'channelName', uppercase: true, url: '/api/v2/masters/channel-fees?page=1&pageSize=50' },
  { name: 'tiers', field: 'tierCode', label: 'tierName', uppercase: false, url: '/api/v2/masters/customer-tiers?page=1&pageSize=50' }
];
const REF_WATERFALL = { itemCode: '', channelCode: '', tierCode: '', qty: '', unit: '', cost: '', promo: '', fixed: '' };
const REF_ELASTICITY = { itemCode: '', channelCode: '', base: '', volume: '', coeff: '', cost: '' };
const REF_MONEY = 1000000000;
const REF_VOLUME = 1000000;

export function pricingSimulatorMode(search) {
  const values = search.getAll('view');
  if (!values.length) return 'legacy';
  return values.length === 1 && values[0] === 'reference' ? 'reference' : 'invalid';
}

function referencePath(loc) {
  return /^\/simulator\/?$/i.test(loc.pathname) && pricingSimulatorMode(new URLSearchParams(loc.search)) === 'reference';
}

function referenceCode(value, uppercase) {
  return typeof value === 'string' && !!value && value === value.trim() &&
    !/[/\\\u0000-\u001f\u007f]/.test(value) && value.length <= 120 &&
    (!uppercase || value === value.toUpperCase());
}

function referenceOrg(value) {
  return typeof value === 'string' && REF_GUID.test(value) && value !== '00000000-0000-0000-0000-000000000000' ? value.toLowerCase() : null;
}

// Only actual active, unique records in the pages returned by the current native catalogue reads.
function referenceCatalogue(responses) {
  if (!Array.isArray(responses) || responses.length !== REF_MASTERS.length) throw Error('Không đủ nguồn danh mục.');
  let org = null;
  const catalogue = {};
  REF_MASTERS.forEach((m, index) => {
    const p = responses[index];
    if (!Array.isArray(p?.items) || p.page !== 1 || p.pageSize !== 50 || !Number.isInteger(p.totalCount) ||
        p.totalCount < 0 || p.items.length !== Math.min(50, p.totalCount)) throw Error('Phản hồi danh mục không hợp lệ.');
    const counts = new Map();
    for (const row of p.items) {
      const rOrg = referenceOrg(row?.orgId);
      if (!rOrg || (org && org !== rOrg)) throw Error('Danh mục trả về không cùng phạm vi tổ chức.');
      org = rOrg;
      const code = row[m.field];
      if (typeof code === 'string' && code) counts.set(code.toLowerCase(), (counts.get(code.toLowerCase()) || 0) + 1);
    }
    const options = p.items.filter(r => r.isActive === true && referenceCode(r[m.field], m.uppercase) &&
      counts.get(r[m.field].toLowerCase()) === 1).map(r => ({
        code: r[m.field], label: typeof r[m.label] === 'string' && r[m.label] ? r[m.label] : r[m.field],
        org: referenceOrg(r.orgId), recordedCost: m.name === 'items' && Number.isSafeInteger(r.landedCostVnd) &&
          r.landedCostVnd >= 0 && r.landedCostVnd <= REF_MONEY ? r.landedCostVnd : null
      }));
    catalogue[m.name] = { options, observed: p.items.length, total: p.totalCount };
  });
  return { ...catalogue, org };
}

function referenceSelect(catalogue, field, code) {
  const options = catalogue?.[field]?.options || [];
  const matches = options.filter(x => x.code === code && x.org === catalogue.org);
  if (!referenceCode(code, field !== 'tiers') || matches.length !== 1) throw Error('Chọn một mã đang hoạt động trong danh mục đã đọc.');
  return matches[0];
}

function referenceInteger(raw, min, max, label) {
  if (typeof raw !== 'string' || !/^(0|[1-9][0-9]*)$/.test(raw)) throw Error(label + ' phải nhập số nguyên rõ ràng.');
  const number = Number(raw);
  if (!Number.isSafeInteger(number) || number < min || number > max) throw Error(label + ' nằm ngoài giới hạn kỹ thuật của bản xem trước.');
  return number;
}

// Bounded decimal input, not a business policy or currency/tax validation.
function referenceDecimal(raw, min, max, label) {
  if (typeof raw !== 'string' || !/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]{1,2})?$/.test(raw)) throw Error(label + ' phải nhập số, tối đa 2 chữ số thập phân.');
  const number = Number(raw);
  if (!Number.isFinite(number) || number < min || number > max) throw Error(label + ' nằm ngoài giới hạn kỹ thuật của bản xem trước.');
  return number;
}

// Math.Round(decimal, 0) in the native explicit-price branch uses midpoint-to-even.
function referenceExpectedPrice(unit, percent, fixed) {
  const denominator = 10000n;
  const product = BigInt(unit) * BigInt(Math.round(percent * 100));
  let discount = product / denominator;
  const rest = product % denominator;
  if (rest * 2n > denominator || (rest * 2n === denominator && discount % 2n !== 0n)) discount++;
  const remaining = BigInt(unit) - discount - BigInt(fixed);
  if (remaining < 1n) throw Error('Chiết khấu không được làm giá giả định về 0 hoặc âm.');
  return Number(remaining);
}

function referenceRequest(kind, form, catalogue) {
  const item = referenceSelect(catalogue, 'items', form.itemCode);
  const channel = referenceSelect(catalogue, 'channels', form.channelCode);
  if (item.org !== channel.org) throw Error('Mã hàng và kênh không cùng danh mục tổ chức.');
  if (kind === 'waterfall') {
    const tier = referenceSelect(catalogue, 'tiers', form.tierCode);
    if (tier.org !== item.org) throw Error('Hạng khách không cùng danh mục tổ chức.');
    const qty = referenceInteger(form.qty, 1, REF_VOLUME, 'Số lượng');
    const unit = referenceInteger(form.unit, 1, REF_MONEY, 'Giá đơn vị giả định');
    const cost = referenceInteger(form.cost, 0, REF_MONEY, 'Giá vốn giả định');
    const promo = referenceDecimal(form.promo, 0, 100, 'Khuyến mãi theo %');
    const fixed = referenceInteger(form.fixed, 0, REF_MONEY, 'Khuyến mãi cố định');
    return { kind, expectedPrice: referenceExpectedPrice(unit, promo, fixed),
      path: '/api/v2/simulator/calculate', body: { itemCode: item.code, channelCode: channel.code,
        customerTierCode: tier.code, qty, promoPct: promo, promoFixedVnd: fixed,
        customUnitPriceVnd: unit, customLandedCostVnd: cost } };
  }
  if (kind !== 'elasticity') throw Error('Chọn đúng loại bản xem trước.');
  const base = referenceInteger(form.base, 1000, REF_MONEY, 'Giá gốc giả định');
  const volume = referenceInteger(form.volume, 1, REF_VOLUME, 'Sản lượng gốc giả định');
  const coefficient = referenceDecimal(form.coeff, -6, 0, 'Hệ số co giãn giả định');
  if (coefficient === 0) throw Error('Máy chủ thay hệ số 0 bằng giá trị mặc định; nhập hệ số âm rõ ràng.');
  const cost = referenceInteger(form.cost, 0, REF_MONEY, 'Giá vốn đối chiếu danh mục');
  if (item.recordedCost === null || cost !== item.recordedCost) throw Error('Giá vốn đối chiếu không khớp số nguyên trong danh mục; chưa chạy.');
  return { kind, expectedCost: cost, path: '/api/v2/simulator/elasticity',
    body: { itemCode: item.code, channelCode: channel.code, baseUnitVolume: volume, priceElasticityCoeff: coefficient, basePriceVnd: base } };
}

// Native calculation echoes only part of the input and omits provenance of base list/fee/tax/guardrail.
// Keep only the explicitly driven hypothetical response fields; do not expose hidden model decisions.
function referenceResult(request, response) {
  const b = request.body;
  if (!response || response.itemCode !== b.itemCode || response.channelCode !== b.channelCode) throw Error('Kết quả trả về không khớp mã hàng hoặc kênh.');
  if (request.kind === 'waterfall') {
    if (response.customerTierCode !== b.customerTierCode || response.qty !== b.qty ||
        response.landedCostVnd !== b.customLandedCostVnd || !Number.isSafeInteger(response.finalCustomerPriceVnd) ||
        response.finalCustomerPriceVnd !== request.expectedPrice) throw Error('Kết quả không khớp tham số giá giả định đã gửi.');
    return { kind: request.kind, itemCode: b.itemCode, channelCode: b.channelCode, tier: b.customerTierCode,
      qty: b.qty, unit: b.customUnitPriceVnd, cost: b.customLandedCostVnd, promo: b.promoPct,
      fixed: b.promoFixedVnd, hypotheticalAfterDiscount: response.finalCustomerPriceVnd };
  }
  if (request.kind !== 'elasticity' || response.basePriceVnd !== b.basePriceVnd ||
      response.baseUnitVolume !== b.baseUnitVolume || response.elasticityCoeff !== b.priceElasticityCoeff ||
      response.landedCostVnd !== request.expectedCost || !Array.isArray(response.curve) || response.curve.length !== 7) {
    throw Error('Kết quả đường cong không khớp tham số đã gửi.');
  }
  const deltas = [-15, -10, -5, 0, 5, 10, 15];
  const points = response.curve.map((row, i) => {
    if (row?.priceDeltaPct !== deltas[i] || !Number.isSafeInteger(row.priceVnd) || row.priceVnd <= 0 ||
        !Number.isSafeInteger(row.projectedVolume) || row.projectedVolume <= 0 ||
        row.priceVnd > 1150000000 + 1000 || row.projectedVolume > 1900001) throw Error('Bộ điểm giả định trả về không hợp lệ.');
    return { delta: row.priceDeltaPct, hypotheticalPrice: row.priceVnd, hypotheticalVolume: row.projectedVolume };
  });
  return { kind: request.kind, itemCode: b.itemCode, channelCode: b.channelCode, base: b.basePriceVnd,
    volume: b.baseUnitVolume, coefficient: b.priceElasticityCoeff, recordedCost: request.expectedCost, points };
}

const REFERENCE_CSS = `
.pricing-reference { min-width:0; display:grid; gap:14px; --ref-accent:var(--primary,#187b69); }
.pricing-reference .ref-shell { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1.05fr); gap:14px; align-items:start; }
.pricing-reference .ref-intro { display:flex; justify-content:space-between; align-items:flex-start; gap:14px; flex-wrap:wrap; padding:18px; }
.pricing-reference h1 { font-size:22px; line-height:1.2; margin:4px 0 7px; }
.pricing-reference .ref-muted { font-size:12.5px; line-height:1.6; color:var(--muted); }
.pricing-reference .ref-title { font-size:16px; font-weight:650; margin:0 0 10px; }
.pricing-reference .ref-tabs { display:flex; flex-wrap:wrap; gap:8px; }
.pricing-reference .ref-tabs button[aria-pressed=true] { color:var(--ref-accent); border-color:var(--ref-accent); font-weight:700; }
.pricing-reference .ref-form { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; }
.pricing-reference .ref-field { min-width:0; display:grid; gap:5px; font-size:12.5px; }
.pricing-reference .ref-field.full { grid-column:1/-1; }
.pricing-reference input,.pricing-reference select { width:100%; min-width:0; min-height:45px; }
.pricing-reference button { min-height:45px; min-width:45px; white-space:normal; }
.pricing-reference button:focus-visible,.pricing-reference input:focus-visible,.pricing-reference select:focus-visible { outline:2px solid var(--ref-accent); outline-offset:2px; }
.pricing-reference .ref-status { min-height:112px; border:1px solid var(--border); border-radius:12px; padding:14px; }
.pricing-reference .ref-result-grid { display:grid; gap:8px; grid-template-columns:repeat(2,minmax(0,1fr)); margin:12px 0; }
.pricing-reference .ref-result-grid>div { min-width:0; border:1px solid var(--border); padding:10px; border-radius:9px; overflow-wrap:anywhere; }
.pricing-reference .ref-result-value { font-size:18px; font-weight:650; font-variant-numeric:tabular-nums; }
.pricing-reference .table-wrap { max-width:100%; overflow:auto; }
.pricing-reference .table-wrap table { min-width:390px; }
@media(max-width:900px){.pricing-reference .ref-shell { grid-template-columns:minmax(0,1fr); }}
@media(max-width:420px){.pricing-reference .ref-form,.pricing-reference .ref-result-grid { grid-template-columns:minmax(0,1fr); } .pricing-reference .ref-intro { padding:12px; }}
@media(prefers-reduced-motion:reduce){.pricing-reference button,.pricing-reference input,.pricing-reference select { transition:none!important; animation:none!important; }}
`;

function PricingReferencePreview() {
  const loc = useLocation();
  const [kind, setKind] = useState('waterfall');
  const [form, setForm] = useState(REF_WATERFALL);
  const [catalogue, setCatalogue] = useState(null);
  const [catalogueError, setCatalogueError] = useState('');
  const [catalogueLoading, setCatalogueLoading] = useState(true);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  const loadEpoch = useRef(0);
  const runEpoch = useRef(0);
  const runRef = useRef(null);
  const currentRoute = useRef('');
  const route = loc.pathname + loc.search + loc.hash;
  currentRoute.current = route;
  const live = useCallback(() => mounted.current && currentRoute.current === route &&
    window.location.pathname + window.location.search + window.location.hash === route &&
    referencePath(window.location) && document.visibilityState !== 'hidden', [route]);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; loadEpoch.current++; runEpoch.current++; runRef.current = null; };
  }, []);
  const { setExportConfig } = useVinaPageExportContext();
  useLayoutEffect(() => { setExportConfig(null); }, [setExportConfig]);
  useVinaPageExport(null);
  const discard = useCallback(() => { runEpoch.current++; runRef.current = null; setResult(null); setError(''); setBusy(false); }, []);
  const load = useCallback(async () => {
    if (!live()) return;
    const n = ++loadEpoch.current;
    discard();
    setCatalogue(null);
    setCatalogueError('');
    setCatalogueLoading(true);
    try {
      const rows = await Promise.all(REF_MASTERS.map(m => apiFetch(m.url, { cache: 'no-store' })));
      if (live() && n === loadEpoch.current) setCatalogue(referenceCatalogue(rows));
    } catch {
      if (live() && n === loadEpoch.current) setCatalogueError('Không đọc được danh mục phù hợp. Kiểm tra phiên rồi đọc lại.');
    } finally {
      if (live() && n === loadEpoch.current) setCatalogueLoading(false);
    }
  }, [live, discard]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const invalidate = () => { discard(); setCatalogue(null); setCatalogueLoading(true); loadEpoch.current++; };
    const reread = () => { invalidate(); if (live()) load(); };
    const show = e => { if (e.persisted) reread(); };
    const onVisibility = () => { if (document.visibilityState === 'hidden') invalidate(); else reread(); };
    const events = ['storage', 'vinacore:rbac-updated', 'vinacore:auth-updated', 'vc-rbac-sync'];
    events.forEach(e => window.addEventListener(e, reread));
    window.addEventListener('pagehide', invalidate);
    window.addEventListener('pageshow', show);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      events.forEach(e => window.removeEventListener(e, reread));
      window.removeEventListener('pagehide', invalidate);
      window.removeEventListener('pageshow', show);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [live, load, discard]);

  const edit = (key, value) => { discard(); setForm(prev => ({ ...prev, [key]: value })); };
  const changeKind = next => {
    if (next === kind) return;
    discard(); setKind(next); setForm(next === 'waterfall' ? REF_WATERFALL : REF_ELASTICITY);
  };

  // Each explicit click captures all inputs; old A cannot win after A→B→A.
  const run = async e => {
    e.preventDefault();
    if (!live() || !catalogue || catalogueLoading || runRef.current) return;
    let request;
    try { request = referenceRequest(kind, form, catalogue); }
    catch (err) { discard(); setError(err.message); return; }
    const n = ++runEpoch.current;
    const ticket = { n, catalogueEpoch: loadEpoch.current, request };
    runRef.current = ticket;
    setResult(null); setError(''); setBusy(true);
    const current = () => live() && runRef.current === ticket && n === runEpoch.current && ticket.catalogueEpoch === loadEpoch.current;
    try {
      const response = await apiFetch(request.path, { method: 'POST', cache: 'no-store', _vcRefreshRetried: true, redirect: 'error', body: JSON.stringify(request.body) });
      if (!current()) return;
      const accepted = referenceResult(request, response);
      setResult(accepted);
    } catch (err) {
      if (current()) setError(err.message === 'AUTH_REQUIRED' ? 'Phiên làm việc cần được xác thực lại.' : 'Không xác minh được bản xem trước theo tham số đã gửi. Kiểm tra đầu vào rồi chạy lại.');
    } finally {
      if (current()) { runRef.current = null; setBusy(false); }
    }
  };

  const options = field => catalogue?.[field]?.options || [];
  const selected = options('items').find(x => x.code === form.itemCode);
  const choose = (key, field, label) => (
    <label className="ref-field full">{label}<select className="select" value={form[key]} onChange={e => edit(key, e.target.value)} aria-label={label} required>
      <option value="">— Chọn rõ mã —</option>
      {options(field).map(x => <option key={x.code} value={x.code}>{x.code} · {x.label}</option>)}
    </select></label>
  );
  const input = (key, label, hint) => (
    <label className="ref-field">{label}<input className="input" aria-label={label} type="text" inputMode="decimal" value={form[key]} placeholder={hint} onChange={e => edit(key, e.target.value)} required /></label>
  );

  return <section className="pricing-reference">
    <style>{REFERENCE_CSS}</style>
    <div className="card ref-intro">
      <div><span className="muted">PHÂN TÍCH · XEM TRƯỚC CHỈ ĐỌC</span><h1>Bản xem trước theo giả định</h1>
        <p className="ref-muted">Chọn mã từ danh mục đang hoạt động và nhập đầy đủ giả định. Không phát hành giá, gửi duyệt, ghi kịch bản hay xuất tệp. Không chứng nhận thuế, lợi nhuận, mức sàn hoặc giá bán thực tế.</p></div>
      <button type="button" className="btn" onClick={load} disabled={catalogueLoading}>Đọc lại danh mục</button>
    </div>
    <div className="ref-tabs" aria-label="Loại mô phỏng tham khảo">
      <button type="button" className="btn" aria-pressed={kind === 'waterfall'} onClick={() => changeKind('waterfall')}>Giá sau giảm giả định</button>
      <button type="button" className="btn" aria-pressed={kind === 'elasticity'} onClick={() => changeKind('elasticity')}>Đường cong giả định</button>
    </div>
    <div className="ref-shell">
      <div className="card ref-input-pane">
        <h2 className="ref-title">1. Xác định đầu vào</h2>
        <div className="ref-catalogue-status" aria-busy={catalogueLoading}>{catalogueLoading ? <PricingPending label="Đang đọc danh mục theo phiên…" /> : catalogueError ? <p role="alert" className="ref-muted">{catalogueError}</p> : catalogue && <p className="ref-muted">Đã đọc tối đa 50 mã mỗi danh mục; chỉ hiển thị mã đang hoạt động và duy nhất trong dữ liệu đã đọc. Không suy đoán mã ngoài phạm vi. Phạm vi tổ chức đối chiếu từ các bản ghi danh mục, không phải bằng chứng ràng buộc phiên máy chủ với từng kết quả.</p>}</div>
        <form className="ref-form" onSubmit={run}>
          {choose('itemCode','items','Mã hàng (SKU)')}
          {choose('channelCode','channels','Kênh bán')}
          {kind === 'waterfall' ? <>
            {choose('tierCode','tiers','Hạng khách')}
            {input('qty','Số lượng','1 đến 1.000.000')}
            {input('unit','Giá đơn vị giả định (VND)','Nhập số nguyên dương')}
            {input('cost','Giá vốn giả định (VND)','Nhập rõ, có thể là 0')}
            {input('promo','Giảm theo %','Nhập rõ, có thể là 0')}
            {input('fixed','Giảm cố định (VND)','Nhập rõ, có thể là 0')}
          </> : <>
            {input('base','Giá gốc giả định (VND)','Từ 1000')}
            {input('volume','Sản lượng gốc giả định','1 đến 1.000.000')}
            {input('coeff','Hệ số co giãn giả định','Số âm, từ -6 đến dưới 0')}
            {input('cost','Giá vốn đối chiếu (VND)','Nhập đúng giá vốn danh mục')}
            <p className="ref-muted full">Giá vốn ghi trong danh mục: {selected && selected.recordedCost !== null ? fmtVnd(selected.recordedCost) : 'Chưa có giá vốn số nguyên có thể đối chiếu'}. Không chứng nhận giá vốn có hiệu lực.</p>
          </>}
          <div className="ref-field full">
            <p className="ref-muted">Giới hạn kỹ thuật: tiền nguyên VND tối đa 1 tỷ, số lượng 1–1.000.000, thập phân tối đa 2 chữ số. Đây không phải giới hạn nghiệp vụ.</p>
            <button type="submit" className="btn btn-primary" disabled={busy || catalogueLoading || !catalogue}>{busy ? 'Đang chạy bản xem trước…' : 'Chạy bản xem trước'}</button>
          </div>
        </form>
      </div>
      <div className="card ref-result-pane" aria-live="polite" aria-busy={busy}>
        <h2 className="ref-title">2. Đọc kết quả tham khảo</h2>
        <p className="ref-muted">Chỉ hiển thị kết quả phụ thuộc trực tiếp vào giả định đã nhập và phản hồi khớp mã hiện tại. Dữ liệu giá niêm yết, thuế, phí, lợi nhuận, ngưỡng bảo vệ và điểm tối ưu phụ thuộc nguồn chưa được xác minh nên không hiển thị ở đây.</p>
        {error ? <div className="ref-status" role="alert">{error}</div> : busy ? <div role="status" className="ref-status"><PricingPending label="Đang chờ phản hồi từ lượt mô phỏng hiện tại…" announce={false} /></div> : !result ? <div role="status" className="ref-status">Chưa có kết quả. Nhập giả định rồi chạy bản xem trước; thay đổi đầu vào sẽ xóa kết quả trước đó.</div> : <div className="ref-status" data-reference-result={result.kind}>
          <p className="ref-muted">{result.itemCode} · {result.channelCode}{result.tier ? ' · '+result.tier : ''}</p>
          {result.kind === 'waterfall' ? <>
            <div className="ref-result-grid">
              <div><span className="ref-muted">Giá nhập giả định</span><div className="ref-result-value">{fmtVnd(result.unit)}</div></div>
              <div><span className="ref-muted">Sau giảm giả định (máy chủ)</span><div className="ref-result-value">{fmtVnd(result.hypotheticalAfterDiscount)}</div></div>
              <div><span className="ref-muted">Số lượng giả định</span><div className="ref-result-value">{result.qty}</div></div>
              <div><span className="ref-muted">Giá vốn nhập giả định</span><div className="ref-result-value">{fmtVnd(result.cost)}</div></div>
            </div>
            <p className="ref-muted">Giảm theo %: {result.promo}% · Giảm cố định: {fmtVnd(result.fixed)}. Không phải báo giá.</p>
          </> : <>
            <p className="ref-muted">Giá gốc giả định {fmtVnd(result.base)} · Sản lượng gốc {result.volume} · Hệ số {result.coefficient}. Điểm giá được máy chủ làm tròn đến 1.000 VND; sản lượng chỉ là giá trị của mô hình giả định, không phải dự báo thị trường.</p>
            <div className="table-wrap" data-no-row-detail="true"><table className="data-table"><thead><tr><th>Thay đổi giá</th><th className="num">Điểm giá giả định</th><th className="num">Sản lượng giả định</th></tr></thead><tbody>
              {result.points.map(p => <tr key={p.delta}><td>{p.delta}%</td><td className="num">{fmtVnd(p.hypotheticalPrice)}</td><td className="num">{p.hypotheticalVolume}</td></tr>)}
            </tbody></table></div>
          </>}
        </div>}
      </div>
    </div>
  </section>;
}

export default function SimulatorPage({ toast }) {
  const [search, setSearch] = useSearchParams();
  const mode = pricingSimulatorMode(search);
  const switchMode = reference => {
    const next = new URLSearchParams(search);
    if (reference) next.set('view', 'reference'); else next.delete('view');
    setSearch(next);
  };
  return <>
    <div className="pricing-reference" style={{ marginBottom: 14 }}>
      <style>{REFERENCE_CSS}</style>
      <div className="card ref-intro">
        <div><strong>{mode === 'reference' ? 'Chế độ xem trước chỉ đọc' : mode === 'legacy' ? 'Quy trình mô phỏng và thư viện hiện có' : 'Chế độ không xác định'}</strong>
          <div className="ref-muted">Chuyển chế độ không lưu giả định đang nhập. Quy trình hiện có được giữ riêng.</div></div>
        <div className="ref-tabs">
          {mode !== 'legacy' && <button type="button" className="btn" onClick={() => switchMode(false)}>Quy trình hiện có</button>}
          {mode !== 'reference' && <button type="button" className="btn btn-primary" onClick={() => switchMode(true)}>Bản xem trước theo giả định</button>}
        </div>
      </div>
    </div>
    {mode === 'reference' ? <PricingReferencePreview /> : mode === 'legacy' ? <LegacySimulatorPage toast={toast} /> : <div className="card" role="status">Chọn rõ chế độ trước khi chạy mô phỏng.</div>}
  </>;
}

function LegacySimulatorPage({ toast }) {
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
          qty: numOr(form.qty, 1),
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
          baseUnitVolume: numOr(elForm.baseUnitVolume, 200),
          priceElasticityCoeff: numOr(elForm.priceElasticityCoeff, -1.4),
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
