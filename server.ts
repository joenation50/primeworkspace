import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { nanoid } from 'nanoid';
import { createServer as createViteServer } from 'vite';
import { runWebsiteAudit } from './src/lib/audit';
import {
  authenticateLogin,
  buildClearSessionCookie,
  buildSetSessionCookie,
  getAuthStatusSummary,
  hashPassword,
  isAdminOnlyApiRoute,
  isPublicApiRoute,
  readAuthRegistry,
  resolveEnvCredentials,
  resolveRequestSession,
  signSessionToken,
  writeAuthRegistry,
  type AuthEnvLike,
  type KvLike,
  type SessionUser,
} from './src/lib/auth';
import { extractBrandPalette } from './src/lib/brand';
import { buildDemoHtml } from './src/lib/demo-builder';
import { categoryToTemplate, TEMPLATE_FAMILIES } from './src/lib/demo-templates';
import { DESIGN_LANGUAGES } from './src/lib/design-languages';
import {
  analyzeInspirationUrls,
  askBackendHostingAssistant,
  clarifyWebsiteRequirements,
  coachProspectReply,
  configureRuntimeGeminiEnv,
  editStudioWebsite,
  generateAiSwotAnalysis,
  generateDemoCopy,
  generateOutreachMessage,
  generateQuoteAndValueCoach,
  generateStudioWebsite,
  injectCustomDomainMeta,
  researchBusinessOnline,
  verifyLeadOnlineAndSocials,
} from './src/lib/gemini';
import { fetchDemoImages } from './src/lib/images';
import { searchLeadsOverpass, suggestLocations } from './src/lib/osm';
import { publishToExternalHost, endExternalHostPreview } from './src/lib/ship';
import { checkLiveWebsiteHealth } from './src/lib/agency-server';
import type {
  BrandColorsConfig,
  BrandPalette,
  CoachAttachment,
  CodeStackId,
  DesignLanguageId,
  ExternalHostProvider,
  Lead,
  NamedBuilderImage,
  OutreachType,
  PublicBusinessInfo,
  TemplateFamilyId,
} from './src/lib/types';

const PORT = 3000;
const KV_FILE = path.resolve(process.cwd(), '.primeleads-kv.json');
const DEMO_TTL_SECONDS = 1209600; // 14 days

interface KvRecord {
  value: string;
  expiresAt: number | null;
}

class LocalKvStore {
  private store = new Map<string, KvRecord>();

  constructor() {
    this.load();
  }

  private load() {
    try {
      if (fs.existsSync(KV_FILE)) {
        const raw = fs.readFileSync(KV_FILE, 'utf-8');
        const parsed = JSON.parse(raw) as Record<string, KvRecord>;
        const now = Date.now();
        for (const [k, v] of Object.entries(parsed)) {
          if (!v.expiresAt || v.expiresAt > now) {
            this.store.set(k, v);
          }
        }
      }
    } catch {
      // start fresh if file unreadable
    }
  }

  private save() {
    try {
      const obj: Record<string, KvRecord> = {};
      const now = Date.now();
      for (const [k, v] of this.store.entries()) {
        if (!v.expiresAt || v.expiresAt > now) {
          obj[k] = v;
        }
      }
      fs.writeFileSync(KV_FILE, JSON.stringify(obj), 'utf-8');
    } catch {
      // ignore write errors in read-only filesystems
    }
  }

  async get(key: string): Promise<string | null> {
    const rec = this.store.get(key);
    if (!rec) return null;
    if (rec.expiresAt && rec.expiresAt <= Date.now()) {
      this.store.delete(key);
      this.save();
      return null;
    }
    return rec.value;
  }

  async put(key: string, value: string, expirationTtlSeconds?: number): Promise<void> {
    const ttl = expirationTtlSeconds
      ? Math.max(60, expirationTtlSeconds) * 1000
      : null;
    this.store.set(key, {
      value,
      expiresAt: ttl ? Date.now() + ttl : null,
    });
    this.save();
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
    this.save();
  }
}

const kv = new LocalKvStore();

const authKv: KvLike = {
  get: (k) => kv.get(k),
  put: (k, v, ttl) => kv.put(k, v, ttl),
};

function getAuthEnv(): AuthEnvLike {
  return {
    ADMIN_USERNAME: process.env.ADMIN_USERNAME,
    ADMIN_EMAIL: process.env.ADMIN_EMAIL,
    ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
    MARKETER_USERNAME: process.env.MARKETER_USERNAME,
    MARKETER_EMAIL: process.env.MARKETER_EMAIL,
    MARKETER_PASSWORD: process.env.MARKETER_PASSWORD,
    MARKETER_ACCOUNTS: process.env.MARKETER_ACCOUNTS,
    AUTH_SECRET: process.env.AUTH_SECRET,
  };
}

function isRequestHttps(req: Request): boolean {
  const xfProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return req.secure || xfProto === 'https';
}

interface AuthedRequest extends Request {
  authUser?: SessionUser;
}

interface StoredDemoPayload {
  html: string;
  leadId?: number;
  leadName: string;
  family: TemplateFamilyId;
  variant: string;
  createdAt: number;
  myWhatsApp?: string;
  customDomain?: string;
  externalUrl?: string;
  hostProvider?: ExternalHostProvider;
  externalSlug?: string;
  claimToken?: string;
  claimUrl?: string;
}

