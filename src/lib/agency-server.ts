// Shared server-side helpers (Node.js + Cloudflare Workers compatible using Web APIs)

export interface HealthCheckResult {
  status: 'up' | 'degraded' | 'down';
  statusCode: number | null;
  latencyMs: number;
  httpsValid: boolean;
  hasViewportMeta: boolean;
  pageTitle: string;
  finalUrl: string;
  checkedAt: number;
  error?: string;
}

const PRIVATE_IPV4_REGEX = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function isPrivateOrReservedHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return true;
  }

  // IPv6 private/loopback/link-local checks
  if (host.includes(':')) {
    if (
      host === '::1' ||
      host === '::' ||
      host.startsWith('fe80:') ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.includes('::ffff:127.') ||
      host.includes('::ffff:10.') ||
      host.includes('::ffff:192.168.') ||
      host.includes('::ffff:169.254.')
    ) {
      return true;
    }
  }

  const ipv4Match = host.match(PRIVATE_IPV4_REGEX);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
  }

  return false;
}

export function validatePublicHttpUrl(
  rawUrl: string
): { ok: true; url: URL } | { ok: false; error: string } {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return { ok: false, error: 'Website URL is required.' };
  const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'Only http:// and https:// URLs are supported.' };
    }
    if (parsed.username || parsed.password) {
      return { ok: false, error: 'URLs with embedded credentials are not allowed.' };
    }
    if (isPrivateOrReservedHost(parsed.hostname)) {
      return { ok: false, error: 'Local or private network addresses cannot be monitored.' };
    }
    return { ok: true, url: parsed };
  } catch {
    return { ok: false, error: 'Invalid website URL format.' };
  }
}

export async function checkLiveWebsiteHealth(rawUrl: string): Promise<HealthCheckResult> {
  const validated = validatePublicHttpUrl(rawUrl);
  if (!validated.ok) {
    return {
      status: 'down',
      statusCode: null,
      latencyMs: 0,
      httpsValid: false,
      hasViewportMeta: false,
      pageTitle: '',
      finalUrl: rawUrl,
      checkedAt: Date.now(),
      error: validated.error,
    };
  }

  let currentUrl = validated.url.toString();
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    let response: Response | null = null;
    for (let hop = 0; hop < 4; hop++) {
      const hopCheck = validatePublicHttpUrl(currentUrl);
      if (!hopCheck.ok) {
        return {
          status: 'down',
          statusCode: null,
          latencyMs: Date.now() - startedAt,
          httpsValid: false,
          hasViewportMeta: false,
          pageTitle: '',
          finalUrl: currentUrl,
          checkedAt: Date.now(),
          error: hopCheck.error,
        };
      }

      response = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'PrimeLeads-SiteCareMonitor/1.0 (+https://primeleads.app)',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const loc = response.headers.get('location');
        if (!loc) break;
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }
      break;
    }

    const latencyMs = Math.max(1, Date.now() - startedAt);
    if (!response) {
      return {
        status: 'down',
        statusCode: null,
        latencyMs,
        httpsValid: currentUrl.startsWith('https://'),
        hasViewportMeta: false,
        pageTitle: '',
        finalUrl: currentUrl,
        checkedAt: Date.now(),
        error: 'No response received from site.',
      };
    }

    const statusCode = response.status;
    const httpsValid = currentUrl.startsWith('https://') && statusCode < 500;
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    let htmlSnippet = '';
    if (contentType.includes('text/html') || contentType === '') {
      const text = await response.text().catch(() => '');
      htmlSnippet = text.slice(0, 64000);
    }

    const titleMatch = htmlSnippet.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const pageTitle = titleMatch
      ? titleMatch[1].replace(/\s+/g, ' ').trim().slice(0, 140)
      : '';
    const hasViewportMeta = /<meta[^>]*name=["']viewport["'][^>]*>/i.test(htmlSnippet);

    let status: 'up' | 'degraded' | 'down' = 'up';
    if (statusCode >= 500 || statusCode === 404 || statusCode === 403) {
      status = 'down';
    } else if (statusCode >= 400 || latencyMs > 2800 || !httpsValid) {
      status = 'degraded';
    }

    return {
      status,
      statusCode,
      latencyMs,
      httpsValid,
      hasViewportMeta,
      pageTitle,
      finalUrl: currentUrl,
      checkedAt: Date.now(),
      error: statusCode >= 400 ? `HTTP ${statusCode}` : undefined,
    };
  } catch (err) {
    const latencyMs = Math.max(1, Date.now() - startedAt);
    const msg =
      err instanceof Error && err.name === 'AbortError'
        ? 'Request timed out (>8s)'
        : err instanceof Error
          ? err.message
          : 'Connection failed';
    return {
      status: 'down',
      statusCode: null,
      latencyMs,
      httpsValid: false,
      hasViewportMeta: false,
      pageTitle: '',
      finalUrl: currentUrl,
      checkedAt: Date.now(),
      error: msg,
    };
  } finally {
    clearTimeout(timer);
  }
}
