import {
  GoogleGenAI,
  ThinkingLevel,
  Type,
  type GenerateContentParameters,
} from '@google/genai';
import type {
  BackendGuideData,
  BrandColorsConfig,
  BuilderClarificationResult,
  CoachAttachment,
  CoachStructuredResult,
  CodeStackId,
  DesignLanguageId,
  GeneratedDemoCopy,
  Lead,
  LeadSwotSummary,
  LocalizedNavLabels,
  LocalizedSectionLabels,
  NamedBuilderImage,
  OutreachType,
  PublicBusinessInfo,
  QuoteProposalStructured,
  SearchLeadResult,
  SocialLinks,
  WhatsAppCheckInfo,
} from './types';
import { DESIGN_LANGUAGES } from './design-languages';
import { checkPhoneWhatsApp } from './phone';
import { sanitizeHtmlForStudioPreview } from './preview-sanitize';
import { normalizeSafePublicHttpUrl } from './url-safety';
import { resolveCuratedNichePhotos } from './niche-photos';

const PRIMARY_MODEL = 'gemini-4-hydrogen';
const FALLBACK_MODEL = 'gemini-3.1-flash-lite';

function readEnvGeminiKey(): string | undefined {
  return typeof process !== 'undefined' ? process.env?.GEMINI_API_KEY : undefined;
}

function getClient(explicitApiKey?: string): GoogleGenAI {
  const apiKey = explicitApiKey || readEnvGeminiKey();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractFriendlyGeminiError(err: unknown): Error {
  const raw = err instanceof Error ? err.message : String(err);
  let code: number | undefined;
  let parsedMsg = raw;

  const jsonMatch = raw.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const obj = JSON.parse(jsonMatch[0]) as {
        error?: { code?: number; message?: string; status?: string };
      };
      if (obj?.error) {
        code = obj.error.code;
        if (obj.error.message) parsedMsg = obj.error.message;
      }
    } catch {
      // keep raw message
    }
  }

  if (code === 400 || code === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(raw)) {
    return new Error(
      'Your GEMINI_API_KEY could not be authorized. Please check or update it in Settings > Secrets.'
    );
  }
  if (code === 429 || /RESOURCE_EXHAUSTED/i.test(raw)) {
    return new Error(
      'Gemini API rate limit or quota reached. Wait a moment and try again.'
    );
  }
  if (code === 503 || /UNAVAILABLE|high demand|overloaded/i.test(raw)) {
    return new Error(
      'Gemini servers are briefly busy right now. Please tap the button again in a few seconds.'
    );
  }
  return new Error(parsedMsg);
}

function buildModelConfig(
  model: string,
  baseConfig: NonNullable<GenerateContentParameters['config']>,
  thinkingLevel: ThinkingLevel = ThinkingLevel.LOW
): NonNullable<GenerateContentParameters['config']> {
  if (model === 'gemini-4-hydrogen') {
    const hasTools = Array.isArray(baseConfig.tools) && baseConfig.tools.length > 0;
    return {
      ...baseConfig,
      ...(hasTools ? {} : { thinkingConfig: { thinkingLevel } }),
    };
  }
  return baseConfig;
}

function isHardQuotaExhausted(msg: string): boolean {
  return /exceeded your current quota|plan and billing details|limit:\s*0/i.test(msg);
}

async function generateWithRetryAndFallback(
  ai: GoogleGenAI,
  buildParams: (model: string) => GenerateContentParameters,
  fastFirstTimeoutMs = 15000,
  preferredModel: string = PRIMARY_MODEL
) {
  const runWithTimeout = async (model: string, timeoutMs: number) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        ai.models.generateContent(buildParams(model)),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('Gemini request timed out. Please try again.')),
            timeoutMs
          );
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  const secondaryModel =
    preferredModel === PRIMARY_MODEL ? FALLBACK_MODEL : PRIMARY_MODEL;
  const attempts = [
    { model: preferredModel, timeoutMs: fastFirstTimeoutMs },
    { model: secondaryModel, timeoutMs: Math.max(fastFirstTimeoutMs, 18000) },
    { model: PRIMARY_MODEL, timeoutMs: Math.max(fastFirstTimeoutMs, 24000) },
  ];

  let lastErr: unknown = null;
  for (let i = 0; i < attempts.length; i++) {
    const { model, timeoutMs } = attempts[i];
    try {
      return await runWithTimeout(model, timeoutMs);
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isAuthError = /401|403|API_KEY_INVALID|PERMISSION_DENIED/i.test(msg);
      const isRateBurst =
        (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) &&
        !isHardQuotaExhausted(msg);
      const isTransientOrModelIssue =
        !isAuthError &&
        (isRateBurst ||
          /404|NOT_FOUND|is no longer available|503|UNAVAILABLE|high demand|overloaded|timed out/i.test(
            msg
          ));

      if (isTransientOrModelIssue && i < attempts.length - 1) {
        const delayMs = isRateBurst ? 1800 : 750 * (i + 1);
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      throw extractFriendlyGeminiError(lastErr);
    }
  }
  throw extractFriendlyGeminiError(lastErr);
}

function parseImagePart(imgUrl: string) {
  if (imgUrl.startsWith('data:')) {
    const match = imgUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (match) {
      return {
        inlineData: {
          mimeType: match[1],
          data: match[2],
        },
      };
    }
  }
  return {
    text: `[Attached Reference Image URL: ${imgUrl}]`,
  };
}

function stripHtmlCodeFences(raw: string): string {
  let clean = raw.trim();
  const fenceMatch = clean.match(/^```(?:html)?\s*\n?([\s\S]*?)\n?```$/i);
  if (fenceMatch) {
    clean = fenceMatch[1].trim();
  }
  const docIdx = clean.search(/<!doctype\s+html|<html[\s>]/i);
  if (docIdx > 0) {
    clean = clean.slice(docIdx).trim();
  }
  return clean;
}

export function injectCustomDomainMeta(html: string, customDomain?: string): string {
  const cleanDomain = (customDomain || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  if (!cleanDomain || !html) return html;

  const canonicalUrl = `https://${cleanDomain}/`;
  let updated = html
    .replace(/<link[^>]+rel=["']canonical["'][^>]*>\s*/gi, '')
    .replace(/<meta[^>]+property=["']og:url["'][^>]*>\s*/gi, '');

  const metaTags = `  <link rel="canonical" href="${canonicalUrl}" />\n  <meta property="og:url" content="${canonicalUrl}" />\n`;
  if (/<\/head>/i.test(updated)) {
    updated = updated.replace(/<\/head>/i, `${metaTags}</head>`);
  }
  return updated;
}

export async function generateOutreachMessage(params: {
  type: OutreachType;
  lead: Partial<Lead>;
  auditIssues: string[];
  myServiceDescription: string;
  myName: string;
  agencyName?: string;
  demoUrl?: string;
  attachedImages?: string[];
  additionalInfo?: string;
  templateExample?: string;
  apiKey?: string;
}): Promise<{ content: string; subject?: string }> {
  const ai = getClient(params.apiKey);
  const {
    type,
    lead,
    auditIssues,
    myServiceDescription,
    myName,
    agencyName = 'PrimeWeb Designs',
    demoUrl,
    attachedImages = [],
    additionalInfo,
    templateExample,
  } = params;

  const formatInstruction =
    type === 'whatsapp'
      ? 'Write a WhatsApp/DM message: crisp, casual, warm, referencing specific details from the business, audit/social presence, and visual references, ending with a low-friction question.'
      : type === 'email'
        ? 'Write a cold email: include a crisp subject line and concise first-person body referencing specific observations naturally without jargon, ending with a low-friction question.'
        : 'Write a cold call script with: 1) natural 1-sentence opener, 2) 2 short discovery questions, 3) 1 calm objection handler ("we already have a site / not interested"), and 4) low-pressure close.';

  const socialSummary = [
    lead.googleMapsUrl ? `Google Maps: ${lead.googleMapsUrl}` : '',
    lead.socials?.facebook ? `Facebook: ${lead.socials.facebook}` : '',
    lead.socials?.instagram ? `Instagram: ${lead.socials.instagram}` : '',
    lead.socials?.tiktok ? `TikTok: ${lead.socials.tiktok}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const prompt = `
Business: ${lead.name || 'Local Business'} (${lead.category || 'local business'}) in ${lead.city || 'town'}
Website: ${lead.website || 'None listed'}
${socialSummary ? `Verified Socials / Maps:\n${socialSummary}` : ''}
Audit issues / observations: ${auditIssues.length ? auditIssues.join('; ') : 'Needs modern mobile-first web presence'}
${demoUrl ? `Live demo link already built for them: ${demoUrl}` : ''}
Sender name: ${myName} from ${agencyName}
Sender service: ${myServiceDescription}
${additionalInfo?.trim() ? `Additional Info / Offer Context from Sender:\n${additionalInfo.trim()}` : ''}
${templateExample?.trim() ? `Specialized Template / Style Example to Follow Closely:\n${templateExample.trim()}\nAdapt the tone, structure, and hooks of this example for ${lead.name || 'this business'} while making it feel 100% hand-written and original.` : ''}

Task: ${formatInstruction}
${attachedImages.length > 0 ? `IMPORTANT: ${attachedImages.length} visual reference image(s) are attached (screenshots of their storefront, Instagram, website, menu, work, or preview mockup). Inspect them carefully and weave specific visual details you actually see into the message so it reads unmistakably original.` : ''}
Return JSON with keys: { "subject": string (for email, empty otherwise), "content": string }.
`;

  const contents: Array<
    string | { inlineData: { mimeType: string; data: string } } | { text: string }
  > = [prompt];

  // Attach up to 12 inline image parts directly, plus note any beyond that
  for (const img of attachedImages.slice(0, 12)) {
    contents.push(parseImagePart(img));
  }
  if (attachedImages.length > 12) {
    contents.push({
      text: `[Additional ${attachedImages.length - 12} visual reference images provided by sender]`,
    });
  }

  const response = await generateWithRetryAndFallback(ai, (model) => ({
    model,
    contents,
    config: buildModelConfig(model, {
      systemInstruction:
        "Senior freelance web dev's sales assistant for PrimeWeb Designs. Human, non-spammy, original, grounded in visual details and verified business context. No jargon.",
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          subject: { type: Type.STRING },
          content: { type: Type.STRING },
        },
        required: ['content'],
      },
    }),
  }));

  const raw = (response.text ?? '{}').trim();
  const parsed = JSON.parse(raw) as { subject?: string; content?: string };
  return {
    subject: parsed.subject || undefined,
    content: parsed.content || '',
  };
}

export interface InternetResearchResult {
  summary: string;
  highlights: string[];
  sources: Array<{ title: string; url: string }>;
}

let groundingQuotaCooldownUntil = 0;

function isQuotaOrRateError(msg: string): boolean {
  return /429|RESOURCE_EXHAUSTED|exceeded your current quota|rate limit/i.test(msg);
}

function recordGroundingQuotaCooldown(msg: string) {
  if (!isQuotaOrRateError(msg)) return;
  const duration = isHardQuotaExhausted(msg) ? 5 * 60_000 : 90_000;
  groundingQuotaCooldownUntil = Math.max(
    groundingQuotaCooldownUntil,
    Date.now() + duration
  );
}

async function fetchPublicWebsiteFacts(websiteUrl?: string): Promise<InternetResearchResult> {
  const normalized = normalizeSafePublicHttpUrl(websiteUrl);
  if (!normalized) return { summary: '', highlights: [], sources: [] };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(normalized, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; WebPreviewBot/1.0)' },
    });
    if (!res.ok) return { summary: '', highlights: [], sources: [] };
    const html = await res.text();
    const titleMatch = html.match(/<title[^>]*>([^<]{3,140})<\/title>/i);
    const metaDescMatch =
      html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']{12,240})["']/i) ||
      html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']{12,240})["']/i);
    const cleanText = (v?: string) => (v || '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
    const highlights = [cleanText(titleMatch?.[1]), cleanText(metaDescMatch?.[1])].filter(
      (x) => x.length >= 12
    );
    return {
      summary: highlights.join(' — '),
      highlights,
      sources: highlights.length
        ? [{ title: cleanText(titleMatch?.[1]) || normalized, url: normalized }]
        : [],
    };
  } catch {
    return { summary: '', highlights: [], sources: [] };
  } finally {
    clearTimeout(timer);
  }
}

export interface InspirationAnalysis {
  summary: string;
  navPatterns: string[];
  headings: string[];
  themeColor?: string;
  sources: Array<{ title: string; url: string }>;
}

function normalizeHttpUrl(raw: string): string | null {
  return normalizeSafePublicHttpUrl(raw);
}

export async function analyzeInspirationUrls(
  rawUrls?: string[]
): Promise<InspirationAnalysis> {
  const urls = (rawUrls || [])
    .map(normalizeHttpUrl)
    .filter((u): u is string => Boolean(u))
    .slice(0, 4);

  if (urls.length === 0) {
    return { summary: '', navPatterns: [], headings: [], sources: [] };
  }

  const results = await Promise.all(
    urls.map(async (targetUrl) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      try {
        const res = await fetch(targetUrl, {
          signal: controller.signal,
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; WebPreviewBot/1.0)' },
        });
        if (!res.ok) return null;
        const html = (await res.text()).slice(0, 120000);
        const title = (html.match(/<title[^>]*>([^<]{2,120})<\/title>/i)?.[1] || '').trim();
        const desc = (
          html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']{10,220})["']/i)?.[1] ||
          html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']{10,220})["']/i)?.[1] ||
          ''
        ).trim();
        const themeColor = html.match(
          /<meta[^>]+name=["']theme-color["'][^>]+content=["'](#[0-9a-fA-F]{3,6})["']/i
        )?.[1];

        const navMatch = html.match(/<nav[\s\S]*?<\/nav>/i)?.[0] || '';
        const navItems = Array.from(navMatch.matchAll(/<a[^>]*>([^<]{2,28})<\/a>/gi))
          .map((m) => m[1].replace(/\s+/g, ' ').trim())
          .filter((x) => x.length >= 2 && x.length <= 24)
          .slice(0, 6);

        const hMatches = Array.from(html.matchAll(/<h[12][^>]*>([^<]{4,80})<\/h[12]>/gi))
          .map((m) => m[1].replace(/\s+/g, ' ').trim())
          .filter((x) => x.length >= 4)
          .slice(0, 5);

        const host = new URL(targetUrl).hostname.replace(/^www\./, '');
        return {
          host,
          url: targetUrl,
          title: title || host,
          desc,
          themeColor,
          navItems,
          hMatches,
        };
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    })
  );

  const valid = results.filter((r): r is NonNullable<typeof r> => Boolean(r));
  if (valid.length === 0) {
    return {
      summary: `Client shared visual example links: ${urls.join(', ')}. Match a polished, modern multi-page agency standard.`,
      navPatterns: [],
      headings: [],
      sources: urls.map((u) => ({ title: u, url: u })),
    };
  }

  const navPatterns = Array.from(new Set(valid.flatMap((v) => v.navItems))).slice(0, 8);
  const headings = Array.from(new Set(valid.flatMap((v) => v.hMatches))).slice(0, 6);
  const themeColor = valid.find((v) => v.themeColor)?.themeColor;
  const summaryParts = valid.map(
    (v) =>
      `Example "${v.title}" (${v.host}): ${v.desc || v.hMatches.slice(0, 2).join(' · ') || 'Modern service layout'}${
        v.navItems.length ? ` | Pages/Nav: ${v.navItems.join(', ')}` : ''
      }`
  );

  return {
    summary: summaryParts.join('\n'),
    navPatterns,
    headings,
    themeColor,
    sources: valid.map((v) => ({ title: v.title, url: v.url })),
  };
}

async function fetchFreePublicResearch(params: {
  name: string;
  category: string;
  city: string;
  website?: string;
}): Promise<InternetResearchResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);

  const [siteFacts, bizWiki, industryWiki, bizDdg, industryDdg] = await Promise.all([
    fetchPublicWebsiteFacts(params.website),
    (async () => {
      try {
        const q = encodeURIComponent(`${params.name} ${params.city}`.trim());
        const res = await fetch(
          `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${q}&srlimit=2&format=json&origin=*`,
          { signal: controller.signal }
        );
        if (!res.ok) return null;
        return (await res.json()) as {
          query?: { search?: Array<{ title?: string; snippet?: string; pageid?: number }> };
        };
      } catch {
        return null;
      }
    })(),
    (async () => {
      try {
        const q = encodeURIComponent(`${params.category} services`.trim());
        const res = await fetch(
          `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${q}&srlimit=2&format=json&origin=*`,
          { signal: controller.signal }
        );
        if (!res.ok) return null;
        return (await res.json()) as {
          query?: { search?: Array<{ title?: string; snippet?: string; pageid?: number }> };
        };
      } catch {
        return null;
      }
    })(),
    (async () => {
      try {
        const q = encodeURIComponent(`${params.name} ${params.city} ${params.category}`.trim());
        const res = await fetch(
          `https://api.duckduckgo.com/?q=${q}&format=json&no_html=1&skip_disambig=1`,
          { signal: controller.signal }
        );
        if (!res.ok) return null;
        return (await res.json()) as {
          Heading?: string;
          AbstractText?: string;
          AbstractURL?: string;
        };
      } catch {
        return null;
      }
    })(),
    (async () => {
      try {
        const q = encodeURIComponent(params.category.trim());
        const res = await fetch(
          `https://api.duckduckgo.com/?q=${q}&format=json&no_html=1&skip_disambig=1`,
          { signal: controller.signal }
        );
        if (!res.ok) return null;
        return (await res.json()) as {
          Heading?: string;
          AbstractText?: string;
          AbstractURL?: string;
        };
      } catch {
        return null;
      }
    })(),
  ]).finally(() => {
    clearTimeout(timer);
  });

  const highlights: string[] = [...siteFacts.highlights];
  const sources: Array<{ title: string; url: string }> = [...siteFacts.sources];

  for (const ddg of [bizDdg, industryDdg]) {
    if (ddg?.AbstractText && ddg.AbstractText.length >= 16) {
      highlights.push(ddg.AbstractText.slice(0, 175));
      if (ddg.AbstractURL) {
        sources.push({
          title: ddg.Heading || 'Industry Reference',
          url: ddg.AbstractURL,
        });
      }
    }
  }

  const cleanHtml = (s: string) => s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  const wikiHits = [...(bizWiki?.query?.search || []), ...(industryWiki?.query?.search || [])];
  for (const h of wikiHits) {
    const snippet = cleanHtml(h.snippet || '');
    if (snippet.length >= 12) {
      highlights.push(`${h.title}: ${snippet}`.slice(0, 175));
    }
    if (h.pageid && h.title) {
      sources.push({
        title: h.title,
        url: `https://en.wikipedia.org/?curid=${h.pageid}`,
      });
    }
  }

  return {
    summary: highlights.slice(0, 4).join(' '),
    highlights: Array.from(new Set(highlights)).slice(0, 4),
    sources: sources.slice(0, 4),
  };
}

export async function researchBusinessOnline(params: {
  name: string;
  category: string;
  city: string;
  address?: string;
  website?: string;
  customPrompt?: string;
  inspirationUrls?: string[];
  skipGeminiGrounding?: boolean;
  apiKey?: string;
}): Promise<InternetResearchResult & { inspiration?: InspirationAnalysis }> {
  if (!params.name?.trim()) {
    return { summary: '', highlights: [], sources: [] };
  }

  const publicLookupPromise = fetchFreePublicResearch({
    name: params.name,
    category: params.category,
    city: params.city,
    website: params.website,
  });

  const inspirationPromise = analyzeInspirationUrls(params.inspirationUrls);

  const hasKey = Boolean(params.apiKey || readEnvGeminiKey());
  const canTryGeminiSearch =
    !params.skipGeminiGrounding && hasKey && Date.now() >= groundingQuotaCooldownUntil;

  if (canTryGeminiSearch) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const ai = getClient(params.apiKey);
      const queryPrompt = `Research real public information on the internet about BOTH this specific business AND the broader "${params.category}" business type:
Business Name: ${params.name}
Business Type / Industry: ${params.category}
Location / City: ${params.city}${params.address ? `, ${params.address}` : ''}
${params.website ? `Known website: ${params.website}` : ''}
${params.customPrompt ? `Developer brief: ${params.customPrompt}` : ''}

Provide concise, factual notes (under 200 words) covering:
1. Verified public details about "${params.name}" if available (specialties, neighborhood appeal, social presence, hours, reputation).
2. Core offerings, typical service packages, customer pain points, process steps, and trust signals expected from a top "${params.category}" business in ${params.city}.
3. Common questions customers ask before booking or buying from a ${params.category}.
Never mention AI or search tools.`;

      const response = await Promise.race([
        ai.models.generateContent({
          model: PRIMARY_MODEL,
          contents: queryPrompt,
          config: buildModelConfig(PRIMARY_MODEL, {
            tools: [{ googleSearch: {} }],
          }),
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Research timed out')), 10000);
        }),
      ]).finally(() => {
        if (timer) clearTimeout(timer);
      });

      const summary = (response.text ?? '').trim();
      const candidate = response.candidates?.[0];
      const chunks = candidate?.groundingMetadata?.groundingChunks ?? [];
      const seenUrls = new Set<string>();
      const sources: Array<{ title: string; url: string }> = [];

      for (const chunk of chunks) {
        const uri = chunk.web?.uri;
        const title = chunk.web?.title || uri || '';
        if (uri && !seenUrls.has(uri)) {
          seenUrls.add(uri);
          sources.push({ title, url: uri });
          if (sources.length >= 5) break;
        }
      }

      const highlights = summary
        .split(/\n+/)
        .map((line) => line.replace(/^[-*•\d.)\s]+/, '').trim())
        .filter((line) => line.length >= 16 && line.length <= 170)
        .slice(0, 4);

      const inspiration = await inspirationPromise;
      if (summary) {
        return { summary, highlights, sources, inspiration };
      }
    } catch (err) {
      if (timer) clearTimeout(timer);
      const msg = err instanceof Error ? err.message : String(err);
      recordGroundingQuotaCooldown(msg);
    }
  }

  const [publicRes, inspiration] = await Promise.all([
    publicLookupPromise,
    inspirationPromise,
  ]);
  return { ...publicRes, inspiration };
}

const BLOCKED_SOCIAL_SEGMENTS = new Set([
  'sharer',
  'sharer.php',
  'share',
  'share.php',
  'login',
  'signup',
  'explore',
  'reels',
  'reel',
  'stories',
  'hashtag',
  'hashtags',
  'tags',
  'discover',
  'search',
  'watch',
  'events',
  'groups',
  'marketplace',
  'ads',
  'policies',
  'privacy',
  'terms',
  'directory',
  'help',
  'about',
  'intent',
  'oauth',
  'accounts',
  'channel',
]);

export function sanitizeRealSocialUrl(
  rawUrl: string | undefined,
  domain:
    | 'facebook.com'
    | 'instagram.com'
    | 'tiktok.com'
    | 'linkedin.com'
    | 'youtube.com'
    | 'maps'
): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim().replace(/^['"<([]+|[.,;:'">)\]]+$/g, '');
  if (!trimmed) return undefined;
  const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const u = new URL(normalized);
    const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
    if (domain === 'maps') {
      if (host.includes('google.com') || host.includes('goo.gl') || host.includes('maps.app')) {
        return u.toString();
      }
      return undefined;
    }
    const matchesDomain =
      host === domain ||
      host.endsWith(`.${domain}`) ||
      (domain === 'facebook.com' && host === 'fb.com') ||
      (domain === 'youtube.com' && host === 'youtu.be');
    if (!matchesDomain) return undefined;

    const pathClean = u.pathname.replace(/^\/+|\/+$/g, '');
    if (!pathClean) return undefined;
    const segments = pathClean.split('/').filter(Boolean);
    const first = (segments[0] || '').toLowerCase();
    if (!first || BLOCKED_SOCIAL_SEGMENTS.has(first)) return undefined;
    if (domain === 'instagram.com' && ['p', 'tv'].includes(first) && segments.length <= 2) {
      return undefined;
    }
    if (domain === 'facebook.com' && first === 'photo.php') return undefined;

    // Strip ephemeral tracking query params while preserving profile id query params (e.g. profile.php?id=123)
    const idParam = u.searchParams.get('id');
    u.search = '';
    if (idParam && domain === 'facebook.com' && first === 'profile.php') {
      u.searchParams.set('id', idParam);
    }
    u.hash = '';
    return u.toString();
  } catch {
    return undefined;
  }
}

const AGGREGATOR_DOMAINS = [
  'yelp.',
  'tripadvisor.',
  'yellowpages.',
  'yell.com',
  'just-eat.',
  'ubereats.',
  'deliveroo.',
  'doordash.',
  'grubhub.',
  'opentable.',
  'foursquare.',
  'checkatrade.',
  'trustpilot.',
  'mapquest.',
  'bark.com',
  'nextdoor.',
  'google.com/maps',
  'goo.gl/maps',
  'linktr.ee',
  'crunchbase.',
  'chamberofcommerce.',
  'bbb.org',
  'angi.com',
  'thumbtack.',
  'houzz.',
  'groupon.',
  'wikipedia.',
  'wikidata.',
];

export function isSocialOrAggregatorUrl(
  url: string
): 'facebook' | 'instagram' | 'tiktok' | 'linkedin' | 'youtube' | 'aggregator' | null {
  const lower = url.toLowerCase();
  if (lower.includes('facebook.com/') || lower.includes('fb.com/')) return 'facebook';
  if (lower.includes('instagram.com/')) return 'instagram';
  if (lower.includes('tiktok.com/')) return 'tiktok';
  if (lower.includes('linkedin.com/')) return 'linkedin';
  if (lower.includes('youtube.com/') || lower.includes('youtu.be/')) return 'youtube';
  if (AGGREGATOR_DOMAINS.some((d) => lower.includes(d))) return 'aggregator';
  return null;
}

export function isCleanRealPhone(phone: string): boolean {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return false;
  // US/Canada reserved fictional 555 exchange and 555-01xx
  if (/(?:^1?\d{3})?555\d{4}$/.test(digits) || /55501\d{2}/.test(digits)) return false;
  // UK Ofcom television/drama reserved numbers
  if (
    /^0?7700900\d{3}$/.test(digits) ||
    /^0?1632960\d{3}$/.test(digits) ||
    /^0?(?:113|117|131|141|207|191)49[68]0\d{3}$/.test(digits) ||
    /^44(?:7700900|1632960)\d{3}$/.test(digits) ||
    /^0?8081570\d{3}$/.test(digits) ||
    /^0?3069990\d{3}$/.test(digits)
  ) {
    return false;
  }
  // Repeated single digit or repeated 3-digit test blocks (e.g. 1111111, 0000000, 123123123)
  if (/^(\d)\1{5,}$/.test(digits) || /(\d)\1{5,}/.test(digits)) return false;
  if (/^(\d{2,3})\1{2,}$/.test(digits)) return false;
  // Sequential numeric runs (6+ ascending or descending consecutive digits)
  const tail7 = digits.slice(-7);
  if (
    '01234567890'.includes(tail7.slice(0, 6)) ||
    '98765432109'.includes(tail7.slice(0, 6)) ||
    '0123456789'.includes(digits) ||
    '9876543210'.includes(digits)
  ) {
    return false;
  }
  return true;
}

