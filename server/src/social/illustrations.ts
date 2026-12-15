import { C } from "./brand.ts";

// Line drawings of the budget cards, drawn by hand for Hemiscope: no person,
// no face, no party or institution symbol, no AI. The brand icons' grammar:
// round stroke in the theme's text colour (`ink`), light fills (`paper`) for
// volume, and exactly one touch of Surligneur per drawing. Box of 160 × 160,
// stroke of 6 units.

const euro = (cx: number, cy: number, r: number, ink: string, sw: number) => {
  const at = (deg: number) => [cx + r * Math.cos((deg * Math.PI) / 180), cy + r * Math.sin((deg * Math.PI) / 180)];
  const [x1, y1] = at(-48);
  const [x2, y2] = at(48);
  return `<path d="M${x1} ${y1} A${r} ${r} 0 1 0 ${x2} ${y2}" fill="none" stroke="${ink}" stroke-width="${sw}"/>`
    + `<path d="M${cx - r * 1.25} ${cy - r * 0.26} H${cx + r * 0.25} M${cx - r * 1.25} ${cy + r * 0.26} H${cx + r * 0.1}" stroke="${ink}" stroke-width="${sw}"/>`;
};

export const DRAWINGS = {
  // Taxes: a shopping trolley (VAT is paid on every purchase).
  caddie: (ink: string, paper: string) =>
    `<rect x="62" y="22" width="26" height="34" rx="4" fill="${C.surligneur}" stroke="${ink}"/>`
    + `<circle cx="112" cy="38" r="15" fill="${paper}" stroke="${ink}"/>`
    + `<path d="M12 30 H32 L50 106 H130" fill="none" stroke="${ink}"/>`
    + `<path d="M38 50 H148 L136 92 H48 Z" fill="${paper}" stroke="${ink}"/>`
    + `<path d="M43 71 H142 M80 50 V92 M110 50 V92" stroke="${ink}"/>`
    + `<circle cx="62" cy="128" r="10" fill="${paper}" stroke="${ink}"/><circle cx="120" cy="128" r="10" fill="${paper}" stroke="${ink}"/>`,
  // Social contributions: a payslip, the contributions line highlighted.
  paie: (ink: string, paper: string) =>
    `<rect x="32" y="12" width="96" height="134" rx="10" fill="${paper}" stroke="${ink}"/>`
    + `<path d="M50 34 H92" stroke="${ink}"/>`
    + `<path d="M50 58 H86 M100 58 H110 M50 76 H86 M100 76 H110" stroke="${ink}"/>`
    + `<rect x="42" y="88" width="76" height="22" rx="5" fill="${C.surligneur}"/>`
    + `<path d="M50 99 H86 M100 99 H110" stroke="${C.nuit}"/>`
    + `<path d="M50 126 H72" stroke="${ink}"/>` + euro(104, 126, 10, ink, 6),
  // Sales of goods and services: a canteen tray.
  cantine: (ink: string, paper: string) =>
    `<path d="M50 44 q8 -10 0 -20 M66 44 q8 -10 0 -20" fill="none" stroke="${ink}"/>`
    + `<rect x="10" y="54" width="140" height="88" rx="14" fill="${paper}" stroke="${ink}"/>`
    + `<circle cx="60" cy="98" r="28" fill="none" stroke="${ink}"/>`
    + `<circle cx="60" cy="98" r="15" fill="${C.surligneur}" stroke="${ink}"/>`
    + `<path d="M106 72 H128 L125 100 H109 Z" fill="none" stroke="${ink}"/>`
    + `<path d="M104 120 H132" stroke="${ink}"/>`,
  // Property income: a building (rents, holdings).
  immeuble: (ink: string, paper: string) =>
    `<rect x="98" y="58" width="46" height="86" rx="4" fill="${paper}" stroke="${ink}"/>`
    + `<path d="M112 78 H130 M112 98 H130 M112 118 H130" stroke="${ink}"/>`
    + `<rect x="26" y="18" width="80" height="126" rx="4" fill="${paper}" stroke="${ink}"/>`
    + `<rect x="40" y="34" width="16" height="16" rx="3" fill="none" stroke="${ink}"/><rect x="76" y="34" width="16" height="16" rx="3" fill="${C.surligneur}" stroke="${ink}"/>`
    + `<rect x="40" y="62" width="16" height="16" rx="3" fill="none" stroke="${ink}"/><rect x="76" y="62" width="16" height="16" rx="3" fill="none" stroke="${ink}"/>`
    + `<rect x="40" y="90" width="16" height="16" rx="3" fill="none" stroke="${ink}"/><rect x="76" y="90" width="16" height="16" rx="3" fill="none" stroke="${ink}"/>`
    + `<path d="M58 144 V120 H74 V144" fill="none" stroke="${ink}"/><path d="M10 144 H150" stroke="${ink}"/>`,
  // Other revenue: an envelope and a coin (EU funds, fines, transfers received).
  enveloppe: (ink: string, paper: string) =>
    `<rect x="14" y="50" width="122" height="86" rx="10" fill="${paper}" stroke="${ink}"/>`
    + `<path d="M16 58 L75 100 L134 58" fill="none" stroke="${ink}"/>`
    + `<circle cx="124" cy="48" r="24" fill="${C.surligneur}" stroke="${ink}"/>` + euro(127, 48, 11, C.nuit, 5),
  // Borrowing: a coin, and the arrow of repayment.
  emprunt: (ink: string, _paper: string) =>
    `<circle cx="66" cy="88" r="46" fill="${C.surligneur}" stroke="${ink}"/>` + euro(70, 88, 22, C.nuit, 6)
    + `<path d="M96 30 C150 26 160 118 118 136" fill="none" stroke="${ink}" stroke-dasharray="2 12"/>`
    + `<path d="M128 124 L116 137 L131 145" fill="none" stroke="${ink}"/>`,
} as const;

export type Drawing = keyof typeof DRAWINGS;

// The drawing scaled to `size` pixels, its top left corner at (x, y).
export function drawing(name: Drawing, x: number, y: number, size: number, ink: string, paper: string): string {
  const k = size / 160;
  return `<g transform="translate(${x},${y}) scale(${k})" stroke-width="6" stroke-linecap="round" stroke-linejoin="round">${DRAWINGS[name](ink, paper)}</g>`;
}
