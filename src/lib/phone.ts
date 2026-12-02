import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/max';
import type { SearchLeadResult, SocialLinks, WhatsAppCheckInfo } from './types';

const LINE_TYPE_LABEL: Record<string, string> = {
  MOBILE: 'Mobile',
  FIXED_LINE: 'Landline',
  FIXED_LINE_OR_MOBILE: 'Mobile / Landline',
  TOLL_FREE: 'Toll-Free',
  SHARED_COST: 'Shared Cost',
  PREMIUM_RATE: 'Premium Rate',
  VOIP: 'VoIP',
  UAN: 'Business UAN',
  PAGER: 'Pager',
  PERSONAL_NUMBER: 'Personal Number',
};

export function extractDigitsFromWhatsAppUrl(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  const waMatch = trimmed.match(/(?:wa\.me\/|phone=)(\d{7,15})/i);
  if (waMatch) return waMatch[1];
  const digits = trimmed.replace(/[^\d]/g, '');
  return digits.length >= 7 && digits.length <= 15 ? digits : '';
}

export function checkPhoneWhatsApp(params: {
  phone?: string;
  whatsappTagOrUrl?: string;
  countryCode?: string;
}): WhatsAppCheckInfo {
  const now = Date.now();
  const cc = params.countryCode?.trim().toUpperCase() as CountryCode | undefined;
  const waDigits = extractDigitsFromWhatsAppUrl(params.whatsappTagOrUrl);

  const rawPhone = (params.phone || '').trim();
  const parsed = rawPhone
    ? parsePhoneNumberFromString(rawPhone, cc && cc.length === 2 ? cc : undefined)
    : undefined;
  const parsedWa =
    !parsed && waDigits
      ? parsePhoneNumberFromString(`+${waDigits}`, cc && cc.length === 2 ? cc : undefined)
      : undefined;

  const activeParsed = parsed?.isValid() ? parsed : parsedWa?.isValid() ? parsedWa : parsed;
  const rawLineType = activeParsed?.getType();
  const friendlyType = rawLineType ? LINE_TYPE_LABEL[rawLineType] || rawLineType : undefined;

  if (waDigits) {
    const e164 = activeParsed?.number || `+${waDigits}`;
    return {
      status: 'confirmed',
      e164,
      lineType: friendlyType || 'WhatsApp Business',
      reason: 'Confirmed active WhatsApp link found in business listing or site.',
      whatsappUrl: `https://wa.me/${waDigits}`,
      checkedAt: now,
    };
  }

  if (!rawPhone) {
    return {
      status: 'none',
      reason: 'No phone number listed.',
      checkedAt: now,
    };
  }

  const fallbackDigits = rawPhone.replace(/[^\d]/g, '');
  if (fallbackDigits.length < 7) {
    return {
      status: 'none',
      reason: 'Phone number appears incomplete or too short.',
      checkedAt: now,
    };
  }

  if (activeParsed && activeParsed.isValid()) {
    const e164 = activeParsed.number;
    const digits = e164.replace(/[^\d]/g, '');
    const waUrl = `https://wa.me/${digits}`;

    if (rawLineType === 'MOBILE') {
      return {
        status: 'likely_mobile',
        e164,
        lineType: 'Mobile',
        reason: 'Verified mobile line — supports WhatsApp messaging.',
        whatsappUrl: waUrl,
        checkedAt: now,
      };
    }

    if (rawLineType === 'FIXED_LINE_OR_MOBILE') {
      return {
        status: 'possible',
        e164,
        lineType: 'Mobile / Landline',
        reason: 'Shared carrier block (e.g. US/CA) — may support WhatsApp if mobile/Business.',
        whatsappUrl: waUrl,
        checkedAt: now,
      };
    }

    if (
      rawLineType === 'FIXED_LINE' ||
      rawLineType === 'TOLL_FREE' ||
      rawLineType === 'SHARED_COST' ||
      rawLineType === 'PREMIUM_RATE' ||
      rawLineType === 'PAGER'
    ) {
      return {
        status: 'unlikely',
        e164,
        lineType: friendlyType || 'Landline',
        reason: `${friendlyType || 'Landline'} number — typically voice-only (not WhatsApp unless registered via Business).`,
        whatsappUrl: waUrl,
        checkedAt: now,
      };
    }

    return {
      status: 'possible',
      e164,
      lineType: friendlyType || 'Phone',
      reason: 'Valid number (line type unlisted) — verify on WhatsApp.',
      whatsappUrl: waUrl,
      checkedAt: now,
    };
  }

  return {
    status: 'possible',
    lineType: 'Unverified format',
    reason: 'Phone format could not be carrier-matched — try opening in WhatsApp.',
    whatsappUrl: `https://wa.me/${fallbackDigits}`,
    checkedAt: now,
  };
}

export function hasAnyLeadContact(lead: {
  phone?: string;
  email?: string;
  website?: string;
  socials?: SocialLinks;
  whatsappCheck?: WhatsAppCheckInfo;
}): boolean {
  return Boolean(
    (lead.phone && lead.phone.trim()) ||
      (lead.email && lead.email.trim()) ||
      (lead.website && lead.website.trim()) ||
      lead.socials?.whatsapp ||
      lead.socials?.facebook ||
      lead.socials?.instagram ||
      lead.socials?.tiktok ||
      lead.socials?.linkedin ||
      lead.socials?.youtube ||
      (lead.whatsappCheck && lead.whatsappCheck.status !== 'none')
  );
}

export function isWhatsAppReady(check?: WhatsAppCheckInfo): boolean {
  return check?.status === 'confirmed' || check?.status === 'likely_mobile';
}

export function formatWhatsAppBadgeLabel(check?: WhatsAppCheckInfo, fallbackPhone?: string): string {
  if (!check) {
    return fallbackPhone ? 'Check WhatsApp' : 'No WhatsApp';
  }
  switch (check.status) {
    case 'confirmed':
      return 'WhatsApp Confirmed';
    case 'likely_mobile':
      return 'WhatsApp (Mobile)';
    case 'possible':
      return 'WhatsApp Possible';
    case 'unlikely':
      return `${check.lineType || 'Landline'} (Not WhatsApp)`;
    case 'none':
    default:
      return 'No Phone';
  }
}

export function sortLeadsByReachability(leads: SearchLeadResult[]): SearchLeadResult[] {
  return [...leads].sort((a, b) => {
    const scoreDiff = (b.dataScore ?? 0) - (a.dataScore ?? 0);
    if (scoreDiff !== 0) return scoreDiff;
    return (a.distanceKm ?? 999) - (b.distanceKm ?? 999);
  });
}
