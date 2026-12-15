// Brand tokens of the social cards: formats with their safe zones, type scale,
// themes, the order of the hemicycle and the tracked link. Colours come from
// the Hemiscope design tokens (dashboard/tokens.css).

import { Refusal } from "./errors.ts";

export const C = {
  nuit: "#0B122A",
  glace: "#F4F7FF",
  surligneur: "#E9F86B",
  lavande: "#C7C7FF",
  indigo: "#6B5BFF",
} as const;

export type Theme = {
  bg: string;
  surface: string;
  text: string;
  muted: string;
  accent: string;
  border: string;
  control: string;
  contour: string;
  // Which logo file reads on this background.
  logo: "glace" | "nuit";
  grain: number;
};

export type ThemeName = "nuit" | "glace" | "lavande";

export const THEMES: Record<ThemeName, Theme> = {
  nuit: { bg: C.nuit, surface: "#141B38", text: C.glace, muted: "#B3BAD4", accent: C.lavande, border: "#2B3459", control: "#69739A", contour: C.glace, logo: "glace", grain: 0.9 },
  lavande: { bg: C.lavande, surface: "#D6D6FF", text: C.nuit, muted: "#2E3454", accent: C.nuit, border: "#A9A9EE", control: "#4A5170", contour: C.nuit, logo: "nuit", grain: 0.5 },
  glace: { bg: C.glace, surface: "#FFFFFF", text: C.nuit, muted: "#4A5170", accent: "#5544F0", border: "#D9DEEF", control: "#7D84A3", contour: C.nuit, logo: "nuit", grain: 0.5 },
};

export type Format = "post" | "story" | "wide";

// m: side margin; top and bottom: the safe zone left by the apps' interface.
// No text, figure or logo may leave the zone; only decoration may.
export const SIZES: Record<Format, { W: number; H: number; m: number; top: number; bottom: number }> = {
  post: { W: 1080, H: 1350, m: 80, top: 80, bottom: 72 },
  story: { W: 1080, H: 1920, m: 80, top: 250, bottom: 340 },
  wide: { W: 1600, H: 900, m: 96, top: 72, bottom: 64 },
};

// Type scale, in pixels at the real size of the image.
export const T: Record<Format, { display: number; h1: number; h2: number; h3: number; bodyLg: number; body: number; small: number; label: number; eyebrow: number; hero: number }> = {
  post: { display: 104, h1: 80, h2: 56, h3: 40, bodyLg: 34, body: 30, small: 24, label: 26, eyebrow: 28, hero: 240 },
  story: { display: 112, h1: 84, h2: 60, h3: 42, bodyLg: 36, body: 32, small: 26, label: 28, eyebrow: 30, hero: 260 },
  wide: { display: 96, h1: 72, h2: 52, h3: 38, bodyLg: 32, body: 28, small: 24, label: 26, eyebrow: 28, hero: 220 },
};

// Groups of the Assemblée, left to right in the hemicycle, as the vote page
// shows them. Every card lists groups in this order, never sorted by result.
export const HEMICYCLE_ORDER = ["LFI-NFP", "GDR", "EcoS", "SOC", "LIOT", "Dem", "EPR", "HOR", "DR", "UDR", "RN", "NI"] as const;

export function sortByHemicycle<T>(items: T[], label: (item: T) => string): T[] {
  const rank = (item: T) => {
    const index = (HEMICYCLE_ORDER as readonly string[]).indexOf(label(item));
    if (index < 0) throw new Refusal(`groupe inconnu : « ${label(item)} »`);
    return index;
  };
  return items.map((item) => ({ item, index: rank(item) })).sort((a, b) => a.index - b.index).map(({ item }) => item);
}

export type Network = "x" | "instagram" | "bluesky";
const NETWORKS: Network[] = ["x", "instagram", "bluesky"];

// The link posted with a card: a page of hemiscope.fr, tagged with the network
// and the template so the site's visit counts can tell them apart.
export function utmLink(url: string, network: Network, template: string): string {
  if (!NETWORKS.includes(network)) throw new Error(`Unknown network: ${network}`);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(template)) throw new Error(`Template name must be a lowercase slug: ${template}`);
  const link = new URL(url);
  if (link.protocol !== "https:" || link.hostname !== "hemiscope.fr") throw new Error(`Not a hemiscope.fr link: ${url}`);
  link.searchParams.set("utm_source", network);
  link.searchParams.set("utm_medium", "social");
  link.searchParams.set("utm_campaign", template);
  return link.toString();
}
