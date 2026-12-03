import type { OutreachType } from './types';

export type DmTone = 'casual' | 'direct' | 'consultative' | 'friendly_local';
export type DmLength = 'short' | 'medium' | 'detailed';
export type DmGoal = 'ask_permission' | 'book_call' | 'send_audit';

export interface DmTemplatePreset {
  id: string;
  label: string;
  adminOnly: boolean;
  channelHint?: OutreachType;
  text: string;
}

export interface CustomSavedTemplate {
  id: string;
  label: string;
  text: string;
  createdAt: number;
}

export const DM_TONE_OPTIONS: Array<{ id: DmTone; label: string }> = [
  { id: 'casual', label: 'Casual' },
  { id: 'direct', label: 'Direct' },
  { id: 'consultative', label: 'Consultative' },
  { id: 'friendly_local', label: 'Friendly Local' },
];

export const DM_LENGTH_OPTIONS: Array<{ id: DmLength; label: string }> = [
  { id: 'short', label: 'Short (2-3 lines)' },
  { id: 'medium', label: 'Medium' },
  { id: 'detailed', label: 'Detailed' },
];

export const DM_GOAL_OPTIONS: Array<{ id: DmGoal; label: string }> = [
  { id: 'ask_permission', label: 'Ask Permission' },
  { id: 'send_audit', label: 'Offer Free Audit' },
  { id: 'book_call', label: 'Book Quick Call' },
];

export const ROLE_DM_PRESETS: DmTemplatePreset[] = [
  {
    id: 'admin-preview',
    label: 'Preview Built Hook',
    adminOnly: true,
    channelHint: 'whatsapp',
    text: `Hey [Business] team — spotted your work on Instagram and noticed your mobile booking flow takes a few extra taps. I actually put together a fast mobile preview showing your photos + WhatsApp inquiry button. Want me to drop the link here?`,
  },
  {
    id: 'admin-offer',
    label: 'Direct Offer + 7-Day Build',
    adminOnly: true,
    channelHint: 'whatsapp',
    text: `Hi [Business] team — [MyName] from [Agency] here. Built a cleaner mobile concept for [Business] in [City] aimed at capturing more direct bookings from Google Maps. Happy to launch it in under 7 days — okay if I share the live preview link?`,
  },
  {
    id: 'admin-speed',
    label: 'Speed & Mobile Rebuild',
    adminOnly: true,
    channelHint: 'email',
    text: `Hi [Business] team,\n\nI checked your site on mobile from [City] and noticed [Hook]. I sketched out a faster mobile layout with 1-tap booking & cleaner service highlights.\n\nWant me to send over the preview link so you can tap through it?\n\n— [MyName], [Agency]`,
  },
  {
    id: 'marketer-audit',
    label: '2-Min Audit Discovery',
    adminOnly: false,
    channelHint: 'whatsapp',
    text: `Hey [Business] team — noticed customers searching for [Category] in [City] run into [Hook]. Mind if I share the 3 quick fixes I spotted on your local profile? Zero obligation.`,
  },
  {
    id: 'marketer-ig',
    label: 'Instagram-Only Upgrade',
    adminOnly: false,
    channelHint: 'whatsapp',
    text: `Hi [Business] team, love what you're posting! Right now Google searchers in [City] only see a social profile instead of a fast booking page with your prices, hours, and WhatsApp button. Open to seeing 2 quick ways to capture those searches?`,
  },
  {
    id: 'marketer-maps',
    label: 'Google Maps Review Gap',
    adminOnly: false,
    channelHint: 'email',
    text: `Hi [Business] team,\n\nFound your [Category] listing on Google Maps in [City] — your reputation is strong, though [Hook] makes it harder for first-time visitors to book right away.\n\nWould you be open to a quick 2-minute breakdown from our team?\n\nBest,\n[MyName] · [Agency]`,
  },
  {
    id: 'shared-bump',
    label: 'Friendly Follow-Up Bump',
    adminOnly: false,
    channelHint: 'whatsapp',
    text: `Hey [Business] team — just bumping my earlier message in case it got buried during a busy week in [City]. Worth sending that quick overview over?`,
  },
];

const CUSTOM_TEMPLATES_STORAGE_KEY = 'pl_custom_dm_templates_v1';

