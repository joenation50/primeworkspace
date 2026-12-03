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
const FREE_TIER_MODELS = [PRIMARY_MODEL, FALLBACK_MODEL] as const;

let runtimeExtraKeys: string[] = [];
const keyModelCooldownUntil = new Map<string, number>();
const clientByKeyCache = new Map<string, GoogleGenAI>();
const clientToApiKey = new WeakMap<GoogleGenAI, string>();

/**
 * Allows Cloudflare Workers / serverless handlers to register primary + backup free-tier keys
 * (GEMINI_API_KEY, GEMINI_API_KEYS, GEMINI_API_KEY_2..GEMINI_API_KEY_5) per request.
 */
export function configureRuntimeGeminiEnv(
  envLike?: Record<string, unknown>
): void {
  if (!envLike) return;
  const collected: string[] = [];
  const pushVal = (v: unknown) => {
    if (typeof v !== 'string') return;
    for (const part of v.split(/[\s,;]+/)) {
      const clean = part.trim();
      if (clean && clean !== 'MY_GEMINI_API_KEY' && !collected.includes(clean)) {
        collected.push(clean);
      }
    }
  };
  pushVal(envLike.GEMINI_API_KEY);
  pushVal(envLike.GEMINI_API_KEYS);
  for (let i = 2; i <= 5; i++) {
    pushVal(envLike[`GEMINI_API_KEY_${i}`]);
  }
  if (collected.length > 0) {
    runtimeExtraKeys = collected;
  }
}

function getEnvApiKeyPool(explicitApiKey?: string): string[] {
  const pool: string[] = [];
  const pushVal = (v?: string) => {
    if (!v) return;
    for (const part of v.split(/[\s,;]+/)) {
      const clean = part.trim();
      if (clean && clean !== 'MY_GEMINI_API_KEY' && !pool.includes(clean)) {
        pool.push(clean);
      }
    }
  };
  pushVal(explicitApiKey);
  if (typeof process !== 'undefined' && process.env) {
    pushVal(process.env.GEMINI_API_KEY);
    pushVal(process.env.GEMINI_API_KEYS);
    for (let i = 2; i <= 5; i++) {
      pushVal(process.env[`GEMINI_API_KEY_${i}`]);
    }
  }
  for (const k of runtimeExtraKeys) {
    if (!pool.includes(k)) pool.push(k);
  }
  return pool;
}

function readEnvGeminiKey(): string | undefined {
  return getEnvApiKeyPool()[0];
}

function createClientForKey(apiKey: string): GoogleGenAI {
  const cached = clientByKeyCache.get(apiKey);
  if (cached) return cached;
  const client = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
      // Disable SDK's 5-attempt exponential-backoff loop (up to 60s/retry) so our own
      // fast fallback across keys & free-tier models completes promptly.
      retryOptions: {
        attempts: 1,
      },
    },
  });
  clientByKeyCache.set(apiKey, client);
  clientToApiKey.set(client, apiKey);
  return client;
}

function isKeyModelOnCooldown(apiKey: string, model: string): boolean {
  const until = keyModelCooldownUntil.get(`${apiKey}:${model}`) || 0;
  return Date.now() < until;
}

function markKeyModelCooldown(apiKey: string, model: string, msg: string): void {
  const duration = isHardQuotaExhausted(msg) ? 5 * 60_000 : 65_000;
  keyModelCooldownUntil.set(`${apiKey}:${model}`, Date.now() + duration);
}

