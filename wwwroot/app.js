(function () {
  const TOKEN_KEY = 'minipricing_access_token';
  const APIKEY_KEY = 'minipricing_apikey';
  const DEFAULT_APIKEY = 'demo-pricing';
  let accessToken = sessionStorage.getItem(TOKEN_KEY) || '';
  let currentSession = null;

  function updateAuthUI() {
    const badge = document.getElementById('userBadge');
    const btnIn = document.getElementById('btnAuthLogin');
    const btnOut = document.getElementById('btnAuthLogout');
    if (currentSession && currentSession.authenticated) {
      const label = currentSession.name || currentSession.email || 'Người dùng';
      if (badge) { badge.textContent = label; badge.style.display = 'inline-flex'; }
      if (btnIn) btnIn.style.display = 'none';
      if (btnOut) btnOut.style.display = 'inline-flex';
    } else {
      if (badge) badge.style.display = 'none';
      if (btnIn) btnIn.style.display = 'inline-flex';
      if (btnOut) btnOut.style.display = 'none';
    }
  }

  function openLoginModal(errMsg) {
    const bg = document.getElementById('loginModalBg');
    const errEl = document.getElementById('loginError');
    if (errMsg) { errEl.textContent = errMsg; errEl.style.display = 'block'; }
    else { errEl.textContent = ''; errEl.style.display = 'none'; }
    bg.style.display = 'flex';
    setTimeout(() => {
      const emailEl = document.getElementById('loginEmail');
      if (emailEl && !emailEl.value) emailEl.focus();
      else document.getElementById('loginPassword')?.focus();
    }, 30);
  }

  function closeLoginModal() {
    document.getElementById('loginModalBg').style.display = 'none';
  }

  async function checkSession() {
    try {
      const r = await fetch('/api/auth/session', { credentials: 'include' });
      if (r.ok) {
        const s = await r.json();
        currentSession = s && s.authenticated ? s : null;
        updateAuthUI();
        return !!currentSession;
      }
    } catch {}
    currentSession = null;
    updateAuthUI();
    return false;
  }

  const MODULES = {
    overview: {
      title: 'Tổng quan',
      items: [
        { id: 'overview', label: 'Điều hành chính sách giá' },
        { id: 'pricelists', label: 'Danh sách bảng giá' }
      ]
    },
    pricelists: {
      title: 'Bảng giá',
      items: [
        { id: 'pricelists', label: 'Tất cả bảng giá' },
        { id: 'newList', label: 'Tạo bảng giá mới', action: 'newList' }
      ]
    },
    calculator: {
      title: 'Tra cứu giá',
      items: [
        { id: 'calculator', label: 'Công cụ tra giá hiệu lực' }
      ]
    }
  };

  let state = {
    tab: 'overview',
    subFilter: '',
    statusFilter: '',
    collapsed: false,
    dash: null
  };

  const fmtMoney = (n) => Number(n || 0).toLocaleString('vi-VN') + 'đ';
  const fmtDate = (s) => s ? String(s).slice(0, 10) : 'Vô thời hạn';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

  function statusBadge(st) {
    if (st === 'Active') return '<span class="badge success">Đang hiệu lực</span>';
    if (st === 'Draft') return '<span class="badge warning">Bản nháp</span>';
    if (st === 'Scheduled') return '<span class="badge info">Lên lịch</span>';
    return '<span class="badge secondary">Hết hiệu lực</span>';
  }

  function flash(text, ok = true) {
    const el = document.getElementById('flashBox');
    el.innerHTML = `<div class="flash ${ok ? 'ok' : 'err'}"><span>${esc(text)}</span></div>`;
    setTimeout(() => { if (el.firstChild) el.innerHTML = ''; }, 4500);
  }

  function downloadCsv(filename, headers, rows) {
    const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [headers.map(q).join(','), ...rows.map(r => r.map(q).join(','))].join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = filename; a.click();
    URL.revokeObjectURL(url);
  }

  async function apiReq(url, opts = {}) {
    const headers = { 'X-Api-Key': localStorage.getItem(APIKEY_KEY) || DEFAULT_APIKEY, ...(opts.headers || {}) };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (accessToken) headers['Authorization'] = 'Bearer ' + accessToken;
    const res = await fetch(url, {
      method: opts.method || 'GET',
      credentials: 'include',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (res.status === 401) {
      accessToken = '';
      sessionStorage.removeItem(TOKEN_KEY);
      currentSession = null;
      updateAuthUI();
      openLoginModal('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
      throw new Error('Phiên làm việc chưa xác thực.');
    }
    if (!res.ok) throw new Error(data?.error || data?.message || ('Lỗi HTTP ' + res.status));
    return data;
  }

  async function loadDash() {
    state.dash = await apiReq('/api/spa/dashboard');
  }

  async function downloadBinary(url, fallbackFilename, openPreview) {
    const headers = { 'X-Api-Key': localStorage.getItem(APIKEY_KEY) || DEFAULT_APIKEY };
    if (accessToken) headers['Authorization'] = 'Bearer ' + accessToken;
    const res = await fetch(url, { method: 'GET', credentials: 'include', headers });
    if (res.status === 401) {
      accessToken = '';
      sessionStorage.removeItem(TOKEN_KEY);
      currentSession = null;
      updateAuthUI();
      openLoginModal('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
      throw new Error('Phiên làm việc chưa xác thực.');
    }
    if (!res.ok) throw new Error('Không thể xuất tệp (HTTP ' + res.status + ').');

    const blob = await res.blob();
    const disp = res.headers.get('Content-Disposition') || '';
    const m = /filename\*?=(?:UTF-8'')?["']?([^"';\n]+)["']?/i.exec(disp);
    const filename = m ? decodeURIComponent(m[1]) : fallbackFilename;
    const blobUrl = URL.createObjectURL(blob);

    if (openPreview) {
      const win = window.open(blobUrl, '_blank');
      if (!win) {
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = filename;
        a.click();
      }
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    } else {
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
    }
  }

  function renderSidebar() {
    const mod = MODULES[state.tab] || MODULES.overview;
    document.getElementById('sidebarTitle').textContent = mod.title;
    document.getElementById('bcModule').textContent = mod.title;
    const activeItem = mod.items.find(i => i.id === state.tab) || mod.items[0];
    document.getElementById('bcView').textContent = activeItem ? activeItem.label : mod.title;

    const q = state.subFilter.trim().toLowerCase();
    const list = document.getElementById('subnavList');
    list.innerHTML = mod.items
      .filter(i => i.label.toLowerCase().includes(q))
      .map(i => `<button type="button" class="vc-sublink ${!i.action && i.id === state.tab ? 'active' : ''}" data-sub="${i.id}" data-action="${i.action || ''}">
        <span>${esc(i.label)}</span>
      </button>`).join('');
    list.querySelectorAll('.vc-sublink').forEach(btn => {
      btn.onclick = () => {
        const act = btn.getAttribute('data-action');
        if (act === 'newList') openNewListModal();
        else switchTab(btn.getAttribute('data-sub'));
      };
    });
  }

  function switchTab(tab) {
    state.tab = tab;
    document.querySelectorAll('.vc-top-tab').forEach(b => b.classList.toggle('active', b.getAttribute('data-tab') === tab));
    renderSidebar();
    renderView();
  }

  function renderView() {
    const el = document.getElementById('mainView');
    if (state.tab === 'overview') renderOverview(el);
    else if (state.tab === 'pricelists') renderPriceLists(el);
    else if (state.tab === 'calculator') renderCalculator(el);
  }

  function priceListTableHtml(lists) {
    if (!lists.length) return '<p class="muted">Chưa có bảng giá nào.</p>';
    return `
      <div class="table-wrap">
        <table>
          <thead><tr><th>Mã bảng giá</th><th>Tên chính sách giá</th><th>Từ ngày</th><th>Đến ngày</th><th class="center">Số dòng giá</th><th>Trạng thái</th></tr></thead>
          <tbody>
            ${lists.map(l => `
              <tr class="clickable" data-list-code="${esc(l.code)}">
                <td class="mono" style="font-weight:700;color:var(--brand);">${esc(l.code)}</td>
                <td style="font-weight:600;">${esc(l.name)}</td>
                <td class="mono">${fmtDate(l.effectiveFrom)}</td>
                <td class="mono">${fmtDate(l.effectiveTo)}</td>
                <td class="center"><span class="badge primary">${l.items} SKU</span></td>
                <td>${statusBadge(l.status)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderOverview(el) {
    const d = state.dash || { totalLists: 0, activeLists: 0, draftLists: 0, expiredLists: 0, totalItems: 0, distinctSkus: 0, tierBreakdown: [], lists: [] };
    const maxT = Math.max(1, ...(d.tierBreakdown || []).map(t => t.count));

    el.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi"><div class="kpi-top"><span class="kpi-label">Tổng số bảng giá</span></div><div class="kpi-val">${d.totalLists}</div><div class="kpi-sub"><span>MasterData Pricing</span><span class="badge primary">Đồng bộ</span></div></div>
        <div class="kpi"><div class="kpi-top"><span class="kpi-label">Bảng giá đang hiệu lực</span></div><div class="kpi-val" style="color:var(--ok);">${d.activeLists}</div><div class="kpi-sub"><span>Đang áp dụng bán hàng</span><span class="badge success">Active</span></div></div>
        <div class="kpi"><div class="kpi-top"><span class="kpi-label">Bản nháp chờ duyệt</span></div><div class="kpi-val" style="color:var(--warn);">${d.draftLists}</div><div class="kpi-sub"><span>Cho phép chỉnh sửa giá</span><span class="badge warning">Draft</span></div></div>
        <div class="kpi"><div class="kpi-top"><span class="kpi-label">Tổng dòng cấu hình giá</span></div><div class="kpi-val" style="color:var(--brand);">${d.totalItems}</div><div class="kpi-sub"><span>${d.distinctSkus} mã hàng hóa</span><span class="badge info">3 hạng giá</span></div></div>
      </div>

      <div class="charts-grid">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Phân bổ dòng giá theo hạng khách hàng (Tier)</h2>
            <button type="button" class="btn sm" id="ovNewList">+ Tạo bảng giá</button>
          </div>
          ${(d.tierBreakdown || []).map(t => `
            <div class="bar-row">
              <div class="bar-lbl">${esc(t.tier)}</div>
              <div class="bar-track"><div class="bar-fill" style="width:${(t.count / maxT) * 100}%;background:var(--brand);"></div></div>
              <div class="bar-val">${t.count} dòng · TB ${fmtMoney(t.avgPrice)}</div>
            </div>
          `).join('')}
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Kiểm tra giá hiệu lực nhanh</h2>
            <button type="button" class="btn ghost sm" id="ovCalcBtn">Mở tra cứu</button>
          </div>
          <div class="row" style="gap:10px;margin-bottom:10px;">
            <div style="flex:1;"><label>Mã hàng (SKU)</label><input id="qSku" value="XM-ALPHA-150" /></div>
            <div style="flex:1;"><label>Hạng (Tier)</label><select id="qTier"><option value="Default">Default</option><option value="Dealer">Dealer</option><option value="VIP">VIP</option></select></div>
          </div>
          <button type="button" class="btn sm" id="qRun">Tra giá ngay</button>
          <div id="qResult" style="margin-top:10px;"></div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Danh sách bảng giá gần đây</h2>
          <span class="muted">Nhấn vào bất kỳ bảng giá để xem chi tiết đơn giá, chỉnh sửa Draft hoặc Kích hoạt</span>
        </div>
        ${priceListTableHtml(d.lists || [])}
      </div>
    `;
    document.getElementById('ovNewList').onclick = openNewListModal;
    document.getElementById('ovCalcBtn').onclick = () => switchTab('calculator');
    document.getElementById('qRun').onclick = async () => {
      const sku = document.getElementById('qSku').value.trim();
      const tier = document.getElementById('qTier').value;
      const r = await apiReq(`/api/spa/price?item=${encodeURIComponent(sku)}&tier=${encodeURIComponent(tier)}`);
      const box = document.getElementById('qResult');
      if (r.found) {
        box.innerHTML = `<div class="flash ok"><b>${esc(r.item)}</b> (${esc(r.tier)}): <b class="tnum">${fmtMoney(r.price)}</b> — từ bảng <span class="mono">${esc(r.priceList)}</span></div>`;
      } else {
        box.innerHTML = `<div class="flash err">Không tìm thấy giá hiệu lực cho mã ${esc(sku)}.</div>`;
      }
    };
    bindRowClicks(el);
  }

  function renderPriceLists(el) {
    const all = state.dash?.lists || [];
    const filtered = state.statusFilter ? all.filter(l => l.status === state.statusFilter) : all;
    el.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Quản lý bảng giá MasterData</h2>
            <div class="muted">Nhấn vào dòng để cấu hình đơn giá theo Tier, nhân bản hoặc kích hoạt hiệu lực</div>
          </div>
          <div class="row">
            <select id="fListStatus" style="width:170px;">
              <option value="">Tất cả trạng thái</option>
              <option value="Active" ${state.statusFilter === 'Active' ? 'selected' : ''}>Đang hiệu lực</option>
              <option value="Draft" ${state.statusFilter === 'Draft' ? 'selected' : ''}>Bản nháp</option>
              <option value="Scheduled" ${state.statusFilter === 'Scheduled' ? 'selected' : ''}>Lên lịch</option>
              <option value="Expired" ${state.statusFilter === 'Expired' ? 'selected' : ''}>Hết hiệu lực</option>
            </select>
            <button type="button" class="btn sm" id="btnAddList">+ Tạo bảng giá mới</button>
          </div>
        </div>
        ${priceListTableHtml(filtered)}
      </div>
    `;
    document.getElementById('fListStatus').onchange = (e) => { state.statusFilter = e.target.value; renderPriceLists(el); };
    document.getElementById('btnAddList').onclick = openNewListModal;
    bindRowClicks(el);
  }

  function renderCalculator(el) {
    const today = new Date().toISOString().slice(0, 10);
    el.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Công cụ tra cứu giá hiệu lực (Live Price Calculator)</h2>
            <div class="muted">Tự động chọn bảng giá Active phủ ngày hiệu lực và fallback về Default nếu hạng chưa cấu hình riêng</div>
          </div>
        </div>
        <div class="row" style="gap:12px;margin-bottom:14px;">
          <div style="flex:1.2;"><label>Mã hàng hóa (SKU / Model) *</label><input id="cSku" value="XM-ALPHA-150" placeholder="VD: XM-ALPHA-150" /></div>
          <div style="flex:1;"><label>Hạng khách hàng (Tier)</label>
            <select id="cTier"><option value="Default">Default (Niêm yết)</option><option value="Dealer">Dealer (Đại lý)</option><option value="VIP">VIP (Đối tác chiến lược)</option></select>
          </div>
          <div style="flex:1;"><label>Ngày áp dụng</label><input type="date" id="cDate" value="${today}" /></div>
          <div style="flex:0.7;"><label>Số lượng</label><input type="number" id="cQty" min="1" value="1" /></div>
        </div>
        <button type="button" class="btn" id="cRun">Tính đơn giá hiệu lực</button>
        <div id="cOut"></div>
      </div>
    `;
    document.getElementById('cRun').onclick = async () => {
      const item = document.getElementById('cSku').value.trim();
      const tier = document.getElementById('cTier').value;
      const date = document.getElementById('cDate').value;
      const qty = Math.max(1, Number(document.getElementById('cQty').value) || 1);
      const r = await apiReq(`/api/spa/price?item=${encodeURIComponent(item)}&tier=${encodeURIComponent(tier)}&date=${encodeURIComponent(date)}`);
      const out = document.getElementById('cOut');
      if (!r.found) {
        out.innerHTML = `<div class="flash err" style="margin-top:14px;">Không có bảng giá hiệu lực nào phủ ngày ${esc(r.date)} cho mã <b>${esc(r.item)}</b>.</div>`;
        return;
      }
      out.innerHTML = `
        <div class="price-quote">
          <div class="dl" style="margin-bottom:0;">
            <div class="dl-item"><span class="k">Mã hàng</span><span class="v mono">${esc(r.item)}</span></div>
            <div class="dl-item"><span class="k">Bảng giá áp dụng</span><span class="v mono">${esc(r.priceList)}</span></div>
            <div class="dl-item"><span class="k">Hạng áp dụng</span><span class="v">${esc(r.tier)} ${r.fallbackToDefault ? '<span class="badge warning">Fallback Default</span>' : ''}</span></div>
            <div class="dl-item"><span class="k">Đơn giá</span><span class="v tnum" style="color:var(--brand);font-size:17px;">${fmtMoney(r.price)}</span></div>
            <div class="dl-item"><span class="k">Thành tiền (${qty} SP)</span><span class="v tnum" style="color:var(--ok);font-size:17px;">${fmtMoney(r.price * qty)}</span></div>
          </div>
        </div>
      `;
    };
  }

  function bindRowClicks(root) {
    root.querySelectorAll('tr[data-list-code]').forEach(tr => {
      tr.onclick = () => openListDrawer(tr.getAttribute('data-list-code'));
    });
  }

  function openDrawer(title, subtitle, bodyHtml, footHtml) {
    document.getElementById('drawerTitle').textContent = title;
    document.getElementById('drawerSub').textContent = subtitle || '';
    document.getElementById('drawerBody').innerHTML = bodyHtml;
    document.getElementById('drawerFoot').innerHTML = footHtml || '';
    document.getElementById('drawerBg').style.display = 'flex';
  }
  function closeDrawer() { document.getElementById('drawerBg').style.display = 'none'; }

  function openModal(title, bodyHtml) {
    document.getElementById('modalTitle').textContent = title;
    document.getElementById('modalBody').innerHTML = bodyHtml;
    document.getElementById('modalBg').style.display = 'flex';
  }
  function closeModal() { document.getElementById('modalBg').style.display = 'none'; }

  async function openListDrawer(code) {
    try {
      const data = await apiReq(`/api/spa/pricelists/${encodeURIComponent(code)}/items`);
      const stIdx = data.status === 'Draft' ? 0 : data.status === 'Active' ? 1 : 2;
      const isDraft = data.status === 'Draft';

      const body = `
        <div class="stepper">
          <div class="step-node ${stIdx > 0 ? 'done' : 'active'}"><div class="step-dot">${stIdx > 0 ? '✓' : '1'}</div><div class="step-label">Bản nháp (Draft)</div><div class="step-line"></div></div>
          <div class="step-node ${stIdx > 1 ? 'done' : stIdx === 1 ? 'active' : ''}"><div class="step-dot">${stIdx > 1 ? '✓' : '2'}</div><div class="step-label">Đang hiệu lực (Active)</div><div class="step-line"></div></div>
          <div class="step-node ${stIdx === 2 ? 'active' : ''}"><div class="step-dot">3</div><div class="step-label">Hết hiệu lực (Expired)</div></div>
        </div>

        <div class="dl">
          <div class="dl-item"><span class="k">Mã bảng giá</span><span class="v mono">${esc(data.list)}</span></div>
          <div class="dl-item"><span class="k">Hiệu lực từ</span><span class="v mono">${fmtDate(data.effectiveFrom)}</span></div>
          <div class="dl-item"><span class="k">Hiệu lực đến</span><span class="v mono">${fmtDate(data.effectiveTo)}</span></div>
          <div class="dl-item"><span class="k">Trạng thái</span><span class="v">${statusBadge(data.status)}</span></div>
        </div>

        ${isDraft ? `
          <div class="card" style="background:var(--surface-subtle);margin-bottom:14px;">
            <div style="font-weight:700;margin-bottom:8px;">+ Thiết lập / Cập nhật đơn giá (Chỉ cho phép khi Draft)</div>
            <div class="row" style="gap:8px;">
              <div style="flex:1.2;"><label>Mã hàng (SKU)</label><input id="dpSku" placeholder="VD: XM-ALPHA-150" /></div>
              <div style="flex:1;"><label>Hạng (Tier)</label><select id="dpTier"><option value="Default">Default</option><option value="Dealer">Dealer</option><option value="VIP">VIP</option></select></div>
              <div style="flex:1;"><label>Đơn giá (VND)</label><input type="number" id="dpPrice" placeholder="45000000" /></div>
              <div style="align-self:flex-end;"><button type="button" class="btn sm" id="dpAddBtn">Lưu giá</button></div>
            </div>
          </div>
        ` : `<div class="flash ok" style="background:var(--info-bg);color:#075985;border-color:var(--info-border);">Bảng giá đang ở trạng thái <b>${esc(data.status)}</b> được khóa chỉnh sửa trực tiếp để bảo toàn lịch sử. Hãy nhân bản sang Bản nháp mới nếu cần điều chỉnh giá.</div>`}

        <div class="section-h"><span>Danh sách đơn giá (${data.count} dòng)</span></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Mã hàng (SKU)</th><th>Hạng khách hàng</th><th class="right">Đơn giá (VND)</th>${isDraft ? '<th class="right">Thao tác</th>' : ''}</tr></thead>
            <tbody>
              ${(data.items || []).map(it => `
                <tr>
                  <td class="mono" style="font-weight:700;">${esc(it.itemCode)}</td>
                  <td><span class="badge ${it.tier === 'VIP' ? 'primary' : it.tier === 'Dealer' ? 'info' : 'secondary'}">${esc(it.tier)}</span></td>
                  <td class="right tnum" style="font-weight:700;">${fmtMoney(it.price)}</td>
                  ${isDraft ? `<td class="right"><button type="button" class="btn gray xs" data-del-sku="${esc(it.itemCode)}" data-del-tier="${esc(it.tier)}">Xóa</button></td>` : ''}
                </tr>
              `).join('')}
              ${!(data.items || []).length ? `<tr><td colspan="${isDraft ? 4 : 3}" class="muted center" style="padding:20px;">Chưa có dòng giá nào trong bảng này.</td></tr>` : ''}
            </tbody>
          </table>
        </div>
      `;

      let foot = `<button type="button" class="btn ghost sm" id="btnExportList">Xuất CSV</button><div class="row">`;
      foot += `<button type="button" class="btn ghost sm" id="btnCloneList">Nhân bản sang Nháp</button>`;
      if (isDraft) foot += `<button type="button" class="btn success sm" id="btnActivateList">Kích hoạt hiệu lực (Activate)</button>`;
      foot += `</div>`;

      openDrawer(`Bảng giá ${data.list}`, data.name, body, foot);

      const addBtn = document.getElementById('dpAddBtn');
      if (addBtn) addBtn.onclick = async () => {
        try {
          await apiReq(`/api/spa/pricelists/${encodeURIComponent(data.list)}/items`, {
            method: 'POST',
            body: {
              itemCode: document.getElementById('dpSku').value.trim(),
              tier: document.getElementById('dpTier').value,
              price: Number(document.getElementById('dpPrice').value)
            }
          });
          await loadDash(); renderView(); openListDrawer(data.list);
          flash('Đã lưu đơn giá mới vào bảng nháp.');
        } catch (e) { flash(e.message, false); }
      };

      document.querySelectorAll('[data-del-sku]').forEach(btn => {
        btn.onclick = async () => {
          const sku = btn.getAttribute('data-del-sku');
          const tier = btn.getAttribute('data-del-tier');
          await apiReq(`/api/spa/pricelists/${encodeURIComponent(data.list)}/items/${encodeURIComponent(sku)}/${encodeURIComponent(tier)}`, { method: 'DELETE' });
          await loadDash(); renderView(); openListDrawer(data.list);
          flash(`Đã xóa giá ${sku} (${tier}).`);
        };
      });

      document.getElementById('btnExportList').onclick = () => {
        downloadCsv(`${data.list}.csv`, ['MaHang', 'Hang', 'DonGia'], (data.items || []).map(i => [i.itemCode, i.tier, i.price]));
      };

      document.getElementById('btnCloneList').onclick = async () => {
        const newCode = `${data.list}-V${Math.floor(10 + Math.random() * 89)}`;
        const today = new Date().toISOString().slice(0, 10);
        await apiReq(`/api/spa/pricelists/${encodeURIComponent(data.list)}/clone`, {
          method: 'POST', body: { newCode, effectiveFrom: today, effectiveTo: null }
        });
        await loadDash(); renderView(); openListDrawer(newCode);
        flash(`Đã nhân bản thành bảng giá nháp ${newCode}.`);
      };

      const actBtn = document.getElementById('btnActivateList');
      if (actBtn) actBtn.onclick = async () => {
        const r = await apiReq(`/api/spa/pricelists/${encodeURIComponent(data.list)}/activate`, { method: 'POST' });
        await loadDash(); renderView(); openListDrawer(data.list);
        flash(`Đã kích hoạt bảng giá ${r.code}. Tự động hết hiệu lực ${r.expiredOverlaps} bảng chồng kỳ.`);
      };
    } catch (e) { flash(e.message, false); }
  }

  function openNewListModal() {
    const today = new Date().toISOString().slice(0, 10);
    const next90 = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
    openModal('Tạo bảng giá mới (Draft)', `
      <div class="row" style="margin-bottom:10px;">
        <div style="flex:1;"><label>Mã bảng giá *</label><input id="nlCode" value="PL-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 899)}" /></div>
        <div style="flex:1.6;"><label>Tên bảng giá *</label><input id="nlName" placeholder="VD: Bảng giá Khuyến mãi Mùa Hè" /></div>
      </div>
      <div class="row" style="margin-bottom:14px;">
        <div style="flex:1;"><label>Hiệu lực từ ngày *</label><input type="date" id="nlFrom" value="${today}" /></div>
        <div style="flex:1;"><label>Hiệu lực đến ngày</label><input type="date" id="nlTo" value="${next90}" /></div>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button type="button" class="btn gray sm" id="nlCancel">Hủy</button>
        <button type="button" class="btn sm" id="nlSave">Tạo bảng giá nháp</button>
      </div>
    `);
    document.getElementById('nlCancel').onclick = closeModal;
    document.getElementById('nlSave').onclick = async () => {
      try {
        const res = await apiReq('/api/spa/pricelists', {
          method: 'POST',
          body: {
            code: document.getElementById('nlCode').value.trim(),
            name: document.getElementById('nlName').value.trim(),
            effectiveFrom: document.getElementById('nlFrom').value,
            effectiveTo: document.getElementById('nlTo').value || null
          }
        });
        closeModal();
        await loadDash();
        switchTab('pricelists');
        openListDrawer(res.code);
        flash(`Đã tạo bảng giá nháp ${res.code}.`);
      } catch (e) { flash(e.message, false); }
    };
  }

  function openCmd() {
    const bg = document.getElementById('cmdBg');
    const inp = document.getElementById('cmdInput');
    const list = document.getElementById('cmdList');
    const cmds = [
      { label: 'Tổng quan chính sách giá', group: 'Tổng quan', fn: () => switchTab('overview') },
      { label: 'Quản lý tất cả bảng giá', group: 'Bảng giá', fn: () => switchTab('pricelists') },
      { label: 'Công cụ tra cứu giá hiệu lực', group: 'Tra cứu', fn: () => switchTab('calculator') },
      { label: 'Tạo bảng giá mới', group: 'Thao tác', fn: openNewListModal }
    ];
    const render = (q) => {
      list.innerHTML = cmds.filter(c => c.label.toLowerCase().includes(q.toLowerCase()))
        .map((c, i) => `<button type="button" class="cmd-item" data-ci="${i}"><span>${esc(c.label)}</span><span class="badge secondary">${esc(c.group)}</span></button>`).join('');
      list.querySelectorAll('.cmd-item').forEach(b => {
        b.onclick = () => { bg.style.display = 'none'; cmds[Number(b.getAttribute('data-ci'))].fn(); };
      });
    };
    inp.value = ''; render('');
    bg.style.display = 'flex';
    inp.focus();
    inp.oninput = () => render(inp.value);
  }

  document.querySelectorAll('.vc-top-tab').forEach(b => {
    b.onclick = () => switchTab(b.getAttribute('data-tab'));
  });
  document.getElementById('btnCollapse').onclick = () => {
    state.collapsed = !state.collapsed;
    document.getElementById('vcSidebar').classList.toggle('collapsed', state.collapsed);
  };
  document.getElementById('sidebarSearch').oninput = (e) => { state.subFilter = e.target.value; renderSidebar(); };
  document.getElementById('btnExportXlsx').onclick = async () => {
    try {
      await downloadBinary('/api/v1/export/pricing.xlsx', 'minipricing-bieu-gia-2026.xlsx', false);
      flash('Đã xuất biểu giá Excel (.xlsx) thành công.');
    } catch (e) { flash(e.message, false); }
  };
  document.getElementById('btnExportPdf').onclick = async () => {
    try {
      await downloadBinary('/api/v1/export/pricing.pdf', 'minipricing-bang-gia-chinh-sach-2026.pdf', true);
    } catch (e) { flash(e.message, false); }
  };
  document.getElementById('btnQuickNewList').onclick = openNewListModal;
  document.getElementById('btnQuickResolve').onclick = () => switchTab('calculator');
  document.getElementById('btnCmdOpen').onclick = openCmd;
  document.getElementById('btnAuthLogin').onclick = () => openLoginModal();
  document.getElementById('btnAuthLogout').onclick = async () => {
    try { await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }); } catch {}
    accessToken = '';
    sessionStorage.removeItem(TOKEN_KEY);
    currentSession = null;
    state.dash = null;
    updateAuthUI();
    renderView();
    openLoginModal();
  };

  document.querySelectorAll('[data-demo-email]').forEach(btn => {
    btn.onclick = () => {
      const inp = document.getElementById('loginEmail');
      inp.value = btn.getAttribute('data-demo-email') || '';
      document.getElementById('loginPassword')?.focus();
    };
  });

  document.getElementById('btnTogglePwd').onclick = () => {
    const pwd = document.getElementById('loginPassword');
    pwd.type = pwd.type === 'password' ? 'text' : 'password';
  };

  document.getElementById('loginForm').onsubmit = async (e) => {
    e.preventDefault();
    const email = document.getElementById('loginEmail').value.trim();
    const password = document.getElementById('loginPassword').value;
    const errEl = document.getElementById('loginError');
    const btn = document.getElementById('btnLoginSubmit');

    if (!email || !password) {
      errEl.textContent = 'Vui lòng nhập đầy đủ email và mật khẩu.';
      errEl.style.display = 'block';
      return;
    }

    errEl.style.display = 'none';
    btn.disabled = true;
    btn.innerHTML = '<span class="vc-spin"></span> <span>Đang xác thực tài khoản...</span>';

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch {}
      if (!res.ok) {
        errEl.textContent = data?.error || 'Sai email hoặc mật khẩu. Vui lòng kiểm tra lại.';
        errEl.style.display = 'block';
        return;
      }
      if (data?.access_token) {
        accessToken = data.access_token;
        sessionStorage.setItem(TOKEN_KEY, accessToken);
      }
      document.getElementById('loginPassword').value = '';
      closeLoginModal();
      await checkSession();
      await loadDash();
      renderSidebar();
      renderView();
      flash(`Xin chào ${currentSession?.name || email} — Đã đăng nhập thành công.`);
    } catch {
      errEl.textContent = 'Không thể kết nối đến máy chủ. Vui lòng thử lại.';
      errEl.style.display = 'block';
    } finally {
      btn.disabled = false;
      btn.textContent = 'Đăng nhập';
    }
  };

  document.getElementById('drawerClose').onclick = closeDrawer;
  document.getElementById('drawerBg').onclick = (e) => { if (e.target.id === 'drawerBg') closeDrawer(); };
  document.getElementById('modalClose').onclick = closeModal;
  document.getElementById('modalBg').onclick = (e) => { if (e.target.id === 'modalBg') closeModal(); };
  document.getElementById('cmdBg').onclick = (e) => { if (e.target.id === 'cmdBg') e.target.style.display = 'none'; };

  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openCmd(); }
    if (e.key === 'Escape') { closeDrawer(); closeModal(); document.getElementById('cmdBg').style.display = 'none'; }
  });

  checkSession().then(async (ok) => {
    renderSidebar();
    if (ok) {
      try {
        await loadDash();
        renderView();
      } catch (e) {
        renderView();
        flash(e.message, false);
      }
    } else {
      document.getElementById('mainView').innerHTML = `
        <div class="card" style="text-align:center;padding:42px 24px;">
          <h2 class="card-title" style="margin-bottom:8px;">Yêu cầu đăng nhập</h2>
          <p class="muted" style="margin-bottom:16px;">Vui lòng đăng nhập bằng tài khoản MiniSSO để quản trị bảng giá &amp; tra cứu đơn giá hiệu lực.</p>
          <button type="button" class="btn" id="btnPromptLogin">Đăng nhập ngay</button>
        </div>`;
      document.getElementById('btnPromptLogin').onclick = () => openLoginModal();
      openLoginModal();
    }
  });
})();