export function sanitizeEmail(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  let clean = raw
    .replace(/^mailto:/i, '')
    .split('?')[0]
    .trim()
    .replace(/^['"<([]+|[.,;:'">)\]]+$/g, '');
  if (!clean || clean.length > 120) return '';
  clean = clean.replace(
    /@(gmail|yahoo|hotmail|outlook|icloud|live)\.(come|con|cpm|om)$/i,
    '@$1.com'
  );
  const [localPart = '', domainPart = ''] = clean.toLowerCase().split('@');
  if (!localPart || !domainPart) return '';
  if (
    /^(test|user|name|your|yourname|email|sample|demo|placeholder|someone|anyone|admin|noreply|no-reply|donotreply)$/i.test(
      localPart
    )
  ) {
    return '';
  }
  if (
    /^(example|domain|company|business|website|email|yoursite|yourdomain|mybusiness|test|sample|demo|placeholder|mailinator)\./i.test(
      domainPart
    ) ||
    /example\.com|sentry|wixpress|schema\.org|@2x|\.png|\.jpg|\.jpeg|\.webp|\.svg|noreply|no-reply/i.test(
      clean
    )
  ) {
    return '';
  }
  if (!/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,14}$/.test(clean)) {
    return '';
  }
  return clean;
}

export function isCleanBusinessName(name: string): boolean {
  const clean = name.trim().toLowerCase();
  if (clean.length < 2 || clean.length > 140) return false;
  if (
    /^(sample|test|demo|example|your business|placeholder|unknown|n\/a|none|null|undefined|\d+)$/i.test(
      clean
    )
  ) {
    return false;
  }
  if (/^(sample|example|demo)\s+(business|company|shop|cafe|restaurant|clinic|salon)\b/i.test(clean)) {
    return false;
  }
  return true;
}

export function isParkedOrPlaceholderHtml(html: string, finalUrl: string): boolean {
  const lower = html.toLowerCase();
  const uLower = finalUrl.toLowerCase();
  if (
    uLower.includes('sedoparking') ||
    uLower.includes('hugedomains') ||
    uLower.includes('afternic.com') ||
    uLower.includes('dan.com/buy-domain') ||
    uLower.includes('godaddy.com/domainsearch')
  ) {
    return true;
  }
  if (
    lower.length < 18000 &&
    /(this domain is for sale|buy this domain|domain is parked|parked free, courtesy of|inquire about this domain)/i.test(
      lower
    )
  ) {
    return true;
  }
  return false;
}

function phoneAppearsInEvidence(phone: string, evidenceDigits: string): boolean {
  const d = phone.replace(/\D/g, '');
  if (d.length < 7) return false;
  const sig = d.slice(-7);
  return evidenceDigits.includes(sig);
}

function urlOrHandleAppearsInEvidence(candidate: string, evidenceLower: string): boolean {
  if (!candidate) return false;
  const lower = candidate.toLowerCase();
  if (evidenceLower.includes(lower)) return true;
  try {
    const u = new URL(lower.startsWith('http') ? lower : `https://${lower}`);
    const host = u.hostname.replace(/^www\./, '');
    const segs = u.pathname.split('/').filter(Boolean);
    if (isSocialOrAggregatorUrl(lower)) {
      const handle = (segs[segs.length - 1] || segs[0] || '').replace(/^@/, '');
      if (handle && handle.length >= 3 && evidenceLower.includes(handle)) {
        return true;
      }
      const idVal = u.searchParams.get('id');
      if (idVal && evidenceLower.includes(idVal)) return true;
      return false;
    }
    return Boolean(host && host.length >= 4 && evidenceLower.includes(host));
  } catch {
    return false;
  }
}

export interface GroundedBusinessSearchResponse {
  leads: SearchLeadResult[];
  quotaLimited: boolean;
  groundingNote?: string;
}

export async function searchRealBusinessesViaGoogleMapsAndWebDetailed(params: {
  city: string;
  countryCode?: string;
  niche: string;
  lat?: number;
  lon?: number;
  radiusMeters?: number;
  apiKey?: string;
}): Promise<GroundedBusinessSearchResponse> {
  const hasKey = Boolean(params.apiKey || readEnvGeminiKey());
  if (!hasKey) return { leads: [], quotaLimited: false };

  if (Date.now() < groundingQuotaCooldownUntil) {
    return {
      leads: [],
      quotaLimited: true,
      groundingNote:
        'Google Maps & Web grounding is cooling down after a rate limit — showing live OpenStreetMap, Photon & website-crawled leads.',
    };
  }

  const ai = getClient(params.apiKey);
  const locationLabel = params.countryCode
    ? `${params.city}, ${params.countryCode.toUpperCase()}`
    : params.city;
  const nicheLabel =
    /^(all|all businesses|any|everything|\*)$/i.test(params.niche.trim())
      ? 'popular independent local businesses'
      : params.niche.trim();
  const radiusKm = Math.max(2, Math.round((params.radiusMeters || 15000) / 1000));

  const hasCoords =
    typeof params.lat === 'number' &&
    typeof params.lon === 'number' &&
    !Number.isNaN(params.lat) &&
    !Number.isNaN(params.lon) &&
    (params.lat !== 0 || params.lon !== 0);

  let hitQuota = false;

  const runGroundedCall = async (
    contents: string,
    useMapsTool: boolean,
    timeoutMs: number
  ) => {
    const modelsToTry = [PRIMARY_MODEL, FALLBACK_MODEL];
    let lastErr = '';
    for (const model of modelsToTry) {
      if (Date.now() < groundingQuotaCooldownUntil) {
        hitQuota = true;
        break;
      }
      try {
        const cfg: GenerateContentParameters['config'] = useMapsTool
          ? { tools: [{ googleMaps: {} }] }
          : { tools: [{ googleSearch: {} }] };
        if (useMapsTool && hasCoords) {
          cfg.toolConfig = {
            retrievalConfig: {
              latLng: { latitude: params.lat!, longitude: params.lon! },
            },
          };
        }
        const res = await Promise.race([
          ai.models.generateContent({
            model,
            contents,
            config: buildModelConfig(model, cfg),
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Grounding timeout')), timeoutMs)
          ),
        ]);
        const chunks = res.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
        return { text: (res.text ?? '').trim(), chunks, err: '' };
      } catch (e) {
        lastErr = e instanceof Error ? e.message : String(e);
        if (isQuotaOrRateError(lastErr)) {
          recordGroundingQuotaCooldown(lastErr);
          hitQuota = true;
          break;
        }
      }
    }
    return {
      text: '',
      chunks: [] as Array<{ maps?: { title?: string; uri?: string }; web?: { title?: string; uri?: string } }>,
      err: lastErr,
    };
  };

  const mapsPromise = (async () => {
    const res = await runGroundedCall(
      `Find up to 35 real, verified, currently operating "${nicheLabel}" businesses physically located within ${radiusKm} km of ${locationLabel}${radiusKm >= 25 ? ' (including nearby towns across this radius)' : ''}. For every Google Maps place found, copy VERBATIM: exact business name, full street address & city/town, exact phone number as listed, official website URL (if any), star rating, review count, and opening hours. NEVER guess missing phone numbers or websites.`,
      true,
      15500
    );
    const places = res.chunks
      .map((c) => ({
        title: c.maps?.title || '',
        uri: c.maps?.uri || '',
      }))
      .filter((p) => p.title && p.uri);
    return { text: res.text, places };
  })();

  const webAndDirectoryPromise = (async () => {
    const res = await runGroundedCall(
      `Search Google Web Search and verified local business directories for real "${nicheLabel}" businesses physically operating in ${locationLabel}${radiusKm >= 25 ? ` (and surrounding towns within ${radiusKm} km)` : ''}. Report ONLY verified businesses actually shown in search results with their exact name, street address, city/town, public phone/WhatsApp number, public contact email, and official website URL. Never invent or infer unshown phone numbers, emails, or domains.`,
      false,
      15500
    );
    const webSources = res.chunks
      .map((c) => ({
        title: c.web?.title || '',
        uri: c.web?.uri || '',
      }))
      .filter((w) => w.uri);
    return { text: res.text, webSources };
  })();

  const socialDiscoveryPromise = (async () => {
    const res = await runGroundedCall(
      `Search social media profiles across Facebook (site:facebook.com), Instagram (site:instagram.com), TikTok (site:tiktok.com), and LinkedIn/YouTube for real "${nicheLabel}" businesses in ${locationLabel}. Find active local business pages (especially businesses with WhatsApp/phone listed in bio or no standalone website). Return ONLY exact observed business name, city, phone/WhatsApp from profile, and exact full profile URLs seen in search snippets. Never guess handles.`,
      false,
      15500
    );
    const socialSources = res.chunks
      .map((c) => ({
        title: c.web?.title || '',
        uri: c.web?.uri || '',
      }))
      .filter((w) => w.uri);
    return { text: res.text, socialSources };
  })();

  const [mapsRes, webRes, socialRes] = await Promise.all([
    mapsPromise,
    webAndDirectoryPromise,
    socialDiscoveryPromise,
  ]);
  const quotaNote = hitQuota
    ? 'Google Maps & Web grounding hit its temporary rate limit — showing live OpenStreetMap, Photon & website-crawled results.'
    : undefined;

  if (
    !mapsRes.text &&
    !webRes.text &&
    !socialRes.text &&
    mapsRes.places.length === 0
  ) {
    return { leads: [], quotaLimited: hitQuota, groundingNote: quotaNote };
  }

  const combinedEvidenceText = [
    mapsRes.places.map((p) => `${p.title} ${p.uri}`).join('\n'),
    mapsRes.text,
    webRes.webSources.map((w) => `${w.title} ${w.uri}`).join('\n'),
    webRes.text,
    socialRes.socialSources.map((s) => `${s.title} ${s.uri}`).join('\n'),
    socialRes.text,
  ].join('\n');
  const evidenceLower = combinedEvidenceText.toLowerCase();
  const evidenceDigits = combinedEvidenceText.replace(/\D/g, '');

  const baseLat = params.lat || 0;
  const baseLon = params.lon || 0;

  const buildDirectPlacesFallback = (): SearchLeadResult[] => {
    const seenPlace = new Set<string>();
    const direct: SearchLeadResult[] = [];
    for (const place of mapsRes.places) {
      const cleanName = place.title.trim();
      if (!isCleanBusinessName(cleanName) || seenPlace.has(cleanName.toLowerCase())) continue;
      seenPlace.add(cleanName.toLowerCase());
      direct.push({
        osmId: `gmaps/${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-direct`,
        name: cleanName,
        category: params.niche,
        niche: params.niche,
        phone: '',
        email: '',
        website: '',
        address: '',
        city: params.city,
        lat: baseLat,
        lon: baseLon,
        hasWebsite: false,
        websiteStatus: 'none',
        osmTags: {},
        socials: { googleMaps: place.uri, verifiedAt: Date.now() },
        googleMapsUrl: place.uri,
        sourceProvider: 'google_maps',
      });
    }
    return direct;
  };

  try {
    const extractPrompt = `
Extract ONLY genuine, real businesses found in the Google Maps, Web Directory, and Social Media Search evidence below into structured JSON.
TARGET SEARCH AREA: ${locationLabel} (radius ${radiusKm} km).
CRITICAL ZERO-FABRICATION RULES:
- ONLY include businesses explicitly named in the evidence below AND actually serving "${locationLabel}" (exclude businesses clearly in another country/state far outside ${radiusKm} km).
- NEVER invent, guess, autocomplete, or synthesize ANY phone number, email, website URL, rating, reviewCount, or social media link. If it is NOT explicitly printed in the evidence text or source URLs below, output empty string "" (or omit the number).
- Put Facebook/Instagram/TikTok/LinkedIn/YouTube URLs ONLY in their respective social fields (never put a Facebook/Instagram page into "website"). Put wa.me/WhatsApp links in "whatsapp".

Google Maps Verified Places (${mapsRes.places.length}):
${mapsRes.places.map((p) => `- ${p.title}: ${p.uri}`).join('\n')}

Google Maps Report:
${mapsRes.text.slice(0, 5200)}

Web & Directory Sources:
${webRes.webSources.map((w) => `- ${w.title}: ${w.uri}`).join('\n')}

Web & Directory Report:
${webRes.text.slice(0, 5200)}

Social Media Sources (Facebook / Instagram / TikTok / LinkedIn / YouTube):
${socialRes.socialSources.map((s) => `- ${s.title}: ${s.uri}`).join('\n')}

Social Media Report:
${socialRes.text.slice(0, 5200)}
`;

    const extracted = await generateWithRetryAndFallback(ai, (model) => ({
      model,
      contents: extractPrompt,
      config: buildModelConfig(model, {
        systemInstruction:
          'Strict factual data extractor. Zero fabrication. Every phone, email, website, and social URL MUST be copied verbatim from the provided evidence. Leave anything unconfirmed as empty string "".',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            businesses: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  category: { type: Type.STRING },
                  phone: { type: Type.STRING },
                  email: { type: Type.STRING },
                  website: { type: Type.STRING },
                  address: { type: Type.STRING },
                  city: { type: Type.STRING },
                  openingHours: { type: Type.STRING },
                  rating: { type: Type.NUMBER },
                  reviewCount: { type: Type.NUMBER },
                  googleMapsUrl: { type: Type.STRING },
                  facebook: { type: Type.STRING },
                  instagram: { type: Type.STRING },
                  tiktok: { type: Type.STRING },
                  linkedin: { type: Type.STRING },
                  youtube: { type: Type.STRING },
                  whatsapp: { type: Type.STRING },
                },
                required: ['name'],
              },
            },
          },
          required: ['businesses'],
        },
      }),
    }));

    const parsed = JSON.parse((extracted.text ?? '{}').trim()) as {
      businesses?: Array<{
        name: string;
        category?: string;
        phone?: string;
        email?: string;
        website?: string;
        address?: string;
        city?: string;
        openingHours?: string;
        rating?: number;
        reviewCount?: number;
        googleMapsUrl?: string;
        facebook?: string;
        instagram?: string;
        tiktok?: string;
        linkedin?: string;
        youtube?: string;
        whatsapp?: string;
      }>;
    };

    const allSourceUrls = [
      ...webRes.webSources,
      ...socialRes.socialSources,
    ];

    const out: SearchLeadResult[] = [];
    const seen = new Set<string>();

    for (const biz of parsed.businesses || []) {
      const cleanName = (biz.name || '').trim();
      if (!isCleanBusinessName(cleanName)) continue;
      // Ensure business name actually appears in evidence text or verified Maps places
      const nameToken = cleanName.toLowerCase().split(/\s+/).find((w) => w.length >= 3);
      if (
        !evidenceLower.includes(cleanName.toLowerCase()) &&
        (!nameToken || !evidenceLower.includes(nameToken))
      ) {
        continue;
      }

      const dedupeAddr = (biz.address || biz.city || '').trim().toLowerCase().slice(0, 28);
      const dedupeKey = `${cleanName.toLowerCase()}|${dedupeAddr}`;
      if (seen.has(dedupeKey)) continue;

      // Programmatic evidence cross-check on phone number
      const rawPhone = (biz.phone || '').trim();
      const cleanPhone =
        rawPhone &&
        isCleanRealPhone(rawPhone) &&
        phoneAppearsInEvidence(rawPhone, evidenceDigits)
          ? rawPhone
          : '';

      // Programmatic evidence cross-check on email
      const candidateEmail = sanitizeEmail(biz.email);
      const cleanEmail =
        candidateEmail && evidenceLower.includes(candidateEmail.toLowerCase())
          ? candidateEmail
          : '';

      seen.add(dedupeKey);

      const matchedMap = mapsRes.places.find(
        (p) =>
          p.title.toLowerCase().includes(cleanName.toLowerCase()) ||
          cleanName.toLowerCase().includes(p.title.toLowerCase())
      );

      // Attach any social profile URL from grounding chunks that clearly belongs to this business name
      const compactBizName = cleanName.toLowerCase().replace(/[^a-z0-9]/g, '');
      let chunkFb: string | undefined;
      let chunkIg: string | undefined;
      let chunkTt: string | undefined;
      let chunkLi: string | undefined;
      let chunkYt: string | undefined;
      if (compactBizName.length >= 4) {
        for (const src of allSourceUrls) {
          const uriClean = src.uri.toLowerCase().replace(/[^a-z0-9]/g, '');
          const titleClean = src.title.toLowerCase().replace(/[^a-z0-9]/g, '');
          if (!uriClean.includes(compactBizName) && !titleClean.includes(compactBizName)) continue;
          if (!chunkFb) chunkFb = sanitizeRealSocialUrl(src.uri, 'facebook.com');
          if (!chunkIg) chunkIg = sanitizeRealSocialUrl(src.uri, 'instagram.com');
          if (!chunkTt) chunkTt = sanitizeRealSocialUrl(src.uri, 'tiktok.com');
          if (!chunkLi) chunkLi = sanitizeRealSocialUrl(src.uri, 'linkedin.com');
          if (!chunkYt) chunkYt = sanitizeRealSocialUrl(src.uri, 'youtube.com');
        }
      }

      const gMaps =
        sanitizeRealSocialUrl(biz.googleMapsUrl, 'maps') ||
        matchedMap?.uri ||
        `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
          `${cleanName} ${biz.address || biz.city || params.city}`
        )}`;

      let website = normalizeHttpUrl(biz.website || '') || '';
      if (website && !urlOrHandleAppearsInEvidence(website, evidenceLower)) {
        website = '';
      }

      let fb =
        sanitizeRealSocialUrl(biz.facebook, 'facebook.com') || chunkFb;
      if (fb && !urlOrHandleAppearsInEvidence(fb, evidenceLower)) fb = chunkFb;

      let ig =
        sanitizeRealSocialUrl(biz.instagram, 'instagram.com') || chunkIg;
      if (ig && !urlOrHandleAppearsInEvidence(ig, evidenceLower)) ig = chunkIg;

      let tt =
        sanitizeRealSocialUrl(biz.tiktok, 'tiktok.com') || chunkTt;
      if (tt && !urlOrHandleAppearsInEvidence(tt, evidenceLower)) tt = chunkTt;

      let li =
        sanitizeRealSocialUrl(biz.linkedin, 'linkedin.com') || chunkLi;
      if (li && !urlOrHandleAppearsInEvidence(li, evidenceLower)) li = chunkLi;

      let yt =
        sanitizeRealSocialUrl(biz.youtube, 'youtube.com') || chunkYt;
      if (yt && !urlOrHandleAppearsInEvidence(yt, evidenceLower)) yt = chunkYt;

      const waCandidate = (biz.whatsapp || '').trim();
      const waRaw =
        waCandidate && phoneAppearsInEvidence(waCandidate, evidenceDigits)
          ? waCandidate
          : '';

      if (website) {
        const kind = isSocialOrAggregatorUrl(website);
        if (kind === 'facebook') {
          fb = fb || sanitizeRealSocialUrl(website, 'facebook.com');
          website = '';
        } else if (kind === 'instagram') {
          ig = ig || sanitizeRealSocialUrl(website, 'instagram.com');
          website = '';
        } else if (kind === 'tiktok') {
          tt = tt || sanitizeRealSocialUrl(website, 'tiktok.com');
          website = '';
        } else if (kind === 'linkedin') {
          li = li || sanitizeRealSocialUrl(website, 'linkedin.com');
          website = '';
        } else if (kind === 'youtube') {
          yt = yt || sanitizeRealSocialUrl(website, 'youtube.com');
          website = '';
        } else if (kind === 'aggregator') {
          website = '';
        }
      }

      const socials: SocialLinks = {
        googleMaps: gMaps,
        ...(fb ? { facebook: fb } : {}),
        ...(ig ? { instagram: ig } : {}),
        ...(tt ? { tiktok: tt } : {}),
        ...(li ? { linkedin: li } : {}),
        ...(yt ? { youtube: yt } : {}),
        ...(waRaw ? { whatsapp: waRaw } : {}),
        verifiedAt: Date.now(),
      };

      const hasWebsite = Boolean(website);
      const hasSocialOnly = !hasWebsite && Boolean(fb || ig || tt || li || yt);

      const cleanRating =
        typeof biz.rating === 'number' && biz.rating >= 1 && biz.rating <= 5
          ? Number(biz.rating.toFixed(1))
          : undefined;
      const cleanReviews =
        typeof biz.reviewCount === 'number' && biz.reviewCount > 0
          ? Math.round(biz.reviewCount)
          : undefined;

      out.push({
        osmId: `gmaps/${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${dedupeAddr.replace(/[^a-z0-9]+/g, '') || '0'}`,
        name: cleanName,
        category: (biz.category || params.niche).trim(),
        niche: params.niche,
        phone: cleanPhone,
        email: cleanEmail,
        website,
        address: (biz.address || '').trim(),
        city: (biz.city || params.city).trim(),
        openingHours: (biz.openingHours || '').trim() || undefined,
        rating: cleanRating,
        reviewCount: cleanReviews,
        lat: baseLat,
        lon: baseLon,
        hasWebsite,
        websiteStatus: !hasWebsite ? (hasSocialOnly ? 'outdated' : 'none') : 'unknown',
        osmTags: {},
        socials,
        googleMapsUrl: gMaps,
        sourceProvider: matchedMap ? 'google_maps' : 'web',
      });
    }

    const finalLeads = out.length > 0 ? out : buildDirectPlacesFallback();
    return { leads: finalLeads, quotaLimited: hitQuota, groundingNote: quotaNote };
  } catch {
    return {
      leads: buildDirectPlacesFallback(),
      quotaLimited: hitQuota,
      groundingNote: quotaNote,
    };
  }
}

export async function searchRealBusinessesViaGoogleMapsAndWeb(params: {
  city: string;
  countryCode?: string;
  niche: string;
  lat?: number;
  lon?: number;
  radiusMeters?: number;
  apiKey?: string;
}): Promise<SearchLeadResult[]> {
  const res = await searchRealBusinessesViaGoogleMapsAndWebDetailed(params);
  return res.leads;
}