function renderExpiredDemoHtml(myWhatsApp?: string): string {
  const waHref = myWhatsApp
    ? `https://wa.me/${myWhatsApp.replace(/[^\d]/g, '')}?text=${encodeURIComponent(
        'Hi! The demo preview link expired — can you send a fresh one?'
      )}`
    : '/';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow" />
  <title>Preview Expired — PrimeWeb Designs</title>
  <style>
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 1.5rem;
      background: #0F172A;
      color: #F8FAFC;
      font-family: system-ui, -apple-system, sans-serif;
    }
    .card {
      max-width: 440px;
      width: 100%;
      padding: 2rem;
      border-radius: 20px;
      background: #1E293B;
      border: 1px solid rgba(255,255,255,0.1);
      text-align: center;
    }
    h1 { font-size: 1.5rem; margin: 0 0 0.75rem; }
    p { color: #94A3B8; line-height: 1.6; margin: 0 0 1.5rem; }
    a {
      display: inline-block;
      background: #22C55E;
      color: #052E16;
      font-weight: 700;
      padding: 0.75rem 1.4rem;
      border-radius: 12px;
      text-decoration: none;
    }
  </style>
</head>
<body>
  <div class="card">
    <h1>This preview has expired.</h1>
    <p>Demo previews stay live for 14 days. Request a fresh copy or ask to publish the live site.</p>
    <a href="${waHref}">Request Fresh Preview</a>
  </div>
</body>
</html>`;
}

async function startServer() {
  configureRuntimeGeminiEnv(process.env);
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  // Auth & RBAC routes
  app.get('/api/auth/session', async (req: Request, res: Response) => {
    const env = getAuthEnv();
    const [{ user }, summary] = await Promise.all([
      resolveRequestSession({
        authorizationHeader: req.headers.authorization,
        cookieHeader: req.headers.cookie,
        method: req.method,
        originHeader: req.headers.origin,
        hostHeader: String(req.headers['x-forwarded-host'] || req.headers.host || ''),
        env,
        kv: authKv,
      }),
      getAuthStatusSummary(env, authKv),
    ]);

    res.json({
      authenticated: Boolean(user),
      user,
      needsBootstrap: summary.needsBootstrap,
      envAdminConfigured: summary.envAdminConfigured,
      envMarketerConfigured: summary.envMarketerConfigured,
      hasMarketerConfigured: summary.hasMarketerConfigured,
    });
  });

  app.post('/api/auth/login', async (req: Request, res: Response) => {
    try {
      const { username, password } = (req.body || {}) as {
        username?: string;
        password?: string;
      };
      if (!username?.trim() || !password) {
        res.status(400).json({ error: 'Username and password are required.' });
        return;
      }
      const env = getAuthEnv();
      const user = await authenticateLogin(username, password, env, authKv);
      if (!user) {
        res.status(401).json({ error: 'Invalid username or password.' });
        return;
      }
      const token = await signSessionToken(user, env, authKv);
      res.setHeader('Set-Cookie', buildSetSessionCookie(token, isRequestHttps(req)));
      res.json({ user, token });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to sign in.',
      });
    }
  });

  app.post('/api/auth/bootstrap', async (req: Request, res: Response) => {
    try {
      const { username, password } = (req.body || {}) as {
        username?: string;
        password?: string;
      };
      const cleanUser = (username || '').trim();
      if (cleanUser.length < 2 || !password || password.length < 8) {
        res.status(400).json({
          error: 'Enter an admin username (2+ chars) and a password of at least 8 characters.',
        });
        return;
      }
      const env = getAuthEnv();
      const envCreds = resolveEnvCredentials(env);
      const registry = await readAuthRegistry(authKv);
      if (envCreds.admin || registry.admin) {
        res.status(409).json({ error: 'Admin account is already initialized.' });
        return;
      }
      const { salt, hash } = await hashPassword(password);
      registry.admin = {
        username: cleanUser,
        displayName: cleanUser,
        salt,
        hash,
        createdAt: Date.now(),
      };
      await writeAuthRegistry(registry, authKv);

      const user: SessionUser = {
        username: cleanUser,
        displayName: cleanUser,
        role: 'admin',
        source: 'store',
      };
      const token = await signSessionToken(user, env, authKv);
      res.setHeader('Set-Cookie', buildSetSessionCookie(token, isRequestHttps(req)));
      res.status(201).json({ user, token });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to initialize admin.',
      });
    }
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    res.setHeader('Set-Cookie', buildClearSessionCookie(isRequestHttps(req)));
    res.json({ ok: true });
  });

  // Global RBAC middleware for all /api/* endpoints
  app.use('/api', async (req: AuthedRequest, res: Response, next: NextFunction) => {
    const fullPath = (req.originalUrl || req.url).split('?')[0];
    if (isPublicApiRoute(req.method, fullPath)) {
      next();
      return;
    }

    const env = getAuthEnv();
    const { user, csrfRejected } = await resolveRequestSession({
      authorizationHeader: req.headers.authorization,
      cookieHeader: req.headers.cookie,
      method: req.method,
      originHeader: req.headers.origin,
      hostHeader: String(req.headers['x-forwarded-host'] || req.headers.host || ''),
      env,
      kv: authKv,
    });

    if (csrfRejected) {
      res.status(403).json({ error: 'Cross-origin request rejected.' });
      return;
    }
    if (!user) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }
    if (isAdminOnlyApiRoute(req.method, fullPath) && user.role !== 'admin') {
      res.status(403).json({ error: 'Admin access required for this feature.' });
      return;
    }
    req.authUser = user;
    next();
  });

  // Admin Team Management endpoints
  app.get('/api/auth/team', async (_req: Request, res: Response) => {
    const summary = await getAuthStatusSummary(getAuthEnv(), authKv);
    res.json(summary);
  });

  app.post('/api/auth/marketers', async (req: Request, res: Response) => {
    try {
      const { username, password } = (req.body || {}) as {
        username?: string;
        password?: string;
      };
      const cleanUser = (username || '').trim();
      if (cleanUser.length < 2 || !password || password.length < 8) {
        res.status(400).json({
          error: 'Marketer username (2+ chars) and password (8+ chars) are required.',
        });
        return;
      }
      const registry = await readAuthRegistry(authKv);
      const { salt, hash } = await hashPassword(password);
      const filtered = registry.marketers.filter(
        (m) => m.username.toLowerCase() !== cleanUser.toLowerCase()
      );
      filtered.push({
        username: cleanUser,
        displayName: cleanUser,
        salt,
        hash,
        createdAt: Date.now(),
      });
      registry.marketers = filtered;
      await writeAuthRegistry(registry, authKv);
      const summary = await getAuthStatusSummary(getAuthEnv(), authKv);
      res.json(summary);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to save marketer account.',
      });
    }
  });

  app.delete('/api/auth/marketers/:username', async (req: Request, res: Response) => {
    const target = decodeURIComponent(req.params.username || '').trim().toLowerCase();
    const registry = await readAuthRegistry(authKv);
    registry.marketers = registry.marketers.filter(
      (m) => m.username.toLowerCase() !== target
    );
    await writeAuthRegistry(registry, authKv);
    const summary = await getAuthStatusSummary(getAuthEnv(), authKv);
    res.json(summary);
  });

  // 0. Live Location Autocomplete / Similar Locations (Nominatim)
  app.get('/api/locations/suggest', async (req: Request, res: Response) => {
    try {
      const q = String(req.query.q || '').trim();
      const country = String(req.query.country || '').trim();
      if (q.length < 2) {
        res.json({ suggestions: [] });
        return;
      }
      const suggestions = await suggestLocations(q, country);
      res.json({ suggestions });
    } catch {
      res.json({ suggestions: [] });
    }
  });

  // 1. Search Leads (Nominatim + Overpass + Google Maps + Web + Socials)
  app.post('/api/leads/search', async (req: Request, res: Response) => {
    try {
      const {
        city,
        countryCode,
        country,
        lat,
        lon,
        niche,
        radius,
        noWebsite,
        hasPhone,
        outdatedOnly,
        requireContact,
        useGoogleMapsWeb,
        forceRefresh,
      } = req.body as {
        city?: string;
        countryCode?: string;
        country?: string;
        lat?: number;
        lon?: number;
        niche?: string;
        radius?: number;
        noWebsite?: boolean;
        hasPhone?: boolean;
        outdatedOnly?: boolean;
        requireContact?: boolean;
        useGoogleMapsWeb?: boolean;
        forceRefresh?: boolean;
      };

      if (!city?.trim() || !niche?.trim()) {
        res.status(400).json({ error: 'Both location and niche are required.' });
        return;
      }

      const result = await searchLeadsOverpass({
        city,
        countryCode: countryCode || country,
        lat,
        lon,
        niche,
        radiusMeters: Number(radius) || 25000,
        noWebsite: Boolean(noWebsite),
        hasPhone: Boolean(hasPhone),
        outdatedOnly: Boolean(outdatedOnly),
        requireContact: requireContact !== false,
        geminiApiKey: process.env.GEMINI_API_KEY,
        useGoogleMapsWeb: useGoogleMapsWeb !== false,
        forceRefresh: Boolean(forceRefresh),
      });

      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Lead search failed';
      res.status(500).json({ error: message });
    }
  });

  // 1b. Verify Lead Online Presence, Google Maps, Facebook, Instagram, TikTok & WhatsApp
  app.post('/api/leads/verify', async (req: Request, res: Response) => {
    try {
      const { leadData } = req.body as { leadData?: Partial<Lead> };
      if (!leadData?.name?.trim()) {
        res.status(400).json({ error: 'Business name is required to verify.' });
        return;
      }
      const verified = await verifyLeadOnlineAndSocials({
        lead: leadData,
        apiKey: process.env.GEMINI_API_KEY,
      });
      res.json({ verified });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Verification failed';
      res.status(500).json({ error: message });
    }
  });

  // 1c. Lead Insight Summary (SWOT Analysis)
  app.post('/api/leads/swot', async (req: Request, res: Response) => {
    try {
      const { leadData } = req.body as { leadData?: Lead };
      if (!leadData?.name?.trim()) {
        res.status(400).json({ error: 'Lead data is required.' });
        return;
      }
      const swot = await generateAiSwotAnalysis({
        lead: leadData,
        apiKey: process.env.GEMINI_API_KEY,
      });
      res.json({ swot });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to generate insight summary';
      res.status(500).json({ error: message });
    }
  });

  // 2. Website Audit
  app.post('/api/audit', async (req: Request, res: Response) => {
    try {
      const { url, leadData } = req.body as {
        url?: string;
        leadData?: Partial<Lead>;
      };
      const audit = await runWebsiteAudit({
        url: url || leadData?.website || '',
        leadName: leadData?.name,
      });
      res.json({ audit });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Audit failed';
      res.status(500).json({ error: message });
    }
  });

  // 3. Brand Palette Extraction
  app.post('/api/brand', async (req: Request, res: Response) => {
    try {
      const { url, designLanguage } = req.body as {
        url?: string;
        designLanguage?: DesignLanguageId;
      };
      if (!url) {
        res.json({ palette: null });
        return;
      }
      const palette = await extractBrandPalette(url, designLanguage || 'minimal_lux');
      res.json({ palette });
    } catch {
      res.json({ palette: null });
    }
  });

  // 4. AI Outreach Generator
  app.post('/api/ai/generate', async (req: Request, res: Response) => {
    try {
      const {
        type,
        leadData,
        auditIssues,
        myServiceDescription,
        myName,
        agencyName,
        demoUrl,
        attachedImages,
        additionalInfo,
        templateExample,
      } = req.body as {
        type: OutreachType;
        leadData: Partial<Lead>;
        auditIssues?: string[];
        myServiceDescription?: string;
        myName?: string;
        agencyName?: string;
        demoUrl?: string;
        attachedImages?: string[];
        additionalInfo?: string;
        templateExample?: string;
      };

      const result = await generateOutreachMessage({
        type: type || 'whatsapp',
        lead: leadData || {},
        auditIssues: auditIssues || [],
        myServiceDescription:
          myServiceDescription ||
          'At PrimeWeb Designs, we design fast, mobile-first local business websites delivered in 7 days.',
        myName: myName || 'Joseph',
        agencyName: agencyName || 'PrimeWeb Designs',
        demoUrl,
        attachedImages,
        additionalInfo,
        templateExample,
        apiKey: process.env.GEMINI_API_KEY,
      });

      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to generate outreach copy.';
      res.status(500).json({ error: message });
    }
  });

  // 5. AI Reply Coach (Multimodal + Multi-Turn)
  app.post('/api/reply/coach', async (req: Request, res: Response) => {
    try {
      const {
        prospectReply,
        attachments,
        history,
        leadContext,
        leadName,
        leadCategory,
        auditIssues,
        myName,
        agencyName,
        myServiceDescription,
      } = req.body as {
        prospectReply?: string;
        attachments?: CoachAttachment[];
        history?: Array<{ role: 'user' | 'assistant'; text: string }>;
        leadContext?: string;
        leadName?: string;
        leadCategory?: string;
        auditIssues?: string[];
        myName?: string;
        agencyName?: string;
        myServiceDescription?: string;
      };

      const hasText = Boolean(prospectReply?.trim());
      const hasFiles = Array.isArray(attachments) && attachments.length > 0;
      if (!hasText && !hasFiles) {
        res.status(400).json({ error: 'Enter a question or attach an image/file.' });
        return;
      }

      const coaching = await coachProspectReply({
        prospectReply,
        attachments,
        history,
        leadContext,
        leadName,
        leadCategory,
        auditIssues,
        myName: myName || 'Joseph',
        agencyName: agencyName || 'PrimeWeb Designs',
        myServiceDescription:
          myServiceDescription ||
          'At PrimeWeb Designs, we build fast, mobile-first websites for local businesses.',
        apiKey: process.env.GEMINI_API_KEY,
      });

      res.json(coaching);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Reply coaching failed.';
      res.status(500).json({ error: message });
    }
  });

  // 5b. Free Quote & Pricing Value Advisor (Marketer & Admin)
  app.post('/api/quote/coach', async (req: Request, res: Response) => {
    try {
      const {
        businessName,
        businessType,
        city,
        currency,
        budgetTarget,
        vocabularyLevel,
        developerTargetPrice,
        scopeItems,
        customDeliverables,
        clientMessage,
        attachments,
        history,
        leadContext,
        myName,
        agencyName,
      } = req.body as {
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
      };

      const hasInputs =
        Boolean(businessName?.trim()) ||
        Boolean(clientMessage?.trim()) ||
        (Array.isArray(attachments) && attachments.length > 0);
      if (!hasInputs) {
        res.status(400).json({
          error: 'Enter business details, a client message, or attach a screenshot.',
        });
        return;
      }

      const result = await generateQuoteAndValueCoach({
        businessName,
        businessType,
        city,
        currency,
        budgetTarget,
        vocabularyLevel,
        developerTargetPrice,
        scopeItems,
        customDeliverables,
        clientMessage,
        attachments,
        history,
        leadContext,
        myName,
        agencyName,
        apiKey: process.env.GEMINI_API_KEY,
      });

      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Quote generation failed.';
      res.status(500).json({ error: message });
    }
  });

  // 6. Demo Generator v2 (Internet Research + Multi-Page + Inspiration + Custom Domain + ship.page / here.now)
  app.post('/api/demo/generate', async (req: Request, res: Response) => {
    try {
      const {
        leadData,
        auditIssues = [],
        familyId,
        variantId,
        designLanguage: requestedLang,
        paletteMode = 'auto',
        myName = 'Joseph',
        agencyName = 'PrimeWeb Designs',
        myWhatsApp = '',
        myServiceDescription = 'Fast mobile-first local business websites.',
        customPrompt = '',
        inspirationUrls = [],
        customDomain = '',
        customImages = [],
        namedImages = [],
        customPages,
        brandColors,
        publicBusinessInfo,
        hostProvider = 'ship_page',
        targetLanguage = 'auto',
        enableInternetResearch = true,
      } = req.body as {
        leadData: Partial<Lead>;
        auditIssues?: string[];
        familyId?: TemplateFamilyId;
        variantId?: string;
        designLanguage?: DesignLanguageId;
        paletteMode?: 'auto' | 'template';
        myName?: string;
        agencyName?: string;
        myWhatsApp?: string;
        myServiceDescription?: string;
        customPrompt?: string;
        inspirationUrls?: string[];
        customDomain?: string;
        customImages?: string[];
        namedImages?: NamedBuilderImage[];
        customPages?: string[];
        brandColors?: BrandColorsConfig;
        publicBusinessInfo?: PublicBusinessInfo;
        hostProvider?: ExternalHostProvider;
        targetLanguage?: string;
        enableInternetResearch?: boolean;
      };

      const autoMatch = categoryToTemplate(
        leadData?.category || leadData?.niche || 'generic',
        leadData?.osmTags
      );
      const family: TemplateFamilyId =
        familyId && TEMPLATE_FAMILIES[familyId] ? familyId : autoMatch.family;
      const familySpec = TEMPLATE_FAMILIES[family];
      const variant =
        variantId && familySpec.variants[variantId]
          ? variantId
          : autoMatch.variant in familySpec.variants
            ? autoMatch.variant
            : Object.keys(familySpec.variants)[0];
      const variantSpec = familySpec.variants[variant];

      const designLanguage: DesignLanguageId =
        requestedLang && DESIGN_LANGUAGES[requestedLang]
          ? requestedLang
          : variantSpec.designLanguage;
      const langSpec = DESIGN_LANGUAGES[designLanguage];

      const validNamedImages = Array.isArray(namedImages)
        ? namedImages.filter((n) => n && typeof n.url === 'string' && n.url.trim().length > 0)
        : [];
      const cleanCustomImages =
        validNamedImages.length > 0
          ? validNamedImages.map((n) => n.url.trim())
          : Array.isArray(customImages)
            ? customImages.filter((u) => typeof u === 'string' && u.trim().length > 0)
            : [];
      const heroNamed =
        validNamedImages.find((n) => n.role === 'hero') || validNamedImages[0];
      const galleryNamedList = validNamedImages.filter((n) => n !== heroNamed);
      const galleryCaptions = galleryNamedList.map((n) => n.label || '');
      const cleanInspirationUrls = Array.isArray(inspirationUrls)
        ? inspirationUrls.filter((u) => typeof u === 'string' && u.trim().length > 0)
        : [];

      const imageBriefNote =
        validNamedImages.length > 0
          ? `\nUser-named photos: ${validNamedImages.map((n) => `${n.label} (${n.role})`).join(', ')}`
          : '';

      const [brandPaletteResult, imagesResult, researchResult] = await Promise.all([
        !leadData?.brandPalette && leadData?.website && paletteMode === 'auto'
          ? extractBrandPalette(leadData.website, designLanguage)
          : Promise.resolve(leadData?.brandPalette || null),
        cleanCustomImages.length > 0
          ? Promise.resolve({
              hero: heroNamed ? heroNamed.url : cleanCustomImages[0],
              gallery:
                validNamedImages.length > 0
                  ? galleryNamedList.map((n) => n.url)
                  : cleanCustomImages.slice(1),
              source: 'custom' as const,
            })
          : fetchDemoImages(
              variantSpec.heroPhotoQuery,
              variantSpec.galleryQueries,
              family,
              undefined,
              (k) => kv.get(k),
              (k, v, ttl) => kv.put(k, v, ttl)
            ),
        enableInternetResearch
          ? researchBusinessOnline({
              name: leadData?.name || '',
              category: leadData?.category || leadData?.niche || familySpec.label,
              city: leadData?.city || '',
              address: leadData?.address,
              website: leadData?.website,
              customPrompt: `${customPrompt}${imageBriefNote}`,
              inspirationUrls: cleanInspirationUrls,
              apiKey: process.env.GEMINI_API_KEY,
            })
          : analyzeInspirationUrls(cleanInspirationUrls).then((inspiration) => ({
              summary: '',
              highlights: [] as string[],
              sources: [] as Array<{ title: string; url: string }>,
              inspiration,
            })),
      ]);

      const brandPalette: BrandPalette | null = brandPaletteResult;
      const useBrandPalette =
        paletteMode === 'auto' &&
        Boolean(brandPalette) &&
        langSpec.supportsBrandPalette;

      const palette: BrandPalette = useBrandPalette
        ? { ...brandPalette!, source: 'brand' }
        : { ...variantSpec.paletteOverride, source: 'template' };
      const paletteSource = palette.source;

      const copyResult = await generateDemoCopy({
        lead: leadData || {},
        auditIssues,
        myServiceDescription,
        customPrompt: `${customPrompt}${imageBriefNote}`,
        targetLanguage,
        researchSummary: researchResult.summary,
        researchHighlights: researchResult.highlights,
        researchSources: researchResult.sources,
        inspirationBrief: researchResult.inspiration?.summary,
        apiKey: process.env.GEMINI_API_KEY,
      });

      const slug = nanoid(12);
      const html = buildDemoHtml({
        slug,
        lead: leadData || {},
        family,
        variant,
        designLanguage,
        palette,
        copy: copyResult.copy,
        heroImage: imagesResult.hero,
        galleryImages: imagesResult.gallery,
        galleryCaptions,
        customPages,
        brandColors,
        publicBusinessInfo,
        myName,
        agencyName,
        myWhatsApp,
        isExternalHost: hostProvider !== 'local',
        customDomain,
      });

      const createdAt = Date.now();
      const expiresAt = createdAt + DEMO_TTL_SECONDS * 1000;

      const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
      const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
      const localUrl = `${protocol}://${host}/demo/${slug}`;

      const published = await publishToExternalHost(
        html,
        hostProvider,
        localUrl
      );

      const payload: StoredDemoPayload = {
        html,
        leadId: leadData?.id,
        leadName: leadData?.name || 'Demo Preview',
        family,
        variant,
        createdAt,
        myWhatsApp,
        customDomain: customDomain || undefined,
        externalUrl: published.url,
        hostProvider: published.hostProvider,
        externalSlug: published.externalSlug,
        claimToken: published.claimToken,
        claimUrl: published.claimUrl,
      };

      await kv.put(`demo:${slug}`, JSON.stringify(payload), DEMO_TTL_SECONDS);
      await kv.put(`demo:views:${slug}`, '0', DEMO_TTL_SECONDS);

      res.json({
        slug,
        url: published.url,
        hostProvider: published.hostProvider,
        claimUrl: published.claimUrl,
        claimToken: published.claimToken,
        externalSlug: published.externalSlug,
        externalExpiresAt: published.externalExpiresAt,
        customDomain: customDomain || undefined,
        inspirationUrls: cleanInspirationUrls,
        langCode: copyResult.copy.langCode || 'en',
        researchSummary: researchResult.summary,
        researchSources: researchResult.sources,
        html,
        contentJson: copyResult.copy,
        family,
        variant,
        designLanguage,
        paletteSource,
        palette,
        brandPalette,
        usedCopyFallback: copyResult.usedFallback,
        imageSource: imagesResult.source,
        createdAt,
        expiresAt,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Demo generation failed';
      res.status(500).json({ error: message });
    }
  });

  // 7. View counter beacon & stats
  app.post('/api/demo/:slug/view', async (req: Request, res: Response) => {
    const { slug } = req.params;
    try {
      const currentRaw = await kv.get(`demo:views:${slug}`);
      const next = (parseInt(currentRaw || '0', 10) || 0) + 1;
      await kv.put(`demo:views:${slug}`, String(next), DEMO_TTL_SECONDS);
      res.json({ views: next });
    } catch {
      res.json({ views: 0 });
    }
  });

  app.get('/api/demo/:slug/stats', async (req: Request, res: Response) => {
    const { slug } = req.params;
    const raw = await kv.get(`demo:views:${slug}`);
    const exists = Boolean(await kv.get(`demo:${slug}`));
    res.json({
      views: parseInt(raw || '0', 10) || 0,
      active: exists,
    });
  });

  app.post('/api/demo/:slug/rehost', async (req: Request, res: Response) => {
    const { slug } = req.params;
    try {
      const {
        html,
        leadId,
        leadName,
        family,
        variant,
        myWhatsApp,
        viewCount,
        customDomain,
        hostProvider = 'ship_page',
      } = req.body as {
        html?: string;
        leadId?: number;
        leadName?: string;
        family?: TemplateFamilyId;
        variant?: string;
        myWhatsApp?: string;
        viewCount?: number;
        customDomain?: string;
        hostProvider?: ExternalHostProvider;
      };
      if (!html) {
        res.status(400).json({ error: 'Saved HTML is required to re-host.' });
        return;
      }
      const finalHtml = injectCustomDomainMeta(html, customDomain);
      const createdAt = Date.now();
      const expiresAt = createdAt + DEMO_TTL_SECONDS * 1000;
      const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
      const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
      const localUrl = `${protocol}://${host}/demo/${slug}`;
      const published = await publishToExternalHost(
        finalHtml,
        hostProvider,
        localUrl
      );

      const payload: StoredDemoPayload = {
        html: finalHtml,
        leadId,
        leadName: leadName || 'Demo Preview',
        family: family || 'generic',
        variant: variant || 'minimal',
        createdAt,
        myWhatsApp,
        customDomain: customDomain || undefined,
        externalUrl: published.url,
        hostProvider: published.hostProvider,
        externalSlug: published.externalSlug,
        claimToken: published.claimToken,
        claimUrl: published.claimUrl,
      };
      await kv.put(`demo:${slug}`, JSON.stringify(payload), DEMO_TTL_SECONDS);
      await kv.put(
        `demo:views:${slug}`,
        String(Number(viewCount) || 0),
        DEMO_TTL_SECONDS
      );

      res.json({
        slug,
        url: published.url,
        hostProvider: published.hostProvider,
        claimUrl: published.claimUrl,
        claimToken: published.claimToken,
        externalSlug: published.externalSlug,
        externalExpiresAt: published.externalExpiresAt,
        customDomain: customDomain || undefined,
        html: finalHtml,
        expiresAt,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to re-host demo';
      res.status(500).json({ error: message });
    }
  });

  async function performDemoTeardown(
    slug: string,
    fallbackBody: {
      externalUrl?: string;
      hostProvider?: ExternalHostProvider;
      externalSlug?: string;
      claimToken?: string;
      claimUrl?: string;
      myWhatsApp?: string;
    } = {}
  ) {
    const raw = await kv.get(`demo:${slug}`);
    let payload: Partial<StoredDemoPayload> = {};
    if (raw) {
      try {
        payload = JSON.parse(raw) as StoredDemoPayload;
      } catch {
        // ignore parse errors
      }
    }

    const teardownRes = await endExternalHostPreview({
      hostProvider: payload.hostProvider || fallbackBody.hostProvider,
      externalUrl: payload.externalUrl || fallbackBody.externalUrl,
      externalSlug: payload.externalSlug || fallbackBody.externalSlug,
      claimToken: payload.claimToken || fallbackBody.claimToken,
      claimUrl: payload.claimUrl || fallbackBody.claimUrl,
      endedHtml: renderExpiredDemoHtml(payload.myWhatsApp || fallbackBody.myWhatsApp),
    });

    await kv.delete(`demo:${slug}`);
    await kv.delete(`demo:views:${slug}`);
    return teardownRes;
  }

  app.post('/api/demo/:slug/teardown', async (req: Request, res: Response) => {
    const { slug } = req.params;
    const body = (req.body || {}) as {
      externalUrl?: string;
      hostProvider?: ExternalHostProvider;
      externalSlug?: string;
      claimToken?: string;
      claimUrl?: string;
      myWhatsApp?: string;
    };
    const result = await performDemoTeardown(slug, body);
    res.json({ ok: true, ...result });
  });

  app.delete('/api/demo/:slug', async (req: Request, res: Response) => {
    const { slug } = req.params;
    const body = (req.body || {}) as {
      externalUrl?: string;
      hostProvider?: ExternalHostProvider;
      externalSlug?: string;
      claimToken?: string;
      claimUrl?: string;
      myWhatsApp?: string;
    };
    const result = await performDemoTeardown(slug, body);
    res.json({ ok: true, ...result });
  });

  // 7b. Pre-build Research & Requirement Clarification (Ask before assuming backends/non-secret details)
  app.post('/api/builder/clarify', async (req: Request, res: Response) => {
    try {
      const {
        name,
        prompt,
        designStyle,
        pageStructure = 'multipage',
        customPages,
        backendIntegrations,
        targetLanguage = 'auto',
        codeStack = 'html5',
        leadData,
      } = req.body as {
        name?: string;
        prompt?: string;
        designStyle?: string;
        pageStructure?: 'single' | 'multipage';
        customPages?: string[];
        backendIntegrations?: string[];
        targetLanguage?: string;
        codeStack?: CodeStackId;
        leadData?: Partial<Lead>;
      };
      if (!name?.trim() && !prompt?.trim()) {
        res.status(400).json({ error: 'Enter a project name or prompt first.' });
        return;
      }
      const clarified = await clarifyWebsiteRequirements({
        name: name?.trim() || leadData?.name || 'Custom Studio Site',
        prompt: prompt?.trim() || '',
        designStyle,
        pageStructure,
        customPages,
        backendIntegrations,
        targetLanguage,
        codeStack,
        leadData,
        apiKey: process.env.GEMINI_API_KEY,
      });
      res.json(clarified);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Clarification failed.';
      res.status(500).json({ error: message });
    }
  });

  // 7c. Website Builder Studio (DesignArena Dual-Engine Synthesis + Freebuff Live Editor)
  app.post('/api/builder/generate', async (req: Request, res: Response) => {
    try {
      const {
        name,
        prompt,
        designStyle = 'neo_brutal',
        mode = 'arena',
        pageStructure = 'single',
        customPages,
        codeStack = 'html5',
        targetLanguage = 'auto',
        brandColors,
        publicBusinessInfo,
        integrationModes,
        backendPreset = 'static',
        backendIntegrations,
        includeFreeQuoteSection = false,
        customDomain,
        inspirationUrls,
        attachedImages,
        namedImages,
        leadData,
        publish = false,
        hostProvider = 'ship_page',
      } = req.body as {
        name?: string;
        prompt?: string;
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
        publish?: boolean;
        hostProvider?: ExternalHostProvider;
      };

      if (!prompt?.trim() && !name?.trim()) {
        res.status(400).json({ error: 'Please describe the website you want to build.' });
        return;
      }

      const generated = await generateStudioWebsite({
        name: name?.trim() || leadData?.name || 'Custom Studio Site',
        prompt: prompt?.trim() || `Build a high-converting website for ${name}`,
        designStyle,
        mode,
        pageStructure,
        customPages,
        codeStack,
        targetLanguage,
        brandColors,
        publicBusinessInfo,
        integrationModes,
        backendPreset,
        backendIntegrations,
        includeFreeQuoteSection,
        customDomain,
        inspirationUrls,
        attachedImages,
        namedImages,
        leadData,
        apiKey: process.env.GEMINI_API_KEY,
      });

      let publishInfo:
        | {
            slug: string;
            url: string;
            hostProvider: ExternalHostProvider;
            claimUrl?: string;
            claimToken?: string;
            externalSlug?: string;
          }
        | undefined;

      if (publish) {
        const slug = nanoid(12);
        const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
        const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
        const localUrl = `${protocol}://${host}/demo/${slug}`;
        const published = await publishToExternalHost(
          generated.html,
          hostProvider,
          localUrl
        );
        const payload: StoredDemoPayload = {
          html: generated.html,
          leadId: leadData?.id,
          leadName: name?.trim() || leadData?.name || 'Studio Project',
          family: 'generic',
          variant: String(designStyle),
          createdAt: Date.now(),
          customDomain: customDomain || undefined,
          externalUrl: published.url,
          hostProvider: published.hostProvider,
          externalSlug: published.externalSlug,
          claimToken: published.claimToken,
          claimUrl: published.claimUrl,
        };
        await kv.put(`demo:${slug}`, JSON.stringify(payload), DEMO_TTL_SECONDS);
        await kv.put(`demo:views:${slug}`, '0', DEMO_TTL_SECONDS);
        publishInfo = {
          slug,
          url: published.url,
          hostProvider: published.hostProvider,
          claimUrl: published.claimUrl,
          claimToken: published.claimToken,
          externalSlug: published.externalSlug,
        };
      }

      res.json({
        ...generated,
        publishInfo,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Website generation failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/builder/edit', async (req: Request, res: Response) => {
    try {
      const {
        currentHtml,
        instruction,
        pageStructure,
        customPages,
        brandColors,
        publicBusinessInfo,
        backendIntegrations,
        customDomain,
        attachedImages,
        namedImages,
        targetLanguage,
        slug,
        republish = false,
        hostProvider = 'ship_page',
        projectName,
      } = req.body as {
        currentHtml?: string;
        instruction?: string;
        pageStructure?: 'single' | 'multipage';
        customPages?: string[];
        brandColors?: BrandColorsConfig;
        publicBusinessInfo?: PublicBusinessInfo;
        backendIntegrations?: string[];
        customDomain?: string;
        attachedImages?: string[];
        namedImages?: NamedBuilderImage[];
        targetLanguage?: string;
        slug?: string;
        republish?: boolean;
        hostProvider?: ExternalHostProvider;
        projectName?: string;
      };

      if (!currentHtml?.trim() || !instruction?.trim()) {
        res.status(400).json({ error: 'Current HTML and edit instruction are required.' });
        return;
      }

      const edited = await editStudioWebsite({
        currentHtml,
        instruction: instruction.trim(),
        pageStructure,
        customPages,
        brandColors,
        publicBusinessInfo,
        backendIntegrations,
        customDomain,
        attachedImages,
        namedImages,
        targetLanguage,
        apiKey: process.env.GEMINI_API_KEY,
      });

      let publishInfo:
        | {
            slug: string;
            url: string;
            hostProvider: ExternalHostProvider;
            claimUrl?: string;
            claimToken?: string;
            externalSlug?: string;
          }
        | undefined;

      if (republish) {
        const useSlug = slug || nanoid(12);
        const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
        const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
        const localUrl = `${protocol}://${host}/demo/${useSlug}`;
        const published = await publishToExternalHost(
          edited.html,
          hostProvider,
          localUrl
        );
        const payload: StoredDemoPayload = {
          html: edited.html,
          leadName: projectName || 'Studio Project',
          family: 'generic',
          variant: 'studio',
          createdAt: Date.now(),
          customDomain: customDomain || undefined,
          externalUrl: published.url,
          hostProvider: published.hostProvider,
          externalSlug: published.externalSlug,
          claimToken: published.claimToken,
          claimUrl: published.claimUrl,
        };
        await kv.put(`demo:${useSlug}`, JSON.stringify(payload), DEMO_TTL_SECONDS);
        publishInfo = {
          slug: useSlug,
          url: published.url,
          hostProvider: published.hostProvider,
          claimUrl: published.claimUrl,
          claimToken: published.claimToken,
          externalSlug: published.externalSlug,
        };
      }

      res.json({
        ...edited,
        publishInfo,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Website edit failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/builder/backend-qa', async (req: Request, res: Response) => {
    try {
      const {
        question,
        backendGuide,
        businessName,
        pageStructure,
        integrations,
        history,
      } = req.body as {
        question?: string;
        backendGuide?: import('./src/lib/types').BackendGuideData;
        businessName?: string;
        pageStructure?: string;
        integrations?: string[];
        history?: Array<{ role: 'user' | 'assistant'; text: string }>;
      };

      if (!question?.trim()) {
        res.status(400).json({ error: 'Question is required.' });
        return;
      }

      const answer = await askBackendHostingAssistant({
        question: question.trim(),
        backendGuide,
        businessName,
        pageStructure,
        integrations,
        history,
        apiKey: process.env.GEMINI_API_KEY,
      });

      res.json({ answer });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to answer question.';
      res.status(500).json({ error: message });
    }
  });

  // 7d. Website Uptime & SSL Monitor Check
  app.post('/api/monitor/check', async (req: Request, res: Response) => {
    try {
      const { url } = (req.body || {}) as { url?: string };
      if (!url?.trim()) {
        res.status(400).json({ error: 'Website URL is required.' });
        return;
      }
      const report = await checkLiveWebsiteHealth(url);
      res.json({ report });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Site health check failed.',
      });
    }
  });

  // 8. Standalone Demo Viewer (/demo/:slug)
  app.get('/demo/:slug', async (req: Request, res: Response) => {
    const { slug } = req.params;
    const raw = await kv.get(`demo:${slug}`);
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');

    if (!raw) {
      res.status(404).setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(renderExpiredDemoHtml());
      return;
    }

    try {
      const payload = JSON.parse(raw) as StoredDemoPayload;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.send(payload.html);
    } catch {
      res.status(404).setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(renderExpiredDemoHtml());
    }
  });

  // 9. Frontend Vite / Static Middleware
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PrimeLeads server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
