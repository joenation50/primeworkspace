import type { BrandPalette, DesignLanguageId, TemplateFamilyId } from './types';

export type SectionType =
  | 'hero'
  | 'trust_strip'
  | 'services'
  | 'menu_preview'
  | 'gallery'
  | 'about'
  | 'testimonial'
  | 'hours'
  | 'map_link'
  | 'emergency_banner'
  | 'booking_cta'
  | 'contact'
  | 'footer'
  | 'floating_cta_banner';

export interface SectionSpec {
  id: string;
  type: SectionType;
  required?: boolean;
  condition?: 'hasPhone' | 'hasAddress' | 'hasGallery';
}

export interface TemplateVariantSpec {
  id: string;
  label: string;
  designLanguage: DesignLanguageId;
  paletteOverride: BrandPalette;
  heroPhotoQuery: string;
  galleryQueries: string[];
  sections: SectionSpec[];
}

export interface TemplateFamilySpec {
  family: TemplateFamilyId;
  label: string;
  variants: Record<string, TemplateVariantSpec>;
}

const STANDARD_SECTIONS: SectionSpec[] = [
  { id: 'hero', type: 'hero', required: true },
  { id: 'trust', type: 'trust_strip', required: true },
  { id: 'services', type: 'services', required: true },
  { id: 'about', type: 'about', required: true },
  { id: 'gallery', type: 'gallery', condition: 'hasGallery' },
  { id: 'testimonial', type: 'testimonial', required: true },
  { id: 'hours', type: 'hours' },
  { id: 'cta', type: 'booking_cta', required: true },
  { id: 'contact', type: 'contact', required: true },
];

