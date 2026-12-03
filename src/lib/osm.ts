import {
  isCleanBusinessName,
  isCleanRealPhone,
  isParkedOrPlaceholderHtml,
  isSocialOrAggregatorUrl,
  sanitizeEmail,
  sanitizeRealSocialUrl,
  scanHtmlForContacts,
  searchRealBusinessesViaGoogleMapsAndWebDetailed,
} from './gemini';
import { checkPhoneWhatsApp, hasAnyLeadContact, isWhatsAppReady } from './phone';
import { normalizeSafePublicHttpUrl } from './url-safety';
import type {
  LocationSuggestion,
  MarketGap,
  SearchLeadResult,
  SocialLinks,
  WebsiteStatus,
} from './types';

interface NominatimAddress {
  house_number?: string;
  road?: string;
  pedestrian?: string;
  city?: string;
  town?: string;
  village?: string;
  suburb?: string;
  neighbourhood?: string;
  county?: string;
  state?: string;
  region?: string;
  postcode?: string;
  country?: string;
  country_code?: string;
}

interface NominatimResult {
  place_id: number;
  osm_id?: number;
  osm_type?: string;
  lat: string;
  lon: string;
  display_name: string;
  name?: string;
  type?: string;
  class?: string;
  address?: NominatimAddress;
  extratags?: Record<string, string>;
}

interface OverpassElement {
  id: number;
  type: 'node' | 'way' | 'relation';
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    osm_id?: number;
    osm_type?: string;
    osm_key?: string;
    osm_value?: string;
    name?: string;
    street?: string;
    housenumber?: string;
    postcode?: string;
    city?: string;
    town?: string;
    district?: string;
    state?: string;
    county?: string;
    country?: string;
    countrycode?: string;
  };
}

function normalizeSocialHandleOrUrl(
  raw: string | undefined,
  base: 'facebook.com' | 'instagram.com' | 'tiktok.com' | 'linkedin.com' | 'youtube.com'
): string | undefined {
  const val = (raw || '').trim();
  if (!val) return undefined;
  if (/^https?:\/\//i.test(val)) {
    return sanitizeRealSocialUrl(val, base);
  }
  const cleaned = val.replace(/^@/, '').replace(/^\/+/, '');
  if (!cleaned) return undefined;
  if (base === 'tiktok.com') {
    return sanitizeRealSocialUrl(`https://www.tiktok.com/@${cleaned}`, 'tiktok.com');
  }
  if (base === 'youtube.com') {
    return sanitizeRealSocialUrl(`https://www.youtube.com/@${cleaned}`, 'youtube.com');
  }
  if (base === 'linkedin.com') {
    return sanitizeRealSocialUrl(
      `https://www.linkedin.com/${cleaned.startsWith('company/') || cleaned.startsWith('in/') ? cleaned : `company/${cleaned}`}`,
      'linkedin.com'
    );
  }
  return sanitizeRealSocialUrl(`https://www.${base}/${cleaned}`, base);
}

const searchCache = new Map<
  string,
  {
    leads: SearchLeadResult[];
    similarLocations: LocationSuggestion[];
    resolvedLocation: LocationSuggestion;
    groundingNote?: string;
    sourceBreakdown: {
      osm: number;
      googleMaps: number;
      web: number;
      crawledWebsites: number;
    };
    expiresAt: number;
  }
>();

const geocodeCache = new Map<
  string,
  { results: NominatimResult[]; expiresAt: number }
>();

const GLOBAL_OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

const BUSINESS_OSM_KEYS = new Set([
  'shop',
  'amenity',
  'craft',
  'office',
  'tourism',
  'leisure',
  'healthcare',
  'club',
]);

const NON_BIZ_AMENITIES = new Set([
  'bench',
  'waste_basket',
  'recycling',
  'post_box',
  'telephone',
  'toilets',
  'drinking_water',
  'parking',
  'bicycle_parking',
  'motorcycle_parking',
  'fuel',
  'charging_station',
  'vending_machine',
  'atm',
  'shelter',
  'fountain',
  'clock',
  'hunting_stand',
  'post_office',
  'library',
  'police',
  'fire_station',
  'place_of_worship',
]);

