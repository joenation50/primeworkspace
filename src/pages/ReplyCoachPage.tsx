import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  FileText,
  History,
  Loader2,
  MessageCircle,
  Paperclip,
  Plus,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { db, getUserSettings, useDexieQuery } from '../lib/db';
import { buildWhatsAppHref, formatShortDate, LEAD_STATUS_LABEL } from '../lib/format';
import { apiFetch } from '../lib/session';
import type {
  CoachAttachment,
  CoachChatMessage,
  CoachChatThread,
  Lead,
  LeadStatus,
} from '../lib/types';

const STARTER_PROMPTS = [
  'Write a polite, persuasive follow-up message to a client',
  'Explain how DNS records and custom domains work simply',
  'Give me 5 creative marketing ideas to attract local customers',
  'Help me compare pricing options and build an action plan',
];

function renderInlineFormatting(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-900 dark:text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-xs font-mono text-slate-900 dark:text-slate-100"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function FormattedChatText({ text }: { text: string }) {
  const blocks = text.split(/(```[\s\S]*?```)/g);
  return (
    <div className="space-y-2.5 text-sm leading-relaxed text-slate-800 dark:text-slate-200">
      {blocks.map((block, bIdx) => {
        if (block.startsWith('```') && block.endsWith('```')) {
          const inner = block.slice(3, -3);
          const firstNewline = inner.indexOf('\n');
          const code = firstNewline >= 0 ? inner.slice(firstNewline + 1) : inner;
          return (
            <pre
              key={bIdx}
              className="p-3 rounded-xl bg-slate-900 dark:bg-black text-slate-100 text-xs font-mono overflow-x-auto border border-slate-800"
            >
              <code>{code.trimEnd()}</code>
            </pre>
          );
        }

        const lines = block.split('\n');
        return (
          <div key={bIdx} className="space-y-1.5">
            {lines.map((line, lIdx) => {
              const trimmed = line.trim();
              if (!trimmed) return <div key={lIdx} className="h-1" />;
              const hMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
              if (hMatch) {
                return (
                  <div
                    key={lIdx}
                    className="font-display font-bold text-slate-900 dark:text-white pt-1 text-base"
                  >
                    {renderInlineFormatting(hMatch[2])}
                  </div>
                );
              }
              const bulletMatch = trimmed.match(/^[-*]\s+(.+)$/);
              if (bulletMatch) {
                return (
                  <div key={lIdx} className="flex items-start gap-2 pl-1">
                    <span className="text-blue-600 dark:text-blue-400 font-bold select-none">•</span>
                    <span className="flex-1">{renderInlineFormatting(bulletMatch[1])}</span>
                  </div>
                );
              }
              const numMatch = trimmed.match(/^(\d+\.)\s+(.+)$/);
              if (numMatch) {
                return (
                  <div key={lIdx} className="flex items-start gap-2 pl-1">
                    <span className="font-semibold text-blue-600 dark:text-blue-400 tabular-nums shrink-0">
                      {numMatch[1]}
                    </span>
                    <span className="flex-1">{renderInlineFormatting(numMatch[2])}</span>
                  </div>
                );
              }
              return <p key={lIdx}>{renderInlineFormatting(line)}</p>;
            })}
          </div>
        );
      })}
    </div>
  );
}

async function compressImageToAttachment(file: File): Promise<CoachAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.onload = () => {
      const rawDataUrl = String(reader.result);
      // Keep crisp original pixels for screenshots & images up to 2.5 MB
      if (file.size <= 2.5 * 1024 * 1024 && /^image\/(png|jpeg|jpg|webp|gif)$/i.test(file.type)) {
        resolve({
          name: file.name,
          mimeType: file.type === 'image/jpg' ? 'image/jpeg' : file.type,
          dataUrl: rawDataUrl,
          kind: 'image',
        });
        return;
      }

      const img = new Image();
      img.onerror = () => {
        resolve({
          name: file.name,
          mimeType: file.type || 'image/png',
          dataUrl: rawDataUrl,
          kind: 'image',
        });
      };
      img.onload = () => {
        const maxDim = 1800;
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
            dataUrl: rawDataUrl,
            kind: 'image',
          });
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve({
          name: file.name,
          mimeType: 'image/jpeg',
          dataUrl: canvas.toDataURL('image/jpeg', 0.9),
          kind: 'image',
        });
      };
      img.src = rawDataUrl;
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

