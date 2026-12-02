// Sanitizes generated HTML for safe previewing inside sandboxed srcDoc iframes
// and prevents accidental relative navigation back to PrimeLeads' own root (/).

const PREVIEW_NAV_GUARD_SCRIPT = `<script id="pw-preview-nav-guard">
(function(){
  if (window.__pwNavGuard) return;
  window.__pwNavGuard = true;

  function getPages() {
    return Array.prototype.slice.call(document.querySelectorAll('[data-page], .page-view'));
  }

  function activatePage(slug) {
    var pages = getPages();
    if (!pages.length) return false;
    var clean = String(slug || 'home').toLowerCase().replace(/^#/, '').replace(/^\\.?\\//, '').replace(/\\.html?$/i, '') || 'home';
    var targetEl = pages.find(function(p) {
      return (p.getAttribute('data-page') || p.id || '').toLowerCase() === clean;
    }) || (clean === 'index' ? pages[0] : null);

    if (!targetEl) return false;

    pages.forEach(function(p) {
      var isTarget = p === targetEl;
      if (isTarget) {
        p.classList.add('is-active');
        p.removeAttribute('hidden');
        p.style.display = 'block';
        p.style.animation = 'none';
        void p.offsetWidth;
        p.style.animation = '';
      } else {
        p.classList.remove('is-active');
        p.style.display = 'none';
      }
    });

    var links = Array.prototype.slice.call(document.querySelectorAll('a[href], [data-route]'));
    links.forEach(function(el) {
      var r = (el.getAttribute('data-route') || el.getAttribute('href') || '').replace(/^#/, '').replace(/^\\.?\\//, '').replace(/\\.html?$/i, '').toLowerCase();
      if (el.classList.contains('nav-link') || el.classList.contains('mob-tab') || el.classList.contains('drawer-link')) {
        if (r === clean || (clean === 'home' && (r === 'index' || r === ''))) {
          el.classList.add('is-active');
        } else {
          el.classList.remove('is-active');
        }
      }
    });

    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch(e) { window.scrollTo(0, 0); }
    return true;
  }

  function ensureInitialPageVisible() {
    var pages = getPages();
    if (!pages.length) return;
    var hashSlug = (window.location.hash || '').replace(/^#/, '');
    if (hashSlug && activatePage(hashSlug)) return;
    var visible = pages.some(function(p) {
      var st = window.getComputedStyle ? window.getComputedStyle(p) : null;
      return st ? st.display !== 'none' && p.offsetHeight > 0 : p.classList.contains('is-active');
    });
    if (!visible) {
      var homePage = pages.find(function(p) { return (p.getAttribute('data-page') || '').toLowerCase() === 'home'; }) || pages[0];
      activatePage(homePage.getAttribute('data-page') || homePage.id || 'home');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', ensureInitialPageVisible);
  } else {
    setTimeout(ensureInitialPageVisible, 30);
  }

  window.addEventListener('hashchange', function() {
    var h = (window.location.hash || '#home').replace(/^#/, '');
    activatePage(h);
  });

  document.addEventListener('click', function(ev) {
    var routeTrigger = ev.target && ev.target.closest ? ev.target.closest('[data-route]') : null;
    var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
    if (!a && !routeTrigger) return;

    var rawHref = routeTrigger ? (routeTrigger.getAttribute('data-route') || (a ? a.getAttribute('href') : '') || '') : (a ? (a.getAttribute('href') || '') : '');
    var href = rawHref.trim();
    if (!href) { ev.preventDefault(); return; }

    if (/^(mailto:|tel:|https?:\\/\\/|wa\\.me|whatsapp:)/i.test(href)) {
      if (a && /^https?:/i.test(href) && !a.getAttribute('target')) {
        a.setAttribute('target', '_blank');
        a.setAttribute('rel', 'noopener noreferrer');
      }
      return;
    }

    ev.preventDefault();
    var slug = href.replace(/^#/, '').replace(/^\\.?\\//,'').replace(/\\.html?$/i,'').split(/[?#]/)[0].toLowerCase() || 'home';
    if (activatePage(slug)) {
      try { history.replaceState(null, '', '#' + slug); } catch (e) {}
      return;
    }

    var routeEl = document.getElementById(slug) || document.querySelector('[data-page="' + slug + '"]');
    if (routeEl) {
      routeEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, false);

  document.addEventListener('submit', function(ev) {
    var form = ev.target;
    if (!form || form.tagName !== 'FORM') return;
    var action = (form.getAttribute('action') || '').trim();
    if (!action || action.startsWith('/') || !/^https?:/i.test(action)) {
      ev.preventDefault();
      if (!form.dataset.pwHandled) {
        var existingNotice = form.querySelector('.pw-inline-confirm');
        if (!existingNotice) {
          existingNotice = document.createElement('div');
          existingNotice.className = 'pw-inline-confirm';
          existingNotice.style.cssText = 'margin-top:12px;padding:10px 14px;border-radius:10px;background:#ecfdf5;color:#065f46;border:1px solid #a7f3d0;font-size:13px;font-weight:600;';
          form.appendChild(existingNotice);
        }
        existingNotice.textContent = 'Received! Your details have been submitted cleanly.';
        existingNotice.hidden = false;
      }
    }
  }, false);
})();
</script>`;

