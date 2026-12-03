import type { BillingCycle, InvoiceRecord, UserSettings } from './types';

export const BILLING_CURRENCIES = [
  { code: 'USD', symbol: '$', label: 'USD ($)' },
  { code: 'GBP', symbol: '£', label: 'GBP (£)' },
  { code: 'EUR', symbol: '€', label: 'EUR (€)' },
  { code: 'NGN', symbol: '₦', label: 'NGN (₦)' },
  { code: 'CAD', symbol: 'CA$', label: 'CAD (CA$)' },
  { code: 'AUD', symbol: 'A$', label: 'AUD (A$)' },
];

export const AGREED_RENEWAL_PRESETS = [
  'Hosting + SSL + Monthly Content Updates',
  'Domain Renewal + Annual Care & Backups',
  'Full Site Care, Speed Monitoring & Security',
  'Custom Website Design & Launch',
  'Google Maps SEO & Site Maintenance',
];

export const DRAFT_INVOICE_STORAGE_KEY = 'pl_draft_invoice_v1';

export function getCurrencySymbol(currency: string): string {
  const c = (currency || 'USD').trim().toUpperCase();
  const found = BILLING_CURRENCIES.find((item) => item.code === c);
  if (found) return found.symbol;
  if (c === '$' || c === '£' || c === '€' || c === '₦') return c;
  return `${c} `;
}

export function normalizeCurrencyCode(input?: string): string {
  const raw = (input || 'USD').trim().toUpperCase();
  if (raw.includes('NGN') || raw.includes('₦')) return 'NGN';
  if (raw.includes('GBP') || raw.includes('£')) return 'GBP';
  if (raw.includes('EUR') || raw.includes('€')) return 'EUR';
  if (raw.includes('CAD')) return 'CAD';
  if (raw.includes('AUD')) return 'AUD';
  if (raw.includes('USD') || raw.includes('$')) return 'USD';
  return BILLING_CURRENCIES.some((c) => c.code === raw) ? raw : 'USD';
}

export function formatCurrencyAmount(amount: number, currency = 'USD'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const code = normalizeCurrencyCode(currency);
  const symbol = getCurrencySymbol(code);
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(safe);
  return `${symbol}${formatted}`;
}

export function parseNumericCurrency(value: string): number {
  if (!value) return 0;
  const match = value.replace(/,/g, '').match(/\d+(?:\.\d+)?/);
  if (!match) return 0;
  const num = Number(match[0]);
  return Number.isFinite(num) ? num : 0;
}

export function generateInvoiceNumber(): string {
  const d = new Date();
  const y = String(d.getFullYear()).slice(-2);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `INV-${y}${m}-${rand}`;
}

export function calculateCommissionAmount(
  total: number,
  commissionPct?: number
): number {
  const pct = Number(commissionPct || 0);
  if (!Number.isFinite(pct) || pct <= 0) return 0;
  return Math.round(((total * pct) / 100) * 100) / 100;
}

export function getBillingCycleLabel(cycle?: BillingCycle): string {
  if (cycle === 'monthly') return 'Monthly Renewal';
  if (cycle === 'yearly') return 'Yearly Renewal';
  return 'One-Time Project';
}

export function computeNextCycleBillingTs(
  billingDay: number,
  cycle: 'monthly' | 'yearly' = 'monthly',
  fromDate = new Date()
): number {
  const safeDay = Math.min(28, Math.max(1, Math.round(billingDay || 1)));
  const year = fromDate.getFullYear();
  const month = fromDate.getMonth();
  const candidate = new Date(year, month, safeDay, 9, 0, 0, 0);
  if (candidate.getTime() <= fromDate.getTime()) {
    if (cycle === 'yearly') {
      candidate.setFullYear(year + 1);
    } else {
      candidate.setMonth(month + 1);
    }
  }
  return candidate.getTime();
}

