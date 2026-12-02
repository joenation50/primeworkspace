export type WebsiteStatus = 'none' | 'outdated' | 'ok' | 'unknown';
export type LeadStatus = 'new' | 'contacted' | 'replied' | 'meeting' | 'won' | 'lost';
export type OutreachType = 'whatsapp' | 'email' | 'call' | 'reply';
export type DemoStatus = 'active' | 'expired' | 'deleted';
export type SequenceStatus = 'pending' | 'sent' | 'skipped';
export type ExternalHostProvider = 'ship_page' | 'here_now' | 'local';

export type DesignLanguageId =
  | 'minimal_lux'
  | 'mesh_gradient'
  | 'warm_organic'
  | 'dark_editorial'
  | 'bold_mono'
  | 'soft_neumorph'
  | 'neo_brutal';

export type TemplateFamilyId =
  | 'restaurant'
  | 'cafe_bakery'
  | 'health'
  | 'beauty'
  | 'fitness'
  | 'professional'
  | 'trades'
  | 'hospitality'
  | 'creative'
  | 'generic';

export interface SocialLinks {
  facebook?: string;
  instagram?: string;
  tiktok?: string;
  linkedin?: string;
  youtube?: string;
  googleMaps?: string;
  whatsapp?: string;
  verifiedAt?: number;
  verificationNotes?: string;
  sources?: Array<{ title: string; url: string }>;
}

export interface BrandPalette {
  primary: string;
  accent: string;
  surface: string;
  text: string;
  accentText?: string;
  source: 'brand' | 'template';
}

export interface AuditReport {
  url: string;
  reachable: boolean;
  statusCode?: number;
  responseTimeMs?: number;
  https: boolean;
  hasViewportMeta: boolean;
  title?: string;
  copyrightYear?: number | null;
  techStack: string[];
  socials: string[];
  screenshotUrl: string;
  psiMobileScore?: number | null;
  domainCreatedAt?: string | null;
  domainRegistrar?: string | null;
  issues: string[];
  websiteStatus: WebsiteStatus;
  auditedAt: number;
}

export type WhatsAppCheckStatus =
  | 'confirmed'
  | 'likely_mobile'
  | 'possible'
  | 'unlikely'
  | 'none';

export interface WhatsAppCheckInfo {
  status: WhatsAppCheckStatus;
  e164?: string;
  lineType?: string;
  reason: string;
  whatsappUrl?: string;
  checkedAt?: number;
}

export interface LeadSwotSummary {
  headline: string;
  strengths: string[];
  weaknesses: string[];
  opportunities: string[];
  threats: string[];
  source: 'data' | 'ai';
  generatedAt: number;
}

export interface Lead {
  id?: number;
  osmId: string;
  name: string;
  category: string;
  niche: string;
  countryCode?: string;
  phone: string;
  email: string;
  website: string;
  address: string;
  city: string;
  lat: number;
  lon: number;
  distanceKm?: number;
  postcode?: string;
  openingHours?: string;
  rating?: number;
  reviewCount?: number;
  hasWebsite: boolean;
  websiteStatus: WebsiteStatus;
  osmTags?: Record<string, string>;
  socials?: SocialLinks;
  googleMapsUrl?: string;
  sourceProvider?: 'osm' | 'google_maps' | 'web' | 'multi';
  whatsappCheck?: WhatsAppCheckInfo;
  audit?: AuditReport | null;
  swot?: LeadSwotSummary | null;
  brandPalette?: BrandPalette | null;
  status: LeadStatus;
  notes: string;
  lastContactAt?: number | null;
  nextFollowUpAt?: number | null;
  createdAt: number;
}

export interface OutreachRecord {
  id?: number;
  leadId: number;
  type: OutreachType;
  content: string;
  createdAt: number;
}

export interface LocalizedNavLabels {
  home: string;
  services: string;
  about: string;
  gallery: string;
  contact: string;
}

export interface LocalizedSectionLabels {
  servicesKicker: string;
  servicesTitle: string;
  viewAllServices: string;
  aboutKicker: string;
  aboutTitle: string;
  readOurStory: string;
  galleryKicker: string;
  galleryTitle: string;
  hoursKicker: string;
  hoursTitle: string;
  faqKicker: string;
  faqTitle: string;
  testimonialsKicker: string;
  testimonialsTitle: string;
  contactKicker: string;
  contactTitle: string;
  openLabel: string;
  exploreServices: string;
  visitUs: string;
  callDirectly: string;
  whatsappLabel: string;
  locationLabel: string;
  formTitle: string;
  formSubtitle: string;
  sendMessage: string;
  messageSent: string;
  quickResponse: string;
  highlightsTitle: string;
}

