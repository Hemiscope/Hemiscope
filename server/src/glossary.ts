// Contextual glossary (roadmap R14): procedure words a visitor meets on a text
// or a vote page. Each term has a short definition written in plain French and
// links to the Assemblée nationale's own explanatory sheet. On a text page the
// card adds facts of that text, built from data by fixed sentences (no AI).

import type { ProcedureFacts } from "./analytics.ts";
import { frenchDate } from "./fiche-parts.ts";
import { escapeHtml } from "./mailer.ts";

export type GlossaryTerm = { id: string; label: string; definition: string; source: string };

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

const BY_ID = new Map(GLOSSARY.map((term) => [term.id, term]));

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
    + `<span class="gcard__src"><a href="${escapeHtml(term.source)}" target="_blank" rel="noopener">Fiche de l'Assemblée nationale</a> · <a href="/glossaire#${term.id}">Le glossaire</a></span>`;
}

// A clickable term and its card. `key` keeps popover ids unique on a page;
// `facts` are trusted HTML sentences from factSentences().
export function termButton(id: string, text: string, key: string, facts: string[] = []): string {
  const term = termOf(id);
  const target = `g-${term.id}-${key}`;
  return `<button type="button" class="term" popovertarget="${target}">${escapeHtml(text)}</button>`
    + `<span popover id="${target}" class="gcard" role="note">${cardBody(term, facts)}</span>`;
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
  return GLOSSARY.map((term) => `<section class="page-card" id="${term.id}">
        <h2>${escapeHtml(term.label)}</h2>
        <p>${escapeHtml(term.definition)}</p>
        <p><a href="${escapeHtml(term.source)}" target="_blank" rel="noopener">Fiche de l’Assemblée nationale</a></p>
      </section>`).join("\n      ");
}

export function withGlossary(template: string, baseURL: string): string {
  const canonical = `<link rel="canonical" href="${escapeHtml(baseURL)}/glossaire" />`;
  return template.replace(GLOSSARY_SLOT, glossarySections()).replace("</head>", `    ${canonical}\n  </head>`);
}
