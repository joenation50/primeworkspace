import React, { useState } from 'react';
import {
  Activity,
  ArrowRight,
  CalendarClock,
  Check,
  Copy,
  ExternalLink,
  Globe,
  MessageCircle,
  Receipt,
  Repeat,
  Search,
  Send,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { formatCurrencyAmount, normalizeCurrencyCode } from '../lib/billing';
import { db, useDexieQuery } from '../lib/db';
import {
  buildWhatsAppHref,
  formatDaysRemaining,
  formatShortDate,
  LEAD_STATUS_LABEL,
  LEAD_STATUS_ORDER,
  LEAD_STATUS_TEXT_COLOR,
  WEBSITE_STATUS_COLOR,
  WEBSITE_STATUS_LABEL,
} from '../lib/format';
import { useAuth } from '../lib/session';
import type { DemoSite, Lead } from '../lib/types';
import { MarketerDashboardPage } from './MarketerDashboardPage';

interface DashboardPageProps {
  onNavigate: (path: string) => void;
}

export function DashboardPage({ onNavigate }: DashboardPageProps) {
  const { user } = useAuth();

  if (user?.role === 'marketer') {
    return (
      <MarketerDashboardPage
        onNavigate={onNavigate}
        displayName={user.displayName}
      />
    );
  }

  return <AdminDashboardContent onNavigate={onNavigate} />;
}

function AdminDashboardContent({ onNavigate }: DashboardPageProps) {
  const { data: leads = [], loading: leadsLoading } = useDexieQuery(
    () => db.leads.orderBy('createdAt').reverse().toArray(),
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
  const { data: invoices = [] } = useDexieQuery(() => db.invoices.toArray(), []);
  const { data: retainers = [] } = useDexieQuery(() => db.retainers.toArray(), []);
  const { data: monitoredSites = [] } = useDexieQuery(() => db.monitoredSites.toArray(), []);

  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);

  const now = Date.now();
  const endOfToday = new Date();
  endOfToday.setHours(23, 59, 59, 999);
  const todayCutoff = endOfToday.getTime();
  const fiveDaysMs = 5 * 24 * 60 * 60 * 1000;

  const statusCounts = LEAD_STATUS_ORDER.reduce(
    (acc, status) => {
      acc[status] = leads.filter((l) => l.status === status).length;
      return acc;
    },
    {} as Record<string, number>
  );

  const dueFollowUps = leads
    .filter((l) => l.nextFollowUpAt && l.nextFollowUpAt <= todayCutoff && l.status !== 'won' && l.status !== 'lost')
    .slice(0, 6);

  const dueSequenceItems = sequences
    .filter((s) => s.dueAt <= todayCutoff)
    .slice(0, 5);

  const expiringDemos = demos
    .filter((d) => d.status === 'active' && d.expiresAt - now <= fiveDaysMs)
    .slice(0, 6);

  const activeDemos = demos.filter((d) => d.status === 'active');
  const recentLeads = leads.slice(0, 6);

  const leadMap = new Map<number, Lead>();
  for (const l of leads) {
    if (l.id !== undefined) leadMap.set(l.id, l);
  }

  const handleCopyDemoUrl = async (demo: DemoSite) => {
    try {
      await navigator.clipboard.writeText(demo.url);
      setCopiedSlug(demo.slug);
      setTimeout(() => setCopiedSlug(null), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  };

  return (
    <div className="space-y-8">
      {/* Header & Quick CTA */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Daily Outreach Desk
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            {leads.length} total leads · {activeDemos.length} live demo previews · {dueFollowUps.length + dueSequenceItems.length} follow-ups due
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('/builder')}
            className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Wand2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span>Web Studio</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/demos?new=1')}
            className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Globe className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span>Custom Demo</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/reply-coach')}
            className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span>Reply Coach</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/cold-dm')}
            className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Send className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span>Cold DM Gen</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/search')}
            className="min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Search className="w-4 h-4" />
            <span>Search Leads</span>
          </button>
        </div>
      </section>

      {/* Pipeline Status Counts */}
      <section aria-label="Pipeline counts" className="grid grid-cols-3 sm:grid-cols-6 gap-3">
        {LEAD_STATUS_ORDER.map((status) => (
          <button
            key={status}
            type="button"
            onClick={() => onNavigate('/pipeline')}
            className="text-left p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-300 dark:hover:border-blue-700 transition-colors cursor-pointer"
          >
            <div className={`text-xs font-semibold ${LEAD_STATUS_TEXT_COLOR[status]}`}>
              {LEAD_STATUS_LABEL[status]}
            </div>
            <div className="mt-1.5 font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
              {statusCounts[status] ?? 0}
            </div>
          </button>
        ))}
      </section>

      {/* Agency Billing & Site Care Strip */}
      <section aria-label="Agency Revenue and Site Health" className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        {(() => {
          const paidByCur: Record<string, number> = {};
          const mrrByCur: Record<string, number> = {};
          for (const inv of invoices) {
            const c = normalizeCurrencyCode(inv.currency);
            if (inv.status === 'paid') paidByCur[c] = (paidByCur[c] || 0) + inv.total;
            else if (inv.status === 'deposit_paid') paidByCur[c] = (paidByCur[c] || 0) + (inv.depositAmount || 0);
          }
          for (const ret of retainers) {
            if (ret.status === 'active') {
              const c = normalizeCurrencyCode(ret.currency);
              mrrByCur[c] = (mrrByCur[c] || 0) + ret.monthlyAmount;
            }
          }
          const fmt = (b: Record<string, number>) => {
            const entries = Object.entries(b).filter(([, v]) => v > 0);
            return entries.length ? entries.map(([c, v]) => formatCurrencyAmount(v, c)).join(' · ') : '$0';
          };
          const onlineCount = monitoredSites.filter((s) => s.status === 'up').length;
          const alertCount = monitoredSites.filter((s) => s.status === 'down' || s.status === 'degraded').length;

          return (
            <>
              <button
                type="button"
                onClick={() => onNavigate('/billing')}
                className="text-left p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-400 transition-colors cursor-pointer flex items-center justify-between gap-3"
              >
                <div>
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Collected Invoices
                  </div>
                  <div className="mt-1 font-display text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {fmt(paidByCur)}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                    {invoices.length} invoice{invoices.length === 1 ? '' : 's'} tracked
                  </div>
                </div>
                <Receipt className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => onNavigate('/billing')}
                className="text-left p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-400 transition-colors cursor-pointer flex items-center justify-between gap-3"
              >
                <div>
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Monthly Care Retainers
                  </div>
                  <div className="mt-1 font-display text-xl font-bold tabular-nums text-blue-600 dark:text-blue-400">
                    {fmt(mrrByCur)}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                    {retainers.filter((r) => r.status === 'active').length} active plans
                  </div>
                </div>
                <Repeat className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => onNavigate('/site-care')}
                className="text-left p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-400 transition-colors cursor-pointer flex items-center justify-between gap-3"
              >
                <div>
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Site Care &amp; Uptime
                  </div>
                  <div className="mt-1 font-display text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                    {onlineCount} / {monitoredSites.length} Online
                  </div>
                  <div className={`text-[11px] mt-0.5 tabular-nums ${alertCount > 0 ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-slate-500'}`}>
                    {alertCount > 0 ? `${alertCount} site issue(s) flagged` : `${dueSequenceItems.length} queue follow-ups due`}
                  </div>
                </div>
                <Activity className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
              </button>
            </>
          );
        })()}
      </section>

      {/* Empty Onboarding State if no leads */}
      {!leadsLoading && leads.length === 0 ? (
        <section className="p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center max-w-2xl mx-auto">
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            Find your first local prospects
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-2 max-w-md mx-auto leading-relaxed">
            Search OpenStreetMap for local businesses in any city, audit their current website, and publish a personalized 14-day demo preview in one tap.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('/search')}
              className="min-h-[44px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <Search className="w-4 h-4" />
              <span>Run Lead Search</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/settings')}
              className="min-h-[44px] px-5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Set Up Profile
            </button>
          </div>
        </section>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Follow-ups Due Today */}
          <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Follow-ups Due Today
                </h2>
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {dueFollowUps.length + dueSequenceItems.length} due
              </span>
            </div>

            {dueFollowUps.length === 0 && dueSequenceItems.length === 0 ? (
              <div className="p-6 text-sm text-slate-500 dark:text-slate-400">
                All caught up for today. Schedule follow-ups from any lead workspace.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {dueFollowUps.map((lead) => (
                  <div
                    key={`fu-${lead.id}`}
                    className="px-5 py-3.5 flex items-center justify-between gap-3"
                  >
                    <button
                      type="button"
                      onClick={() => onNavigate(`/leads/${lead.id}`)}
                      className="text-left min-w-0 flex-1 cursor-pointer"
                    >
                      <div className="font-medium text-sm text-slate-900 dark:text-white truncate">
                        {lead.name}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {lead.category} · Due {formatShortDate(lead.nextFollowUpAt)}
                      </div>
                    </button>
                    <div className="flex items-center gap-2 shrink-0">
                      {lead.phone && (
                        <a
                          href={buildWhatsAppHref(
                            lead.phone,
                            `Hi ${lead.name}, just checking back in on the website preview I shared.`
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[40px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          <span>Ping</span>
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => onNavigate(`/leads/${lead.id}`)}
                        className="min-h-[40px] px-2.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                        aria-label={`Open ${lead.name}`}
                      >
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}

                {dueSequenceItems.map((step) => {
                  const lead = leadMap.get(step.leadId);
                  if (!lead) return null;
                  return (
                    <div
                      key={`seq-${step.id}`}
                      className="px-5 py-3.5 flex items-center justify-between gap-3"
                    >
                      <button
                        type="button"
                        onClick={() => onNavigate(`/leads/${lead.id}`)}
                        className="text-left min-w-0 flex-1 cursor-pointer"
                      >
                        <div className="font-medium text-sm text-slate-900 dark:text-white truncate">
                          {lead.name}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          Sequence Step {step.step + 1} · {step.type}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate(`/leads/${lead.id}`)}
                        className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        Review
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Demos Expiring Soon / Active */}
          <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Globe className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  {expiringDemos.length > 0 ? 'Demos Expiring Soon' : 'Live Demo Previews'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('/demos')}
                className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                View all
              </button>
            </div>

            {(expiringDemos.length > 0 ? expiringDemos : activeDemos.slice(0, 5)).length === 0 ? (
              <div className="p-6 text-sm text-slate-500 dark:text-slate-400">
                No active demo previews yet. Open any lead and generate a brand-matched site in one click.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {(expiringDemos.length > 0 ? expiringDemos : activeDemos.slice(0, 5)).map(
                  (demo) => {
                    const lead = leadMap.get(demo.leadId);
                    return (
                      <div
                        key={demo.slug}
                        className="px-5 py-3.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-sm text-slate-900 dark:text-white truncate">
                            {demo.leadName || lead?.name || demo.slug}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                            {demo.viewCount} views · {formatDaysRemaining(demo.expiresAt)}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleCopyDemoUrl(demo)}
                            className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            {copiedSlug === demo.slug ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                          <a
                            href={demo.url || `/demo/${demo.slug}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[40px] min-w-[40px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center"
                            aria-label="Open live demo"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </div>
                      </div>
                    );
                  }
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Recent Leads */}
      {recentLeads.length > 0 && (
        <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Recent Leads
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('/leads')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              Manage all ({leads.length})
            </button>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {recentLeads.map((lead) => (
              <button
                key={lead.id}
                type="button"
                onClick={() => onNavigate(`/leads/${lead.id}`)}
                className="w-full px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors text-left cursor-pointer"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-sm text-slate-900 dark:text-white truncate">
                    {lead.name}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {lead.category} · {lead.city}
                  </div>
                </div>
                <div className="flex items-center gap-4 shrink-0 text-xs">
                  <span className={`font-medium ${WEBSITE_STATUS_COLOR[lead.websiteStatus]}`}>
                    {WEBSITE_STATUS_LABEL[lead.websiteStatus]}
                  </span>
                  <span className={`font-semibold ${LEAD_STATUS_TEXT_COLOR[lead.status]}`}>
                    {LEAD_STATUS_LABEL[lead.status]}
                  </span>
                  <ArrowRight className="w-4 h-4 text-slate-400" />
                </div>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