export interface GeneratedDemoCopy {
  langCode?: string;
  headline: string;
  subheadline: string;
  heroBullets?: string[];
  about: string;
  extendedStory?: string;
  processSteps?: Array<{
    step: string;
    title: string;
    description: string;
  }>;
  services: Array<{
    iconName: string;
    title: string;
    description: string;
    detail?: string;
    priceHint?: string;
  }>;
  packages?: Array<{
    name: string;
    price: string;
    summary: string;
    features: string[];
    badge?: string;
    featured?: boolean;
  }>;
  standards?: Array<{
    title: string;
    detail: string;
  }>;
  teamMembers?: Array<{
    name: string;
    role: string;
    bio: string;
  }>;
  testimonial: {
    quote: string;
    author: string;
    role: string;
  };
  testimonials?: Array<{
    quote: string;
    author: string;
    role: string;
  }>;
  faqs?: Array<{
    question: string;
    answer: string;
  }>;
  cta: {
    text: string;
    subtext: string;
  };
  stats: Array<{
    value: string;
    label: string;
  }>;
  altTexts: {
    hero: string;
    gallery: string[];
  };
  navLabels?: LocalizedNavLabels;
  sectionLabels?: LocalizedSectionLabels;
  researchHighlights?: string[];
  researchSources?: Array<{ title: string; url: string }>;
}

export interface PublicBusinessInfo {
  phone?: string;
  whatsapp?: string;
  email?: string;
  address?: string;
  hours?: string;
  socials?: string;
  bookingUrl?: string;
}

export interface BrandColorsConfig {
  primary?: string;
  accent?: string;
  background?: string;
  text?: string;
}

export type CodeStackId = 'html5' | 'tailwind' | 'react_vite' | 'php_multi';

export interface ClarificationQuestionField {
  key: keyof PublicBusinessInfo | string;
  label: string;
  placeholder: string;
  reason: string;
  inputType?: 'text' | 'tel' | 'email' | 'url';
  suggestedValue?: string;
}

export interface IntegrationChoiceQuestion {
  integrationId: string;
  label: string;
  reason: string;
  options: Array<{ id: string; label: string; description: string }>;
  recommendedOptionId: string;
}

export interface UnselectedSuggestion {
  id: string;
  label: string;
  type: 'backend' | 'page' | 'feature';
  reason: string;
}

export interface BuilderClarificationResult {
  researchSummary: string;
  suggestedPages: string[];
  suggestedColors: BrandColorsConfig;
  missingPublicFields: ClarificationQuestionField[];
  integrationChoices: IntegrationChoiceQuestion[];
  unselectedSuggestions: UnselectedSuggestion[];
}

export interface DemoSite {
  id?: number;
  leadId: number;
  leadName?: string;
  slug: string;
  url: string;
  customDomain?: string;
  hostProvider?: ExternalHostProvider;
  claimUrl?: string;
  claimToken?: string;
  externalSlug?: string;
  externalExpiresAt?: number;
  langCode?: string;
  researchSummary?: string;
  inspirationUrls?: string[];
  templateFamily: TemplateFamilyId;
  variant: string;
  designLanguage: DesignLanguageId;
  paletteSource: 'brand' | 'template';
  palette?: BrandPalette;
  customPages?: string[];
  brandColors?: BrandColorsConfig;
  publicBusinessInfo?: PublicBusinessInfo;
  html: string;
  contentJson: GeneratedDemoCopy;
  customBrief?: string;
  attachedImagesCount?: number;
  createdAt: number;
  expiresAt: number;
  status: DemoStatus;
  viewCount: number;
}

export interface NamedBuilderImage {
  id: string;
  url: string;
  label: string;
  role: 'hero' | 'logo' | 'product' | 'team' | 'gallery' | 'custom';
}

export interface BackendEnvVarSpec {
  name: string;
  description: string;
  example: string;
  required?: boolean;
}

export interface BackendPlatformSteps {
  platform: string;
  steps: string[];
}

export interface BackendGuideData {
  preset: string;
  integrations?: string[];
  backendIntegrations?: string[];
  summary: string;
  endpoints: Array<{ method: string; path: string; purpose: string }>;
  envVars: BackendEnvVarSpec[];
  hostingSteps: BackendPlatformSteps[];
  workerFilename?: string;
  workerCode?: string;
  schemaFilename?: string;
  schemaCode?: string;
  clientConfigNote?: string;
  quickFaq?: Array<{ q: string; a: string }>;
}

export interface BuilderRevision {
  id: string;
  instruction: string;
  html: string;
  createdAt: number;
}

export interface BuilderChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  attachments?: string[];
  namedAttachments?: NamedBuilderImage[];
  htmlSnapshot?: string;
  variantBHtmlSnapshot?: string;
  summary?: string;
  createdAt: number;
}