const NICHE_TAG_MAP: Array<{
  keywords: string[];
  tags: Array<[string, string]>;
  searchSynonyms?: string[];
}> = [
  {
    keywords: ['bakery', 'pastry', 'bread', 'cake', 'cupcake', 'donut', 'bakeshop', 'patisserie'],
    tags: [
      ['shop', 'bakery'],
      ['amenity', 'bakery'],
      ['shop', 'pastry'],
      ['shop', 'confectionery'],
    ],
    searchSynonyms: ['bakery', 'pastry', 'cake shop'],
  },
  {
    keywords: ['cafe', 'coffee', 'espresso', 'tea', 'boba', 'roaster'],
    tags: [
      ['amenity', 'cafe'],
      ['shop', 'coffee'],
      ['shop', 'tea'],
    ],
    searchSynonyms: ['cafe', 'coffee'],
  },
  {
    keywords: ['restaurant', 'dining', 'food', 'bistro', 'pizza', 'grill', 'eatery', 'sushi', 'steak', 'kitchen', 'burger'],
    tags: [
      ['amenity', 'restaurant'],
      ['amenity', 'fast_food'],
      ['amenity', 'food_court'],
    ],
    searchSynonyms: ['restaurant', 'bistro', 'grill'],
  },
  {
    keywords: ['bar', 'pub', 'lounge', 'nightclub', 'brewery', 'cocktail'],
    tags: [
      ['amenity', 'bar'],
      ['amenity', 'pub'],
      ['amenity', 'nightclub'],
    ],
    searchSynonyms: ['bar', 'pub', 'lounge'],
  },
  {
    keywords: ['catering', 'event', 'wedding', 'banquet', 'venue'],
    tags: [
      ['craft', 'caterer'],
      ['amenity', 'events_venue'],
      ['amenity', 'conference_centre'],
    ],
    searchSynonyms: ['catering', 'events venue'],
  },
  {
    keywords: ['dentist', 'dental', 'orthodont'],
    tags: [
      ['amenity', 'dentist'],
      ['healthcare', 'dentist'],
    ],
    searchSynonyms: ['dentist', 'dental clinic'],
  },
  {
    keywords: ['clinic', 'doctor', 'medical', 'health', 'hospital', 'physio', 'chiro', 'dermatolog', 'therapy'],
    tags: [
      ['amenity', 'clinic'],
      ['amenity', 'doctors'],
      ['healthcare', 'clinic'],
      ['healthcare', 'physiotherapist'],
      ['healthcare', 'doctor'],
    ],
    searchSynonyms: ['clinic', 'medical centre', 'doctors'],
  },
  {
    keywords: ['pharmacy', 'chemist', 'drugstore'],
    tags: [
      ['amenity', 'pharmacy'],
      ['shop', 'chemist'],
    ],
    searchSynonyms: ['pharmacy', 'chemist'],
  },
  {
    keywords: ['barber', 'barbershop'],
    tags: [
      ['shop', 'hairdresser'],
      ['shop', 'barber'],
    ],
    searchSynonyms: ['barber', 'barbershop', 'hairdresser'],
  },
  {
    keywords: ['salon', 'hair', 'beauty', 'nail', 'lash', 'brow', 'makeup', 'stylist'],
    tags: [
      ['shop', 'hairdresser'],
      ['shop', 'beauty'],
      ['shop', 'cosmetics'],
    ],
    searchSynonyms: ['salon', 'hair', 'beauty'],
  },
  {
    keywords: ['spa', 'massage', 'wellness', 'sauna'],
    tags: [
      ['leisure', 'spa'],
      ['shop', 'massage'],
      ['amenity', 'spa'],
    ],
    searchSynonyms: ['spa', 'massage', 'wellness'],
  },
  {
    keywords: ['tattoo', 'piercing'],
    tags: [['shop', 'tattoo']],
    searchSynonyms: ['tattoo'],
  },
  {
    keywords: ['gym', 'fitness', 'yoga', 'pilates', 'training', 'crossfit', 'martial'],
    tags: [
      ['leisure', 'fitness_centre'],
      ['sport', 'yoga'],
      ['leisure', 'sports_centre'],
    ],
    searchSynonyms: ['gym', 'fitness'],
  },
  {
    keywords: ['plumber', 'plumbing', 'heating'],
    tags: [['craft', 'plumber']],
    searchSynonyms: ['plumber', 'plumbing'],
  },
  {
    keywords: ['electrician', 'electrical'],
    tags: [['craft', 'electrician']],
    searchSynonyms: ['electrician', 'electrical'],
  },
  {
    keywords: ['hvac', 'air conditioning', 'cooling'],
    tags: [['craft', 'hvac']],
    searchSynonyms: ['hvac', 'air conditioning'],
  },
  {
    keywords: ['roofer', 'roofing'],
    tags: [['craft', 'roofer']],
    searchSynonyms: ['roofing', 'roofer'],
  },
  {
    keywords: ['painter', 'painting', 'decorat'],
    tags: [['craft', 'painter']],
    searchSynonyms: ['painter', 'decorator'],
  },
  {
    keywords: ['locksmith'],
    tags: [
      ['craft', 'locksmith'],
      ['shop', 'locksmith'],
    ],
    searchSynonyms: ['locksmith'],
  },
  {
    keywords: ['solar', 'renewable', 'energy', 'inverter'],
    tags: [
      ['craft', 'solar'],
      ['office', 'energy_supplier'],
    ],
    searchSynonyms: ['solar', 'energy'],
  },
  {
    keywords: ['contractor', 'builder', 'carpenter', 'construction', 'renovation', 'remodel', 'handyman'],
    tags: [
      ['craft', 'carpenter'],
      ['craft', 'builder'],
      ['office', 'construction_company'],
      ['craft', 'glaziery'],
    ],
    searchSynonyms: ['builder', 'construction', 'carpenter'],
  },
  {
    keywords: ['landscap', 'garden', 'lawn', 'florist', 'flower'],
    tags: [
      ['craft', 'gardener'],
      ['shop', 'garden_centre'],
      ['shop', 'florist'],
    ],
    searchSynonyms: ['florist', 'garden', 'landscaping'],
  },
  {
    keywords: ['pest control', 'exterminator'],
    tags: [
      ['office', 'pest_control'],
      ['craft', 'pest_control'],
    ],
    searchSynonyms: ['pest control'],
  },
  {
    keywords: ['lawyer', 'attorney', 'legal', 'notary', 'solicitor', 'law firm'],
    tags: [
      ['office', 'lawyer'],
      ['office', 'notary'],
    ],
    searchSynonyms: ['solicitor', 'lawyer', 'law'],
  },
  {
    keywords: ['accountant', 'tax', 'cpa', 'finance', 'audit', 'bookkeep'],
    tags: [
      ['office', 'accountant'],
      ['office', 'tax_advisor'],
      ['office', 'financial_advisor'],
    ],
    searchSynonyms: ['accountant', 'tax', 'accounting'],
  },
  {
    keywords: ['insurance'],
    tags: [['office', 'insurance']],
    searchSynonyms: ['insurance'],
  },
  {
    keywords: ['real estate', 'realtor', 'property', 'estate agent', 'letting'],
    tags: [
      ['office', 'estate_agent'],
      ['office', 'property_management'],
    ],
    searchSynonyms: ['estate agent', 'real estate', 'property'],
  },
  {
    keywords: ['architect', 'interior design', 'surveyor', 'engineer'],
    tags: [
      ['office', 'architect'],
      ['office', 'engineer'],
      ['shop', 'interior_decoration'],
    ],
    searchSynonyms: ['architect', 'interior', 'design'],
  },
  {
    keywords: ['marketing', 'agency', 'it', 'software', 'web', 'consulting', 'advertis'],
    tags: [
      ['office', 'it'],
      ['office', 'advertising_agency'],
      ['office', 'company'],
      ['office', 'consulting'],
    ],
    searchSynonyms: ['marketing', 'software', 'agency'],
  },
  {
    keywords: ['hotel', 'guesthouse', 'bnb', 'hostel', 'resort', 'lodge', 'motel', 'apartment'],
    tags: [
      ['tourism', 'hotel'],
      ['tourism', 'guest_house'],
      ['tourism', 'hostel'],
      ['tourism', 'motel'],
      ['tourism', 'apartment'],
    ],
    searchSynonyms: ['hotel', 'guest house', 'inn'],
  },
  {
    keywords: ['travel', 'tour', 'tourism'],
    tags: [
      ['shop', 'travel_agency'],
      ['office', 'travel_agent'],
    ],
    searchSynonyms: ['travel agency', 'tours'],
  },
  {
    keywords: ['photographer', 'photo', 'studio', 'video'],
    tags: [
      ['craft', 'photographer'],
      ['office', 'graphic_design'],
      ['shop', 'photo'],
    ],
    searchSynonyms: ['photography', 'photo studio'],
  },
  {
    keywords: ['print', 'copyshop', 'signage', 'branding'],
    tags: [
      ['shop', 'copyshop'],
      ['craft', 'signmaker'],
    ],
    searchSynonyms: ['print', 'printing', 'sign'],
  },
  {
    keywords: ['mechanic', 'auto', 'car repair', 'garage', 'tyre', 'tire', 'motors'],
    tags: [
      ['shop', 'car_repair'],
      ['craft', 'car_repair'],
      ['shop', 'tyres'],
    ],
    searchSynonyms: ['auto repair', 'garage', 'motors'],
  },
  {
    keywords: ['car wash', 'detailing'],
    tags: [['amenity', 'car_wash']],
    searchSynonyms: ['car wash', 'detailing'],
  },
  {
    keywords: ['car dealer', 'dealership', 'used cars'],
    tags: [['shop', 'car']],
    searchSynonyms: ['car dealer', 'motors'],
  },
  {
    keywords: ['vet', 'veterinary', 'pet', 'grooming'],
    tags: [
      ['amenity', 'veterinary'],
      ['shop', 'pet'],
      ['shop', 'pet_grooming'],
    ],
    searchSynonyms: ['vet', 'veterinary', 'pet'],
  },
  {
    keywords: ['optician', 'eyewear', 'glasses', 'optical'],
    tags: [['shop', 'optician']],
    searchSynonyms: ['optician', 'optical'],
  },
  {
    keywords: ['hardware', 'tools', 'building material'],
    tags: [
      ['shop', 'hardware'],
      ['shop', 'doityourself'],
      ['shop', 'trade'],
    ],
    searchSynonyms: ['hardware', 'tools'],
  },
  {
    keywords: ['tailor', 'fashion', 'boutique', 'clothing', 'bridal', 'apparel'],
    tags: [
      ['craft', 'tailor'],
      ['shop', 'clothes'],
      ['shop', 'boutique'],
      ['shop', 'shoes'],
    ],
    searchSynonyms: ['boutique', 'tailor', 'fashion'],
  },
  {
    keywords: ['jewelry', 'jewellery', 'watch'],
    tags: [
      ['shop', 'jewelry'],
      ['craft', 'watchmaker'],
    ],
    searchSynonyms: ['jewellery', 'jewelry'],
  },
  {
    keywords: ['electronics', 'phone', 'computer', 'laptop', 'gadget', 'repair'],
    tags: [
      ['shop', 'electronics'],
      ['shop', 'mobile_phone'],
      ['shop', 'computer'],
      ['craft', 'electronics_repair'],
    ],
    searchSynonyms: ['phone repair', 'electronics', 'computer'],
  },
  {
    keywords: ['supermarket', 'grocery', 'mini mart', 'convenience', 'butcher'],
    tags: [
      ['shop', 'supermarket'],
      ['shop', 'convenience'],
      ['shop', 'greengrocer'],
      ['shop', 'butcher'],
    ],
    searchSynonyms: ['supermarket', 'grocery', 'butcher'],
  },
  {
    keywords: ['furniture', 'home decor', 'mattress'],
    tags: [
      ['shop', 'furniture'],
      ['shop', 'bed'],
    ],
    searchSynonyms: ['furniture', 'decor'],
  },
  {
    keywords: ['book', 'stationery'],
    tags: [
      ['shop', 'books'],
      ['shop', 'stationery'],
    ],
    searchSynonyms: ['bookshop', 'books'],
  },
  {
    keywords: ['logistics', 'courier', 'moving', 'shipping'],
    tags: [
      ['office', 'logistics'],
      ['office', 'moving_company'],
      ['office', 'courier'],
    ],
    searchSynonyms: ['logistics', 'moving'],
  },
  {
    keywords: ['cleaning', 'laundry', 'dry clean'],
    tags: [
      ['shop', 'laundry'],
      ['shop', 'dry_cleaning'],
      ['craft', 'cleaning'],
    ],
    searchSynonyms: ['laundry', 'dry clean', 'cleaning'],
  },
  {
    keywords: ['daycare', 'childcare', 'preschool', 'kindergarten', 'nursery'],
    tags: [
      ['amenity', 'kindergarten'],
      ['amenity', 'childcare'],
    ],
    searchSynonyms: ['nursery', 'daycare', 'preschool'],
  },
  {
    keywords: ['driving school'],
    tags: [['amenity', 'driving_school']],
    searchSynonyms: ['driving school'],
  },
  {
    keywords: ['school', 'tutor', 'academy', 'college', 'music school'],
    tags: [
      ['amenity', 'school'],
      ['amenity', 'college'],
      ['amenity', 'training'],
      ['amenity', 'music_school'],
    ],
    searchSynonyms: ['academy', 'tutor', 'school'],
  },
  {
    keywords: ['coworking', 'shared office'],
    tags: [['amenity', 'coworking_space']],
    searchSynonyms: ['coworking'],
  },
];

function isAllBusinessesNiche(niche: string): boolean {
  const lower = niche.toLowerCase().trim();
  return (
    lower === 'all' ||
    lower === 'all businesses' ||
    lower === 'any' ||
    lower === 'everything' ||
    lower === '*'
  );
}

function mapNicheToOsmTags(niche: string): {
  tags: Array<[string, string]>;
  synonyms: string[];
  isMappedPreset: boolean;
} {
  const lower = niche.toLowerCase().trim();
  const seen = new Set<string>();
  const collected: Array<[string, string]> = [];
  const synonyms: string[] = [];

  for (const entry of NICHE_TAG_MAP) {
    if (entry.keywords.some((kw) => lower.includes(kw))) {
      for (const [k, v] of entry.tags) {
        const key = `${k}=${v}`;
        if (!seen.has(key)) {
          seen.add(key);
          collected.push([k, v]);
        }
      }
      if (entry.searchSynonyms) {
        for (const s of entry.searchSynonyms) {
          if (!synonyms.includes(s)) synonyms.push(s);
        }
      }
    }
  }

  if (collected.length > 0) {
    return { tags: collected, synonyms, isMappedPreset: true };
  }

  const slug = lower.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  if (!slug) {
    return {
      tags: [
        ['amenity', 'restaurant'],
        ['shop', 'bakery'],
      ],
      synonyms: ['restaurant', 'bakery'],
      isMappedPreset: false,
    };
  }
  return {
    tags: [
      ['amenity', slug],
      ['shop', slug],
      ['craft', slug],
      ['office', slug],
    ],
    synonyms: [lower],
    isMappedPreset: false,
  };
}

function buildSearchTermsForNiche(niche: string): string[] {
  if (isAllBusinessesNiche(niche)) {
    return ['restaurant', 'bakery', 'salon', 'clinic', 'hotel', 'auto'];
  }
  const { tags, synonyms } = mapNicheToOsmTags(niche);
  const cleanedRaw = niche
    .toLowerCase()
    .replace(/[&/+,|]+/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !['and', 'the', 'for', 'near'].includes(w));

  const tagValues = tags.map(([, v]) => v.replace(/_/g, ' '));
  const merged: string[] = [];
  const seen = new Set<string>();

  for (const cand of [
    niche.replace(/[&/+,|]+/g, ' ').trim(),
    ...synonyms,
    ...cleanedRaw,
    ...tagValues,
  ]) {
    const key = cand.toLowerCase();
    if (!key || key.length < 2 || seen.has(key)) continue;
    seen.add(key);
    merged.push(cand);
    if (merged.length >= 4) break;
  }
  return merged.length > 0 ? merged : [niche.trim()];
}

