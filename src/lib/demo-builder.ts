import { DESIGN_LANGUAGES } from './design-languages';
import { TEMPLATE_FAMILIES } from './demo-templates';
import { getLocalizedChrome } from './gemini';
import { renderInlineSvgIcon } from './icons';
import { resolveCuratedNichePhotos } from './niche-photos';
import { sanitizeHtmlForStudioPreview } from './preview-sanitize';
import type {
  BrandColorsConfig,
  BrandPalette,
  DesignLanguageId,
  GeneratedDemoCopy,
  Lead,
  PublicBusinessInfo,
  TemplateFamilyId,
} from './types';

function esc(str: string | undefined | null): string {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cleanPhone(phone: string): string {
  return phone.replace(/[^\d+]/g, '');
}

function cleanWa(phone: string): string {
  return phone.replace(/[^\d]/g, '');
}

function buildFaviconDataUri(businessName: string, color: string): string {
  const letter = (businessName.trim()[0] || 'P').toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="${color}"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#FFFFFF" font-family="system-ui,sans-serif" font-weight="700" font-size="32">${esc(letter)}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export interface DemoBuildInput {
  slug: string;
  lead: Partial<Lead>;
  family: TemplateFamilyId;
  variant: string;
  designLanguage: DesignLanguageId;
  palette: BrandPalette;
  copy: GeneratedDemoCopy;
  heroImage: string | null;
  galleryImages: string[];
  galleryCaptions?: string[];
  customPages?: string[];
  brandColors?: BrandColorsConfig;
  publicBusinessInfo?: PublicBusinessInfo;
  myName: string;
  agencyName?: string;
  myWhatsApp: string;
  customDomain?: string;
  isExternalHost?: boolean;
}

function slugifyDemoRoute(name: string): string {
  return (
    name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'page'
  );
}

export function buildDemoHtml(input: DemoBuildInput): string {
  const {
    slug,
    lead,
    family,
    designLanguage,
    palette,
    copy,
    heroImage,
    galleryImages,
    galleryCaptions = [],
    customPages,
    brandColors,
    publicBusinessInfo,
    myName,
    agencyName = 'PrimeWeb Designs',
    myWhatsApp,
    customDomain,
    isExternalHost = false,
  } = input;

  const lang = DESIGN_LANGUAGES[designLanguage] ?? DESIGN_LANGUAGES.minimal_lux;
  const familySpec = TEMPLATE_FAMILIES[family] ?? TEMPLATE_FAMILIES.generic;
  const isNeoBrutal = designLanguage === 'neo_brutal';
  const cleanDomain = (customDomain || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');

  const htmlLang = (copy.langCode || 'en').toLowerCase().slice(0, 2);
  const isRtl = ['ar', 'he', 'ur', 'fa'].includes(htmlLang);
  const fallbackChrome = getLocalizedChrome(htmlLang);
  const nav = { ...fallbackChrome.nav, ...(copy.navLabels || {}) };
  const lbl = { ...fallbackChrome.labels, ...(copy.sectionLabels || {}) };

  const businessName = lead.name || 'Local Business';
  const city = lead.city || 'Your City';
  const phone = publicBusinessInfo?.phone?.trim() || lead.phone || '';
  const publicEmail = publicBusinessInfo?.email?.trim() || lead.email || '';
  const address = publicBusinessInfo?.address?.trim() || lead.address || '';
  const hours = publicBusinessInfo?.hours?.trim() || lead.osmTags?.opening_hours || lead.openingHours || '';
  const bookingUrl = publicBusinessInfo?.bookingUrl?.trim() || '';
  const phoneHref = phone ? `tel:${cleanPhone(phone)}` : '#contact';
  const waNumber = cleanWa(publicBusinessInfo?.whatsapp?.trim() || myWhatsApp || phone || '');
  const leadWaNumber = cleanWa(publicBusinessInfo?.whatsapp?.trim() || phone);
  const waPrefill = encodeURIComponent(
    `Hi ${myName || 'Joseph'}, I reviewed the website preview for ${businessName} from ${agencyName}.`
  );
  const mapsHref = address
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
        `${businessName} ${address} ${city}`
      )}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
        `${businessName} ${city}`
      )}`;

  const customBg = brandColors?.background?.trim();
  const customText = brandColors?.text?.trim();
  const customPrimary = brandColors?.primary?.trim();
  const customAccent = brandColors?.accent?.trim();

  const bg = customBg || (lang.isDark ? '#0A0A0A' : palette.surface);
  const surface = lang.isDark ? '#141416' : '#FFFFFF';
  const text = customText || (lang.isDark ? '#F5F5F0' : palette.text);
  const muted = lang.isDark ? 'rgba(245,245,240,0.68)' : 'rgba(15,23,42,0.65)';
  const borderCol = lang.isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.09)';
  const accent = customAccent || customPrimary || palette.accent || palette.primary;
  const accentText = palette.accentText || '#FFFFFF';
  const mesh1 = `${customPrimary || palette.primary}44`;
  const mesh2 = `${accent}38`;
  const mesh3 = `${customPrimary || palette.primary}26`;

  const nichePhotos = resolveCuratedNichePhotos(`${lead.category || ''} ${lead.niche || ''} ${businessName}`);
  const effectiveHeroImage = heroImage || nichePhotos.hero;
  const secondaryStoryImage =
    galleryImages[0] || nichePhotos.secondary[0] || nichePhotos.hero;

  const effectiveGalleryImages: string[] = [];
  const pushGalleryPhoto = (src?: string) => {
    if (src && !effectiveGalleryImages.includes(src)) {
      effectiveGalleryImages.push(src);
    }
  };
  for (const src of galleryImages) pushGalleryPhoto(src);
  for (const src of nichePhotos.gallery) {
    if (effectiveGalleryImages.length >= 6) break;
    pushGalleryPhoto(src);
  }
  for (const src of nichePhotos.secondary) {
    if (effectiveGalleryImages.length >= 6) break;
    pushGalleryPhoto(src);
  }

  const hasGallery = effectiveGalleryImages.length > 0;
  const defaultNavItems: Array<{ slug: string; label: string }> = [
    { slug: 'home', label: nav.home },
    { slug: 'services', label: nav.services },
    { slug: 'about', label: nav.about },
    ...(hasGallery ? [{ slug: 'gallery', label: nav.gallery }] : []),
    { slug: 'contact', label: nav.contact },
  ];

  const resolvedNavItems: Array<{ slug: string; label: string }> =
    customPages && customPages.length > 0
      ? customPages
          .map((raw) => raw.trim())
          .filter(Boolean)
          .map((label) => {
            const s = slugifyDemoRoute(label);
            if (s === 'portfolio' || s === 'work' || s === 'showcase') {
              return { slug: hasGallery ? 'gallery' : s, label };
            }
            return { slug: s, label };
          })
      : defaultNavItems;

  const extraCustomPages = resolvedNavItems.filter(
    (item) => !['home', 'services', 'about', 'gallery', 'contact'].includes(item.slug)
  );
  const allServices = copy.services || [];
  const homeServices = allServices.slice(0, 4);
  const testimonials =
    copy.testimonials && copy.testimonials.length > 0
      ? copy.testimonials
      : copy.testimonial
        ? [copy.testimonial]
        : [
            {
              quote: `${businessName} delivered clear upfront expectations, warm service, and dependable results from first inquiry to completion.`,
              author: 'Jordan Hayes',
              role: `${city} Client`,
            },
          ];
  const faqs = copy.faqs || [];
  const highlights = copy.researchHighlights || [];
  const heroBullets =
    copy.heroBullets && copy.heroBullets.length > 0
      ? copy.heroBullets.slice(0, 3)
      : highlights.slice(0, 3);
  const packages =
    copy.packages && copy.packages.length > 0
      ? copy.packages
      : [
          {
            name: 'Essential Visit',
            price: 'From $79',
            summary: 'Focused core session with clear upfront recommendations.',
            features: ['Direct 1-on-1 specialist care', 'Upfront written scope', 'Flexible mobile booking'],
          },
          {
            name: 'Signature Complete',
            price: 'From $169',
            summary: `Our most requested ${lead.category || 'local service'} package with priority slots.`,
            features: ['Full-service execution', 'Follow-up check included', 'Priority weekend availability'],
            badge: 'Most Popular',
            featured: true,
          },
          {
            name: 'Custom / Group Plan',
            price: 'Custom Quote',
            summary: 'Built cleanly for ongoing client care or group bookings.',
            features: ['Dedicated specialist point of contact', 'Bundle & repeat savings', 'Flexible scheduling'],
          },
        ];
  const standards =
    copy.standards && copy.standards.length > 0
      ? copy.standards
      : [
          { title: 'Upfront Clarity', detail: 'Clear timelines and transparent expectations before starting any service.' },
          { title: 'Consistent Craft', detail: 'Every detail checked carefully so guests enjoy dependable results.' },
          { title: 'Fast Local Reply', detail: 'Direct call or WhatsApp support without automated wait loops.' },
          { title: 'Neighborhood Care', detail: `Committed to long-term trust with clients across ${city}.` },
        ];
  const teamMembers =
    copy.teamMembers && copy.teamMembers.length > 0
      ? copy.teamMembers
      : [
          { name: 'Jordan Hayes', role: 'Founder & Lead Specialist', bio: `Leading client quality across ${city} for over a decade.` },
          { name: 'Amara Okafor', role: 'Client Experience Lead', bio: 'Coordinates bookings, recommendations, and clear communication.' },
          { name: 'Lucas Bennett', role: 'Senior Operations Specialist', bio: 'Ensures smooth scheduling and clean attention to every detail.' },
        ];
  const processSteps =
    copy.processSteps && copy.processSteps.length > 0
      ? copy.processSteps
      : [
          { step: '01', title: 'Quick Inquiry', description: `Message or call our ${city} desk for clear options in minutes.` },
          { step: '02', title: 'Tailored Plan', description: 'Confirm exact pricing, schedule window, and details with zero surprises.' },
          { step: '03', title: 'Delivered With Care', description: 'Reliable local execution and dedicated follow-up support.' },
        ];

  const renderEmergencyBanner = (): string => {
    if (family !== 'trades' || !phone) return '';
    return `
      <div class="emergency-bar">
        <div class="container emergency-inner">
          <span>${esc(city)} &middot; ${esc(lbl.openLabel)}</span>
          <a href="${phoneHref}" class="emergency-link">
            ${renderInlineSvgIcon('phone', 15)}
            <span>${esc(phone)}</span>
          </a>
        </div>
      </div>
    `;
  };

  const renderHeader = (): string => `
    <header class="site-header">
      <div class="container nav-inner">
        <a href="#home" data-route="home" class="brand-mark">${esc(businessName)}</a>
        <nav class="desktop-nav" aria-label="Primary">
          ${resolvedNavItems
            .map(
              (item, idx) =>
                `<a href="#${esc(item.slug)}" data-route="${esc(item.slug)}" class="nav-link ${idx === 0 ? 'is-active' : ''}">${esc(item.label)}</a>`
            )
            .join('')}
        </nav>
        <div class="nav-actions">
          <a href="${bookingUrl ? esc(bookingUrl) : '#contact'}" ${bookingUrl ? 'target="_blank" rel="noopener noreferrer"' : 'data-route="contact"'} class="btn-primary nav-cta">${esc(copy.cta.text)}</a>
          <button type="button" id="mob-menu-btn" class="mobile-menu-btn" aria-label="Toggle navigation" aria-expanded="false">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
          </button>
        </div>
      </div>
      <div id="mob-menu-drawer" class="mobile-drawer" hidden>
        <div class="container mobile-drawer-links">
          ${resolvedNavItems
            .map(
              (item, idx) =>
                `<a href="#${esc(item.slug)}" data-route="${esc(item.slug)}" class="drawer-link ${idx === 0 ? 'is-active' : ''}">${esc(item.label)}</a>`
            )
            .join('')}
        </div>
      </div>
    </header>
  `;

  const renderHeroBullets = (): string =>
    heroBullets.length > 0
      ? `<ul class="hero-bullets">
          ${heroBullets
            .map(
              (b) => `<li><span class="hero-bullet-icon">${renderInlineSvgIcon('check', 14)}</span><span>${esc(b)}</span></li>`
            )
            .join('')}
        </ul>`
      : '';

  const renderHero = (): string => {
    const isFullBleed =
      designLanguage === 'dark_editorial' || designLanguage === 'mesh_gradient';
    const isBoldMono = designLanguage === 'bold_mono';

    const mediaHtml = effectiveHeroImage
      ? `<img src="${esc(effectiveHeroImage)}" alt="${esc(copy.altTexts?.hero || businessName)}" class="hero-img" referrerpolicy="no-referrer" onerror="this.style.display='none'" />`
      : `<div class="hero-gradient-fallback"></div>`;

    if (isNeoBrutal) {
      return `
        <section class="hero-section neo-brutal-hero">
          <div class="container hero-split">
            <div class="hero-copy">
              <span class="neo-pill-badge">${esc(lead.category || familySpec.label)} &middot; ${esc(city)}</span>
              <h1 class="hero-title neo-brutal-title">${esc(copy.headline)}</h1>
              <p class="hero-sub neo-brutal-sub">${esc(copy.subheadline)}</p>
              <div class="hero-actions">
                <a href="#contact" data-route="contact" class="btn-primary neo-sheen-btn">${esc(copy.cta.text)}</a>
                <a href="#services" data-route="services" class="btn-secondary neo-sec-btn">${esc(lbl.exploreServices)}</a>
              </div>
              ${renderHeroBullets()}
            </div>
            <div class="hero-media-frame neo-media-frame">
              ${mediaHtml}
            </div>
          </div>
        </section>
      `;
    }

    if (isFullBleed) {
      return `
        <section class="hero-section hero-fullbleed">
          ${effectiveHeroImage ? `<div class="hero-backdrop">${mediaHtml}<div class="hero-scrim"></div></div>` : ''}
          <div class="container hero-fullbleed-content">
            <div class="hero-glass-panel">
              <p class="eyebrow">${esc(lead.category || familySpec.label)} &middot; ${esc(city)}</p>
              <h1 class="hero-title">${esc(copy.headline)}</h1>
              <p class="hero-sub">${esc(copy.subheadline)}</p>
              <div class="hero-actions">
                <a href="#contact" data-route="contact" class="btn-primary">${esc(copy.cta.text)}</a>
                <a href="#services" data-route="services" class="btn-secondary">${esc(lbl.exploreServices)}</a>
              </div>
              ${renderHeroBullets()}
            </div>
          </div>
        </section>
      `;
    }

    if (isBoldMono) {
      return `
        <section class="hero-section">
          <div class="container">
            <p class="eyebrow">${esc(lead.category || familySpec.label)} / ${esc(city)}</p>
            <h1 class="hero-title">${esc(copy.headline)}</h1>
            <div class="hero-mono-row">
              <div>
                <p class="hero-sub">${esc(copy.subheadline)}</p>
                ${renderHeroBullets()}
              </div>
              <div class="hero-actions">
                <a href="#contact" data-route="contact" class="btn-primary">${esc(copy.cta.text)}</a>
                <a href="#services" data-route="services" class="btn-secondary">${esc(lbl.exploreServices)}</a>
              </div>
            </div>
            <div class="hero-wide-media">${mediaHtml}</div>
          </div>
        </section>
      `;
    }

    return `
      <section class="hero-section">
        <div class="container hero-split">
          <div class="hero-copy">
            <p class="eyebrow">${esc(lead.category || familySpec.label)} &middot; ${esc(city)}</p>
            <h1 class="hero-title">${esc(copy.headline)}</h1>
            <p class="hero-sub">${esc(copy.subheadline)}</p>
            <div class="hero-actions">
              <a href="#contact" data-route="contact" class="btn-primary">${esc(copy.cta.text)}</a>
              <a href="#services" data-route="services" class="btn-secondary">${esc(lbl.exploreServices)}</a>
            </div>
            ${renderHeroBullets()}
          </div>
          <div class="hero-media-frame">
            ${mediaHtml}
          </div>
        </div>
      </section>
    `;
  };

  const renderTrustStrip = (): string => `
    <section class="trust-section">
      <div class="container trust-grid">
        ${(copy.stats || [])
          .slice(0, 3)
          .map(
            (s) => `
          <div class="trust-item">
            <div class="trust-value">${esc(s.value)}</div>
            <div class="trust-label">${esc(s.label)}</div>
          </div>
        `
          )
          .join('')}
      </div>
    </section>
  `;

  const renderHoursCard = (): string => {
    const days = [
      { day: 'Mon', time: hours || '09:00 – 18:00' },
      { day: 'Tue', time: hours || '09:00 – 18:00' },
      { day: 'Wed', time: hours || '09:00 – 18:00' },
      { day: 'Thu', time: hours || '09:00 – 18:00' },
      { day: 'Fri', time: hours || '09:00 – 18:00' },
      { day: 'Sat', time: hours || '10:00 – 16:00' },
      { day: 'Sun', time: hours || 'By appointment' },
    ];
    return `
      <div class="card-surface hours-card">
        <div class="hours-header">
          <div>
            <p class="section-kicker">${esc(lbl.hoursKicker)}</p>
            <h3 class="section-title-sm">${esc(lbl.hoursTitle)}</h3>
          </div>
          <span class="open-indicator">${esc(lbl.openLabel)}</span>
        </div>
        <div class="hours-list">
          ${days
            .map(
              (d) => `
            <div class="hours-row">
              <span>${d.day}</span>
              <span class="hours-time">${esc(d.time)}</span>
            </div>
          `
            )
            .join('')}
        </div>
      </div>
    `;
  };

  const renderContactCards = (): string => `
    <div class="contact-grid">
      ${
        phone
          ? `
        <a href="${phoneHref}" class="card-surface contact-card">
          <div class="service-icon">${renderInlineSvgIcon('phone', 20)}</div>
          <div class="card-title">${esc(lbl.callDirectly)}</div>
          <div class="card-body">${esc(phone)}</div>
        </a>
      `
          : ''
      }
      ${
        publicEmail
          ? `
        <a href="mailto:${esc(publicEmail)}" class="card-surface contact-card">
          <div class="service-icon">${renderInlineSvgIcon('mail', 20)}</div>
          <div class="card-title">Email</div>
          <div class="card-body">${esc(publicEmail)}</div>
        </a>
      `
          : ''
      }
      <a href="https://wa.me/${leadWaNumber || waNumber}?text=${encodeURIComponent(
        `Hi ${businessName}, I would like to ask about your services.`
      )}" target="_blank" rel="noopener noreferrer" class="card-surface contact-card">
        <div class="service-icon">${renderInlineSvgIcon('messageCircle', 20)}</div>
        <div class="card-title">${esc(lbl.whatsappLabel)}</div>
        <div class="card-body">${esc(lbl.quickResponse)}</div>
      </a>
      <a href="${mapsHref}" target="_blank" rel="noopener noreferrer" class="card-surface contact-card">
        <div class="service-icon">${renderInlineSvgIcon('mapPin', 20)}</div>
        <div class="card-title">${esc(lbl.locationLabel)}</div>
        <div class="card-body">${esc(address || city)}</div>
      </a>
    </div>
  `;

  const renderPackagesGrid = (): string => `
    <div class="packages-grid">
      ${packages
        .slice(0, 3)
        .map(
          (pkg) => `
        <article class="card-surface package-card ${pkg.featured ? 'is-featured' : ''}">
          <div class="package-head">
            <div>
              <h3 class="card-title">${esc(pkg.name)}</h3>
              ${pkg.badge ? `<span class="package-tag">${esc(pkg.badge)}</span>` : ''}
            </div>
            <div class="package-price">${esc(pkg.price)}</div>
          </div>
          <p class="card-body">${esc(pkg.summary)}</p>
          <ul class="package-features">
            ${(pkg.features || [])
              .map(
                (f) => `<li><span class="hero-bullet-icon">${renderInlineSvgIcon('check', 13)}</span><span>${esc(f)}</span></li>`
              )
              .join('')}
          </ul>
          <a href="#contact" data-route="contact" class="${pkg.featured ? 'btn-primary' : 'btn-secondary'}" style="width:100%;margin-top:auto;">
            ${esc(copy.cta.text)}
          </a>
        </article>
      `
        )
        .join('')}
    </div>
  `;

  const renderStandardsGrid = (): string => `
    <div class="standards-grid">
      ${standards
        .slice(0, 4)
        .map(
          (st, idx) => `
        <div class="standard-item">
          <div class="standard-num">0${idx + 1}</div>
          <div>
            <h3 class="standard-title">${esc(st.title)}</h3>
            <p class="card-body">${esc(st.detail)}</p>
          </div>
        </div>
      `
        )
        .join('')}
    </div>
  `;

  const renderTeamGrid = (): string => `
    <div class="team-grid">
      ${teamMembers
        .slice(0, 3)
        .map((m) => {
          const initials = m.name
            .split(/\s+/)
            .filter(Boolean)
            .slice(0, 2)
            .map((p) => p[0]?.toUpperCase() || '')
            .join('');
          return `
        <article class="card-surface team-card">
          <div class="team-avatar">${esc(initials || 'TM')}</div>
          <h3 class="card-title">${esc(m.name)}</h3>
          <p class="team-role">${esc(m.role)}</p>
          <p class="card-body">${esc(m.bio)}</p>
        </article>
      `;
        })
        .join('')}
    </div>
  `;

  const renderInquiryFormCard = (formId = 'inquiry-form', feedbackId = 'inquiry-feedback'): string => `
    <form class="card-surface contact-form" id="${esc(formId)}" data-inquiry-form="true" novalidate>
      <h2 class="section-title-sm">${esc(lbl.formTitle)}</h2>
      <p class="card-body" style="margin-bottom: 1.25rem;">${esc(lbl.formSubtitle)}</p>
      <div class="form-grid">
        <label class="form-field">
          <span>Name</span>
          <input type="text" name="name" required placeholder="Alex Rivera" />
        </label>
        <label class="form-field">
          <span>Phone / WhatsApp</span>
          <input type="tel" name="phone" required placeholder="+1 555 019 2834" />
        </label>
      </div>
      <label class="form-field">
        <span>${esc(nav.services)}</span>
        <select name="service">
          ${allServices
            .map((s) => `<option value="${esc(s.title)}">${esc(s.title)}</option>`)
            .join('')}
        </select>
      </label>
      <label class="form-field">
        <span>Details</span>
        <textarea name="notes" rows="3" placeholder="Preferred date, location, or question..."></textarea>
      </label>
      <button type="submit" class="btn-primary" style="width: 100%; margin-top: 0.5rem;">
        ${esc(lbl.sendMessage)}
      </button>
      <div id="${esc(feedbackId)}" class="inquiry-feedback" data-inquiry-feedback="true" hidden></div>
    </form>
  `;

  // PAGE 1: HOME
  const renderHomePage = (): string => `
    <div class="page-view is-active" data-page="home">
      ${renderHero()}
      ${renderTrustStrip()}

      <section class="content-section">
        <div class="container">
          <div class="section-head-row">
            <div>
              <p class="section-kicker">${esc(lbl.servicesKicker)}</p>
              <h2 class="section-title">${esc(lbl.servicesTitle)}</h2>
            </div>
            <a href="#services" data-route="services" class="text-link">
              <span>${esc(lbl.viewAllServices)}</span>
              ${renderInlineSvgIcon('arrowRight', 16)}
            </a>
          </div>
          <div class="services-bento">
            ${homeServices
              .map(
                (item, idx) => `
              <article class="card-surface service-card-lg ${idx === 0 ? 'service-featured' : ''}">
                <div class="service-top">
                  <div class="service-icon">${renderInlineSvgIcon(item.iconName, 20)}</div>
                  ${
                    item.priceHint
                      ? `<span class="price-hint">${esc(item.priceHint)}</span>`
                      : `<span class="service-index">0${idx + 1}.</span>`
                  }
                </div>
                <h3 class="card-title">${esc(item.title)}</h3>
                <p class="card-body">${esc(item.description)}</p>
                ${item.detail ? `<p class="card-detail">${esc(item.detail)}</p>` : ''}
                <div style="margin-top: 1.15rem;">
                  <a href="#contact" data-route="contact" class="text-link">
                    <span>${esc(copy.cta.text)}</span>
                    ${renderInlineSvgIcon('arrowRight', 15)}
                  </a>
                </div>
              </article>
            `
              )
              .join('')}
          </div>
        </div>
      </section>

      <section class="content-section alt-band">
        <div class="container about-two-col">
          <div class="card-surface about-card">
            <p class="section-kicker">${esc(lbl.aboutKicker)}</p>
            <h2 class="section-title" style="margin-bottom: 1rem;">${esc(lbl.aboutTitle)}</h2>
            <p class="about-prose">${esc(copy.about)}</p>
            ${
              highlights.length > 0
                ? `<ul class="highlights-list">
                ${highlights.map((h) => `<li>${esc(h)}</li>`).join('')}
              </ul>`
                : ''
            }
            <div style="margin-top: 1.5rem;">
              <a href="#about" data-route="about" class="btn-secondary">${esc(lbl.readOurStory)}</a>
            </div>
          </div>
          <div class="story-media-col">
            <div class="story-photo-frame">
              <img src="${esc(secondaryStoryImage)}" alt="${esc(businessName)} ${esc(city)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none'" />
            </div>
            <div class="card-surface">
              ${renderStandardsGrid()}
            </div>
          </div>
        </div>
      </section>

      <section class="content-section">
        <div class="container">
          <div class="section-head">
            <p class="section-kicker">${esc(businessName)} &middot; Clear Options</p>
            <h2 class="section-title">Popular Packages &amp; Transparent Pricing</h2>
          </div>
          ${renderPackagesGrid()}
        </div>
      </section>

      ${
        hasGallery
          ? `
        <section class="content-section alt-band">
          <div class="container">
            <div class="section-head-row">
              <div>
                <p class="section-kicker">${esc(lbl.galleryKicker)}</p>
                <h2 class="section-title">${esc(lbl.galleryTitle)}</h2>
              </div>
              <a href="#gallery" data-route="gallery" class="text-link">
                <span>View Full Gallery</span>
                ${renderInlineSvgIcon('arrowRight', 16)}
              </a>
            </div>
            <div class="gallery-grid">
              ${effectiveGalleryImages
                .slice(0, 3)
                .map((src, idx) => {
                  const caption =
                    galleryCaptions[idx] ||
                    copy.altTexts?.gallery?.[idx] ||
                    `${businessName} showcase ${idx + 1}`;
                  return `
                <figure class="gallery-item" data-lightbox-src="${esc(src)}">
                  <img
                    src="${esc(src)}"
                    alt="${esc(caption)}"
                    loading="lazy"
                    decoding="async"
                    referrerpolicy="no-referrer"
                    onerror="this.parentElement.style.display='none'"
                  />
                </figure>
              `;
                })
                .join('')}
            </div>
          </div>
        </section>
      `
          : ''
      }

      ${
        testimonials.length > 0
          ? `
        <section class="content-section">
          <div class="container">
            <div class="section-head">
              <p class="section-kicker">${esc(lbl.testimonialsKicker)}</p>
              <h2 class="section-title">${esc(lbl.testimonialsTitle)}</h2>
            </div>
            <div class="testimonials-grid">
              ${testimonials
                .slice(0, 3)
                .map(
                  (t) => `
                <blockquote class="card-surface quote-card-grid">
                  <p class="quote-text-sm">&ldquo;${esc(t.quote)}&rdquo;</p>
                  <footer class="quote-author">
                    <strong>${esc(t.author)}</strong>
                    <span> &middot; ${esc(t.role)}</span>
                  </footer>
                </blockquote>
              `
                )
                .join('')}
            </div>
          </div>
        </section>
      `
          : ''
      }

      ${
        faqs.length > 0
          ? `
        <section class="content-section alt-band">
          <div class="container">
            <div class="section-head">
              <p class="section-kicker">${esc(lbl.faqKicker)}</p>
              <h2 class="section-title">${esc(lbl.faqTitle)}</h2>
            </div>
            <div class="faq-list">
              ${faqs
                .slice(0, 4)
                .map(
                  (faq) => `
                <details class="card-surface faq-item">
                  <summary class="faq-question">${esc(faq.question)}</summary>
                  <p class="faq-answer">${esc(faq.answer)}</p>
                </details>
              `
                )
                .join('')}
            </div>
          </div>
        </section>
      `
          : ''
      }

      <section class="content-section">
        <div class="container about-two-col">
          <div>
            <div class="section-head" style="margin-bottom: 1.25rem;">
              <p class="section-kicker">${esc(lbl.contactKicker)}</p>
              <h2 class="section-title">${esc(lbl.visitUs)}</h2>
            </div>
            ${renderContactCards()}
          </div>
          <div>
            ${renderHoursCard()}
          </div>
        </div>
      </section>

      <section class="content-section" style="padding-top: 0;">
        <div class="container">
          <div class="card-surface cta-banner">
            <div>
              <h2 class="section-title-sm">${esc(copy.cta.text)}</h2>
              <p class="card-body">${esc(copy.cta.subtext)}</p>
            </div>
            <a href="#contact" data-route="contact" class="btn-primary">${esc(copy.cta.text)}</a>
          </div>
        </div>
      </section>
    </div>
  `;

  // PAGE 2: SERVICES
  const renderServicesPage = (): string => `
    <div class="page-view" data-page="services">
      <section class="page-hero">
        <div class="container">
          <div class="page-breadcrumb">
            <a href="#home" data-route="home">${esc(nav.home)}</a>
            <span aria-hidden="true">/</span>
            <span>${esc(nav.services)}</span>
          </div>
          <p class="eyebrow">${esc(businessName)} &middot; ${esc(lbl.servicesKicker)}</p>
          <h1 class="page-title">${esc(lbl.servicesTitle)}</h1>
          <p class="hero-sub">${esc(copy.subheadline)}</p>
        </div>
      </section>

      <section class="content-section">
        <div class="container">
          <div class="services-bento">
            ${allServices
              .map(
                (item, idx) => `
              <article class="card-surface service-card-lg ${idx === 0 ? 'service-featured' : ''}">
                <div class="service-top">
                  <div class="service-icon">${renderInlineSvgIcon(item.iconName, 22)}</div>
                  ${
                    item.priceHint
                      ? `<span class="price-hint">${esc(item.priceHint)}</span>`
                      : `<span class="service-index">0${idx + 1}.</span>`
                  }
                </div>
                <h2 class="card-title">${esc(item.title)}</h2>
                <p class="card-body">${esc(item.description)}</p>
                ${item.detail ? `<p class="card-detail">${esc(item.detail)}</p>` : ''}
                <div style="margin-top: 1.25rem;">
                  <a href="#contact" data-route="contact" class="text-link">
                    <span>${esc(copy.cta.text)}</span>
                    ${renderInlineSvgIcon('arrowRight', 15)}
                  </a>
                </div>
              </article>
            `
              )
              .join('')}
          </div>
        </div>
      </section>

      <section class="content-section alt-band">
        <div class="container">
          <div class="section-head">
            <p class="section-kicker">How It Works</p>
            <h2 class="section-title">Simple 3-Step Experience</h2>
          </div>
          <div class="process-grid">
            ${processSteps
              .slice(0, 3)
              .map(
                (ps) => `
              <div class="card-surface">
                <div class="service-index" style="margin-bottom: 0.65rem;">${esc(ps.step)}.</div>
                <h3 class="card-title">${esc(ps.title)}</h3>
                <p class="card-body">${esc(ps.description)}</p>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      </section>

      <section class="content-section">
        <div class="container">
          <div class="section-head">
            <p class="section-kicker">Transparent Rates</p>
            <h2 class="section-title">Recommended Service Packages</h2>
          </div>
          ${renderPackagesGrid()}
        </div>
      </section>

      ${
        faqs.length > 0
          ? `
        <section class="content-section alt-band">
          <div class="container">
            <div class="section-head">
              <p class="section-kicker">${esc(lbl.faqKicker)}</p>
              <h2 class="section-title">${esc(lbl.faqTitle)}</h2>
            </div>
            <div class="faq-list">
              ${faqs
                .map(
                  (faq) => `
                <details class="card-surface faq-item">
                  <summary class="faq-question">${esc(faq.question)}</summary>
                  <p class="faq-answer">${esc(faq.answer)}</p>
                </details>
              `
                )
                .join('')}
            </div>
          </div>
        </section>
      `
          : ''
      }

      <section class="content-section">
        <div class="container">
          <div class="card-surface cta-banner">
            <div>
              <h2 class="section-title-sm">${esc(copy.cta.text)}</h2>
              <p class="card-body">${esc(copy.cta.subtext)}</p>
            </div>
            <div class="hero-actions">
              <a href="#about" data-route="about" class="btn-secondary">${esc(nav.about)}</a>
              <a href="#contact" data-route="contact" class="btn-primary">${esc(copy.cta.text)}</a>
            </div>
          </div>
        </div>
      </section>
    </div>
  `;

  // PAGE 3: ABOUT
  const renderAboutPage = (): string => `
    <div class="page-view" data-page="about">
      <section class="page-hero">
        <div class="container">
          <div class="page-breadcrumb">
            <a href="#home" data-route="home">${esc(nav.home)}</a>
            <span aria-hidden="true">/</span>
            <span>${esc(nav.about)}</span>
          </div>
          <p class="eyebrow">${esc(businessName)} &middot; ${esc(city)}</p>
          <h1 class="page-title">${esc(lbl.aboutTitle)}</h1>
          <p class="hero-sub">${esc(copy.about)}</p>
        </div>
      </section>

      <section class="content-section">
        <div class="container about-two-col">
          <article class="card-surface">
            <p class="section-kicker">${esc(lbl.aboutKicker)}</p>
            <h2 class="section-title-sm" style="margin-bottom: 1rem;">${esc(businessName)}</h2>
            <p class="about-prose">${esc(copy.extendedStory || copy.about)}</p>
            ${
              highlights.length > 0
                ? `
              <div style="margin-top: 1.75rem; padding-top: 1.25rem; border-top: 1px solid ${borderCol};">
                <p class="section-kicker">${esc(lbl.highlightsTitle)}</p>
                <ul class="highlights-list">
                  ${highlights.map((h) => `<li>${esc(h)}</li>`).join('')}
                </ul>
              </div>
            `
                : ''
            }
          </article>

          <div class="story-media-col">
            <div class="story-photo-frame">
              <img src="${esc(secondaryStoryImage)}" alt="${esc(businessName)} workspace in ${esc(city)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none'" />
            </div>
            ${renderHoursCard()}
          </div>
        </div>
      </section>

      <section class="content-section alt-band">
        <div class="container">
          <div class="section-head">
            <p class="section-kicker">Our Principles</p>
            <h2 class="section-title">Why Local Clients Choose ${esc(businessName)}</h2>
          </div>
          <div class="card-surface">
            ${renderStandardsGrid()}
          </div>
        </div>
      </section>

      <section class="content-section">
        <div class="container">
          <div class="section-head">
            <p class="section-kicker">Dedicated Specialists</p>
            <h2 class="section-title">Meet The Team</h2>
          </div>
          ${renderTeamGrid()}
        </div>
      </section>

      ${
        testimonials.length > 0
          ? `
        <section class="content-section alt-band">
          <div class="container">
            <div class="section-head">
              <p class="section-kicker">${esc(lbl.testimonialsKicker)}</p>
              <h2 class="section-title">${esc(lbl.testimonialsTitle)}</h2>
            </div>
            <div class="testimonials-grid">
              ${testimonials
                .map(
                  (t) => `
                <blockquote class="card-surface quote-card-grid">
                  <p class="quote-text-sm">&ldquo;${esc(t.quote)}&rdquo;</p>
                  <footer class="quote-author">
                    <strong>${esc(t.author)}</strong>
                    <span> &middot; ${esc(t.role)}</span>
                  </footer>
                </blockquote>
              `
                )
                .join('')}
            </div>
          </div>
        </section>
      `
          : ''
      }
    </div>
  `;

  // PAGE 4: GALLERY
  const renderGalleryPage = (): string => {
    if (!hasGallery) return '';
    return `
      <div class="page-view" data-page="gallery">
        <section class="page-hero">
          <div class="container">
            <div class="page-breadcrumb">
              <a href="#home" data-route="home">${esc(nav.home)}</a>
              <span aria-hidden="true">/</span>
              <span>${esc(nav.gallery)}</span>
            </div>
            <p class="eyebrow">${esc(businessName)} &middot; ${esc(lbl.galleryKicker)}</p>
            <h1 class="page-title">${esc(lbl.galleryTitle)}</h1>
          </div>
        </section>

        <section class="content-section">
          <div class="container">
            <div class="gallery-grid">
              ${effectiveGalleryImages
                .map((src, idx) => {
                  const caption =
                    galleryCaptions[idx] ||
                    copy.altTexts?.gallery?.[idx] ||
                    `${businessName} showcase ${idx + 1}`;
                  return `
                <figure class="gallery-item" data-lightbox-src="${esc(src)}">
                  <img
                    src="${esc(src)}"
                    alt="${esc(caption)}"
                    loading="lazy"
                    decoding="async"
                    referrerpolicy="no-referrer"
                    onerror="this.parentElement.style.display='none'"
                  />
                  ${galleryCaptions[idx] ? `<figcaption style="padding:0.55rem 0.75rem;font-size:0.78rem;color:var(--muted);">${esc(galleryCaptions[idx])}</figcaption>` : ''}
                </figure>
              `;
                })
                .join('')}
            </div>
          </div>
        </section>

        <section class="content-section" style="padding-top: 0;">
          <div class="container">
            <div class="card-surface cta-banner">
              <div>
                <h2 class="section-title-sm">${esc(copy.cta.text)}</h2>
                <p class="card-body">${esc(copy.cta.subtext)}</p>
              </div>
              <a href="#contact" data-route="contact" class="btn-primary">${esc(copy.cta.text)}</a>
            </div>
          </div>
        </section>
      </div>
    `;
  };

  // PAGE 5: CONTACT
  const renderContactPage = (): string => `
    <div class="page-view" data-page="contact">
      <section class="page-hero">
        <div class="container">
          <div class="page-breadcrumb">
            <a href="#home" data-route="home">${esc(nav.home)}</a>
            <span aria-hidden="true">/</span>
            <span>${esc(nav.contact)}</span>
          </div>
          <p class="eyebrow">${esc(businessName)} &middot; ${esc(lbl.contactKicker)}</p>
          <h1 class="page-title">${esc(lbl.contactTitle)}</h1>
          <p class="hero-sub">${esc(copy.cta.subtext)}</p>
        </div>
      </section>

      <section class="content-section">
        <div class="container">
          ${renderContactCards()}
        </div>
      </section>

      <section class="content-section alt-band">
        <div class="container about-two-col">
          ${renderInquiryFormCard('inquiry-form', 'inquiry-feedback')}
          <div>
            ${renderHoursCard()}
          </div>
        </div>
      </section>
    </div>
  `;

  const renderExtraCustomPages = (): string =>
    extraCustomPages
      .map((page) => {
        const s = page.slug.toLowerCase();
        let bodyHtml = '';

        if (/menu|catalog|catalogue|dishes|products|shop|store|treatments/.test(s)) {
          bodyHtml = `
            <section class="content-section">
              <div class="container">
                <div class="filter-tabs" role="tablist" aria-label="Filter items">
                  <button type="button" class="filter-tab is-active" data-filter-group="${esc(page.slug)}" data-filter-cat="all">All Offerings (${allServices.length})</button>
                  <button type="button" class="filter-tab" data-filter-group="${esc(page.slug)}" data-filter-cat="signature">Signature Selection</button>
                  <button type="button" class="filter-tab" data-filter-group="${esc(page.slug)}" data-filter-cat="popular">Best Value</button>
                </div>
                <div class="services-bento">
                  ${allServices
                    .map(
                      (item, idx) => `
                    <article class="card-surface service-card-lg ${idx === 0 ? 'service-featured' : ''}" data-item-group="${esc(page.slug)}" data-item-cat="${idx % 2 === 0 ? 'signature' : 'popular'}">
                      <div class="service-top">
                        <div class="service-icon">${renderInlineSvgIcon(item.iconName, 22)}</div>
                        ${item.priceHint ? `<span class="price-hint">${esc(item.priceHint)}</span>` : `<span class="service-index">0${idx + 1}.</span>`}
                      </div>
                      <h2 class="card-title">${esc(item.title)}</h2>
                      <p class="card-body">${esc(item.description)}</p>
                      ${item.detail ? `<p class="card-detail">${esc(item.detail)}</p>` : ''}
                    </article>
                  `
                    )
                    .join('')}
                </div>
              </div>
            </section>
            <section class="content-section alt-band">
              <div class="container">
                <div class="section-head">
                  <p class="section-kicker">Bundles &amp; Sets</p>
                  <h2 class="section-title">Popular Packages</h2>
                </div>
                ${renderPackagesGrid()}
              </div>
            </section>
          `;
        } else if (/pricing|plans|packages|rates|quote|estimate|fees/.test(s)) {
          bodyHtml = `
            <section class="content-section">
              <div class="container">
                ${renderPackagesGrid()}
              </div>
            </section>
            <section class="content-section alt-band">
              <div class="container about-two-col">
                <div class="card-surface estimator-card" data-estimator="true">
                  <p class="section-kicker">Instant Range Calculator</p>
                  <h2 class="section-title-sm">Estimate Your Option</h2>
                  <p class="card-body" style="margin-bottom: 1.25rem;">Select your base level and optional extras to preview a typical range.</p>
                  <label class="form-field" style="margin-bottom: 1rem;">
                    <span>Base Plan</span>
                    <select class="est-tier-select">
                      <option value="85">Starter Scope — $85</option>
                      <option value="175" selected>Signature Complete — $175</option>
                      <option value="320">Full Premium / Multi-Session — $320</option>
                    </select>
                  </label>
                  <div class="est-addons">
                    <label class="est-addon-row"><input type="checkbox" class="est-addon" value="40" /> <span>Priority weekend or rush slot (+$40)</span></label>
                    <label class="est-addon-row"><input type="checkbox" class="est-addon" value="55" /> <span>Extended follow-up / extra deliverables (+$55)</span></label>
                    <label class="est-addon-row"><input type="checkbox" class="est-addon" value="35" /> <span>On-site / neighborhood travel convenience (+$35)</span></label>
                  </div>
                  <div class="est-total-box">
                    <span>Estimated Starting Range</span>
                    <strong class="est-total-val">$175</strong>
                  </div>
                </div>
                <div class="faq-list">
                  ${faqs
                    .slice(0, 4)
                    .map(
                      (faq) => `
                    <details class="card-surface faq-item">
                      <summary class="faq-question">${esc(faq.question)}</summary>
                      <p class="faq-answer">${esc(faq.answer)}</p>
                    </details>
                  `
                    )
                    .join('')}
                </div>
              </div>
            </section>
          `;
        } else if (/team|staff|doctors|chefs|stylists|specialists|experts/.test(s)) {
          bodyHtml = `
            <section class="content-section">
              <div class="container">
                ${renderTeamGrid()}
              </div>
            </section>
            <section class="content-section alt-band">
              <div class="container">
                <div class="section-head">
                  <p class="section-kicker">Shared Standards</p>
                  <h2 class="section-title">How Our Specialists Work</h2>
                </div>
                <div class="card-surface">
                  ${renderStandardsGrid()}
                </div>
              </div>
            </section>
          `;
        } else if (/review|testimonial|client|stories|feedback/.test(s)) {
          bodyHtml = `
            <section class="content-section">
              <div class="container">
                <div class="card-surface cta-banner" style="margin-bottom: 2rem;">
                  <div>
                    <p class="section-kicker">Verified Local Feedback</p>
                    <h2 class="section-title">4.9 / 5 Average Client Rating in ${esc(city)}</h2>
                    <p class="card-body">Consistent craftsmanship, responsive communication, and clear upfront care.</p>
                  </div>
                  <a href="#contact" data-route="contact" class="btn-primary">${esc(copy.cta.text)}</a>
                </div>
                <div class="testimonials-grid">
                  ${testimonials
                    .map(
                      (t) => `
                    <blockquote class="card-surface quote-card-grid">
                      <p class="quote-text-sm">&ldquo;${esc(t.quote)}&rdquo;</p>
                      <footer class="quote-author">
                        <strong>${esc(t.author)}</strong>
                        <span> &middot; ${esc(t.role)}</span>
                      </footer>
                    </blockquote>
                  `
                    )
                    .join('')}
                </div>
              </div>
            </section>
          `;
        } else if (/book|appointment|reserve|reservation|schedule/.test(s)) {
          bodyHtml = `
            <section class="content-section">
              <div class="container about-two-col">
                ${renderInquiryFormCard(`booking-form-${page.slug}`, `booking-feedback-${page.slug}`)}
                <div class="story-media-col">
                  ${renderHoursCard()}
                  ${renderContactCards()}
                </div>
              </div>
            </section>
          `;
        } else if (/faq|questions|help|support/.test(s)) {
          bodyHtml = `
            <section class="content-section">
              <div class="container">
                <div class="faq-list">
                  ${faqs
                    .map(
                      (faq) => `
                    <details class="card-surface faq-item">
                      <summary class="faq-question">${esc(faq.question)}</summary>
                      <p class="faq-answer">${esc(faq.answer)}</p>
                    </details>
                  `
                    )
                    .join('')}
                </div>
              </div>
            </section>
            <section class="content-section alt-band">
              <div class="container">
                <div class="process-grid">
                  ${processSteps
                    .slice(0, 3)
                    .map(
                      (ps) => `
                    <div class="card-surface">
                      <div class="service-index" style="margin-bottom: 0.65rem;">${esc(ps.step)}.</div>
                      <h3 class="card-title">${esc(ps.title)}</h3>
                      <p class="card-body">${esc(ps.description)}</p>
                    </div>
                  `
                    )
                    .join('')}
                </div>
              </div>
            </section>
          `;
        } else {
          bodyHtml = `
            <section class="content-section">
              <div class="container about-two-col">
                <div class="card-surface">
                  <p class="section-kicker">${esc(businessName)} &middot; ${esc(page.label)}</p>
                  <h2 class="section-title-sm" style="margin-bottom: 1rem;">Built for ${esc(city)} Clients</h2>
                  <p class="about-prose">${esc(copy.extendedStory || copy.about)}</p>
                  ${renderStandardsGrid()}
                </div>
                <div class="story-photo-frame">
                  <img src="${esc(effectiveGalleryImages[1] || secondaryStoryImage)}" alt="${esc(page.label)} — ${esc(businessName)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none'" />
                </div>
              </div>
            </section>
            <section class="content-section alt-band">
              <div class="container">
                <div class="services-bento">
                  ${allServices
                    .slice(0, 4)
                    .map(
                      (item, idx) => `
                    <article class="card-surface service-card-lg ${idx === 0 ? 'service-featured' : ''}">
                      <div class="service-top">
                        <div class="service-icon">${renderInlineSvgIcon(item.iconName, 22)}</div>
                        ${item.priceHint ? `<span class="price-hint">${esc(item.priceHint)}</span>` : `<span class="service-index">0${idx + 1}.</span>`}
                      </div>
                      <h2 class="card-title">${esc(item.title)}</h2>
                      <p class="card-body">${esc(item.description)}</p>
                      ${item.detail ? `<p class="card-detail">${esc(item.detail)}</p>` : ''}
                    </article>
                  `
                    )
                    .join('')}
                </div>
              </div>
            </section>
          `;
        }

        return `
          <div class="page-view" data-page="${esc(page.slug)}">
            <section class="page-hero">
              <div class="container">
                <div class="page-breadcrumb">
                  <a href="#home" data-route="home">&larr; Back to ${esc(nav.home)}</a>
                  <span aria-hidden="true">/</span>
                  <span>${esc(page.label)}</span>
                </div>
                <p class="eyebrow">${esc(businessName)} &middot; ${esc(city)}</p>
                <h1 class="page-title">${esc(page.label)}</h1>
                <p class="hero-sub">${esc(copy.subheadline)}</p>
              </div>
            </section>
            ${bodyHtml}
            <section class="content-section">
              <div class="container">
                <div class="card-surface cta-banner">
                  <div>
                    <h2 class="section-title-sm">${esc(copy.cta.text)}</h2>
                    <p class="card-body">${esc(copy.cta.subtext)}</p>
                  </div>
                  <div class="hero-actions">
                    <a href="#home" data-route="home" class="btn-secondary">&larr; ${esc(nav.home)}</a>
                    <a href="#contact" data-route="contact" class="btn-primary">${esc(copy.cta.text)}</a>
                  </div>
                </div>
              </div>
            </section>
          </div>
        `;
      })
      .join('');

  const renderFooter = (): string => `
    <footer class="site-footer">
      <div class="container">
        <div class="footer-grid">
          <div>
            <div class="brand-mark" style="margin-bottom: 0.65rem;">${esc(businessName)}</div>
            <p class="card-body" style="max-width: 34ch; font-size: 0.88rem;">
              ${esc(copy.subheadline)}
            </p>
            <p class="footer-meta">${esc(address || city)} ${hours ? `&middot; ${esc(hours)}` : ''}</p>
          </div>
          <div>
            <div class="footer-col-title">Navigation</div>
            <div class="footer-col-links">
              ${resolvedNavItems
                .map(
                  (item) => `<a href="#${esc(item.slug)}" data-route="${esc(item.slug)}">${esc(item.label)}</a>`
                )
                .join('')}
            </div>
          </div>
          <div>
            <div class="footer-col-title">${esc(nav.services)}</div>
            <div class="footer-col-links">
              ${allServices
                .slice(0, 4)
                .map((s) => `<a href="#services" data-route="services">${esc(s.title)}</a>`)
                .join('')}
            </div>
          </div>
          <div>
            <div class="footer-col-title">${esc(nav.contact)}</div>
            <div class="footer-col-links">
              ${phone ? `<a href="${phoneHref}">${esc(phone)}</a>` : ''}
              ${publicEmail ? `<a href="mailto:${esc(publicEmail)}">${esc(publicEmail)}</a>` : ''}
              ${waNumber ? `<a href="https://wa.me/${leadWaNumber || waNumber}" target="_blank" rel="noopener noreferrer">WhatsApp Desk</a>` : ''}
              <a href="${mapsHref}" target="_blank" rel="noopener noreferrer">Directions on Maps</a>
            </div>
          </div>
        </div>
        <div class="footer-bottom">
          <span>&copy; ${new Date().getFullYear()} ${esc(businessName)} &middot; ${esc(city)}</span>
          <span>Web design by ${esc(agencyName)}</span>
        </div>
      </div>
    </footer>
  `;

  const renderMobileStickyNav = (): string => `
    <nav class="mobile-sticky-nav" aria-label="Mobile navigation">
      ${resolvedNavItems
        .slice(0, 6)
        .map(
          (item, idx) =>
            `<a href="#${esc(item.slug)}" data-route="${esc(item.slug)}" class="mob-tab ${idx === 0 ? 'is-active' : ''}">${esc(item.label)}</a>`
        )
        .join('')}
    </nav>
  `;

  const renderFloatingBanner = (): string => `
    <aside class="floating-preview-banner" id="studio-preview-bar" aria-label="Studio preview notice">
      <div class="floating-banner-text">
        Preview by <strong>${esc(myName || 'Joseph')} &middot; ${esc(agencyName)}</strong>
      </div>
      <div class="floating-banner-actions">
        ${
          waNumber
            ? `<a href="https://wa.me/${waNumber}?text=${waPrefill}" target="_blank" rel="noopener noreferrer" class="floating-wa-btn">
          WhatsApp ${esc(myName ? myName.split(' ')[0] : 'Joseph')}
        </a>`
            : ''
        }
        <button type="button" class="floating-dismiss-btn" aria-label="Dismiss notice" onclick="this.closest('#studio-preview-bar').remove()">
          &times;
        </button>
      </div>
    </aside>
  `;

  const favicon = buildFaviconDataUri(businessName, palette.primary);

  const viewBeaconScript = isExternalHost
    ? ''
    : `
      try {
        var vk = 'pw_v_${esc(slug)}';
        if (!sessionStorage.getItem(vk)) {
          sessionStorage.setItem(vk, '1');
          if (navigator.sendBeacon) {
            navigator.sendBeacon('/api/demo/${esc(slug)}/view');
          } else {
            fetch('/api/demo/${esc(slug)}/view', { method: 'POST', keepalive: true }).catch(function(){});
          }
        }
      } catch (e) {}
    `;

  return sanitizeHtmlForStudioPreview(`<!doctype html>
<html lang="${esc(htmlLang)}" dir="${isRtl ? 'rtl' : 'ltr'}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow" />
  <title>${esc(businessName)} — ${esc(city)}</title>
  ${cleanDomain ? `<link rel="canonical" href="https://${esc(cleanDomain)}/" />\n  <meta property="og:url" content="https://${esc(cleanDomain)}/" />` : ''}
  <link rel="icon" href="${favicon}" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?${lang.fontPair.googleFontsQuery}&display=swap" rel="stylesheet" />
  <style>
    ${isNeoBrutal ? `
    .neo-brutal-hero {
      background: linear-gradient(155deg, #04170F 0%, #0A3D2A 100%);
      color: #FFFDF2;
      border-bottom: 4px solid #000000;
    }
    .neo-brutal-sub { color: rgba(255, 253, 242, 0.85) !important; }
    .neo-pill-badge {
      display: inline-block;
      background: #FFD400;
      color: #04170F;
      border: 3px solid #000000;
      padding: 6px 14px;
      font-size: 0.78rem;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      transform: rotate(-1deg);
      box-shadow: 4px 4px 0 #000000;
      margin-bottom: 1rem;
      align-self: flex-start;
    }
    .neo-media-frame {
      border: 3px solid #000000 !important;
      box-shadow: 8px 8px 0 #FFD400 !important;
      border-radius: 14px !important;
    }
    .neo-sec-btn {
      background: #FFFDF2 !important;
      color: #04170F !important;
      border: 3px solid #000000 !important;
      box-shadow: 4px 4px 0 #000000 !important;
    }
    ` : ''}
    :root {
      --bg: ${bg};
      --surface: ${surface};
      --text: ${text};
      --muted: ${muted};
      --border: ${borderCol};
      --accent: ${accent};
      --accent-text: ${accentText};
      --mesh-1: ${mesh1};
      --mesh-2: ${mesh2};
      --mesh-3: ${mesh3};
      --radius: ${lang.cssRecipes.radius};
    }

    *, *::before, *::after { box-sizing: border-box; }
    html { scroll-behavior: smooth; }
    body {
      margin: 0;
      font-family: ${lang.fontPair.body};
      ${lang.cssRecipes.surface}
      ${lang.cssRecipes.body}
      min-height: 100vh;
      padding-bottom: 64px;
    }

    h1, h2, h3, .brand-mark {
      font-family: ${lang.fontPair.heading};
      margin: 0;
    }

    a { color: inherit; text-decoration: none; }
    img { display: block; max-width: 100%; }

    .container {
      width: 100%;
      max-width: 1140px;
      margin: 0 auto;
      padding: 0 1.25rem;
    }

    .page-view { display: none; animation: pageFadeIn 220ms ease-out; }
    .page-view.is-active { display: block; }
    @keyframes pageFadeIn {
      from { opacity: 0; transform: translateY(6px); }
      to { opacity: 1; transform: translateY(0); }
    }

    .emergency-bar {
      background: var(--accent);
      color: var(--accent-text);
      font-size: 0.85rem;
      font-weight: 600;
      padding: 0.5rem 0;
    }
    .emergency-inner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 1rem;
      flex-wrap: wrap;
    }
    .emergency-link {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      text-decoration: underline;
    }

    .site-header {
      position: sticky;
      top: 0;
      z-index: 30;
      backdrop-filter: blur(16px);
      -webkit-backdrop-filter: blur(16px);
      background: ${lang.isDark ? 'rgba(10,10,12,0.82)' : 'rgba(255,255,255,0.86)'};
      border-bottom: 1px solid var(--border);
    }
    .nav-inner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 2rem;
      height: 66px;
    }
    .brand-mark {
      font-size: 1.12rem;
      font-weight: 700;
      letter-spacing: -0.02em;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 240px;
      flex-shrink: 0;
    }
    .desktop-nav {
      display: none;
      align-items: center;
      gap: 1.65rem;
      font-size: 0.92rem;
      font-weight: 500;
      color: var(--muted);
    }
    .nav-link {
      white-space: nowrap;
      flex-shrink: 0;
      padding: 4px 0;
      border-bottom: 2px solid transparent;
      transition: color 180ms ease, border-color 180ms ease;
    }
    .nav-link:hover, .nav-link.is-active {
      color: var(--text);
      border-bottom-color: var(--accent);
    }
    .nav-actions { display: inline-flex; align-items: center; gap: 0.75rem; flex-shrink: 0; }
    .nav-cta { display: none; padding: 10px 20px !important; font-size: 0.875rem; flex-shrink: 0; }
    .mobile-menu-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 40px;
      height: 40px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: transparent;
      color: var(--text);
      cursor: pointer;
    }
    .mobile-drawer {
      border-top: 1px solid var(--border);
      padding: 0.75rem 0;
    }
    .mobile-drawer-links {
      display: grid;
      gap: 0.25rem;
    }
    .drawer-link {
      padding: 0.65rem 0.75rem;
      border-radius: 8px;
      font-size: 0.95rem;
      font-weight: 500;
      color: var(--muted);
    }
    .drawer-link.is-active {
      color: var(--text);
      font-weight: 700;
      background: ${lang.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.05)'};
    }
    .page-breadcrumb {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      font-size: 0.8rem;
      color: var(--muted);
      margin-bottom: 1rem;
    }
    .page-breadcrumb a:hover { color: var(--text); text-decoration: underline; }

    .btn-primary {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 0.5rem;
      ${lang.cssRecipes.button}
      transition: transform ${lang.motion}, opacity ${lang.motion};
      white-space: nowrap;
      border: none;
      cursor: pointer;
      font-family: inherit;
      font-size: 0.95rem;
    }
    .btn-primary:hover { transform: translateY(-1px); opacity: 0.92; }

    .btn-secondary {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 13px 24px;
      border-radius: var(--radius);
      border: 1px solid ${lang.isDark ? 'rgba(255,255,255,0.22)' : 'rgba(15,23,42,0.18)'};
      font-weight: 600;
      white-space: nowrap;
      transition: transform ${lang.motion};
    }
    .btn-secondary:hover { transform: translateY(-1px); }

    .text-link {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      font-size: 0.9rem;
      font-weight: 600;
      color: var(--accent);
      white-space: nowrap;
    }
    .text-link:hover { text-decoration: underline; }

    .hero-section { ${lang.cssRecipes.hero} position: relative; overflow: hidden; }
    .page-hero {
      padding: 4rem 0 2rem;
      border-bottom: 1px solid var(--border);
    }
    .page-title {
      font-size: clamp(2rem, 4.2vw, 3.3rem);
      line-height: 1.08;
      letter-spacing: -0.025em;
      font-weight: 700;
      text-wrap: balance;
      margin-bottom: 0.9rem;
    }

    .hero-split {
      display: grid;
      grid-template-columns: 1fr;
      gap: 2.5rem;
      align-items: stretch;
    }
    .hero-copy {
      display: flex;
      flex-direction: column;
      justify-content: center;
    }
    .eyebrow {
      font-size: 0.85rem;
      font-weight: 600;
      color: var(--muted);
      margin: 0 0 0.85rem;
      letter-spacing: 0.04em;
    }
    .hero-title {
      ${lang.cssRecipes.heading}
      text-wrap: balance;
      margin-bottom: 1.25rem;
    }
    .hero-sub {
      color: var(--muted);
      font-size: 1.1rem;
      line-height: 1.6;
      max-width: 54ch;
      margin: 0 0 1.85rem;
    }
    .hero-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 0.85rem;
      align-items: center;
    }
    .hero-media-frame {
      border-radius: var(--radius);
      overflow: hidden;
      min-height: 290px;
      aspect-ratio: 4 / 3;
      background: linear-gradient(135deg, var(--mesh-1), var(--mesh-2));
    }
    .hero-img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .hero-gradient-fallback {
      width: 100%;
      height: 100%;
      min-height: 280px;
      background: radial-gradient(circle at 25% 25%, var(--accent), transparent 65%), linear-gradient(135deg, var(--mesh-1), var(--mesh-2));
    }

    .hero-fullbleed {
      min-height: 74vh;
      display: flex;
      align-items: center;
    }
    .hero-backdrop {
      position: absolute;
      inset: 0;
      z-index: 0;
    }
    .hero-scrim {
      position: absolute;
      inset: 0;
      background: linear-gradient(180deg, rgba(10,10,12,0.55) 0%, rgba(10,10,12,0.82) 100%);
    }
    .hero-fullbleed-content { position: relative; z-index: 2; }
    .hero-glass-panel {
      max-width: 720px;
      padding: 2.25rem;
      border-radius: var(--radius);
      background: rgba(15, 18, 28, 0.58);
      backdrop-filter: blur(20px);
      -webkit-backdrop-filter: blur(20px);
      border: 1px solid rgba(255, 255, 255, 0.14);
    }

    .hero-mono-row {
      display: grid;
      grid-template-columns: 1fr;
      gap: 1.5rem;
      margin-bottom: 2rem;
    }
    .hero-wide-media {
      border-radius: var(--radius);
      overflow: hidden;
      aspect-ratio: 16 / 9;
      border: 2px solid var(--text);
    }

    .trust-section {
      padding: 2rem 0;
      border-top: 1px solid var(--border);
      border-bottom: 1px solid var(--border);
    }
    .trust-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 1rem;
    }
    .trust-item { text-align: left; }
    .trust-value {
      font-family: ${lang.fontPair.heading};
      font-size: clamp(1.35rem, 3vw, 2rem);
      font-weight: 700;
      font-variant-numeric: tabular-nums;
    }
    .trust-label {
      font-size: 0.78rem;
      letter-spacing: 0.04em;
      color: var(--muted);
      margin-top: 0.25rem;
    }

    .content-section { ${lang.cssRecipes.section} }
    .section-head { margin-bottom: 2rem; }
    .section-head-row {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-end;
      justify-content: space-between;
      gap: 1rem;
      margin-bottom: 2rem;
    }
    .section-kicker {
      font-size: 0.82rem;
      font-weight: 600;
      letter-spacing: 0.05em;
      color: var(--muted);
      margin: 0 0 0.45rem;
    }
    .section-title {
      font-size: clamp(1.65rem, 3.2vw, 2.4rem);
      line-height: 1.15;
      font-weight: 700;
      text-wrap: balance;
    }
    .section-title-sm {
      font-size: clamp(1.25rem, 2.4vw, 1.7rem);
      line-height: 1.2;
      font-weight: 700;
      margin-bottom: 0.45rem;
    }

    .card-surface {
      ${lang.cssRecipes.card}
      padding: 1.75rem;
      transition: transform ${lang.motion};
    }

    .services-grid, .contact-grid, .process-grid {
      display: grid;
      grid-template-columns: 1fr;
      gap: 1.25rem;
    }
    .services-bento {
      display: grid;
      grid-template-columns: 1fr;
      gap: 1.25rem;
    }
    .service-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem;
      margin-bottom: 1rem;
    }
    .service-index {
      font-size: 0.82rem;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      color: var(--muted);
    }
    .price-hint {
      font-size: 0.82rem;
      font-weight: 600;
      color: var(--accent);
      font-variant-numeric: tabular-nums;
    }
    .service-icon {
      width: 44px;
      height: 44px;
      border-radius: 12px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      background: ${lang.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.05)'};
      color: var(--accent);
    }
    .card-title { font-size: 1.12rem; font-weight: 700; margin-bottom: 0.45rem; }
    .card-body { color: var(--muted); margin: 0; font-size: 0.96rem; line-height: 1.6; }
    .card-detail { margin: 0.75rem 0 0; font-size: 0.9rem; line-height: 1.6; color: var(--text); opacity: 0.86; }

    .about-grid, .about-two-col {
      display: grid;
      grid-template-columns: 1fr;
      gap: 1.5rem;
      align-items: start;
    }
    .about-prose { font-size: 1.05rem; line-height: 1.75; margin: 0; }
    .highlights-list {
      margin: 1rem 0 0;
      padding-left: 1.2rem;
      display: grid;
      gap: 0.5rem;
      color: var(--muted);
      font-size: 0.94rem;
      line-height: 1.55;
    }

    .gallery-grid {
      display: grid;
      grid-template-columns: 1fr;
      gap: 1rem;
    }
    .gallery-item {
      margin: 0;
      border-radius: var(--radius);
      overflow: hidden;
      aspect-ratio: 4 / 3;
      background: ${lang.isDark ? '#18181B' : '#E2E8F0'};
      cursor: zoom-in;
    }
    .gallery-item img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      transition: transform 300ms ease;
    }
    .gallery-item:hover img { transform: scale(1.03); }

    .quote-card { max-width: 820px; margin: 0 auto; text-align: left; }
    .quote-text {
      font-family: ${lang.fontPair.heading};
      font-size: clamp(1.3rem, 2.6vw, 1.85rem);
      line-height: 1.4;
      margin: 0 0 1.25rem;
    }
    .quote-text-sm {
      font-family: ${lang.fontPair.heading};
      font-size: 1.15rem;
      line-height: 1.5;
      margin: 0 0 1rem;
    }
    .quote-author { font-size: 0.95rem; color: var(--muted); }
    .quote-author strong { color: var(--text); }

    .testimonials-grid {
      display: grid;
      grid-template-columns: 1fr;
      gap: 1.25rem;
    }

    .faq-list { display: grid; gap: 0.9rem; }
    .faq-item { padding: 1.25rem 1.5rem; }
    .faq-question {
      font-weight: 700;
      font-size: 1rem;
      cursor: pointer;
      list-style: none;
    }
    .faq-answer {
      margin: 0.75rem 0 0;
      color: var(--muted);
      font-size: 0.95rem;
      line-height: 1.6;
    }

    .hours-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 1rem;
      margin-bottom: 1.25rem;
    }
    .open-indicator {
      font-size: 0.85rem;
      font-weight: 600;
      color: var(--accent);
    }
    .hours-list { display: grid; gap: 0.6rem; }
    .hours-row {
      display: flex;
      justify-content: space-between;
      font-size: 0.95rem;
      padding-bottom: 0.5rem;
      border-bottom: 1px solid var(--border);
    }
    .hours-row:last-child { border-bottom: none; padding-bottom: 0; }
    .hours-time { color: var(--muted); font-variant-numeric: tabular-nums; }

    .contact-form { display: grid; gap: 0.9rem; }
    .form-grid { display: grid; grid-template-columns: 1fr; gap: 0.9rem; }
    .form-field { display: grid; gap: 0.4rem; font-size: 0.85rem; font-weight: 600; }
    .form-field input, .form-field select, .form-field textarea {
      width: 100%;
      padding: 0.7rem 0.9rem;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: ${lang.isDark ? 'rgba(255,255,255,0.05)' : '#F8FAFC'};
      color: var(--text);
      font-family: inherit;
      font-size: 0.95rem;
    }
    .inquiry-feedback {
      margin-top: 0.5rem;
      padding: 0.85rem 1rem;
      border-radius: 10px;
      border: 1px solid var(--accent);
      font-size: 0.9rem;
      line-height: 1.5;
    }

    .cta-banner {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      justify-content: space-between;
      gap: 1.5rem;
    }

    .hero-bullets {
      list-style: none;
      padding: 0;
      margin: 1.35rem 0 0;
      display: grid;
      gap: 0.5rem;
    }
    .hero-bullets li {
      display: flex;
      align-items: center;
      gap: 0.55rem;
      font-size: 0.9rem;
      color: var(--muted);
    }
    .hero-bullet-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 20px;
      height: 20px;
      border-radius: 6px;
      background: ${lang.isDark ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.06)'};
      color: var(--accent);
      flex-shrink: 0;
    }
    .alt-band {
      background: ${lang.isDark ? 'rgba(255,255,255,0.025)' : 'rgba(15,23,42,0.022)'};
      border-top: 1px solid var(--border);
      border-bottom: 1px solid var(--border);
    }
    .story-media-col { display: grid; gap: 1.25rem; }
    .story-photo-frame {
      border-radius: var(--radius);
      overflow: hidden;
      aspect-ratio: 16 / 10;
      background: linear-gradient(135deg, var(--mesh-1), var(--mesh-2));
    }
    .story-photo-frame img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .standards-grid {
      display: grid;
      grid-template-columns: 1fr;
      gap: 1.1rem;
    }
    .standard-item {
      display: flex;
      align-items: flex-start;
      gap: 0.85rem;
    }
    .standard-num {
      font-family: ${lang.fontPair.heading};
      font-weight: 700;
      font-size: 0.85rem;
      color: var(--accent);
      font-variant-numeric: tabular-nums;
      padding-top: 0.15rem;
    }
    .standard-title {
      font-size: 0.98rem;
      font-weight: 700;
      margin: 0 0 0.25rem;
    }
    .packages-grid, .team-grid {
      display: grid;
      grid-template-columns: 1fr;
      gap: 1.25rem;
    }
    .package-card {
      display: flex;
      flex-direction: column;
      gap: 0.9rem;
    }
    .package-card.is-featured {
      border-color: var(--accent);
      box-shadow: 0 18px 42px -18px rgba(0, 0, 0, 0.18);
    }
    .package-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 0.75rem;
    }
    .package-price {
      font-family: ${lang.fontPair.heading};
      font-size: 1.35rem;
      font-weight: 700;
      color: var(--accent);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .package-tag {
      display: inline-block;
      margin-top: 0.2rem;
      font-size: 0.72rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--accent);
    }
    .package-features {
      list-style: none;
      padding: 0;
      margin: 0.25rem 0 0.75rem;
      display: grid;
      gap: 0.55rem;
      font-size: 0.9rem;
      color: var(--muted);
    }
    .package-features li {
      display: flex;
      align-items: center;
      gap: 0.55rem;
    }
    .team-card { display: grid; gap: 0.55rem; align-content: start; }
    .team-avatar {
      width: 48px;
      height: 48px;
      border-radius: 12px;
      background: var(--accent);
      color: var(--accent-text);
      font-family: ${lang.fontPair.heading};
      font-weight: 700;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      margin-bottom: 0.35rem;
    }
    .team-role {
      font-size: 0.84rem;
      font-weight: 600;
      color: var(--accent);
      margin: 0;
    }
    .filter-tabs {
      display: flex;
      flex-wrap: wrap;
      gap: 0.6rem;
      margin-bottom: 1.5rem;
    }
    .filter-tab {
      padding: 0.55rem 1rem;
      border-radius: var(--radius);
      border: 1px solid var(--border);
      background: transparent;
      color: var(--muted);
      font-family: inherit;
      font-size: 0.86rem;
      font-weight: 600;
      cursor: pointer;
    }
    .filter-tab.is-active {
      background: var(--accent);
      color: var(--accent-text);
      border-color: var(--accent);
    }
    .estimator-card { display: grid; gap: 0.75rem; }
    .est-addons { display: grid; gap: 0.65rem; margin: 0.4rem 0; }
    .est-addon-row {
      display: flex;
      align-items: center;
      gap: 0.6rem;
      font-size: 0.9rem;
      cursor: pointer;
    }
    .est-total-box {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 1rem 1.15rem;
      border-radius: 12px;
      border: 1px solid var(--border);
      margin-top: 0.4rem;
    }
    .est-total-val {
      font-family: ${lang.fontPair.heading};
      font-size: 1.55rem;
      color: var(--accent);
      font-variant-numeric: tabular-nums;
    }

    .site-footer {
      padding: 3rem 0 2.25rem;
      border-top: 1px solid var(--border);
      font-size: 0.86rem;
      color: var(--muted);
    }
    .footer-grid {
      display: grid;
      grid-template-columns: 1fr;
      gap: 2rem;
      padding-bottom: 2rem;
      border-bottom: 1px solid var(--border);
    }
    .footer-col-title {
      font-size: 0.8rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--text);
      margin-bottom: 0.85rem;
    }
    .footer-col-links {
      display: grid;
      gap: 0.5rem;
    }
    .footer-col-links a:hover { color: var(--text); text-decoration: underline; }
    .footer-meta {
      margin: 0.75rem 0 0;
      font-size: 0.82rem;
      color: var(--muted);
    }
    .footer-bottom {
      padding-top: 1.5rem;
      display: flex;
      flex-direction: column;
      gap: 0.6rem;
      justify-content: space-between;
    }

    .mobile-sticky-nav {
      position: fixed;
      bottom: 0;
      left: 0;
      right: 0;
      z-index: 40;
      display: flex;
      align-items: center;
      justify-content: space-around;
      gap: 0.25rem;
      height: 54px;
      padding: 0 0.5rem;
      background: ${lang.isDark ? 'rgba(10,10,12,0.94)' : 'rgba(255,255,255,0.96)'};
      backdrop-filter: blur(12px);
      border-top: 1px solid var(--border);
    }
    .mob-tab {
      flex: 1;
      text-align: center;
      font-size: 0.76rem;
      font-weight: 600;
      color: var(--muted);
      padding: 0.45rem 0.25rem;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      border-bottom: 2px solid transparent;
    }
    .mob-tab.is-active {
      color: var(--accent);
      border-bottom-color: var(--accent);
    }

    .floating-preview-banner {
      position: fixed;
      bottom: 62px;
      right: 12px;
      left: 12px;
      z-index: 45;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem;
      padding: 0.65rem 0.9rem;
      border-radius: 14px;
      background: rgba(15, 23, 42, 0.92);
      color: #F8FAFC;
      backdrop-filter: blur(16px);
      -webkit-backdrop-filter: blur(16px);
      border: 1px solid rgba(255, 255, 255, 0.16);
      font-size: 0.8rem;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.25);
    }
    .floating-banner-actions {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      flex-shrink: 0;
    }
    .floating-wa-btn {
      background: #22C55E;
      color: #052E16;
      font-weight: 700;
      padding: 6px 11px;
      border-radius: 8px;
      white-space: nowrap;
      font-size: 0.76rem;
    }
    .floating-dismiss-btn {
      background: transparent;
      border: none;
      color: rgba(248, 250, 252, 0.75);
      font-size: 1.2rem;
      line-height: 1;
      cursor: pointer;
      padding: 2px 6px;
    }

    .lightbox-overlay {
      position: fixed;
      inset: 0;
      z-index: 60;
      background: rgba(0,0,0,0.85);
      display: none;
      align-items: center;
      justify-content: center;
      padding: 1.5rem;
    }
    .lightbox-overlay.is-open { display: flex; }
    .lightbox-overlay img {
      max-width: 92vw;
      max-height: 86vh;
      border-radius: 12px;
      object-fit: contain;
    }

    @media (min-width: 640px) {
      .services-grid, .contact-grid, .process-grid { grid-template-columns: repeat(3, 1fr); }
      .services-bento, .standards-grid, .testimonials-grid, .form-grid { grid-template-columns: repeat(2, 1fr); }
      .gallery-grid, .team-grid { grid-template-columns: repeat(3, 1fr); }
      .footer-grid { grid-template-columns: repeat(2, 1fr); }
      .cta-banner { flex-direction: row; align-items: center; }
      .footer-bottom { flex-direction: row; align-items: center; }
    }

    @media (min-width: 900px) {
      body { padding-bottom: 0; }
      .desktop-nav, .nav-cta { display: inline-flex; }
      .mobile-menu-btn, .mobile-drawer { display: none !important; }
      .hero-split { grid-template-columns: 1.05fr 0.95fr; gap: 3.5rem; }
      .hero-media-frame { aspect-ratio: auto; min-height: 380px; }
      .hero-mono-row { grid-template-columns: 1.2fr 0.8fr; align-items: end; }
      .about-grid { grid-template-columns: 0.8fr 1.2fr; gap: 3rem; }
      .about-two-col { grid-template-columns: 1.15fr 0.85fr; gap: 2rem; }
      .services-bento, .packages-grid { grid-template-columns: repeat(3, 1fr); }
      .service-featured { grid-column: span 2; }
      .footer-grid { grid-template-columns: 1.4fr 1fr 1fr 1fr; }
      .mobile-sticky-nav { display: none; }
      .floating-preview-banner { left: auto; bottom: 20px; right: 20px; max-width: 440px; }
    }

    @media (min-width: 1200px) {
      .container { padding: 0 2rem; }
    }

    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { transition: none !important; animation: none !important; }
    }
  </style>
</head>
<body>
  ${renderEmergencyBanner()}
  ${renderHeader()}
  <main id="app-pages">
    ${renderHomePage()}
    ${renderServicesPage()}
    ${renderAboutPage()}
    ${renderGalleryPage()}
    ${renderContactPage()}
    ${renderExtraCustomPages()}
  </main>
  ${renderFooter()}
  ${renderMobileStickyNav()}
  ${renderFloatingBanner()}

  <div id="gallery-lightbox" class="lightbox-overlay" role="dialog" aria-modal="true" onclick="this.classList.remove('is-open')">
    <img id="lightbox-img" src="" alt="" />
  </div>

  <script>
    (function () {
      var pages = Array.prototype.slice.call(document.querySelectorAll('.page-view'));
      var navLinks = Array.prototype.slice.call(document.querySelectorAll('[data-route]'));

      function switchPage(route, updateHash) {
        var valid = pages.some(function (p) { return p.getAttribute('data-page') === route; });
        var target = valid ? route : 'home';

        pages.forEach(function (p) {
          if (p.getAttribute('data-page') === target) {
            p.classList.add('is-active');
          } else {
            p.classList.remove('is-active');
          }
        });

        navLinks.forEach(function (a) {
          if (a.classList.contains('nav-link') || a.classList.contains('mob-tab') || a.classList.contains('drawer-link')) {
            if (a.getAttribute('data-route') === target) {
              a.classList.add('is-active');
              a.setAttribute('aria-current', 'page');
            } else {
              a.classList.remove('is-active');
              a.removeAttribute('aria-current');
            }
          }
        });

        var drawer = document.getElementById('mob-menu-drawer');
        var mobBtn = document.getElementById('mob-menu-btn');
        if (drawer && mobBtn) {
          drawer.hidden = true;
          mobBtn.setAttribute('aria-expanded', 'false');
        }

        if (updateHash) {
          try {
            history.replaceState(null, '', '#' + target);
          } catch (e) {}
        }
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }

      var mobToggle = document.getElementById('mob-menu-btn');
      var mobDrawer = document.getElementById('mob-menu-drawer');
      if (mobToggle && mobDrawer) {
        mobToggle.addEventListener('click', function () {
          var isHidden = mobDrawer.hidden;
          mobDrawer.hidden = !isHidden;
          mobToggle.setAttribute('aria-expanded', isHidden ? 'true' : 'false');
        });
      }

      document.addEventListener('click', function (e) {
        var link = e.target.closest && e.target.closest('[data-route]');
        if (link) {
          e.preventDefault();
          switchPage(link.getAttribute('data-route'), true);
          return;
        }
        var lbTrigger = e.target.closest && e.target.closest('[data-lightbox-src]');
        if (lbTrigger) {
          var lb = document.getElementById('gallery-lightbox');
          var lbImg = document.getElementById('lightbox-img');
          if (lb && lbImg) {
            lbImg.src = lbTrigger.getAttribute('data-lightbox-src') || '';
            lb.classList.add('is-open');
          }
        }
      });

      window.addEventListener('hashchange', function () {
        var h = (window.location.hash || '#home').replace('#', '');
        switchPage(h || 'home', false);
      });

      var initial = (window.location.hash || '#home').replace('#', '');
      if (initial && initial !== 'home') {
        switchPage(initial, false);
      }

      var allForms = Array.prototype.slice.call(document.querySelectorAll('[data-inquiry-form]'));
      allForms.forEach(function (form) {
        form.addEventListener('submit', function (e) {
          e.preventDefault();
          var feedback = form.querySelector('[data-inquiry-feedback]');
          if (!feedback) return;
          var fd = new FormData(form);
          var name = String(fd.get('name') || '').trim();
          var phoneVal = String(fd.get('phone') || '').trim();
          var svc = String(fd.get('service') || '').trim();
          var notes = String(fd.get('notes') || '').trim();
          if (!name || !phoneVal) {
            feedback.hidden = false;
            feedback.textContent = 'Please enter your name and phone number.';
            return;
          }
          var msg = encodeURIComponent(
            'Hi ${esc(businessName)}, I am ' + name + ' (' + phoneVal + '). Inquiry: ' + svc + (notes ? ' - ' + notes : '')
          );
          var targetWa = '${leadWaNumber || waNumber}';
          feedback.hidden = false;
          feedback.innerHTML = '<span>${esc(lbl.messageSent)}</span>' +
            (targetWa
              ? ' <a href="https://wa.me/' + targetWa + '?text=' + msg + '" target="_blank" rel="noopener noreferrer" style="font-weight:700;text-decoration:underline;margin-left:6px;">WhatsApp</a>'
              : '');
          form.reset();
        });
      });

      document.addEventListener('click', function (e) {
        var tab = e.target.closest && e.target.closest('[data-filter-group]');
        if (!tab) return;
        var grp = tab.getAttribute('data-filter-group');
        var cat = tab.getAttribute('data-filter-cat');
        document.querySelectorAll('[data-filter-group="' + grp + '"]').forEach(function (btn) {
          btn.classList.toggle('is-active', btn === tab);
        });
        document.querySelectorAll('[data-item-group="' + grp + '"]').forEach(function (card) {
          var itemCat = card.getAttribute('data-item-cat');
          card.style.display = (cat === 'all' || itemCat === cat) ? '' : 'none';
        });
      });

      Array.prototype.slice.call(document.querySelectorAll('[data-estimator]')).forEach(function (box) {
        var sel = box.querySelector('.est-tier-select');
        var checks = Array.prototype.slice.call(box.querySelectorAll('.est-addon'));
        var out = box.querySelector('.est-total-val');
        var update = function () {
          if (!sel || !out) return;
          var sum = Number(sel.value || 0);
          checks.forEach(function (c) {
            if (c.checked) sum += Number(c.value || 0);
          });
          out.textContent = '$' + sum;
        };
        if (sel) sel.addEventListener('change', update);
        checks.forEach(function (c) { c.addEventListener('change', update); });
      });

      ${viewBeaconScript}
    })();
  </script>
</body>
</html>`);
}
