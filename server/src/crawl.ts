import { votePath } from "./fiche-parts.ts";
import { escapeHtml } from "./mailer.ts";

// What robots read first: robots.txt, the sitemap and llms.txt. Only the
// fiches whose page is indexed (Analytics.indexableFiches(), the same rule as
// each page's `meta robots`) are listed; a fiche that copies its official
// source stays out of the sitemap.

export const SITEMAP_KINDS = ["pages", "deputes", "textes", "scrutins", "budget"] as const;
export type SitemapKind = (typeof SITEMAP_KINDS)[number];

// The site's own pages that are indexed, besides the fiches.
export const SITEMAP_PAGES = ["/", "/agenda", "/methode", "/glossaire", "/a-propos"];

// The addresses the fiche routes of app.ts accept: an id they would refuse is never listed.
export const DEPUTY_ID = /^[a-z0-9-]{3,80}$/;
export const DOSSIER_UID = /^DL[A-Z0-9]{2,30}$/;
export const VOTE_NUMBER = /^[0-9]{1,6}$/;
export const MISSION_SLUG = /^[a-z0-9-]{2,80}$/;

const SITEMAP_NS = "http://www.sitemaps.org/schemas/sitemap/0.9";

// No rule of its own for an AI crawler: the site wants to be read, quoted and
// learnt from. Content-Signal (contentsignals.org) says so for every use,
// training included (maintainer's decision, 9 December 2026).
export function robotsTxt(origin: string): string {
  return ["User-agent: *", "Content-Signal: search=yes, ai-input=yes, ai-train=yes", "Allow: /", "Disallow: /api/", "Disallow: /admin", "Disallow: /desabonnement", "Disallow: /lettre/", "", `Sitemap: ${origin}/sitemap.xml`, ""].join("\n");
}

function lastmodTag(lastmod: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(lastmod) ? `<lastmod>${lastmod}</lastmod>` : "";
}

export function sitemapIndex(origin: string, lastmod: string): string {
  const entries = SITEMAP_KINDS.map((kind) => `  <sitemap><loc>${escapeHtml(`${origin}/sitemap-${kind}.xml`)}</loc>${lastmodTag(lastmod)}</sitemap>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="${SITEMAP_NS}">\n${entries.join("\n")}\n</sitemapindex>\n`;
}

// One part of the sitemap. The kind only names the part in a comment: every part has the same shape.
export function sitemapPart(kind: SitemapKind, origin: string, urls: Array<{ path: string; lastmod: string }>): string {
  const entries = urls.map((url) => `  <url><loc>${escapeHtml(`${origin}${url.path}`)}</loc>${lastmodTag(url.lastmod)}</url>\n`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!-- ${kind} -->\n<urlset xmlns="${SITEMAP_NS}">\n${entries.join("")}</urlset>\n`;
}

// The paths of one part of the sitemap, from the indexable fiches.
export function sitemapPaths(
  kind: SitemapKind,
  fiches: { deputes: string[]; textes: string[]; scrutins: Array<{ number: number; home: string | null }>; deputyThemes?: Array<{ id: string; theme: string }> } | null,
): string[] {
  if (kind === "pages") {
    return SITEMAP_PAGES;
  }
  if (!fiches) {
    return [];
  }
  if (kind === "deputes") {
    const themes = new Map<string, string[]>();
    for (const row of fiches.deputyThemes || []) {
      if (DEPUTY_ID.test(row.id) && /^[a-z-]{2,40}$/.test(row.theme)) themes.set(row.id, [...(themes.get(row.id) || []), row.theme]);
    }
    return fiches.deputes.filter((id) => DEPUTY_ID.test(id))
      .flatMap((id) => [`/depute/${id}`, ...(themes.get(id) || []).map((theme) => `/depute/${id}/theme/${theme}`)]);
  }
  if (kind === "textes") {
    return fiches.textes.filter((uid) => DOSSIER_UID.test(uid)).map((uid) => `/texte/${uid}`);
  }
  return fiches.scrutins
    .filter((vote) => VOTE_NUMBER.test(String(vote.number)) && (vote.home === null || DOSSIER_UID.test(vote.home)))
    .map((vote) => votePath(vote.number, vote.home));
}

// The budget part: the index, then each indexable mission page (slugs in the order given).
export function budgetSitemapPaths(slugs: string[] | null, hasIndex = true): string[] {
  if (!slugs) {
    return [];
  }
  return [...(hasIndex ? ["/budget"] : []), ...slugs.filter((slug) => MISSION_SLUG.test(slug)).map((slug) => `/budget/${slug}`)];
}

// For language models: what the site is, how to read it and under which licence.
// It never names a model or a provider: the method page says how AI is used. /budget is listed only
// when it has something to show (budget shares, like the menu link).
export function llmsTxt(origin: string, budget = true): string {
  return `# Hemiscope

> Hemiscope est un site gratuit et sans but lucratif qui rend lisible l'activité de l'Assemblée nationale : qui a dit quoi, qui a voté quoi, sur quel texte. Tout vient des données officielles de l'Assemblée nationale, et chaque chiffre renvoie à sa source.

Les fiches sont servies en HTML complet, sans JavaScript, et chacune a une variante en Markdown (même adresse, suivie de \`.md\`). Les mêmes règles valent pour chaque député·e et chaque groupe : aucun classement, aucune note.

## Méthode

- [Notre méthode](${origin}/methode) : sources, calculs, règles d'indexation et usage de l'IA (les descriptions de textes écrites par une IA citent une source par phrase et le disent sur la page).
- [À propos](${origin}/a-propos)

## Fiches

- Scrutin : ${origin}/texte/<identifiant>/scrutin/<numéro> (Markdown : ${origin}/texte/<identifiant>/scrutin/<numéro>.md) : le décompte, la position de chaque groupe et le vote de chaque député·e. Un scrutin sans texte reste à ${origin}/scrutin/<numéro>.
- Texte : ${origin}/texte/<identifiant> (Markdown : ${origin}/texte/<identifiant>.md) : le parcours d'un dossier législatif, ses débats et ses scrutins. L'identifiant est celui du dossier à l'Assemblée (DLR5L17N...).
- Député·e : ${origin}/depute/<identifiant> (Markdown : ${origin}/depute/<identifiant>.md) : prises de parole, votes publics et votes sur l'ensemble d'un texte.
${budget ? `- [Budget](${origin}/budget) : où vont 1 000 € de dépenses de l'État, mission par mission (budget général, crédits de paiement).\n` : ""}- Mission : ${origin}/budget/<mission> : les crédits de la mission et ce que les comptes de l'État enregistrent, les notes de la Cour des comptes et les amendements déposés sur elle. La Cour constate, Hemiscope relie : aucun classement.
- [Plan du site](${origin}/sitemap.xml) : toutes les fiches indexées.
- [Agenda](${origin}/agenda) : les séances et auditions à venir.

## Licences

- Contenus de Hemiscope : Creative Commons CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/deed.fr). Citez Hemiscope et l'adresse de la fiche.
- Données de l'Assemblée nationale : Licence Ouverte 2.0 (https://www.etalab.gouv.fr/licence-ouverte-open-licence/).
- Données de l'État (data.economie.gouv.fr) : Licence Ouverte 2.0. Notes de la Cour des comptes (ccomptes.fr) : source nommée, document identifié, sens inchangé.
`;
}
