import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookmarkPlus,
  Check,
  Copy,
  ImagePlus,
  Loader2,
  Mail,
  MessageCircle,
  MessageSquare,
  PhoneCall,
  Send,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';
import { db, DEFAULT_SETTINGS, getUserSettings, useDexieQuery } from '../lib/db';
import { buildWhatsAppHref } from '../lib/format';
import {
  buildAiPromptDirectives,
  type CustomSavedTemplate,
  deleteCustomDmTemplate,
  DM_GOAL_OPTIONS,
  DM_LENGTH_OPTIONS,
  DM_TONE_OPTIONS,
  type DmGoal,
  type DmLength,
  type DmTone,
  generateInstantSmartDraft,
  loadCustomDmTemplates,
  ROLE_DM_PRESETS,
  saveCustomDmTemplate,
} from '../lib/outreach-drafts';
import { apiFetch, useAuth } from '../lib/session';
import type { DemoSite, OutreachType, UserSettings } from '../lib/types';

async function compressImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported image format'));
      img.onload = () => {
        const maxDim = 1100;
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
        resolve(canvas.toDataURL('image/jpeg', 0.8));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function ColdDmPage({ onNavigate }: { onNavigate?: (path: string) => void } = {}) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const visiblePresets = useMemo(
    () => ROLE_DM_PRESETS.filter((p) => !p.adminOnly || isAdmin),
    [isAdmin]
  );

  const { data: leads = [] } = useDexieQuery(
    () => db.leads.orderBy('createdAt').reverse().toArray(),
    []
  );
  const { data: demos = [] } = useDexieQuery(
    () => (isAdmin ? db.demos.orderBy('createdAt').reverse().toArray() : Promise.resolve([] as DemoSite[])),
    [isAdmin]
  );

  const [settings, setSettings] = useState<UserSettings>(DEFAULT_SETTINGS);
  const [selectedLeadId, setSelectedLeadId] = useState('');
  const [clientName, setClientName] = useState('');
  const [clientCategory, setClientCategory] = useState('restaurant');
  const [clientCity, setClientCity] = useState('');
  const [clientWebsite, setClientWebsite] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [customHook, setCustomHook] = useState('');
  const [additionalInfo, setAdditionalInfo] = useState('');
  const [templateExample, setTemplateExample] = useState('');
  const [outreachType, setOutreachType] = useState<OutreachType>('whatsapp');
  const [tone, setTone] = useState<DmTone>('casual');
  const [length, setLength] = useState<DmLength>('short');
  const [goal, setGoal] = useState<DmGoal>('ask_permission');
  const [demoLink, setDemoLink] = useState('');
  const [attachedImages, setAttachedImages] = useState<string[]>([]);
  const [imageUrlInput, setImageUrlInput] = useState('');

  const [customTemplates, setCustomTemplates] = useState<CustomSavedTemplate[]>(() =>
    loadCustomDmTemplates()
  );
  const [savingTemplateName, setSavingTemplateName] = useState('');
  const [showSaveTpl, setShowSaveTpl] = useState(false);

  const [loading, setLoading] = useState(false);
  const [resultSubject, setResultSubject] = useState('');
  const [resultContent, setResultContent] = useState('');
  const [copied, setCopied] = useState(false);
  const [loggedMsg, setLoggedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const applyLeadFields = (lid: string, list = leads) => {
    setSelectedLeadId(lid);
    const matched = list.find((l) => String(l.id) === lid);
    if (!matched) return;
    setClientName(matched.name);
    setClientCategory(matched.category || matched.niche || 'local business');
    setClientCity(matched.city || '');
    setClientWebsite(matched.website || matched.socials?.instagram || '');
    setClientEmail(matched.email || '');
    setClientPhone(matched.phone || '');
    if (matched.audit?.issues?.length) {
      setCustomHook(matched.audit.issues.slice(0, 2).join('; '));
    } else if (!matched.website) {
      setCustomHook('No dedicated website found — Google Maps / social link only');
    } else {
      setCustomHook('');
    }
    if (isAdmin) {
      const leadDemo = demos.find(
        (d) => d.leadId === matched.id && d.status === 'active'
      );
      if (leadDemo?.url) setDemoLink(leadDemo.url);
    }
  };

  useEffect(() => {
    getUserSettings().then(setSettings).catch(() => {});
  }, []);

  // Support deep link /cold-dm?leadId=123 from LeadDetailPage
  useEffect(() => {
    if (leads.length === 0) return;
    try {
      const params = new URLSearchParams(window.location.search);
      const qLead = params.get('leadId');
      if (qLead && !selectedLeadId) {
        applyLeadFields(qLead, leads);
        window.history.replaceState({}, '', '/cold-dm');
      }
    } catch {
      // ignore
    }
  }, [leads.length, demos.length]);

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const compressed = await Promise.all(files.map(compressImageFile));
    setAttachedImages((prev) => [...prev, ...compressed]);
    e.target.value = '';
  };

  const handleAddImageUrl = () => {
    const trimmed = imageUrlInput.trim();
    if (!trimmed) return;
    setAttachedImages((prev) => [...prev, trimmed]);
    setImageUrlInput('');
  };

  const handleInstantDraft = () => {
    setError(null);
    if (!clientName.trim()) {
      setError('Client business name is required to build a personalized draft.');
      return;
    }
    const draft = generateInstantSmartDraft({
      channel: outreachType,
      tone,
      length,
      goal,
      isAdmin,
      clientName: clientName.trim(),
      category: clientCategory,
      city: clientCity,
      website: clientWebsite,
      hook: customHook,
      demoUrl: demoLink,
      myName: settings.myName,
      agencyName: settings.agencyName,
      signature: settings.signature,
      additionalInfo,
      templateExample,
    });
    setResultSubject(draft.subject);
    setResultContent(draft.content);
  };

  const handleGenerateAi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientName.trim()) {
      setError('Client business name is required.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const freshSettings = await getUserSettings();
      setSettings(freshSettings);
      const directedInfo = buildAiPromptDirectives({
        tone,
        length,
        goal,
        isAdmin,
        extra: additionalInfo,
      });

      const res = await apiFetch('/api/ai/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: outreachType,
          leadData: {
            name: clientName.trim(),
            category: clientCategory.trim(),
            city: clientCity.trim() || 'Local',
            website: clientWebsite.trim(),
          },
          auditIssues: customHook.trim()
            ? [customHook.trim()]
            : ['Outdated mobile layout & slow inquiry flow'],
          myServiceDescription: freshSettings.serviceDescription,
          myName: freshSettings.myName,
          agencyName: freshSettings.agencyName,
          demoUrl: isAdmin ? demoLink.trim() || undefined : undefined,
          attachedImages,
          additionalInfo: directedInfo,
          templateExample: templateExample.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to generate outreach');
      setResultSubject(data.subject || '');
      setResultContent(data.content || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Generation failed');
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async () => {
    const full = resultSubject
      ? `Subject: ${resultSubject}\n\n${resultContent}`
      : resultContent;
    await navigator.clipboard.writeText(full);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleLogToLeadCrm = async () => {
    if (!selectedLeadId || !resultContent.trim()) return;
    const lid = Number(selectedLeadId);
    const matched = leads.find((l) => l.id === lid);
    if (!matched) return;
    const now = Date.now();
    const content = resultSubject
      ? `Subject: ${resultSubject}\n\n${resultContent}`
      : resultContent;
    await db.outreach.add({
      leadId: lid,
      type: outreachType,
      content,
      createdAt: now,
    });
    await db.leads.update(lid, {
      lastContactAt: now,
      status: matched.status === 'new' ? 'contacted' : matched.status,
      nextFollowUpAt: now + 3 * 24 * 60 * 60 * 1000,
    });
    setLoggedMsg(`Saved to ${matched.name}'s timeline & queued follow-up in 3 days.`);
    setTimeout(() => setLoggedMsg(null), 4000);
  };

  const handleSaveCustomTemplate = () => {
    const sourceText = templateExample.trim() || resultContent.trim();
    if (!sourceText) return;
    const updated = saveCustomDmTemplate(
      savingTemplateName.trim() || 'Saved Outreach Script',
      sourceText
    );
    setCustomTemplates(updated);
    setSavingTemplateName('');
    setShowSaveTpl(false);
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Cold DM &amp; Outreach Studio
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            {isAdmin
              ? 'Pull in saved CRM leads & demo links, pick tone/length, generate instant smart drafts offline or rich Gemini multimodal scripts, and send right away.'
              : 'Pick any saved CRM lead, choose tone & CTA goal, build instant zero-wait DMs or Gemini scripts, and log outreach straight back to the lead timeline.'}
          </p>
        </div>
        {onNavigate && (
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="min-h-[38px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Dashboard</span>
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Form */}
        <form
          onSubmit={handleGenerateAi}
          className="lg:col-span-6 p-5 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
        >
          {/* Lead & Demo Quick Fillers */}
          {(leads.length > 0 || (isAdmin && demos.length > 0)) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              {leads.length > 0 && (
                <div className={isAdmin && demos.length > 0 ? '' : 'sm:col-span-2'}>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Auto-fill from CRM Lead
                  </label>
                  <select
                    value={selectedLeadId}
                    onChange={(e) => applyLeadFields(e.target.value)}
                    className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    <option value="">Manual entry / Custom business</option>
                    {leads.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name} ({l.city} · {l.status})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {isAdmin && demos.length > 0 && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Attach Saved Demo Site
                  </label>
                  <select
                    value={demos.find((d) => d.url === demoLink)?.id || ''}
                    onChange={(e) => {
                      const d = demos.find((item) => String(item.id) === e.target.value);
                      if (d) setDemoLink(d.url);
                    }}
                    className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    <option value="">Select Demo Link...</option>
                    {demos
                      .filter((d) => d.status === 'active')
                      .map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.leadName || d.slug}
                        </option>
                      ))}
                  </select>
                </div>
              )}
            </div>
          )}

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                Client Business Name *
              </label>
              <input
                type="text"
                required
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="e.g. Urban Bistro"
                className="w-full min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                  Category / Niche
                </label>
                <input
                  type="text"
                  value={clientCategory}
                  onChange={(e) => setClientCategory(e.target.value)}
                  placeholder="e.g. restaurant, dental, gym"
                  className="w-full min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                  City / Location
                </label>
                <input
                  type="text"
                  value={clientCity}
                  onChange={(e) => setClientCity(e.target.value)}
                  placeholder="e.g. Paris, London"
                  className="w-full min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                  Website / Social URL
                </label>
                <input
                  type="text"
                  value={clientWebsite}
                  onChange={(e) => setClientWebsite(e.target.value)}
                  placeholder="https://... or @ig"
                  className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                  WhatsApp / Phone
                </label>
                <input
                  type="text"
                  value={clientPhone}
                  onChange={(e) => setClientPhone(e.target.value)}
                  placeholder="+44..."
                  className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                  Email (optional)
                </label>
                <input
                  type="email"
                  value={clientEmail}
                  onChange={(e) => setClientEmail(e.target.value)}
                  placeholder="owner@business.com"
                  className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                Specific Audit Issue or Hook
              </label>
              <input
                type="text"
                value={customHook}
                onChange={(e) => setCustomHook(e.target.value)}
                placeholder="e.g. No mobile viewport, slow load speed, Instagram-only"
                className="w-full min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
              />
            </div>

            {isAdmin && (
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                  Demo Preview Link (Admin)
                </label>
                <input
                  type="url"
                  value={demoLink}
                  onChange={(e) => setDemoLink(e.target.value)}
                  placeholder="https://your-preview.ship.place"
                  className="w-full min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
                />
              </div>
            )}

            {/* Tone, Length, CTA Goal Controls */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Tone
                </label>
                <select
                  value={tone}
                  onChange={(e) => setTone(e.target.value as DmTone)}
                  className="w-full min-h-[38px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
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
                  value={length}
                  onChange={(e) => setLength(e.target.value as DmLength)}
                  className="w-full min-h-[38px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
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
                  value={goal}
                  onChange={(e) => setGoal(e.target.value as DmGoal)}
                  className="w-full min-h-[38px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                >
                  {DM_GOAL_OPTIONS.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Additional Info */}
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                Offer Context / Visual Notes (optional)
              </label>
              <textarea
                rows={2}
                value={additionalInfo}
                onChange={(e) => setAdditionalInfo(e.target.value)}
                placeholder="Pricing deal, turnaround time, recent promotion spotted on IG, or custom angle..."
                className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs leading-relaxed"
              />
            </div>

            {/* Role-Tailored Presets + Saved Custom Templates */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400">
                  Script Presets &amp; Example Structure
                </label>
                <button
                  type="button"
                  onClick={() => setShowSaveTpl((v) => !v)}
                  className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <BookmarkPlus className="w-3.5 h-3.5" />
                  <span>Save Custom Script</span>
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {visiblePresets.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      setTemplateExample(preset.text);
                      if (preset.channelHint) setOutreachType(preset.channelHint);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
                  >
                    {preset.label}
                  </button>
                ))}
                {customTemplates.map((tpl) => (
                  <span
                    key={tpl.id}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 text-[11px] font-medium text-blue-700 dark:text-blue-300"
                  >
                    <button
                      type="button"
                      onClick={() => setTemplateExample(tpl.text)}
                      className="cursor-pointer hover:underline"
                    >
                      {tpl.label}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCustomTemplates(deleteCustomDmTemplate(tpl.id))}
                      aria-label={`Delete ${tpl.label}`}
                      className="text-blue-500 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>

              {showSaveTpl && (
                <div className="flex gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <input
                    type="text"
                    value={savingTemplateName}
                    onChange={(e) => setSavingTemplateName(e.target.value)}
                    placeholder="Preset name (e.g. Clinic Follow-Up)"
                    className="flex-1 min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                  <button
                    type="button"
                    onClick={handleSaveCustomTemplate}
                    className="min-h-[34px] px-3 rounded-lg bg-blue-600 text-white text-xs font-semibold cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              )}

              <textarea
                rows={3}
                value={templateExample}
                onChange={(e) => setTemplateExample(e.target.value)}
                placeholder="Paste any winning DM, email, or call script (supports [Business], [City], [Category], [Hook])..."
                className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs leading-relaxed"
              />
            </div>

            {/* Unlimited Multimodal Image References */}
            <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Reference Screenshots ({attachedImages.length} attached · optional)
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Storefront, Instagram feed, menu, or website screenshots for AI visual cues.
                  </div>
                </div>
                <label className="min-h-[34px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                  <ImagePlus className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Upload</span>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handleFilesSelected}
                    className="hidden"
                  />
                </label>
              </div>

              <div className="flex gap-2">
                <input
                  type="url"
                  value={imageUrlInput}
                  onChange={(e) => setImageUrlInput(e.target.value)}
                  placeholder="Or paste image URL (https://...)"
                  className="flex-1 min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
                <button
                  type="button"
                  onClick={handleAddImageUrl}
                  className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                >
                  Add
                </button>
              </div>

              {attachedImages.length > 0 && (
                <div className="grid grid-cols-4 sm:grid-cols-6 gap-2 pt-1 max-h-40 overflow-y-auto">
                  {attachedImages.map((src, idx) => (
                    <div
                      key={idx}
                      className="relative aspect-square rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100"
                    >
                      <img src={src} alt={`Ref ${idx + 1}`} className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() =>
                          setAttachedImages((prev) => prev.filter((_, i) => i !== idx))
                        }
                        aria-label="Remove image"
                        className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/70 text-white inline-flex items-center justify-center text-[10px] cursor-pointer"
                      >
                        &times;
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                Outreach Channel
              </label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { type: 'whatsapp' as OutreachType, label: 'WhatsApp / DM', icon: MessageSquare },
                  { type: 'email' as OutreachType, label: 'Cold Email', icon: Mail },
                  { type: 'call' as OutreachType, label: 'Cold Call', icon: PhoneCall },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.type}
                      type="button"
                      onClick={() => setOutreachType(item.type)}
                      className={`min-h-[40px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer ${
                        outreachType === item.type
                          ? 'bg-blue-50 border-blue-600 text-blue-700 dark:bg-blue-950/60 dark:border-blue-500 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {error && <div className="text-xs text-rose-600 dark:text-rose-400">{error}</div>}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              onClick={handleInstantDraft}
              className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-900 dark:text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Zap className="w-4 h-4 text-amber-500" />
              <span>Instant Smart Draft</span>
            </button>
            <button
              type="submit"
              disabled={loading}
              className="min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              <span>{loading ? 'Generating...' : 'Generate with AI'}</span>
            </button>
          </div>
        </form>

        {/* Editable Output & Direct Dispatch */}
        <div className="lg:col-span-6 p-5 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between min-h-[540px] space-y-4">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Outreach Editor &amp; Dispatch
                </h2>
                <div className="text-[11px] text-slate-500 tabular-nums">
                  {resultContent ? `${resultContent.length} chars · editable live` : 'Ready to draft'}
                </div>
              </div>
              {resultContent && (
                <button
                  type="button"
                  onClick={handleCopy}
                  className="min-h-[36px] px-3 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'Copied' : 'Copy Text'}</span>
                </button>
              )}
            </div>

            {loggedMsg && (
              <div className="px-3.5 py-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300 font-medium">
                {loggedMsg}
              </div>
            )}

            {!resultContent && !resultSubject ? (
              <div className="py-20 text-center space-y-2 text-slate-400 text-sm">
                <p>
                  Pick a CRM lead (or type client details), choose tone &amp; goal, then click{' '}
                  <strong className="text-slate-600 dark:text-slate-300">Instant Smart Draft</strong>{' '}
                  for zero-wait copy or <strong className="text-slate-600 dark:text-slate-300">Generate with AI</strong>.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {(outreachType === 'email' || resultSubject) && (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                      Subject Line
                    </label>
                    <input
                      type="text"
                      value={resultSubject}
                      onChange={(e) => setResultSubject(e.target.value)}
                      placeholder={`Quick note for ${clientName || 'your business'}`}
                      className="w-full min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-semibold text-slate-900 dark:text-white"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Message Body (edit freely before sending)
                  </label>
                  <textarea
                    rows={12}
                    value={resultContent}
                    onChange={(e) => setResultContent(e.target.value)}
                    className="w-full p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm leading-relaxed text-slate-800 dark:text-slate-200"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {clientPhone.trim() && (
                    <a
                      href={buildWhatsAppHref(clientPhone.trim(), resultContent)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        if (selectedLeadId) handleLogToLeadCrm();
                      }}
                      className="min-h-[38px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>Send on WhatsApp</span>
                    </a>
                  )}

                  {(outreachType === 'email' || clientEmail.trim()) && (
                    <a
                      href={`mailto:${encodeURIComponent(clientEmail.trim())}?subject=${encodeURIComponent(
                        resultSubject || `Quick note for ${clientName || 'your business'}`
                      )}&body=${encodeURIComponent(resultContent)}`}
                      onClick={() => {
                        if (selectedLeadId) handleLogToLeadCrm();
                      }}
                      className="min-h-[38px] px-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Mail className="w-3.5 h-3.5" />
                      <span>Open in Mail App</span>
                    </a>
                  )}

                  {selectedLeadId && (
                    <button
                      type="button"
                      onClick={handleLogToLeadCrm}
                      className="min-h-[38px] px-3.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Save &amp; Log to CRM</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500">
            Tip: Use <strong className="text-slate-700 dark:text-slate-300">Instant Smart Draft</strong> to produce high-converting copy in 0ms, or attach IG/Maps screenshots and let Gemini customize visual details.
          </div>
        </div>
      </div>
    </div>
  );
}
