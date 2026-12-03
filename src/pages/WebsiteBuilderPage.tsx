import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileCode2,
  FolderArchive,
  Globe,
  HelpCircle,
  History,
  ImagePlus,
  Layers,
  Loader2,
  MessageSquare,
  Monitor,
  MousePointerClick,
  Paperclip,
  Plus,
  Rocket,
  RotateCcw,
  Search,
  Send,
  Server,
  Smartphone,
  Sparkles,
  Square,
  Tablet,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  InteractivePreviewCanvas,
  type PreviewDeviceMode,
} from '../components/InteractivePreviewCanvas';
import {
  StudioLibraryAndVault,
  StudioSplitCodeEditor,
  StudioVisualInspectorPanel,
} from '../components/StudioIdeWorkspace';
import { StudioLaunchCenter } from '../components/StudioLaunchCenter';
import type { InspectedElementData } from '../lib/studio-ide';
import { db, useDexieQuery } from '../lib/db';
import { DESIGN_LANGUAGES } from '../lib/design-languages';
import {
  downloadHtmlFile,
  downloadWebsiteBundleZip,
  formatShortDate,
} from '../lib/format';
import { BACKEND_INTEGRATION_PRESETS } from '../lib/gemini';
import { LANGUAGE_LABELS, sanitizeHtmlForStudioPreview } from '../lib/preview-sanitize';
import { apiFetch } from '../lib/session';
import type {
  BackendGuideData,
  BrandColorsConfig,
  BuilderChatMessage,
  BuilderClarificationResult,
  BuilderProject,
  BuilderRevision,
  CodeStackId,
  DemoSite,
  DesignLanguageId,
  ExternalHostProvider,
  Lead,
  NamedBuilderImage,
  PublicBusinessInfo,
} from '../lib/types';

interface WebsiteBuilderPageProps {
  onNavigate: (path: string) => void;
}

