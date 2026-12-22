// Petitions of the Assemblée's official platform, on a text page and on a domain page of the tool
// (roadmap case 10, decision D-061). Tied to a text only through the committee the Assemblée filed the
// petition with, the one that examines the text: never by the words of the title.
import type { PetitionList } from "./analytics.ts";
import { frenchDate } from "./fiche-parts.ts";
import { escapeHtml } from "./mailer.ts";

// Gate: shown only once the maintainer switches it on, the titles shown checked and the Méthode and conditions
// pages describing the block.
// Off by default; set PETITIONS_PUBLISHED=1.
export function petitionsPublished(env: Record<string, string | undefined> = process.env): boolean {
  return env.PETITIONS_PUBLISHED === "1";
}

export const PETITIONS_PLATFORM = "https://petitions.assemblee-nationale.fr/initiatives";
export const PETITIONS_LEAD =
  "Pétitions déposées par des particuliers sur la plateforme officielle de l'Assemblée nationale et renvoyées à cette commission. "
  + "Leur titre est celui de leur auteur. Hemiscope les relaie toutes, dans l'ordre de dépôt, sans en soutenir aucune.";
// Wording of the rules in force (Règlement de l'Assemblée nationale, art. 148). Every petition goes to a
// committee (al. 2-3); above 100 000 signatures it is put online (al. 1), never examined by right; a debate
// in the chamber needs more than 500 000 signatures from 30 départements and a decision of the Conférence des
// présidents (al. 6). Never "threshold reached": the survey does not say where the signatures come from.
export const PETITIONS_THRESHOLDS =
  "Chaque pétition est renvoyée à une commission, qui décide de l'examiner ou de la classer. Au-delà de 100 000 "
  + "signatures, elle est mise en ligne sur le site de l'Assemblée, sans examen obligatoire ; au-delà de 500 000 "
  + "signatures venant d'au moins 30 départements ou collectivités d'outre-mer, un débat en séance publique est "
  + "possible sur décision de la Conférence des présidents. Rien de cela n'est automatique "
  + "(Règlement de l'Assemblée nationale, art. 148).";
// Title petitions.py puts in place of a masked one (petitions/masked.txt): Hemiscope's notice, shown unquoted.
export const MASKED_TITLE = "Titre non reproduit sur Hemiscope. Voir la page officielle.";

export function petitionsTitle(committee: string): string {
  return `Pétitions renvoyées à la ${committee.charAt(0).toLowerCase()}${committee.slice(1)}`;
}

export function petitionsSource(updated: string): string {
  const when = updated ? `, mis à jour le ${frenchDate(updated)}` : "";
  return `Source : relevé hebdomadaire de data.gouv.fr (DINUM) de la plateforme des pétitions de l'Assemblée nationale, Licence Ouverte 2.0${when}.`;
}

const SIGNATURES = new Intl.NumberFormat("fr-FR");

export function petitionsSection(list: PetitionList | null): string {
  if (!list || !list.items.length) return "";
  const shown = list.items.length < list.total
    ? `<p class="src">${SIGNATURES.format(list.total)} pétitions au total, les ${list.items.length} plus récentes ci-dessous. `
      + `<a href="${PETITIONS_PLATFORM}" target="_blank" rel="noopener">Toutes les pétitions sur le site de l'Assemblée</a></p>`
    : "";
  const items = list.items.map((item) => {
    const signatures = `${SIGNATURES.format(item.signatures)} ${item.signatures > 1 ? "signatures" : "signature"}`;
    const title = item.title === MASKED_TITLE ? MASKED_TITLE : `« ${item.title} »`;
    return `<li class="petition"><p>${escapeHtml(title)}</p>`
      + `<p class="src">Déposée le ${frenchDate(item.filedOn)} · ${signatures} · `
      + `<a href="${escapeHtml(item.url)}" target="_blank" rel="noopener">Voir sur le site de l'Assemblée</a> · `
      + `<button type="button" class="linklike" data-report-subject="petition:${item.id}">Signaler une erreur</button></p></li>`;
  }).join("");
  return `<section class="fsec" aria-labelledby="h-petitions">
    <div class="wrap two">
      <div class="fsec__head stick">
        <h2 class="h2" id="h-petitions">${escapeHtml(petitionsTitle(list.committee))}</h2>
        <p class="lead">${escapeHtml(PETITIONS_LEAD)}</p>
        <p class="src">${escapeHtml(PETITIONS_THRESHOLDS)}</p>
      </div>
      <div>
        ${shown}
        <ul class="petitions">${items}</ul>
        <p class="src">${escapeHtml(petitionsSource(list.updated))}</p>
      </div>
    </div>
  </section>`;
}
