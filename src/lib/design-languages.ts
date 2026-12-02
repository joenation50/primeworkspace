import type { DesignLanguageId } from './types';

export interface DesignLanguageSpec {
  id: DesignLanguageId;
  name: string;
  description: string;
  supportsBrandPalette: boolean;
  isDark: boolean;
  elevationMode: 'flat' | 'glass' | 'neumorph';
  fontPair: {
    heading: string;
    body: string;
    googleFontsQuery: string;
  };
  motion: string;
  cssRecipes: {
    surface: string;
    card: string;
    button: string;
    hero: string;
    section: string;
    heading: string;
    body: string;
    radius: string;
  };
}

export const DESIGN_LANGUAGES: Record<DesignLanguageId, DesignLanguageSpec> = {
  minimal_lux: {
    id: 'minimal_lux',
    name: 'Minimal Lux',
    description: 'Clean white canvas, generous whitespace, 1px hairline borders, solid pill CTAs.',
    supportsBrandPalette: true,
    isDark: false,
    elevationMode: 'flat',
    fontPair: {
      heading: "'Plus Jakarta Sans', system-ui, sans-serif",
      body: "'DM Sans', system-ui, sans-serif",
      googleFontsQuery:
        'family=Plus+Jakarta+Sans:wght@500;600;700;800&family=DM+Sans:wght@400;500;600',
    },
    motion: '400ms ease-out',
    cssRecipes: {
      surface: 'background: var(--bg); color: var(--text);',
      card: 'background: var(--surface); border: 1px solid rgba(15, 23, 42, 0.08); border-radius: 20px; box-shadow: none;',
      button:
        'background: var(--accent); color: var(--accent-text); border-radius: 9999px; padding: 14px 28px; font-weight: 600;',
      hero: 'padding: 5rem 0 4rem;',
      section: 'padding: 4.5rem 0;',
      heading: 'font-size: clamp(2.5rem, 5vw, 4.25rem); line-height: 1.08; letter-spacing: -0.03em; font-weight: 700;',
      body: 'font-size: 1rem; line-height: 1.7;',
      radius: '20px',
    },
  },
  mesh_gradient: {
    id: 'mesh_gradient',
    name: 'Mesh Gradient',
    description: 'Layered radial mesh backdrop with frosted glassmorphism cards and crisp geometry.',
    supportsBrandPalette: true,
    isDark: true,
    elevationMode: 'glass',
    fontPair: {
      heading: "'Outfit', system-ui, sans-serif",
      body: "'DM Sans', system-ui, sans-serif",
      googleFontsQuery:
        'family=Outfit:wght@500;600;700;800&family=DM+Sans:wght@400;500;600',
    },
    motion: '600ms cubic-bezier(.22, 1, .36, 1)',
    cssRecipes: {
      surface:
        'background: #0B1020; color: #F8FAFC; background-image: radial-gradient(at 15% 15%, var(--mesh-1) 0px, transparent 55%), radial-gradient(at 85% 20%, var(--mesh-2) 0px, transparent 50%), radial-gradient(at 50% 85%, var(--mesh-3) 0px, transparent 60%);',
      card: 'background: rgba(255, 255, 255, 0.08); backdrop-filter: blur(24px); -webkit-backdrop-filter: blur(24px); border: 1px solid rgba(255, 255, 255, 0.15); border-radius: 24px;',
      button:
        'background: var(--accent); color: var(--accent-text); border-radius: 14px; padding: 14px 28px; font-weight: 600;',
      hero: 'padding: 6rem 0 4.5rem;',
      section: 'padding: 4.5rem 0;',
      heading: 'font-size: clamp(2.4rem, 5vw, 4.2rem); line-height: 1.06; letter-spacing: -0.025em; font-weight: 700;',
      body: 'font-size: 1rem; line-height: 1.65;',
      radius: '24px',
    },
  },
  warm_organic: {
    id: 'warm_organic',
    name: 'Warm Organic',
    description: 'Warm tinted off-white surfaces, editorial serif headlines, soft tactile depth.',
    supportsBrandPalette: true,
    isDark: false,
    elevationMode: 'neumorph',
    fontPair: {
      heading: "'Fraunces', Georgia, serif",
      body: "'Plus Jakarta Sans', system-ui, sans-serif",
      googleFontsQuery:
        'family=Fraunces:opsz,wght@9..144,500;9..144,700&family=Plus+Jakarta+Sans:wght@400;500;600',
    },
    motion: '500ms ease-out',
    cssRecipes: {
      surface: 'background: var(--bg); color: var(--text);',
      card: 'background: var(--bg); border: none; border-radius: 28px; box-shadow: 8px 8px 24px rgba(0, 0, 0, 0.06), -8px -8px 24px rgba(255, 255, 255, 0.9);',
      button:
        'background: var(--accent); color: var(--accent-text); border-radius: 9999px; padding: 14px 28px; font-weight: 600; box-shadow: inset 0 1px 0 rgba(255,255,255,0.25);',
      hero: 'padding: 5rem 0 4rem;',
      section: 'padding: 4.5rem 0;',
      heading: 'font-size: clamp(2.4rem, 4.8vw, 4rem); line-height: 1.1; font-weight: 600;',
      body: 'font-size: 1.02rem; line-height: 1.7;',
      radius: '28px',
    },
  },
  dark_editorial: {
    id: 'dark_editorial',
    name: 'Dark Editorial',
    description: 'Deep #0A0A0A obsidian background, ivory typography, dramatic serif display.',
    supportsBrandPalette: true,
    isDark: true,
    elevationMode: 'flat',
    fontPair: {
      heading: "'Playfair Display', Georgia, serif",
      body: "'DM Sans', system-ui, sans-serif",
      googleFontsQuery:
        'family=Playfair+Display:ital,wght@0,500;0,700;1,500&family=DM+Sans:wght@400;500;600',
    },
    motion: '800ms cubic-bezier(.22, 1, .36, 1)',
    cssRecipes: {
      surface: 'background: #0A0A0A; color: #F5F5F0;',
      card: 'background: transparent; border: 1px solid rgba(255, 255, 255, 0.14); border-radius: 4px;',
      button:
        'background: var(--accent); color: var(--accent-text); border-radius: 2px; padding: 14px 30px; font-weight: 600; letter-spacing: 0.04em;',
      hero: 'padding: 6rem 0 4.5rem;',
      section: 'padding: 5rem 0;',
      heading: 'font-size: clamp(2.6rem, 5.5vw, 4.75rem); line-height: 1.04; font-weight: 600;',
      body: 'font-size: 1rem; line-height: 1.7; letter-spacing: 0.01em;',
      radius: '4px',
    },
  },
  bold_mono: {
    id: 'bold_mono',
    name: 'Bold Mono',
    description: 'High-contrast brutalist monochrome, massive display type, thick 2px borders.',
    supportsBrandPalette: false,
    isDark: false,
    elevationMode: 'flat',
    fontPair: {
      heading: "'Bricolage Grotesque', system-ui, sans-serif",
      body: "'DM Sans', system-ui, sans-serif",
      googleFontsQuery:
        'family=Bricolage+Grotesque:wght@600;700;800&family=DM+Sans:wght@400;500;700',
    },
    motion: '250ms cubic-bezier(.16, 1, .3, 1)',
    cssRecipes: {
      surface: 'background: var(--bg); color: var(--text);',
      card: 'background: var(--surface); border: 2px solid var(--text); border-radius: 4px; box-shadow: none;',
      button:
        'background: var(--accent); color: var(--accent-text); border: 2px solid var(--text); border-radius: 4px; padding: 14px 28px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em;',
      hero: 'padding: 4.5rem 0 3.5rem;',
      section: 'padding: 4rem 0;',
      heading: 'font-size: clamp(2.8rem, 6.2vw, 5.25rem); line-height: 0.98; letter-spacing: -0.03em; font-weight: 800;',
      body: 'font-size: 1rem; line-height: 1.6;',
      radius: '4px',
    },
  },
  soft_neumorph: {
    id: 'soft_neumorph',
    name: 'Soft Neumorph',
    description: 'Extruded calm surfaces tailored for wellness, spa, and holistic practices.',
    supportsBrandPalette: true,
    isDark: false,
    elevationMode: 'neumorph',
    fontPair: {
      heading: "'Nunito', system-ui, sans-serif",
      body: "'DM Sans', system-ui, sans-serif",
      googleFontsQuery:
        'family=Nunito:wght@600;700;800&family=DM+Sans:wght@400;500;600',
    },
    motion: '350ms ease-in-out',
    cssRecipes: {
      surface: 'background: var(--bg); color: var(--text);',
      card: 'background: var(--bg); border: none; border-radius: 32px; box-shadow: 12px 12px 24px rgba(0, 0, 0, 0.09), -12px -12px 24px rgba(255, 255, 255, 0.85);',
      button:
        'background: var(--bg); color: var(--text); border-radius: 9999px; padding: 14px 28px; font-weight: 700; box-shadow: 6px 6px 14px rgba(0,0,0,0.09), -6px -6px 14px rgba(255,255,255,0.85);',
      hero: 'padding: 5rem 0 4rem;',
      section: 'padding: 4.5rem 0;',
      heading: 'font-size: clamp(2.25rem, 4.5vw, 3.75rem); line-height: 1.12; font-weight: 700;',
      body: 'font-size: 1rem; line-height: 1.7;',
      radius: '32px',
    },
  },
  neo_brutal: {
    id: 'neo_brutal',
    name: 'Neo-Brutal Pop',
    description: 'Deep emerald & electric yellow blocks, bold condensed Anton type, 3px ink frames & offset shadows.',
    supportsBrandPalette: false,
    isDark: false,
    elevationMode: 'flat',
    fontPair: {
      heading: "'Anton', Impact, sans-serif",
      body: "'Plus Jakarta Sans', system-ui, sans-serif",
      googleFontsQuery:
        'family=Anton&family=Plus+Jakarta+Sans:wght@400;500;600;700;800',
    },
    motion: '180ms cubic-bezier(.16, 1, .3, 1)',
    cssRecipes: {
      surface:
        'background-color: #FFFDF2; color: #04170F; background-image: linear-gradient(to right, rgba(4,23,15,0.05) 1px, transparent 1px), linear-gradient(to bottom, rgba(4,23,15,0.05) 1px, transparent 1px); background-size: 32px 32px;',
      card: 'background: #FFFFFF; border: 3px solid #000000; border-radius: 12px; box-shadow: 6px 6px 0 #000000;',
      button:
        'background: #FFD400; color: #04170F; border: 3px solid #000000; border-radius: 10px; padding: 14px 26px; font-weight: 800; box-shadow: 5px 5px 0 #000000;',
      hero: 'padding: 4.5rem 0 3.75rem;',
      section: 'padding: 4.25rem 0;',
      heading: 'font-size: clamp(2.7rem, 6vw, 4.9rem); line-height: 0.96; letter-spacing: 0.01em; font-weight: 400; text-transform: uppercase;',
      body: 'font-size: 1rem; line-height: 1.65;',
      radius: '12px',
    },
  },
};
