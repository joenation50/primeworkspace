import { nanoid } from 'nanoid';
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
} from '../../src/lib/auth';
import { runWebsiteAudit } from '../../src/lib/audit';
import { extractBrandPalette } from '../../src/lib/brand';
import { buildDemoHtml } from '../../src/lib/demo-builder';
import { categoryToTemplate, TEMPLATE_FAMILIES } from '../../src/lib/demo-templates';
import { DESIGN_LANGUAGES } from '../../src/lib/design-languages';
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
} from '../../src/lib/gemini';
import { fetchDemoImages } from '../../src/lib/images';
import { searchLeadsOverpass, suggestLocations } from '../../src/lib/osm';
import { endExternalHostPreview, publishToExternalHost } from '../../src/lib/ship';
import { checkLiveWebsiteHealth } from '../../src/lib/agency-server';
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
} from '../../src/lib/types';

interface KVNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

interface Env extends AuthEnvLike {
  DEMOS?: KVNamespace;
  GEMINI_API_KEY?: string;
  GEMINI_API_KEYS?: string;
  GEMINI_API_KEY_2?: string;
  GEMINI_API_KEY_3?: string;
  GEMINI_API_KEY_4?: string;
  GEMINI_API_KEY_5?: string;
}

interface EventContext {
  request: Request;
  env: Env;
  params: Record<string, string | string[]>;
}

const DEMO_TTL_SECONDS = 1209600; // 14 days

function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
  });
}

function makeAuthKv(env: Env): KvLike | undefined {
  if (!env.DEMOS) return undefined;
  return {
    get: (k: string) => env.DEMOS!.get(k),
    put: (k: string, v: string, ttl?: number) =>
      env.DEMOS!.put(k, v, ttl ? { expirationTtl: Math.max(60, ttl) } : undefined),
  };
}

