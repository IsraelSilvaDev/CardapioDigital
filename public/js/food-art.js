import { escapeHtml } from './format.js';

const ART_STYLES = {
  burger: {
    bg: 'linear-gradient(135deg, #FDE8D7 0%, #F7C59F 100%)',
    svg: `
      <circle cx="60" cy="62" r="40" fill="#FFF7EE" opacity="0.7"/>
      <path d="M26 52 C26 32, 94 32, 94 52 Z" fill="#D97724"/>
      <ellipse cx="44" cy="41" rx="2.5" ry="1.4" fill="#FFF3D6" transform="rotate(-15 44 41)"/>
      <ellipse cx="61" cy="37" rx="2.5" ry="1.4" fill="#FFF3D6"/>
      <ellipse cx="76" cy="43" rx="2.5" ry="1.4" fill="#FFF3D6" transform="rotate(15 76 43)"/>
      <path d="M24 55 Q34 50 44 55 T64 55 T84 55 T96 55 L94 61 L26 61 Z" fill="#4D9051"/>
      <path d="M27 60 L93 60 L86 69 L72 62 L58 70 L42 62 L27 66 Z" fill="#FBBF24"/>
      <rect x="25" y="64" width="70" height="12" rx="6" fill="#5C2D18"/>
      <path d="M27 77 L93 77 C93 87, 86 90, 60 90 C34 90, 27 87, 27 77 Z" fill="#C96A1B"/>
    `
  },
  bruschetta: {
    bg: 'linear-gradient(135deg, #FCE7D6 0%, #F3B89A 100%)',
    svg: `
      <circle cx="60" cy="60" r="42" fill="#FFF8F0" opacity="0.75"/>
      <ellipse cx="60" cy="68" rx="38" ry="18" fill="#D99B52"/>
      <ellipse cx="60" cy="64" rx="34" ry="14" fill="#F5D7A1"/>
      <circle cx="44" cy="60" r="7" fill="#D9381E"/>
      <circle cx="62" cy="57" r="8" fill="#FFFFFF"/>
      <circle cx="77" cy="62" r="6.5" fill="#C8321A"/>
      <circle cx="53" cy="67" r="5" fill="#E63946"/>
      <path d="M58 51 C52 44, 62 40, 64 49 C69 42, 76 48, 66 53 Z" fill="#2D6A4F"/>
    `
  },
  fries: {
    bg: 'linear-gradient(135deg, #FEF3C7 0%, #FCD34D 100%)',
    svg: `
      <circle cx="60" cy="60" r="40" fill="#FFFDF5" opacity="0.7"/>
      <rect x="38" y="28" width="7" height="36" rx="3" fill="#EAB308" transform="rotate(-10 41 46)"/>
      <rect x="49" y="22" width="7" height="40" rx="3" fill="#F59E0B" transform="rotate(-3 52 42)"/>
      <rect x="61" y="20" width="7" height="42" rx="3" fill="#FBBF24"/>
      <rect x="72" y="26" width="7" height="38" rx="3" fill="#EAB308" transform="rotate(9 75 45)"/>
      <path d="M32 54 L88 54 L80 92 C79 95, 41 95, 40 92 Z" fill="#C84B31"/>
      <circle cx="78" cy="78" r="10" fill="#FFFBEB" stroke="#E5E7EB" stroke-width="2"/>
      <circle cx="78" cy="78" r="6" fill="#FDE68A"/>
    `
  },
  steak: {
    bg: 'linear-gradient(135deg, #F5D5CB 0%, #E29578 100%)',
    svg: `
      <circle cx="60" cy="60" r="42" fill="#FFF6F2" opacity="0.8"/>
      <path d="M28 58 C24 44, 42 34, 65 36 C88 38, 96 52, 88 68 C80 82, 40 84, 30 70 Z" fill="#6F2B1E"/>
      <path d="M35 58 C34 48, 48 41, 64 43 C80 44, 86 54, 80 64 C74 74, 44 75, 36 66 Z" fill="#9B3B28"/>
      <line x1="42" y1="48" x2="54" y2="68" stroke="#4A1A11" stroke-width="3" stroke-linecap="round"/>
      <line x1="56" y1="45" x2="68" y2="67" stroke="#4A1A11" stroke-width="3" stroke-linecap="round"/>
      <line x1="70" y1="47" x2="78" y2="61" stroke="#4A1A11" stroke-width="3" stroke-linecap="round"/>
      <circle cx="58" cy="56" r="6" fill="#FDE047" opacity="0.9"/>
      <path d="M56 54 Q62 49 65 56" stroke="#2D6A4F" stroke-width="2" fill="none"/>
    `
  },
  pasta: {
    bg: 'linear-gradient(135deg, #FDE2CE 0%, #F4A261 100%)',
    svg: `
      <circle cx="60" cy="60" r="42" fill="#FFFFFF" opacity="0.88"/>
      <circle cx="60" cy="60" r="34" fill="#FFF7ED" stroke="#E7DFD5" stroke-width="2"/>
      <path d="M34 62 Q48 42 62 58 T86 58" stroke="#D97706" stroke-width="7" fill="none" stroke-linecap="round"/>
      <path d="M38 70 Q54 50 68 68 T84 64" stroke="#F59E0B" stroke-width="6" fill="none" stroke-linecap="round"/>
      <circle cx="52" cy="54" r="6" fill="#C84B31"/>
      <circle cx="68" cy="57" r="5" fill="#B91C1C"/>
      <circle cx="60" cy="66" r="4" fill="#FFFFFF"/>
      <path d="M56 46 C55 40, 64 40, 63 47 Z" fill="#2D6A4F"/>
    `
  },
  bowl: {
    bg: 'linear-gradient(135deg, #DCFCE7 0%, #86EFAC 100%)',
    svg: `
      <circle cx="60" cy="60" r="42" fill="#FFFFFF" opacity="0.82"/>
      <circle cx="60" cy="58" r="33" fill="#1F2937"/>
      <circle cx="60" cy="58" r="28" fill="#F9FAFB"/>
      <path d="M36 56 A24 24 0 0 1 60 34 L60 58 Z" fill="#FB923C"/>
      <path d="M60 34 A24 24 0 0 1 84 56 L60 58 Z" fill="#4ADE80"/>
      <path d="M84 56 A24 24 0 0 1 60 82 L60 58 Z" fill="#FACC15"/>
      <path d="M60 82 A24 24 0 0 1 36 56 L60 58 Z" fill="#F87171"/>
      <circle cx="60" cy="58" r="7" fill="#FFFFFF"/>
    `
  },
  drink: {
    bg: 'linear-gradient(135deg, #FFE4E6 0%, #FDA4AF 100%)',
    svg: `
      <circle cx="60" cy="60" r="40" fill="#FFF8F9" opacity="0.72"/>
      <line x1="68" y1="22" x2="58" y2="54" stroke="#1F1A17" stroke-width="3.5" stroke-linecap="round"/>
      <path d="M40 38 L80 38 L73 92 C72 95, 48 95, 47 92 Z" fill="#FB7185" opacity="0.88"/>
      <path d="M42 46 L78 46 L73 92 C72 95, 48 95, 47 92 Z" fill="#F97316" opacity="0.78"/>
      <rect x="49" y="52" width="10" height="10" rx="2" fill="#FFFFFF" opacity="0.65"/>
      <rect x="61" y="60" width="9" height="9" rx="2" fill="#FFFFFF" opacity="0.65"/>
      <circle cx="77" cy="39" r="9" fill="#FBBF24"/>
      <path d="M52 36 C48 28, 56 26, 57 35 Z" fill="#2D6A4F"/>
    `
  },
  juice: {
    bg: 'linear-gradient(135deg, #FEF08A 0%, #F59E0B 100%)',
    svg: `
      <circle cx="60" cy="60" r="40" fill="#FFFBEB" opacity="0.75"/>
      <line x1="66" y1="20" x2="58" y2="50" stroke="#2D6A4F" stroke-width="3.5" stroke-linecap="round"/>
      <path d="M41 38 L79 38 L74 92 C73 95, 47 95, 46 92 Z" fill="#FBBF24"/>
      <path d="M43 52 L77 52 L74 92 C73 95, 47 95, 46 92 Z" fill="#F59E0B"/>
      <circle cx="54" cy="64" r="2.2" fill="#451A03"/>
      <circle cx="65" cy="70" r="2.2" fill="#451A03"/>
      <circle cx="58" cy="78" r="2.2" fill="#451A03"/>
      <path d="M49 36 C43 28, 54 24, 56 36 Z" fill="#16A34A"/>
    `
  },
  dessert: {
    bg: 'linear-gradient(135deg, #FDE68A 0%, #D97706 100%)',
    svg: `
      <circle cx="60" cy="64" r="40" fill="#FFFDF7" opacity="0.82"/>
      <ellipse cx="60" cy="82" rx="34" ry="9" fill="#E5E7EB"/>
      <path d="M35 79 L43 44 C44 40, 76 40, 77 44 L85 79 Z" fill="#FCD34D"/>
      <path d="M43 44 C44 39, 76 39, 77 44 C78 49, 72 52, 68 50 C64 48, 62 55, 58 53 C53 50, 49 54, 44 50 Z" fill="#92400E"/>
      <ellipse cx="60" cy="43" rx="16" ry="4" fill="#B45309"/>
    `
  },
  cake: {
    bg: 'linear-gradient(135deg, #E7D4C0 0%, #A98467 100%)',
    svg: `
      <circle cx="60" cy="62" r="40" fill="#FFF9F5" opacity="0.82"/>
      <ellipse cx="60" cy="82" rx="34" ry="8" fill="#E5E7EB"/>
      <path d="M32 76 L88 76 L88 54 L34 42 Z" fill="#432818"/>
      <path d="M32 76 L88 76 L88 67 L32 67 Z" fill="#6F4E37"/>
      <path d="M34 42 L88 54 L88 47 L37 36 Z" fill="#2A160C"/>
      <circle cx="52" cy="39" r="5" fill="#DC2626"/>
    `
  }
};