export function loadCustomDmTemplates(): CustomSavedTemplate[] {
  try {
    const raw = localStorage.getItem(CUSTOM_TEMPLATES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCustomDmTemplate(label: string, text: string): CustomSavedTemplate[] {
  const existing = loadCustomDmTemplates();
  const next: CustomSavedTemplate = {
    id: `tpl-${Date.now()}`,
    label: label.trim() || 'Custom Script',
    text: text.trim(),
    createdAt: Date.now(),
  };
  const updated = [next, ...existing].slice(0, 15);
  try {
    localStorage.setItem(CUSTOM_TEMPLATES_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // ignore storage quota
  }
  return updated;
}

export function deleteCustomDmTemplate(id: string): CustomSavedTemplate[] {
  const updated = loadCustomDmTemplates().filter((t) => t.id !== id);
  try {
    localStorage.setItem(CUSTOM_TEMPLATES_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // ignore
  }
  return updated;
}

export function buildAiPromptDirectives(params: {
  tone: DmTone;
  length: DmLength;
  goal: DmGoal;
  isAdmin: boolean;
  extra?: string;
}): string {
  const toneDesc: Record<DmTone, string> = {
    casual: 'Relaxed, conversational, peer-to-peer tone without corporate buzzwords.',
    direct: 'Crisp, bottom-line-first, value-focused and straight to the point.',
    consultative: 'Helpful advisor tone spotlighting missed customer conversion opportunities.',
    friendly_local: 'Warm neighborhood-style local business appreciation before the observation.',
  };
  const lenDesc: Record<DmLength, string> = {
    short: 'Keep strictly concise: 2–3 short punchy sentences max for DM.',
    medium: 'Balanced 3–4 short paragraphs with easy mobile skimming.',
    detailed: 'Thorough breakdown citing specific local visibility & conversion upside.',
  };
  const goalDesc: Record<DmGoal, string> = {
    ask_permission: 'End with a low-friction permission question (no hard pitch).',
    send_audit: 'Offer to send a free 2-minute visual/mobile audit breakdown.',
    book_call: 'Invite them to a quick 10-minute chat or call this week.',
  };
  const roleNote = params.isAdmin
    ? 'Sender role: Agency Builder/Owner who can showcase live demo previews and fast launch turnaround.'
    : 'Sender role: Growth Marketer qualifying the business owner for a consultation or audit walkthrough (do NOT claim you built a live demo link unless one is explicitly supplied).';

  return [
    `Tone: ${toneDesc[params.tone]}`,
    `Length: ${lenDesc[params.length]}`,
    `CTA Goal: ${goalDesc[params.goal]}`,
    roleNote,
    params.extra?.trim() ? `Extra context: ${params.extra.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function generateInstantSmartDraft(params: {
  channel: OutreachType;
  tone: DmTone;
  length: DmLength;
  goal: DmGoal;
  isAdmin: boolean;
  clientName: string;
  category?: string;
  city?: string;
  website?: string;
  hook?: string;
  demoUrl?: string;
  myName?: string;
  agencyName?: string;
  signature?: string;
  additionalInfo?: string;
  templateExample?: string;
}): { subject: string; content: string } {
  const business = params.clientName.trim() || 'your business';
  const cat = (params.category || 'local business').trim();
  const city = (params.city || 'your area').trim();
  const hook =
    params.hook?.trim() ||
    (params.website
      ? 'mobile pages & inquiry flow could convert more visitors into direct calls'
      : 'customers searching on Google Maps cannot tap through a dedicated mobile booking site');
  const myName = params.myName?.trim() || 'Joseph';
  const agency = params.agencyName?.trim() || 'PrimeWeb Designs';
  const hasDemo = Boolean(params.isAdmin && params.demoUrl?.trim());
  const demoUrl = hasDemo ? params.demoUrl!.trim() : '';

  // If user selected or typed a template with placeholders, personalize it immediately
  if (params.templateExample?.trim() && /\[(Name|Business|City|Category|Hook|MyName|Agency)\]/i.test(params.templateExample)) {
    let filled = params.templateExample
      .replace(/\[Name\]/gi, business)
      .replace(/\[Business\]/gi, business)
      .replace(/\[City\]/gi, city)
      .replace(/\[Category\]/gi, cat)
      .replace(/\[Hook\]/gi, hook)
      .replace(/\[MyName\]/gi, myName)
      .replace(/\[Agency\]/gi, agency);
    if (demoUrl && !filled.includes(demoUrl)) {
      filled += `\n\nPreview link: ${demoUrl}`;
    }
    if (params.additionalInfo?.trim()) {
      filled += `\n\n${params.additionalInfo.trim()}`;
    }
    return {
      subject:
        params.channel === 'email'
          ? `Quick idea for ${business} (${city})`
          : '',
      content: filled.trim(),
    };
  }

  const openerByTone: Record<DmTone, string> = {
    casual: `Hey ${business} team —`,
    direct: `Hi ${business} team,`,
    consultative: `Hello ${business} team,`,
    friendly_local: `Hi ${business} team! Love seeing strong ${cat} businesses thriving in ${city}.`,
  };

  const ctaByGoal: Record<DmGoal, string> = {
    ask_permission: hasDemo
      ? `Okay if I send over the link?`
      : `Mind if I share a quick 2-minute breakdown here?`,
    send_audit: `Want me to send over the quick 3-point breakdown I noted? Zero obligation.`,
    book_call: `Open to a quick 10-minute chat this week to walk through it?`,
  };

  const offerLine = params.additionalInfo?.trim()
    ? `${params.additionalInfo.trim()}\n\n`
    : '';

  if (params.channel === 'call') {
    const subject = '';
    const script = [
      `Opener: "${openerByTone[params.tone]} this is ${myName} calling from ${agency}."`,
      `Pattern Interrupt: "I know you're busy running ${business} in ${city} — took 30 seconds before dialing: ${hook}."`,
      hasDemo
        ? `Value Drop: "I actually put together a live mobile preview page for ${business} (${demoUrl}) showing direct WhatsApp/call booking."`
        : `Value Drop: "Businesses in ${city} fixing that usually capture 20–30% more direct local calls from Google Maps without paying for ads."`,
      params.additionalInfo?.trim() ? `Note: "${params.additionalInfo.trim()}"` : '',
      `Close: "${ctaByGoal[params.goal]}"`,
    ]
      .filter(Boolean)
      .join('\n\n');
    return { subject, content: script };
  }

  if (params.channel === 'email') {
    const subject =
      params.tone === 'direct'
        ? `${business} · quick mobile conversion win`
        : hasDemo
          ? `Put together a preview idea for ${business}`
          : `Quick local search note for ${business} (${city})`;

    const bodyParagraph = hasDemo
      ? `While looking at top ${cat} spots in ${city}, I noticed ${hook}. I put together a fast mobile preview for ${business} so you can see how effortless 1-tap inquiries look:\n${demoUrl}`
      : `While reviewing ${cat} listings in ${city}, I noticed ${hook}. Fixing those 2–3 mobile friction points makes it much easier for first-time local searchers to call or message right away.`;

    const detailExtra =
      params.length === 'detailed'
        ? `\n\nWhat that typically improves:\n• Instant WhatsApp / click-to-call button above the fold\n• Faster mobile load speed for Google Maps visitors\n• Clearer service highlights & social proof`
        : '';

    const sig = params.signature?.trim() || `${myName}\n${agency}`;
    const content = [
      `${openerByTone[params.tone]}`,
      params.length === 'short'
        ? `Noticed ${hook} on your ${city} listing.${hasDemo ? ` Built a quick preview for you here: ${demoUrl}` : ''}`
        : `${bodyParagraph}${detailExtra}`,
      offerLine ? offerLine.trim() : '',
      ctaByGoal[params.goal],
      sig,
    ]
      .filter(Boolean)
      .join('\n\n');

    return { subject, content };
  }

  // WhatsApp / Instagram DM
  const coreObservation = hasDemo
    ? `noticed ${hook} for ${business} in ${city}. I actually mocked up a clean mobile preview with your info + 1-tap booking (${demoUrl}).`
    : `noticed ${hook} for ${business} in ${city}.`;

  const middleDetail =
    params.length === 'detailed'
      ? `\n\nTightening the mobile layout and click-to-WhatsApp CTA usually brings in noticeably more local inquiries from people already searching in ${city}.`
      : '';

  const content = [
    `${openerByTone[params.tone]} ${myName} from ${agency} here — ${coreObservation}${middleDetail}`,
    offerLine ? offerLine.trim() : '',
    ctaByGoal[params.goal],
  ]
    .filter(Boolean)
    .join('\n\n');

  return { subject: '', content };
}
