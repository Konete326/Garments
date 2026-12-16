export type PrintFormat = 'thermal80' | 'thermal58' | 'a4';
export type ReceiptPrintFormat = PrintFormat;

export interface PrintPreferences {
  format: PrintFormat;
  silentPrint: boolean;
}

export interface PrintableReceiptItem {
  name: string;
  variant?: string;
  qty: number;
  unitPrice: number;
  discount?: number;
  lineTotal: number;
}

export interface PrintableReceiptData {
  salesId: string;
  timestamp: string;
  operatorName?: string;
  customerName: string;
  customerPhone?: string;
  items: PrintableReceiptItem[];
  subtotal: number;
  discount: number;
  total: number;
  paymentMode: string;
  splitPayments?: Array<{ method: string; amount: number }>;
  paymentAccountDetails?: string;
  tendered?: number;
  change?: number;
  note?: string;
  storeName?: string;
  storePhone?: string;
  storeAddress?: string;
  storeWebsite?: string;
  storeLogo?: string;
  footerNote?: string;
}
export type ReceiptPrintData = PrintableReceiptData;

interface ElectronBridge {
  printReceipt?: (payload: {
    html: string;
    format: PrintFormat;
    silent: boolean;
  }) => Promise<unknown> | unknown;
}

const PRINT_PREFS_KEY = 'edg_print_prefs';
const BRAND_PROFILE_KEY = 'edg_brand_profile';

let isPrinting = false;
let printingResetTimer: number | null = null;

function releasePrintLock() {
  isPrinting = false;
  if (printingResetTimer !== null) {
    window.clearTimeout(printingResetTimer);
    printingResetTimer = null;
  }
}

export function getPrintPreferences(): PrintPreferences {
  try {
    const raw = window.localStorage.getItem(PRINT_PREFS_KEY);
    if (!raw) return { format: 'thermal80', silentPrint: true };
    const parsed = JSON.parse(raw) as Partial<PrintPreferences>;
    const format: PrintFormat =
      parsed.format === 'thermal58' || parsed.format === 'a4' || parsed.format === 'thermal80'
        ? parsed.format
        : 'thermal80';
    return {
      format,
      silentPrint: parsed.silentPrint !== false,
    };
  } catch {
    return { format: 'thermal80', silentPrint: true };
  }
}