export function renderFoodVisual(item, className = 'food-art') {
  const url = String(item.image_url || '').trim();
  const isSafeUrl =
    (url.startsWith('/') && !url.startsWith('//')) ||
    /^https?:\/\//i.test(url);
  if (url && isSafeUrl) {
    return `<div class="${className} has-photo"><img src="${escapeHtml(url)}" alt="${escapeHtml(item.name)}" loading="lazy"/></div>`;
  }
  const style = ART_STYLES[item.image_key] || ART_STYLES.burger;
  return `
    <div class="${className}" style="background:${style.bg}">
      <svg viewBox="0 0 120 120" aria-hidden="true">${style.svg}</svg>
    </div>
  `;
}

export const AVAILABLE_ART_KEYS = [
  { key: 'burger', label: 'Hambúrguer / Sanduíche' },
  { key: 'bruschetta', label: 'Entrada / Bruschetta' },
  { key: 'fries', label: 'Porção / Fritas' },
  { key: 'steak', label: 'Carne / Grelhado' },
  { key: 'pasta', label: 'Massa / Ragu' },
  { key: 'bowl', label: 'Bowl / Poke / Salada' },
  { key: 'drink', label: 'Drink / Soda / Água' },
  { key: 'juice', label: 'Suco Natural' },
  { key: 'dessert', label: 'Pudim / Sobremesa' },
  { key: 'cake', label: 'Torta / Bolo' }
];
