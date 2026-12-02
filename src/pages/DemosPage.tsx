import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FolderArchive,
  Globe,
  ImagePlus,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { db, getUserSettings, useDexieQuery } from '../lib/db';
import { categoryToTemplate, TEMPLATE_FAMILIES } from '../lib/demo-templates';
import { DESIGN_LANGUAGES } from '../lib/design-languages';
import { apiFetch } from '../lib/session';
import {
  downloadHtmlFile,
  downloadWebsiteBundleZip,
  formatDaysRemaining,
} from '../lib/format';
import type {
  BrandColorsConfig,
  DemoSite,
  DesignLanguageId,
  ExternalHostProvider,
  NamedBuilderImage,
  TemplateFamilyId,
} from '../lib/types';
import {
  InteractivePreviewCanvas,
  type PreviewDeviceMode,
} from '../components/InteractivePreviewCanvas';
import { LANGUAGE_LABELS } from '../lib/preview-sanitize';

interface DemosPageProps {
  onNavigate: (path: string) => void;
  initialOpenBuilder?: boolean;
}

const DEMO_LANGUAGES = Object.entries(LANGUAGE_LABELS).map(([code, label]) => ({
  code,
  label,
}));

const GENERATION_STEPS = [
  'Researching business details online & brand palette',
  'Writing multi-page localized copy',
  'Building responsive 5-page website',
  'Publishing clean random preview link',
];

