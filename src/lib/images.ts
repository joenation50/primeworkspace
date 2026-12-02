import { FALLBACK_IMAGES } from './fallback-images';
import type { TemplateFamilyId } from './types';

export interface DemoImagesResult {
  hero: string | null;
  gallery: string[];
  source: 'pexels' | 'fallback' | 'gradient';
}

interface PexelsPhoto {
  src?: {
    large2x?: string;
    large?: string;
    landscape?: string;
  };
}

interface PexelsResponse {
  photos?: PexelsPhoto[];
}

// Simple edge-safe in-memory 30-day image query cache (persists across warm requests; KV can wrap this)
const imageCache = new Map<string, { urls: string[]; expiresAt: number }>();

async function queryPexels(
  query: string,
  pexelsKey: string,
  kvGet?: (key: string) => Promise<string | null>,
  kvPut?: (key: string, val: string, ttlSeconds: number) => Promise<void>
): Promise<string[]> {
  const cacheKey = `img:${query.toLowerCase().trim()}`;
  const now = Date.now();

  const mem = imageCache.get(cacheKey);
  if (mem && mem.expiresAt > now) {
    return mem.urls;
  }

  if (kvGet) {
    try {
      const cached = await kvGet(cacheKey);
      if (cached) {
        const parsed = JSON.parse(cached) as string[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          imageCache.set(cacheKey, {
            urls: parsed,
            expiresAt: now + 30 * 24 * 60 * 60 * 1000,
          });
          return parsed;
        }
      }
    } catch {
      // ignore KV cache miss
    }
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(
      `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=8&orientation=landscape`,
      {
        signal: controller.signal,
        headers: {
          Authorization: pexelsKey,
          'User-Agent': 'PrimeLeads/1.0',
        },
      }
    );
    clearTimeout(timer);

    if (!res.ok) return [];
    const data = (await res.json()) as PexelsResponse;
    const urls = (data.photos ?? [])
      .map((p) => p.src?.large2x || p.src?.large || p.src?.landscape || '')
      .filter(Boolean);

    if (urls.length > 0) {
      imageCache.set(cacheKey, {
        urls,
        expiresAt: now + 30 * 24 * 60 * 60 * 1000,
      });
      if (kvPut) {
        await kvPut(cacheKey, JSON.stringify(urls), 30 * 24 * 60 * 60).catch(() => {});
      }
    }
    return urls;
  } catch {
    return [];
  }
}

export async function fetchDemoImages(
  heroQuery: string,
  galleryQueries: string[],
  family: TemplateFamilyId,
  pexelsKey?: string,
  kvGet?: (key: string) => Promise<string | null>,
  kvPut?: (key: string, val: string, ttlSeconds: number) => Promise<void>
): Promise<DemoImagesResult> {
  if (pexelsKey && pexelsKey.trim().length > 0) {
    const queries = [heroQuery, ...galleryQueries];
    const settled = await Promise.allSettled(
      queries.map((q) => queryPexels(q, pexelsKey.trim(), kvGet, kvPut))
    );

    const heroUrls =
      settled[0]?.status === 'fulfilled' ? settled[0].value : [];
    const galleryUrls: string[] = [];

    for (let i = 1; i < settled.length; i++) {
      const r = settled[i];
      if (r.status === 'fulfilled' && r.value.length > 0) {
        galleryUrls.push(r.value[0]);
        if (r.value.length > 1 && galleryUrls.length < 4) {
          galleryUrls.push(r.value[1]);
        }
      }
    }

    if (heroUrls.length > 0) {
      const fallback = FALLBACK_IMAGES[family] ?? FALLBACK_IMAGES.generic;
      const finalGallery =
        galleryUrls.length >= 3 ? galleryUrls.slice(0, 4) : fallback.slice(1, 4);
      return {
        hero: heroUrls[0],
        gallery: finalGallery,
        source: 'pexels',
      };
    }
  }

  const fallback = FALLBACK_IMAGES[family] ?? FALLBACK_IMAGES.generic;
  if (fallback.length > 0) {
    return {
      hero: fallback[0],
      gallery: fallback.slice(1, 4),
      source: 'fallback',
    };
  }

  return {
    hero: null,
    gallery: [],
    source: 'gradient',
  };
}