export interface BuilderProject {
  id?: number;
  name: string;
  prompt: string;
  designStyle: DesignLanguageId | 'custom';
  mode: 'single' | 'arena';
  pageStructure?: 'single' | 'multipage';
  customPages?: string[];
  codeStack?: CodeStackId;
  targetLanguage?: string;
  brandColors?: BrandColorsConfig;
  publicBusinessInfo?: PublicBusinessInfo;
  integrationModes?: Record<string, string>;
  backendPreset?: string;
  backendIntegrations?: string[];
  includeFreeQuoteSection?: boolean;
  namedImages?: NamedBuilderImage[];
  backendGuide?: BackendGuideData;
  customDomain?: string;
  html: string;
  variantBHtml?: string;
  engineLabel?: string;
  leadId?: number;
  slug?: string;
  url?: string;
  hostProvider?: ExternalHostProvider;
  claimUrl?: string;
  claimToken?: string;
  externalSlug?: string;
  status: 'draft' | 'live' | 'ended';
  history: BuilderRevision[];
  messages?: BuilderChatMessage[];
  createdAt: number;
  updatedAt: number;
}

export interface CoachAttachment {
  name: string;
  mimeType: string;
  dataUrl: string;
  kind: 'image' | 'file';
}

export interface CoachReplyOption {
  tone: string;
  message: string;
}

export interface CoachStructuredResult {
  chatTitle?: string;
  isGeneralChat?: boolean;
  answer?: string;
  sources?: Array<{ title: string; url: string }>;
  intent?: string;
  advice: string;
  recommendedStatus?: 'replied' | 'meeting' | 'lost' | 'contacted';
  options?: CoachReplyOption[];
}

export interface CoachChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  attachments?: CoachAttachment[];
  coaching?: CoachStructuredResult;
  createdAt: number;
}

export interface CoachChatThread {
  id?: number;
  title: string;
  leadId?: number | null;
  leadName?: string;
  leadCategory?: string;
  messages: CoachChatMessage[];
  createdAt: number;
  updatedAt: number;
}

export interface QuoteProposalStructured {
  chatTitle: string;
  projectSummary: string;
  currency: string;
  recommendedTotal: string;
  paymentTerms: string;
  deliveryTimeline: string;
  vocabularyLevel?: string;
  marketResearchSummary?: string;
  recommendedPricingRange?: string;
  expenseBreakdown?: Array<{
    expense: string;
    category: string;
    amount: string;
    note: string;
  }>;
  lineItems: Array<{
    item: string;
    scope: string;
    investment: string;
  }>;
  whyItCostsThisMuch: string[];
  roiMath: string;
  whatsappPitch: string;
  emailPitch: string;
  objectionHandlers: Array<{
    objection: string;
    convincingResponse: string;
  }>;
}

export interface QuoteChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  attachments?: CoachAttachment[];
  quoteData?: QuoteProposalStructured;
  createdAt: number;
}

export interface QuoteChatThread {
  id?: number;
  title: string;
  leadId?: number | null;
  leadName?: string;
  businessType?: string;
  targetCurrency?: string;
  budgetTarget?: string;
  messages: QuoteChatMessage[];
  createdAt: number;
  updatedAt: number;
}

export interface SequenceStep {
  id?: number;
  leadId: number;
  step: 0 | 1 | 2;
  dueAt: number;
  type: OutreachType;
  content: string;
  sentAt?: number | null;
  status: SequenceStatus;
}

export interface SettingItem {
  key: string;
  value: string;
}

export interface UserSettings {
  myName: string;
  agencyName: string;
  serviceDescription: string;
  myWhatsApp: string;
  signature: string;
  theme: 'light' | 'dark';
}

export interface LocationSuggestion {
  placeId: string;
  name: string;
  region: string;
  country: string;
  countryCode: string;
  displayName: string;
  lat: number;
  lon: number;
  kind: 'match' | 'nearby';
}

export interface MarketGap {
  total: number;
  withoutWebsite: number;
  withoutWebsitePct: number;
  withPhone: number;
  withWhatsApp?: number;
  withEmail?: number;
  withSocials?: number;
  outdatedOrSocialOnly: number;
  city: string;
  countryCode?: string;
  niche: string;
  radiusKm?: number;
  summary: string;
  sourceBreakdown?: {
    osm: number;
    googleMaps: number;
    web: number;
    crawledWebsites: number;
  };
  groundingNote?: string;
}

export interface SearchLeadResult {
  osmId: string;
  name: string;
  category: string;
  niche: string;
  countryCode?: string;
  phone: string;
  email: string;
  website: string;
  address: string;
  city: string;
  postcode?: string;
  openingHours?: string;
  lat: number;
  lon: number;
  distanceKm?: number;
  rating?: number;
  reviewCount?: number;
  dataScore?: number;
  hasWebsite: boolean;
  websiteStatus: WebsiteStatus;
  osmTags: Record<string, string>;
  socials?: SocialLinks;
  googleMapsUrl?: string;
  sourceProvider?: 'osm' | 'google_maps' | 'web' | 'multi';
  whatsappCheck?: WhatsAppCheckInfo;
}