async function fetchOsmLookupTags(osmId?: string): Promise<Record<string, string>> {
  if (!osmId) return {};
  const m = osmId.match(/^(node|way|relation)\/(\d+)$/i);
  if (!m) return {};
  const prefix = m[1].toLowerCase() === 'node' ? 'N' : m[1].toLowerCase() === 'way' ? 'W' : 'R';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/lookup?osm_ids=${prefix}${m[2]}&format=jsonv2&extratags=1`,
      {
        signal: controller.signal,
        headers: {
          'User-Agent': 'PrimeLeads/1.0 (+https://primeleads.app)',
          'Accept-Language': 'en',
        },
      }
    );
    if (!res.ok) return {};
    const rows = (await res.json()) as Array<{ extratags?: Record<string, string> }>;
    return rows?.[0]?.extratags || {};
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
}

function extractSameAsUrlsFromJsonLd(node: unknown, out: {
  phones: string[];
  emails: string[];
  sameAs: string[];
}) {
  if (!node) return;
  if (Array.isArray(node)) {
    for (const item of node) extractSameAsUrlsFromJsonLd(item, out);
    return;
  }
  if (typeof node !== 'object') return;
  const obj = node as Record<string, unknown>;
  if (typeof obj.telephone === 'string') out.phones.push(obj.telephone);
  if (typeof obj.email === 'string') out.emails.push(obj.email);
  if (typeof obj.sameAs === 'string') out.sameAs.push(obj.sameAs);
  if (Array.isArray(obj.sameAs)) {
    for (const s of obj.sameAs) {
      if (typeof s === 'string') out.sameAs.push(s);
    }
  }
  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') extractSameAsUrlsFromJsonLd(val, out);
  }
}

export function scanHtmlForContacts(html: string, baseUrl: string) {
  let fb: string | undefined;
  let ig: string | undefined;
  let tt: string | undefined;
  let li: string | undefined;
  let yt: string | undefined;
  let wa: string | undefined;
  let phone = '';
  let email = '';
  const contactPaths: string[] = [];

  const assignSocial = (raw: string) => {
    if (!fb && /(?:facebook\.com|fb\.com)\//i.test(raw)) {
      fb = sanitizeRealSocialUrl(raw, 'facebook.com');
    } else if (!ig && /instagram\.com\//i.test(raw)) {
      ig = sanitizeRealSocialUrl(raw, 'instagram.com');
    } else if (!tt && /tiktok\.com\//i.test(raw)) {
      tt = sanitizeRealSocialUrl(raw, 'tiktok.com');
    } else if (!li && /linkedin\.com\//i.test(raw)) {
      li = sanitizeRealSocialUrl(raw, 'linkedin.com');
    } else if (!yt && /(?:youtube\.com|youtu\.be)\//i.test(raw)) {
      yt = sanitizeRealSocialUrl(raw, 'youtube.com');
    } else if (!wa && /(?:wa\.me|api\.whatsapp\.com|whatsapp:\/\/send)/i.test(raw)) {
      wa = raw.startsWith('http')
        ? raw
        : raw.replace(/^whatsapp:\/\/send\/?\?/i, 'https://api.whatsapp.com/send?');
    }
  };

  // 1. Parse Schema.org JSON-LD blocks (highest precision structured business data)
  const ldBlocks = Array.from(
    html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)
  );
  const ldExtracted = {
    phones: [] as string[],
    emails: [] as string[],
    sameAs: [] as string[],
  };
  for (const m of ldBlocks.slice(0, 6)) {
    try {
      const parsed = JSON.parse(m[1].trim());
      extractSameAsUrlsFromJsonLd(parsed, ldExtracted);
    } catch {
      // ignore malformed JSON-LD block
    }
  }
  for (const p of ldExtracted.phones) {
    if (!phone && isCleanRealPhone(p)) phone = p.trim();
  }
  for (const em of ldExtracted.emails) {
    if (!email) {
      const cleaned = sanitizeEmail(em);
      if (cleaned) email = cleaned;
    }
  }
  for (const sa of ldExtracted.sameAs) {
    assignSocial(sa);
  }

  // 2. Scan anchor tags for tel:, mailto:, socials, WhatsApp, and contact subpages
  const links = Array.from(html.matchAll(/href=["']([^"']+)["']/gi)).map((m) => m[1]);
  for (const href of links) {
    assignSocial(href);
    if (!email && href.toLowerCase().startsWith('mailto:')) {
      const cleanedMail = sanitizeEmail(href);
      if (cleanedMail) email = cleanedMail;
    } else if (!phone && href.toLowerCase().startsWith('tel:')) {
      const candidate = href.replace(/^tel:/i, '').trim();
      if (isCleanRealPhone(candidate)) phone = candidate;
    } else if (
      /^\/?(contact|contact-us|about|about-us|reach-us|get-in-touch|book|location|find-us)\b/i.test(
        href.replace(/^https?:\/\/[^/]+/i, '')
      ) &&
      contactPaths.length < 3
    ) {
      try {
        const resolved = new URL(href, baseUrl);
        if (resolved.origin === new URL(baseUrl).origin && !contactPaths.includes(resolved.toString())) {
          contactPaths.push(resolved.toString());
        }
      } catch {
        // ignore invalid relative path
      }
    }
  }

  // 3. Fallback plain-text email extraction if mailto/JSON-LD lacked one
  if (!email) {
    const emailMatches = html.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,12}/g) || [];
    for (const m of emailMatches) {
      const clean = sanitizeEmail(m);
      if (clean) {
        email = clean;
        break;
      }
    }
  }

  return { fb, ig, tt, li, yt, wa, phone, email, contactPaths };
}

export async function verifyLeadOnlineAndSocials(params: {
  lead: Partial<Lead>;
  apiKey?: string;
}): Promise<{
  website: string;
  phone: string;
  email: string;
  address: string;
  googleMapsUrl: string;
  socials: SocialLinks;
  whatsappCheck: WhatsAppCheckInfo;
  websiteReachable: boolean;
  quotaNotice?: string;
}> {
  const name = (params.lead.name || '').trim();
  const city = (params.lead.city || '').trim();
  let existingWebsite = normalizeHttpUrl(params.lead.website || '') || '';
  let scrapedFb: string | undefined;
  let scrapedIg: string | undefined;
  let scrapedTt: string | undefined;
  let scrapedLi: string | undefined;
  let scrapedYt: string | undefined;
  let scrapedWa: string | undefined;
  let scrapedPhone = '';
  let scrapedEmail = '';
  let websiteReachable = false;

  const fetchHtmlWithMeta = async (
    target: string
  ): Promise<{ html: string; finalUrl: string; ok: boolean }> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(target, {
        signal: controller.signal,
        redirect: 'follow',
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; PrimeLeadsVerifier/1.0)',
          Accept: 'text/html,application/xhtml+xml',
        },
      });
      if (!res.ok) return { html: '', finalUrl: res.url || target, ok: false };
      const html = (await res.text()).slice(0, 400_000);
      if (isParkedOrPlaceholderHtml(html, res.url || target)) {
        return { html: '', finalUrl: res.url || target, ok: false };
      }
      return { html, finalUrl: res.url || target, ok: true };
    } catch {
      return { html: '', finalUrl: target, ok: false };
    } finally {
      clearTimeout(timer);
    }
  };

  // Step 1: Check live OSM Nominatim extratags in parallel with website HTML + subpage crawl
  const osmTagsPromise = fetchOsmLookupTags(params.lead.osmId);

  if (existingWebsite) {
    const primaryRes = await fetchHtmlWithMeta(existingWebsite);
    if (primaryRes.ok) {
      websiteReachable = true;
      const primary = scanHtmlForContacts(primaryRes.html, primaryRes.finalUrl);
      scrapedFb = primary.fb;
      scrapedIg = primary.ig;
      scrapedTt = primary.tt;
      scrapedLi = primary.li;
      scrapedYt = primary.yt;
      scrapedWa = primary.wa;
      scrapedPhone = primary.phone;
      scrapedEmail = primary.email;

      if (
        (!scrapedFb || !scrapedIg || !scrapedTt || !scrapedWa || !scrapedPhone || !scrapedEmail) &&
        primary.contactPaths.length > 0
      ) {
        const subPages = await Promise.all(
          primary.contactPaths.slice(0, 2).map((u) => fetchHtmlWithMeta(u))
        );
        for (const subRes of subPages) {
          if (!subRes.ok || !subRes.html) continue;
          const sub = scanHtmlForContacts(subRes.html, subRes.finalUrl);
          scrapedFb = scrapedFb || sub.fb;
          scrapedIg = scrapedIg || sub.ig;
          scrapedTt = scrapedTt || sub.tt;
          scrapedLi = scrapedLi || sub.li;
          scrapedYt = scrapedYt || sub.yt;
          scrapedWa = scrapedWa || sub.wa;
          scrapedPhone = scrapedPhone || sub.phone;
          scrapedEmail = scrapedEmail || sub.email;
        }
      }
    }
  }

  const osmExtra = await osmTagsPromise;
  const osmWebsite = normalizeHttpUrl(osmExtra['contact:website'] || osmExtra.website || '') || '';
  if (!existingWebsite && osmWebsite) {
    existingWebsite = osmWebsite;
  }
  const osmPhone = osmExtra['contact:phone'] || osmExtra.phone || osmExtra['contact:mobile'] || '';
  const osmEmail = osmExtra['contact:email'] || osmExtra.email || '';
  const osmWa = osmExtra['contact:whatsapp'] || osmExtra.whatsapp || '';
  if (!scrapedFb) scrapedFb = sanitizeRealSocialUrl(osmExtra['contact:facebook'] || osmExtra.facebook, 'facebook.com');
  if (!scrapedIg) scrapedIg = sanitizeRealSocialUrl(osmExtra['contact:instagram'] || osmExtra.instagram, 'instagram.com');
  if (!scrapedTt) scrapedTt = sanitizeRealSocialUrl(osmExtra['contact:tiktok'] || osmExtra.tiktok, 'tiktok.com');
  if (!scrapedLi) scrapedLi = sanitizeRealSocialUrl(osmExtra['contact:linkedin'] || osmExtra.linkedin, 'linkedin.com');
  if (!scrapedYt) scrapedYt = sanitizeRealSocialUrl(osmExtra['contact:youtube'] || osmExtra.youtube, 'youtube.com');
  if (!scrapedWa && osmWa) scrapedWa = osmWa;

  const hasKey = Boolean(params.apiKey || readEnvGeminiKey());
  let verifiedWebsite = existingWebsite;
  const existingCleanPhone =
    params.lead.phone && isCleanRealPhone(params.lead.phone) ? params.lead.phone : '';
  let verifiedPhone =
    scrapedPhone || existingCleanPhone || (isCleanRealPhone(osmPhone) ? osmPhone : '') || '';
  let verifiedEmail =
    sanitizeEmail(scrapedEmail) ||
    sanitizeEmail(params.lead.email) ||
    sanitizeEmail(osmEmail) ||
    '';
  let verifiedAddress = params.lead.address || '';
  let verifiedMaps =
    params.lead.googleMapsUrl ||
    params.lead.socials?.googleMaps ||
    `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      `${name} ${city}`.trim()
    )}`;
  let fb = scrapedFb || sanitizeRealSocialUrl(params.lead.socials?.facebook, 'facebook.com');
  let ig = scrapedIg || sanitizeRealSocialUrl(params.lead.socials?.instagram, 'instagram.com');
  let tt = scrapedTt || sanitizeRealSocialUrl(params.lead.socials?.tiktok, 'tiktok.com');
  let li = scrapedLi || sanitizeRealSocialUrl(params.lead.socials?.linkedin, 'linkedin.com');
  let yt = scrapedYt || sanitizeRealSocialUrl(params.lead.socials?.youtube, 'youtube.com');
  const sources: Array<{ title: string; url: string }> = [];
  let verificationNotes = '';
  let quotaNotice: string | undefined;

  if (hasKey && name) {
    if (Date.now() < groundingQuotaCooldownUntil) {
      quotaNotice =
        'Live Google Search & Maps grounding reached its temporary rate limit — verified via direct website HTML, OpenStreetMap tags & WhatsApp carrier lookup.';
    } else {
      const ai = getClient(params.apiKey);
      const hasCoords =
        typeof params.lead.lat === 'number' &&
        typeof params.lead.lon === 'number' &&
        (params.lead.lat !== 0 || params.lead.lon !== 0);

      let hitQuota = false;

      const [mapsCheck, webCheck, socialCheck] = await Promise.all([
        (async () => {
          for (const model of [PRIMARY_MODEL, FALLBACK_MODEL]) {
            if (Date.now() < groundingQuotaCooldownUntil) break;
            try {
              const config: GenerateContentParameters['config'] = {
                tools: [{ googleMaps: {} }],
              };
              if (hasCoords) {
                config.toolConfig = {
                  retrievalConfig: {
                    latLng: { latitude: params.lead.lat!, longitude: params.lead.lon! },
                  },
                };
              }
              const res = await Promise.race([
                ai.models.generateContent({
                  model,
                  contents: `Verify Google Maps details for "${name}"${city ? ` in ${city}` : ''}. Report exact verbatim address, phone number, website, and Google Maps place info. Leave unfound items blank.`,
                  config: buildModelConfig(model, config),
                }),
                new Promise<never>((_, reject) =>
                  setTimeout(() => reject(new Error('Maps verify timeout')), 14000)
                ),
              ]);
              const chunks = res.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
              return {
                text: (res.text ?? '').trim(),
                mapsUri: chunks.find((c) => c.maps?.uri)?.maps?.uri || '',
                mapsTitle: chunks.find((c) => c.maps?.title)?.maps?.title || '',
              };
            } catch (e) {
              const msg = e instanceof Error ? e.message : String(e);
              if (isQuotaOrRateError(msg)) {
                recordGroundingQuotaCooldown(msg);
                hitQuota = true;
                break;
              }
            }
          }
          return { text: '', mapsUri: '', mapsTitle: '' };
        })(),
        (async () => {
          for (const model of [PRIMARY_MODEL, FALLBACK_MODEL]) {
            if (Date.now() < groundingQuotaCooldownUntil) break;
            try {
              const res = await Promise.race([
                ai.models.generateContent({
                  model,
                  contents: `Search Google Web Search for "${name}"${city ? ` in ${city}` : ''}. Find their verified official website URL, public phone/WhatsApp number, public email address, and street address. Only list URLs and numbers actually observed.`,
                  config: buildModelConfig(model, {
                    tools: [{ googleSearch: {} }],
                  }),
                }),
                new Promise<never>((_, reject) =>
                  setTimeout(() => reject(new Error('Web verify timeout')), 14000)
                ),
              ]);
              const chunks = res.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
              const webLinks = chunks
                .map((c) => ({ title: c.web?.title || '', uri: c.web?.uri || '' }))
                .filter((x) => x.uri);
              return { text: (res.text ?? '').trim(), webLinks };
            } catch (e) {
              const msg = e instanceof Error ? e.message : String(e);
              if (isQuotaOrRateError(msg)) {
                recordGroundingQuotaCooldown(msg);
                hitQuota = true;
                break;
              }
            }
          }
          return { text: '', webLinks: [] as Array<{ title: string; uri: string }> };
        })(),
        (async () => {
          for (const model of [PRIMARY_MODEL, FALLBACK_MODEL]) {
            if (Date.now() < groundingQuotaCooldownUntil) break;
            try {
              const res = await Promise.race([
                ai.models.generateContent({
                  model,
                  contents: `Search social media across Facebook, Instagram, TikTok, LinkedIn, and YouTube for the business "${name}"${city ? ` in ${city}` : ''} (query: "${name}" "${city}" site:facebook.com OR site:instagram.com OR site:tiktok.com OR site:linkedin.com). Return ONLY exact verified profile URLs actually matching this business. Never guess handles.`,
                  config: buildModelConfig(model, {
                    tools: [{ googleSearch: {} }],
                  }),
                }),
                new Promise<never>((_, reject) =>
                  setTimeout(() => reject(new Error('Social verify timeout')), 14000)
                ),
              ]);
              const chunks = res.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
              const socialLinks = chunks
                .map((c) => ({ title: c.web?.title || '', uri: c.web?.uri || '' }))
                .filter((x) => x.uri);
              return { text: (res.text ?? '').trim(), socialLinks };
            } catch (e) {
              const msg = e instanceof Error ? e.message : String(e);
              if (isQuotaOrRateError(msg)) {
                recordGroundingQuotaCooldown(msg);
                hitQuota = true;
                break;
              }
            }
          }
          return { text: '', socialLinks: [] as Array<{ title: string; uri: string }> };
        })(),
      ]);

      if (hitQuota) {
        quotaNotice =
          'Live Google Search & Maps grounding reached its temporary rate limit — verified via direct website HTML, OpenStreetMap tags & WhatsApp carrier lookup.';
      }

      if (mapsCheck.mapsUri) {
        verifiedMaps = mapsCheck.mapsUri;
        sources.push({
          title: mapsCheck.mapsTitle || 'Google Maps Place',
          url: mapsCheck.mapsUri,
        });
      }
      for (const w of [...webCheck.webLinks, ...socialCheck.socialLinks]) {
        if (!sources.some((s) => s.url === w.uri)) {
          sources.push({ title: w.title || 'Web Source', url: w.uri });
        }
        if (!fb && /facebook\.com\//i.test(w.uri)) fb = sanitizeRealSocialUrl(w.uri, 'facebook.com');
        if (!ig && /instagram\.com\//i.test(w.uri)) ig = sanitizeRealSocialUrl(w.uri, 'instagram.com');
        if (!tt && /tiktok\.com\//i.test(w.uri)) tt = sanitizeRealSocialUrl(w.uri, 'tiktok.com');
        if (!li && /linkedin\.com\//i.test(w.uri)) li = sanitizeRealSocialUrl(w.uri, 'linkedin.com');
        if (!yt && /(?:youtube\.com|youtu\.be)\//i.test(w.uri)) yt = sanitizeRealSocialUrl(w.uri, 'youtube.com');
      }

      const combinedEvidence = [
        mapsCheck.text,
        webCheck.text,
        socialCheck.text,
        sources.map((s) => `${s.title}: ${s.url}`).join('\n'),
      ].join('\n');
      const evidenceLower = combinedEvidence.toLowerCase();
      const evidenceDigits = combinedEvidence.replace(/\D/g, '');

      if (mapsCheck.text || webCheck.text || socialCheck.text) {
        try {
          const parsedRes = await generateWithRetryAndFallback(ai, (model) => ({
            model,
            contents: `Extract ONLY verified factual contact & social details for "${name}" (${city}) from the evidence below. NEVER guess or fabricate any URL, email, or phone — leave empty "" if not explicitly observed.\n\nGoogle Maps Evidence:\n${mapsCheck.text.slice(0, 2800)}\n\nWeb Evidence:\n${webCheck.text.slice(0, 2800)}\n\nSocial Media Evidence:\n${socialCheck.text.slice(0, 2800)}\n\nGrounding Links:\n${sources.map((s) => `${s.title}: ${s.url}`).join('\n')}`,
            config: buildModelConfig(model, {
              systemInstruction:
                'Strict contact verifier. Extract only explicitly observed URLs, phones, emails, and addresses. Leave unknowns empty string "".',
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  website: { type: Type.STRING },
                  phone: { type: Type.STRING },
                  email: { type: Type.STRING },
                  address: { type: Type.STRING },
                  facebook: { type: Type.STRING },
                  instagram: { type: Type.STRING },
                  tiktok: { type: Type.STRING },
                  linkedin: { type: Type.STRING },
                  youtube: { type: Type.STRING },
                  summary: { type: Type.STRING },
                },
              },
            }),
          }));
          const v = JSON.parse((parsedRes.text ?? '{}').trim()) as Record<string, string>;
          if (!verifiedWebsite && v.website && !isSocialOrAggregatorUrl(v.website)) {
            const candidateSite = normalizeHttpUrl(v.website) || '';
            if (candidateSite && urlOrHandleAppearsInEvidence(candidateSite, evidenceLower)) {
              const liveSite = await fetchHtmlWithMeta(candidateSite);
              if (liveSite.ok) {
                websiteReachable = true;
                verifiedWebsite = candidateSite;
                const liveScan = scanHtmlForContacts(liveSite.html, liveSite.finalUrl);
                if (!verifiedPhone && liveScan.phone) verifiedPhone = liveScan.phone;
                if (!verifiedEmail && liveScan.email) verifiedEmail = liveScan.email;
                fb = fb || liveScan.fb;
                ig = ig || liveScan.ig;
                tt = tt || liveScan.tt;
                li = li || liveScan.li;
                yt = yt || liveScan.yt;
                if (!scrapedWa && liveScan.wa) scrapedWa = liveScan.wa;
              }
            }
          }
          if (
            !verifiedPhone &&
            v.phone &&
            isCleanRealPhone(v.phone) &&
            phoneAppearsInEvidence(v.phone, evidenceDigits)
          ) {
            verifiedPhone = v.phone;
          }
          const cleanVEmail = sanitizeEmail(v.email);
          if (!verifiedEmail && cleanVEmail && evidenceLower.includes(cleanVEmail.toLowerCase())) {
            verifiedEmail = cleanVEmail;
          }
          if (!verifiedAddress && v.address) verifiedAddress = v.address;

          const vFb = sanitizeRealSocialUrl(v.facebook, 'facebook.com');
          if (!fb && vFb && urlOrHandleAppearsInEvidence(vFb, evidenceLower)) fb = vFb;
          const vIg = sanitizeRealSocialUrl(v.instagram, 'instagram.com');
          if (!ig && vIg && urlOrHandleAppearsInEvidence(vIg, evidenceLower)) ig = vIg;
          const vTt = sanitizeRealSocialUrl(v.tiktok, 'tiktok.com');
          if (!tt && vTt && urlOrHandleAppearsInEvidence(vTt, evidenceLower)) tt = vTt;
          const vLi = sanitizeRealSocialUrl(v.linkedin, 'linkedin.com');
          if (!li && vLi && urlOrHandleAppearsInEvidence(vLi, evidenceLower)) li = vLi;
          const vYt = sanitizeRealSocialUrl(v.youtube, 'youtube.com');
          if (!yt && vYt && urlOrHandleAppearsInEvidence(vYt, evidenceLower)) yt = vYt;

          verificationNotes = (v.summary || '').trim();
        } catch {
          const combined = `${mapsCheck.text}\n${webCheck.text}\n${socialCheck.text}`;
          const urlMatches = Array.from(combined.matchAll(/https?:\/\/[^\s)>"']+/gi)).map((m) => m[0]);
          for (const u of urlMatches) {
            if (!fb && /facebook\.com\//i.test(u)) fb = sanitizeRealSocialUrl(u, 'facebook.com');
            else if (!ig && /instagram\.com\//i.test(u)) ig = sanitizeRealSocialUrl(u, 'instagram.com');
            else if (!tt && /tiktok\.com\//i.test(u)) tt = sanitizeRealSocialUrl(u, 'tiktok.com');
            else if (!li && /linkedin\.com\//i.test(u)) li = sanitizeRealSocialUrl(u, 'linkedin.com');
            else if (!yt && /(?:youtube\.com|youtu\.be)\//i.test(u)) yt = sanitizeRealSocialUrl(u, 'youtube.com');
          }
        }
      }
    }
  }

  const finalWa = scrapedWa || params.lead.socials?.whatsapp;
  const whatsappCheck = checkPhoneWhatsApp({
    phone: verifiedPhone,
    whatsappTagOrUrl: finalWa,
    countryCode: params.lead.countryCode,
  });

  return {
    website: verifiedWebsite,
    phone: verifiedPhone,
    email: verifiedEmail,
    address: verifiedAddress,
    googleMapsUrl: verifiedMaps,
    socials: {
      ...(fb ? { facebook: fb } : {}),
      ...(ig ? { instagram: ig } : {}),
      ...(tt ? { tiktok: tt } : {}),
      ...(li ? { linkedin: li } : {}),
      ...(yt ? { youtube: yt } : {}),
      ...(finalWa ? { whatsapp: finalWa } : {}),
      googleMaps: verifiedMaps,
      verifiedAt: Date.now(),
      verificationNotes:
        verificationNotes ||
        quotaNotice ||
        (sources.length
          ? `Cross-checked against ${sources.length} live web, Maps & social source(s).`
          : 'Checked website HTML, JSON-LD schema, OpenStreetMap tags & WhatsApp line type.'),
      sources: sources.slice(0, 8),
    },
    whatsappCheck,
    websiteReachable,
    ...(quotaNotice ? { quotaNotice } : {}),
  };
}

const LOCALIZED_CHROME: Record<
  string,
  { nav: LocalizedNavLabels; labels: LocalizedSectionLabels }
> = {
  en: {
    nav: {
      home: 'Home',
      services: 'Services',
      about: 'About',
      gallery: 'Gallery',
      contact: 'Contact',
    },
    labels: {
      servicesKicker: 'What We Offer',
      servicesTitle: 'Tailored Services',
      viewAllServices: 'View All Services',
      aboutKicker: 'Our Story',
      aboutTitle: 'Rooted Locally',
      readOurStory: 'Read Our Story',
      galleryKicker: 'Showcase',
      galleryTitle: 'A Closer Look',
      hoursKicker: 'Opening Hours',
      hoursTitle: 'Visit Us',
      faqKicker: 'Common Questions',
      faqTitle: 'Frequently Asked Questions',
      testimonialsKicker: 'Client Stories',
      testimonialsTitle: 'Trusted by Locals',
      contactKicker: 'Get In Touch',
      contactTitle: 'Connect With Us',
      openLabel: 'Open this week',
      exploreServices: 'Explore Services',
      visitUs: 'Visit Us',
      callDirectly: 'Call Directly',
      whatsappLabel: 'Message on WhatsApp',
      locationLabel: 'Location',
      formTitle: 'Send an Inquiry',
      formSubtitle: 'Tell us what you need and we will reply promptly.',
      sendMessage: 'Send Message',
      messageSent: 'Inquiry ready — continue on WhatsApp or we will follow up soon.',
      quickResponse: 'Fast mobile response',
      highlightsTitle: 'Why Clients Choose Us',
    },
  },
  fr: {
    nav: {
      home: 'Accueil',
      services: 'Services',
      about: 'À propos',
      gallery: 'Galerie',
      contact: 'Contact',
    },
    labels: {
      servicesKicker: 'Nos Prestations',
      servicesTitle: 'Services Sur Mesure',
      viewAllServices: 'Voir tous les services',
      aboutKicker: 'Notre Histoire',
      aboutTitle: 'Ancrés dans votre quartier',
      readOurStory: 'Découvrir notre histoire',
      galleryKicker: 'Aperçu',
      galleryTitle: 'Galerie Photos',
      hoursKicker: 'Horaires',
      hoursTitle: 'Nous Rendre Visite',
      faqKicker: 'Questions Fréquentes',
      faqTitle: 'Foire Aux Questions',
      testimonialsKicker: 'Témoignages',
      testimonialsTitle: 'La confiance de nos clients',
      contactKicker: 'Nous Contacter',
      contactTitle: 'Échangeons Ensemble',
      openLabel: 'Ouvert cette semaine',
      exploreServices: 'Voir les services',
      visitUs: 'Nous trouver',
      callDirectly: 'Appeler',
      whatsappLabel: 'Écrire sur WhatsApp',
      locationLabel: 'Adresse',
      formTitle: 'Envoyer une demande',
      formSubtitle: 'Décrivez votre besoin et recevez une réponse rapide.',
      sendMessage: 'Envoyer le message',
      messageSent: 'Message prêt — poursuivez sur WhatsApp pour une réponse immédiate.',
      quickResponse: 'Réponse rapide sur mobile',
      highlightsTitle: 'Nos Engagements',
    },
  },
  es: {
    nav: {
      home: 'Inicio',
      services: 'Servicios',
      about: 'Nosotros',
      gallery: 'Galería',
      contact: 'Contacto',
    },
    labels: {
      servicesKicker: 'Lo Que Ofrecemos',
      servicesTitle: 'Servicios a Tu Medida',
      viewAllServices: 'Ver todos los servicios',
      aboutKicker: 'Nuestra Historia',
      aboutTitle: 'Compromiso Local',
      readOurStory: 'Conoce nuestra historia',
      galleryKicker: 'Muestra',
      galleryTitle: 'De Cerca',
      hoursKicker: 'Horario',
      hoursTitle: 'Visítanos',
      faqKicker: 'Dudas Frecuentes',
      faqTitle: 'Preguntas Frecuentes',
      testimonialsKicker: 'Opiniones',
      testimonialsTitle: 'Lo Que Dicen Nuestros Clientes',
      contactKicker: 'Contacto',
      contactTitle: 'Hablemos Hoy',
      openLabel: 'Abierto esta semana',
      exploreServices: 'Explorar Servicios',
      visitUs: 'Cómo llegar',
      callDirectly: 'Llamar Ahora',
      whatsappLabel: 'Escribir por WhatsApp',
      locationLabel: 'Ubicación',
      formTitle: 'Enviar Consulta',
      formSubtitle: 'Cuéntanos qué necesitas y te responderemos pronto.',
      sendMessage: 'Enviar Mensaje',
      messageSent: 'Consulta lista — continúa por WhatsApp para atención rápida.',
      quickResponse: 'Respuesta rápida por móvil',
      highlightsTitle: 'Por Qué Elegirnos',
    },
  },
  pt: {
    nav: {
      home: 'Início',
      services: 'Serviços',
      about: 'Sobre',
      gallery: 'Galeria',
      contact: 'Contato',
    },
    labels: {
      servicesKicker: 'O Que Fazemos',
      servicesTitle: 'Serviços Dedicados',
      viewAllServices: 'Ver todos os serviços',
      aboutKicker: 'Nossa História',
      aboutTitle: 'Raízes Locais',
      readOurStory: 'Conheça nossa história',
      galleryKicker: 'Portfólio',
      galleryTitle: 'Veja de Perto',
      hoursKicker: 'Horários',
      hoursTitle: 'Visite-nos',
      faqKicker: 'Dúvidas',
      faqTitle: 'Perguntas Frequentes',
      testimonialsKicker: 'Avaliações',
      testimonialsTitle: 'Clientes Satisfeitos',
      contactKicker: 'Fale Conosco',
      contactTitle: 'Entre em Contato',
      openLabel: 'Aberto esta semana',
      exploreServices: 'Ver Serviços',
      visitUs: 'Endereço',
      callDirectly: 'Ligar Agora',
      whatsappLabel: 'Mensagem no WhatsApp',
      locationLabel: 'Localização',
      formTitle: 'Enviar Mensagem',
      formSubtitle: 'Conte o que precisa e responderemos rapidamente.',
      sendMessage: 'Enviar Solicitação',
      messageSent: 'Mensagem pronta — continue pelo WhatsApp para resposta rápida.',
      quickResponse: 'Atendimento ágil no celular',
      highlightsTitle: 'Nossos Diferenciais',
    },
  },
  de: {
    nav: {
      home: 'Start',
      services: 'Leistungen',
      about: 'Über uns',
      gallery: 'Galerie',
      contact: 'Kontakt',
    },
    labels: {
      servicesKicker: 'Unser Angebot',
      servicesTitle: 'Leistungen im Überblick',
      viewAllServices: 'Alle Leistungen ansehen',
      aboutKicker: 'Über Uns',
      aboutTitle: 'Lokal Verwurzelt',
      readOurStory: 'Unsere Geschichte',
      galleryKicker: 'Einblicke',
      galleryTitle: 'Impressionen',
      hoursKicker: 'Öffnungszeiten',
      hoursTitle: 'Besuchen Sie Uns',
      faqKicker: 'Fragen & Antworten',
      faqTitle: 'Häufige Fragen',
      testimonialsKicker: 'Kundenstimmen',
      testimonialsTitle: 'Das sagen unsere Kunden',
      contactKicker: 'Kontakt',
      contactTitle: 'Direkt Erreichbar',
      openLabel: 'Diese Woche geöffnet',
      exploreServices: 'Leistungen entdecken',
      visitUs: 'Standort',
      callDirectly: 'Direkt anrufen',
      whatsappLabel: 'Per WhatsApp schreiben',
      locationLabel: 'Adresse',
      formTitle: 'Anfrage senden',
      formSubtitle: 'Schildern Sie kurz Ihr Anliegen – wir melden uns umgehend.',
      sendMessage: 'Nachricht senden',
      messageSent: 'Anfrage bereit — direkt über WhatsApp fortfahren.',
      quickResponse: 'Schnelle Antwort mobil',
      highlightsTitle: 'Warum wir die richtige Wahl sind',
    },
  },
  ar: {
    nav: {
      home: 'الرئيسية',
      services: 'الخدمات',
      about: 'من نحن',
      gallery: 'المعرض',
      contact: 'اتصل بنا',
    },
    labels: {
      servicesKicker: 'خدماتنا',
      servicesTitle: 'حلول مصممة لك',
      viewAllServices: 'عرض جميع الخدمات',
      aboutKicker: 'قصتنا',
      aboutTitle: 'جذورنا المحلية',
      readOurStory: 'اقرأ قصتنا',
      galleryKicker: 'نظرة عن قرب',
      galleryTitle: 'معرض الصور',
      hoursKicker: 'ساعات العمل',
      hoursTitle: 'تفضل بزيارتنا',
      faqKicker: 'الأسئلة الشائعة',
      faqTitle: 'أجوبة واضحة',
      testimonialsKicker: 'آراء العملاء',
      testimonialsTitle: 'ثقة عملائنا',
      contactKicker: 'تواصل معنا',
      contactTitle: 'يسعدنا خدمتك',
      openLabel: 'مفتوح هذا الأسبوع',
      exploreServices: 'استكشف الخدمات',
      visitUs: 'موقعنا',
      callDirectly: 'اتصال مباشر',
      whatsappLabel: 'تواصل عبر واتساب',
      locationLabel: 'العنوان',
      formTitle: 'أرسل استفسارك',
      formSubtitle: 'أخبرنا بما تحتاجه وسنرد عليك بسرعة.',
      sendMessage: 'إرسال الرسالة',
      messageSent: 'رسالتك جاهزة — يمكنك المتابعة عبر واتساب الآن.',
      quickResponse: 'استجابة سريعة',
      highlightsTitle: 'لماذا يختارنا العملاء',
    },
  },
  it: {
    nav: {
      home: 'Home',
      services: 'Servizi',
      about: 'Chi siamo',
      gallery: 'Galleria',
      contact: 'Contatti',
    },
    labels: {
      servicesKicker: 'I Nostri Servizi',
      servicesTitle: 'Soluzioni Su Misura',
      viewAllServices: 'Tutti i servizi',
      aboutKicker: 'La Nostra Storia',
      aboutTitle: 'Qualità Locale',
      readOurStory: 'Scopri di più',
      galleryKicker: 'Vetrina',
      galleryTitle: 'Da Vicino',
      hoursKicker: 'Orari',
      hoursTitle: 'Vieni a Trovarci',
      faqKicker: 'Domande Frequenti',
      faqTitle: 'Risposte Rapide',
      testimonialsKicker: 'Recensioni',
      testimonialsTitle: 'Scelti dai Clienti',
      contactKicker: 'Contattaci',
      contactTitle: 'Parliamo Oggi',
      openLabel: 'Aperto questa settimana',
      exploreServices: 'Esplora Servizi',
      visitUs: 'Dove Siamo',
      callDirectly: 'Chiama Ora',
      whatsappLabel: 'Scrivici su WhatsApp',
      locationLabel: 'Indirizzo',
      formTitle: 'Richiedi Informazioni',
      formSubtitle: 'Raccontaci cosa ti serve e risponderemo subito.',
      sendMessage: 'Invia Richiesta',
      messageSent: 'Richiesta pronta — continua su WhatsApp per risposta immediata.',
      quickResponse: 'Risposta rapida da mobile',
      highlightsTitle: 'Perché Sceglierci',
    },
  },
  nl: {
    nav: {
      home: 'Home',
      services: 'Diensten',
      about: 'Over ons',
      gallery: 'Galerij',
      contact: 'Contact',
    },
    labels: {
      servicesKicker: 'Wat Wij Bieden',
      servicesTitle: 'Diensten Op Maat',
      viewAllServices: 'Bekijk alle diensten',
      aboutKicker: 'Ons Verhaal',
      aboutTitle: 'Lokaal Verankerd',
      readOurStory: 'Lees ons verhaal',
      galleryKicker: 'Impressie',
      galleryTitle: 'Bekijk Het Resultaat',
      hoursKicker: 'Openingstijden',
      hoursTitle: 'Bezoek Ons',
      faqKicker: 'Veelgestelde Vragen',
      faqTitle: 'Duidelijke Antwoorden',
      testimonialsKicker: 'Ervaringen',
      testimonialsTitle: 'Vertrouwd in de Buurt',
      contactKicker: 'Neem Contact Op',
      contactTitle: 'Direct Bereikbaar',
      openLabel: 'Deze week geopend',
      exploreServices: 'Bekijk Diensten',
      visitUs: 'Locatie',
      callDirectly: 'Bel Direct',
      whatsappLabel: 'Bericht via WhatsApp',
      locationLabel: 'Adres',
      formTitle: 'Stuur een Bericht',
      formSubtitle: 'Laat weten wat je zoekt voor een snelle reactie.',
      sendMessage: 'Verstuur Aanvraag',
      messageSent: 'Aanvraag klaar — ga verder via WhatsApp voor direct contact.',
      quickResponse: 'Snelle mobiele reactie',
      highlightsTitle: 'Waarom Klanten Voor Ons Kiezen',
    },
  },
  tr: {
    nav: {
      home: 'Ana Sayfa',
      services: 'Hizmetler',
      about: 'Hakkımızda',
      gallery: 'Galeri',
      contact: 'İletişim',
    },
    labels: {
      servicesKicker: 'Neler Sunuyoruz',
      servicesTitle: 'Size Özel Hizmetler',
      viewAllServices: 'Tüm Hizmetler',
      aboutKicker: 'Hikayemiz',
      aboutTitle: 'Yerel Güven ve Kalite',
      readOurStory: 'Hikayemizi Okuyun',
      galleryKicker: 'Vitrin',
      galleryTitle: 'Yakından Bakın',
      hoursKicker: 'Çalışma Saatleri',
      hoursTitle: 'Bizi Ziyaret Edin',
      faqKicker: 'Sık Sorulanlar',
      faqTitle: 'Merak Edilenler',
      testimonialsKicker: 'Müşteri Yorumları',
      testimonialsTitle: 'Yerel Müşterilerimizin Güveni',
      contactKicker: 'İletişime Geçin',
      contactTitle: 'Hemen Ulaşın',
      openLabel: 'Bu hafta açık',
      exploreServices: 'Hizmetleri İncele',
      visitUs: 'Konum',
      callDirectly: 'Hemen Ara',
      whatsappLabel: 'WhatsApp ile Yazın',
      locationLabel: 'Adres',
      formTitle: 'Teklif / Bilgi İsteyin',
      formSubtitle: 'İhtiyacınızı yazın, hızlıca dönüş yapalım.',
      sendMessage: 'Mesaj Gönder',
      messageSent: 'Mesajınız hazır — hızlı yanıt için WhatsApp üzerinden devam edin.',
      quickResponse: 'Mobilde hızlı yanıt',
      highlightsTitle: 'Neden Bizi Seçmelisiniz',
    },
  },
  sw: {
    nav: {
      home: 'Nyumbani',
      services: 'Huduma',
      about: 'Kuhusu',
      gallery: 'Picha',
      contact: 'Wasiliana',
    },
    labels: {
      servicesKicker: 'Tunachotoa',
      servicesTitle: 'Huduma Zetu Maalum',
      viewAllServices: 'Ona Huduma Zote',
      aboutKicker: 'Historia Yetu',
      aboutTitle: 'Huduma Bora Karibu Nawe',
      readOurStory: 'Soma Zaidi',
      galleryKicker: 'Kazi Zetu',
      galleryTitle: 'Tazama Kwa Karibu',
      hoursKicker: 'Saa za Kazi',
      hoursTitle: 'Tutembelee',
      faqKicker: 'Maswali',
      faqTitle: 'Maswali Yanayoulizwa Mara kwa Mara',
      testimonialsKicker: 'Maoni ya Wateja',
      testimonialsTitle: 'Wateja Wetu Wanatuamini',
      contactKicker: 'Wasiliana Nasi',
      contactTitle: 'Tuwasiliane Leo',
      openLabel: 'Wazi wiki hii',
      exploreServices: 'Tazama Huduma',
      visitUs: 'Mahali Tulipo',
      callDirectly: 'Piga Simu',
      whatsappLabel: 'Tuma Ujumbe WhatsApp',
      locationLabel: 'Anwani',
      formTitle: 'Tuma Ombi',
      formSubtitle: 'Tuambie unachohitaji nasi tutakujibu haraka.',
      sendMessage: 'Tuma Ujumbe',
      messageSent: 'Ujumbe uko tayari — endelea WhatsApp kwa majibu ya haraka.',
      quickResponse: 'Majibu ya haraka',
      highlightsTitle: 'Kwa Nini Utuchague',
    },
  },
};

export function getLocalizedChrome(langCode?: string) {
  const code = (langCode || 'en').toLowerCase().slice(0, 2);
  return LOCALIZED_CHROME[code] || LOCALIZED_CHROME.en;
}

function resolveRichNicheBlueprint(
  name: string,
  category: string,
  city: string,
  address?: string
): Pick<
  GeneratedDemoCopy,
  | 'heroBullets'
  | 'services'
  | 'packages'
  | 'standards'
  | 'teamMembers'
  | 'processSteps'
  | 'testimonials'
  | 'faqs'
  | 'stats'
  | 'researchHighlights'
  | 'cta'
> {
  const c = category.toLowerCase();
  const isFood = /\b(restaurant|bistro|grill|dining|kitchen|pizza|sushi|steak|taco|eatery)\b/.test(c);
  const isCafe = /\b(cafe|coffee|bakery|pastry|roaster|tea|dessert|bread)\b/.test(c);
  const isClinic = /\b(dent|clinic|doctor|medical|physio|health|vet|wellness|therapy)\b/.test(c);
  const isBeauty = /\b(salon|spa|barber|hair|beauty|nail|lash|massage|skin)\b/.test(c);
  const isFitness = /\b(gym|fitness|yoga|pilates|crossfit|coach|training)\b/.test(c);
  const isTrades = /\b(plumb|electric|roof|construct|contractor|hvac|auto|repair|clean|garage|landscap)\b/.test(c);
  const isLaw = /\b(law|legal|attorney|account|tax|consult|real estate|property|agency|design|photo)\b/.test(c);

  if (isFood) {
    return {
      heroBullets: [
        'Freshly prepared seasonal plates & signature house specials daily',
        'Instant table booking, group dining & direct WhatsApp takeaway inquiries',
        `Warm neighborhood hospitality in the heart of ${city}`,
      ],
      services: [
        { iconName: 'utensils', title: 'Chef Signature Mains', description: 'Slow-cooked house classics and wood-fired specialties made fresh to order.', detail: 'Prepared from scratch every day with locally sourced produce, balanced spices, and generous portions.', priceHint: 'From $18' },
        { iconName: 'sparkles', title: 'Artisan Starters & Small Plates', description: 'Crisp flatbreads, seasonal salads, and shareable table starters.', detail: 'Crafted for effortless table sharing before main courses or alongside evening drinks.', priceHint: 'From $9' },
        { iconName: 'coffee', title: 'Specialty Drinks & Mocktails', description: 'Fresh-pressed seasonal pairings, craft espresso, and zero-proof infusions.', detail: 'Balanced citrus, herbal infusions, and barista coffee brewed to complement every course.', priceHint: 'From $6' },
        { iconName: 'heart', title: 'Private Dining & Celebrations', description: 'Curated multi-course set menus for birthdays, dinners, and team nights.', detail: 'Dedicated table setup and customizable dietary options for groups from 6 to 30 guests.', priceHint: 'Group Menus' },
        { iconName: 'clock', title: 'Express Weekday Lunch', description: 'Chef-selected plated lunches served in under 25 minutes.', detail: 'Balanced midday favorites ideal for local teams, meetings, and quick neighborhood stops.', priceHint: '$15 Lunch' },
        { iconName: 'shield', title: 'Direct Takeaway & Catering', description: 'Hot family platters and office trays ready on schedule with zero app markups.', detail: 'Order direct via phone or WhatsApp for punctual pickup and clear allergy labeling.', priceHint: '0% App Fee' },
      ],
      packages: [
        { name: 'Midday Express Plate', price: '$16', summary: 'Main course + house drink crafted for busy weekdays.', features: ['Choice of 5 kitchen signatures', 'Complimentary house sparkling water', 'Ready in 20 minutes'], badge: 'Weekday Value' },
        { name: 'Chef’s Tasting For Two', price: '$58', summary: 'Shared starter, two mains, warm artisan bread, and dessert.', features: ['Includes complimentary starter', 'Two signature main courses', 'Handcrafted shared dessert'], badge: 'Most Popular', featured: true },
        { name: 'Celebration Feast (6 Guests)', price: '$175', summary: 'Full table spread tailored for family gatherings & milestone dinners.', features: ['3 shared appetizers & dips', 'Mixed grill & vegetarian platters', 'Reserved priority seating'], badge: 'Group Favorite' },
      ],
      standards: [
        { title: 'Daily Market Sourcing', detail: `Ingredients delivered fresh every morning from trusted regional producers around ${city}.` },
        { title: 'Zero Shortcuts Kitchen', detail: 'Stocks, sauces, marinades, and breads prepared in-house before every service.' },
        { title: 'Allergy-Clear Service', detail: 'Dedicated prep workflows for vegetarian, gluten-sensitive, and dairy-free guests.' },
        { title: '5-Minute Table Response', detail: 'Direct phone and WhatsApp reservation confirmation with no third-party friction.' },
      ],
      teamMembers: [
        { name: 'Chef Marco Vance', role: 'Executive Head Chef', bio: '14 years leading seasonal neighborhood kitchens focused on open-flame craft and honest flavors.' },
        { name: 'Elena Morales', role: 'Hospitality & Dining Lead', bio: 'Ensures smooth seating, attentive pacing, and memorable private dining experiences.' },
        { name: 'Devon Brooks', role: 'Pastry & Beverage Curator', bio: 'Designs our rotating dessert plates, specialty espresso program, and botanical drinks.' },
      ],
      processSteps: [
        { step: '01', title: 'Browse Menu & Specials', description: 'Explore signature plates, seasonal drinks, and transparent table pricing anytime.' },
        { step: '02', title: 'Reserve in One Tap', description: 'Lock in your preferred date, party size, or dietary notes via phone or WhatsApp.' },
        { step: '03', title: 'Dine or Pick Up Fresh', description: 'Arrive to a welcoming table or collect hot, sealed takeaway orders right on time.' },
      ],
      testimonials: [
        { quote: `${name} is hands down our favorite dinner spot in ${city}. Everything comes out piping hot and full of flavor.`, author: 'Hannah Kowalski', role: `${city} Local` },
        { quote: `Booked a table of eight through WhatsApp in two minutes. Service was effortless and the tasting menu was unforgettable.`, author: 'Tariq Mensah', role: 'Neighborhood Regular' },
        { quote: `Clean dining room, honest prices, and generous portions without the tourist-trap markup.`, author: 'Rachel Nguyen', role: 'Food Enthusiast' },
      ],
      faqs: [
        { question: `Do I need a reservation at ${name}?`, answer: 'Walk-ins are always welcome, and we recommend reserving on Friday–Sunday evenings via WhatsApp or phone for immediate seating.' },
        { question: 'Do you accommodate vegetarian or gluten-sensitive guests?', answer: 'Yes — several signature plates are naturally vegetarian or can be prepared gluten-friendly on request.' },
        { question: 'Can I order takeaway directly without delivery-app fees?', answer: 'Yes. Call or message us on WhatsApp directly for zero-commission pickup pricing.' },
        { question: 'Do you host private group dinners or catering trays?', answer: 'Yes — we offer custom multi-course menus for groups of 6 to 30+ with 24 hours notice.' },
        { question: `Where is ${name} located in ${city}?`, answer: address ? `Find us at ${address}, ${city} with convenient nearby street parking.` : `Conveniently located in ${city} with easy access and nearby parking.` },
      ],
      stats: [
        { value: '4.9/5', label: 'Diner Rating' },
        { value: '100%', label: 'Fresh Daily Prep' },
        { value: '< 10m', label: 'Booking Reply' },
      ],
      researchHighlights: [
        `Scratch-made plates and warm hospitality in ${city}`,
        'Instant table reservations & direct takeaway ordering',
        'Transparent pricing with group & dietary flexibility',
      ],
      cta: { text: 'Reserve a Table', subtext: 'Quick phone or WhatsApp confirmation for dine-in and takeaway.' },
    };
  }

  if (isCafe) {
    return {
      heroBullets: [
        'Small-batch roasted espresso & warm laminated pastries baked at dawn',
        'Cozy neighborhood seating with fast Wi-Fi & grab-and-go counter',
        'Custom cake pre-orders & office pastry boxes for local meetings',
      ],
      services: [
        { iconName: 'coffee', title: 'Specialty Espresso Bar', description: 'Single-origin lattes, velvety flat whites, and cold brew steeped 18 hours.', detail: 'Dialed in each morning by trained baristas using freshly roasted ethically sourced beans.', priceHint: 'From $4.50' },
        { iconName: 'sparkles', title: 'Morning Croissants & Viennoiserie', description: 'Flaky all-butter croissants, pain au chocolat, and cardamom knots.', detail: 'Baked in small waves throughout the morning so trays stay warm and crisp.', priceHint: 'From $4' },
        { iconName: 'utensils', title: 'All-Day Brunch & Tartines', description: 'Sourdough toasts, warm focaccia melts, and seasonal grain bowls.', detail: 'Made fresh to order using hearth-baked artisan loaves and local farm eggs.', priceHint: 'From $11' },
        { iconName: 'heart', title: 'Custom Celebration Cakes', description: 'Hand-decorated layered cakes crafted for birthdays and events.', detail: 'Order 48 hours ahead with your choice of sponge, seasonal fruit, or buttercream.', priceHint: 'From $48' },
        { iconName: 'check', title: 'Office Morning Boxes', description: '12 or 24 warm pastries paired with insulated coffee travelers.', detail: `Reliable morning delivery or pickup across ${city} for studio and office teams.`, priceHint: 'Team Packs' },
        { iconName: 'star', title: 'Whole Bean Retail Bags', description: 'Take our house espresso or filter blends home — whole bean or custom ground.', detail: 'Tasting notes and brew guides included on every bag.', priceHint: 'From $16' },
      ],
      packages: [
        { name: 'Morning Ritual Combo', price: '$8.50', summary: 'Any specialty coffee paired with a warm morning pastry.', features: ['Double-shot espresso drink', 'Classic butter croissant or muffin', 'Oat/almond milk included'] },
        { name: 'Office Pastry Box (12)', price: '$42', summary: 'Assorted warm pastries boxed cleanly for meetings.', features: ['12 artisan croissants & Danishes', 'Complimentary napkins & menu card', 'Pre-order via WhatsApp'], badge: 'Team Favorite', featured: true },
        { name: 'Weekend Brunch Spread', price: '$29', summary: 'Two sourdough tartines, two drinks, and sweet shared bake.', features: ['Served Saturday & Sunday', 'Vegetarian options available', 'Freshly baked dessert slice'] },
      ],
      standards: [
        { title: '5 AM Fresh Bake', detail: 'Every loaf, croissant, and tart is proofed and baked in small morning batches.' },
        { title: 'Precision Roasts', detail: 'Specialty-grade beans brewed with filtered water and calibrated espresso ratios.' },
        { title: 'Plant-Forward Options', detail: 'Oat, almond, and seasonal vegan bakes available daily without extra surcharge surprises.' },
        { title: 'Direct Pre-Orders', detail: 'Reserve whole cakes or morning pastry boxes straight via WhatsApp.' },
      ],
      teamMembers: [
        { name: 'Clara Bennett', role: 'Head Baker', bio: 'Trained in sourdough fermentation and laminated Viennoiserie craft.' },
        { name: 'Lucas Fernandez', role: 'Lead Roaster & Barista', bio: 'Curates seasonal coffee origins and smooth daily milk textures.' },
      ],
      processSteps: [
        { step: '01', title: 'Pick Your Favorites', description: 'Browse espresso drinks, fresh pastries, or group box sizes.' },
        { step: '02', title: 'Drop In or Pre-Order', description: 'Message ahead on WhatsApp for skip-the-line counter pickup.' },
        { step: '03', title: 'Fresh Out of the Oven', description: 'Enjoy warm bakes at our tables or packed neatly to go.' },
      ],
      testimonials: [
        { quote: `The croissants at ${name} flake apart cleanly and the flat white is the best in ${city}.`, author: 'Sofia Patel', role: 'Morning Regular' },
        { quote: `Ordered three office boxes for a Friday client workshop—everything arrived warm and vanished in ten minutes.`, author: 'Daniel Kim', role: `${city} Studio Lead` },
      ],
      faqs: [
        { question: 'How far in advance should I order a custom cake or pastry box?', answer: 'Large boxes can be requested 24 hours ahead; custom tiered cakes are best booked 48–72 hours ahead.' },
        { question: 'Do you serve non-dairy milks and vegan treats?', answer: 'Yes, we stock oat and almond milk daily alongside seasonal plant-based bakes.' },
        { question: 'Is seating available for remote work or meetings?', answer: 'Yes, we have sunny indoor tables, power outlets, and complimentary guest Wi-Fi.' },
        { question: 'Can I pre-order for fast morning pickup?', answer: 'Yes — send us a quick WhatsApp message with your pickup time.' },
      ],
      stats: [
        { value: '5:00 AM', label: 'Daily Fresh Bake' },
        { value: '4.9/5', label: 'Local Reviews' },
        { value: '100%', label: 'Butter & Craft' },
      ],
      researchHighlights: [
        'Small-batch specialty coffee and warm pastries baked daily',
        'Fast morning counter pickup & office catering boxes',
        `Welcoming ${city} neighborhood cafe atmosphere`,
      ],
      cta: { text: 'Order Ahead', subtext: 'Reserve pastries, custom cakes, or morning coffee boxes fast.' },
    };
  }

  if (isClinic) {
    return {
      heroBullets: [
        'Gentle, unhurried appointments with clear step-by-step care plans',
        'Transparent upfront fee estimates with same-week urgent slots',
        `Modern clinical standards trusted by families across ${city}`,
      ],
      services: [
        { iconName: 'tooth', title: 'Comprehensive Assessment', description: 'Thorough diagnostic exam, digital review, and personalized care roadmap.', detail: 'We take the time to explain findings clearly in plain English with zero pressure.', priceHint: 'New Patients' },
        { iconName: 'shield', title: 'Preventive Maintenance & Hygiene', description: 'Deep gentle cleaning, protective care, and long-term wellness checks.', detail: 'Modern low-discomfort techniques designed to prevent costly issues before they start.', priceHint: 'From $95' },
        { iconName: 'sparkles', title: 'Restorative & Aesthetic Care', description: 'Precision treatments designed for natural function, comfort, and confidence.', detail: 'Custom-matched materials and conservative techniques tailored to your goals.', priceHint: 'Custom Plan' },
        { iconName: 'clock', title: 'Same-Day Urgent Relief', description: 'Priority daily slots held for sudden discomfort or urgent consultations.', detail: 'Call or message early for same-day triage and fast, calm symptom relief.', priceHint: 'Priority Slot' },
        { iconName: 'heart', title: 'Family & Pediatric Visits', description: 'Warm, patient appointments tailored for children, adults, and seniors.', detail: 'Quiet welcoming rooms and unhurried pace built around nervous patients.', priceHint: 'All Ages' },
        { iconName: 'check', title: 'Second Opinions & Follow-Ups', description: 'Clear written treatment summaries, cost breakdowns, and direct check-ins.', detail: 'Transparent options showing conservative vs comprehensive paths.', priceHint: 'Written Quote' },
      ],
      packages: [
        { name: 'New Patient Welcome Exam', price: '$115', summary: 'Full initial checkup, digital diagnostics, and personal care roadmap.', features: ['45-minute dedicated consultation', 'Clear written findings & pricing', 'Zero rushed appointments'] },
        { name: 'Complete Care + Preventive Clean', price: '$185', summary: 'Full clinical exam paired with gentle deep preventive treatment.', features: ['Comprehensive wellness exam', 'Full gentle hygiene session', 'Take-home preventive guidance'], badge: 'Recommended', featured: true },
        { name: 'Priority Family Care Plan', price: '$320/yr', summary: 'Two routine visits per year plus priority scheduling discounts.', features: ['2 annual checkups & cleanings', '15% savings on additional care', 'Priority urgent-slot access'] },
      ],
      standards: [
        { title: 'Hospital-Grade Sterilization', detail: 'Strict clinical hygiene protocols exceeding regional healthcare benchmarks.' },
        { title: 'Zero-Surprise Pricing', detail: 'Clear written cost estimates presented before any treatment begins.' },
        { title: 'Anxiety-Free Pace', detail: 'Quiet treatment rooms, plain-language explanations, and gentle clinical care.' },
        { title: 'Direct Coordinator Access', detail: 'Message our reception team directly by WhatsApp or phone to reschedule effortlessly.' },
      ],
      teamMembers: [
        { name: 'Dr. Amara Osei', role: 'Lead Clinical Practitioner', bio: 'Over 12 years focused on gentle preventive and restorative family care.' },
        { name: 'Dr. Samuel Reid', role: 'Senior Specialist', bio: 'Known for calm consultations, digital diagnostics, and long-term outcomes.' },
        { name: 'Maya Lin', role: 'Patient Care Coordinator', bio: 'Handles scheduling, transparent estimates, and follow-up check-ins.' },
      ],
      processSteps: [
        { step: '01', title: 'Book Your Slot', description: 'Choose a convenient weekday or Saturday appointment by phone or WhatsApp.' },
        { step: '02', title: 'Clear Evaluation', description: 'Meet your specialist, discuss concerns unhurriedly, and see transparent options.' },
        { step: '03', title: 'Gentle Care & Support', description: 'Comfortable treatment paired with direct post-visit guidance.' },
      ],
      testimonials: [
        { quote: `First clinic in ${city} where nothing felt rushed. Every fee was explained clearly beforehand.`, author: 'Grace Mensah', role: 'Local Patient' },
        { quote: `I used to dread appointments—the team here was so calm and gentle that the whole visit felt effortless.`, author: 'David Harrison', role: `${city} Resident` },
      ],
      faqs: [
        { question: 'Do you accept new and walk-in urgent patients?', answer: 'Yes! New patients are welcome year-round, and we hold urgent relief slots every weekday.' },
        { question: 'Will I see the exact price before any procedure?', answer: 'Always. You receive a clear written breakdown before deciding how to proceed.' },
        { question: 'How quickly can I schedule an appointment?', answer: 'Most routine visits are available within 2–4 days, and urgent concerns often same-day.' },
        { question: 'Do you help anxious patients?', answer: 'Yes — we offer extra consultation time, calm step-by-step communication, and gentle pacing.' },
      ],
      stats: [
        { value: '4.9/5', label: 'Patient Trust' },
        { value: 'Same-Day', label: 'Urgent Slots' },
        { value: '12+ yrs', label: 'Clinical Care' },
      ],
      researchHighlights: [
        `Gentle, patient-first clinical standards in ${city}`,
        'Upfront written fee transparency with zero pressure',
        'Direct WhatsApp & phone booking for fast scheduling',
      ],
      cta: { text: 'Book Appointment', subtext: 'Pick a time slot directly via phone or WhatsApp reception.' },
    };
  }

  if (isBeauty || isFitness) {
    return {
      heroBullets: [
        'Experienced stylists & specialists focused on personalized precision',
        'Clean, relaxing studio environment with zero long waiting times',
        'Easy WhatsApp & online slot booking 6 days a week',
      ],
      services: [
        { iconName: isBeauty ? 'scissors' : 'dumbbell', title: isBeauty ? 'Signature Cut & Styling' : '1-on-1 Personal Coaching', description: isBeauty ? 'Precision cuts, natural movement, and styling tailored to your look.' : 'Custom training blocks engineered around your goals and schedule.', detail: 'Includes personal consultation, clean finish, and maintenance tips tailored to your routine.', priceHint: 'From $45' },
        { iconName: 'sparkles', title: isBeauty ? 'Color, Balayage & Treatments' : 'Small-Group Conditioning', description: isBeauty ? 'Dimensional gloss, nourishing repair masks, and vibrant finishes.' : 'High-energy coach-led sessions capped for personal form feedback.', detail: 'Premium gentle formulas / structured programming designed for lasting results.', priceHint: 'From $65' },
        { iconName: 'heart', title: isBeauty ? 'Relaxing Facial & Skin Glow' : 'Mobility & Recovery Sessions', description: isBeauty ? 'Deep hydration, calming massage, and barrier-safe glow care.' : 'Guided stretching, posture alignment, and injury-prevention work.', detail: 'Restores balance, eases tension, and leaves you visibly refreshed.', priceHint: 'From $55' },
        { iconName: 'clock', title: 'Express Refresh Session', description: 'Quick 30-minute touch-up built cleanly into busy workweeks.', detail: 'On-time chair/studio turnaround so you stay sharp without losing half your day.', priceHint: '30 Min' },
        { iconName: 'star', title: 'Special Occasion Packages', description: 'Curated prep bundles for weddings, shoots, or key milestones.', detail: 'Coordinated scheduling for individuals or groups with trial consultations.', priceHint: 'Custom Bundle' },
        { iconName: 'check', title: 'Monthly Care Membership', description: 'Consistent visits scheduled effortlessly at member savings.', detail: 'Lock in preferred weekly or monthly slots before peak hours fill up.', priceHint: 'Save 15%' },
      ],
      packages: [
        { name: 'Single Session Pass', price: '$49', summary: 'One complete 50-minute tailored session with full consultation.', features: ['Personal 1-on-1 consultation', 'Premium products & equipment', 'Flexible weekday slots'] },
        { name: 'Monthly Glow / Transformation', price: '$149/mo', summary: 'Priority regular sessions plus bespoke at-home guidance.', features: ['Up to 3 tailored sessions/mo', 'Priority weekend time slots', 'Complimentary express touch-up'], badge: 'Best Value', featured: true },
        { name: 'VIP Event / Milestone Prep', price: '$240', summary: 'Comprehensive multi-step preparation for special dates.', features: ['Pre-event consultation', 'Full signature treatment suite', 'Flexible timing support'] },
      ],
      standards: [
        { title: 'Sanitized Studio Tools', detail: 'Every chair, surface, and tool is disinfected between every client.' },
        { title: 'Respect For Your Time', detail: 'Zero double-booking — your appointment begins cleanly on schedule.' },
        { title: 'Honest Consultations', detail: 'Clear expectations on upkeep, realistic timing, and exact session cost upfront.' },
        { title: 'Tailored Aftercare', detail: 'Simple maintenance tips so results look and feel strong long after you leave.' },
      ],
      teamMembers: [
        { name: 'Camille Laurent', role: 'Founder & Lead Specialist', bio: '9+ years crafting natural, confidence-building results with calm precision.' },
        { name: 'Marcus Cole', role: 'Senior Coach / Stylist', bio: 'Known for listening closely and tailoring every detail to client lifestyle.' },
      ],
      processSteps: [
        { step: '01', title: 'Choose Your Treatment', description: 'Select the service or package fitting your schedule and goals.' },
        { step: '02', title: 'Quick Consultation', description: 'Your specialist confirms look, intensity, and exact timing first.' },
        { step: '03', title: 'Step Out Confident', description: 'Leave refreshed with easy-to-maintain aftercare guidance.' },
      ],
      testimonials: [
        { quote: `${name} always nails what I ask for without needing twenty explanations. Clean space and zero wait.`, author: 'Brianna Torres', role: `${city} Regular` },
        { quote: `Booked via WhatsApp on Tuesday and walked out Friday feeling like a million bucks.`, author: 'Kieran Walsh', role: 'Local Client' },
      ],
      faqs: [
        { question: 'How do I book an appointment quickly?', answer: 'Tap any Book or WhatsApp button to send your preferred day and time — we confirm within minutes.' },
        { question: 'Do I need to know exactly which option to choose?', answer: 'Not at all. Pick your closest match or send a message and we will guide you during a quick chat.' },
        { question: 'What happens if I need to reschedule?', answer: 'Just give us 12–24 hours notice by message so we can smoothly shift your slot.' },
        { question: 'Are walk-ins accepted?', answer: 'Walk-ins are welcome whenever slots are open, though booking ahead secures peak evenings & Saturdays.' },
      ],
      stats: [
        { value: '4.9/5', label: 'Client Rating' },
        { value: '0 min', label: 'Wait Guarantee' },
        { value: '6 Days', label: 'Weekly Hours' },
      ],
      researchHighlights: [
        `Tailored sessions and strict cleanliness in ${city}`,
        'On-time appointments with honest upfront pricing',
        'Direct WhatsApp scheduling & rescheduling',
      ],
      cta: { text: 'Reserve Your Spot', subtext: 'Quick WhatsApp or phone confirmation for your preferred slot.' },
    };
  }

  if (isTrades) {
    return {
      heroBullets: [
        'Licensed, insured local technicians arriving on schedule',
        'Clear flat-rate quotes before any work starts — zero hidden fees',
        `Fast same-day & emergency dispatch across ${city}`,
      ],
      services: [
        { iconName: 'wrench', title: 'Diagnostics & Urgent Repairs', description: 'Rapid fault finding and durable repairs completed right on the first visit.', detail: 'Service vehicles carry quality replacement parts so most fixes finish same day.', priceHint: 'Same-Day' },
        { iconName: 'hammer', title: 'Full Installations & Upgrades', description: 'Code-compliant installations backed by clean workmanship warranties.', detail: 'Tidy work zones, shoe covers, and complete cleanup after every project.', priceHint: 'Free Quote' },
        { iconName: 'shield', title: 'Annual Safety & Maintenance', description: 'Preventive inspections to catch wear before costly breakdowns happen.', detail: 'Includes written inspection checklist and clear health report.', priceHint: 'From $89' },
        { iconName: 'clock', title: '24/7 Emergency Call-Out', description: 'Fast rapid-response dispatch when urgent leaks, outages, or failures hit.', detail: 'Speak directly with a local coordinator — never a distant call center.', priceHint: 'Rapid Dispatch' },
        { iconName: 'check', title: 'Commercial & Landlord Care', description: 'Priority servicing for shops, offices, and multi-unit property managers.', detail: 'Consolidated invoicing and clear before/after photo documentation.', priceHint: 'Priority Plan' },
        { iconName: 'star', title: 'Workmanship Guarantee', description: 'Every repair and installation backed by clear parts & labor coverage.', detail: 'If anything needs an adjustment, we return promptly to make it right.', priceHint: 'Guaranteed' },
      ],
      packages: [
        { name: 'Diagnostic & Minor Fix', price: '$95', summary: 'Full site inspection, root-cause diagnosis, and upfront repair quote.', features: ['On-time arrival window', 'Credited toward approved repair', 'Clear written estimate'] },
        { name: 'Complete Tune-Up & Safety Check', price: '$165', summary: 'Preventive multi-point inspection, cleaning, and efficiency tuning.', features: ['Full 18-point checklist', 'Parts & wear report', '12-month priority status'], badge: 'Most Requested', featured: true },
        { name: 'Full System Upgrade', price: 'Custom Quote', summary: 'Turnkey replacement or renovation handled end-to-end cleanly.', features: ['Multi-tier equipment options', 'Old unit removal & cleanup', 'Full labor warranty'] },
      ],
      standards: [
        { title: 'Upfront Flat Quotes', detail: 'We explain the exact fix and price before picking up a wrench.' },
        { title: 'Spotless Clean-Up', detail: 'Drop cloths, protective covers, and spotless sweep-up after every job.' },
        { title: 'Certified Technicians', detail: 'Experienced, background-checked pros who stand behind their craft.' },
        { title: '15-Minute Dispatch Reply', detail: 'Send a photo on WhatsApp for quick advice and exact arrival windows.' },
      ],
      teamMembers: [
        { name: 'David Kowalczyk', role: 'Master Technician & Founder', bio: '16+ years hands-on local field experience solving complex residential and commercial jobs.' },
        { name: 'Andre Williams', role: 'Lead Field Specialist', bio: 'Specializes in clean installations, modern upgrades, and fast first-visit fixes.' },
      ],
      processSteps: [
        { step: '01', title: 'Call or Snap a Photo', description: 'Describe the issue or text a quick photo on WhatsApp for fast guidance.' },
        { step: '02', title: 'Upfront Written Price', description: 'We arrive in your window, inspect cleanly, and confirm exact cost first.' },
        { step: '03', title: 'Fixed Right & Guaranteed', description: 'Clean workmanship, tested thoroughly, and covered by our guarantee.' },
      ],
      testimonials: [
        { quote: `${name} arrived within 90 minutes, showed us the exact issue, and charged the exact quote to the dollar.`, author: 'Gregory Martin', role: `${city} Homeowner` },
        { quote: `Super respectful of our floors and spotless work. Now our go-to team for every property.`, author: 'Nadia Okafor', role: 'Property Manager' },
      ],
      faqs: [
        { question: 'Do you charge a surprise fee after quoting?', answer: 'Never. We inspect first and confirm a clear written price before starting work.' },
        { question: 'How fast can a technician arrive?', answer: `We handle urgent jobs across ${city} same day whenever possible and provide live ETA texts.` },
        { question: 'Can I send photos of my issue on WhatsApp first?', answer: 'Yes! Sending a photo or short video helps us bring the right parts on the very first visit.' },
        { question: 'Is your work covered by warranty?', answer: 'Yes — all labor and supplied components carry a clear written workmanship guarantee.' },
      ],
      stats: [
        { value: '< 60m', label: 'Quote Reply' },
        { value: '100%', label: 'Upfront Pricing' },
        { value: '16+ yrs', label: 'Field Craft' },
      ],
      researchHighlights: [
        `Fast on-time technicians serving ${city}`,
        'Written upfront quotes with zero surprise billing',
        'Send issue photos via WhatsApp for rapid diagnosis',
      ],
      cta: { text: 'Request Free Quote', subtext: 'Call directly or send a WhatsApp photo for fast arrival times.' },
    };
  }

  if (isLaw) {
    return {
      heroBullets: [
        'Plain-English counsel without confusing jargon or hidden hourly surprises',
        'Dedicated senior advisor oversight on every file and consultation',
        `Flexible remote & in-person meetings across ${city}`,
      ],
      services: [
        { iconName: 'scale', title: 'Initial Strategy Consultation', description: 'Focused case or business review with clear actionable next steps.', detail: 'Leave your first meeting with a realistic timeline, document checklist, and cost range.', priceHint: 'Fixed Fee' },
        { iconName: 'shield', title: 'Contract & Compliance Review', description: 'Plain-language drafting and risk checks protecting your interests.', detail: 'Fast turnaround on agreements, leases, vendor terms, and regulatory filings.', priceHint: 'From $250' },
        { iconName: 'check', title: 'Ongoing Business Advisory', description: 'Proactive quarterly planning, filings, and dedicated partner guidance.', detail: 'Keep structure, compliance, and strategy aligned year-round without surprise bills.', priceHint: 'Monthly Plan' },
        { iconName: 'key', title: 'Transaction & Property Support', description: 'Smooth closings, due diligence, and clear closing-day coordination.', detail: 'Coordinate cleanly with all parties to prevent costly last-minute delays.', priceHint: 'Flat Scope' },
        { iconName: 'star', title: 'Private Client & Family Planning', description: 'Discreet, compassionate guidance tailored to long-term family goals.', detail: 'Structured plans reviewed carefully so your loved ones stay protected.', priceHint: 'Confidential' },
        { iconName: 'clock', title: 'Express Document Turnaround', description: '48-hour priority review for time-sensitive offers or deadlines.', detail: 'Direct line to your lead specialist when urgent signatures cannot wait.', priceHint: '48h Rush' },
      ],
      packages: [
        { name: 'Clarity Session', price: '$150', summary: '45-minute focused advisory session + written action summary.', features: ['Direct senior specialist', 'Document pre-review included', 'Clear next-step roadmap'] },
        { name: 'Complete Filing / Agreement', price: '$490', summary: 'End-to-end drafting, review, revisions, and compliant execution.', features: ['Tailored document preparation', 'Two revision rounds included', 'Direct Q&A support'], badge: 'Most Selected', featured: true },
        { name: 'Partner Retainer', price: '$850/mo', summary: 'Priority on-demand counsel for growing local businesses.', features: ['Unlimited quick calls & reviews', 'Quarterly planning check-in', '48-hour document priority'] },
      ],
      standards: [
        { title: 'Strict Confidentiality', detail: 'Every document, conversation, and inquiry handled with rigorous discretion.' },
        { title: 'Transparent Scope & Fees', detail: 'Fixed-fee milestones wherever possible so costs never spiral unexpectedly.' },
        { title: '48h Communication Rule', detail: 'Prompt, plain-English updates at every stage of your matter.' },
        { title: 'Local Regulatory Depth', detail: `Grounded in practical experience serving clients and firms across ${city}.` },
      ],
      teamMembers: [
        { name: 'Claire Thornton', role: 'Managing Principal', bio: '15 years advising local families and founders with calm, practical precision.' },
        { name: 'Jonathan Reyes', role: 'Senior Associate', bio: 'Focuses on commercial contracts, compliance, and smooth transactions.' },
      ],
      processSteps: [
        { step: '01', title: 'Share Your Goal', description: 'Submit a brief confidential summary or book a 15-minute intro call.' },
        { step: '02', title: 'Fixed-Scope Proposal', description: 'Receive clear milestones, document needs, and exact fee transparency.' },
        { step: '03', title: 'Executed Cleanly', description: 'We handle filings, reviews, and negotiation with consistent updates.' },
      ],
      testimonials: [
        { quote: `${name} turned an intimidating contract into clear decisions in one 45-minute call.`, author: 'Martin Vance', role: 'Business Owner' },
        { quote: `Responsive, discreet, and fair fixed pricing. Exactly what local advisory should be.`, author: 'Rachel Osei', role: `${city} Client` },
      ],
      faqs: [
        { question: 'Is my initial inquiry kept confidential?', answer: 'Yes — all shared details stay strictly confidential from your first message.' },
        { question: 'Do you offer fixed-fee pricing?', answer: 'Yes. Most consultations, filings, and document reviews are quoted on clear flat scopes.' },
        { question: 'Can we meet by video or phone if I cannot visit in person?', answer: 'Yes, we support both in-person office visits and secure video/phone sessions.' },
        { question: 'How fast can I speak with an advisor?', answer: 'Most consultations are scheduled within 24–48 business hours.' },
      ],
      stats: [
        { value: '15+ yrs', label: 'Practice Depth' },
        { value: '100%', label: 'Clear Scope' },
        { value: '< 24h', label: 'Response Time' },
      ],
      researchHighlights: [
        `Clear, plain-English professional guidance in ${city}`,
        'Predictable flat-scope options before work begins',
        'Confidential in-person & remote consultations',
      ],
      cta: { text: 'Book Consultation', subtext: 'Schedule a confidential review online, by phone, or WhatsApp.' },
    };
  }

  // Rich default local business blueprint
  return {
    heroBullets: [
      `Dedicated local specialists trusted across ${city}`,
      'Clear upfront pricing, responsive WhatsApp support & flexible booking',
      'Clean, reliable quality backed by our customer satisfaction focus',
    ],
    services: [
      { iconName: 'star', title: 'Core Signature Offering', description: `Full-service ${category} tailored carefully around your exact goals.`, detail: 'Crafted step by step by experienced specialists for consistent, dependable outcomes.', priceHint: 'Popular' },
      { iconName: 'clock', title: 'Priority Same-Week Scheduling', description: 'Fast mobile booking with prompt arrival or turnaround windows.', detail: 'Message us directly by phone or WhatsApp to confirm a time that fits your week.', priceHint: 'Fast Slot' },
      { iconName: 'shield', title: 'Transparent Value Packages', description: 'Upfront written recommendations with zero hidden surprise fees.', detail: 'We review every option clearly so you only pay for what genuinely helps you.', priceHint: 'Fixed Scope' },
      { iconName: 'sparkles', title: 'Custom Local Bundles', description: `Flexible ${category} plans adapted for families, teams, and repeat clients.`, detail: 'Mix and match options to build the right level of support at better overall value.', priceHint: 'Save 15%' },
      { iconName: 'check', title: '1-on-1 Assessment & Advice', description: 'Honest guidance before any commitment so every choice feels clear.', detail: 'Ask questions directly and get practical answers tailored to your situation.', priceHint: 'Included' },
      { iconName: 'heart', title: 'Ongoing Local Support', description: 'Direct follow-up care whenever adjustments or questions arise.', detail: `Real neighborhood accountability right here in ${city}.`, priceHint: 'Dedicated' },
    ],
    packages: [
      { name: 'Starter Visit', price: 'From $75', summary: 'Essential core service + clear specialist recommendations.', features: ['Focused 1-on-1 assessment', 'Upfront written scope', 'Direct mobile updates'] },
      { name: 'Complete Care Package', price: 'From $160', summary: 'Our most requested full experience with priority scheduling.', features: ['Comprehensive execution', 'Follow-up check included', 'Priority weekend/evening slots'], badge: 'Most Popular', featured: true },
      { name: 'Custom / Group Plan', price: 'Custom Quote', summary: 'Built cleanly for ongoing client retainers or larger projects.', features: ['Dedicated point of contact', 'Volume & repeat savings', 'Flexible billing schedule'] },
    ],
    standards: [
      { title: 'Upfront Clarity', detail: 'No vague estimates — clear expectations and scope confirmed before starting.' },
      { title: 'Punctual Service', detail: 'We respect your time with dependable arrival windows and prompt delivery.' },
      { title: 'Consistent Craft', detail: 'Attention to the small details that separate good work from memorable quality.' },
      { title: 'Direct Local Line', detail: 'Reach real people directly by call or WhatsApp — never automated loops.' },
    ],
    teamMembers: [
      { name: 'Jordan Hayes', role: 'Founder & Lead Specialist', bio: `Over a decade building trusted local ${category} quality across ${city}.` },
      { name: 'Amara Okafor', role: 'Client Experience Manager', bio: 'Coordinates scheduling, tailored recommendations, and prompt follow-ups.' },
      { name: 'Lucas Bennett', role: 'Senior Operations Lead', bio: 'Ensures every project meets clean standards from first inquiry to completion.' },
    ],
    processSteps: [
      { step: '01', title: 'Quick Inquiry', description: `Tell us what you need by phone or WhatsApp and receive clear guidance from our ${city} team.` },
      { step: '02', title: 'Tailored Plan', description: `We match the right ${category} option, schedule, and upfront pricing with zero guesswork.` },
      { step: '03', title: 'Delivered With Care', description: 'Dependable execution and direct follow-up support so everything runs smoothly.' },
    ],
    testimonials: [
      { quote: `${name} made everything straightforward from the first message to completion. Truly dependable local quality.`, author: 'Jordan Hayes', role: `${city} Resident` },
      { quote: `Warm service, clear communication, and consistent results every single time we work together in ${city}.`, author: 'Amara Okafor', role: 'Returning Client' },
      { quote: `Fast response on WhatsApp, fair pricing, and zero hassle from start to finish.`, author: 'Elena Brooks', role: 'Local Customer' },
    ],
    faqs: [
      { question: `How do I book or contact ${name}?`, answer: 'Use any Call Now or WhatsApp button on this page, or submit the contact inquiry form for a quick response.' },
      { question: `Where in ${city} are you located?`, answer: address ? `We welcome visitors at ${address}, ${city}.` : `We serve clients across ${city} and surrounding districts.` },
      { question: 'Do you offer upfront pricing details before starting?', answer: 'Yes — we confirm timing, scope, and clear expectations before every service.' },
      { question: `What makes ${name} different from other ${category} providers?`, answer: 'Fast communication, reliable standards, and tailored options built around local clients.' },
      { question: 'Can I request a custom bundle or ongoing plan?', answer: 'Absolutely — send us your requirements and we will prepare a custom package same day.' },
    ],
    stats: [
      { value: '4.9/5', label: 'Local Rating' },
      { value: '10+ yrs', label: 'Community Roots' },
      { value: '< 15m', label: 'Reply Time' },
    ],
    researchHighlights: [
      `Dedicated ${category} service tailored for ${city}`,
      'Fast mobile scheduling & direct WhatsApp support',
      'Transparent recommendations & local satisfaction focus',
    ],
    cta: { text: 'Book a Visit', subtext: 'Reach us directly by phone or WhatsApp in under a minute.' },
  };
}

export function buildFallbackDemoCopy(
  lead: Partial<Lead>,
  targetLanguage = 'en'
): GeneratedDemoCopy {
  const name = lead.name || 'Our Studio';
  const city = lead.city || 'the neighborhood';
  const category = lead.category || 'local service';
  const langCode =
    targetLanguage && targetLanguage !== 'auto'
      ? targetLanguage.slice(0, 2).toLowerCase()
      : 'en';
  const chrome = getLocalizedChrome(langCode);
  const bp = resolveRichNicheBlueprint(name, category, city, lead.address);

  return {
    langCode,
    navLabels: chrome.nav,
    sectionLabels: chrome.labels,
    headline: `${name} — Crafted for ${city}`,
    subheadline: `Modern ${category} experience with effortless mobile booking, transparent service details, and direct local support.`,
    heroBullets: bp.heroBullets,
    about: `At ${name}, we focus on dependable quality and welcoming service for neighbors across ${city}. Every detail of our craft is built around clear communication, reliable scheduling, and lasting results you can count on.`,
    extendedStory: `${name} started with a simple promise to bring attentive, personal ${category} care to ${city}. Over the years, our team has combined proven craft with modern convenience so every guest feels valued from first inquiry to completion. Whether you are visiting for the first time or returning regularly, we keep expectations clear and standards consistently high.`,
    processSteps: bp.processSteps,
    services: bp.services,
    packages: bp.packages,
    standards: bp.standards,
    teamMembers: bp.teamMembers,
    testimonial: bp.testimonials?.[0] || {
      quote: `${name} made everything straightforward from the first message to completion.`,
      author: 'Jordan Hayes',
      role: `${city} Resident`,
    },
    testimonials: bp.testimonials,
    faqs: bp.faqs,
    cta: bp.cta,
    stats: bp.stats,
    altTexts: {
      hero: `${name} storefront and workspace in ${city}`,
      gallery: [
        `${name} interior environment`,
        `${name} craftsmanship detail`,
        `${name} client welcome area`,
      ],
    },
    researchHighlights: bp.researchHighlights,
  };
}

export async function generateDemoCopy(params: {
  lead: Partial<Lead>;
  auditIssues: string[];
  myServiceDescription: string;
  customPrompt?: string;
  targetLanguage?: string;
  researchSummary?: string;
  researchHighlights?: string[];
  researchSources?: Array<{ title: string; url: string }>;
  inspirationBrief?: string;
  apiKey?: string;
}): Promise<{ copy: GeneratedDemoCopy; usedFallback: boolean }> {
  const requestedLang = (params.targetLanguage || 'auto').trim();
  const nicheDefaults = buildFallbackDemoCopy(params.lead, requestedLang);

  try {
    const ai = getClient(params.apiKey);
    const {
      lead,
      auditIssues,
      myServiceDescription,
      customPrompt,
      researchSummary,
      inspirationBrief,
    } = params;

    const langDirective =
      requestedLang === 'auto'
        ? 'Detect the natural language of the business name, city, or developer notes (default to English "en" if ambiguous). Write ALL JSON text fields, navigation labels, section headings, FAQs, services, packages, team bios, and CTA buttons fluently in that language, and set "langCode" to the 2-letter ISO 639-1 code (e.g. "en", "fr", "es", "pt", "de", "ar").'
        : `Write ALL JSON text fields, navigation labels, section headings, FAQs, services, packages, team bios, and CTA buttons strictly in language "${requestedLang}", and set "langCode" to its 2-letter ISO 639-1 code.`;

    const prompt = `
