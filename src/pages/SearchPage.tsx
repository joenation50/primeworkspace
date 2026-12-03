import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Loader2,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  Star,
  X,
} from 'lucide-react';
import { COUNTRIES } from '../lib/countries';
import { db, useDexieQuery } from '../lib/db';
import { WEBSITE_STATUS_COLOR, WEBSITE_STATUS_LABEL } from '../lib/format';
import {
  checkPhoneWhatsApp,
  formatWhatsAppBadgeLabel,
  hasAnyLeadContact,
  isWhatsAppReady,
} from '../lib/phone';
import { apiFetch } from '../lib/session';
import type {
  AuditReport,
  LocationSuggestion,
  MarketGap,
  SearchLeadResult,
} from '../lib/types';

interface SearchPageProps {
  onNavigate: (path: string) => void;
}

const NICHE_PRESETS = [
  'All Businesses',
  'Restaurant',
  'Bakery',
  'Cafe',
  'Bar & Lounge',
  'Catering & Events',
  'Dentist',
  'Clinic & Medical',
  'Pharmacy',
  'Hair Salon',
  'Barbershop',
  'Spa & Wellness',
  'Gym & Fitness',
  'Plumber',
  'Electrician',
  'HVAC',
  'Roofer',
  'Contractor & Builder',
  'Solar & Energy',
  'Landscaping & Florist',
  'Auto Repair',
  'Car Wash & Detailing',
  'Real Estate',
  'Lawyer & Legal',
  'Accountant & Tax',
  'Insurance',
  'Architect & Interior',
  'Marketing & IT',
  'Hotel & Guesthouse',
  'Travel Agency',
  'Photography Studio',
  'Print & Signage',
  'Vet & Pet Care',
  'Optician',
  'Fashion & Tailor',
  'Jewelry',
  'Phone & Electronics',
  'Supermarket & Grocery',
  'Furniture & Decor',
  'Cleaning & Laundry',
  'Logistics & Moving',
  'Daycare & School',
];

