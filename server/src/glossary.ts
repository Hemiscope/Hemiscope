// Contextual glossary (roadmap R14): procedure words a visitor meets on a text
// or a vote page. Each term has a short definition written in plain French and
// links to the Assemblée nationale's own explanatory sheet. On a text page the
// card adds facts of that text, built from data by fixed sentences (no AI).
// Then the acronyms of public policies (Anru, NPNRU...): spelled out, one sentence
// of definition, and the official source (the body's own site or a ministry's).

import type { ProcedureFacts } from "./analytics.ts";
import { frenchDate } from "./fiche-parts.ts";
import { escapeHtml } from "./mailer.ts";

export type GlossaryTerm = {
  id: string;
  label: string;
  definition: string;
  source: string;
  // The name of the source in a link: the Assemblée's sheet unless said otherwise.
  sourceLabel?: string;
  // An acronym: found in the text of a fiche under one of its spellings and made clickable.
  sigle?: { spellings: string[] };
};

const AN_SHEET = "Fiche de l'Assemblée nationale";

export function sourceLabel(term: GlossaryTerm): string {
  return term.sourceLabel || AN_SHEET;
}

// The Assemblée's sheets « Connaissance de l'Assemblée » (PDF).
const PROCEDURE_SHEET = "https://www.assemblee-nationale.fr/dyn/contenu/telechargement/629113/file/Fiche%2046%20-%20Proc%C3%A9dure%20l%C3%A9gislative.pdf";
const RESPONSIBILITY_SHEET = "https://www.assemblee-nationale.fr/dyn/contenu/telechargement/629167/file/Fiche%2064%20-%20Responsabilit%C3%A9%20du%20Gouvernement.pdf";

export const GLOSSARY: GlossaryTerm[] = [
  {
    id: "49-3",
    label: "49.3",
    definition: "L'article 49, alinéa 3, de la Constitution permet au Gouvernement de faire adopter un texte par l'Assemblée sans vote. Les députés peuvent répondre en déposant une motion de censure dans les 24 heures. Si aucune motion n'est adoptée, le texte est considéré comme adopté.",
    source: RESPONSIBILITY_SHEET,
  },
  {
    id: "motion-de-censure",
    label: "Motion de censure",
    definition: "Un vote par lequel les députés peuvent renverser le Gouvernement. Il faut au moins 58 députés pour la déposer et la majorité absolue des sièges, soit 289 voix, pour qu'elle soit adoptée. Seules les voix pour sont comptées.",
    source: RESPONSIBILITY_SHEET,
  },
  {
    id: "majorite-absolue",
    label: "Majorité absolue",
    definition: "Plus de la moitié des membres de l'Assemblée, soit 289 sur 577 sièges. C'est le seuil qu'une motion de censure doit atteindre, quel que soit le nombre de députés présents.",
    source: RESPONSIBILITY_SHEET,
  },
  {
    id: "suffrages-exprimes",
    label: "Suffrages exprimés",
    definition: "Les votes pour et contre. Les abstentions n'en font pas partie. Un texte ordinaire est adopté s'il recueille plus de la moitié des suffrages exprimés.",
    source: PROCEDURE_SHEET,
  },
  {
    id: "navette",
    label: "Navette",
    definition: "Les allers-retours d'un texte entre l'Assemblée et le Sénat. Chaque passage dans une chambre s'appelle une lecture. La navette s'arrête quand les deux chambres ont adopté le même texte, mot pour mot.",
    source: PROCEDURE_SHEET,
  },
  {
    id: "cmp",
    label: "Commission mixte paritaire (CMP)",
    definition: "Quand l'Assemblée et le Sénat ne s'accordent pas, sept députés et sept sénateurs se réunissent pour écrire un texte commun. Le Gouvernement la convoque. Si elle échoue, le texte repart en nouvelle lecture.",
    source: PROCEDURE_SHEET,
  },
  {
    id: "nouvelle-lecture",
    label: "Nouvelle lecture",
    definition: "Après l'échec d'une commission mixte paritaire, chaque chambre examine encore une fois le texte. Si elles restent en désaccord, le Gouvernement peut demander à l'Assemblée de statuer définitivement.",
    source: PROCEDURE_SHEET,
  },
  {
    id: "lecture-definitive",
    label: "Lecture définitive",
    definition: "Le dernier mot donné à l'Assemblée nationale, à la demande du Gouvernement, quand le Sénat et l'Assemblée restent en désaccord. L'Assemblée reprend alors son dernier texte, en y gardant si elle le veut des modifications du Sénat.",
    source: PROCEDURE_SHEET,
  },
  {
    id: "procedure-acceleree",
    label: "Procédure accélérée",
    definition: "Le Gouvernement peut décider qu'un texte n'aura qu'une lecture dans chaque chambre avant la commission mixte paritaire, au lieu de deux. Le texte avance plus vite, avec moins d'allers-retours.",
    source: PROCEDURE_SHEET,
  },
  {
    id: "conseil-constitutionnel",
    label: "Saisine du Conseil constitutionnel",
    definition: "Avant la promulgation, 60 députés, 60 sénateurs ou les plus hautes autorités de l'État peuvent demander au Conseil constitutionnel de vérifier qu'une loi respecte la Constitution. Il peut censurer tout ou partie du texte.",
    source: PROCEDURE_SHEET,
  },
  {
    id: "promulgation",
    label: "Promulgation",
    definition: "La signature de la loi par le président de la République, dans les quinze jours qui suivent son adoption. Elle est ensuite publiée au Journal officiel et devient applicable.",
    source: PROCEDURE_SHEET,
  },
  {
    id: "amendement",
    label: "Amendement",
    definition: "Une proposition de modification d'un texte, déposée par un député, une commission ou le Gouvernement. Chaque amendement est discuté puis adopté ou rejeté avant le vote sur l'article.",
    source: PROCEDURE_SHEET,
  },
];