Architect a complete, richly detailed, conversion-ready MULTI-PAGE website for this business.
CRITICAL RICHNESS RULE: Whenever specific info (services, menu items, pricing, team bios, story, FAQs, hours, guarantees) is NOT supplied by the client, PROACTIVELY invent realistic, concrete, domain-authentic content tailored specifically to "${lead.category || 'local business'}" in "${lead.city || 'the city'}" so every page feels complete, sleek, and authoritative — NEVER sparse or generic!

Business Name: ${lead.name || 'Local Business'}
Business Type / Industry: ${lead.category || 'local business'}
City / Market: ${lead.city || 'Local City'}
${lead.phone ? `Phone: ${lead.phone}` : ''}
${lead.address ? `Address: ${lead.address}` : ''}
${lead.website ? `Current website: ${lead.website}` : ''}
Website Audit Notes: ${auditIssues.length ? auditIssues.join('; ') : 'Fresh modern multi-page presence'}
${customPrompt?.trim() ? `Client / Developer Brief & Preferences:\n${customPrompt.trim()}` : ''}
${researchSummary?.trim() ? `Live Internet Research (Business & Industry Context):\n${researchSummary.trim()}` : ''}
${inspirationBrief?.trim() ? `Reference / Example Website Inspiration Provided by Client:\n${inspirationBrief.trim()}\nMirror the positioning clarity, structural rhythm, and customer-facing polish inspired by these examples without copying copyrighted brand names.` : ''}
Studio Context: ${myServiceDescription}

