import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  DatabaseBackup,
  ExternalLink,
  FolderKanban,
  Globe,
  Loader2,
  Mail,
  MessageCircle,
  Pencil,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  Send,
  Server,
  ShieldCheck,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import {
  AGREED_RENEWAL_PRESETS,
  BILLING_CURRENCIES,
  DRAFT_INVOICE_STORAGE_KEY,
  formatCurrencyAmount,
  getBillingCycleLabel,
} from '../lib/billing';
import { db, DEFAULT_SETTINGS, getUserSettings, useDexieQuery } from '../lib/db';
import { buildWhatsAppHref, formatShortDate } from '../lib/format';
import { apiFetch, useAuth } from '../lib/session';
import type {
  BillingCycle,
  Lead,
  MonitoredSite,
  MonitorStatus,
  SequenceStep,
  SiteLifecycleStatus,
  UserSettings,
} from '../lib/types';

type SiteCareTab = 'monitor' | 'queue' | 'email';
type SiteFilter = 'all' | 'live' | 'staging' | 'renewing' | 'alerts';

const MONITOR_STATUS_LABEL: Record<MonitorStatus, string> = {
  up: 'Online',
  degraded: 'Degraded',
  down: 'Offline',
  unchecked: 'Not Checked',
};

const MONITOR_STATUS_COLOR: Record<MonitorStatus, string> = {
  up: 'text-emerald-600 dark:text-emerald-400',
  degraded: 'text-amber-600 dark:text-amber-400',
  down: 'text-rose-600 dark:text-rose-400',
  unchecked: 'text-slate-500 dark:text-slate-400',
};

const LIFECYCLE_LABEL: Record<SiteLifecycleStatus, string> = {
  live: 'Live',
  staging: 'Staging / Build',
  maintenance: 'Maintenance',
  paused: 'Paused',
};

const LIFECYCLE_COLOR: Record<SiteLifecycleStatus, string> = {
  live: 'text-emerald-600 dark:text-emerald-400',
  staging: 'text-blue-600 dark:text-blue-400',
  maintenance: 'text-amber-600 dark:text-amber-400',
  paused: 'text-slate-500 dark:text-slate-400',
};

const REGISTRAR_OPTIONS = [
  'Cloudflare',
  'Namecheap',
  'GoDaddy',
  'Porkbun',
  'Google Domains / Squarespace',
  'Hostinger',
  'Client Managed',
];

const HOSTING_OPTIONS = [
  'Cloudflare Pages',
  'Vercel',
  'Netlify',
  'Shared cPanel',
  'Hostinger',
  'VPS / Custom',
  'Local Preview',
];

const STACK_OPTIONS = [
  'HTML5 + Tailwind',
  'React + Vite',
  'Next.js',
  'WordPress',
  'Shopify / Storefront',
  'Static Landing Page',
];

