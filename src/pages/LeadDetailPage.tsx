import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  BadgeDollarSign,
  Check,
  Copy,
  Download,
  ExternalLink,
  FolderArchive,
  Globe,
  Loader2,
  Mail,
  MapPin,
  MessageCircle,
  Palette,
  Pencil,
  Phone,
  Receipt,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Zap,
} from 'lucide-react';
import { db, getUserSettings, useDexieQuery } from '../lib/db';
import {
  buildAiPromptDirectives,
  DM_GOAL_OPTIONS,
  DM_LENGTH_OPTIONS,
  DM_TONE_OPTIONS,
  type DmGoal,
  type DmLength,
  type DmTone,
  generateInstantSmartDraft,
} from '../lib/outreach-drafts';
import { LeadInsightSummary } from '../components/LeadInsightSummary';
import {
  InteractivePreviewCanvas,
  type PreviewDeviceMode,
} from '../components/InteractivePreviewCanvas';
import { categoryToTemplate, TEMPLATE_FAMILIES } from '../lib/demo-templates';
import { DESIGN_LANGUAGES } from '../lib/design-languages';
import {
  buildWhatsAppHref,
  downloadHtmlFile,
  downloadWebsiteBundleZip,
  formatDaysRemaining,
  formatShortDate,
  LEAD_STATUS_LABEL,
  LEAD_STATUS_ORDER,
  WEBSITE_STATUS_COLOR,
  WEBSITE_STATUS_LABEL,
} from '../lib/format';
import {
  checkPhoneWhatsApp,
  formatWhatsAppBadgeLabel,
  isWhatsAppReady,
} from '../lib/phone';
import { apiFetch, useAuth } from '../lib/session';
import type {
  DesignLanguageId,
  ExternalHostProvider,
  LeadStatus,
  OutreachType,
  TemplateFamilyId,
} from '../lib/types';

interface LeadDetailPageProps {
  leadId: number;
  onNavigate: (path: string) => void;
}

const DEMO_LANGUAGES = [
  { code: 'auto', label: 'Auto-detect language' },
  { code: 'en', label: 'English' },
  { code: 'fr', label: 'French (Français)' },
  { code: 'es', label: 'Spanish (Español)' },
  { code: 'pt', label: 'Portuguese (Português)' },
  { code: 'de', label: 'German (Deutsch)' },
  { code: 'it', label: 'Italian (Italiano)' },
  { code: 'nl', label: 'Dutch (Nederlands)' },
  { code: 'ar', label: 'Arabic (العربية)' },
];

const GENERATION_STEPS = [
  'Researching business details & brand palette',
  'Sourcing authentic industry imagery',
  'Writing multi-page localized copy',
  'Publishing clean random preview URL',
];