Language Rule:
${langDirective}

Multi-Page Copy Rules (STRICTLY never mention AI, templates, or demo software):
- headline: <= 8 words, bold, domain-authentic value proposition for the Home page
- subheadline: <= 20 words explaining who they serve and what concrete outcome customers get
- heroBullets: 3 crisp tangible proof points shown cleanly in the hero
- about: 45-65 words in first-person plural ("we") for the Home overview
- extendedStory: 100-150 words for the dedicated About page covering heritage, industry craft/standards, team philosophy, and local trust
- processSteps: 3 clear customer steps ("01", "02", "03" with title and helpful description)
- services: 6 rich, industry-authentic offerings/menu items with iconName chosen from [wrench, sparkle, tooth, scissors, dumbbell, coffee, scale, hammer, key, camera, heart, star, utensils, shield, clock, check], title, short description (<= 14 words), detail (2 concrete sentences), and realistic priceHint (e.g. "From $45", "Same-day", "$18")
- packages: 3 realistic tiered packages/plans/bundles (name, concrete realistic price like "$85" or "From $149", 1-line summary, 3 concrete included feature strings, optional badge, featured: true on the middle tier)
- standards: 4 concrete quality pillars / client guarantees { title, detail }
- teamMembers: 3 realistic specialist/staff profiles { name, role, bio } relevant to this business type
- testimonial: realistic local client quote + name + role
- testimonials: 3 distinct, realistic local client reviews
- faqs: 5 genuinely practical customer Q&As specific to "${lead.category || 'local business'}"
- researchHighlights: 3 crisp value-proposition bullets grounded in the business type & local context
- cta: { text (2-4 words), subtext (<= 14 words) }
- stats: 3 believable local trust metrics { value, label }
- navLabels: { home, services, about, gallery, contact } localized cleanly in the target language
- sectionLabels: concise localized UI headings/labels matching the target language
- altTexts: { hero: descriptive alt text, gallery: array of 3 descriptive alt texts }
`;

    const response = await generateWithRetryAndFallback(
      ai,
      (model) => ({
        model,
        contents: prompt,
        config: buildModelConfig(model, {
          systemInstruction:
            'You are a senior brand strategist and multi-page web copywriter. Craft comprehensive, concrete, industry-specific multi-page website copy so every page looks rich and complete. Never leave sections thin or generic, and never mention AI.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              langCode: { type: Type.STRING },
              headline: { type: Type.STRING },
              subheadline: { type: Type.STRING },
              heroBullets: { type: Type.ARRAY, items: { type: Type.STRING } },
              about: { type: Type.STRING },
              extendedStory: { type: Type.STRING },
              processSteps: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    step: { type: Type.STRING },
                    title: { type: Type.STRING },
                    description: { type: Type.STRING },
                  },
                  required: ['step', 'title', 'description'],
                },
              },
              services: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    iconName: { type: Type.STRING },
                    title: { type: Type.STRING },
                    description: { type: Type.STRING },
                    detail: { type: Type.STRING },
                    priceHint: { type: Type.STRING },
                  },
                  required: ['iconName', 'title', 'description'],
                },
              },
              packages: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    price: { type: Type.STRING },
                    summary: { type: Type.STRING },
                    features: { type: Type.ARRAY, items: { type: Type.STRING } },
                    badge: { type: Type.STRING },
                    featured: { type: Type.BOOLEAN },
                  },
                  required: ['name', 'price', 'summary', 'features'],
                },
              },
              standards: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    detail: { type: Type.STRING },
                  },
                  required: ['title', 'detail'],
                },
              },
              teamMembers: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    role: { type: Type.STRING },
                    bio: { type: Type.STRING },
                  },
                  required: ['name', 'role', 'bio'],
                },
              },
              testimonial: {
                type: Type.OBJECT,
                properties: {
                  quote: { type: Type.STRING },
                  author: { type: Type.STRING },
                  role: { type: Type.STRING },
                },
                required: ['quote', 'author', 'role'],
              },
              testimonials: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    quote: { type: Type.STRING },
                    author: { type: Type.STRING },
                    role: { type: Type.STRING },
                  },
                  required: ['quote', 'author', 'role'],
                },
              },
              faqs: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    question: { type: Type.STRING },
                    answer: { type: Type.STRING },
                  },
                  required: ['question', 'answer'],
                },
              },
              researchHighlights: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              cta: {
                type: Type.OBJECT,
                properties: {
                  text: { type: Type.STRING },
                  subtext: { type: Type.STRING },
                },
                required: ['text', 'subtext'],
              },
              stats: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    value: { type: Type.STRING },
                    label: { type: Type.STRING },
                  },
                  required: ['value', 'label'],
                },
              },
              navLabels: {
                type: Type.OBJECT,
                properties: {
                  home: { type: Type.STRING },
                  services: { type: Type.STRING },
                  about: { type: Type.STRING },
                  gallery: { type: Type.STRING },
                  contact: { type: Type.STRING },
                },
                required: ['home', 'services', 'about', 'gallery', 'contact'],
              },
              sectionLabels: {
                type: Type.OBJECT,
                properties: {
                  servicesKicker: { type: Type.STRING },
                  servicesTitle: { type: Type.STRING },
                  viewAllServices: { type: Type.STRING },
                  aboutKicker: { type: Type.STRING },
                  aboutTitle: { type: Type.STRING },
                  readOurStory: { type: Type.STRING },
                  galleryKicker: { type: Type.STRING },
                  galleryTitle: { type: Type.STRING },
                  hoursKicker: { type: Type.STRING },
                  hoursTitle: { type: Type.STRING },
                  faqKicker: { type: Type.STRING },
                  faqTitle: { type: Type.STRING },
                  testimonialsKicker: { type: Type.STRING },
                  testimonialsTitle: { type: Type.STRING },
                  contactKicker: { type: Type.STRING },
                  contactTitle: { type: Type.STRING },
                  openLabel: { type: Type.STRING },
                  exploreServices: { type: Type.STRING },
                  visitUs: { type: Type.STRING },
                  callDirectly: { type: Type.STRING },
                  whatsappLabel: { type: Type.STRING },
                  locationLabel: { type: Type.STRING },
                  formTitle: { type: Type.STRING },
                  formSubtitle: { type: Type.STRING },
                  sendMessage: { type: Type.STRING },
                  messageSent: { type: Type.STRING },
                  quickResponse: { type: Type.STRING },
                  highlightsTitle: { type: Type.STRING },
                },
              },
              altTexts: {
                type: Type.OBJECT,
                properties: {
                  hero: { type: Type.STRING },
                  gallery: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                },
                required: ['hero', 'gallery'],
              },
            },
            required: [
              'headline',
              'subheadline',
              'about',
              'services',
              'testimonial',
              'cta',
              'stats',
              'altTexts',
            ],
          },
        }),
      }),
      18000
    );

    const parsed = JSON.parse((response.text ?? '{}').trim()) as GeneratedDemoCopy;
    if (!parsed.headline || !Array.isArray(parsed.services) || parsed.services.length < 3) {
      throw new Error('Incomplete copy returned');
    }

    const fallbackChrome = getLocalizedChrome(parsed.langCode || requestedLang);
    parsed.langCode =
      parsed.langCode || (requestedLang !== 'auto' ? requestedLang.slice(0, 2) : 'en');
    parsed.navLabels = { ...fallbackChrome.nav, ...(parsed.navLabels || {}) };
    parsed.sectionLabels = { ...fallbackChrome.labels, ...(parsed.sectionLabels || {}) };
    if (!parsed.heroBullets?.length) parsed.heroBullets = nicheDefaults.heroBullets;
    if (!parsed.packages?.length) parsed.packages = nicheDefaults.packages;
    if (!parsed.standards?.length) parsed.standards = nicheDefaults.standards;
    if (!parsed.teamMembers?.length) parsed.teamMembers = nicheDefaults.teamMembers;
    if (!parsed.processSteps?.length) parsed.processSteps = nicheDefaults.processSteps;
    if (!parsed.faqs?.length) parsed.faqs = nicheDefaults.faqs;
    if (!parsed.testimonials?.length) parsed.testimonials = nicheDefaults.testimonials;
    if (!parsed.extendedStory) parsed.extendedStory = nicheDefaults.extendedStory;
    if (
      (!parsed.researchHighlights || parsed.researchHighlights.length === 0) &&
      params.researchHighlights?.length
    ) {
      parsed.researchHighlights = params.researchHighlights;
    }
    if (params.researchSources?.length) {
      parsed.researchSources = params.researchSources;
    }

    return { copy: parsed, usedFallback: false };
  } catch {
    if (params.researchHighlights?.length) {
      nicheDefaults.researchHighlights = params.researchHighlights;
    }
    if (params.researchSources?.length) {
      nicheDefaults.researchSources = params.researchSources;
    }
    return { copy: nicheDefaults, usedFallback: true };
  }
}

function parseCoachAttachmentParts(
  att: CoachAttachment
): Array<{ inlineData: { mimeType: string; data: string } } | { text: string }> {
  const dataUrl = att.dataUrl || '';
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) {
    return [{ text: `[Attachment: ${att.name}]` }];
  }

  const mimeType = (match[1] || att.mimeType || '').toLowerCase();
  const base64Data = match[2];

  // Decode UTF-8 text-based files directly so Gemini reads CSVs, emails, logs, HTML, Markdown cleanly
  if (
    mimeType.startsWith('text/') ||
    mimeType === 'application/json' ||
    mimeType === 'application/xml' ||
    /\.(txt|md|csv|json|html|htm|eml|log)$/i.test(att.name)
  ) {
    try {
      const binary = atob(base64Data);
      const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
      const decoded = new TextDecoder().decode(bytes).slice(0, 18000);
      return [{ text: `--- Attached File: ${att.name} (${mimeType}) ---\n${decoded}` }];
    } catch {
      return [{ text: `[Attached file: ${att.name}]` }];
    }
  }

  // Binary multimodal media (screenshots/images, PDFs, audio recordings)
  if (
    mimeType.startsWith('image/') ||
    mimeType === 'application/pdf' ||
    mimeType.startsWith('audio/')
  ) {
    return [
      { text: `[Attached ${att.kind === 'image' ? 'Screenshot/Image' : mimeType} "${att.name}"]:` },
      {
        inlineData: {
          mimeType,
          data: base64Data,
        },
      },
    ];
  }

  return [{ text: `[Attached file: ${att.name} (${mimeType})]` }];
}

function shouldEnableLiveSearchForChat(text: string): boolean {
  const q = text.toLowerCase();
  return /\b(latest|today|yesterday|current|right now|news|weather|stock|exchange rate|score|winner|president|prime minister|2025|2026|what happened|search the web|look up|live price)\b/.test(
    q
  );
}

function buildSmartChatTitle(
  question: string,
  answer: string,
  attachments: CoachAttachment[]
): string {
  const cleanQ = question.replace(/\s+/g, ' ').trim();
  if (cleanQ.length >= 3) {
    const words = cleanQ.split(' ').slice(0, 7).join(' ');
    return words.length > 46 ? `${words.slice(0, 43)}...` : words;
  }
  const cleanA = answer
    .replace(/[#*`>_]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleanA.length >= 4) {
    const words = cleanA.split(' ').slice(0, 6).join(' ');
    return words.length > 46 ? `${words.slice(0, 43)}...` : words;
  }
  if (attachments[0]?.name) {
    return `Image: ${attachments[0].name.slice(0, 34)}`;
  }
  return 'New Chat';
}