export function sanitizeHtmlForStudioPreview(rawHtml: string): string {
  if (!rawHtml || typeof rawHtml !== 'string') return '';
  let html = rawHtml;

  // Remove any accidental self-referencing <base href="/"> or <iframe src="/">
  html = html
    .replace(/<base\b[^>]*href=["']\/[^"']*["'][^>]*>/gi, '')
    .replace(/<iframe\b[^>]*src=["']\/(?:|builder|demos|leads|search)[^"']*["'][^>]*>[\s\S]*?<\/iframe>/gi, '');

  // Rewrite common root-relative navigation links to clean hash anchors
  html = html.replace(
    /(<a\b[^>]*href=)["']\/(home|index(?:\.html)?|services?|about|gallery|portfolio|pricing|quote|contact|menu|book)?["']/gi,
    (_m, prefix: string, page?: string) => {
      const target = !page || page.startsWith('index') ? 'home' : page.toLowerCase();
      return `${prefix}"#${target}"`;
    }
  );

  // Rewrite remaining relative *.html links to hash links
  html = html.replace(
    /(<a\b[^>]*href=)["'](?!https?:|mailto:|tel:|#|data:|javascript:)([^"']+?)\.html["']/gi,
    (_m, prefix: string, name: string) => {
      const clean = name.replace(/^\.?\//, '').toLowerCase() || 'home';
      return `${prefix}"#${clean === 'index' ? 'home' : clean}"`;
    }
  );

  if (!html.includes('id="pw-preview-nav-guard"')) {
    if (/<\/body>/i.test(html)) {
      html = html.replace(/<\/body>/i, `${PREVIEW_NAV_GUARD_SCRIPT}\n</body>`);
    } else {
      html = `${html}\n${PREVIEW_NAV_GUARD_SCRIPT}`;
    }
  }

  return html;
}

export const LANGUAGE_LABELS: Record<string, string> = {
  auto: 'Auto-detect language',
  en: 'English (en)',
  fr: 'French / Français (fr)',
  es: 'Spanish / Español (es)',
  pt: 'Portuguese / Português (pt)',
  de: 'German / Deutsch (de)',
  it: 'Italian / Italiano (it)',
  nl: 'Dutch / Nederlands (nl)',
  ar: 'Arabic / العربية (ar · RTL)',
  tr: 'Turkish / Türkçe (tr)',
  pl: 'Polish / Polski (pl)',
  sw: 'Swahili / Kiswahili (sw)',
  yo: 'Yoruba / Yorùbá (yo)',
  ha: 'Hausa (ha)',
  ig: 'Igbo (ig)',
  zh: 'Chinese / 中文 (zh)',
  ja: 'Japanese / 日本語 (ja)',
  ko: 'Korean / 한국어 (ko)',
};
