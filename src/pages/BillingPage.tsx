import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeDollarSign,
  Check,
  Copy,
  CopyPlus,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  ImagePlus,
  Mail,
  MessageCircle,
  Pencil,
  Plus,
  Printer,
  Receipt,
  Repeat,
  Search,
  Send,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  AGREED_RENEWAL_PRESETS,
  BILLING_CURRENCIES,
  buildInvoiceEmailPayload,
  buildInvoiceSummaryText,
  buildPrintableInvoiceHtml,
  buildWhatsAppPaymentMessage,
  calculateCommissionAmount,
  computeNextCycleBillingTs,
  DRAFT_INVOICE_STORAGE_KEY,
  formatCurrencyAmount,
  generateInvoiceNumber,
  getBillingCycleLabel,
  getInvoiceFinancialSummary,
  normalizeCurrencyCode,
  PRIMEWEB_LOGO_DATA_URL,
} from '../lib/billing';
import {
  db,
  DEFAULT_SETTINGS,
  getUserSettings,
  saveUserSettings,
  useDexieQuery,
} from '../lib/db';
import { buildWhatsAppHref, formatShortDate } from '../lib/format';
import { useAuth } from '../lib/session';
import type {
  BillingCycle,
  InvoiceLineItem,
  InvoiceRecord,
  InvoiceStatus,
  RetainerPlan,
  RetainerStatus,
  UserSettings,
} from '../lib/types';

type BillingTab = 'invoices' | 'retainers' | 'commissions';

interface DraftInvoicePayload {
  leadId?: number | null;
  clientName?: string;
  clientEmail?: string;
  currency?: string;
  billingCycle?: BillingCycle;
  agreedRenewalFor?: string;
  domainName?: string;
  renewalDate?: number | null;
  paymentTerms?: string;
  notes?: string;
  lineItems?: InvoiceLineItem[];
}

const INVOICE_STATUS_STYLES: Record<InvoiceStatus, string> = {
  draft: 'text-slate-600 dark:text-slate-400',
  sent: 'text-blue-600 dark:text-blue-400',
  deposit_paid: 'text-amber-600 dark:text-amber-400',
  paid: 'text-emerald-600 dark:text-emerald-400',
  overdue: 'text-rose-600 dark:text-rose-400',
};

const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
  draft: 'Draft',
  sent: 'Sent',
  deposit_paid: 'Deposit Paid',
  paid: 'Paid',
  overdue: 'Overdue',
};