// Acronyms that come back in the titles and « Ce que prévoit le texte » of the fiches (measured on the
// descriptions of December 2026). Each source page was opened and checked when the entry was written.
const URBAN_RENEWAL = "https://www.ecologie.gouv.fr/politiques-publiques/renouvellement-urbain-quartiers-prioritaires";
const ECOLOGY_SITE = "Ministères Transition écologique, Aménagement du territoire, Transports, Ville et Logement (ecologie.gouv.fr)";

export const SIGLES: GlossaryTerm[] = [
  {
    id: "anru",
    label: "Anru",
    definition: "Agence nationale pour la rénovation urbaine. Établissement public créé en 2003, elle finance et accompagne la transformation des quartiers prioritaires de la politique de la ville.",
    source: "https://www.collectivites-locales.gouv.fr/cohesion-territoriale/anru",
    sourceLabel: "Collectivités locales (collectivites-locales.gouv.fr)",
    sigle: { spellings: ["Anru", "ANRU"] },
  },
  {
    id: "npnru",
    label: "NPNRU",
    definition: "Nouveau programme national de renouvellement urbain. Créé par la loi du 21 février 2014, il finance, par l'Anru, la transformation de quartiers prioritaires de la politique de la ville.",
    source: URBAN_RENEWAL,
    sourceLabel: ECOLOGY_SITE,
    sigle: { spellings: ["NPNRU"] },
  },
  {
    id: "pnru",
    label: "PNRU",
    definition: "Programme national de rénovation urbaine. Premier programme de l'Anru, lancé en 2004, il a financé la transformation de quartiers classés en zone urbaine sensible.",
    source: URBAN_RENEWAL,
    sourceLabel: ECOLOGY_SITE,
    sigle: { spellings: ["PNRU"] },
  },
  {
    id: "qpv",
    label: "QPV",
    definition: "Quartier prioritaire de la politique de la ville. Un quartier urbain où vivent beaucoup d'habitants à bas revenus, qui reçoit des moyens publics ciblés.",
    source: URBAN_RENEWAL,
    sourceLabel: ECOLOGY_SITE,
    sigle: { spellings: ["QPV"] },
  },
  {
    id: "pib",
    label: "PIB",
    definition: "Produit intérieur brut. La valeur de ce qui est produit dans le pays en un an ; il sert à mesurer la taille et la croissance de l'économie.",
    source: "https://www.insee.fr/fr/metadonnees/definition/c1365",
    sourceLabel: "Insee",
    sigle: { spellings: ["PIB"] },
  },
  {
    id: "epci",
    label: "EPCI",
    definition: "Établissement public de coopération intercommunale. Un regroupement de communes qui exercent ensemble certaines compétences, comme une communauté de communes ou une métropole.",
    source: "https://www.insee.fr/fr/metadonnees/definition/c1160",
    sourceLabel: "Insee",
    sigle: { spellings: ["EPCI"] },
  },
  {
    id: "mdph",
    label: "MDPH",
    definition: "Maison départementale des personnes handicapées. Le guichet unique, dans chaque département, où une personne handicapée demande la reconnaissance de son handicap et ses aides.",
    source: "https://www.monparcourshandicap.gouv.fr/glossaire/mdph",
    sourceLabel: "Mon Parcours Handicap (État)",
    sigle: { spellings: ["MDPH"] },
  },
  {
    id: "aah",
    label: "AAH",
    definition: "Allocation aux adultes handicapés. Une aide financière versée aux personnes handicapées qui ont peu ou pas de revenus.",
    source: "https://www.service-public.fr/particuliers/vosdroits/F12242",
    sourceLabel: "Service-public.fr",
    sigle: { spellings: ["AAH"] },
  },
  {
    id: "rsa",
    label: "RSA",
    definition: "Revenu de solidarité active. Une aide versée aux personnes sans ressources ou à faibles revenus, pour leur assurer un revenu minimum.",
    source: "https://www.service-public.fr/particuliers/vosdroits/N19775",
    sourceLabel: "Service-public.fr",
    sigle: { spellings: ["RSA"] },
  },
  {
    id: "apl",
    label: "APL",
    definition: "Aide personnalisée au logement. Une aide qui réduit le loyer ou les remboursements d'emprunt des ménages modestes, selon leurs revenus et leur logement.",
    source: "https://www.service-public.fr/particuliers/vosdroits/N20360",
    sourceLabel: "Service-public.fr",
    sigle: { spellings: ["APL"] },
  },
  {
    id: "ars",
    label: "ARS",
    definition: "Agence régionale de santé. L'établissement public qui conduit la politique de santé de l'État dans chaque région, de la prévention aux hôpitaux.",
    source: "https://www.ars.sante.fr/",
    sourceLabel: "Agences régionales de santé",
    sigle: { spellings: ["ARS"] },
  },
  {
    id: "onf",
    label: "ONF",
    definition: "Office national des forêts. L'établissement public qui gère les forêts publiques, celles de l'État et des communes.",
    source: "https://www.onf.fr/",
    sourceLabel: "Office national des forêts",
    sigle: { spellings: ["ONF"] },
  },
  {
    id: "zfe",
    label: "ZFE",
    definition: "Zone à faibles émissions. Une zone d'une agglomération où les véhicules les plus polluants peuvent être interdits de circuler, selon leur vignette Crit'Air.",
    source: "https://www.ecologie.gouv.fr/politiques-publiques/zones-faibles-emissions-zfe",
    sourceLabel: ECOLOGY_SITE,
    sigle: { spellings: ["ZFE"] },
  },
  {
    id: "rgpd",
    label: "RGPD",
    definition: "Règlement général sur la protection des données. Le texte européen, appliqué depuis 2018, qui fixe les règles pour collecter et utiliser des données personnelles.",
    source: "https://www.cnil.fr/fr/rgpd-de-quoi-parle-t-on",
    sourceLabel: "CNIL",
    sigle: { spellings: ["RGPD"] },
  },
];