function buildLeadContextText(lead: Lead | null): string | undefined {
  if (!lead) return undefined;
  return [
    `Name: ${lead.name}`,
    `Category: ${lead.category}`,
    `City: ${lead.city}`,
    lead.phone ? `Phone: ${lead.phone}` : '',
    lead.website ? `Website: ${lead.website}` : 'No website listed',
    lead.rating ? `Rating: ${lead.rating} (${lead.reviewCount || 0} reviews)` : '',
    lead.socials?.instagram ? `Instagram: ${lead.socials.instagram}` : '',
    lead.socials?.facebook ? `Facebook: ${lead.socials.facebook}` : '',
    lead.socials?.tiktok ? `TikTok: ${lead.socials.tiktok}` : '',
  ]
    .filter(Boolean)
    .join(' | ');
}

export function ReplyCoachPage({ onNavigate }: { onNavigate?: (path: string) => void } = {}) {
  const { data: leads = [] } = useDexieQuery(
    () => db.leads.orderBy('createdAt').reverse().toArray(),
    []
  );
  const { data: chats = [] } = useDexieQuery(
    () => db.coachChats.orderBy('updatedAt').reverse().toArray(),
    []
  );

  const [activeChatId, setActiveChatId] = useState<number | null>(null);
  const [selectedLeadId, setSelectedLeadId] = useState<string>('');
  const [draftText, setDraftText] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<CoachAttachment[]>([]);
  const [chatSearch, setChatSearch] = useState('');
  const [showMobileChats, setShowMobileChats] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<CoachAttachment | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeChat: CoachChatThread | null =
    chats.find((c) => c.id === activeChatId) || null;
  const activeMessages: CoachChatMessage[] = activeChat?.messages || [];

  const resolvedLeadId =
    selectedLeadId || (activeChat?.leadId ? String(activeChat.leadId) : '');
  const selectedLead =
    leads.find((l) => String(l.id) === resolvedLeadId) || null;

  // Auto-select latest chat on first mount if user isn't starting a new one
  const initializedRef = useRef(false);
  useEffect(() => {
    if (!initializedRef.current && chats.length > 0 && activeChatId === null) {
      initializedRef.current = true;
      setActiveChatId(chats[0].id ?? null);
      if (chats[0].leadId) {
        setSelectedLeadId(String(chats[0].leadId));
      }
    }
  }, [chats, activeChatId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeMessages.length, loading]);

  const handleStartNewChat = () => {
    initializedRef.current = true;
    setActiveChatId(null);
    setDraftText('');
    setPendingAttachments([]);
    setError(null);
    setShowMobileChats(false);
  };

  const handleSelectChat = (thread: CoachChatThread) => {
    initializedRef.current = true;
    setActiveChatId(thread.id ?? null);
    setSelectedLeadId(thread.leadId ? String(thread.leadId) : '');
    setDraftText('');
    setPendingAttachments([]);
    setError(null);
    setShowMobileChats(false);
  };

  const handleDeleteChat = async (
    e: React.MouseEvent,
    threadId?: number
  ) => {
    e.stopPropagation();
    if (!threadId) return;
    await db.coachChats.delete(threadId);
    if (activeChatId === threadId) {
      setActiveChatId(null);
    }
  };

  const handleAddFiles = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (!incoming.length) return;
    setError(null);
    try {
      const converted = await Promise.all(
        incoming.slice(0, 8 - pendingAttachments.length).map(readGenericFileToAttachment)
      );
      setPendingAttachments((prev) => [...prev, ...converted].slice(0, 8));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to attach file');
    }
  };

  const handlePaste = async (e: React.ClipboardEvent) => {
    const items = Array.from(e.clipboardData?.items || []);
    const files: File[] = [];
    for (const item of items) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      await handleAddFiles(files);
    }
  };

  const handleLeadChange = async (nextId: string) => {
    setSelectedLeadId(nextId);
    if (activeChat?.id) {
      const nextLead = leads.find((l) => String(l.id) === nextId) || null;
      await db.coachChats.update(activeChat.id, {
        leadId: nextLead?.id ?? null,
        leadName: nextLead?.name,
        leadCategory: nextLead?.category,
        updatedAt: Date.now(),
      });
    }
  };

  const handleSend = async (e?: React.FormEvent, presetText?: string) => {
    if (e) e.preventDefault();
    const messageText = (presetText ?? draftText).trim();
    const filesToSend = [...pendingAttachments];
    if ((!messageText && filesToSend.length === 0) || loading) return;

    setLoading(true);
    setError(null);

    const now = Date.now();
    const userMessage: CoachChatMessage = {
      id: `u-${now}`,
      role: 'user',
      text: messageText,
      attachments: filesToSend.length ? filesToSend : undefined,
      createdAt: now,
    };

    let targetChatId = activeChat?.id ?? null;
    const priorMessages = [...activeMessages];
    const nextWithUser = [...priorMessages, userMessage];

    try {
      // Persist user turn immediately so screenshots & drafts are never lost
      if (targetChatId === null) {
        const fallbackTitle =
          messageText.slice(0, 42) ||
          (filesToSend[0]?.name ? `Image: ${filesToSend[0].name}` : 'New Chat');
        targetChatId = await db.coachChats.add({
          title: fallbackTitle,
          leadId: selectedLead?.id ?? null,
          leadName: selectedLead?.name,
          leadCategory: selectedLead?.category,
          messages: nextWithUser,
          createdAt: now,
          updatedAt: now,
        });
        initializedRef.current = true;
        setActiveChatId(targetChatId);
      } else {
        await db.coachChats.update(targetChatId, {
          messages: nextWithUser,
          updatedAt: now,
        });
      }

      setDraftText('');
      setPendingAttachments([]);

      const historyPayload = priorMessages.slice(-12).map((m) => ({
        role: m.role,
        text:
          m.role === 'user'
            ? m.text || `[Shared ${m.attachments?.length || 0} attachment(s)]`
            : m.coaching?.answer || m.coaching?.advice || m.text,
      }));

      const settings = await getUserSettings();
      const res = await apiFetch('/api/reply/coach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prospectReply: messageText,
          attachments: filesToSend,
          history: historyPayload,
          leadContext: buildLeadContextText(selectedLead),
          leadName: selectedLead?.name,
          leadCategory: selectedLead?.category,
          auditIssues: selectedLead?.audit?.issues,
          myName: settings.myName,
          agencyName: settings.agencyName,
          myServiceDescription: settings.serviceDescription,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Chat request failed');

      const replyText = data.answer || data.advice || '';
      const assistantMsg: CoachChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: replyText,
        coaching: data,
        createdAt: Date.now(),
      };

      const latestChat = await db.coachChats.get(targetChatId);
      const updatedMessages = [...(latestChat?.messages || nextWithUser), assistantMsg];
      const shouldRename =
        priorMessages.length === 0 && typeof data.chatTitle === 'string' && data.chatTitle.trim();

      await db.coachChats.update(targetChatId, {
        ...(shouldRename ? { title: data.chatTitle.trim() } : {}),
        messages: updatedMessages,
        updatedAt: Date.now(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to get an answer right now');
    } finally {
      setLoading(false);
    }
  };

  const handleLogAndSendWhatsApp = async (
    userSourceText: string,
    recommendedStatus: LeadStatus,
    message: string
  ) => {
    if (!selectedLead?.id) return;
    await db.outreach.add({
      leadId: selectedLead.id,
      type: 'reply',
      content: `${userSourceText ? `Prospect / Thread: "${userSourceText}"\n\n` : ''}My response: ${message}`,
      createdAt: Date.now(),
    });
    if (recommendedStatus) {
      await db.leads.update(selectedLead.id, {
        status: recommendedStatus,
        lastContactAt: Date.now(),
      });
    }
  };

  const filteredChats = chatSearch.trim()
    ? chats.filter(
        (c) =>
          c.title.toLowerCase().includes(chatSearch.toLowerCase()) ||
          (c.leadName || '').toLowerCase().includes(chatSearch.toLowerCase())
      )
    : chats;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Reply Coach &amp; AI Chat
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Ask any question, send any image or screenshot for direct answers, and switch freely between old and new chats.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Dashboard</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowMobileChats((v) => !v)}
            className="lg:hidden min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <History className="w-4 h-4" />
            <span className="tabular-nums">Chats ({chats.length})</span>
          </button>

          <button
            type="button"
            onClick={handleStartNewChat}
            className="min-h-[44px] px-4 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>New Chat</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Saved Chats Sidebar */}
        <aside
          className={`${
            showMobileChats ? 'block' : 'hidden'
          } lg:block lg:col-span-4 xl:col-span-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 space-y-3`}
        >
          <div className="flex items-center justify-between gap-2 px-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Saved Chats (<span className="tabular-nums">{chats.length}</span>)
            </span>
            <button
              type="button"
              onClick={handleStartNewChat}
              className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer whitespace-nowrap"
            >
              + New
            </button>
          </div>

          {chats.length > 4 && (
            <input
              type="search"
              value={chatSearch}
              onChange={(e) => setChatSearch(e.target.value)}
              placeholder="Filter chats..."
              className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
          )}

          {filteredChats.length === 0 ? (
            <p className="text-xs text-slate-500 px-2 py-4 text-center">
              {chats.length === 0
                ? 'Start your first conversation — all old & new chats save here automatically.'
                : 'No matching chats.'}
            </p>
          ) : (
            <div className="space-y-1 max-h-[540px] overflow-y-auto pr-0.5">
              {filteredChats.map((thread) => {
                const isActive = thread.id === activeChat?.id;
                return (
                  <div
                    key={thread.id}
                    onClick={() => handleSelectChat(thread)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleSelectChat(thread);
                      }
                    }}
                    className={`group p-3 rounded-xl border transition-colors cursor-pointer flex items-start justify-between gap-2 ${
                      isActive
                        ? 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700'
                        : 'bg-transparent border-transparent hover:bg-slate-50 dark:hover:bg-slate-950'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {thread.title}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                        {thread.leadName ? `${thread.leadName} · ` : ''}
                        {thread.messages.length} msg · {formatShortDate(thread.updatedAt)}
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label={`Delete chat ${thread.title}`}
                      onClick={(e) => handleDeleteChat(e, thread.id)}
                      className="min-w-[28px] min-h-[28px] rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </aside>

        {/* Active Chat Workspace */}
        <section
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={async (e) => {
            e.preventDefault();
            setIsDragging(false);
            if (e.dataTransfer?.files?.length) {
              await handleAddFiles(e.dataTransfer.files);
            }
          }}
          className={`lg:col-span-8 xl:col-span-9 rounded-2xl bg-white dark:bg-slate-900 border ${
            isDragging
              ? 'border-blue-500 ring-2 ring-blue-500/20'
              : 'border-slate-200 dark:border-slate-800'
          } flex flex-col overflow-hidden`}
        >
          {/* Context Top Strip */}
          <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-950/50">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <label htmlFor="coach-lead" className="text-xs font-semibold text-slate-600 dark:text-slate-400 shrink-0">
                Optional Lead:
              </label>
              <select
                id="coach-lead"
                value={resolvedLeadId}
                onChange={(e) => handleLeadChange(e.target.value)}
                className="flex-1 max-w-md min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium"
              >
                <option value="">None (General AI Chatbot)</option>
                {leads.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.category} · {l.city})
                  </option>
                ))}
              </select>
            </div>

            {selectedLead?.phone && (
              <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 tabular-nums whitespace-nowrap">
                WhatsApp ready: {selectedLead.phone}
              </div>
            )}
          </div>

          {/* Conversation Feed */}
          <div className="p-4 sm:p-5 space-y-5 min-h-[380px] max-h-[580px] overflow-y-auto">
            {activeMessages.length === 0 ? (
              <div className="py-8 text-center space-y-4 max-w-xl mx-auto">
                <Sparkles className="w-7 h-7 text-blue-600 dark:text-blue-400 mx-auto" />
                <div className="space-y-1">
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    Ask anything or drop any image
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    Ask general questions, math, coding, writing, or attach/paste (Ctrl+V) screenshots, photos, receipts, or PDFs for clear answers.
                  </p>
                </div>

                <div className="flex flex-wrap justify-center gap-2 pt-1">
                  {STARTER_PROMPTS.map((ex) => (
                    <button
                      key={ex}
                      type="button"
                      onClick={() => handleSend(undefined, ex)}
                      className="px-3 min-h-[36px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs text-slate-700 dark:text-slate-300 cursor-pointer"
                    >
                      {ex}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              activeMessages.map((msg, msgIdx) => {
                if (msg.role === 'user') {
                  return (
                    <div key={msg.id} className="flex justify-end">
                      <div className="max-w-2xl rounded-2xl bg-slate-900 dark:bg-slate-800 text-white px-4 py-3 space-y-2.5">
                        {msg.attachments && msg.attachments.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {msg.attachments.map((att, attIdx) =>
                              att.kind === 'image' ? (
                                <button
                                  key={attIdx}
                                  type="button"
                                  onClick={() => setLightboxImage(att)}
                                  className="block rounded-xl overflow-hidden border border-white/15 cursor-pointer"
                                >
                                  <img
                                    src={att.dataUrl}
                                    alt={att.name}
                                    referrerPolicy="no-referrer"
                                    className="w-36 h-28 object-cover"
                                  />
                                </button>
                              ) : (
                                <div
                                  key={attIdx}
                                  className="px-2.5 py-1.5 rounded-lg bg-white/10 text-xs inline-flex items-center gap-1.5"
                                >
                                  <FileText className="w-3.5 h-3.5 shrink-0" />
                                  <span className="max-w-[180px] truncate">{att.name}</span>
                                </div>
                              )
                            )}
                          </div>
                        )}
                        {msg.text && (
                          <p className="text-sm leading-relaxed whitespace-pre-wrap">
                            {msg.text}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                }

                const coaching = msg.coaching;
                const isLegacyCoachCards = Boolean(
                  coaching &&
                    !coaching.isGeneralChat &&
                    (coaching.intent || (coaching.options && coaching.options.length > 0))
                );
                const answerBody = coaching?.answer || coaching?.advice || msg.text || '';
                const prevUserMsg =
                  msgIdx > 0 && activeMessages[msgIdx - 1]?.role === 'user'
                    ? activeMessages[msgIdx - 1].text
                    : '';

                return (
                  <div key={msg.id} className="space-y-3">
                    {isLegacyCoachCards && coaching ? (
                      <div className="space-y-3">
                        <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-blue-600 dark:text-blue-400">
                              Intent: {coaching.intent}
                            </span>
                            {coaching.recommendedStatus && (
                              <span className="text-slate-600 dark:text-slate-300 font-medium">
                                Status:{' '}
                                <strong>
                                  {LEAD_STATUS_LABEL[coaching.recommendedStatus] ||
                                    coaching.recommendedStatus}
                                </strong>
                              </span>
                            )}
                          </div>
                          <p className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
                            {coaching.advice}
                          </p>
                        </div>

                        {coaching.options && coaching.options.length > 0 && (
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                            {coaching.options.map((opt, idx) => {
                              const copyId = `${msg.id}-${idx}`;
                              return (
                                <article
                                  key={idx}
                                  className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-3"
                                >
                                  <div className="space-y-1.5">
                                    <div className="text-xs font-semibold text-slate-900 dark:text-white">
                                      {opt.tone}
                                    </div>
                                    <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                                      {opt.message}
                                    </p>
                                  </div>

                                  <div className="flex flex-wrap items-center gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800">
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        await navigator.clipboard.writeText(opt.message);
                                        setCopiedKey(copyId);
                                        setTimeout(() => setCopiedKey(null), 1600);
                                      }}
                                      className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                                    >
                                      {copiedKey === copyId ? (
                                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                                      ) : (
                                        <Copy className="w-3.5 h-3.5" />
                                      )}
                                      <span>{copiedKey === copyId ? 'Copied' : 'Copy'}</span>
                                    </button>

                                    {selectedLead?.phone && coaching.recommendedStatus && (
                                      <a
                                        href={buildWhatsAppHref(selectedLead.phone, opt.message)}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        onClick={() =>
                                          handleLogAndSendWhatsApp(
                                            prevUserMsg,
                                            coaching.recommendedStatus!,
                                            opt.message
                                          )
                                        }
                                        className="min-h-[36px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                                      >
                                        <MessageCircle className="w-3.5 h-3.5" />
                                        <span>Send</span>
                                      </a>
                                    )}
                                  </div>
                                </article>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="max-w-3xl p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                        <FormattedChatText text={answerBody} />
                        {coaching?.sources && coaching.sources.length > 0 && (
                          <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 flex flex-wrap gap-2 text-[11px]">
                            <span className="font-semibold text-slate-500">Sources:</span>
                            {coaching.sources.map((src, sIdx) => (
                              <a
                                key={sIdx}
                                href={src.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-blue-600 dark:text-blue-400 hover:underline truncate max-w-[200px]"
                              >
                                {src.title}
                              </a>
                            ))}
                          </div>
                        )}
                        <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 flex items-center justify-end">
                          <button
                            type="button"
                            onClick={async () => {
                              await navigator.clipboard.writeText(answerBody);
                              setCopiedKey(msg.id);
                              setTimeout(() => setCopiedKey(null), 1600);
                            }}
                            className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 cursor-pointer"
                          >
                            {copiedKey === msg.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            <span>{copiedKey === msg.id ? 'Copied' : 'Copy'}</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {loading && (
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
                <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                <span>Thinking...</span>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {error && (
            <div className="mx-4 mb-3 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {/* Multimodal Composer Footer */}
          <form
            onSubmit={(e) => handleSend(e)}
            className="p-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-2.5"
          >
            {pendingAttachments.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {pendingAttachments.map((att, idx) => (
                  <div
                    key={idx}
                    className="relative flex items-center gap-2 p-1.5 pr-7 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    {att.kind === 'image' ? (
                      <img
                        src={att.dataUrl}
                        alt={att.name}
                        referrerPolicy="no-referrer"
                        className="w-10 h-10 rounded-lg object-cover"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center">
                        <FileText className="w-4 h-4 text-slate-500" />
                      </div>
                    )}
                    <span className="text-xs text-slate-700 dark:text-slate-300 max-w-[140px] truncate">
                      {att.name}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${att.name}`}
                      onClick={() =>
                        setPendingAttachments((p) => p.filter((_, i) => i !== idx))
                      }
                      className="absolute top-1 right-1 w-5 h-5 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-rose-600 hover:text-white flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
              <div className="flex-1 flex flex-col gap-1.5">
                <textarea
                  rows={2}
                  value={draftText}
                  onChange={(e) => setDraftText(e.target.value)}
                  onPaste={handlePaste}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSend();
                    }
                  }}
                  placeholder="Ask anything, paste code/text, or attach/paste any image (Ctrl+V)..."
                  className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
                />
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,.pdf,.txt,.md,.csv,.json,.html,.htm,.eml,audio/*"
                  multiple
                  onChange={async (e) => {
                    if (e.target.files) {
                      await handleAddFiles(e.target.files);
                    }
                    e.target.value = '';
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-300 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Paperclip className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>Image / File</span>
                </button>

                <button
                  type="submit"
                  disabled={loading || (!draftText.trim() && pendingAttachments.length === 0)}
                  className="min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  {loading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                  <span>Send</span>
                </button>
              </div>
            </div>
          </form>
        </section>
      </div>

      {/* Screenshot Preview Modal */}
      {lightboxImage && (
        <div
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-3xl w-full bg-slate-900 rounded-2xl border border-slate-700 overflow-hidden"
          >
            <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between text-xs text-slate-300">
              <span className="truncate">{lightboxImage.name}</span>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={lightboxImage.dataUrl}
              alt={lightboxImage.name}
              referrerPolicy="no-referrer"
              className="w-full max-h-[78vh] object-contain bg-black"
            />
          </div>
        </div>
      )}
    </div>
  );
}
