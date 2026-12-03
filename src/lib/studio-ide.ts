import type { StudioBlockCategory } from './types';

export interface ParsedHtmlParts {
  css: string;
  js: string;
}

export interface InspectedElementData {
  pwPath: number[];
  tagName: string;
  text: string;
  href: string;
  src: string;
  alt: string;
  color: string;
  bgColor: string;
  hasElementChildren: boolean;
  sectionHtml?: string;
}

export interface StarterBlockTemplate {
  id: string;
  name: string;
  category: StudioBlockCategory;
  description: string;
  html: string;
}

export const STARTER_STUDIO_BLOCKS: StarterBlockTemplate[] = [
  {
    id: 'blk-pricing-3col',
    name: '3-Tier Transparent Pricing',
    category: 'pricing',
    description: 'High-converting Starter / Growth / Care comparison grid with featured center card.',
    html: `<section id="pricing" style="padding:72px 24px;background:#f8fafc;color:#0f172a;font-family:system-ui,-apple-system,sans-serif;">
  <div style="max-width:1100px;margin:0 auto;">
    <div style="text-align:center;max-width:620px;margin:0 auto 44px;">
      <p style="font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#2563eb;margin:0 0 8px;">Transparent Packages</p>
      <h2 style="font-size:clamp(1.75rem,3vw,2.5rem);font-weight:800;margin:0 0 12px;line-height:1.15;">Simple flat-rate pricing, zero surprises</h2>
      <p style="color:#475569;margin:0;font-size:15px;">Pick the package that fits your stage—every build includes mobile optimization and fast turnaround.</p>
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:20px;align-items:stretch;">
      <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:18px;padding:28px;display:flex;flex-direction:column;justify-content:space-between;">
        <div>
          <h3 style="font-size:18px;font-weight:700;margin:0 0 6px;">Essential Launch</h3>
          <p style="font-size:13px;color:#64748b;margin:0 0 18px;">Fast landing page to capture direct calls &amp; WhatsApp bookings.</p>
          <div style="font-size:32px;font-weight:800;margin:0 0 18px;">$490</div>
          <ul style="list-style:none;padding:0;margin:0 0 24px;display:grid;gap:10px;font-size:14px;color:#334155;">
            <li>✓ Mobile-first responsive design</li>
            <li>✓ Tap-to-call &amp; WhatsApp inquiry button</li>
            <li>✓ Local Google Maps &amp; SEO setup</li>
          </ul>
        </div>
        <a href="#contact" style="display:block;text-align:center;padding:12px 16px;border-radius:10px;border:1px solid #cbd5e1;color:#0f172a;font-weight:700;text-decoration:none;font-size:14px;">Get Started</a>
      </div>
      <div style="background:#0f172a;color:#ffffff;border:2px solid #2563eb;border-radius:18px;padding:28px;display:flex;flex-direction:column;justify-content:space-between;">
        <div>
          <p style="font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#60a5fa;margin:0 0 6px;">Most Popular</p>
          <h3 style="font-size:18px;font-weight:700;margin:0 0 6px;">Growth Multi-Page</h3>
          <p style="font-size:13px;color:#94a3b8;margin:0 0 18px;">Complete multi-page site with booking &amp; social proof.</p>
          <div style="font-size:32px;font-weight:800;margin:0 0 18px;">$950</div>
          <ul style="list-style:none;padding:0;margin:0 0 24px;display:grid;gap:10px;font-size:14px;color:#e2e8f0;">
            <li>✓ 5 custom pages + service catalog</li>
            <li>✓ Quote request &amp; appointment intake</li>
            <li>✓ Schema markup &amp; speed tuning</li>
          </ul>
        </div>
        <a href="#contact" style="display:block;text-align:center;padding:12px 16px;border-radius:10px;background:#2563eb;color:#ffffff;font-weight:700;text-decoration:none;font-size:14px;">Book Growth Package</a>
      </div>
      <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:18px;padding:28px;display:flex;flex-direction:column;justify-content:space-between;">
        <div>
          <h3 style="font-size:18px;font-weight:700;margin:0 0 6px;">Monthly Site Care</h3>
          <p style="font-size:13px;color:#64748b;margin:0 0 18px;">Hosting, uptime monitoring &amp; monthly content edits.</p>
          <div style="font-size:32px;font-weight:800;margin:0 0 18px;">$79<span style="font-size:14px;font-weight:500;color:#64748b;">/mo</span></div>
          <ul style="list-style:none;padding:0;margin:0 0 24px;display:grid;gap:10px;font-size:14px;color:#334155;">
            <li>✓ 24/7 uptime &amp; SSL monitoring</li>
            <li>✓ Monthly promo &amp; photo updates</li>
            <li>✓ Priority WhatsApp support</li>
          </ul>
        </div>
        <a href="#contact" style="display:block;text-align:center;padding:12px 16px;border-radius:10px;border:1px solid #cbd5e1;color:#0f172a;font-weight:700;text-decoration:none;font-size:14px;">Add Care Plan</a>
      </div>
    </div>
  </div>
</section>`,
  },
  {
    id: 'blk-faq-accordion',
    name: 'Interactive FAQ Section',
    category: 'faq',
    description: 'Clean native HTML details/summary FAQ block requiring zero extra scripts.',
    html: `<section id="faq" style="padding:64px 24px;background:#ffffff;color:#0f172a;font-family:system-ui,-apple-system,sans-serif;">
  <div style="max-width:820px;margin:0 auto;">
    <h2 style="font-size:clamp(1.6rem,3vw,2.2rem);font-weight:800;margin:0 0 24px;text-align:center;">Frequently Asked Questions</h2>
    <div style="display:grid;gap:12px;">
      <details open style="border:1px solid #e2e8f0;border-radius:14px;padding:16px 20px;background:#f8fafc;">
        <summary style="font-weight:700;cursor:pointer;font-size:15px;">How quickly can we get started?</summary>
        <p style="margin:10px 0 0;font-size:14px;line-height:1.6;color:#475569;">We kick off within 24 hours of confirmation and deliver your first live preview within a few days.</p>
      </details>
      <details style="border:1px solid #e2e8f0;border-radius:14px;padding:16px 20px;background:#f8fafc;">
        <summary style="font-weight:700;cursor:pointer;font-size:15px;">Can we update photos and prices later?</summary>
        <p style="margin:10px 0 0;font-size:14px;line-height:1.6;color:#475569;">Yes—every site includes ongoing update options or easy handoff documentation.</p>
      </details>
      <details style="border:1px solid #e2e8f0;border-radius:14px;padding:16px 20px;background:#f8fafc;">
        <summary style="font-weight:700;cursor:pointer;font-size:15px;">Does it work cleanly on phones?</summary>
        <p style="margin:10px 0 0;font-size:14px;line-height:1.6;color:#475569;">Over 75% of local searches happen on mobile, so buttons, menus, and forms are built mobile-first.</p>
      </details>
    </div>
  </div>
</section>`,
  },
  {
    id: 'blk-cta-banner',
    name: 'High-Contrast Conversion CTA',
    category: 'cta',
    description: 'Focused dark call-to-action banner with primary booking & secondary call buttons.',
    html: `<section style="padding:64px 24px;background:#0f172a;color:#ffffff;font-family:system-ui,-apple-system,sans-serif;">
  <div style="max-width:960px;margin:0 auto;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:24px;">
    <div style="max-width:560px;">
      <h2 style="font-size:clamp(1.6rem,3vw,2.25rem);font-weight:800;margin:0 0 10px;line-height:1.2;">Ready to book your spot?</h2>
      <p style="margin:0;color:#cbd5e1;font-size:15px;line-height:1.6;">Message our team directly or request a fast quote—average reply under 15 minutes during business hours.</p>
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:12px;">
      <a href="#contact" style="padding:14px 22px;border-radius:12px;background:#22c55e;color:#052e16;font-weight:800;text-decoration:none;font-size:14px;">Request Free Quote</a>
      <a href="tel:" style="padding:14px 22px;border-radius:12px;border:1px solid rgba(255,255,255,0.28);color:#ffffff;font-weight:700;text-decoration:none;font-size:14px;">Call Now</a>
    </div>
  </div>
</section>`,
  },
  {
    id: 'blk-testimonials',
    name: 'Verified Client Reviews Grid',
    category: 'testimonials',
    description: '3-card customer proof grid with crisp attribution.',
    html: `<section id="reviews" style="padding:64px 24px;background:#ffffff;color:#0f172a;font-family:system-ui,-apple-system,sans-serif;">
  <div style="max-width:1100px;margin:0 auto;">
    <h2 style="font-size:clamp(1.6rem,3vw,2.2rem);font-weight:800;margin:0 0 28px;text-align:center;">Trusted by Local Customers</h2>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:18px;">
      <blockquote style="margin:0;padding:24px;border:1px solid #e2e8f0;border-radius:16px;background:#f8fafc;">
        <p style="margin:0 0 14px;font-size:14px;line-height:1.65;color:#334155;">“Fast response, fair pricing, and everything was completed ahead of schedule. Highly recommended.”</p>
        <footer style="font-size:13px;font-weight:700;color:#0f172a;">Hannah M. · Verified Local Client</footer>
      </blockquote>
      <blockquote style="margin:0;padding:24px;border:1px solid #e2e8f0;border-radius:16px;background:#f8fafc;">
        <p style="margin:0 0 14px;font-size:14px;line-height:1.65;color:#334155;">“Clear communication from start to finish. Booking on mobile took less than a minute.”</p>
        <footer style="font-size:13px;font-weight:700;color:#0f172a;">David K. · Returning Customer</footer>
      </blockquote>
      <blockquote style="margin:0;padding:24px;border:1px solid #e2e8f0;border-radius:16px;background:#f8fafc;">
        <p style="margin:0 0 14px;font-size:14px;line-height:1.65;color:#334155;">“Best service experience we have had in town—transparent quote and spotless delivery.”</p>
        <footer style="font-size:13px;font-weight:700;color:#0f172a;">Sofia R. · Local Business Owner</footer>
      </blockquote>
    </div>
  </div>
</section>`,
  },
];