const BY_ID = new Map([...GLOSSARY, ...SIGLES].map((term) => [term.id, term]));

export function termOf(id: string): GlossaryTerm {
  const term = BY_ID.get(id);
  if (!term) throw new Error(`unknown glossary term: ${id}`);
  return term;
}

// The card's inner HTML, shared by the popover and the /glossaire page.
function cardBody(term: GlossaryTerm, facts: string[]): string {
  const known = facts.length
    ? `<span class="gcard__k">Sur ce texte</span><span class="gcard__facts">${facts.map((fact) => `<span class="gcard__fact">${fact}</span>`).join("")}</span>`
    : "";
  return `<span class="gcard__t">${escapeHtml(term.label)}</span>`
    + `<span class="gcard__d">${escapeHtml(term.definition)}</span>${known}`
    + `<span class="gcard__src"><a href="${escapeHtml(term.source)}" target="_blank" rel="noopener">${escapeHtml(sourceLabel(term))}</a> · <a href="/glossaire#${term.id}">Le glossaire</a></span>`;
}

// A clickable term and its card. `key` keeps popover ids unique on a page;
// `facts` are trusted HTML sentences from factSentences().
export function termButton(id: string, text: string, key: string, facts: string[] = []): string {
  const term = termOf(id);
  const target = `g-${term.id}-${key}`;
  return `<button type="button" class="term" popovertarget="${target}">${escapeHtml(text)}</button>`
    + `<span popover id="${target}" class="gcard" role="note">${cardBody(term, facts)}</span>`;
}

