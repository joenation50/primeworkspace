import React, { useEffect, useRef, useState } from 'react';
import {
  BadgeDollarSign,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileText,
  History,
  Loader2,
  MessageCircle,
  Paperclip,
  Plus,
  Receipt,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  DRAFT_INVOICE_STORAGE_KEY,
  normalizeCurrencyCode,
  parseNumericCurrency,
} from '../lib/billing';
import { db, getUserSettings, useDexieQuery } from '../lib/db';
import { buildWhatsAppHref, formatShortDate } from '../lib/format';
import { apiFetch, useAuth } from '../lib/session';
import type {
  CoachAttachment,
  Lead,
  QuoteChatMessage,
  QuoteChatThread,
} from '../lib/types';

const CURRENCY_OPTIONS = [
  'USD ($)',
  'GBP (£)',
  'EUR (€)',
  'NGN (₦)',
  'CAD ($)',
  'AUD ($)',
];

const SCOPE_OPTIONS = [
  'Mobile-First Multi-Page',
  'WhatsApp + Call Booking',
  'Local SEO Setup',
  'Free Instant Quote Form',
  'Speed Optimization',
  'Cloudflare Hosting Setup',
  'Copywriting & Photo Curation',
];

const FOLLOWUP_QUICK_PROMPTS = [
  'Client says "Too expensive — can you do it cheaper?"',
  'Client says "Why not just use Wix or Instagram?"',
  'Add a 3-month care & Google Maps SEO retainer option',
  'Split pricing into Starter vs Growth options',
];

async function compressImageToAttachment(file: File): Promise<CoachAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => {
        resolve({
          name: file.name,
          mimeType: file.type || 'image/png',
          dataUrl: String(reader.result),
          kind: 'image',
        });
      };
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
          resolve({
            name: file.name,
            mimeType: file.type || 'image/jpeg',
            dataUrl: String(reader.result),
            kind: 'image',
          });
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve({
          name: file.name,
          mimeType: 'image/jpeg',
          dataUrl: canvas.toDataURL('image/jpeg', 0.84),
          kind: 'image',
        });
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

async function readGenericFileToAttachment(file: File): Promise<CoachAttachment> {
  if (file.type.startsWith('image/')) {
    return compressImageToAttachment(file);
  }
  if (file.size > 6 * 1024 * 1024) {
    throw new Error(`${file.name} is over 6 MB. Attach a smaller file or screenshot.`);
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.onload = () => {
      resolve({
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        dataUrl: String(reader.result),
        kind: 'file',
      });
    };
    reader.readAsDataURL(file);
  });
}

function buildLeadSnapshot(lead: Lead | null): string | undefined {
  if (!lead) return undefined;
  return [
    `Name: ${lead.name}`,
    `Category: ${lead.category}`,
    `City: ${lead.city}`,
    lead.phone ? `Phone: ${lead.phone}` : '',
    lead.website ? `Current Website: ${lead.website}` : 'Currently has NO standalone website',
    lead.rating ? `Google Rating: ${lead.rating}/5 (${lead.reviewCount || 0} reviews)` : '',
  ]
    .filter(Boolean)
    .join(' | ');
}

interface QuoteBuilderPageProps {
  onNavigate: (path: string) => void;
}