async function compressImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported image format'));
      img.onload = () => {
        const maxDim = 1200;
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
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function DemosPage({ onNavigate, initialOpenBuilder = false }: DemosPageProps) {
  const { data: demos = [], loading } = useDexieQuery(
    () => db.demos.orderBy('createdAt').reverse().toArray(),
    []
  );

  const [filter, setFilter] = useState<'active' | 'expired' | 'all'>('active');
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);
  const [previewDemo, setPreviewDemo] = useState<DemoSite | null>(null);
  const [previewDevice, setPreviewDevice] = useState<PreviewDeviceMode>('desktop');
  const [confirmDeleteSlug, setConfirmDeleteSlug] = useState<string | null>(null);
  const [rehostingSlug, setRehostingSlug] = useState<string | null>(null);
  const [endingSlug, setEndingSlug] = useState<string | null>(null);

  // Custom Demo Builder state (no lead required)
  const [showBuilder, setShowBuilder] = useState(initialOpenBuilder);

  useEffect(() => {
    if (initialOpenBuilder) {
      setShowBuilder(true);
    }
  }, [initialOpenBuilder]);
  const [bizName, setBizName] = useState('');
  const [bizCategory, setBizCategory] = useState('restaurant');
  const [bizCity, setBizCity] = useState('');
  const [bizPhone, setBizPhone] = useState('');
  const [bizEmail, setBizEmail] = useState('');
  const [bizHours, setBizHours] = useState('');
  const [bizAddress, setBizAddress] = useState('');
  const [bizWebsite, setBizWebsite] = useState('');
  const [customPrompt, setCustomPrompt] = useState('');
  const [customPages, setCustomPages] = useState<string[]>([
    'Home',
    'Services',
    'About',
    'Gallery',
    'Contact',
  ]);
  const [customPageInput, setCustomPageInput] = useState('');
  const [brandColors, setBrandColors] = useState<BrandColorsConfig>({});
  const [namedImages, setNamedImages] = useState<NamedBuilderImage[]>([]);
  const [imageUrlInput, setImageUrlInput] = useState('');
  const [imageLabelInput, setImageLabelInput] = useState('');
  const [imageRoleInput, setImageRoleInput] = useState<NamedBuilderImage['role']>('hero');

  const [selectedFamily, setSelectedFamily] = useState<TemplateFamilyId>('restaurant');
  const [selectedVariant, setSelectedVariant] = useState<string>('casual');
  const [selectedDesignLang, setSelectedDesignLang] = useState<DesignLanguageId>('warm_organic');
  const [paletteMode, setPaletteMode] = useState<'auto' | 'template'>('auto');
  const [hostProvider, setHostProvider] = useState<ExternalHostProvider>('ship_page');
  const [targetLanguage, setTargetLanguage] = useState<string>('auto');
  const [enableInternetResearch, setEnableInternetResearch] = useState<boolean>(true);
  const [inspirationUrlInput, setInspirationUrlInput] = useState<string>('');
  const [inspirationUrls, setInspirationUrls] = useState<string[]>([]);

  const [generating, setGenerating] = useState(false);
  const [genStepIdx, setGenStepIdx] = useState(0);
  const [genError, setGenError] = useState<string | null>(null);

  const visible = demos.filter((d) => {
    if (d.status === 'deleted') return false;
    if (filter === 'all') return true;
    return d.status === filter;
  });

  // Sync live view counts from server KV
  useEffect(() => {
    const active = demos.filter((d) => d.status === 'active' && d.id);
    active.forEach((d) => {
      apiFetch(`/api/demo/${d.slug}/stats`)
        .then((r) => r.json())
        .then((data) => {
          if (typeof data.views === 'number' && data.views !== d.viewCount) {
            db.demos.update(d.id!, { viewCount: data.views });
          }
          if (data.active === false && d.expiresAt < Date.now()) {
            db.demos.update(d.id!, { status: 'expired' });
          }
        })
        .catch(() => {});
    });
  }, [demos.length]);

  const handleCategoryChange = (cat: string) => {
    setBizCategory(cat);
    const matched = categoryToTemplate(cat);
    setSelectedFamily(matched.family);
    setSelectedVariant(matched.variant);
    const vSpec = TEMPLATE_FAMILIES[matched.family]?.variants[matched.variant];
    if (vSpec) setSelectedDesignLang(vSpec.designLanguage);
  };

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const remainingSlots = Math.max(0, 6 - namedImages.length);
    const toProcess = files.slice(0, remainingSlots);
    const compressed = await Promise.all(toProcess.map(compressImageFile));
    setNamedImages((prev) => [
      ...prev,
      ...compressed.map((url, idx) => {
        const cleanName = toProcess[idx]?.name?.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim();
        const isFirst = prev.length === 0 && idx === 0;
        return {
          id: `dimg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          url,
          label: cleanName || (isFirst ? 'Hero Banner' : `Gallery Photo ${prev.length + idx + 1}`),
          role: (isFirst ? 'hero' : 'gallery') as NamedBuilderImage['role'],
        };
      }),
    ]);
    e.target.value = '';
  };

  const handleAddImageUrl = () => {
    const trimmed = imageUrlInput.trim();
    if (!trimmed || namedImages.length >= 6) return;
    setNamedImages((prev) => [
      ...prev,
      {
        id: `dimg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        url: trimmed,
        label: imageLabelInput.trim() || `Photo ${prev.length + 1}`,
        role: imageRoleInput,
      },
    ]);
    setImageUrlInput('');
    setImageLabelInput('');
  };

  const handleCreateCustomDemo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bizName.trim()) {
      setGenError('Business name is required.');
      return;
    }
    setGenerating(true);
    setGenError(null);
    setGenStepIdx(0);

    const stepInterval = setInterval(() => {
      setGenStepIdx((prev) => (prev < GENERATION_STEPS.length - 1 ? prev + 1 : prev));
    }, 1100);

    try {
      const settings = await getUserSettings();
      const res = await apiFetch('/api/demo/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leadData: {
            id: 0,
            name: bizName.trim(),
            category: bizCategory.trim() || 'business',
            niche: bizCategory.trim() || 'business',
            city: bizCity.trim() || 'Local',
            phone: bizPhone.trim(),
            email: bizEmail.trim(),
            openingHours: bizHours.trim(),
            address: bizAddress.trim(),
            website: bizWebsite.trim(),
          },
          auditIssues: [],
          familyId: selectedFamily,
          variantId: selectedVariant,
          designLanguage: selectedDesignLang,
          paletteMode,
          myName: settings.myName,
          agencyName: settings.agencyName,
          myWhatsApp: settings.myWhatsApp,
          myServiceDescription: settings.serviceDescription,
          customPrompt: customPrompt.trim(),
          customPages,
          brandColors,
          publicBusinessInfo: {
            phone: bizPhone.trim() || undefined,
            whatsapp: bizPhone.trim() || undefined,
            email: bizEmail.trim() || undefined,
            address: bizAddress.trim() || undefined,
            hours: bizHours.trim() || undefined,
          },
          namedImages,
          customImages: namedImages.map((n) => n.url),
          inspirationUrls,
          hostProvider,
          targetLanguage,
          enableInternetResearch,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to generate demo');

      const newId = await db.demos.add({
        leadId: 0,
        leadName: bizName.trim(),
        slug: data.slug,
        url: data.url,
        customDomain: data.customDomain,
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
        customBrief: customPrompt.trim(),
        attachedImagesCount: namedImages.length,
        createdAt: data.createdAt,
        expiresAt: data.expiresAt,
        status: 'active',
        viewCount: 0,
      });

      const created = await db.demos.get(newId);
      setFilter('active');
      setShowBuilder(false);
      setBizName('');
      setBizPhone('');
      setBizAddress('');
      setBizWebsite('');
      setCustomPrompt('');
      setNamedImages([]);
      if (created) setPreviewDemo(created);
    } catch (err) {
      setGenError(err instanceof Error ? err.message : 'Unable to generate custom demo');
    } finally {
      clearInterval(stepInterval);
      setGenerating(false);
    }
  };

  const handleCopy = async (demo: DemoSite) => {
    await navigator.clipboard.writeText(demo.url);
    setCopiedSlug(demo.slug);
    setTimeout(() => setCopiedSlug(null), 1800);
  };

  const handleRehost = async (demo: DemoSite) => {
    if (!demo.id) return;
    setRehostingSlug(demo.slug);
    try {
      const settings = await getUserSettings();
      const res = await apiFetch(`/api/demo/${demo.slug}/rehost`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          html: demo.html,
          leadId: demo.leadId,
          leadName: demo.leadName,
          family: demo.templateFamily,
          variant: demo.variant,
          myWhatsApp: settings.myWhatsApp,
          viewCount: demo.viewCount,
          customDomain: demo.customDomain,
          hostProvider: demo.hostProvider || hostProvider,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to re-host');
      await db.demos.update(demo.id, {
        status: 'active',
        expiresAt: data.expiresAt,
        url: data.url || demo.url,
        hostProvider: data.hostProvider || demo.hostProvider,
        claimUrl: data.claimUrl,
        claimToken: data.claimToken,
        externalSlug: data.externalSlug,
        externalExpiresAt: data.externalExpiresAt,
      });
      setFilter('active');
    } catch (err) {
      console.error(err);
    } finally {
      setRehostingSlug(null);
    }
  };

  const handleEndPreview = async (demo: DemoSite, closeModal = false) => {
    if (!demo.id) return;
    setEndingSlug(demo.slug);
    try {
      await apiFetch(`/api/demo/${demo.slug}/teardown`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          externalUrl: demo.url,
          hostProvider: demo.hostProvider,
          externalSlug: demo.externalSlug,
          claimToken: demo.claimToken,
          claimUrl: demo.claimUrl,
        }),
      }).catch(() => {});
      await db.demos.update(demo.id, { status: 'expired', expiresAt: Date.now() });
      if (closeModal) setPreviewDemo(null);
    } finally {
      setEndingSlug(null);
    }
  };

  const handlePermanentDelete = async (demo: DemoSite) => {
    if (!demo.id) return;
    await apiFetch(`/api/demo/${demo.slug}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        externalUrl: demo.url,
        hostProvider: demo.hostProvider,
        externalSlug: demo.externalSlug,
        claimToken: demo.claimToken,
        claimUrl: demo.claimUrl,
      }),
    }).catch(() => {});
    await db.demos.delete(demo.id);
    setConfirmDeleteSlug(null);
  };

  const familySpec = TEMPLATE_FAMILIES[selectedFamily] ?? TEMPLATE_FAMILIES.generic;
  const variantKeys = Object.keys(familySpec.variants);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Demo Sites
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Links stay live for 14 days. Re-host expired demos anytime or delete them permanently.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-semibold inline-flex items-center gap-2 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <span>&larr; Back to Dashboard</span>
          </button>

          <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-xl">
            {(['active', 'expired', 'all'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={`px-3.5 min-h-[36px] rounded-lg text-xs font-medium capitalize cursor-pointer ${
                  filter === tab
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowBuilder((v) => !v)}
            className="min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            {showBuilder ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            <span>{showBuilder ? 'Close Builder' : 'Create Custom Demo'}</span>
          </button>
        </div>
      </div>

      {/* Standalone Custom Demo Builder (No Lead Required) */}
      {showBuilder && (
        <form
          onSubmit={handleCreateCustomDemo}
          className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-5"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Create Custom Demo (No Lead Needed)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Enter what you know, attach photos, and add a creative prompt to publish a 14-day preview link.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                Business Name *
              </label>
              <input
                type="text"
                required
                value={bizName}
                onChange={(e) => setBizName(e.target.value)}
                placeholder="e.g. Bella Cucina"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                Industry / Niche
              </label>
              <input
                type="text"
                value={bizCategory}
                onChange={(e) => handleCategoryChange(e.target.value)}
                placeholder="e.g. restaurant, dentist, bakery, plumber"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                City / Area
              </label>
              <input
                type="text"
                value={bizCity}
                onChange={(e) => setBizCity(e.target.value)}
                placeholder="e.g. Lagos, London, Austin"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                Phone / WhatsApp (optional)
              </label>
              <input
                type="text"
                value={bizPhone}
                onChange={(e) => setBizPhone(e.target.value)}
                placeholder="e.g. +234 801 234 5678"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                Street Address (optional)
              </label>
              <input
                type="text"
                value={bizAddress}
                onChange={(e) => setBizAddress(e.target.value)}
                placeholder="e.g. 14 Admiralty Way, Lekki"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                Public Email (optional)
              </label>
              <input
                type="email"
                value={bizEmail}
                onChange={(e) => setBizEmail(e.target.value)}
                placeholder="hello@business.com"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                Opening Hours (optional)
              </label>
              <input
                type="text"
                value={bizHours}
                onChange={(e) => setBizHours(e.target.value)}
                placeholder="Mon-Sat 9:00 AM - 6:00 PM"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                Existing Website (optional, for brand colors)
              </label>
              <input
                type="text"
                value={bizWebsite}
                onChange={(e) => setBizWebsite(e.target.value)}
                placeholder="https://example.com"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
              />
            </div>
          </div>

          {/* Custom Pages & Brand Colors */}
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 space-y-3">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Multi-Page Structure ({customPages.length} pages) &amp; Optional Brand Colors
            </div>
            <div className="flex flex-wrap gap-1.5">
              {customPages.map((pg, idx) => (
                <span
                  key={`${pg}-${idx}`}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium"
                >
                  <span>{pg}</span>
                  {customPages.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setCustomPages((prev) => prev.filter((_, i) => i !== idx))}
                      className="opacity-70 hover:opacity-100 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </span>
              ))}
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={customPageInput}
                onChange={(e) => setCustomPageInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const clean = customPageInput.trim();
                    if (clean && !customPages.some((p) => p.toLowerCase() === clean.toLowerCase())) {
                      setCustomPages((p) => [...p, clean]);
                      setCustomPageInput('');
                    }
                  }
                }}
                placeholder="Add custom page (e.g. Menu, Pricing, Team, Reviews, Booking)..."
                className="flex-1 min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              />
              <button
                type="button"
                onClick={() => {
                  const clean = customPageInput.trim();
                  if (clean && !customPages.some((p) => p.toLowerCase() === clean.toLowerCase())) {
                    setCustomPages((p) => [...p, clean]);
                    setCustomPageInput('');
                  }
                }}
                className="min-h-[38px] px-3.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold cursor-pointer"
              >
                + Add Page
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
              {(
                [
                  ['primary', 'Primary Color'],
                  ['accent', 'Accent / CTA'],
                  ['background', 'Background'],
                  ['text', 'Body Ink'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <input
                    type="color"
                    value={brandColors[key] || (key === 'background' ? '#FFFFFF' : key === 'accent' ? '#2563EB' : '#0F172A')}
                    onChange={(e) => setBrandColors((prev) => ({ ...prev, [key]: e.target.value }))}
                    className="w-7 h-7 rounded border border-slate-200 dark:border-slate-700 cursor-pointer"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </div>

          {/* Prompt / Details */}
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
              Prompt &amp; Business Details (services, vibe, offers, story)
            </label>
            <textarea
              rows={3}
              value={customPrompt}
              onChange={(e) => setCustomPrompt(e.target.value)}
              placeholder="e.g. Family-owned bakery specializing in custom wedding cakes, sourdough loaves, and same-day delivery. Warm artisanal feel, highlight weekend brunch boxes..."
              className="w-full p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            />
          </div>

          {/* Named Attach Images */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Named Website Images ({namedImages.length}/6)
                </div>
                <div className="text-[11px] text-slate-500">
                  Name each photo &amp; tag its placement role (Hero banner vs Showcase Gallery). Leave empty to auto-fetch photos.
                </div>
              </div>
              <label className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer">
                <ImagePlus className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>Upload Photos</span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={handleFilesSelected}
                  className="hidden"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <input
                type="text"
                value={imageLabelInput}
                onChange={(e) => setImageLabelInput(e.target.value)}
                placeholder="Image name (e.g. Dining Room)"
                className="sm:col-span-4 min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
              <select
                value={imageRoleInput}
                onChange={(e) =>
                  setImageRoleInput(e.target.value as NamedBuilderImage['role'])
                }
                className="sm:col-span-2 min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              >
                <option value="hero">Hero</option>
                <option value="gallery">Gallery</option>
                <option value="product">Product</option>
                <option value="team">Team</option>
                <option value="logo">Logo</option>
              </select>
              <input
                type="url"
                value={imageUrlInput}
                onChange={(e) => setImageUrlInput(e.target.value)}
                placeholder="Or paste an image URL (https://...)"
                className="sm:col-span-4 min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
              <button
                type="button"
                onClick={handleAddImageUrl}
                className="sm:col-span-2 min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
              >
                Add URL
              </button>
            </div>

            {namedImages.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {namedImages.map((img) => (
                  <div
                    key={img.id}
                    className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 flex items-center gap-2.5"
                  >
                    <img
                      src={img.url}
                      alt={img.label}
                      className="w-14 h-12 rounded-lg object-cover shrink-0"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <input
                        type="text"
                        value={img.label}
                        onChange={(e) =>
                          setNamedImages((prev) =>
                            prev.map((p) =>
                              p.id === img.id ? { ...p, label: e.target.value } : p
                            )
                          )
                        }
                        placeholder="Photo label"
                        className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px]"
                      />
                      <select
                        value={img.role}
                        onChange={(e) =>
                          setNamedImages((prev) =>
                            prev.map((p) =>
                              p.id === img.id
                                ? { ...p, role: e.target.value as NamedBuilderImage['role'] }
                                : p
                            )
                          )
                        }
                        className="w-full px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[10px]"
                      >
                        <option value="hero">Hero Banner</option>
                        <option value="gallery">Gallery Showcase</option>
                        <option value="product">Product Feature</option>
                        <option value="team">Team / Owner</option>
                        <option value="logo">Brand Logo</option>
                      </select>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setNamedImages((prev) => prev.filter((p) => p.id !== img.id))
                      }
                      aria-label="Remove image"
                      className="w-6 h-6 rounded-lg text-slate-400 hover:text-rose-600 inline-flex items-center justify-center text-xs cursor-pointer"
                    >
                      &times;
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Hosting, Language & Research Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Clean Preview Host
              </label>
              <select
                value={hostProvider}
                onChange={(e) => setHostProvider(e.target.value as ExternalHostProvider)}
                className="w-full min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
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
                className="w-full min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              >
                {DEMO_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-end pb-1">
              <label className="inline-flex items-center gap-2 min-h-[38px] text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={enableInternetResearch}
                  onChange={(e) => setEnableInternetResearch(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>Research business online for richer multi-page copy</span>
              </label>
            </div>
          </div>

          {/* Style Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Inspiration Example Link(s)
              </label>
              <div className="flex gap-1.5">
                <input
                  type="url"
                  value={inspirationUrlInput}
                  onChange={(e) => setInspirationUrlInput(e.target.value)}
                  placeholder="https://example.com/style"
                  className="flex-1 min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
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
                  className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                >
                  Add
                </button>
              </div>
              {inspirationUrls.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {inspirationUrls.map((iu, i) => (
                    <span
                      key={i}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 text-[10px] font-mono truncate max-w-[200px]"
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
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Template Family
              </label>
              <select
                value={selectedFamily}
                onChange={(e) => {
                  const nextF = e.target.value as TemplateFamilyId;
                  setSelectedFamily(nextF);
                  const firstVar = Object.keys(TEMPLATE_FAMILIES[nextF].variants)[0];
                  setSelectedVariant(firstVar);
                  setSelectedDesignLang(
                    TEMPLATE_FAMILIES[nextF].variants[firstVar].designLanguage
                  );
                }}
                className="w-full min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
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
                className="w-full min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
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
                className="w-full min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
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
                Palette
              </label>
              <select
                value={paletteMode}
                onChange={(e) =>
                  setPaletteMode(e.target.value as 'auto' | 'template')
                }
                className="w-full min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              >
                <option value="auto">Auto (Brand if URL given)</option>
                <option value="template">Template Palette</option>
              </select>
            </div>
          </div>

          {genError && (
            <div className="text-xs text-rose-600 dark:text-rose-400">{genError}</div>
          )}

          {generating ? (
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
              {GENERATION_STEPS.map((label, idx) => (
                <div
                  key={label}
                  className={`flex items-center gap-2 text-xs ${
                    idx < genStepIdx
                      ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                      : idx === genStepIdx
                        ? 'text-blue-600 dark:text-blue-400 font-semibold'
                        : 'text-slate-400'
                  }`}
                >
                  {idx < genStepIdx ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : idx === genStepIdx ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <span className="w-3.5 text-center">·</span>
                  )}
                  <span>{label}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex justify-end">
              <button
                type="submit"
                className="min-h-[44px] px-6 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                <span>Generate &amp; Host 14-Day Demo</span>
              </button>
            </div>
          )}
        </form>
      )}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 animate-pulse">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-56 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800" />
          ))}
        </div>
      ) : visible.length === 0 ? (
        <div className="p-10 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center">
          <Globe className="w-8 h-8 text-slate-400 mx-auto mb-3" />
          <p className="text-sm text-slate-600 dark:text-slate-400">
            No {filter === 'all' ? '' : filter} demos yet. Create a custom demo above or generate one from any saved lead.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {visible.map((demo) => {
            const isExpired = demo.status === 'expired' || demo.expiresAt < Date.now();
            const isConfirmingDelete = confirmDeleteSlug === demo.slug;
            const isRehosting = rehostingSlug === demo.slug;

            return (
              <article
                key={demo.slug}
                className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    {demo.leadId > 0 ? (
                      <button
                        type="button"
                        onClick={() => onNavigate(`/leads/${demo.leadId}`)}
                        className="text-left font-display text-base font-bold text-slate-900 dark:text-white hover:text-blue-600 dark:hover:text-blue-400 truncate cursor-pointer"
                      >
                        {demo.leadName || demo.slug}
                      </button>
                    ) : (
                      <div className="font-display text-base font-bold text-slate-900 dark:text-white truncate">
                        {demo.leadName || demo.slug}
                      </div>
                    )}
                    <span
                      className={`text-xs font-semibold shrink-0 ${
                        !isExpired
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {!isExpired ? formatDaysRemaining(demo.expiresAt) : 'Expired'}
                    </span>
                  </div>

                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {demo.leadId === 0 ? 'Custom build · ' : ''}
                    {TEMPLATE_FAMILIES[demo.templateFamily]?.label} ·{' '}
                    {DESIGN_LANGUAGES[demo.designLanguage]?.name}
                  </div>

                  {demo.palette && (
                    <div className="flex items-center gap-1.5">
                      {[
                        demo.palette.primary,
                        demo.palette.accent,
                        demo.palette.surface,
                        demo.palette.text,
                      ].map((hex, i) => (
                        <span
                          key={i}
                          title={hex}
                          className="w-5 h-5 rounded-md border border-slate-200 dark:border-slate-700"
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                      <span className="text-[11px] text-slate-500 ml-1">
                        {demo.paletteSource === 'brand' ? 'Brand colors' : 'Template colors'}
                      </span>
                    </div>
                  )}

                  <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300 space-y-1">
                    <div>
                      {demo.viewCount} views
                      {demo.langCode ? ` · ${demo.langCode.toUpperCase()}` : ''}
                      {demo.attachedImagesCount ? ` · ${demo.attachedImagesCount} custom photos` : ''}
                    </div>
                    <div className="text-[11px] text-blue-600 dark:text-blue-400 truncate">
                      {demo.url}
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPreviewDemo(demo)}
                      className="min-h-[38px] px-3 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Preview</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onNavigate(`/builder?demo=${encodeURIComponent(demo.slug)}`)}
                      className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                      <span>Edit</span>
                    </button>

                    {!isExpired ? (
                      <>
                        <button
                          type="button"
                          onClick={() => handleCopy(demo)}
                          className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          {copiedSlug === demo.slug ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedSlug === demo.slug ? 'Copied' : 'Copy'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={endingSlug === demo.slug}
                          onClick={() => handleEndPreview(demo, false)}
                          title="End preview link on host"
                          className="min-h-[38px] px-2.5 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <Square className="w-3 h-3" />
                          <span>End Link</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={isRehosting}
                        onClick={() => handleRehost(demo)}
                        className="min-h-[38px] px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isRehosting ? 'animate-spin' : ''}`} />
                        <span>Host Again</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => downloadHtmlFile(`${demo.slug}.html`, demo.html)}
                      aria-label="Download HTML"
                      className="min-h-[38px] min-w-[38px] rounded-lg border border-slate-200 dark:border-slate-700 inline-flex items-center justify-center cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        downloadWebsiteBundleZip({
                          projectName: demo.leadName || demo.slug,
                          html: demo.html,
                          customDomain: demo.customDomain,
                          pageStructure: 'multipage',
                        })
                      }
                      aria-label="Download Project ZIP"
                      title="Download ZIP Bundle (Cloudflare/Vercel ready)"
                      className="min-h-[38px] min-w-[38px] rounded-lg border border-slate-200 dark:border-slate-700 inline-flex items-center justify-center cursor-pointer"
                    >
                      <FolderArchive className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    </button>

                    {isConfirmingDelete ? (
                      <div className="ml-auto flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handlePermanentDelete(demo)}
                          className="min-h-[36px] px-2.5 rounded-lg bg-rose-600 text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Confirm Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteSlug(null)}
                          className="min-h-[36px] px-2 rounded-lg text-[11px] text-slate-500 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteSlug(demo.slug)}
                        aria-label="Delete permanently"
                        className="ml-auto min-h-[38px] min-w-[38px] rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Fullscreen Preview Modal */}
      {previewDemo && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm p-4 flex items-center justify-center">
          <div className="w-full max-w-5xl h-[88vh] bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="font-display text-sm font-semibold truncate">
                {previewDemo.leadName} · {previewDemo.url}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const slug = previewDemo.slug;
                    setPreviewDemo(null);
                    onNavigate(`/builder?demo=${encodeURIComponent(slug)}`);
                  }}
                  className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Edit in Studio</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleCopy(previewDemo)}
                  className="min-h-[36px] px-3 rounded-lg bg-blue-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedSlug === previewDemo.slug ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedSlug === previewDemo.slug ? 'Copied Link' : 'Copy Link'}</span>
                </button>
                <a
                  href={previewDemo.url || `/demo/${previewDemo.slug}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open</span>
                </a>
                {previewDemo.status === 'active' && (
                  <button
                    type="button"
                    disabled={endingSlug === previewDemo.slug}
                    onClick={() => handleEndPreview(previewDemo, true)}
                    className="min-h-[36px] px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>End Preview Link &amp; Close</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPreviewDemo(null)}
                  aria-label="Hide modal"
                  className="min-h-[38px] min-w-[38px] rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-3 sm:p-4 bg-slate-50 dark:bg-slate-950">
              <InteractivePreviewCanvas
                html={previewDemo.html}
                title={previewDemo.leadName || previewDemo.slug}
                device={previewDevice}
                onDeviceChange={setPreviewDevice}
                liveUrl={previewDemo.url || `/demo/${previewDemo.slug}`}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
