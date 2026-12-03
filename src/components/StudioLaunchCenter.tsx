import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Download,
  FolderArchive,
  Loader2,
  Rocket,
  SearchCheck,
  XCircle,
} from 'lucide-react';
import { db } from '../lib/db';
import { downloadHtmlFile, downloadWebsiteBundleZip } from '../lib/format';
import {
  buildSvgFaviconDataUrl,
  buildSvgFaviconMarkup,
  generateLocalBusinessJsonLd,
  generateRobotsTxt,
  generateSitemapXml,
  injectSeoPackageIntoHtml,
  runStudioLaunchQa,
  type SeoConfigInput,
} from '../lib/studio-seo';
import type { BackendGuideData, CodeStackId, Lead } from '../lib/types';

interface StudioLaunchCenterProps {
  projectId?: number | null;
  projectName: string;
  html: string;
  customPages: string[];
  codeStack: CodeStackId;
  backendGuide?: BackendGuideData;
  linkedLead?: Lead | null;
  onCommitHtml: (nextHtml: string, summary: string) => Promise<void> | void;
  onNavigate: (path: string) => void;
}

export function StudioLaunchCenter({
  projectId,
  projectName,
  html,
  customPages,
  codeStack,
  backendGuide,
  linkedLead,
  onCommitHtml,
  onNavigate,
}: StudioLaunchCenterProps) {
  const safeDefaultSlug =
    (projectName || 'client-site')
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'client-site';

  const initialsDefault = (projectName || 'PW')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

  const [seoTitle, setSeoTitle] = useState(
    projectName ? `${projectName} · Official Website` : 'Official Business Website'
  );
  const [seoDesc, setSeoDesc] = useState(
    linkedLead
      ? `${linkedLead.name} in ${linkedLead.city} — fast service, local reviews, and direct booking.`
      : `Modern, fast website for ${projectName || 'your business'}.`
  );
  const [customDomain, setCustomDomain] = useState('');
  const [faviconInitials, setFaviconInitials] = useState(initialsDefault || 'PW');
  const [faviconBg, setFaviconBg] = useState('#0f172a');
  const [faviconFg, setFaviconFg] = useState('#ffffff');
  const [schemaPhone, setSchemaPhone] = useState(linkedLead?.phone || '');
  const [schemaCity, setSchemaCity] = useState(linkedLead?.city || '');
  const [schemaAddress, setSchemaAddress] = useState(linkedLead?.address || '');

  const [applyingSeo, setApplyingSeo] = useState(false);
  const [monitorAdded, setMonitorAdded] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const qaChecks = useMemo(() => runStudioLaunchQa(html), [html]);
  const passCount = qaChecks.filter((c) => c.status === 'pass').length;

  const seoConfig: SeoConfigInput = {
    title: seoTitle,
    description: seoDesc,
    customDomain,
    faviconInitials,
    faviconBg,
    faviconFg,
    schemaBusinessName: projectName || linkedLead?.name || 'Local Business',
    schemaCategory: linkedLead?.category || 'LocalBusiness',
    schemaPhone,
    schemaAddress,
    schemaCity,
  };

  const robotsTxt = useMemo(() => generateRobotsTxt(customDomain), [customDomain]);
  const sitemapXml = useMemo(
    () => generateSitemapXml(customDomain, customPages),
    [customDomain, customPages]
  );
  const faviconSvg = useMemo(
    () => buildSvgFaviconMarkup(faviconInitials, faviconBg, faviconFg),
    [faviconInitials, faviconBg, faviconFg]
  );
  const faviconDataUrl = useMemo(
    () => buildSvgFaviconDataUrl(faviconInitials, faviconBg, faviconFg),
    [faviconInitials, faviconBg, faviconFg]
  );

  const handleInjectSeo = async () => {
    setApplyingSeo(true);
    try {
      const updatedHtml = injectSeoPackageIntoHtml(html, seoConfig);
      await onCommitHtml(updatedHtml, 'Injected SEO meta, OpenGraph, SVG favicon & JSON-LD Schema');
      setNotice('SEO metadata, OpenGraph tags, SVG favicon, and JSON-LD schema injected into site.');
    } finally {
      setApplyingSeo(false);
    }
  };

  const downloadTextFile = (filename: string, content: string, mime = 'text/plain') => {
    const blob = new Blob([content], { type: `${mime};charset=utf-8;` });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleAddDomainToMonitor = async () => {
    const domainTrimmed = customDomain.trim();
    if (!domainTrimmed) return;
    const normalized = /^https?:\/\//i.test(domainTrimmed)
      ? domainTrimmed
      : `https://${domainTrimmed}`;
    await db.monitoredSites.add({
      leadId: linkedLead?.id ?? null,
      projectId: projectId ?? null,
      clientName: projectName || linkedLead?.name || 'Client Site',
      url: normalized,
      carePlan: 'Standard Care',
      status: 'unchecked',
      createdAt: Date.now(),
    });
    setMonitorAdded(true);
  };

  return (
    <div className="space-y-6">
      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      )}

      {/* 1. Automated Pre-Launch QA Checklist */}
      <section className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <SearchCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Pre-Launch QA &amp; SEO Audit
            </h2>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
            {passCount}/{qaChecks.length} checks passing
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {qaChecks.map((check) => (
            <div
              key={check.id}
              className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1"
            >
              <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                <span className="text-slate-900 dark:text-white">{check.label}</span>
                {check.status === 'pass' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : check.status === 'warn' ? (
                  <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                ) : (
                  <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                {check.detail}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* 2. SEO, OpenGraph, Favicon & Schema Builder */}
      <section className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              SEO, Favicon, OpenGraph &amp; Schema Injector
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Inject clean search metadata, social share cards, SVG favicon, and LocalBusiness JSON-LD into your build.
            </p>
          </div>
          <button
            type="button"
            disabled={applyingSeo}
            onClick={handleInjectSeo}
            className="min-h-[40px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
          >
            {applyingSeo ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Rocket className="w-3.5 h-3.5" />}
            <span>Inject SEO &amp; Favicon Into Site</span>
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  SEO Page Title
                </label>
                <input
                  type="text"
                  value={seoTitle}
                  onChange={(e) => setSeoTitle(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Production Domain (for Canonical &amp; Sitemap)
                </label>
                <input
                  type="text"
                  value={customDomain}
                  onChange={(e) => setCustomDomain(e.target.value)}
                  placeholder="clientbusiness.com"
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Meta Description
              </label>
              <textarea
                rows={2}
                value={seoDesc}
                onChange={(e) => setSeoDesc(e.target.value)}
                className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Favicon Initials
                </label>
                <input
                  type="text"
                  maxLength={2}
                  value={faviconInitials}
                  onChange={(e) => setFaviconInitials(e.target.value.toUpperCase())}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono font-bold text-center"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Icon Background
                </label>
                <input
                  type="color"
                  value={faviconBg}
                  onChange={(e) => setFaviconBg(e.target.value)}
                  className="w-full h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 cursor-pointer"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Icon Letter Color
                </label>
                <input
                  type="color"
                  value={faviconFg}
                  onChange={(e) => setFaviconFg(e.target.value)}
                  className="w-full h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 cursor-pointer"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Schema Phone
                </label>
                <input
                  type="text"
                  value={schemaPhone}
                  onChange={(e) => setSchemaPhone(e.target.value)}
                  placeholder="+1..."
                  className="w-full min-h-[38px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={schemaCity}
                onChange={(e) => setSchemaCity(e.target.value)}
                placeholder="City (for LocalBusiness JSON-LD)"
                className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
              <input
                type="text"
                value={schemaAddress}
                onChange={(e) => setSchemaAddress(e.target.value)}
                placeholder="Street Address (optional)"
                className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
            </div>
          </div>

          {/* Google / Social Share Card Live Preview + Generated SEO Files */}
          <div className="lg:col-span-5 space-y-3">
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-2">
              <div className="text-[11px] font-semibold text-slate-500">
                Search &amp; Social Preview
              </div>
              <div className="flex items-center gap-2">
                <img src={faviconDataUrl} alt="Favicon" className="w-5 h-5 rounded" />
                <span className="text-xs text-slate-600 dark:text-slate-300 truncate">
                  https://{customDomain || `${safeDefaultSlug}.com`}
                </span>
              </div>
              <div className="text-sm font-semibold text-blue-700 dark:text-blue-400 leading-snug">
                {seoTitle || 'Website Title'}
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                {seoDesc}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => downloadTextFile('favicon.svg', faviconSvg, 'image/svg+xml')}
                className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>favicon.svg</span>
              </button>
              <button
                type="button"
                onClick={() => downloadTextFile('robots.txt', robotsTxt)}
                className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>robots.txt</span>
              </button>
              <button
                type="button"
                onClick={() => downloadTextFile('sitemap.xml', sitemapXml, 'application/xml')}
                className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>sitemap.xml</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadTextFile('schema.json', generateLocalBusinessJsonLd(seoConfig), 'application/json')
                }
                className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>schema.json</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 3. Production Export Bundle & Site Care Tracking */}
      <section className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Export Production Website Package
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Download clean HTML, CSS, JS, multi-page views, and backend code bundled together for any web host.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() =>
              downloadHtmlFile(`${safeDefaultSlug}.html`, html)
            }
            className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Single HTML</span>
          </button>
          <button
            type="button"
            onClick={() =>
              downloadWebsiteBundleZip({
                projectName: projectName || 'website-project',
                html,
                customDomain,
                codeStack,
                backendGuide,
              })
            }
            className="min-h-[40px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <FolderArchive className="w-3.5 h-3.5" />
            <span>Download Full ZIP</span>
          </button>
          {customDomain.trim() && (
            monitorAdded ? (
              <button
                type="button"
                onClick={() => onNavigate('/site-care')}
                className="min-h-[40px] px-3.5 rounded-xl border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-semibold cursor-pointer"
              >
                Open Site Care Monitor →
              </button>
            ) : (
              <button
                type="button"
                onClick={handleAddDomainToMonitor}
                className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Activity className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Monitor Domain</span>
              </button>
            )
          )}
        </div>
      </section>
    </div>
  );
}