export function BillingPage({ onNavigate }: { onNavigate?: (path: string) => void }) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';

  const { data: invoices = [] } = useDexieQuery(
    () => db.invoices.orderBy('createdAt').reverse().toArray(),
    []
  );
  const { data: retainers = [] } = useDexieQuery(
    () => db.retainers.orderBy('createdAt').reverse().toArray(),
    []
  );
  const { data: leads = [] } = useDexieQuery(
    () => db.leads.orderBy('createdAt').reverse().toArray(),
    []
  );

  const [settings, setSettings] = useState<UserSettings>(DEFAULT_SETTINGS);
  const [activeTab, setActiveTab] = useState<BillingTab>('invoices');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | InvoiceStatus>('all');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Live Receipt Preview Modal
  const [previewReceiptInv, setPreviewReceiptInv] = useState<InvoiceRecord | null>(null);
  const receiptIframeRef = useRef<HTMLIFrameElement | null>(null);

  // Email Composer / Preview Modal for Invoice
  const [emailModalInv, setEmailModalInv] = useState<InvoiceRecord | null>(null);
  const [emailModalTo, setEmailModalTo] = useState('');
  const [emailModalSubject, setEmailModalSubject] = useState('');
  const [emailModalBody, setEmailModalBody] = useState('');

  // Quick Brand & Logo Modal
  const [showBrandModal, setShowBrandModal] = useState(false);
  const [brandLogoDraft, setBrandLogoDraft] = useState('');
  const [brandEmailDraft, setBrandEmailDraft] = useState('');
  const [brandAddressDraft, setBrandAddressDraft] = useState('');
  const [brandPayInstDraft, setBrandPayInstDraft] = useState('');

  // Invoice Editor State
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [editingInvoiceId, setEditingInvoiceId] = useState<number | null>(null);
  const [invNumber, setInvNumber] = useState(generateInvoiceNumber);
  const [invLeadId, setInvLeadId] = useState<string>('');
  const [invClientName, setInvClientName] = useState('');
  const [invClientEmail, setInvClientEmail] = useState('');
  const [invCurrency, setInvCurrency] = useState('USD');
  const [invBillingCycle, setInvBillingCycle] = useState<BillingCycle>('one_time');
  const [invAgreedRenewalFor, setInvAgreedRenewalFor] = useState('');
  const [invDomainName, setInvDomainName] = useState('');
  const [invRenewalDate, setInvRenewalDate] = useState('');
  const [invDeposit, setInvDeposit] = useState('');
  const [invAmountPaid, setInvAmountPaid] = useState('');
  const [invPaymentLink, setInvPaymentLink] = useState('');
  const [invTerms, setInvTerms] = useState('50% deposit upfront, 50% upon final launch');
  const [invNotes, setInvNotes] = useState('');
  const [invStatus, setInvStatus] = useState<InvoiceStatus>('draft');
  const [invDueDate, setInvDueDate] = useState(() => {
    const d = new Date(Date.now() + 7 * 86400 * 1000);
    return d.toISOString().slice(0, 10);
  });
  const [invMarketer, setInvMarketer] = useState('');
  const [invCommissionPct, setInvCommissionPct] = useState('15');
  const [invItems, setInvItems] = useState<InvoiceLineItem[]>([
    { item: 'Custom Website Design & Launch', scope: 'Mobile-first website + SEO setup', amount: 1200 },
  ]);

  // Retainer Editor State
  const [showRetainerModal, setShowRetainerModal] = useState(false);
  const [editingRetainerId, setEditingRetainerId] = useState<number | null>(null);
  const [retLeadId, setRetLeadId] = useState<string>('');
  const [retClientName, setRetClientName] = useState('');
  const [retClientEmail, setRetClientEmail] = useState('');
  const [retPlanName, setRetPlanName] = useState('Care, Hosting & Monthly Updates');
  const [retBillingCycle, setRetBillingCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [retAgreedRenewalFor, setRetAgreedRenewalFor] = useState(
    'Hosting + SSL + Monthly Content Updates'
  );
  const [retCurrency, setRetCurrency] = useState('USD');
  const [retAmount, setRetAmount] = useState('99');
  const [retBillingDay, setRetBillingDay] = useState('1');
  const [retDomain, setRetDomain] = useState('');
  const [retPayLink, setRetPayLink] = useState('');
  const [retMarketer, setRetMarketer] = useState('');
  const [retCommPct, setRetCommPct] = useState('15');
  const [retStatus, setRetStatus] = useState<RetainerStatus>('active');
  const [retNotes, setRetNotes] = useState('');

  useEffect(() => {
    getUserSettings()
      .then((s) => {
        setSettings(s);
        setBrandLogoDraft(s.agencyLogo || '');
        setBrandEmailDraft(s.agencyEmail || '');
        setBrandAddressDraft(s.agencyAddress || '');
        setBrandPayInstDraft(s.paymentInstructions || '');
      })
      .catch(() => {});
  }, []);

  // Prefill from QuoteBuilderPage, SiteCarePage, or ?lead=<id>
  useEffect(() => {
    try {
      const rawDraft = sessionStorage.getItem(DRAFT_INVOICE_STORAGE_KEY);
      if (rawDraft) {
        sessionStorage.removeItem(DRAFT_INVOICE_STORAGE_KEY);
        const draft = JSON.parse(rawDraft) as DraftInvoicePayload;
        setEditingInvoiceId(null);
        setInvNumber(generateInvoiceNumber());
        setInvLeadId(draft.leadId ? String(draft.leadId) : '');
        setInvClientName(draft.clientName || '');
        setInvClientEmail(draft.clientEmail || '');
        setInvCurrency(normalizeCurrencyCode(draft.currency));
        setInvBillingCycle(draft.billingCycle || 'one_time');
        setInvAgreedRenewalFor(draft.agreedRenewalFor || '');
        setInvDomainName(draft.domainName || '');
        setInvRenewalDate(
          draft.renewalDate ? new Date(draft.renewalDate).toISOString().slice(0, 10) : ''
        );
        setInvTerms(draft.paymentTerms || '50% deposit upfront, 50% upon launch');
        setInvNotes(draft.notes || '');
        const items =
          draft.lineItems && draft.lineItems.length > 0
            ? draft.lineItems
            : [{ item: 'Website Build Package', scope: '', amount: 1000 }];
        setInvItems(items);
        const total = items.reduce((s, x) => s + (Number(x.amount) || 0), 0);
        setInvDeposit(
          draft.billingCycle === 'monthly' || draft.billingCycle === 'yearly'
            ? ''
            : total > 0
              ? String(Math.round(total * 0.5))
              : ''
        );
        setInvAmountPaid('');
        setInvStatus('draft');
        setInvMarketer('');
        setShowInvoiceModal(true);
        setActiveTab('invoices');
        return;
      }

      const params = new URLSearchParams(window.location.search);
      const leadParam = params.get('lead');
      if (leadParam && leads.length > 0) {
        const matched = leads.find((l) => String(l.id) === leadParam);
        if (matched) {
          setEditingInvoiceId(null);
          setInvNumber(generateInvoiceNumber());
          setInvLeadId(String(matched.id));
          setInvClientName(matched.name);
          setInvClientEmail(matched.email || '');
          setInvDomainName(matched.website || '');
          setInvMarketer('');
          setShowInvoiceModal(true);
          window.history.replaceState({}, '', '/billing');
        }
      }
    } catch {
      // ignore draft parse issues
    }
  }, [leads]);

  const leadMap = useMemo(() => {
    const m = new Map<number, (typeof leads)[number]>();
    for (const l of leads) {
      if (l.id !== undefined) m.set(l.id, l);
    }
    return m;
  }, [leads]);

  const showToast = (kind: 'ok' | 'err', text: string) => {
    setNotice({ kind, text });
    setTimeout(() => setNotice(null), 4000);
  };

  // Summary metrics grouped by currency
  const summaryStats = useMemo(() => {
    const paidByCur: Record<string, number> = {};
    const pendingByCur: Record<string, number> = {};
    const mrrByCur: Record<string, number> = {};
    const arrByCur: Record<string, number> = {};
    const unpaidCommByCur: Record<string, number> = {};

    for (const inv of invoices) {
      const cur = normalizeCurrencyCode(inv.currency);
      const { paidToDate, balanceDue } = getInvoiceFinancialSummary(inv);
      if (paidToDate > 0) {
        paidByCur[cur] = (paidByCur[cur] || 0) + paidToDate;
      }
      if (inv.status !== 'draft' && balanceDue > 0) {
        pendingByCur[cur] = (pendingByCur[cur] || 0) + balanceDue;
      }

      if (
        (inv.status === 'paid' || inv.status === 'deposit_paid') &&
        (inv.commissionAmount || 0) > 0 &&
        !inv.commissionPaid
      ) {
        unpaidCommByCur[cur] = (unpaidCommByCur[cur] || 0) + (inv.commissionAmount || 0);
      }
    }

    for (const ret of retainers) {
      if (ret.status === 'active') {
        const cur = normalizeCurrencyCode(ret.currency);
        const isYearly = ret.billingCycle === 'yearly';
        const monthlyEq = isYearly ? ret.monthlyAmount / 12 : ret.monthlyAmount;
        const annualEq = isYearly ? ret.monthlyAmount : ret.monthlyAmount * 12;
        mrrByCur[cur] = (mrrByCur[cur] || 0) + Math.round(monthlyEq * 100) / 100;
        arrByCur[cur] = (arrByCur[cur] || 0) + annualEq;
      }
    }

    const formatBucket = (bucket: Record<string, number>) => {
      const entries = Object.entries(bucket).filter(([, val]) => val > 0);
      if (entries.length === 0) return '$0';
      return entries.map(([c, v]) => formatCurrencyAmount(v, c)).join(' · ');
    };

    return {
      paidText: formatBucket(paidByCur),
      pendingText: formatBucket(pendingByCur),
      mrrText: formatBucket(mrrByCur),
      arrText: formatBucket(arrByCur),
      commPendingText: formatBucket(unpaidCommByCur),
      activeRetainersCount: retainers.filter((r) => r.status === 'active').length,
      yearlyCount: retainers.filter((r) => r.status === 'active' && r.billingCycle === 'yearly').length,
      monthlyCount: retainers.filter((r) => r.status === 'active' && r.billingCycle !== 'yearly').length,
    };
  }, [invoices, retainers]);

  const filteredInvoices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (statusFilter !== 'all' && inv.status !== statusFilter) return false;
      if (!q) return true;
      return (
        inv.clientName.toLowerCase().includes(q) ||
        inv.invoiceNumber.toLowerCase().includes(q) ||
        (inv.agreedRenewalFor || '').toLowerCase().includes(q) ||
        (inv.domainName || '').toLowerCase().includes(q) ||
        (inv.marketerUsername || '').toLowerCase().includes(q)
      );
    });
  }, [invoices, searchQuery, statusFilter]);

  const filteredRetainers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return retainers.filter((r) => {
      if (!q) return true;
      return (
        r.clientName.toLowerCase().includes(q) ||
        r.planName.toLowerCase().includes(q) ||
        (r.agreedRenewalFor || '').toLowerCase().includes(q) ||
        (r.domainName || '').toLowerCase().includes(q)
      );
    });
  }, [retainers, searchQuery]);

  // Aggregate commissions per marketer
  const commissionLedger = useMemo(() => {
    const map = new Map<
      string,
      {
        marketer: string;
        dealsCount: number;
        revenueByCur: Record<string, number>;
        earnedByCur: Record<string, number>;
        paidOutByCur: Record<string, number>;
        unpaidByCur: Record<string, number>;
        invoices: InvoiceRecord[];
      }
    >();

    for (const inv of invoices) {
      const marketer = (inv.marketerUsername || '').trim();
      if (!marketer) continue;
      if (!isAdmin && marketer.toLowerCase() !== (user?.username || '').toLowerCase()) {
        continue;
      }
      const key = marketer.toLowerCase();
      const entry = map.get(key) || {
        marketer,
        dealsCount: 0,
        revenueByCur: {},
        earnedByCur: {},
        paidOutByCur: {},
        unpaidByCur: {},
        invoices: [],
      };
      entry.dealsCount += 1;
      entry.invoices.push(inv);

      const cur = normalizeCurrencyCode(inv.currency);
      const comm = inv.commissionAmount ?? calculateCommissionAmount(inv.total, inv.commissionPct);
      if (inv.status === 'paid' || inv.status === 'deposit_paid') {
        entry.revenueByCur[cur] = (entry.revenueByCur[cur] || 0) + inv.total;
        entry.earnedByCur[cur] = (entry.earnedByCur[cur] || 0) + comm;
        if (inv.commissionPaid) {
          entry.paidOutByCur[cur] = (entry.paidOutByCur[cur] || 0) + comm;
        } else {
          entry.unpaidByCur[cur] = (entry.unpaidByCur[cur] || 0) + comm;
        }
      }
      map.set(key, entry);
    }

    return [...map.values()].sort((a, b) => b.dealsCount - a.dealsCount);
  }, [invoices, isAdmin, user]);

  const openNewInvoice = () => {
    setEditingInvoiceId(null);
    setInvNumber(generateInvoiceNumber());
    setInvLeadId('');
    setInvClientName('');
    setInvClientEmail('');
    setInvCurrency('USD');
    setInvBillingCycle('one_time');
    setInvAgreedRenewalFor('Custom Website Design & Launch');
    setInvDomainName('');
    setInvRenewalDate('');
    setInvDeposit('');
    setInvAmountPaid('');
    setInvPaymentLink('');
    setInvTerms('50% deposit upfront, 50% upon final launch');
    setInvNotes('');
    setInvStatus('draft');
    setInvDueDate(new Date(Date.now() + 7 * 86400 * 1000).toISOString().slice(0, 10));
    setInvMarketer('');
    setInvCommissionPct('15');
    setInvItems([
      { item: 'Custom Website Design & Launch', scope: 'Mobile-first layout + SEO setup', amount: 1200 },
    ]);
    setShowInvoiceModal(true);
  };

  const openEditInvoice = (inv: InvoiceRecord) => {
    setEditingInvoiceId(inv.id ?? null);
    setInvNumber(inv.invoiceNumber);
    setInvLeadId(inv.leadId ? String(inv.leadId) : '');
    setInvClientName(inv.clientName);
    setInvClientEmail(inv.clientEmail || '');
    setInvCurrency(normalizeCurrencyCode(inv.currency));
    setInvBillingCycle(inv.billingCycle || 'one_time');
    setInvAgreedRenewalFor(inv.agreedRenewalFor || '');
    setInvDomainName(inv.domainName || '');
    setInvRenewalDate(inv.renewalDate ? new Date(inv.renewalDate).toISOString().slice(0, 10) : '');
    setInvDeposit(inv.depositAmount ? String(inv.depositAmount) : '');
    setInvAmountPaid(inv.amountPaid ? String(inv.amountPaid) : '');
    setInvPaymentLink(inv.paymentLink || '');
    setInvTerms(inv.paymentTerms || '');
    setInvNotes(inv.notes || '');
    setInvStatus(inv.status);
    setInvDueDate(new Date(inv.dueAt).toISOString().slice(0, 10));
    setInvMarketer(inv.marketerUsername || '');
    setInvCommissionPct(inv.commissionPct !== undefined ? String(inv.commissionPct) : '15');
    setInvItems(inv.lineItems.length > 0 ? inv.lineItems : [{ item: 'Website Build', scope: '', amount: inv.total }]);
    setShowInvoiceModal(true);
  };

  const handleDuplicateInvoice = async (inv: InvoiceRecord) => {
    const now = Date.now();
    const newNumber = generateInvoiceNumber();
    await db.invoices.add({
      invoiceNumber: newNumber,
      leadId: inv.leadId ?? null,
      clientName: inv.clientName,
      clientEmail: inv.clientEmail,
      currency: inv.currency,
      subtotal: inv.subtotal,
      depositAmount: inv.depositAmount,
      amountPaid: 0,
      total: inv.total,
      lineItems: inv.lineItems,
      billingCycle: inv.billingCycle || 'one_time',
      agreedRenewalFor: inv.agreedRenewalFor,
      renewalDate: inv.renewalDate ?? null,
      domainName: inv.domainName,
      paymentLink: inv.paymentLink,
      paymentTerms: inv.paymentTerms,
      notes: inv.notes,
      marketerUsername: inv.marketerUsername,
      commissionPct: inv.commissionPct,
      commissionAmount: inv.commissionAmount,
      commissionPaid: false,
      status: 'draft',
      dueAt: now + 7 * 86400 * 1000,
      paidAt: null,
      createdAt: now,
      updatedAt: now,
    });
    showToast('ok', `Duplicated ${inv.invoiceNumber} as ${newNumber}.`);
  };

  const handleSaveInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invClientName.trim()) {
      showToast('err', 'Client name is required.');
      return;
    }
    const cleanItems = invItems
      .filter((i) => i.item.trim())
      .map((i) => ({
        item: i.item.trim(),
        scope: i.scope?.trim() || '',
        amount: Math.max(0, Number(i.amount) || 0),
      }));
    if (cleanItems.length === 0) {
      showToast('err', 'Add at least one line item.');
      return;
    }
    const subtotal = cleanItems.reduce((sum, i) => sum + i.amount, 0);
    const depositNum = invDeposit ? Math.max(0, Number(invDeposit) || 0) : 0;
    const paidNum =
      invStatus === 'paid'
        ? subtotal
        : invAmountPaid
          ? Math.min(subtotal, Math.max(0, Number(invAmountPaid) || 0))
          : invStatus === 'deposit_paid'
            ? depositNum
            : 0;
    const pctNum = Math.min(100, Math.max(0, Number(invCommissionPct) || 0));
    const marketerClean = invMarketer.trim();
    const commAmount = marketerClean ? calculateCommissionAmount(subtotal, pctNum) : 0;
    const now = Date.now();
    const dueAt = invDueDate ? new Date(`${invDueDate}T17:00:00`).getTime() : now + 7 * 86400 * 1000;
    const renewalTs = invRenewalDate ? new Date(`${invRenewalDate}T09:00:00`).getTime() : null;

    const payload: Omit<InvoiceRecord, 'id'> = {
      invoiceNumber: invNumber.trim() || generateInvoiceNumber(),
      leadId: invLeadId ? Number(invLeadId) : null,
      clientName: invClientName.trim(),
      clientEmail: invClientEmail.trim() || undefined,
      currency: invCurrency,
      subtotal,
      depositAmount: depositNum > 0 ? depositNum : undefined,
      amountPaid: paidNum > 0 ? paidNum : undefined,
      total: subtotal,
      lineItems: cleanItems,
      billingCycle: invBillingCycle,
      agreedRenewalFor: invAgreedRenewalFor.trim() || undefined,
      domainName: invDomainName.trim() || undefined,
      renewalDate: renewalTs,
      paymentLink: invPaymentLink.trim() || undefined,
      paymentTerms: invTerms.trim() || undefined,
      notes: invNotes.trim() || undefined,
      marketerUsername: marketerClean || undefined,
      commissionPct: marketerClean ? pctNum : undefined,
      commissionAmount: marketerClean ? commAmount : undefined,
      commissionPaid: false,
      status: invStatus,
      dueAt,
      paidAt: invStatus === 'paid' ? now : null,
      createdAt: now,
      updatedAt: now,
    };

    if (editingInvoiceId) {
      const existing = await db.invoices.get(editingInvoiceId);
      await db.invoices.update(editingInvoiceId, {
        ...payload,
        commissionPaid: existing?.commissionPaid ?? false,
        createdAt: existing?.createdAt ?? now,
        paidAt: invStatus === 'paid' ? existing?.paidAt || now : null,
      });
      showToast('ok', `Updated invoice ${payload.invoiceNumber}.`);
    } else {
      await db.invoices.add(payload);
      showToast('ok', `Created invoice ${payload.invoiceNumber}.`);
    }
    setShowInvoiceModal(false);
  };

  const handleUpdateInvoiceStatus = async (inv: InvoiceRecord, nextStatus: InvoiceStatus) => {
    if (!inv.id) return;
    const nextAmountPaid =
      nextStatus === 'paid'
        ? inv.total
        : nextStatus === 'deposit_paid'
          ? inv.depositAmount || inv.amountPaid || 0
          : inv.amountPaid;
    await db.invoices.update(inv.id, {
      status: nextStatus,
      amountPaid: nextAmountPaid,
      paidAt: nextStatus === 'paid' ? Date.now() : inv.paidAt ?? null,
      updatedAt: Date.now(),
    });
    showToast('ok', `Invoice ${inv.invoiceNumber} marked ${INVOICE_STATUS_LABEL[nextStatus]}.`);
  };

  const handleDownloadInvoiceHtml = (inv: InvoiceRecord) => {
    const html = buildPrintableInvoiceHtml(inv, settings);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${inv.invoiceNumber.toLowerCase()}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const openEmailPreviewModal = (inv: InvoiceRecord) => {
    const { subject, body } = buildInvoiceEmailPayload(inv, settings);
    setEmailModalInv(inv);
    setEmailModalTo(inv.clientEmail || '');
    setEmailModalSubject(subject);
    setEmailModalBody(body);
  };

  const handleBrandLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || '');
      if (file.type === 'image/svg+xml' || raw.length < 180000) {
        setBrandLogoDraft(raw);
        return;
      }
      const img = new Image();
      img.onload = () => {
        const maxDim = 420;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          setBrandLogoDraft(canvas.toDataURL('image/png'));
        } else {
          setBrandLogoDraft(raw);
        }
      };
      img.src = raw;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSaveBrandSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const patch = {
      agencyLogo: brandLogoDraft,
      agencyEmail: brandEmailDraft.trim(),
      agencyAddress: brandAddressDraft.trim(),
      paymentInstructions: brandPayInstDraft.trim(),
    };
    await saveUserSettings(patch);
    setSettings((prev) => ({ ...prev, ...patch }));
    setShowBrandModal(false);
    showToast('ok', 'Receipt logo and branding updated.');
  };

  const openNewRetainer = () => {
    setEditingRetainerId(null);
    setRetLeadId('');
    setRetClientName('');
    setRetClientEmail('');
    setRetPlanName('Care, Hosting & Monthly Updates');
    setRetBillingCycle('monthly');
    setRetAgreedRenewalFor('Hosting + SSL + Monthly Content Updates');
    setRetCurrency('USD');
    setRetAmount('99');
    setRetBillingDay('1');
    setRetDomain('');
    setRetPayLink('');
    setRetMarketer('');
    setRetCommPct('15');
    setRetStatus('active');
    setRetNotes('');
    setShowRetainerModal(true);
  };

  const openEditRetainer = (ret: RetainerPlan) => {
    setEditingRetainerId(ret.id ?? null);
    setRetLeadId(ret.leadId ? String(ret.leadId) : '');
    setRetClientName(ret.clientName);
    setRetClientEmail(ret.clientEmail || '');
    setRetPlanName(ret.planName);
    setRetBillingCycle(ret.billingCycle === 'yearly' ? 'yearly' : 'monthly');
    setRetAgreedRenewalFor(ret.agreedRenewalFor || '');
    setRetCurrency(normalizeCurrencyCode(ret.currency));
    setRetAmount(String(ret.monthlyAmount));
    setRetBillingDay(String(ret.billingDay));
    setRetDomain(ret.domainName || '');
    setRetPayLink(ret.paymentLink || '');
    setRetMarketer(ret.marketerUsername || '');
    setRetCommPct(ret.commissionPct !== undefined ? String(ret.commissionPct) : '15');
    setRetStatus(ret.status);
    setRetNotes(ret.notes || '');
    setShowRetainerModal(true);
  };

  const handleSaveRetainer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!retClientName.trim() || !retPlanName.trim()) {
      showToast('err', 'Client name and plan name are required.');
      return;
    }
    const billingDay = Math.min(28, Math.max(1, Math.round(Number(retBillingDay) || 1)));
    const amount = Math.max(0, Number(retAmount) || 0);
    const commPct = Math.min(100, Math.max(0, Number(retCommPct) || 0));
    const now = Date.now();
    const payload: Omit<RetainerPlan, 'id'> = {
      leadId: retLeadId ? Number(retLeadId) : null,
      clientName: retClientName.trim(),
      clientEmail: retClientEmail.trim() || undefined,
      planName: retPlanName.trim(),
      billingCycle: retBillingCycle,
      agreedRenewalFor: retAgreedRenewalFor.trim() || undefined,
      currency: retCurrency,
      monthlyAmount: amount,
      billingDay,
      paymentLink: retPayLink.trim() || undefined,
      domainName: retDomain.trim() || undefined,
      marketerUsername: retMarketer.trim() || undefined,
      commissionPct: retMarketer.trim() ? commPct : undefined,
      status: retStatus,
      nextBillingAt: computeNextCycleBillingTs(billingDay, retBillingCycle),
      notes: retNotes.trim() || undefined,
      createdAt: now,
    };

    if (editingRetainerId) {
      const existing = await db.retainers.get(editingRetainerId);
      await db.retainers.update(editingRetainerId, {
        ...payload,
        createdAt: existing?.createdAt ?? now,
        lastBilledAt: existing?.lastBilledAt ?? null,
      });
      showToast('ok', `Updated ${retBillingCycle} retainer for ${payload.clientName}.`);
    } else {
      await db.retainers.add(payload);
      showToast('ok', `Added ${retBillingCycle} retainer for ${payload.clientName}.`);
    }
    setShowRetainerModal(false);
  };

  const handleGenerateRetainerInvoice = async (ret: RetainerPlan) => {
    const now = Date.now();
    const cycle: 'monthly' | 'yearly' = ret.billingCycle === 'yearly' ? 'yearly' : 'monthly';
    const periodLabel =
      cycle === 'yearly'
        ? `${new Date().getFullYear()}–${new Date().getFullYear() + 1} Annual Renewal`
        : new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    const comm = ret.marketerUsername
      ? calculateCommissionAmount(ret.monthlyAmount, ret.commissionPct || 0)
      : 0;

    const nextCycleTs = computeNextCycleBillingTs(
      ret.billingDay,
      cycle,
      new Date(now + 86400 * 1000)
    );

    const invNumberNew = generateInvoiceNumber();
    await db.invoices.add({
      invoiceNumber: invNumberNew,
      leadId: ret.leadId ?? null,
      clientName: ret.clientName,
      clientEmail: ret.clientEmail,
      currency: ret.currency,
      subtotal: ret.monthlyAmount,
      total: ret.monthlyAmount,
      billingCycle: cycle,
      agreedRenewalFor: ret.agreedRenewalFor || ret.planName,
      domainName: ret.domainName,
      renewalDate: nextCycleTs,
      lineItems: [
        {
          item: `${ret.planName} (${periodLabel})`,
          scope:
            ret.agreedRenewalFor ||
            (ret.domainName
              ? `${cycle === 'yearly' ? 'Annual' : 'Monthly'} renewal coverage for ${ret.domainName}`
              : 'Agreed website care & renewal plan'),
          amount: ret.monthlyAmount,
        },
      ],
      paymentLink: ret.paymentLink,
      paymentTerms:
        cycle === 'yearly'
          ? 'Due upon receipt (annual renewal)'
          : 'Due upon receipt (monthly recurring)',
      marketerUsername: ret.marketerUsername,
      commissionPct: ret.commissionPct,
      commissionAmount: comm,
      commissionPaid: false,
      status: 'sent',
      dueAt: now + 5 * 86400 * 1000,
      createdAt: now,
      updatedAt: now,
    });

    if (ret.id) {
      await db.retainers.update(ret.id, {
        lastBilledAt: now,
        nextBillingAt: nextCycleTs,
      });
    }
    setActiveTab('invoices');
    showToast('ok', `Generated ${cycle} invoice ${invNumberNew} for ${ret.clientName}.`);
  };

  const handleExportCsv = () => {
    const header = [
      'Invoice #',
      'Client',
      'Status',
      'Cycle',
      'Agreed Renewal For',
      'Domain',
      'Currency',
      'Total',
      'Paid',
      'Balance Due',
      'Due Date',
      'Marketer',
      'Commission',
    ];
    const escapeCsv = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = invoices.map((inv) => {
      const { total, paidToDate, balanceDue } = getInvoiceFinancialSummary(inv);
      return [
        inv.invoiceNumber,
        inv.clientName,
        INVOICE_STATUS_LABEL[inv.status],
        getBillingCycleLabel(inv.billingCycle),
        inv.agreedRenewalFor || '',
        inv.domainName || '',
        inv.currency,
        total,
        paidToDate,
        balanceDue,
        new Date(inv.dueAt).toISOString().slice(0, 10),
        inv.marketerUsername || '',
        inv.commissionAmount || 0,
      ]
        .map(escapeCsv)
        .join(',');
    });
    const csv = [header.map(escapeCsv).join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `primeleads-billing-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const copyText = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  const draftTotal = invItems.reduce((sum, x) => sum + (Number(x.amount) || 0), 0);
  const previewReceiptHtml = useMemo(
    () => (previewReceiptInv ? buildPrintableInvoiceHtml(previewReceiptInv, settings) : ''),
    [previewReceiptInv, settings]
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Billing, Receipts &amp; Renewals
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Branded watermarked receipts, monthly or yearly renewal tracking with agreed coverage, and marketer commission payouts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowBrandModal(true)}
            className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <ImagePlus className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span>Receipt Logo</span>
          </button>
          {invoices.length > 0 && (
            <button
              type="button"
              onClick={handleExportCsv}
              className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-4 h-4 text-slate-500" />
              <span>Export CSV</span>
            </button>
          )}
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('/quote')}
              className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>AI Quote</span>
            </button>
          )}
          <button
            type="button"
            onClick={openNewRetainer}
            className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Repeat className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <span>Add Renewal Plan</span>
          </button>
          <button
            type="button"
            onClick={openNewInvoice}
            className="min-h-[40px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>New Invoice</span>
          </button>
        </div>
      </section>

      {notice && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-medium flex items-center justify-between ${
            notice.kind === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Collected Revenue</div>
          <div className="mt-1.5 font-display text-xl sm:text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
            {summaryStats.paidText}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Payments &amp; deposits collected</div>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Outstanding Balance</div>
          <div className="mt-1.5 font-display text-xl sm:text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {summaryStats.pendingText}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Sent, balance due &amp; overdue</div>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Recurring MRR / ARR</div>
          <div className="mt-1.5 font-display text-xl sm:text-2xl font-bold tabular-nums text-blue-600 dark:text-blue-400">
            {summaryStats.mrrText}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
            {summaryStats.arrText}/yr · {summaryStats.monthlyCount} monthly, {summaryStats.yearlyCount} yearly
          </div>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Unpaid Commissions</div>
          <div className="mt-1.5 font-display text-xl sm:text-2xl font-bold tabular-nums text-amber-600 dark:text-amber-400">
            {summaryStats.commPendingText}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Earned on collected deals</div>
        </div>
      </section>

      {/* Tabs + Search Bar */}
      <section className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/80 w-fit overflow-x-auto max-w-full">
          {(
            [
              { id: 'invoices' as BillingTab, label: `Invoices & Receipts (${invoices.length})`, icon: Receipt },
              { id: 'retainers' as BillingTab, label: `Renewal Plans (${retainers.length})`, icon: Repeat },
              { id: 'commissions' as BillingTab, label: 'Marketer Commissions', icon: Users },
            ]
          ).map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 min-h-[38px] rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  activeTab === tab.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter client, domain, invoice #..."
              className="pl-8 pr-3 min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
            />
          </div>
          {activeTab === 'invoices' && (
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | InvoiceStatus)}
              className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium"
            >
              <option value="all">All Statuses</option>
              <option value="draft">Draft</option>
              <option value="sent">Sent</option>
              <option value="deposit_paid">Deposit Paid</option>
              <option value="paid">Paid</option>
              <option value="overdue">Overdue</option>
            </select>
          )}
        </div>
      </section>

      {/* INVOICES TAB */}
      {activeTab === 'invoices' && (
        <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          {filteredInvoices.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <BadgeDollarSign className="w-8 h-8 text-slate-400 mx-auto" />
              <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                No invoices yet
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Create an itemized invoice with monthly or yearly renewal details and preview a watermarked PDF/HTML receipt in one click.
              </p>
              <button
                type="button"
                onClick={openNewInvoice}
                className="min-h-[40px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create First Invoice</span>
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredInvoices.map((inv) => {
                const lead = inv.leadId ? leadMap.get(inv.leadId) : undefined;
                const dueOverdue =
                  inv.status !== 'paid' && inv.status !== 'draft' && inv.dueAt < Date.now();
                const displayStatus: InvoiceStatus =
                  dueOverdue && inv.status === 'sent' ? 'overdue' : inv.status;
                const { paidToDate, balanceDue } = getInvoiceFinancialSummary(inv);

                return (
                  <article
                    key={inv.id}
                    className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                        <span className="font-mono font-bold text-slate-900 dark:text-white">
                          {inv.invoiceNumber}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                        <span className={`font-semibold ${INVOICE_STATUS_STYLES[displayStatus]}`}>
                          {INVOICE_STATUS_LABEL[displayStatus]}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                        <span className="text-blue-600 dark:text-blue-400 font-medium">
                          {getBillingCycleLabel(inv.billingCycle)}
                        </span>
                        {inv.marketerUsername && (
                          <>
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                            <span className="text-slate-500 dark:text-slate-400">
                              Closer: <strong className="text-slate-700 dark:text-slate-200">{inv.marketerUsername}</strong>
                              {inv.commissionAmount
                                ? ` (${formatCurrencyAmount(inv.commissionAmount, inv.currency)} · ${
                                    inv.commissionPaid ? 'Paid' : 'Unpaid'
                                  })`
                                : ''}
                            </span>
                          </>
                        )}
                      </div>

                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        <span className="text-base font-bold text-slate-900 dark:text-white">
                          {inv.clientName}
                        </span>
                        <span className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                          {formatCurrencyAmount(inv.total, inv.currency)}
                        </span>
                        {paidToDate > 0 && inv.status !== 'paid' && (
                          <span className="text-xs font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                            Paid: {formatCurrencyAmount(paidToDate, inv.currency)} · Balance:{' '}
                            {formatCurrencyAmount(balanceDue, inv.currency)}
                          </span>
                        )}
                        {inv.domainName && (
                          <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                            {inv.domainName}
                          </span>
                        )}
                      </div>

                      {inv.agreedRenewalFor && (
                        <div className="text-xs text-slate-700 dark:text-slate-300">
                          Agreed for: <span className="font-medium">{inv.agreedRenewalFor}</span>
                        </div>
                      )}

                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {inv.lineItems.length} item{inv.lineItems.length === 1 ? '' : 's'} · Due{' '}
                        {formatShortDate(inv.dueAt)}
                        {inv.renewalDate ? ` · Next renewal ${formatShortDate(inv.renewalDate)}` : ''}
                        {inv.paymentTerms ? ` · ${inv.paymentTerms}` : ''}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {inv.status !== 'paid' && (
                        <>
                          {inv.depositAmount && inv.status !== 'deposit_paid' && (
                            <button
                              type="button"
                              onClick={() => handleUpdateInvoiceStatus(inv, 'deposit_paid')}
                              className="min-h-[36px] px-3 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 text-xs font-semibold cursor-pointer"
                            >
                              Deposit Paid
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleUpdateInvoiceStatus(inv, 'paid')}
                            className="min-h-[36px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                          >
                            Mark Paid
                          </button>
                        </>
                      )}

                      <button
                        type="button"
                        onClick={() => setPreviewReceiptInv(inv)}
                        className="min-h-[36px] px-3 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Receipt</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => openEmailPreviewModal(inv)}
                        className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Mail className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                        <span>Email</span>
                      </button>

                      {lead?.phone ? (
                        <a
                          href={buildWhatsAppHref(
                            lead.phone,
                            buildWhatsAppPaymentMessage(inv, settings)
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[36px] px-3 rounded-lg border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          <span>WhatsApp</span>
                        </a>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            copyText(`wa-${inv.id}`, buildInvoiceSummaryText(inv, settings))
                          }
                          className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          {copiedId === `wa-${inv.id}` ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedId === `wa-${inv.id}` ? 'Copied' : 'Summary'}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleDuplicateInvoice(inv)}
                        title="Duplicate invoice"
                        aria-label={`Duplicate ${inv.invoiceNumber}`}
                        className="min-h-[36px] min-w-[36px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center cursor-pointer"
                      >
                        <CopyPlus className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => openEditInvoice(inv)}
                        aria-label={`Edit ${inv.invoiceNumber}`}
                        className="min-h-[36px] min-w-[36px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={async () => {
                          if (inv.id) await db.invoices.delete(inv.id);
                          showToast('ok', `Deleted ${inv.invoiceNumber}.`);
                        }}
                        aria-label={`Delete ${inv.invoiceNumber}`}
                        className="min-h-[36px] min-w-[36px] rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* RETAINERS / RENEWAL PLANS TAB */}
      {activeTab === 'retainers' && (
        <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          {filteredRetainers.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <Repeat className="w-8 h-8 text-slate-400 mx-auto" />
              <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                No renewal plans yet
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Track Monthly or Yearly care &amp; domain renewals with the exact coverage agreed upon, and bill the next cycle in one click.
              </p>
              <button
                type="button"
                onClick={openNewRetainer}
                className="min-h-[40px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Renewal Plan</span>
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredRetainers.map((ret) => {
                const isYearly = ret.billingCycle === 'yearly';
                return (
                  <article
                    key={ret.id}
                    className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                        <span className="text-base font-bold text-slate-900 dark:text-white">
                          {ret.clientName}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                        <span
                          className={`font-semibold capitalize ${
                            ret.status === 'active'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : ret.status === 'paused'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-slate-500'
                          }`}
                        >
                          {ret.status}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                        <span className="font-semibold text-blue-600 dark:text-blue-400">
                          {isYearly ? 'Yearly Cycle' : 'Monthly Cycle'}
                        </span>
                        {ret.domainName && (
                          <>
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                            <span className="font-mono text-slate-600 dark:text-slate-300">
                              {ret.domainName}
                            </span>
                          </>
                        )}
                      </div>

                      <div className="text-sm font-medium text-slate-700 dark:text-slate-200">
                        {ret.planName} ·{' '}
                        <span className="font-mono font-bold tabular-nums">
                          {formatCurrencyAmount(ret.monthlyAmount, ret.currency)}
                          {isYearly ? '/yr' : '/mo'}
                        </span>
                      </div>

                      {ret.agreedRenewalFor && (
                        <div className="text-xs text-slate-600 dark:text-slate-300">
                          Agreed renewal for: <span className="font-medium">{ret.agreedRenewalFor}</span>
                        </div>
                      )}

                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        Bills day {ret.billingDay} · Next billing {formatShortDate(ret.nextBillingAt)}
                        {ret.marketerUsername
                          ? ` · Marketer: ${ret.marketerUsername} (${ret.commissionPct || 0}%)`
                          : ''}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {ret.status === 'active' && (
                        <button
                          type="button"
                          onClick={() => handleGenerateRetainerInvoice(ret)}
                          className="min-h-[36px] px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Receipt className="w-3.5 h-3.5" />
                          <span>{isYearly ? 'Bill This Year' : 'Bill This Month'}</span>
                        </button>
                      )}
                      {ret.paymentLink && (
                        <a
                          href={ret.paymentLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Pay Link</span>
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => openEditRetainer(ret)}
                        className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          if (ret.id) await db.retainers.delete(ret.id);
                          showToast('ok', `Deleted retainer for ${ret.clientName}.`);
                        }}
                        aria-label={`Delete ${ret.clientName}`}
                        className="min-h-[36px] min-w-[36px] rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* COMMISSIONS TAB */}
      {activeTab === 'commissions' && (
        <section className="space-y-4">
          {commissionLedger.length === 0 ? (
            <div className="p-10 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-2">
              <Users className="w-8 h-8 text-slate-400 mx-auto" />
              <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                No marketer commissions recorded yet
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Assign a marketer username and commission percentage on any invoice or renewal plan to track closed deal payouts.
              </p>
            </div>
          ) : (
            commissionLedger.map((row) => {
              const fmtBucket = (b: Record<string, number>) => {
                const e = Object.entries(b).filter(([, v]) => v > 0);
                return e.length ? e.map(([c, v]) => formatCurrencyAmount(v, c)).join(' · ') : '$0';
              };
              return (
                <article
                  key={row.marketer}
                  className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden"
                >
                  <div className="p-5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="text-base font-bold text-slate-900 dark:text-white">
                        {row.marketer}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {row.dealsCount} attributed invoice{row.dealsCount === 1 ? '' : 's'}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-6 text-xs tabular-nums">
                      <div>
                        <div className="text-slate-500">Collected Volume</div>
                        <div className="font-mono font-bold text-slate-900 dark:text-white mt-0.5">
                          {fmtBucket(row.revenueByCur)}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Total Earned</div>
                        <div className="font-mono font-bold text-blue-600 dark:text-blue-400 mt-0.5">
                          {fmtBucket(row.earnedByCur)}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Pending Payout</div>
                        <div className="font-mono font-bold text-amber-600 dark:text-amber-400 mt-0.5">
                          {fmtBucket(row.unpaidByCur)}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Paid Out</div>
                        <div className="font-mono font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                          {fmtBucket(row.paidOutByCur)}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {row.invoices.map((inv) => {
                      const commAmt =
                        inv.commissionAmount ??
                        calculateCommissionAmount(inv.total, inv.commissionPct);
                      return (
                        <div
                          key={inv.id}
                          className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="font-mono font-semibold text-slate-900 dark:text-white mr-2">
                              {inv.invoiceNumber}
                            </span>
                            <span className="font-medium text-slate-700 dark:text-slate-300 mr-2">
                              {inv.clientName}
                            </span>
                            <span className={INVOICE_STATUS_STYLES[inv.status]}>
                              {INVOICE_STATUS_LABEL[inv.status]}
                            </span>
                          </div>
                          <div className="flex items-center gap-3 shrink-0 tabular-nums">
                            <span className="text-slate-500">
                              {inv.commissionPct ?? 0}% of {formatCurrencyAmount(inv.total, inv.currency)} ={' '}
                              <strong className="font-mono text-slate-900 dark:text-white">
                                {formatCurrencyAmount(commAmt, inv.currency)}
                              </strong>
                            </span>
                            <button
                              type="button"
                              onClick={async () => {
                                if (!inv.id) return;
                                await db.invoices.update(inv.id, {
                                  commissionPaid: !inv.commissionPaid,
                                  updatedAt: Date.now(),
                                });
                              }}
                              className={`min-h-[30px] px-2.5 rounded-lg font-semibold cursor-pointer ${
                                inv.commissionPaid
                                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                                  : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                              }`}
                            >
                              {inv.commissionPaid ? 'Commission Paid' : 'Mark Paid Out'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </article>
              );
            })
          )}
        </section>
      )}

      {/* LIVE RECEIPT PREVIEW MODAL */}
      {previewReceiptInv && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5">
          <div className="w-full max-w-4xl h-[90vh] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-bold text-slate-900 dark:text-white">
                  Receipt Preview · {previewReceiptInv.invoiceNumber}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {previewReceiptInv.clientName} · {getBillingCycleLabel(previewReceiptInv.billingCycle)}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    copyText(
                      `summary-modal-${previewReceiptInv.id}`,
                      buildInvoiceSummaryText(previewReceiptInv, settings)
                    )
                  }
                  className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedId === `summary-modal-${previewReceiptInv.id}` ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedId === `summary-modal-${previewReceiptInv.id}` ? 'Copied' : 'Copy Summary'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = previewReceiptInv;
                    setPreviewReceiptInv(null);
                    openEmailPreviewModal(target);
                  }}
                  className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Mail className="w-3.5 h-3.5 text-blue-600" />
                  <span>Email</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadInvoiceHtml(previewReceiptInv)}
                  className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download HTML</span>
                </button>
                <button
                  type="button"
                  onClick={() => receiptIframeRef.current?.contentWindow?.print()}
                  className="min-h-[36px] px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print / Save PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewReceiptInv(null)}
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <iframe
              ref={receiptIframeRef}
              title={`Receipt ${previewReceiptInv.invoiceNumber}`}
              srcDoc={previewReceiptHtml}
              className="flex-1 w-full bg-slate-100"
            />
          </div>
        </div>
      )}

      {/* EMAIL PREVIEW & SEND MODAL */}
      {emailModalInv && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-start justify-center p-3 sm:p-5 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4 my-auto">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  Invoice Summary &amp; Email ({emailModalInv.invoiceNumber})
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Review or customize the summary before opening your email client or copying.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEmailModalInv(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Recipient Email
              </label>
              <input
                type="email"
                value={emailModalTo}
                onChange={(e) => setEmailModalTo(e.target.value)}
                placeholder="client@business.com"
                className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Subject Line
              </label>
              <input
                type="text"
                value={emailModalSubject}
                onChange={(e) => setEmailModalSubject(e.target.value)}
                className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-semibold"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Email Body (with Agreed Renewal &amp; Financial Summary)
              </label>
              <textarea
                rows={12}
                value={emailModalBody}
                onChange={(e) => setEmailModalBody(e.target.value)}
                className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono leading-relaxed"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <button
                type="button"
                onClick={() =>
                  copyText(
                    'email-modal-copy',
                    `Subject: ${emailModalSubject}\n\n${emailModalBody}`
                  )
                }
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copiedId === 'email-modal-copy' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedId === 'email-modal-copy' ? 'Copied Email' : 'Copy Full Email'}</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEmailModalInv(null)}
                  className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer"
                >
                  Close
                </button>
                <a
                  href={`mailto:${encodeURIComponent(emailModalTo.trim())}?subject=${encodeURIComponent(
                    emailModalSubject
                  )}&body=${encodeURIComponent(emailModalBody)}`}
                  onClick={() => {
                    if (emailModalInv.id && emailModalInv.status === 'draft') {
                      db.invoices.update(emailModalInv.id, {
                        status: 'sent',
                        updatedAt: Date.now(),
                      });
                    }
                    setEmailModalInv(null);
                  }}
                  className="min-h-[40px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Open in Email App</span>
                </a>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* RECEIPT BRANDING & WATERMARK LOGO MODAL */}
      {showBrandModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-start justify-center p-3 sm:p-5 overflow-y-auto">
          <form
            onSubmit={handleSaveBrandSettings}
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4 my-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Receipt Logo &amp; Payment Branding
              </h2>
              <button
                type="button"
                onClick={() => setShowBrandModal(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400">
              Appears in the top header and diagonally behind every invoice receipt as a subtle brand watermark.
            </p>

            <div className="flex items-center gap-4">
              <div className="w-20 h-20 rounded-xl border border-slate-200 dark:border-slate-700 bg-white flex items-center justify-center overflow-hidden p-1.5 shrink-0">
                <img
                  src={brandLogoDraft || PRIMEWEB_LOGO_DATA_URL}
                  alt="Receipt logo"
                  className="w-full h-full object-contain"
                />
              </div>
              <div className="space-y-2">
                <div className="flex flex-wrap gap-2">
                  <label className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                    <ImagePlus className="w-3.5 h-3.5 text-blue-600" />
                    <span>Upload Custom Logo</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      onChange={handleBrandLogoUpload}
                      className="hidden"
                    />
                  </label>
                  {brandLogoDraft && (
                    <button
                      type="button"
                      onClick={() => setBrandLogoDraft('')}
                      className="min-h-[36px] px-3 rounded-xl text-xs font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
                    >
                      Use Default PrimeWeb Mark
                    </button>
                  )}
                </div>
                <div className="text-[11px] text-slate-500">
                  {brandLogoDraft ? 'Custom logo active.' : 'Default PrimeWeb Designs mark active.'}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Studio Billing Email
                </label>
                <input
                  type="email"
                  value={brandEmailDraft}
                  onChange={(e) => setBrandEmailDraft(e.target.value)}
                  placeholder="billing@primeweb.com"
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Studio Location / Address
                </label>
                <input
                  type="text"
                  value={brandAddressDraft}
                  onChange={(e) => setBrandAddressDraft(e.target.value)}
                  placeholder="London · Remote Agency"
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Default Bank / Direct Payment Instructions
              </label>
              <textarea
                rows={3}
                value={brandPayInstDraft}
                onChange={(e) => setBrandPayInstDraft(e.target.value)}
                placeholder="e.g. Bank Name · Account Name · Account / IBAN / Wise tag..."
                className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowBrandModal(false)}
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
              >
                Save Receipt Brand
              </button>
            </div>
          </form>
        </div>
      )}

      {/* INVOICE MODAL */}
      {showInvoiceModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-start justify-center p-3 sm:p-5 overflow-y-auto">
          <form
            onSubmit={handleSaveInvoice}
            className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4 my-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                {editingInvoiceId ? 'Edit Invoice & Receipt' : 'Create Client Invoice'}
              </h2>
              <button
                type="button"
                onClick={() => setShowInvoiceModal(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Link CRM Lead (optional)
                </label>
                <select
                  value={invLeadId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setInvLeadId(id);
                    const matched = leads.find((l) => String(l.id) === id);
                    if (matched) {
                      setInvClientName(matched.name);
                      if (matched.email) setInvClientEmail(matched.email);
                      if (matched.website) setInvDomainName(matched.website);
                    }
                  }}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                >
                  <option value="">Custom Client</option>
                  {leads.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Invoice #
                </label>
                <input
                  type="text"
                  value={invNumber}
                  onChange={(e) => setInvNumber(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Status
                </label>
                <select
                  value={invStatus}
                  onChange={(e) => setInvStatus(e.target.value as InvoiceStatus)}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                >
                  <option value="draft">Draft</option>
                  <option value="sent">Sent</option>
                  <option value="deposit_paid">Deposit Paid</option>
                  <option value="paid">Paid</option>
                  <option value="overdue">Overdue</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Client Name *
                </label>
                <input
                  type="text"
                  required
                  value={invClientName}
                  onChange={(e) => setInvClientName(e.target.value)}
                  placeholder="Acme Dental Clinic"
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Client Email
                </label>
                <input
                  type="email"
                  value={invClientEmail}
                  onChange={(e) => setInvClientEmail(e.target.value)}
                  placeholder="owner@business.com"
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
              </div>
            </div>

            {/* Billing Cycle & Agreed Renewal Coverage */}
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Billing Cycle
                  </label>
                  <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                    {(
                      [
                        { id: 'one_time' as BillingCycle, label: 'Once' },
                        { id: 'monthly' as BillingCycle, label: 'Monthly' },
                        { id: 'yearly' as BillingCycle, label: 'Yearly' },
                      ]
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setInvBillingCycle(opt.id)}
                        className={`min-h-[28px] rounded text-[11px] font-semibold cursor-pointer ${
                          invBillingCycle === opt.id
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Website / Domain (optional)
                  </label>
                  <input
                    type="text"
                    value={invDomainName}
                    onChange={(e) => setInvDomainName(e.target.value)}
                    placeholder="clientdomain.com"
                    className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Next Renewal Date (optional)
                  </label>
                  <input
                    type="date"
                    value={invRenewalDate}
                    onChange={(e) => setInvRenewalDate(e.target.value)}
                    className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                  />
                </div>
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
                  <label className="text-[11px] font-semibold text-slate-500">
                    What We Agreed Renewal / Coverage For
                  </label>
                  <div className="flex flex-wrap gap-1">
                    {AGREED_RENEWAL_PRESETS.slice(0, 3).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setInvAgreedRenewalFor(preset)}
                        className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[10px] text-slate-600 dark:text-slate-300 hover:border-blue-400 cursor-pointer"
                      >
                        {preset.split('+')[0].trim()}
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  type="text"
                  value={invAgreedRenewalFor}
                  onChange={(e) => setInvAgreedRenewalFor(e.target.value)}
                  placeholder="e.g. Hosting + SSL + Domain Renewal + 2 Monthly Updates"
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
            </div>

            {/* Line Items */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-500">
                  Deliverables &amp; Line Items
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setInvItems((prev) => [...prev, { item: '', scope: '', amount: 0 }])
                  }
                  className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  + Add Line Item
                </button>
              </div>
              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                {invItems.map((li, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      value={li.item}
                      onChange={(e) =>
                        setInvItems((p) =>
                          p.map((row, i) => (i === idx ? { ...row, item: e.target.value } : row))
                        )
                      }
                      placeholder="Deliverable name"
                      className="col-span-5 min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                    />
                    <input
                      type="text"
                      value={li.scope || ''}
                      onChange={(e) =>
                        setInvItems((p) =>
                          p.map((row, i) => (i === idx ? { ...row, scope: e.target.value } : row))
                        )
                      }
                      placeholder="Scope note"
                      className="col-span-4 min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                    />
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={li.amount}
                      onChange={(e) =>
                        setInvItems((p) =>
                          p.map((row, i) =>
                            i === idx ? { ...row, amount: Number(e.target.value) || 0 } : row
                          )
                        )
                      }
                      className="col-span-2 min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono text-right"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setInvItems((p) => (p.length > 1 ? p.filter((_, i) => i !== idx) : p))
                      }
                      aria-label="Remove item"
                      className="col-span-1 text-slate-400 hover:text-rose-600 flex justify-center cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
              <div className="text-right text-xs font-semibold text-slate-700 dark:text-slate-200 font-mono tabular-nums">
                Total: {formatCurrencyAmount(draftTotal, invCurrency)}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Currency
                </label>
                <select
                  value={invCurrency}
                  onChange={(e) => setInvCurrency(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                >
                  {BILLING_CURRENCIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Deposit Request
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={invDeposit}
                  onChange={(e) => setInvDeposit(e.target.value)}
                  placeholder="e.g. 600"
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Amount Paid So Far
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={invAmountPaid}
                  onChange={(e) => setInvAmountPaid(e.target.value)}
                  placeholder="0"
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Due Date
                </label>
                <input
                  type="date"
                  value={invDueDate}
                  onChange={(e) => setInvDueDate(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Payment Link URL (Stripe / Paystack / Wise)
                </label>
                <input
                  type="url"
                  value={invPaymentLink}
                  onChange={(e) => setInvPaymentLink(e.target.value)}
                  placeholder="https://buy.stripe.com/..."
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Payment Terms
                </label>
                <input
                  type="text"
                  value={invTerms}
                  onChange={(e) => setInvTerms(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-slate-100 dark:border-slate-800">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Attributed Marketer Username (optional)
                </label>
                <input
                  type="text"
                  value={invMarketer}
                  onChange={(e) => setInvMarketer(e.target.value)}
                  placeholder="e.g. marketer"
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Marketer Commission (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  value={invCommissionPct}
                  onChange={(e) => setInvCommissionPct(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Invoice Notes (optional)
              </label>
              <textarea
                rows={2}
                value={invNotes}
                onChange={(e) => setInvNotes(e.target.value)}
                placeholder="Includes 14 days of launch support..."
                className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowInvoiceModal(false)}
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
              >
                {editingInvoiceId ? 'Save Changes' : 'Save Invoice'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* RETAINER / RENEWAL PLAN MODAL */}
      {showRetainerModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-start justify-center p-3 sm:p-5 overflow-y-auto">
          <form
            onSubmit={handleSaveRetainer}
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4 my-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                {editingRetainerId ? 'Edit Renewal Plan' : 'Add Monthly / Yearly Renewal Plan'}
              </h2>
              <button
                type="button"
                onClick={() => setShowRetainerModal(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Link CRM Lead (optional)
                </label>
                <select
                  value={retLeadId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setRetLeadId(id);
                    const matched = leads.find((l) => String(l.id) === id);
                    if (matched) {
                      setRetClientName(matched.name);
                      if (matched.email) setRetClientEmail(matched.email);
                      if (matched.website) setRetDomain(matched.website);
                    }
                  }}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                >
                  <option value="">Custom Client</option>
                  {leads.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Plan Status
                </label>
                <select
                  value={retStatus}
                  onChange={(e) => setRetStatus(e.target.value as RetainerStatus)}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                >
                  <option value="active">Active</option>
                  <option value="paused">Paused</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Client Name *
                </label>
                <input
                  type="text"
                  required
                  value={retClientName}
                  onChange={(e) => setRetClientName(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Client Email
                </label>
                <input
                  type="email"
                  value={retClientEmail}
                  onChange={(e) => setRetClientEmail(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Billing Cycle *
                </label>
                <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
                  {(['monthly', 'yearly'] as const).map((cycle) => (
                    <button
                      key={cycle}
                      type="button"
                      onClick={() => {
                        setRetBillingCycle(cycle);
                        if (!editingRetainerId) {
                          setRetPlanName(
                            cycle === 'yearly'
                              ? 'Annual Domain, Hosting & Care'
                              : 'Care, Hosting & Monthly Updates'
                          );
                          setRetAgreedRenewalFor(
                            cycle === 'yearly'
                              ? 'Domain Renewal + Annual Care & Backups'
                              : 'Hosting + SSL + Monthly Content Updates'
                          );
                        }
                      }}
                      className={`min-h-[32px] rounded-lg text-xs font-semibold capitalize cursor-pointer ${
                        retBillingCycle === cycle
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {cycle}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Plan Name *
                </label>
                <input
                  type="text"
                  required
                  value={retPlanName}
                  onChange={(e) => setRetPlanName(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                What We Agreed Renewal For *
              </label>
              <input
                type="text"
                value={retAgreedRenewalFor}
                onChange={(e) => setRetAgreedRenewalFor(e.target.value)}
                placeholder="e.g. Hosting + SSL + Domain Renewal + Backups"
                className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Currency
                </label>
                <select
                  value={retCurrency}
                  onChange={(e) => setRetCurrency(e.target.value)}
                  className="w-full min-h-[38px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                >
                  {BILLING_CURRENCIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  {retBillingCycle === 'yearly' ? 'Yearly Amount' : 'Monthly Amount'}
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  required
                  value={retAmount}
                  onChange={(e) => setRetAmount(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Billing Day (1-28)
                </label>
                <input
                  type="number"
                  min={1}
                  max={28}
                  value={retBillingDay}
                  onChange={(e) => setRetBillingDay(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Website / Domain
                </label>
                <input
                  type="text"
                  value={retDomain}
                  onChange={(e) => setRetDomain(e.target.value)}
                  placeholder="https://clientdomain.com"
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Recurring Payment Link
                </label>
                <input
                  type="url"
                  value={retPayLink}
                  onChange={(e) => setRetPayLink(e.target.value)}
                  placeholder="https://buy.stripe.com/..."
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Marketer (optional)
                </label>
                <input
                  type="text"
                  value={retMarketer}
                  onChange={(e) => setRetMarketer(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Commission (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  value={retCommPct}
                  onChange={(e) => setRetCommPct(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowRetainerModal(false)}
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
              >
                Save Renewal Plan
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
