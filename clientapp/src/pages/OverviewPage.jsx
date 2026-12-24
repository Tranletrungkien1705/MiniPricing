import React, { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { apiFetch, exportTablePdf, exportTableXlsx, fmtPct, fmtVnd, numOr } from '../api';
import { Part, useSources } from '../components/DashPart';
import { VinaScene } from '../scene/VinaScene';
import { useVinaPageExport, VinaWorkflowMap } from '../vinacore-ui';

// Trả về thiếu trường thì coi là hỏng, để phần đó báo lỗi thay vì bỏ trống.
const need = (field) => (r) => { if (r?.[field] == null) throw new Error(`thiếu ${field}`); return r; };
const SOURCES = { dash: () => apiFetch('/api/spa/dashboard').then(need('pricedSkus')), moves: () => apiFetch('/api/spa/price-changes').then(need('weeks')) };
const TIERS = { Default: 'Niêm yết', 'Retail-TikTok': 'TikTok Shop', 'Retail-Shopee': 'Shopee', Dealer: 'Đại lý', VIP: 'Khách VIP', 'Showroom-VIP': 'Showroom VIP', 'B2B-MOQ20': 'Sỉ từ 20 cái', 'B2B-MOQ50': 'Sỉ từ 50 cái', 'B2B-MOQ200': 'Sỉ từ 200 cái' };
const tierName = (t) => TIERS[t] || t;
const COLORS = ['#a24102', '#8a5a00', '#5b6b1f', '#8f2f3f', '#3f5a6b'];
const STATUS = { Active: ['Đang dùng', 'good'], Draft: ['Bản nháp', 'off'], MarginSimulated: ['Đã mô phỏng', 'move'], PendingApproval: ['Chờ duyệt', 'wait'], Scheduled: ['Đã lên lịch', 'move'], Suspended: ['Tạm dừng', 'bad'], Rejected: ['Bị từ chối', 'bad'], Expired: ['Hết hạn', 'off'], Archived: ['Lưu trữ', 'off'] };
const short = (v) => (v >= 1e6 ? `${(v / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} triệu` : `${Math.round(v / 1e3).toLocaleString('vi-VN')} nghìn`);
const dayMonth = (d) => new Date(d).toLocaleDateString('vi-VN', { day: 'numeric', month: 'numeric' });

export function statusBadgeClass(st) {
  switch (st) {
    case 'Active': return 'badge badge-ok';
    case 'MarginSimulated': return 'badge badge-teal';
    case 'PendingApproval': return 'badge badge-warn';
    case 'Scheduled': return 'badge badge-info';
    case 'Suspended':
    case 'Rejected': return 'badge badge-danger';
    default: return 'badge badge-muted';
  }
}

export default function OverviewPage({ session, toast, refreshTick = 0 }) {
  const navigate = useNavigate();
  const [of, part] = useSources(SOURCES, refreshTick);
  const dash = of('dash'); const moves = of('moves');
  const [sku, setSku] = useState('DEN-MAN-HINH-PRO');
  const [tier, setTier] = useState('Retail-TikTok');
  const [qty, setQty] = useState('1');
  const [lookupResult, setLookupResult] = useState(null);

  useVinaPageExport({
    title: 'Tổng quan Chính sách Giá & Biên Lợi nhuận',
    onExportExcel: () => {
      const tiers = dash?.tierBreakdown || [];
      return exportTableXlsx(
        'Tổng quan Chính sách Giá & Phân bổ Theo Hạng',
        'TongQuanGia',
        ['Hạng / Kênh', 'Số SKU', 'Biên ròng TB (%)'],
        tiers.map((t) => [t.tier, String(t.count), String(t.avgNetMarginPct ?? '')]),
        'tong-quan-chinh-sach-gia',
        dash ? `Bảng giá hiệu lực: ${dash.activeLists}/${dash.totalLists} · Biên TB: ${dash.avgNetMarginPct}% · Vi phạm sàn: ${dash.floorBreachCount}` : ''
      );
    },
    onExportPdf: () => {
      const tiers = dash?.tierBreakdown || [];
      return exportTablePdf(
        'TỔNG QUAN ĐIỀU HÀNH CHÍNH SÁCH GIÁ & BIÊN LỢI NHUẬN',
        dash ? `Bảng giá Active: ${dash.activeLists}/${dash.totalLists} · Biên ròng TB: ${dash.avgNetMarginPct}% · Vi phạm sàn: ${dash.floorBreachCount} · Cảnh báo ĐT: ${dash.openPriceWarAlerts}` : 'Phân bổ chính sách giá theo hạng và kênh',
        ['Hạng / Kênh (Tier)', 'Số lượng SKU', 'Biên lợi nhuận ròng TB (%)'],
        tiers.map((t) => [t.tier, String(t.count), `${t.avgNetMarginPct ?? '—'}%`]),
        false,
        'tong-quan-chinh-sach-gia'
      );
    }
  }, [dash]);

  const workflowSteps = useMemo(() => {
    const pendingApprove = (dash?.pendingApprovalLists || 0) + (dash?.pendingOverridesCount || 0);
    const leaks = (dash?.floorBreachCount || 0) + (dash?.warningCount || 0);
    const draftCount = (dash?.draftLists || 0) + (dash?.simulatedLists || 0);
    return [
      {
        id: 'b1', stepNo: 1, phase: 'input',
        title: 'Danh mục SKU, Giá vốn & Phí Sàn 2026',
        subtitle: 'Chuẩn hóa Landed Cost, thuế GTGT & biểu phí sàn Shopee/TikTok/B2B.',
        role: 'Sản phẩm',
        count: dash ? `${dash.distinctSkus} SKU · ${dash.channelFeesCount ?? dash.channelSummary?.length ?? 0} kênh` : '—',
        to: '/masters/product-costs'
      },
      {
        id: 'b2', stepNo: 2, phase: 'input',
        title: 'Thiết lập Sàn biên & Quy tắc MarginGuard',
        subtitle: 'Đặt ngưỡng sàn tối thiểu & vùng cảnh báo chống bán lỗ theo kênh.',
        role: 'Tài chính',
        count: dash ? dash.guardrailRulesCount : '—',
        countLabel: 'quy tắc',
        to: '/masters/guardrails',
        passLabel: 'Soạn Bảng giá',
        passRoute: '/pricelists',
        failLabel: 'Rà soát Quy tắc Sàn',
        failRoute: '/masters/guardrails'
      },
      {
        id: 'b3', stepNo: 3, phase: 'process',
        title: 'Xây dựng Bảng giá Đa kênh & Bậc số lượng',
        subtitle: 'Soạn bảng giá Draft theo hạng đại lý/sàn & bậc sản lượng MOQ.',
        role: 'Pricing',
        count: dash ? dash.totalLists : '—',
        countLabel: draftCount > 0 ? `(${draftCount} đang soạn)` : 'bảng giá',
        pendingCount: draftCount > 0 ? draftCount : undefined,
        to: '/pricelists'
      },
      {
        id: 'b4', stepNo: 4, phase: 'process',
        title: 'Mô phỏng What-If & So sánh Diff',
        subtitle: 'Kiểm tra Price Waterfall, co giãn cầu & phát hiện biến động ≥ 25%.',
        role: 'Pricing',
        count: dash ? `${dash.avgNetMarginPct}%` : '—',
        countLabel: 'biên ròng TB',
        to: '/simulator?tab=waterfall',
        passLabel: 'Trình duyệt L1/L2',
        passRoute: '/approvals?tab=queue',
        failLabel: 'Soi Diff Biến động',
        failRoute: '/version-diff'
      },
      {
        id: 'b5', stepNo: 5, phase: 'approve',
        title: 'Trình duyệt Bảng giá Maker-Checker L1/L2',
        subtitle: 'Duyệt bảng giá PendingApproval & phiếu ngoại lệ Deal Desk theo SLA.',
        role: 'Ban GĐ',
        count: pendingApprove,
        countLabel: pendingApprove > 0 ? 'chờ duyệt' : 'đã duyệt',
        pendingCount: pendingApprove,
        status: pendingApprove > 0 ? 'warn' : 'ok',
        to: '/approvals?tab=queue',
        passLabel: 'Bật Repricing',
        passRoute: '/repricing?tab=rules',
        failLabel: 'Sửa Bảng giá Nháp',
        failRoute: '/pricelists?status=Draft'
      },
      {
        id: 'b6', stepNo: 6, phase: 'finance',
        title: 'Kích hoạt & Repricing Tự động',
        subtitle: 'Vận hành bảng giá Active, quy tắc bám giá & đồng bộ Outbox đa kênh.',
        role: 'Vận hành',
        count: dash ? dash.activeLists : '—',
        countLabel: dash?.outboxPendingCount ? `(${dash.outboxPendingCount} outbox)` : 'đang bật',
        pendingCount: dash?.outboxPendingCount > 0 ? dash.outboxPendingCount : undefined,
        status: dash?.outboxPendingCount > 0 ? 'warn' : 'ok',
        to: '/repricing?tab=rules',
        passLabel: 'Báo cáo Waterfall',
        passRoute: '/reports?tab=violations',
        failLabel: 'Cảnh báo Đối thủ',
        failRoute: '/competitors'
      },
      {
        id: 'b7', stepNo: 7, phase: 'done',
        title: 'Price Waterfall & Cảnh báo Rò rỉ Biên',
        subtitle: 'Giám sát vi phạm giá sàn, cảnh báo Price-War đối thủ & Audit giá.',
        role: 'Quản lý',
        count: leaks,
        countLabel: leaks > 0 ? 'cảnh báo biên' : 'an toàn',
        pendingCount: leaks > 0 ? leaks : undefined,
        status: (dash?.floorBreachCount || 0) > 0 ? 'danger' : leaks > 0 ? 'warn' : 'ok',
        to: '/reports?tab=violations'
      }
    ];
  }, [dash]);

  async function quickLookup(e) {
    e.preventDefault();
    try {
      const res = await apiFetch(
        `/api/spa/price?item=${encodeURIComponent(sku)}&tier=${encodeURIComponent(tier)}&qty=${numOr(qty, 1)}`
      );
      setLookupResult(res);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  const shelves = useMemo(() => (dash?.tierBreakdown || []).slice(0, 5).map((x, i) => ({ label: tierName(x.tier), count: x.count, avg: x.avgPrice, front: `${x.count} giá`, back: short(x.avgPrice), color: COLORS[i] })), [dash]);
  const scene = useMemo(() => ({ items: shelves }), [shelves]);
  const jobs = dash ? [
    [dash.floorBreachCount, 'giá đang dưới giá sàn', '/reports?tab=violations', 'bad'],
    [dash.pendingApprovalLists, 'bảng giá chờ duyệt', '/approvals?tab=queue'],
    [dash.pendingOverridesCount, 'đề nghị giá riêng chờ duyệt', '/approvals?tab=queue'],
    [dash.openPriceWarAlerts, 'đối thủ bán phá giá', '/competitors'],
    [dash.outboxPendingCount, 'thay đổi giá chưa gửi sang kênh bán', '/repricing?tab=outbox']
  ].filter((j) => j[0] > 0) : [];
  const channels = [...(dash?.channelSummary || [])].sort((a, b) => b.totalFeePct - a.totalFeePct);
  const feeMax = Math.max(1, ...channels.map((c) => c.totalFeePct));
  const moveMax = Math.max(1, ...(moves?.weeks || []).flatMap((w) => [w.up, w.down]));

  return (
    <div className="tg" data-dash="cot-dung">
      <div className="tg-side">
        <VinaScene className="tg-scene" label="Tháp thẻ giá, mỗi tầng một nhóm khách" load={() => import('../scene/pricetower.js')} data={scene}
          items={shelves.map((s) => ({ label: s.label, note: `${s.count} giá, bình quân ${fmtVnd(s.avg)}` }))} onPick={() => navigate('/pricelists')} />
      </div>
      <div className="tg-flow">
        <section className="tg-hero">
          <h2>Sản phẩm đang có giá</h2>
          <Part {...part('dash')} height={210}>
            <p className="tg-number">{dash?.pricedSkus?.toLocaleString('vi-VN')}</p>
            <p className="tg-line">{`${dash?.activeLists} bảng giá đang dùng. Sau phí sàn và giá vốn, mỗi 100 đồng bán ra còn lãi ${Number(dash?.avgNetMarginPct || 0).toLocaleString('vi-VN')} đồng.`}</p>
          </Part>
        </section>

        <section>
          <h3>Cần xử lý</h3>
          <Part {...part('dash')} height={180}>
            {jobs.length === 0 ? <p>Không có giá nào cần xử lý.</p> : (
              <ul className="tg-jobs">{jobs.map(([n, label, to, tone]) => <li key={label}><Link to={to}><strong className={tone}>{n}</strong><span>{label}</span></Link></li>)}</ul>
            )}
          </Part>
        </section>

        <section>
          <header className="tg-head"><h3>Đổi giá trong 8 tuần</h3><p className="tg-key"><i />Tăng<i className="down" />Giảm</p></header>
          <Part {...part('moves')} height={210}>
            {moves?.weeks.every((w) => !w.up && !w.down) ? <p>Tám tuần qua chưa đổi giá lần nào.</p> : <div className="tg-moves" role="img" aria-label={(moves?.weeks || []).map((w) => `Tuần ${dayMonth(w.from)}: ${w.up} lần tăng, ${w.down} lần giảm`).join('; ')}>
              {(moves?.weeks || []).map((w) => (
                <div key={w.from} title={`Tuần ${dayMonth(w.from)}: ${w.up} tăng, ${w.down} giảm`}>
                  <b>{w.up || ''}</b><i style={{ height: `${w.up / moveMax * 70}px` }} /><u style={{ height: `${w.down / moveMax * 70}px` }} /><b>{w.down || ''}</b><span>{dayMonth(w.from)}</span>
                </div>
              ))}
            </div>}
          </Part>
        </section>

        <section>
          <header className="tg-head"><h3>Giá vừa đổi</h3><Link className="dash-link" to="/reports?tab=audit">Xem lịch sử giá</Link></header>
          <Part {...part('moves')} height={330}>
            {moves?.recent?.length === 0 ? <p>Chưa có lần đổi giá nào.</p> : (
              <ul className="tg-list">{(moves?.recent || []).map((m) => (
                <li key={m.id}><Link to={m.priceListCode ? `/pricelists/${encodeURIComponent(m.priceListCode)}` : '/pricelists'}>
                  <span>{m.itemCode || m.priceListCode}</span><b>{fmtVnd(m.newPriceVnd)}</b>
                  <small>{[m.tier && tierName(m.tier), dayMonth(m.createdAt)].filter(Boolean).join(', ')}</small><small>{m.oldPriceVnd ? <s>{fmtVnd(m.oldPriceVnd)}</s> : 'giá mới'}</small>
                </Link></li>
              ))}</ul>
            )}
          </Part>
        </section>

        <section>
          <header className="tg-head"><h3>Bảng giá</h3><Link className="dash-link" to="/pricelists">Mở tất cả</Link></header>
          <Part {...part('dash')} height={260}>
            <ul className="tg-list">{(dash?.lists || []).slice(0, 6).map((l) => (
              <li key={l.code}><Link to={`/pricelists/${encodeURIComponent(l.code)}`}>
                <span>{l.name}</span><b>{`${l.items} giá`}</b>
                <small>{`${l.code}, từ ${dayMonth(l.effectiveFrom)}`}</small><small className={(STATUS[l.status] || [])[1]}>{(STATUS[l.status] || [l.status])[0]}</small>
              </Link></li>
            ))}</ul>
          </Part>
        </section>

        <section>
          <h3>Tra giá</h3>
          <form onSubmit={quickLookup} className="tg-form">
            <label>Mã hàng<input className="input" required value={sku} onChange={(e) => setSku(e.target.value)} /></label>
            <label>Nhóm khách<select className="select" value={tier} onChange={(e) => setTier(e.target.value)}>{Object.entries(TIERS).map(([k, name]) => <option key={k} value={k}>{name}</option>)}</select></label>
            <label>Số lượng<input className="input" type="number" min="1" required value={qty} onChange={(e) => setQty(e.target.value)} /></label>
            <button type="submit" className="btn btn-primary">Tra giá</button>
          </form>
          {lookupResult && (lookupResult.found ? (
            <p className="tg-found" role="status"><b>{fmtVnd(lookupResult.postTaxUnitPrice)}</b> một cái, đã gồm VAT {lookupResult.vatRatePct}%. {lookupResult.qty} cái là {fmtVnd(lookupResult.lineTotalVnd)}, theo bảng {lookupResult.priceList}.</p>
          ) : <p className="tg-found" role="status">{`Chưa có giá đang dùng cho ${lookupResult.item}.`}</p>)}
        </section>

        <section>
          <header className="tg-head"><h3>Phí trên từng kênh bán</h3><Link className="dash-link" to="/masters/channel-fees">Sửa phí</Link></header>
          <Part {...part('dash')} height={240}>
            <ul className="tg-fees">{channels.map((c) => (
              <li key={c.channelCode}><span>{c.channelName || c.channelCode}</span><b>{fmtPct(c.totalFeePct)}</b><i><em style={{ width: `${c.totalFeePct / feeMax * 100}%` }} /></i><small>{`Thêm ${fmtVnd(c.fixedFeeVnd)} mỗi đơn, hoàn ${fmtPct(c.rtoPct)}`}</small></li>
            ))}</ul>
          </Part>
        </section>
      </div>
      <div className="tg-map">
        <VinaWorkflowMap
          title="Quy trình quản lý giá"
          steps={workflowSteps}
          activeStepId={dash?.pendingApprovalLists > 0 || dash?.pendingOverridesCount > 0 ? 'b5' : dash?.floorBreachCount > 0 ? 'b7' : 'b4'}
          onSelectStep={(step) => { const target = step?.route || step?.to; if (target) navigate(target); }}
        />
      </div>
    </div>
  );
}