export async function coachProspectReply(params: {
  prospectReply?: string;
  attachments?: CoachAttachment[];
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  leadName?: string;
  leadCategory?: string;
  auditIssues?: string[];
  leadContext?: string;
  myName: string;
  agencyName?: string;
  myServiceDescription: string;
  apiKey?: string;
}): Promise<CoachStructuredResult> {
  const ai = getClient(params.apiKey);
  const attachments = (params.attachments || []).slice(0, 8);
  const history = (params.history || []).slice(-14);
  const userText = (params.prospectReply || '').trim();

  // Build valid alternating multi-turn conversation history for Gemini
  const normalizedTurns: Array<{
    role: 'user' | 'model';
    parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>;
  }> = [];

  for (const h of history) {
    const t = (h.text || '').trim();
    if (!t) continue;
    const role: 'user' | 'model' = h.role === 'assistant' ? 'model' : 'user';
    const prev = normalizedTurns[normalizedTurns.length - 1];
    if (prev && prev.role === role) {
      prev.parts.push({ text: `\n${t}` });
    } else {
      normalizedTurns.push({ role, parts: [{ text: t }] });
    }
  }
  // Ensure history doesn't start with a bare model turn without user turn
  while (normalizedTurns.length > 0 && normalizedTurns[0].role === 'model') {
    normalizedTurns.shift();
  }

  const currentParts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
  for (const att of attachments) {
    currentParts.push(...parseCoachAttachmentParts(att));
  }

  const optionalLeadNote = params.leadContext
    ? `\n\n[Optional Workspace Lead Context (ONLY use this if the user's question specifically asks about this lead or client outreach): ${params.leadContext}${params.auditIssues?.length ? ` | Audit notes: ${params.auditIssues.join('; ')}` : ''}]`
    : '';

  const promptText = userText
    ? `${userText}${optionalLeadNote}`
    : attachments.length > 0
      ? `Carefully examine the attached image(s)/file(s), read any visible text/numbers/details, and answer clearly and accurately.${optionalLeadNote}`
      : 'Hello! How can I help?';

  currentParts.push({ text: promptText });

  const lastTurn = normalizedTurns[normalizedTurns.length - 1];
  if (lastTurn && lastTurn.role === 'user') {
    lastTurn.parts.push(...currentParts);
  } else {
    normalizedTurns.push({ role: 'user', parts: currentParts });
  }

  const systemInstruction = `You are a highly intelligent, accurate, helpful AI assistant capable of answering ANY question across all topics (general knowledge, math, science, coding, debugging, writing, business, translation, web development, marketing, client replies, and detailed visual analysis of screenshots, photos, diagrams, receipts, or documents).

Accuracy & Integrity Rules:
1. Answer the user's exact question directly, clearly, and thoroughly. Do NOT force a sales-reply template unless the user actually asks for help writing a client/sales reply.
2. When images or screenshots are attached, inspect every detail carefully (read text verbatim, solve problems step-by-step, identify objects/UI errors/code bugs, and verify calculations before answering).
3. If something in an image is blurry, cropped, or genuinely unreadable, state clearly what is visible vs. unclear instead of guessing or making up details.
4. For coding, math, or technical questions, verify logic carefully and provide working, well-formatted solutions.
5. Format answers cleanly with short paragraphs, clear headings, bullet points, or code blocks where helpful.`;

  const useSearch =
    attachments.length === 0 &&
    shouldEnableLiveSearchForChat(userText) &&
    Date.now() >= groundingQuotaCooldownUntil;

  let response;
  try {
    response = await generateWithRetryAndFallback(
      ai,
      (model) => ({
        model,
        contents: normalizedTurns,
        config: buildModelConfig(
          model,
          {
            systemInstruction,
            ...(useSearch ? { tools: [{ googleSearch: {} }] } : {}),
          },
          ThinkingLevel.MEDIUM
        ),
      }),
      26000
    );
  } catch (err) {
    // If grounded web search call hit rate limits or rejected tool config, retry once cleanly as standard reasoning
    if (useSearch) {
      response = await generateWithRetryAndFallback(
        ai,
        (model) => ({
          model,
          contents: normalizedTurns,
          config: buildModelConfig(
            model,
            { systemInstruction },
            ThinkingLevel.MEDIUM
          ),
        }),
        26000
      );
    } else {
      throw err;
    }
  }

  const answer = (response.text ?? '').trim();
  if (!answer) {
    throw new Error('No response was generated. Please try sending your question again.');
  }

  const groundingChunks =
    response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const sources = groundingChunks
    .map((c) => ({
      title: c.web?.title || 'Source',
      url: c.web?.uri || '',
    }))
    .filter((s) => Boolean(s.url))
    .slice(0, 5);

  return {
    chatTitle: buildSmartChatTitle(userText, answer, attachments),
    isGeneralChat: true,
    answer,
    advice: answer,
    sources: sources.length > 0 ? sources : undefined,
    intent: '',
    recommendedStatus: 'replied',
    options: [],
  };
}

function normalizeNamedBuilderImages(
  namedImages?: NamedBuilderImage[],
  attachedImages?: string[]
): NamedBuilderImage[] {
  const out: NamedBuilderImage[] = [];
  const seenUrls = new Set<string>();

  if (Array.isArray(namedImages)) {
    namedImages.forEach((img, i) => {
      const url = (img?.url || '').trim();
      if (!url || seenUrls.has(url)) return;
      seenUrls.add(url);
      out.push({
        id: img.id || `img-${i + 1}`,
        url,
        label: (img.label || '').trim() || `Uploaded Image ${i + 1}`,
        role: img.role || (i === 0 ? 'hero' : 'gallery'),
      });
    });
  }

  if (Array.isArray(attachedImages)) {
    attachedImages.forEach((rawUrl, i) => {
      const url = (rawUrl || '').trim();
      if (!url || seenUrls.has(url)) return;
      seenUrls.add(url);
      out.push({
        id: `legacy-${i + 1}`,
        url,
        label: i === 0 ? 'Hero Image' : `Gallery Photo ${i + 1}`,
        role: i === 0 ? 'hero' : 'gallery',
      });
    });
  }

  return out.slice(0, 10);
}

function resolveNamedImageTokens(
  html: string,
  images: NamedBuilderImage[]
): string {
  if (!images.length || !html) return html;
  let resolved = html;
  images.forEach((img, idx) => {
    const token = `{{IMG_${idx + 1}}}`;
    const safeUrl = img.url.replace(/"/g, '&quot;');
    resolved = resolved.split(token).join(safeUrl);
  });
  return resolved;
}
export interface BackendIntegrationPreset {
  id: string;
  name: string;
  category: 'booking' | 'communication' | 'payment' | 'database' | 'hosting';
  description: string;
}

export const BACKEND_INTEGRATION_PRESETS: BackendIntegrationPreset[] = [
  {
    id: 'booking_cal',
    name: 'Appointment & Booking API',
    category: 'booking',
    description: 'Time slot selection, service booking, and automated confirmation (/api/bookings).',
  },
  {
    id: 'whatsapp_orders',
    name: 'WhatsApp Quick Chat & Orders',
    category: 'communication',
    description: 'One-click pre-filled WhatsApp ordering and instant inquiry links.',
  },
  {
    id: 'contact_webhook',
    name: 'Contact & Quote Webhook',
    category: 'communication',
    description: 'Lead notification via email (Resend) or webhook (Zapier, Make, Discord).',
  },
  {
    id: 'stripe_checkout',
    name: 'Stripe Payments & Checkout',
    category: 'payment',
    description: 'Service deposits, client retainers, and checkout sessions (/api/checkout).',
  },
  {
    id: 'supabase_db',
    name: 'Supabase / D1 Database & Leads',
    category: 'database',
    description: 'Persistent SQL storage for inquiries, bookings, and customer records.',
  },
  {
    id: 'resend_email',
    name: 'Resend Instant Email Notifications',
    category: 'communication',
    description: 'Immediate owner alerts + automated branded confirmation receipts to customers.',
  },
  {
    id: 'google_sheets',
    name: 'Google Sheets CRM Sync',
    category: 'database',
    description: 'Automated spreadsheet logging for every customer submission.',
  },
  {
    id: 'quote_calculator',
    name: 'Dynamic Free Quote Estimator',
    category: 'booking',
    description: 'Interactive instant price calculator with transparent value explanation.',
  },
  {
    id: 'cloudflare_worker',
    name: 'Cloudflare Edge Worker API',
    category: 'hosting',
    description: 'Zero-latency serverless TypeScript functions in functions/api/ with CORS and honeypot.',
  },
];

const BACKEND_PRESET_PROMPTS: Record<string, string> = {
  static: 'Static frontend only (client-side interactive forms with instant UI confirmation).',
  contact_webhook:
    'Contact & Quote Submission API (POST /api/submit sending leads to email via Resend or Webhook with validation and anti-spam honeypot).',
  booking_cal:
    'Appointment & Booking API (POST /api/bookings saving date/time/service slots to database/KV and notifying owner).',
  booking_api:
    'Appointment & Booking API (POST /api/bookings saving date/time/service slots to database/KV and notifying owner).',
  database_auth:
    'Full-Stack Database + Customer Accounts (Cloudflare D1 / Supabase / Firebase REST API endpoints /api/records + /api/auth).',
  supabase_db:
    'Full-Stack Database + Customer Accounts (Cloudflare D1 / Supabase / Firebase REST API endpoints /api/records + /api/auth).',
  stripe_checkout:
    'E-Commerce / Paid Package Checkout (POST /api/checkout creating Stripe Checkout session + webhook verification).',
  whatsapp_orders:
    'WhatsApp Order System with pre-filled items, customer contact, and one-click chat dispatch.',
  resend_email:
    'Instant transactional email notifications via Resend API on every form submission.',
  google_sheets:
    'Webhook integration that pushes submission rows to a Google Sheets Apps Script.',
  quote_calculator:
    'Dynamic quote computation with client-side estimate and server-side lead logging.',
  cloudflare_worker:
    'Cloudflare Pages Function / Edge Worker handler validating inputs and returning JSON.',
};

function slugifyPageName(label: string): string {
  return label
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'page';
}

function buildClarifyFallback(params: {
  name: string;
  prompt: string;
  pageStructure?: 'single' | 'multipage';
  customPages?: string[];
  backendIntegrations?: string[];
  leadData?: Partial<Lead>;
}): BuilderClarificationResult {
  const lead = params.leadData || {};
  const text = `${params.name} ${params.prompt}`.toLowerCase();
  const isFood = /\b(restaurant|cafe|bakery|pizza|bistro|catering|food|menu|coffee|grill|sushi)\b/.test(text);
  const isClinic = /\b(clinic|dental|doctor|therapy|salon|spa|beauty|barber|fitness|gym)\b/.test(text);
  const isTrade = /\b(plumb|roof|electric|clean|repair|construct|hvac|auto|garage|landscap)\b/.test(text);

  const suggestedPages =
    params.customPages && params.customPages.length > 0
      ? params.customPages
      : isFood
        ? ['Home', 'Menu', 'About', 'Gallery', 'Reservations', 'Contact']
        : isClinic
          ? ['Home', 'Services', 'Team', 'Pricing', 'Testimonials', 'Contact']
          : isTrade
            ? ['Home', 'Services', 'Portfolio', 'Free Quote', 'FAQ', 'Contact']
            : ['Home', 'Services', 'About', 'Portfolio', 'FAQ', 'Contact'];

  const missingPublicFields: BuilderClarificationResult['missingPublicFields'] = [];
  if (!lead.phone) {
    missingPublicFields.push({
      key: 'whatsapp',
      label: 'WhatsApp Number (for direct chat / inquiry buttons)',
      placeholder: '+1 555 234 5678',
      reason: 'Used directly in public wa.me/ links so visitors can message the business cleanly.',
      inputType: 'tel',
    });
    missingPublicFields.push({
      key: 'phone',
      label: 'Public Business Phone',
      placeholder: '+1 555 234 5678',
      reason: 'Displayed in header/contact tel: links.',
      inputType: 'tel',
    });
  }
  if (!lead.email) {
    missingPublicFields.push({
      key: 'email',
      label: 'Public Contact Email',
      placeholder: 'hello@business.com',
      reason: 'Displayed on the Contact page and mailto links (not an API secret).',
      inputType: 'email',
    });
  }
  if (!lead.address) {
    missingPublicFields.push({
      key: 'address',
      label: 'Business Street Address / Service Area',
      placeholder: '124 Market St, Suite 4',
      reason: 'Shown in the Visit Us & Google Maps directions card.',
      inputType: 'text',
    });
  }
  missingPublicFields.push({
    key: 'hours',
    label: 'Opening Hours',
    placeholder: 'Mon–Sat 9:00 AM – 6:00 PM',
    reason: 'Displayed in the Hours & Availability card.',
    inputType: 'text',
    suggestedValue: lead.openingHours || 'Mon–Sat 09:00 – 18:00',
  });

  const selected = new Set(params.backendIntegrations || []);
  const integrationChoices: BuilderClarificationResult['integrationChoices'] = [];

  if (selected.has('contact_webhook') || selected.has('resend_email') || selected.has('whatsapp_orders')) {
    integrationChoices.push({
      integrationId: 'contact_delivery',
      label: 'How should contact / inquiry forms deliver messages?',
      reason: 'Forms support instant email delivery, pre-filled WhatsApp handoff, or webhook forwarding.',
      options: [
        {
          id: 'whatsapp_prefill',
          label: 'WhatsApp Pre-Filled Handoff',
          description: 'Opens customer message cleanly in WhatsApp with form details pre-filled (no server secret required).',
        },
        {
          id: 'resend_email',
          label: 'Resend Email API (/api/submit)',
          description: 'Posts form JSON to your deployed serverless API and emails the owner.',
        },
        {
          id: 'webhook_json',
          label: 'Webhook / Zapier / Make (/api/submit)',
          description: 'Sends form submissions to your webhook automation endpoint.',
        },
      ],
      recommendedOptionId: selected.has('whatsapp_orders') && !selected.has('resend_email') ? 'whatsapp_prefill' : 'resend_email',
    });
  }

  if (selected.has('booking_cal')) {
    integrationChoices.push({
      integrationId: 'booking_flow',
      label: 'Which booking experience should we wire?',
      reason: 'Choose between a native date/time picker, WhatsApp booking handoff, or an external booking link.',
      options: [
        {
          id: 'onsite_slots',
          label: 'Interactive On-Site Slot Picker (/api/bookings)',
          description: 'Visitors pick date, time, and service right inside the page.',
        },
        {
          id: 'whatsapp_booking',
          label: 'Instant WhatsApp Appointment Request',
          description: 'Captures preferred date/time and opens a pre-filled WhatsApp booking chat.',
        },
        {
          id: 'external_calendly',
          label: 'External Booking URL (Calendly / Cal.com)',
          description: 'Links booking CTAs directly to your public scheduling link.',
        },
      ],
      recommendedOptionId: 'onsite_slots',
    });
  }

  if (selected.has('stripe_checkout')) {
    integrationChoices.push({
      integrationId: 'payment_mode',
      label: 'How should customers pay or leave deposits?',
      reason: 'Payments can trigger a Stripe Checkout API session or send an invoice request.',
      options: [
        {
          id: 'stripe_session',
          label: 'Stripe Checkout Session (/api/checkout)',
          description: 'Full serverless Stripe Checkout handoff for deposits or fixed packages.',
        },
        {
          id: 'invoice_request',
          label: 'Custom Invoice Request Form',
          description: 'Collects package selections and prepares a custom quote/invoice request.',
        },
      ],
      recommendedOptionId: 'stripe_session',
    });
  }

  const unselectedSuggestions: BuilderClarificationResult['unselectedSuggestions'] = [];
  if (!selected.has('booking_cal') && (isClinic || isFood || /\b(book|appoint|reserv|schedul)\b/.test(text))) {
    unselectedSuggestions.push({
      id: 'booking_cal',
      label: 'Appointment & Booking API',
      type: 'backend',
      reason: 'Detected booking/reservation intent — ask before adding a backend slot booking handler.',
    });
  }
  if (!selected.has('whatsapp_orders')) {
    unselectedSuggestions.push({
      id: 'whatsapp_orders',
      label: 'WhatsApp Quick Chat & Order Links',
      type: 'backend',
      reason: 'Optional direct WhatsApp ordering & inquiry buttons (requires user approval).',
    });
  }
  if (!selected.has('contact_webhook')) {
    unselectedSuggestions.push({
      id: 'contact_webhook',
      label: 'Contact & Quote Server Endpoint (/api/submit)',
      type: 'backend',
      reason: 'Not selected yet — enable only if you want server-side form notifications.',
    });
  }

  return {
    researchSummary: `Prepared tailored ${isFood ? 'hospitality' : isClinic ? 'wellness & clinic' : isTrade ? 'local service' : 'business'} blueprint for "${params.name}". No backend integrations will be injected unless explicitly selected by you.`,
    suggestedPages,
    suggestedColors: {
      primary: '#0F172A',
      accent: '#2563EB',
      background: '#FFFFFF',
      text: '#0F172A',
    },
    missingPublicFields,
    integrationChoices,
    unselectedSuggestions,
  };
}

export async function clarifyWebsiteRequirements(params: {
  name: string;
  prompt: string;
  designStyle?: string;
  pageStructure?: 'single' | 'multipage';
  customPages?: string[];
  backendIntegrations?: string[];
  targetLanguage?: string;
  codeStack?: CodeStackId;
  leadData?: Partial<Lead>;
  apiKey?: string;
}): Promise<BuilderClarificationResult> {
  const fallback = buildClarifyFallback(params);
  try {
    const ai = getClient(params.apiKey);
    const lead = params.leadData || {};
    const promptText = `
Research this business/project online (industry expectations, typical pages, local tone, brand aesthetic) and prepare a pre-build clarification checklist so we NEVER guess or silently add unrequested integrations.

Business / Brand Name: ${params.name}
User Prompt: ${params.prompt}
Page Structure: ${params.pageStructure || 'multipage'}
Currently Selected Pages: ${(params.customPages || []).join(', ') || 'Default'}
Target Stack: ${params.codeStack || 'html5'}
Target Language: ${params.targetLanguage || 'auto'}
Explicitly Selected Backend Integrations (DO NOT assume unchosen ones): ${(params.backendIntegrations || []).join(', ') || 'NONE (Static Frontend Only)'}
Known Lead Info: Phone=${lead.phone || 'missing'}, Email=${lead.email || 'missing'}, Address=${lead.address || 'missing'}, Hours=${lead.openingHours || 'missing'}, Website=${lead.website || 'none'}

Rules:
1. "researchSummary": 2 concise sentences summarizing what online research & industry standards indicate this business needs.
2. "suggestedPages": 5 to 7 ideal page names tailored specifically to "${params.name}" and its prompt (e.g. for a restaurant: Home, Menu, Catering, Gallery, Reservations, Contact).
3. "suggestedColors": tasteful harmonious hex palette { primary, accent, background, text } matching the niche.
4. "missingPublicFields": ONLY non-secret public info needed directly inside website HTML/JS (e.g. WhatsApp number, public phone, public contact email, address, hours, public booking link, social handle). NEVER ask for private API keys or backend secrets here. Skip fields already present in Known Lead Info.
5. "integrationChoices": for the integrations selected (or strongly implied multi-channel features like contact forms/bookings), ask the user which delivery method they prefer (e.g. WhatsApp pre-fill vs Resend Email vs Webhook, On-site slot picker vs Calendly link).
6. "unselectedSuggestions": propose 2-3 helpful features/backends the user did NOT select yet so they can explicitly opt in before we build (e.g. booking_cal, whatsapp_orders, contact_webhook, stripe_checkout).
`;

    const response = await generateWithRetryAndFallback(
      ai,
      (model) => ({
        model,
        contents: promptText,
        config: buildModelConfig(model, {
          systemInstruction:
            'Senior product architect performing pre-build market research and asking concise clarification questions. Never ask for secret API keys in frontend inputs.',
          tools: [{ googleSearch: {} }],
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              researchSummary: { type: Type.STRING },
              suggestedPages: { type: Type.ARRAY, items: { type: Type.STRING } },
              suggestedColors: {
                type: Type.OBJECT,
                properties: {
                  primary: { type: Type.STRING },
                  accent: { type: Type.STRING },
                  background: { type: Type.STRING },
                  text: { type: Type.STRING },
                },
              },
              missingPublicFields: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    key: { type: Type.STRING },
                    label: { type: Type.STRING },
                    placeholder: { type: Type.STRING },
                    reason: { type: Type.STRING },
                    inputType: { type: Type.STRING },
                    suggestedValue: { type: Type.STRING },
                  },
                  required: ['key', 'label', 'placeholder', 'reason'],
                },
              },
              integrationChoices: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    integrationId: { type: Type.STRING },
                    label: { type: Type.STRING },
                    reason: { type: Type.STRING },
                    recommendedOptionId: { type: Type.STRING },
                    options: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          id: { type: Type.STRING },
                          label: { type: Type.STRING },
                          description: { type: Type.STRING },
                        },
                        required: ['id', 'label', 'description'],
                      },
                    },
                  },
                  required: ['integrationId', 'label', 'reason', 'options', 'recommendedOptionId'],
                },
              },
              unselectedSuggestions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    label: { type: Type.STRING },
                    type: { type: Type.STRING },
                    reason: { type: Type.STRING },
                  },
                  required: ['id', 'label', 'type', 'reason'],
                },
              },
            },
            required: [
              'researchSummary',
              'suggestedPages',
              'suggestedColors',
              'missingPublicFields',
              'integrationChoices',
              'unselectedSuggestions',
            ],
          },
        }),
      }),
      18000
    );

    const parsed = JSON.parse((response.text ?? '{}').trim()) as Partial<BuilderClarificationResult>;
    return {
      researchSummary: parsed.researchSummary || fallback.researchSummary,
      suggestedPages:
        Array.isArray(parsed.suggestedPages) && parsed.suggestedPages.length > 0
          ? parsed.suggestedPages
          : fallback.suggestedPages,
      suggestedColors: parsed.suggestedColors?.accent ? parsed.suggestedColors : fallback.suggestedColors,
      missingPublicFields: Array.isArray(parsed.missingPublicFields)
        ? parsed.missingPublicFields
        : fallback.missingPublicFields,
      integrationChoices:
        Array.isArray(parsed.integrationChoices) && parsed.integrationChoices.length > 0
          ? parsed.integrationChoices
          : fallback.integrationChoices,
      unselectedSuggestions:
        Array.isArray(parsed.unselectedSuggestions) && parsed.unselectedSuggestions.length > 0
          ? parsed.unselectedSuggestions
          : fallback.unselectedSuggestions,
    };
  } catch {
    return fallback;
  }
}

