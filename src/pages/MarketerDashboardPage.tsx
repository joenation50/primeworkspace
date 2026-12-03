import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BadgeDollarSign,
  CalendarClock,
  Check,
  Copy,
  Flame,
  Kanban,
  Mail,
  MessageCircle,
  MessageSquareText,
  Phone,
  Search,
  Send,
  Target,
  TrendingUp,
  Users,
} from 'lucide-react';
import { db, useDexieQuery } from '../lib/db';
import {
  buildWhatsAppHref,
  formatShortDate,
  LEAD_STATUS_LABEL,
  LEAD_STATUS_ORDER,
  LEAD_STATUS_TEXT_COLOR,
  WEBSITE_STATUS_COLOR,
  WEBSITE_STATUS_LABEL,
} from '../lib/format';
import { checkPhoneWhatsApp, isWhatsAppReady } from '../lib/phone';
import type { Lead } from '../lib/types';

interface MarketerDashboardPageProps {
  onNavigate: (path: string) => void;
  displayName?: string;
}

const OBJECTION_SNIPPETS = [
  {
    id: 'busy',
    title: '“We get plenty of referrals already”',
    tag: 'Referral Relying',
    text: `Totally fair — referrals are gold. Most shops we help only use a better site so warm referrals who Google your name before calling actually see your reviews, hours, and WhatsApp button instead of calling a competitor listed right above.`,
  },
  {
    id: 'social_only',
    title: '“Instagram / Facebook is enough for us”',
    tag: 'Social-Only Shop',
    text: `Your IG looks great — that's actually why I reached out. Social pages miss anyone searching Google Maps directly ("near me"). Connecting a clean 1-page site captures ready-to-buy searchers without changing how you post.`,
  },
  {
    id: 'price',
    title: '“How much does it cost?”',
    tag: 'Price Inquiry',
    text: `Happy to be upfront! Packages are flat-fee depending on whether you need a high-converting single landing page or full booking/catalog flow, and delivered in 7 days. Can I ask 2 quick questions so I quote the exact fit?`,
  },
  {
    id: 'later',
    title: '“Reach back out next month”',
    tag: 'Soft Brush-off',
    text: `Sounds good — I won't crowd your inbox. Would you prefer a quick 2-line audit bullet summary right here before next month so you already have what's costing calls today?`,
  },
];

