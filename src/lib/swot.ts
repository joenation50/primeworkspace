import { checkPhoneWhatsApp } from './phone';
import type { Lead, LeadSwotSummary } from './types';

export function buildDataDrivenSwot(lead: Lead): LeadSwotSummary {
  const strengths: string[] = [];
  const weaknesses: string[] = [];
  const opportunities: string[] = [];
  const threats: string[] = [];

  const waCheck =
    lead.whatsappCheck ||
    checkPhoneWhatsApp({
      phone: lead.phone,
      whatsappTagOrUrl: lead.socials?.whatsapp,
      countryCode: lead.countryCode,
    });

  const socialChannels = [
    lead.socials?.facebook ? 'Facebook' : null,
    lead.socials?.instagram ? 'Instagram' : null,
    lead.socials?.tiktok ? 'TikTok' : null,
  ].filter((x): x is string => Boolean(x));

  const cityLabel = lead.city || 'the local area';
  const categoryLabel = lead.category || lead.niche || 'local business';

  // --- STRENGTHS (strictly from verified fetched fields) ---
  if (lead.website && lead.audit?.reachable && lead.audit.https) {
    strengths.push(
      `Operates an active HTTPS domain (${lead.website.replace(/^https?:\/\//, '')})${
        lead.audit.hasViewportMeta ? ' with mobile viewport configuration' : ''
      }.`
    );
  } else if (lead.website) {
    strengths.push(
      `Has an existing web address (${lead.website.replace(/^https?:\/\//, '')}) customers can reference.`
    );
  }

  if (typeof lead.rating === 'number' && lead.rating >= 4.0) {
    strengths.push(
      `Strong customer reputation rated ${lead.rating.toFixed(1)} stars${
        lead.reviewCount ? ` across ${lead.reviewCount} reviews` : ''
      } in ${cityLabel}.`
    );
  } else if (lead.reviewCount && lead.reviewCount > 10) {
    strengths.push(`Established local footprint with ${lead.reviewCount} directory reviews.`);
  }

  if (waCheck.status === 'confirmed') {
    strengths.push(
      `Direct WhatsApp channel confirmed (${waCheck.e164 || lead.phone}) for instant customer messaging.`
    );
  } else if (waCheck.status === 'likely_mobile') {
    strengths.push(
      `Verified mobile line (${waCheck.e164 || lead.phone}) suitable for both calls and WhatsApp.`
    );
  } else if (lead.phone) {
    strengths.push(
      `Direct phone line listed (${lead.phone}) for voice bookings and local caller inquiries.`
    );
  }

  if (socialChannels.length > 0) {
    strengths.push(
      `Active social visibility across ${socialChannels.join(', ')} helping local discovery.`
    );
  }

  if (lead.address || lead.openingHours) {
    const locParts = [
      lead.address ? `address at ${lead.address}` : '',
      lead.openingHours ? `published hours (${lead.openingHours})` : '',
    ]
      .filter(Boolean)
      .join(' and ');
    strengths.push(`Clear physical presence with ${locParts}.`);
  }

  if (strengths.length === 0) {
    strengths.push(
      `Indexed as a verified operating ${categoryLabel} in ${cityLabel} with live map placement.`
    );
  }

  // --- WEAKNESSES (grounded in actual gaps / audit findings) ---
  if (!lead.hasWebsite || lead.websiteStatus === 'none') {
    weaknesses.push(
      `No standalone website found — missing owned search visibility and structured service pages.`
    );
  } else if (lead.websiteStatus === 'outdated') {
    weaknesses.push(
      lead.audit?.issues?.[0] ||
        `Web presence is flagged as outdated or relying heavily on third-party links rather than a modern conversion site.`
    );
  }

  if (lead.audit && !lead.audit.reachable) {
    weaknesses.push(
      `Listed website (${lead.website}) failed to respond cleanly during the live technical check.`
    );
  } else if (lead.audit) {
    if (!lead.audit.https) {
      weaknesses.push('Website serves over insecure HTTP instead of HTTPS SSL encryption.');
    }
    if (!lead.audit.hasViewportMeta) {
      weaknesses.push('Website lacks mobile viewport scaling, creating friction on smartphones.');
    }
    if (lead.audit.responseTimeMs && lead.audit.responseTimeMs > 2000) {
      weaknesses.push(
        `Slow initial server response measured at ${lead.audit.responseTimeMs}ms.`
      );
    }
    if (
      lead.audit.copyrightYear &&
      lead.audit.copyrightYear < new Date().getFullYear() - 2
    ) {
      weaknesses.push(
        `Footer copyright displays ${lead.audit.copyrightYear}, signaling an unmaintained site.`
      );
    }
  }

  if (!lead.email) {
    weaknesses.push('No public contact email exposed in directory or site metadata.');
  }

  if (waCheck.status === 'unlikely') {
    weaknesses.push(
      `Listed phone (${lead.phone}) detected as a ${waCheck.lineType || 'landline'} — likely not reachable on mobile WhatsApp.`
    );
  } else if (!lead.phone) {
    weaknesses.push('No direct phone number captured yet; outreach relies on social or email.');
  }

  if (socialChannels.length === 0) {
    weaknesses.push('No Facebook, Instagram, or TikTok business profile linked yet.');
  }

  // --- OPPORTUNITIES ---
  if (!lead.hasWebsite || lead.websiteStatus === 'none') {
    opportunities.push(
      `Launch a dedicated multi-page website (Home, Services, About, Contact) tailored to ${categoryLabel} searches in ${cityLabel}.`
    );
  } else {
    opportunities.push(
      `Modernize speed, mobile UX, and clear booking CTAs while preserving their existing domain authority.`
    );
  }

  if (socialChannels.length > 0 && !lead.hasWebsite) {
    opportunities.push(
      `Bridge existing ${socialChannels.join(' / ')} traffic onto an owned booking & inquiry site.`
    );
  } else if (socialChannels.length < 2) {
    opportunities.push(
      `Connect Google Maps profile cleanly to Instagram/Facebook proof and local SEO schema.`
    );
  }

  if (waCheck.status === 'confirmed' || waCheck.status === 'likely_mobile') {
    opportunities.push(
      `High-speed outreach angle: share a live custom preview directly via WhatsApp (${waCheck.e164 || lead.phone}).`
    );
  } else if (lead.phone || lead.email) {
    opportunities.push(
      `Direct pitch window via ${lead.email ? 'personalized audit email' : 'brief phone discovery call'} with a ready preview link.`
    );
  }

  if (!lead.openingHours || typeof lead.rating !== 'number') {
    opportunities.push(
      `Complete Google Business profile metadata (hours, services, photos) to improve map-pack click-through rates.`
    );
  }

  // --- THREATS ---
  threats.push(
    `Nearby ${categoryLabel} competitors in ${cityLabel} with faster mobile sites and online booking capture high-intent "near me" traffic.`
  );

  if (!lead.hasWebsite || socialChannels.length > 0) {
    threats.push(
      `Over-reliance on Google Maps or third-party social algorithms exposes customer flow to ranking drops and ad cost spikes.`
    );
  }

  if (lead.audit && (!lead.audit.https || !lead.audit.reachable)) {
    threats.push(
      `Browser "Not Secure" or timeout warnings erode prospect trust before callers even dial.`
    );
  } else {
    threats.push(
      `Aggregator directories and delivery platforms risk taking commission margin when customers cannot book or inquire directly.`
    );
  }

  const headline = !lead.hasWebsite
    ? `High-opportunity ${categoryLabel} in ${cityLabel} with no standalone website${
        waCheck.status === 'confirmed' || waCheck.status === 'likely_mobile'
          ? ' and mobile WhatsApp access'
          : ''
      }.`
    : lead.websiteStatus === 'outdated'
      ? `Established ${categoryLabel} in ${cityLabel} with clear site modernization and conversion upside.`
      : `Active ${categoryLabel} in ${cityLabel} — focus pitch on speed, local SEO, and lead capture improvements.`;

  return {
    headline,
    strengths: strengths.slice(0, 4),
    weaknesses: weaknesses.slice(0, 4),
    opportunities: opportunities.slice(0, 4),
    threats: threats.slice(0, 3),
    source: 'data',
    generatedAt: Date.now(),
  };
}