const QUICK_EDIT_PROMPTS = [
  'Apply Neo-Brutal Pop style with emerald #0A3D2A & yellow #FFD400 shadows',
  'Add a transparent 3-tier pricing comparison section',
  'Make hero headline punchier and enlarge primary booking CTA',
  'Add customer reviews slider and sticky mobile WhatsApp bar',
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

function deriveLegacyMessages(proj: BuilderProject): BuilderChatMessage[] {
  if (proj.messages && proj.messages.length > 0) {
    return proj.messages;
  }
  const derived: BuilderChatMessage[] = [];
  if (proj.prompt) {
    derived.push({
      id: `u-init-${proj.createdAt}`,
      role: 'user',
      text: proj.prompt,
      createdAt: proj.createdAt,
    });
  }
  (proj.history || []).forEach((rev, idx) => {
    if (idx > 0) {
      derived.push({
        id: `u-${rev.id}`,
        role: 'user',
        text: rev.instruction,
        createdAt: rev.createdAt,
      });
    }
    derived.push({
      id: `a-${rev.id}`,
      role: 'assistant',
      text:
        idx === 0
          ? `Built "${proj.name}" (${proj.engineLabel || 'Studio Build'}).`
          : `Applied edit: ${rev.instruction}`,
      htmlSnapshot: rev.html,
      createdAt: rev.createdAt,
    });
  });
  return derived;
}

export function WebsiteBuilderPage({ onNavigate }: WebsiteBuilderPageProps) {
  const { data: savedProjects = [] } = useDexieQuery(
    () => db.builderProjects.orderBy('updatedAt').reverse().toArray(),
    []
  );
  const { data: existingDemos = [] } = useDexieQuery(
    () => db.demos.orderBy('createdAt').reverse().toArray(),
    []
  );

  // Active Chat / Website State
  const [activeProjectId, setActiveProjectId] = useState<number | null>(null);
  const [linkedDemoSlug, setLinkedDemoSlug] = useState<string | null>(null);
  const [linkedLead, setLinkedLead] = useState<Lead | null>(null);

  const [projectName, setProjectName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [designStyle, setDesignStyle] = useState<DesignLanguageId | 'custom'>('neo_brutal');
  const [mode, setMode] = useState<'single' | 'arena'>('arena');
  const [pageStructure, setPageStructure] = useState<'single' | 'multipage'>('multipage');
  const [customPages, setCustomPages] = useState<string[]>([
    'Home',
    'Services',
    'About',
    'Portfolio',
    'Contact',
  ]);
  const [customPageInput, setCustomPageInput] = useState('');
  const [codeStack, setCodeStack] = useState<CodeStackId>('html5');
  const [targetLanguage, setTargetLanguage] = useState<string>('auto');
  const [brandColors, setBrandColors] = useState<BrandColorsConfig>({});
  const [publicBusinessInfo, setPublicBusinessInfo] = useState<PublicBusinessInfo>({});
  const [integrationModes, setIntegrationModes] = useState<Record<string, string>>({});
  const [clarification, setClarification] = useState<BuilderClarificationResult | null>(null);
  const [clarifying, setClarifying] = useState(false);
  const [showColorsAndInfo, setShowColorsAndInfo] = useState(false);

  const [backendPreset, setBackendPreset] = useState<string>('static');
  const [backendIntegrations, setBackendIntegrations] = useState<string[]>([]);
  const [integrationSearchInput, setIntegrationSearchInput] = useState('');
  const [includeFreeQuoteSection, setIncludeFreeQuoteSection] = useState<boolean>(false);
  const [hostProvider, setHostProvider] = useState<ExternalHostProvider>('ship_page');

  // Backend Q&A Assistant State
  const [backendQaMessages, setBackendQaMessages] = useState<
    Array<{ id: string; role: 'user' | 'assistant'; text: string }>
  >([
    {
      id: 'init',
      role: 'assistant',
      text: 'Hi! I can explain any part of your website backend, database, or hosting setup in simple, step-by-step terms. Click a quick question below or ask me anything!',
    },
  ]);
  const [backendQaInput, setBackendQaInput] = useState('');
  const [backendQaLoading, setBackendQaLoading] = useState(false);
  const [selectedHostingTab, setSelectedHostingTab] = useState<
    'cloudflare' | 'vercel' | 'netlify'
  >('cloudflare');

  const [inspirationUrlInput, setInspirationUrlInput] = useState('');
  const [inspirationUrls, setInspirationUrls] = useState<string[]>([]);
  const [namedImages, setNamedImages] = useState<NamedBuilderImage[]>([]);
  const [imageUrlInput, setImageUrlInput] = useState('');
  const [imageLabelInput, setImageLabelInput] = useState('');
  const [imageRoleInput, setImageRoleInput] = useState<NamedBuilderImage['role']>('hero');

  // Studio Workspace Output State
  const [htmlA, setHtmlA] = useState('');
  const [htmlB, setHtmlB] = useState('');
  const [arenaTab, setArenaTab] = useState<'a' | 'b' | 'split'>('a');
  const [engineLabel, setEngineLabel] = useState('');
  const [backendGuide, setBackendGuide] = useState<BackendGuideData | undefined>();
  const [previewDevice, setPreviewDevice] = useState<PreviewDeviceMode>('desktop');
  const [activeViewMode, setActiveViewMode] = useState<
    'preview' | 'visual' | 'code' | 'library' | 'launch' | 'backend'
  >('preview');
  const [inspectedElement, setInspectedElement] = useState<InspectedElementData | null>(null);
  const [showBuildOptions, setShowBuildOptions] = useState(true);
  const [copiedGuideKey, setCopiedGuideKey] = useState<string | null>(null);
  const [showAdvancedCode, setShowAdvancedCode] = useState(false);

  // Live Preview Link & Teardown Metadata
  const [liveSlug, setLiveSlug] = useState<string | undefined>();
  const [liveUrl, setLiveUrl] = useState<string | undefined>();
  const [liveHostProvider, setLiveHostProvider] = useState<ExternalHostProvider>('ship_page');
  const [claimUrl, setClaimUrl] = useState<string | undefined>();
  const [claimToken, setClaimToken] = useState<string | undefined>();
  const [externalSlug, setExternalSlug] = useState<string | undefined>();
  const [linkStatus, setLinkStatus] = useState<'draft' | 'live' | 'ended'>('draft');

  // Conversational Chat & Revisions
  const [messages, setMessages] = useState<BuilderChatMessage[]>([]);
  const [history, setHistory] = useState<BuilderRevision[]>([]);
  const [editInstruction, setEditInstruction] = useState('');
  const [editNamedImages, setEditNamedImages] = useState<NamedBuilderImage[]>([]);

  // Left Sidebar & Import Already-Made Site Controls
  const [chatSearch, setChatSearch] = useState('');
  const [showMobileChats, setShowMobileChats] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [importSiteName, setImportSiteName] = useState('');
  const [importHtmlText, setImportHtmlText] = useState('');

  // Async action flags
  const [generating, setGenerating] = useState(false);
  const [editing, setEditing] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [endingLink, setEndingLink] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const editFileInputRef = useRef<HTMLInputElement | null>(null);
  const htmlUploadRef = useRef<HTMLInputElement | null>(null);

  const activeHtml = arenaTab === 'b' && htmlB ? htmlB : htmlA;

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, editing]);

  const loadProjectIntoEditor = (proj: BuilderProject) => {
    setActiveProjectId(proj.id ?? null);
    setLinkedDemoSlug(proj.slug && existingDemos.some((d) => d.slug === proj.slug) ? proj.slug : null);
    setProjectName(proj.name);
    setPrompt(proj.prompt);
    setDesignStyle(proj.designStyle);
    setMode(proj.mode);
    setPageStructure(proj.pageStructure || 'multipage');
    setCustomPages(
      proj.customPages && proj.customPages.length > 0
        ? proj.customPages
        : ['Home', 'Services', 'About', 'Portfolio', 'Contact']
    );
    setCodeStack(proj.codeStack || 'html5');
    setTargetLanguage(proj.targetLanguage || 'auto');
    setBrandColors(proj.brandColors || {});
    setPublicBusinessInfo(proj.publicBusinessInfo || {});
    setIntegrationModes(proj.integrationModes || {});
    setClarification(null);
    setBackendPreset(proj.backendPreset || 'static');
    setBackendIntegrations(
      proj.backendIntegrations && proj.backendIntegrations.length > 0
        ? proj.backendIntegrations
        : proj.backendPreset && proj.backendPreset !== 'static'
          ? [proj.backendPreset]
          : []
    );
    setIncludeFreeQuoteSection(Boolean(proj.includeFreeQuoteSection));
    setNamedImages(proj.namedImages || []);
    setBackendGuide(proj.backendGuide);
    setHtmlA(proj.html);
    setHtmlB(proj.variantBHtml || '');
    setArenaTab('a');
    setActiveViewMode('preview');
    setEngineLabel(proj.engineLabel || 'Studio Build');
    setLiveSlug(proj.slug);
    setLiveUrl(proj.url);
    setLiveHostProvider(proj.hostProvider || 'ship_page');
    setClaimUrl(proj.claimUrl);
    setClaimToken(proj.claimToken);
    setExternalSlug(proj.externalSlug);
    setLinkStatus(proj.status);
    setHistory(proj.history || []);
    setMessages(deriveLegacyMessages(proj));
    setShowBuildOptions(false);
    setShowMobileChats(false);
    setError(null);
    setStatusMessage(`Loaded chat "${proj.name}"`);
  };

  const loadExistingDemoIntoEditor = async (demo: DemoSite) => {
    setShowImportModal(false);
    setShowMobileChats(false);
    setError(null);

    // Reuse an existing BuilderProject linked to this demo slug if already created
    const existingProj = savedProjects.find((p) => p.slug === demo.slug);
    if (existingProj) {
      loadProjectIntoEditor(existingProj);
      return;
    }

    const now = Date.now();
    const initPrompt =
      demo.customBrief ||
      `Edit existing ${demo.templateFamily} website for ${demo.leadName || demo.slug}`;
    const initHistory: BuilderRevision[] = [
      {
        id: `demo-init-${now}`,
        instruction: `Imported Demo Site: ${demo.leadName || demo.slug}`,
        html: demo.html,
        createdAt: demo.createdAt || now,
      },
    ];
    const initMessages: BuilderChatMessage[] = [
      {
        id: `a-demo-${now}`,
        role: 'assistant',
        text: `Loaded existing Demo Site "${demo.leadName || demo.slug}". Tell me what sections, colors, copy, or images you'd like to change.`,
        htmlSnapshot: demo.html,
        createdAt: now,
      },
    ];

    const record: Omit<BuilderProject, 'id'> = {
      name: demo.leadName || demo.slug,
      prompt: initPrompt,
      designStyle: demo.designLanguage || 'minimal_lux',
      mode: 'single',
      html: demo.html,
      engineLabel: `Imported Demo (${demo.templateFamily})`,
      leadId: demo.leadId || undefined,
      slug: demo.slug,
      url: demo.status === 'active' ? demo.url : undefined,
      hostProvider: demo.hostProvider || 'ship_page',
      claimUrl: demo.claimUrl,
      claimToken: demo.claimToken,
      externalSlug: demo.externalSlug,
      status: demo.status === 'active' ? 'live' : demo.status === 'expired' ? 'ended' : 'draft',
      history: initHistory,
      messages: initMessages,
      createdAt: now,
      updatedAt: now,
    };

    const newId = await db.builderProjects.add(record);
    setActiveProjectId(newId);
    setLinkedDemoSlug(demo.slug);
    setLinkedLead(null);
    setProjectName(record.name);
    setPrompt(initPrompt);
    setDesignStyle(record.designStyle);
    setMode('single');
    setInspirationUrls(demo.inspirationUrls || []);
    setHtmlA(demo.html);
    setHtmlB('');
    setArenaTab('a');
    setEngineLabel(record.engineLabel || 'Imported Demo');
    setLiveSlug(demo.slug);
    setLiveUrl(record.url);
    setLiveHostProvider(demo.hostProvider || 'ship_page');
    setClaimUrl(demo.claimUrl);
    setClaimToken(demo.claimToken);
    setExternalSlug(demo.externalSlug);
    setLinkStatus(record.status);
    setHistory(initHistory);
    setMessages(initMessages);
    setShowBuildOptions(false);
    setStatusMessage(`Loaded existing website "${record.name}" into chat editor.`);
  };

  const handleImportCustomHtml = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedHtml = importHtmlText.trim();
    if (!trimmedHtml) {
      setError('Paste or upload an HTML file first.');
      return;
    }
    const cleanName = importSiteName.trim() || 'Imported Website';
    const safeHtml = sanitizeHtmlForStudioPreview(trimmedHtml);
    const now = Date.now();
    const initHistory: BuilderRevision[] = [
      {
        id: `import-${now}`,
        instruction: `Imported custom HTML: ${cleanName}`,
        html: safeHtml,
        createdAt: now,
      },
    ];
    const initMessages: BuilderChatMessage[] = [
      {
        id: `a-import-${now}`,
        role: 'assistant',
        text: `Imported custom HTML for "${cleanName}". Tell me any layout, color, text, or section edits you'd like to make.`,
        htmlSnapshot: safeHtml,
        createdAt: now,
      },
    ];

    const record: Omit<BuilderProject, 'id'> = {
      name: cleanName,
      prompt: `Custom imported HTML website for ${cleanName}`,
      designStyle: 'custom',
      mode: 'single',
      html: safeHtml,
      engineLabel: 'Imported Custom HTML',
      status: 'draft',
      history: initHistory,
      messages: initMessages,
      createdAt: now,
      updatedAt: now,
    };

    const newId = await db.builderProjects.add(record);
    setActiveProjectId(newId);
    setLinkedDemoSlug(null);
    setLinkedLead(null);
    setProjectName(cleanName);
    setPrompt(record.prompt);
    setDesignStyle('custom');
    setMode('single');
    setBackendGuide(undefined);
    setActiveViewMode('preview');
    setHtmlA(safeHtml);
    setHtmlB('');
    setArenaTab('a');
    setEngineLabel('Imported Custom HTML');
    setLiveSlug(undefined);
    setLiveUrl(undefined);
    setLinkStatus('draft');
    setHistory(initHistory);
    setMessages(initMessages);
    setShowImportModal(false);
    setShowBuildOptions(false);
    setImportSiteName('');
    setImportHtmlText('');
    setStatusMessage(`Imported "${cleanName}" — ask for any live edits below.`);
  };

  // Load query params (?demo=<slug>, ?lead=<id>, or ?project=<id>) cleanly
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const demoSlug = params.get('demo');
    const leadParam = params.get('lead');
    const projectParam = params.get('project');

    if (demoSlug) {
      db.demos
        .where('slug')
        .equals(demoSlug)
        .first()
        .then((demo) => {
          if (demo) loadExistingDemoIntoEditor(demo);
        });
    } else if (leadParam) {
      const id = Number(leadParam);
      if (!Number.isNaN(id)) {
        db.leads.get(id).then((lead) => {
          if (!lead) return;
          setLinkedLead(lead);
          setProjectName(lead.name);
          setPublicBusinessInfo({
            phone: lead.phone || '',
            whatsapp: lead.whatsappCheck?.e164 || lead.phone || '',
            email: lead.email || '',
            address: lead.address || '',
            hours: lead.openingHours || '',
          });
          setPrompt(
            `Build a conversion-focused multi-page website for ${lead.name}, a ${lead.category} in ${lead.city}.${
              lead.address ? ` Address: ${lead.address}.` : ''
            }${lead.phone ? ` Phone: ${lead.phone}.` : ''}`
          );
          setShowBuildOptions(true);
        });
      }
    } else if (projectParam) {
      const pid = Number(projectParam);
      if (!Number.isNaN(pid)) {
        db.builderProjects.get(pid).then((proj) => {
          if (proj) loadProjectIntoEditor(proj);
        });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const persistProject = async (overrides: Partial<BuilderProject> = {}) => {
    const now = Date.now();
    const record: Omit<BuilderProject, 'id'> = {
      name: overrides.name ?? (projectName.trim() || 'Untitled Website'),
      prompt: overrides.prompt ?? prompt.trim(),
      designStyle: overrides.designStyle ?? designStyle,
      mode: overrides.mode ?? mode,
      pageStructure: overrides.pageStructure ?? pageStructure,
      customPages: overrides.customPages ?? customPages,
      codeStack: overrides.codeStack ?? codeStack,
      targetLanguage: overrides.targetLanguage ?? targetLanguage,
      brandColors: overrides.brandColors ?? brandColors,
      publicBusinessInfo: overrides.publicBusinessInfo ?? publicBusinessInfo,
      integrationModes: overrides.integrationModes ?? integrationModes,
      backendPreset: overrides.backendPreset ?? backendPreset,
      backendIntegrations: overrides.backendIntegrations ?? backendIntegrations,
      includeFreeQuoteSection:
        overrides.includeFreeQuoteSection ?? includeFreeQuoteSection,
      namedImages: overrides.namedImages ?? namedImages,
      backendGuide: overrides.backendGuide ?? backendGuide,
      html: overrides.html ?? activeHtml,
      variantBHtml: overrides.variantBHtml ?? (htmlB || undefined),
      engineLabel: overrides.engineLabel ?? (engineLabel || 'Studio'),
      leadId: linkedLead?.id,
      slug: overrides.slug ?? liveSlug,
      url: overrides.url ?? liveUrl,
      hostProvider: overrides.hostProvider ?? liveHostProvider,
      claimUrl: overrides.claimUrl ?? claimUrl,
      claimToken: overrides.claimToken ?? claimToken,
      externalSlug: overrides.externalSlug ?? externalSlug,
      status: overrides.status ?? linkStatus,
      history: overrides.history ?? history,
      messages: overrides.messages ?? messages,
      createdAt: now,
      updatedAt: now,
    };

    if (activeProjectId !== null) {
      await db.builderProjects.update(activeProjectId, {
        ...record,
        createdAt: undefined,
      });
      return activeProjectId;
    }
    const id = await db.builderProjects.add(record);
    setActiveProjectId(id);
    return id;
  };

  const handleDirectHtmlCommit = async (nextHtml: string, summary: string) => {
    const now = Date.now();
    const editingB = arenaTab === 'b' && Boolean(htmlB);
    const rev: BuilderRevision = {
      id: `ide-${now}`,
      instruction: summary,
      html: nextHtml,
      createdAt: now,
    };
    const nextHistory = [...history, rev].slice(-20);
    const nextMessages: BuilderChatMessage[] = [
      ...messages,
      {
        id: `a-ide-${now}`,
        role: 'assistant',
        text: summary,
        htmlSnapshot: nextHtml,
        createdAt: now,
      },
    ];

    if (editingB) {
      setHtmlB(nextHtml);
    } else {
      setHtmlA(nextHtml);
    }
    setHistory(nextHistory);
    setMessages(nextMessages);
    setStatusMessage(summary);

    await persistProject({
      html: editingB ? htmlA : nextHtml,
      variantBHtml: editingB ? nextHtml : htmlB || undefined,
      history: nextHistory,
      messages: nextMessages,
    });
  };

  const handleStartNewChat = () => {
    setActiveProjectId(null);
    setLinkedDemoSlug(null);
    setLinkedLead(null);
    setProjectName('');
    setPrompt('');
    setPageStructure('multipage');
    setCustomPages(['Home', 'Services', 'About', 'Portfolio', 'Contact']);
    setCustomPageInput('');
    setCodeStack('html5');
    setTargetLanguage('auto');
    setBrandColors({});
    setPublicBusinessInfo({});
    setIntegrationModes({});
    setClarification(null);
    setBackendPreset('static');
    setBackendIntegrations([]);
    setIntegrationSearchInput('');
    setIncludeFreeQuoteSection(false);
    setInspirationUrls([]);
    setNamedImages([]);
    setEditNamedImages([]);
    setBackendGuide(undefined);
    setHtmlA('');
    setHtmlB('');
    setEngineLabel('');
    setHistory([]);
    setMessages([]);
    setLiveUrl(undefined);
    setLiveSlug(undefined);
    setLinkStatus('draft');
    setActiveViewMode('preview');
    setShowBuildOptions(true);
    setShowMobileChats(false);
    setError(null);
    setStatusMessage(null);
  };

  const handleAddCustomPage = (pageLabel?: string) => {
    const clean = (pageLabel ?? customPageInput).trim();
    if (!clean) return;
    if (!customPages.some((p) => p.toLowerCase() === clean.toLowerCase())) {
      setCustomPages((prev) => [...prev, clean]);
    }
    if (!pageLabel) setCustomPageInput('');
  };

  const handleResearchAndClarify = async () => {
    if (!prompt.trim() && !projectName.trim()) {
      setError('Enter a project name or prompt first so AI can research it.');
      return;
    }
    setClarifying(true);
    setError(null);
    try {
      const res = await apiFetch('/api/builder/clarify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: projectName.trim() || 'Studio Website',
          prompt: prompt.trim(),
          designStyle,
          pageStructure,
          customPages,
          backendIntegrations,
          targetLanguage,
          codeStack,
          leadData: linkedLead || undefined,
        }),
      });
      const data = (await res.json()) as BuilderClarificationResult & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Unable to analyze requirements');
      setClarification(data);
      // Seed default integration modes if choices exist and aren't set yet
      if (data.integrationChoices?.length) {
        setIntegrationModes((prev) => {
          const next = { ...prev };
          data.integrationChoices.forEach((choice) => {
            if (!next[choice.integrationId]) {
              next[choice.integrationId] = choice.recommendedOptionId;
            }
          });
          return next;
        });
      }
      if (data.missingPublicFields?.length) {
        setShowColorsAndInfo(true);
      }
      setStatusMessage('Research complete! Review any missing public details or delivery preferences below before building.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Research check failed');
    } finally {
      setClarifying(false);
    }
  };

  const toggleIntegration = (id: string) => {
    setBackendIntegrations((prev) => {
      const next = prev.includes(id)
        ? prev.filter((item) => item !== id)
        : [...prev, id];
      if (next.length > 0) {
        setBackendPreset(next[0]);
      } else {
        setBackendPreset('static');
      }
      return next;
    });
  };

  const handleAddCustomIntegration = () => {
    const custom = integrationSearchInput.trim();
    if (!custom) return;
    if (!backendIntegrations.includes(custom)) {
      setBackendIntegrations((prev) => [...prev, custom]);
      setBackendPreset(custom);
    }
    setIntegrationSearchInput('');
  };

  const handleAskBackendQa = async (questionText: string) => {
    const q = questionText.trim();
    if (!q || backendQaLoading) return;
    const userMsg = { id: `u-${Date.now()}`, role: 'user' as const, text: q };
    setBackendQaMessages((prev) => [...prev, userMsg]);
    setBackendQaInput('');
    setBackendQaLoading(true);
    try {
      const res = await apiFetch('/api/builder/backend-qa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: q,
          backendGuide,
          businessName: projectName || 'Studio Website',
          pageStructure,
          integrations: backendIntegrations,
          history: backendQaMessages.map((m) => ({ role: m.role, text: m.text })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to get answer');
      setBackendQaMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: data.answer || 'Setup verified.',
        },
      ]);
    } catch (err) {
      setBackendQaMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text:
            err instanceof Error
              ? err.message
              : 'Unable to connect to assistant right now.',
        },
      ]);
    } finally {
      setBackendQaLoading(false);
    }
  };

  const handleDeleteProject = async (
    e: React.MouseEvent,
    proj: BuilderProject
  ) => {
    e.stopPropagation();
    if (!proj.id) return;
    if (proj.status === 'live' && (proj.slug || proj.url)) {
      await apiFetch(`/api/demo/${proj.slug || 'external-preview'}/teardown`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          externalUrl: proj.url,
          hostProvider: proj.hostProvider,
          externalSlug: proj.externalSlug,
          claimToken: proj.claimToken,
          claimUrl: proj.claimUrl,
        }),
      }).catch(() => {});
    }
    await db.builderProjects.delete(proj.id);
    if (activeProjectId === proj.id) {
      handleStartNewChat();
    }
  };

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const compressed = await Promise.all(files.map(compressImageFile));
    setNamedImages((prev) => {
      const additions: NamedBuilderImage[] = compressed.map((url, idx) => {
        const rawName = files[idx]?.name?.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim();
        const isFirst = prev.length === 0 && idx === 0;
        return {
          id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          url,
          label: rawName || (isFirst ? 'Main Hero Banner' : `Showcase Photo ${prev.length + idx + 1}`),
          role: isFirst ? 'hero' : 'gallery',
        };
      });
      return [...prev, ...additions].slice(0, 10);
    });
    e.target.value = '';
  };

  const handleAddImageUrl = () => {
    const cleanUrl = imageUrlInput.trim();
    if (!cleanUrl || namedImages.length >= 10) return;
    setNamedImages((prev) => [
      ...prev,
      {
        id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        url: cleanUrl,
        label: imageLabelInput.trim() || `Photo ${prev.length + 1}`,
        role: imageRoleInput,
      },
    ]);
    setImageUrlInput('');
    setImageLabelInput('');
  };

  const handleEditImagesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const compressed = await Promise.all(files.slice(0, 4).map(compressImageFile));
    setEditNamedImages((prev) => {
      const additions: NamedBuilderImage[] = compressed.map((url, idx) => {
        const rawName = files[idx]?.name?.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim();
        return {
          id: `eimg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          url,
          label: rawName || `Edit Image ${prev.length + idx + 1}`,
          role: 'custom',
        };
      });
      return [...prev, ...additions].slice(0, 6);
    });
    e.target.value = '';
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() && !projectName.trim()) {
      setError('Describe what website you want to build.');
      return;
    }
    setGenerating(true);
    setError(null);
    setStatusMessage(null);

    const now = Date.now();
    const userPromptText =
      prompt.trim() || `Build a high-converting website for ${projectName.trim()}`;

    try {
      const res = await apiFetch('/api/builder/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: projectName.trim() || 'Studio Website',
          prompt: userPromptText,
          designStyle,
          mode,
          pageStructure,
          customPages: pageStructure === 'multipage' ? customPages : undefined,
          codeStack,
          targetLanguage,
          brandColors,
          publicBusinessInfo,
          integrationModes,
          backendPreset: backendIntegrations.length > 0 ? backendIntegrations[0] : 'static',
          backendIntegrations,
          includeFreeQuoteSection,
          inspirationUrls,
          namedImages,
          attachedImages: namedImages.map((i) => i.url),
          leadData: linkedLead || undefined,
          publish: false,
          hostProvider,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Generation failed');

      const nextHistory: BuilderRevision[] = [
        ...history,
        {
          id: String(Date.now()),
          instruction:
            history.length === 0
              ? 'Initial multi-architecture build'
              : `Rebuild: ${userPromptText.slice(0, 60)}`,
          html: data.html,
          createdAt: Date.now(),
        },
      ];

      const userTurn: BuilderChatMessage = {
        id: `u-${now}`,
        role: 'user',
        text: userPromptText,
        namedAttachments: namedImages.length ? namedImages.slice(0, 6) : undefined,
        attachments: namedImages.length ? namedImages.slice(0, 4).map((i) => i.url) : undefined,
        createdAt: now,
      };
      const assistantTurn: BuilderChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: data.variantBHtml
          ? `Built 2 bespoke architectures (${data.engineLabel || 'Dual Arena'}). Tap preview below to explore desktop, tablet & mobile popups${data.backendGuide ? ', or check the Backend & Hosting tab for deployment keys' : ''}.`
          : `Website build ready (${data.engineLabel || 'Studio'}). Tap preview to inspect interactively${data.backendGuide ? ', or open Backend & Hosting tab for platform setup' : ''}.`,
        htmlSnapshot: data.html,
        variantBHtmlSnapshot: data.variantBHtml || undefined,
        createdAt: Date.now(),
      };
      const nextMessages = [...messages, userTurn, assistantTurn];

      setHtmlA(data.html);
      setHtmlB(data.variantBHtml || '');
      setArenaTab('a');
      setActiveViewMode('preview');
      setBackendGuide(data.backendGuide);
      setEngineLabel(data.engineLabel || 'Dual-Architecture Studio');
      setHistory(nextHistory);
      setMessages(nextMessages);
      setLinkStatus('draft');
      setLiveUrl(undefined);
      setShowBuildOptions(false);

      await persistProject({
        html: data.html,
        variantBHtml: data.variantBHtml,
        backendGuide: data.backendGuide,
        engineLabel: data.engineLabel,
        history: nextHistory,
        messages: nextMessages,
        status: 'draft',
      });
      setStatusMessage(
        data.backendGuide
          ? 'Built website + Backend & Hosting setup guide! Inspect the Backend tab for env vars & Worker code.'
          : data.variantBHtml
            ? 'Built 2 architectures side-by-side — pick your favorite or tap the preview bar for fullscreen mode.'
            : 'Website built! Tap the preview bar below for full interactive popup view.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate website');
    } finally {
      setGenerating(false);
    }
  };

  const handleApplyEdit = async (e?: React.FormEvent, presetInstruction?: string) => {
    if (e) e.preventDefault();
    const instruction = (presetInstruction ?? editInstruction).trim();
    if (!instruction || !activeHtml || editing) return;

    const now = Date.now();
    const editAttachments = [...editNamedImages];
    const mergedNamed = editAttachments.length > 0 ? editAttachments : namedImages;

    const userTurn: BuilderChatMessage = {
      id: `u-${now}`,
      role: 'user',
      text: instruction,
      namedAttachments: editAttachments.length ? editAttachments : undefined,
      attachments: editAttachments.length ? editAttachments.map((i) => i.url) : undefined,
      createdAt: now,
    };
    const optimisticMessages = [...messages, userTurn];
    setMessages(optimisticMessages);
    setEditInstruction('');
    setEditNamedImages([]);

    setEditing(true);
    setError(null);
    try {
      const res = await apiFetch('/api/builder/edit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentHtml: activeHtml,
          instruction,
          namedImages: mergedNamed,
          attachedImages: mergedNamed.map((i) => i.url),
          targetLanguage,
          pageStructure,
          customPages: pageStructure === 'multipage' ? customPages : undefined,
          brandColors,
          publicBusinessInfo,
          backendIntegrations,
          slug: liveSlug,
          republish: linkStatus === 'live',
          hostProvider: liveHostProvider || hostProvider,
          projectName: projectName.trim() || 'Studio Project',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to apply edit');

      if (data.backendGuide) {
        setBackendGuide(data.backendGuide);
      }

      const nextHtml = data.html;
      if (arenaTab === 'b') {
        setHtmlB(nextHtml);
      } else {
        setHtmlA(nextHtml);
      }

      const nextHistory: BuilderRevision[] = [
        ...history,
        {
          id: String(Date.now()),
          instruction,
          html: nextHtml,
          createdAt: Date.now(),
        },
      ];

      const assistantTurn: BuilderChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: data.summary || `Updated live site: "${instruction}"`,
        summary: data.summary,
        htmlSnapshot: nextHtml,
        createdAt: Date.now(),
      };
      const nextMessages = [...optimisticMessages, assistantTurn];

      setHistory(nextHistory);
      setMessages(nextMessages);

      if (data.publishInfo) {
        setLiveSlug(data.publishInfo.slug);
        setLiveUrl(data.publishInfo.url);
        setLiveHostProvider(data.publishInfo.hostProvider);
        setClaimUrl(data.publishInfo.claimUrl);
        setClaimToken(data.publishInfo.claimToken);
        setExternalSlug(data.publishInfo.externalSlug);
        setLinkStatus('live');
      }

      // Sync HTML + live info back to linked db.demos record if editing a Demo Site
      if (linkedDemoSlug) {
        const existingDemo = await db.demos.where('slug').equals(linkedDemoSlug).first();
        if (existingDemo?.id) {
          await db.demos.update(existingDemo.id, {
            html: nextHtml,
            ...(data.publishInfo
              ? {
                  url: data.publishInfo.url,
                  hostProvider: data.publishInfo.hostProvider,
                  claimUrl: data.publishInfo.claimUrl,
                  claimToken: data.publishInfo.claimToken,
                  externalSlug: data.publishInfo.externalSlug,
                  status: 'active',
                }
              : {}),
          });
        }
      }

      await persistProject({
        html: nextHtml,
        backendGuide: data.backendGuide ?? backendGuide,
        history: nextHistory,
        messages: nextMessages,
        ...(data.publishInfo
          ? {
              slug: data.publishInfo.slug,
              url: data.publishInfo.url,
              hostProvider: data.publishInfo.hostProvider,
              claimUrl: data.publishInfo.claimUrl,
              claimToken: data.publishInfo.claimToken,
              externalSlug: data.publishInfo.externalSlug,
              status: 'live',
            }
          : {}),
      });

      setStatusMessage(data.summary || 'Edit applied to live site.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to apply edit');
    } finally {
      setEditing(false);
    }
  };

  const handlePublishPreview = async () => {
    if (!activeHtml) return;
    setPublishing(true);
    setError(null);
    try {
      const slugToUse = liveSlug || linkedDemoSlug || `studio-${Date.now().toString(36)}`;
      const finalHtml = activeHtml;
      const res = await apiFetch(`/api/demo/${slugToUse}/rehost`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          html: finalHtml,
          leadId: linkedLead?.id || 0,
          leadName: projectName.trim() || 'Studio Website',
          hostProvider,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Publish failed');

      setLiveSlug(data.slug);
      setLiveUrl(data.url);
      setLiveHostProvider(data.hostProvider);
      setClaimUrl(data.claimUrl);
      setClaimToken(data.claimToken);
      setExternalSlug(data.externalSlug);
      setLinkStatus('live');

      if (linkedDemoSlug) {
        const existingDemo = await db.demos.where('slug').equals(linkedDemoSlug).first();
        if (existingDemo?.id) {
          await db.demos.update(existingDemo.id, {
            html: finalHtml,
            url: data.url,
            hostProvider: data.hostProvider,
            claimUrl: data.claimUrl,
            claimToken: data.claimToken,
            externalSlug: data.externalSlug,
            status: 'active',
            expiresAt: data.expiresAt,
          });
        }
      }

      await persistProject({
        html: finalHtml,
        slug: data.slug,
        url: data.url,
        hostProvider: data.hostProvider,
        claimUrl: data.claimUrl,
        claimToken: data.claimToken,
        externalSlug: data.externalSlug,
        status: 'live',
      });
      setStatusMessage(`Preview link is now live at ${data.url}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not publish preview link');
    } finally {
      setPublishing(false);
    }
  };

  const handleTeardownPreview = async () => {
    if (!liveSlug && !liveUrl) return;
    setEndingLink(true);
    setError(null);
    try {
      const slugToStop = liveSlug || 'external-preview';
      await apiFetch(`/api/demo/${slugToStop}/teardown`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          externalUrl: liveUrl,
          hostProvider: liveHostProvider,
          externalSlug,
          claimToken,
          claimUrl,
        }),
      });

      setLinkStatus('ended');
      setLiveUrl(undefined);

      if (linkedDemoSlug) {
        const existingDemo = await db.demos.where('slug').equals(linkedDemoSlug).first();
        if (existingDemo?.id) {
          await db.demos.update(existingDemo.id, { status: 'expired' });
        }
      }

      await persistProject({
        url: undefined,
        status: 'ended',
      });
      setStatusMessage('Preview link torn down & deactivated on host. Your local HTML stays saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Teardown request failed');
    } finally {
      setEndingLink(false);
    }
  };

  const handleRestoreSnapshot = (htmlSnap: string, label: string, bHtml?: string) => {
    setHtmlA(htmlSnap);
    if (bHtml) setHtmlB(bHtml);
    setArenaTab('a');
    setStatusMessage(`Restored snapshot: "${label}"`);
  };

  const handleUploadHtmlFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      setImportHtmlText(text);
      if (!importSiteName.trim()) {
        setImportSiteName(file.name.replace(/\.(html?|txt)$/i, ''));
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const filteredProjects = chatSearch.trim()
    ? savedProjects.filter(
        (p) =>
          p.name.toLowerCase().includes(chatSearch.toLowerCase()) ||
          (p.prompt || '').toLowerCase().includes(chatSearch.toLowerCase())
      )
    : savedProjects;

  const nonDeletedDemos = existingDemos.filter((d) => d.status !== 'deleted');

  return (
    <div className="space-y-5">
      {/* Top Studio Bar */}
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            AI Website Builder Studio
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Switch between saved website chats, start new dual-architecture builds, or import an already-made site for live conversational editing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowMobileChats((v) => !v)}
            className="xl:hidden min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <History className="w-3.5 h-3.5" />
            <span className="tabular-nums">Chats ({savedProjects.length})</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <span>&larr; Back to Dashboard</span>
          </button>

          <button
            type="button"
            onClick={() => setShowImportModal(true)}
            className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <FileCode2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span>Edit Existing Site</span>
          </button>

          <button
            type="button"
            onClick={handleStartNewChat}
            className="min-h-[40px] px-3.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Website Chat</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('/demos')}
            className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Globe className="w-3.5 h-3.5" />
            <span>Demo Sites</span>
          </button>
        </div>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left Sidebar: Old Chats & Already-Made Websites */}
        <aside
          className={`${
            showMobileChats ? 'block' : 'hidden'
          } xl:block xl:col-span-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 space-y-4`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Studio Chats (<span className="tabular-nums">{savedProjects.length}</span>)
            </span>
            <button
              type="button"
              onClick={handleStartNewChat}
              className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              + New Chat
            </button>
          </div>

          {savedProjects.length > 3 && (
            <input
              type="search"
              value={chatSearch}
              onChange={(e) => setChatSearch(e.target.value)}
              placeholder="Search chats..."
              className="w-full min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
          )}

          {filteredProjects.length === 0 ? (
            <div className="py-5 px-2 text-center text-xs text-slate-500 dark:text-slate-400">
              {savedProjects.length === 0
                ? 'Your website builds & edit conversations save here automatically.'
                : 'No matching chats.'}
            </div>
          ) : (
            <div className="space-y-1 max-h-[360px] overflow-y-auto pr-0.5">
              {filteredProjects.map((proj) => {
                const isActive = proj.id === activeProjectId;
                const turnCount = proj.messages?.length ?? proj.history?.length ?? 0;
                return (
                  <div
                    key={proj.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => loadProjectIntoEditor(proj)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        loadProjectIntoEditor(proj);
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
                        {proj.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                        <span className="capitalize">{proj.status}</span> · {turnCount} step
                        {turnCount === 1 ? '' : 's'} · {formatShortDate(proj.updatedAt)}
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label={`Delete chat ${proj.name}`}
                      onClick={(e) => handleDeleteProject(e, proj)}
                      className="min-w-[26px] min-h-[26px] rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Quick-Edit Already-Made Websites (Saved Demos + HTML Import) */}
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Already-Made Sites
              </span>
              <button
                type="button"
                onClick={() => setShowImportModal(true)}
                className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                Import HTML
              </button>
            </div>

            {nonDeletedDemos.length === 0 ? (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                No demo sites created yet — import external HTML above or build one now.
              </p>
            ) : (
              <div className="space-y-1 max-h-[200px] overflow-y-auto pr-0.5">
                {nonDeletedDemos.slice(0, 10).map((demo) => (
                  <button
                    key={demo.slug}
                    type="button"
                    onClick={() => loadExistingDemoIntoEditor(demo)}
                    className={`w-full p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                      linkedDemoSlug === demo.slug
                        ? 'border-blue-300 dark:border-blue-700 bg-blue-50/70 dark:bg-blue-950/30'
                        : 'border-slate-200/70 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-950'
                    }`}
                  >
                    <div className="text-xs font-medium text-slate-900 dark:text-white truncate">
                      {demo.leadName || demo.slug}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                      {demo.templateFamily} · {demo.status}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </aside>

        {/* Main Workspace: Prompt Config + Preview Canvas + Persistent Chat */}
        <div className="xl:col-span-9 space-y-5">
          {error && (
            <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {statusMessage && (
            <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300">
              {statusMessage}
            </div>
          )}

          {/* Collapsible Prompt & Build Setup Card */}
          <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowBuildOptions((v) => !v)}
              className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50/60 dark:hover:bg-slate-800/40 cursor-pointer"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Wand2 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                <span className="font-display text-sm font-semibold text-slate-900 dark:text-white truncate">
                  {projectName.trim() ? `Project Brief: ${projectName}` : 'New Website Prompt & Assets'}
                </span>
              </div>
              <span className="text-xs font-medium text-slate-500 inline-flex items-center gap-1 shrink-0">
                <span>{showBuildOptions ? 'Hide setup' : 'Edit prompt & settings'}</span>
                {showBuildOptions ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </span>
            </button>

            {showBuildOptions && (
              <form
                onSubmit={handleGenerate}
                className="p-5 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-4"
              >
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                      Project / Business Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={projectName}
                      onChange={(e) => setProjectName(e.target.value)}
                      placeholder="e.g. Bella Cucina or Apex Solar"
                      className="w-full min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                      Visual Style
                    </label>
                    <select
                      value={designStyle}
                      onChange={(e) =>
                        setDesignStyle(e.target.value as DesignLanguageId | 'custom')
                      }
                      className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium"
                    >
                      {Object.values(DESIGN_LANGUAGES).map((dl) => (
                        <option key={dl.id} value={dl.id}>
                          {dl.name}
                        </option>
                      ))}
                      <option value="custom">Custom From Prompt</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                      Builder Mode &amp; Host
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={mode}
                        onChange={(e) => setMode(e.target.value as 'single' | 'arena')}
                        className="min-h-[42px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium"
                      >
                        <option value="arena">Arena (2 Layouts)</option>
                        <option value="single">Single Fast</option>
                      </select>
                      <select
                        value={hostProvider}
                        onChange={(e) => setHostProvider(e.target.value as ExternalHostProvider)}
                        className="min-h-[42px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                      >
                        <option value="ship_page">ship.place</option>
                        <option value="here_now">here.now</option>
                        <option value="local">Local</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                    Website Prompt &amp; Requirements *
                  </label>
                  <textarea
                    rows={3}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    placeholder="Describe pages, services, colors, vibe, target customers, CTAs, and sections to include..."
                    className="w-full p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm leading-relaxed"
                  />
                </div>

                {/* Page Structure + Code Stack + Language + Free Quote */}
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-1">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                      Page Architecture
                    </label>
                    <select
                      value={pageStructure}
                      onChange={(e) =>
                        setPageStructure(e.target.value as 'single' | 'multipage')
                      }
                      className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium"
                    >
                      <option value="multipage">Multi-Page Website (Unlimited Custom Pages)</option>
                      <option value="single">Single Landing Page (Smooth Anchors)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                      Export Stack / Language
                    </label>
                    <select
                      value={codeStack}
                      onChange={(e) => setCodeStack(e.target.value as CodeStackId)}
                      className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium"
                    >
                      <option value="html5">Multi-Page HTML5 + CSS + JS</option>
                      <option value="tailwind">Tailwind CSS Utility Stack</option>
                      <option value="react_vite">React + Vite Project Bundle</option>
                      <option value="php_multi">PHP Multi-Page Templates</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                      Spoken Language
                    </label>
                    <select
                      value={targetLanguage}
                      onChange={(e) => setTargetLanguage(e.target.value)}
                      className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium"
                    >
                      {Object.entries(LANGUAGE_LABELS).map(([code, label]) => (
                        <option key={code} value={code}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-end pb-0.5">
                    <label className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeFreeQuoteSection}
                        onChange={(e) => setIncludeFreeQuoteSection(e.target.checked)}
                        className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span>Free Quote Calculator</span>
                    </label>
                  </div>
                </div>

                {/* Unlimited Custom Pages Manager */}
                {pageStructure === 'multipage' && (
                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Pages to Build ({customPages.length}) — Add as many pages as you want
                        </span>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Each page gets its own route in preview AND separate files inside the downloaded ZIP bundle.
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {customPages.map((pg, idx) => (
                        <span
                          key={`${pg}-${idx}`}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium"
                        >
                          <span className="tabular-nums text-[10px] opacity-70">{idx + 1}.</span>
                          <span>{pg}</span>
                          {customPages.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setCustomPages((prev) => prev.filter((_, i) => i !== idx))
                              }
                              aria-label={`Remove ${pg} page`}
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
                            handleAddCustomPage();
                          }
                        }}
                        placeholder="Add custom page (e.g. Menu, Pricing, Team, Testimonials, Booking, Blog)..."
                        className="flex-1 min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => handleAddCustomPage()}
                        className="min-h-[38px] px-3.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Page</span>
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-semibold text-slate-400">Quick add:</span>
                      {['Pricing', 'Menu', 'Team', 'FAQ', 'Reviews', 'Booking', 'Gallery'].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => handleAddCustomPage(preset)}
                          className="px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-blue-400 cursor-pointer"
                        >
                          + {preset}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Collapsible Brand Colors & Public Contact Details (Non-Secret) */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowColorsAndInfo((v) => !v)}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                  >
                    <span>Public Contact Details &amp; Custom Brand Colors (Optional)</span>
                    <span className="text-[11px] text-slate-500">
                      {showColorsAndInfo ? 'Hide' : 'Configure non-secret info & colors'}
                    </span>
                  </button>
                  {showColorsAndInfo && (
                    <div className="p-3.5 pt-2 border-t border-slate-200/70 dark:border-slate-800 space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <input
                          type="tel"
                          value={publicBusinessInfo.whatsapp || ''}
                          onChange={(e) =>
                            setPublicBusinessInfo((p) => ({ ...p, whatsapp: e.target.value }))
                          }
                          placeholder="WhatsApp number (for wa.me links)"
                          className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        />
                        <input
                          type="tel"
                          value={publicBusinessInfo.phone || ''}
                          onChange={(e) =>
                            setPublicBusinessInfo((p) => ({ ...p, phone: e.target.value }))
                          }
                          placeholder="Public phone (tel: link)"
                          className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        />
                        <input
                          type="email"
                          value={publicBusinessInfo.email || ''}
                          onChange={(e) =>
                            setPublicBusinessInfo((p) => ({ ...p, email: e.target.value }))
                          }
                          placeholder="Public contact email"
                          className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        />
                        <input
                          type="text"
                          value={publicBusinessInfo.address || ''}
                          onChange={(e) =>
                            setPublicBusinessInfo((p) => ({ ...p, address: e.target.value }))
                          }
                          placeholder="Street address / City"
                          className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        />
                        <input
                          type="text"
                          value={publicBusinessInfo.hours || ''}
                          onChange={(e) =>
                            setPublicBusinessInfo((p) => ({ ...p, hours: e.target.value }))
                          }
                          placeholder="Opening hours (e.g. Mon-Sat 9am-6pm)"
                          className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        />
                        <input
                          type="url"
                          value={publicBusinessInfo.bookingUrl || ''}
                          onChange={(e) =>
                            setPublicBusinessInfo((p) => ({ ...p, bookingUrl: e.target.value }))
                          }
                          placeholder="Public booking / Calendly URL"
                          className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        />
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
                        {(
                          [
                            ['primary', 'Primary Color'],
                            ['accent', 'Accent / CTA'],
                            ['background', 'Page Background'],
                            ['text', 'Body Text'],
                          ] as const
                        ).map(([key, label]) => (
                          <label key={key} className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                            <input
                              type="color"
                              value={brandColors[key] || (key === 'background' ? '#FFFFFF' : key === 'accent' ? '#2563EB' : '#0F172A')}
                              onChange={(e) =>
                                setBrandColors((prev) => ({ ...prev, [key]: e.target.value }))
                              }
                              className="w-8 h-8 rounded border border-slate-200 dark:border-slate-700 cursor-pointer"
                            />
                            <span className="truncate">{label}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Research & Clarification Pre-Build Checklist */}
                {clarification && (
                  <div className="p-4 rounded-xl border border-blue-200 dark:border-blue-800/80 bg-blue-50/40 dark:bg-blue-950/20 space-y-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                          Research &amp; Clarification Review
                        </h4>
                        <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 leading-relaxed">
                          {clarification.researchSummary}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setClarification(null)}
                        className="text-xs text-slate-400 hover:text-slate-600 cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>

                    {clarification.suggestedPages.length > 0 && pageStructure === 'multipage' && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                          Recommended pages: {clarification.suggestedPages.join(' · ')}
                        </span>
                        <button
                          type="button"
                          onClick={() => setCustomPages(clarification.suggestedPages)}
                          className="px-2.5 py-1 rounded-lg bg-blue-600 text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Apply Suggested Pages
                        </button>
                        {clarification.suggestedColors?.accent && (
                          <button
                            type="button"
                            onClick={() => setBrandColors(clarification.suggestedColors)}
                            className="px-2.5 py-1 rounded-lg border border-blue-300 dark:border-blue-700 text-[11px] font-semibold text-blue-700 dark:text-blue-300 cursor-pointer"
                          >
                            Apply Researched Colors
                          </button>
                        )}
                      </div>
                    )}

                    {clarification.missingPublicFields.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                          Non-Secret Info Needed Inside Website Code:
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {clarification.missingPublicFields.map((field) => (
                            <div key={field.key} className="space-y-1">
                              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                                {field.label}
                              </label>
                              <input
                                type={field.inputType || 'text'}
                                value={(publicBusinessInfo as Record<string, string | undefined>)[field.key] || ''}
                                onChange={(e) =>
                                  setPublicBusinessInfo((prev) => ({
                                    ...prev,
                                    [field.key]: e.target.value,
                                  }))
                                }
                                placeholder={field.placeholder}
                                className="w-full min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {clarification.integrationChoices.length > 0 && (
                      <div className="space-y-2.5">
                        <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                          Choose Delivery Channel For Multi-Option Features:
                        </div>
                        {clarification.integrationChoices.map((choice) => (
                          <div key={choice.integrationId} className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                            <div className="text-xs font-semibold text-slate-900 dark:text-white">
                              {choice.label}
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              {choice.options.map((opt) => {
                                const activeChoice =
                                  (integrationModes[choice.integrationId] || choice.recommendedOptionId) === opt.id;
                                return (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() =>
                                      setIntegrationModes((prev) => ({
                                        ...prev,
                                        [choice.integrationId]: opt.id,
                                      }))
                                    }
                                    className={`p-2.5 rounded-lg border text-left cursor-pointer ${
                                      activeChoice
                                        ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40'
                                        : 'border-slate-200 dark:border-slate-700'
                                    }`}
                                  >
                                    <div className="text-[11px] font-bold text-slate-900 dark:text-white">
                                      {opt.label}
                                    </div>
                                    <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                                      {opt.description}
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {clarification.unselectedSuggestions.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                          Optional Backends &amp; Features (Never Added Unless You Approve):
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          {clarification.unselectedSuggestions.map((sug) => {
                            const isAdded = backendIntegrations.includes(sug.id);
                            return (
                              <div key={sug.id} className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-2">
                                <div>
                                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                                    {sug.label}
                                  </div>
                                  <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                                    {sug.reason}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => toggleIntegration(sug.id)}
                                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                                    isAdded
                                      ? 'bg-emerald-600 text-white'
                                      : 'border border-blue-300 dark:border-blue-700 text-blue-700 dark:text-blue-300'
                                  }`}
                                >
                                  {isAdded ? 'Approved & Enabled' : 'Approve & Add'}
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Multi-Select & Searchable Backend / Booking / Hosting Integrations */}
                <div className="space-y-2.5 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Backend, Booking &amp; Hosting Integrations (Multi-Select)
                      </label>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Select multiple services or search/type any custom provider. AI wires forms, edge API handlers &amp; hosting steps automatically.
                      </p>
                    </div>
                    <span className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200/60 dark:border-blue-800">
                      {backendIntegrations.length} Active {backendIntegrations.length === 1 ? 'Integration' : 'Integrations'}
                    </span>
                  </div>

                  {/* Search and Add Custom Integration Bar */}
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={integrationSearchInput}
                        onChange={(e) => setIntegrationSearchInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddCustomIntegration();
                          }
                        }}
                        placeholder="Search presets or type custom (e.g. Acuity, Calendly, WhatsApp, Resend, Supabase, Stripe, Zapier, Twilio...)"
                        className="w-full min-h-[38px] pl-8 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                      />
                    </div>
                    {integrationSearchInput.trim() && (
                      <button
                        type="button"
                        onClick={handleAddCustomIntegration}
                        className="min-h-[38px] px-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add "{integrationSearchInput.trim()}"</span>
                      </button>
                    )}
                  </div>

                  {/* Active Selected Badges */}
                  {backendIntegrations.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mr-1">
                        Active:
                      </span>
                      {backendIntegrations.map((id) => {
                        const preset = BACKEND_INTEGRATION_PRESETS.find((p) => p.id === id);
                        const label = preset ? preset.name : id;
                        return (
                          <span
                            key={id}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-600 text-white text-xs font-medium shadow-xs"
                          >
                            <span>{label}</span>
                            <button
                              type="button"
                              onClick={() => toggleIntegration(id)}
                              className="hover:opacity-75 cursor-pointer text-blue-200 hover:text-white"
                              title="Remove integration"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => setBackendIntegrations([])}
                        className="text-[11px] text-slate-500 hover:text-rose-600 underline ml-1 cursor-pointer"
                      >
                        Clear all
                      </button>
                    </div>
                  )}

                  {/* Preset Chips Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1 max-h-56 overflow-y-auto pr-1">
                    {BACKEND_INTEGRATION_PRESETS.filter((p) => {
                      if (!integrationSearchInput.trim()) return true;
                      const q = integrationSearchInput.toLowerCase();
                      return (
                        p.name.toLowerCase().includes(q) ||
                        p.description.toLowerCase().includes(q) ||
                        p.category.toLowerCase().includes(q)
                      );
                    }).map((preset) => {
                      const isSelected = backendIntegrations.includes(preset.id);
                      return (
                        <div
                          key={preset.id}
                          onClick={() => toggleIntegration(preset.id)}
                          className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer select-none ${
                            isSelected
                              ? 'border-blue-500 bg-blue-50/80 dark:bg-blue-950/40 text-blue-950 dark:text-blue-100 ring-1 ring-blue-500'
                              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-1.5">
                            <span className="text-xs font-semibold leading-snug">
                              {preset.name}
                            </span>
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => {}} // handled by parent div
                              className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 mt-0.5 pointer-events-none"
                            />
                          </div>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-2 leading-relaxed">
                            {preset.description}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Inspiration Links */}
                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-semibold text-slate-500">
                      Style Reference / Inspiration Link(s)
                    </label>
                    <div className="flex gap-1.5">
                      <input
                        type="url"
                        value={inspirationUrlInput}
                        onChange={(e) => setInspirationUrlInput(e.target.value)}
                        placeholder="https://example.com"
                        className="flex-1 min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const u = inspirationUrlInput.trim();
                          if (u && inspirationUrls.length < 4) {
                            setInspirationUrls((p) => [...p, u]);
                            setInspirationUrlInput('');
                          }
                        }}
                        className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer"
                      >
                        Add
                      </button>
                    </div>
                    {inspirationUrls.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {inspirationUrls.map((iu, idx) => (
                          <span
                            key={idx}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 text-[10px] font-mono max-w-[230px] truncate"
                          >
                            <span className="truncate">{iu}</span>
                            <button
                              type="button"
                              onClick={() =>
                                setInspirationUrls((p) => p.filter((_, i) => i !== idx))
                              }
                            >
                              &times;
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Named Brand / Product Images */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-500">
                        Named Website Images ({namedImages.length}/10)
                      </span>
                      <label className="min-h-[28px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer">
                        <ImagePlus className="w-3 h-3 text-blue-600 dark:text-blue-400" />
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
                    <div className="grid grid-cols-12 gap-1.5">
                      <input
                        type="text"
                        value={imageLabelInput}
                        onChange={(e) => setImageLabelInput(e.target.value)}
                        placeholder="Image name (e.g. Owner Portrait)"
                        className="col-span-5 min-h-[38px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                      />
                      <select
                        value={imageRoleInput}
                        onChange={(e) =>
                          setImageRoleInput(e.target.value as NamedBuilderImage['role'])
                        }
                        className="col-span-3 min-h-[38px] px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-[11px]"
                      >
                        <option value="hero">Hero</option>
                        <option value="logo">Logo</option>
                        <option value="product">Product</option>
                        <option value="team">Team</option>
                        <option value="gallery">Gallery</option>
                        <option value="custom">Custom</option>
                      </select>
                      <input
                        type="url"
                        value={imageUrlInput}
                        onChange={(e) => setImageUrlInput(e.target.value)}
                        placeholder="Paste URL"
                        className="col-span-3 min-h-[38px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                      />
                      <button
                        type="button"
                        onClick={handleAddImageUrl}
                        className="col-span-1 min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer"
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>

                {namedImages.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-1">
                    {namedImages.map((img) => (
                      <div
                        key={img.id}
                        className="p-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center gap-2.5"
                      >
                        <img
                          src={img.url}
                          alt={img.label}
                          className="w-12 h-12 rounded-lg object-cover shrink-0 border border-slate-200 dark:border-slate-700"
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
                            placeholder="Image name (tell AI what this shows)"
                            className="w-full px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium"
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
                            className="w-full px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[10px]"
                          >
                            <option value="hero">Hero Banner</option>
                            <option value="logo">Brand Logo</option>
                            <option value="product">Product / Service Photo</option>
                            <option value="team">Team / Founder</option>
                            <option value="gallery">Showcase Gallery</option>
                            <option value="custom">Custom Section</option>
                          </select>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setNamedImages((prev) => prev.filter((p) => p.id !== img.id))
                          }
                          aria-label={`Remove ${img.label}`}
                          className="min-w-[26px] min-h-[26px] rounded-lg text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          &times;
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2.5">
                  <button
                    type="button"
                    disabled={clarifying || generating}
                    onClick={handleResearchAndClarify}
                    className="min-h-[42px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    {clarifying ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                        <span>Researching &amp; Checking Info...</span>
                      </>
                    ) : (
                      <>
                        <Search className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                        <span>Research &amp; Ask Requirements First</span>
                      </>
                    )}
                  </button>

                  <button
                    type="submit"
                    disabled={generating}
                    className="min-h-[42px] px-6 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    {generating ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>{mode === 'arena' ? 'Building 2 Architectures...' : 'Building Website...'}</span>
                      </>
                    ) : (
                      <>
                        <Wand2 className="w-4 h-4" />
                        <span>{htmlA ? 'Rebuild From Prompt' : 'Build Website'}</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}
          </section>

          {/* Action Toolbar */}
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {htmlB && (
                <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveViewMode('preview');
                      setArenaTab('a');
                    }}
                    className={`px-3 min-h-[32px] rounded-lg text-xs font-semibold cursor-pointer ${
                      arenaTab === 'a'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500'
                    }`}
                  >
                    Model A · Editorial
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveViewMode('preview');
                      setArenaTab('b');
                    }}
                    className={`px-3 min-h-[32px] rounded-lg text-xs font-semibold cursor-pointer ${
                      arenaTab === 'b'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500'
                    }`}
                  >
                    Model B · Magazine
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveViewMode('preview');
                      setArenaTab('split');
                    }}
                    className={`hidden md:inline-flex items-center gap-1 px-3 min-h-[32px] rounded-lg text-xs font-semibold cursor-pointer ${
                      arenaTab === 'split'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500'
                    }`}
                  >
                    <Layers className="w-3 h-3" />
                    <span>Compare</span>
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
                <button
                  type="button"
                  onClick={() => {
                    setActiveViewMode('preview');
                    setPreviewDevice('desktop');
                  }}
                  aria-label="Desktop view"
                  className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
                    activeViewMode === 'preview' && previewDevice === 'desktop'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500'
                  }`}
                >
                  <Monitor className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Desktop</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveViewMode('preview');
                    setPreviewDevice('tablet');
                  }}
                  aria-label="Tablet view"
                  className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
                    activeViewMode === 'preview' && previewDevice === 'tablet'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500'
                  }`}
                >
                  <Tablet className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Tablet</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveViewMode('preview');
                    setPreviewDevice('mobile');
                  }}
                  aria-label="Mobile view"
                  className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
                    activeViewMode === 'preview' && previewDevice === 'mobile'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500'
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Mobile</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInspectedElement(null);
                    setActiveViewMode((v) => (v === 'visual' ? 'preview' : 'visual'));
                  }}
                  className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
                    activeViewMode === 'visual'
                      ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-sm'
                      : 'text-slate-500'
                  }`}
                >
                  <MousePointerClick className="w-3.5 h-3.5" />
                  <span>Visual Edit</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setActiveViewMode((v) => (v === 'code' ? 'preview' : 'code'))
                  }
                  className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
                    activeViewMode === 'code'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500'
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span>Code IDE</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setActiveViewMode((v) => (v === 'library' ? 'preview' : 'library'))
                  }
                  className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
                    activeViewMode === 'library'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Blocks &amp; Vault</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setActiveViewMode((v) => (v === 'launch' ? 'preview' : 'launch'))
                  }
                  className={`min-h-[32px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                    activeViewMode === 'launch'
                      ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-sm'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  <Rocket className="w-3.5 h-3.5" />
                  <span>Launch &amp; SEO</span>
                </button>
                {(backendGuide || backendPreset !== 'static') && (
                  <button
                    type="button"
                    onClick={() =>
                      setActiveViewMode((v) => (v === 'backend' ? 'preview' : 'backend'))
                    }
                    className={`min-h-[32px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                      activeViewMode === 'backend'
                        ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-sm'
                        : 'text-blue-600 dark:text-blue-400'
                    }`}
                  >
                    <Server className="w-3.5 h-3.5" />
                    <span>Backend &amp; Hosting</span>
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {activeHtml && (
                <>
                  {linkStatus === 'live' && liveUrl ? (
                    <>
                      <button
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard.writeText(liveUrl);
                          setCopiedUrl(true);
                          setTimeout(() => setCopiedUrl(false), 1800);
                        }}
                        className="min-h-[36px] px-3 rounded-xl bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {copiedUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedUrl ? 'Copied URL' : 'Copy Preview URL'}</span>
                      </button>
                      <a
                        href={liveUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[36px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                      <button
                        type="button"
                        disabled={endingLink}
                        onClick={handleTeardownPreview}
                        className="min-h-[36px] px-3 rounded-xl border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        {endingLink ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Square className="w-3.5 h-3.5" />}
                        <span>End Preview</span>
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={publishing}
                      onClick={handlePublishPreview}
                      className="min-h-[36px] px-3.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {publishing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Globe className="w-3.5 h-3.5" />}
                      <span>{linkStatus === 'ended' ? 'Re-Publish Preview' : 'Host Preview Link'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      downloadHtmlFile(
                        `${(projectName || 'website').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.html`,
                        activeHtml
                      )
                    }
                    className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>HTML</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadWebsiteBundleZip({
                        projectName: projectName || 'website-project',
                        html: activeHtml,
                        backendGuide,
                        pageStructure,
                        codeStack,
                      })
                    }
                    className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FolderArchive className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>Download ZIP</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {liveUrl && linkStatus === 'live' && (
            <div className="px-4 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
              <span className="font-mono text-blue-600 dark:text-blue-400 truncate">
                {liveUrl}
              </span>
              <span className="text-[11px] text-slate-500 shrink-0">
                Hosted via {liveHostProvider}
              </span>
            </div>
          )}

          {/* Live Preview Canvas / Visual Edit / Split Code IDE / Library / Launch & SEO / Backend Guide */}
          {!activeHtml && activeViewMode !== 'library' ? (
            <div className="h-[460px] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col items-center justify-center p-8 text-center">
              <Sparkles className="w-8 h-8 text-blue-600 dark:text-blue-400 mb-3" />
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Dual-Engine Studio Ready
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mt-1.5">
                Build a multilingual or backend-connected site above, select a saved website chat on the left, or click <strong>Edit Existing Site</strong> to refine any website.
              </p>
            </div>
          ) : activeViewMode === 'code' ? (
            <StudioSplitCodeEditor
              html={activeHtml}
              projectName={projectName.trim() || 'Studio Website'}
              device={previewDevice}
              onDeviceChange={setPreviewDevice}
              onCommitHtml={handleDirectHtmlCommit}
            />
          ) : activeViewMode === 'visual' ? (
            <div className="space-y-4">
              <StudioVisualInspectorPanel
                html={activeHtml}
                selected={inspectedElement}
                onClearSelection={() => setInspectedElement(null)}
                onCommitHtml={handleDirectHtmlCommit}
                onSavedBlock={(blockName) =>
                  setStatusMessage(`Saved "${blockName}" to Reusable Section Library.`)
                }
              />
              <InteractivePreviewCanvas
                html={activeHtml}
                title={`${projectName.trim() || 'Live Studio Website'} · Click Element to Edit`}
                device={previewDevice}
                onDeviceChange={setPreviewDevice}
                inspectMode
                onSelectElement={setInspectedElement}
                liveUrl={linkStatus === 'live' ? liveUrl : undefined}
              />
            </div>
          ) : activeViewMode === 'library' ? (
            <StudioLibraryAndVault
              activeHtml={activeHtml}
              onInsertBlock={async (nextHtml, blockName) => {
                await handleDirectHtmlCommit(nextHtml, `Inserted reusable "${blockName}" block`);
                setActiveViewMode('preview');
              }}
              onAddAssetToProject={(asset) => {
                setNamedImages((prev) => [...prev, asset]);
                setStatusMessage(`Attached "${asset.label}" to project images.`);
              }}
            />
          ) : activeViewMode === 'launch' ? (
            <StudioLaunchCenter
              projectId={activeProjectId}
              projectName={projectName.trim() || 'Studio Project'}
              html={activeHtml}
              customPages={customPages}
              codeStack={codeStack}
              backendGuide={backendGuide}
              linkedLead={linkedLead}
              onCommitHtml={handleDirectHtmlCommit}
              onNavigate={onNavigate}
            />
          ) : activeViewMode === 'backend' ? (
            <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-6">
              {!backendGuide ? (
                <div className="p-8 text-center space-y-3">
                  <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto">
                    <Database className="w-6 h-6" />
                  </div>
                  <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                    No Backend Blueprint Generated Yet
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                    Select your desired integrations above (Booking, WhatsApp, Resend, Stripe, Supabase, etc.) and build your website to generate simplified 3-step hosting instructions, secrets, and Edge Worker code.
                  </p>
                </div>
              ) : (
                <>
                  {/* Top Blueprint Header */}
                  <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
                    <div className="space-y-1.5 max-w-2xl">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="p-1.5 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400">
                          <Server className="w-4 h-4" />
                        </span>
                        <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                          Backend, Booking &amp; Hosting Architecture
                        </h2>
                        <span className="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 text-[11px] font-semibold border border-blue-200/50 dark:border-blue-800">
                          {pageStructure === 'multipage' ? 'Multi-Page Website' : 'Single Landing Page'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        {backendGuide.summary}
                      </p>
                      {/* Active Integrations Badges */}
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          Connected:
                        </span>
                        {((backendGuide.backendIntegrations ||
                          backendGuide.integrations ||
                          backendIntegrations) as string[]).map((integ: string) => {
                          const preset = BACKEND_INTEGRATION_PRESETS.find((p) => p.id === integ);
                          return (
                            <span
                              key={integ}
                              className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-medium"
                            >
                              {preset ? preset.name : integ}
                            </span>
                          );
                        })}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        downloadWebsiteBundleZip({
                          projectName: projectName || 'website-project',
                          html: activeHtml,
                          backendGuide,
                          pageStructure,
                          codeStack,
                        })
                      }
                      className="min-h-[40px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer shadow-xs"
                    >
                      <FolderArchive className="w-4 h-4" />
                      <span>Download Complete Project ZIP</span>
                    </button>
                  </div>

                  {/* 3-Step Guided Walkthrough */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {/* Step 1: Workflows */}
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 space-y-2.5">
                      <div className="flex items-center gap-2">
                        <span className="w-6 h-6 rounded-lg bg-blue-600 text-white text-xs font-bold flex items-center justify-center shrink-0">
                          1
                        </span>
                        <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                          What is Connected
                        </h3>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                        Client-side forms submit to high-performance serverless endpoints:
                      </p>
                      <ul className="space-y-1.5 text-[11px] text-slate-700 dark:text-slate-300 font-mono">
                        <li className="flex items-center gap-1.5 p-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/60 dark:border-slate-800">
                          <span className="text-emerald-600 font-bold">POST</span>
                          <span>/api/submit</span>
                          <span className="text-[10px] text-slate-400 ml-auto font-sans">Contact &amp; Quotes</span>
                        </li>
                        <li className="flex items-center gap-1.5 p-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/60 dark:border-slate-800">
                          <span className="text-blue-600 font-bold">POST</span>
                          <span>/api/bookings</span>
                          <span className="text-[10px] text-slate-400 ml-auto font-sans">Appointments</span>
                        </li>
                      </ul>
                      <div className="text-[10px] text-slate-500 pt-1">
                        Built-in honeypot spam protection &amp; instant client validation included.
                      </div>
                    </div>

                    {/* Step 2: Deployment Platform */}
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 space-y-2.5">
                      <div className="flex items-center gap-2">
                        <span className="w-6 h-6 rounded-lg bg-blue-600 text-white text-xs font-bold flex items-center justify-center shrink-0">
                          2
                        </span>
                        <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                          3-Click Free Hosting
                        </h3>
                      </div>

                      {/* Platform Selectors */}
                      <div className="flex gap-1 p-0.5 rounded-lg bg-slate-200/60 dark:bg-slate-800">
                        <button
                          type="button"
                          onClick={() => setSelectedHostingTab('cloudflare')}
                          className={`flex-1 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                            selectedHostingTab === 'cloudflare'
                              ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          Cloudflare
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedHostingTab('vercel')}
                          className={`flex-1 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                            selectedHostingTab === 'vercel'
                              ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          Vercel
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedHostingTab('netlify')}
                          className={`flex-1 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                            selectedHostingTab === 'netlify'
                              ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          Netlify
                        </button>
                      </div>

                      <div className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                        {selectedHostingTab === 'cloudflare' && (
                          <ol className="list-decimal list-inside space-y-1">
                            <li>Log in to <span className="font-semibold text-slate-800 dark:text-slate-200">cloudflare.com</span> &rarr; Pages.</li>
                            <li>Upload project folder or connect GitHub repo.</li>
                            <li>Add secrets below in Settings &rarr; Environment.</li>
                          </ol>
                        )}
                        {selectedHostingTab === 'vercel' && (
                          <ol className="list-decimal list-inside space-y-1">
                            <li>Log in to <span className="font-semibold text-slate-800 dark:text-slate-200">vercel.com</span> &rarr; Add New Project.</li>
                            <li>Import your repository or upload the folder.</li>
                            <li>Paste secrets below into Environment Variables.</li>
                          </ol>
                        )}
                        {selectedHostingTab === 'netlify' && (
                          <ol className="list-decimal list-inside space-y-1">
                            <li>Open <span className="font-semibold text-slate-800 dark:text-slate-200">app.netlify.com/drop</span> and drag folder.</li>
                            <li>Go to Site Configuration &rarr; Environment variables.</li>
                            <li>Save variables and test your live domain.</li>
                          </ol>
                        )}
                      </div>
                    </div>

                    {/* Step 3: Secrets Overview */}
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 space-y-2.5">
                      <div className="flex items-center gap-2">
                        <span className="w-6 h-6 rounded-lg bg-blue-600 text-white text-xs font-bold flex items-center justify-center shrink-0">
                          3
                        </span>
                        <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                          Secrets &amp; API Keys
                        </h3>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                        Copy these into your hosting platform's Environment Variables tab:
                      </p>
                      <div className="space-y-1 text-[11px] font-mono">
                        {backendGuide.envVars.slice(0, 3).map((ev) => (
                          <div
                            key={ev.name}
                            className="flex items-center justify-between p-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/60 dark:border-slate-800"
                          >
                            <span className="font-bold text-slate-800 dark:text-slate-200 truncate">
                              {ev.name}
                            </span>
                            <button
                              type="button"
                              onClick={async () => {
                                await navigator.clipboard.writeText(`${ev.name}=${ev.example}`);
                                setCopiedGuideKey(ev.name);
                                setTimeout(() => setCopiedGuideKey(null), 1500);
                              }}
                              className="text-[10px] text-blue-600 hover:underline font-sans cursor-pointer ml-1 shrink-0"
                            >
                              {copiedGuideKey === ev.name ? 'Copied' : 'Copy'}
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* All Environment Variables Full Detail Cards */}
                  {backendGuide.envVars.length > 0 && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                          Environment Variables &amp; Secrets Reference
                        </h3>
                        <span className="text-[11px] text-slate-500">
                          {backendGuide.envVars.length} keys to connect
                        </span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {backendGuide.envVars.map((ev) => (
                          <div
                            key={ev.name}
                            className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 flex items-start justify-between gap-3 shadow-xs"
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="font-mono text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                                <span>{ev.name}</span>
                              </div>
                              <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                                {ev.description}
                              </p>
                              <div className="font-mono text-[11px] text-blue-600 dark:text-blue-400 truncate">
                                Value: {ev.example}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={async () => {
                                await navigator.clipboard.writeText(`${ev.name}=${ev.example}`);
                                setCopiedGuideKey(ev.name);
                                setTimeout(() => setCopiedGuideKey(null), 1500);
                              }}
                              className="min-h-[30px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900"
                            >
                              {copiedGuideKey === ev.name ? (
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

                  {/* Interactive Embedded AI Assistant: Ask Questions about Backend & Hosting */}
                  <div className="rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/40 dark:bg-blue-950/20 p-4 space-y-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="p-1 rounded-lg bg-blue-600 text-white">
                          <Sparkles className="w-3.5 h-3.5" />
                        </span>
                        <div>
                          <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                            Ask AI: Backend &amp; Hosting Assistant
                          </h4>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Have questions or feel stuck? Ask for step-by-step guidance in plain English.
                          </p>
                        </div>
                      </div>
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300">
                        Interactive Q&amp;A
                      </span>
                    </div>

                    {/* Quick Question Suggestion Chips */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[
                        'Where do I find my API key?',
                        'How do I deploy to Cloudflare for free?',
                        'How do I test my booking form?',
                        'How do I connect my custom domain?',
                      ].map((promptText) => (
                        <button
                          key={promptText}
                          type="button"
                          onClick={() => handleAskBackendQa(promptText)}
                          disabled={backendQaLoading}
                          className="px-2.5 py-1 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 hover:border-blue-400 text-[11px] text-blue-700 dark:text-blue-300 font-medium cursor-pointer transition-colors disabled:opacity-50"
                        >
                          {promptText}
                        </button>
                      ))}
                    </div>

                    {/* Chat Messages Log */}
                    <div className="space-y-2.5 max-h-64 overflow-y-auto p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                      {backendQaMessages.map((m) => (
                        <div
                          key={m.id}
                          className={`flex items-start gap-2 ${
                            m.role === 'user' ? 'justify-end' : 'justify-start'
                          }`}
                        >
                          {m.role === 'assistant' && (
                            <span className="w-6 h-6 rounded-md bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0 mt-0.5 text-xs font-bold">
                              AI
                            </span>
                          )}
                          <div
                            className={`p-2.5 rounded-xl text-xs leading-relaxed max-w-[85%] whitespace-pre-wrap ${
                              m.role === 'user'
                                ? 'bg-blue-600 text-white font-medium'
                                : 'bg-slate-100 dark:bg-slate-800/80 text-slate-800 dark:text-slate-200'
                            }`}
                          >
                            {m.text}
                          </div>
                        </div>
                      ))}
                      {backendQaLoading && (
                        <div className="flex items-center gap-2 text-xs text-slate-500 p-2">
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                          <span>AI is preparing a simple step-by-step answer...</span>
                        </div>
                      )}
                    </div>

                    {/* Question Input Form */}
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleAskBackendQa(backendQaInput);
                      }}
                      className="flex gap-2"
                    >
                      <input
                        type="text"
                        value={backendQaInput}
                        onChange={(e) => setBackendQaInput(e.target.value)}
                        placeholder="Ask anything about connecting your backend or hosting (e.g. Where do I get my Resend key?)..."
                        className="flex-1 min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                      />
                      <button
                        type="submit"
                        disabled={backendQaLoading || !backendQaInput.trim()}
                        className="min-h-[38px] px-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Ask</span>
                      </button>
                    </form>
                  </div>

                  {/* Quick FAQs */}
                  {backendGuide.quickFaq && backendGuide.quickFaq.length > 0 && (
                    <div className="space-y-2 pt-1">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Frequently Asked Questions
                      </h4>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        {backendGuide.quickFaq.map((faq, idx) => (
                          <div
                            key={idx}
                            className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 space-y-1.5"
                          >
                            <h5 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                              <HelpCircle className="w-3 h-3 text-blue-600 shrink-0" />
                              <span>{faq.q}</span>
                            </h5>
                            <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                              {faq.a}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Collapsible Advanced Code Drawer */}
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setShowAdvancedCode((v) => !v)}
                      className="text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Code2 className="w-3.5 h-3.5" />
                      <span>{showAdvancedCode ? 'Hide Advanced Code & Schemas' : 'Show Advanced Edge Worker Code & Database Schema'}</span>
                      {showAdvancedCode ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </button>

                    {showAdvancedCode && (
                      <div className="mt-3 space-y-4">
                        {backendGuide.workerCode && (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-mono font-semibold text-slate-700 dark:text-slate-300">
                                {backendGuide.workerFilename || 'functions/api/submit.ts'}
                              </span>
                              <button
                                type="button"
                                onClick={async () => {
                                  await navigator.clipboard.writeText(backendGuide.workerCode || '');
                                  setCopiedGuideKey('worker');
                                  setTimeout(() => setCopiedGuideKey(null), 1500);
                                }}
                                className="min-h-[30px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                {copiedGuideKey === 'worker' ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                                <span>Copy Worker Code</span>
                              </button>
                            </div>
                            <pre className="p-3.5 rounded-xl bg-slate-950 text-slate-100 font-mono text-[11px] overflow-x-auto max-h-64">
                              {backendGuide.workerCode}
                            </pre>
                          </div>
                        )}

                        {backendGuide.schemaCode && (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-mono font-semibold text-slate-700 dark:text-slate-300">
                                {backendGuide.schemaFilename || 'schema.sql'}
                              </span>
                              <button
                                type="button"
                                onClick={async () => {
                                  await navigator.clipboard.writeText(backendGuide.schemaCode || '');
                                  setCopiedGuideKey('schema');
                                  setTimeout(() => setCopiedGuideKey(null), 1500);
                                }}
                                className="min-h-[30px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                {copiedGuideKey === 'schema' ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                                <span>Copy SQL Schema</span>
                              </button>
                            </div>
                            <pre className="p-3.5 rounded-xl bg-slate-950 text-slate-100 font-mono text-[11px] overflow-x-auto max-h-48">
                              {backendGuide.schemaCode}
                            </pre>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
            </section>
          ) : arenaTab === 'split' && htmlB ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <InteractivePreviewCanvas
                html={htmlA}
                title="Architecture A · Editorial"
                device={previewDevice}
                onDeviceChange={setPreviewDevice}
                extraHeaderAction={
                  <button
                    type="button"
                    onClick={() => setArenaTab('a')}
                    className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer"
                  >
                    Use A
                  </button>
                }
              />
              <InteractivePreviewCanvas
                html={htmlB}
                title="Architecture B · Magazine"
                device={previewDevice}
                onDeviceChange={setPreviewDevice}
                extraHeaderAction={
                  <button
                    type="button"
                    onClick={() => {
                      setHtmlA(htmlB);
                      setArenaTab('a');
                    }}
                    className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer"
                  >
                    Pick B
                  </button>
                }
              />
            </div>
          ) : (
            <InteractivePreviewCanvas
              html={activeHtml}
              title={projectName.trim() || 'Live Studio Website'}
              device={previewDevice}
              onDeviceChange={setPreviewDevice}
              liveUrl={linkStatus === 'live' ? liveUrl : undefined}
            />
          )}

          {/* Persistent Website Edit Conversation & Chat Bar */}
          {activeHtml && (
            <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <MessageSquare className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    Website Edit Conversation
                  </h2>
                </div>
                <span className="text-[11px] text-slate-500 tabular-nums">
                  {history.length} saved revision{history.length === 1 ? '' : 's'}
                </span>
              </div>

              {messages.length > 0 && (
                <div className="p-4 space-y-3 max-h-[280px] overflow-y-auto bg-slate-50/50 dark:bg-slate-950/40">
                  {messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-xl rounded-2xl px-3.5 py-2.5 text-xs space-y-2 ${
                          msg.role === 'user'
                            ? 'bg-slate-900 dark:bg-slate-800 text-white'
                            : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {msg.namedAttachments && msg.namedAttachments.length > 0 ? (
                          <div className="flex flex-wrap gap-2">
                            {msg.namedAttachments.map((att) => (
                              <div key={att.id} className="space-y-0.5">
                                <img
                                  src={att.url}
                                  alt={att.label}
                                  className="w-16 h-12 rounded-lg object-cover border border-white/20"
                                />
                                <div className="text-[10px] opacity-80 truncate max-w-[68px]">
                                  {att.label}
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          msg.attachments &&
                          msg.attachments.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {msg.attachments.map((src, i) => (
                                <img
                                  key={i}
                                  src={src}
                                  alt={`Edit ref ${i + 1}`}
                                  className="w-16 h-12 rounded-lg object-cover border border-white/20"
                                />
                              ))}
                            </div>
                          )
                        )}
                        <p className="leading-relaxed whitespace-pre-wrap">{msg.text}</p>
                        {msg.role === 'assistant' && msg.htmlSnapshot && (
                          <button
                            type="button"
                            onClick={() =>
                              handleRestoreSnapshot(
                                msg.htmlSnapshot!,
                                msg.text.slice(0, 40),
                                msg.variantBHtmlSnapshot
                              )
                            }
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Restore This Build</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  <div ref={chatEndRef} />
                </div>
              )}

              <div className="p-4 space-y-3 border-t border-slate-100 dark:border-slate-800">
                {editNamedImages.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {editNamedImages.map((img) => (
                      <div
                        key={img.id}
                        className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 flex items-center gap-2"
                      >
                        <img
                          src={img.url}
                          alt={img.label}
                          className="w-10 h-10 rounded-lg object-cover shrink-0"
                        />
                        <input
                          type="text"
                          value={img.label}
                          onChange={(e) =>
                            setEditNamedImages((prev) =>
                              prev.map((p) =>
                                p.id === img.id ? { ...p, label: e.target.value } : p
                              )
                            )
                          }
                          placeholder="Name / placement"
                          className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px]"
                        />
                        <select
                          value={img.role}
                          onChange={(e) =>
                            setEditNamedImages((prev) =>
                              prev.map((p) =>
                                p.id === img.id
                                  ? { ...p, role: e.target.value as NamedBuilderImage['role'] }
                                  : p
                              )
                            )
                          }
                          className="px-1.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[10px]"
                        >
                          <option value="hero">Hero</option>
                          <option value="logo">Logo</option>
                          <option value="product">Product</option>
                          <option value="team">Team</option>
                          <option value="gallery">Gallery</option>
                          <option value="custom">Custom</option>
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            setEditNamedImages((p) => p.filter((x) => x.id !== img.id))
                          }
                          className="w-5 h-5 text-slate-400 hover:text-rose-600 text-xs cursor-pointer"
                        >
                          &times;
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <form onSubmit={(e) => handleApplyEdit(e)} className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={editInstruction}
                    onChange={(e) => setEditInstruction(e.target.value)}
                    placeholder='Ask for live changes (e.g. "Change phone to +44 7911...", "Make cards yellow with black borders", "Add booking FAQ")'
                    className="flex-1 min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                  />
                  <input
                    ref={editFileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handleEditImagesSelected}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => editFileInputRef.current?.click()}
                    className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-300 inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Paperclip className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                    <span>Image</span>
                  </button>
                  <button
                    type="submit"
                    disabled={editing || !editInstruction.trim()}
                    className="min-h-[44px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
                  >
                    {editing ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Editing...</span>
                      </>
                    ) : (
                      <>
                        <Send className="w-4 h-4" />
                        <span>Apply Edit</span>
                      </>
                    )}
                  </button>
                </form>

                <div className="flex flex-wrap gap-1.5">
                  {QUICK_EDIT_PROMPTS.map((qp) => (
                    <button
                      key={qp}
                      type="button"
                      disabled={editing}
                      onClick={() => handleApplyEdit(undefined, qp)}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer disabled:opacity-50"
                    >
                      {qp}
                    </button>
                  ))}
                </div>
              </div>
            </section>
          )}
        </div>
      </div>

      {/* Modal: Edit Already-Made Website (Demo Sites Picker OR Paste/Upload HTML) */}
      {showImportModal && (
        <div
          onClick={() => setShowImportModal(false)}
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden max-h-[88vh] flex flex-col"
          >
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Edit an Already-Made Website
              </h2>
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-5 overflow-y-auto">
              {/* Saved Demo Sites */}
              {nonDeletedDemos.length > 0 && (
                <div className="space-y-2.5">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Load Saved Demo Site ({nonDeletedDemos.length})
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-48 overflow-y-auto">
                    {nonDeletedDemos.map((demo) => (
                      <button
                        key={demo.slug}
                        type="button"
                        onClick={() => loadExistingDemoIntoEditor(demo)}
                        className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-blue-400 bg-slate-50 dark:bg-slate-950 text-left cursor-pointer"
                      >
                        <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {demo.leadName || demo.slug}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                          {demo.templateFamily} · {demo.status} · {formatShortDate(demo.createdAt)}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Or Import Custom HTML */}
              <form
                onSubmit={handleImportCustomHtml}
                className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Or Import External / Uploaded HTML Website
                  </div>
                  <button
                    type="button"
                    onClick={() => htmlUploadRef.current?.click()}
                    className="min-h-[32px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload .html File</span>
                  </button>
                  <input
                    ref={htmlUploadRef}
                    type="file"
                    accept=".html,.htm,text/html"
                    onChange={handleUploadHtmlFile}
                    className="hidden"
                  />
                </div>

                <input
                  type="text"
                  value={importSiteName}
                  onChange={(e) => setImportSiteName(e.target.value)}
                  placeholder="Website name (e.g. Client Live Homepage)"
                  className="w-full min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />

                <textarea
                  rows={6}
                  value={importHtmlText}
                  onChange={(e) => setImportHtmlText(e.target.value)}
                  placeholder="<!doctype html>... Paste full HTML source here or upload a .html file above."
                  className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs"
                />

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowImportModal(false)}
                    className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="min-h-[40px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    Load into Studio Chat
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