export async function generateBackendHostingBlueprint(params: {
  name: string;
  prompt: string;
  backendPreset?: string;
  backendIntegrations?: string[];
  integrationModes?: Record<string, string>;
  publicBusinessInfo?: PublicBusinessInfo;
  pageStructure?: 'single' | 'multipage';
  apiKey?: string;
}): Promise<BackendGuideData | undefined> {
  const integrations =
    params.backendIntegrations && params.backendIntegrations.length > 0
      ? params.backendIntegrations
      : params.backendPreset && params.backendPreset !== 'static'
        ? [params.backendPreset]
        : [];

  // STRICT CONSENT: Never silently inject backend code if the user did not select any integration.
  if (integrations.length === 0) {
    return undefined;
  }

  const effectiveIntegrations = integrations;
  const modesNote = params.integrationModes
    ? Object.entries(params.integrationModes)
        .map(([k, v]) => `${k}=${v}`)
        .join(', ')
    : '';

  const integrationDescriptions = effectiveIntegrations
    .map((item) => {
      const found = BACKEND_INTEGRATION_PRESETS.find((p) => p.id === item);
      if (found) return `${found.name}: ${found.description}`;
      return `${item}: User-selected integration`;
    })
    .join('; ');

  try {
    const ai = getClient(params.apiKey);
    const res = await generateWithRetryAndFallback(
      ai,
      (model) => ({
        model,
        contents: `Generate a simplified, crystal-clear, copy-paste-ready Backend & Hosting Setup Blueprint for "${params.name}".
Architecture: ${params.pageStructure === 'multipage' ? 'Multi-Page Website' : 'Single Landing Page'}
ONLY Selected Integrations: ${integrationDescriptions}
Selected Integration Modes: ${modesNote || 'Standard'}
Public Contact Settings Already Configured: ${JSON.stringify(params.publicBusinessInfo || {})}
Website requirements & niche: ${params.prompt.slice(0, 1200)}

Provide:
- summary: 1-2 friendly, plain-English sentences explaining ONLY the selected backend integrations and how they deploy on external hosting.
- endpoints: exact JSON endpoints matching ONLY what the user selected (e.g. /api/submit, /api/bookings, /api/checkout).
- envVars: EVERY API key / webhook / secret env var needed ONLY for the selected integrations and modes (NEVER invent Resend/Stripe secrets if not selected).
- hostingSteps: Simple, beginner-friendly 3-4 step setup guides for:
  1) "Cloudflare Pages & Workers"
  2) "Vercel"
  3) "Netlify"
- workerFilename: e.g. "functions/api/submit.ts"
- workerCode: complete, working TypeScript Cloudflare Pages Function / Worker handler (~45-90 lines) that validates inputs, reads env vars, handles CORS, and returns clean JSON.
- schemaFilename: optional "schema.sql" if SQL storage selected, else empty string.
- schemaCode: optional clean SQLite/Postgres CREATE TABLE statements if selected, else empty string.
- clientConfigNote: 1 crisp sentence explaining how window.SITE_BACKEND_CONFIG inside index.html automatically connects when deployed externally.
- quickFaq: 3-4 friendly Q&As addressing common client doubts.`,
        config: buildModelConfig(model, {
          systemInstruction:
            'Senior Cloudflare & serverless architect writing beginner-friendly hosting instructions strictly scoped to the user-selected integrations.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              endpoints: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    method: { type: Type.STRING },
                    path: { type: Type.STRING },
                    purpose: { type: Type.STRING },
                  },
                  required: ['method', 'path', 'purpose'],
                },
              },
              envVars: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    description: { type: Type.STRING },
                    example: { type: Type.STRING },
                  },
                  required: ['name', 'description', 'example'],
                },
              },
              hostingSteps: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    platform: { type: Type.STRING },
                    steps: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: ['platform', 'steps'],
                },
              },
              workerFilename: { type: Type.STRING },
              workerCode: { type: Type.STRING },
              schemaFilename: { type: Type.STRING },
              schemaCode: { type: Type.STRING },
              clientConfigNote: { type: Type.STRING },
              quickFaq: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    q: { type: Type.STRING },
                    a: { type: Type.STRING },
                  },
                  required: ['q', 'a'],
                },
              },
            },
            required: ['summary', 'endpoints', 'envVars', 'hostingSteps', 'workerCode'],
          },
        }),
      }),
      18000
    );

    const parsed = JSON.parse((res.text ?? '{}').trim()) as Partial<BackendGuideData>;
    return {
      preset: effectiveIntegrations.join(', '),
      integrations: effectiveIntegrations,
      summary:
        parsed.summary ||
        'Frontend forms connect to serverless API functions on external hosting with graceful fallback confirmation in preview.',
      endpoints: Array.isArray(parsed.endpoints) ? parsed.endpoints : [],
      envVars: Array.isArray(parsed.envVars) ? parsed.envVars : [],
      hostingSteps: Array.isArray(parsed.hostingSteps) ? parsed.hostingSteps : [],
      workerFilename: parsed.workerFilename || 'functions/api/submit.ts',
      workerCode: parsed.workerCode || '',
      schemaFilename: parsed.schemaCode ? parsed.schemaFilename || 'schema.sql' : undefined,
      schemaCode: parsed.schemaCode || undefined,
      clientConfigNote:
        parsed.clientConfigNote ||
        'In index.html, window.SITE_BACKEND_CONFIG automatically calls same-origin /api routes on your deployed external host.',
      quickFaq: Array.isArray(parsed.quickFaq)
        ? parsed.quickFaq
        : [
            {
              q: 'Where do I add my environment variables?',
              a: 'In Cloudflare Pages, go to Settings -> Environment Variables. On Vercel, go to Project Settings -> Environment Variables.',
            },
            {
              q: 'Can I deploy the ZIP directly to external hosting?',
              a: 'Yes. Upload the exported ZIP folder to Cloudflare Pages, Vercel, or Netlify — all pages, styles, scripts, and serverless functions in functions/api/ are ready to run.',
            },
          ],
    };
  } catch {
    return {
      preset: effectiveIntegrations.join(', '),
      integrations: effectiveIntegrations,
      summary:
        'Frontend forms post JSON to /api/submit on your live external host with graceful confirmation in preview.',
      endpoints: [
        {
          method: 'POST',
          path: '/api/submit',
          purpose: 'Validates lead inquiry or booking submission and forwards to your selected handler.',
        },
      ],
      envVars: effectiveIntegrations.includes('stripe_checkout')
        ? [
            {
              name: 'STRIPE_SECRET_KEY',
              description: 'Stripe secret key for creating Checkout sessions.',
              example: 'sk_live_xxxxxxxxx',
            },
          ]
        : effectiveIntegrations.some((i) => i === 'resend_email' || i === 'contact_webhook')
          ? [
              {
                name: 'RESEND_API_KEY',
                description: 'API key from resend.com to email new inquiries instantly.',
                example: 're_xxxxxxxxx',
              },
              {
                name: 'LEAD_TO_EMAIL',
                description: 'Destination email inbox receiving submissions.',
                example: params.publicBusinessInfo?.email || 'owner@yourbusiness.com',
              },
            ]
          : [
              {
                name: 'WEBHOOK_URL',
                description: 'Webhook endpoint URL for forwarding form submissions.',
                example: 'https://hooks.example.com/services/...',
              },
            ],
      hostingSteps: [
        {
          platform: 'Cloudflare Pages',
          steps: [
            'Upload the exported ZIP folder (includes functions/api/submit.ts) to Cloudflare Pages.',
            'Open Settings -> Environment Variables -> add your required keys.',
            'Attach your custom domain in Custom Domains for automatic HTTPS.',
          ],
        },
        {
          platform: 'Vercel / Netlify',
          steps: [
            'Deploy the exported folder and place the endpoint handler in /api/submit.ts (Vercel) or /netlify/functions/submit.ts.',
            'Add environment variables in Project Settings -> Environment Variables.',
          ],
        },
      ],
      workerFilename: 'functions/api/submit.ts',
      workerCode: `export async function onRequestPost(context: { request: Request; env: Record<string, string> }) {
  try {
    const data = await context.request.json();
    if (!data?.name && !data?.email && !data?.phone) {
      return new Response(JSON.stringify({ error: 'Contact details required' }), { status: 400 });
    }
    if (context.env.RESEND_API_KEY && context.env.LEAD_TO_EMAIL) {
      await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + context.env.RESEND_API_KEY,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: 'Website Leads <onboarding@resend.dev>',
          to: [context.env.LEAD_TO_EMAIL],
          subject: 'New Inquiry from ' + (data.name || 'Visitor'),
          text: JSON.stringify(data, null, 2),
        }),
      });
    }
    if (context.env.WEBHOOK_URL) {
      await fetch(context.env.WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
    }
    return new Response(JSON.stringify({ ok: true }), {
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
    });
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid request' }), { status: 400 });
  }
}`,
      clientConfigNote:
        'window.SITE_BACKEND_CONFIG automatically calls /api/submit on your deployed external domain.',
      quickFaq: [
        {
          q: 'Where do I add my environment variables?',
          a: 'In Cloudflare Pages, open Settings -> Environment Variables -> Add variable.',
        },
        {
          q: 'How do I test forms locally?',
          a: 'In preview, forms show an instant confirmation message. Once deployed on external hosting with your environment variables, live submissions deliver automatically.',
        },
      ],
    };
  }
}

function buildHostingAssistantFallback(params: {
  question: string;
  backendGuide?: BackendGuideData;
  businessName?: string;
  integrations?: string[];
}): string {
  const q = params.question.toLowerCase();
  const list = params.integrations && params.integrations.length > 0
    ? params.integrations
    : params.backendGuide?.integrations || [];

  if (/\b(resend|email|mail)\b/.test(q)) {
    const usesResend =
      list.some((i) => i.includes('resend') || i.includes('contact')) ||
      params.backendGuide?.envVars?.some((v) => v.name.includes('RESEND'));
    if (usesResend) {
      return `Yes — your "${params.businessName || 'project'}" backend blueprint is configured to use Resend for form email alerts:\n\n1. Create a free account at resend.com and open API Keys -> Create API Key.\n2. Copy the key and add two Environment Variables in your host (Cloudflare Pages / Vercel): RESEND_API_KEY and LEAD_TO_EMAIL (your destination inbox).\n3. Upload the exported ZIP folder (with functions/api/submit.ts) and redeploy — inquiries will arrive in your inbox automatically.`;
    }
    return `You don't strictly need Resend unless you selected email form notifications (you can instead use WhatsApp pre-filled chat links or a webhook). If you do want instant email notifications when customers submit forms on external hosting, create a free key at resend.com and add RESEND_API_KEY + LEAD_TO_EMAIL to your hosting Environment Variables.`;
  }

  if (/\b(cloudflare|vercel|netlify|deploy|host|zip|upload)\b/.test(q)) {
    return `Here is how to deploy "${params.businessName || 'this website'}" cleanly on external hosting:\n\n1. Click Download ZIP Bundle in the Builder.\n2. On Cloudflare Pages (free): Create Project -> Upload Assets -> drag in the unzipped folder. Any functions/api/*.ts files run automatically as serverless routes.\n3. Add the listed Environment Variables under Settings -> Environment Variables and hit Redeploy.`;
  }

  if (/\b(domain|dns|ssl|cname)\b/.test(q)) {
    return `To connect a custom domain:\n\n1. Open your hosting dashboard (Cloudflare Pages or Vercel) -> Custom Domains -> Add Domain.\n2. Copy the CNAME record shown and paste it into your domain registrar's DNS panel.\n3. SSL/HTTPS activates automatically within a few minutes.`;
  }

  const envNames = params.backendGuide?.envVars?.map((v) => v.name).join(', ') || 'None required unless email/payment APIs enabled';
  return `For "${params.businessName || 'this website'}" (${list.length > 0 ? list.join(', ') : 'static frontend'}):\n\n1. Required Environment Variables on your external host: ${envNames}.\n2. Your exported ZIP includes standalone pages plus any serverless worker code in ${params.backendGuide?.workerFilename || 'functions/api/submit.ts'}.\n3. Add your secrets in your host's Settings -> Environment Variables panel (never inside public HTML), then redeploy.`;
}

export async function askBackendHostingAssistant(params: {
  question: string;
  backendGuide?: BackendGuideData;
  businessName?: string;
  pageStructure?: string;
  integrations?: string[];
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  apiKey?: string;
}): Promise<string> {
  try {
    const ai = getClient(params.apiKey);
    const prompt = `You are a friendly, patient, expert full-stack developer helping a non-technical user or agency owner set up and connect their website backend and hosting.
Explain things simply in plain English, step-by-step, with zero unnecessary jargon.

Project / Business: ${params.businessName || 'Client Website'}
Selected Architecture: ${params.pageStructure === 'multipage' ? 'Multi-Page Website' : 'Single Landing Page'}
Selected Backend & Integrations: ${(params.integrations && params.integrations.length > 0 ? params.integrations : ['Static Frontend / No Backend Selected']).join(', ')}

Current Backend & Hosting Blueprint Details:
${params.backendGuide ? JSON.stringify(params.backendGuide, null, 2) : 'Static website with frontend forms'}

User's Question:
"${params.question}"

Instructions:
1. Answer directly and concisely (2-4 simple, practical steps or bullets).
2. If asking about where to find API keys (e.g. Resend, Stripe, Cloudflare, Supabase), explain exactly which dashboard menu or button to click.
3. If asking about Cloudflare, Vercel, Netlify, or custom domains, give copy-pasteable instructions.
4. Keep the tone encouraging, clear, and beginner-friendly.`;

    const res = await generateWithRetryAndFallback(
      ai,
      (model) => ({
        model,
        contents: prompt,
        config: buildModelConfig(model, {
          systemInstruction:
            'You are a warm, crystal-clear senior developer helping users connect Cloudflare, Vercel, Stripe, Resend, and APIs with zero headaches.',
        }),
      }),
      22000
    );
    return (
      (res.text ?? '').trim() ||
      buildHostingAssistantFallback({
        question: params.question,
        backendGuide: params.backendGuide,
        businessName: params.businessName,
        integrations: params.integrations,
      })
    );
  } catch {
    return buildHostingAssistantFallback({
      question: params.question,
      backendGuide: params.backendGuide,
      businessName: params.businessName,
      integrations: params.integrations,
    });
  }
}