// ---------- Acronyms in the text of a fiche ----------

const SPELLINGS = SIGLES.flatMap((term) => term.sigle!.spellings.map((spelling) => ({ spelling, term })))
  .sort((a, b) => b.spelling.length - a.spelling.length);
const SIGLE_RE = new RegExp(`(?<![\\p{L}\\p{N}])(${SPELLINGS.map((item) => item.spelling).join("|")})(?![\\p{L}\\p{N}])`, "gu");
const BY_SPELLING = new Map(SPELLINGS.map((item) => [item.spelling, item.term]));

// The acronyms of the glossary a text names, in order of first appearance.
export function siglesIn(texts: string[]): GlossaryTerm[] {
  const found = new Map<string, GlossaryTerm>();
  for (const text of texts) {
    for (const match of text.matchAll(SIGLE_RE)) {
      const term = BY_SPELLING.get(match[1])!;
      if (!found.has(term.id)) found.set(term.id, term);
    }
  }
  return [...found.values()];
}

// Plain text as HTML, its acronyms clickable: only the first time a term appears in a
// section (`seen` is shared by the section), `key` keeping popover ids unique on the page.
export function withSigles(text: string, key: string, seen: Set<string>): string {
  let html = "";
  let last = 0;
  for (const match of text.matchAll(SIGLE_RE)) {
    const term = BY_SPELLING.get(match[1])!;
    if (seen.has(term.id)) continue;
    seen.add(term.id);
    html += escapeHtml(text.slice(last, match.index)) + termButton(term.id, match[1], key);
    last = match.index! + match[1].length;
  }
  return html + escapeHtml(text.slice(last));
}

// ---------- Facts of a text ----------

export type FactLine = { text: string; link?: { label: string; href: string } };

function day(date: string): string {
  return frenchDate(date);
}

function times(count: number): string {
  return count === 1 ? "une fois" : `${count} fois`;
}

function list(items: string[]): string {
  return items.length > 1 ? `${items.slice(0, -1).join(", ")} et ${items[items.length - 1]}` : items[0] || "";
}