function classifyInitialWebsiteStatus(
  website: string,
  hasAnySocial?: boolean
): {
  hasWebsite: boolean;
  websiteStatus: WebsiteStatus;
} {
  if (!website) {
    return hasAnySocial
      ? { hasWebsite: false, websiteStatus: 'outdated' }
      : { hasWebsite: false, websiteStatus: 'none' };
  }
  const lower = website.toLowerCase();
  if (
    lower.includes('facebook.com') ||
    lower.includes('instagram.com') ||
    lower.includes('tiktok.com') ||
    lower.includes('linktr.ee') ||
    lower.includes('yelp.com') ||
    lower.includes('wa.me') ||
    lower.startsWith('http://')
  ) {
    return { hasWebsite: true, websiteStatus: 'outdated' };
  }
  return { hasWebsite: true, websiteStatus: 'unknown' };
}

function buildAddress(tags: Record<string, string>, fallbackCity: string): string {
  const street = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ');
  const suburb = tags['addr:suburb'] || tags['addr:neighbourhood'] || '';
  const locality =
    tags['addr:city'] ||
    tags['addr:town'] ||
    tags['addr:village'] ||
    tags['addr:district'] ||
    fallbackCity;
  const postcode = tags['addr:postcode'] || '';
  return [street, suburb, locality, postcode]
    .filter((part, idx, arr) => Boolean(part) && arr.indexOf(part) === idx)
    .join(', ');
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  if ((!lat1 && !lon1) || (!lat2 && !lon2)) return 0;
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((R * c).toFixed(1));
}

function normalizeBizName(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/^(the|a|an)\s+/i, '')
    .replace(/\b(ltd|limited|llc|inc|corp|co|plc|gmbh|sarl|sas|llp)\b\.?/gi, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizeHost(url: string): string {
  if (!url) return '';
  try {
    const u = new URL(url.startsWith('http') ? url : `https://${url}`);
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

function normalizePhoneTail(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 8 ? digits.slice(-8) : '';
}

function computeDataScore(lead: {
  phone?: string;
  email?: string;
  address?: string;
  website?: string;
  socials?: SocialLinks;
  lat?: number;
  lon?: number;
  openingHours?: string;
  rating?: number;
}): number {
  let score = 15;
  if (lead.phone) score += 25;
  if (lead.address) score += 18;
  if (lead.email) score += 12;
  if (lead.website) score += 10;
  if (lead.socials?.facebook || lead.socials?.instagram || lead.socials?.tiktok) score += 10;
  if (lead.socials?.whatsapp) score += 5;
  if (lead.openingHours || lead.rating) score += 5;
  return Math.min(100, score);
}

function computeBbox(lat: number, lon: number, radiusMeters: number) {
  const degLat = Math.max(radiusMeters / 111000, 0.03);
  const degLon = Math.max(
    radiusMeters / (111000 * Math.max(Math.cos((lat * Math.PI) / 180), 0.2)),
    0.03
  );
  return {
    south: Number((lat - degLat).toFixed(4)),
    west: Number((lon - degLon).toFixed(4)),
    north: Number((lat + degLat).toFixed(4)),
    east: Number((lon + degLon).toFixed(4)),
    degLat,
    degLon,
  };
}

function formatNominatimSuggestion(
  item: NominatimResult,
  kind: 'match' | 'nearby' = 'match'
): LocationSuggestion {
  const addr = item.address ?? {};
  const name =
    item.name ||
    addr.suburb ||
    addr.city ||
    addr.town ||
    addr.village ||
    item.display_name.split(',')[0].trim();
  const region = [addr.city || addr.town, addr.state || addr.region || addr.county]
    .filter((v, idx, arr) => Boolean(v) && v !== name && arr.indexOf(v) === idx)
    .join(', ');
  return {
    placeId: String(item.place_id),
    name,
    region,
    country: addr.country || '',
    countryCode: (addr.country_code || '').toLowerCase(),
    displayName: item.display_name,
    lat: parseFloat(item.lat),
    lon: parseFloat(item.lon),
    kind,
  };
}

async function fetchPhotonPlaces(
  query: string,
  countryCode?: string,
  limit = 6
): Promise<NominatimResult[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2600);
  try {
    const cc = countryCode?.trim().toLowerCase();
    const qFull = cc ? `${query.trim()} ${cc.toUpperCase()}` : query.trim();
    const res = await fetch(
      `https://photon.komoot.io/api/?q=${encodeURIComponent(qFull)}&limit=${limit}`,
      { signal: controller.signal }
    );
    if (!res.ok) return [];
    const data = (await res.json()) as { features?: PhotonFeature[] };
    const out: NominatimResult[] = [];
    for (const f of data.features || []) {
      const p = f.properties || {};
      const coords = f.geometry?.coordinates;
      if (!coords || coords.length < 2) continue;
      const itemCc = (p.countrycode || '').toLowerCase();
      if (cc && itemCc && itemCc !== cc) continue;
      const label = p.name || p.city || p.town || '';
      if (!label) continue;
      out.push({
        place_id: p.osm_id || Math.floor(Math.random() * 1e9),
        osm_id: p.osm_id,
        lat: String(coords[1]),
        lon: String(coords[0]),
        display_name: [label, p.city, p.state || p.county, p.country].filter(Boolean).join(', '),
        name: label,
        address: {
          city: p.city,
          town: p.town,
          state: p.state,
          county: p.county,
          country: p.country,
          country_code: itemCc,
        },
      });
    }
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function fetchOpenMeteoPlaces(
  query: string,
  countryCode?: string,
  limit = 6
): Promise<NominatimResult[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2400);
  try {
    const cc = countryCode?.trim().toLowerCase();
    const res = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
        query.trim()
      )}&count=${limit * 2}&language=en&format=json`,
      { signal: controller.signal }
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      results?: Array<{
        id?: number;
        name?: string;
        latitude?: number;
        longitude?: number;
        country?: string;
        country_code?: string;
        admin1?: string;
        admin2?: string;
      }>;
    };
    const out: NominatimResult[] = [];
    for (const r of data.results || []) {
      if (!r.name || r.latitude === undefined || r.longitude === undefined) continue;
      const rCc = (r.country_code || '').toLowerCase();
      if (cc && rCc && rCc !== cc) continue;
      out.push({
        place_id: r.id || Math.floor(Math.random() * 1e9),
        lat: String(r.latitude),
        lon: String(r.longitude),
        name: r.name,
        display_name: [r.name, r.admin2, r.admin1, r.country].filter(Boolean).join(', '),
        address: {
          city: r.name,
          state: r.admin1,
          county: r.admin2,
          country: r.country,
          country_code: rCc,
        },
      });
      if (out.length >= limit) break;
    }
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function fetchNominatimPlaces(
  query: string,
  countryCode?: string,
  limit = 6
): Promise<NominatimResult[]> {
  const cc = countryCode?.trim().toLowerCase() || '';
  const cacheKey = `${query.trim().toLowerCase()}|${cc}|${limit}`;
  const cached = geocodeCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.results;
  }

  // Run Nominatim, Open-Meteo, and Photon concurrently under a tight 2.8s ceiling (no serial fallback cascade)
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2800);
  try {
    const url =
      `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=${limit}` +
      `&q=${encodeURIComponent(query.trim())}` +
      (cc ? `&countrycodes=${encodeURIComponent(cc)}` : '');

    const [nomRes, fastGeo, photonGeo] = await Promise.all([
      fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'PrimeLeads-PrimeWebDesigns/1.0 (+https://primeleads.app)',
          Accept: 'application/json',
        },
      }).catch(() => null),
      fetchOpenMeteoPlaces(query, cc, limit),
      fetchPhotonPlaces(query, countryCode, limit),
    ]);

    if (nomRes && nomRes.ok) {
      const results = (await nomRes.json()) as NominatimResult[];
      const filtered = !cc
        ? results
        : results.filter(
            (r) => !r.address?.country_code || r.address.country_code.toLowerCase() === cc
          );
      if (filtered.length > 0) {
        geocodeCache.set(cacheKey, {
          results: filtered,
          expiresAt: Date.now() + 15 * 60 * 1000,
        });
        return filtered;
      }
    }

    const combined = fastGeo.length > 0 ? fastGeo : photonGeo;
    if (combined.length > 0) {
      geocodeCache.set(cacheKey, {
        results: combined,
        expiresAt: Date.now() + 15 * 60 * 1000,
      });
      return combined;
    }
  } catch {
    // return empty below
  } finally {
    clearTimeout(timer);
  }

  return [];
}

export async function suggestLocations(
  query: string,
  countryCode?: string
): Promise<LocationSuggestion[]> {
  if (!query || query.trim().length < 2) return [];
  const q = query.trim();
  const [omRaw, nomOrPhotonRaw] = await Promise.all([
    fetchOpenMeteoPlaces(q, countryCode, 6),
    q.length >= 3
      ? fetchNominatimPlaces(q, countryCode, 6)
      : fetchPhotonPlaces(q, countryCode, 6),
  ]);
  const raw = [...omRaw, ...nomOrPhotonRaw];
  const seen = new Set<string>();
  const out: LocationSuggestion[] = [];
  for (const r of raw) {
    const formatted = formatNominatimSuggestion(r, 'match');
    const key = `${formatted.name.toLowerCase()}|${formatted.countryCode}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(formatted);
    if (out.length >= 8) break;
  }
  return out;
}

async function fetchNearbyTownsViaPhoton(params: {
  lat: number;
  lon: number;
  radiusMeters: number;
  countryCode?: string;
  resolvedName: string;
}): Promise<LocationSuggestion[]> {
  const { lat, lon, radiusMeters, countryCode, resolvedName } = params;
  const maxAllowedKm = Math.max(radiusMeters / 1000, 15);
  const bbox = computeBbox(lat, lon, Math.max(radiusMeters, 25000));
  const bboxStr = `${bbox.west},${bbox.south},${bbox.east},${bbox.north}`;
  const nominatimViewbox = `${bbox.west},${bbox.north},${bbox.east},${bbox.south}`;
  const cc = countryCode?.trim().toLowerCase();

  const seen = new Set<string>([resolvedName.toLowerCase()]);
  const suggestions: LocationSuggestion[] = [];

  try {
    const res = await fetch(
      `https://photon.komoot.io/api/?q=town&lat=${lat}&lon=${lon}&bbox=${bboxStr}&osm_tag=place&limit=20`,
      { signal: AbortSignal.timeout(2000) }
    );
    if (res.ok) {
      const batch = (await res.json()) as { features?: PhotonFeature[] };
      for (const f of batch.features || []) {
        const p = f.properties || {};
        const coords = f.geometry?.coordinates;
        if (!coords || coords.length < 2) continue;
        const pName = (p.name || p.town || p.city || '').trim();
        if (!pName || seen.has(pName.toLowerCase())) continue;
        const itemCc = (p.countrycode || '').toLowerCase();
        if (cc && itemCc && itemCc !== cc) continue;
        const dist = haversineKm(lat, lon, coords[1], coords[0]);
        if (dist < 2 || dist > maxAllowedKm) continue;
        seen.add(pName.toLowerCase());
        suggestions.push({
          placeId: `ph-place-${p.osm_id || suggestions.length}`,
          name: pName,
          region: [p.county || p.state, `${dist} km`].filter(Boolean).join(' · '),
          country: p.country || '',
          countryCode: itemCc || cc || '',
          displayName: [pName, p.county || p.state].filter(Boolean).join(', '),
          lat: coords[1],
          lon: coords[0],
          kind: 'nearby',
        });
        if (suggestions.length >= 10) break;
      }
    }
  } catch {
    // fall through to Nominatim fallback cleanly
  }

  if (suggestions.length < 3) {
    try {
      const nomUrl =
        `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=12&bounded=1&viewbox=${nominatimViewbox}&q=${encodeURIComponent(
          '[place=town]'
        )}` + (cc ? `&countrycodes=${encodeURIComponent(cc)}` : '');
      const res = await fetch(nomUrl, {
        signal: AbortSignal.timeout(1900),
        headers: {
          'User-Agent': 'PrimeLeads-PrimeWebDesigns/1.0 (+https://primeleads.app)',
          Accept: 'application/json',
        },
      });
      if (res.ok) {
        const items = (await res.json()) as NominatimResult[];
        for (const item of items) {
          const pName = (item.name || item.display_name.split(',')[0] || '').trim();
          if (!pName || seen.has(pName.toLowerCase())) continue;
          const pLat = parseFloat(item.lat);
          const pLon = parseFloat(item.lon);
          if (Number.isNaN(pLat) || Number.isNaN(pLon)) continue;
          const dist = haversineKm(lat, lon, pLat, pLon);
          if (dist < 1.5 || dist > maxAllowedKm) continue;
          seen.add(pName.toLowerCase());
          suggestions.push({
            placeId: `nom-place-${item.place_id}`,
            name: pName,
            region: [item.address?.state || item.address?.county, `${dist} km`].filter(Boolean).join(' · '),
            country: item.address?.country || '',
            countryCode: (item.address?.country_code || cc || '').toLowerCase(),
            displayName: item.display_name,
            lat: pLat,
            lon: pLon,
            kind: 'nearby',
          });
          if (suggestions.length >= 10) break;
        }
      }
    } catch {
      // ignore fallback timeout cleanly
    }
  }

  return suggestions;
}

async function runOverpassEndpoint(
  endpoint: string,
  query: string,
  timeoutMs: number
): Promise<OverpassElement[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'User-Agent': 'PrimeWebDesigns-LeadFinder/2.0',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: `data=${encodeURIComponent(query)}`,
    });
    if (!res.ok) {
      throw new Error(`Overpass returned ${res.status}`);
    }
    const text = await res.text();
    const json = JSON.parse(text) as { elements?: OverpassElement[] };
    return json.elements ?? [];
  } finally {
    clearTimeout(timer);
  }
}

