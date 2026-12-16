import type { VoteAmendment } from "./analytics.ts";
import { amendmentOutcomeText, icon } from "./fiche-parts.ts";
import { escapeHtml } from "./mailer.ts";

// R16. What an amendment proposed, the same block on the vote page and in each vote of the
// text page: its author's summary, attributed as such; the change it makes to the text (its
// dispositif) or, for a budget amendment, the credits it moves; its outcome; its source. The
// same block for every author and group. No opinion of the committee or the Government: the
// source gives none.

const NUMBER = new Intl.NumberFormat("fr-FR");

export const MOVES_LEAD = "Crédits déplacés, en crédits de paiement :";
export const CUT_NOTE = "La suite est sur le site de l'Assemblée.";

function moveSide(move: VoteAmendment["moves"][number]): string {
  return move.cp < 0 ? "Pris à" : "Donné à";
}

// The same line as plain text, for the Markdown fiches (the caller escapes the programme).
export function moveText(move: VoteAmendment["moves"][number], programme: string): string {
  return `${moveSide(move)} ${programme} : ${NUMBER.format(Math.abs(move.cp))} €`;
}

function moveLine(move: VoteAmendment["moves"][number]): string {
  return `<li>${moveSide(move)} <b>${escapeHtml(move.programme)}</b> : ${NUMBER.format(Math.abs(move.cp))} €</li>`;
}

// summaryLimit: the author's summary is stored cut at 500 characters; a list may shorten it more.
// In a list of votes: the same facts, lighter markup (a text can count several hundred votes),
// no outcome (already on the line) and no method link (once under the list).
export function amendmentListed(amendment: VoteAmendment, summary: string, dispositifLimit: number): string {
  const change = dispositifLimit > 0 ? shortened(amendment.dispositif.split("\n").filter(Boolean).join(" "), dispositifLimit) : "";
  return (summary ? `<p class="vdet__x"><b>Selon son auteur :</b> « ${escapeHtml(summary)} »</p>` : "")
    + (change ? `<p class="vdet__x"><b>Modification proposée :</b> « ${escapeHtml(change)} »</p>` : "")
    + (amendment.moves.length ? `<ul class="amoves">${amendment.moves.map(moveLine).join("")}</ul>` : "")
    + `<p class="src"><a href="${escapeHtml(amendment.url)}" target="_blank" rel="noopener">L'amendement sur le site de l'Assemblée</a></p>`;
}

function shortened(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const head = text.slice(0, text.lastIndexOf(" ", limit));
  return `${head.replace(/[\s,;:]+$/, "")}…`;
}

export function amendmentBody(amendment: VoteAmendment, options: { summary?: string } = {}): string {
  const summary = options.summary ?? amendment.summary;
  const quote = summary ? `<figure class="cite u-mt-4"><p class="src">Selon son auteur :</p><blockquote>${escapeHtml(summary)}</blockquote></figure>` : "";
  const lines = amendment.dispositif.split("\n").filter(Boolean);
  // The pipeline stores a long dispositif cut, ending with an ellipsis.
  const cut = amendment.dispositif.endsWith("…");
  const change = lines.length
    ? `<figure class="cite u-mt-4"><p class="src">Modification proposée :</p><blockquote>${lines.map(escapeHtml).join("<br />")}</blockquote>${cut ? `<p class="src">${CUT_NOTE}</p>` : ""}</figure>`
    : "";
  const moves = amendment.moves.length
    ? `<p class="src u-mt-4">${MOVES_LEAD}</p><ul class="amoves">${amendment.moves.map(moveLine).join("")}</ul>`
    : "";
  const outcome = amendmentOutcomeText(amendment.status);
  return `${quote}${change}${moves}`
    + (outcome ? `<p class="u-mt-4">${outcome}</p>` : "")
    + `<p class="src u-mt-4">${icon("ext")}<a href="${escapeHtml(amendment.url)}" target="_blank" rel="noopener">Lire l'amendement sur le site de l'Assemblée nationale</a> <a href="/methode#amendements">D'où vient ce texte</a></p>`;
}
