import React from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { checkPhoneWhatsApp, formatWhatsAppBadgeLabel } from '../lib/phone';
import { buildDataDrivenSwot } from '../lib/swot';
import type { Lead } from '../lib/types';

interface LeadInsightSummaryProps {
  lead: Lead;
  onRefreshAiSwot: () => void;
  refreshingSwot: boolean;
  swotError?: string | null;
}

export function LeadInsightSummary({
  lead,
  onRefreshAiSwot,
  refreshingSwot,
  swotError,
}: LeadInsightSummaryProps) {
  const swot = lead.swot || buildDataDrivenSwot(lead);
  const waCheck =
    lead.whatsappCheck ||
    checkPhoneWhatsApp({
      phone: lead.phone,
      whatsappTagOrUrl: lead.socials?.whatsapp,
      countryCode: lead.countryCode,
    });

  const waLabel = formatWhatsAppBadgeLabel(waCheck, lead.phone);
  const waTone =
    waCheck.status === 'confirmed' || waCheck.status === 'likely_mobile'
      ? 'text-emerald-700 dark:text-emerald-400'
      : waCheck.status === 'possible'
        ? 'text-amber-700 dark:text-amber-400'
        : 'text-slate-600 dark:text-slate-400';

  const sourceLabel =
    lead.sourceProvider === 'multi'
      ? 'OSM + Google Maps & Web'
      : lead.sourceProvider === 'google_maps'
        ? 'Google Maps'
        : lead.sourceProvider === 'web'
          ? 'Web Search'
          : 'OpenStreetMap Directory';

  const quadrants: Array<{
    key: 'strengths' | 'weaknesses' | 'opportunities' | 'threats';
    title: string;
    subtitle: string;
    headingTone: string;
    items: string[];
  }> = [
    {
      key: 'strengths',
      title: 'Strengths',
      subtitle: 'Observed advantages & verified assets',
      headingTone: 'text-emerald-700 dark:text-emerald-400',
      items: swot.strengths,
    },
    {
      key: 'weaknesses',
      title: 'Weaknesses',
      subtitle: 'Missing web, contact & technical gaps',
      headingTone: 'text-rose-700 dark:text-rose-400',
      items: swot.weaknesses,
    },
    {
      key: 'opportunities',
      title: 'Opportunities',
      subtitle: 'Actionable website & outreach angles',
      headingTone: 'text-blue-700 dark:text-blue-400',
      items: swot.opportunities,
    },
    {
      key: 'threats',
      title: 'Threats',
      subtitle: 'Local competition & channel risks',
      headingTone: 'text-amber-700 dark:text-amber-400',
      items: swot.threats,
    },
  ];

  return (
    <section
      aria-label="Lead Insight Summary"
      className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden"
    >
      {/* Header & Basis */}
      <div className="p-5 sm:p-6 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white tracking-tight">
              Lead Insight Summary
            </h2>
            <span className="text-xs text-slate-400" aria-hidden="true">
              /
            </span>
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              SWOT Analysis
            </span>
          </div>

          <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
            {swot.headline}
          </p>

          <div className="pt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <span>Source: {sourceLabel}</span>
            <span aria-hidden="true">·</span>
            <span className={`font-medium ${waTone}`}>
              {waLabel}
              {waCheck.e164 ? ` (${waCheck.e164})` : ''}
            </span>
            {lead.audit && (
              <>
                <span aria-hidden="true">·</span>
                <span>Technical audit included</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>
              {swot.source === 'ai'
                ? 'Gemini AI enriched'
                : 'Directory snapshot — tap Refresh SWOT for AI'}
            </span>
          </div>
        </div>

        <button
          type="button"
          disabled={refreshingSwot}
          onClick={onRefreshAiSwot}
          className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 transition-colors"
        >
          {refreshingSwot ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5" />
          )}
          <span>{refreshingSwot ? 'Analyzing...' : 'Refresh SWOT'}</span>
        </button>
      </div>

      {swotError && (
        <div className="px-5 sm:px-6 py-3 bg-rose-50 dark:bg-rose-950/40 border-b border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
          {swotError}
        </div>
      )}

      {/* WhatsApp & Contact Verification Strip */}
      <div className="px-5 sm:px-6 py-3 bg-slate-50/70 dark:bg-slate-950/60 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="text-slate-600 dark:text-slate-300">
          <span className="font-semibold text-slate-800 dark:text-slate-200">
            WhatsApp Check:{' '}
          </span>
          <span className={`font-semibold ${waTone}`}>{waLabel}</span>
          <span className="text-slate-500 dark:text-slate-400">
            {' '}
            — {waCheck.reason}
          </span>
        </div>
        {waCheck.whatsappUrl &&
          waCheck.status !== 'none' &&
          waCheck.status !== 'unlikely' && (
            <a
              href={waCheck.whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap shrink-0"
            >
              Open WhatsApp Chat
            </a>
          )}
      </div>

      {/* 2x2 Hairline SWOT Matrix */}
      <div className="grid grid-cols-1 md:grid-cols-2">
        {quadrants.map((q, idx) => {
          const borderClasses = [
            idx % 2 === 0 ? 'md:border-r md:border-slate-100 md:dark:border-slate-800' : '',
            idx < 2 ? 'border-b border-slate-100 dark:border-slate-800' : 'border-b md:border-b-0 border-slate-100 dark:border-slate-800 last:border-b-0',
          ]
            .filter(Boolean)
            .join(' ');

          return (
            <div key={q.key} className={`p-5 sm:p-6 ${borderClasses}`}>
              <div className="flex items-baseline justify-between gap-2 mb-3">
                <h3 className={`font-display text-sm font-semibold ${q.headingTone}`}>
                  {q.title}
                </h3>
                <span className="text-[11px] text-slate-400 dark:text-slate-500">
                  {q.subtitle}
                </span>
              </div>
              <ul className="space-y-2">
                {q.items.map((point, pIdx) => (
                  <li
                    key={pIdx}
                    className="text-xs sm:text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed flex items-start gap-2.5"
                  >
                    <span
                      aria-hidden="true"
                      className="text-slate-400 dark:text-slate-500 font-mono text-[11px] tabular-nums select-none mt-0.5 shrink-0"
                    >
                      0{pIdx + 1}
                    </span>
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}