function extractHostname(url: string): string {
  try {
    if (!url) return '';
    const norm = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    return new URL(norm).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export function SiteCarePage({ onNavigate }: { onNavigate?: (path: string) => void }) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';

  const { data: sites = [] } = useDexieQuery(
    () => db.monitoredSites.orderBy('createdAt').reverse().toArray(),
    []
  );
  const { data: leads = [] } = useDexieQuery(
    () => db.leads.orderBy('createdAt').reverse().toArray(),
    []
  );
  const { data: projects = [] } = useDexieQuery(
    () => db.builderProjects.orderBy('updatedAt').reverse().toArray(),
    []
  );
  const { data: demos = [] } = useDexieQuery(
    () => db.demos.orderBy('createdAt').reverse().toArray(),
    []
  );
  const { data: sequences = [] } = useDexieQuery(
    () => db.sequences.where('status').equals('pending').toArray(),
    []
  );

  const [settings, setSettings] = useState<UserSettings>(DEFAULT_SETTINGS);
  const [activeTab, setActiveTab] = useState<SiteCareTab>('monitor');
  const [siteFilter, setSiteFilter] = useState<SiteFilter>('all');
  const [siteSearch, setSiteSearch] = useState('');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [copiedSiteReportId, setCopiedSiteReportId] = useState<number | null>(null);
  const [expandedNotesId, setExpandedNotesId] = useState<number | null>(null);

  // Add / Edit Site Dossier modal
  const [showSiteModal, setShowSiteModal] = useState(false);
  const [editingSiteId, setEditingSiteId] = useState<number | null>(null);
  const [siteClientName, setSiteClientName] = useState('');
  const [siteUrl, setSiteUrl] = useState('');
  const [siteLifecycle, setSiteLifecycle] = useState<SiteLifecycleStatus>('live');
  const [siteLeadId, setSiteLeadId] = useState('');
  const [siteProjectId, setSiteProjectId] = useState('');
  const [siteDemoId, setSiteDemoId] = useState('');
  const [siteCarePlan, setSiteCarePlan] = useState('Standard Care Plan');
  const [siteBillingCycle, setSiteBillingCycle] = useState<BillingCycle>('monthly');
  const [siteAgreedRenewalFor, setSiteAgreedRenewalFor] = useState(AGREED_RENEWAL_PRESETS[0]);
  const [siteRenewalAmount, setSiteRenewalAmount] = useState('');
  const [siteCurrency, setSiteCurrency] = useState('USD');
  const [siteDomainExpiry, setSiteDomainExpiry] = useState('');
  const [siteRegistrar, setSiteRegistrar] = useState('Cloudflare');
  const [siteHostingProvider, setSiteHostingProvider] = useState('Cloudflare Pages');
  const [siteTechStack, setSiteTechStack] = useState('HTML5 + Tailwind');
  const [siteSslAutoRenew, setSiteSslAutoRenew] = useState(true);
  const [siteAdminUrl, setSiteAdminUrl] = useState('');
  const [siteDnsNotes, setSiteDnsNotes] = useState('');
  const [siteAgreedNotes, setSiteAgreedNotes] = useState('');

  // Monitoring progress
  const [checkingSiteId, setCheckingSiteId] = useState<number | null>(null);
  const [checkingAll, setCheckingAll] = useState(false);
  const [importingProjects, setImportingProjects] = useState(false);

  // Queue inline edits & dispatch
  const [editedSeqContent, setEditedSeqContent] = useState<Record<number, string>>({});

  // Email Composer
  const [composerLeadId, setComposerLeadId] = useState('');
  const [emailTo, setEmailTo] = useState('');
  const [emailSubject, setEmailSubject] = useState('');
  const [emailBody, setEmailBody] = useState('');

  const resetSiteForm = () => {
    setEditingSiteId(null);
    setSiteClientName('');
    setSiteUrl('');
    setSiteLifecycle('live');
    setSiteLeadId('');
    setSiteProjectId('');
    setSiteDemoId('');
    setSiteCarePlan('Standard Care Plan');
    setSiteBillingCycle('monthly');
    setSiteAgreedRenewalFor(AGREED_RENEWAL_PRESETS[0]);
    setSiteRenewalAmount('');
    setSiteCurrency('USD');
    setSiteDomainExpiry('');
    setSiteRegistrar('Cloudflare');
    setSiteHostingProvider('Cloudflare Pages');
    setSiteTechStack('HTML5 + Tailwind');
    setSiteSslAutoRenew(true);
    setSiteAdminUrl('');
    setSiteDnsNotes('');
    setSiteAgreedNotes('');
  };

  const openNewSiteModal = () => {
    resetSiteForm();
    setActiveTab('monitor');
    setShowSiteModal(true);
  };

  const openEditSiteModal = (site: MonitoredSite) => {
    setEditingSiteId(site.id ?? null);
    setSiteClientName(site.clientName);
    setSiteUrl(site.url || '');
    setSiteLifecycle(site.lifecycleStatus || (site.url ? 'live' : 'staging'));
    setSiteLeadId(site.leadId ? String(site.leadId) : '');
    setSiteProjectId(site.projectId ? String(site.projectId) : '');
    setSiteDemoId('');
    setSiteCarePlan(site.carePlan || 'Standard Care Plan');
    setSiteBillingCycle(site.billingCycle || 'monthly');
    setSiteAgreedRenewalFor(site.agreedRenewalFor || '');
    setSiteRenewalAmount(site.renewalAmount ? String(site.renewalAmount) : '');
    setSiteCurrency(site.currency || 'USD');
    setSiteDomainExpiry(
      site.domainExpiresAt ? new Date(site.domainExpiresAt).toISOString().slice(0, 10) : ''
    );
    setSiteRegistrar(site.registrar || '');
    setSiteHostingProvider(site.hostingProvider || '');
    setSiteTechStack(site.techStack || '');
    setSiteSslAutoRenew(site.sslAutoRenew ?? true);
    setSiteAdminUrl(site.adminUrl || '');
    setSiteDnsNotes(site.dnsNotes || '');
    setSiteAgreedNotes(site.agreedNotes || '');
    setShowSiteModal(true);
  };

  useEffect(() => {
    getUserSettings().then(setSettings).catch(() => {});

    try {
      const params = new URLSearchParams(window.location.search);
      const tab = params.get('tab');
      if (tab === 'queue' || tab === 'email' || tab === 'monitor') {
        setActiveTab(tab);
      }
      const addUrl = params.get('url');
      const addName = params.get('name');
      const addLead = params.get('lead');
      if (addUrl || addName) {
        resetSiteForm();
        if (addUrl) setSiteUrl(addUrl);
        if (addName) setSiteClientName(addName);
        if (addLead) setSiteLeadId(addLead);
        setShowSiteModal(true);
        setActiveTab('monitor');
        window.history.replaceState({}, '', '/site-care');
      }
    } catch {
      // ignore
    }
  }, []);

  const leadMap = useMemo(() => {
    const m = new Map<number, Lead>();
    for (const l of leads) {
      if (l.id !== undefined) m.set(l.id, l);
    }
    return m;
  }, [leads]);

  const showToast = (kind: 'ok' | 'err', text: string) => {
    setNotice({ kind, text });
    setTimeout(() => setNotice(null), 4500);
  };

  const endOfToday = new Date();
  endOfToday.setHours(23, 59, 59, 999);
  const todayCutoff = endOfToday.getTime();

  const sortedSequences = useMemo(
    () => [...sequences].sort((a, b) => a.dueAt - b.dueAt),
    [sequences]
  );

  const dueLeadFollowUps = useMemo(
    () =>
      leads.filter(
        (l) =>
          l.nextFollowUpAt &&
          l.nextFollowUpAt <= todayCutoff &&
          l.status !== 'won' &&
          l.status !== 'lost'
      ),
    [leads, todayCutoff]
  );

  // Detect studio projects that are not tracked in MonitoredSites yet
  const untrackedProjects = useMemo(() => {
    const trackedProjectIds = new Set(
      sites.map((s) => s.projectId).filter((id): id is number => typeof id === 'number')
    );
    const trackedUrls = new Set(
      sites.map((s) => (s.url || '').trim().toLowerCase()).filter(Boolean)
    );
    return projects.filter((p) => {
      if (p.id && trackedProjectIds.has(p.id)) return false;
      if (p.url && trackedUrls.has(p.url.trim().toLowerCase())) return false;
      return true;
    });
  }, [projects, sites]);

  const siteStats = useMemo(() => {
    const liveCount = sites.filter(
      (s) => (s.lifecycleStatus || (s.url ? 'live' : 'staging')) === 'live'
    ).length;
    const stagingCount = sites.filter(
      (s) => (s.lifecycleStatus || (s.url ? 'live' : 'staging')) === 'staging'
    ).length;
    const up = sites.filter((s) => s.status === 'up').length;
    const issues = sites.filter((s) => s.status === 'down' || s.status === 'degraded').length;
    const renewingSoon = sites.filter(
      (s) =>
        s.domainExpiresAt && s.domainExpiresAt - Date.now() <= 30 * 24 * 60 * 60 * 1000
    ).length;

    const avgLatency = (() => {
      const measured = sites.filter(
        (s) => typeof s.lastLatencyMs === 'number' && s.lastLatencyMs > 0
      );
      if (measured.length === 0) return null;
      return Math.round(
        measured.reduce((acc, s) => acc + (s.lastLatencyMs || 0), 0) / measured.length
      );
    })();

    const recurringValueByCurrency: Record<string, number> = {};
    for (const s of sites) {
      if ((s.renewalAmount || 0) > 0 && s.lifecycleStatus !== 'paused') {
        const cur = s.currency || 'USD';
        const monthlyEq =
          s.billingCycle === 'yearly'
            ? (s.renewalAmount || 0) / 12
            : s.billingCycle === 'monthly'
              ? s.renewalAmount || 0
              : 0;
        if (monthlyEq > 0) {
          recurringValueByCurrency[cur] = (recurringValueByCurrency[cur] || 0) + monthlyEq;
        }
      }
    }

    return {
      liveCount,
      stagingCount,
      up,
      issues,
      renewingSoon,
      avgLatency,
      recurringValueByCurrency,
    };
  }, [sites]);

  const filteredSites = useMemo(() => {
    const q = siteSearch.trim().toLowerCase();
    return sites.filter((site) => {
      const lifecycle = site.lifecycleStatus || (site.url ? 'live' : 'staging');
      if (siteFilter === 'live' && lifecycle !== 'live') return false;
      if (siteFilter === 'staging' && lifecycle !== 'staging') return false;
      if (
        siteFilter === 'renewing' &&
        !(
          site.domainExpiresAt &&
          site.domainExpiresAt - Date.now() <= 30 * 24 * 60 * 60 * 1000
        )
      ) {
        return false;
      }
      if (
        siteFilter === 'alerts' &&
        !(site.status === 'down' || site.status === 'degraded')
      ) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        site.clientName,
        site.url,
        site.carePlan,
        site.agreedRenewalFor,
        site.registrar,
        site.hostingProvider,
        site.techStack,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [sites, siteFilter, siteSearch]);

  const runCheckForSite = async (site: MonitoredSite) => {
    if (!site.id || !site.url) return;
    setCheckingSiteId(site.id);
    try {
      const res = await apiFetch('/api/monitor/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: site.url }),
      });
      const data = await res.json();
      if (!res.ok || !data.report) {
        throw new Error(data.error || 'Health check failed.');
      }
      const r = data.report as {
        status: MonitorStatus;
        statusCode: number | null;
        latencyMs: number;
        httpsValid: boolean;
        hasViewportMeta: boolean;
        pageTitle: string;
        checkedAt: number;
        error?: string;
      };
      await db.monitoredSites.update(site.id, {
        status: r.status,
        lastStatusCode: r.statusCode,
        lastLatencyMs: r.latencyMs,
        httpsValid: r.httpsValid,
        hasViewportMeta: r.hasViewportMeta,
        pageTitle: r.pageTitle || site.pageTitle,
        lastError: r.error || '',
        lastCheckedAt: r.checkedAt,
      });
    } catch (err) {
      await db.monitoredSites.update(site.id, {
        status: 'down',
        lastError: err instanceof Error ? err.message : 'Check failed',
        lastCheckedAt: Date.now(),
      });
    } finally {
      setCheckingSiteId(null);
    }
  };

  const handleCheckAllSites = async () => {
    const checkable = sites.filter((s) => Boolean(s.url));
    if (checkable.length === 0) return;
    setCheckingAll(true);
    try {
      for (const site of checkable) {
        await runCheckForSite(site);
      }
      showToast('ok', `Completed live health checks for ${checkable.length} site(s).`);
    } finally {
      setCheckingAll(false);
    }
  };

  const handleImportAllProjects = async () => {
    if (untrackedProjects.length === 0) return;
    setImportingProjects(true);
    try {
      const now = Date.now();
      for (const p of untrackedProjects) {
        await db.monitoredSites.add({
          leadId: p.leadId ?? null,
          projectId: p.id ?? null,
          clientName: p.name,
          url: p.url || '',
          lifecycleStatus: p.status === 'live' && p.url ? 'live' : 'staging',
          carePlan: 'Standard Care Plan',
          billingCycle: 'monthly',
          agreedRenewalFor: AGREED_RENEWAL_PRESETS[0],
          hostingProvider: p.hostProvider === 'here_now' ? 'Here.now' : p.url ? 'Ship.place' : 'Local Studio',
          techStack:
            p.codeStack === 'react_vite'
              ? 'React + Vite'
              : p.codeStack === 'php_multi'
                ? 'PHP Multi-Page'
                : 'HTML5 + Tailwind',
          sslAutoRenew: true,
          status: 'unchecked',
          lastUpdatedAt: p.updatedAt || now,
          createdAt: now,
        });
      }
      showToast('ok', `Imported ${untrackedProjects.length} built website(s) into Site Management.`);
    } finally {
      setImportingProjects(false);
    }
  };

  const handleSaveSite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!siteClientName.trim()) {
      showToast('err', 'Client or site name is required.');
      return;
    }
    const rawUrl = siteUrl.trim();
    const normalizedUrl = rawUrl
      ? /^https?:\/\//i.test(rawUrl)
        ? rawUrl
        : `https://${rawUrl}`
      : '';

    const parsedRenewalAmt = Number(siteRenewalAmount);
    const payload: Partial<MonitoredSite> = {
      leadId: siteLeadId ? Number(siteLeadId) : null,
      projectId: siteProjectId ? Number(siteProjectId) : null,
      clientName: siteClientName.trim(),
      url: normalizedUrl,
      lifecycleStatus: siteLifecycle,
      domainExpiresAt: siteDomainExpiry
        ? new Date(`${siteDomainExpiry}T12:00:00`).getTime()
        : null,
      carePlan: siteCarePlan.trim() || 'Standard Care Plan',
      billingCycle: siteBillingCycle,
      agreedRenewalFor: siteAgreedRenewalFor.trim() || undefined,
      renewalAmount:
        Number.isFinite(parsedRenewalAmt) && parsedRenewalAmt > 0
          ? parsedRenewalAmt
          : undefined,
      currency: siteCurrency || 'USD',
      registrar: siteRegistrar.trim() || undefined,
      hostingProvider: siteHostingProvider.trim() || undefined,
      techStack: siteTechStack.trim() || undefined,
      sslAutoRenew: siteSslAutoRenew,
      adminUrl: siteAdminUrl.trim() || undefined,
      dnsNotes: siteDnsNotes.trim() || undefined,
      agreedNotes: siteAgreedNotes.trim() || undefined,
    };

    if (editingSiteId) {
      await db.monitoredSites.update(editingSiteId, {
        ...payload,
        lastUpdatedAt: Date.now(),
      });
      setShowSiteModal(false);
      resetSiteForm();
      showToast('ok', `Updated site dossier for ${payload.clientName}.`);
      return;
    }

    const newId = await db.monitoredSites.add({
      ...(payload as Omit<MonitoredSite, 'id'>),
      leadId: payload.leadId ?? null,
      projectId: payload.projectId ?? null,
      clientName: payload.clientName!,
      url: normalizedUrl,
      status: 'unchecked',
      lastUpdatedAt: Date.now(),
      createdAt: Date.now(),
    });
    setShowSiteModal(false);
    resetSiteForm();

    if (normalizedUrl) {
      const created = await db.monitoredSites.get(newId);
      if (created) {
        await runCheckForSite(created);
      }
      showToast('ok', `Added ${payload.clientName} & ran live health check.`);
    } else {
      showToast('ok', `Added ${payload.clientName} as staging site.`);
    }
  };

  const handleLogUpdateAndBackup = async (site: MonitoredSite) => {
    if (!site.id) return;
    const now = Date.now();
    await db.monitoredSites.update(site.id, {
      lastUpdatedAt: now,
      lastBackupAt: now,
    });
    showToast('ok', `Logged site update & backup for ${site.clientName}.`);
  };

  const handleCopyCareReport = async (site: MonitoredSite) => {
    const renewalStr = site.domainExpiresAt ? formatShortDate(site.domainExpiresAt) : 'Not set';
    const cycle = getBillingCycleLabel(site.billingCycle);
    const amountLine = site.renewalAmount
      ? `${formatCurrencyAmount(site.renewalAmount, site.currency || 'USD')} (${cycle})`
      : cycle;
    const report = [
      `Site Care & Status Report — ${site.clientName}`,
      `Website: ${site.url || 'Staging (Pre-launch)'}`,
      `Lifecycle: ${LIFECYCLE_LABEL[site.lifecycleStatus || 'live']} | Uptime: ${MONITOR_STATUS_LABEL[site.status]}`,
      `Plan & Cycle: ${site.carePlan || 'Care Plan'} · ${amountLine}`,
      site.agreedRenewalFor ? `Covered Scope: ${site.agreedRenewalFor}` : '',
      `Domain Renewal: ${renewalStr}${site.registrar ? ` (Registrar: ${site.registrar})` : ''}`,
      site.hostingProvider ? `Hosting: ${site.hostingProvider}` : '',
      `SSL Auto-Renew: ${site.sslAutoRenew !== false ? 'Active' : 'Manual'} | Mobile Viewport: ${site.hasViewportMeta ? 'Verified' : 'Pending'}`,
      site.lastBackupAt ? `Last Verified Backup: ${formatShortDate(site.lastBackupAt)}` : '',
      site.lastCheckedAt
        ? `Last Health Check: ${formatShortDate(site.lastCheckedAt)} (HTTP ${site.lastStatusCode ?? '—'}, ${site.lastLatencyMs ?? '—'}ms)`
        : '',
    ]
      .filter(Boolean)
      .join('\n');
    await navigator.clipboard.writeText(report);
    if (site.id) {
      setCopiedSiteReportId(site.id);
      setTimeout(() => setCopiedSiteReportId(null), 1800);
    }
    showToast('ok', `Copied care report for ${site.clientName}.`);
  };

  const handleCreateRenewalInvoice = (site: MonitoredSite) => {
    if (!onNavigate) return;
    const matchedLead = site.leadId ? leadMap.get(site.leadId) : undefined;
    const cycle: BillingCycle = site.billingCycle || 'monthly';
    const cycleShort = cycle === 'yearly' ? 'Annual' : cycle === 'monthly' ? 'Monthly' : 'Project';
    const draft = {
      leadId: site.leadId ?? null,
      clientName: site.clientName,
      clientEmail: matchedLead?.email || '',
      currency: site.currency || 'USD',
      billingCycle: cycle,
      agreedRenewalFor:
        site.agreedRenewalFor || site.carePlan || AGREED_RENEWAL_PRESETS[0],
      domainName: extractHostname(site.url),
      renewalDate: site.domainExpiresAt || null,
      paymentTerms: 'Due within 7 days upon receipt',
      notes: site.agreedNotes || `Renewal for ${site.clientName} (${site.carePlan || 'Care Plan'}).`,
      lineItems: [
        {
          item: `${site.carePlan || 'Website Care & Domain Plan'} (${cycleShort})`,
          scope: site.agreedRenewalFor || 'Hosting, SSL, domain care & updates',
          amount: site.renewalAmount && site.renewalAmount > 0 ? site.renewalAmount : 99,
        },
      ],
    };
    sessionStorage.setItem(DRAFT_INVOICE_STORAGE_KEY, JSON.stringify(draft));
    onNavigate('/billing?draft=1');
  };

  const markSequenceCompleted = async (seq: SequenceStep, lead: Lead, bodyUsed: string) => {
    if (!seq.id || !lead.id) return;
    const now = Date.now();
    await db.sequences.update(seq.id, { status: 'sent', sentAt: now });
    await db.outreach.add({
      leadId: lead.id,
      type: seq.type,
      content: bodyUsed,
      createdAt: now,
    });
    await db.leads.update(lead.id, {
      lastContactAt: now,
      status: lead.status === 'new' ? 'contacted' : lead.status,
    });
  };

  const handleLogComposerEmailSent = async () => {
    if (!composerLeadId || !emailBody.trim()) return;
    const lid = Number(composerLeadId);
    await db.outreach.add({
      leadId: lid,
      type: 'email',
      content: `Subject: ${emailSubject.trim()}\n\n${emailBody}`,
      createdAt: Date.now(),
    });
    const lead = leadMap.get(lid);
    if (lead) {
      await db.leads.update(lid, {
        lastContactAt: Date.now(),
        status: lead.status === 'new' ? 'contacted' : lead.status,
      });
    }
    showToast('ok', `Logged email outreach to ${lead?.name || emailTo}.`);
  };

  const recurringEntries = Object.entries(siteStats.recurringValueByCurrency);

  return (
    <div className="space-y-6">
      {/* Header */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Site Management &amp; Care
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Track every built client site, domain renewal dates, registrar &amp; hosting info, agreed monthly or yearly renewal scope, live uptime checks, and follow-up sequences.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {untrackedProjects.length > 0 && activeTab === 'monitor' && (
            <button
              type="button"
              disabled={importingProjects}
              onClick={handleImportAllProjects}
              className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <FolderKanban className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>Import {untrackedProjects.length} Studio Site{untrackedProjects.length > 1 ? 's' : ''}</span>
            </button>
          )}
          {sites.some((s) => Boolean(s.url)) && activeTab === 'monitor' && (
            <button
              type="button"
              disabled={checkingAll}
              onClick={handleCheckAllSites}
              className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              {checkingAll ? (
                <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
              ) : (
                <RefreshCw className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              )}
              <span>{checkingAll ? 'Checking All...' : 'Check All Live Sites'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={openNewSiteModal}
            className="min-h-[42px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Add Client Site</span>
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
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Managed Sites</div>
          <div className="mt-1.5 font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {siteStats.liveCount} <span className="text-sm font-medium text-slate-400">/ {sites.length} live</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
            {siteStats.stagingCount} staging · {siteStats.up} online
            {siteStats.avgLatency ? ` · ${siteStats.avgLatency}ms avg` : ''}
          </div>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Recurring Care Run-Rate</div>
          <div className="mt-1.5 font-display text-xl sm:text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
            {recurringEntries.length > 0
              ? recurringEntries.map(([c, amt]) => formatCurrencyAmount(Math.round(amt), c)).join(' + ')
              : '$0'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Normalized monthly care &amp; renewals</div>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Domain Renewals</div>
          <div
            className={`mt-1.5 font-display text-2xl font-bold tabular-nums ${
              siteStats.renewingSoon > 0
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-slate-900 dark:text-white'
            }`}
          >
            {siteStats.renewingSoon}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Expiring within 30 days</div>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Alerts &amp; Follow-Ups</div>
          <div
            className={`mt-1.5 font-display text-2xl font-bold tabular-nums ${
              siteStats.issues > 0
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-amber-600 dark:text-amber-400'
            }`}
          >
            {siteStats.issues + sortedSequences.length + dueLeadFollowUps.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
            {siteStats.issues} uptime alerts · {sortedSequences.length + dueLeadFollowUps.length} due
          </div>
        </div>
      </section>

      {/* Tabs */}
      <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/80 w-fit overflow-x-auto max-w-full">
        {(
          [
            { id: 'monitor' as SiteCareTab, label: `Created Sites & Care (${sites.length})`, icon: Activity },
            {
              id: 'queue' as SiteCareTab,
              label: `Follow-Up Queue (${sortedSequences.length + dueLeadFollowUps.length})`,
              icon: CalendarClock,
            },
            { id: 'email' as SiteCareTab, label: 'Email Composer', icon: Mail },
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

      {/* TAB 1: CREATED SITES & UPTIME MANAGER */}
      {activeTab === 'monitor' && (
        <section className="space-y-4">
          {sites.length > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={siteSearch}
                  onChange={(e) => setSiteSearch(e.target.value)}
                  placeholder="Search client, URL, registrar, or agreed scope..."
                  className="w-full min-h-[38px] pl-9 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-200/60 dark:bg-slate-800/80">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'live', label: 'Live' },
                    { id: 'staging', label: 'Staging' },
                    { id: 'renewing', label: 'Renewing <=30d' },
                    { id: 'alerts', label: 'Alerts' },
                  ] as Array<{ id: SiteFilter; label: string }>
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setSiteFilter(f.id)}
                    className={`px-2.5 min-h-[30px] rounded-lg text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                      siteFilter === f.id
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            {sites.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <Globe className="w-8 h-8 text-slate-400 mx-auto" />
                <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                  No created or managed sites tracked yet
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  Keep every built website organized in one place: domain renewal dates, registrar &amp; hosting info, agreed monthly/yearly renewal scope, backup logs, and live uptime checks.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  {untrackedProjects.length > 0 && (
                    <button
                      type="button"
                      onClick={handleImportAllProjects}
                      className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <FolderKanban className="w-3.5 h-3.5 text-blue-600" />
                      <span>Import {untrackedProjects.length} Studio Site{untrackedProjects.length > 1 ? 's' : ''}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={openNewSiteModal}
                    className="min-h-[40px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add First Client Site</span>
                  </button>
                </div>
              </div>
            ) : filteredSites.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No managed sites match your current filter.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredSites.map((site) => {
                  const lifecycle: SiteLifecycleStatus =
                    site.lifecycleStatus || (site.url ? 'live' : 'staging');
                  const domainWarningDays = site.domainExpiresAt
                    ? Math.ceil((site.domainExpiresAt - Date.now()) / (1000 * 60 * 60 * 24))
                    : null;
                  const cycleLabel = getBillingCycleLabel(site.billingCycle || 'monthly');
                  const hasNotes = Boolean(site.dnsNotes || site.agreedNotes);
                  const notesOpen = expandedNotesId === site.id;

                  return (
                    <article key={site.id} className="p-5 space-y-3">
                      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                        <div className="space-y-2 min-w-0 flex-1">
                          {/* Title & Clean Metadata Line */}
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                            <span className="text-base font-bold text-slate-900 dark:text-white">
                              {site.clientName}
                            </span>
                            <span className={`text-xs font-semibold ${LIFECYCLE_COLOR[lifecycle]}`}>
                              {LIFECYCLE_LABEL[lifecycle]}
                            </span>
                            {site.url && (
                              <>
                                <span className="text-slate-300 dark:text-slate-700">·</span>
                                <span
                                  className={`text-xs font-semibold inline-flex items-center gap-1 ${MONITOR_STATUS_COLOR[site.status]}`}
                                >
                                  {site.status === 'up' ? (
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                  ) : site.status === 'unchecked' ? (
                                    <Clock className="w-3.5 h-3.5" />
                                  ) : (
                                    <AlertTriangle className="w-3.5 h-3.5" />
                                  )}
                                  <span>{MONITOR_STATUS_LABEL[site.status]}</span>
                                </span>
                              </>
                            )}
                            {site.carePlan && (
                              <>
                                <span className="text-slate-300 dark:text-slate-700">·</span>
                                <span className="text-xs text-slate-600 dark:text-slate-400">
                                  {site.carePlan}
                                </span>
                              </>
                            )}
                          </div>

                          {/* URL & Admin Portal */}
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                            {site.url ? (
                              <a
                                href={site.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="font-mono text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1 truncate max-w-md"
                              >
                                <span>{site.url}</span>
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              </a>
                            ) : (
                              <span className="font-mono text-slate-400">
                                Staging site (no public domain attached yet)
                              </span>
                            )}
                            {site.pageTitle && (
                              <span className="text-slate-500 dark:text-slate-400 truncate max-w-xs">
                                · &ldquo;{site.pageTitle}&rdquo;
                              </span>
                            )}
                            {site.adminUrl && (
                              <a
                                href={site.adminUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-slate-600 dark:text-slate-300 hover:text-blue-600 inline-flex items-center gap-1 font-medium"
                              >
                                <span>Admin / Hosting</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </div>

                          {/* Billing & Renewal Agreement Summary */}
                          {(site.renewalAmount || site.agreedRenewalFor || site.billingCycle) && (
                            <div className="text-xs text-slate-700 dark:text-slate-300 flex flex-wrap items-center gap-x-2 gap-y-1">
                              {site.renewalAmount ? (
                                <strong className="font-mono tabular-nums text-slate-900 dark:text-white">
                                  {formatCurrencyAmount(site.renewalAmount, site.currency || 'USD')}
                                </strong>
                              ) : null}
                              <span className="font-semibold text-blue-700 dark:text-blue-400">
                                {cycleLabel}
                              </span>
                              {site.agreedRenewalFor && (
                                <span className="text-slate-600 dark:text-slate-400">
                                  · Agreed for: <strong className="font-medium text-slate-800 dark:text-slate-200">{site.agreedRenewalFor}</strong>
                                </span>
                              )}
                            </div>
                          )}

                          {/* Infrastructure & Health Metrics Row */}
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                            {domainWarningDays !== null && (
                              <span
                                className={
                                  domainWarningDays <= 30
                                    ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                    : ''
                                }
                              >
                                Domain renewal:{' '}
                                {domainWarningDays <= 0
                                  ? `Expired (${formatShortDate(site.domainExpiresAt!)})`
                                  : `${domainWarningDays}d left (${formatShortDate(site.domainExpiresAt!)})`}
                              </span>
                            )}
                            {site.registrar && (
                              <span className="inline-flex items-center gap-1">
                                <Globe className="w-3.5 h-3.5 text-slate-400" />
                                <span>Registrar: {site.registrar}</span>
                              </span>
                            )}
                            {site.hostingProvider && (
                              <span className="inline-flex items-center gap-1">
                                <Server className="w-3.5 h-3.5 text-slate-400" />
                                <span>Host: {site.hostingProvider}</span>
                              </span>
                            )}
                            {site.techStack && <span>Stack: {site.techStack}</span>}
                            {site.url && (
                              <>
                                <span>
                                  HTTP:{' '}
                                  <strong className="font-mono text-slate-800 dark:text-slate-200">
                                    {site.lastStatusCode ?? '—'}
                                  </strong>
                                </span>
                                <span>
                                  Latency:{' '}
                                  <strong className="font-mono text-slate-800 dark:text-slate-200">
                                    {site.lastLatencyMs ? `${site.lastLatencyMs}ms` : '—'}
                                  </strong>
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <ShieldCheck
                                    className={`w-3.5 h-3.5 ${
                                      site.httpsValid ? 'text-emerald-600' : 'text-slate-400'
                                    }`}
                                  />
                                  <span>
                                    {site.httpsValid ? 'HTTPS Valid' : 'No HTTPS'}
                                    {site.sslAutoRenew ? ' · Auto SSL' : ''}
                                  </span>
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <Smartphone
                                    className={`w-3.5 h-3.5 ${
                                      site.hasViewportMeta ? 'text-emerald-600' : 'text-amber-500'
                                    }`}
                                  />
                                  <span>{site.hasViewportMeta ? 'Mobile Ready' : 'Missing Viewport'}</span>
                                </span>
                              </>
                            )}
                            {site.lastBackupAt && (
                              <span>Backup: {formatShortDate(site.lastBackupAt)}</span>
                            )}
                            {site.lastCheckedAt && (
                              <span>Checked: {formatShortDate(site.lastCheckedAt)}</span>
                            )}
                          </div>

                          {site.lastError && (
                            <div className="text-xs text-rose-600 dark:text-rose-400">
                              {site.lastError}
                            </div>
                          )}
                        </div>

                        {/* Actions */}
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {site.url && (
                            <button
                              type="button"
                              disabled={checkingSiteId === site.id}
                              onClick={() => runCheckForSite(site)}
                              className="min-h-[34px] px-3 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                            >
                              {checkingSiteId === site.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <RefreshCw className="w-3.5 h-3.5" />
                              )}
                              <span>{checkingSiteId === site.id ? 'Checking...' : 'Check'}</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => handleLogUpdateAndBackup(site)}
                            title="Record today's maintenance update & backup timestamp"
                            className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <DatabaseBackup className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                            <span>Log Backup</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleCopyCareReport(site)}
                            className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer"
                          >
                            {copiedSiteReportId === site.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5 text-slate-500" />
                            )}
                            <span>{copiedSiteReportId === site.id ? 'Copied' : 'Report'}</span>
                          </button>

                          {onNavigate && (
                            <button
                              type="button"
                              onClick={() => handleCreateRenewalInvoice(site)}
                              className="min-h-[34px] px-2.5 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-900 text-xs font-semibold hover:bg-blue-100 dark:hover:bg-blue-900/50 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Receipt className="w-3.5 h-3.5" />
                              <span>Renewal Invoice</span>
                            </button>
                          )}

                          {hasNotes && site.id && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedNotesId(notesOpen ? null : site.id!)
                              }
                              className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              {notesOpen ? 'Hide Notes' : 'Notes'}
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => openEditSiteModal(site)}
                            aria-label={`Edit ${site.clientName}`}
                            className="min-h-[34px] min-w-[34px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={async () => {
                              if (site.id) await db.monitoredSites.delete(site.id);
                            }}
                            aria-label={`Remove ${site.clientName}`}
                            className="min-h-[34px] min-w-[34px] rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {hasNotes && notesOpen && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs">
                          <div>
                            <div className="font-semibold text-slate-500 uppercase tracking-wider text-[10px] mb-1">
                              DNS &amp; Domain Notes
                            </div>
                            <div className="text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                              {site.dnsNotes || '—'}
                            </div>
                          </div>
                          <div>
                            <div className="font-semibold text-slate-500 uppercase tracking-wider text-[10px] mb-1">
                              Agreed Scope &amp; Changelog
                            </div>
                            <div className="text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                              {site.agreedNotes || '—'}
                            </div>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      {/* TAB 2: AUTOMATED FOLLOW-UP QUEUE */}
      {activeTab === 'queue' && (
        <section className="space-y-4">
          {sortedSequences.length === 0 && dueLeadFollowUps.length === 0 ? (
            <div className="p-10 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-2">
              <CalendarClock className="w-8 h-8 text-slate-400 mx-auto" />
              <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                Follow-up queue is clear
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                When you log initial outreach in any Lead workspace, Day +3 and Day +7 follow-up steps queue here automatically for one-click Email or WhatsApp dispatch.
              </p>
            </div>
          ) : (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
              {sortedSequences.map((seq) => {
                const lead = leadMap.get(seq.leadId);
                if (!lead || !seq.id) return null;
                const isDueNow = seq.dueAt <= todayCutoff;
                const messageDraft = editedSeqContent[seq.id] ?? seq.content;

                return (
                  <article key={`seq-${seq.id}`} className="p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <button
                          type="button"
                          onClick={() => onNavigate?.(`/leads/${lead.id}`)}
                          className="text-base font-bold text-slate-900 dark:text-white hover:text-blue-600 cursor-pointer"
                        >
                          {lead.name}
                        </button>
                        <span
                          className={`text-xs font-semibold ${
                            isDueNow
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {isDueNow ? 'Due Now' : `Scheduled ${formatShortDate(seq.dueAt)}`}
                        </span>
                        <span className="text-xs text-slate-500">
                          Sequence Step {seq.step + 1} · {lead.city}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 font-mono">
                        {lead.email || lead.phone || 'No direct contact'}
                      </div>
                    </div>

                    <textarea
                      rows={3}
                      value={messageDraft}
                      onChange={(e) =>
                        setEditedSeqContent((prev) => ({
                          ...prev,
                          [seq.id!]: e.target.value,
                        }))
                      }
                      className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs leading-relaxed"
                    />

                    <div className="flex flex-wrap items-center gap-2">
                      {lead.email && (
                        <a
                          href={`mailto:${encodeURIComponent(lead.email)}?subject=${encodeURIComponent(
                            `Quick follow-up for ${lead.name}`
                          )}&body=${encodeURIComponent(messageDraft)}`}
                          onClick={() => markSequenceCompleted(seq, lead, messageDraft)}
                          className="min-h-[36px] px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>Send via Email App</span>
                        </a>
                      )}

                      {lead.phone && (
                        <a
                          href={buildWhatsAppHref(lead.phone, messageDraft)}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => markSequenceCompleted(seq, lead, messageDraft)}
                          className="min-h-[36px] px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          <span>Send on WhatsApp</span>
                        </a>
                      )}

                      <button
                        type="button"
                        onClick={() => markSequenceCompleted(seq, lead, messageDraft)}
                        className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        Mark Sent
                      </button>

                      <button
                        type="button"
                        onClick={() => db.sequences.update(seq.id!, { status: 'skipped' })}
                        className="min-h-[36px] px-3 rounded-lg text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                      >
                        Skip Step
                      </button>
                    </div>
                  </article>
                );
              })}

              {dueLeadFollowUps.map((lead) => (
                <article
                  key={`leadfu-${lead.id}`}
                  className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => onNavigate?.(`/leads/${lead.id}`)}
                        className="text-sm font-bold text-slate-900 dark:text-white hover:text-blue-600 cursor-pointer"
                      >
                        {lead.name}
                      </button>
                      <span className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                        Manual Follow-up Due {formatShortDate(lead.nextFollowUpAt)}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {lead.category} · {lead.city}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {lead.phone && (
                      <a
                        href={buildWhatsAppHref(
                          lead.phone,
                          `Hi ${lead.name}, checking back in on our earlier conversation!`
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[36px] px-3.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>Ping WhatsApp</span>
                      </a>
                    )}
                    {lead.email && (
                      <button
                        type="button"
                        onClick={() => {
                          setComposerLeadId(String(lead.id));
                          setEmailTo(lead.email);
                          setEmailSubject(`Following up · ${lead.name}`);
                          setEmailBody(
                            `Hi ${lead.name},\n\nJust following up to see if you had a chance to review my last note.\n\n${settings.signature}`
                          );
                          setActiveTab('email');
                        }}
                        className="min-h-[36px] px-3.5 rounded-lg bg-blue-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        <span>Compose Email</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        lead.id &&
                        db.leads.update(lead.id, {
                          nextFollowUpAt: Date.now() + 3 * 86400 * 1000,
                        })
                      }
                      className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                    >
                      Snooze +3d
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {/* TAB 3: DIRECT EMAIL COMPOSER */}
      {activeTab === 'email' && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8 p-5 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Client Email Draft &amp; Dispatch
              </h2>
              <span className="text-xs text-slate-500">
                Opens your default mail client and logs outreach to CRM
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Auto-fill from CRM Lead (optional)
                </label>
                <select
                  value={composerLeadId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setComposerLeadId(id);
                    const matched = leads.find((l) => String(l.id) === id);
                    if (matched?.email) setEmailTo(matched.email);
                    if (matched && !emailSubject) {
                      setEmailSubject(`Quick website note for ${matched.name}`);
                    }
                  }}
                  className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                >
                  <option value="">Custom Recipient</option>
                  {leads
                    .filter((l) => l.email)
                    .map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name} ({l.email})
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Recipient Email *
                </label>
                <input
                  type="email"
                  required
                  value={emailTo}
                  onChange={(e) => setEmailTo(e.target.value)}
                  placeholder="owner@localbusiness.com"
                  className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Subject Line *
              </label>
              <input
                type="text"
                required
                value={emailSubject}
                onChange={(e) => setEmailSubject(e.target.value)}
                placeholder="Website launch check-in & monthly care options"
                className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Message *
              </label>
              <textarea
                rows={8}
                required
                value={emailBody}
                onChange={(e) => setEmailBody(e.target.value)}
                placeholder="Write your outreach or client check-in message..."
                className="w-full p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm leading-relaxed"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <a
                href={`mailto:${encodeURIComponent(emailTo.trim())}?subject=${encodeURIComponent(
                  emailSubject
                )}&body=${encodeURIComponent(emailBody)}`}
                onClick={handleLogComposerEmailSent}
                className={`min-h-[42px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-2 ${
                  !emailTo.trim() || !emailSubject.trim() || !emailBody.trim()
                    ? 'pointer-events-none opacity-50'
                    : ''
                }`}
              >
                <Mail className="w-4 h-4" />
                <span>Open in Email App</span>
              </a>
              {composerLeadId && (
                <button
                  type="button"
                  disabled={!emailBody.trim()}
                  onClick={handleLogComposerEmailSent}
                  className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                >
                  Log Sent in CRM
                </button>
              )}
            </div>
          </div>

          <aside className="lg:col-span-4 p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
              Quick Care &amp; Renewal Templates
            </h3>
            <div className="space-y-2.5">
              {[
                {
                  title: 'Post-Launch Site Care Pitch',
                  subject: 'Keeping your new website fast & protected',
                  body: `Hi there,\n\nNow that your new website is live, we offer an optional Monthly or Yearly Care & Hosting plan that covers uptime checks, SSL & speed monitoring, backups, and ongoing content updates so you never have to worry about maintenance.\n\nWant me to activate that for your site this month?\n\n${settings.signature}`,
                },
                {
                  title: 'Domain & Annual Renewal Notice',
                  subject: 'Upcoming domain & website renewal reminder',
                  body: `Hi there,\n\nQuick reminder that your website domain & care plan is coming up for renewal soon. I have prepared your updated renewal summary covering hosting, SSL, and site backups so there is zero interruption.\n\nLet me know if you'd like me to send the receipt link over.\n\n${settings.signature}`,
                },
                {
                  title: '48-Hour Preview Check-In',
                  subject: 'Quick check on the preview link',
                  body: `Hi there,\n\nWanted to make sure you had a chance to tap through the mobile preview I put together for your business.\n\nIf you'd like any color, photo, or copy tweaks before we finalize it, just reply here with what you'd adjust!\n\n${settings.signature}`,
                },
                {
                  title: 'Uptime / SSL Issue Alert',
                  subject: 'Heads up: quick fix needed on your website',
                  body: `Hi there,\n\nOur automated monitor flagged a loading / mobile display issue on your website today that may be costing Google Maps visitors.\n\nHappy to send over a 2-minute breakdown of how to patch it cleanly — should I send that over?\n\n${settings.signature}`,
                },
              ].map((tpl) => (
                <button
                  key={tpl.title}
                  type="button"
                  onClick={() => {
                    setEmailSubject(tpl.subject);
                    setEmailBody(tpl.body);
                  }}
                  className="w-full text-left p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-blue-400 bg-slate-50/70 dark:bg-slate-950/60 space-y-1 cursor-pointer"
                >
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    {tpl.title}
                  </div>
                  <div className="text-[11px] text-slate-500 line-clamp-2">{tpl.subject}</div>
                </button>
              ))}
            </div>
          </aside>
        </section>
      )}

      {/* ADD / EDIT SITE DOSSIER MODAL */}
      {showSiteModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-start justify-center p-3 sm:p-5 overflow-y-auto">
          <form
            onSubmit={handleSaveSite}
            className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4 my-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  {editingSiteId ? 'Edit Site & Domain Dossier' : 'Add Client Site to Manager'}
                </h2>
                <p className="text-[11px] text-slate-500">
                  Track domain expiration, registrar, hosting, agreed renewal scope, and live uptime checks.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowSiteModal(false);
                  resetSiteForm();
                }}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!editingSiteId && isAdmin && (projects.length > 0 || demos.length > 0 || leads.length > 0) && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                {projects.length > 0 && (
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-500 mb-1">
                      Studio Project
                    </label>
                    <select
                      value={siteProjectId}
                      onChange={(e) => {
                        const pid = e.target.value;
                        setSiteProjectId(pid);
                        const proj = projects.find((p) => String(p.id) === pid);
                        if (proj) {
                          setSiteClientName(proj.name);
                          if (proj.url) setSiteUrl(proj.url);
                          setSiteLifecycle(proj.status === 'live' && proj.url ? 'live' : 'staging');
                          if (proj.leadId) setSiteLeadId(String(proj.leadId));
                          if (proj.codeStack === 'react_vite') setSiteTechStack('React + Vite');
                          else if (proj.codeStack === 'php_multi') setSiteTechStack('PHP Multi-Page');
                          else setSiteTechStack('HTML5 + Tailwind');
                        }
                      }}
                      className="w-full min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    >
                      <option value="">Pick project...</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} {p.url ? '(Live)' : '(Draft)'}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {demos.length > 0 && (
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-500 mb-1">
                      Demo Site
                    </label>
                    <select
                      value={siteDemoId}
                      onChange={(e) => {
                        const did = e.target.value;
                        setSiteDemoId(did);
                        const demo = demos.find((d) => String(d.id) === did);
                        if (demo) {
                          if (demo.leadName) setSiteClientName(demo.leadName);
                          if (demo.url) setSiteUrl(demo.url);
                          if (demo.leadId) setSiteLeadId(String(demo.leadId));
                          setSiteLifecycle(demo.status === 'active' ? 'staging' : 'paused');
                        }
                      }}
                      className="w-full min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    >
                      <option value="">Pick demo...</option>
                      {demos.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.leadName || d.slug} ({d.status})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {leads.length > 0 && (
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-500 mb-1">
                      CRM Lead
                    </label>
                    <select
                      value={siteLeadId}
                      onChange={(e) => {
                        const lid = e.target.value;
                        setSiteLeadId(lid);
                        const lead = leads.find((l) => String(l.id) === lid);
                        if (lead) {
                          setSiteClientName(lead.name);
                          if (lead.website) setSiteUrl(lead.website);
                        }
                      }}
                      className="w-full min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    >
                      <option value="">Pick lead...</option>
                      {leads.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name} ({l.city})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Client / Site Name *
                </label>
                <input
                  type="text"
                  required
                  value={siteClientName}
                  onChange={(e) => setSiteClientName(e.target.value)}
                  placeholder="e.g. Bella Cucina"
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Site Stage
                </label>
                <select
                  value={siteLifecycle}
                  onChange={(e) => setSiteLifecycle(e.target.value as SiteLifecycleStatus)}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                >
                  <option value="live">Live</option>
                  <option value="staging">Staging / Build</option>
                  <option value="maintenance">Maintenance</option>
                  <option value="paused">Paused</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Public Website URL (optional if staging)
              </label>
              <input
                type="text"
                value={siteUrl}
                onChange={(e) => setSiteUrl(e.target.value)}
                placeholder="https://clientbusiness.com"
                className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
              />
            </div>

            {/* Billing & Agreed Renewal Section */}
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Care Plan Label
                  </label>
                  <input
                    type="text"
                    value={siteCarePlan}
                    onChange={(e) => setSiteCarePlan(e.target.value)}
                    placeholder="Standard Care Plan"
                    className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Billing Cycle
                  </label>
                  <select
                    value={siteBillingCycle}
                    onChange={(e) => setSiteBillingCycle(e.target.value as BillingCycle)}
                    className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    <option value="monthly">Monthly Renewal</option>
                    <option value="yearly">Yearly Renewal</option>
                    <option value="one_time">One-Time Build</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Currency
                  </label>
                  <select
                    value={siteCurrency}
                    onChange={(e) => setSiteCurrency(e.target.value)}
                    className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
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
                    Renewal Fee
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={siteRenewalAmount}
                    onChange={(e) => setSiteRenewalAmount(e.target.value)}
                    placeholder="e.g. 99"
                    className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  What You Agreed Renewal Covers
                </label>
                <input
                  type="text"
                  value={siteAgreedRenewalFor}
                  onChange={(e) => setSiteAgreedRenewalFor(e.target.value)}
                  placeholder="e.g. Hosting + SSL + Monthly Content Updates"
                  className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {AGREED_RENEWAL_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setSiteAgreedRenewalFor(preset)}
                      className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[10px] text-slate-600 dark:text-slate-300 hover:border-blue-400 cursor-pointer"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Domain & Infrastructure Info */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Domain Renewal Date
                </label>
                <input
                  type="date"
                  value={siteDomainExpiry}
                  onChange={(e) => setSiteDomainExpiry(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Registrar
                </label>
                <input
                  list="registrar-options"
                  value={siteRegistrar}
                  onChange={(e) => setSiteRegistrar(e.target.value)}
                  placeholder="Cloudflare"
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
                <datalist id="registrar-options">
                  {REGISTRAR_OPTIONS.map((r) => (
                    <option key={r} value={r} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Hosting Provider
                </label>
                <input
                  list="hosting-options"
                  value={siteHostingProvider}
                  onChange={(e) => setSiteHostingProvider(e.target.value)}
                  placeholder="Cloudflare Pages"
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
                <datalist id="hosting-options">
                  {HOSTING_OPTIONS.map((h) => (
                    <option key={h} value={h} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Tech Stack
                </label>
                <input
                  list="stack-options"
                  value={siteTechStack}
                  onChange={(e) => setSiteTechStack(e.target.value)}
                  placeholder="HTML5 + Tailwind"
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
                <datalist id="stack-options">
                  {STACK_OPTIONS.map((st) => (
                    <option key={st} value={st} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Admin / Hosting Portal Link (optional)
                </label>
                <input
                  type="url"
                  value={siteAdminUrl}
                  onChange={(e) => setSiteAdminUrl(e.target.value)}
                  placeholder="https://dash.cloudflare.com/..."
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
                />
              </div>
              <label className="flex items-center gap-2 pt-4 cursor-pointer text-xs font-medium text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={siteSslAutoRenew}
                  onChange={(e) => setSiteSslAutoRenew(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>SSL certificate auto-renews cleanly</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  DNS &amp; Domain Account Notes
                </label>
                <textarea
                  rows={2}
                  value={siteDnsNotes}
                  onChange={(e) => setSiteDnsNotes(e.target.value)}
                  placeholder="Nameservers, registrar account email, TXT/MX records..."
                  className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Agreed Deliverables / Site Changelog
                </label>
                <textarea
                  rows={2}
                  value={siteAgreedNotes}
                  onChange={(e) => setSiteAgreedNotes(e.target.value)}
                  placeholder="Included monthly changes, client requests, launch notes..."
                  className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setShowSiteModal(false);
                  resetSiteForm();
                }}
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
              >
                {editingSiteId
                  ? 'Save Site Dossier'
                  : siteUrl.trim()
                    ? 'Save & Run Live Check'
                    : 'Save Staging Site'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