function getClient(explicitApiKey?: string): GoogleGenAI {
  const pool = getEnvApiKeyPool(explicitApiKey);
  if (pool.length === 0) {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets.');
  }
  // Pick first key whose primary model isn't on cooldown, otherwise first key
  const healthyKey =
    pool.find((k) => !isKeyModelOnCooldown(k, PRIMARY_MODEL)) ||
    pool.find((k) => !isKeyModelOnCooldown(k, FALLBACK_MODEL)) ||
    pool[0];
  return createClientForKey(healthyKey);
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

  if (code === 401 || code === 403 || /API_KEY_INVALID|API key not valid|PERMISSION_DENIED/i.test(raw)) {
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
    // ThinkingLevel.MINIMAL is only valid on gemini-3.1-flash-lite and returns 400 on gemini-4-hydrogen.
    const safeLevel =
      thinkingLevel === ThinkingLevel.MINIMAL ? ThinkingLevel.LOW : thinkingLevel;
    return {
      ...baseConfig,
      ...(hasTools ? {} : { thinkingConfig: { thinkingLevel: safeLevel } }),
    };
  }
  return baseConfig;
}

function isHardQuotaExhausted(msg: string): boolean {
  return /exceeded your current quota|plan and billing details|limit:\s*0/i.test(msg);
}