function renderEndedHtml(myWhatsApp?: string): string {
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
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 1.5rem; background: #0F172A; color: #F8FAFC; font-family: system-ui, -apple-system, sans-serif; }
    .card { max-width: 440px; width: 100%; padding: 2rem; border-radius: 20px; background: #1E293B; border: 1px solid rgba(255,255,255,0.1); text-align: center; }
    h1 { font-size: 1.5rem; margin: 0 0 0.75rem; }
    p { color: #94A3B8; line-height: 1.6; margin: 0 0 1.5rem; }
    a { display: inline-block; background: #22C55E; color: #052E16; font-weight: 700; padding: 0.75rem 1.4rem; border-radius: 12px; text-decoration: none; }
  </style>
</head>
<body>
  <div class="card">
    <h1>This preview has ended.</h1>
    <p>Preview links stay live on demand or up to 14 days. Request a fresh link or ask to publish the live site.</p>
    <a href="${waHref}">Request Fresh Preview</a>
  </div>
</body>
</html>`;
}

export async function onRequest(context: EventContext): Promise<Response> {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();
  const isHttps = url.protocol === 'https:';
  const authKv = makeAuthKv(env);
  configureRuntimeGeminiEnv(env as unknown as Record<string, unknown>);

  try {
    // 0. Auth & Session routes
    if (method === 'GET' && path === '/api/auth/session') {
      const [{ user }, summary] = await Promise.all([
        resolveRequestSession({
          authorizationHeader: request.headers.get('authorization'),
          cookieHeader: request.headers.get('cookie'),
          method,
          originHeader: request.headers.get('origin'),
          hostHeader: request.headers.get('x-forwarded-host') || request.headers.get('host') || url.host,
          env,
          kv: authKv,
        }),
        getAuthStatusSummary(env, authKv),
      ]);
      return json({
        authenticated: Boolean(user),
        user,
        needsBootstrap: summary.needsBootstrap,
        envAdminConfigured: summary.envAdminConfigured,
        envMarketerConfigured: summary.envMarketerConfigured,
        hasMarketerConfigured: summary.hasMarketerConfigured,
      });
    }

    if (method === 'POST' && path === '/api/auth/login') {
      const body = (await request.json().catch(() => ({}))) as {
        username?: string;
        password?: string;
      };
      if (!body.username?.trim() || !body.password) {
        return json({ error: 'Username and password are required.' }, 400);
      }
      const user = await authenticateLogin(body.username, body.password, env, authKv);
      if (!user) {
        return json({ error: 'Invalid username or password.' }, 401);
      }
      const token = await signSessionToken(user, env, authKv);
      return json(
        { user, token },
        200,
        { 'Set-Cookie': buildSetSessionCookie(token, isHttps) }
      );
    }

    if (method === 'POST' && path === '/api/auth/bootstrap') {
      const body = (await request.json().catch(() => ({}))) as {
        username?: string;
        password?: string;
      };
      const cleanUser = (body.username || '').trim();
      if (cleanUser.length < 2 || !body.password || body.password.length < 8) {
        return json(
          { error: 'Enter an admin username (2+ chars) and a password of at least 8 characters.' },
          400
        );
      }
      const envCreds = resolveEnvCredentials(env);
      const registry = await readAuthRegistry(authKv);
      if (envCreds.admin || registry.admin) {
        return json({ error: 'Admin account is already initialized.' }, 409);
      }
      if (!authKv) {
        return json(
          { error: 'Configure ADMIN_USERNAME and ADMIN_PASSWORD env variables or bind DEMOS KV storage.' },
          500
        );
      }
      const { salt, hash } = await hashPassword(body.password);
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
      return json(
        { user, token },
        201,
        { 'Set-Cookie': buildSetSessionCookie(token, isHttps) }
      );
    }

    if (method === 'POST' && path === '/api/auth/logout') {
      return json({ ok: true }, 200, { 'Set-Cookie': buildClearSessionCookie(isHttps) });
    }

    // Global RBAC & CSRF Enforcement for all protected /api/* routes
    if (!isPublicApiRoute(method, path)) {
      const { user, csrfRejected } = await resolveRequestSession({
        authorizationHeader: request.headers.get('authorization'),
        cookieHeader: request.headers.get('cookie'),
        method,
        originHeader: request.headers.get('origin'),
        hostHeader: request.headers.get('x-forwarded-host') || request.headers.get('host') || url.host,
        env,
        kv: authKv,
      });
      if (csrfRejected) {
        return json({ error: 'Cross-origin request rejected.' }, 403);
      }
      if (!user) {
        return json({ error: 'Authentication required. Please sign in.' }, 401);
      }
      if (isAdminOnlyApiRoute(method, path) && user.role !== 'admin') {
        return json({ error: 'Admin access required for this feature.' }, 403);
      }
    }

    // Admin Team Management endpoints
    if (method === 'GET' && path === '/api/auth/team') {
      const summary = await getAuthStatusSummary(env, authKv);
      return json(summary);
    }

    if (method === 'POST' && path === '/api/auth/marketers') {
      const body = (await request.json().catch(() => ({}))) as {
        username?: string;
        password?: string;
      };
      const cleanUser = (body.username || '').trim();
      if (cleanUser.length < 2 || !body.password || body.password.length < 8) {
        return json(
          { error: 'Marketer username (2+ chars) and password (8+ chars) are required.' },
          400
        );
      }
      if (!authKv) {
        return json(
          { error: 'Configure MARKETER_USERNAME / MARKETER_PASSWORD env variables or bind DEMOS KV.' },
          500
        );
      }
      const registry = await readAuthRegistry(authKv);
      const { salt, hash } = await hashPassword(body.password);
      registry.marketers = registry.marketers.filter(
        (m) => m.username.toLowerCase() !== cleanUser.toLowerCase()
      );
      registry.marketers.push({
        username: cleanUser,
        displayName: cleanUser,
        salt,
        hash,
        createdAt: Date.now(),
      });
      await writeAuthRegistry(registry, authKv);
      const summary = await getAuthStatusSummary(env, authKv);
      return json(summary);
    }

    const delMarketerMatch = path.match(/^\/api\/auth\/marketers\/([^/]+)$/);
    if (method === 'DELETE' && delMarketerMatch) {
      if (!authKv) {
        return json({ error: 'Persistent store unavailable.' }, 500);
      }
      const target = decodeURIComponent(delMarketerMatch[1]).trim().toLowerCase();
      const registry = await readAuthRegistry(authKv);
      registry.marketers = registry.marketers.filter(
        (m) => m.username.toLowerCase() !== target
      );
      await writeAuthRegistry(registry, authKv);
      const summary = await getAuthStatusSummary(env, authKv);
      return json(summary);
    }

    // 1. GET /api/locations/suggest
    if (method === 'GET' && path === '/api/locations/suggest') {
      const q = (url.searchParams.get('q') || '').trim();
      const country = (url.searchParams.get('country') || '').trim();
      if (q.length < 2) return json({ suggestions: [] });
      const suggestions = await suggestLocations(q, country);
      return json({ suggestions });
    }

    // 2. POST /api/leads/search
    if (method === 'POST' && path === '/api/leads/search') {
      const body = (await request.json()) as {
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
      if (!body.city?.trim() || !body.niche?.trim()) {
        return json({ error: 'Both location and niche are required.' }, 400);
      }
      const result = await searchLeadsOverpass({
        city: body.city,
        countryCode: body.countryCode || body.country,
        lat: body.lat,
        lon: body.lon,
        niche: body.niche,
        radiusMeters: Number(body.radius) || 25000,
        noWebsite: Boolean(body.noWebsite),
        hasPhone: Boolean(body.hasPhone),
        outdatedOnly: Boolean(body.outdatedOnly),
        requireContact: body.requireContact !== false,
        geminiApiKey: env.GEMINI_API_KEY,
        useGoogleMapsWeb: body.useGoogleMapsWeb !== false,
        forceRefresh: Boolean(body.forceRefresh),
      });
      return json(result);
    }

    // 2b. POST /api/leads/verify
    if (method === 'POST' && path === '/api/leads/verify') {
      const body = (await request.json()) as { leadData?: Partial<Lead> };
      if (!body.leadData?.name?.trim()) {
        return json({ error: 'Business name is required to verify.' }, 400);
      }
      const verified = await verifyLeadOnlineAndSocials({
        lead: body.leadData,
        apiKey: env.GEMINI_API_KEY,
      });
      return json({ verified });
    }

    // 2c. POST /api/leads/swot
    if (method === 'POST' && path === '/api/leads/swot') {
      const body = (await request.json()) as { leadData?: Lead };
      if (!body.leadData?.name?.trim()) {
        return json({ error: 'Lead data is required.' }, 400);
      }
      const swot = await generateAiSwotAnalysis({
        lead: body.leadData,
        apiKey: env.GEMINI_API_KEY,
      });
      return json({ swot });
    }

    // 3. POST /api/audit
    if (method === 'POST' && path === '/api/audit') {
      const body = (await request.json()) as {
        url?: string;
        leadData?: Partial<Lead>;
      };
      const audit = await runWebsiteAudit({
        url: body.url || body.leadData?.website || '',
        leadName: body.leadData?.name,
      });
      return json({ audit });
    }

    // 4. POST /api/brand
    if (method === 'POST' && path === '/api/brand') {
      const body = (await request.json()) as {
        url?: string;
        designLanguage?: DesignLanguageId;
      };
      if (!body.url) return json({ palette: null });
      const palette = await extractBrandPalette(
        body.url,
        body.designLanguage || 'minimal_lux'
      );
      return json({ palette });
    }

    // 5. POST /api/ai/generate
    if (method === 'POST' && path === '/api/ai/generate') {
      const body = (await request.json()) as {
        type?: OutreachType;
        leadData?: Partial<Lead>;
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
        type: body.type || 'whatsapp',
        lead: body.leadData || {},
        auditIssues: body.auditIssues || [],
        myServiceDescription:
          body.myServiceDescription ||
          'At PrimeWeb Designs, we design fast, mobile-first local business websites delivered in 7 days.',
        myName: body.myName || 'Joseph',
        agencyName: body.agencyName || 'PrimeWeb Designs',
        demoUrl: body.demoUrl,
        attachedImages: body.attachedImages,
        additionalInfo: body.additionalInfo,
        templateExample: body.templateExample,
        apiKey: env.GEMINI_API_KEY,
      });
      return json(result);
    }

    // 6. POST /api/reply/coach
    if (method === 'POST' && path === '/api/reply/coach') {
      const body = (await request.json()) as {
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
      const hasText = Boolean(body.prospectReply?.trim());
      const hasFiles = Array.isArray(body.attachments) && body.attachments.length > 0;
      if (!hasText && !hasFiles) {
        return json({ error: 'Enter a question or attach an image/file.' }, 400);
      }
      const coaching = await coachProspectReply({
        prospectReply: body.prospectReply,
        attachments: body.attachments,
        history: body.history,
        leadContext: body.leadContext,
        leadName: body.leadName,
        leadCategory: body.leadCategory,
        auditIssues: body.auditIssues,
        myName: body.myName || 'Joseph',
        agencyName: body.agencyName || 'PrimeWeb Designs',
        myServiceDescription:
          body.myServiceDescription ||
          'At PrimeWeb Designs, we build fast, mobile-first websites for local businesses.',
        apiKey: env.GEMINI_API_KEY,
      });
      return json(coaching);
    }

    // 6b. POST /api/quote/coach (Marketer & Admin)
    if (method === 'POST' && path === '/api/quote/coach') {
      const body = (await request.json()) as {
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
        Boolean(body.businessName?.trim()) ||
        Boolean(body.clientMessage?.trim()) ||
        (Array.isArray(body.attachments) && body.attachments.length > 0);
      if (!hasInputs) {
        return json(
          { error: 'Enter business details, a client message, or attach a screenshot.' },
          400
        );
      }
      const quoteRes = await generateQuoteAndValueCoach({
        businessName: body.businessName,
        businessType: body.businessType,
        city: body.city,
        currency: body.currency,
        budgetTarget: body.budgetTarget,
        vocabularyLevel: body.vocabularyLevel,
        developerTargetPrice: body.developerTargetPrice,
        scopeItems: body.scopeItems,
        customDeliverables: body.customDeliverables,
        clientMessage: body.clientMessage,
        attachments: body.attachments,
        history: body.history,
        leadContext: body.leadContext,
        myName: body.myName,
        agencyName: body.agencyName,
        apiKey: env.GEMINI_API_KEY,
      });
      return json(quoteRes);
    }

    // 7. POST /api/demo/generate
    if (method === 'POST' && path === '/api/demo/generate') {
      const body = (await request.json()) as {
        leadData?: Partial<Lead>;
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

      const leadData = body.leadData || {};
      const hostProvider: ExternalHostProvider = body.hostProvider || 'ship_page';
      const targetLanguage = body.targetLanguage || 'auto';
      const enableInternetResearch = body.enableInternetResearch !== false;

      const autoMatch = categoryToTemplate(
        leadData.category || leadData.niche || 'generic',
        leadData.osmTags
      );
      const family: TemplateFamilyId =
        body.familyId && TEMPLATE_FAMILIES[body.familyId]
          ? body.familyId
          : autoMatch.family;
      const familySpec = TEMPLATE_FAMILIES[family];
      const variant =
        body.variantId && familySpec.variants[body.variantId]
          ? body.variantId
          : autoMatch.variant in familySpec.variants
            ? autoMatch.variant
            : Object.keys(familySpec.variants)[0];
      const variantSpec = familySpec.variants[variant];
      const designLanguage: DesignLanguageId =
        body.designLanguage && DESIGN_LANGUAGES[body.designLanguage]
          ? body.designLanguage
          : variantSpec.designLanguage;
      const langSpec = DESIGN_LANGUAGES[designLanguage];

      const paletteMode = body.paletteMode || 'auto';
      const kvGet = env.DEMOS ? (k: string) => env.DEMOS!.get(k) : undefined;
      const kvPut = env.DEMOS
        ? (k: string, v: string, ttl: number) =>
            env.DEMOS!.put(k, v, { expirationTtl: Math.max(60, ttl) })
        : undefined;

      const validNamedImages = Array.isArray(body.namedImages)
        ? body.namedImages.filter((n) => n && typeof n.url === 'string' && n.url.trim().length > 0)
        : [];
      const cleanCustomImages =
        validNamedImages.length > 0
          ? validNamedImages.map((n) => n.url.trim())
          : Array.isArray(body.customImages)
            ? body.customImages.filter((u) => typeof u === 'string' && u.trim().length > 0)
            : [];
      const heroNamed =
        validNamedImages.find((n) => n.role === 'hero') || validNamedImages[0];
      const galleryNamedList = validNamedImages.filter((n) => n !== heroNamed);
      const galleryCaptions = galleryNamedList.map((n) => n.label || '');
      const cleanInspirationUrls = Array.isArray(body.inspirationUrls)
        ? body.inspirationUrls.filter((u) => typeof u === 'string' && u.trim().length > 0)
        : [];
      const imageBriefNote =
        validNamedImages.length > 0
          ? `\nUser-named photos: ${validNamedImages.map((n) => `${n.label} (${n.role})`).join(', ')}`
          : '';

      const [brandPaletteResult, imagesResult, researchResult] = await Promise.all([
        !leadData.brandPalette && leadData.website && paletteMode === 'auto'
          ? extractBrandPalette(leadData.website, designLanguage)
          : Promise.resolve(leadData.brandPalette || null),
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
              kvGet,
              kvPut
            ),
        enableInternetResearch
          ? researchBusinessOnline({
              name: leadData.name || '',
              category: leadData.category || leadData.niche || familySpec.label,
              city: leadData.city || '',
              address: leadData.address,
              website: leadData.website,
              customPrompt: `${body.customPrompt || ''}${imageBriefNote}`,
              inspirationUrls: cleanInspirationUrls,
              apiKey: env.GEMINI_API_KEY,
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

      const copyResult = await generateDemoCopy({
        lead: leadData,
        auditIssues: body.auditIssues || [],
        myServiceDescription:
          body.myServiceDescription || 'Fast mobile-first local business websites.',
        customPrompt: `${body.customPrompt || ''}${imageBriefNote}`,
        targetLanguage,
        researchSummary: researchResult.summary,
        researchHighlights: researchResult.highlights,
        researchSources: researchResult.sources,
        inspirationBrief: researchResult.inspiration?.summary,
        apiKey: env.GEMINI_API_KEY,
      });

      const slug = nanoid(12);
      const html = buildDemoHtml({
        slug,
        lead: leadData,
        family,
        variant,
        designLanguage,
        palette,
        copy: copyResult.copy,
        heroImage: imagesResult.hero,
        galleryImages: imagesResult.gallery,
        galleryCaptions,
        customPages: body.customPages,
        brandColors: body.brandColors,
        publicBusinessInfo: body.publicBusinessInfo,
        myName: body.myName || 'Joseph',
        agencyName: body.agencyName || 'PrimeWeb Designs',
        myWhatsApp: body.myWhatsApp || '',
        isExternalHost: hostProvider !== 'local',
        customDomain: body.customDomain,
      });

      const createdAt = Date.now();
      const expiresAt = createdAt + DEMO_TTL_SECONDS * 1000;
      const localUrl = `${url.origin}/demo/${slug}`;
      const published = await publishToExternalHost(
        html,
        hostProvider,
        localUrl
      );

      if (env.DEMOS) {
        await env.DEMOS.put(
          `demo:${slug}`,
          JSON.stringify({
            html,
            leadId: leadData.id,
            leadName: leadData.name || 'Demo Preview',
            family,
            variant,
            createdAt,
            myWhatsApp: body.myWhatsApp || '',
            customDomain: body.customDomain || undefined,
            externalUrl: published.url,
            hostProvider: published.hostProvider,
            externalSlug: published.externalSlug,
            claimToken: published.claimToken,
            claimUrl: published.claimUrl,
          }),
          { expirationTtl: DEMO_TTL_SECONDS }
        );
        await env.DEMOS.put(`demo:views:${slug}`, '0', {
          expirationTtl: DEMO_TTL_SECONDS,
        });
      }

      return json({
        slug,
        url: published.url,
        hostProvider: published.hostProvider,
        claimUrl: published.claimUrl,
        claimToken: published.claimToken,
        externalSlug: published.externalSlug,
        externalExpiresAt: published.externalExpiresAt,
        customDomain: body.customDomain || undefined,
        inspirationUrls: cleanInspirationUrls,
        langCode: copyResult.copy.langCode || 'en',
        researchSummary: researchResult.summary,
        researchSources: researchResult.sources,
        html,
        contentJson: copyResult.copy,
        family,
        variant,
        designLanguage,
        paletteSource: palette.source,
        palette,
        brandPalette,
        usedCopyFallback: copyResult.usedFallback,
        imageSource: imagesResult.source,
        createdAt,
        expiresAt,
      });
    }

    // 8. Demo view / stats / rehost / teardown / delete routes
    const viewMatch = path.match(/^\/api\/demo\/([^/]+)\/view$/);
    if (method === 'POST' && viewMatch) {
      const slug = viewMatch[1];
      if (!env.DEMOS) return json({ views: 0 });
      const currentRaw = await env.DEMOS.get(`demo:views:${slug}`);
      const next = (parseInt(currentRaw || '0', 10) || 0) + 1;
      await env.DEMOS.put(`demo:views:${slug}`, String(next), {
        expirationTtl: DEMO_TTL_SECONDS,
      });
      return json({ views: next });
    }

    const statsMatch = path.match(/^\/api\/demo\/([^/]+)\/stats$/);
    if (method === 'GET' && statsMatch) {
      const slug = statsMatch[1];
      if (!env.DEMOS) return json({ views: 0, active: false });
      const [viewsRaw, demoRaw] = await Promise.all([
        env.DEMOS.get(`demo:views:${slug}`),
        env.DEMOS.get(`demo:${slug}`),
      ]);
      return json({
        views: parseInt(viewsRaw || '0', 10) || 0,
        active: Boolean(demoRaw),
      });
    }

    const rehostMatch = path.match(/^\/api\/demo\/([^/]+)\/rehost$/);
    if (method === 'POST' && rehostMatch) {
      const slug = rehostMatch[1];
      const body = (await request.json()) as {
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
      if (!body.html) {
        return json({ error: 'Saved HTML is required to re-host.' }, 400);
      }
      const finalHtml = injectCustomDomainMeta(body.html, body.customDomain);
      const createdAt = Date.now();
      const expiresAt = createdAt + DEMO_TTL_SECONDS * 1000;
      const localUrl = `${url.origin}/demo/${slug}`;
      const published = await publishToExternalHost(
        finalHtml,
        body.hostProvider || 'ship_page',
        localUrl
      );
      if (env.DEMOS) {
        await env.DEMOS.put(
          `demo:${slug}`,
          JSON.stringify({
            html: finalHtml,
            leadId: body.leadId,
            leadName: body.leadName || 'Demo Preview',
            family: body.family || 'generic',
            variant: body.variant || 'minimal',
            createdAt,
            myWhatsApp: body.myWhatsApp || '',
            customDomain: body.customDomain || undefined,
            externalUrl: published.url,
            hostProvider: published.hostProvider,
            externalSlug: published.externalSlug,
            claimToken: published.claimToken,
            claimUrl: published.claimUrl,
          }),
          { expirationTtl: DEMO_TTL_SECONDS }
        );
        await env.DEMOS.put(
          `demo:views:${slug}`,
          String(Number(body.viewCount) || 0),
          { expirationTtl: DEMO_TTL_SECONDS }
        );
      }
      return json({
        slug,
        url: published.url,
        hostProvider: published.hostProvider,
        claimUrl: published.claimUrl,
        claimToken: published.claimToken,
        externalSlug: published.externalSlug,
        externalExpiresAt: published.externalExpiresAt,
        customDomain: body.customDomain || undefined,
        html: finalHtml,
        expiresAt,
      });
    }

    const teardownMatch = path.match(/^\/api\/demo\/([^/]+)\/teardown$/);
    const delMatch = path.match(/^\/api\/demo\/([^/]+)$/);
    if (
      (method === 'POST' && teardownMatch) ||
      (method === 'DELETE' && delMatch)
    ) {
      const slug = (teardownMatch || delMatch)![1];
      let body: {
        externalUrl?: string;
        hostProvider?: ExternalHostProvider;
        externalSlug?: string;
        claimToken?: string;
        claimUrl?: string;
        myWhatsApp?: string;
      } = {};
      try {
        body = (await request.json()) as typeof body;
      } catch {
        // empty body is valid
      }

      let stored: typeof body = {};
      if (env.DEMOS) {
        const raw = await env.DEMOS.get(`demo:${slug}`);
        if (raw) {
          try {
            stored = JSON.parse(raw) as typeof body;
          } catch {
            // ignore
          }
        }
      }

      const teardownRes = await endExternalHostPreview({
        hostProvider: stored.hostProvider || body.hostProvider,
        externalUrl: stored.externalUrl || body.externalUrl,
        externalSlug: stored.externalSlug || body.externalSlug,
        claimToken: stored.claimToken || body.claimToken,
        claimUrl: stored.claimUrl || body.claimUrl,
        endedHtml: renderEndedHtml(stored.myWhatsApp || body.myWhatsApp),
      });

      if (env.DEMOS) {
        await Promise.all([
          env.DEMOS.delete(`demo:${slug}`),
          env.DEMOS.delete(`demo:views:${slug}`),
        ]);
      }
      return json({ ok: true, ...teardownRes });
    }

    // 9a. Pre-build Research & Requirement Clarification
    if (method === 'POST' && path === '/api/builder/clarify') {
      const body = (await request.json()) as {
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
      if (!body.name?.trim() && !body.prompt?.trim()) {
        return json({ error: 'Enter a project name or prompt first.' }, 400);
      }
      const clarified = await clarifyWebsiteRequirements({
        name: body.name?.trim() || body.leadData?.name || 'Custom Studio Site',
        prompt: body.prompt?.trim() || '',
        designStyle: body.designStyle,
        pageStructure: body.pageStructure || 'multipage',
        customPages: body.customPages,
        backendIntegrations: body.backendIntegrations,
        targetLanguage: body.targetLanguage,
        codeStack: body.codeStack,
        leadData: body.leadData,
        apiKey: env.GEMINI_API_KEY,
      });
      return json(clarified);
    }

    // 9b. Website Builder Studio (DesignArena + Freebuff Live Editor)
    if (method === 'POST' && path === '/api/builder/generate') {
      const body = (await request.json()) as {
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
      if (!body.prompt?.trim() && !body.name?.trim()) {
        return json({ error: 'Please describe the website you want to build.' }, 400);
      }

      const generated = await generateStudioWebsite({
        name: body.name?.trim() || body.leadData?.name || 'Custom Studio Site',
        prompt: body.prompt?.trim() || `Build a high-converting website for ${body.name}`,
        designStyle: body.designStyle || 'neo_brutal',
        mode: body.mode || 'arena',
        pageStructure: body.pageStructure || 'single',
        customPages: body.customPages,
        codeStack: body.codeStack,
        targetLanguage: body.targetLanguage,
        brandColors: body.brandColors,
        publicBusinessInfo: body.publicBusinessInfo,
        integrationModes: body.integrationModes,
        backendPreset: body.backendPreset,
        backendIntegrations: body.backendIntegrations,
        includeFreeQuoteSection: body.includeFreeQuoteSection,
        customDomain: body.customDomain,
        inspirationUrls: body.inspirationUrls,
        attachedImages: body.attachedImages,
        namedImages: body.namedImages,
        leadData: body.leadData,
        apiKey: env.GEMINI_API_KEY,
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

      if (body.publish) {
        const slug = nanoid(12);
        const localUrl = `${url.origin}/demo/${slug}`;
        const published = await publishToExternalHost(
          generated.html,
          body.hostProvider || 'ship_page',
          localUrl
        );
        if (env.DEMOS) {
          await env.DEMOS.put(
            `demo:${slug}`,
            JSON.stringify({
              html: generated.html,
              leadId: body.leadData?.id,
              leadName: body.name?.trim() || 'Studio Project',
              family: 'generic',
              variant: String(body.designStyle || 'neo_brutal'),
              createdAt: Date.now(),
              customDomain: body.customDomain || undefined,
              externalUrl: published.url,
              hostProvider: published.hostProvider,
              externalSlug: published.externalSlug,
              claimToken: published.claimToken,
              claimUrl: published.claimUrl,
            }),
            { expirationTtl: DEMO_TTL_SECONDS }
          );
        }
        publishInfo = {
          slug,
          url: published.url,
          hostProvider: published.hostProvider,
          claimUrl: published.claimUrl,
          claimToken: published.claimToken,
          externalSlug: published.externalSlug,
        };
      }

      return json({ ...generated, publishInfo });
    }

    if (method === 'POST' && path === '/api/builder/edit') {
      const body = (await request.json()) as {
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
      if (!body.currentHtml?.trim() || !body.instruction?.trim()) {
        return json({ error: 'Current HTML and edit instruction are required.' }, 400);
      }

      const edited = await editStudioWebsite({
        currentHtml: body.currentHtml,
        instruction: body.instruction.trim(),
        pageStructure: body.pageStructure,
        customPages: body.customPages,
        brandColors: body.brandColors,
        publicBusinessInfo: body.publicBusinessInfo,
        backendIntegrations: body.backendIntegrations,
        customDomain: body.customDomain,
        attachedImages: body.attachedImages,
        namedImages: body.namedImages,
        targetLanguage: body.targetLanguage,
        apiKey: env.GEMINI_API_KEY,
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

      if (body.republish) {
        const useSlug = body.slug || nanoid(12);
        const localUrl = `${url.origin}/demo/${useSlug}`;
        const published = await publishToExternalHost(
          edited.html,
          body.hostProvider || 'ship_page',
          localUrl
        );
        if (env.DEMOS) {
          await env.DEMOS.put(
            `demo:${useSlug}`,
            JSON.stringify({
              html: edited.html,
              leadName: body.projectName || 'Studio Project',
              family: 'generic',
              variant: 'studio',
              createdAt: Date.now(),
              customDomain: body.customDomain || undefined,
              externalUrl: published.url,
              hostProvider: published.hostProvider,
              externalSlug: published.externalSlug,
              claimToken: published.claimToken,
              claimUrl: published.claimUrl,
            }),
            { expirationTtl: DEMO_TTL_SECONDS }
          );
        }
        publishInfo = {
          slug: useSlug,
          url: published.url,
          hostProvider: published.hostProvider,
          claimUrl: published.claimUrl,
          claimToken: published.claimToken,
          externalSlug: published.externalSlug,
        };
      }

      return json({ ...edited, publishInfo });
    }

    if (method === 'POST' && path === '/api/builder/backend-qa') {
      const body = (await request.json()) as {
        question?: string;
        backendGuide?: import('../../src/lib/types').BackendGuideData;
        businessName?: string;
        pageStructure?: string;
        integrations?: string[];
        history?: Array<{ role: 'user' | 'assistant'; text: string }>;
      };
      if (!body.question?.trim()) {
        return json({ error: 'Question is required.' }, 400);
      }
      const answer = await askBackendHostingAssistant({
        question: body.question.trim(),
        backendGuide: body.backendGuide,
        businessName: body.businessName,
        pageStructure: body.pageStructure,
        integrations: body.integrations,
        history: body.history,
        apiKey: env.GEMINI_API_KEY,
      });
      return json({ answer });
    }

    // 10. Website Uptime & SSL Monitor Check
    if (method === 'POST' && path === '/api/monitor/check') {
      const body = (await request.json().catch(() => ({}))) as { url?: string };
      if (!body.url?.trim()) {
        return json({ error: 'Website URL is required.' }, 400);
      }
      const report = await checkLiveWebsiteHealth(body.url);
      return json({ report });
    }

    return json({ error: 'Not found' }, 404);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Server error';
    return json({ error: message }, 500);
  }
}