async function runOverpassQuery(
  query: string,
  countryCode: string
): Promise<OverpassElement[]> {
  const endpoints =
    countryCode === 'ch'
      ? ['https://overpass.osm.ch/api/interpreter', ...GLOBAL_OVERPASS_ENDPOINTS]
      : GLOBAL_OVERPASS_ENDPOINTS;

  try {
    return await Promise.any(
      endpoints.slice(0, 3).map((ep) => runOverpassEndpoint(ep, query, 3400))
    );
  } catch {
    return [];
  }
}

async function fetchPhotonPOIs(params: {
  niche: string;
  city: string;
  countryCode?: string;
  lat: number;
  lon: number;
  radiusMeters: number;
}): Promise<{ elements: OverpassElement[]; ok: boolean }> {
  const { niche, countryCode, lat, lon, radiusMeters } = params;
  const cc = countryCode?.trim().toLowerCase();
  const maxAllowedKm = Math.max(radiusMeters / 1000, 2) * 1.15;
  const allAllMode = isAllBusinessesNiche(niche);
  const { tags: mappedTags } = mapNicheToOsmTags(niche);
  const mappedTagSet = new Set(mappedTags.map(([k, v]) => `${k}=${v}`));
  const terms = buildSearchTermsForNiche(niche);

  const bbox = computeBbox(lat, lon, radiusMeters);
  const bboxStr = `${bbox.west},${bbox.south},${bbox.east},${bbox.north}`;

  interface PhotonQueryJob {
    url: string;
    isExactTagQuery: boolean;
  }

  // Keep Photon gentle (max 3 calls) to prevent IP connection drops while maximizing exact recall
  const jobs: PhotonQueryJob[] = [
    {
      url: `https://photon.komoot.io/api/?q=${encodeURIComponent(terms[0] || niche)}&lat=${lat}&lon=${lon}&bbox=${bboxStr}&limit=50`,
      isExactTagQuery: false,
    },
  ];

  const primaryTag = allAllMode ? ['amenity', 'restaurant'] : mappedTags[0];
  if (primaryTag) {
    jobs.push({
      url: `https://photon.komoot.io/api/?q=a&lat=${lat}&lon=${lon}&bbox=${bboxStr}&osm_tag=${encodeURIComponent(`${primaryTag[0]}:${primaryTag[1]}`)}&limit=50`,
      isExactTagQuery: true,
    });
  }
  if (terms[1]) {
    jobs.push({
      url: `https://photon.komoot.io/api/?q=${encodeURIComponent(terms[1])}&lat=${lat}&lon=${lon}&bbox=${bboxStr}&limit=40`,
      isExactTagQuery: false,
    });
  }

  let anyOk = false;
  const batches = await Promise.all(
    jobs.map(async (job): Promise<OverpassElement[]> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2100);
      try {
        const res = await fetch(job.url, { signal: controller.signal });
        if (!res.ok) return [];
        anyOk = true;
        const data = (await res.json()) as { features?: PhotonFeature[] };
        const items: OverpassElement[] = [];

        for (const f of data.features || []) {
          const p = f.properties || {};
          const coords = f.geometry?.coordinates;
          if (!coords || coords.length < 2) continue;

          const osmKey = (p.osm_key || '').toLowerCase();
          const osmVal = (p.osm_value || '').toLowerCase();
          if (!BUSINESS_OSM_KEYS.has(osmKey)) continue;
          if (osmKey === 'amenity' && NON_BIZ_AMENITIES.has(osmVal)) continue;

          const itemCc = (p.countrycode || '').toLowerCase();
          if (cc && itemCc && itemCc !== cc) continue;

          const name = (p.name || '').trim();
          if (!name || name.length < 2) continue;

          const pLon = coords[0];
          const pLat = coords[1];
          const dist = haversineKm(lat, lon, pLat, pLon);
          if (dist > maxAllowedKm) continue;

          if (!allAllMode && !job.isExactTagQuery) {
            const isMappedTagMatch = mappedTagSet.has(`${osmKey}=${osmVal}`);
            if (!isMappedTagMatch) {
              const hay = `${name} ${osmVal} ${osmKey}`.toLowerCase();
              const matched = terms.some((t) =>
                t
                  .split(/\s+/)
                  .some((w) => w.length >= 3 && hay.includes(w.toLowerCase()))
              );
              if (!matched) continue;
            }
          }

          const tags: Record<string, string> = {
            name,
            [osmKey]: osmVal || 'yes',
          };
          if (p.street) tags['addr:street'] = p.street;
          if (p.housenumber) tags['addr:housenumber'] = p.housenumber;
          if (p.postcode) tags['addr:postcode'] = p.postcode;
          if (p.city || p.town || p.district) {
            tags['addr:city'] = p.city || p.town || p.district || '';
          }

          const elType: 'node' | 'way' | 'relation' =
            p.osm_type === 'W' ? 'way' : p.osm_type === 'R' ? 'relation' : 'node';

          items.push({
            id: p.osm_id || Math.floor(Math.random() * 1e9),
            type: elType,
            lat: pLat,
            lon: pLon,
            tags,
          });
        }
        return items;
      } catch {
        // ignore timeout/ECONNREFUSED cleanly
        return [];
      } finally {
        clearTimeout(timer);
      }
    })
  );

  const deduped = new Map<string, OverpassElement>();
  for (const el of batches.flat()) {
    const key = `${el.type}/${el.id}`;
    if (!deduped.has(key)) {
      deduped.set(key, el);
    }
  }

  return { elements: Array.from(deduped.values()), ok: anyOk };
}

