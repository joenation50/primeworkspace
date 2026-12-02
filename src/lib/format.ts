import type { Lead, LeadStatus, WebsiteStatus } from './types';

export const LEAD_STATUS_ORDER: LeadStatus[] = [
  'new',
  'contacted',
  'replied',
  'meeting',
  'won',
  'lost',
];

export const LEAD_STATUS_LABEL: Record<LeadStatus, string> = {
  new: 'New',
  contacted: 'Contacted',
  replied: 'Replied',
  meeting: 'Meeting',
  won: 'Won',
  lost: 'Lost',
};

export const LEAD_STATUS_TEXT_COLOR: Record<LeadStatus, string> = {
  new: 'text-slate-600 dark:text-slate-300',
  contacted: 'text-blue-600 dark:text-blue-400',
  replied: 'text-amber-600 dark:text-amber-400',
  meeting: 'text-indigo-600 dark:text-indigo-400',
  won: 'text-emerald-600 dark:text-emerald-400',
  lost: 'text-rose-600 dark:text-rose-400',
};

export const WEBSITE_STATUS_LABEL: Record<WebsiteStatus, string> = {
  none: 'No website',
  outdated: 'Needs upgrade',
  ok: 'Healthy site',
  unknown: 'Unchecked',
};

export const WEBSITE_STATUS_COLOR: Record<WebsiteStatus, string> = {
  none: 'text-rose-600 dark:text-rose-400',
  outdated: 'text-amber-600 dark:text-amber-400',
  ok: 'text-emerald-600 dark:text-emerald-400',
  unknown: 'text-slate-500 dark:text-slate-400',
};

export function cleanWhatsAppNumber(phone: string): string {
  return phone.replace(/[^\d]/g, '');
}