export function QuoteBuilderPage({ onNavigate }: QuoteBuilderPageProps) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const { data: leads = [] } = useDexieQuery(
    () => db.leads.orderBy('createdAt').reverse().toArray(),
    []
  );
  const { data: quoteChats = [] } = useDexieQuery(
    () => db.quoteChats.orderBy('updatedAt').reverse().toArray(),
    []
  );

  const [activeChatId, setActiveChatId] = useState<number | null>(null);
  const [selectedLeadId, setSelectedLeadId] = useState<string>('');
  const [businessName, setBusinessName] = useState('');
  const [businessType, setBusinessType] = useState('');
  const [city, setCity] = useState('');
  const [currency, setCurrency] = useState('USD ($)');
  const [budgetTarget, setBudgetTarget] = useState('');
  const [scopeItems, setScopeItems] = useState<string[]>([
    'Mobile-First Multi-Page',
    'WhatsApp + Call Booking',
    'Local SEO Setup',
  ]);
  const [initialNotes, setInitialNotes] = useState('');
  const [showBriefForm, setShowBriefForm] = useState(true);

  const [vocabularyLevel, setVocabularyLevel] = useState('Simple & Beginner-Friendly');
  const [developerTargetPrice, setDeveloperTargetPrice] = useState('');
  const [customDeliverables, setCustomDeliverables] = useState<string[]>([]);
  const [customDelivInput, setCustomDelivInput] = useState('');

  const [followUpText, setFollowUpText] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<CoachAttachment[]>([]);
  const [chatSearch, setChatSearch] = useState('');
  const [showMobileChats, setShowMobileChats] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeChat: QuoteChatThread | null =
    quoteChats.find((c) => c.id === activeChatId) || null;
  const activeMessages: QuoteChatMessage[] = activeChat?.messages || [];

  const resolvedLead =
    leads.find((l) => String(l.id) === selectedLeadId) || null;

  // Check ?lead=<id> query parameter on mount
  const initializedRef = useRef(false);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const leadParam = params.get('lead');
    if (leadParam) {
      const id = Number(leadParam);
      if (!Number.isNaN(id)) {
        db.leads.get(id).then((lead) => {
          if (!lead) return;
          initializedRef.current = true;
          setSelectedLeadId(String(id));
          setBusinessName(lead.name);
          setBusinessType(lead.category);
          setCity(lead.city);
          setActiveChatId(null);
          setShowBriefForm(true);
        });
        return;
      }
    }
    if (!initializedRef.current && quoteChats.length > 0 && activeChatId === null) {
      initializedRef.current = true;
      const latest = quoteChats[0];
      setActiveChatId(latest.id ?? null);
      if (latest.leadId) setSelectedLeadId(String(latest.leadId));
      setBusinessName(latest.leadName || '');
      setBusinessType(latest.businessType || '');
      if (latest.targetCurrency) setCurrency(latest.targetCurrency);
      setBudgetTarget(latest.budgetTarget || '');
      setShowBriefForm(latest.messages.length === 0);
    }
  }, [quoteChats, activeChatId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeMessages.length, loading]);

  const handleSelectLead = (val: string) => {
    setSelectedLeadId(val);
    const lead = leads.find((l) => String(l.id) === val);
    if (lead) {
      setBusinessName(lead.name);
      setBusinessType(lead.category);
      setCity(lead.city);
    }
  };

  const toggleScope = (item: string) => {
    setScopeItems((prev) =>
      prev.includes(item) ? prev.filter((s) => s !== item) : [...prev, item]
    );
  };

  const handleAddCustomDeliverable = () => {
    const clean = customDelivInput.trim();
    if (!clean) return;
    if (!customDeliverables.includes(clean)) {
      setCustomDeliverables((prev) => [...prev, clean]);
    }
    setCustomDelivInput('');
  };

  const handleStartNewChat = () => {
    initializedRef.current = true;
    setActiveChatId(null);
    setSelectedLeadId('');
    setBusinessName('');
    setBusinessType('');
    setCity('');
    setBudgetTarget('');
    setDeveloperTargetPrice('');
    setCustomDeliverables([]);
    setInitialNotes('');
    setFollowUpText('');
    setPendingAttachments([]);
    setShowBriefForm(true);
    setShowMobileChats(false);
    setError(null);
  };

  const handleSelectChat = (thread: QuoteChatThread) => {
    initializedRef.current = true;
    setActiveChatId(thread.id ?? null);
    setSelectedLeadId(thread.leadId ? String(thread.leadId) : '');
    setBusinessName(thread.leadName || '');
    setBusinessType(thread.businessType || '');
    setCurrency(thread.targetCurrency || 'USD ($)');
    setBudgetTarget(thread.budgetTarget || '');
    setFollowUpText('');
    setPendingAttachments([]);
    setShowBriefForm(thread.messages.length === 0);
    setShowMobileChats(false);
    setError(null);
  };

  const handleDeleteChat = async (
    e: React.MouseEvent,
    threadId?: number
  ) => {
    e.stopPropagation();
    if (!threadId) return;
    await db.quoteChats.delete(threadId);
    if (activeChatId === threadId) {
      handleStartNewChat();
    }
  };

  const handleAddFiles = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (!incoming.length) return;
    setError(null);
    try {
      const converted = await Promise.all(
        incoming.slice(0, 6 - pendingAttachments.length).map(readGenericFileToAttachment)
      );
      setPendingAttachments((prev) => [...prev, ...converted].slice(0, 6));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to attach file');
    }
  };

  const runQuoteRequest = async (messageText: string, isFromBrief: boolean) => {
    const cleanText = messageText.trim();
    const hasBrief = Boolean(businessName.trim() || resolvedLead?.name);
    if (!hasBrief && !cleanText && pendingAttachments.length === 0) {
      setError('Enter the business name or a client question / screenshot first.');
      return;
    }

    setLoading(true);
    setError(null);

    const attachmentsToSend = [...pendingAttachments];
    const now = Date.now();
    const userDisplayText =
      cleanText ||
      `Generate itemized quote & value justification for ${
        businessName.trim() || resolvedLead?.name || 'this client'
      } (${currency}${developerTargetPrice ? `, target ${developerTargetPrice}` : ''}).`;

    const userMsg: QuoteChatMessage = {
      id: `q-u-${now}`,
      role: 'user',
      text: userDisplayText,
      attachments: attachmentsToSend.length ? attachmentsToSend : undefined,
      createdAt: now,
    };

    const existingMsgs = activeChat?.messages || [];
    const nextHistory = [...existingMsgs, userMsg];

    let threadId = activeChat?.id ?? null;
    if (!threadId) {
      threadId = await db.quoteChats.add({
        title: businessName.trim() || resolvedLead?.name || 'New Client Quote',
        leadId: resolvedLead?.id ?? null,
        leadName: businessName.trim() || resolvedLead?.name,
        businessType: businessType.trim() || resolvedLead?.category,
        targetCurrency: currency,
        budgetTarget: developerTargetPrice.trim() || budgetTarget.trim() || undefined,
        messages: nextHistory,
        createdAt: now,
        updatedAt: now,
      });
      setActiveChatId(threadId);
    } else {
      await db.quoteChats.update(threadId, {
        messages: nextHistory,
        updatedAt: now,
      });
    }

    if (isFromBrief) {
      setInitialNotes('');
    } else {
      setFollowUpText('');
    }
    setPendingAttachments([]);

    try {
      const settings = await getUserSettings();
      const res = await apiFetch('/api/quote/coach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessName: businessName.trim() || resolvedLead?.name,
          businessType: businessType.trim() || resolvedLead?.category,
          city: city.trim() || resolvedLead?.city,
          currency,
          budgetTarget: budgetTarget.trim() || undefined,
          vocabularyLevel,
          developerTargetPrice: developerTargetPrice.trim() || undefined,
          scopeItems,
          customDeliverables,
          clientMessage: userDisplayText,
          attachments: attachmentsToSend,
          history: existingMsgs.slice(-8).map((m) => ({ role: m.role, text: m.text })),
          leadContext: buildLeadSnapshot(resolvedLead),
          myName: settings.myName,
          agencyName: settings.agencyName,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Quote generation failed');

      const aiMsg: QuoteChatMessage = {
        id: `q-a-${Date.now()}`,
        role: 'assistant',
        text: `${data.projectSummary} (${data.recommendedTotal})`,
        quoteData: data,
        createdAt: Date.now(),
      };

      const finalMsgs = [...nextHistory, aiMsg];
      await db.quoteChats.update(threadId, {
        title: data.chatTitle || businessName.trim() || 'Client Quote',
        leadId: resolvedLead?.id ?? activeChat?.leadId ?? null,
        leadName: businessName.trim() || resolvedLead?.name || activeChat?.leadName,
        businessType: businessType.trim() || resolvedLead?.category,
        targetCurrency: currency,
        budgetTarget: data.recommendedTotal || budgetTarget.trim() || undefined,
        messages: finalMsgs,
        updatedAt: Date.now(),
      });
      setShowBriefForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate quote');
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const filteredChats = chatSearch.trim()
    ? quoteChats.filter(
        (c) =>
          c.title.toLowerCase().includes(chatSearch.toLowerCase()) ||
          (c.leadName || '').toLowerCase().includes(chatSearch.toLowerCase())
      )
    : quoteChats;

  return (
    <div className="space-y-5">
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Free Quote &amp; Pricing Advisor
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Build itemized client quotes, persuasive &ldquo;why it costs this much&rdquo; breakdowns, ROI math, and objection rebuttals — organized into reusable chats.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <span>&larr; Back to Dashboard</span>
          </button>

          <button
            type="button"
            onClick={() => setShowMobileChats((v) => !v)}
            className="lg:hidden min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <History className="w-3.5 h-3.5" />
            <span className="tabular-nums">Quote Chats ({quoteChats.length})</span>
          </button>

          <button
            type="button"
            onClick={handleStartNewChat}
            className="min-h-[40px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Quote Chat</span>
          </button>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Sidebar: Saved Old Quote Chats */}
        <aside
          className={`${
            showMobileChats ? 'block' : 'hidden'
          } lg:block lg:col-span-4 xl:col-span-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 space-y-3`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Saved Quotes (<span className="tabular-nums">{quoteChats.length}</span>)
            </span>
            <button
              type="button"
              onClick={handleStartNewChat}
              className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              + New Chat
            </button>
          </div>

          {quoteChats.length > 3 && (
            <input
              type="search"
              value={chatSearch}
              onChange={(e) => setChatSearch(e.target.value)}
              placeholder="Search quotes..."
              className="w-full min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
          )}

          {filteredChats.length === 0 ? (
            <div className="py-6 px-2 text-center text-xs text-slate-500 dark:text-slate-400">
              {quoteChats.length === 0
                ? 'Your quote conversations and client pricing threads save here automatically.'
                : 'No matching quote chats.'}
            </div>
          ) : (
            <div className="space-y-1 max-h-[540px] overflow-y-auto pr-0.5">
              {filteredChats.map((thread) => {
                const isActive = thread.id === activeChat?.id;
                return (
                  <div
                    key={thread.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => handleSelectChat(thread)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleSelectChat(thread);
                      }
                    }}
                    className={`group p-2.5 rounded-xl border transition-colors cursor-pointer flex items-start justify-between gap-2 ${
                      isActive
                        ? 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700'
                        : 'bg-transparent border-transparent hover:bg-slate-50 dark:hover:bg-slate-950'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {thread.title}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                        {thread.budgetTarget ? `${thread.budgetTarget} · ` : ''}
                        {thread.messages.length} msg · {formatShortDate(thread.updatedAt)}
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label={`Delete quote ${thread.title}`}
                      onClick={(e) => handleDeleteChat(e, thread.id)}
                      className="min-w-[26px] min-h-[26px] rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </aside>

        {/* Main Workspace */}
        <div className="lg:col-span-8 xl:col-span-9 space-y-4">
          {error && (
            <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {/* Collapsible Quote Brief Card */}
          <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowBriefForm((v) => !v)}
              className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50/60 dark:hover:bg-slate-800/40 cursor-pointer"
            >
              <div className="flex items-center gap-2 min-w-0">
                <BadgeDollarSign className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                <span className="font-display text-sm font-semibold text-slate-900 dark:text-white truncate">
                  {businessName.trim()
                    ? `Quote Brief: ${businessName}`
                    : 'Configure Client Quote & Value Pitch'}
                </span>
              </div>
              <span className="text-xs font-medium text-slate-500 inline-flex items-center gap-1 shrink-0">
                <span>{showBriefForm ? 'Hide brief' : 'Edit scope & currency'}</span>
                {showBriefForm ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </span>
            </button>

            {showBriefForm && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  runQuoteRequest(initialNotes, true);
                }}
                className="p-5 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-4"
              >
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      CRM Lead (optional)
                    </label>
                    <select
                      value={selectedLeadId}
                      onChange={(e) => handleSelectLead(e.target.value)}
                      className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                    >
                      <option value="">— Custom client —</option>
                      {leads.map((l) => (
                        <option key={l.id} value={String(l.id)}>
                          {l.name} ({l.city})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Client Business Name *
                    </label>
                    <input
                      type="text"
                      value={businessName}
                      onChange={(e) => setBusinessName(e.target.value)}
                      placeholder="e.g. Bella Cucina or Apex Plumbing"
                      className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Industry &amp; City
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <input
                        type="text"
                        value={businessType}
                        onChange={(e) => setBusinessType(e.target.value)}
                        placeholder="Industry"
                        className="min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                      />
                      <input
                        type="text"
                        value={city}
                        onChange={(e) => setCity(e.target.value)}
                        placeholder="City"
                        className="min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Currency
                    </label>
                    <select
                      value={currency}
                      onChange={(e) => setCurrency(e.target.value)}
                      className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium"
                    >
                      {CURRENCY_OPTIONS.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Developer Target Price (Exact Price You Want to Charge)
                    </label>
                    <input
                      type="text"
                      value={developerTargetPrice}
                      onChange={(e) => setDeveloperTargetPrice(e.target.value)}
                      placeholder="e.g. $1,200 or ₦450,000 (leave blank for AI recommendation)"
                      className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Vocabulary &amp; Tone Level (Client Comprehension)
                    </label>
                    <select
                      value={vocabularyLevel}
                      onChange={(e) => setVocabularyLevel(e.target.value)}
                      className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium"
                    >
                      <option value="Simple & Beginner-Friendly">Simple &amp; Beginner-Friendly (Clear &amp; Jargon-free)</option>
                      <option value="Professional & Corporate">Professional &amp; Corporate (Polished Agency Tone)</option>
                      <option value="Persuasive & Value-Focused">Persuasive &amp; Value-Focused (ROI &amp; Revenue-Oriented)</option>
                      <option value="Technical & Detailed">Technical &amp; Detailed (Engineering &amp; Speed-Focused)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Add Custom Deliverable
                    </label>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={customDelivInput}
                        onChange={(e) => setCustomDelivInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddCustomDeliverable();
                          }
                        }}
                        placeholder="e.g. Custom CRM integration, Multilingual setup..."
                        className="flex-1 min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                      />
                      <button
                        type="button"
                        onClick={handleAddCustomDeliverable}
                        className="min-h-[40px] px-3 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold cursor-pointer shrink-0"
                      >
                        Add
                      </button>
                    </div>
                  </div>
                </div>

                <div>
                  <span className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-2">
                    Included Deliverables ({scopeItems.length + customDeliverables.length} selected)
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {SCOPE_OPTIONS.map((item) => {
                      const active = scopeItems.includes(item);
                      return (
                        <button
                          key={item}
                          type="button"
                          onClick={() => toggleScope(item)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                            active
                              ? 'bg-blue-600 border-blue-600 text-white'
                              : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {item}
                        </button>
                      );
                    })}
                    {customDeliverables.map((cd) => (
                      <span
                        key={cd}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium shadow-xs"
                      >
                        <span>{cd}</span>
                        <button
                          type="button"
                          onClick={() => setCustomDeliverables((p) => p.filter((x) => x !== cd))}
                          className="hover:opacity-75 cursor-pointer text-emerald-200 hover:text-white"
                        >
                          &times;
                        </button>
                      </span>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Client Question / Special Notes (optional)
                  </label>
                  <textarea
                    rows={2}
                    value={initialNotes}
                    onChange={(e) => setInitialNotes(e.target.value)}
                    placeholder="e.g. Client asked why it isn't $200 like a template, or needs online booking + English/Spanish pages..."
                    className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  />
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={loading}
                    className="min-h-[42px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Calculating Quote &amp; Value Pitch...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4" />
                        <span>Generate Quote &amp; Value Pitch</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}
          </section>

          {/* Transcript of Generated Quotes & Coaching */}
          {activeMessages.length > 0 && (
            <div className="space-y-4">
              {activeMessages.map((msg) => {
                if (msg.role === 'user') {
                  return (
                    <div key={msg.id} className="flex justify-end">
                      <div className="max-w-2xl rounded-2xl bg-slate-900 dark:bg-slate-800 text-white px-4 py-3 text-xs space-y-2">
                        {msg.attachments && msg.attachments.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {msg.attachments.map((att, idx) =>
                              att.kind === 'image' ? (
                                <img
                                  key={idx}
                                  src={att.dataUrl}
                                  alt={att.name}
                                  className="w-20 h-16 rounded-lg object-cover border border-white/20"
                                />
                              ) : (
                                <div
                                  key={idx}
                                  className="px-2.5 py-1 rounded-lg bg-white/10 inline-flex items-center gap-1"
                                >
                                  <FileText className="w-3.5 h-3.5" />
                                  <span>{att.name}</span>
                                </div>
                              )
                            )}
                          </div>
                        )}
                        <p className="leading-relaxed whitespace-pre-wrap">{msg.text}</p>
                      </div>
                    </div>
                  );
                }

                const q = msg.quoteData;
                if (!q) {
                  return (
                    <div
                      key={msg.id}
                      className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 text-xs"
                    >
                      {msg.text}
                    </div>
                  );
                }

                return (
                  <article
                    key={msg.id}
                    className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden"
                  >
                    {/* Proposal Header Summary */}
                    <div className="p-5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-start justify-between gap-4 bg-slate-50/70 dark:bg-slate-950/60">
                      <div className="space-y-1">
                        <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                          {q.projectSummary}
                        </h2>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          Timeline: <strong className="text-slate-800 dark:text-slate-200">{q.deliveryTimeline}</strong> · Terms:{' '}
                          <strong className="text-slate-800 dark:text-slate-200">{q.paymentTerms}</strong>
                        </div>
                      </div>
                      <div className="text-right space-y-2">
                        <div>
                          <div className="text-[11px] uppercase tracking-wider font-semibold text-slate-500">
                            Recommended Quote
                          </div>
                          <div className="font-display text-2xl font-bold text-blue-600 dark:text-blue-400 tabular-nums">
                            {q.recommendedTotal}
                          </div>
                        </div>
                        {isAdmin && onNavigate && (
                          <button
                            type="button"
                            onClick={() => {
                              const parsedItems = (q.lineItems || []).map((li) => ({
                                item: li.item,
                                scope: li.scope,
                                amount: parseNumericCurrency(li.investment),
                              }));
                              const itemSum = parsedItems.reduce((s, x) => s + x.amount, 0);
                              const fallbackTotal = parseNumericCurrency(q.recommendedTotal);
                              const lineItems =
                                parsedItems.length > 0 && itemSum > 0
                                  ? parsedItems
                                  : [
                                      {
                                        item: q.projectSummary || 'Website Design & Launch Package',
                                        scope: q.deliveryTimeline || '',
                                        amount: fallbackTotal || 1200,
                                      },
                                    ];
                              try {
                                sessionStorage.setItem(
                                  DRAFT_INVOICE_STORAGE_KEY,
                                  JSON.stringify({
                                    leadId: resolvedLead?.id ?? null,
                                    clientName: resolvedLead?.name || businessName.trim() || 'Client',
                                    clientEmail: resolvedLead?.email || '',
                                    currency: normalizeCurrencyCode(q.currency || currency),
                                    paymentTerms: q.paymentTerms,
                                    notes: q.deliveryTimeline ? `Estimated delivery: ${q.deliveryTimeline}` : '',
                                    lineItems,
                                  })
                                );
                              } catch {
                                // ignore storage failure
                              }
                              onNavigate('/billing?draft=1');
                            }}
                            className="min-h-[34px] px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                          >
                            <Receipt className="w-3.5 h-3.5" />
                            <span>Create Invoice</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="p-5 space-y-5">
                      {/* Market Research & Pricing Range */}
                      {q.marketResearchSummary && (
                        <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1">
                          <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center justify-between">
                            <span>Market Position &amp; Internet Grounding Research</span>
                            {q.recommendedPricingRange && (
                              <span className="font-mono text-blue-600 dark:text-blue-400">
                                Recommended Range: {q.recommendedPricingRange}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                            {q.marketResearchSummary}
                          </p>
                        </div>
                      )}

                      {/* Expense Breakdown & Production Invoice */}
                      {q.expenseBreakdown && q.expenseBreakdown.length > 0 && (
                        <div className="space-y-2">
                          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                            Full Expense Breakdown &amp; Production Invoice
                          </h3>
                          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                            <table className="w-full text-left text-xs">
                              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500">
                                <tr>
                                  <th className="py-2.5 px-3.5 font-semibold">Expense Item</th>
                                  <th className="py-2.5 px-3.5 font-semibold">Category</th>
                                  <th className="py-2.5 px-3.5 font-semibold">Purpose &amp; Note</th>
                                  <th className="py-2.5 px-3.5 font-semibold text-right">Cost</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                {q.expenseBreakdown.map((eb, i) => (
                                  <tr key={i}>
                                    <td className="py-2.5 px-3.5 font-semibold text-slate-900 dark:text-white">
                                      {eb.expense}
                                    </td>
                                    <td className="py-2.5 px-3.5 text-slate-600 dark:text-slate-300">
                                      {eb.category}
                                    </td>
                                    <td className="py-2.5 px-3.5 text-slate-500 dark:text-slate-400">
                                      {eb.note}
                                    </td>
                                    <td className="py-2.5 px-3.5 font-mono font-semibold text-right tabular-nums whitespace-nowrap text-slate-900 dark:text-white">
                                      {eb.amount}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}

                      {/* Itemized Breakdown */}
                      {q.lineItems.length > 0 && (
                        <div className="space-y-2">
                          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                            Itemized Scope &amp; Deliverables
                          </h3>
                          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                            <table className="w-full text-left text-xs">
                              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500">
                                <tr>
                                  <th className="py-2.5 px-3.5 font-semibold">Deliverable</th>
                                  <th className="py-2.5 px-3.5 font-semibold">What Client Gets</th>
                                  <th className="py-2.5 px-3.5 font-semibold text-right">Value</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                {q.lineItems.map((li, i) => (
                                  <tr key={i}>
                                    <td className="py-2.5 px-3.5 font-semibold text-slate-900 dark:text-white">
                                      {li.item}
                                    </td>
                                    <td className="py-2.5 px-3.5 text-slate-600 dark:text-slate-300">
                                      {li.scope}
                                    </td>
                                    <td className="py-2.5 px-3.5 font-mono font-semibold text-right tabular-nums whitespace-nowrap text-slate-900 dark:text-white">
                                      {li.investment}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}

                      {/* Why It Costs This Much */}
                      {q.whyItCostsThisMuch.length > 0 && (
                        <div className="space-y-2.5">
                          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                            <ShieldCheck className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                            <span>How to Explain Why It Costs This Much</span>
                          </h3>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                            {q.whyItCostsThisMuch.map((reason, idx) => (
                              <div
                                key={idx}
                                className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 leading-relaxed flex gap-2.5"
                              >
                                <span className="font-mono font-bold text-blue-600 dark:text-blue-400 tabular-nums shrink-0">
                                  0{idx + 1}.
                                </span>
                                <span>{reason}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* ROI Payback Math */}
                      {q.roiMath && (
                        <div className="p-4 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 space-y-1">
                          <div className="text-xs font-bold text-blue-800 dark:text-blue-300 flex items-center gap-1.5">
                            <TrendingUp className="w-3.5 h-3.5" />
                            <span>ROI &amp; Payback Explanation for Client</span>
                          </div>
                          <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                            {q.roiMath}
                          </p>
                        </div>
                      )}

                      {/* Copy-Ready WhatsApp & Email Proposals */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                        <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-3">
                          <div className="space-y-1.5">
                            <div className="text-xs font-bold text-slate-900 dark:text-white">
                              Copy-Ready WhatsApp Quote Message
                            </div>
                            <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                              {q.whatsappPitch}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                            <button
                              type="button"
                              onClick={() => handleCopy(`${msg.id}-wa`, q.whatsappPitch)}
                              className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              {copiedKey === `${msg.id}-wa` ? (
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              <span>{copiedKey === `${msg.id}-wa` ? 'Copied' : 'Copy WhatsApp'}</span>
                            </button>
                            {resolvedLead?.phone && (
                              <a
                                href={buildWhatsAppHref(resolvedLead.phone, q.whatsappPitch)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="min-h-[34px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                                <span>Send WhatsApp</span>
                              </a>
                            )}
                          </div>
                        </div>

                        <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-3">
                          <div className="space-y-1.5">
                            <div className="text-xs font-bold text-slate-900 dark:text-white">
                              Copy-Ready Email Proposal
                            </div>
                            <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                              {q.emailPitch}
                            </p>
                          </div>
                          <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                            <button
                              type="button"
                              onClick={() => handleCopy(`${msg.id}-email`, q.emailPitch)}
                              className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              {copiedKey === `${msg.id}-email` ? (
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              <span>{copiedKey === `${msg.id}-email` ? 'Copied' : 'Copy Email'}</span>
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Objection Handlers */}
                      {q.objectionHandlers.length > 0 && (
                        <div className="space-y-2">
                          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                            Pricing Objection Responses
                          </h3>
                          <div className="space-y-2">
                            {q.objectionHandlers.map((oh, i) => (
                              <div
                                key={i}
                                className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex flex-col sm:flex-row sm:items-start justify-between gap-2"
                              >
                                <div className="space-y-1 text-xs">
                                  <div className="font-semibold text-slate-900 dark:text-white">
                                    &ldquo;{oh.objection}&rdquo;
                                  </div>
                                  <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                                    {oh.convincingResponse}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleCopy(`${msg.id}-oh-${i}`, oh.convincingResponse)
                                  }
                                  className="min-h-[30px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer self-start"
                                >
                                  {copiedKey === `${msg.id}-oh-${i}` ? (
                                    <Check className="w-3 h-3 text-emerald-600" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                  <span>Copy</span>
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
              <div ref={messagesEndRef} />
            </div>
          )}

          {/* Persistent Follow-up Composer */}
          <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            {pendingAttachments.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {pendingAttachments.map((att, idx) => (
                  <div
                    key={idx}
                    className="relative flex items-center gap-2 p-1.5 pr-7 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  >
                    {att.kind === 'image' ? (
                      <img
                        src={att.dataUrl}
                        alt={att.name}
                        className="w-9 h-9 rounded-lg object-cover"
                      />
                    ) : (
                      <FileText className="w-5 h-5 text-blue-600 shrink-0" />
                    )}
                    <span className="truncate max-w-[140px]">{att.name}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setPendingAttachments((p) => p.filter((_, i) => i !== idx))
                      }
                      aria-label={`Remove ${att.name}`}
                      className="absolute top-1 right-1 w-5 h-5 rounded-full text-slate-400 hover:text-rose-600 inline-flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                runQuoteRequest(followUpText, false);
              }}
              className="flex flex-col sm:flex-row gap-2"
            >
              <input
                type="text"
                value={followUpText}
                onChange={(e) => setFollowUpText(e.target.value)}
                placeholder='Ask a follow-up or paste a client pushback (e.g. "They want it for $300 — help me reply")'
                className="flex-1 min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs sm:text-sm"
              />
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,.pdf,.txt"
                multiple
                onChange={(e) => e.target.files && handleAddFiles(e.target.files)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-300 inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Paperclip className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>Screenshot</span>
              </button>
              <button
                type="submit"
                disabled={loading}
                className="min-h-[44px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Thinking...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    <span>Ask Advisor</span>
                  </>
                )}
              </button>
            </form>

            <div className="flex flex-wrap gap-1.5">
              {FOLLOWUP_QUICK_PROMPTS.map((qp) => (
                <button
                  key={qp}
                  type="button"
                  disabled={loading}
                  onClick={() => runQuoteRequest(qp, false)}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer disabled:opacity-50"
                >
                  {qp}
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
