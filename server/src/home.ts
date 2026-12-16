import type { Analytics } from "./analytics.ts";
import { escapeHtml } from "./mailer.ts";
import { fmtDay, fmtInt } from "./outreach.ts";
import { votePath } from "./fiche-parts.ts";

// Server-rendered blocks of the home page. The page is cached at the edge for
// every visitor alike: nothing here may depend on who asks.

const VOTE_SLOT = "<!-- dernier-vote -->";

type Counts = { pour: number; contre: number; abstention: number };

export type LatestVote = {
  number: number;
  date: string;
  title: string;
  adopted: boolean;
  type: string;
  dossier: string;
  // The text whose page is the vote's home, null when it has none.
  home: string | null;
  total: Counts | null;
  url: string;
  themes: Array<{ id: string; label: string }>;
};

// Lucide-like icons, 2 px stroke, drawn in the text color.
const ICONS: Record<string, string> = {
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  users: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M16 4a4 4 0 0 1 0 8M22 21a7 7 0 0 0-5-6.7"/>',
};

export function icon(name: keyof typeof ICONS & string, className = "home-icon"): string {
  return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[name]}</svg>`;
}

// The vote marks of DESIGN.md § 7: pour a full disc, contre a barred disc,
// abstention a hatched half-disc. Colors come from the vote tokens (styles.css).
function voteMark(kind: keyof Counts): string {
  const shapes: Record<keyof Counts, string> = {
    pour: '<circle class="home-mark-disc" cx="8" cy="8" r="6.5"/>',
    contre: '<circle class="home-mark-disc" cx="8" cy="8" r="7"/><path class="home-mark-bar" d="M4 12 12 4"/>',
    abstention:
      '<path class="home-mark-hatch" d="M8 1.5a6.5 6.5 0 0 1 0 13z"/><circle class="home-mark-ring" cx="8" cy="8" r="6.5"/>',
  };
  return `<svg class="home-mark vote-mark vote-${kind}" viewBox="0 0 16 16" aria-hidden="true" focusable="false">${shapes[kind]}</svg>`;
}

function percent(part: number, whole: number): string {
  return `${((part / whole) * 100).toFixed(2)}%`;
}

// The bar is an SVG: widths go in attributes, since the CSP forbids inline styles.
function voteBar(total: Counts, cast: number): string {
  const label = `${fmtInt(total.pour)} pour, ${fmtInt(total.contre)} contre, ${fmtInt(total.abstention)} ${total.abstention > 1 ? "abstentions" : "abstention"}`;
  let x = 0;
  const parts = (["pour", "contre", "abstention"] as const)
    .filter((kind) => total[kind] > 0)
    .map((kind) => {
      const rect = `<rect class="home-bar-part vote-mark vote-${kind}" x="${percent(x, cast)}" y="0" width="${percent(total[kind], cast)}" height="100%"/>`;
      x += total[kind];
      return rect;
    })
    .join("");
  return `<div class="home-vote-bar"><svg width="100%" height="100%" role="img" aria-label="${label}">
      <defs><pattern id="homeHatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect class="home-hatch-ground" width="5" height="5"/><rect class="home-hatch-line" width="1.5" height="5"/></pattern></defs>
      ${parts}
    </svg></div>`;
}

function stripEnd(title: string): string {
  return title.trim().replace(/\.$/, "");
}

function voteKind(vote: LatestVote): string {
  if (/^l[’']ensemble/i.test(vote.title)) {
    return "Vote sur l’ensemble du texte";
  }
  return vote.type === "SPS" ? "Scrutin solennel" : "Scrutin public";
}

export function renderLatestVote(vote: LatestVote | null): string {
  const total = vote?.total;
  if (!vote || !total) {
    return "";
  }
  const cast = total.pour + total.contre + total.abstention;
  if (!cast) {
    return "";
  }
  const expressed = total.pour + total.contre;
  const heading = vote.dossier || stripEnd(vote.title);
  const theme = vote.themes[0] ? `<span class="home-tag home-tag-line">${escapeHtml(vote.themes[0].label)}</span>` : "";
  const counts = (["pour", "contre", "abstention"] as const)
    .map((kind) => {
      const label = kind === "abstention" ? (total.abstention > 1 ? "abstentions" : "abstention") : kind;
      return `<div class="home-count">${voteMark(kind)}<strong>${fmtInt(total[kind])}</strong> <span>${label}</span></div>`;
    })
    .join("");
  return `<section class="home-section home-vote" data-feature="dernier-vote" aria-labelledby="homeVoteTitle">
  <div class="home-wrap home-vote-grid">
    <div class="home-vote-intro">
      <h2 class="home-h2" id="homeVoteTitle">Le dernier grand vote, expliqué</h2>
      <p class="home-lead">Chaque vote clé se lit de la même façon : le résultat, les trois décomptes, puis le détail par groupe et par député·e.</p>
      <ul class="home-points">
        <li>${icon("check")}<span>Le résultat en une ligne, sans jargon.</span></li>
        <li>${icon("users")}<span>Le vote de chaque groupe et de chaque député·e, avec la même règle pour tous.</span></li>
        <li>${icon("external")}<span>Un lien vers le scrutin officiel de l’Assemblée nationale.</span></li>
      </ul>
      <div class="home-vote-art" aria-hidden="true">
        <img class="home-vote-wave" src="/assets/vague.webp" width="640" height="534" alt="" loading="lazy" decoding="async" />
        <img class="home-vote-bubble" src="/assets/bulle.webp" width="400" height="268" alt="" loading="lazy" decoding="async" />
        <img class="home-vote-sparks" src="/assets/exclamation-nuit.svg" width="1500" height="1480" alt="" loading="lazy" decoding="async" />
        <img class="home-vote-photo" src="/assets/hemicycle-deputes.webp" width="939" height="505" alt="" loading="lazy" decoding="async" />
      </div>
    </div>
    <article class="home-vote-card" aria-labelledby="homeVoteResult">
      <p class="home-bill-meta"><span class="home-tag">${voteKind(vote)}</span>${theme}</p>
      <h3 class="home-vote-title" id="homeVoteResult">${escapeHtml(heading)}</h3>
      <p class="home-vote-subject">Scrutin n° ${vote.number} du <time datetime="${escapeHtml(vote.date)}">${fmtDay(vote.date)}</time> sur ${escapeHtml(stripEnd(vote.title))}.</p>
      <p class="home-vote-outcome">Résultat : <strong>${vote.adopted ? "Adopté" : "Rejeté"}</strong></p>
      ${voteBar(total, cast)}
      <div class="home-counts">${counts}</div>
      <p class="home-vote-explain"><strong>Ce que ça veut dire :</strong> ${fmtInt(cast)} votant·es, dont ${fmtInt(expressed)} suffrages exprimés.
        Les abstentions ne comptent pas dans les suffrages exprimés : l’issue se joue entre les voix pour et les voix contre.</p>
      <p class="home-vote-source">${icon("external")}<span>Source : <a href="${escapeHtml(vote.url)}" target="_blank" rel="noopener">scrutin public n° ${vote.number}, Assemblée nationale</a></span></p>
      <p class="home-vote-more">${vote.home ? `<a class="home-btn home-btn-line" href="/texte/${escapeHtml(encodeURIComponent(vote.home))}">Ce que dit le texte${icon("arrow")}</a>` : ""}<a class="home-btn home-btn-nuit" href="${escapeHtml(votePath(vote.number, vote.home))}">Qui a voté quoi${icon("arrow")}</a></p>
    </article>
  </div>
</section>`;
}

export function withLatestVote(html: string, analytics: Analytics | null): string {
  let block = "";
  if (analytics) {
    try {
      block = renderLatestVote(analytics.latestKeyVote());
    } catch (error) {
      console.error("Latest vote block failed:", error);
    }
  }
  return html.replace(VOTE_SLOT, block);
}