async function fetchNominatimPOIs(params: {
  niche: string;
  city: string;
  countryCode?: string;
  lat: number;
  lon: number;
  radiusMeters: number;
}): Promise<{ elements: OverpassElement[]; ok: boolean }> {
  const { niche, city, countryCode, lat, lon, radiusMeters } = params;
  const bbox = computeBbox(lat, lon, radiusMeters);
  const viewbox = `${bbox.west},${bbox.north},${bbox.east},${bbox.south}`;
  const maxAllowedKm = Math.max(radiusMeters / 1000, 2) * 1.15;

  const allAllMode = isAllBusinessesNiche(niche);
  const { tags: mappedTags, isMappedPreset } = mapNicheToOsmTags(niche);
  const terms = buildSearchTermsForNiche(niche);
  const cc = countryCode?.trim().toLowerCase();
  let anyOk = false;

  // Build prioritized Nominatim queries:
  // 1) Exact OSM tag bracket syntax `[shop=hairdresser]`, `[craft=plumber]`, etc. (high-precision bounded viewbox search!)
  // 2) Synonym keyword searches (`q=plumbing`, `q=plumber`, etc.)
  const queryStrings: string[] = [];
  if (allAllMode) {
    queryStrings.push(
      '[amenity=restaurant]',
      '[shop=bakery]',
      '[shop=hairdresser]',
      '[amenity=clinic]',
      '[shop=car_repair]',
      '[tourism=hotel]'
    );
  } else {
    for (const [k, v] of mappedTags.slice(0, 4)) {
      queryStrings.push(`[${k}=${v}]`);
    }
    for (const term of terms.slice(0, 2)) {
      if (!queryStrings.includes(term)) queryStrings.push(term);
    }
    if (!isMappedPreset && !queryStrings.includes(niche)) {
      queryStrings.unshift(niche);
    }
  }

  const parseNominatimItems = (items: NominatimResult[]): OverpassElement[] => {
    const out: OverpassElement[] = [];
    for (const item of items) {
      if (!item.name && !item.display_name) continue;
      const itemClass = (item.class || '').toLowerCase();
      const itemType = (item.type || '').toLowerCase();
      if (itemClass && !BUSINESS_OSM_KEYS.has(itemClass)) continue;
      if (itemClass === 'amenity' && NON_BIZ_AMENITIES.has(itemType)) continue;

      const addr = item.address ?? {};
      if (cc && addr.country_code && addr.country_code.toLowerCase() !== cc) continue;

      const pLat = parseFloat(item.lat);
      const pLon = parseFloat(item.lon);
      if (Number.isNaN(pLat) || Number.isNaN(pLon)) continue;
      if (haversineKm(lat, lon, pLat, pLon) > maxAllowedKm) continue;

      const extra = item.extratags ?? {};
      const tags: Record<string, string> = {
        ...extra,
        name: item.name || item.display_name.split(',')[0].trim(),
      };
      if (item.class && item.type && !tags[item.class]) {
        tags[item.class] = item.type;
      }
      if (addr.house_number && !tags['addr:housenumber']) tags['addr:housenumber'] = addr.house_number;
      if ((addr.road || addr.pedestrian) && !tags['addr:street']) {
        tags['addr:street'] = addr.road || addr.pedestrian || '';
      }
      if (addr.postcode && !tags['addr:postcode']) tags['addr:postcode'] = addr.postcode;
      if ((addr.city || addr.town || addr.village) && !tags['addr:city']) {
        tags['addr:city'] = addr.city || addr.town || addr.village || '';
      }
      out.push({
        id: item.osm_id || item.place_id,
        type:
          item.osm_type === 'way' || item.osm_type === 'relation'
            ? item.osm_type
            : ('node' as const),
        lat: pLat,
        lon: pLon,
        tags,
      });
    }
    return out;
  };

  const runSingleNominatim = async (
    qStr: string,
    useBounded: boolean,
    customViewbox?: string
  ): Promise<OverpassElement[]> => {
    const url =
      `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&extratags=1&limit=45` +
      (useBounded
        ? `&bounded=1&viewbox=${customViewbox || viewbox}&q=${encodeURIComponent(qStr)}`
        : `&q=${encodeURIComponent(`${qStr} ${city}`)}`) +
      (cc ? `&countrycodes=${encodeURIComponent(cc)}` : '');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2400);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'PrimeLeads-PrimeWebDesigns/1.0 (+https://primeleads.app)',
          Accept: 'application/json',
        },
      });
      if (!res.ok) return [];
      anyOk = true;
      const items = (await res.json()) as NominatimResult[];
      return parseNominatimItems(items);
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  };

  // Run top 3 highest-signal Nominatim queries in a single parallel wave (no multi-wave waits)
  const waveStartedAt = Date.now();
  const collected = new Map<string, OverpassElement>();
  const uniqueQueries = queryStrings.slice(0, 3);
  const wave = await Promise.all(
    uniqueQueries.map((qStr) => runSingleNominatim(qStr, true))
  );
  for (const el of wave.flat()) {
    const key = `${el.type}/${el.id}`;
    if (!collected.has(key)) collected.set(key, el);
  }

  // Only trigger a fast second pass if recall is near zero and time budget remains
  const elapsedMs = Date.now() - waveStartedAt;
  if (elapsedMs < 2100) {
    if (radiusMeters >= 50000 && collected.size < 4 && uniqueQueries[0]) {
      const midLat = lat;
      const midLon = lon;
      const quadrantBoxes = [
        `${bbox.west},${bbox.north},${midLon},${midLat}`,
        `${midLon},${bbox.north},${bbox.east},${midLat}`,
        `${bbox.west},${midLat},${midLon},${bbox.south}`,
        `${midLon},${midLat},${bbox.east},${bbox.south}`,
      ];
      const qWave = await Promise.all(
        quadrantBoxes.map((vb) => runSingleNominatim(uniqueQueries[0], true, vb))
      );
      for (const el of qWave.flat()) {
        const key = `${el.type}/${el.id}`;
        if (!collected.has(key)) collected.set(key, el);
      }
    } else if (collected.size < 3 && terms.length > 0) {
      const fallback = await runSingleNominatim(terms[0], false);
      for (const el of fallback) {
        const key = `${el.type}/${el.id}`;
        if (!collected.has(key)) collected.set(key, el);
      }
    }
  }

  return { elements: Array.from(collected.values()), ok: anyOk };
}

