let onUnauthorizedHandler = null;
export function setUnauthorizedHandler(fn) {
  onUnauthorizedHandler = fn;
}

export function slugifyFileName(title, fallback = 'minipricing-du-lieu') {
  const slug = String(title || '')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  return slug || fallback;
}

export async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'include',
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {})
    }
  });
  if (res.status === 401 && !url.startsWith('/api/auth/')) {
    onUnauthorizedHandler?.();
    const err = new Error('AUTH_REQUIRED');
    err.status = 401;
    throw err;
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const msg = data?.error || data?.message || `HTTP ${res.status}`;
    const err = new Error(msg);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export async function downloadBinary(url, fallbackFilename, options = {}) {
  const res = await fetch(url, { credentials: 'include', ...options });
  if (res.status === 401) {
    onUnauthorizedHandler?.();
    const err = new Error('AUTH_REQUIRED');
    err.status = 401;
    throw err;
  }
  if (!res.ok) {
    let msg = `Xuất tệp thất bại (HTTP ${res.status})`;
    try {
      const j = await res.json();
      if (j?.error) msg = j.error;
    } catch (err) { console.warn('[VinaCore]', err?.message || err); }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const cd = res.headers.get('content-disposition') || '';
  const m = cd.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i);
  const filename = m ? decodeURIComponent(m[1]) : fallbackFilename;
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 2000);
}

export async function exportTableXlsx(title, sheetName, columns, rows, fileName = null, subtitle = '') {
  const safeBase = slugifyFileName(fileName || title || sheetName, 'minipricing-du-lieu');
  return downloadBinary('/api/v1/export/table.xlsx', `${safeBase}.xlsx`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, subtitle, sheetName, columns, rows, fileName: `${safeBase}.xlsx` })
  });
}

export async function exportTablePdf(title, subtitle, columns, rows, landscape = null, fileName = null) {
  const safeBase = slugifyFileName(fileName || title, 'minipricing-bao-cao');
  return downloadBinary('/api/v1/export/table.pdf', `${safeBase}.pdf`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, subtitle, columns, rows, landscape, fileName: `${safeBase}.pdf` })
  });
}

export function fmtVnd(v) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
  return `${Math.round(Number(v)).toLocaleString('vi-VN')} đ`;
}

export function fmtPct(v) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
  return `${Number(v).toFixed(1)}%`;
}

export function fmtDate(d) {
  if (!d) return 'Vô thời hạn';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return String(d).slice(0, 10);
  return dt.toLocaleDateString('vi-VN');
}

export function fmtDateInput(d) {
  if (!d) return '';
  return String(d).slice(0, 10);
}

/** Ô trống lấy mặc định; số 0 người dùng gõ vẫn được giữ và để máy chủ kiểm. */
export const numOr = (v, fallback) => (v === '' || v == null || Number.isNaN(Number(v)) ? fallback : Number(v));