// Fixed sentences, the same for every text: facts and figures, no judgement.
export function factLines(id: string, facts: ProcedureFacts): FactLine[] {
  switch (id) {
    case "navette": {
      const { an, sn } = facts.readings;
      if (!an && !sn) return [];
      const reading = (count: number) => (count > 1 ? `${count} lectures` : `${count} lecture`);
      return [{ text: `${reading(an)} à l'Assemblée, ${sn ? reading(sn) : "aucune"} au Sénat.` }];
    }
    case "procedure-acceleree":
      return facts.accelerated ? [{ text: `Engagée par le Gouvernement le ${day(facts.accelerated)}.` }] : [];
    case "cmp":
      if (!facts.cmp) return [];
      return [{
        text: `Réunie le ${day(facts.cmp.date)}${facts.cmp.agreed === false ? " : pas d'accord entre les deux chambres." : facts.cmp.agreed ? " : accord sur un texte commun." : "."}`,
      }];
    case "nouvelle-lecture":
      return facts.cmp?.agreed === false ? [{ text: "Le texte est reparti en nouvelle lecture après l'échec de la CMP." }] : [];
    case "lecture-definitive":
      return facts.lastWord ? [{ text: `L'Assemblée a eu le dernier mot, en lecture définitive, le ${day(facts.lastWord)}.` }] : [];
    case "49-3": {
      if (!facts.engagements.length) return [];
      return [{ text: `Engagé ${times(facts.engagements.length)} : ${list(facts.engagements.map((item) => `le ${day(item.date)}`))}.` }];
    }
    case "motion-de-censure":
      return facts.engagements.flatMap((item) => item.motions).map((motion) => ({
        text: `Motion de censure du ${day(motion.date)} : ${motion.pour} voix pour, il en fallait 289.`,
        link: { label: "Le vote", href: `/scrutin/${motion.number}` },
      }));
    case "conseil-constitutionnel": {
      if (!facts.council) return [];
      const lines: FactLine[] = [];
      if (facts.council.referral) lines.push({ text: `Saisi le ${day(facts.council.referral)}.` });
      if (facts.council.decision) lines.push({ text: `Décision le ${day(facts.council.decision)}${facts.council.label ? ` : ${facts.council.label}` : ""}.` });
      return lines;
    }
    case "promulgation":
      return facts.promulgated ? [{ text: `Promulguée le ${day(facts.promulgated)}.` }] : [];
    default:
      return [];
  }
}

export function factHtml(line: FactLine): string {
  return escapeHtml(line.text) + (line.link ? ` <a href="${escapeHtml(line.link.href)}">${escapeHtml(line.link.label)}</a>` : "");
}

// The terms worth showing on a text: the navette, then each step it went through.
export const TEXT_TERMS = ["navette", "procedure-acceleree", "cmp", "nouvelle-lecture", "lecture-definitive", "49-3", "motion-de-censure", "conseil-constitutionnel", "promulgation"];

export function textTerms(facts: ProcedureFacts): Array<{ term: GlossaryTerm; facts: FactLine[] }> {
  return TEXT_TERMS.map((id) => ({ term: termOf(id), facts: factLines(id, facts) })).filter((item) => item.facts.length);
}

// ---------- The /glossaire page ----------

export const GLOSSARY_PAGE = "glossaire.html";
const GLOSSARY_SLOT = "<!-- glossaire -->";

export function glossarySections(): string {
  return [...GLOSSARY, ...SIGLES].map((term) => `<section class="page-card" id="${term.id}">
        <h2>${escapeHtml(term.label)}</h2>
        <p>${escapeHtml(term.definition)}</p>
        <p><a href="${escapeHtml(term.source)}" target="_blank" rel="noopener">${escapeHtml(sourceLabel(term).replace(/'/g, "’"))}</a></p>
      </section>`).join("\n      ");
}

export function withGlossary(template: string, baseURL: string): string {
  const canonical = `<link rel="canonical" href="${escapeHtml(baseURL)}/glossaire" />`;
  return template.replace(GLOSSARY_SLOT, glossarySections()).replace("</head>", `    ${canonical}\n  </head>`);
}