export function LeadDetailPage({ leadId, onNavigate }: LeadDetailPageProps) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';

  const { data: lead, loading } = useDexieQuery(
    () => db.leads.get(leadId),
    [leadId]
  );
  const { data: outreachHistory = [] } = useDexieQuery(
    () => db.outreach.where('leadId').equals(leadId).reverse().sortBy('createdAt'),
    [leadId]
  );
  const { data: demos = [] } = useDexieQuery(
    () => db.demos.where('leadId').equals(leadId).reverse().sortBy('createdAt'),
    [leadId]
  );
  const { data: sequences = [] } = useDexieQuery(
    () => db.sequences.where('leadId').equals(leadId).sortBy('step'),
    [leadId]
  );

  // Audit & Brand state
  const [auditing, setAuditing] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [refreshingBrand, setRefreshingBrand] = useState(false);
  const [screenshotFailed, setScreenshotFailed] = useState(false);
  const [verifyingSocials, setVerifyingSocials] = useState(false);
  const [verifyNotice, setVerifyNotice] = useState<string | null>(null);
  const [refreshingSwot, setRefreshingSwot] = useState(false);
  const [swotError, setSwotError] = useState<string | null>(null);

  // AI Outreach state
  const [outreachTab, setOutreachTab] = useState<OutreachType>('whatsapp');
  const [dmTone, setDmTone] = useState<DmTone>('casual');
  const [dmLength, setDmLength] = useState<DmLength>('short');
  const [dmGoal, setDmGoal] = useState<DmGoal>('ask_permission');
  const [draftSubject, setDraftSubject] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [dmAdditionalInfo, setDmAdditionalInfo] = useState('');
  const [dmTemplateExample, setDmTemplateExample] = useState('');
  const [generatingAi, setGeneratingAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [copiedOutreach, setCopiedOutreach] = useState(false);

  // Demo Generator state
  const [showDemoOptions, setShowDemoOptions] = useState(false);
  const [selectedFamily, setSelectedFamily] = useState<TemplateFamilyId>('generic');
  const [selectedVariant, setSelectedVariant] = useState<string>('minimal');
  const [selectedDesignLang, setSelectedDesignLang] = useState<DesignLanguageId>('minimal_lux');
  const [paletteMode, setPaletteMode] = useState<'auto' | 'template'>('auto');
  const [hostProvider, setHostProvider] = useState<ExternalHostProvider>('ship_page');
  const [targetLanguage, setTargetLanguage] = useState<string>('auto');
  const [enableInternetResearch, setEnableInternetResearch] = useState<boolean>(true);
  const [inspirationUrlInput, setInspirationUrlInput] = useState<string>('');
  const [inspirationUrls, setInspirationUrls] = useState<string[]>([]);
  const [generatingDemo, setGeneratingDemo] = useState(false);
  const [endingDemo, setEndingDemo] = useState(false);
  const [demoStepIdx, setDemoStepIdx] = useState(0);
  const [demoError, setDemoError] = useState<string | null>(null);
  const [copiedDemoUrl, setCopiedDemoUrl] = useState(false);
  const [previewDevice, setPreviewDevice] = useState<PreviewDeviceMode>('mobile');

  // Notes state
  const [notesDraft, setNotesDraft] = useState('');
  const [notesSaved, setNotesSaved] = useState(false);

  useEffect(() => {
    if (!lead) return;
    setNotesDraft(lead.notes || '');
    const matched = categoryToTemplate(lead.category || lead.niche || 'generic', lead.osmTags);
    setSelectedFamily(matched.family);
    setSelectedVariant(matched.variant);
    const vSpec = TEMPLATE_FAMILIES[matched.family]?.variants[matched.variant];
    if (vSpec) {
      setSelectedDesignLang(vSpec.designLanguage);
    }
  }, [lead?.id]);

  const activeDemo = demos.find((d) => d.status === 'active') || demos[0] || null;

  // Sync live view count from server KV when opening lead (Admin only)
  useEffect(() => {
    if (!isAdmin || !activeDemo?.slug || !activeDemo.id) return;
    apiFetch(`/api/demo/${activeDemo.slug}/stats`)
      .then((r) => r.json())
      .then((data) => {
        if (typeof data.views === 'number' && data.views !== activeDemo.viewCount) {
          db.demos.update(activeDemo.id!, { viewCount: data.views });
        }
      })
      .catch(() => {});
  }, [isAdmin, activeDemo?.slug, activeDemo?.id]);

  // Run website audit automatically in background when navigated via "Audit & Open" (?autoAudit=1)
  useEffect(() => {
    if (!lead || !lead.website || lead.audit || auditing) return;
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('autoAudit') !== '1') return;

    // Clean URL param so it doesn't re-trigger on refresh
    const cleanUrl = window.location.pathname;
    window.history.replaceState({}, '', cleanUrl);

    let cancelled = false;
    setAuditing(true);
    setAuditError(null);
    apiFetch('/api/audit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: lead.website, leadData: lead }),
    })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(async ({ ok, d }) => {
        if (cancelled) return;
        if (ok && d.audit) {
          await db.leads.update(leadId, {
            audit: d.audit,
            websiteStatus: d.audit.websiteStatus,
          });
        }
      })
      .catch(() => {
        // user can manually tap Run Audit if background check failed
      })
      .finally(() => {
        if (!cancelled) setAuditing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [lead?.id, lead?.website, Boolean(lead?.audit)]);

  if (loading) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-8 w-56 bg-slate-200 dark:bg-slate-800 rounded-lg" />
        <div className="h-44 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800" />
      </div>
    );
  }

  if (!lead) {
    return (
      <div className="p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center">
        <p className="text-sm text-slate-600 dark:text-slate-400">Lead not found.</p>
        <button
          type="button"
          onClick={() => onNavigate('/leads')}
          className="mt-4 min-h-[44px] px-4 rounded-xl bg-blue-600 text-white text-sm font-semibold cursor-pointer"
        >
          Back to Leads
        </button>
      </div>
    );
  }

  const handleRunAudit = async () => {
    setAuditing(true);
    setAuditError(null);
    setScreenshotFailed(false);
    try {
      const res = await apiFetch('/api/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: lead.website, leadData: lead }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Audit failed');
      await db.leads.update(leadId, {
        audit: data.audit,
        websiteStatus: data.audit.websiteStatus,
      });

      if (isAdmin && lead.website && !lead.brandPalette) {
        const bRes = await apiFetch('/api/brand', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: lead.website, designLanguage: selectedDesignLang }),
        });
        const bData = await bRes.json();
        if (bData.palette) {
          await db.leads.update(leadId, { brandPalette: bData.palette });
        }
      }
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : 'Unable to complete audit');
    } finally {
      setAuditing(false);
    }
  };

  const handleRefreshBrand = async () => {
    if (!isAdmin || !lead.website) return;
    setRefreshingBrand(true);
    try {
      const res = await apiFetch('/api/brand', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: lead.website, designLanguage: selectedDesignLang }),
      });
      const data = await res.json();
      if (data.palette) {
        await db.leads.update(leadId, { brandPalette: data.palette });
      }
    } finally {
      setRefreshingBrand(false);
    }
  };

  const handleRefreshSwot = async () => {
    setRefreshingSwot(true);
    setSwotError(null);
    try {
      const res = await apiFetch('/api/leads/swot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leadData: lead }),
      });
      const data = await res.json();
      if (!res.ok || !data.swot) {
        throw new Error(data.error || 'Unable to generate AI SWOT analysis.');
      }
      await db.leads.update(leadId, { swot: data.swot });
    } catch (err) {
      setSwotError(
        err instanceof Error ? err.message : 'Unable to generate AI SWOT analysis.'
      );
    } finally {
      setRefreshingSwot(false);
    }
  };

  const handleVerifySocials = async () => {
    setVerifyingSocials(true);
    setAuditError(null);
    setVerifyNotice(null);
    try {
      const res = await apiFetch('/api/leads/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leadData: lead }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Verification failed');
      const v = data.verified || {};
      if (v.quotaNotice) {
        setVerifyNotice(v.quotaNotice);
      }
      await db.leads.update(leadId, {
        website: v.website || lead.website,
        hasWebsite: Boolean(v.website || lead.website),
        websiteStatus:
          v.website && lead.websiteStatus === 'none'
            ? 'unknown'
            : lead.websiteStatus,
        phone: v.phone || lead.phone,
        email: v.email || lead.email,
        address: v.address || lead.address,
        googleMapsUrl: v.googleMapsUrl || lead.googleMapsUrl,
        socials: v.socials || lead.socials,
        whatsappCheck: v.whatsappCheck || lead.whatsappCheck,
      });
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : 'Unable to verify social profiles');
    } finally {
      setVerifyingSocials(false);
    }
  };

  const handleInstantOutreachDraft = async () => {
    setAiError(null);
    const settings = await getUserSettings();
    const hookText =
      lead.audit?.issues?.length
        ? lead.audit.issues.slice(0, 2).join('; ')
        : !lead.website
          ? 'no dedicated website is listed on Google Maps yet'
          : undefined;
    const draft = generateInstantSmartDraft({
      channel: outreachTab,
      tone: dmTone,
      length: dmLength,
      goal: dmGoal,
      isAdmin,
      clientName: lead.name,
      category: lead.category || lead.niche,
      city: lead.city,
      website: lead.website,
      hook: hookText,
      demoUrl: isAdmin && activeDemo?.status === 'active' ? activeDemo.url : undefined,
      myName: settings.myName,
      agencyName: settings.agencyName,
      signature: settings.signature,
      additionalInfo: dmAdditionalInfo,
      templateExample: dmTemplateExample,
    });
    setDraftSubject(draft.subject);
    setDraftContent(draft.content);
  };

  const handleGenerateOutreach = async () => {
    setGeneratingAi(true);
    setAiError(null);
    try {
      const settings = await getUserSettings();
      const directedInfo = buildAiPromptDirectives({
        tone: dmTone,
        length: dmLength,
        goal: dmGoal,
        isAdmin,
        extra: dmAdditionalInfo,
      });
      const res = await apiFetch('/api/ai/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: outreachTab,
          leadData: lead,
          auditIssues: lead.audit?.issues || [],
          myServiceDescription: settings.serviceDescription,
          myName: settings.myName,
          agencyName: settings.agencyName,
          demoUrl: isAdmin && activeDemo?.status === 'active' ? activeDemo.url : undefined,
          additionalInfo: directedInfo,
          templateExample: dmTemplateExample.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Generation failed');
      setDraftSubject(data.subject || '');
      setDraftContent(data.content || '');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI generation error');
    } finally {
      setGeneratingAi(false);
    }
  };

  const handleLogOutreachAndSequence = async () => {
    const fullText = draftSubject
      ? `Subject: ${draftSubject}\n\n${draftContent}`
      : draftContent;
    if (!fullText.trim()) return;

    const now = Date.now();
    await db.outreach.add({
      leadId,
      type: outreachTab,
      content: fullText,
      createdAt: now,
    });

    await db.leads.update(leadId, {
      status: lead.status === 'new' ? 'contacted' : lead.status,
      lastContactAt: now,
      nextFollowUpAt: now + 3 * 24 * 60 * 60 * 1000,
    });

    // Create 3-step follow-up sequence if none exists yet
    if (sequences.length === 0) {
      await db.sequences.bulkAdd([
        {
          leadId,
          step: 0,
          dueAt: now,
          type: outreachTab,
          content: fullText,
          sentAt: now,
          status: 'sent',
        },
        {
          leadId,
          step: 1,
          dueAt: now + 3 * 24 * 60 * 60 * 1000,
          type: 'whatsapp',
          content: isAdmin
            ? `Hey ${lead.name} — just bumping this up in case you missed the preview I put together. Worth a quick 2-minute look?`
            : `Hey ${lead.name} — just bumping this up in case you missed my earlier note on improving your local booking inquiries. Open to a quick 2-minute chat?`,
          status: 'pending',
        },
        {
          leadId,
          step: 2,
          dueAt: now + 7 * 24 * 60 * 60 * 1000,
          type: 'whatsapp',
          content: isAdmin
            ? `Last note from me on ${lead.name} — the demo preview expires next week, so let me know if you want me to keep it live!`
            : `Last check-in from me on ${lead.name} — let me know if capturing more Google Maps & WhatsApp inquiries is on your radar this month!`,
          status: 'pending',
        },
      ]);
    }
  };

  const handleGenerateDemo = async () => {
    setGeneratingDemo(true);
    setDemoError(null);
    setDemoStepIdx(0);

    const stepInterval = setInterval(() => {
      setDemoStepIdx((prev) => (prev < GENERATION_STEPS.length - 1 ? prev + 1 : prev));
    }, 1100);

    try {
      const settings = await getUserSettings();
      const res = await apiFetch('/api/demo/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leadData: lead,
          auditIssues: lead.audit?.issues || [],
          familyId: selectedFamily,
          variantId: selectedVariant,
          designLanguage: selectedDesignLang,
          paletteMode,
          myName: settings.myName,
          agencyName: settings.agencyName,
          myWhatsApp: settings.myWhatsApp,
          myServiceDescription: settings.serviceDescription,
          hostProvider,
          targetLanguage,
          enableInternetResearch,
          inspirationUrls,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Demo generation failed');

      if (data.brandPalette && !lead.brandPalette) {
        await db.leads.update(leadId, { brandPalette: data.brandPalette });
      }

      await db.demos.add({
        leadId,
        leadName: lead.name,
        slug: data.slug,
        url: data.url,
        hostProvider: data.hostProvider,
        claimUrl: data.claimUrl,
        claimToken: data.claimToken,
        externalSlug: data.externalSlug,
        externalExpiresAt: data.externalExpiresAt,
        langCode: data.langCode,
        researchSummary: data.researchSummary,
        inspirationUrls,
        templateFamily: data.family,
        variant: data.variant,
        designLanguage: data.designLanguage,
        paletteSource: data.paletteSource,
        palette: data.palette,
        html: data.html,
        contentJson: data.contentJson,
        createdAt: data.createdAt,
        expiresAt: data.expiresAt,
        status: 'active',
        viewCount: 0,
      });
    } catch (err) {
      setDemoError(err instanceof Error ? err.message : 'Unable to generate demo site');
    } finally {
      clearInterval(stepInterval);
      setGeneratingDemo(false);
    }
  };

  const handleRehostDemo = async () => {
    if (!activeDemo?.id) return;
    const settings = await getUserSettings();
    const res = await apiFetch(`/api/demo/${activeDemo.slug}/rehost`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        html: activeDemo.html,
        leadId: activeDemo.leadId,
        leadName: activeDemo.leadName,
        family: activeDemo.templateFamily,
        variant: activeDemo.variant,
        myWhatsApp: settings.myWhatsApp,
        viewCount: activeDemo.viewCount,
        hostProvider: activeDemo.hostProvider || hostProvider,
        customDomain: activeDemo.customDomain,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      await db.demos.update(activeDemo.id, {
        status: 'active',
        expiresAt: data.expiresAt,
        url: data.url || activeDemo.url,
        hostProvider: data.hostProvider || activeDemo.hostProvider,
        claimUrl: data.claimUrl,
        claimToken: data.claimToken,
        externalSlug: data.externalSlug,
        externalExpiresAt: data.externalExpiresAt,
      });
    }
  };

  const handleEndDemoPreview = async () => {
    if (!activeDemo?.id) return;
    setEndingDemo(true);
    try {
      await apiFetch(`/api/demo/${activeDemo.slug}/teardown`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          externalUrl: activeDemo.url,
          hostProvider: activeDemo.hostProvider,
          externalSlug: activeDemo.externalSlug,
          claimToken: activeDemo.claimToken,
          claimUrl: activeDemo.claimUrl,
        }),
      });
      await db.demos.update(activeDemo.id, {
        status: 'expired',
        expiresAt: Date.now() - 1000,
      });
    } catch (err) {
      setDemoError(err instanceof Error ? err.message : 'Unable to end preview link');
    } finally {
      setEndingDemo(false);
    }
  };

  const handleDeleteDemo = async (demoId: number, slug: string) => {
    await apiFetch(`/api/demo/${slug}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        externalUrl: activeDemo?.url,
        hostProvider: activeDemo?.hostProvider,
        externalSlug: activeDemo?.externalSlug,
        claimToken: activeDemo?.claimToken,
        claimUrl: activeDemo?.claimUrl,
      }),
    }).catch(() => {});
    await db.demos.delete(demoId);
  };

  const handleSaveNotes = async () => {
    await db.leads.update(leadId, { notes: notesDraft });
    setNotesSaved(true);
    setTimeout(() => setNotesSaved(false), 1600);
  };

  const handleDeleteLead = async () => {
    await db.leads.delete(leadId);
    await db.outreach.where('leadId').equals(leadId).delete();
    await db.sequences.where('leadId').equals(leadId).delete();
    onNavigate('/leads');
  };

  const familySpec = TEMPLATE_FAMILIES[selectedFamily] ?? TEMPLATE_FAMILIES.generic;
  const variantKeys = Object.keys(familySpec.variants);

  const displayedPalette =
    lead.brandPalette ||
    familySpec.variants[selectedVariant]?.paletteOverride ||
    Object.values(familySpec.variants)[0].paletteOverride;

  return (
    <div className="space-y-6">
      {/* Back links */}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white min-h-[36px] cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Dashboard</span>
        </button>
        <span className="text-slate-300 dark:text-slate-700 text-xs">/</span>
        <button
          type="button"
          onClick={() => onNavigate('/leads')}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white min-h-[36px] cursor-pointer"
        >
          <span>All Leads</span>
        </button>
      </div>

      {/* Header Card */}
      <section className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
              {lead.name}
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
              <span>{lead.category}</span>
              <span aria-hidden="true">·</span>
              <span>{lead.address || lead.city}</span>
              <span aria-hidden="true">·</span>
              <span className={`font-semibold ${WEBSITE_STATUS_COLOR[lead.websiteStatus]}`}>
                {WEBSITE_STATUS_LABEL[lead.websiteStatus]}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Pipeline status"
              value={lead.status}
              onChange={(e) =>
                db.leads.update(leadId, { status: e.target.value as LeadStatus })
              }
              className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-semibold"
            >
              {LEAD_STATUS_ORDER.map((st) => (
                <option key={st} value={st}>
                  Status: {LEAD_STATUS_LABEL[st]}
                </option>
              ))}
            </select>

            <input
              type="date"
              aria-label="Next follow-up date"
              value={
                lead.nextFollowUpAt
                  ? new Date(lead.nextFollowUpAt).toISOString().slice(0, 10)
                  : ''
              }
              onChange={(e) => {
                const val = e.target.value;
                db.leads.update(leadId, {
                  nextFollowUpAt: val ? new Date(`${val}T10:00:00`).getTime() : null,
                });
              }}
              className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
            />
          </div>
        </div>

        {/* Contact Action Row */}
        <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
          {lead.phone &&
            (() => {
              const waCheck =
                lead.whatsappCheck ||
                checkPhoneWhatsApp({
                  phone: lead.phone,
                  whatsappTagOrUrl: lead.socials?.whatsapp,
                  countryCode: lead.countryCode,
                });
              const waReady = isWhatsAppReady(waCheck);
              const waLabel = formatWhatsAppBadgeLabel(waCheck, lead.phone);
              return (
                <>
                  <a
                    href={`tel:${lead.phone.replace(/[^\d+]/g, '')}`}
                    className="min-h-[42px] px-4 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    <span>{lead.phone}</span>
                  </a>
                  {waCheck.status === 'unlikely' ? (
                    <span
                      title={waCheck.reason}
                      className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <MessageCircle className="w-3.5 h-3.5 text-slate-400" />
                      <span>{waLabel}</span>
                    </span>
                  ) : (
                    <a
                      href={
                        waCheck.whatsappUrl ||
                        buildWhatsAppHref(
                          lead.phone,
                          `Hi ${lead.name}, quick question about your website!`
                        )
                      }
                      title={waCheck.reason}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`min-h-[42px] px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 ${
                        waReady
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                          : 'border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/50'
                      }`}
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>{waLabel}</span>
                    </a>
                  )}
                </>
              );
            })()}
          {lead.website && (
            <a
              href={lead.website.startsWith('http') ? lead.website : `https://${lead.website}`}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-2"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Visit Website</span>
            </a>
          )}
          <a
            href={
              lead.googleMapsUrl ||
              lead.socials?.googleMaps ||
              `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                `${lead.name} ${lead.address || lead.city}`
              )}`
            }
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-2"
          >
            <MapPin className="w-3.5 h-3.5" />
            <span>Google Maps</span>
          </a>
          {lead.socials?.facebook && (
            <a
              href={lead.socials.facebook}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[42px] px-3.5 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300 text-xs font-medium inline-flex items-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Facebook</span>
            </a>
          )}
          {lead.socials?.instagram && (
            <a
              href={lead.socials.instagram}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[42px] px-3.5 rounded-xl border border-pink-200 dark:border-pink-800 bg-pink-50/70 dark:bg-pink-950/30 text-pink-700 dark:text-pink-300 text-xs font-medium inline-flex items-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Instagram</span>
            </a>
          )}
          {lead.socials?.tiktok && (
            <a
              href={lead.socials.tiktok}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[42px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-medium inline-flex items-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>TikTok</span>
            </a>
          )}
          <button
            type="button"
            disabled={verifyingSocials}
            onClick={handleVerifySocials}
            className="min-h-[42px] px-3.5 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            {verifyingSocials ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5" />
            )}
            <span>{verifyingSocials ? 'Verifying...' : 'Verify Web & Socials'}</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate(`/quote?lead=${leadId}`)}
            className="min-h-[42px] px-3.5 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-blue-100 dark:hover:bg-blue-950/50 cursor-pointer"
          >
            <BadgeDollarSign className="w-3.5 h-3.5" />
            <span>Build Quote</span>
          </button>
          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => onNavigate(`/billing?lead=${leadId}`)}
                className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Receipt className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Create Invoice</span>
              </button>
              {lead.website && (
                <button
                  type="button"
                  onClick={() =>
                    onNavigate(
                      `/site-care?url=${encodeURIComponent(lead.website)}&name=${encodeURIComponent(
                        lead.name
                      )}&lead=${leadId}`
                    )
                  }
                  className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Activity className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Monitor Site</span>
                </button>
              )}
            </>
          )}
          <button
            type="button"
            onClick={handleDeleteLead}
            className="ml-auto min-h-[42px] px-3 rounded-xl text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete</span>
          </button>
        </div>

        {verifyNotice && (
          <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200">
            {verifyNotice}
          </div>
        )}
      </section>

      {/* Lead Insight Summary (SWOT Analysis) */}
      <LeadInsightSummary
        lead={lead}
        onRefreshAiSwot={handleRefreshSwot}
        refreshingSwot={refreshingSwot}
        swotError={swotError}
      />

      {/* Main 2-column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Audit + Brand Palette + Notes */}
        <div className="lg:col-span-5 space-y-6">
          {/* Brand Intelligence Card */}
          <section className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Palette className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Brand Palette
                </h2>
              </div>
              {isAdmin && lead.website && (
                <button
                  type="button"
                  disabled={refreshingBrand}
                  onClick={handleRefreshBrand}
                  className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshingBrand ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-4 gap-2.5">
              {[
                { label: 'Primary', hex: displayedPalette.primary },
                { label: 'Accent', hex: displayedPalette.accent },
                { label: 'Surface', hex: displayedPalette.surface },
                { label: 'Text', hex: displayedPalette.text },
              ].map((sw) => (
                <div key={sw.label} className="space-y-1.5">
                  <div
                    className="h-12 rounded-xl border border-slate-200 dark:border-slate-700"
                    style={{ backgroundColor: sw.hex }}
                  />
                  <div className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                    {sw.label}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500">{sw.hex}</div>
                </div>
              ))}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Source: {lead.brandPalette ? 'Extracted from live site' : 'Template default'}
            </p>
          </section>

          {/* Website Audit Card */}
          <section className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Website Audit
                </h2>
              </div>
              <button
                type="button"
                disabled={auditing}
                onClick={handleRunAudit}
                className="min-h-[38px] px-3.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {auditing ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Auditing...</span>
                  </>
                ) : (
                  <span>{lead.audit ? 'Re-run Audit' : 'Run Live Audit'}</span>
                )}
              </button>
            </div>

            {auditError && (
              <div className="text-xs text-rose-600 dark:text-rose-400">{auditError}</div>
            )}

            {!lead.audit ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {lead.website
                  ? 'Run a live technical audit to check HTTPS, mobile viewport, copyright year, tech stack, and capture a preview.'
                  : 'No website listed for this lead — high-intent prospect for a fresh site.'}
              </p>
            ) : (
              <div className="space-y-4">
                {lead.audit.screenshotUrl && !screenshotFailed && (
                  <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 aspect-video">
                    <img
                      src={lead.audit.screenshotUrl}
                      alt={`Screenshot of ${lead.name}`}
                      referrerPolicy="no-referrer"
                      onError={() => setScreenshotFailed(true)}
                      className="w-full h-full object-cover object-top"
                    />
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800">
                    <div className="text-slate-500">HTTPS & Reachable</div>
                    <div className="font-semibold mt-0.5 text-slate-900 dark:text-white">
                      {lead.audit.reachable ? (lead.audit.https ? 'HTTPS OK' : 'Insecure HTTP') : 'Unreachable'}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800">
                    <div className="text-slate-500">Response & Viewport</div>
                    <div className="font-semibold mt-0.5 font-mono tabular-nums text-slate-900 dark:text-white">
                      {lead.audit.responseTimeMs ? `${lead.audit.responseTimeMs}ms` : '—'} ·{' '}
                      {lead.audit.hasViewportMeta ? 'Mobile OK' : 'No viewport'}
                    </div>
                  </div>
                  {lead.audit.copyrightYear && (
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800">
                      <div className="text-slate-500">Copyright Year</div>
                      <div className="font-semibold mt-0.5 font-mono tabular-nums">
                        {lead.audit.copyrightYear}
                      </div>
                    </div>
                  )}
                  {lead.audit.domainCreatedAt && (
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800">
                      <div className="text-slate-500">Domain Registered</div>
                      <div className="font-semibold mt-0.5 font-mono tabular-nums">
                        {lead.audit.domainCreatedAt}
                      </div>
                    </div>
                  )}
                </div>

                {lead.audit.techStack.length > 0 && (
                  <div className="text-xs text-slate-600 dark:text-slate-400">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">Detected stack:</span>{' '}
                    {lead.audit.techStack.join(' · ')}
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Outreach Angles ({lead.audit.issues.length})
                  </div>
                  <ul className="space-y-1.5">
                    {lead.audit.issues.map((issue, idx) => (
                      <li
                        key={idx}
                        className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300"
                      >
                        <AlertCircle className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                        <span>{issue}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </section>

          {/* Notes */}
          <section className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Notes
              </h2>
              <button
                type="button"
                onClick={handleSaveNotes}
                className="min-h-[34px] px-3 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-medium cursor-pointer"
              >
                {notesSaved ? 'Saved' : 'Save Notes'}
              </button>
            </div>
            <textarea
              rows={4}
              value={notesDraft}
              onChange={(e) => setNotesDraft(e.target.value)}
              placeholder="Decision maker name, budget notes, best time to call..."
              className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </section>
        </div>

        {/* Right Column: Demo Generator (Admin Only) + AI Outreach + Sequences & Timeline */}
        <div className="lg:col-span-7 space-y-6">
          {/* Demo Website Section (Admin Only) */}
          {isAdmin && (
          <section className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Globe className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    Demo Website Preview
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    14-day expiring live link · HTML kept forever
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowDemoOptions((v) => !v)}
                className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline self-start sm:self-auto cursor-pointer"
              >
                {showDemoOptions ? 'Hide template options' : 'Customize template'}
              </button>
            </div>

            {showDemoOptions && (
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Template Family
                  </label>
                  <select
                    value={selectedFamily}
                    onChange={(e) => {
                      const nextFamily = e.target.value as TemplateFamilyId;
                      setSelectedFamily(nextFamily);
                      const firstVar = Object.keys(TEMPLATE_FAMILIES[nextFamily].variants)[0];
                      setSelectedVariant(firstVar);
                      setSelectedDesignLang(
                        TEMPLATE_FAMILIES[nextFamily].variants[firstVar].designLanguage
                      );
                    }}
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    {Object.values(TEMPLATE_FAMILIES).map((f) => (
                      <option key={f.family} value={f.family}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Variant
                  </label>
                  <select
                    value={selectedVariant}
                    onChange={(e) => {
                      const v = e.target.value;
                      setSelectedVariant(v);
                      const spec = familySpec.variants[v];
                      if (spec) setSelectedDesignLang(spec.designLanguage);
                    }}
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    {variantKeys.map((vk) => (
                      <option key={vk} value={vk}>
                        {familySpec.variants[vk].label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Design Language
                  </label>
                  <select
                    value={selectedDesignLang}
                    onChange={(e) =>
                      setSelectedDesignLang(e.target.value as DesignLanguageId)
                    }
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    {Object.values(DESIGN_LANGUAGES).map((dl) => (
                      <option key={dl.id} value={dl.id}>
                        {dl.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Color Palette
                  </label>
                  <select
                    value={paletteMode}
                    onChange={(e) =>
                      setPaletteMode(e.target.value as 'auto' | 'template')
                    }
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    <option value="auto">Auto (Extract Brand Colors)</option>
                    <option value="template">Template Curated Palette</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Clean Preview Host
                  </label>
                  <select
                    value={hostProvider}
                    onChange={(e) => setHostProvider(e.target.value as ExternalHostProvider)}
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    <option value="ship_page">ship.place (Random clean URL)</option>
                    <option value="here_now">here.now (Free alternative URL)</option>
                    <option value="local">Local fallback URL</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Website Language
                  </label>
                  <select
                    value={targetLanguage}
                    onChange={(e) => setTargetLanguage(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    {DEMO_LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2 pt-1 space-y-2">
                  <label className="block text-[11px] font-semibold text-slate-500">
                    Inspiration Example Link(s)
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="url"
                      value={inspirationUrlInput}
                      onChange={(e) => setInspirationUrlInput(e.target.value)}
                      placeholder="https://example.com/style"
                      className="flex-1 min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const u = inspirationUrlInput.trim();
                        if (u && inspirationUrls.length < 3) {
                          setInspirationUrls((prev) => [...prev, u]);
                          setInspirationUrlInput('');
                        }
                      }}
                      className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                    >
                      Add
                    </button>
                  </div>
                  {inspirationUrls.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {inspirationUrls.map((iu, i) => (
                        <span
                          key={i}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 text-[10px] font-mono truncate max-w-[220px]"
                        >
                          <span>{iu}</span>
                          <button
                            type="button"
                            onClick={() => setInspirationUrls((prev) => prev.filter((_, idx) => idx !== i))}
                            className="hover:text-rose-600"
                          >
                            &times;
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={enableInternetResearch}
                      onChange={(e) => setEnableInternetResearch(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>Search the internet for extra business &amp; local market details</span>
                  </label>
                </div>
              </div>
            )}

            {generatingDemo ? (
              <div className="p-5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
                {GENERATION_STEPS.map((label, idx) => (
                  <div
                    key={label}
                    className={`flex items-center gap-2.5 text-xs ${
                      idx < demoStepIdx
                        ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                        : idx === demoStepIdx
                          ? 'text-blue-600 dark:text-blue-400 font-semibold'
                          : 'text-slate-400'
                    }`}
                  >
                    {idx < demoStepIdx ? (
                      <Check className="w-4 h-4" />
                    ) : idx === demoStepIdx ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <span className="w-4 h-4 inline-block text-center">·</span>
                    )}
                    <span>{label}</span>
                  </div>
                ))}
              </div>
            ) : activeDemo ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <div className="space-y-0.5 min-w-0">
                    <div>
                      {TEMPLATE_FAMILIES[activeDemo.templateFamily]?.label} ·{' '}
                      {DESIGN_LANGUAGES[activeDemo.designLanguage]?.name}
                      {activeDemo.langCode ? ` · ${activeDemo.langCode.toUpperCase()}` : ''} ·{' '}
                      <span className="font-mono tabular-nums">
                        {activeDemo.viewCount} views
                      </span>{' '}
                      · {formatDaysRemaining(activeDemo.expiresAt)}
                    </div>
                    <div className="font-mono text-[11px] text-blue-600 dark:text-blue-400 truncate">
                      {activeDemo.url}
                    </div>
                  </div>
                </div>

                {activeDemo.researchSummary && (
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300">
                    <span className="font-semibold text-slate-800 dark:text-slate-100">Web Research Used: </span>
                    {activeDemo.researchSummary}
                  </div>
                )}

                <InteractivePreviewCanvas
                  html={activeDemo.html}
                  title={`Demo · ${lead.name}`}
                  device={previewDevice}
                  onDeviceChange={setPreviewDevice}
                  liveUrl={activeDemo.url || `/demo/${activeDemo.slug}`}
                />

                <div className="flex flex-wrap items-center gap-2">
                  {activeDemo.status === 'expired' || activeDemo.expiresAt < Date.now() ? (
                    <button
                      type="button"
                      onClick={handleRehostDemo}
                      className="min-h-[42px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Host Again (14d)</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard.writeText(activeDemo.url);
                          setCopiedDemoUrl(true);
                          setTimeout(() => setCopiedDemoUrl(false), 1800);
                        }}
                        className="min-h-[42px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {copiedDemoUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedDemoUrl ? 'Copied Link' : 'Copy Live Link'}</span>
                      </button>
                      <a
                        href={activeDemo.url || `/demo/${activeDemo.slug}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Open Live</span>
                      </a>
                      <button
                        type="button"
                        disabled={endingDemo}
                        onClick={handleEndDemoPreview}
                        className="min-h-[42px] px-3.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        {endingDemo ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Square className="w-3.5 h-3.5" />
                        )}
                        <span>{endingDemo ? 'Ending...' : 'End Preview'}</span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      onNavigate(`/builder?demo=${encodeURIComponent(activeDemo.slug)}`)
                    }
                    className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Edit in Studio</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadHtmlFile(`${activeDemo.slug}.html`, activeDemo.html)
                    }
                    className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>HTML</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadWebsiteBundleZip({
                        projectName: activeDemo.leadName || lead.name,
                        html: activeDemo.html,
                        customDomain: activeDemo.customDomain,
                      })
                    }
                    className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <FolderArchive className="w-3.5 h-3.5" />
                    <span>ZIP</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleGenerateDemo}
                    className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Regenerate</span>
                  </button>
                  {activeDemo.id && (
                    <button
                      type="button"
                      onClick={() => handleDeleteDemo(activeDemo.id!, activeDemo.slug)}
                      className="min-h-[42px] px-3 rounded-xl text-xs font-medium text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                    >
                      Delete Permanently
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div className="text-xs text-slate-600 dark:text-slate-400">
                  Auto-matched template: <strong className="text-slate-900 dark:text-white">{familySpec.label}</strong> ({familySpec.variants[selectedVariant]?.label}) · {DESIGN_LANGUAGES[selectedDesignLang].name}
                </div>
                <button
                  type="button"
                  onClick={handleGenerateDemo}
                  className="min-h-[44px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>Generate Demo Site</span>
                </button>
              </div>
            )}

            {demoError && (
              <div className="text-xs text-rose-600 dark:text-rose-400">{demoError}</div>
            )}
          </section>
          )}

          {/* AI Outreach Generator */}
          <section className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Cold DM &amp; Outreach Writer
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  References audit findings {isAdmin && activeDemo?.status === 'active' ? 'and attaches your live demo link' : 'and lead contact insights'}.
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl w-fit">
                {(['whatsapp', 'email', 'call'] as OutreachType[]).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setOutreachTab(tab)}
                    className={`px-3 min-h-[34px] rounded-lg text-xs font-medium capitalize cursor-pointer ${
                      outreachTab === tab
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {tab === 'call' ? 'Call Script' : tab}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Tone
                </label>
                <select
                  value={dmTone}
                  onChange={(e) => setDmTone(e.target.value as DmTone)}
                  className="w-full min-h-[36px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                >
                  {DM_TONE_OPTIONS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Length
                </label>
                <select
                  value={dmLength}
                  onChange={(e) => setDmLength(e.target.value as DmLength)}
                  className="w-full min-h-[36px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                >
                  {DM_LENGTH_OPTIONS.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  CTA Goal
                </label>
                <select
                  value={dmGoal}
                  onChange={(e) => setDmGoal(e.target.value as DmGoal)}
                  className="w-full min-h-[36px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                >
                  {DM_GOAL_OPTIONS.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => onNavigate(`/cold-dm?leadId=${lead.id}`)}
                className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open in Cold DM Studio</span>
              </button>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleInstantOutreachDraft}
                  className="min-h-[38px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5 text-amber-500" />
                  <span>Instant Smart Draft</span>
                </button>
                <button
                  type="button"
                  disabled={generatingAi}
                  onClick={handleGenerateOutreach}
                  className="min-h-[38px] px-4 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {generatingAi ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Drafting...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Generate with Gemini</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {aiError && (
              <div className="text-xs text-rose-600 dark:text-rose-400">{aiError}</div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Additional Info / Offer Context
                </label>
                <textarea
                  rows={2}
                  value={dmAdditionalInfo}
                  onChange={(e) => setDmAdditionalInfo(e.target.value)}
                  placeholder="Optional promo, pricing, turnaround time, or specific angle..."
                  className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Specialized Template / Example DM
                </label>
                <textarea
                  rows={2}
                  value={dmTemplateExample}
                  onChange={(e) => setDmTemplateExample(e.target.value)}
                  placeholder="Optional script or tone structure to mirror..."
                  className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            {outreachTab === 'email' && (
              <input
                type="text"
                value={draftSubject}
                onChange={(e) => setDraftSubject(e.target.value)}
                placeholder="Email subject line"
                className="w-full min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
              />
            )}

            <textarea
              rows={5}
              value={draftContent}
              onChange={(e) => setDraftContent(e.target.value)}
              placeholder={`Click "Generate with Gemini" or write your ${outreachTab} pitch here...`}
              className="w-full p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500"
            />

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!draftContent.trim()}
                onClick={async () => {
                  await navigator.clipboard.writeText(
                    draftSubject ? `${draftSubject}\n\n${draftContent}` : draftContent
                  );
                  setCopiedOutreach(true);
                  setTimeout(() => setCopiedOutreach(false), 1800);
                }}
                className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                {copiedOutreach ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedOutreach ? 'Copied' : 'Copy'}</span>
              </button>

              {outreachTab === 'whatsapp' && lead.phone && draftContent.trim() && (
                <a
                  href={buildWhatsAppHref(lead.phone, draftContent)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={handleLogOutreachAndSequence}
                  className="min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Send on WhatsApp</span>
                </a>
              )}

              {outreachTab === 'email' && lead.email && draftContent.trim() && (
                <a
                  href={`mailto:${encodeURIComponent(lead.email)}?subject=${encodeURIComponent(
                    draftSubject
                  )}&body=${encodeURIComponent(draftContent)}`}
                  onClick={handleLogOutreachAndSequence}
                  className="min-h-[42px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>Open Email App</span>
                </a>
              )}

              <button
                type="button"
                disabled={!draftContent.trim()}
                onClick={handleLogOutreachAndSequence}
                className="ml-auto min-h-[42px] px-4 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                Log Sent & Schedule Follow-up
              </button>
            </div>
          </section>

          {/* Sequences & Outreach Timeline */}
          {(sequences.length > 0 || outreachHistory.length > 0) && (
            <section className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-5">
              {sequences.length > 0 && (
                <div className="space-y-3">
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    Follow-up Sequence
                  </h3>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                    {sequences.map((seq) => (
                      <div key={seq.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                            Step {seq.step + 1} · {formatShortDate(seq.dueAt)} ·{' '}
                            <span className="capitalize">{seq.status}</span>
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                            {seq.content}
                          </p>
                        </div>
                        {seq.status === 'pending' && seq.id && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            {lead.phone && (
                              <a
                                href={buildWhatsAppHref(lead.phone, seq.content)}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={() =>
                                  db.sequences.update(seq.id!, {
                                    status: 'sent',
                                    sentAt: Date.now(),
                                  })
                                }
                                className="min-h-[34px] px-3 rounded-lg bg-emerald-600 text-white text-xs font-semibold inline-flex items-center"
                              >
                                Send
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                db.sequences.update(seq.id!, {
                                  status: 'sent',
                                  sentAt: Date.now(),
                                })
                              }
                              className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs cursor-pointer"
                            >
                              Done
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                db.sequences.update(seq.id!, { status: 'skipped' })
                              }
                              className="min-h-[34px] px-2.5 rounded-lg text-xs text-slate-500 cursor-pointer"
                            >
                              Skip
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {outreachHistory.length > 0 && (
                <div className="space-y-3">
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    Outreach Timeline
                  </h3>
                  <div className="space-y-2.5">
                    {outreachHistory.map((item) => (
                      <div
                        key={item.id}
                        className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800"
                      >
                        <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
                          <span className="font-semibold uppercase tracking-wide">{item.type}</span>
                          <span className="font-mono tabular-nums">{formatShortDate(item.createdAt)}</span>
                        </div>
                        <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                          {item.content}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
