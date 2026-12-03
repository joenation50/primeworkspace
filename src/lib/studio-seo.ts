import type { BackendGuideData, CodeStackId } from './types';
import { stripStudioInternalNodes } from './studio-ide';

export interface LaunchQaCheck {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

export interface SeoConfigInput {
  title: string;
  description: string;
  customDomain: string;
  faviconInitials: string;
  faviconBg: string;
  faviconFg: string;
  schemaBusinessName: string;
  schemaCategory: string;
  schemaPhone: string;
  schemaAddress: string;
  schemaCity: string;
}

export function runStudioLaunchQa(rawHtml: string): LaunchQaCheck[] {
  const clean = stripStudioInternalNodes(rawHtml || '');
  if (!clean.trim()) return [];

  const parser = new DOMParser();
  const doc = parser.parseFromString(clean, 'text/html');
  const checks: LaunchQaCheck[] = [];

  // 1. Title check
  const titleText = (doc.querySelector('title')?.textContent || '').trim();
  checks.push({
    id: 'title',
    label: 'Page <title> Tag',
    status:
      titleText.length >= 15 && titleText.length <= 70
        ? 'pass'
        : titleText.length > 0
          ? 'warn'
          : 'fail',
    detail:
      titleText.length > 0
        ? `"${titleText.slice(0, 60)}" (${titleText.length} chars — ideal 30–65)`
        : 'Missing <title> tag for Google Search tabs.',
  });

  // 2. Meta Description
  const desc = (
    doc.querySelector('meta[name="description"]')?.getAttribute('content') || ''
  ).trim();
  checks.push({
    id: 'meta-desc',
    label: 'Meta Description',
    status: desc.length >= 60 && desc.length <= 165 ? 'pass' : desc.length > 0 ? 'warn' : 'fail',
    detail:
      desc.length > 0
        ? `${desc.length} characters set (ideal 80–160).`
        : 'Missing meta description snippet for search results.',
  });

  // 3. Viewport mobile tag
  const hasViewport = Boolean(doc.querySelector('meta[name="viewport"]'));
  checks.push({
    id: 'viewport',
    label: 'Mobile Viewport Meta',
    status: hasViewport ? 'pass' : 'fail',
    detail: hasViewport
      ? 'Responsive mobile viewport meta detected.'
      : 'Missing <meta name="viewport"> for mobile scaling.',
  });

  // 4. H1 heading structure
  const h1Count = doc.querySelectorAll('h1').length;
  checks.push({
    id: 'h1',
    label: 'Primary H1 Heading',
    status: h1Count === 1 ? 'pass' : h1Count > 1 ? 'warn' : 'fail',
    detail:
      h1Count === 1
        ? 'Single clean <h1> found for clear page hierarchy.'
        : h1Count > 1
          ? `${h1Count} <h1> elements found (1 primary <h1> is best for SEO).`
          : 'No <h1> headline found on page.',
  });

  // 5. Image Alt Texts
  const imgs = Array.from(doc.querySelectorAll('img'));
  const missingAlt = imgs.filter((img) => !(img.getAttribute('alt') || '').trim()).length;
  checks.push({
    id: 'img-alt',
    label: 'Image Alt Attributes',
    status: imgs.length === 0 || missingAlt === 0 ? 'pass' : 'warn',
    detail:
      imgs.length === 0
        ? 'No <img> tags found yet.'
        : missingAlt === 0
          ? `All ${imgs.length} images include descriptive alt text.`
          : `${missingAlt} of ${imgs.length} images are missing alt text.`,
  });

  // 6. Placeholder / Empty Links
  const anchors = Array.from(doc.querySelectorAll('a'));
  const placeholderLinks = anchors.filter((a) => {
    const h = (a.getAttribute('href') || '').trim();
    return h === '' || h === '#' || h === 'javascript:void(0)';
  }).length;
  checks.push({
    id: 'links',
    label: 'Navigation & CTA Links',
    status: placeholderLinks === 0 ? 'pass' : 'warn',
    detail:
      placeholderLinks === 0
        ? `All ${anchors.length} links point to valid sections or actions.`
        : `${placeholderLinks} link(s) still point to "#" or empty href.`,
  });

  // 7. OpenGraph + Favicon + Schema
  const hasOgTitle = Boolean(doc.querySelector('meta[property="og:title"]'));
  const hasFavicon = Boolean(doc.querySelector('link[rel*="icon"]'));
  const hasJsonLd = Boolean(doc.querySelector('script[type="application/ld+json"]'));
  checks.push({
    id: 'og',
    label: 'OpenGraph Social Share Card',
    status: hasOgTitle ? 'pass' : 'warn',
    detail: hasOgTitle
      ? 'OpenGraph title metadata ready for WhatsApp/LinkedIn previews.'
      : 'Add OpenGraph tags below so shared links show rich previews.',
  });
  checks.push({
    id: 'favicon',
    label: 'Browser Favicon',
    status: hasFavicon ? 'pass' : 'warn',
    detail: hasFavicon
      ? 'Favicon link is configured.'
      : 'Generate and inject an SVG favicon below.',
  });
  checks.push({
    id: 'schema',
    label: 'LocalBusiness Schema (JSON-LD)',
    status: hasJsonLd ? 'pass' : 'warn',
    detail: hasJsonLd
      ? 'Structured schema.org JSON-LD markup detected.'
      : 'Inject JSON-LD schema below to boost Google Maps & rich results.',
  });

  return checks;
}

export function buildSvgFaviconMarkup(initials: string, bgHex: string, fgHex: string): string {
  const letters = (initials || 'PW').trim().slice(0, 2).toUpperCase();
  const bg = /^#[0-9a-f]{3,6}$/i.test(bgHex) ? bgHex : '#0f172a';
  const fg = /^#[0-9a-f]{3,6}$/i.test(fgHex) ? fgHex : '#ffffff';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="14" fill="${bg}"/>
  <text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="${fg}" font-family="system-ui,-apple-system,sans-serif" font-weight="800" font-size="28">${letters}</text>
</svg>`;
}

export function buildSvgFaviconDataUrl(initials: string, bgHex: string, fgHex: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(
    buildSvgFaviconMarkup(initials, bgHex, fgHex)
  )}`;
}

export function generateRobotsTxt(customDomain: string): string {
  const cleanDomain = (customDomain || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  const baseUrl = cleanDomain ? `https://${cleanDomain}` : 'https://example.com';
  return `User-agent: *\nAllow: /\n\nSitemap: ${baseUrl}/sitemap.xml\n`;
}

export function generateSitemapXml(customDomain: string, pageSlugs: string[] = []): string {
  const cleanDomain = (customDomain || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  const baseUrl = cleanDomain ? `https://${cleanDomain}` : 'https://example.com';
  const today = new Date().toISOString().slice(0, 10);
  const paths = ['/', ...pageSlugs.filter((s) => s && s.toLowerCase() !== 'home').map((s) => `/${s.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}.html`)];

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${paths
  .map(
    (p, idx) => `  <url>
    <loc>${baseUrl}${p}</loc>
    <lastmod>${today}</lastmod>
    <priority>${idx === 0 ? '1.0' : '0.8'}</priority>
  </url>`
  )
  .join('\n')}
</urlset>
`;
}

export function generateLocalBusinessJsonLd(cfg: SeoConfigInput): string {
  const cleanDomain = (cfg.customDomain || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  const obj: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    name: cfg.schemaBusinessName || cfg.title || 'Local Business',
    description: cfg.description || undefined,
    url: cleanDomain ? `https://${cleanDomain}` : undefined,
    telephone: cfg.schemaPhone || undefined,
    address:
      cfg.schemaAddress || cfg.schemaCity
        ? {
            '@type': 'PostalAddress',
            streetAddress: cfg.schemaAddress || undefined,
            addressLocality: cfg.schemaCity || undefined,
          }
        : undefined,
  };
  return JSON.stringify(obj, null, 2);
}

function escapeAttr(val: string): string {
  return (val || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function injectSeoPackageIntoHtml(rawHtml: string, cfg: SeoConfigInput): string {
  let html = stripStudioInternalNodes(rawHtml);
  const cleanDomain = (cfg.customDomain || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  const baseUrl = cleanDomain ? `https://${cleanDomain}` : '';
  const faviconHref = buildSvgFaviconDataUrl(
    cfg.faviconInitials,
    cfg.faviconBg,
    cfg.faviconFg
  );
  const jsonLd = generateLocalBusinessJsonLd(cfg);

  // Strip old managed meta tags so updates remain idempotent
  html = html
    .replace(/<title[^>]*>[\s\S]*?<\/title>\s*/i, '')
    .replace(/<meta[^>]*name=["']description["'][^>]*>\s*/gi, '')
    .replace(/<meta[^>]*property=["']og:(?:title|description|type|url)["'][^>]*>\s*/gi, '')
    .replace(/<meta[^>]*name=["']twitter:(?:card|title|description)["'][^>]*>\s*/gi, '')
    .replace(/<link[^>]*rel=["']canonical["'][^>]*>\s*/gi, '')
    .replace(/<link[^>]*rel=["']icon["'][^>]*>\s*/gi, '')
    .replace(/<script\s+type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>\s*/gi, '');

  const seoBlock = [
    `  <title>${escapeAttr(cfg.title)}</title>`,
    `  <meta name="description" content="${escapeAttr(cfg.description)}" />`,
    `  <meta property="og:type" content="website" />`,
    `  <meta property="og:title" content="${escapeAttr(cfg.title)}" />`,
    `  <meta property="og:description" content="${escapeAttr(cfg.description)}" />`,
    baseUrl ? `  <meta property="og:url" content="${escapeAttr(baseUrl)}" />` : '',
    baseUrl ? `  <link rel="canonical" href="${escapeAttr(baseUrl)}" />` : '',
    `  <meta name="twitter:card" content="summary_large_image" />`,
    `  <meta name="twitter:title" content="${escapeAttr(cfg.title)}" />`,
    `  <meta name="twitter:description" content="${escapeAttr(cfg.description)}" />`,
    `  <link rel="icon" type="image/svg+xml" href="${faviconHref}" />`,
    `  <script type="application/ld+json">\n${jsonLd}\n  </script>`,
  ]
    .filter(Boolean)
    .join('\n');

  if (/<head\b[^>]*>/i.test(html)) {
    html = html.replace(/<head\b[^>]*>/i, (m) => `${m}\n${seoBlock}`);
  } else {
    html = `<head>\n${seoBlock}\n</head>\n${html}`;
  }
  return html;
}