export const TEMPLATE_FAMILIES: Record<TemplateFamilyId, TemplateFamilySpec> = {
  restaurant: {
    family: 'restaurant',
    label: 'Restaurant & Dining',
    variants: {
      fine_dining: {
        id: 'fine_dining',
        label: 'Fine Dining',
        designLanguage: 'dark_editorial',
        paletteOverride: {
          primary: '#C9A24D',
          accent: '#D4AF37',
          surface: '#0A0A0A',
          text: '#F5F5F0',
          accentText: '#0A0A0A',
          source: 'template',
        },
        heroPhotoQuery: 'fine dining plated dish macro dark moody',
        galleryQueries: ['gourmet restaurant interior evening', 'artisan dessert plating', 'chef kitchen plating'],
        sections: [
          { id: 'hero', type: 'hero', required: true },
          { id: 'about', type: 'about', required: true },
          { id: 'menu', type: 'menu_preview', required: true },
          { id: 'gallery', type: 'gallery', condition: 'hasGallery' },
          { id: 'testimonial', type: 'testimonial', required: true },
          { id: 'cta', type: 'booking_cta', required: true },
          { id: 'contact', type: 'contact', required: true },
        ],
      },
      casual: {
        id: 'casual',
        label: 'Neighborhood Casual',
        designLanguage: 'warm_organic',
        paletteOverride: {
          primary: '#B84A27',
          accent: '#B84A27',
          surface: '#FAF6F0',
          text: '#1F1713',
          accentText: '#FFFFFF',
          source: 'template',
        },
        heroPhotoQuery: 'warm restaurant dining table food spread',
        galleryQueries: ['cozy bistro dining room', 'fresh pasta dish table', 'craft cocktails bar'],
        sections: [
          { id: 'hero', type: 'hero', required: true },
          { id: 'services', type: 'services', required: true },
          { id: 'about', type: 'about', required: true },
          { id: 'gallery', type: 'gallery', condition: 'hasGallery' },
          { id: 'hours', type: 'hours' },
          { id: 'contact', type: 'contact', required: true },
        ],
      },
      fast_casual: {
        id: 'fast_casual',
        label: 'Fast Casual',
        designLanguage: 'bold_mono',
        paletteOverride: {
          primary: '#DC2626',
          accent: '#DC2626',
          surface: '#FFFFFF',
          text: '#09090B',
          accentText: '#FFFFFF',
          source: 'template',
        },
        heroPhotoQuery: 'artisan burger street food close up',
        galleryQueries: ['modern counter food restaurant', 'fresh crispy fries drink', 'open kitchen grill'],
        sections: STANDARD_SECTIONS,
      },
    },
  },

  cafe_bakery: {
    family: 'cafe_bakery',
    label: 'Cafe & Bakery',
    variants: {
      cozy: {
        id: 'cozy',
        label: 'Cozy Roastery',
        designLanguage: 'warm_organic',
        paletteOverride: {
          primary: '#6F4E37',
          accent: '#6F4E37',
          surface: '#FBF8F3',
          text: '#231811',
          accentText: '#FFFFFF',
          source: 'template',
        },
        heroPhotoQuery: 'steaming espresso cup wooden cafe table',
        galleryQueries: ['fresh croissants pastry display', 'cozy coffee shop interior', 'pour over coffee brewing'],
        sections: STANDARD_SECTIONS,
      },
      modern: {
        id: 'modern',
        label: 'Modern Specialty',
        designLanguage: 'minimal_lux',
        paletteOverride: {
          primary: '#4D7C5D',
          accent: '#18181B',
          surface: '#FAFAFA',
          text: '#18181B',
          accentText: '#FFFFFF',
          source: 'template',
        },
        heroPhotoQuery: 'latte art ceramic cup minimal cafe',
        galleryQueries: ['minimalist coffee bar interior', 'iced matcha latte glass', 'artisan pastry minimal plate'],
        sections: STANDARD_SECTIONS,
      },
      artisan: {
        id: 'artisan',
        label: 'Artisan Bakery',
        designLanguage: 'warm_organic',
        paletteOverride: {
          primary: '#8B5A2B',
          accent: '#8B5A2B',
          surface: '#F8F4EC',
          text: '#261C12',
          accentText: '#FFFFFF',
          source: 'template',
        },
        heroPhotoQuery: 'fresh sourdough bread crust artisan bakery',
        galleryQueries: ['bakery bread loaves rack', 'baker kneading dough flour', 'golden pastries tray'],
        sections: STANDARD_SECTIONS,
      },
    },
  },

  health: {
    family: 'health',
    label: 'Health & Dental',
    variants: {
      dental: {
        id: 'dental',
        label: 'Dental Practice',
        designLanguage: 'minimal_lux',
        paletteOverride: {
          primary: '#1D4ED8',
          accent: '#1D4ED8',
          surface: '#FFFFFF',
          text: '#0F172A',
          accentText: '#FFFFFF',
          source: 'template',
        },
        heroPhotoQuery: 'bright modern dental clinic interior',
        galleryQueries: ['friendly dentist consultation', 'clean dental examination room', 'smiling patient bright clinic'],
        sections: [
          { id: 'hero', type: 'hero', required: true },
          { id: 'trust', type: 'trust_strip', required: true },
          { id: 'services', type: 'services', required: true },
          { id: 'about', type: 'about', required: true },
          { id: 'testimonial', type: 'testimonial', required: true },
          { id: 'hours', type: 'hours' },
          { id: 'cta', type: 'booking_cta', required: true },
          { id: 'contact', type: 'contact', required: true },
        ],
      },
      medical: {
        id: 'medical',
        label: 'Medical Clinic',
        designLanguage: 'minimal_lux',
        paletteOverride: {
          primary: '#0F766E',
          accent: '#0F766E',
          surface: '#F8FAFC',
          text: '#0F172A',
          accentText: '#FFFFFF',
          source: 'template',
        },
        heroPhotoQuery: 'modern medical clinic reception doctor',
        galleryQueries: ['healthcare consultation room', 'physician stethoscope clinic', 'modern clinic waiting area'],
        sections: STANDARD_SECTIONS,
      },
      wellness: {
        id: 'wellness',
        label: 'Holistic Wellness',
        designLanguage: 'soft_neumorph',
        paletteOverride: {
          primary: '#D97757',
          accent: '#D97757',
          surface: '#ECEEEF',
          text: '#1F2937',
          accentText: '#FFFFFF',
          source: 'template',
        },
        heroPhotoQuery: 'calm holistic wellness clinic interior',
        galleryQueries: ['physiotherapy treatment room', 'serene wellness reception', 'natural light therapy space'],
        sections: STANDARD_SECTIONS,
      },
    },
  },

  beauty: {
    family: 'beauty',
    label: 'Salon, Spa & Barber',
    variants: {
      salon: {
        id: 'salon',
        label: 'Hair & Beauty Salon',
        designLanguage: 'warm_organic',
        paletteOverride: {
          primary: '#A8556B',
          accent: '#A8556B',
          surface: '#FAF6F5',
          text: '#23191D',
          accentText: '#FFFFFF',
          source: 'template',
        },
        heroPhotoQuery: 'luxury hair salon styling modern interior',
        galleryQueries: ['hairstylist blow dry studio', 'minimalist salon mirrors', 'beauty treatment studio'],
        sections: STANDARD_SECTIONS,
      },
      spa: {
        id: 'spa',
        label: 'Day Spa & Skincare',
        designLanguage: 'soft_neumorph',
        paletteOverride: {
          primary: '#5E7A6B',
          accent: '#5E7A6B',
          surface: '#EAECEF',
          text: '#1E2421',
          accentText: '#FFFFFF',
          source: 'template',
        },
        heroPhotoQuery: 'luxury spa treatment room candles stones',
        galleryQueries: ['relaxing massage spa room', 'botanical skincare bottles', 'zen spa lounge interior'],
        sections: STANDARD_SECTIONS,
      },
      barber: {
        id: 'barber',
        label: 'Barbershop',
        designLanguage: 'bold_mono',
        paletteOverride: {
          primary: '#B4883E',
          accent: '#B4883E',
          surface: '#0B0B0C',
          text: '#F8FAFC',
          accentText: '#0B0B0C',
          source: 'template',
        },
        heroPhotoQuery: 'classic barbershop haircut fade moody',
        galleryQueries: ['vintage leather barber chair', 'beard grooming barber tools', 'barbershop mirror interior'],
        sections: STANDARD_SECTIONS,
      },
    },
  },

  fitness: {
    family: 'fitness',
    label: 'Fitness & Training',
    variants: {
      gym: {
        id: 'gym',
        label: 'Strength & Conditioning',
        designLanguage: 'bold_mono',
        paletteOverride: {
          primary: '#84CC16',
          accent: '#84CC16',
          surface: '#09090B',
          text: '#FAFAFA',
          accentText: '#09090B',
          source: 'template',
        },
        heroPhotoQuery: 'athlete gym barbell workout moody lighting',
        galleryQueries: ['modern strength training gym', 'kettlebell fitness floor', 'group conditioning class'],
        sections: STANDARD_SECTIONS,
      },
      yoga: {
        id: 'yoga',
        label: 'Yoga & Pilates',
        designLanguage: 'warm_organic',
        paletteOverride: {
          primary: '#6B7F6E',
          accent: '#6B7F6E',
          surface: '#F7F5F0',
          text: '#1E241F',
          accentText: '#FFFFFF',
          source: 'template',
        },
        heroPhotoQuery: 'sunlit wooden yoga studio mats',
        galleryQueries: ['pilates reformer bright studio', 'morning meditation class', 'minimalist yoga room'],
        sections: STANDARD_SECTIONS,
      },
      personal: {
        id: 'personal',
        label: 'Personal Coaching',
        designLanguage: 'mesh_gradient',
        paletteOverride: {
          primary: '#3B82F6',
          accent: '#38BDF8',
          surface: '#0B1020',
          text: '#F8FAFC',
          accentText: '#090D16',
          source: 'template',
        },
        heroPhotoQuery: 'personal trainer coaching gym athlete',
        galleryQueries: ['athletic sprint training', 'private training studio', 'functional fitness weights'],
        sections: STANDARD_SECTIONS,
      },
    },
  },

  professional: {
    family: 'professional',
    label: 'Legal, Tax & Consulting',
    variants: {
      lawyer: {
        id: 'lawyer',
        label: 'Law Firm',
        designLanguage: 'minimal_lux',
        paletteOverride: {
          primary: '#1E3A5F',
          accent: '#1E3A5F',
          surface: '#FAF9F6',
          text: '#0F172A',
          accentText: '#FFFFFF',
          source: 'template',
        },
        heroPhotoQuery: 'classic architectural law office boardroom',
        galleryQueries: ['legal books office desk', 'modern executive conference room', 'attorney consultation meeting'],
        sections: STANDARD_SECTIONS,
      },
      accountant: {
        id: 'accountant',
        label: 'Accounting & Tax',
        designLanguage: 'minimal_lux',
        paletteOverride: {
          primary: '#166534',
          accent: '#166534',
          surface: '#FFFFFF',
          text: '#0F172A',
          accentText: '#FFFFFF',
          source: 'template',
        },
        heroPhotoQuery: 'clean modern financial office workspace',
        galleryQueries: ['financial advisor meeting desk', 'minimal office glass room', 'business planning documents'],
        sections: STANDARD_SECTIONS,
      },
      consultant: {
        id: 'consultant',
        label: 'Advisory & Strategy',
        designLanguage: 'mesh_gradient',
        paletteOverride: {
          primary: '#2563EB',
          accent: '#60A5FA',
          surface: '#0B1020',
          text: '#F8FAFC',
          accentText: '#FFFFFF',
          source: 'template',
        },
        heroPhotoQuery: 'modern glass architecture corporate studio',
        galleryQueries: ['executive strategy workshop', 'architectural office atrium', 'team consultation table'],
        sections: STANDARD_SECTIONS,
      },
    },
  },

  trades: {
    family: 'trades',
    label: 'Home Services & Trades',
    variants: {
      plumber: {
        id: 'plumber',
        label: 'Plumbing & Heating',
        designLanguage: 'bold_mono',
        paletteOverride: {
          primary: '#EA580C',
          accent: '#EA580C',
          surface: '#FFFFFF',
          text: '#0F172A',
          accentText: '#FFFFFF',
          source: 'template',
        },
        heroPhotoQuery: 'professional plumber technician modern bathroom',
        galleryQueries: ['copper plumbing installation clean', 'modern kitchen sink faucet', 'service van technician'],
        sections: [
          { id: 'emergency', type: 'emergency_banner', condition: 'hasPhone' },
          ...STANDARD_SECTIONS,
        ],
      },
      electrician: {
        id: 'electrician',
        label: 'Electrical Services',
        designLanguage: 'bold_mono',
        paletteOverride: {
          primary: '#EAB308',
          accent: '#EAB308',
          surface: '#09090B',
          text: '#FAFAFA',
          accentText: '#09090B',
          source: 'template',
        },
        heroPhotoQuery: 'licensed electrician inspecting electrical panel',
        galleryQueries: ['modern architectural lighting home', 'smart home electrical switch', 'clean breaker box wiring'],
        sections: [
          { id: 'emergency', type: 'emergency_banner', condition: 'hasPhone' },
          ...STANDARD_SECTIONS,
        ],
      },
      contractor: {
        id: 'contractor',
        label: 'Remodeling & Build',
        designLanguage: 'warm_organic',
        paletteOverride: {
          primary: '#9A5B25',
          accent: '#9A5B25',
          surface: '#FBF8F4',
          text: '#1C1917',
          accentText: '#FFFFFF',
          source: 'template',
        },
        heroPhotoQuery: 'modern kitchen renovation timber craftsmanship',
        galleryQueries: ['custom wood cabinetry interior', 'architectural home remodel', 'carpenter workshop craft'],
        sections: STANDARD_SECTIONS,
      },
    },
  },

  hospitality: {
    family: 'hospitality',
    label: 'Hotels & Stays',
    variants: {
      hotel: {
        id: 'hotel',
        label: 'Boutique Hotel',
        designLanguage: 'dark_editorial',
        paletteOverride: {
          primary: '#C8A45D',
          accent: '#C8A45D',
          surface: '#0A0A0A',
          text: '#F5F5F0',
          accentText: '#0A0A0A',
          source: 'template',
        },
        heroPhotoQuery: 'luxury boutique hotel suite evening lighting',
        galleryQueries: ['hotel lounge bar interior', 'marble hotel bathroom suite', 'rooftop terrace twilight'],
        sections: STANDARD_SECTIONS,
      },
      guesthouse: {
        id: 'guesthouse',
        label: 'Guesthouse & Inn',
        designLanguage: 'warm_organic',
        paletteOverride: {
          primary: '#A85538',
          accent: '#A85538',
          surface: '#FAF6F1',
          text: '#231A15',
          accentText: '#FFFFFF',
          source: 'template',
        },
        heroPhotoQuery: 'charming boutique guesthouse courtyard garden',
        galleryQueries: ['sunlit guest bedroom linen', 'garden breakfast terrace', 'warm hospitality lobby'],
        sections: STANDARD_SECTIONS,
      },
      bnb: {
        id: 'bnb',
        label: 'Bed & Breakfast',
        designLanguage: 'warm_organic',
        paletteOverride: {
          primary: '#7C624A',
          accent: '#7C624A',
          surface: '#F9F6F0',
          text: '#221C16',
          accentText: '#FFFFFF',
          source: 'template',
        },
        heroPhotoQuery: 'cozy bed and breakfast bedroom morning light',
        galleryQueries: ['homemade breakfast table coffee', 'country house living room', 'terrace garden view'],
        sections: STANDARD_SECTIONS,
      },
    },
  },

  creative: {
    family: 'creative',
    label: 'Creative & Studio',
    variants: {
      photographer: {
        id: 'photographer',
        label: 'Photography Studio',
        designLanguage: 'dark_editorial',
        paletteOverride: {
          primary: '#E5E5E5',
          accent: '#E5E5E5',
          surface: '#0A0A0A',
          text: '#F5F5F5',
          accentText: '#0A0A0A',
          source: 'template',
        },
        heroPhotoQuery: 'editorial portrait photography studio camera',
        galleryQueries: ['architectural monochrome photography', 'wedding editorial outdoor light', 'commercial studio lighting'],
        sections: STANDARD_SECTIONS,
      },
      designer: {
        id: 'designer',
        label: 'Design Studio',
        designLanguage: 'mesh_gradient',
        paletteOverride: {
          primary: '#6366F1',
          accent: '#EC4899',
          surface: '#0B1020',
          text: '#F8FAFC',
          accentText: '#FFFFFF',
          source: 'template',
        },
        heroPhotoQuery: 'creative design studio desk workspace',
        galleryQueries: ['editorial print typography layout', 'minimalist brand packaging', 'creative studio collaboration'],
        sections: STANDARD_SECTIONS,
      },
      agency: {
        id: 'agency',
        label: 'Creative Agency',
        designLanguage: 'bold_mono',
        paletteOverride: {
          primary: '#2563EB',
          accent: '#2563EB',
          surface: '#FFFFFF',
          text: '#09090B',
          accentText: '#FFFFFF',
          source: 'template',
        },
        heroPhotoQuery: 'modern creative agency studio loft',
        galleryQueries: ['team workshop whiteboard studio', 'product design showcase', 'architectural office loft'],
        sections: STANDARD_SECTIONS,
      },
    },
  },

  generic: {
    family: 'generic',
    label: 'Local Business',
    variants: {
      minimal: {
        id: 'minimal',
        label: 'Clean Minimal',
        designLanguage: 'minimal_lux',
        paletteOverride: {
          primary: '#2563EB',
          accent: '#2563EB',
          surface: '#FFFFFF',
          text: '#0F172A',
          accentText: '#FFFFFF',
          source: 'template',
        },
        heroPhotoQuery: 'modern local business storefront bright',
        galleryQueries: ['clean modern customer counter', 'friendly local business interior', 'organized studio workspace'],
        sections: STANDARD_SECTIONS,
      },
      bold: {
        id: 'bold',
        label: 'Bold Contrast',
        designLanguage: 'bold_mono',
        paletteOverride: {
          primary: '#2563EB',
          accent: '#2563EB',
          surface: '#FFFFFF',
          text: '#09090B',
          accentText: '#FFFFFF',
          source: 'template',
        },
        heroPhotoQuery: 'modern workshop studio interior crisp',
        galleryQueries: ['architectural retail space', 'clean service desk', 'craftsman detail'],
        sections: STANDARD_SECTIONS,
      },
      warm: {
        id: 'warm',
        label: 'Warm Local',
        designLanguage: 'warm_organic',
        paletteOverride: {
          primary: '#8C583A',
          accent: '#8C583A',
          surface: '#FAF7F2',
          text: '#1F1A17',
          accentText: '#FFFFFF',
          source: 'template',
        },
        heroPhotoQuery: 'welcoming boutique shop interior natural light',
        galleryQueries: ['warm local shop display', 'customer service counter', 'artisan products shelf'],
        sections: STANDARD_SECTIONS,
      },
      neo_brutal: {
        id: 'neo_brutal',
        label: 'Neo-Brutal Pop (Emerald & Yellow)',
        designLanguage: 'neo_brutal',
        paletteOverride: {
          primary: '#04170F',
          accent: '#FFD400',
          surface: '#FFFDF2',
          text: '#04170F',
          accentText: '#04170F',
          source: 'template',
        },
        heroPhotoQuery: 'modern bold local brand storefront vibrant lighting',
        galleryQueries: ['vibrant modern shop counter', 'energetic service team', 'high contrast product display'],
        sections: STANDARD_SECTIONS,
      },
    },
  },
};