function startOfDayTs(date: Date): number {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function MarketerDashboardPage({
  onNavigate,
  displayName,
}: MarketerDashboardPageProps) {
  const { data: leads = [] } = useDexieQuery(
    () => db.leads.orderBy('createdAt').reverse().toArray(),
    []
  );
  const { data: outreach = [] } = useDexieQuery(
    () => db.outreach.orderBy('createdAt').reverse().toArray(),
    []
  );
  const { data: sequences = [] } = useDexieQuery(
    () => db.sequences.where('status').equals('pending').toArray(),
    []
  );

  const [dailyGoal, setDailyGoal] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('pl_marketer_daily_goal'));
      return saved >= 1 && saved <= 200 ? saved : 15;
    } catch {
      return 15;
    }
  });
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalInput, setGoalInput] = useState(String(dailyGoal));
  const [queueFilter, setQueueFilter] = useState<'all' | 'whatsapp' | 'no_site' | 'email'>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const todayStart = startOfDayTs(new Date());
  const endOfToday = new Date();
  endOfToday.setHours(23, 59, 59, 999);
  const todayCutoff = endOfToday.getTime();

  const contactedToday = useMemo(
    () => outreach.filter((o) => o.createdAt >= todayStart).length,
    [outreach, todayStart]
  );

  // Active day streak based on logged outreach dates
  const streakDays = useMemo(() => {
    if (outreach.length === 0) return 0;
    const daysWithActivity = new Set<number>(
      outreach.map((o) => startOfDayTs(new Date(o.createdAt)))
    );
    let count = 0;
    const cursor = new Date();
    cursor.setHours(0, 0, 0, 0);
    // Allow today or yesterday as start of live streak
    if (!daysWithActivity.has(cursor.getTime())) {
      cursor.setDate(cursor.getDate() - 1);
    }
    while (daysWithActivity.has(cursor.getTime())) {
      count += 1;
      cursor.setDate(cursor.getDate() - 1);
    }
    return count;
  }, [outreach]);

  const statusCounts = LEAD_STATUS_ORDER.reduce(
    (acc, status) => {
      acc[status] = leads.filter((l) => l.status === status).length;
      return acc;
    },
    {} as Record<string, number>
  );

  const contactedOrFurther =
    leads.filter((l) => l.status !== 'new').length;
  const repliedOrFurther =
    leads.filter((l) => l.status === 'replied' || l.status === 'meeting' || l.status === 'won').length;
  const replyRatePct =
    contactedOrFurther > 0 ? Math.round((repliedOrFurther / contactedOrFurther) * 100) : 0;

  const highIntentUncontacted = useMemo(() => {
    return leads
      .filter((l) => l.status === 'new')
      .map((l) => {
        const wa =
          l.whatsappCheck ||
          checkPhoneWhatsApp({
            phone: l.phone,
            whatsappTagOrUrl: l.socials?.whatsapp,
            countryCode: l.countryCode,
          });
        const waReady = isWhatsAppReady(wa);
        let score = 0;
        if (!l.hasWebsite) score += 3;
        else if (l.websiteStatus === 'outdated') score += 2;
        if (waReady) score += 3;
        else if (l.phone) score += 2;
        if (l.email) score += 1;
        return { lead: l, wa, waReady, score };
      })
      .filter(({ lead, waReady }) => {
        if (queueFilter === 'whatsapp') return waReady;
        if (queueFilter === 'no_site') return !lead.hasWebsite;
        if (queueFilter === 'email') return Boolean(lead.email);
        return true;
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 8);
  }, [leads, queueFilter]);

  const dueFollowUps = useMemo(
    () =>
      leads
        .filter(
          (l) =>
            l.nextFollowUpAt &&
            l.nextFollowUpAt <= todayCutoff &&
            l.status !== 'won' &&
            l.status !== 'lost'
        )
        .slice(0, 5),
    [leads, todayCutoff]
  );

  const dueSequenceItems = useMemo(
    () => sequences.filter((s) => s.dueAt <= todayCutoff).slice(0, 4),
    [sequences, todayCutoff]
  );

  const nicheLeaderboard = useMemo(() => {
    const map = new Map<
      string,
      { niche: string; total: number; positive: number; noSite: number }
    >();
    for (const l of leads) {
      const key = (l.category || l.niche || 'General').trim();
      const prev = map.get(key) || { niche: key, total: 0, positive: 0, noSite: 0 };
      prev.total += 1;
      if (!l.hasWebsite) prev.noSite += 1;
      if (l.status === 'replied' || l.status === 'meeting' || l.status === 'won') {
        prev.positive += 1;
      }
      map.set(key, prev);
    }
    return [...map.values()]
      .sort((a, b) => b.positive - a.positive || b.total - a.total)
      .slice(0, 5);
  }, [leads]);

  const leadMap = useMemo(() => {
    const m = new Map<number, Lead>();
    for (const l of leads) {
      if (l.id !== undefined) m.set(l.id, l);
    }
    return m;
  }, [leads]);

  const goalPct = Math.min(100, Math.round((contactedToday / Math.max(1, dailyGoal)) * 100));

  const saveGoal = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Math.max(1, Math.min(200, Math.round(Number(goalInput) || 15)));
    setDailyGoal(parsed);
    setGoalInput(String(parsed));
    setEditingGoal(false);
    try {
      localStorage.setItem('pl_marketer_daily_goal', String(parsed));
    } catch {
      // ignore
    }
  };

  const handleCopySnippet = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-7">
      {/* Marketer Hero Header */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
            Outreach Operations Hub{displayName ? ` · ${displayName}` : ''}
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white mt-0.5">
            Marketer Command Center
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Focus on high-intent prospecting, first-touch outreach, reply closing, and pipeline velocity.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('/quote')}
            className="min-h-[44px] px-4 rounded-xl border border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/70 dark:bg-emerald-950/30 text-sm font-medium text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/50 inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <BadgeDollarSign className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <span>Free Quote</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/reply-coach')}
            className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <MessageSquareText className="w-4 h-4 text-blue-600 dark:text-blue-400" />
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
            <span>Find Leads</span>
          </button>
        </div>
      </section>

      {/* Top Performance KPIs + Daily Quota Bar */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Target className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Daily Outreach Target
              </span>
            </div>
            {editingGoal ? (
              <form onSubmit={saveGoal} className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={goalInput}
                  onChange={(e) => setGoalInput(e.target.value)}
                  className="w-16 min-h-[28px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono tabular-nums"
                />
                <button
                  type="submit"
                  className="px-2 min-h-[28px] rounded-lg bg-blue-600 text-white text-[11px] font-semibold cursor-pointer"
                >
                  Save
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setEditingGoal(true)}
                className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                Edit target
              </button>
            )}
          </div>

          <div className="flex items-baseline justify-between gap-2">
            <div className="font-display text-3xl font-bold tabular-nums text-slate-900 dark:text-white">
              {contactedToday}
              <span className="text-base font-medium text-slate-400 dark:text-slate-500">
                {' '}
                / {dailyGoal} touches
              </span>
            </div>
            <span className="text-xs font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
              {goalPct}%
            </span>
          </div>

          <div className="h-2.5 w-full rounded-lg bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-blue-600 dark:bg-blue-500 transition-all duration-300"
              style={{ width: `${goalPct}%` }}
            />
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Log sent WhatsApp pings, emails, or call scripts from any Lead workspace to advance your daily bar.
          </p>
        </div>

        <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>Streak</span>
              <Flame className="w-4 h-4 text-amber-500" />
            </div>
            <div className="font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-white mt-2">
              {streakDays}d
            </div>
            <div className="text-[11px] text-slate-500 mt-1">Consecutive days active</div>
          </div>

          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>Reply Rate</span>
              <TrendingUp className="w-4 h-4 text-emerald-500" />
            </div>
            <div className="font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-white mt-2">
              {replyRatePct}%
            </div>
            <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
              {repliedOrFurther} of {contactedOrFurther} contacted
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>Hot Replies</span>
              <MessageCircle className="w-4 h-4 text-blue-500" />
            </div>
            <div className="font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-white mt-2">
              {(statusCounts.replied ?? 0) + (statusCounts.meeting ?? 0)}
            </div>
            <div className="text-[11px] text-slate-500 mt-1">Replied &amp; meetings</div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('/pipeline')}
            className="text-left p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-400 flex flex-col justify-between cursor-pointer"
          >
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>Won Deals</span>
              <Kanban className="w-4 h-4 text-emerald-600" />
            </div>
            <div className="font-display text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400 mt-2">
              {statusCounts.won ?? 0}
            </div>
            <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
              {leads.length} total leads saved
            </div>
          </button>
        </div>
      </section>

      {/* Pipeline Status Strip */}
      <section aria-label="Pipeline stages" className="grid grid-cols-3 sm:grid-cols-6 gap-3">
        {LEAD_STATUS_ORDER.map((status) => (
          <button
            key={status}
            type="button"
            onClick={() => onNavigate('/pipeline')}
            className="text-left p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-400 transition-colors cursor-pointer"
          >
            <div className={`text-xs font-semibold ${LEAD_STATUS_TEXT_COLOR[status]}`}>
              {LEAD_STATUS_LABEL[status]}
            </div>
            <div className="mt-1 font-display text-xl font-bold tabular-nums text-slate-900 dark:text-white">
              {statusCounts[status] ?? 0}
            </div>
          </button>
        ))}
      </section>

      {/* Main Split Workspace: High-Opportunity Queue + Follow-ups/Leaderboard */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* High-Opportunity Uncontacted Queue */}
        <section className="lg:col-span-7 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                High-Opportunity Uncontacted Queue
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Prioritized prospects ready for first outreach
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl text-xs">
              {(
                [
                  { id: 'all', label: 'All New' },
                  { id: 'whatsapp', label: 'WhatsApp' },
                  { id: 'no_site', label: 'No Site' },
                  { id: 'email', label: 'Has Email' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setQueueFilter(tab.id)}
                  className={`px-2.5 min-h-[30px] rounded-lg font-medium cursor-pointer ${
                    queueFilter === tab.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {highIntentUncontacted.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <Users className="w-7 h-7 text-slate-400 mx-auto" />
              <div className="text-sm text-slate-600 dark:text-slate-300 font-medium">
                {leads.length === 0
                  ? 'No prospects saved yet.'
                  : 'No uncontacted leads match this filter.'}
              </div>
              <button
                type="button"
                onClick={() => onNavigate('/search')}
                className="min-h-[40px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Search className="w-3.5 h-3.5" />
                <span>Search Fresh Leads</span>
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {highIntentUncontacted.map(({ lead, wa, waReady }) => (
                <div
                  key={lead.id}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => onNavigate(`/leads/${lead.id}`)}
                    className="text-left min-w-0 flex-1 cursor-pointer"
                  >
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-medium text-sm text-slate-900 dark:text-white truncate">
                        {lead.name}
                      </span>
                      <span className={`text-[11px] font-semibold ${WEBSITE_STATUS_COLOR[lead.websiteStatus]}`}>
                        {WEBSITE_STATUS_LABEL[lead.websiteStatus]}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      {lead.category} · {lead.city}
                      {lead.phone ? ` · ${lead.phone}` : ''}
                    </div>
                  </button>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {lead.phone && (
                      <a
                        href={`tel:${lead.phone.replace(/[^\d+]/g, '')}`}
                        aria-label={`Call ${lead.name}`}
                        className="min-h-[36px] min-w-[36px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center"
                      >
                        <Phone className="w-3.5 h-3.5" />
                      </a>
                    )}
                    {waReady && wa.whatsappUrl && (
                      <a
                        href={wa.whatsappUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[36px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>Ping</span>
                      </a>
                    )}
                    {lead.email && (
                      <a
                        href={`mailto:${encodeURIComponent(lead.email)}`}
                        aria-label={`Email ${lead.name}`}
                        className="min-h-[36px] min-w-[36px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center"
                      >
                        <Mail className="w-3.5 h-3.5" />
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => onNavigate(`/leads/${lead.id}`)}
                      className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>Open</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Right Stack: Follow-ups + Niche Leaderboard */}
        <div className="lg:col-span-5 space-y-6">
          {/* Due Follow-ups & Sequences */}
          <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Due Follow-Ups
                </h2>
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {dueFollowUps.length + dueSequenceItems.length} due
              </span>
            </div>

            {dueFollowUps.length === 0 && dueSequenceItems.length === 0 ? (
              <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
                No overdue follow-ups today. Open any lead to log outreach or schedule your next ping.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {dueFollowUps.map((lead) => (
                  <div
                    key={`mfu-${lead.id}`}
                    className="px-5 py-3 flex items-center justify-between gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => onNavigate(`/leads/${lead.id}`)}
                      className="text-left min-w-0 flex-1 cursor-pointer"
                    >
                      <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                        {lead.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Due {formatShortDate(lead.nextFollowUpAt)} · {lead.category}
                      </div>
                    </button>
                    {lead.phone && (
                      <a
                        href={buildWhatsAppHref(
                          lead.phone,
                          `Hi ${lead.name}, following up quickly on my previous message — would this week work for a quick chat?`
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[34px] px-3 rounded-lg bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1"
                      >
                        <MessageCircle className="w-3 h-3" />
                        <span>Ping</span>
                      </a>
                    )}
                  </div>
                ))}

                {dueSequenceItems.map((step) => {
                  const lead = leadMap.get(step.leadId);
                  if (!lead) return null;
                  return (
                    <div
                      key={`mseq-${step.id}`}
                      className="px-5 py-3 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                          {lead.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Sequence Step {step.step + 1} · {step.type}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onNavigate(`/leads/${lead.id}`)}
                        className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                      >
                        Review
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Niche Conversion Leaderboard */}
          <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Top Performing Niches
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('/leads')}
                className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                CRM ({leads.length})
              </button>
            </div>
            {nicheLeaderboard.length === 0 ? (
              <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
                Save leads from Lead Search to benchmark which categories reply fastest.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {nicheLeaderboard.map((row) => (
                  <div
                    key={row.niche}
                    className="px-5 py-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-white truncate capitalize">
                        {row.niche}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {row.noSite} without website
                      </div>
                    </div>
                    <div className="text-right tabular-nums shrink-0">
                      <div className="font-semibold text-emerald-600 dark:text-emerald-400">
                        {row.positive} replies
                      </div>
                      <div className="text-[11px] text-slate-400">{row.total} saved</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Cold Pitch & Objection Playbook Snippets */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Quick-Copy Objection &amp; Closing Playbook
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Proven responses for live DMs &amp; calls — open Reply Coach for prospect-specific rebuttals.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('/reply-coach')}
            className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer whitespace-nowrap"
          >
            Open AI Coach
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {OBJECTION_SNIPPETS.map((item) => (
            <article
              key={item.id}
              className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-3"
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                    {item.title}
                  </h3>
                  <span className="text-[11px] font-medium text-blue-600 dark:text-blue-400 shrink-0">
                    {item.tag}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {item.text}
                </p>
              </div>
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex justify-end">
                <button
                  type="button"
                  onClick={() => handleCopySnippet(item.id, item.text)}
                  className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedId === item.id ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Response</span>
                    </>
                  )}
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