async function runGenerateWithAbort(
  ai: GoogleGenAI,
  params: GenerateContentParameters,
  timeoutMs: number
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const nextParams: GenerateContentParameters = {
      ...params,
      config: {
        ...(params.config || {}),
        abortSignal: controller.signal,
      },
    };
    return await Promise.race([
      ai.models.generateContent(nextParams),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error('Gemini request timed out. Please try again.'));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function generateWithRetryAndFallback(
  ai: GoogleGenAI,
  buildParams: (model: string) => GenerateContentParameters,
  fastFirstTimeoutMs = 9500,
  preferredModel: string = PRIMARY_MODEL
) {
  const secondaryModel =
    preferredModel === PRIMARY_MODEL ? FALLBACK_MODEL : PRIMARY_MODEL;
  const primaryKey = clientToApiKey.get(ai);
  const pool = getEnvApiKeyPool(primaryKey);

  // Build ranked queue across configured API keys + free-tier models:
  // 1. Healthy key(s) on preferred free-tier model
  // 2. Healthy key(s) on secondary free-tier model (e.g. gemini-3.1-flash-lite)
  // Capped at 3 fast attempts so we fail over smoothly without hanging.
  type AttemptSpec = { client: GoogleGenAI; apiKey?: string; model: string; timeoutMs: number };
  const attempts: AttemptSpec[] = [];
  const seenPairs = new Set<string>();

  const pushAttempt = (apiKey: string | undefined, model: string, timeoutMs: number) => {
    const kId = apiKey || 'default';
    const pairKey = `${kId}:${model}`;
    if (seenPairs.has(pairKey)) return;
    seenPairs.add(pairKey);
    attempts.push({
      client: apiKey ? createClientForKey(apiKey) : ai,
      apiKey,
      model,
      timeoutMs,
    });
  };

  const modelsOrder = [preferredModel, secondaryModel].filter((m) =>
    (FREE_TIER_MODELS as readonly string[]).includes(m) || m === preferredModel
  );

  for (const model of modelsOrder) {
    const tMs = model === preferredModel ? fastFirstTimeoutMs : Math.max(fastFirstTimeoutMs, 11000);
    for (const k of pool) {
      if (!isKeyModelOnCooldown(k, model)) {
        pushAttempt(k, model, tMs);
      }
    }
  }
  // Ensure at least primary/fallback attempts exist even if every key is cooling down
  if (attempts.length === 0) {
    pushAttempt(primaryKey, preferredModel, fastFirstTimeoutMs);
    pushAttempt(primaryKey, secondaryModel, Math.max(fastFirstTimeoutMs, 11000));
  } else if (attempts.length === 1 && pool.length === 1) {
    pushAttempt(pool[0], secondaryModel, Math.max(fastFirstTimeoutMs, 11000));
  }

  const cappedAttempts = attempts.slice(0, 3);
  let lastErr: unknown = null;

  for (let i = 0; i < cappedAttempts.length; i++) {
    const { client, apiKey, model, timeoutMs } = cappedAttempts[i];
    try {
      return await runGenerateWithAbort(client, buildParams(model), timeoutMs);
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isAuthError = /401|403|API_KEY_INVALID|API key not valid|PERMISSION_DENIED/i.test(msg);
      const isQuotaHit =
        msg.includes('429') ||
        msg.includes('RESOURCE_EXHAUSTED') ||
        /rate limit|quota/i.test(msg);

      if ((isQuotaHit || isAuthError) && apiKey) {
        markKeyModelCooldown(apiKey, model, msg);
      }

      const isTransientOrModelIssue =
        (!isAuthError || pool.length > 1) &&
        (isQuotaHit ||
          /404|NOT_FOUND|is no longer available|INVALID_ARGUMENT|400|503|UNAVAILABLE|high demand|overloaded|timed out|abort/i.test(
            msg
          ));

      if (isTransientOrModelIssue && i < cappedAttempts.length - 1) {
        await new Promise((r) => setTimeout(r, isQuotaHit ? 150 : 100));
        continue;
      }
      throw extractFriendlyGeminiError(lastErr);
    }
  }
  throw extractFriendlyGeminiError(lastErr);
}

function safeParseJson<T>(raw?: string, label = 'AI JSON response'): T {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) {
    throw new Error(`${label} was empty. Please try again.`);
  }
  const stripped = trimmed
    .replace(/^```(?:json)?\s*\n?/i, '')
    .replace(/\n?```$/i, '')
    .trim();
  try {
    return JSON.parse(stripped) as T;
  } catch {
    throw new Error(`${label} returned malformed JSON. Please try again.`);
  }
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

  const response = await generateWithRetryAndFallback(
    ai,
    (model) => ({
      model,
      contents,
      config: buildModelConfig(
        model,
        {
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
        },
        ThinkingLevel.LOW
      ),
    }),
    9500
  );

  const parsed = safeParseJson<{ subject?: string; content?: string }>(
    response.text,
    'Outreach message generator'
  );
  if (!parsed.content?.trim()) {
    throw new Error('Outreach message generator returned empty content. Please try again.');
  }
  return {
    subject: parsed.subject || undefined,
    content: parsed.content.trim(),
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
  const timer = setTimeout(() => controller.abort(), 2400);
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
      const timer = setTimeout(() => controller.abort(), 2600);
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
  const timer = setTimeout(() => controller.abort(), 2200);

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

      const response = await runGenerateWithAbort(
        ai,
        {
          model: PRIMARY_MODEL,
          contents: queryPrompt,
          config: buildModelConfig(PRIMARY_MODEL, {
            tools: [{ googleSearch: {} }],
          }),
        },
        4800
      );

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
  const keyPool = getEnvApiKeyPool(params.apiKey);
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
    preferredModel: string,
    timeoutMs: number
  ) => {
    const fallbackModel =
      preferredModel === PRIMARY_MODEL ? FALLBACK_MODEL : PRIMARY_MODEL;
    // Try primary healthy (key, model) and at most 1 quick failover so search never lags
    const candidates: Array<{ key: string; model: string }> = [];
    for (const m of [preferredModel, fallbackModel]) {
      const healthyKey = keyPool.find((k) => !isKeyModelOnCooldown(k, m));
      if (healthyKey) candidates.push({ key: healthyKey, model: m });
    }
    let lastErr = '';
    for (const { key, model } of candidates.slice(0, 2)) {
      if (Date.now() < groundingQuotaCooldownUntil && keyPool.length === 1) {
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
        const res = await runGenerateWithAbort(
          createClientForKey(key),
          {
            model,
            contents,
            config: buildModelConfig(model, cfg),
          },
          timeoutMs
        );
        const chunks = res.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
        return { text: (res.text ?? '').trim(), chunks, err: '' };
      } catch (e) {
        lastErr = e instanceof Error ? e.message : String(e);
        if (isQuotaOrRateError(lastErr)) {
          markKeyModelCooldown(key, model, lastErr);
          if (keyPool.length <= 1) {
            recordGroundingQuotaCooldown(lastErr);
            hitQuota = true;
            break;
          }
          hitQuota = true;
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
      `Find up to 30 real, currently operating "${nicheLabel}" businesses physically located within ${radiusKm} km of ${locationLabel}${radiusKm >= 25 ? ' (including nearby towns across this radius)' : ''}. For every Google Maps place found, copy VERBATIM: exact business name, street address & city/town, phone number, website URL, rating, review count, and hours.`,
      true,
      PRIMARY_MODEL,
      5000
    );
    const places = res.chunks
      .map((c) => ({
        title: c.maps?.title || '',
        uri: c.maps?.uri || '',
      }))
      .filter((p) => p.title && p.uri);
    return { text: res.text, places };
  })();

  // Combine Web directories + Social Media discovery into 1 parallel grounded Search call for less quota & faster results
  const webAndSocialPromise = (async () => {
    const res = await runGroundedCall(
      `Search Google Web Search, local directories, and social media (Facebook, Instagram, TikTok, LinkedIn, YouTube) for real "${nicheLabel}" businesses operating in ${locationLabel}${radiusKm >= 25 ? ` (and towns within ${radiusKm} km)` : ''}. Include active businesses with or without websites. Copy ONLY explicitly observed business names, addresses, city/town, phone/WhatsApp numbers, public emails, websites, and social URLs.`,
      false,
      FALLBACK_MODEL,
      5000
    );
    const webSources = res.chunks
      .map((c) => ({
        title: c.web?.title || '',
        uri: c.web?.uri || '',
      }))
      .filter((w) => w.uri);
    return { text: res.text, webSources };
  })();

  const [mapsRes, webRes] = await Promise.all([mapsPromise, webAndSocialPromise]);
  const socialRes = { text: '', socialSources: [] as Array<{ title: string; uri: string }> };
  const quotaNote =
    hitQuota && !mapsRes.text && !webRes.text
      ? 'Google Maps & Web grounding hit its temporary rate limit — showing live OpenStreetMap, Photon & website-crawled results.'
      : undefined;

  if (
    !mapsRes.text &&
    !webRes.text &&
    mapsRes.places.length === 0
  ) {
    return { leads: [], quotaLimited: hitQuota, groundingNote: quotaNote };
  }

  const combinedEvidenceText = [
    mapsRes.places.map((p) => `${p.title} ${p.uri}`).join('\n'),
    mapsRes.text,
    webRes.webSources.map((w) => `${w.title} ${w.uri}`).join('\n'),
    webRes.text,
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
${mapsRes.text.slice(0, 6000)}

Web & Social Sources:
${webRes.webSources.map((w) => `- ${w.title}: ${w.uri}`).join('\n')}

Web & Social Media Report:
${webRes.text.slice(0, 7500)}
`;

    const extracted = await generateWithRetryAndFallback(
      ai,
      (model) => ({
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
      }),
      6000,
      FALLBACK_MODEL
    );

    const parsed = safeParseJson<{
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
    }>(extracted.text, 'Grounded business search extraction');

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
  const timer = setTimeout(() => controller.abort(), 2200);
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
    target: string,
    timeoutMs = 3200
  ): Promise<{ html: string; finalUrl: string; ok: boolean }> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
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

  const scrapeSite = async (urlToScan: string) => {
    const primaryRes = await fetchHtmlWithMeta(urlToScan, 3200);
    if (!primaryRes.ok) return;
    websiteReachable = true;
    const primary = scanHtmlForContacts(primaryRes.html, primaryRes.finalUrl);
    scrapedFb = scrapedFb || primary.fb;
    scrapedIg = scrapedIg || primary.ig;
    scrapedTt = scrapedTt || primary.tt;
    scrapedLi = scrapedLi || primary.li;
    scrapedYt = scrapedYt || primary.yt;
    scrapedWa = scrapedWa || primary.wa;
    scrapedPhone = scrapedPhone || primary.phone;
    scrapedEmail = scrapedEmail || primary.email;

    if (
      (!scrapedFb || !scrapedIg || !scrapedTt || !scrapedWa || !scrapedPhone || !scrapedEmail) &&
      primary.contactPaths.length > 0
    ) {
      const subPages = await Promise.all(
        primary.contactPaths.slice(0, 2).map((u) => fetchHtmlWithMeta(u, 2200))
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
  };

  const hasKey = Boolean(params.apiKey || readEnvGeminiKey());
  const canGroundNow = hasKey && Boolean(name) && Date.now() >= groundingQuotaCooldownUntil;
  const sources: Array<{ title: string; url: string }> = [];
  let verificationNotes = '';
  let quotaNotice: string | undefined;

  if (!hasKey) {
    quotaNotice =
      'GEMINI_API_KEY is not configured — verified via direct website HTML, OpenStreetMap tags & WhatsApp carrier lookup.';
  } else if (Date.now() < groundingQuotaCooldownUntil) {
    quotaNotice =
      'Live Google Search & Maps grounding reached its temporary rate limit — verified via direct website HTML, OpenStreetMap tags & WhatsApp carrier lookup.';
  }

  let hitQuota = false;
  let groundingErr = '';

  const ai = hasKey ? getClient(params.apiKey) : null;
  const hasCoords =
    typeof params.lead.lat === 'number' &&
    typeof params.lead.lon === 'number' &&
    (params.lead.lat !== 0 || params.lead.lon !== 0);

  // Run OSM extratags + direct homepage crawl + Google Maps grounding + combined Web/Social Search grounding IN PARALLEL!
  const [osmExtra, , mapsCheck, webSocialCheck] = await Promise.all([
    fetchOsmLookupTags(params.lead.osmId),
    existingWebsite ? scrapeSite(existingWebsite) : Promise.resolve(),
    canGroundNow && ai
      ? (async () => {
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
              const res = await runGenerateWithAbort(
                ai,
                {
                  model,
                  contents: `Verify Google Maps details for "${name}"${city ? ` in ${city}` : ''}. Report exact verbatim address, phone number, website, and Google Maps place info. Leave unfound items blank.`,
                  config: buildModelConfig(model, config),
                },
                5500
              );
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
              groundingErr = groundingErr || extractFriendlyGeminiError(e).message;
            }
          }
          return { text: '', mapsUri: '', mapsTitle: '' };
        })()
      : Promise.resolve({ text: '', mapsUri: '', mapsTitle: '' }),
    canGroundNow && ai
      ? (async () => {
          for (const model of [FALLBACK_MODEL, PRIMARY_MODEL]) {
            if (Date.now() < groundingQuotaCooldownUntil) break;
            try {
              const res = await runGenerateWithAbort(
                ai,
                {
                  model,
                  contents: `Search Google Web Search AND social media (Facebook, Instagram, TikTok, LinkedIn, YouTube) for the business "${name}"${city ? ` in ${city}` : ''}. Find their verified official website URL, public phone/WhatsApp number, public email address, street address, and exact matching social media profile URLs. Copy ONLY URLs and numbers actually observed.`,
                  config: buildModelConfig(model, {
                    tools: [{ googleSearch: {} }],
                  }),
                },
                5500
              );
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
              groundingErr = groundingErr || extractFriendlyGeminiError(e).message;
            }
          }
          return { text: '', webLinks: [] as Array<{ title: string; uri: string }> };
        })()
      : Promise.resolve({ text: '', webLinks: [] as Array<{ title: string; uri: string }> }),
  ]);

  const osmWebsite = normalizeHttpUrl(osmExtra['contact:website'] || osmExtra.website || '') || '';
  if (!existingWebsite && osmWebsite) {
    existingWebsite = osmWebsite;
    await scrapeSite(existingWebsite);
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

  if (canGroundNow && ai) {
    if (hitQuota) {
      quotaNotice =
        'Live Google Search & Maps grounding reached its temporary rate limit — verified via direct website HTML, OpenStreetMap tags & WhatsApp carrier lookup.';
    } else if (!mapsCheck.text && !webSocialCheck.text && groundingErr) {
      quotaNotice = `Google grounding note: ${groundingErr}`;
    }

    if (mapsCheck.mapsUri) {
      verifiedMaps = mapsCheck.mapsUri;
      sources.push({
        title: mapsCheck.mapsTitle || 'Google Maps Place',
        url: mapsCheck.mapsUri,
      });
    }
    for (const w of webSocialCheck.webLinks) {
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
      webSocialCheck.text,
      sources.map((s) => `${s.title}: ${s.url}`).join('\n'),
    ].join('\n');
    const evidenceLower = combinedEvidence.toLowerCase();
    const evidenceDigits = combinedEvidence.replace(/\D/g, '');

    if (mapsCheck.text || webSocialCheck.text) {
      const parsedRes = await generateWithRetryAndFallback(
        ai,
        (model) => ({
          model,
          contents: `Extract ONLY verified factual contact & social details for "${name}" (${city}) from the evidence below. NEVER guess or fabricate any URL, email, or phone — leave empty "" if not explicitly observed.\n\nGoogle Maps Evidence:\n${mapsCheck.text.slice(0, 2800)}\n\nWeb & Social Media Evidence:\n${webSocialCheck.text.slice(0, 3600)}\n\nGrounding Links:\n${sources.map((s) => `${s.title}: ${s.url}`).join('\n')}`,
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
        }),
        6000,
        FALLBACK_MODEL
      );
      const v = safeParseJson<Record<string, string>>(
        parsedRes.text,
        'Lead contact extraction'
      );
      if (!verifiedWebsite && v.website && !isSocialOrAggregatorUrl(v.website)) {
        const candidateSite = normalizeHttpUrl(v.website) || '';
        if (candidateSite && urlOrHandleAppearsInEvidence(candidateSite, evidenceLower)) {
          const liveSite = await fetchHtmlWithMeta(candidateSite, 2500);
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
CRITICAL RICHNESS RULE: Whenever specific info (services, menu items, pricing, team bios, story, FAQs, hours, guarantees) is NOT supplied by the client, PROACTIVELY author realistic, concrete, domain-authentic content tailored specifically to "${lead.category || 'local business'}" in "${lead.city || 'the city'}" so every page feels complete, sleek, and authoritative — NEVER sparse or generic!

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
      config: buildModelConfig(
        model,
        {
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
              'heroBullets',
              'about',
              'extendedStory',
              'processSteps',
              'services',
              'packages',
              'standards',
              'teamMembers',
              'testimonial',
              'testimonials',
              'faqs',
              'cta',
              'stats',
              'altTexts',
            ],
          },
        },
        ThinkingLevel.LOW
      ),
    }),
    14000
  );

  const parsed = safeParseJson<GeneratedDemoCopy>(
    response.text,
    'Demo website copy generator'
  );
  if (!parsed.headline || !Array.isArray(parsed.services) || parsed.services.length < 3) {
    throw new Error('Demo website copy generator returned incomplete content. Please try again.');
  }

  const localizedChrome = getLocalizedChrome(parsed.langCode || requestedLang);
  parsed.langCode =
    parsed.langCode || (requestedLang !== 'auto' ? requestedLang.slice(0, 2) : 'en');
  parsed.navLabels = { ...localizedChrome.nav, ...(parsed.navLabels || {}) };
  parsed.sectionLabels = { ...localizedChrome.labels, ...(parsed.sectionLabels || {}) };
  parsed.heroBullets = Array.isArray(parsed.heroBullets) ? parsed.heroBullets : [];
  parsed.packages = Array.isArray(parsed.packages) ? parsed.packages : [];
  parsed.standards = Array.isArray(parsed.standards) ? parsed.standards : [];
  parsed.teamMembers = Array.isArray(parsed.teamMembers) ? parsed.teamMembers : [];
  parsed.processSteps = Array.isArray(parsed.processSteps) ? parsed.processSteps : [];
  parsed.faqs = Array.isArray(parsed.faqs) ? parsed.faqs : [];
  parsed.testimonials = Array.isArray(parsed.testimonials) ? parsed.testimonials : [];
  parsed.extendedStory = parsed.extendedStory || parsed.about;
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
          ThinkingLevel.LOW
        ),
      }),
      12000
    );
  } catch (err) {
    // If grounded web search call hit rate limits or rejected tool config, retry quickly without search
    if (useSearch) {
      response = await generateWithRetryAndFallback(
        ai,
        (model) => ({
          model,
          contents: normalizedTurns,
          config: buildModelConfig(model, { systemInstruction }, ThinkingLevel.LOW),
        }),
        11000,
        FALLBACK_MODEL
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
      config: buildModelConfig(
        model,
        {
          systemInstruction:
            'Senior product architect performing pre-build market research and asking concise clarification questions. Never ask for secret API keys in frontend inputs.',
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
        },
        ThinkingLevel.LOW
      ),
    }),
    12000
  );

  const parsed = safeParseJson<Partial<BuilderClarificationResult>>(
    response.text,
    'Builder requirement check'
  );
  if (!parsed.researchSummary || !Array.isArray(parsed.suggestedPages)) {
    throw new Error('Builder requirement check returned incomplete analysis. Please try again.');
  }
  return {
    researchSummary: parsed.researchSummary,
    suggestedPages: parsed.suggestedPages,
    suggestedColors: parsed.suggestedColors?.accent
      ? parsed.suggestedColors
      : {
          primary: '#0F172A',
          accent: '#2563EB',
          background: '#FFFFFF',
          text: '#0F172A',
        },
    missingPublicFields: Array.isArray(parsed.missingPublicFields)
      ? parsed.missingPublicFields
      : [],
    integrationChoices: Array.isArray(parsed.integrationChoices)
      ? parsed.integrationChoices
      : [],
    unselectedSuggestions: Array.isArray(parsed.unselectedSuggestions)
      ? parsed.unselectedSuggestions
      : [],
  };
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
      config: buildModelConfig(
        model,
        {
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
        },
        ThinkingLevel.LOW
      ),
    }),
    13000
  );

  const parsed = safeParseJson<Partial<BackendGuideData>>(
    res.text,
    'Backend hosting blueprint'
  );
  if (!parsed.summary || !parsed.workerCode) {
    throw new Error('Backend hosting blueprint returned incomplete output. Please try again.');
  }
  return {
    preset: effectiveIntegrations.join(', '),
    integrations: effectiveIntegrations,
    summary: parsed.summary,
    endpoints: Array.isArray(parsed.endpoints) ? parsed.endpoints : [],
    envVars: Array.isArray(parsed.envVars) ? parsed.envVars : [],
    hostingSteps: Array.isArray(parsed.hostingSteps) ? parsed.hostingSteps : [],
    workerFilename: parsed.workerFilename || 'functions/api/submit.ts',
    workerCode: parsed.workerCode,
    schemaFilename: parsed.schemaCode ? parsed.schemaFilename || 'schema.sql' : undefined,
    schemaCode: parsed.schemaCode || undefined,
    clientConfigNote:
      parsed.clientConfigNote ||
      'window.SITE_BACKEND_CONFIG connects same-origin /api routes on your deployed host.',
    quickFaq: Array.isArray(parsed.quickFaq) ? parsed.quickFaq : [],
  };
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
      config: buildModelConfig(
        model,
        {
          systemInstruction:
            'You are a warm, crystal-clear senior developer helping users connect Cloudflare, Vercel, Stripe, Resend, and APIs with zero headaches.',
        },
        ThinkingLevel.LOW
      ),
    }),
    12000
  );
  const answer = (res.text ?? '').trim();
  if (!answer) {
    throw new Error('Hosting assistant returned an empty reply. Please try again.');
  }
  return answer;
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
      config: buildModelConfig(
        m,
        {
          systemInstruction:
            'You are an award-winning creative director and senior frontend engineer. Craft visually extraordinary, richly detailed, multi-page responsive websites strictly faithful to the user prompt, colors, public info, pages, and selected integrations. Output ONLY raw HTML starting with <!DOCTYPE html>.',
        },
        ThinkingLevel.LOW
      ),
    }),
    22000,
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

  const withQuickCap = <T,>(p: Promise<T>, fallback: T, ms = 2200): Promise<T> =>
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

  const hasInspiration = Array.isArray(params.inspirationUrls) && params.inspirationUrls.length > 0;
  const hasWebsiteToFetch = Boolean(lead?.website);

  const [inspirationRes, researchRes] = await Promise.all([
    hasInspiration
      ? withQuickCap(analyzeInspirationUrls(params.inspirationUrls), {
          summary: '',
          navPatterns: [],
          headings: [],
          sources: [],
        })
      : Promise.resolve({ summary: '', navPatterns: [], headings: [], sources: [] }),
    hasWebsiteToFetch
      ? withQuickCap(
          fetchPublicWebsiteFacts(lead?.website),
          { summary: '', highlights: [], sources: [] }
        )
      : Promise.resolve({ summary: '', highlights: [], sources: [] }),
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
      config: buildModelConfig(
        model,
        {
          systemInstruction:
            'Senior web developer applying surgical, complete live edits to an HTML5/CSS/JS site. Return ONLY the <!-- EDIT_SUMMARY: ... --> comment followed by raw HTML.',
        },
        ThinkingLevel.LOW
      ),
    }),
    20000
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
Developer's Target / Anchor Price: ${targetPrice ? `${targetPrice} (Strictly anchor around or justify this exact price point)` : 'Recommend fair market pricing for this business and local market tier'}
Requested Scope & Custom Deliverables: ${scopeList}
${historyTranscript}
User's Current Request / Client Objection / Scenario:
"${(params.clientMessage || '').trim() || 'Build an itemized quote and persuasive value breakdown explaining why the website costs this much and how it pays for itself.'}"

Instructions:
1. Evaluate "${params.businessName || ''} ${params.city || ''} ${params.businessType || ''}" and their market position (local vs national, budget vs premium) from the context and industry benchmarks.
2. Populate "marketResearchSummary" (1-2 sentences on their positioning and digital growth opportunity) and "recommendedPricingRange" (e.g. "${currency}800 – ${currency}1,500").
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
      config: buildModelConfig(
        model,
        {
          systemInstruction:
            'Senior web agency pricing strategist and consultative closer. Make complex web engineering value crystal-clear, honest, ROI-driven, and persuasive for small-business owners.',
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
        },
        ThinkingLevel.LOW
      ),
    }),
    15000
  );

  const parsed = safeParseJson<QuoteProposalStructured>(
    response.text,
    'Quote and value coach'
  );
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

  const response = await generateWithRetryAndFallback(
    ai,
    (model) => ({
      model,
      contents: prompt,
      config: buildModelConfig(
        model,
        {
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
        },
        ThinkingLevel.LOW
      ),
    }),
    10000
  );

  const parsed = safeParseJson<{
    headline?: string;
    strengths?: string[];
    weaknesses?: string[];
    opportunities?: string[];
    threats?: string[];
  }>(response.text, 'Lead SWOT analysis');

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

