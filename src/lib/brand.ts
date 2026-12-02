import type { BrandPalette, DesignLanguageId } from './types';
import { normalizeSafePublicHttpUrl } from './url-safety';

interface RGB {
  r: number;
  g: number;
  b: number;
}

interface HSL {
  h: number;
  s: number;
  l: number;
}

function hexToRgb(hex: string): RGB | null {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
    return { r, g, b };
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
    return { r, g, b };
  }
  return null;
}

function rgbToHex({ r, g, b }: RGB): string {
  const toHex = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

function rgbToHsl({ r, g, b }: RGB): HSL {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
    h *= 60;
  }

  return { h: Math.round(h), s, l };
}

function hslToRgb({ h, s, l }: HSL): RGB {
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;

  if (hue < 60) {
    r1 = c;
    g1 = x;
  } else if (hue < 120) {
    r1 = x;
    g1 = c;
  } else if (hue < 180) {
    g1 = c;
    b1 = x;
  } else if (hue < 240) {
    g1 = x;
    b1 = c;
  } else if (hue < 300) {
    r1 = x;
    b1 = c;
  } else {
    r1 = c;
    b1 = x;
  }

  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
  };
}

function relativeLuminance({ r, g, b }: RGB): number {
  const channel = (v: number) => {
    const srgb = v / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastRatio(c1: RGB, c2: RGB): number {
  const l1 = relativeLuminance(c1);
  const l2 = relativeLuminance(c2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function ensureAccessibleText(bg: RGB, darkCandidate: HSL, lightCandidate: HSL): string {
  const darkRgb = hslToRgb(darkCandidate);
  const lightRgb = hslToRgb(lightCandidate);
  const darkContrast = contrastRatio(bg, darkRgb);
  const lightContrast = contrastRatio(bg, lightRgb);

  if (darkContrast >= lightContrast) {
    const adjusted = { ...darkCandidate };
    while (contrastRatio(bg, hslToRgb(adjusted)) < 4.5 && adjusted.l > 0.02) {
      adjusted.l = Math.max(0.02, adjusted.l - 0.03);
    }
    return rgbToHex(hslToRgb(adjusted));
  }

  const adjusted = { ...lightCandidate };
  while (contrastRatio(bg, hslToRgb(adjusted)) < 4.5 && adjusted.l < 0.99) {
    adjusted.l = Math.min(0.99, adjusted.l + 0.03);
  }
  return rgbToHex(hslToRgb(adjusted));
}

export async function extractBrandPalette(
  rawUrl: string,
  designLanguage: DesignLanguageId = 'minimal_lux'
): Promise<BrandPalette | null> {
  const url = normalizeSafePublicHttpUrl(rawUrl);
  if (!url) return null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'PrimeLeads/1.0 (+https://primeleads.app)',
        Accept: 'text/html,application/xhtml+xml',
      },
      redirect: 'follow',
    });
    clearTimeout(timer);

    if (!res.ok) return null;
    const html = (await res.text()).slice(0, 250_000);

    const candidateWeights = new Map<string, number>();
    const addCandidate = (hex: string, weight: number) => {
      const rgb = hexToRgb(hex);
      if (!rgb) return;
      const hsl = rgbToHsl(rgb);
      if (hsl.s < 0.12 || hsl.l < 0.08 || hsl.l > 0.92) return;
      const normalized = rgbToHex(rgb);
      candidateWeights.set(normalized, (candidateWeights.get(normalized) ?? 0) + weight);
    };

    // 1. <meta name="theme-color" content="...">
    const themeMatch = html.match(
      /<meta[^>]+name=["']theme-color["'][^>]+content=["'](#?[0-9a-fA-F]{3,6})["']/i
    );
    if (themeMatch?.[1]) {
      addCandidate(themeMatch[1], 12);
    }

    // 2. CSS custom properties (--primary, --brand, --accent, --main, --color-*)
    const cssVarRegex =
      /--(?:primary|brand|accent|main|color-[\w-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\b/gi;
    let varMatch: RegExpExecArray | null;
    while ((varMatch = cssVarRegex.exec(html)) !== null) {
      addCandidate(varMatch[1], 8);
    }

    // 3. Hex colors in <style> blocks and inline style attributes
    const styleBlocks = [
      ...Array.from(html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)).map((m) => m[1]),
      ...Array.from(html.matchAll(/style=["']([^"']+)["']/gi)).map((m) => m[1]),
    ].join('\n');

    const hexRegex = /#[0-9a-fA-F]{3,6}\b/g;
    let hexMatch: RegExpExecArray | null;
    while ((hexMatch = hexRegex.exec(styleBlocks)) !== null) {
      addCandidate(hexMatch[0], 1);
    }

    // Fallback: scan full HTML if style blocks were sparse (e.g., Tailwind/SVG attributes)
    if (candidateWeights.size === 0) {
      const htmlHexMatches = html.match(/#[0-9a-fA-F]{6}\b/g) ?? [];
      for (const h of htmlHexMatches.slice(0, 120)) {
        addCandidate(h, 1);
      }
    }

    if (candidateWeights.size === 0) return null;

    // Cluster by 30-degree hue buckets
    const buckets = new Map<
      number,
      { score: number; items: Array<{ hex: string; hsl: HSL; weight: number }> }
    >();

    for (const [hex, weight] of candidateWeights.entries()) {
      const rgb = hexToRgb(hex)!;
      const hsl = rgbToHsl(rgb);
      const bucket = Math.floor(hsl.h / 30);
      const entry = buckets.get(bucket) ?? { score: 0, items: [] };
      const suitabilityBonus =
        hsl.s >= 0.25 && hsl.s <= 0.85 && hsl.l >= 0.25 && hsl.l <= 0.65 ? 2 : 0.7;
      entry.score += weight * suitabilityBonus;
      entry.items.push({ hex, hsl, weight });
      buckets.set(bucket, entry);
    }

    const sortedBuckets = Array.from(buckets.values()).sort((a, b) => b.score - a.score);
    const winningBucket = sortedBuckets[0];
    if (!winningBucket || winningBucket.items.length === 0) return null;

    // Pick best representative from winning bucket
    winningBucket.items.sort((a, b) => {
      const aIdeal = a.hsl.s >= 0.25 && a.hsl.s <= 0.85 && a.hsl.l >= 0.25 && a.hsl.l <= 0.65 ? 1 : 0;
      const bIdeal = b.hsl.s >= 0.25 && b.hsl.s <= 0.85 && b.hsl.l >= 0.25 && b.hsl.l <= 0.65 ? 1 : 0;
      if (aIdeal !== bIdeal) return bIdeal - aIdeal;
      return b.weight - a.weight;
    });

    const primaryHsl = { ...winningBucket.items[0].hsl };
    primaryHsl.s = Math.max(0.28, Math.min(0.85, primaryHsl.s));
    primaryHsl.l = Math.max(0.28, Math.min(0.62, primaryHsl.l));

    const primaryRgb = hslToRgb(primaryHsl);
    const primary = rgbToHex(primaryRgb);

    const isContrastEditorial =
      designLanguage === 'mesh_gradient' || designLanguage === 'dark_editorial';
    const accentHue = isContrastEditorial
      ? (primaryHsl.h + 180) % 360
      : (primaryHsl.h + 35) % 360;
    const accentHsl: HSL = {
      h: accentHue,
      s: Math.max(0.35, Math.min(0.85, primaryHsl.s)),
      l: isContrastEditorial ? 0.56 : primaryHsl.l,
    };
    const accentRgb = hslToRgb(accentHsl);
    const accent = rgbToHex(accentRgb);

    const surfaceHsl: HSL =
      designLanguage === 'dark_editorial' || designLanguage === 'mesh_gradient'
        ? { h: primaryHsl.h, s: 0.14, l: 0.08 }
        : { h: primaryHsl.h, s: 0.1, l: 0.96 };
    const surfaceRgb = hslToRgb(surfaceHsl);
    const surface = rgbToHex(surfaceRgb);

    const text = ensureAccessibleText(
      surfaceRgb,
      { h: primaryHsl.h, s: 0.08, l: 0.12 },
      { h: primaryHsl.h, s: 0.08, l: 0.94 }
    );

    const accentText = ensureAccessibleText(
      accentRgb,
      { h: primaryHsl.h, s: 0.1, l: 0.1 },
      { h: primaryHsl.h, s: 0.05, l: 0.97 }
    );

    return {
      primary,
      accent,
      surface,
      text,
      accentText,
      source: 'brand',
    };
  } catch {
    return null;
  }
}