async function generateSingleStudioArchitecture(params: {
  ai: GoogleGenAI;
  model: string;
  name: string;
  prompt: string;
  styleInstruction: string;
  inspirationSummary: string;
  researchSummary: string;
  leadContext: string;
  namedImages: NamedBuilderImage[];
  architecturalAngle: string;
  pageStructure?: 'single' | 'multipage';
  customPages?: string[];
  codeStack?: CodeStackId;
  targetLanguage?: string;
  brandColors?: BrandColorsConfig;
  publicBusinessInfo?: PublicBusinessInfo;
  integrationModes?: Record<string, string>;
  backendPreset?: string;
  backendIntegrations?: string[];
  includeFreeQuoteSection?: boolean;
}): Promise<string> {
  const reqLang = (params.targetLanguage || 'auto').trim();
  const langRule =
    !reqLang || reqLang === 'auto'
      ? 'Detect the natural language requested in the prompt or business name/city (default English "en" if unspecified). Write 100% of visible UI copy, navigation labels, headings, cards, pricing, FAQs, and form labels in that language, and set <html lang="xx" dir="ltr|rtl"> appropriately.'
      : `Write 100% of the website UI — navbar, hero, services, buttons, forms, testimonials, FAQ, footer, and alerts — fluently in language "${reqLang}" and set <html lang="${reqLang.slice(0, 2)}" dir="${['ar', 'he', 'ur', 'fa'].includes(reqLang.slice(0, 2).toLowerCase()) ? 'rtl' : 'ltr'}">.`;

  const resolvedPages =
    params.customPages && params.customPages.length > 0
      ? params.customPages
      : ['Home', 'Services', 'About', 'Gallery', 'Contact'];

  const pageSpecs = resolvedPages
    .map((p) => `${p} (<section class="page-view" data-page="${slugifyPageName(p)}">)`)
    .join(', ');

  const pageStructureRule =
    params.pageStructure === 'multipage'
      ? `PAGE ARCHITECTURE: TRUE MULTI-PAGE EXPERIENCE (with animated client-side router AND clean multi-file export markers):
- Generate EVERY SINGLE requested page in this exact list: ${pageSpecs}. Do NOT omit any requested page and do NOT invent unrelated extra pages.
- CRITICAL ZERO-EMPTY-PAGE MANDATE:
  - The default active page (data-page="${slugifyPageName(resolvedPages[0])}") MUST look rich, editorial, sleek, and 100% populated from top to bottom with AT LEAST 6 full alternating visual bands:
    1) Asymmetric Hero split (bold headline, subheadline, 3 crisp checkmark highlights, working CTAs + high-res curated visual frame)
    2) Trust & Key Metrics Strip (3-4 clean stats with tabular numerals)
    3) Bento Signature Offerings Showcase (4-6 concrete domain-authentic services/menu items with realistic pricing tags, icons, descriptions, and direct links)
    4) Visual Craft / Standards Split (secondary photo paired with story + 4 quality guarantees/pillars)
    5) Transparent Packages / Tier Comparison OR Visual Gallery Grid + 3 realistic client reviews
    6) Practical FAQ Accordion (3-4 Q&As) + Compact Visit/Hours/Contact Band + Multi-Column Sleek Footer (brand summary + navigation column + offerings column + contact/hours column)
  - EVERY secondary page MUST start with a sleek breadcrumb ("← Back to ${resolvedPages[0]}" button linking to #${slugifyPageName(resolvedPages[0])}), have a UNIQUE bespoke layout suited to that page's topic (e.g., Menu = categorized menu with filter tabs + prices; Pricing/Quote = 3 pricing tiers + working instant interactive JS cost calculator; Team = specialist profile cards + credentials; Gallery/Portfolio = 3-col photo showcase with zoom lightbox; Contact = contact cards + working inquiry form + weekly hours table; FAQ = interactive accordion + steps), AT LEAST 3 rich content bands + multi-column footer, so NO page ever looks empty or duplicated!
- Vanilla JS router: listen to click events on [href^="#"] / [data-route] and 'hashchange'. Smoothly fade/slide-in the target [data-page] (CSS @keyframes pageEnter { from { opacity:0; transform:translateY(10px); } to { opacity:1; transform:translateY(0); } }), hide all other [data-page] elements, highlight active links, and scroll smoothly to top.`
      : `PAGE ARCHITECTURE: SINGLE HIGH-CONVERTING LANDING PAGE:
- Continuous seamless narrative covering sections aligned with the user's prompt (${resolvedPages.join(', ')}), sticky header, smooth hash-anchor scrolling, mobile menu drawer, at least 6 substantial visual bands (Hero + Metrics + Bento Offerings + Visual Story/Standards + Packages/Testimonials + Interactive FAQ & Contact + Multi-Column Footer) with zero sparse whitespace.`;

  const curatedPhotos = resolveCuratedNichePhotos(
    `${params.name} ${params.prompt} ${params.leadContext || ''}`
  );

  const imageMapPrompt =
    params.namedImages.length > 0
      ? `ATTACHED USER IMAGES (MANDATORY — YOU MUST EMBED THESE EXACT PLACEHOLDER TOKENS INTO THEIR MATCHING SECTIONS):
${params.namedImages
  .map(
    (img, idx) =>
      `- src="{{IMG_${idx + 1}}}" -> Role: [${img.role.toUpperCase()}] | Name/Description: "${img.label}"`
  )
  .join('\n')}
Use <img src="{{IMG_1}}" alt="..." style="width:100%;height:100%;object-fit:cover" /> etc. matching each image's named Role ("hero" in the Hero visual frame, "logo" in navbar/footer, "team" in About, "product"/"gallery" in showcase cards). NEVER alter the {{IMG_n}} placeholder token spelling.`
      : `AUTHENTIC HIGH-QUALITY PHOTOGRAPHY (MANDATORY):
Embed real, verified, professional high-resolution photography matching this exact business category across key visual slots:
- Hero Visual Showcase: "${curatedPhotos.hero}"
- Key Feature & Value Slots: "${curatedPhotos.secondary[0]}", "${curatedPhotos.secondary[1]}"
- Gallery / Portfolio Showcase: ${curatedPhotos.gallery.map((u) => `"${u}"`).join(', ')}
CRITICAL RELIABILITY RULE FOR ALL <img>:
Always include object-fit: cover and a graceful inline SVG error fallback attribute:
onerror="this.onerror=null; this.src='data:image/svg+xml;utf8,<svg xmlns=\\'http://www.w3.org/2000/svg\\' width=\\'800\\' height=\\'600\\' viewBox=\\'0 0 800 600\\'><rect width=\\'800\\' height=\\'600\\' fill=\\'%230f172a\\'/><text x=\\'50%\\' y=\\'50%\\' fill=\\'%2394a3b8\\' font-family=\\'sans-serif\\' font-size=\\'22\\' text-anchor=\\'middle\\' dy=\\'.3em\\'>${params.name}</text></svg>';"
This guarantees images look rich, authentic, and vibrant without ever showing a broken image icon.`;

  const activeIntegrations =
    params.backendIntegrations && params.backendIntegrations.length > 0
      ? params.backendIntegrations
      : params.backendPreset && params.backendPreset !== 'static'
        ? [params.backendPreset]
        : [];

  const info = params.publicBusinessInfo || {};
  const publicInfoLines = [
    info.whatsapp ? `WhatsApp: ${info.whatsapp}` : '',
    info.phone ? `Phone: ${info.phone}` : '',
    info.email ? `Public Contact Email: ${info.email}` : '',
    info.address ? `Address: ${info.address}` : '',
    info.hours ? `Opening Hours: ${info.hours}` : '',
    info.bookingUrl ? `Public Booking URL: ${info.bookingUrl}` : '',
    info.socials ? `Social Links: ${info.socials}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const colorObj = params.brandColors || {};
  const customColorRule =
    colorObj.primary || colorObj.accent || colorObj.background || colorObj.text
      ? `CUSTOM BRAND COLORS SPECIFIED BY USER (STRICTLY APPLY):
${colorObj.primary ? `- Primary Color: ${colorObj.primary}` : ''}
${colorObj.accent ? `- Accent / CTA Color: ${colorObj.accent}` : ''}
${colorObj.background ? `- Page Canvas Background: ${colorObj.background}` : ''}
${colorObj.text ? `- Primary Ink Text Color: ${colorObj.text}` : ''}`
      : 'Use attractive, harmonious, domain-appropriate brand colors as sensible defaults.';

  const modePrefs = params.integrationModes
    ? Object.entries(params.integrationModes)
        .map(([k, v]) => `- ${k}: ${v}`)
        .join('\n')
    : '';

  const backendPrompt =
    activeIntegrations.length > 0
      ? `BACKEND & INTEGRATIONS TO WIRE IN FRONTEND JS (STRICTLY ONLY THESE USER-SELECTED INTEGRATIONS):
Selected integrations: ${activeIntegrations.join(', ')}.
${modePrefs ? `User's Chosen Delivery Modes:\n${modePrefs}\n` : ''}
1. Include a global configuration object:
   window.SITE_BACKEND_CONFIG = {
     apiBaseUrl: '',
     endpoints: {
       submit: '/api/submit',
       booking: '/api/bookings',
       checkout: '/api/checkout',
     },
     integrations: ${JSON.stringify(activeIntegrations)},
     modes: ${JSON.stringify(params.integrationModes || {})}
   };
2. Wire ONLY the selected integration forms & buttons cleanly:
   - Contact/Inquiry forms: If contact_delivery is "whatsapp_prefill", build a crisp wa.me/${(info.whatsapp || info.phone || '').replace(/[^\d]/g, '') || '15550192834'}?text=... launch + inline confirmation; otherwise POST JSON to (window.SITE_BACKEND_CONFIG.apiBaseUrl + '/api/submit') with graceful preview fallback confirmation.
   - Booking forms (if booking_cal selected): honor booking_flow choice (onsite slot picker / whatsapp_booking / external link).
   - Never expose private API secret inputs in public HTML forms.`
      : `NO BACKEND SELECTED (STRICT RULE):
Do NOT inject fake backend API endpoints, Stripe checkouts, or unrequested server integrations. Wire contact/inquiry forms cleanly using client-side validation + instant confirmation state inside the page (or direct WhatsApp link ONLY if public WhatsApp number was provided).`;

  const freeQuotePrompt = params.includeFreeQuoteSection
    ? `FREE INSTANT QUOTE & VALUE SECTION: Include an interactive #quote ("Free Quote & Estimate") section/calculator where visitors pick service package + add-ons/urgency, immediately see a transparent estimated price range, AND read a crystal-clear value breakdown.`
    : '';

  const stackHint =
    params.codeStack === 'tailwind'
      ? 'CODE STACK HINT: Use clean Tailwind-style utility tokens inside your embedded stylesheet and crisp semantic HTML5 so the ZIP exports cleanly.'
      : params.codeStack === 'php_multi'
        ? 'CODE STACK HINT: Structure each <section class="page-view" data-page="..."> cleanly with self-contained markup so the ZIP exporter cleanly splits them into multi-page PHP templates (header.php / footer.php).'
        : params.codeStack === 'react_vite'
          ? 'CODE STACK HINT: Structure each <section class="page-view" data-page="..."> with modular semantic components so the ZIP exporter cleanly scaffolds a React + Vite multi-page app.'
          : 'CODE STACK HINT: Clean HTML5 + modern CSS Grid/Flexbox + vanilla JS.';

  const textPrompt = `
Build an extraordinarily high-craft, sleek, content-rich, production-grade website that STRICTLY follows the User's Prompt & Selections.

AUTO-FILL CONTENT RULE (VERY IMPORTANT):
Wherever the user did NOT supply specific details (offerings, menu/services, pricing packages, quality guarantees, team members, opening hours, client reviews, FAQs, or neighborhood address), proactively author rich, realistic, concrete domain-specific copy and harmless realistic sample details tailored to "${params.name}" and its niche so NO section or page looks empty, sparse, or placeholder-thin! Never add unrequested backends or mention AI.

Project Name / Brand: ${params.name}
User Prompt & Vision (OBEY FAITHFULLY):
${params.prompt}

${stackHint}

Page Architecture:
${pageStructureRule}

Language Direction:
${langRule}

Design System & Visual Direction:
${params.styleInstruction}
${customColorRule}

Architectural Approach:
${params.architecturalAngle}

${publicInfoLines ? `Public Non-Secret Business Info Provided (USE THESE REAL VALUES IN HEADER/CONTACT/WHATSAPP/MAPS):\n${publicInfoLines}\n` : 'Public Contact Info Not Supplied: Auto-fill realistic harmless sample local address, opening hours (Mon–Sat), sample email & phone cleanly in the Visit/Footer/Contact sections so the site looks complete and realistic.'}

${imageMapPrompt}

${backendPrompt}

${freeQuotePrompt}

${params.leadContext ? `Business / Client Data:\n${params.leadContext}\n` : ''}
${params.researchSummary ? `Live Market Research Context:\n${params.researchSummary}\n` : ''}
${params.inspirationSummary ? `Inspiration Reference Websites (match aesthetic cadence without copying brand names):\n${params.inspirationSummary}\n` : ''}

STRICT DESIGN & ENGINEERING RULES (480–820 lines sleek, dense HTML/CSS/JS):
1. Output ONLY raw HTML starting with <!DOCTYPE html> and ending with </html>. No markdown backticks or commentary.
2. NEVER output <iframe ...>, NEVER use href="/", href="/about", or broken relative links. Every internal navigation link MUST use hash anchors (#home, #services, etc.) OR data-page matching your [data-page] sections.
3. Every button, filter tab, interactive estimator, accordion (<details>), service modal/drawer, mobile hamburger toggle, and form MUST actually work smoothly in JavaScript with visible state updates.
4. Import Google Fonts cleanly in <head>. Include smooth CSS page transitions (@keyframes pageFadeSlide) and sleek hover elevations. Keep spacing balanced (zero giant blank vertical voids!).
5. Visual Craft:
   - Single-row 3-zone header: Brand wordmark | concise nowrap page links | 1 Primary CTA button.
   - Asymmetric high-impact Hero with authentic photography/visual, bold headline (clamp(2.25rem, 5vw, 4.25rem)), concise subheadline, proof bullets, and working CTA buttons.
   - Clean multi-column Footer (brand summary + quick page links + featured offerings + hours/location).
   - 100% responsive CSS Grid/Flexbox across Desktop, Tablet, and Mobile with zero horizontal overflow.
   - Zero "Lorem ipsum", zero watermarks, zero status dots next to headings, and zero thick border-l-4 bars.
`;

  const contents: Array<
    string | { inlineData: { mimeType: string; data: string } } | { text: string }
  > = [textPrompt];
  for (const img of params.namedImages.slice(0, 6)) {
    contents.push({ text: `Reference for {{IMG_${params.namedImages.indexOf(img) + 1}}} ("${img.label}", role=${img.role}):` });
    contents.push(parseImagePart(img.url));
  }

  const res = await generateWithRetryAndFallback(
    params.ai,
    (m) => ({
      model: m,
      contents,
      config: buildModelConfig(m, {
        systemInstruction:
          'You are an award-winning creative director and senior frontend engineer. Craft visually extraordinary, richly detailed, multi-page responsive websites strictly faithful to the user prompt, colors, public info, pages, and selected integrations. Output ONLY raw HTML starting with <!DOCTYPE html>.',
      }),
    }),
    48000,
    params.model
  );

  const rawHtml = stripHtmlCodeFences(res.text ?? '');
  if (!/<html|<body|<!doctype/i.test(rawHtml)) {
    throw new Error('Studio builder returned invalid HTML structure.');
  }
  const withImages = resolveNamedImageTokens(rawHtml, params.namedImages);
  return sanitizeHtmlForStudioPreview(withImages);
}

export async function generateStudioWebsite(params: {
  name: string;
  prompt: string;
  designStyle?: DesignLanguageId | 'custom';
  mode?: 'single' | 'arena';
  pageStructure?: 'single' | 'multipage';
  customPages?: string[];
  codeStack?: CodeStackId;
  targetLanguage?: string;
  brandColors?: BrandColorsConfig;
  publicBusinessInfo?: PublicBusinessInfo;
  integrationModes?: Record<string, string>;
  backendPreset?: string;
  backendIntegrations?: string[];
  includeFreeQuoteSection?: boolean;
  customDomain?: string;
  inspirationUrls?: string[];
  attachedImages?: string[];
  namedImages?: NamedBuilderImage[];
  leadData?: Partial<Lead>;
  apiKey?: string;
}): Promise<{
  html: string;
  variantBHtml?: string;
  engineLabel: string;
  researchSummary?: string;
  backendGuide?: BackendGuideData;
}> {
  const ai = getClient(params.apiKey);
  const styleId = params.designStyle || 'neo_brutal';
  const styleSpec =
    styleId !== 'custom' && styleId in DESIGN_LANGUAGES
      ? DESIGN_LANGUAGES[styleId]
      : null;

  const styleInstruction =
    styleId === 'neo_brutal'
      ? 'Neo-Brutal Pop aesthetic: Deep forest emerald (#04170F / #0A3D2A) hero & contrast sections, electric yellow (#FFD400) CTA buttons & rotated badges, warm off-white (#FFFDF2) 32px subtle graph-grid canvas, thick 3px solid #000000 ink borders, hard 6px 6px 0 #000000 offset box-shadows, bold Anton display headlines paired with crisp Plus Jakarta Sans body.'
      : styleSpec
        ? `${styleSpec.name}: ${styleSpec.description} | Font pair: ${styleSpec.fontPair.heading} & ${styleSpec.fontPair.body}. Recipe hints: ${styleSpec.cssRecipes.surface}`
        : 'Follow the exact visual style, typography, and color system described in the User Prompt and Custom Brand Colors.';

  const lead = params.leadData;
  const leadContext = lead?.name
    ? [
        `Business: ${lead.name}`,
        lead.category ? `Category: ${lead.category}` : '',
        lead.city ? `Location: ${lead.city}` : '',
        lead.address ? `Address: ${lead.address}` : '',
        lead.phone ? `Phone: ${lead.phone}` : '',
        lead.email ? `Email: ${lead.email}` : '',
        lead.website ? `Existing Website: ${lead.website}` : '',
        lead.socials?.facebook ? `Facebook: ${lead.socials.facebook}` : '',
        lead.socials?.instagram ? `Instagram: ${lead.socials.instagram}` : '',
        lead.socials?.tiktok ? `TikTok: ${lead.socials.tiktok}` : '',
      ]
        .filter(Boolean)
        .join('\n')
    : '';

  const withQuickCap = <T,>(p: Promise<T>, fallback: T, ms = 4500): Promise<T> =>
    Promise.race([
      p.catch(() => fallback),
      new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
    ]);

  const backendPromise = generateBackendHostingBlueprint({
    name: params.name,
    prompt: params.prompt,
    backendPreset: params.backendPreset || 'static',
    backendIntegrations: params.backendIntegrations,
    integrationModes: params.integrationModes,
    publicBusinessInfo: params.publicBusinessInfo,
    pageStructure: params.pageStructure,
    apiKey: params.apiKey,
  });

  const [inspirationRes, researchRes] = await Promise.all([
    withQuickCap(analyzeInspirationUrls(params.inspirationUrls), {
      summary: '',
      navPatterns: [],
      headings: [],
      sources: [],
    }),
    withQuickCap(
      researchBusinessOnline({
        name: params.name,
        category: lead?.category || params.prompt.slice(0, 80),
        city: lead?.city || '',
        website: lead?.website,
        customPrompt: params.prompt,
        skipGeminiGrounding: true,
        apiKey: params.apiKey,
      }),
      { summary: '', highlights: [], sources: [] }
    ),
  ]);

  const namedImages = normalizeNamedBuilderImages(
    params.namedImages,
    params.attachedImages
  );
  const mode = params.mode || 'arena';

  const primaryPromise = generateSingleStudioArchitecture({
    ai,
    model: PRIMARY_MODEL,
    name: params.name,
    prompt: params.prompt,
    styleInstruction,
    inspirationSummary: inspirationRes.summary,
    researchSummary: researchRes.summary,
    leadContext,
    namedImages,
    pageStructure: params.pageStructure,
    customPages: params.customPages,
    codeStack: params.codeStack,
    targetLanguage: params.targetLanguage,
    brandColors: params.brandColors,
    publicBusinessInfo: params.publicBusinessInfo,
    integrationModes: params.integrationModes,
    backendPreset: params.backendPreset,
    backendIntegrations: params.backendIntegrations,
    includeFreeQuoteSection: params.includeFreeQuoteSection,
    architecturalAngle:
      'Architecture A (Editorial Bento Showcase): Asymmetric hero split, crisp metrics strip, varied-span Bento capabilities showcase, transparent pricing/quote section, verified client proof, interactive FAQ accordion & inquiry section.',
  });

  if (mode === 'single') {
    const [rawHtml, backendGuide] = await Promise.all([primaryPromise, backendPromise]);
    return {
      html: injectCustomDomainMeta(rawHtml, params.customDomain),
      engineLabel: 'Single Studio Build',
      researchSummary: researchRes.summary,
      backendGuide,
    };
  }

  const arenaSecondaryPromise = (async () => {
    await new Promise((r) => setTimeout(r, 200));
    try {
      return await generateSingleStudioArchitecture({
        ai,
        model: FALLBACK_MODEL,
        name: params.name,
        prompt: params.prompt,
        styleInstruction,
        inspirationSummary: inspirationRes.summary,
        researchSummary: researchRes.summary,
        leadContext,
        namedImages,
        pageStructure: params.pageStructure,
        customPages: params.customPages,
        codeStack: params.codeStack,
        targetLanguage: params.targetLanguage,
        brandColors: params.brandColors,
        publicBusinessInfo: params.publicBusinessInfo,
        integrationModes: params.integrationModes,
        backendPreset: params.backendPreset,
        backendIntegrations: params.backendIntegrations,
        includeFreeQuoteSection: params.includeFreeQuoteSection,
        architecturalAngle:
          'Architecture B (Bold Magazine Contrast & Timeline): High-impact full-width display header, numbered editorial service chapters (01-06), visual showcase band, interactive estimator/process timeline, and anchored inquiry dock.',
      });
    } catch {
      return undefined;
    }
  })();

  const [settledA, settledB, backendGuide] = await Promise.all([
    primaryPromise.then(
      (value) => ({ status: 'fulfilled' as const, value }),
      (reason) => ({ status: 'rejected' as const, reason })
    ),
    arenaSecondaryPromise.then(
      (value) => ({ status: 'fulfilled' as const, value }),
      (reason) => ({ status: 'rejected' as const, reason })
    ),
    backendPromise,
  ]);

  const htmlA = settledA.status === 'fulfilled' ? settledA.value : undefined;
  const htmlB = settledB.status === 'fulfilled' ? settledB.value : undefined;

  if (!htmlA && !htmlB) {
    throw settledA.status === 'rejected'
      ? settledA.reason
      : new Error('Unable to generate website right now. Please try again.');
  }

  return {
    html: injectCustomDomainMeta((htmlA || htmlB)!, params.customDomain),
    variantBHtml:
      htmlA && htmlB ? injectCustomDomainMeta(htmlB, params.customDomain) : undefined,
    engineLabel: 'Dual-Architecture Studio',
    researchSummary: researchRes.summary,
    backendGuide,
  };
}

export async function editStudioWebsite(params: {
  currentHtml: string;
  instruction: string;
  pageStructure?: 'single' | 'multipage';
  customPages?: string[];
  brandColors?: BrandColorsConfig;
  publicBusinessInfo?: PublicBusinessInfo;
  backendIntegrations?: string[];
  customDomain?: string;
  attachedImages?: string[];
  namedImages?: NamedBuilderImage[];
  targetLanguage?: string;
  apiKey?: string;
}): Promise<{ html: string; summary: string }> {
  const ai = getClient(params.apiKey);
  const namedImages = normalizeNamedBuilderImages(
    params.namedImages,
    params.attachedImages
  );

  const imageInstruction =
    namedImages.length > 0
      ? `\nATTACHED NAMED IMAGES (place using exact {{IMG_n}} tokens where requested by label/role):\n${namedImages
          .map(
            (img, i) =>
              `- src="{{IMG_${i + 1}}}" -> Role: [${img.role.toUpperCase()}] | Label: "${img.label}"`
          )
          .join('\n')}`
      : '';

  const langInstruction =
    params.targetLanguage && params.targetLanguage !== 'auto'
      ? `\nEnsure all newly added or translated content is written fluently in language "${params.targetLanguage}".`
      : '';

  const pagesNote =
    params.customPages && params.customPages.length > 0
      ? `\nKeep or include these requested pages: ${params.customPages.join(', ')}.`
      : '';

  const structureInstruction =
    params.pageStructure === 'multipage'
      ? '\nMaintain or adapt the client-side multi-page routing structure with data-page attributes, hash router, and "Back to Home" breadcrumb buttons.'
      : '';

  const publicInfoNote = params.publicBusinessInfo
    ? `\nPublic business contact info available: ${JSON.stringify(params.publicBusinessInfo)}`
    : '';

  const textPrompt = `
Apply this requested website modification carefully to the existing HTML file while preserving all working navigation, responsiveness, styling integrity, and unrelated sections unless asked to change them.

Requested Changes / Feedback:
"${params.instruction}"
${imageInstruction}${langInstruction}${structureInstruction}${pagesNote}${publicInfoNote}

Existing Complete HTML:
${params.currentHtml.slice(0, 95000)}

RULES:
1. First line MUST be an HTML comment summarizing your edit: <!-- EDIT_SUMMARY: one crisp sentence -->
2. Immediately after, return the COMPLETE updated HTML document from <!DOCTYPE html> to </html>. Never use href="/" or <iframe ...> tags, and keep all internal links using hash anchors (#home, #services, #about, #quote, #contact, etc.).
`;

  const contents: Array<
    string | { inlineData: { mimeType: string; data: string } } | { text: string }
  > = [textPrompt];
  for (const img of namedImages.slice(0, 4)) {
    contents.push({ text: `Visual reference for {{IMG_${namedImages.indexOf(img) + 1}}} ("${img.label}", role=${img.role}):` });
    contents.push(parseImagePart(img.url));
  }

  const res = await generateWithRetryAndFallback(
    ai,
    (model) => ({
      model,
      contents,
      config: buildModelConfig(model, {
        systemInstruction:
          'Senior web developer applying surgical, complete live edits to an HTML5/CSS/JS site. Return ONLY the <!-- EDIT_SUMMARY: ... --> comment followed by raw HTML.',
      }),
    }),
    46000
  );

  const rawText = stripHtmlCodeFences(res.text ?? '');
  const summaryMatch = rawText.match(/<!--\s*EDIT_SUMMARY:\s*([\s\S]*?)-->/i);
  const summary = summaryMatch
    ? summaryMatch[1].trim()
    : 'Applied your requested design and copy updates.';
  const updatedHtml = rawText
    .replace(/<!--\s*EDIT_SUMMARY:[\s\S]*?-->\s*/i, '')
    .trim();

  if (!/<html|<body|<!doctype/i.test(updatedHtml)) {
    throw new Error('Could not apply edit cleanly — invalid HTML returned.');
  }

  const resolvedImages = resolveNamedImageTokens(updatedHtml, namedImages);
  const sanitized = sanitizeHtmlForStudioPreview(resolvedImages);

  return {
    html: injectCustomDomainMeta(sanitized, params.customDomain),
    summary,
  };
}

export async function generateQuoteAndValueCoach(params: {
  businessName?: string;
  businessType?: string;
  city?: string;
  currency?: string;
  budgetTarget?: string;
  vocabularyLevel?: string;
  developerTargetPrice?: string;
  scopeItems?: string[];
  customDeliverables?: string[];
  clientMessage?: string;
  attachments?: CoachAttachment[];
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  leadContext?: string;
  myName?: string;
  agencyName?: string;
  apiKey?: string;
}): Promise<QuoteProposalStructured> {
  const ai = getClient(params.apiKey);
  const agency = params.agencyName || 'PrimeWeb Designs';
  const myName = params.myName || 'Joseph';
  const currency = (params.currency || 'USD ($)').trim();
  const vocabLevel = params.vocabularyLevel || 'Simple & Beginner-Friendly';
  const targetPrice = params.developerTargetPrice?.trim();

  const allScopes = [
    ...(params.scopeItems || []),
    ...(params.customDeliverables || []),
  ];
  const scopeList =
    allScopes.length > 0
      ? allScopes.join(', ')
      : 'Conversion-focused mobile-first website, direct WhatsApp/call capture, local SEO setup';

  const historyTranscript =
    params.history && params.history.length > 0
      ? `\nPrevious turns in this client quote thread:\n${params.history
          .slice(-8)
          .map((h) => `${h.role === 'user' ? 'User' : 'Advisor'}: ${h.text}`)
          .join('\n')}\n`
      : '';

  const prompt = `
You are helping ${myName} (${agency}) build an airtight, transparent client quote AND persuasively explain to the business owner why a custom website is worth that price in real revenue terms.

Client Business: ${params.businessName || 'Local Business'} (${params.businessType || 'local service'})${params.city ? ` in ${params.city}` : ''}
${params.leadContext ? `CRM Lead Snapshot:\n${params.leadContext}\n` : ''}Requested Currency: ${currency}
Vocabulary / Tone Level: ${vocabLevel} (Ensure explanations, line items, and pitches match this tone level so the client finds it extremely easy to understand and digest).
Developer's Target / Anchor Price: ${targetPrice ? `${targetPrice} (Strictly anchor around or justify this exact price point)` : 'Recommend fair market pricing for this business based on internet search grounding'}
Requested Scope & Custom Deliverables: ${scopeList}
${historyTranscript}
User's Current Request / Client Objection / Scenario:
"${(params.clientMessage || '').trim() || 'Build an itemized quote and persuasive value breakdown explaining why the website costs this much and how it pays for itself.'}"

Instructions:
1. Search the web/maps/social media for "${params.businessName || ''} ${params.city || ''} ${params.businessType || ''}" to evaluate their market position (local vs national, budget vs luxury/expensive).
2. Populate "marketResearchSummary" (1-2 sentences on what online/map/social presence reveals) and "recommendedPricingRange" (e.g. "${currency}800 – ${currency}1,500").
3. Populate "expenseBreakdown": A detailed itemized expense table of website production costs (e.g., Domain Registration & DNS, Secure Hosting & SSL, Custom UI/UX Design & Development, Local SEO Optimization, Ongoing Maintenance & Security) with categories, amounts in ${currency}, and notes so the client knows their money was used well.
4. Calculate itemized quote deliverables ("lineItems": 4-6 clear deliverables with scope + price in ${currency}, plus "recommendedTotal", "paymentTerms" e.g. 50% deposit / 50% launch, and "deliveryTimeline").
5. Write "whyItCostsThisMuch": 4-5 clear, convincing arguments matched to vocabulary level "${vocabLevel}".
6. Write "roiMath", "whatsappPitch", "emailPitch", and "objectionHandlers".
`;

  const contents: Array<
    string | { inlineData: { mimeType: string; data: string } } | { text: string }
  > = [prompt];

  for (const att of (params.attachments || []).slice(0, 6)) {
    contents.push(...parseCoachAttachmentParts(att));
  }

  const response = await generateWithRetryAndFallback(
    ai,
    (model) => ({
      model,
      contents,
      config: buildModelConfig(model, {
        systemInstruction:
          'Senior web agency pricing strategist and consultative closer. Make complex web engineering value crystal-clear, honest, ROI-driven, and persuasive for small-business owners.',
        tools: [{ googleSearch: {} }],
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            chatTitle: { type: Type.STRING },
            projectSummary: { type: Type.STRING },
            currency: { type: Type.STRING },
            recommendedTotal: { type: Type.STRING },
            paymentTerms: { type: Type.STRING },
            deliveryTimeline: { type: Type.STRING },
            vocabularyLevel: { type: Type.STRING },
            marketResearchSummary: { type: Type.STRING },
            recommendedPricingRange: { type: Type.STRING },
            expenseBreakdown: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  expense: { type: Type.STRING },
                  category: { type: Type.STRING },
                  amount: { type: Type.STRING },
                  note: { type: Type.STRING },
                },
                required: ['expense', 'category', 'amount', 'note'],
              },
            },
            lineItems: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  item: { type: Type.STRING },
                  scope: { type: Type.STRING },
                  investment: { type: Type.STRING },
                },
                required: ['item', 'scope', 'investment'],
              },
            },
            whyItCostsThisMuch: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            roiMath: { type: Type.STRING },
            whatsappPitch: { type: Type.STRING },
            emailPitch: { type: Type.STRING },
            objectionHandlers: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  objection: { type: Type.STRING },
                  convincingResponse: { type: Type.STRING },
                },
                required: ['objection', 'convincingResponse'],
              },
            },
          },
          required: [
            'chatTitle',
            'projectSummary',
            'currency',
            'recommendedTotal',
            'paymentTerms',
            'deliveryTimeline',
            'marketResearchSummary',
            'recommendedPricingRange',
            'expenseBreakdown',
            'lineItems',
            'whyItCostsThisMuch',
            'roiMath',
            'whatsappPitch',
            'emailPitch',
            'objectionHandlers',
          ],
        },
      }),
    }),
    26000
  );

  const parsed = JSON.parse((response.text ?? '{}').trim()) as QuoteProposalStructured;
  return {
    chatTitle: parsed.chatTitle || `${params.businessName || 'Client'} Quote`,
    projectSummary: parsed.projectSummary || 'Custom Conversion Website Proposal',
    currency: parsed.currency || currency,
    recommendedTotal: targetPrice || parsed.recommendedTotal || params.budgetTarget || '$950',
    paymentTerms: parsed.paymentTerms || '50% to begin, 50% upon launch approval',
    deliveryTimeline: parsed.deliveryTimeline || '7–10 business days',
    vocabularyLevel: vocabLevel,
    marketResearchSummary:
      parsed.marketResearchSummary ||
      'Analyzed local market position, digital presence, and service tier.',
    recommendedPricingRange: parsed.recommendedPricingRange || `${currency}750 – ${currency}1,450`,
    expenseBreakdown: Array.isArray(parsed.expenseBreakdown) ? parsed.expenseBreakdown : [],
    lineItems: Array.isArray(parsed.lineItems) ? parsed.lineItems : [],
    whyItCostsThisMuch: Array.isArray(parsed.whyItCostsThisMuch)
      ? parsed.whyItCostsThisMuch
      : [],
    roiMath: parsed.roiMath || '',
    whatsappPitch: parsed.whatsappPitch || '',
    emailPitch: parsed.emailPitch || '',
    objectionHandlers: Array.isArray(parsed.objectionHandlers)
      ? parsed.objectionHandlers
      : [],
  };
}

export async function generateAiSwotAnalysis(params: {
  lead: Partial<Lead>;
  apiKey?: string;
}): Promise<LeadSwotSummary> {
  const ai = getClient(params.apiKey);
  const { lead } = params;
  const waCheck =
    lead.whatsappCheck ||
    checkPhoneWhatsApp({
      phone: lead.phone,
      whatsappTagOrUrl: lead.socials?.whatsapp,
      countryCode: lead.countryCode,
    });

  const prompt = `
Analyze ONLY the real fetched search & audit data below for "${lead.name}" (${lead.category || lead.niche} in ${lead.city || 'town'}) and produce a sharp B2B web design & digital growth SWOT analysis.
NEVER invent fake numbers, fake reviews, or unverified facts.

Fetched Business Data:
- Category / Niche: ${lead.category || lead.niche || 'Local Business'}
- City / Address: ${lead.address || lead.city || 'Not listed'}
- Website: ${lead.website || 'NONE (no standalone website)'}
- Website Status: ${lead.websiteStatus || 'unknown'}
- Phone: ${lead.phone || 'None'} (Line / WhatsApp Check: ${waCheck.status} — ${waCheck.reason})
- Email: ${lead.email || 'None'}
- Opening Hours: ${lead.openingHours || 'Not listed'}
- Google Rating / Reviews: ${typeof lead.rating === 'number' ? `${lead.rating}/5 (${lead.reviewCount || 0} reviews)` : 'Not fetched'}
- Socials: Facebook=${lead.socials?.facebook || 'None'}, Instagram=${lead.socials?.instagram || 'None'}, TikTok=${lead.socials?.tiktok || 'None'}
- Live Audit Summary: ${
    lead.audit
      ? `Reachable=${lead.audit.reachable}, HTTPS=${lead.audit.https}, MobileViewport=${lead.audit.hasViewportMeta}, ResponseMs=${lead.audit.responseTimeMs || 'N/A'}, Copyright=${lead.audit.copyrightYear || 'N/A'}, Issues: ${lead.audit.issues.join('; ')}`
      : 'No technical audit run yet'
  }

Return strict JSON:
- headline: 1 crisp sentence summarizing their digital position & pitch angle
- strengths: 3 concise bullet strings strictly from observed positive signals above
- weaknesses: 3 concise bullet strings strictly from real digital/contact/audit gaps
- opportunities: 3 concrete website, local SEO, or direct-channel outreach actions
- threats: 3 market/competitive risks facing this business
`;

  const response = await generateWithRetryAndFallback(ai, (model) => ({
    model,
    contents: prompt,
    config: buildModelConfig(model, {
      systemInstruction:
        'Digital agency analyst writing concise, factual SWOT insights purely from observed business records.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          headline: { type: Type.STRING },
          strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
          weaknesses: { type: Type.ARRAY, items: { type: Type.STRING } },
          opportunities: { type: Type.ARRAY, items: { type: Type.STRING } },
          threats: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['headline', 'strengths', 'weaknesses', 'opportunities', 'threats'],
      },
    }),
  }));

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    headline?: string;
    strengths?: string[];
    weaknesses?: string[];
    opportunities?: string[];
    threats?: string[];
  };

  return {
    headline: parsed.headline || `SWOT overview for ${lead.name || 'business'}`,
    strengths: (parsed.strengths || []).slice(0, 4),
    weaknesses: (parsed.weaknesses || []).slice(0, 4),
    opportunities: (parsed.opportunities || []).slice(0, 4),
    threats: (parsed.threats || []).slice(0, 4),
    source: 'ai',
    generatedAt: Date.now(),
  };
}

