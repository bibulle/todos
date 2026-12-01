// Icônes « plan technique » de l'ancien dashboard (tracés SVG 48×48, trait seul).

/** Minuscule et sans accents, comme côté serveur. */
export function norm(s: string): string {
  return s.trim().normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}

const ICONS: Record<string, string> = {
  satisfactory:
    '<rect x="6" y="20" width="36" height="16" rx="1"/><line x1="6" y1="28" x2="42" y2="28"/><circle cx="13" cy="36" r="3"/><circle cx="35" cy="36" r="3"/><path d="M14 20 L14 12 L24 12 L24 20"/><line x1="18" y1="12" x2="18" y2="6"/>',
  electronique:
    '<line x1="4" y1="24" x2="14" y2="24"/><path d="M14 24 L17 17 L23 31 L29 17 L32 24"/><line x1="32" y1="24" x2="44" y2="24"/><circle cx="38" cy="14" r="3"/><circle cx="38" cy="34" r="3"/>',
  'home assistant':
    '<path d="M6 24 L24 8 L42 24"/><path d="M11 21 L11 40 L37 40 L37 21"/><rect x="20" y="27" width="8" height="13"/><line x1="22" y1="31" x2="26" y2="31"/>',
  bricolage:
    '<rect x="6" y="6" width="16" height="11" rx="2" transform="rotate(-45 14 11.5)"/><line x1="22" y1="20" x2="40" y2="38" stroke-width="2.4"/>',
};

/** Nom d'icône Material (ligature : minuscules, chiffres, « _ »), ex. « electrical_services ». */
export function isMaterialIconName(icon: string): boolean {
  return /^[a-z][a-z0-9_]{1,40}$/.test(icon.trim());
}

export type ModuleIconView =
  | { kind: 'material'; name: string }
  | { kind: 'svg'; svg: string }
  | { kind: 'emoji'; text: string };

/**
 * Ce qu'affiche un panneau, par ordre de priorité :
 * 1. le champ « icône » contient un nom d'icône Material → cette icône ;
 * 2. le module porte un nom connu → pictogramme au trait de l'ancien dashboard ;
 * 3. sinon le champ « icône » tel quel (emoji).
 */
export function moduleIconView(name: string, icon: string): ModuleIconView {
  if (isMaterialIconName(icon)) return { kind: 'material', name: icon.trim() };
  const svg = moduleIcon(name);
  if (svg) return { kind: 'svg', svg };
  return { kind: 'emoji', text: icon || '📁' };
}

/** Quelques icônes Material proposées dans la fenêtre du module. */
export const MATERIAL_SUGGESTIONS = [
  'electrical_services', 'memory', 'cable', 'bolt', 'developer_board',
  'home', 'cottage', 'sensors', 'lightbulb', 'thermostat',
  'construction', 'handyman', 'carpenter', 'hardware', 'build',
  'pool', 'yard', 'park', 'directions_car', 'kitchen', 'factory', 'sports_esports', 'golf_course', 'photo_library',
];

/** Tracé SVG pour un module connu, sinon null (on affiche alors son emoji). */
export function moduleIcon(name: string): string | null {
  return ICONS[norm(name)] ?? null;
}

/** Descriptions par défaut reprises de l'ancien dashboard, si le module n'en a pas. */
const DESCRIPTIONS: Record<string, string> = {
  satisfactory: "Plans d'usines, chaînes de production, idées d'optimisation.",
  electronique: 'Schémas, diagnostics, composants, projets ESP32 / DIY.',
  'home assistant': 'Automatisations, ESPHome, abri piscine, capteurs, configs.',
  bricolage: 'Travaux maison, outillage, petites réparations.',
};

export function moduleDescription(name: string, description: string): string {
  return description || DESCRIPTIONS[norm(name)] || '';
}