export function buildWhatsAppHref(phone: string, text: string): string {
  const digits = cleanWhatsAppNumber(phone);
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

export function formatShortDate(ts?: number | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

export function formatDaysRemaining(expiresAt: number): string {
  const diff = expiresAt - Date.now();
  if (diff <= 0) return 'Expired';
  const days = Math.ceil(diff / (1000 * 60 * 60 * 24));
  return days === 1 ? '1 day left' : `${days} days left`;
}

export function exportLeadsToCsv(leads: Lead[]): void {
  const headers = [
    'Name',
    'Category',
    'City',
    'Address',
    'Phone',
    'Email',
    'Website',
    'Website Status',
    'Pipeline Status',
    'Audit Issues',
    'Notes',
  ];

  const escapeCsv = (val: string) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = leads.map((l) => [
    l.name,
    l.category,
    l.city,
    l.address,
    l.phone,
    l.email,
    l.website,
    WEBSITE_STATUS_LABEL[l.websiteStatus],
    LEAD_STATUS_LABEL[l.status],
    (l.audit?.issues || []).join(' | '),
    l.notes,
  ]);

  const csv = [headers, ...rows]
    .map((r) => r.map(escapeCsv).join(','))
    .join('\n');

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `primeleads-export-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function downloadHtmlFile(filename: string, html: string): void {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function downloadWebsiteBundleZip(params: {
  projectName: string;
  html: string;
  customDomain?: string;
  pageStructure?: 'single' | 'multipage';
  codeStack?: import('./types').CodeStackId;
  backendGuide?: import('./types').BackendGuideData;
}): Promise<void> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const safeSlug =
    params.projectName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'website-project';

  const cleanDomain = (params.customDomain || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');

  // Strip studio preview guard script for clean production export
  const cleanHtml = params.html.replace(
    /<script\s+id=["']pw-preview-nav-guard["'][\s\S]*?<\/script>\s*/gi,
    ''
  );

  // Extract inline CSS/JS into clean modular files
  const styleMatch = cleanHtml.match(/<style[^>]*>([\s\S]*?)<\/style>/i);
  const cssContent = styleMatch ? styleMatch[1].trim() : '';

  const scriptMatches = Array.from(cleanHtml.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/gi));
  const combinedJs = scriptMatches.map((m) => m[1].trim()).filter(Boolean).join('\n\n');

  zip.file('index.html', cleanHtml);
  if (cssContent) {
    zip.file('styles.css', cssContent);
  }
  if (combinedJs) {
    zip.file('app.js', combinedJs);
  }

  // Split multi-page data-page sections into standalone .html (and .php if php_multi) files for real external hosting
  const pageMatches = Array.from(
    cleanHtml.matchAll(/<(?:section|div)([^>]*\bdata-page=["']([^"']+)["'][^>]*)>([\s\S]*?)<\/(?:section|div)>\s*(?=<(?:section|div)[^>]*\bdata-page=|<\/main>|<footer)/gi)
  );
  const discoveredSlugs: string[] = [];

  if (pageMatches.length > 1) {
    const headMatch = cleanHtml.match(/<head[^>]*>([\s\S]*?)<\/head>/i);
    const headerMatch = cleanHtml.match(/<header\b[^>]*>[\s\S]*?<\/header>/i);
    const footerMatch = cleanHtml.match(/<footer\b[^>]*>[\s\S]*?<\/footer>/i);
    const headHtml = headMatch ? headMatch[1] : '<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">';
    const ext = params.codeStack === 'php_multi' ? 'php' : 'html';

    pageMatches.forEach((m) => {
      const slug = m[2].trim().toLowerCase();
      if (!slug || slug === '404') return;
      discoveredSlugs.push(slug);
    });

    const rewriteNavLinksForMultiFile = (fragment: string) => {
      let out = fragment;
      discoveredSlugs.forEach((s) => {
        const targetFile = s === 'home' ? `index.${ext}` : `${s}.${ext}`;
        out = out.replace(
          new RegExp(`href=["']#${s}["']`, 'gi'),
          `href="${targetFile}"`
        );
      });
      return out;
    };

    const sharedHeader = rewriteNavLinksForMultiFile(headerMatch ? headerMatch[0] : '');
    const sharedFooter = rewriteNavLinksForMultiFile(footerMatch ? footerMatch[0] : '');

    if (params.codeStack === 'php_multi') {
      zip.file('includes/header.php', `<!doctype html>\n<html><head>${headHtml}\n${cssContent ? '<link rel="stylesheet" href="styles.css" />' : ''}</head><body>\n${sharedHeader}\n`);
      zip.file('includes/footer.php', `\n${sharedFooter}\n${combinedJs ? '<script src="app.js"></script>' : ''}\n</body></html>\n`);
    }

    pageMatches.forEach((m) => {
      const slug = m[2].trim().toLowerCase();
      if (!slug) return;
      const fileName = slug === 'home' ? `index.${ext}` : `${slug}.${ext}`;
      const sectionBody = rewriteNavLinksForMultiFile(m[0])
        .replace(/class=["']([^"']*)\bpage-view\b([^"']*)["']/i, 'class="$1page-view is-active$2" style="display:block"')
        .replace(/\bhidden\b/i, '');

      if (params.codeStack === 'php_multi') {
        zip.file(
          `pages/${fileName}`,
          `<?php include __DIR__ . '/../includes/header.php'; ?>\n<main>\n${sectionBody}\n</main>\n<?php include __DIR__ . '/../includes/footer.php'; ?>\n`
        );
      } else if (slug !== 'home') {
        const pageDoc = `<!doctype html>\n<html lang="en">\n<head>\n${headHtml}\n${cssContent ? '<link rel="stylesheet" href="styles.css" />' : ''}\n</head>\n<body>\n${sharedHeader}\n<main>\n${sectionBody}\n</main>\n${sharedFooter}\n${combinedJs ? '<script src="app.js"></script>' : ''}\n</body>\n</html>`;
        zip.file(fileName, pageDoc);
      }
    });
  }

  // Optional React + Vite multi-page export scaffold
  if (params.codeStack === 'react_vite') {
    const bodyMatch = cleanHtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    const bodyInner = (bodyMatch ? bodyMatch[1] : cleanHtml)
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .trim();
    zip.file(
      'react-app/package.json',
      JSON.stringify(
        {
          name: safeSlug,
          private: true,
          version: '1.0.0',
          type: 'module',
          scripts: { dev: 'vite', build: 'vite build', preview: 'vite preview' },
          dependencies: { react: '^19.0.0', 'react-dom': '^19.0.0' },
          devDependencies: { '@vitejs/plugin-react': '^4.3.4', vite: '^6.0.0' },
        },
        null,
        2
      )
    );
    zip.file(
      'react-app/src/main.tsx',
      `import React from 'react';\nimport ReactDOM from 'react-dom/client';\nimport App from './App';\nimport './styles.css';\n\nReactDOM.createRoot(document.getElementById('root')!).render(\n  <React.StrictMode><App /></React.StrictMode>\n);\n`
    );
    zip.file('react-app/src/styles.css', cssContent);
    zip.file(
      'react-app/src/App.tsx',
      `import React, { useEffect, useState } from 'react';\n\nexport default function App() {\n  const [route, setRoute] = useState<string>(() => window.location.hash.replace(/^#/, '') || 'home');\n  useEffect(() => {\n    const onHash = () => setRoute(window.location.hash.replace(/^#/, '') || 'home');\n    window.addEventListener('hashchange', onHash);\n    return () => window.removeEventListener('hashchange', onHash);\n  }, []);\n  return (\n    <div data-active-route={route} dangerouslySetInnerHTML={{ __html: ${JSON.stringify(bodyInner)} }} />\n  );\n}\n`
    );
  }

  zip.file(
    '_headers',
    '/*\n  X-Frame-Options: SAMEORIGIN\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n'
  );
  zip.file('_redirects', '/* /index.html 200\n');

  if (cleanDomain) {
    zip.file('CNAME', `${cleanDomain}\n`);
  }

  if (params.backendGuide) {
    const bg = params.backendGuide;
    if (bg.envVars.length > 0) {
      zip.file(
        '.env.example',
        bg.envVars
          .map((v) => `# ${v.description}\n${v.name}=${v.example}`)
          .join('\n\n') + '\n'
      );
    }
    if (bg.workerCode) {
      zip.file(bg.workerFilename || 'functions/api/submit.ts', bg.workerCode);
    }
    if (bg.schemaCode) {
      zip.file(bg.schemaFilename || 'schema.sql', bg.schemaCode);
    }
    const deployDoc = [
      `# Backend & Hosting Setup — ${params.projectName}`,
      '',
      bg.summary,
      '',
      '## API Endpoints',
      ...bg.endpoints.map((ep) => `- **${ep.method} ${ep.path}**: ${ep.purpose}`),
      '',
      '## Environment Variables to Connect',
      ...bg.envVars.map((v) => `- \`${v.name}\`: ${v.description} (e.g. \`${v.example}\`)`),
      '',
      '## Platform Deployment Steps',
      ...bg.hostingSteps.flatMap((p) => [
        `### ${p.platform}`,
        ...p.steps.map((s, idx) => `${idx + 1}. ${s}`),
        '',
      ]),
      bg.clientConfigNote ? `## Frontend Note\n${bg.clientConfigNote}` : '',
    ]
      .filter((line) => line !== undefined)
      .join('\n');
    zip.file('DEPLOY_BACKEND.md', deployDoc);
  }

  zip.file(
    'README.txt',
    [
      `Website Project: ${params.projectName}`,
      `Exported: ${new Date().toISOString()}`,
      params.codeStack ? `Code Stack: ${params.codeStack}` : '',
      discoveredSlugs.length > 1
        ? `Multi-Page Files Included: ${discoveredSlugs.map((s) => (s === 'home' ? 'index.html' : `${s}.html`)).join(', ')}`
        : '',
      cleanDomain ? `Custom Domain: ${cleanDomain}` : '',
      '',
      'How to deploy to Cloudflare Pages, Vercel, or Netlify:',
      '1. Drag and drop this folder into Cloudflare Pages ("Upload assets") or Netlify Drop.',
      params.backendGuide
        ? '2. See DEPLOY_BACKEND.md and .env.example to connect your backend endpoints, database/KV bindings, and environment variables on your host.'
        : '2. Attach your custom domain in your host dashboard.',
    ]
      .filter(Boolean)
      .join('\n')
  );

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeSlug}-website-bundle.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