export function SearchPage({ onNavigate }: SearchPageProps) {
  const [countryCode, setCountryCode] = useState<string>(() => {
    try {
      return localStorage.getItem('pl_country') ?? 'gb';
    } catch {
      return 'gb';
    }
  });
  const [city, setCity] = useState<string>(() => {
    try {
      return localStorage.getItem('pl_city') ?? 'Manchester';
    } catch {
      return 'Manchester';
    }
  });
  const [selectedCoords, setSelectedCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [niche, setNiche] = useState<string>(() => {
    try {
      return localStorage.getItem('pl_niche') ?? 'Restaurant';
    } catch {
      return 'Restaurant';
    }
  });
  const [radius, setRadius] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('pl_radius'));
      return saved >= 500 && saved <= 150000 ? saved : 25000;
    } catch {
      return 25000;
    }
  });
  const [noWebsite, setNoWebsite] = useState(false);
  const [outdatedOnly, setOutdatedOnly] = useState(false);
  const [requireContact, setRequireContact] = useState(true);
  const [hasPhone, setHasPhone] = useState(false);
  const [whatsAppOnly, setWhatsAppOnly] = useState(false);
  const [hasEmail, setHasEmail] = useState(false);
  const [hasSocials, setHasSocials] = useState(false);
  const [resultQuery, setResultQuery] = useState('');
  const [useGoogleMapsWeb, setUseGoogleMapsWeb] = useState(true);
  const [sortBy, setSortBy] = useState<'priority' | 'distance' | 'quality' | 'phone' | 'alpha'>('priority');
  const [showAllNiches, setShowAllNiches] = useState(false);

  // Location autocomplete suggestions
  const [suggestions, setSuggestions] = useState<LocationSuggestion[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const suggestTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verifyNotice, setVerifyNotice] = useState<string | null>(null);
  const [rawResults, setRawResults] = useState<SearchLeadResult[]>(() => {
    try {
      const cached = sessionStorage.getItem('pl_last_search_v1');
      if (cached) {
        const parsed = JSON.parse(cached) as { rawResults?: SearchLeadResult[] };
        return Array.isArray(parsed.rawResults) ? parsed.rawResults : [];
      }
    } catch {
      // ignore
    }
    return [];
  });
  const [lastQueryKey, setLastQueryKey] = useState<string>(() => {
    try {
      const cached = sessionStorage.getItem('pl_last_search_v1');
      if (cached) {
        const parsed = JSON.parse(cached) as { lastQueryKey?: string };
        return parsed.lastQueryKey || '';
      }
    } catch {
      // ignore
    }
    return '';
  });
  const [marketGap, setMarketGap] = useState<MarketGap | null>(() => {
    try {
      const cached = sessionStorage.getItem('pl_last_search_v1');
      if (cached) {
        const parsed = JSON.parse(cached) as { marketGap?: MarketGap | null };
        return parsed.marketGap || null;
      }
    } catch {
      // ignore
    }
    return null;
  });
  const [similarLocations, setSimilarLocations] = useState<LocationSuggestion[]>(() => {
    try {
      const cached = sessionStorage.getItem('pl_last_search_v1');
      if (cached) {
        const parsed = JSON.parse(cached) as { similarLocations?: LocationSuggestion[] };
        return Array.isArray(parsed.similarLocations) ? parsed.similarLocations : [];
      }
    } catch {
      // ignore
    }
    return [];
  });
  const [resolvedLocation, setResolvedLocation] = useState<LocationSuggestion | null>(() => {
    try {
      const cached = sessionStorage.getItem('pl_last_search_v1');
      if (cached) {
        const parsed = JSON.parse(cached) as { resolvedLocation?: LocationSuggestion | null };
        return parsed.resolvedLocation || null;
      }
    } catch {
      // ignore
    }
    return null;
  });
  const [visibleCount, setVisibleCount] = useState<number>(40);
  const [auditingOsmId, setAuditingOsmId] = useState<string | null>(null);
  const [verifyingOsmId, setVerifyingOsmId] = useState<string | null>(null);
  const [copiedContactKey, setCopiedContactKey] = useState<string | null>(null);
  const [batchVerifyProgress, setBatchVerifyProgress] = useState<{ done: number; total: number } | null>(null);
  const batchCancelRef = useRef(false);

  const handleCopyContact = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedContactKey(key);
      setTimeout(() => setCopiedContactKey(null), 1500);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    try {
      if (rawResults.length > 0) {
        sessionStorage.setItem(
          'pl_last_search_v1',
          JSON.stringify({
            rawResults: rawResults.slice(0, 120),
            lastQueryKey,
            marketGap,
            similarLocations,
            resolvedLocation,
          })
        );
      }
    } catch {
      // ignore quota errors
    }
  }, [rawResults, lastQueryKey, marketGap, similarLocations, resolvedLocation]);

  const basePool = useMemo(
    () =>
      requireContact
        ? rawResults.filter((item) => hasAnyLeadContact(item))
        : rawResults,
    [rawResults, requireContact]
  );

  const filterCounts = useMemo(
    () => ({
      total: rawResults.length,
      contactable: rawResults.filter((item) => hasAnyLeadContact(item)).length,
      noWebsite: basePool.filter((item) => !item.hasWebsite).length,
      outdatedOrNone: basePool.filter(
        (item) => !item.hasWebsite || item.websiteStatus === 'outdated'
      ).length,
      phone: basePool.filter((item) => Boolean(item.phone)).length,
      whatsapp: basePool.filter((item) =>
        isWhatsAppReady(
          item.whatsappCheck ||
            checkPhoneWhatsApp({
              phone: item.phone,
              whatsappTagOrUrl: item.socials?.whatsapp,
              countryCode: item.countryCode || countryCode,
            })
        )
      ).length,
      email: basePool.filter((item) => Boolean(item.email)).length,
      socials: basePool.filter((item) =>
        Boolean(
          item.socials?.facebook ||
            item.socials?.instagram ||
            item.socials?.tiktok ||
            item.socials?.linkedin ||
            item.socials?.youtube
        )
      ).length,
    }),
    [rawResults, basePool, countryCode]
  );

  const results = useMemo(
    () =>
      basePool.filter((item) => {
        if (noWebsite && item.hasWebsite) return false;
        if (outdatedOnly && item.hasWebsite && item.websiteStatus !== 'outdated') return false;
        if (hasPhone && !item.phone) return false;
        if (whatsAppOnly) {
          const wa =
            item.whatsappCheck ||
            checkPhoneWhatsApp({
              phone: item.phone,
              whatsappTagOrUrl: item.socials?.whatsapp,
              countryCode: item.countryCode || countryCode,
            });
          if (!isWhatsAppReady(wa)) return false;
        }
        if (hasEmail && !item.email) return false;
        if (
          hasSocials &&
          !item.socials?.facebook &&
          !item.socials?.instagram &&
          !item.socials?.tiktok &&
          !item.socials?.linkedin &&
          !item.socials?.youtube
        ) {
          return false;
        }
        if (resultQuery.trim()) {
          const q = resultQuery.trim().toLowerCase();
          const hay = `${item.name} ${item.category} ${item.address} ${item.city} ${item.postcode || ''} ${item.phone} ${item.email}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      }),
    [
      basePool,
      noWebsite,
      outdatedOnly,
      hasPhone,
      whatsAppOnly,
      hasEmail,
      hasSocials,
      resultQuery,
      countryCode,
    ]
  );

  const { data: existingLeads = [] } = useDexieQuery(
    () => db.leads.toArray(),
    []
  );

  const savedByOsmId = useMemo(() => {
    const map = new Map<string, number>();
    for (const l of existingLeads) {
      if (l.id !== undefined) map.set(l.osmId, l.id);
    }
    return map;
  }, [existingLeads]);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const fetchSuggestions = (query: string, cc: string) => {
    if (suggestTimeoutRef.current) clearTimeout(suggestTimeoutRef.current);
    if (query.trim().length < 2) {
      setSuggestions([]);
      return;
    }
    suggestTimeoutRef.current = setTimeout(async () => {
      setLoadingSuggestions(true);
      try {
        const res = await apiFetch(
          `/api/locations/suggest?q=${encodeURIComponent(query.trim())}&country=${encodeURIComponent(cc)}`
        );
        const data = await res.json();
        setSuggestions(data.suggestions || []);
      } catch {
        setSuggestions([]);
      } finally {
        setLoadingSuggestions(false);
      }
    }, 320);
  };

  const handleCountryChange = (nextCode: string) => {
    setCountryCode(nextCode);
    setSelectedCoords(null);
    setSuggestions([]);
    try {
      localStorage.setItem('pl_country', nextCode);
    } catch {
      // ignore
    }
    const found = COUNTRIES.find((c) => c.code === nextCode);
    if (found && found.defaultCity) {
      setCity(found.defaultCity);
      fetchSuggestions(found.defaultCity, nextCode);
    }
  };

  const executeSearch = async (override?: {
    city?: string;
    lat?: number;
    lon?: number;
    countryCode?: string;
    radius?: number;
    forceRefresh?: boolean;
  }) => {
    const targetCity = (override?.city ?? city).trim();
    const targetCountry = override?.countryCode ?? countryCode;
    const targetLat = override?.lat ?? selectedCoords?.lat;
    const targetLon = override?.lon ?? selectedCoords?.lon;
    const targetRadius = override?.radius ?? radius;

    if (!targetCity || !niche.trim()) {
      setError('Enter both a location and a business niche.');
      return;
    }

    const queryKey = `${targetCity.toLowerCase()}|${targetCountry}|${targetLat ?? ''}|${targetLon ?? ''}|${niche.trim().toLowerCase()}|${targetRadius}|${useGoogleMapsWeb}|${requireContact}`;
    if (!override?.forceRefresh && queryKey === lastQueryKey && rawResults.length > 0) {
      setError(null);
      return;
    }

    try {
      localStorage.setItem('pl_city', targetCity);
      localStorage.setItem('pl_niche', niche.trim());
      localStorage.setItem('pl_country', targetCountry);
      localStorage.setItem('pl_radius', String(targetRadius));
    } catch {
      // ignore
    }

    setShowSuggestions(false);
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/leads/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          city: targetCity,
          countryCode: targetCountry,
          lat: targetLat,
          lon: targetLon,
          niche: niche.trim(),
          radius: targetRadius,
          noWebsite: false,
          outdatedOnly: false,
          hasPhone: false,
          requireContact,
          useGoogleMapsWeb,
          forceRefresh: Boolean(override?.forceRefresh),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Search failed');
      }
      setRawResults(data.leads || []);
      setVisibleCount(40);
      setLastQueryKey(queryKey);
      setMarketGap(data.marketGap || null);
      setSimilarLocations(data.similarLocations || []);
      setResolvedLocation(data.resolvedLocation || null);
      setVerifyNotice(data.marketGap?.groundingNote || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to search live directories');
    } finally {
      setLoading(false);
    }
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    executeSearch({ forceRefresh: true });
  };

  const resetAllFilters = () => {
    setNoWebsite(false);
    setOutdatedOnly(false);
    setHasPhone(false);
    setWhatsAppOnly(false);
    setHasEmail(false);
    setHasSocials(false);
    setResultQuery('');
  };

  const applyFilterPreset = (preset: 'all' | 'no_site_phone' | 'whatsapp' | 'outdated' | 'email') => {
    resetAllFilters();
    if (preset === 'no_site_phone') {
      setNoWebsite(true);
      setHasPhone(true);
    } else if (preset === 'whatsapp') {
      setWhatsAppOnly(true);
    } else if (preset === 'outdated') {
      setOutdatedOnly(true);
    } else if (preset === 'email') {
      setHasEmail(true);
    }
  };

  const handleExportCsv = () => {
    if (sortedResults.length === 0) return;
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const headers = [
      'Name',
      'Category',
      'Website Status',
      'Website',
      'Phone',
      'WhatsApp Ready',
      'Email',
      'Address',
      'City',
      'Distance (km)',
      'Facebook',
      'Instagram',
      'TikTok',
      'LinkedIn',
      'YouTube',
      'Google Maps',
      'Source',
    ];
    const rows = sortedResults.map((item) => {
      const wa =
        item.whatsappCheck ||
        checkPhoneWhatsApp({
          phone: item.phone,
          whatsappTagOrUrl: item.socials?.whatsapp,
          countryCode: item.countryCode || countryCode,
        });
      return [
        esc(item.name),
        esc(item.category),
        esc(WEBSITE_STATUS_LABEL[item.websiteStatus]),
        esc(item.website),
        esc(item.phone),
        esc(wa.status),
        esc(item.email),
        esc(item.address),
        esc(item.city),
        esc(item.distanceKm ?? ''),
        esc(item.socials?.facebook ?? ''),
        esc(item.socials?.instagram ?? ''),
        esc(item.socials?.tiktok ?? ''),
        esc(item.socials?.linkedin ?? ''),
        esc(item.socials?.youtube ?? ''),
        esc(item.googleMapsUrl || item.socials?.googleMaps || ''),
        esc(item.sourceProvider || 'osm'),
      ].join(',');
    });
    const csv = [headers.map(esc).join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `leads-${(resolvedLocation?.name || city).toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${niche.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSelectSuggestion = (loc: LocationSuggestion) => {
    setCity(loc.name);
    setSelectedCoords({ lat: loc.lat, lon: loc.lon });
    if (loc.countryCode) {
      setCountryCode(loc.countryCode);
    }
    setShowSuggestions(false);
    executeSearch({
      city: loc.name,
      lat: loc.lat,
      lon: loc.lon,
      countryCode: loc.countryCode || countryCode,
      forceRefresh: true,
    });
  };

  const saveLead = async (
    item: SearchLeadResult,
    audit?: AuditReport | null
  ): Promise<number> => {
    const existingId = savedByOsmId.get(item.osmId);
    if (existingId !== undefined) return existingId;

    const whatsappCheck =
      item.whatsappCheck ||
      checkPhoneWhatsApp({
        phone: item.phone,
        whatsappTagOrUrl: item.socials?.whatsapp,
        countryCode: item.countryCode || countryCode,
      });

    const id = await db.leads.add({
      osmId: item.osmId,
      name: item.name,
      category: item.category,
      niche: item.niche,
      phone: item.phone,
      email: item.email,
      website: item.website,
      address: item.address,
      city: item.city,
      countryCode: item.countryCode || countryCode,
      lat: item.lat,
      lon: item.lon,
      distanceKm: item.distanceKm,
      postcode: item.postcode,
      openingHours: item.openingHours,
      rating: item.rating,
      reviewCount: item.reviewCount,
      hasWebsite: item.hasWebsite,
      websiteStatus: audit ? audit.websiteStatus : item.websiteStatus,
      osmTags: item.osmTags,
      socials: item.socials,
      whatsappCheck,
      googleMapsUrl: item.googleMapsUrl || item.socials?.googleMaps,
      sourceProvider: item.sourceProvider,
      audit: audit ?? null,
      brandPalette: null,
      status: 'new',
      notes: '',
      createdAt: Date.now(),
    });
    return id;
  };

  const handleVerifyRow = async (item: SearchLeadResult) => {
    setVerifyingOsmId(item.osmId);
    setVerifyNotice(null);
    try {
      const res = await apiFetch('/api/leads/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leadData: item }),
      });
      const data = await res.json();
      if (!res.ok || !data.verified) {
        setVerifyNotice(data.error || 'Could not verify business details right now.');
        return;
      }
      const v = data.verified;
      if (v.quotaNotice) {
        setVerifyNotice(v.quotaNotice);
      }

      const mergedPhone = v.phone || item.phone;
      const mergedSocials = {
        ...(item.socials || {}),
        ...(v.socials || {}),
      };
      const resolvedWaCheck =
        v.whatsappCheck ||
        checkPhoneWhatsApp({
          phone: mergedPhone,
          whatsappTagOrUrl: mergedSocials.whatsapp,
          countryCode: item.countryCode || countryCode,
        });

      setRawResults((prev) =>
        prev.map((row) => {
          if (row.osmId !== item.osmId) return row;
          const nextWebsite = v.website || row.website;
          const nextHasWebsite = Boolean(nextWebsite);
          const nextSocials = {
            ...(row.socials || {}),
            ...(v.socials || {}),
          };
          const hasAnySocial = Boolean(
            nextSocials.facebook ||
              nextSocials.instagram ||
              nextSocials.tiktok ||
              nextSocials.linkedin ||
              nextSocials.youtube
          );
          const nextPhone = v.phone || row.phone;
          const nextWaCheck =
            v.whatsappCheck ||
            checkPhoneWhatsApp({
              phone: nextPhone,
              whatsappTagOrUrl: nextSocials.whatsapp,
              countryCode: row.countryCode || countryCode,
            });
          return {
            ...row,
            website: nextWebsite,
            hasWebsite: nextHasWebsite,
            websiteStatus: !nextHasWebsite
              ? hasAnySocial
                ? 'outdated'
                : 'none'
              : row.websiteStatus === 'none'
                ? 'unknown'
                : row.websiteStatus,
            phone: nextPhone,
            email: v.email || row.email,
            address: v.address || row.address,
            googleMapsUrl: v.googleMapsUrl || row.googleMapsUrl,
            socials: nextSocials,
            whatsappCheck: nextWaCheck,
            dataScore: Math.min(100, (row.dataScore || 50) + 20),
          };
        })
      );

      const savedId = savedByOsmId.get(item.osmId);
      if (savedId !== undefined) {
        await db.leads.update(savedId, {
          website: v.website || item.website,
          hasWebsite: Boolean(v.website || item.website),
          phone: mergedPhone,
          email: v.email || item.email,
          address: v.address || item.address,
          googleMapsUrl: v.googleMapsUrl || item.googleMapsUrl,
          socials: mergedSocials,
          whatsappCheck: resolvedWaCheck,
        });
      }
    } finally {
      setVerifyingOsmId(null);
    }
  };

  const handleBatchVerify = async () => {
    const targets = sortedResults.filter((r) => !r.socials?.verifiedAt).slice(0, 12);
    if (targets.length === 0) return;
    setVerifyNotice(null);
    batchCancelRef.current = false;
    setBatchVerifyProgress({ done: 0, total: targets.length });
    let completed = 0;

    for (let i = 0; i < targets.length; i += 3) {
      if (batchCancelRef.current) break;
      const chunk = targets.slice(i, i + 3);
      await Promise.all(
        chunk.map(async (item) => {
          if (batchCancelRef.current) return;
          await handleVerifyRow(item).catch(() => {});
          completed += 1;
          setBatchVerifyProgress({ done: completed, total: targets.length });
        })
      );
    }
    setBatchVerifyProgress(null);
  };

  const handleAuditAndSave = async (item: SearchLeadResult) => {
    setAuditingOsmId(item.osmId);
    try {
      const id = await saveLead(item);
      // Open Lead Detail instantaneously; if the business has a website, auto-audit runs smoothly in background
      onNavigate(item.website ? `/leads/${id}?autoAudit=1` : `/leads/${id}`);
    } finally {
      setAuditingOsmId(null);
    }
  };

  const handleSaveAll = async (onlyNoWebsite = false) => {
    const targets = results.filter(
      (r) => !savedByOsmId.has(r.osmId) && (!onlyNoWebsite || !r.hasWebsite)
    );
    for (const item of targets) {
      await saveLead(item);
    }
  };

  const sortedResults = useMemo(
    () =>
      [...results].sort((a, b) => {
        if (sortBy === 'priority') {
          const rank = (r: SearchLeadResult) =>
            !r.hasWebsite ? 0 : r.websiteStatus === 'outdated' ? 1 : 2;
          const diff = rank(a) - rank(b);
          if (diff !== 0) return diff;
          return (b.dataScore ?? 0) - (a.dataScore ?? 0);
        }
        if (sortBy === 'distance') {
          return (a.distanceKm ?? 999) - (b.distanceKm ?? 999);
        }
        if (sortBy === 'quality') {
          return (b.dataScore ?? 0) - (a.dataScore ?? 0);
        }
        if (sortBy === 'phone') {
          const phoneRank = (r: SearchLeadResult) =>
            isWhatsAppReady(r.whatsappCheck) ? 2 : r.phone ? 1 : 0;
          return phoneRank(b) - phoneRank(a);
        }
        return a.name.localeCompare(b.name);
      }),
    [results, sortBy]
  );

  const displayedResults = useMemo(
    () => sortedResults.slice(0, visibleCount),
    [sortedResults, visibleCount]
  );

  const unsavedCount = results.filter((r) => !savedByOsmId.has(r.osmId)).length;
  const unsavedNoSiteCount = results.filter(
    (r) => !savedByOsmId.has(r.osmId) && !r.hasWebsite
  ).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Lead Intelligence Search
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Live real-world business discovery via Google Maps, OpenStreetMap, Web &amp; Socials (Facebook, Instagram, TikTok, LinkedIn, YouTube) — verified zero fake data.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="min-h-[38px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Dashboard</span>
        </button>
      </div>

      {/* Search Form */}
      <form
        onSubmit={handleSearch}
        className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div>
            <label htmlFor="search-country" className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
              Country
            </label>
            <select
              id="search-country"
              value={countryCode}
              onChange={(e) => handleCountryChange(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {COUNTRIES.map((c) => (
                <option key={c.code || 'all'} value={c.code}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="relative" ref={wrapperRef}>
            <label htmlFor="search-city" className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
              City, Town or District
            </label>
            <input
              id="search-city"
              type="text"
              autoComplete="off"
              value={city}
              onFocus={() => {
                setShowSuggestions(true);
                if (suggestions.length === 0 && city.trim().length >= 2) {
                  fetchSuggestions(city, countryCode);
                }
              }}
              onChange={(e) => {
                const val = e.target.value;
                setCity(val);
                setSelectedCoords(null);
                setShowSuggestions(true);
                fetchSuggestions(val, countryCode);
              }}
              placeholder="Type a city or area..."
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            />

            {showSuggestions && (loadingSuggestions || suggestions.length > 0) && (
              <div className="absolute left-0 right-0 top-[74px] z-30 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-lg max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                {loadingSuggestions && suggestions.length === 0 ? (
                  <div className="px-3.5 py-3 text-xs text-slate-500 flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Finding matching locations...</span>
                  </div>
                ) : (
                  suggestions.map((loc) => (
                    <button
                      key={loc.placeId}
                      type="button"
                      onClick={() => handleSelectSuggestion(loc)}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <div className="text-xs font-semibold text-slate-900 dark:text-white">
                        {loc.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {[loc.region, loc.country].filter(Boolean).join(', ')}
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          <div>
            <label htmlFor="search-niche" className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
              Business Niche (or type any)
            </label>
            <div className="relative">
              <input
                id="search-niche"
                type="text"
                value={niche}
                onChange={(e) => setNiche(e.target.value)}
                placeholder="Type any niche (e.g. Sushi, Solar) or All..."
                className="w-full min-h-[44px] pl-3.5 pr-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              {niche && (
                <button
                  type="button"
                  onClick={() => setNiche('')}
                  aria-label="Clear niche"
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div>
            <label htmlFor="search-radius" className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
              Search Radius
            </label>
            <select
              id="search-radius"
              value={radius}
              onChange={(e) => {
                const next = Number(e.target.value);
                setRadius(next);
                try {
                  localStorage.setItem('pl_radius', String(next));
                } catch {
                  // ignore
                }
              }}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value={2000}>2 km (Hyper-local)</option>
              <option value={5000}>5 km (Neighborhood)</option>
              <option value={10000}>10 km (City core)</option>
              <option value={15000}>15 km (City wide)</option>
              <option value={25000}>25 km (Metro)</option>
              <option value={50000}>50 km (Wide Metro)</option>
              <option value={75000}>75 km (District)</option>
              <option value={100000}>100 km (Region)</option>
              <option value={150000}>150 km (Full Region)</option>
            </select>
          </div>
        </div>

        {/* Niche Quick Selectors */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(showAllNiches ? NICHE_PRESETS : NICHE_PRESETS.slice(0, 14)).map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setNiche(preset)}
                className={`px-3 min-h-[34px] rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  niche.toLowerCase() === preset.toLowerCase()
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                }`}
              >
                {preset}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setShowAllNiches((v) => !v)}
              className="px-3 min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30 inline-flex items-center gap-1 cursor-pointer"
            >
              {showAllNiches ? (
                <>
                  <span>Show fewer</span>
                  <ChevronUp className="w-3.5 h-3.5" />
                </>
              ) : (
                <>
                  <span>More niches (+{NICHE_PRESETS.length - 14})</span>
                  <ChevronDown className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Pick a preset, choose <strong>All Businesses</strong>, or type any custom niche above (e.g. bridal shop, tattoo, driving school).
          </p>
        </div>

        {/* Filters + Submit */}
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-700 dark:text-slate-300">
            <label className="inline-flex items-center gap-2 min-h-[36px] cursor-pointer font-medium">
              <input
                type="checkbox"
                checked={useGoogleMapsWeb}
                onChange={(e) => setUseGoogleMapsWeb(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>Google Maps + Web &amp; Socials</span>
            </label>
            <label className="inline-flex items-center gap-2 min-h-[36px] cursor-pointer font-medium">
              <input
                type="checkbox"
                checked={requireContact}
                onChange={(e) => setRequireContact(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>
                Has contact info{rawResults.length > 0 ? ` (${filterCounts.contactable})` : ''}
              </span>
            </label>
            <label className="inline-flex items-center gap-2 min-h-[36px] cursor-pointer">
              <input
                type="checkbox"
                checked={noWebsite}
                onChange={(e) => setNoWebsite(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>
                No website only{rawResults.length > 0 ? ` (${filterCounts.noWebsite})` : ''}
              </span>
            </label>
            <label className="inline-flex items-center gap-2 min-h-[36px] cursor-pointer">
              <input
                type="checkbox"
                checked={outdatedOnly}
                onChange={(e) => setOutdatedOnly(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>
                Needs site / outdated{rawResults.length > 0 ? ` (${filterCounts.outdatedOrNone})` : ''}
              </span>
            </label>
            <label className="inline-flex items-center gap-2 min-h-[36px] cursor-pointer">
              <input
                type="checkbox"
                checked={hasPhone}
                onChange={(e) => setHasPhone(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>
                Has phone{rawResults.length > 0 ? ` (${filterCounts.phone})` : ''}
              </span>
            </label>
            <label className="inline-flex items-center gap-2 min-h-[36px] cursor-pointer">
              <input
                type="checkbox"
                checked={whatsAppOnly}
                onChange={(e) => setWhatsAppOnly(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>
                WhatsApp ready{rawResults.length > 0 ? ` (${filterCounts.whatsapp})` : ''}
              </span>
            </label>
            <label className="inline-flex items-center gap-2 min-h-[36px] cursor-pointer">
              <input
                type="checkbox"
                checked={hasEmail}
                onChange={(e) => setHasEmail(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>
                Has email{rawResults.length > 0 ? ` (${filterCounts.email})` : ''}
              </span>
            </label>
            <label className="inline-flex items-center gap-2 min-h-[36px] cursor-pointer">
              <input
                type="checkbox"
                checked={hasSocials}
                onChange={(e) => setHasSocials(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>
                Has FB/IG/TikTok{rawResults.length > 0 ? ` (${filterCounts.socials})` : ''}
              </span>
            </label>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="min-h-[44px] px-6 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Searching Live Directories...</span>
              </>
            ) : (
              <>
                <Search className="w-4 h-4" />
                <span>Search Real Leads</span>
              </>
            )}
          </button>
        </div>
      </form>

      {error && (
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {verifyNotice && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs sm:text-sm text-amber-800 dark:text-amber-200 flex items-start justify-between gap-3">
          <span>{verifyNotice}</span>
          <button
            type="button"
            onClick={() => setVerifyNotice(null)}
            aria-label="Dismiss notice"
            className="text-amber-700 dark:text-amber-300 hover:opacity-75 shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Loading Skeleton */}
      {loading && (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="p-4 flex items-center justify-between gap-4 animate-pulse">
              <div className="space-y-2 flex-1">
                <div className="h-4 w-48 bg-slate-200 dark:bg-slate-800 rounded" />
                <div className="h-3 w-72 bg-slate-100 dark:bg-slate-800/70 rounded" />
              </div>
              <div className="h-9 w-28 bg-slate-200 dark:bg-slate-800 rounded-xl" />
            </div>
          ))}
        </div>
      )}

      {/* Market Gap + Similar Locations */}
      {!loading && marketGap && (
        <div className="space-y-4">
          <section className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                  Market Gap · {resolvedLocation?.displayName || marketGap.city}
                </div>
                <p className="text-sm text-slate-800 dark:text-slate-200 mt-1 font-medium">
                  {marketGap.summary}
                </p>
                {marketGap.sourceBreakdown && (
                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-1.5">
                    Sources: OpenStreetMap &amp; Photon ({marketGap.sourceBreakdown.osm}) · Google Maps ({marketGap.sourceBreakdown.googleMaps}) · Web ({marketGap.sourceBreakdown.web})
                    {marketGap.sourceBreakdown.crawledWebsites > 0
                      ? ` · Auto-enriched from websites (${marketGap.sourceBreakdown.crawledWebsites})`
                      : ''}
                  </p>
                )}
              </div>
              <div className={`grid gap-4 shrink-0 text-right ${typeof marketGap.withWhatsApp === 'number' ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'}`}>
                <div>
                  <div className="text-xs text-slate-500">Found</div>
                  <div className="font-display text-xl font-bold tabular-nums">{marketGap.total}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">No Site</div>
                  <div className="font-display text-xl font-bold tabular-nums text-rose-600 dark:text-rose-400">
                    {marketGap.withoutWebsitePct}%
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">With Phone</div>
                  <div className="font-display text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                    {marketGap.withPhone}
                  </div>
                </div>
                {typeof marketGap.withWhatsApp === 'number' && (
                  <div>
                    <div className="text-xs text-slate-500">WhatsApp</div>
                    <div className="font-display text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                      {marketGap.withWhatsApp}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>

          {!loading && rawResults.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mr-1">
                Quick View:
              </span>
              <button
                type="button"
                onClick={() => applyFilterPreset('all')}
                className={`px-3 min-h-[32px] rounded-lg text-xs font-medium cursor-pointer ${
                  !noWebsite && !outdatedOnly && !hasPhone && !whatsAppOnly && !hasEmail && !hasSocials
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                All ({basePool.length})
              </button>
              <button
                type="button"
                onClick={() => applyFilterPreset('no_site_phone')}
                className={`px-3 min-h-[32px] rounded-lg text-xs font-medium cursor-pointer ${
                  noWebsite && hasPhone && !whatsAppOnly && !hasEmail
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                No Site + Phone ({basePool.filter((i) => !i.hasWebsite && i.phone).length})
              </button>
              <button
                type="button"
                onClick={() => applyFilterPreset('whatsapp')}
                className={`px-3 min-h-[32px] rounded-lg text-xs font-medium cursor-pointer ${
                  whatsAppOnly && !noWebsite && !hasEmail
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                WhatsApp Ready ({filterCounts.whatsapp})
              </button>
              <button
                type="button"
                onClick={() => applyFilterPreset('outdated')}
                className={`px-3 min-h-[32px] rounded-lg text-xs font-medium cursor-pointer ${
                  outdatedOnly && !noWebsite && !hasPhone
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                Needs Site / Outdated ({filterCounts.outdatedOrNone})
              </button>
              {filterCounts.email > 0 && (
                <button
                  type="button"
                  onClick={() => applyFilterPreset('email')}
                  className={`px-3 min-h-[32px] rounded-lg text-xs font-medium cursor-pointer ${
                    hasEmail && !noWebsite && !hasPhone
                      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                      : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  Has Email ({filterCounts.email})
                </button>
              )}
            </div>
          )}

          {!loading && marketGap && rawResults.length < 6 && radius < 150000 && (
            <div className="p-4 rounded-2xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-blue-800 dark:text-blue-200 font-medium">
                {rawResults.length === 0
                  ? `No matches found inside ${Math.round(radius / 1000)} km — expand search radius to pull surrounding towns.`
                  : `Found ${rawResults.length} leads inside ${Math.round(radius / 1000)} km. Expand radius to pull surrounding towns & suburbs.`}
              </p>
              <button
                type="button"
                onClick={() => {
                  const wider = radius < 50000 ? 50000 : radius < 100000 ? 100000 : 150000;
                  setRadius(wider);
                  executeSearch({ radius: wider, forceRefresh: true });
                }}
                className="min-h-[36px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
              >
                Expand to {radius < 50000 ? '50 km' : radius < 100000 ? '100 km' : '150 km'} &amp; Re-search
              </button>
            </div>
          )}

          {similarLocations.length > 0 && (
            <section className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-400">
                <Compass className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Similar &amp; Nearby Locations</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {similarLocations.map((loc) => (
                  <button
                    key={loc.placeId}
                    type="button"
                    onClick={() => handleSelectSuggestion(loc)}
                    className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:border-blue-400 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <MapPin className="w-3 h-3 text-slate-400" />
                    <span>{loc.name}</span>
                    {loc.region && (
                      <span className="text-slate-400 font-normal">· {loc.region}</span>
                    )}
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Filtered Empty State */}
      {!loading && rawResults.length > 0 && sortedResults.length === 0 && (
        <div className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-3">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Found {rawResults.length} businesses in {resolvedLocation?.name || city}, but none match your active filters.
          </p>
          <button
            type="button"
            onClick={() => {
              setNoWebsite(false);
              setOutdatedOnly(false);
              setHasPhone(false);
              setWhatsAppOnly(false);
              setHasEmail(false);
              setHasSocials(false);
              setResultQuery('');
            }}
            className="min-h-[38px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            Reset Filters ({rawResults.length} results)
          </button>
        </div>
      )}

      {/* Results List */}
      {!loading && sortedResults.length > 0 && (
        <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-sm font-semibold text-slate-900 dark:text-white tabular-nums">
                {sortedResults.length} businesses
              </span>
              <input
                type="text"
                value={resultQuery}
                onChange={(e) => setResultQuery(e.target.value)}
                placeholder="Filter list..."
                className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs w-40 sm:w-48"
              />
              <select
                aria-label="Sort results"
                value={sortBy}
                onChange={(e) =>
                  setSortBy(
                    e.target.value as 'priority' | 'distance' | 'quality' | 'phone' | 'alpha'
                  )
                }
                className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              >
                <option value="priority">Sort: Best opportunities</option>
                <option value="distance">Sort: Nearest distance</option>
                <option value="quality">Sort: Most verified data</option>
                <option value="phone">Sort: Has phone first</option>
                <option value="alpha">Sort: Name A–Z</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExportCsv}
                className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
              {batchVerifyProgress ? (
                <button
                  type="button"
                  onClick={() => {
                    batchCancelRef.current = true;
                  }}
                  className="min-h-[38px] px-3.5 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Square className="w-3 h-3" />
                  <span>
                    Verifying {batchVerifyProgress.done}/{batchVerifyProgress.total} (Stop)
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleBatchVerify}
                  className="min-h-[38px] px-3.5 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Verify Top Visible</span>
                </button>
              )}
              {unsavedNoSiteCount > 0 && unsavedNoSiteCount < unsavedCount && (
                <button
                  type="button"
                  onClick={() => handleSaveAll(true)}
                  className="min-h-[38px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Save No-Site ({unsavedNoSiteCount})</span>
                </button>
              )}
              {unsavedCount > 0 && (
                <button
                  type="button"
                  onClick={() => handleSaveAll(false)}
                  className="min-h-[38px] px-3.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Save All ({unsavedCount})</span>
                </button>
              )}
            </div>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {displayedResults.map((item) => {
              const savedId = savedByOsmId.get(item.osmId);
              const isAuditing = auditingOsmId === item.osmId;
              const isVerifying = verifyingOsmId === item.osmId;
              const waCheck =
                item.whatsappCheck ||
                checkPhoneWhatsApp({
                  phone: item.phone,
                  whatsappTagOrUrl: item.socials?.whatsapp,
                  countryCode: item.countryCode || countryCode,
                });
              const waLabel = formatWhatsAppBadgeLabel(waCheck, item.phone);
              const mapsLink =
                item.googleMapsUrl ||
                item.socials?.googleMaps ||
                `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                  `${item.name} ${item.address || item.city}`.trim()
                )}`;

              return (
                <div
                  key={item.osmId}
                  className="p-4 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <span className="font-semibold text-sm text-slate-900 dark:text-white">
                        {item.name}
                      </span>
                      <span className={`text-xs font-medium ${WEBSITE_STATUS_COLOR[item.websiteStatus]}`}>
                        {WEBSITE_STATUS_LABEL[item.websiteStatus]}
                      </span>
                      {typeof item.distanceKm === 'number' && item.distanceKm > 0 && (
                        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          {item.distanceKm} km
                        </span>
                      )}
                      {typeof item.rating === 'number' && (
                        <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                          <Star className="w-3 h-3 fill-current" />
                          <span>{item.rating}</span>
                          {item.reviewCount ? (
                            <span className="text-slate-400">({item.reviewCount})</span>
                          ) : null}
                        </span>
                      )}
                      <span className="text-[11px] font-mono text-slate-400">
                        {item.sourceProvider === 'multi'
                          ? 'OSM + Maps/Web'
                          : item.sourceProvider === 'google_maps'
                            ? 'Google Maps'
                            : item.sourceProvider === 'web'
                              ? 'Web Search'
                              : 'OpenStreetMap'}
                      </span>
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                      <span>{item.category}</span>
                      {item.address && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3 h-3" />
                          {item.address}
                        </span>
                      )}
                      {item.phone && (
                        <span className="inline-flex items-center gap-1 font-mono text-slate-700 dark:text-slate-300">
                          <Phone className="w-3 h-3" />
                          <span>{item.phone}</span>
                          <button
                            type="button"
                            onClick={() => handleCopyContact(`${item.osmId}-phone`, item.phone)}
                            title="Copy phone number"
                            aria-label="Copy phone number"
                            className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                          >
                            {copiedContactKey === `${item.osmId}-phone` ? (
                              <Check className="w-3 h-3 text-emerald-600" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        </span>
                      )}
                      {item.email && (
                        <span className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-300">
                          <a
                            href={`mailto:${item.email}`}
                            className="inline-flex items-center gap-1 hover:underline"
                          >
                            <Mail className="w-3 h-3" />
                            <span>{item.email}</span>
                          </a>
                          <button
                            type="button"
                            onClick={() => handleCopyContact(`${item.osmId}-email`, item.email)}
                            title="Copy email address"
                            aria-label="Copy email address"
                            className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                          >
                            {copiedContactKey === `${item.osmId}-email` ? (
                              <Check className="w-3 h-3 text-emerald-600" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        </span>
                      )}
                      {item.website && (
                        <a
                          href={item.website.startsWith('http') ? item.website : `https://${item.website}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          <Globe className="w-3 h-3" />
                          <span className="truncate max-w-[180px]">{item.website}</span>
                        </a>
                      )}
                    </div>

                    {/* Google Maps, WhatsApp & Social Media Links */}
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                      <a
                        href={mapsLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 underline-offset-2 hover:underline"
                      >
                        <MapPin className="w-3 h-3 text-rose-500" />
                        <span>Google Maps</span>
                      </a>
                      {waCheck.status !== 'none' && (
                        waCheck.status === 'confirmed' || waCheck.status === 'likely_mobile' ? (
                          <a
                            href={waCheck.whatsappUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={waCheck.reason}
                            className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                          >
                            <MessageCircle className="w-3 h-3" />
                            <span>{waLabel}</span>
                          </a>
                        ) : waCheck.status === 'possible' && waCheck.whatsappUrl ? (
                          <a
                            href={waCheck.whatsappUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={waCheck.reason}
                            className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400 hover:underline"
                          >
                            <MessageCircle className="w-3 h-3" />
                            <span>{waLabel}</span>
                          </a>
                        ) : (
                          <span
                            title={waCheck.reason}
                            className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400"
                          >
                            <Phone className="w-3 h-3" />
                            <span>{waLabel}</span>
                          </span>
                        )
                      )}
                      {item.socials?.facebook && (
                        <a
                          href={item.socials.facebook}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>Facebook</span>
                        </a>
                      )}
                      {item.socials?.instagram && (
                        <a
                          href={item.socials.instagram}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-pink-600 dark:text-pink-400 hover:underline"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>Instagram</span>
                        </a>
                      )}
                      {item.socials?.tiktok && (
                        <a
                          href={item.socials.tiktok}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-slate-800 dark:text-slate-200 hover:underline"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>TikTok</span>
                        </a>
                      )}
                      {item.socials?.linkedin && (
                        <a
                          href={item.socials.linkedin}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-sky-700 dark:text-sky-400 hover:underline"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>LinkedIn</span>
                        </a>
                      )}
                      {item.socials?.youtube && (
                        <a
                          href={item.socials.youtube}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-red-600 dark:text-red-400 hover:underline"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>YouTube</span>
                        </a>
                      )}
                      {item.socials?.verifiedAt && (
                        <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                          <Check className="w-3 h-3" />
                          <span>Verified</span>
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isVerifying}
                      onClick={() => handleVerifyRow(item)}
                      className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {isVerifying ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      )}
                      <span>{isVerifying ? 'Checking...' : 'Verify Socials'}</span>
                    </button>

                    {savedId !== undefined ? (
                      <button
                        type="button"
                        onClick={() => onNavigate(`/leads/${savedId}`)}
                        className="min-h-[40px] px-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Open Lead</span>
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => saveLead(item)}
                          className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          disabled={isAuditing}
                          onClick={() => handleAuditAndSave(item)}
                          className="min-h-[40px] px-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                        >
                          {isAuditing ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="w-3.5 h-3.5" />
                          )}
                          <span>{item.website ? 'Audit & Open' : 'Open & Pitch'}</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {sortedResults.length > displayedResults.length && (
            <div className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex items-center justify-between gap-3">
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Showing {displayedResults.length} of {sortedResults.length} businesses
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => prev + 40)}
                  className="min-h-[36px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Load 40 More
                </button>
                <button
                  type="button"
                  onClick={() => setVisibleCount(sortedResults.length)}
                  className="min-h-[36px] px-3.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold cursor-pointer"
                >
                  Show All
                </button>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