export function savePrintPreferences(prefs: PrintPreferences) {
  try {
    window.localStorage.setItem(PRINT_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

interface LiveBrandProfile {
  storeName?: string;
  brandName?: string;
  name?: string;
  phone?: string;
  storePhone?: string;
  address?: string;
  storeAddress?: string;
  website?: string;
  logo?: string;
  storeLogo?: string;
  footerNote?: string;
  receiptFooter?: string;
}

function readLiveBrandProfile(): LiveBrandProfile {
  try {
    const raw = window.localStorage.getItem(BRAND_PROFILE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as LiveBrandProfile;
  } catch {
    return {};
  }
}

function escapeHtml(value: string | number | undefined | null): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatPkr(amount: number): string {
  const num = Number.isFinite(amount) ? amount : 0;
  return `Rs ${Math.round(num).toLocaleString('en-PK')}`;
}

function resolveLogoUrl(raw?: string): string {
  const fallback =
    typeof window !== 'undefined' && window.location?.origin
      ? `${window.location.origin}/brand-logo.png`
      : '/brand-logo.png';
  const trimmed = (raw || '').trim();
  if (!trimmed) return fallback;
  const lower = trimmed.toLowerCase();
  if (
    lower.endsWith('/store.png') ||
    lower === 'store.png' ||
    lower.endsWith('/user.svg') ||
    lower === 'user.svg' ||
    lower.endsWith('/default.png') ||
    lower === 'default.png'
  ) {
    return fallback;
  }
  return trimmed;
}

function resolveReceiptBrand(data: PrintableReceiptData) {
  const brand = readLiveBrandProfile();
  return {
    storeName:
      brand.storeName || brand.brandName || brand.name || data.storeName || 'ELiteDev Garments',
    storePhone: brand.phone || brand.storePhone || data.storePhone || '',
    storeAddress: brand.address || brand.storeAddress || data.storeAddress || '',
    storeWebsite: brand.website || data.storeWebsite || '',
    storeLogo: resolveLogoUrl(brand.logo || brand.storeLogo || data.storeLogo),
    footerNote:
      brand.footerNote ||
      brand.receiptFooter ||
      data.footerNote ||
      'Thank you for shopping with us.',
  };
}

export function buildThermalReceiptLines(data: ReceiptPrintData): string[] {
  const { storeName, storePhone, storeAddress, storeWebsite, footerNote } =
    resolveReceiptBrand(data);

  const lines: string[] = [`# ${storeName}`];
  if (storeAddress) lines.push(`^${storeAddress}`);
  if (storePhone) lines.push(`^Tel: ${storePhone}`);
  if (storeWebsite) lines.push(`^${storeWebsite}`);
  lines.push('=');
  lines.push(`Invoice | #${data.salesId}`);
  lines.push(`Date | ${data.timestamp}`);
  lines.push(
    `Customer | ${data.customerName}${data.customerPhone ? ` (${data.customerPhone})` : ''}`
  );
  if (data.operatorName) lines.push(`Cashier | ${data.operatorName}`);
  lines.push('-');

  for (const item of data.items) {
    const label = item.variant ? `${item.name} (${item.variant})` : item.name;
    lines.push(`${label} | ${formatPkr(item.lineTotal)}`);
    lines.push(`  ${item.qty} x ${formatPkr(item.unitPrice)}`);
    if (item.discount && item.discount > 0) {
      lines.push(`  Disc: -${formatPkr(item.discount)}`);
    }
  }

  lines.push('-');
  lines.push(`Subtotal | ${formatPkr(data.subtotal)}`);
  if (data.discount > 0) {
    lines.push(`Discount | -${formatPkr(data.discount)}`);
  }
  lines.push(`* TOTAL | ${formatPkr(data.total)}`);
  lines.push(`Payment | ${data.paymentMode}`);
  if (data.paymentAccountDetails) {
    lines.push(`Account | ${data.paymentAccountDetails}`);
  }
  if (data.splitPayments && data.splitPayments.length > 0) {
    for (const sp of data.splitPayments) {
      lines.push(`  ${sp.method} | ${formatPkr(sp.amount)}`);
    }
  }
  if (typeof data.tendered === 'number') {
    lines.push(`Cash Received | ${formatPkr(data.tendered)}`);
    lines.push(`Change | ${formatPkr(data.change ?? 0)}`);
  }
  if (data.note) {
    lines.push(`Note: ${data.note}`);
  }
  lines.push('=');
  lines.push(`^${footerNote}`);
  return lines;
}

function renderThermalLinesToHtml(lines: string[]): string {
  return lines
    .map((raw) => {
      const line = raw.trimEnd();
      if (line === '=') return '<div class="solid-hr"></div>';
      if (line === '-') return '<div class="dashed-hr"></div>';
      if (line.startsWith('# ')) {
        return `<p class="store-name">${escapeHtml(line.slice(2))}</p>`;
      }
      if (line.startsWith('^')) {
        return `<div class="muted center">${escapeHtml(line.slice(1))}</div>`;
      }
      if (line.startsWith('* ')) {
        const content = line.slice(2);
        const sep = content.indexOf('|');
        if (sep >= 0) {
          return `<div class="row grand"><span>${escapeHtml(content.slice(0, sep).trim())}</span><span class="num">${escapeHtml(content.slice(sep + 1).trim())}</span></div>`;
        }
        return `<div class="strong">${escapeHtml(content)}</div>`;
      }
      const sep = line.indexOf('|');
      if (sep >= 0) {
        return `<div class="row"><span>${escapeHtml(line.slice(0, sep).trim())}</span><span class="num">${escapeHtml(line.slice(sep + 1).trim())}</span></div>`;
      }
      return `<div class="${line.startsWith('  ') ? 'muted indent' : ''}">${escapeHtml(line.trim())}</div>`;
    })
    .join('\n');
}

export function buildReceiptHtml(
  data: PrintableReceiptData,
  format: PrintFormat
): string {
  const { storeName, storePhone, storeAddress, storeWebsite, storeLogo, footerNote } =
    resolveReceiptBrand(data);

  const isA4 = format === 'a4';
  const pageSizeCss =
    format === 'thermal58' ? '58mm auto' : format === 'a4' ? 'A4 portrait' : '80mm auto';
  const bodyWidth =
    format === 'thermal58' ? '52mm' : format === 'a4' ? '186mm' : '74mm';
  const baseFontSize = format === 'thermal58' ? '10px' : isA4 ? '12px' : '11px';

  if (!isA4) {
    const linesHtml = renderThermalLinesToHtml(buildThermalReceiptLines(data));
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Invoice ${escapeHtml(data.salesId)}</title>
  <style>
    @page { size: ${pageSizeCss}; margin: 3mm; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #fff;
      color: #111;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: ${baseFontSize};
      line-height: 1.4;
    }
    .sheet { width: ${bodyWidth}; margin: 0 auto; }
    .logo { max-height: 38px; max-width: 100px; object-fit: contain; margin: 0 auto 4px; display: block; }
    .store-name { font-size: 14px; font-weight: 700; margin: 0 0 2px; text-align: center; }
    .center { text-align: center; }
    .muted { color: #555; font-size: ${format === 'thermal58' ? '9px' : '10px'}; }
    .indent { padding-left: 8px; }
    .row { display: flex; justify-content: space-between; gap: 8px; margin: 2px 0; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .strong { font-weight: 700; }
    .solid-hr { border-top: 1px solid #111; margin: 6px 0; }
    .dashed-hr { border-top: 1px dashed #999; margin: 6px 0; }
    .grand { border-top: 1px solid #111; border-bottom: 1px solid #111; padding: 4px 0; margin: 4px 0; font-size: 13px; font-weight: 700; }
  </style>
</head>
<body>
  <div class="sheet">
    ${storeLogo ? `<img class="logo" src="${escapeHtml(storeLogo)}" alt="" onerror="this.style.display='none'" />` : ''}
    ${linesHtml}
  </div>
</body>
</html>`;
  }

  const itemRowsHtml = data.items
    .map((item) => {
      const variantHtml = item.variant
        ? `<div class="muted">${escapeHtml(item.variant)}</div>`
        : '';
      const discountHtml =
        item.discount && item.discount > 0
          ? `<div class="muted">Disc: -${formatPkr(item.discount)}</div>`
          : '';
      if (isA4) {
        return `
          <tr>
            <td>
              <div class="item-name">${escapeHtml(item.name)}</div>
              ${variantHtml}
            </td>
            <td class="num">${item.qty}</td>
            <td class="num">${formatPkr(item.unitPrice)}</td>
            <td class="num">${item.discount && item.discount > 0 ? `-${formatPkr(item.discount)}` : '—'}</td>
            <td class="num strong">${formatPkr(item.lineTotal)}</td>
          </tr>
        `;
      }
      return `
        <tr>
          <td>
            <div class="item-name">${escapeHtml(item.name)}</div>
            ${variantHtml}
            <div class="muted">${item.qty} × ${formatPkr(item.unitPrice)}</div>
            ${discountHtml}
          </td>
          <td class="num strong">${formatPkr(item.lineTotal)}</td>
        </tr>
      `;
    })
    .join('');

  const splitHtml =
    data.splitPayments && data.splitPayments.length > 0
      ? data.splitPayments
          .map(
            (s) =>
              `<div class="row"><span>${escapeHtml(s.method)}</span><span class="num">${formatPkr(s.amount)}</span></div>`
          )
          .join('')
      : '';

  const cashHtml =
    typeof data.tendered === 'number'
      ? `
        <div class="row"><span>Cash Received</span><span class="num">${formatPkr(data.tendered)}</span></div>
        <div class="row strong"><span>Change</span><span class="num">${formatPkr(data.change ?? 0)}</span></div>
      `
      : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Invoice ${escapeHtml(data.salesId)}</title>
  <style>
    @page { size: ${pageSizeCss}; margin: ${isA4 ? '12mm' : '3mm'}; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #fff;
      color: #111;
      font-family: ${isA4 ? 'system-ui, -apple-system, Segoe UI, sans-serif' : 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'};
      font-size: ${baseFontSize};
      line-height: 1.4;
    }
    .sheet {
      width: ${bodyWidth};
      margin: 0 auto;
    }
    .header {
      text-align: ${isA4 ? 'left' : 'center'};
      border-bottom: 1px dashed #999;
      padding-bottom: 8px;
      margin-bottom: 8px;
      display: ${isA4 ? 'flex' : 'block'};
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
    }
    .brand {
      display: ${isA4 ? 'flex' : 'block'};
      align-items: center;
      gap: 10px;
    }
    .logo {
      max-height: ${isA4 ? '48px' : '38px'};
      max-width: ${isA4 ? '120px' : '100px'};
      object-fit: contain;
      margin: ${isA4 ? '0' : '0 auto 4px'};
      display: block;
    }
    .store-name {
      font-size: ${isA4 ? '18px' : '14px'};
      font-weight: 700;
      margin: 0;
    }
    .muted {
      color: #555;
      font-size: 10px;
    }
    .meta {
      margin-bottom: 8px;
      border-bottom: 1px dashed #999;
      padding-bottom: 6px;
    }
    .row {
      display: flex;
      justify-content: space-between;
      gap: 8px;
      margin: 2px 0;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 8px;
    }
    th {
      text-align: left;
      border-bottom: 1px solid #333;
      padding: 4px 2px;
      font-size: 10px;
      text-transform: uppercase;
    }
    td {
      padding: 4px 2px;
      vertical-align: top;
      border-bottom: 1px dotted #ccc;
    }
    .num {
      text-align: right;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .strong { font-weight: 700; }
    .item-name { font-weight: 600; }
    .totals {
      border-top: 1px dashed #999;
      padding-top: 6px;
      margin-bottom: 8px;
    }
    .grand {
      border-top: 1px solid #111;
      border-bottom: 1px solid #111;
      padding: 4px 0;
      margin: 4px 0;
      font-size: ${isA4 ? '14px' : '13px'};
      font-weight: 700;
    }
    .footer {
      text-align: center;
      border-top: 1px dashed #999;
      padding-top: 6px;
      margin-top: 8px;
    }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="header">
      <div class="brand">
        ${storeLogo ? `<img class="logo" src="${escapeHtml(storeLogo)}" alt="" onerror="this.style.display='none'" />` : ''}
        <div>
          <p class="store-name">${escapeHtml(storeName)}</p>
          ${storeAddress ? `<div class="muted">${escapeHtml(storeAddress)}</div>` : ''}
          ${storePhone ? `<div class="muted">Tel: ${escapeHtml(storePhone)}</div>` : ''}
          ${storeWebsite ? `<div class="muted">${escapeHtml(storeWebsite)}</div>` : ''}
        </div>
      </div>
      ${isA4 ? `<div class="num"><div class="strong">INVOICE</div><div>#${escapeHtml(data.salesId)}</div><div class="muted">${escapeHtml(data.timestamp)}</div></div>` : ''}
    </div>

    <div class="meta">
      ${!isA4 ? `<div class="row"><span>Invoice #</span><span class="strong">${escapeHtml(data.salesId)}</span></div>` : ''}
      ${!isA4 ? `<div class="row"><span>Date</span><span>${escapeHtml(data.timestamp)}</span></div>` : ''}
      <div class="row"><span>Customer</span><span>${escapeHtml(data.customerName)}${data.customerPhone ? ` (${escapeHtml(data.customerPhone)})` : ''}</span></div>
      ${data.operatorName ? `<div class="row"><span>Cashier</span><span>${escapeHtml(data.operatorName)}</span></div>` : ''}
    </div>

    <table>
      <thead>
        ${
          isA4
            ? '<tr><th>Garment</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Disc</th><th class="num">Total</th></tr>'
            : '<tr><th>Item</th><th class="num">Amount</th></tr>'
        }
      </thead>
      <tbody>
        ${itemRowsHtml}
      </tbody>
    </table>

    <div class="totals">
      <div class="row"><span>Subtotal</span><span class="num">${formatPkr(data.subtotal)}</span></div>
      ${data.discount > 0 ? `<div class="row"><span>Discount</span><span class="num">-${formatPkr(data.discount)}</span></div>` : ''}
      <div class="row grand"><span>Total</span><span class="num">${formatPkr(data.total)}</span></div>
      <div class="row"><span>Payment</span><span>${escapeHtml(data.paymentMode)}</span></div>
      ${data.paymentAccountDetails ? `<div class="row"><span>Account</span><span>${escapeHtml(data.paymentAccountDetails)}</span></div>` : ''}
      ${splitHtml}
      ${cashHtml}
      ${data.note ? `<div class="muted" style="margin-top:4px;">Note: ${escapeHtml(data.note)}</div>` : ''}
    </div>

    <div class="footer muted">
      ${escapeHtml(footerNote)}
    </div>
  </div>
</body>
</html>`;
}

export interface PrintReceiptResult {
  ok: boolean;
  error?: string;
  mode: 'electron' | 'browser';
}

export async function printReceiptDocument(
  data: PrintableReceiptData,
  formatOverride?: PrintFormat
): Promise<PrintReceiptResult> {
  const bridge = (window as unknown as { electronAPI?: ElectronBridge }).electronAPI;
  const mode: 'electron' | 'browser' = bridge?.printReceipt ? 'electron' : 'browser';

  if (isPrinting) {
    return { ok: false, error: 'A print job is already in progress.', mode };
  }
  isPrinting = true;
  printingResetTimer = window.setTimeout(releasePrintLock, 8000);

  try {
    const prefs = getPrintPreferences();
    const format = formatOverride ?? prefs.format;
    const html = buildReceiptHtml(data, format);

    if (bridge?.printReceipt) {
      const res = await bridge.printReceipt({ html, format, silent: true });
      releasePrintLock();
      if (
        res &&
        typeof res === 'object' &&
        'ok' in res &&
        (res as { ok?: boolean }).ok === false
      ) {
        return {
          ok: false,
          error: (res as { error?: string }).error || 'Printer returned an error.',
          mode: 'electron',
        };
      }
      return { ok: true, mode: 'electron' };
    }

    await new Promise<void>((resolve, reject) => {
      const iframe = document.createElement('iframe');
      iframe.setAttribute('aria-hidden', 'true');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      iframe.style.visibility = 'hidden';

      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        window.setTimeout(() => {
          iframe.remove();
          releasePrintLock();
          resolve();
        }, 150);
      };

      iframe.onload = () => {
        const win = iframe.contentWindow;
        if (!win) {
          cleanup();
          reject(new Error('Could not initialize print frame.'));
          return;
        }
        win.addEventListener('afterprint', cleanup, { once: true });
        window.setTimeout(() => {
          try {
            win.focus();
            win.print();
          } catch (err) {
            cleanup();
            reject(err instanceof Error ? err : new Error('Browser print failed.'));
            return;
          }
          window.setTimeout(cleanup, 1200);
        }, 60);
      };

      document.body.appendChild(iframe);
      const doc = iframe.contentDocument;
      if (doc) {
        doc.open();
        doc.write(html);
        doc.close();
      } else {
        cleanup();
        reject(new Error('Could not open print document.'));
      }
    });

    return { ok: true, mode: 'browser' };
  } catch (err) {
    releasePrintLock();
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to print receipt.',
      mode,
    };
  }
}