export function computeNextMonthlyBillingTs(billingDay: number, fromDate = new Date()): number {
  return computeNextCycleBillingTs(billingDay, 'monthly', fromDate);
}

export function getInvoiceFinancialSummary(invoice: InvoiceRecord): {
  total: number;
  paidToDate: number;
  balanceDue: number;
} {
  const total = Math.max(0, Number(invoice.total) || 0);
  let paidToDate = 0;
  if (invoice.status === 'paid') {
    paidToDate = total;
  } else if (typeof invoice.amountPaid === 'number' && invoice.amountPaid > 0) {
    paidToDate = Math.min(total, invoice.amountPaid);
  } else if (invoice.status === 'deposit_paid' && invoice.depositAmount) {
    paidToDate = Math.min(total, invoice.depositAmount);
  }
  const balanceDue = Math.max(0, total - paidToDate);
  return { total, paidToDate, balanceDue };
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeImageSrc(src?: string): string {
  const clean = (src || '').trim();
  if (!clean) return '';
  if (/^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,/i.test(clean)) return clean;
  if (/^data:image\/svg\+xml;/i.test(clean)) return clean;
  if (/^https?:\/\//i.test(clean) || clean.startsWith('/')) return clean;
  return '';
}

export const PRIMEWEB_LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 430" fill="none">
  <defs>
    <linearGradient id="pwBlue" x1="85" y1="30" x2="335" y2="275" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#0088ff"/>
      <stop offset="48%" stop-color="#00b7ff"/>
      <stop offset="100%" stop-color="#0044b8"/>
    </linearGradient>
    <linearGradient id="pwDeep" x1="120" y1="160" x2="290" y2="285" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#00245d"/>
      <stop offset="100%" stop-color="#0055cc"/>
    </linearGradient>
  </defs>
  <!-- Browser-style P outer frame & diagonal leg -->
  <path d="M108 38 H248 C302 38 336 70 336 116 C336 164 298 194 242 194 H196 L142 252 L112 224 L178 156 H240 C268 156 286 141 286 117 C286 94 268 78 240 78 H148 V208 L108 246 V38 Z" fill="url(#pwBlue)"/>
  <!-- Three white browser dots -->
  <circle cx="144" cy="58" r="6" fill="#ffffff"/>
  <circle cx="164" cy="58" r="6" fill="#ffffff"/>
  <circle cx="184" cy="58" r="6" fill="#ffffff"/>
  <!-- Code brackets </> inside the P window -->
  <path d="M188 106 L166 122 L188 138" stroke="#0066ff" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M236 106 L258 122 L236 138" stroke="#0066ff" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M220 98 L204 146" stroke="#0066ff" stroke-width="11" stroke-linecap="round"/>
  <!-- Folded W + Growth Arrow -->
  <path d="M142 252 L170 280 L218 228 L256 280 L282 252 L226 178 L208 178 L142 252 Z" fill="url(#pwDeep)"/>
  <path d="M256 280 L322 204 L338 218 L348 152 L284 166 L300 180 L236 254 Z" fill="url(#pwBlue)"/>
  <!-- Brand Wordmark -->
  <text x="210" y="346" text-anchor="middle" font-family="'Plus Jakarta Sans',system-ui,-apple-system,sans-serif" font-size="52" font-weight="900" letter-spacing="1.5" fill="#04193d">PRIMEWEB</text>
  <text x="210" y="392" text-anchor="middle" font-family="'Plus Jakarta Sans',system-ui,-apple-system,sans-serif" font-size="31" font-weight="800" letter-spacing="14" fill="#0077ff">DESIGNS</text>
</svg>`;

export const PRIMEWEB_LOGO_DATA_URL = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  PRIMEWEB_LOGO_SVG
)}`;

function buildFallbackWatermarkSvgDataUrl(agencyName: string): string {
  const norm = (agencyName || '').trim().toLowerCase();
  if (!norm || norm.includes('primeweb')) {
    return PRIMEWEB_LOGO_DATA_URL;
  }
  const words = (agencyName || 'PW').trim().split(/\s+/).filter(Boolean);
  const initials = words.slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('') || 'PW';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 320 320"><rect x="24" y="24" width="272" height="272" rx="64" fill="none" stroke="#0f172a" stroke-width="14"/><text x="160" y="186" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="116" font-weight="800" letter-spacing="-4" fill="#0f172a">${escapeHtml(initials)}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function buildInvoiceSummaryText(
  invoice: InvoiceRecord,
  settings: UserSettings
): string {
  const agency = settings.agencyName || 'PrimeWeb Designs';
  const { total, paidToDate, balanceDue } = getInvoiceFinancialSummary(invoice);
  const cycleLabel = getBillingCycleLabel(invoice.billingCycle);
  const dueStr = new Date(invoice.dueAt).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const renewalStr = invoice.renewalDate
    ? new Date(invoice.renewalDate).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : '';

  const lines = [
    `${agency} · Receipt / Invoice ${invoice.invoiceNumber}`,
    `Client: ${invoice.clientName}`,
    `Billing Cycle: ${cycleLabel}`,
  ];
  if (invoice.agreedRenewalFor) {
    lines.push(`Agreed For: ${invoice.agreedRenewalFor}`);
  }
  if (invoice.domainName) {
    lines.push(`Website / Domain: ${invoice.domainName}`);
  }
  lines.push(
    `Total: ${formatCurrencyAmount(total, invoice.currency)}`,
    `Paid to Date: ${formatCurrencyAmount(paidToDate, invoice.currency)}`,
    `Balance Due: ${formatCurrencyAmount(balanceDue, invoice.currency)}`,
    invoice.status === 'paid' ? `Status: PAID IN FULL` : `Due Date: ${dueStr}`
  );
  if (renewalStr) {
    lines.push(`Next Renewal Date: ${renewalStr}`);
  }
  if (invoice.paymentLink) {
    lines.push(`Pay Online: ${invoice.paymentLink}`);
  }
  return lines.join('\n');
}

export function buildWhatsAppPaymentMessage(
  invoice: InvoiceRecord,
  settings: UserSettings
): string {
  const { total, paidToDate, balanceDue } = getInvoiceFinancialSummary(invoice);
  const cycleLabel = getBillingCycleLabel(invoice.billingCycle);
  const dueStr = new Date(invoice.dueAt).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const renewalStr = invoice.renewalDate
    ? new Date(invoice.renewalDate).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : '';

  const lines = [
    `Hi ${invoice.clientName},`,
    ``,
    `Here is your ${invoice.status === 'paid' ? 'payment receipt' : 'invoice'} *${invoice.invoiceNumber}* from *${settings.agencyName || 'PrimeWeb Designs'}*:`,
    `• Cycle: ${cycleLabel}`,
  ];
  if (invoice.agreedRenewalFor) {
    lines.push(`• Agreed Coverage: ${invoice.agreedRenewalFor}`);
  }
  if (invoice.domainName) {
    lines.push(`• Website: ${invoice.domainName}`);
  }
  lines.push(`• Total Amount: ${formatCurrencyAmount(total, invoice.currency)}`);
  if (paidToDate > 0) {
    lines.push(`• Paid to Date: ${formatCurrencyAmount(paidToDate, invoice.currency)}`);
  }
  if (invoice.status === 'paid') {
    lines.push(`• Balance Due: ${formatCurrencyAmount(0, invoice.currency)} (PAID IN FULL)`);
  } else {
    if (invoice.depositAmount && invoice.depositAmount > 0 && paidToDate === 0) {
      lines.push(`• Deposit to Start: ${formatCurrencyAmount(invoice.depositAmount, invoice.currency)}`);
    }
    lines.push(`• Balance Due: ${formatCurrencyAmount(balanceDue, invoice.currency)} (Due ${dueStr})`);
  }
  if (renewalStr) {
    lines.push(`• Next Renewal: ${renewalStr}`);
  }
  if (invoice.status !== 'paid' && invoice.paymentLink) {
    lines.push(``, `Secure Payment Link: ${invoice.paymentLink}`);
  }
  if (invoice.status !== 'paid' && settings.paymentInstructions) {
    lines.push(``, `Payment Details: ${settings.paymentInstructions}`);
  }
  if (invoice.paymentTerms) {
    lines.push(``, `Terms: ${invoice.paymentTerms}`);
  }
  lines.push(
    ``,
    invoice.status === 'paid'
      ? `Thank you for your business — appreciate working together!`
      : `Let me know once settled or if you have any quick questions!`,
    `— ${settings.myName || settings.agencyName || 'PrimeWeb Designs'}`
  );
  return lines.join('\n');
}

export function buildInvoiceEmailPayload(
  invoice: InvoiceRecord,
  settings: UserSettings
): { subject: string; body: string } {
  const agency = settings.agencyName || 'PrimeWeb Designs';
  const { total, paidToDate, balanceDue } = getInvoiceFinancialSummary(invoice);
  const cycleLabel = getBillingCycleLabel(invoice.billingCycle);
  const isPaid = invoice.status === 'paid';

  const totalStr = formatCurrencyAmount(total, invoice.currency);
  const paidStr = formatCurrencyAmount(paidToDate, invoice.currency);
  const balanceStr = formatCurrencyAmount(balanceDue, invoice.currency);

  const subject = isPaid
    ? `Receipt ${invoice.invoiceNumber} · Paid in Full (${totalStr}) — ${agency}`
    : `Invoice ${invoice.invoiceNumber} (${cycleLabel}) from ${agency} — ${balanceStr} Due`;

  const itemLines = invoice.lineItems
    .map(
      (li, idx) =>
        `${idx + 1}. ${li.item}${li.scope ? ` — ${li.scope}` : ''}: ${formatCurrencyAmount(
          li.amount,
          invoice.currency
        )}`
    )
    .join('\n');

  const dueStr = new Date(invoice.dueAt).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const renewalStr = invoice.renewalDate
    ? new Date(invoice.renewalDate).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : '';

  const agreedSection = [
    `Billing Cycle: ${cycleLabel}`,
    invoice.agreedRenewalFor ? `Agreed Coverage / Renewal For: ${invoice.agreedRenewalFor}` : '',
    invoice.domainName ? `Website / Domain: ${invoice.domainName}` : '',
    renewalStr ? `Next Scheduled Renewal: ${renewalStr}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const summarySection = [
    `Total Billed: ${totalStr}`,
    paidToDate > 0 ? `Paid to Date: ${paidStr}` : '',
    !isPaid && invoice.depositAmount && invoice.depositAmount > 0 && paidToDate === 0
      ? `Initial Deposit Requested: ${formatCurrencyAmount(invoice.depositAmount, invoice.currency)}`
      : '',
    isPaid ? `Balance Remaining: ${formatCurrencyAmount(0, invoice.currency)} (PAID IN FULL)` : `Balance Due: ${balanceStr}`,
    !isPaid ? `Payment Due Date: ${dueStr}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const paymentOptions: string[] = [];
  if (!isPaid && invoice.paymentLink) {
    paymentOptions.push(`Pay Online Instantly:\n${invoice.paymentLink}`);
  }
  if (!isPaid && settings.paymentInstructions) {
    paymentOptions.push(`Direct Payment / Transfer Details:\n${settings.paymentInstructions}`);
  }

  const body = `Hi ${invoice.clientName},

${
    isPaid
      ? `Thank you for your payment! Below is your official receipt ${invoice.invoiceNumber} from ${agency}.`
      : `Please find the summary and deliverables for invoice ${invoice.invoiceNumber} from ${agency} below.`
  }

— AGREED PLAN & COVERAGE —
${agreedSection}

— DELIVERABLES & LINE ITEMS —
${itemLines}

— FINANCIAL SUMMARY —
${summarySection}
${paymentOptions.length > 0 ? `\n— HOW TO PAY —\n${paymentOptions.join('\n\n')}\n` : ''}${
    invoice.paymentTerms ? `\nPayment Terms: ${invoice.paymentTerms}` : ''
  }${invoice.notes ? `\nNotes: ${invoice.notes}` : ''}

Reply directly to this email if you need any updates or receipts.

${settings.signature || `Best,\n${settings.myName || ''}\n${agency}`}`;

  return { subject, body };
}

export function buildPrintableInvoiceHtml(
  invoice: InvoiceRecord,
  settings: UserSettings
): string {
  const agency = escapeHtml(settings.agencyName || 'PrimeWeb Designs');
  const owner = escapeHtml(settings.myName || '');
  const wa = escapeHtml(settings.myWhatsApp || '');
  const agencyEmail = escapeHtml(settings.agencyEmail || '');
  const agencyAddress = escapeHtml(settings.agencyAddress || '');
  const paymentInstructions = escapeHtml(settings.paymentInstructions || '');
  const clientName = escapeHtml(invoice.clientName);
  const clientEmail = escapeHtml(invoice.clientEmail || '');
  const invNo = escapeHtml(invoice.invoiceNumber);
  const domainName = escapeHtml(invoice.domainName || '');
  const agreedFor = escapeHtml(invoice.agreedRenewalFor || '');
  const cycleLabel = escapeHtml(getBillingCycleLabel(invoice.billingCycle));

  const issueDate = new Date(invoice.createdAt).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const dueDate = new Date(invoice.dueAt).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const renewalDateStr = invoice.renewalDate
    ? new Date(invoice.renewalDate).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : '';

  const { total, paidToDate, balanceDue } = getInvoiceFinancialSummary(invoice);
  const isPaid = invoice.status === 'paid';
  const isDepositPaid = invoice.status === 'deposit_paid';
  const statusLabel = isPaid
    ? 'PAID IN FULL'
    : isDepositPaid
      ? 'DEPOSIT RECEIVED'
      : invoice.status.replace('_', ' ').toUpperCase();

  const statusBg = isPaid
    ? '#dcfce7'
    : isDepositPaid
      ? '#fef3c7'
      : invoice.status === 'overdue'
        ? '#fee2e2'
        : '#eff6ff';
  const statusFg = isPaid
    ? '#166534'
    : isDepositPaid
      ? '#92400e'
      : invoice.status === 'overdue'
        ? '#991b1b'
        : '#1d4ed8';

  const safePayLink =
    invoice.paymentLink && /^https?:\/\//i.test(invoice.paymentLink.trim())
      ? escapeHtml(invoice.paymentLink.trim())
      : '';

  const customLogoSrc = sanitizeImageSrc(settings.agencyLogo);
  const watermarkSrc =
    customLogoSrc || buildFallbackWatermarkSvgDataUrl(settings.agencyName || 'PrimeWeb');
  const headerLogoSrc =
    customLogoSrc ||
    (!(settings.agencyName || '').trim() ||
    (settings.agencyName || '').toLowerCase().includes('primeweb')
      ? PRIMEWEB_LOGO_DATA_URL
      : '');

  const rowsHtml = invoice.lineItems
    .map(
      (item, idx) => `
      <tr style="background:${idx % 2 === 1 ? 'rgba(248,250,252,0.72)' : 'transparent'};">
        <td style="padding:14px;border-bottom:1px solid #e2e8f0;vertical-align:top;">
          <div style="font-weight:700;color:#0f172a;font-size:14px;">${escapeHtml(item.item)}</div>
          ${
            item.scope
              ? `<div style="font-size:12px;color:#475569;margin-top:4px;line-height:1.5;">${escapeHtml(
                  item.scope
                )}</div>`
              : ''
          }
        </td>
        <td style="padding:14px;border-bottom:1px solid #e2e8f0;text-align:right;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:700;color:#0f172a;white-space:nowrap;font-size:14px;">
          ${escapeHtml(formatCurrencyAmount(item.amount, invoice.currency))}
        </td>
      </tr>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${isPaid ? 'Receipt' : 'Invoice'} ${invNo} · ${agency}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 28px 16px;
      background: #f1f5f9;
      font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      color: #0f172a;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .sheet {
      position: relative;
      max-width: 790px;
      margin: 0 auto;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 18px;
      padding: 40px;
      box-shadow: 0 12px 36px rgba(15, 23, 42, 0.06);
      overflow: hidden;
    }
    .watermark-layer {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      pointer-events: none;
      z-index: 0;
      overflow: hidden;
    }
    .watermark-layer img {
      width: 380px;
      max-width: 72%;
      max-height: 380px;
      object-fit: contain;
      opacity: ${customLogoSrc ? '0.08' : '0.06'};
      transform: rotate(-16deg);
      mix-blend-mode: multiply;
    }
    .content-layer {
      position: relative;
      z-index: 1;
    }
    @media print {
      body { background: #ffffff !important; padding: 0 !important; }
      .no-print { display: none !important; }
      .sheet { box-shadow: none !important; border: none !important; padding: 24px !important; }
    }
  </style>
</head>
<body>
  <div class="no-print" style="max-width:790px;margin:0 auto 14px;display:flex;justify-content:flex-end;gap:10px;">
    <button onclick="window.print()" style="padding:10px 18px;border-radius:10px;border:1px solid #0f172a;background:#0f172a;color:#fff;font-weight:600;font-size:13px;cursor:pointer;">Print / Save PDF</button>
  </div>

  <div class="sheet">
    <!-- Background Watermark Logo -->
    <div class="watermark-layer" aria-hidden="true">
      <img src="${watermarkSrc}" alt="" />
    </div>

    <div class="content-layer">
      <!-- Top Studio Brand & Document Header -->
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:24px;flex-wrap:wrap;border-bottom:2px solid #0f172a;padding-bottom:22px;">
        <div style="display:flex;align-items:flex-start;gap:14px;">
          ${
            headerLogoSrc
              ? `<img src="${headerLogoSrc}" alt="${agency}" style="width:60px;height:60px;border-radius:12px;object-fit:contain;border:1px solid #e2e8f0;background:#fff;padding:4px;mix-blend-mode:multiply;" />`
              : ''
          }
          <div>
            <div style="font-size:22px;font-weight:800;letter-spacing:-0.02em;color:#0f172a;">${agency}</div>
            ${owner ? `<div style="font-size:13px;color:#334155;margin-top:3px;font-weight:600;">Prepared by ${owner}</div>` : ''}
            <div style="font-size:12px;color:#64748b;margin-top:3px;line-height:1.5;">
              ${[agencyEmail, wa ? `WhatsApp: ${wa}` : '', agencyAddress].filter(Boolean).join(' · ')}
            </div>
          </div>
        </div>

        <div style="text-align:right;">
          <div style="font-size:11px;font-weight:700;letter-spacing:0.1em;color:#2563eb;text-transform:uppercase;">
            ${isPaid ? 'Official Receipt' : 'Client Invoice'}
          </div>
          <div style="font-size:21px;font-weight:800;font-family:ui-monospace,monospace;margin-top:2px;color:#0f172a;">${invNo}</div>
          <div style="display:inline-block;margin-top:6px;padding:4px 10px;border-radius:6px;background:${statusBg};color:${statusFg};font-size:11px;font-weight:800;letter-spacing:0.04em;">
            ${escapeHtml(statusLabel)}
          </div>
        </div>
      </div>

      <!-- Executive Summary Strip -->
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:12px;margin-top:20px;padding:16px;border-radius:12px;background:rgba(248,250,252,0.88);border:1px solid #e2e8f0;">
        <div>
          <div style="font-size:11px;color:#64748b;font-weight:600;">Billing Cycle</div>
          <div style="font-size:13px;font-weight:700;color:#0f172a;margin-top:3px;">${cycleLabel}</div>
        </div>
        <div>
          <div style="font-size:11px;color:#64748b;font-weight:600;">Total Billed</div>
          <div style="font-size:14px;font-weight:800;font-family:ui-monospace,monospace;color:#0f172a;margin-top:3px;">${escapeHtml(
            formatCurrencyAmount(total, invoice.currency)
          )}</div>
        </div>
        <div>
          <div style="font-size:11px;color:#64748b;font-weight:600;">Paid to Date</div>
          <div style="font-size:14px;font-weight:800;font-family:ui-monospace,monospace;color:#15803d;margin-top:3px;">${escapeHtml(
            formatCurrencyAmount(paidToDate, invoice.currency)
          )}</div>
        </div>
        <div>
          <div style="font-size:11px;color:#64748b;font-weight:600;">Balance Due</div>
          <div style="font-size:14px;font-weight:800;font-family:ui-monospace,monospace;color:${
            balanceDue === 0 ? '#15803d' : '#1d4ed8'
          };margin-top:3px;">${escapeHtml(formatCurrencyAmount(balanceDue, invoice.currency))}</div>
        </div>
      </div>

      <!-- Bill To & Dates -->
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:20px;margin-top:22px;">
        <div>
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#64748b;">Billed To</div>
          <div style="font-size:16px;font-weight:800;color:#0f172a;margin-top:5px;">${clientName}</div>
          ${clientEmail ? `<div style="font-size:13px;color:#475569;margin-top:2px;">${clientEmail}</div>` : ''}
          ${domainName ? `<div style="font-size:12px;font-family:ui-monospace,monospace;color:#2563eb;margin-top:4px;">Site: ${domainName}</div>` : ''}
        </div>
        <div style="text-align:right;font-size:12px;color:#64748b;line-height:1.7;">
          <div>Issue Date: <strong style="color:#0f172a;">${escapeHtml(issueDate)}</strong></div>
          <div>${isPaid ? 'Settled On' : 'Due Date'}: <strong style="color:#0f172a;">${escapeHtml(
            isPaid && invoice.paidAt
              ? new Date(invoice.paidAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
              : dueDate
          )}</strong></div>
          ${renewalDateStr ? `<div>Next Renewal: <strong style="color:#0f172a;">${escapeHtml(renewalDateStr)}</strong></div>` : ''}
          <div>Currency: <strong style="color:#0f172a;">${escapeHtml(invoice.currency)}</strong></div>
        </div>
      </div>

      ${
        agreedFor
          ? `<div style="margin-top:18px;padding:12px 16px;border-radius:10px;background:rgba(239,246,255,0.8);border:1px solid #bfdbfe;">
              <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#1e40af;">Agreed Scope &amp; Renewal Coverage (${cycleLabel})</div>
              <div style="font-size:13px;font-weight:600;color:#0f172a;margin-top:3px;">${agreedFor}</div>
            </div>`
          : ''
      }

      <!-- Line Items Table -->
      <table style="width:100%;border-collapse:collapse;margin-top:24px;font-size:14px;">
        <thead>
          <tr style="background:#f8fafc;">
            <th style="padding:11px 14px;text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:0.06em;color:#475569;border-top:1px solid #e2e8f0;border-bottom:1px solid #cbd5e1;">Deliverable &amp; Scope</th>
            <th style="padding:11px 14px;text-align:right;font-size:11px;text-transform:uppercase;letter-spacing:0.06em;color:#475569;border-top:1px solid #e2e8f0;border-bottom:1px solid #cbd5e1;">Amount</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>

      <!-- Totals Box -->
      <div style="margin-top:22px;display:flex;justify-content:flex-end;">
        <div style="width:300px;font-size:13px;">
          <div style="display:flex;justify-content:space-between;padding:6px 0;color:#475569;">
            <span>Subtotal</span>
            <span style="font-family:ui-monospace,monospace;font-weight:700;color:#0f172a;">${escapeHtml(
              formatCurrencyAmount(total, invoice.currency)
            )}</span>
          </div>
          ${
            invoice.depositAmount && invoice.depositAmount > 0 && paidToDate === 0
              ? `<div style="display:flex;justify-content:space-between;padding:6px 0;color:#475569;">
                  <span>Deposit Requested to Start</span>
                  <span style="font-family:ui-monospace,monospace;font-weight:700;color:#0f172a;">${escapeHtml(
                    formatCurrencyAmount(invoice.depositAmount, invoice.currency)
                  )}</span>
                </div>`
              : ''
          }
          ${
            paidToDate > 0
              ? `<div style="display:flex;justify-content:space-between;padding:6px 0;color:#15803d;font-weight:600;">
                  <span>Amount Paid</span>
                  <span style="font-family:ui-monospace,monospace;">-${escapeHtml(
                    formatCurrencyAmount(paidToDate, invoice.currency)
                  )}</span>
                </div>`
              : ''
          }
          <div style="display:flex;justify-content:space-between;padding:12px 0;margin-top:8px;border-top:2px solid #0f172a;font-size:16px;font-weight:800;color:#0f172a;">
            <span>${isPaid ? 'Balance Remaining' : 'Balance Due'}</span>
            <span style="font-family:ui-monospace,monospace;color:${isPaid ? '#15803d' : '#0f172a'};">${escapeHtml(
              formatCurrencyAmount(balanceDue, invoice.currency)
            )}</span>
          </div>
        </div>
      </div>

      ${
        !isPaid && (safePayLink || paymentInstructions)
          ? `<div style="margin-top:26px;padding:18px;border-radius:12px;background:rgba(248,250,252,0.92);border:1px solid #cbd5e1;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:14px;">
              <div style="flex:1;min-width:220px;">
                <div style="font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:0.05em;color:#0f172a;">Payment Instructions</div>
                ${
                  paymentInstructions
                    ? `<div style="font-size:12px;color:#334155;margin-top:4px;white-space:pre-line;line-height:1.5;">${paymentInstructions}</div>`
                    : ''
                }
                ${
                  safePayLink
                    ? `<div style="font-size:12px;color:#2563eb;margin-top:6px;word-break:break-all;">${safePayLink}</div>`
                    : ''
                }
              </div>
              ${
                safePayLink
                  ? `<a href="${safePayLink}" target="_blank" rel="noopener noreferrer" style="padding:11px 20px;border-radius:10px;background:#2563eb;color:#ffffff;text-decoration:none;font-size:13px;font-weight:700;white-space:nowrap;">Pay Online Now</a>`
                  : ''
              }
            </div>`
          : ''
      }

      ${
        invoice.paymentTerms || invoice.notes
          ? `<div style="margin-top:24px;padding-top:18px;border-top:1px solid #e2e8f0;font-size:12px;color:#475569;line-height:1.6;">
              ${invoice.paymentTerms ? `<div><strong style="color:#0f172a;">Terms:</strong> ${escapeHtml(invoice.paymentTerms)}</div>` : ''}
              ${invoice.notes ? `<div style="margin-top:5px;"><strong style="color:#0f172a;">Notes:</strong> ${escapeHtml(invoice.notes)}</div>` : ''}
            </div>`
          : ''
      }

      <div style="margin-top:28px;padding-top:16px;border-top:1px dashed #cbd5e1;display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;font-size:11px;color:#64748b;">
        <span>Thank you for choosing ${agency}.</span>
        <span>${invNo} · Generated ${escapeHtml(issueDate)}</span>
      </div>
    </div>
  </div>
</body>
</html>`;
}
