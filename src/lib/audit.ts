import type { AuditReport, WebsiteStatus } from './types';
import { normalizeSafePublicHttpUrl } from './url-safety';

function extractDomain(urlStr: string): string {
  try {
    return new URL(urlStr).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function detectTechStack(html: string, headers: Headers): string[] {
  const found = new Set<string>();
  const lower = html.toLowerCase();
  const poweredBy = (headers.get('x-powered-by') || '').toLowerCase();
  const server = (headers.get('server') || '').toLowerCase();

  if (lower.includes('wp-content') || lower.includes('wp-includes')) found.add('WordPress');
  if (lower.includes('wix.com') || lower.includes('wixstatic.com')) found.add('Wix');
  if (lower.includes('squarespace.com') || lower.includes('static1.squarespace')) found.add('Squarespace');
  if (lower.includes('weebly.com')) found.add('Weebly');
  if (lower.includes('godaddy') || lower.includes('wsimg.com')) found.add('GoDaddy Builder');
  if (lower.includes('cdn.shopify.com')) found.add('Shopify');
  if (lower.includes('webflow.com') || lower.includes('website-files.com')) found.add('Webflow');
  if (lower.includes('__next') || poweredBy.includes('next.js')) found.add('Next.js');
  if (lower.includes('jquery')) found.add('jQuery');
  if (lower.includes('bootstrap')) found.add('Bootstrap');
  if (server.includes('cloudflare')) found.add('Cloudflare');

  return Array.from(found);
}

function extractSocials(html: string): string[] {
  const patterns = [
    /https?:\/\/(?:www\.)?instagram\.com\/[a-zA-Z0-9._-]+/gi,
    /https?:\/\/(?:www\.)?facebook\.com\/[a-zA-Z0-9._-]+/gi,
    /https?:\/\/(?:www\.)?linkedin\.com\/(?:company|in)\/[a-zA-Z0-9._-]+/gi,
    /https?:\/\/(?:www\.)?tiktok\.com\/@[a-zA-Z0-9._-]+/gi,
  ];
  const found = new Set<string>();
  for (const re of patterns) {
    const matches = html.match(re) ?? [];
    for (const m of matches.slice(0, 2)) {
      found.add(m);
    }
  }
  return Array.from(found);
}

export async function runWebsiteAudit(params: {
  url?: string;
  leadName?: string;
  psiKey?: string;
}): Promise<AuditReport> {
  const rawUrl = (params.url || '').trim();
  if (!rawUrl) {
    return {
      url: '',
      reachable: false,
      https: false,
      hasViewportMeta: false,
      techStack: [],
      socials: [],
      screenshotUrl: '',
      issues: ['No website listed — prospects rely solely on map pins or word of mouth.'],
      websiteStatus: 'none',
      auditedAt: Date.now(),
    };
  }

  const targetUrl = normalizeSafePublicHttpUrl(rawUrl);
  if (!targetUrl) {
    return {
      url: rawUrl,
      reachable: false,
      https: false,
      hasViewportMeta: false,
      techStack: [],
      socials: [],
      screenshotUrl: '',
      issues: ['Provided URL is not a valid public website address.'],
      websiteStatus: 'outdated',
      auditedAt: Date.now(),
    };
  }
  const domain = extractDomain(targetUrl);
  const screenshotUrl = `https://s0.wp.com/mshots/v1/${encodeURIComponent(targetUrl)}?w=600`;

  const fetchSite = async () => {
    const start = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const res = await fetch(targetUrl, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'PrimeLeads/1.0 (+https://primeleads.app)',
          Accept: 'text/html,application/xhtml+xml',
        },
        redirect: 'follow',
      });
      const responseTimeMs = Date.now() - start;
      const html = (await res.text()).slice(0, 200_000);
      return {
        ok: res.ok,
        statusCode: res.status,
        finalUrl: res.url || targetUrl,
        responseTimeMs,
        headers: res.headers,
        html,
      };
    } finally {
      clearTimeout(timer);
    }
  };

  const fetchRdap = async () => {
    if (!domain) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    try {
      const res = await fetch(`https://rdap.org/domain/${encodeURIComponent(domain)}`, {
        signal: controller.signal,
        headers: { 'User-Agent': 'PrimeLeads/1.0' },
      });
      if (!res.ok) return null;
      const json = (await res.json()) as {
        events?: Array<{ eventAction?: string; eventDate?: string }>;
        entities?: Array<{ vcardArray?: unknown[] }>;
      };
      const reg = json.events?.find((e) => e.eventAction === 'registration');
      return {
        createdAt: reg?.eventDate ? reg.eventDate.slice(0, 10) : null,
      };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const fetchPsi = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2800);
    try {
      const keyParam = params.psiKey ? `&key=${encodeURIComponent(params.psiKey)}` : '';
      const res = await fetch(
        `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(targetUrl)}&strategy=mobile${keyParam}`,
        { signal: controller.signal }
      );
      if (!res.ok) return null;
      const json = (await res.json()) as {
        lighthouseResult?: { categories?: { performance?: { score?: number } } };
      };
      const score = json.lighthouseResult?.categories?.performance?.score;
      return typeof score === 'number' ? Math.round(score * 100) : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const [siteResult, rdapResult, psiResult] = await Promise.allSettled([
    fetchSite(),
    fetchRdap(),
    fetchPsi(),
  ]);

  const site = siteResult.status === 'fulfilled' ? siteResult.value : null;
  const rdap = rdapResult.status === 'fulfilled' ? rdapResult.value : null;
  const psiMobileScore = psiResult.status === 'fulfilled' ? psiResult.value : null;

  const issues: string[] = [];

  if (!site || !site.ok) {
    issues.push('Website is unreachable or returning an error right now.');
    return {
      url: targetUrl,
      reachable: false,
      statusCode: site?.statusCode,
      https: targetUrl.startsWith('https://'),
      hasViewportMeta: false,
      techStack: [],
      socials: [],
      screenshotUrl,
      psiMobileScore,
      domainCreatedAt: rdap?.createdAt ?? null,
      issues,
      websiteStatus: 'outdated',
      auditedAt: Date.now(),
    };
  }

  const https = site.finalUrl.startsWith('https://');
  if (!https) {
    issues.push('Site loads over insecure HTTP (shows "Not Secure" warning in Chrome).');
  }

  const hasViewportMeta = /<meta[^>]+name=["']viewport["']/i.test(site.html);
  if (!hasViewportMeta) {
    issues.push('Missing mobile viewport tag — layout shrinks awkwardly on smartphones.');
  }

  if (site.responseTimeMs > 2500) {
    issues.push(`Slow server response (${(site.responseTimeMs / 1000).toFixed(1)}s before page renders).`);
  }

  const titleMatch = site.html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch?.[1]?.replace(/\s+/g, ' ').trim();
  if (!title || title.length < 5) {
    issues.push('Missing or weak page title for local Google search visibility.');
  }

  const hasMetaDesc = /<meta[^>]+name=["']description["'][^>]+content=["'][^"']{15,}/i.test(
    site.html
  );
  if (!hasMetaDesc) {
    issues.push('No meta description found — Google search snippets look unpolished.');
  }

  const hasClickablePhone = /href=["']tel:/i.test(site.html);
  if (!hasClickablePhone) {
    issues.push('No tap-to-call phone link — mobile visitors cannot call in one tap.');
  }

  const copyrightMatches = Array.from(
    site.html.matchAll(/(?:©|&copy;|copyright)\s*(?:19|20)\d{2}/gi)
  );
  let copyrightYear: number | null = null;
  if (copyrightMatches.length > 0) {
    const years = copyrightMatches
      .map((m) => parseInt(m[0].match(/(?:19|20)\d{2}/)?.[0] || '0', 10))
      .filter((y) => y > 1995 && y <= new Date().getFullYear() + 1);
    if (years.length > 0) {
      copyrightYear = Math.max(...years);
    }
  }
  const currentYear = new Date().getFullYear();
  if (copyrightYear && copyrightYear < currentYear - 2) {
    issues.push(`Footer copyright still reads ${copyrightYear} — signals an unmaintained site.`);
  }

  const techStack = detectTechStack(site.html, site.headers);
  const socials = extractSocials(site.html);

  if (
    techStack.includes('Wix') ||
    techStack.includes('Weebly') ||
    techStack.includes('GoDaddy Builder')
  ) {
    issues.push(`Built on legacy ${techStack.find((t) => ['Wix', 'Weebly', 'GoDaddy Builder'].includes(t))} template with heavy scripts.`);
  }

  if (site.finalUrl.includes('facebook.com') || site.finalUrl.includes('instagram.com')) {
    issues.push('Website link points to a social media page instead of an owned domain.');
  }

  if (typeof psiMobileScore === 'number' && psiMobileScore < 65) {
    issues.push(`Low mobile PageSpeed score (${psiMobileScore}/100).`);
  }

  if (issues.length === 0) {
    issues.push('Technical baseline looks healthy; opportunity lies in conversion & booking flow.');
  }

  const websiteStatus: WebsiteStatus =
    !https ||
    !hasViewportMeta ||
    (copyrightYear !== null && copyrightYear < currentYear - 2) ||
    site.finalUrl.includes('facebook.com') ||
    site.finalUrl.includes('instagram.com') ||
    issues.length >= 2
      ? 'outdated'
      : 'ok';

  return {
    url: site.finalUrl,
    reachable: true,
    statusCode: site.statusCode,
    responseTimeMs: site.responseTimeMs,
    https,
    hasViewportMeta,
    title,
    copyrightYear,
    techStack,
    socials,
    screenshotUrl,
    psiMobileScore,
    domainCreatedAt: rdap?.createdAt ?? null,
    issues,
    websiteStatus,
    auditedAt: Date.now(),
  };
}