export function stripStudioInternalNodes(rawHtml: string): string {
  return (rawHtml || '')
    .replace(/<script\s+id=["']pw-preview-nav-guard["'][\s\S]*?<\/script>\s*/gi, '')
    .replace(/<script\s+id=["']pw-visual-inspector["'][\s\S]*?<\/script>\s*/gi, '')
    .replace(/<style\s+id=["']pw-visual-inspector-css["'][\s\S]*?<\/style>\s*/gi, '');
}

export function parseHtmlBundleParts(rawHtml: string): ParsedHtmlParts {
  const clean = stripStudioInternalNodes(rawHtml);
  const styleBlocks = Array.from(clean.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi));
  const scriptBlocks = Array.from(
    clean.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/gi)
  );
  const css = styleBlocks.map((m) => m[1].trim()).filter(Boolean).join('\n\n');
  const js = scriptBlocks
    .filter((m) => !/application\/ld\+json/i.test(m[0]))
    .map((m) => m[1].trim())
    .filter(Boolean)
    .join('\n\n');
  return { css, js };
}

export function applyCssAndJsToHtml(
  fullHtml: string,
  nextCss?: string,
  nextJs?: string
): string {
  let out = stripStudioInternalNodes(fullHtml);

  if (nextCss !== undefined) {
    let replacedStyle = false;
    out = out.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, () => {
      if (replacedStyle) return '';
      replacedStyle = true;
      return `<style>\n${nextCss}\n</style>`;
    });
    if (!replacedStyle && nextCss.trim()) {
      if (/<\/head>/i.test(out)) {
        out = out.replace(/<\/head>/i, `<style>\n${nextCss}\n</style>\n</head>`);
      } else {
        out = `<style>\n${nextCss}\n</style>\n${out}`;
      }
    }
  }

  if (nextJs !== undefined) {
    let replacedScript = false;
    out = out.replace(/<script(?![^>]*src=)([^>]*)>[\s\S]*?<\/script>/gi, (match, attrs: string) => {
      if (/application\/ld\+json/i.test(attrs)) return match;
      if (replacedScript) return '';
      replacedScript = true;
      return `<script${attrs}>\n${nextJs}\n</script>`;
    });
    if (!replacedScript && nextJs.trim()) {
      if (/<\/body>/i.test(out)) {
        out = out.replace(/<\/body>/i, `<script>\n${nextJs}\n</script>\n</body>`);
      } else {
        out = `${out}\n<script>\n${nextJs}\n</script>`;
      }
    }
  }

  return out;
}

export function insertSectionIntoHtml(
  fullHtml: string,
  sectionHtml: string,
  position: 'before_footer' | 'top' | 'bottom' = 'before_footer'
): string {
  const clean = stripStudioInternalNodes(fullHtml);
  const block = `\n${sectionHtml.trim()}\n`;

  if (position === 'top') {
    if (/<main\b[^>]*>/i.test(clean)) {
      return clean.replace(/(<main\b[^>]*>)/i, `$1${block}`);
    }
    if (/<body\b[^>]*>/i.test(clean)) {
      return clean.replace(/(<body\b[^>]*>)/i, `$1${block}`);
    }
    return `${block}${clean}`;
  }

  if (position === 'before_footer') {
    if (/<footer\b/i.test(clean)) {
      return clean.replace(/(<footer\b)/i, `${block}$1`);
    }
    if (/<\/main>/i.test(clean)) {
      return clean.replace(/<\/main>/i, `${block}</main>`);
    }
  }

  if (/<\/body>/i.test(clean)) {
    return clean.replace(/<\/body>/i, `${block}</body>`);
  }
  return `${clean}${block}`;
}

function getVisibleElementChildren(el: Element): Element[] {
  return Array.from(el.children).filter((child) => {
    const id = child.getAttribute('id') || '';
    if (id.startsWith('pw-')) return false;
    return true;
  });
}

function resolveElementByPath(doc: Document, pwPath: number[]): Element | null {
  let curr: Element | null = doc.body;
  for (const idx of pwPath) {
    if (!curr) return null;
    const kids = getVisibleElementChildren(curr);
    if (idx < 0 || idx >= kids.length) return null;
    curr = kids[idx];
  }
  return curr;
}

export function applyVisualElementEdit(
  fullHtml: string,
  pwPath: number[],
  patch: {
    text?: string;
    href?: string;
    src?: string;
    alt?: string;
    color?: string;
    bgColor?: string;
    deleteElement?: boolean;
  }
): string {
  const clean = stripStudioInternalNodes(fullHtml);
  const parser = new DOMParser();
  const doc = parser.parseFromString(clean, 'text/html');
  const target = resolveElementByPath(doc, pwPath);
  if (!target) return fullHtml;

  if (patch.deleteElement) {
    target.remove();
  } else {
    if (patch.text !== undefined) {
      if (target.children.length === 0) {
        target.textContent = patch.text;
      } else {
        // Update first text node cleanly without destroying child icon/span if possible
        const textNode = Array.from(target.childNodes).find(
          (n) => n.nodeType === Node.TEXT_NODE && (n.textContent || '').trim().length > 0
        );
        if (textNode) {
          textNode.textContent = patch.text;
        } else {
          target.textContent = patch.text;
        }
      }
    }
    if (patch.href !== undefined && target.tagName.toLowerCase() === 'a') {
      target.setAttribute('href', patch.href);
    }
    if (patch.src !== undefined && target.tagName.toLowerCase() === 'img') {
      target.setAttribute('src', patch.src);
    }
    if (patch.alt !== undefined && target.tagName.toLowerCase() === 'img') {
      target.setAttribute('alt', patch.alt);
    }
    if (patch.color) {
      (target as HTMLElement).style.color = patch.color;
    }
    if (patch.bgColor) {
      (target as HTMLElement).style.backgroundColor = patch.bgColor;
    }
  }

  return `<!doctype html>\n${doc.documentElement.outerHTML}`;
}

export function injectVisualInspectorScript(previewHtml: string): string {
  const inspectorStyle = `<style id="pw-visual-inspector-css">
  [data-pw-hover="1"] { outline: 2px dashed #2563eb !important; outline-offset: 2px !important; cursor: crosshair !important; }
  [data-pw-selected="1"] { outline: 2px solid #16a34a !important; outline-offset: 2px !important; }
</style>`;

  const inspectorScript = `<script id="pw-visual-inspector">
(function(){
  if (window.__pwInspectorActive) return;
  window.__pwInspectorActive = true;
  var lastHover = null;

  function visibleKids(el) {
    var out = [];
    if (!el || !el.children) return out;
    for (var i = 0; i < el.children.length; i++) {
      var id = el.children[i].getAttribute && el.children[i].getAttribute('id') || '';
      if (id.indexOf('pw-') === 0) continue;
      out.push(el.children[i]);
    }
    return out;
  }

  function computePath(el) {
    var path = [];
    var curr = el;
    while (curr && curr !== document.body && curr.parentElement) {
      var parent = curr.parentElement;
      var kids = visibleKids(parent);
      var idx = kids.indexOf(curr);
      if (idx < 0) break;
      path.unshift(idx);
      curr = parent;
    }
    return path;
  }

  function rgbToHex(rgb) {
    if (!rgb || rgb === 'transparent' || rgb === 'rgba(0, 0, 0, 0)') return '';
    var m = rgb.match(/^rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/i);
    if (!m) return '';
    return '#' + [m[1], m[2], m[3]].map(function(x){
      var h = parseInt(x, 10).toString(16);
      return h.length === 1 ? '0' + h : h;
    }).join('');
  }

  document.addEventListener('mouseover', function(ev) {
    var el = ev.target;
    if (!el || el === document.body || el === document.documentElement) return;
    if (lastHover && lastHover !== el) lastHover.removeAttribute('data-pw-hover');
    el.setAttribute('data-pw-hover', '1');
    lastHover = el;
  }, true);

  document.addEventListener('mouseout', function(ev) {
    if (ev.target && ev.target.removeAttribute) ev.target.removeAttribute('data-pw-hover');
  }, true);

  document.addEventListener('click', function(ev) {
    var el = ev.target;
    if (!el || el === document.body || el === document.documentElement) return;
    ev.preventDefault();
    ev.stopPropagation();
    var prev = document.querySelectorAll('[data-pw-selected="1"]');
    for (var i = 0; i < prev.length; i++) prev[i].removeAttribute('data-pw-selected');
    el.setAttribute('data-pw-selected', '1');

    var cs = window.getComputedStyle ? window.getComputedStyle(el) : null;
    var sec = el.closest ? el.closest('section, header, footer') : null;
    var secClone = sec ? sec.cloneNode(true) : null;
    if (secClone && secClone.removeAttribute) {
      secClone.removeAttribute('data-pw-hover');
      secClone.removeAttribute('data-pw-selected');
    }

    var ownText = '';
    if (el.children.length === 0) {
      ownText = el.textContent || '';
    } else {
      for (var c = 0; c < el.childNodes.length; c++) {
        if (el.childNodes[c].nodeType === 3 && (el.childNodes[c].textContent || '').trim()) {
          ownText = el.childNodes[c].textContent;
          break;
        }
      }
      if (!ownText) ownText = el.textContent || '';
    }

    window.parent.postMessage({
      type: 'pw-inspect-select',
      payload: {
        pwPath: computePath(el),
        tagName: el.tagName.toLowerCase(),
        text: (ownText || '').trim().slice(0, 1200),
        href: el.getAttribute ? (el.getAttribute('href') || '') : '',
        src: el.getAttribute ? (el.getAttribute('src') || '') : '',
        alt: el.getAttribute ? (el.getAttribute('alt') || '') : '',
        color: cs ? rgbToHex(cs.color) : '',
        bgColor: cs ? rgbToHex(cs.backgroundColor) : '',
        hasElementChildren: el.children.length > 0,
        sectionHtml: secClone ? secClone.outerHTML : undefined
      }
    }, '*');
  }, true);
})();
</script>`;

  let out = previewHtml;
  if (/<\/head>/i.test(out)) {
    out = out.replace(/<\/head>/i, `${inspectorStyle}\n</head>`);
  } else {
    out = `${inspectorStyle}\n${out}`;
  }
  if (/<\/body>/i.test(out)) {
    out = out.replace(/<\/body>/i, `${inspectorScript}\n</body>`);
  } else {
    out = `${out}\n${inspectorScript}`;
  }
  return out;
}
