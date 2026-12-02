import React, { useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  ImagePlus,
  Mail,
  MessageSquare,
  PhoneCall,
  Sparkles,
} from 'lucide-react';
import { getUserSettings } from '../lib/db';
import { apiFetch, useAuth } from '../lib/session';
import type { OutreachType } from '../lib/types';

const DM_TEMPLATE_PRESETS = [
  {
    label: 'Preview Built Hook',
    adminOnly: true,
    text: `Hey [Name] team — spotted your work on Instagram and noticed your booking flow drops off on mobile. I actually put together a fast preview site showing your photos + WhatsApp booking button so local customers can book in 2 taps. Want me to send the link over?`,
  },
  {
    label: 'Instagram-Only Upgrade',
    adminOnly: false,
    text: `Hi [Name], love the dishes/work you're posting! Right now Google searchers in [City] can only find a social link instead of a proper site with your services & hours. Happy to walk through the 2 quick fixes that bring in more direct local calls?`,
  },
  {
    label: 'Audit Value Hook',
    adminOnly: false,
    text: `Hey [Name] — noticed customers searching for ${'[Business]'} in [City] don't have a clear one-tap WhatsApp/call booking option yet. Mind if I share the 3 quick wins I spotted on your local profile?`,
  },
  {
    label: 'Direct Offer + Turnaround',
    adminOnly: true,
    text: `Hey [Name] — Joseph from PrimeWeb Designs here. Built a cleaner mobile homepage idea for [Business] in [City] focusing on faster inquiries and Google Maps visibility. Zero obligation — okay if I drop the live preview link here?`,
  },
];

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
  const visiblePresets = DM_TEMPLATE_PRESETS.filter((p) => !p.adminOnly || isAdmin);

  const [clientName, setClientName] = useState('');
  const [clientCategory, setClientCategory] = useState('restaurant');
  const [clientCity, setClientCity] = useState('');
  const [clientWebsite, setClientWebsite] = useState('');
  const [customHook, setCustomHook] = useState('');
  const [additionalInfo, setAdditionalInfo] = useState('');
  const [templateExample, setTemplateExample] = useState('');
  const [outreachType, setOutreachType] = useState<OutreachType>('whatsapp');
  const [demoLink, setDemoLink] = useState('');
  const [attachedImages, setAttachedImages] = useState<string[]>([]);
  const [imageUrlInput, setImageUrlInput] = useState('');

  const [loading, setLoading] = useState(false);
  const [resultSubject, setResultSubject] = useState('');
  const [resultContent, setResultContent] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientName.trim()) {
      setError('Client business name is required.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const settings = await getUserSettings();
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
            : ['Outdated mobile layout & slow page speed'],
          myServiceDescription: settings.serviceDescription,
          myName: settings.myName,
          agencyName: settings.agencyName,
          demoUrl: isAdmin ? demoLink.trim() || undefined : undefined,
          attachedImages,
          additionalInfo: additionalInfo.trim() || undefined,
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

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Custom Cold DM &amp; Outreach Generator
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Attach unlimited business screenshots or photos, add offer context &amp; custom script examples, and craft original outreach for DM, email, or cold calls.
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
          onSubmit={handleGenerate}
          className="lg:col-span-6 p-5 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
        >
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
                className="w-full min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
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
                  className="w-full min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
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
                  className="w-full min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                Client Website or Social URL (optional)
              </label>
              <input
                type="text"
                value={clientWebsite}
                onChange={(e) => setClientWebsite(e.target.value)}
                placeholder="https://example.com or @instagram_handle"
                className="w-full min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                Specific Audit Issue or Hook (optional)
              </label>
              <input
                type="text"
                value={customHook}
                onChange={(e) => setCustomHook(e.target.value)}
                placeholder="e.g. No mobile viewport, slow load speed, Instagram-only"
                className="w-full min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
              />
            </div>

            {isAdmin && (
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                  Demo Preview Link (optional)
                </label>
                <input
                  type="url"
                  value={demoLink}
                  onChange={(e) => setDemoLink(e.target.value)}
                  placeholder="https://your-preview.ship.place"
                  className="w-full min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                />
              </div>
            )}

            {/* Additional Info & Offer Details */}
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                Additional Info / Offer Context (optional)
              </label>
              <textarea
                rows={2}
                value={additionalInfo}
                onChange={(e) => setAdditionalInfo(e.target.value)}
                placeholder="Pricing deal, 7-day turnaround, specific feature you noticed on their IG/Google Maps, or offer terms..."
                className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs leading-relaxed"
              />
            </div>

            {/* Specialized Template / Style Example */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400">
                  Specialized Template or Example DM (optional)
                </label>
                <div className="flex flex-wrap gap-1">
                  {visiblePresets.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setTemplateExample(preset.text)}
                      className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[10px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
              <textarea
                rows={3}
                value={templateExample}
                onChange={(e) => setTemplateExample(e.target.value)}
                placeholder="Paste a winning DM, email, or call script structure for Gemini to mirror & adapt uniquely..."
                className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs leading-relaxed"
              />
            </div>

            {/* Unlimited Multimodal Image References */}
            <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Attach Reference Images ({attachedImages.length} attached · unlimited)
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Add screenshots of their storefront, IG feed, website, or menu for deeply visual customization.
                  </div>
                </div>
                <label className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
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
                  className="flex-1 min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
                <button
                  type="button"
                  onClick={handleAddImageUrl}
                  className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                >
                  Add
                </button>
              </div>

              {attachedImages.length > 0 && (
                <div className="grid grid-cols-4 sm:grid-cols-6 gap-2 pt-1 max-h-48 overflow-y-auto">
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

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            <Sparkles className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>Generate Custom Outreach</span>
          </button>
        </form>

        {/* Output */}
        <div className="lg:col-span-6 p-5 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between min-h-[480px]">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Generated Message
              </h2>
              {resultContent && (
                <button
                  type="button"
                  onClick={handleCopy}
                  className="min-h-[36px] px-3 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
              )}
            </div>

            {!resultContent ? (
              <div className="py-20 text-center text-slate-400 text-sm">
                Fill in client details, attach any number of screenshots/photos, add a template example if desired, and click generate.
              </div>
            ) : (
              <div className="space-y-3">
                {resultSubject && (
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-semibold">
                    <span className="text-slate-500 mr-2">Subject:</span>
                    <span className="text-slate-900 dark:text-white">{resultSubject}</span>
                  </div>
                )}
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm whitespace-pre-wrap leading-relaxed text-slate-800 dark:text-slate-200 font-sans">
                  {resultContent}
                </div>
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500">
            Tip: Attaching a screenshot of their Instagram or Google Maps listing plus a specialized example lets Gemini mirror your voice and cite real visual cues.
          </div>
        </div>
      </div>
    </div>
  );
}
