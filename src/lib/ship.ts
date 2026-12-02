import type { ExternalHostProvider } from './types';

export interface PublishResult {
  url: string;
  hostProvider: ExternalHostProvider;
  claimUrl?: string;
  claimToken?: string;
  externalSlug?: string;
  externalExpiresAt?: number;
}

function extractSlugFromHereNowUrl(url?: string): string | undefined {
  if (!url) return undefined;
  const match = url.match(/^https?:\/\/([a-z0-9-]+)\.here\.now/i);
  return match?.[1];
}

function extractSlugFromShipPlaceUrl(url?: string): string | undefined {
  if (!url) return undefined;
  const match = url.match(/^https?:\/\/([a-z0-9-]+)\.ship\.(?:place|page)/i);
  return match?.[1];
}

async function deployToShipPage(html: string): Promise<PublishResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14000);
  try {
    const res = await fetch('https://ship.page/deploy', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'User-Agent': 'PrimeWeb-Publisher/1.0',
      },
      body: html,
    });
    if (!res.ok) {
      throw new Error(`ship.page returned HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      url?: string;
      claim_url?: string;
      claim_token?: string;
      slug?: string;
      expires_at?: string;
    };
    if (!data.url) {
      throw new Error('ship.page did not return a URL');
    }
    return {
      url: data.url,
      hostProvider: 'ship_page',
      claimUrl: data.claim_url,
      claimToken: data.claim_token,
      externalSlug: data.slug || extractSlugFromShipPlaceUrl(data.url),
      externalExpiresAt: data.expires_at ? Date.parse(data.expires_at) : undefined,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function deployToHereNow(
  html: string,
  herenowApiKey?: string
): Promise<PublishResult> {
  const bytes = new TextEncoder().encode(html);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 16000);

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': 'PrimeWeb-Publisher/1.0',
    };
    if (herenowApiKey) {
      headers.Authorization = `Bearer ${herenowApiKey}`;
    }

    const step1 = await fetch('https://here.now/api/v1/publish', {
      method: 'POST',
      signal: controller.signal,
      headers,
      body: JSON.stringify({
        files: [
          {
            path: 'index.html',
            size: bytes.byteLength,
            contentType: 'text/html; charset=utf-8',
          },
        ],
      }),
    });
    if (!step1.ok) {
      throw new Error(`here.now step 1 failed (${step1.status})`);
    }
    const init = (await step1.json()) as {
      slug?: string;
      siteUrl?: string;
      url?: string;
      expiresAt?: string;
      claimUrl?: string;
      claimToken?: string;
      upload?: {
        versionId?: string;
        uploads?: Array<{ url?: string; headers?: Record<string, string> }>;
        finalizeUrl?: string;
      };
    };

    const uploadTarget = init.upload?.uploads?.[0];
    if (!uploadTarget?.url || !init.upload?.finalizeUrl) {
      throw new Error('here.now missing upload targets');
    }

    const step2 = await fetch(uploadTarget.url, {
      method: 'PUT',
      signal: controller.signal,
      headers: {
        ...(uploadTarget.headers || { 'Content-Type': 'text/html; charset=utf-8' }),
      },
      body: bytes,
    });
    if (!step2.ok) {
      throw new Error(`here.now upload failed (${step2.status})`);
    }

    const finHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (herenowApiKey) {
      finHeaders.Authorization = `Bearer ${herenowApiKey}`;
    }

    const step3 = await fetch(init.upload.finalizeUrl, {
      method: 'POST',
      signal: controller.signal,
      headers: finHeaders,
      body: JSON.stringify(
        init.upload.versionId ? { versionId: init.upload.versionId } : {}
      ),
    });
    if (!step3.ok) {
      throw new Error(`here.now finalize failed (${step3.status})`);
    }
    const fin = (await step3.json().catch(() => ({}))) as {
      siteUrl?: string;
      url?: string;
      expiresAt?: string;
      claimUrl?: string;
      claimToken?: string;
    };

    const finalUrl = fin.siteUrl || fin.url || init.siteUrl || init.url;
    if (!finalUrl) {
      throw new Error('here.now did not return siteUrl');
    }

    return {
      url: finalUrl,
      hostProvider: 'here_now',
      claimUrl: fin.claimUrl || init.claimUrl,
      claimToken: fin.claimToken || init.claimToken,
      externalSlug: init.slug || extractSlugFromHereNowUrl(finalUrl),
      externalExpiresAt: fin.expiresAt
        ? Date.parse(fin.expiresAt)
        : init.expiresAt
          ? Date.parse(init.expiresAt)
          : undefined,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function publishToExternalHost(
  html: string,
  preferredHost: ExternalHostProvider = 'ship_page',
  localFallbackUrl: string,
  herenowApiKey?: string
): Promise<PublishResult> {
  if (preferredHost === 'local') {
    return {
      url: localFallbackUrl,
      hostProvider: 'local',
    };
  }

  const order: Array<'ship_page' | 'here_now'> =
    preferredHost === 'here_now'
      ? ['here_now', 'ship_page']
      : ['ship_page', 'here_now'];

  for (const host of order) {
    try {
      if (host === 'ship_page') {
        return await deployToShipPage(html);
      }
      return await deployToHereNow(html, herenowApiKey);
    } catch (err) {
      console.warn(
        `External publish via ${host} failed:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  return {
    url: localFallbackUrl,
    hostProvider: 'local',
  };
}

export async function endExternalHostPreview(params: {
  hostProvider?: ExternalHostProvider;
  externalUrl?: string;
  externalSlug?: string;
  claimToken?: string;
  claimUrl?: string;
  endedHtml: string;
  herenowApiKey?: string;
}): Promise<{ ended: boolean; method: string }> {
  // 1. ship.page / ship.place teardown via claimUrl or slug endpoints
  const isShipPlace =
    params.hostProvider === 'ship_page' ||
    Boolean(params.externalUrl && /ship\.(?:page|place)/i.test(params.externalUrl));

  if (isShipPlace) {
    const shipSlug =
      params.externalSlug || extractSlugFromShipPlaceUrl(params.externalUrl);
    if (params.claimUrl) {
      try {
        const res = await fetch(params.claimUrl, { method: 'DELETE' });
        if (res.ok) {
          return { ended: true, method: 'ship_page_claim_deleted' };
        }
      } catch {
        // try next pattern
      }
    }
    if (shipSlug) {
      const candidateUrls = [
        `https://ship.page/deploy/${shipSlug}`,
        `https://ship.page/sites/${shipSlug}`,
        `https://ship.page/api/sites/${shipSlug}`,
      ];
      for (const endpoint of candidateUrls) {
        try {
          const headers: Record<string, string> = {
            'User-Agent': 'PrimeWeb-Publisher/1.0',
          };
          if (params.claimToken) {
            headers.Authorization = `Bearer ${params.claimToken}`;
          }
          const delRes = await fetch(endpoint, { method: 'DELETE', headers });
          if (delRes.ok) {
            return { ended: true, method: 'ship_page_deleted' };
          }
          // Try overwriting with endedHtml via PUT if DELETE is unsupported
          const putRes = await fetch(endpoint, {
            method: 'PUT',
            headers: {
              ...headers,
              'Content-Type': 'text/html; charset=utf-8',
            },
            body: params.endedHtml,
          });
          if (putRes.ok) {
            return { ended: true, method: 'ship_page_replaced' };
          }
        } catch {
          // ignore
        }
      }
    }
  }

  // 2. here.now teardown
  const slug =
    params.externalSlug || extractSlugFromHereNowUrl(params.externalUrl);
  const isHereNow =
    params.hostProvider === 'here_now' ||
    Boolean(params.externalUrl && params.externalUrl.includes('.here.now'));

  if (!isHereNow || !slug) {
    return { ended: false, method: 'local_only' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);

  try {
    // a. Hard delete if authenticated API key is configured
    if (params.herenowApiKey) {
      const del = await fetch(`https://here.now/api/v1/publish/${slug}`, {
        method: 'DELETE',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${params.herenowApiKey}`,
        },
      });
      if (del.ok) {
        return { ended: true, method: 'here_now_deleted' };
      }
    }

    // b. Anonymous delete or overwrite with claimToken
    if (params.claimToken) {
      try {
        const delAnon = await fetch(`https://here.now/api/v1/publish/${slug}`, {
          method: 'DELETE',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${params.claimToken}`,
            'User-Agent': 'PrimeWeb-Publisher/1.0',
          },
          body: JSON.stringify({ claimToken: params.claimToken }),
        });
        if (delAnon.ok) {
          return { ended: true, method: 'here_now_deleted_anon' };
        }
      } catch {
        // Fallback to overwriting with ended notice
      }

      const bytes = new TextEncoder().encode(params.endedHtml);
      const putRes = await fetch(`https://here.now/api/v1/publish/${slug}`, {
        method: 'PUT',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'PrimeWeb-Publisher/1.0',
        },
        body: JSON.stringify({
          claimToken: params.claimToken,
          files: [
            {
              path: 'index.html',
              size: bytes.byteLength,
              contentType: 'text/html; charset=utf-8',
            },
          ],
        }),
      });

      if (putRes.ok) {
        const putJson = (await putRes.json()) as {
          upload?: {
            versionId?: string;
            uploads?: Array<{ url?: string; headers?: Record<string, string> }>;
            finalizeUrl?: string;
          };
        };
        const target = putJson.upload?.uploads?.[0];
        if (target?.url && putJson.upload?.finalizeUrl) {
          const upRes = await fetch(target.url, {
            method: 'PUT',
            signal: controller.signal,
            headers: {
              ...(target.headers || { 'Content-Type': 'text/html; charset=utf-8' }),
            },
            body: bytes,
          });
          if (upRes.ok) {
            const finRes = await fetch(putJson.upload.finalizeUrl, {
              method: 'POST',
              signal: controller.signal,
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(
                putJson.upload.versionId
                  ? { versionId: putJson.upload.versionId }
                  : {}
              ),
            });
            if (finRes.ok) {
              return { ended: true, method: 'here_now_replaced' };
            }
          }
        }
      }
    }
  } catch {
    // Graceful fallback if already expired externally
  } finally {
    clearTimeout(timer);
  }

  return { ended: false, method: 'none' };
}