export function categoryToTemplate(
  category: string,
  osmTags?: Record<string, string>
): { family: TemplateFamilyId; variant: string } {
  const c = category.toLowerCase();
  const cuisine = (osmTags?.cuisine || '').toLowerCase();
  const price = (osmTags?.price_range || '').toLowerCase();

  if (c.includes('bakery') || c.includes('pastry')) {
    return { family: 'cafe_bakery', variant: 'artisan' };
  }
  if (c.includes('cafe') || c.includes('coffee') || c.includes('tea')) {
    return {
      family: 'cafe_bakery',
      variant: c.includes('specialty') || c.includes('modern') ? 'modern' : 'cozy',
    };
  }
  if (c.includes('restaurant') || c.includes('bistro') || c.includes('pub') || c.includes('bar')) {
    if (price.includes('$$$') || cuisine.includes('french') || cuisine.includes('fine')) {
      return { family: 'restaurant', variant: 'fine_dining' };
    }
    if (c.includes('fast_food') || cuisine.includes('burger') || cuisine.includes('pizza')) {
      return { family: 'restaurant', variant: 'fast_casual' };
    }
    return { family: 'restaurant', variant: 'casual' };
  }
  if (c.includes('dentist') || c.includes('dental')) {
    return { family: 'health', variant: 'dental' };
  }
  if (c.includes('clinic') || c.includes('doctor') || c.includes('medical') || c.includes('pharmacy') || c.includes('vet')) {
    return { family: 'health', variant: 'medical' };
  }
  if (c.includes('wellness') || c.includes('physio') || c.includes('chiro')) {
    return { family: 'health', variant: 'wellness' };
  }
  if (c.includes('barber')) {
    return { family: 'beauty', variant: 'barber' };
  }
  if (c.includes('spa') || c.includes('massage')) {
    return { family: 'beauty', variant: 'spa' };
  }
  if (c.includes('hair') || c.includes('salon') || c.includes('beauty')) {
    return { family: 'beauty', variant: 'salon' };
  }
  if (c.includes('yoga') || c.includes('pilates')) {
    return { family: 'fitness', variant: 'yoga' };
  }
  if (c.includes('personal') || c.includes('coach')) {
    return { family: 'fitness', variant: 'personal' };
  }
  if (c.includes('gym') || c.includes('fitness')) {
    return { family: 'fitness', variant: 'gym' };
  }
  if (c.includes('lawyer') || c.includes('attorney') || c.includes('notary') || c.includes('legal')) {
    return { family: 'professional', variant: 'lawyer' };
  }
  if (c.includes('accountant') || c.includes('tax') || c.includes('bookkeep')) {
    return { family: 'professional', variant: 'accountant' };
  }
  if (c.includes('consult') || c.includes('real_estate') || c.includes('insurance')) {
    return { family: 'professional', variant: 'consultant' };
  }
  if (c.includes('plumb')) {
    return { family: 'trades', variant: 'plumber' };
  }
  if (c.includes('electric')) {
    return { family: 'trades', variant: 'electrician' };
  }
  if (c.includes('carpenter') || c.includes('contractor') || c.includes('roofer') || c.includes('builder') || c.includes('hvac')) {
    return { family: 'trades', variant: 'contractor' };
  }
  if (c.includes('hotel') || c.includes('resort')) {
    return { family: 'hospitality', variant: 'hotel' };
  }
  if (c.includes('guest_house') || c.includes('guesthouse')) {
    return { family: 'hospitality', variant: 'guesthouse' };
  }
  if (c.includes('bnb') || c.includes('bed_and_breakfast') || c.includes('hostel')) {
    return { family: 'hospitality', variant: 'bnb' };
  }
  if (c.includes('photo')) {
    return { family: 'creative', variant: 'photographer' };
  }
  if (c.includes('design') || c.includes('architect')) {
    return { family: 'creative', variant: 'designer' };
  }
  if (c.includes('agency') || c.includes('studio')) {
    return { family: 'creative', variant: 'agency' };
  }

  return { family: 'generic', variant: 'minimal' };
}