async function enrichElementsViaNominatimLookup(
  elements: OverpassElement[]
): Promise<OverpassElement[]> {
  const needsLookup = elements.filter((el) => {
    const t = el.tags ?? {};
    return (
      el.id > 0 &&
      !t.phone &&
      !t['contact:phone'] &&
      !t['contact:mobile'] &&
      !t.website &&
      !t['contact:website'] &&
      !t.email &&
      !t['contact:email'] &&
      !t['contact:whatsapp'] &&
      !t.whatsapp
    );
  });

  if (needsLookup.length === 0) return elements;

  const extraByOsmKey = new Map<string, { extratags: Record<string, string>; addr?: NominatimAddress }>();
  const batch = needsLookup.slice(0, 35);
  const osmIdParam = batch
    .map((el) => {
      const prefix = el.type === 'way' ? 'W' : el.type === 'relation' ? 'R' : 'N';
      return `${prefix}${el.id}`;
    })
    .join(',');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1800);
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/lookup?osm_ids=${encodeURIComponent(
        osmIdParam
      )}&format=json&extratags=1&addressdetails=1`,
      {
        signal: controller.signal,
        headers: {
          'User-Agent': 'PrimeLeads-PrimeWebDesigns/1.0 (+https://primeleads.app)',
          Accept: 'application/json',
        },
      }
    );
    if (res.ok) {
      const rows = (await res.json()) as NominatimResult[];
      for (const r of rows) {
        if (!r.osm_id || !r.osm_type) continue;
        extraByOsmKey.set(`${r.osm_type}/${r.osm_id}`, {
          extratags: r.extratags ?? {},
          addr: r.address,
        });
      }
    }
  } catch {
    // continue cleanly
  } finally {
    clearTimeout(timer);
  }

  if (extraByOsmKey.size === 0) return elements;

  return elements.map((el) => {
    const found = extraByOsmKey.get(`${el.type}/${el.id}`);
    if (!found) return el;
    const mergedTags: Record<string, string> = {
      ...found.extratags,
      ...(el.tags ?? {}),
    };
    const addr = found.addr;
    if (addr) {
      if (addr.house_number && !mergedTags['addr:housenumber']) {
        mergedTags['addr:housenumber'] = addr.house_number;
      }
      if ((addr.road || addr.pedestrian) && !mergedTags['addr:street']) {
        mergedTags['addr:street'] = addr.road || addr.pedestrian || '';
      }
      if (addr.postcode && !mergedTags['addr:postcode']) {
        mergedTags['addr:postcode'] = addr.postcode;
      }
      if ((addr.city || addr.town || addr.village) && !mergedTags['addr:city']) {
        mergedTags['addr:city'] = addr.city || addr.town || addr.village || '';
      }
    }
    return {
      ...el,
      tags: mergedTags,
    };
  });
}

async function enrichGoogleLeadCoordinates(
  leads: SearchLeadResult[],
  centerLat: number,
  centerLon: number,
  countryCode: string,
  maxAllowedKm: number
): Promise<SearchLeadResult[]> {
  const filteredLeads = leads.filter((l) => isCleanBusinessName(l.name));
  const outOfBounds = new Set<SearchLeadResult>();

  const candidates = filteredLeads
    .filter(
      (l) =>
        ((l.lat === centerLat && l.lon === centerLon) || (l.lat === 0 && l.lon === 0)) &&
        Boolean(l.address || (l.city && l.city.trim()))
    )
    .slice(0, 8);

  if (candidates.length === 0) return filteredLeads;

  await Promise.allSettled(
    candidates.map(async (lead) => {
      const q = [lead.address, lead.city, countryCode.toUpperCase()].filter(Boolean).join(', ');
      if (!q) return;
      try {
        const res = await fetch(
          `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&lat=${centerLat}&lon=${centerLon}&limit=1`,
          { signal: AbortSignal.timeout(1200) }
        );
        if (!res.ok) return;
        const data = (await res.json()) as { features?: PhotonFeature[] };
        const coords = data.features?.[0]?.geometry?.coordinates;
        if (!coords || coords.length < 2) return;
        const pCc = (data.features?.[0]?.properties?.countrycode || '').toLowerCase();
        if (countryCode && pCc && pCc !== countryCode) {
          outOfBounds.add(lead);
          return;
        }
        const dist = haversineKm(centerLat, centerLon, coords[1], coords[0]);
        if (dist > maxAllowedKm * 1.4) {
          outOfBounds.add(lead);
          return;
        }
        lead.lat = coords[1];
        lead.lon = coords[0];
        lead.distanceKm = dist;
      } catch {
        // leave coordinates at city center
      }
    })
  );

  return filteredLeads.filter((l) => !outOfBounds.has(l));
}

function classifyLightHtmlStatus(url: string, statusCode: number, html: string): WebsiteStatus {
  const lowerUrl = url.toLowerCase();
  if (lowerUrl.startsWith('http://')) return 'outdated';
  if (statusCode >= 400) return 'outdated';
  const lowerHtml = html.toLowerCase();
  if (
    lowerUrl.includes('.wixsite.com') ||
    lowerUrl.includes('.squarespace.com') ||
    lowerUrl.includes('.weebly.com') ||
    lowerUrl.includes('.jimdosite.com') ||
    lowerUrl.includes('.godaddysites.com') ||
    lowerUrl.includes('.wordpress.com') ||
    lowerHtml.includes('wixstatic.com') ||
    lowerHtml.includes('squarespace-cdn.com')
  ) {
    return 'outdated';
  }
  const hasViewport = /<meta[^>]+name=["']viewport["']/i.test(html);
  if (!hasViewport && html.length > 500) return 'outdated';
  const currentYear = new Date().getFullYear();
  const years = Array.from(html.matchAll(/(?:©|&copy;|copyright)[^\d]{0,12}(20\d{2})/gi))
    .map((m) => Number(m[1]))
    .filter((y) => y >= 2005 && y <= currentYear);
  if (years.length > 0 && Math.max(...years) <= currentYear - 4) {
    return 'outdated';
  }
  return 'ok';
}

async function enrichLeadsFromWebsites(
  leads: SearchLeadResult[],
  countryCode: string
): Promise<number> {
  const targets = leads
    .filter(
      (l) =>
        Boolean(l.website) &&
        l.hasWebsite &&
        (!l.phone ||
          !l.email ||
          !l.socials?.facebook ||
          !l.socials?.instagram ||
          !l.socials?.tiktok ||
          !l.socials?.linkedin ||
          !l.socials?.youtube ||
          !l.socials?.whatsapp ||
          l.websiteStatus === 'unknown')
    )
    .slice(0, 10);

  if (targets.length === 0) return 0;

  let enrichedCount = 0;

  const fetchHtmlSnippet = async (
    url: string
  ): Promise<{ html: string; finalUrl: string; status: number } | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1600);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        redirect: 'follow',
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; PrimeLeadsBot/1.0)',
          Accept: 'text/html,application/xhtml+xml',
        },
      });
      if (!res.ok) {
        return { html: '', finalUrl: res.url || url, status: res.status };
      }
      const ctype = res.headers.get('content-type') || '';
      if (!ctype.includes('html') && !ctype.includes('text')) return null;
      const fullHtml = await res.text();
      return {
        html: fullHtml.slice(0, 350_000),
        finalUrl: res.url || url,
        status: res.status,
      };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const crawlSingle = async (lead: SearchLeadResult) => {
    const targetUrl = normalizeSafePublicHttpUrl(lead.website);
    if (!targetUrl) return;
    const home = await fetchHtmlSnippet(targetUrl);
    if (!home) return;
    if (home.status >= 400) {
      if (lead.websiteStatus === 'unknown') {
        lead.websiteStatus = 'outdated';
      }
      return;
    }
    if (isParkedOrPlaceholderHtml(home.html, home.finalUrl)) {
      lead.websiteStatus = 'outdated';
      return;
    }

    const scanned = scanHtmlForContacts(home.html, home.finalUrl);
    let foundNewContact = false;
    const nextSocials: SocialLinks = { ...(lead.socials || {}) };

    const applyScan = (scan: ReturnType<typeof scanHtmlForContacts>) => {
      if (!lead.phone && scan.phone && isCleanRealPhone(scan.phone)) {
        lead.phone = scan.phone;
        foundNewContact = true;
      }
      const cleanEmail = sanitizeEmail(scan.email);
      if (!lead.email && cleanEmail) {
        lead.email = cleanEmail;
        foundNewContact = true;
      }
      if (!nextSocials.facebook && scan.fb) {
        nextSocials.facebook = scan.fb;
        foundNewContact = true;
      }
      if (!nextSocials.instagram && scan.ig) {
        nextSocials.instagram = scan.ig;
        foundNewContact = true;
      }
      if (!nextSocials.tiktok && scan.tt) {
        nextSocials.tiktok = scan.tt;
        foundNewContact = true;
      }
      if (!nextSocials.linkedin && scan.li) {
        nextSocials.linkedin = scan.li;
        foundNewContact = true;
      }
      if (!nextSocials.youtube && scan.yt) {
        nextSocials.youtube = scan.yt;
        foundNewContact = true;
      }
      if (!nextSocials.whatsapp && scan.wa) {
        nextSocials.whatsapp = scan.wa;
        foundNewContact = true;
      }
    };

    applyScan(scanned);

    // Crawl up to 2 subpages (/contact, /about, etc.) if key contacts are still missing
    const needsMoreContacts =
      !lead.phone ||
      !lead.email ||
      !nextSocials.facebook ||
      !nextSocials.instagram ||
      !nextSocials.tiktok ||
      !nextSocials.whatsapp;

    if (needsMoreContacts && (!lead.phone || !lead.email) && scanned.contactPaths.length > 0) {
      const subRes = await fetchHtmlSnippet(scanned.contactPaths[0]);
      if (subRes && subRes.status < 400 && subRes.html) {
        applyScan(scanHtmlForContacts(subRes.html, subRes.finalUrl));
      }
    }

    if (lead.websiteStatus === 'unknown') {
      lead.websiteStatus = classifyLightHtmlStatus(home.finalUrl, home.status, home.html);
    }

    lead.socials = nextSocials;
    lead.whatsappCheck = checkPhoneWhatsApp({
      phone: lead.phone,
      whatsappTagOrUrl: lead.socials.whatsapp,
      countryCode: lead.countryCode || countryCode,
    });
    lead.dataScore = computeDataScore(lead);
    if (foundNewContact) {
      enrichedCount += 1;
    }
  };

  // Run all targets concurrently capped by a strict 2.2s global budget so search returns rapidly
  await Promise.race([
    Promise.allSettled(targets.map(crawlSingle)),
    new Promise<void>((resolve) => setTimeout(resolve, 2200)),
  ]);

  return enrichedCount;
}

function escapeOverpassRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\"]/g, '');
}

export async function searchLeadsOverpass(params: {
  city: string;
  countryCode?: string;
  lat?: number;
  lon?: number;
  niche: string;
  radiusMeters: number;
  noWebsite?: boolean;
  hasPhone?: boolean;
  outdatedOnly?: boolean;
  requireContact?: boolean;
  geminiApiKey?: string;
  useGoogleMapsWeb?: boolean;
  forceRefresh?: boolean;
}): Promise<{
  leads: SearchLeadResult[];
  marketGap: MarketGap;
  similarLocations: LocationSuggestion[];
  resolvedLocation: LocationSuggestion;
  cached: boolean;
}> {
  const cityClean = params.city.trim();
  const countryCode = params.countryCode?.trim().toLowerCase() || '';
  const nicheClean = params.niche.trim();
  const radius = Math.min(Math.max(params.radiusMeters || 25000, 500), 150000);
  const isWideRadius = radius > 25000;
  const useGoogleMapsWeb = params.useGoogleMapsWeb !== false;
  const requireContact = params.requireContact !== false;

  const cacheKey = `${cityClean.toLowerCase()}|${countryCode}|${params.lat ?? ''}|${params.lon ?? ''}|${nicheClean.toLowerCase()}|${radius}|${useGoogleMapsWeb ? 'gw' : 'osm'}`;
  const now = Date.now();

  let rawLeads: SearchLeadResult[] | null = null;
  let similarLocations: LocationSuggestion[] = [];
  let resolvedLocation: LocationSuggestion | null = null;
  let groundingNote: string | undefined;
  let sourceBreakdown = {
    osm: 0,
    googleMaps: 0,
    web: 0,
    crawledWebsites: 0,
  };
  let cached = false;

  const hit = searchCache.get(cacheKey);
  if (!params.forceRefresh && hit && hit.expiresAt > now) {
    rawLeads = hit.leads;
    similarLocations = hit.similarLocations;
    resolvedLocation = hit.resolvedLocation;
    groundingNote = hit.groundingNote;
    sourceBreakdown = hit.sourceBreakdown;
    cached = true;
  }

  if (!rawLeads) {
    let centerLat = typeof params.lat === 'number' && !Number.isNaN(params.lat) ? params.lat : 0;
    let centerLon = typeof params.lon === 'number' && !Number.isNaN(params.lon) ? params.lon : 0;
    const hasPresetCoords = (centerLat !== 0 || centerLon !== 0) && cityClean.length > 0;

    if (!hasPresetCoords) {
      const nominatimMatches = await fetchNominatimPlaces(cityClean, countryCode, 6);

      if (nominatimMatches.length > 0) {
        const primary = nominatimMatches[0];
        if (!centerLat && !centerLon) {
          centerLat = parseFloat(primary.lat);
          centerLon = parseFloat(primary.lon);
        }
        resolvedLocation = formatNominatimSuggestion(primary, 'match');
        similarLocations = nominatimMatches
          .slice(1)
          .map((m) => formatNominatimSuggestion(m, 'match'));
      } else if (!centerLat && !centerLon) {
        throw new Error(
          `Could not find "${cityClean}"${countryCode ? ` in selected country (${countryCode.toUpperCase()})` : ''}. Try a nearby city or switch country.`
        );
      }
    }

    if (!resolvedLocation) {
      resolvedLocation = {
        placeId: `${centerLat},${centerLon}`,
        name: cityClean,
        region: '',
        country: countryCode.toUpperCase(),
        countryCode,
        displayName: cityClean,
        lat: centerLat,
        lon: centerLon,
        kind: 'match',
      };
    }

    const effectiveCc = resolvedLocation.countryCode || countryCode;
    const bbox = computeBbox(centerLat, centerLon, radius);
    const bboxExpr = `(${bbox.south},${bbox.west},${bbox.north},${bbox.east})`;
    const safeRegex = escapeOverpassRegex(nicheClean);

    let clauses: string;
    if (isAllBusinessesNiche(nicheClean)) {
      clauses = [
        `node["name"]["shop"]${bboxExpr};`,
        `way["name"]["shop"]${bboxExpr};`,
        `node["name"]["amenity"~"restaurant|cafe|bakery|bar|fast_food|clinic|dentist|doctors|pharmacy|veterinary|car_wash"]${bboxExpr};`,
        `node["name"]["craft"]${bboxExpr};`,
        `node["name"]["office"]${bboxExpr};`,
      ].join('\n  ');
    } else {
      const { tags: tagPairs, isMappedPreset } = mapNicheToOsmTags(nicheClean);
      const tagClauses: string[] = [];
      for (const [k, v] of tagPairs.slice(0, 4)) {
        tagClauses.push(`node["${k}"="${v}"]${bboxExpr};`);
        tagClauses.push(`way["${k}"="${v}"]${bboxExpr};`);
      }
      if (!isMappedPreset && safeRegex.length >= 2 && !isWideRadius) {
        tagClauses.push(`node["name"~"${safeRegex}",i]["shop"]${bboxExpr};`);
        tagClauses.push(`node["name"~"${safeRegex}",i]["amenity"]${bboxExpr};`);
      }
      clauses = tagClauses.join('\n  ');
    }

    const mainQuery = `[out:json][timeout:5];\n(\n  ${clauses}\n);\nout center ${isWideRadius ? 120 : 90};`;

    const googleMapsPromise = useGoogleMapsWeb
      ? Promise.race([
          searchRealBusinessesViaGoogleMapsAndWebDetailed({
            city: resolvedLocation.name,
            countryCode: effectiveCc,
            niche: nicheClean,
            lat: centerLat,
            lon: centerLon,
            radiusMeters: radius,
            apiKey: params.geminiApiKey,
          }).catch(() => ({
            leads: [] as SearchLeadResult[],
            quotaLimited: false,
            groundingNote: undefined as string | undefined,
          })),
          new Promise<{
            leads: SearchLeadResult[];
            quotaLimited: boolean;
            groundingNote: string | undefined;
          }>((resolve) =>
            setTimeout(
              () =>
                resolve({
                  leads: [],
                  quotaLimited: false,
                  groundingNote:
                    'Google Maps grounding timed out — showing live OpenStreetMap & Photon leads.',
                }),
              9500
            )
          ),
        ])
      : Promise.resolve({
          leads: [] as SearchLeadResult[],
          quotaLimited: false,
          groundingNote: undefined as string | undefined,
        });

    // Overlap Photon POI lookup directly inside the parallel search wave so it never adds sequential wait
    const photonEnrichedPromise = fetchPhotonPOIs({
      niche: nicheClean,
      city: resolvedLocation.name,
      countryCode: effectiveCc,
      lat: centerLat,
      lon: centerLon,
      radiusMeters: radius,
    }).then(async (pRes) => ({
      ok: pRes.ok,
      elements:
        pRes.elements.length > 0
          ? await enrichElementsViaNominatimLookup(pRes.elements)
          : pRes.elements,
    }));

    const nominatimPoiPromise = fetchNominatimPOIs({
      niche: nicheClean,
      city: resolvedLocation.name,
      countryCode: effectiveCc,
      lat: centerLat,
      lon: centerLon,
      radiusMeters: radius,
    });

    const nearbyTownsPromise = fetchNearbyTownsViaPhoton({
      lat: centerLat,
      lon: centerLon,
      radiusMeters: radius,
      countryCode: effectiveCc,
      resolvedName: resolvedLocation.name,
    });

    const overpassPromise = runOverpassQuery(mainQuery, effectiveCc).catch(
      () => [] as OverpassElement[]
    );

    const [overpassElements, photonRes, nominatimPoiRes, googleRes, nearbyTowns] =
      await Promise.all([
        overpassPromise,
        photonEnrichedPromise,
        nominatimPoiPromise,
        googleMapsPromise,
        nearbyTownsPromise,
      ]);

    groundingNote = googleRes.groundingNote;
    const enrichedPhotonElements = photonRes.elements;

    const seenPlace = new Set<string>([
      resolvedLocation.name.toLowerCase(),
      ...similarLocations.map((s) => s.name.toLowerCase()),
    ]);
    for (const loc of nearbyTowns) {
      if (seenPlace.has(loc.name.toLowerCase())) continue;
      seenPlace.add(loc.name.toLowerCase());
      similarLocations.push(loc);
      if (similarLocations.length >= 12) break;
    }

    const elements = [
      ...overpassElements,
      ...nominatimPoiRes.elements,
      ...enrichedPhotonElements,
    ];

    const maxAllowedKm = Math.max(radius / 1000, 2) * 1.15;

    // Resolve coordinates, filter mismatched countries/distances & validate clean business names on Google/Web leads
    const googleWebLeads = await enrichGoogleLeadCoordinates(
      googleRes.leads,
      centerLat,
      centerLon,
      effectiveCc,
      maxAllowedKm
    );

    const byNameBucket = new Map<string, SearchLeadResult[]>();
    const byPhoneBucket = new Map<string, SearchLeadResult>();
    const byHostBucket = new Map<string, SearchLeadResult>();
    rawLeads = [];

    const findDuplicate = (
      name: string,
      lat: number,
      lon: number,
      address: string,
      phone?: string,
      website?: string
    ): SearchLeadResult | undefined => {
      const phoneTail = phone ? normalizePhoneTail(phone) : '';
      if (phoneTail && byPhoneBucket.has(phoneTail)) {
        return byPhoneBucket.get(phoneTail);
      }
      const host = website ? normalizeHost(website) : '';
      if (host && byHostBucket.has(host)) {
        return byHostBucket.get(host);
      }
      const norm = normalizeBizName(name);
      if (!norm) return undefined;
      const list = byNameBucket.get(norm);
      if (!list) return undefined;

      for (const item of list) {
        if (
          lat &&
          lon &&
          item.lat &&
          item.lon &&
          haversineKm(lat, lon, item.lat, item.lon) <= 0.45
        ) {
          return item;
        }
        const addrA = address.toLowerCase().trim();
        const addrB = item.address.toLowerCase().trim();
        if (!addrA || !addrB || addrA === addrB || addrA.slice(0, 14) === addrB.slice(0, 14)) {
          return item;
        }
      }
      return undefined;
    };

    const mergeIntoExisting = (existing: SearchLeadResult, incoming: SearchLeadResult) => {
      if (!existing.phone && incoming.phone) existing.phone = incoming.phone;
      if (!existing.email && incoming.email) existing.email = incoming.email;
      if (!existing.address && incoming.address) existing.address = incoming.address;
      if (!existing.postcode && incoming.postcode) existing.postcode = incoming.postcode;
      if (!existing.openingHours && incoming.openingHours) existing.openingHours = incoming.openingHours;
      if (!existing.rating && incoming.rating) existing.rating = incoming.rating;
      if (!existing.reviewCount && incoming.reviewCount) existing.reviewCount = incoming.reviewCount;
      if (!existing.website && incoming.website) {
        existing.website = incoming.website;
        const cls = classifyInitialWebsiteStatus(
          incoming.website,
          Boolean(
            existing.socials?.facebook ||
              existing.socials?.instagram ||
              incoming.socials?.facebook ||
              incoming.socials?.instagram
          )
        );
        existing.hasWebsite = cls.hasWebsite;
        existing.websiteStatus = cls.websiteStatus;
      }
      if (incoming.googleMapsUrl) existing.googleMapsUrl = incoming.googleMapsUrl;
      existing.socials = {
        ...(existing.socials || {}),
        ...(incoming.socials || {}),
        facebook: existing.socials?.facebook || incoming.socials?.facebook,
        instagram: existing.socials?.instagram || incoming.socials?.instagram,
        tiktok: existing.socials?.tiktok || incoming.socials?.tiktok,
        linkedin: existing.socials?.linkedin || incoming.socials?.linkedin,
        youtube: existing.socials?.youtube || incoming.socials?.youtube,
        whatsapp: existing.socials?.whatsapp || incoming.socials?.whatsapp,
        googleMaps: incoming.googleMapsUrl || existing.googleMapsUrl,
      };
      existing.whatsappCheck = checkPhoneWhatsApp({
        phone: existing.phone,
        whatsappTagOrUrl: existing.socials.whatsapp,
        countryCode: effectiveCc,
      });
      if (
        existing.sourceProvider &&
        incoming.sourceProvider &&
        existing.sourceProvider !== incoming.sourceProvider
      ) {
        existing.sourceProvider = 'multi';
      }
      existing.dataScore = computeDataScore(existing);
    };

    const addToBucket = (entry: SearchLeadResult) => {
      const norm = normalizeBizName(entry.name);
      if (!norm) return;
      const list = byNameBucket.get(norm) || [];
      list.push(entry);
      byNameBucket.set(norm, list);

      const phoneTail = entry.phone ? normalizePhoneTail(entry.phone) : '';
      if (phoneTail && !byPhoneBucket.has(phoneTail)) {
        byPhoneBucket.set(phoneTail, entry);
      }
      const host = entry.website ? normalizeHost(entry.website) : '';
      if (host && !byHostBucket.has(host)) {
        byHostBucket.set(host, entry);
      }

      rawLeads!.push(entry);
    };

    for (const el of elements) {
      const tags = el.tags ?? {};
      const name = (tags.name || tags['name:en'] || '').trim();
      if (!name || !isCleanBusinessName(name)) continue;

      const lat = el.lat ?? el.center?.lat ?? centerLat;
      const lon = el.lon ?? el.center?.lon ?? centerLon;
      const distanceKm = haversineKm(centerLat, centerLon, lat, lon);
      if (distanceKm > maxAllowedKm) continue;

      let rawWebsite = (
        tags.website ||
        tags['contact:website'] ||
        tags.url ||
        ''
      ).trim();

      let fb = normalizeSocialHandleOrUrl(
        tags['contact:facebook'] || tags.facebook,
        'facebook.com'
      );
      let ig = normalizeSocialHandleOrUrl(
        tags['contact:instagram'] || tags.instagram,
        'instagram.com'
      );
      let tt = normalizeSocialHandleOrUrl(
        tags['contact:tiktok'] || tags.tiktok,
        'tiktok.com'
      );
      let li = normalizeSocialHandleOrUrl(
        tags['contact:linkedin'] || tags.linkedin,
        'linkedin.com'
      );
      let yt = normalizeSocialHandleOrUrl(
        tags['contact:youtube'] || tags.youtube,
        'youtube.com'
      );
      const waRaw = (tags['contact:whatsapp'] || tags.whatsapp || '').trim();

      if (rawWebsite) {
        const kind = isSocialOrAggregatorUrl(rawWebsite);
        if (kind === 'facebook') {
          fb = fb || normalizeSocialHandleOrUrl(rawWebsite, 'facebook.com');
          rawWebsite = '';
        } else if (kind === 'instagram') {
          ig = ig || normalizeSocialHandleOrUrl(rawWebsite, 'instagram.com');
          rawWebsite = '';
        } else if (kind === 'tiktok') {
          tt = tt || normalizeSocialHandleOrUrl(rawWebsite, 'tiktok.com');
          rawWebsite = '';
        } else if (kind === 'linkedin') {
          li = li || normalizeSocialHandleOrUrl(rawWebsite, 'linkedin.com');
          rawWebsite = '';
        } else if (kind === 'youtube') {
          yt = yt || normalizeSocialHandleOrUrl(rawWebsite, 'youtube.com');
          rawWebsite = '';
        } else if (kind === 'aggregator') {
          rawWebsite = '';
        } else if (!/^https?:\/\//i.test(rawWebsite)) {
          rawWebsite = `https://${rawWebsite}`;
        }
      }

      const rawPhone = (
        tags.phone ||
        tags['contact:phone'] ||
        tags['contact:mobile'] ||
        tags.telephone ||
        tags.mobile ||
        ''
      ).trim();
      const phone = rawPhone && isCleanRealPhone(rawPhone) ? rawPhone : '';
      const email = sanitizeEmail(tags.email || tags['contact:email'] || '');
      const address = buildAddress(tags, resolvedLocation.name);

      const category =
        tags.amenity ||
        tags.shop ||
        tags.craft ||
        tags.office ||
        tags.tourism ||
        tags.leisure ||
        tags.healthcare ||
        nicheClean;
      const openingHours = (tags.opening_hours || '').trim() || undefined;
      const postcode = (tags['addr:postcode'] || '').trim() || undefined;

      const whatsappCheck = checkPhoneWhatsApp({
        phone,
        whatsappTagOrUrl: waRaw,
        countryCode: effectiveCc,
      });

      const waUrl = waRaw.startsWith('http')
        ? waRaw
        : whatsappCheck.status === 'confirmed'
          ? whatsappCheck.whatsappUrl
          : undefined;

      const googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
        `${name} ${address || tags['addr:city'] || resolvedLocation.name}`
      )}`;

      const socials: SocialLinks = {
        googleMaps: googleMapsUrl,
        ...(fb ? { facebook: fb } : {}),
        ...(ig ? { instagram: ig } : {}),
        ...(tt ? { tiktok: tt } : {}),
        ...(li ? { linkedin: li } : {}),
        ...(yt ? { youtube: yt } : {}),
        ...(waUrl ? { whatsapp: waUrl } : {}),
      };

      const hasAnySocial = Boolean(fb || ig || tt || li || yt);
      const { hasWebsite, websiteStatus } = classifyInitialWebsiteStatus(
        rawWebsite,
        hasAnySocial
      );

      const entry: SearchLeadResult = {
        osmId: `${el.type}/${el.id}`,
        name,
        category,
        niche: nicheClean,
        countryCode: effectiveCc,
        phone,
        email,
        website: rawWebsite,
        address,
        city: tags['addr:city'] || tags['addr:town'] || resolvedLocation.name,
        postcode,
        openingHours,
        lat,
        lon,
        distanceKm,
        hasWebsite,
        websiteStatus,
        osmTags: tags,
        socials,
        googleMapsUrl,
        sourceProvider: 'osm',
        whatsappCheck,
        dataScore: computeDataScore({
          phone,
          email,
          address,
          website: rawWebsite,
          socials,
          lat,
          lon,
          openingHours,
        }),
      };

      const existing = findDuplicate(name, lat, lon, address, phone, rawWebsite);
      if (existing) {
        mergeIntoExisting(existing, entry);
      } else {
        addToBucket(entry);
      }
    }

    // Merge Google Maps & Web/Social results cleanly
    for (const gm of googleWebLeads) {
      const gmWaCheck = checkPhoneWhatsApp({
        phone: gm.phone,
        whatsappTagOrUrl: gm.socials?.whatsapp,
        countryCode: effectiveCc,
      });

      const existing = findDuplicate(
        gm.name,
        gm.lat,
        gm.lon,
        gm.address,
        gm.phone,
        gm.website
      );
      if (existing) {
        mergeIntoExisting(existing, { ...gm, whatsappCheck: gmWaCheck });
      } else {
        gm.countryCode = effectiveCc;
        gm.whatsappCheck = gmWaCheck;
        if (gm.distanceKm === undefined) {
          gm.distanceKm = haversineKm(centerLat, centerLon, gm.lat, gm.lon);
        }
        gm.dataScore = computeDataScore(gm);
        addToBucket(gm);
      }
    }

    // Crawl live homepages of top leads with websites to immediately fill missing phones, emails, WhatsApp, and socials!
    const crawledWebsitesCount = await enrichLeadsFromWebsites(rawLeads, effectiveCc);

    sourceBreakdown = {
      osm: rawLeads.filter((l) => l.sourceProvider === 'osm' || l.sourceProvider === 'multi').length,
      googleMaps: rawLeads.filter(
        (l) => l.sourceProvider === 'google_maps' || l.sourceProvider === 'multi'
      ).length,
      web: rawLeads.filter((l) => l.sourceProvider === 'web').length,
      crawledWebsites: crawledWebsitesCount,
    };

    rawLeads.sort((a, b) => {
      const scoreDiff = (b.dataScore ?? 0) - (a.dataScore ?? 0);
      if (scoreDiff !== 0) return scoreDiff;
      return (a.distanceKm ?? 999) - (b.distanceKm ?? 999);
    });

    const allDirectoriesUnavailable =
      overpassElements.length === 0 &&
      !photonRes.ok &&
      !nominatimPoiRes.ok &&
      googleWebLeads.length === 0;
    if (allDirectoriesUnavailable && rawLeads.length === 0) {
      throw new Error(
        'Live directory servers are temporarily unavailable right now. Please try again in a moment.'
      );
    }

    if (rawLeads.length > 0) {
      searchCache.set(cacheKey, {
        leads: rawLeads,
        similarLocations,
        resolvedLocation,
        groundingNote,
        sourceBreakdown,
        expiresAt: now + 10 * 60 * 1000,
      });
    }
  }

  let filtered = [...rawLeads];
  if (requireContact) {
    filtered = filtered.filter((l) => hasAnyLeadContact(l));
  }
  if (params.noWebsite) {
    filtered = filtered.filter((l) => !l.hasWebsite);
  }
  if (params.outdatedOnly) {
    filtered = filtered.filter(
      (l) => !l.hasWebsite || l.websiteStatus === 'outdated'
    );
  }
  if (params.hasPhone) {
    filtered = filtered.filter((l) => Boolean(l.phone));
  }

  const statSource = requireContact ? filtered : rawLeads;
  const total = statSource.length;
  const withoutWebsite = statSource.filter((l) => !l.hasWebsite).length;
  const withPhone = statSource.filter((l) => Boolean(l.phone)).length;
  const withWhatsApp = statSource.filter((l) => isWhatsAppReady(l.whatsappCheck)).length;
  const withEmail = statSource.filter((l) => Boolean(l.email)).length;
  const withSocials = statSource.filter((l) =>
    Boolean(
      l.socials?.facebook ||
        l.socials?.instagram ||
        l.socials?.tiktok ||
        l.socials?.linkedin ||
        l.socials?.youtube
    )
  ).length;
  const outdatedOrSocialOnly = statSource.filter(
    (l) => l.websiteStatus === 'outdated'
  ).length;
  const withoutWebsitePct =
    total > 0 ? Math.round((withoutWebsite / total) * 100) : 0;
  const radiusKm = Math.round(radius / 1000);

  const marketGap: MarketGap = {
    total,
    withoutWebsite,
    withoutWebsitePct,
    withPhone,
    withWhatsApp,
    withEmail,
    withSocials,
    outdatedOrSocialOnly,
    city: resolvedLocation?.name || cityClean,
    countryCode: resolvedLocation?.countryCode || countryCode,
    niche: nicheClean,
    radiusKm,
    sourceBreakdown,
    groundingNote,
    summary:
      total === 0
        ? `No contactable ${nicheClean} listings found within ${radiusKm}km of ${resolvedLocation?.name || cityClean}. Try widening the radius up to 150km or toggling contact filters.`
        : `${withoutWebsitePct}% of ${nicheClean} leads within ${radiusKm}km of ${resolvedLocation?.name || cityClean} have no standalone website (${withoutWebsite} of ${total}), ${withPhone} have phones (${withWhatsApp} WhatsApp-ready), ${withEmail} have emails, and ${withSocials} link socials.`,
  };

  return {
    leads: filtered,
    marketGap,
    similarLocations,
    resolvedLocation: resolvedLocation!,
    cached,
  };
}
