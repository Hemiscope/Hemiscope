"use strict";

// Every analysis (a person, a group, a theme, the Assembly for a period) is a
// metered view fetched through HemiscopeGate.view(). The page is a pure
// function of `state` and of the views already fetched: each user action
// updates the state, renders what is known, then fetches what is missing under
// one interaction id so the server counts the action once.

const Gate = window.HemiscopeGate;

// The server CSP forbids inline style attributes (style-src 'self'). Markup
// carries computed styles in data-style and they are applied through the
// CSSOM, which the policy allows. The observer runs before paint.
function applyDataStyles(root) {
  if (root.nodeType !== 1) {
    return;
  }
  const targets = root.matches("[data-style]") ? [root] : [];
  targets.push(...root.querySelectorAll("[data-style]"));
  for (const element of targets) {
    element.style.cssText = element.dataset.style;
    element.removeAttribute("data-style");
  }
}

new MutationObserver((mutations) => {
  for (const mutation of mutations) {
    mutation.addedNodes.forEach(applyDataStyles);
  }
}).observe(document.body, { childList: true, subtree: true });

const $ = (id) => document.getElementById(id);
const chamberSvg = $("chamberSvg");
const analysisContent = $("analysisContent");
const partyFilter = $("partyFilter");
const searchInput = $("searchInput");
const searchResults = $("searchResults");
const themeSearch = $("themeSearch");
const themeMenu = $("themeMenu");
const themeContext = $("themeContext");
const showOthers = $("showOthers");
const seatScaleNote = $("seatScaleNote");
const periodSelect = $("periodSelect");
const periodCustom = $("periodCustom");
const periodFrom = $("periodFrom");
const periodTo = $("periodTo");
const dialog = $("politicianDialog");
const dialogTitle = $("dialogTitle");
const dialogContent = $("dialogContent");

const TABS = ["themes", "depute", "groupe", "assemblee", "votes", "textes", "auditions", "style"];
// The tabs a chosen theme narrows down. The others always cover every theme:
// the theme bar says so, and so does the top of each tab.
const THEME_TABS = new Set(["themes", "depute", "votes", "textes", "auditions"]);
const THEME_TAB_NAMES = "l'hémicycle et les onglets Député, Votes, Textes et Auditions";
const OTHER_PARTIES = new Set(["GOUV", "UNLABELED"]);
const METHOD_URL = "/methode";
// Fixed by the electoral code (art. LO 119); data.meta.deputies counts every
// deputy who spoke, former ones included.
const SEATS = 577;
const ABROAD_DEPT = "099";
const COMMUNE_SEARCH_DELAY_MS = 200;
// Above this, a commune (Paris, Marseille…) asks for an arrondissement or a postcode.
const COMMUNE_MAX_LISTED = 4;

const state = {
  mode: "citizen",
  tab: "themes",
  selectedId: null,
  partyId: null,
  partyFilter: "ALL",
  themeId: "",
  themeQuery: "",
  themeMenuOpen: false,
  search: "",
  deputyQuery: "",
  showOthers: false,
  seatMetric: "words",
  ngram: "auto",
  palmaresOrder: "perSitting",
  markerCategory: null,
  languageMetric: "LD",
  period: { preset: "all", from: "", to: "" },
  // « Votes » tab: the public vote shown in the hemicycle (its number), else the list.
  voteNumber: null,
  voteKeyOnly: true,
  voteQuery: "",
  // Order of the list (VOTE_SORT_LABELS) and, for the balance sorts, whether
  // the votes with few voters are kept.
  voteSort: "recents",
  voteAllVoters: false,
  // « Textes » tab: words searched in the titles, and how many texts are shown.
  textQuery: "",
  textsShown: 20,
  // Order of the texts (TEXT_SORT_LABELS) and the « exclure le budget » option.
  textSort: "debattus",
  textNoBudget: false,
  // « Auditions » tab: words searched in the organ and the hearing lines.
  hearingQuery: "",
  // Only the hearings that name no theme (when no theme is chosen).
  hearingNoTheme: false,
};

let data = null;
let partyMap = new Map();
let politiciansById = new Map();
let seatIndex = new Map();
let themeMap = new Map();
let languageMetricMap = new Map();
const views = new Map();
const viewStatus = new Map();

// ---------------------------------------------------------------- formatting

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function normalize(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function fmtInt(value) {
  return Number(value || 0).toLocaleString("fr-FR");
}

function fmtCompact(value) {
  return Intl.NumberFormat("fr-FR", { notation: "compact", maximumFractionDigits: 1 }).format(Number(value || 0));
}

// 99,65 % is not "100 %" and 0,3 % is not "0 %": a share that is not whole
// keeps up to two more decimals rather than look whole (as server/src/percent.ts).
function fmtPct(value, digits = 0) {
  const pct = Number(value || 0) * 100;
  const round = (number, places) => Math.round(number * 10 ** places) / 10 ** places;
  const looksWhole = (shown) => (pct < 100 && shown >= 100) || (pct > 0 && shown <= 0);
  let places = digits;
  while (places < digits + 2 && looksWhole(round(pct, places))) {
    places += 1;
  }
  let shown = round(pct, places);
  if (pct < 100 && shown >= 100) {
    shown = 100 - 10 ** -places;
  } else if (pct > 0 && shown <= 0) {
    shown = 10 ** -places;
  }
  return `${shown.toLocaleString("fr-FR", { maximumFractionDigits: places, minimumFractionDigits: 0 })}\u202f%`;
}

function fmtDate(iso) {
  if (!iso) {
    return "";
  }
  const date = new Date(`${iso}T12:00:00`);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" });
}

function fmtMonth(ym) {
  const [year, month] = String(ym || "").split("-").map(Number);
  if (!year || !month) {
    return ym || "";
  }
  return new Date(year, month - 1, 15).toLocaleDateString("fr-FR", { month: "short", year: "numeric" });
}

function fmtRatio(value) {
  const ratio = Number(value || 0);
  if (!Number.isFinite(ratio) || ratio <= 0) {
    return "";
  }
  return `×${ratio >= 10 ? Math.round(ratio) : ratio.toLocaleString("fr-FR", { maximumFractionDigits: 1 })}`;
}

function plural(count, singular, pluralForm) {
  return `${fmtInt(count)} ${Math.abs(Number(count)) > 1 ? pluralForm : singular}`;
}

function capitalize(text) {
  const value = String(text || "");
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function isScientific() {
  return state.mode === "scientific";
}

function infoTip(text) {
  if (!text) {
    return "";
  }
  return `
    <button class="info-tip" type="button" aria-label="Plus d'informations">
      <span aria-hidden="true">?</span>
      <span class="info-tip-bubble">${escapeHtml(text)}</span>
    </button>`;
}

function sectionTitle(text, help = "", tag = "h3") {
  return `<${tag} class="section-title">${escapeHtml(text)}${infoTip(help)}</${tag}>`;
}

function note(text, extraClass = "") {
  return `<p class="source-note ${extraClass}">${escapeHtml(text)}</p>`;
}

// ---------------------------------------------------------------- catalog

function partyLabel(partyId) {
  return partyMap.get(partyId)?.label || partyId || "";
}

function partyColor(partyId) {
  return partyMap.get(partyId)?.color || "#8f969e";
}

function partyPill(partyId) {
  const party = partyMap.get(partyId);
  return `
    <span class="party-pill" title="${escapeHtml(party?.name || "")}">
      <span class="swatch" data-style="background:${partyColor(partyId)}"></span>
      ${escapeHtml(partyLabel(partyId))}
    </span>`;
}

function themeLabel(themeId) {
  return themeMap.get(themeId)?.label || themeId || "";
}

function isFeminine(person) {
  return /^(mme|mlle)\b/i.test(String(person?.name || "").trim());
}

function ordinalCirco(number) {
  return number === 1 ? "1re" : `${number}e`;
}

function seatText(seat) {
  if (!seat) {
    return "";
  }
  const place = seat.dept === ABROAD_DEPT ? "Français de l'étranger" : seat.deptName;
  return `${place}, ${ordinalCirco(seat.circo)} circonscription`;
}

// ---------------------------------------------------------------- find my deputy

// Each search field (the toolbar one and the one in the panel) keeps its own
// commune results; a late answer for an older query is dropped.
const communeSearches = { top: { query: "", results: [], status: "idle", request: 0, timer: 0 }, panel: { query: "", results: [], status: "idle", request: 0, timer: 0 } };

function communeMatchesFor(source) {
  const search = communeSearches[source];
  return search.status === "done" ? search.results : [];
}

function communeSeats(commune) {
  return commune.circos.map((circo) => ({ circo, person: seatIndex.get(`${commune.dept}-${circo}`) || null }));
}

function queueCommuneSearch(source, value, onDone) {
  const search = communeSearches[source];
  const query = value.trim();
  clearTimeout(search.timer);
  search.query = query;
  search.request += 1;
  if (query.length < 2) {
    search.results = [];
    search.status = "idle";
    onDone();
    return;
  }
  search.status = "pending";
  const request = search.request;
  search.timer = setTimeout(async () => {
    let results = [];
    let status = "done";
    try {
      const response = await fetch(`/api/communes?q=${encodeURIComponent(query)}`, { credentials: "include", headers: { Accept: "application/json" } });
      results = response.ok ? (await response.json()).results || [] : [];
      status = response.ok ? "done" : "error";
    } catch {
      status = "error";
    }
    if (request !== search.request) {
      return;
    }
    search.results = results;
    search.status = status;
    onDone();
  }, COMMUNE_SEARCH_DELAY_MS);
}

function communeBlock(commune, pickAttr) {
  const seats = communeSeats(commune);
  const place = commune.dept === ABROAD_DEPT ? "" : `${commune.deptName} (${commune.dept})`;
  const many = seats.length > COMMUNE_MAX_LISTED;
  const deputies = many
    ? note(`${plural(seats.length, "circonscription", "circonscriptions")} : précisez votre arrondissement ou votre code postal.`)
    : `<div class="commune-deputies">${seats
        .map(({ circo, person }) =>
          person
            ? `<button class="result-button commune-deputy" type="button" ${pickAttr}="${escapeHtml(person.id)}">
                <span class="swatch" data-style="background:${partyColor(person.party)}"></span>
                <strong>${escapeHtml(nameParts(person.name).join(" ") || person.name)}</strong>
                <span>${escapeHtml(partyLabel(person.party))}</span>
                <small>${ordinalCirco(circo)} circ.</small>
              </button>`
            : `<span class="commune-vacant">${ordinalCirco(circo)} circonscription : siège vacant</span>`,
        )
        .join("")}</div>`;
  const shared =
    !many && seats.length > 1 ? `<p class="source-note">La commune est partagée entre plusieurs circonscriptions : votre député dépend de votre adresse.</p>` : "";
  return `
    <div class="commune-result">
      <p class="commune-name"><strong>${escapeHtml(commune.name)}</strong>${place ? ` <small>${escapeHtml(place)}</small>` : ""}</p>
      ${deputies}
      ${shared}
    </div>`;
}

function communeResultsHtml(source, pickAttr, limit) {
  const search = communeSearches[source];
  if (search.status === "pending") {
    return note("Recherche de la commune…");
  }
  if (search.status === "error") {
    return note("La recherche de commune est indisponible pour le moment.");
  }
  if (search.status !== "done") {
    return "";
  }
  if (!search.results.length) {
    return /^\d+$/.test(search.query.replace(/\s/g, "")) ? note("Aucune commune pour ce code postal.") : "";
  }
  return search.results
    .slice(0, limit)
    .map((commune) => communeBlock(commune, pickAttr))
    .join("");
}

function communeFinderResults(pickAttr) {
  const search = communeSearches.panel;
  return communeResultsHtml("panel", pickAttr, 3) || (search.status === "done" ? note("Aucune commune trouvée.") : "");
}

// pickAttr: data-select-politician opens the fiche in a dialog, data-pick-politician in the panel.
function communeFinder(pickAttr) {
  return `
    <div class="commune-finder">
      <label class="field">
        <span>Trouver mon député</span>
        <input type="search" autocomplete="off" enterkeyhint="search" placeholder="Votre commune ou code postal" value="${escapeHtml(communeSearches.panel.query)}" data-commune-search />
      </label>
      <div class="commune-results" data-commune-results="${pickAttr}">${communeFinderResults(pickAttr)}</div>
    </div>`;
}

function refreshCommuneFinder() {
  const container = analysisContent.querySelector("[data-commune-results]");
  if (container) {
    container.innerHTML = communeFinderResults(container.dataset.communeResults);
  }
}

// ---------------------------------------------------------------- following

// Deputies the signed-in visitor follows (email alerts). Loaded once signed in.
const follows = { ids: new Set(), list: [], limit: 10, busy: false, changes: 0 };

function canFollow(person) {
  return Boolean(person) && person.party !== "UNLABELED";
}

// The deputy's own page: only a deputy with a public vote or a speech has one
// (the server answers 404 otherwise), never a minister or an unnamed speaker.
function hasDeputyFiche(person) {
  return Boolean(person) && !isOtherParty(person.party) && Boolean(person.acteurId) && (person.speechCount > 0 || Boolean(person.votedFrom));
}

// The deputy's page is the deputy's home (2026-12-17): the tool's analyses
// live there, on the theme page when a theme is chosen.
function deputyFichePath(person, themeId = state.themeId) {
  const base = `/depute/${encodeURIComponent(person.id)}`;
  return themeId && themeMap.has(themeId) ? `${base}/theme/${encodeURIComponent(themeId)}` : base;
}

function deputyFicheLink(person) {
  if (!hasDeputyFiche(person)) {
    return "";
  }
  return `<a class="share-button fiche-link" href="${deputyFichePath(person)}">Voir la fiche</a>`;
}

function followButton(person) {
  if (!canFollow(person)) {
    return "";
  }
  const on = follows.ids.has(person.id);
  const name = nameParts(person.name).join(" ") || person.name;
  return `<button class="follow-button${on ? " is-on" : ""}" type="button" data-follow="${escapeHtml(person.id)}" aria-pressed="${on}" title="${escapeHtml(
    on ? `Vous recevez un email quand ${name} prend la parole ou vote` : `Recevoir un email quand ${name} prend la parole ou vote`,
  )}">${on ? "Suivi ✓" : "Suivre"}</button>`;
}

function setFollows(payload) {
  follows.list = payload?.follows || [];
  follows.ids = new Set(follows.list.map((item) => item.id));
  follows.limit = payload?.limit || follows.limit;
  renderAccountFollows();
}

async function loadFollows() {
  if (!Gate.state.session) {
    setFollows(null);
    return;
  }
  const changes = follows.changes;
  const response = await fetch("/api/follows", { credentials: "include", headers: { Accept: "application/json" } }).catch(() => null);
  const payload = response?.ok ? await response.json() : null;
  // A follow made meanwhile carries a newer list.
  if (payload && changes === follows.changes) {
    setFollows(payload);
  }
}

function renderAccountFollows() {
  const box = $("accountFollows");
  if (!box) {
    return;
  }
  box.innerHTML = follows.list.length
    ? `<ul class="account-follow-list">${follows.list
        .map(
          (item) => `
            <li>
              <span class="swatch" data-style="background:${partyColor(item.party)}"></span>
              <span>${escapeHtml(nameParts(item.name).join(" ") || item.name)} <small>${escapeHtml(partyLabel(item.party))}</small></span>
              <button class="gate-secondary" type="button" data-unfollow="${escapeHtml(item.id)}">Ne plus suivre</button>
            </li>`,
        )
        .join("")}</ul>
       <p class="source-note">Un email après chaque mise à jour des données, seulement s'il y a du nouveau. Jusqu'à ${fmtInt(follows.limit)} députés.</p>`
    : note("Vous ne suivez aucun député. Ouvrez une fiche et cliquez sur « Suivre » pour recevoir un email quand il ou elle prend la parole ou vote.");
}

async function changeFollow(personId, on) {
  if (follows.busy) {
    return;
  }
  const person = politiciansById.get(personId);
  const name = nameParts(person?.name).join(" ") || person?.name || "";
  follows.busy = true;
  try {
    const response = await fetch(on ? "/api/follows" : `/api/follows/${encodeURIComponent(personId)}`, {
      method: on ? "POST" : "DELETE",
      credentials: "include",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: on ? JSON.stringify({ politicianId: personId }) : undefined,
    });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401) {
      Gate.updateFrom({ session: null });
      askToFollow(personId);
      return;
    }
    if (!response.ok) {
      Gate.toast(
        payload.error === "follow_limit"
          ? `Vous suivez déjà ${fmtInt(payload.limit || follows.limit)} députés, le maximum. Retirez-en un depuis « Votre compte ».`
          : "L'opération a échoué. Réessayez dans un instant.",
        "error",
      );
      return;
    }
    follows.changes += 1;
    setFollows(payload);
    if (on) {
      Gate.toast(`Vous suivez ${name} : un email quand il y a du nouveau, désabonnement en un clic.`, "success");
    }
  } finally {
    follows.busy = false;
    render();
  }
}

function askToFollow(personId) {
  const person = politiciansById.get(personId);
  const name = nameParts(person?.name).join(" ") || person?.name || "";
  Gate.show({
    title: `Suivre ${name}`,
    lead: `Recevez un email quand ${name} prend la parole ou vote à l'Assemblée. Confirmez simplement votre adresse : c'est gratuit, et un clic suffit pour arrêter.`,
    returnTo: `?depute=${encodeURIComponent(personId)}&suivre=${encodeURIComponent(personId)}`,
    retry: () => changeFollow(personId, true),
    newsletter: true,
  });
}

function toggleFollow(personId) {
  if (!Gate.state.session) {
    askToFollow(personId);
    return;
  }
  changeFollow(personId, !follows.ids.has(personId));
}

// ---------------------------------------------------------------- theme alerts

// Themes the signed-in visitor follows: one email a day when a text of the
// theme comes on the agenda, is debated or voted, or a committee hears someone
// on it. Only a theme, never a domain; each follow asks for explicit consent.
const themeFollows = { ids: new Set(), list: [], busy: false, changes: 0, pending: "" };

function canFollowTheme(themeId) {
  return themeMap.get(themeId)?.type === "theme";
}

function themeFollowButton(themeId) {
  if (!canFollowTheme(themeId)) {
    return "";
  }
  const on = themeFollows.ids.has(themeId);
  const label = themeMap.get(themeId)?.label || themeId;
  return `<button class="follow-button${on ? " is-on" : ""}" type="button" data-theme-follow="${escapeHtml(themeId)}" aria-pressed="${on}" title="${escapeHtml(
    on
      ? `Vous recevez un email quand il y a du nouveau sur « ${label} »`
      : `Recevoir un email quand un texte sur « ${label} » arrive en séance, est voté, ou qu'une commission en parle`,
  )}">${on ? "Abonné·e ✓" : "S'abonner"}</button>`;
}

function setThemeFollows(payload) {
  themeFollows.list = payload?.themes || [];
  themeFollows.ids = new Set(themeFollows.list.map((item) => item.id));
  renderAccountThemes();
}

async function loadThemeFollows() {
  if (!Gate.state.session) {
    setThemeFollows(null);
    return;
  }
  const changes = themeFollows.changes;
  const response = await fetch("/api/theme-follows", { credentials: "include", headers: { Accept: "application/json" } }).catch(() => null);
  const payload = response?.ok ? await response.json() : null;
  if (payload && changes === themeFollows.changes) {
    setThemeFollows(payload);
  }
}

function renderAccountThemes() {
  const box = $("accountThemes");
  if (!box) {
    return;
  }
  box.innerHTML = themeFollows.list.length
    ? `<ul class="account-follow-list">${themeFollows.list
        .map(
          (item) => `
            <li>
              <span>${escapeHtml(item.label)}</span>
              <button class="gate-secondary" type="button" data-theme-unfollow="${escapeHtml(item.id)}">Se désabonner</button>
            </li>`,
        )
        .join("")}</ul>
       <p class="source-note">Un email par jour au plus, vers 9 h, seulement s'il y a du nouveau.</p>`
    : note("Vous ne suivez aucun thème. Ouvrez un thème et cliquez sur « S'abonner » pour savoir quand un texte arrive en séance, est voté, ou qu'une commission en parle.");
}

async function changeThemeFollow(themeId, on) {
  if (themeFollows.busy) {
    return;
  }
  const label = themeMap.get(themeId)?.label || themeId;
  themeFollows.busy = true;
  try {
    const response = await fetch(on ? "/api/theme-follows" : `/api/theme-follows/${encodeURIComponent(themeId)}`, {
      method: on ? "POST" : "DELETE",
      credentials: "include",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: on ? JSON.stringify({ theme: themeId, consent: true }) : undefined,
    });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401) {
      Gate.updateFrom({ session: null });
      askToFollowTheme(themeId);
      return;
    }
    if (!response.ok) {
      Gate.toast("L'opération a échoué. Réessayez dans un instant.", "error");
      return;
    }
    themeFollows.changes += 1;
    setThemeFollows(payload);
    if (on) {
      Gate.toast(`Vous êtes abonné·e à « ${label} » : un email par jour au plus, désabonnement en un clic.`, "success");
    }
  } finally {
    themeFollows.busy = false;
    render();
  }
}

// The consent dialog: the follow is recorded only from its button.
function openThemeConsent(themeId) {
  const label = themeMap.get(themeId)?.label || themeId;
  themeFollows.pending = themeId;
  $("themeFollowTitle").textContent = `S'abonner à « ${label} »`;
  $("themeFollowLead").textContent =
    `Recevez un email quand un texte sur « ${label} » est inscrit à l'ordre du jour, débattu ou voté, et quand une commission organise une audition sur ce thème. Un email par jour au plus, seulement s'il y a du nouveau.`;
  window.HemiscopeLettre?.followBox($("themeFollowNewsletter"));
  const consent = $("themeFollowDialog");
  if (!consent.open) {
    consent.showModal();
  }
}

function askToFollowTheme(themeId) {
  const label = themeMap.get(themeId)?.label || themeId;
  Gate.show({
    title: `S'abonner à « ${label} »`,
    lead: `Recevez un email quand un texte sur ce thème arrive en séance, est voté, ou qu'une commission en parle. Confirmez simplement votre adresse : c'est gratuit, et un clic suffit pour arrêter.`,
    returnTo: `?theme=${encodeURIComponent(themeId)}&abonner=${encodeURIComponent(themeId)}`,
    retry: () => openThemeConsent(themeId),
  });
}

function toggleThemeFollow(themeId) {
  if (!Gate.state.session) {
    askToFollowTheme(themeId);
    return;
  }
  if (themeFollows.ids.has(themeId)) {
    changeThemeFollow(themeId, false);
    return;
  }
  openThemeConsent(themeId);
}

$("themeFollowConfirm").addEventListener("click", () => {
  const themeId = themeFollows.pending;
  const box = $("themeFollowNewsletter");
  // A separate consent from the article 9 one: the newsletter records the
  // source « suivi » only, never the theme.
  const newsletter = Boolean(box?.checked && !box.closest("[data-newsletter-box]").hidden);
  $("themeFollowDialog").close();
  if (themeId) {
    changeThemeFollow(themeId, true);
  }
  if (newsletter) {
    window.HemiscopeLettre?.followSubscribe();
  }
});
$("themeFollowCancel").addEventListener("click", () => $("themeFollowDialog").close());
$("closeThemeFollow").addEventListener("click", () => $("themeFollowDialog").close());

// ---------------------------------------------------------------- sharing

const SHARE_KEYS = { depute: "depute", groupe: "groupe", theme: "theme" };

// Lucide « share-2 », 2 px stroke as the icons of DESIGN.md.
const SHARE_ICON =
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line></svg>';

function shareButton(kind, id) {
  return `<button class="share-button is-icon" type="button" data-share="${kind}" data-share-id="${escapeHtml(id)}" aria-haspopup="menu" aria-expanded="false" aria-label="Partager" title="Partager">${SHARE_ICON}</button>`;
}

function shareUrl(kind, id) {
  return `${window.location.origin}/?${SHARE_KEYS[kind]}=${encodeURIComponent(id)}`;
}

function shareMessage(kind, id) {
  if (kind === "depute") {
    const person = politiciansById.get(id);
    const name = nameParts(person?.name).join(" ") || person?.name || "";
    const pronoun = isFeminine(person) ? "elle" : "il";
    const sheIf = pronoun === "elle" ? "si elle" : "s'il";
    const view = views.get(politicianPath(id));
    // The line must match the share card, which covers the whole corpus.
    const favorite = view && isAllPeriod() && !state.themeId ? view.flavor?.interruptions?.favorites?.[0] : null;
    const phrase = !favorite && view && isAllPeriod() && !state.themeId ? signatureRow(view.words?.distinctive) : null;
    const title = `Ce que dit ${name} à l'Assemblée nationale`;
    const text = favorite
      ? `« ${favorite.quote} » : l'interruption que ${name} reprend le plus à l'Assemblée. Ce qu'${pronoun} dit vraiment, et ${sheIf} vote comme ${pronoun} parle :`
      : phrase
        ? `« ${phrase.ngram} » : l'expression qui distingue ${name} à l'Assemblée. Ce qu'${pronoun} dit vraiment, et ${sheIf} vote comme ${pronoun} parle :`
        : `Ce que ${name} dit vraiment à l'Assemblée, et ${sheIf} vote comme ${pronoun} parle :`;
    return { title, text };
  }
  if (kind === "groupe") {
    const label = partyLabel(id);
    return {
      title: `Ce que dit le groupe ${label} à l'Assemblée nationale`,
      text: `Ce que dit le groupe ${label} à l'Assemblée : ses sujets, ses votes et les expressions qui le distinguent.`,
    };
  }
  const label = themeLabel(id);
  return {
    title: `${label} : qui en parle à l'Assemblée nationale`,
    text: `${label} : qui en parle à l'Assemblée, et comment votent les groupes ?`,
  };
}

function shareLinks(kind, id) {
  const url = shareUrl(kind, id);
  const { title, text } = shareMessage(kind, id);
  const enc = encodeURIComponent;
  return [
    ["WhatsApp", `https://wa.me/?text=${enc(`${text}\n${url}`)}`],
    ["X", `https://x.com/intent/tweet?text=${enc(text)}&url=${enc(url)}`],
    ["Bluesky", `https://bsky.app/intent/compose?text=${enc(`${text} ${url}`)}`],
    ["Facebook", `https://www.facebook.com/sharer/sharer.php?u=${enc(url)}`],
    ["LinkedIn", `https://www.linkedin.com/sharing/share-offsite/?url=${enc(url)}`],
    ["E-mail", `mailto:?subject=${enc(title)}&body=${enc(`${text}\n\n${url}`)}`],
  ];
}

let shareMenu = null;
let shareAnchor = null;

function closeShareMenu() {
  if (shareMenu) {
    shareMenu.hidden = true;
  }
  shareAnchor?.setAttribute("aria-expanded", "false");
  shareAnchor = null;
}

function openShareMenu(button) {
  const { share: kind, shareId: id } = button.dataset;
  if (!SHARE_KEYS[kind] || !id) {
    return;
  }
  if (shareAnchor === button) {
    closeShareMenu();
    return;
  }
  closeShareMenu();
  if (!shareMenu) {
    shareMenu = document.createElement("div");
    shareMenu.className = "share-menu";
    shareMenu.setAttribute("role", "menu");
  }
  // Inside an open modal dialog, only the dialog's subtree is clickable.
  (button.closest("dialog") || document.body).append(shareMenu);
  shareMenu.innerHTML = `
    ${shareLinks(kind, id)
      .map(([label, href]) => `<a role="menuitem" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`)
      .join("")}
    <button type="button" role="menuitem" data-share-copy="${escapeHtml(shareUrl(kind, id))}">Copier le lien</button>
    ${navigator.share ? `<button type="button" role="menuitem" data-share-native="${kind}" data-share-id="${escapeHtml(id)}">Autres applications…</button>` : ""}`;
  shareMenu.hidden = false;
  const rect = button.getBoundingClientRect();
  const width = shareMenu.offsetWidth;
  shareMenu.style.top = `${Math.round(rect.bottom + 6)}px`;
  shareMenu.style.left = `${Math.round(Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)))}px`;
  shareAnchor = button;
  button.setAttribute("aria-expanded", "true");
  shareMenu.querySelector("[role=menuitem]")?.focus();
}

async function copyShareLink(button) {
  const url = button.dataset.shareCopy;
  try {
    await navigator.clipboard.writeText(url);
    Gate.toast("Lien copié : collez-le où vous voulez.", "success");
  } catch {
    window.prompt("Copiez ce lien :", url);
  }
  closeShareMenu();
}

async function nativeShare(button) {
  const { shareNative: kind, shareId: id } = button.dataset;
  const { title, text } = shareMessage(kind, id);
  closeShareMenu();
  try {
    await navigator.share({ title, text, url: shareUrl(kind, id) });
  } catch {
    // Cancelled by the visitor.
  }
}

// ---------------------------------------------------------------- error reports

const reportDialog = $("reportDialog");
const REPORT_ERRORS = {
  invalid_message: "Décrivez l'erreur en quelques mots (10 caractères au moins).",
  invalid_email: "Cette adresse email n'est pas valide.",
  rate_limited: "Trop de signalements depuis cette connexion. Réessayez dans une heure.",
};
let reportSubject = "accueil";

function reportTarget(fromDialog, about = "") {
  if (about === "palmares") {
    return {
      subject: "palmares",
      label: `Le palmarès de l'hémicycle, ${periodLabel()}`,
      prefill: `Palmarès de l'hémicycle, ${periodLabel()}. Liste et député concernés : `,
    };
  }
  const person = politiciansById.get(state.selectedId);
  if (person && (fromDialog || state.tab === "depute")) {
    return { subject: `depute:${person.id}`, label: person.name };
  }
  const partyId = currentPartyId();
  if (state.tab === "groupe" && partyId) {
    return { subject: `groupe:${partyId}`, label: `Groupe ${partyLabel(partyId)}` };
  }
  if (state.tab === "themes" && state.themeId) {
    return { subject: `theme:${state.themeId}`, label: `Thème « ${themeLabel(state.themeId)} »` };
  }
  if (state.tab === "assemblee") {
    return { subject: "assemblee", label: "L'Assemblée, vue d'ensemble" };
  }
  if (state.tab === "votes" && state.voteNumber) {
    return { subject: `scrutin:${state.voteNumber}`, label: `Le scrutin n° ${state.voteNumber}` };
  }
  if (state.tab === "textes") {
    return { subject: "textes", label: "La liste des textes débattus" };
  }
  if (state.tab === "auditions") {
    return { subject: "auditions", label: "La liste des auditions" };
  }
  if (state.tab === "style") {
    return { subject: "style", label: "Les styles de parole" };
  }
  return { subject: "accueil", label: "La page d'accueil" };
}

function reportLine(fromDialog = false, about = "") {
  const aboutAttr = about ? ` data-report-about="${escapeHtml(about)}"` : "";
  return `<p class="report-line">Une erreur ? <button type="button" class="link-button" data-report="${fromDialog ? "dialog" : "panel"}"${aboutAttr}>Signaler une erreur</button></p>`;
}

function showReportError(message) {
  $("reportError").textContent = message;
  $("reportError").hidden = !message;
}

function openReport(button) {
  const target = reportTarget(button.dataset.report === "dialog", button.dataset.reportAbout || "");
  reportSubject = target.subject;
  $("reportAbout").textContent = target.label;
  if (target.prefill && !$("reportMessage").value.trim()) {
    $("reportMessage").value = target.prefill;
  }
  showReportError("");
  reportDialog.showModal();
  $("reportMessage").focus();
}

// « Signaler une erreur » in a « voir les N » window (counted.js): the form
// names the indicator, the deputy and the period.
if (window.HemiscopeCounted) {
  window.HemiscopeCounted.onReport = (target) => {
    reportSubject = target.subject;
    $("reportAbout").textContent = target.label;
    if (!$("reportMessage").value.trim()) {
      $("reportMessage").value = target.prefill;
    }
    showReportError("");
    reportDialog.showModal();
    $("reportMessage").focus();
  };
}

async function sendReport(event) {
  event.preventDefault();
  const message = $("reportMessage").value.trim();
  if (message.length < 10) {
    showReportError(REPORT_ERRORS.invalid_message);
    return;
  }
  const submit = $("reportSubmit");
  submit.disabled = true;
  try {
    const response = await fetch("/api/reports", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        subject: reportSubject,
        page: window.location.search,
        message,
        email: $("reportEmail").value.trim(),
        website: $("reportWebsite").value,
      }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      showReportError(REPORT_ERRORS[payload.error] || "L'envoi a échoué. Réessayez dans un instant.");
      return;
    }
    const answered = Boolean($("reportEmail").value.trim());
    $("reportForm").reset();
    reportDialog.close();
    Gate.toast(answered ? "Merci : nous vous répondons sous 48 heures." : "Merci : nous vérifions sous 48 heures.", "success");
  } catch {
    showReportError("L'envoi a échoué. Vérifiez votre connexion et réessayez.");
  } finally {
    submit.disabled = false;
  }
}

$("reportForm").addEventListener("submit", sendReport);
$("closeReport").addEventListener("click", () => reportDialog.close());

function catalogDomains() {
  return (data?.analytics?.themes || []).filter((theme) => theme.type === "domain");
}

function childThemes(domainId) {
  return (data?.analytics?.themes || []).filter(
    (theme) => theme.type === "theme" && theme.parent === domainId && theme.id !== domainId,
  );
}

function isOtherParty(partyId) {
  return OTHER_PARTIES.has(partyId);
}

function partyVisible(partyId) {
  return state.showOthers || !isOtherParty(partyId) || state.partyFilter === partyId;
}

// ---------------------------------------------------------------- periods

function corpusMonths() {
  return data?.analytics?.months || [];
}

function shiftMonth(ym, delta) {
  const [year, month] = ym.split("-").map(Number);
  const total = year * 12 + (month - 1) + delta;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

function clampMonth(ym) {
  const months = corpusMonths();
  if (!months.length || !ym) {
    return ym;
  }
  if (ym < months[0]) {
    return months[0];
  }
  if (ym > months[months.length - 1]) {
    return months[months.length - 1];
  }
  return ym;
}

function periodPresets() {
  const sessions = data?.analytics?.sessions || [];
  return [
    { id: "all", label: "Toute la législature" },
    { id: "12m", label: "12 derniers mois" },
    { id: "3m", label: "3 derniers mois" },
    ...sessions.map((session) => ({ id: session.id, label: session.label, session })),
    { id: "custom", label: "Période personnalisée…" },
  ];
}

function periodRange() {
  const months = corpusMonths();
  const first = months[0] || "";
  const last = months[months.length - 1] || "";
  const preset = state.period.preset;
  if (preset === "12m" || preset === "3m") {
    return { from: clampMonth(shiftMonth(last, preset === "12m" ? -11 : -2)), to: last };
  }
  if (preset === "custom") {
    return { from: clampMonth(state.period.from || first), to: clampMonth(state.period.to || last) };
  }
  const session = periodPresets().find((option) => option.id === preset)?.session;
  if (session) {
    return { from: clampMonth(session.from.slice(0, 7)), to: clampMonth(session.to.slice(0, 7)) };
  }
  return { from: first, to: last };
}

function isAllPeriod() {
  const { from, to } = periodRange();
  const months = corpusMonths();
  return state.period.preset === "all" || (from === months[0] && to === months[months.length - 1]);
}

function periodLabel() {
  const { from, to } = periodRange();
  const span = from === to ? fmtMonth(from) : `${fmtMonth(from)} – ${fmtMonth(to)}`;
  return state.period.preset === "all" ? `toute la législature (${span})` : span;
}

// ---------------------------------------------------------------- views

function apiPath(base, extra = {}) {
  const params = new URLSearchParams();
  if (!isAllPeriod()) {
    const { from, to } = periodRange();
    params.set("from", from);
    params.set("to", to);
  }
  Object.entries(extra).forEach(([key, value]) => {
    if (value) {
      params.set(key, value);
    }
  });
  const query = params.toString();
  return query ? `${base}?${query}` : base;
}

const politicianPath = (id) => apiPath(`/api/politician/${encodeURIComponent(id)}`, { theme: state.themeId });
const partyPath = (id) => apiPath(`/api/party/${encodeURIComponent(id)}`);
const themePath = (id) => apiPath(`/api/theme/${encodeURIComponent(id)}`);
const assemblyPath = () => apiPath("/api/assembly");

function currentPartyId() {
  return state.partyId || (state.partyFilter !== "ALL" ? state.partyFilter : null);
}

function neededPaths() {
  const paths = [];
  if (!isAllPeriod() || state.tab === "assemblee") {
    paths.push(assemblyPath());
  }
  if (state.themeId) {
    paths.push(themePath(state.themeId));
  }
  if (state.selectedId && (state.tab === "depute" || dialog.open)) {
    paths.push(politicianPath(state.selectedId));
  }
  if (state.tab === "groupe" && currentPartyId()) {
    paths.push(partyPath(currentPartyId()));
  }
  return paths;
}

async function load() {
  const missing = neededPaths().filter((path) => !views.has(path) && viewStatus.get(path) !== "loading");
  if (!missing.length) {
    return;
  }
  const interactionId = Gate.newInteractionId();
  missing.forEach((path) => viewStatus.set(path, "loading"));
  render();
  await Promise.all(
    missing.map(async (path) => {
      try {
        views.set(path, await Gate.view(path, { interactionId }));
        viewStatus.delete(path);
      } catch (error) {
        const code = error?.code;
        const statusByCode = { quota_exceeded: "locked", not_found: "missing", account_rate_limited: "throttled" };
        viewStatus.set(path, statusByCode[code] || "error");
        if (!statusByCode[code]) {
          console.error(error);
        }
      }
    }),
  );
  render();
}

function statusBlock(path) {
  const status = viewStatus.get(path);
  if (status === "locked") {
    return `
      <div class="locked-card">
        <p><strong>Vous avez atteint les ${fmtInt(Gate.state.quota?.limit || 10)} analyses sans inscription.</strong></p>
        <p>Tout reste gratuit : confirmez votre adresse email pour continuer sans limite.</p>
        <button class="gate-submit" type="button" data-open-gate="true">Confirmer mon email</button>
      </div>`;
  }
  if (status === "missing") {
    return note("Aucune donnée pour cette sélection.");
  }
  if (status === "throttled") {
    return `${note("Trop d'analyses demandées en peu de temps depuis ce compte. Patientez une minute, ou revenez demain si vous avez dépassé la limite quotidienne.")}<button class="gate-secondary" type="button" data-retry="true">Réessayer</button>`;
  }
  if (status === "error") {
    return `${note("Cette analyse n'a pas pu être chargée.")}<button class="gate-secondary" type="button" data-retry="true">Réessayer</button>`;
  }
  return `<p class="source-note loading-note">Chargement de l'analyse…</p>`;
}

// ---------------------------------------------------------------- URL state

function writeUrl() {
  const params = new URLSearchParams();
  if (state.tab !== "themes") {
    params.set("onglet", state.tab);
  }
  if (state.selectedId) {
    params.set("depute", state.selectedId);
  }
  if (state.partyId) {
    params.set("groupe", state.partyId);
  }
  if (state.themeId) {
    params.set("theme", state.themeId);
  }
  if (state.tab === "votes" && state.voteNumber) {
    params.set("scrutin", String(state.voteNumber));
  }
  if (state.period.preset !== "all") {
    params.set("periode", state.period.preset);
    if (state.period.preset === "custom") {
      const { from, to } = periodRange();
      params.set("du", from);
      params.set("au", to);
    }
  }
  if (isScientific()) {
    params.set("mode", "detaille");
  }
  const query = params.toString();
  // "/" without a query is the home page: the dashboard keeps its own address.
  window.history.replaceState(null, "", `/hemicycle${query ? `?${query}` : ""}`);
  document.title = `${pageTitle()} · Hemiscope`;
  markCurrentNav();
}

// The site header has one entry for the votes tab and one for the rest of
// the dashboard: keep its "current page" mark on the tab shown.
function markCurrentNav() {
  const current = state.tab === "votes" ? "votes" : "deputes";
  document.querySelectorAll(".site-nav [data-nav]").forEach((link) => {
    if (link.dataset.nav === current) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  });
}

// Same titles as the server-rendered page of a shared link (server/src/share.ts).
function pageTitle() {
  const person = state.tab === "depute" ? politiciansById.get(state.selectedId) : null;
  if (person) {
    return `Ce que dit ${nameParts(person.name).join(" ") || person.name} à l'Assemblée nationale`;
  }
  if (state.tab === "groupe" && state.partyId) {
    return `Ce que dit le groupe ${partyLabel(state.partyId)} à l'Assemblée nationale`;
  }
  if (state.tab === "themes" && state.themeId) {
    return `${themeLabel(state.themeId)} : qui en parle à l'Assemblée et comment votent les groupes`;
  }
  if (state.tab === "votes") {
    return state.voteNumber ? `Qui a voté quoi au scrutin n° ${state.voteNumber}` : "Qui vote quoi à l'Assemblée nationale";
  }
  if (state.tab === "textes") {
    return "Les textes débattus à l'Assemblée nationale";
  }
  if (state.tab === "auditions") {
    return "Les auditions des commissions de l'Assemblée nationale";
  }
  return "Hemiscope : ce que disent et votent vos député·es";
}

function readUrl() {
  const params = new URLSearchParams(window.location.search);
  const monthPattern = /^\d{4}-\d{2}$/;
  state.mode = params.get("mode") === "detaille" ? "scientific" : "citizen";
  const tab = params.get("onglet");
  if (TABS.includes(tab) && (tab !== "style" || isScientific())) {
    state.tab = tab;
  }
  const person = params.get("depute");
  if (person && politiciansById.has(person)) {
    state.selectedId = person;
    if (!tab) {
      state.tab = "depute";
    }
  }
  const party = params.get("groupe");
  if (party && partyMap.has(party)) {
    state.partyId = party;
    if (!tab && !person) {
      state.tab = "groupe";
    }
  }
  const theme = params.get("theme");
  if (theme && themeMap.has(theme)) {
    state.themeId = theme;
  }
  const scrutin = Number(params.get("scrutin"));
  if (Number.isInteger(scrutin) && scrutin > 0) {
    state.voteNumber = scrutin;
    if (!tab) {
      state.tab = "votes";
    }
  }
  const preset = params.get("periode");
  if (preset && periodPresets().some((option) => option.id === preset)) {
    state.period.preset = preset;
    if (preset === "custom") {
      const from = params.get("du");
      const to = params.get("au");
      state.period.from = monthPattern.test(from || "") ? from : "";
      state.period.to = monthPattern.test(to || "") ? to : "";
    }
  }
  const selected = politiciansById.get(state.selectedId);
  if (selected && isOtherParty(selected.party)) {
    state.showOthers = true;
  }
  // The search box of the home page.
  state.search = (params.get("q") || "").trim().slice(0, 80);
}

// One user action: update the state, then render and fetch.
function commit() {
  writeUrl();
  render();
  load();
  loadVotes();
  loadTexts();
  loadHearings();
}

// ---------------------------------------------------------------- controls

function renderChrome() {
  document.body.dataset.mode = state.mode;
  document.querySelectorAll("[data-audience-mode]").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.audienceMode === state.mode);
  });
  document.querySelectorAll(".tab").forEach((tab) => {
    const active = tab.dataset.tab === state.tab;
    tab.classList.toggle("is-active", active);
    tab.setAttribute("aria-selected", active ? "true" : "false");
    // Roving tabindex: Tab reaches the active tab, the arrows the others.
    tab.tabIndex = active ? 0 : -1;
    if (active) {
      analysisContent.setAttribute("aria-labelledby", tab.id);
      revealTab(tab);
    }
    markThemeTab(tab);
  });
  document.querySelectorAll("[data-seat-metric]").forEach((button) => {
    const active = button.dataset.seatMetric === state.seatMetric;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
  });
}

// On phones the tab row scrolls sideways: keep the active tab in view
// without scrolling the page itself.
function revealTab(tab) {
  const list = tab.parentElement;
  if (!list || list.scrollWidth <= list.clientWidth) {
    return;
  }
  const left = tab.offsetLeft; // .tabs is positioned (styles.css)
  if (left < list.scrollLeft || left + tab.offsetWidth > list.scrollLeft + list.clientWidth) {
    list.scrollLeft = Math.max(0, left - 16);
  }
}

// A dot on the tabs the chosen theme filters, read out as words too.
function markThemeTab(tab) {
  const filtered = Boolean(state.themeId) && tab.dataset.tab !== "themes" && THEME_TABS.has(tab.dataset.tab);
  let mark = tab.querySelector(".tab-theme-mark");
  if (filtered && !mark) {
    mark = document.createElement("span");
    mark.className = "tab-theme-mark";
    mark.innerHTML = `<span class="visually-hidden">, filtré par thème</span>`;
    tab.append(mark);
  }
  if (mark) {
    mark.hidden = !filtered;
  }
  tab.classList.toggle("follows-theme", filtered);
}

function renderPeriodControl() {
  const presets = periodPresets();
  if (periodSelect.options.length !== presets.length) {
    periodSelect.innerHTML = presets
      .map((option) => `<option value="${escapeHtml(option.id)}">${escapeHtml(option.label)}</option>`)
      .join("");
  }
  periodSelect.value = state.period.preset;
  const custom = state.period.preset === "custom";
  periodCustom.hidden = !custom;
  const months = corpusMonths();
  const { from, to } = periodRange();
  [periodFrom, periodTo].forEach((input) => {
    input.min = months[0] || "";
    input.max = months[months.length - 1] || "";
  });
  if (custom) {
    periodFrom.value = from;
    periodTo.value = to;
  }
  periodSelect.title = `Période analysée : ${periodLabel()}`;
}

function populatePartyFilter() {
  const options = [
    `<option value="ALL">Tous les groupes</option>`,
    ...data.parties
      .filter((party) => party.politicianCount > 0 && (state.showOthers || !isOtherParty(party.id)))
      .map(
        (party) =>
          `<option value="${escapeHtml(party.id)}">${escapeHtml(party.label)} (${fmtInt(party.politicianCount)})</option>`,
      ),
  ];
  partyFilter.innerHTML = options.join("");
  partyFilter.value = state.partyFilter;
  if (partyFilter.value !== state.partyFilter) {
    state.partyFilter = "ALL";
    partyFilter.value = "ALL";
  }
}

function matchingThemes(domain) {
  const term = normalize(state.themeQuery.trim());
  const children = childThemes(domain.id);
  if (!term) {
    return { domainMatches: true, children };
  }
  const matches = (theme) => normalize(`${theme.label} ${theme.committee || ""}`).includes(term);
  return { domainMatches: matches(domain), children: children.filter(matches) };
}

function renderThemeMenu() {
  if (!state.themeMenuOpen) {
    themeMenu.hidden = true;
    themeMenu.innerHTML = "";
    return;
  }
  const sections = [
    `<button class="theme-option ${state.themeId ? "" : "is-active"}" type="button" data-theme-id="">Tous les thèmes</button>`,
  ];
  catalogDomains().forEach((domain) => {
    const { domainMatches, children } = matchingThemes(domain);
    if (!domainMatches && !children.length) {
      return;
    }
    sections.push(`
      <button class="theme-option theme-option-domain ${domain.id === state.themeId ? "is-active" : ""}" type="button" data-theme-id="${escapeHtml(domain.id)}">
        ${escapeHtml(domain.label)}
        <small>Tout le domaine</small>
      </button>`);
    children.forEach((theme) => {
      sections.push(`
        <button class="theme-option theme-option-child ${theme.id === state.themeId ? "is-active" : ""}" type="button" data-theme-id="${escapeHtml(theme.id)}">
          ${escapeHtml(theme.label)}
        </button>`);
    });
  });
  if (sections.length === 1) {
    sections.push(note("Aucun thème ne correspond.", "theme-option-label"));
  }
  themeMenu.innerHTML = sections.join("");
  themeMenu.hidden = false;
}

function renderThemeContext() {
  if (!state.themeId) {
    themeContext.hidden = true;
    themeContext.innerHTML = "";
    return;
  }
  const view = views.get(themePath(state.themeId));
  const meta = view
    ? `${plural(view.stats.politicians, "personne en a parlé", "personnes en ont parlé")} · ${plural(view.stats.speeches, "intervention", "interventions")} sur ${escapeHtml(periodLabel())}`
    : "Chargement…";
  themeContext.hidden = false;
  themeContext.innerHTML = `
    <span class="theme-chip">
      ${escapeHtml(themeLabel(state.themeId))}
      <button type="button" data-theme-id="" aria-label="Retirer le thème">×</button>
    </span>
    <span class="theme-context-meta">${meta}. Les sièges vides n'ont pas abordé ce thème. Ce thème filtre ${THEME_TAB_NAMES} (repérés par un point), pas les onglets Groupe et Assemblée.</span>`;
}

function syncControls() {
  renderChrome();
  renderPeriodControl();
  populatePartyFilter();
  searchInput.value = state.search;
  const theme = themeMap.get(state.themeId);
  themeSearch.value = theme && !state.themeMenuOpen ? theme.label : state.themeQuery;
  themeSearch.placeholder = theme ? theme.label : "Tous les thèmes";
  showOthers.checked = state.showOthers;
  renderThemeMenu();
  renderThemeContext();
}

function renderSummary() {
  const assembly = views.get(assemblyPath());
  const metrics = assembly
    ? [
        [fmtCompact(assembly.totals.speeches), "interventions"],
        [fmtCompact(assembly.totals.words), "mots prononcés"],
        [fmtInt(assembly.totals.sittings), "séances"],
        [fmtInt(assembly.totals.votes), "scrutins"],
      ]
    : [
        [fmtInt(SEATS), "député·es"],
        [fmtCompact(data.meta.totalSpeeches), "interventions"],
        [fmtCompact(data.meta.totalWords), "mots prononcés"],
        [fmtInt(data.parties.filter((party) => party.politicianCount > 0 && !isOtherParty(party.id)).length), "groupes"],
      ];
  // One light line of figures: it scrolls sideways on a phone rather than
  // taking the first screen.
  $("summaryStrip").innerHTML = `
    <ul class="summary-figures" aria-label="En chiffres">
      ${metrics
        .map(([value, label]) => `<li class="metric"><strong class="metric-value">${escapeHtml(value)}</strong> <span class="metric-label">${escapeHtml(label)}</span></li>`)
        .join("")}
    </ul>
    <p class="summary-period">Période : <span>${escapeHtml(periodLabel())}</span></p>`;
}

function renderSearchResults() {
  const term = normalize(state.search.trim());
  if (!term) {
    searchResults.classList.remove("is-visible");
    searchResults.innerHTML = "";
    return;
  }
  const matches = data.politicians
    .filter((person) => normalize(person.name).includes(term))
    .sort((a, b) => (b.words || 0) - (a.words || 0))
    .slice(0, 10);
  const communes = communeResultsHtml("top", "data-select-politician", 2);
  searchResults.classList.add("is-visible");
  const people = matches
    .map(
      (person) => `
        <button class="result-button" type="button" data-select-politician="${escapeHtml(person.id)}">
          ${escapeHtml(person.name)} · ${escapeHtml(partyLabel(person.party))}
        </button>`,
    )
    .join("");
  searchResults.innerHTML = people || communes ? `${people}${communes}` : note("Aucun député ni aucune commune ne correspond.");
}

// ---------------------------------------------------------------- hemicycle

const SEAT_ROW_RADII = [116, 169, 222, 275, 328, 381, 434, 486];
const SEAT_RADIUS_MIN = 2.6;
const SEAT_RADIUS_MAX = 14.5;
const SEAT_SCALE_PERCENTILE = 0.9;
const honorifics = new Set(["m", "mme", "mlle", "mr", "dr"]);

function nameParts(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  let index = 0;
  while (index < parts.length && honorifics.has(normalize(parts[index]).replace(/\./g, ""))) {
    index += 1;
  }
  return parts.slice(index);
}

function shortPoliticianName(name) {
  const rest = nameParts(name);
  if (!rest.length) {
    return String(name || "").trim();
  }
  if (rest.length === 1) {
    return rest[0];
  }
  return `${(Array.from(rest[0])[0] || "").toUpperCase()}. ${rest.slice(1).join(" ")}`;
}

function getVisiblePoliticians() {
  const term = normalize(state.search.trim());
  const fromCommunes = term ? new Set(communeMatchesFor("top").flatMap((commune) => communeSeats(commune).map(({ person }) => person?.id))) : null;
  return data.politicians.filter((person) => {
    if (state.partyFilter !== "ALL" && person.party !== state.partyFilter) {
      return false;
    }
    if (!partyVisible(person.party)) {
      return false;
    }
    return !term || normalize(person.name).includes(term) || fromCommunes.has(person.id);
  });
}

function seatStats(person) {
  if (!isAllPeriod()) {
    const assembly = views.get(assemblyPath());
    if (assembly) {
      const row = assembly.chamber?.[person.id];
      return { speeches: row?.[0] || 0, words: row?.[1] || 0, spoke: (row?.[0] || 0) > 0 };
    }
  }
  return { speeches: person.speechCount || 0, words: person.words || 0, spoke: true };
}

function seatMetricValue(person) {
  const stats = seatStats(person);
  return state.seatMetric === "speeches" ? stats.speeches : stats.words;
}

function themeScores() {
  return state.themeId ? views.get(themePath(state.themeId))?.politicianScores || null : null;
}

function buildSectors(visible) {
  const counts = new Map();
  visible.forEach((person) => counts.set(person.party, (counts.get(person.party) || 0) + 1));
  const ordered = data.partyOrder.filter((party) => counts.get(party) > 0);
  const weights = ordered.map((party) => Math.sqrt(counts.get(party)));
  const totalWeight = weights.reduce((sum, value) => sum + value, 0) || 1;
  let cursor = 160;
  const sectors = new Map();
  ordered.forEach((party, index) => {
    const width = (weights[index] / totalWeight) * 140;
    sectors.set(party, { party, count: counts.get(party), start: cursor, end: cursor - width, width, mid: cursor - width / 2 });
    cursor -= width;
  });
  return sectors;
}

function distributeRowCounts(n, radii) {
  if (n <= 0) {
    return radii.map(() => 0);
  }
  const totalWeight = radii.reduce((sum, radius) => sum + radius, 0);
  const exact = radii.map((radius) => (n * radius) / totalWeight);
  const counts = exact.map((value) => Math.floor(value));
  const leftover = n - counts.reduce((sum, count) => sum + count, 0);
  const order = exact
    .map((value, index) => ({ index, frac: value - Math.floor(value) }))
    .sort((a, b) => b.frac - a.frac || b.index - a.index);
  for (let i = 0; i < leftover; i += 1) {
    counts[order[i].index] += 1;
  }
  return counts;
}

function polarPoint(cx, cy, radius, angleDegrees) {
  const radians = (angleDegrees * Math.PI) / 180;
  return { x: cx + radius * Math.cos(radians), y: cy - radius * Math.sin(radians) };
}

function arcPath(cx, cy, radius, start, end, steps = 48) {
  const points = [];
  for (let index = 0; index <= steps; index += 1) {
    points.push(polarPoint(cx, cy, radius, start + ((end - start) * index) / steps));
  }
  return points.map((point, index) => `${index === 0 ? "M" : "L"} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(" ");
}

function svgEl(name, attrs = {}) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", name);
  Object.entries(attrs).forEach(([key, value]) => element.setAttribute(key, value));
  return element;
}

function quantile(values, p) {
  if (!values.length) {
    return 1;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * p;
  const lo = Math.floor(index);
  const hi = Math.ceil(index);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (index - lo);
}

function seatScale() {
  const values = data.politicians.map(seatMetricValue).filter((value) => value > 0);
  return {
    cap: Math.max(1, quantile(values, SEAT_SCALE_PERCENTILE)),
    median: Math.max(1, quantile(values, 0.5)),
  };
}

function seatRadiusForValue(value, scale) {
  const capped = Math.min(Math.max(0, Number(value) || 0), scale.cap);
  return Math.max(SEAT_RADIUS_MIN, SEAT_RADIUS_MAX * Math.sqrt(capped / scale.cap));
}

function seatTooltip(person) {
  const stats = seatStats(person);
  return `${person.name} – ${partyLabel(person.party)} – ${plural(stats.speeches, "intervention", "interventions")} · ${fmtCompact(stats.words)} mots`;
}

// Fills a group's sector left to right in the order of `people`: the first
// person takes the leftmost place, whatever the row.
function layoutPartySeats(people, sector) {
  const rowCounts = distributeRowCounts(people.length, SEAT_ROW_RADII);
  const gap = Math.min(2.4, sector.width / 7);
  const start = sector.start - gap;
  const end = sector.end + gap;
  const slots = [];
  rowCounts.forEach((count, rowIndex) => {
    const stagger = count > 1 && rowIndex % 2 === 1 ? 0.4 : 0;
    for (let index = 0; index < count; index += 1) {
      const theta = start + (end - start) * ((index + 0.5 + stagger) / count);
      slots.push({ theta, rowIndex, ...polarPoint(500, 585, SEAT_ROW_RADII[rowIndex], theta) });
    }
  });
  slots.sort((a, b) => b.theta - a.theta || b.rowIndex - a.rowIndex);
  return people.map((person, index) => ({ person, x: slots[index].x, y: slots[index].y }));
}

// The seats are laid out once, from everyone the chamber can show: a filter, a
// search, a theme, a period or a vote never moves anyone. Inside a group,
// deputies follow their official seat number (published with every public
// vote), highest on the left as in the Assembly; people without one come last.
let chamberLayoutCache = null;

function chamberLayout() {
  const key = `${data.politicians.length}:${state.showOthers}`;
  if (chamberLayoutCache?.key === key) {
    return chamberLayoutCache;
  }
  const people = data.politicians.filter((person) => partyVisible(person.party));
  const sectors = buildSectors(people);
  const seats = [];
  data.partyOrder.forEach((party) => {
    const sector = sectors.get(party);
    const members = people
      .filter((person) => person.party === party)
      .sort((a, b) => (b.place || 0) - (a.place || 0) || a.name.localeCompare(b.name, "fr"));
    if (sector && members.length) {
      seats.push(...layoutPartySeats(members, sector));
    }
  });
  chamberLayoutCache = { key, sectors, seats };
  return chamberLayoutCache;
}

function seatLabelPoint(x, y, extra) {
  const dx = x - 500;
  const dy = y - 585;
  const dist = Math.hypot(dx, dy) || 1;
  return { x: x + (dx / dist) * extra, y: y + (dy / dist) * extra };
}

function renderChamber() {
  const layout = chamberLayout();
  const visible = getVisiblePoliticians();
  const shown = new Set(visible.map((person) => person.id));
  const vote = currentVote();
  const showSeatNames = state.partyFilter !== "ALL";
  chamberSvg.replaceChildren();
  if (vote) {
    // Abstention seats carry a hatched half-disc, drawn in Nuit (DESIGN.md § 7).
    const defs = svgEl("defs");
    const hatch = svgEl("pattern", { id: "voteHatch", width: 3, height: 3, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" });
    hatch.appendChild(svgEl("rect", { width: 1.1, height: 3, class: "vote-hatch-line" }));
    defs.appendChild(hatch);
    chamberSvg.appendChild(defs);
  }

  SEAT_ROW_RADII.forEach((radius) => {
    chamberSvg.appendChild(svgEl("path", { d: arcPath(500, 585, radius, 160, 20), class: "grid-arc" }));
  });
  layout.sectors.forEach((sector) => {
    chamberSvg.appendChild(
      svgEl("path", {
        d: arcPath(500, 585, 520, sector.start - 1, sector.end + 1, 28),
        class: "party-arc",
        stroke: partyColor(sector.party),
        "stroke-width": 8,
      }),
    );
    if (sector.width > 7 && !showSeatNames) {
      const point = polarPoint(500, 585, 548, sector.mid);
      const label = svgEl("text", { x: point.x.toFixed(1), y: point.y.toFixed(1), class: "party-label" });
      label.textContent = partyLabel(sector.party);
      chamberSvg.appendChild(label);
    }
  });
  chamberSvg.appendChild(svgEl("rect", { x: 416, y: 560, width: 168, height: 48, rx: 8, class: "tribune" }));
  const tribuneText = svgEl("text", { x: 500, y: 590, class: "tribune-text" });
  tribuneText.textContent = "Présidence";
  chamberSvg.appendChild(tribuneText);

  const byParty = new Map();
  visible.forEach((person) => {
    if (!byParty.has(person.party)) {
      byParty.set(person.party, []);
    }
    byParty.get(person.party).push(person);
  });

  const scale = seatScale();
  const scores = vote ? null : themeScores();
  const dots = svgEl("g");
  const names = svgEl("g", { class: "seat-names", "aria-hidden": "true" });
  const nameSize = visible.length > 90 ? 6.8 : visible.length > 50 ? 7.6 : visible.length > 28 ? 8.6 : 10;
  const tally = new Map();

  layout.seats.forEach(({ person, x, y }) => {
    const filtered = !shown.has(person.id);
    let radius;
    let fill;
    let label;
    let voteClass = "";
    let muted = false;
    if (vote) {
      const status = voteStatusOf(person, vote);
      if (!filtered) {
        tally.set(status, (tally.get(status) || 0) + 1);
      }
      radius = status === "hors-mandat" ? VOTE_SEAT_RADIUS * 0.45 : VOTE_SEAT_RADIUS;
      // Colors come from the vote tokens in styles.css (.vote-mark).
      voteClass = ` vote-mark vote-${status}`;
      const group = vote.groupsAtVote?.[person.id] || person.party;
      label = `${person.name} – ${partyLabel(group)} – ${VOTE_STATUS_LABELS[status]}`;
    } else {
      const stats = seatStats(person);
      const score = scores?.[person.id] || null;
      muted = (scores && !score) || !stats.spoke;
      const share = Number(score?.share || 0);
      radius = seatRadiusForValue(seatMetricValue(person), scale);
      if (scores) {
        radius *= score ? 1 + Math.min(0.7, share) : 0.72;
      }
      if (score && !filtered) {
        dots.appendChild(
          svgEl("circle", {
            cx: x.toFixed(1),
            cy: y.toFixed(1),
            r: (radius + 3.2).toFixed(2),
            fill: partyColor(person.party),
            opacity: 0.22 + Math.min(0.35, share),
            class: "seat-halo",
          }),
        );
      }
      fill = partyColor(person.party);
      label = seatTooltip(person);
      if (scores) {
        label += score
          ? ` – sur ce thème : ${plural(score.speechCount, "intervention", "interventions")} (${fmtPct(share)} de sa parole)`
          : " – n'a pas abordé ce thème";
      } else if (!stats.spoke) {
        label += " – aucune intervention sur la période";
      }
    }
    const dot = svgEl("circle", {
      cx: x.toFixed(1),
      cy: y.toFixed(1),
      r: radius.toFixed(2),
      ...(fill ? { fill } : {}),
      class: `seat-dot${voteClass}${person.id === state.selectedId ? " is-selected" : ""}${muted ? " is-muted" : ""}${filtered ? " is-filtered" : ""}`,
      tabindex: filtered ? -1 : 0,
      role: "button",
      "aria-label": label,
      "data-politician-id": person.id,
    });
    const title = svgEl("title");
    title.textContent = label;
    dot.appendChild(title);
    dots.appendChild(dot);
    // The shape, not only the color, tells the camps apart: contre is barred,
    // abstention is a hatched half-disc.
    if (voteClass.includes("vote-contre") || voteClass.includes("vote-abstention")) {
      const r = radius * 0.72;
      const mark = voteClass.includes("vote-contre")
        ? svgEl("line", {
            x1: (x - r * 0.7).toFixed(2),
            y1: (y + r * 0.7).toFixed(2),
            x2: (x + r * 0.7).toFixed(2),
            y2: (y - r * 0.7).toFixed(2),
            class: `vote-shape vote-shape-contre${filtered ? " is-filtered" : ""}`,
          })
        : svgEl("path", {
            d: `M ${(x - radius).toFixed(2)} ${y.toFixed(2)} A ${radius.toFixed(2)} ${radius.toFixed(2)} 0 0 0 ${(x + radius).toFixed(2)} ${y.toFixed(2)} Z`,
            class: `vote-shape vote-shape-abstention${filtered ? " is-filtered" : ""}`,
          });
      dots.appendChild(mark);
    }
    if (showSeatNames && !filtered) {
      const point = seatLabelPoint(x, y, 7 + radius);
      const text = svgEl("text", { x: point.x.toFixed(1), y: point.y.toFixed(1), class: "seat-name", "font-size": String(nameSize) });
      text.textContent = shortPoliticianName(person.name);
      names.appendChild(text);
    }
  });
  chamberSvg.appendChild(dots);
  if (showSeatNames) {
    chamberSvg.appendChild(names);
  }
  if (!visible.length) {
    const empty = svgEl("text", { x: 500, y: 300, class: "empty-label" });
    empty.textContent = "Aucune correspondance";
    chamberSvg.appendChild(empty);
  }
  if (vote) {
    renderVoteLegend(tally);
    // The card gives the Assembly's tallies; deputies who never spoke in a
    // sitting are not in Hemiscope's corpus, so the seats can count fewer.
    const official = vote.total ? vote.total.pour + vote.total.contre + vote.total.abstention : 0;
    const drawn = layout.seats.filter(({ person }) => ["pour", "contre", "abstention"].includes(vote.positions?.[person.id])).length;
    const missing = Math.max(0, official - drawn);
    const gap = missing
      ? ` ${missing > 1 ? `${fmtInt(missing)} votants n'apparaissent pas : ils n'ont jamais pris la parole en séance, Hemiscope ne les connaît donc pas` : "Un votant n'apparaît pas : il n'a jamais pris la parole en séance, Hemiscope ne le connaît donc pas"}. Les décomptes de la carte sont ceux de l'Assemblée.`
      : "";
    seatScaleNote.innerHTML = `<span>Chaque cercle est un député, toujours à la même place ; sa couleur suit son vote au scrutin n° ${vote.number}.${escapeHtml(gap)}</span>`;
    return;
  }
  renderLegend(byParty);
  renderSeatScaleNote(scale);
}

function renderSeatScaleNote(scale) {
  const isSpeeches = state.seatMetric === "speeches";
  const unit = isSpeeches ? "interventions" : "mots";
  const formatValue = isSpeeches ? fmtInt : fmtCompact;
  const low = Math.max(1, Math.round(scale.cap * 0.1));
  const examples = [
    { value: low, label: formatValue(low) },
    { value: scale.median, label: formatValue(Math.round(scale.median)) },
    { value: scale.cap, label: `${formatValue(Math.round(scale.cap))}+` },
  ];
  const key = examples
    .map((example) => {
      const radius = seatRadiusForValue(example.value, scale);
      const size = Math.ceil(radius * 2 + 4);
      return `
        <span class="seat-size-key-item">
          <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true"><circle cx="${size / 2}" cy="${size / 2}" r="${radius.toFixed(2)}" fill="#5b6575"></circle></svg>
          <span>${escapeHtml(example.label)}</span>
        </span>`;
    })
    .join("");
  seatScaleNote.innerHTML = `
    <span>Chaque cercle est une personne ; sa taille suit le nombre de ${unit} sur ${escapeHtml(periodLabel())}. <span class="seat-touch-hint">Touchez un siège, ou cherchez un·e député·e par son nom ou sa commune.</span></span>
    <span class="seat-size-key" aria-label="Légende de taille des sièges">${key}</span>`;
}

function renderLegend(byParty) {
  $("partyLegend").innerHTML = data.partyOrder
    .filter((party) => byParty.has(party))
    .map(
      (party) => `
        <button class="legend-item result-button" type="button" data-select-party="${escapeHtml(party)}" title="${escapeHtml(partyMap.get(party)?.name || "")}">
          <span class="swatch" data-style="background:${partyColor(party)}"></span>
          <span>${escapeHtml(partyLabel(party))} ${fmtInt(byParty.get(party)?.length || 0)}</span>
        </button>`,
    )
    .join("");
}

// ---------------------------------------------------------------- shared blocks

function barList(rows, { empty = "Aucune donnée pour cette sélection.", limit = 0 } = {}) {
  const sorted = [...rows].sort((a, b) => Number(b.value || 0) - Number(a.value || 0));
  const shown = limit ? sorted.slice(0, limit) : sorted;
  if (!shown.length) {
    return note(empty);
  }
  const max = Math.max(Number.EPSILON, ...shown.map((row) => Number(row.value || 0)));
  return `
    <div class="phrase-list">
      ${shown
        .map((row) => {
          const width = Math.max(4, (Number(row.value || 0) / max) * 100);
          const attrs = Object.entries(row.data || {})
            .map(([key, value]) => `data-${key}="${escapeHtml(value)}"`)
            .join(" ");
          const tag = attrs ? "button" : "div";
          const bar = row.color ? `background:${row.color}33` : "";
          return `
            <div class="phrase-row">
              <${tag} class="phrase-track${attrs ? " is-action" : ""}" ${attrs ? `type="button" ${attrs}` : ""} title="${escapeHtml(row.title || row.label)}">
                <span class="phrase-bar" data-style="width:${width.toFixed(1)}%;${bar}"></span>
                <span class="phrase-text">${escapeHtml(row.label)}${row.detail ? `<small class="phrase-detail">${escapeHtml(row.detail)}</small>` : ""}</span>
                ${row.badge ? `<span class="phrase-badge">${escapeHtml(row.badge)}</span>` : ""}
              </${tag}>
              <span class="phrase-count">${escapeHtml(row.display ?? fmtInt(row.value))}${row.link || ""}</span>
            </div>`;
        })
        .join("")}
    </div>`;
}

const AUTO_NGRAM_SIZES = ["4", "3", "2"];
const AUTO_NGRAM_LIMIT = 15;
// A longer phrase replaces an overlapping shorter one when it carries at least
// half of its occurrences ("direction générale finances publiques" absorbs
// "finances publiques"); otherwise it is a minor variant and is dropped.
const LONGER_PHRASE_SHARE = 0.5;

function containsPhrase(longer, shorter) {
  return ` ${longer} `.includes(` ${shorter} `);
}

function mergeNgramRows(bySize) {
  const candidates = AUTO_NGRAM_SIZES.flatMap((size) =>
    (bySize?.[size] || []).map((row) => ({ ...row, size: Number(size) })),
  ).sort((a, b) => Number(b.count || 0) - Number(a.count || 0) || b.size - a.size);
  const kept = [];
  for (const row of candidates) {
    const overlap = kept.findIndex((other) => containsPhrase(other.ngram, row.ngram) || containsPhrase(row.ngram, other.ngram));
    if (overlap >= 0) {
      const other = kept[overlap];
      if (row.size > other.size && Number(row.count || 0) >= LONGER_PHRASE_SHARE * Number(other.count || 0)) {
        kept[overlap] = row;
      }
      continue;
    }
    if (kept.length < AUTO_NGRAM_LIMIT) {
      kept.push(row);
    }
  }
  return kept.filter(
    (row, index) => !kept.some((other, otherIndex) => otherIndex !== index && other.size > row.size && containsPhrase(other.ngram, row.ngram)),
  );
}

// Same rule as signaturePhrase in server/src/share.ts (the share card): the
// first distinctive phrase that can be stated plainly, by its counts or by a
// stable ratio.
function signatureRow(bySize) {
  return mergeNgramRows(bySize).find((row) => (Number.isFinite(row.rest) && row.rest <= 5 * row.count) || row.ratio) || null;
}

function rowsForNgram(bySize) {
  return state.ngram === "auto" ? mergeNgramRows(bySize) : bySize?.[state.ngram] || [];
}

function ngramSelect() {
  const options = [
    ["auto", "Expressions (2 à 4 mots)"],
    ["1", "1 mot"],
    ["2", "2 mots"],
    ["3", "3 mots"],
    ["4", "4 mots"],
  ];
  return `
    <label class="field ngram-field">
      <span class="field-heading">Groupes de mots${infoTip("« Expressions » mélange les suites de 2 à 4 mots en retirant les doublons (« finances publiques » disparaît si « direction générale des finances publiques » est déjà là). Vous pouvez aussi choisir une longueur précise. Les petits mots (le, de, à…) sont retirés.")}</span>
      <select data-control="ngram">
        ${options.map(([value, label]) => `<option value="${value}" ${state.ngram === value ? "selected" : ""}>${escapeHtml(label)}</option>`).join("")}
      </select>
    </label>`;
}

// The server only sends a ratio when both counts are large enough for it to
// mean something; otherwise the badge says how often everyone else said it.
function distinctiveBadge(row) {
  if (row.ratio) {
    return fmtRatio(row.ratio);
  }
  return Number.isFinite(row.rest) ? `${fmtInt(row.rest)} ailleurs` : "";
}

function distinctiveTitle(row) {
  const sittings = row.sittings ? ` dans ${fmtInt(row.sittings)} séances` : "";
  const elsewhere = Number.isFinite(row.rest) ? `, contre ${fmtInt(row.rest)} pour tous les autres orateurs réunis` : "";
  const ratio = row.ratio ? ` (${fmtRatio(row.ratio)} en proportion du temps de parole)` : "";
  return `${row.ngram} : ${fmtInt(row.count)} emplois${sittings}${elsewhere}${ratio}`;
}

function phraseRows(rows, distinctive) {
  return rows.map((row) => ({
    label: row.ngram,
    value: row.count,
    badge: distinctive ? distinctiveBadge(row) : "",
    detail: isScientific() && row.z ? `z = ${Number(row.z).toFixed(1)}` : "",
    title: distinctive ? distinctiveTitle(row) : row.ngram,
  }));
}

function wordsBlock(words, who) {
  const distinctive = rowsForNgram(words?.distinctive);
  const common = rowsForNgram(words?.common);
  return `
    <div class="panel-control">${ngramSelect()}</div>
    ${sectionTitle(
      `Ce qui ${who.distinctive}`,
      `Les expressions employées nettement plus que par le reste de l'Assemblée sur la même période, classées par nombre d'emplois. Seules les expressions employées au moins 3 fois, dans au moins 3 séances différentes, sont retenues. Le badge ×N indique combien de fois plus souvent, en proportion du temps de parole ; quand l'expression est trop rare ailleurs pour qu'un tel rapport ait un sens, il indique combien de fois tous les autres orateurs réunis l'ont employée.`,
    )}
    ${barList(phraseRows(distinctive, true), { empty: "Pas assez de texte sur cette période pour dégager des expressions distinctives." })}
    ${sectionTitle(`Expressions les plus fréquentes ${who.common}`, "Les expressions les plus souvent prononcées, qu'elles soient propres à cette sélection ou communes à tous.")}
    ${barList(phraseRows(common, false))}`;
}

const POSITION_LABELS = {
  pour: "Pour",
  contre: "Contre",
  abstention: "Abstention",
  "non-votant": "Non-votant",
  absent: "Absent·e",
  aucun: "Aucun vote",
};

function positionBadge(position, prefix = "") {
  const key = position || "none";
  const label = POSITION_LABELS[position] || "Sans position majoritaire";
  return `<span class="pos-badge pos-${escapeHtml(key)}">${escapeHtml(prefix)}${escapeHtml(label)}</span>`;
}

function groupChips(groups) {
  const entries = data.partyOrder.filter((party) => groups?.[party]);
  if (!entries.length) {
    return "";
  }
  return `
    <div class="group-chips" aria-label="Position de chaque groupe">
      ${entries
        .map(
          (party) => `
            <span class="group-chip pos-${escapeHtml(groups[party])}" title="${escapeHtml(partyLabel(party))} : ${escapeHtml(POSITION_LABELS[groups[party]] || groups[party])}">
              <span class="swatch" data-style="background:${partyColor(party)}"></span>${escapeHtml(partyLabel(party))}<span class="visually-hidden"> : ${escapeHtml(POSITION_LABELS[groups[party]] || groups[party])}</span>
            </span>`,
        )
        .join("")}
    </div>`;
}

function voteTitle(vote) {
  const title = String(vote.title || "").replace(/\s+/g, " ").trim();
  return title ? `Vote sur ${title}` : `Scrutin n° ${vote.number}`;
}

function voteRow(vote, { person = false, group = false, groups = false } = {}) {
  const result = vote.adopted ? `<span class="vote-result is-adopted">Adopté</span>` : `<span class="vote-result is-rejected">Rejeté</span>`;
  const total = vote.total
    ? `${fmtInt(vote.total.pour)} pour, ${fmtInt(vote.total.contre)} contre, ${fmtInt(vote.total.abstention)} abstentions`
    : "";
  const positions = [];
  if (person) {
    positions.push(positionBadge(vote.position));
    if (vote.groupPosition !== undefined) {
      positions.push(`<span class="vote-group">Son groupe : ${escapeHtml(POSITION_LABELS[vote.groupPosition] || "sans position majoritaire")}</span>`);
    }
    if (vote.deviates) {
      positions.push(`<span class="deviates-flag" title="A voté différemment de la majorité de son groupe">≠ groupe</span>`);
    }
  }
  if (group) {
    positions.push(positionBadge(vote.groupPosition, "Groupe : "));
  }
  return `
    <article class="vote-row">
      <div class="vote-head">
        <span class="vote-date">${escapeHtml(fmtDate(vote.date))}</span>
        ${result}
        ${vote.isKey ? `<span class="vote-key" title="Vote sur l'ensemble d'un texte, motion de censure ou scrutin solennel">Vote clé</span>` : ""}
      </div>
      <p class="vote-title">${escapeHtml(capitalize(voteTitle(vote)))}</p>
      ${vote.dossier ? `<p class="vote-dossier">Dossier : ${escapeHtml(vote.dossier)}</p>` : ""}
      ${positions.length ? `<div class="vote-positions">${positions.join("")}</div>` : ""}
      ${groups ? groupChips(vote.groups) : ""}
      <p class="vote-foot">
        <span>${escapeHtml(total)}</span>
        <span class="vote-links">
          <button type="button" class="link-button" data-select-vote="${vote.number}">Qui a voté quoi</button>
          ${vote.url ? `<a href="${escapeHtml(vote.url)}" target="_blank" rel="noopener">Scrutin n° ${vote.number} ↗</a>` : ""}
        </span>
      </p>
    </article>`;
}

function voteList(votes, options = {}, visible = 5) {
  if (!votes?.length) {
    return note(options.empty || "Aucun vote sur cette période.");
  }
  const head = votes.slice(0, visible).map((vote) => voteRow(vote, options)).join("");
  const rest = votes.slice(visible);
  return `
    <div class="vote-list">
      ${head}
      ${
        rest.length
          ? `<details class="more-block"><summary>Voir ${plural(rest.length, "autre vote", "autres votes")}</summary>${rest.map((vote) => voteRow(vote, options)).join("")}</details>`
          : ""
      }
    </div>`;
}

const STANCE_LEVELS = {
  favorable: "Pour",
  "plutot-favorable": "Plutôt pour",
  partage: "Partagé",
  "plutot-defavorable": "Plutôt contre",
  defavorable: "Contre",
  "non-exprime": "Non exprimé",
};

const STANCE_QUOTE_LABELS = { favorable: "Pour", defavorable: "Contre", abstention: "Abstention" };

const STANCE_HELP =
  "Estimation automatique : nous repérons dans les comptes rendus les annonces de vote explicites (« nous voterons ce texte », « je voterai contre »). Les phrases conditionnelles, les souhaits et les questions sont écartés. Sur un échantillon vérifié à la main, 98 % des annonces retenues sont correctes, et 98 % concordent avec le vote réellement exprimé. Lisez toujours la citation.";

function stanceCounts(stance) {
  const parts = [];
  if (stance.favorable) {
    parts.push(plural(stance.favorable, "annonce pour", "annonces pour"));
  }
  if (stance.unfavorable) {
    parts.push(plural(stance.unfavorable, "annonce contre", "annonces contre"));
  }
  if (stance.mixed) {
    parts.push(plural(stance.mixed, "abstention", "abstentions"));
  }
  return parts.join(" · ");
}

function stanceQuote(quote, showSpeaker) {
  return `
    <blockquote class="stance-quote">
      <p>${positionBadge(quote.stance === "defavorable" ? "contre" : quote.stance === "favorable" ? "pour" : "abstention")} « ${escapeHtml(quote.quote)} »</p>
      <footer>
        ${showSpeaker ? `<button class="excerpt-speaker" type="button" data-select-politician="${escapeHtml(quote.politicianId)}">${escapeHtml(quote.speaker)} · ${escapeHtml(partyLabel(quote.party))}</button>` : ""}
        <span>${escapeHtml(fmtDate(quote.date))}${quote.debate ? ` · débat « ${escapeHtml(quote.debate)} »` : ""}</span>
        ${quote.url ? `<a href="${escapeHtml(quote.url)}" target="_blank" rel="noopener">Compte rendu ↗</a>` : ""}
        ${isScientific() ? `<span class="method-tag">${escapeHtml(quote.method === "rule" ? "règle" : quote.method)}</span>` : ""}
      </footer>
    </blockquote>`;
}

function stanceCards(stances, { heading, showSpeaker, empty }) {
  if (!stances?.length) {
    return note(empty);
  }
  return `
    <div class="stance-list">
      ${stances
        .map(
          (stance) => `
            <article class="stance-card">
              <div class="stance-head">
                <span class="stance-level level-${escapeHtml(stance.level)}">${escapeHtml(STANCE_LEVELS[stance.level] || stance.level)}</span>
                <strong>${heading(stance)}</strong>
                <small>${escapeHtml(stanceCounts(stance))}</small>
              </div>
              ${(stance.quotes || []).slice(0, isScientific() ? 3 : 1).map((quote) => stanceQuote(quote, showSpeaker)).join("")}
            </article>`,
        )
        .join("")}
    </div>
    <p class="source-note estimate-note">Estimation automatique à partir des annonces de vote en séance. <a href="${METHOD_URL}#positions">Comment c'est calculé</a></p>`;
}

function renderExcerptList(excerpts, { showSpeaker = true } = {}) {
  if (!excerpts?.length) {
    return note("Aucun extrait pour cette sélection.");
  }
  return `
    <div class="excerpt-list">
      ${excerpts
        .map(
          (excerpt) => `
            <article class="excerpt-card">
              ${showSpeaker ? `<button class="excerpt-speaker" type="button" data-select-politician="${escapeHtml(excerpt.politicianId)}">${escapeHtml(excerpt.speaker)} · ${escapeHtml(partyLabel(excerpt.party))}</button>` : ""}
              <span class="source-note">${escapeHtml(fmtDate(excerpt.date))}${excerpt.debate ? ` · débat « ${escapeHtml(excerpt.debate)} »` : ""}${excerpt.theme ? ` · ${escapeHtml(themeLabel(excerpt.theme))}` : ""}</span>
              <blockquote>${escapeHtml(excerpt.snippet || "")}</blockquote>
              ${excerpt.url ? `<a class="excerpt-link" href="${escapeHtml(excerpt.url)}" target="_blank" rel="noopener">Lire le compte rendu de la séance ↗</a>` : ""}
            </article>`,
        )
        .join("")}
    </div>`;
}

function statGrid(items) {
  return `
    <div class="stat-grid">
      ${items
        .filter(Boolean)
        .map(
          ([label, value, help]) => `
            <div class="stat"${help ? ` title="${escapeHtml(help)}"` : ""}>
              <span>${escapeHtml(label)}</span>
              <strong>${escapeHtml(value)}</strong>
            </div>`,
        )
        .join("")}
    </div>`;
}

function themeRows(themes, { onlyThemes = true } = {}) {
  return (themes || [])
    .filter((row) => !onlyThemes || themeMap.get(row.id)?.type === "theme")
    .map((row) => ({
      label: themeLabel(row.id),
      value: row.speechCount,
      display: row.share !== undefined ? fmtPct(row.share) : fmtInt(row.speechCount),
      title: `${themeLabel(row.id)} : ${plural(row.speechCount, "intervention", "interventions")}`,
      data: { "theme-id": row.id },
    }));
}

function block(title, body, { help = "", id = "" } = {}) {
  return `
    <section class="fiche-block"${id ? ` id="${escapeHtml(id)}"` : ""}>
      ${sectionTitle(title, help, "h3")}
      ${body}
    </section>`;
}

// Petitions the Assemblée filed with the committee of a domain (server/src/petitions.ts, same wording):
// newest first, title in quotes as its author wrote it, no status and no progress bar. The server sends
// them only once PETITIONS_PUBLISHED=1.
const PETITIONS_LEAD =
  "Pétitions déposées par des particuliers sur la plateforme officielle de l'Assemblée nationale et renvoyées à cette commission. "
  + "Leur titre est celui de leur auteur. Hemiscope les relaie toutes, dans l'ordre de dépôt, sans en soutenir aucune.";
const PETITIONS_THRESHOLDS =
  "Chaque pétition est renvoyée à une commission, qui décide de l'examiner ou de la classer. Au-delà de 100 000 "
  + "signatures, elle est mise en ligne sur le site de l'Assemblée, sans examen obligatoire ; au-delà de 500 000 "
  + "signatures venant d'au moins 30 départements ou collectivités d'outre-mer, un débat en séance publique est "
  + "possible sur décision de la Conférence des présidents. Rien de cela n'est automatique "
  + "(Règlement de l'Assemblée nationale, art. 148).";
// Hemiscope's notice in place of a masked title (petitions/masked.txt): shown without quotes.
const MASKED_TITLE = "Titre non reproduit sur Hemiscope. Voir la page officielle.";

function fmtLongDate(iso) {
  const date = new Date(`${iso}T12:00:00`);
  return Number.isNaN(date.getTime()) ? iso || "" : date.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
}

function petitionsBlock(petitions) {
  if (!petitions?.items?.length) {
    return "";
  }
  const committee = String(petitions.committee || "");
  const title = `Pétitions renvoyées à la ${committee.charAt(0).toLowerCase()}${committee.slice(1)}`;
  const shown = petitions.items.length < petitions.total
    ? `<p class="source-note">${escapeHtml(`${fmtInt(petitions.total)} pétitions au total, les ${petitions.items.length} plus récentes ci-dessous.`)} <a href="https://petitions.assemblee-nationale.fr/initiatives" target="_blank" rel="noopener">Toutes les pétitions sur le site de l'Assemblée</a></p>`
    : "";
  const items = petitions.items
    .map((item) => `
      <li>
        <p>${escapeHtml(item.title === MASKED_TITLE ? MASKED_TITLE : `« ${item.title} »`)}</p>
        <p class="source-note">Déposée le ${escapeHtml(fmtLongDate(item.filedOn))} · ${escapeHtml(plural(item.signatures, "signature", "signatures"))} · <a href="${escapeHtml(item.url)}" target="_blank" rel="noopener">Voir sur le site de l'Assemblée</a></p>
      </li>`)
    .join("");
  const updated = petitions.updated ? `, mis à jour le ${fmtLongDate(petitions.updated)}` : "";
  return block(
    title,
    `${note(PETITIONS_LEAD)}${shown}<ul class="petition-list">${items}</ul>
      ${note(`Source : relevé hebdomadaire de data.gouv.fr (DINUM) de la plateforme des pétitions de l'Assemblée nationale, Licence Ouverte 2.0${updated}.`)}
      ${reportLine()}`,
    { help: PETITIONS_THRESHOLDS },
  );
}

// ---------------------------------------------------------------- deputy

function activitySentence(view) {
  const activity = view.activity || {};
  if (!activity.speeches) {
    return "Aucune intervention en séance publique sur cette période.";
  }
  const parts = [
    `${plural(activity.speeches, "intervention", "interventions")} en séance, au cours de ${plural(activity.sittings, "séance", "séances")}, soit ${fmtCompact(activity.words)} mots.`,
  ];
  if (activity.firstDate && activity.lastDate) {
    parts.push(`Première prise de parole le ${fmtDate(activity.firstDate)}, dernière le ${fmtDate(activity.lastDate)}.`);
  }
  return parts.join(" ");
}

function rolesSentence(view) {
  const roles = view.roles || [];
  if (roles.length < 2) {
    return "";
  }
  return `A parlé successivement comme : ${roles
    .map((role) => `${partyLabel(role.party)} (${plural(role.speeches, "intervention", "interventions")})`)
    .join(", ")}.`;
}

function votesBlock(person, view) {
  const votes = view.votes || {};
  const isMinister = person.party === "GOUV" || (view.roles || []).every((role) => role.party === "GOUV");
  if (!votes.cast) {
    return note(
      isMinister
        ? "Les membres du gouvernement ne prennent pas part aux votes de l'Assemblée."
        : "Aucun vote enregistré sur cette période.",
    );
  }
  const loyalty = votes.comparable ? votes.withGroup / votes.comparable : null;
  const items = [
    ["Votes enregistrés", fmtInt(votes.cast)],
    loyalty !== null
      ? ["Vote comme son groupe", fmtPct(loyalty), `${fmtInt(votes.withGroup)} votes sur ${fmtInt(votes.comparable)} où son groupe avait une position majoritaire`]
      : null,
  ];
  if (!isMinister && votes.keyVotesHeld) {
    items.push([
      "Absent·e aux votes clés",
      `${fmtInt(votes.absentKey)} sur ${fmtInt(votes.keyVotesHeld)}`,
      "Votes clés tenus pendant la période où la personne siégeait, hors motions de censure",
    ]);
  }
  const themeLine =
    state.themeId && votes.themeVotes !== null && votes.themeVotes !== undefined
      ? note(`Dont ${plural(votes.themeVotes, "vote", "votes")} sur des textes du thème « ${themeLabel(state.themeId)} ».`)
      : "";
  const apart = loyalty !== null ? votes.comparable - votes.withGroup : 0;
  const apartLine = apart
    ? note(
        `A voté autrement que son groupe ${plural(apart, "fois", "fois")} sur ${plural(votes.comparable, "vote", "votes")} où le groupe avait une position majoritaire.`,
      )
    : "";
  return `
    ${statGrid(items)}
    ${apartLine}
    ${themeLine}
    ${
      votes.keyVotesHeld && !isMinister
        ? note("Une absence n'est pas forcément un manque d'assiduité : travaux en commission, mission, délégation de vote non utilisée, congé… Seul le vote exprimé est public.")
        : ""
    }
    <h4 class="sub-title">${state.themeId ? "Ses votes sur ce thème" : "Ses votes sur les textes importants"}</h4>
    ${voteList(votes.list, { person: true, groups: isScientific(), empty: "Aucun vote sur cette sélection." })}
    ${
      votes.deviations?.length
        ? `<h4 class="sub-title">Quand il ou elle a voté autrement que son groupe</h4>${voteList(votes.deviations, { person: true }, 3)}`
        : ""
    }
    ${
      isScientific() && votes.missed?.length
        ? `<h4 class="sub-title">Derniers votes clés manqués</h4>${voteList(votes.missed, {}, 3)}`
        : ""
    }`;
}

function markersBlock(markers) {
  const categories = Object.keys(markers?.markers || {});
  if (!categories.length) {
    return note("Aucun marqueur de style disponible.");
  }
  if (!categories.includes(state.markerCategory)) {
    state.markerCategory = categories[0];
  }
  const labels = { address: "Adresse", procedure: "Séance", stance: "Position", negation: "Négation", pronoun: "Pronoms" };
  const help = {
    address: "Formules d'adresse parlementaire (monsieur le ministre, chers collègues). Taux pour 1 000 mots.",
    negation: "Portée de la négation (ne … pas / jamais / rien / plus).",
    procedure: "Expressions contenant des termes de procédure législative.",
    stance: "Expressions contenant des verbes de position (faut, propose, refuse…).",
    pronoun: "Expressions contenant je / nous / vous.",
  };
  const rate = markers.markerRates?.[state.markerCategory];
  return `
    <div class="subtabs">
      ${categories
        .map(
          (category) => `
            <button class="subtab ${category === state.markerCategory ? "is-active" : ""}" type="button" data-marker-category="${escapeHtml(category)}">
              ${escapeHtml(labels[category] || category)}
            </button>`,
        )
        .join("")}
    </div>
    ${rate !== undefined ? statGrid([["Pour 1 000 mots", Number(rate).toFixed(1)], ["Occurrences", fmtInt(markers.markerCounts?.[state.markerCategory])]]) : ""}
    ${note(help[state.markerCategory] || "")}
    ${barList((markers.markers[state.markerCategory] || []).map((row) => ({ label: row.ngram, value: row.count })))}
    ${note("Calculé sur toute la législature.")}`;
}

function deputyPickerList() {
  const term = normalize(state.deputyQuery.trim());
  const byParty = new Map();
  data.politicians.forEach((person) => {
    if (state.partyFilter !== "ALL" && person.party !== state.partyFilter) {
      return;
    }
    if (!partyVisible(person.party) || (term && !normalize(person.name).includes(term))) {
      return;
    }
    if (!byParty.has(person.party)) {
      byParty.set(person.party, []);
    }
    byParty.get(person.party).push(person);
  });
  const parties = [...data.partyOrder.filter((party) => byParty.has(party)), ...[...byParty.keys()].filter((party) => !data.partyOrder.includes(party))];
  if (!parties.length) {
    return note("Aucun député ne correspond.");
  }
  // Sorted on what follows the first name, so "Le Pen" files under L.
  const sortKey = (person) => normalize(nameParts(person.name).slice(1).join(" ") || person.name);
  return parties
    .map((party) => {
      const people = byParty.get(party).sort((a, b) => sortKey(a).localeCompare(sortKey(b), "fr"));
      return `
        <section class="domain-card">
          <h3 class="deputy-group-title">
            <span class="swatch" data-style="background:${partyColor(party)}"></span>
            ${escapeHtml(partyLabel(party))}
            <small>${fmtInt(people.length)}</small>
          </h3>
          <div class="theme-pills">
            ${people
              .map(
                (person) =>
                  `<button class="theme-pill" type="button" data-pick-politician="${escapeHtml(person.id)}">${escapeHtml(nameParts(person.name).join(" ") || person.name)}</button>`,
              )
              .join("")}
          </div>
        </section>`;
    })
    .join("");
}

function renderDeputyPicker() {
  return `
    <div class="detail-body">
      <h2>Fiche député</h2>
      ${note("Choisissez une personne ci-dessous, ou cliquez sur un siège de l'hémicycle, pour ouvrir sa fiche : ce qu'il ou elle dit, vote et annonce.")}
      ${communeFinder("data-pick-politician")}
      <label class="field deputy-search">
        <span>Chercher un nom</span>
        <input type="search" autocomplete="off" placeholder="Nom" value="${escapeHtml(state.deputyQuery)}" data-deputy-search />
      </label>
      <div class="domain-list" data-deputy-list>${deputyPickerList()}</div>
    </div>`;
}

function fmtFixed(value, digits = 1) {
  return Number(value || 0).toLocaleString("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function asideQuotes(rows, meta) {
  if (!rows?.length) {
    return "";
  }
  return `<div class="quote-stack">${rows
    .map(
      (row) => `
        <blockquote class="stance-quote">
          <p>« ${escapeHtml(row.quote)} »${row.detail ? ` <span class="aside-detail">(${escapeHtml(row.detail)})</span>` : ""}</p>
          <footer>
            ${row.id ? `<button class="excerpt-speaker" type="button" data-select-politician="${escapeHtml(row.id)}">${escapeHtml(row.name)}</button>` : ""}
            <span>${escapeHtml(meta(row))}</span>
            ${row.url ? `<a href="${escapeHtml(row.url)}" target="_blank" rel="noopener">Compte rendu ↗</a>` : ""}
          </footer>
        </blockquote>`,
    )
    .join("")}</div>`;
}

const debateSuffix = (row) => (row.debate ? ` · débat « ${row.debate} »` : "");
const repeatedMeta = (row) =>
  `${plural(row.count, "fois", "fois")} en ${plural(row.sittings, "séance", "séances")}, la dernière le ${fmtDate(row.date)}${debateSuffix(row)}`;
const namedMeta = (row) => `${plural(row.count, "fois", "fois")} en ${plural(row.sittings, "séance", "séances")} · dernier exemple le ${fmtDate(row.date)}`;
const momentMeta = (row) => `${fmtDate(row.date)}${debateSuffix(row)}`;

// "plus que 97 % des députés" or, below the middle, "moins que 87 % des députés".
function rankShare(rank, more, less) {
  if (!rank?.pool) {
    return "";
  }
  return rank.lower >= rank.higher
    ? `${more} <strong>${fmtPct(rank.lower / rank.pool)}</strong> des députés`
    : `${less} <strong>${fmtPct(rank.higher / rank.pool)}</strong> des députés`;
}

function groupPlace(rank, first) {
  if (!rank?.pool) {
    return "";
  }
  return rank.higher === 0 ? first : `${rank.higher + 1}<sup>e</sup> groupe sur ${rank.pool}`;
}

// French keeps the singular below 2: "1,5 interruption".
function unitOf(value, singular, pluralForm) {
  return Number(value) >= 2 ? pluralForm : singular;
}

// "0,8" but "236": a decimal says nothing on a large number.
function fmtRate(value) {
  return Number(value) >= 10 ? fmtInt(Math.round(Number(value))) : fmtFixed(value);
}

function interruptionSentence(interruptions, who) {
  if (who === "groupe") {
    if (interruptions.perMember == null) {
      return "";
    }
    const place = groupPlace(interruptions.rank, "le groupe qui interrompt le plus");
    return `<strong>${fmtRate(interruptions.perMember)}</strong> ${unitOf(interruptions.perMember, "interruption", "interruptions")} par membre${place ? ` : ${place}` : ""}.`;
  }
  if (!interruptions.sittings) {
    return "";
  }
  const rate = `<strong>${fmtRate(interruptions.perSitting)}</strong> ${unitOf(interruptions.perSitting, "interruption", "interruptions")} par séance`;
  const rank = rankShare(interruptions.rank, "plus que", "moins que");
  if (!rank) {
    return `${rate} (${escapeHtml(plural(interruptions.count, "interruption", "interruptions"))} en ${escapeHtml(plural(interruptions.sittings, "séance", "séances"))}).`;
  }
  return `${rate} : ${rank}${interruptions.median != null ? ` (médiane : ${fmtFixed(interruptions.median)})` : ""}.`;
}

function applauseSentence(applause, who) {
  if (who === "groupe") {
    if (applause.perMember == null) {
      return "";
    }
    const place = groupPlace(applause.rank, "le groupe le plus applaudi au-delà de son camp");
    return `<strong>${escapeHtml(plural(applause.count, "fois", "fois"))}</strong>, soit ${fmtRate(applause.perMember)} par membre${place ? ` : ${place}` : ""}.`;
  }
  if (!applause.sittings) {
    return "";
  }
  if (!applause.count) {
    const alike = applause.rank?.pool ? `, comme ${fmtPct((applause.rank.pool - applause.rank.higher) / applause.rank.pool)} des députés` : "";
    return `Aucun applaudissement venu d'un autre camp sur la période${alike}.`;
  }
  // The rank compares rates per sitting; the sentence keeps the plain count.
  const rank = rankShare(applause.rank, "plus souvent que", "moins souvent que");
  return `<strong>${escapeHtml(plural(applause.count, "fois", "fois"))}</strong> sur la période${rank ? ` : ${rank}` : ""}.`;
}

const WORDING_LABELS = {
  negation: "Négations (« ne … pas »)",
  obligation: "Obligations (« doit », « il faut »)",
  possibility: "Possibilités (« peut »)",
  je: "« je »",
  nous: "« nous »",
  vous: "« vous »",
};

function wordingNote(wording, who) {
  const standouts = wording?.standouts || [];
  if (!wording || (!wording.sentence && !standouts.length)) {
    return "";
  }
  const items = standouts.map((row) => {
    const more = row.ratio > 1;
    const compare =
      who === "groupe"
        ? `${fmtFixed(more ? row.ratio : 1 / row.ratio)} fois ${more ? "plus" : "moins"} que l'hémicycle`
        : `parmi les 10 % de députés qui en emploient le ${more ? "plus" : "moins"}`;
    return `<li><strong>${escapeHtml(WORDING_LABELS[row.key] || row.key)}</strong> : ${fmtFixed(row.rate)} pour 1 000 mots, ${compare} (hémicycle : ${fmtFixed(row.chamber)}).</li>`;
  });
  return `
    ${wording.sentence ? `<p class="lead-sentence">${escapeHtml(wording.sentence)}</p>` : ""}
    ${items.length ? `<ul class="wording-list">${items.join("")}</ul>` : ""}`;
}

const SESSION_HELP =
  "Interruptions : les apartés notés comme tels au compte rendu, rapportés aux séances où la personne a parlé ou interrompu (la présence elle-même n'est pas publique) et comparés aux députés présents dans au moins 10 séances. Une réplique fétiche revient au moins 3 fois, dans 3 séances, et plus souvent que dans le reste de l'hémicycle. Applaudissements : ceux que le compte rendu attribue à des groupes d'un autre camp, comparés de la même façon ; seules les phrases d'au moins six mots sont citées. Les camps sont les alliances électorales de juin 2024 (NFP : LFI, socialistes, écologistes, GDR ; Ensemble : EPR, Démocrates, Horizons ; RN et UDR), DR, LIOT et les non-inscrits formant chacun le leur. « Qui il nomme » : « monsieur », « madame » ou le prénom, suivis du nom d'un autre député. Formulation : taux pour 1 000 mots, affichés quand ils sont parmi les 10 % les plus hauts ou les plus bas des députés ; ils décrivent une façon de parler, pas un caractère.";

// « voir les N » next to a count: counted.js opens what it counts, for this
// deputy over this period (no query for the whole legislature, as on the
// deputy page, so both share the edge cache).
function countedLink(person, period, list, count) {
  if (!count || !person?.id) {
    return "";
  }
  const query = isAllPeriod() || !period ? "" : `?from=${encodeURIComponent(period.from)}&to=${encodeURIComponent(period.to)}`;
  const href = `/api/palmares/${list}/${encodeURIComponent(person.id)}${query}`;
  const label = count === 1 ? "voir l'occurrence" : `voir les ${fmtInt(count)}`;
  return ` <a class="counted-link" href="${escapeHtml(href)}" rel="nofollow" data-counted-list="${list}" data-counted-id="${escapeHtml(person.id)}" data-counted-name="${escapeHtml(person.name || "")}" data-counted-count="${count}">${escapeHtml(label)}</a>`;
}

function sessionBlock(view, who) {
  const flavor = view?.flavor;
  if (!flavor) {
    return "";
  }
  const interruptions = flavor.interruptions || {};
  const favorites = interruptions.favorites || [];
  const applause = flavor.applause;
  const moments = applause?.moments || [];
  const named = flavor.named || [];
  const wording = wordingNote(flavor.wording, who);
  const person = who !== "groupe";
  const interruptionText = interruptionSentence(interruptions, who);
  const interruptionLine = interruptionText && person ? interruptionText + countedLink(view, view.period, "interruptions", interruptions.count) : interruptionText;
  const applauseText = applause ? applauseSentence(applause, who) : "";
  const applauseLine = applauseText && person ? applauseText + countedLink(view, view.period, "applaudissements", applause.count) : applauseText;
  if (!interruptionLine && !favorites.length && !applauseLine && !named.length && !wording) {
    return "";
  }
  const namesTitle = who === "elle" ? "Qui elle nomme" : who === "groupe" ? "Qui le groupe nomme" : "Qui il nomme";
  const formTitle = who === "elle" ? "Comment elle formule" : who === "groupe" ? "Comment le groupe formule" : "Comment il formule";
  const applauseTitle = who === "elle" ? "Applaudie au-delà de son camp" : "Applaudi au-delà de son camp";
  return block(
    "En séance",
    `
      ${
        interruptionLine || favorites.length
          ? `<h4 class="sub-title">Ses interruptions</h4>
             ${interruptionLine ? `<p class="rank-sentence">${interruptionLine}</p>` : ""}
             ${favorites.length ? asideQuotes(favorites, repeatedMeta) : note("Pas de réplique fétiche sur la période.")}`
          : ""
      }
      ${
        applauseLine || moments.length
          ? `<h4 class="sub-title">${applauseTitle}</h4>
             ${applauseLine ? `<p class="rank-sentence">${applauseLine}</p>` : ""}
             ${asideQuotes(moments, momentMeta)}`
          : ""
      }
      ${named.length ? `<h4 class="sub-title">${namesTitle}</h4>${asideQuotes(named, namedMeta)}` : ""}
      ${wording ? `<h4 class="sub-title">${formTitle}</h4>${wording}` : ""}`,
    { help: SESSION_HELP },
  );
}

function risingBlock(rising) {
  if (!rising?.available) {
    return "";
  }
  const previous = rising.previous || {};
  const span = previous.from === previous.to ? fmtMonth(previous.from) : `${fmtMonth(previous.from)} – ${fmtMonth(previous.to)}`;
  return block(
    "Le mot qui monte",
    `
      ${note(`Expressions de deux mots plus fréquentes que sur la période précédente (${span}).`)}
      ${barList(
        (rising.phrases || []).map((row) => ({
          label: row.ngram,
          value: row.now,
          badge: fmtRatio(row.lift),
          title: `${fmtInt(row.now)} fois sur la période, ${fmtInt(row.previous)} fois sur la période précédente`,
        })),
        { empty: "Aucune expression ne monte nettement sur cette période." },
      )}`,
    {
      help: "La fréquence est comparée à la période précédente de même longueur, à condition que cette période soit entièrement dans le corpus. Une expression est retenue à partir de 15 emplois et d'un rapport d'au moins 1,5. Un débat où le mot revient sans cesse peut suffire à le faire monter.",
    },
  );
}

function renderPoliticianDetail(personId) {
  const person = politiciansById.get(personId);
  if (!person) {
    return renderDeputyPicker();
  }
  const path = politicianPath(person.id);
  const view = views.get(path);
  // Two tags at most (DESIGN.md § 6): the kind of person in Lavande, the
  // group as an outline attribute; then the actions, Suivre first.
  const kind = isOtherParty(person.party)
    ? person.party === "GOUV"
      ? "Gouvernement"
      : "Intervenant·e"
    : isFeminine(person)
      ? "Députée"
      : "Député";
  const header = `
    <button class="back-link" type="button" data-clear-politician>← Tous les député·es</button>
    <div class="detail-header">
      <h2 class="person-name">${escapeHtml(person.name)}</h2>
      <p class="tag-row"><span class="tag tag-lavande">${escapeHtml(kind)}</span>${partyPill(person.party)}</p>
      ${person.seat ? `<p class="seat-line">${escapeHtml(seatText(person.seat))}${person.seat.current ? "" : " · mandat terminé"}</p>` : ""}
      <p class="source-note">Sur ${escapeHtml(periodLabel())}${state.themeId ? ` · thème « ${escapeHtml(themeLabel(state.themeId))} »` : ""}</p>
      <div class="title-actions">${followButton(person)}${deputyFicheLink(person)}${shareButton("depute", person.id)}</div>
    </div>`;
  if (!view) {
    return `<div class="detail-body">${header}${statusBlock(path)}</div>`;
  }

  const activity = view.activity || {};
  const topThemes = (view.themes || []).filter((row) => themeMap.get(row.id)?.type === "theme").slice(0, 3);
  const themeScore = state.themeId ? (view.themes || []).find((row) => row.id === state.themeId) : null;
  const stances = state.themeId ? (view.stances || []).filter((stance) => stance.theme === state.themeId) : view.stances;

  const brief = `
    <p class="lead-sentence">${escapeHtml(activitySentence(view))}</p>
    ${
      activity.moreActiveThan !== null && activity.moreActiveThan !== undefined && activity.speeches
        ? `<p class="rank-sentence">A pris la parole plus souvent que <strong>${fmtPct(activity.moreActiveThan)}</strong> des députés sur la période.</p>`
        : ""
    }
    ${rolesSentence(view) ? note(rolesSentence(view)) : ""}
    ${
      state.themeId
        ? note(
            themeScore
              ? `Sur « ${themeLabel(state.themeId)} » : ${plural(themeScore.speechCount, "intervention", "interventions")}, soit ${fmtPct(themeScore.share)} de sa parole.`
              : `N'a pas pris la parole sur « ${themeLabel(state.themeId)} » pendant cette période.`,
          )
        : ""
    }
    ${
      topThemes.length
        ? `<div class="chip-row"><span class="chip-row-label">Ses principaux sujets :</span>${topThemes
            .map(
              (row) =>
                `<button class="theme-pill" type="button" data-theme-id="${escapeHtml(row.id)}" title="${fmtPct(row.share)} de ses interventions">${escapeHtml(themeLabel(row.id))} <small>${fmtPct(row.share)}</small></button>`,
            )
            .join("")}</div>`
        : ""
    }`;

  const positions = `
    <h4 class="sub-title">Ses annonces de vote${infoTip(STANCE_HELP)}</h4>
    ${stanceCards(stances, {
      heading: (stance) => `Textes du thème « ${escapeHtml(themeLabel(stance.theme))} »`,
      showSpeaker: false,
      empty: "Aucune annonce de vote explicite repérée sur cette période.",
    })}
    <h4 class="sub-title">Ses votes</h4>
    ${votesBlock(person, view)}`;

  return `
    <div class="detail-body fiche">
      ${header}
      ${block("En bref", brief)}
      ${block("Ses positions", positions, { help: "Ce que la personne a annoncé en séance et ce qu'elle a réellement voté. Les votes viennent des scrutins publics de l'Assemblée." })}
      ${block("Ses mots", wordsBlock(view.words, { distinctive: "le ou la distingue", common: "" }))}
      ${sessionBlock(view, isFeminine(person) ? "elle" : "il")}
      ${block(state.themeId ? `Ses interventions sur « ${themeLabel(state.themeId)} »` : "Ses interventions", renderExcerptList(view.excerpts, { showSpeaker: false }), {
        help: "Paragraphes entiers tirés du compte rendu officiel, avec le débat d'origine. Un extrait n'est rattaché à un thème que si le débat, le texte examiné ou plusieurs mots-clés concordent.",
      })}
      ${isScientific() ? block("Son style", markersBlock(view.markers)) : ""}
    </div>`;
}

// ---------------------------------------------------------------- group

function groupPicker() {
  const parties = data.parties.filter((party) => party.politicianCount > 0 && (state.showOthers || !isOtherParty(party.id)));
  return `
    <div class="detail-body">
      <h2>Groupes politiques</h2>
      ${note("Choisissez un groupe pour voir ses sujets, ses votes, ses annonces de vote et son vocabulaire.")}
      <div class="group-grid">
        ${parties
          .map(
            (party) => `
              <button class="group-card" type="button" data-select-party="${escapeHtml(party.id)}">
                <span class="swatch" data-style="background:${party.color}"></span>
                <strong>${escapeHtml(party.label)}</strong>
                <small>${escapeHtml(party.name || "")}</small>
                <small>${plural(party.politicianCount, "membre", "membres")}</small>
              </button>`,
          )
          .join("")}
      </div>
    </div>`;
}

function renderPartyPanel() {
  const partyId = currentPartyId();
  if (!partyId) {
    return groupPicker();
  }
  const party = partyMap.get(partyId);
  const path = partyPath(partyId);
  const view = views.get(path);
  const options = data.parties
    .filter((item) => item.politicianCount > 0 && (state.showOthers || !isOtherParty(item.id) || item.id === partyId))
    .map((item) => `<option value="${escapeHtml(item.id)}" ${item.id === partyId ? "selected" : ""}>${escapeHtml(item.label)}</option>`)
    .join("");
  const header = `
    <div class="panel-control">
      <label class="field"><span>Groupe</span><select data-control="party">${options}</select></label>
    </div>
    <div class="panel-title-row">
      <h2>${escapeHtml(party?.name || partyLabel(partyId))}</h2>
      <div class="title-actions">${partyPill(partyId)}${shareButton("groupe", partyId)}</div>
    </div>
    <p class="source-note">Sur ${escapeHtml(periodLabel())}</p>`;
  if (!view) {
    return `<div class="detail-body">${header}${statusBlock(path)}</div>`;
  }
  const cohesion = view.cohesion || {};
  const stats = statGrid([
    ["Membres", fmtInt(view.stats.members)],
    ["Interventions", fmtCompact(view.stats.speeches)],
    ["Mots prononcés", fmtCompact(view.stats.words)],
    cohesion.comparable ? ["Unité de vote", fmtPct(cohesion.share, 1), "Part des votes individuels conformes à la majorité du groupe"] : null,
  ]);
  const speakers = barList(
    (view.speakers || []).map((speaker) => ({
      label: speaker.name,
      value: speaker.speeches,
      display: fmtInt(speaker.speeches),
      title: `${speaker.name} : ${plural(speaker.speeches, "intervention", "interventions")}, ${fmtCompact(speaker.words)} mots`,
      data: { "select-politician": speaker.id },
    })),
  );
  const languageRow = languageRowForParty(partyId);
  return `
    <div class="detail-body fiche">
      ${header}
      ${stats}
      ${cohesion.comparable ? note(`Sur la période, ses membres ont voté comme la majorité du groupe dans ${fmtPct(cohesion.share, 1)} des cas.`) : ""}
      ${block("Ses sujets", barList(themeRows(view.themes), { limit: 10 }), {
        help: "Part des interventions du groupe consacrées à chaque thème. Une intervention peut relever de plusieurs thèmes. Cliquez pour ouvrir le thème.",
      })}
      ${block(
        "Ses annonces de vote",
        stanceCards(view.stances, {
          heading: (stance) => `Textes du thème « ${escapeHtml(themeLabel(stance.theme))} »`,
          showSpeaker: true,
          empty: "Aucune annonce de vote explicite repérée sur cette période.",
        }),
        { help: STANCE_HELP },
      )}
      ${block("Ses votes sur les textes importants", voteList(view.keyVotes, { group: true, groups: isScientific() }), {
        help: "Position majoritaire du groupe, calculée à partir des votes de ses membres.",
      })}
      ${block("Ses mots", wordsBlock(view.words, { distinctive: "distingue le groupe", common: "du groupe" }))}
      ${sessionBlock(view, "groupe")}
      ${block("Ses principaux orateurs", speakers)}
      ${isScientific() ? block("Profil de langage", renderPartyLanguageProfile(languageRow)) : ""}
    </div>`;
}

// ---------------------------------------------------------------- themes

function renderThemeList() {
  const assembly = views.get(assemblyPath());
  const counts = new Map((assembly?.themes || []).map((row) => [row.id, row]));
  const welcome = `
    <div class="welcome-card">
      <h2>Que disent et votent vos députés ?</h2>
      ${communeFinder("data-select-politician")}
      <ul>
        <li><strong>Cliquez sur un siège</strong> pour ouvrir la fiche d'une personne : ses sujets, ses votes, ses annonces de vote et ses mots.</li>
        <li><strong>Choisissez un thème</strong> ci-dessous pour voir qui en parle, comment votent les groupes et ce qu'ils en disent.</li>
        <li><strong>Changez la période</strong> dans « Filtrer » pour comparer une session, les derniers mois ou des dates précises.</li>
      </ul>
      <p class="source-note">Hemiscope est gratuit. Les ${fmtInt(Gate.state.quota?.limit || 10)} premières analyses se font sans inscription ; ensuite, une simple confirmation d'email suffit (pour tenir les robots à distance). <a href="${METHOD_URL}">Méthode et limites</a></p>
    </div>`;
  const domains = catalogDomains()
    .map((domain) => {
      const children = childThemes(domain.id);
      const count = counts.get(domain.id);
      return `
        <section class="domain-card">
          <button class="domain-title" type="button" data-theme-id="${escapeHtml(domain.id)}">
            ${escapeHtml(domain.label)}
            ${count ? `<small>${plural(count.speechCount, "intervention", "interventions")}</small>` : ""}
          </button>
          <div class="theme-pills">
            ${children
              .map((theme) => {
                const row = counts.get(theme.id);
                return `<button class="theme-pill" type="button" data-theme-id="${escapeHtml(theme.id)}">${escapeHtml(theme.label)}${row ? ` <small>${fmtCompact(row.speechCount)}</small>` : ""}</button>`;
              })
              .join("")}
          </div>
        </section>`;
    })
    .join("");
  return `
    <div class="detail-body">
      ${welcome}
      ${sectionTitle("Les thèmes", "Chaque intervention est rattachée à un thème d'abord par le débat en cours (le texte examiné et sa commission), puis, à défaut, par une forte densité de mots-clés. Un seul mot ne suffit jamais.", "h2")}
      <div class="domain-list">${domains}</div>
    </div>`;
}

function renderSeriesChart(view, parties) {
  const months = view.months || [];
  if (months.length < 2 || !parties.length) {
    return note("Période trop courte pour afficher une évolution mois par mois.");
  }
  const lines = parties.map((party) => {
    const byMonth = new Map((view.series?.[party] || []).map((row) => [row.month, row.share]));
    return { party, values: months.map((month) => Number(byMonth.get(month) || 0)) };
  });
  const width = 640;
  const height = 230;
  const pad = { top: 14, right: 12, bottom: 34, left: 44 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const max = Math.max(0.01, ...lines.flatMap((line) => line.values));
  const axisDigits = max < 0.1 ? 1 : 0;
  const xAt = (index) => pad.left + (index / (months.length - 1)) * innerW;
  const yAt = (value) => pad.top + innerH - (value / max) * innerH;
  const grid = [0, 0.5, 1]
    .map((fraction) => {
      const value = max * fraction;
      const y = yAt(value);
      return `<line class="topic-chart-grid" x1="${pad.left}" x2="${width - pad.right}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"></line>
        <text class="topic-chart-axis" x="6" y="${(y + 4).toFixed(1)}">${fmtPct(value, axisDigits)}</text>`;
    })
    .join("");
  const step = Math.ceil(months.length / 6);
  const labels = months
    .map((month, index) =>
      index === 0 || index === months.length - 1 || index % step === 0
        ? `<text class="topic-chart-axis" x="${xAt(index).toFixed(1)}" y="${height - 10}" text-anchor="middle">${escapeHtml(fmtMonth(month))}</text>`
        : "",
    )
    .join("");
  const paths = lines
    .map((line) => {
      const d = line.values.map((value, index) => `${index === 0 ? "M" : "L"} ${xAt(index).toFixed(1)} ${yAt(value).toFixed(1)}`).join(" ");
      return `<path class="topic-chart-line" d="${d}" stroke="${partyColor(line.party)}"></path>`;
    })
    .join("");
  return `
    <svg class="topic-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Part des interventions de chaque groupe consacrées à ce thème, mois par mois">${grid}${paths}${labels}</svg>
    <div class="topic-legend">
      ${lines.map((line) => `<span class="topic-legend-item"><span class="swatch" data-style="background:${partyColor(line.party)}"></span>${escapeHtml(partyLabel(line.party))}</span>`).join("")}
    </div>`;
}

function renderThemePanel() {
  if (!state.themeId) {
    return renderThemeList();
  }
  const theme = themeMap.get(state.themeId);
  const path = themePath(state.themeId);
  const view = views.get(path);
  const parent = theme?.parent && theme.parent !== theme.id ? catalogDomains().find((domain) => domain.id === theme.parent) : null;
  const header = `
    <button class="back-link" type="button" data-theme-id="">← Tous les thèmes</button>
    ${
      parent
        ? `<div class="panel-eyebrow"><button class="party-pill" type="button" data-theme-id="${escapeHtml(parent.id)}">${escapeHtml(parent.label)}</button></div>`
        : theme?.committee
          ? `<div class="panel-eyebrow"><span class="party-pill">${escapeHtml(theme.committee)}</span></div>`
          : ""
    }
    <div class="panel-title-row">
      <h2>${escapeHtml(theme?.label || state.themeId)}</h2>
      <div class="title-actions">${themeFollowButton(state.themeId)}${shareButton("theme", state.themeId)}</div>
    </div>
    <p class="source-note">Sur ${escapeHtml(periodLabel())}</p>`;
  if (!view) {
    return `<div class="detail-body">${header}${statusBlock(path)}</div>`;
  }
  const stats = view.stats || {};
  const ownership = (view.ownership || []).filter((row) => partyVisible(row.party));
  const chartParties = [...ownership].sort((a, b) => b.share - a.share).slice(0, 5).map((row) => row.party);
  const stances = (view.stances || []).filter((stance) => partyVisible(stance.party));
  return `
    <div class="detail-body fiche">
      ${header}
      ${statGrid([
        ["Interventions", fmtInt(stats.speeches)],
        ["Personnes", fmtInt(stats.politicians)],
        ["Part de tous les débats", fmtPct(stats.shareOfAll, 1)],
        ["Scrutins liés", fmtInt(stats.votes)],
      ])}
      ${stats.firstDate ? note(`${plural(stats.debates, "débat consacré", "débats consacrés")} sur la période. Première intervention : ${fmtDate(stats.firstDate)}.`) : ""}
      ${block(
        "Quels groupes en parlent le plus",
        barList(
          ownership.map((row) => ({
            label: partyLabel(row.party),
            value: row.share,
            display: fmtPct(row.share),
            badge: row.lift >= 1.15 ? fmtRatio(row.lift) : "",
            color: partyColor(row.party),
            title: `${partyLabel(row.party)} : ${fmtPct(row.share)} de ses interventions portent sur ce thème (${plural(row.speechCount, "intervention", "interventions")})`,
            data: { "select-party": row.party },
          })),
        ),
        { help: "Part des interventions de chaque groupe consacrées à ce thème. Le badge ×N indique que le groupe y consacre N fois plus de temps de parole que la moyenne de l'Assemblée." },
      )}
      ${block("Évolution mois par mois", renderSeriesChart(view, chartParties), { help: "Chaque mois, part des interventions du groupe consacrées à ce thème, pour les cinq groupes qui en parlent le plus." })}
      ${block("Comment les groupes ont voté", voteList(view.keyVotes, { groups: true, empty: "Aucun vote clé sur ce thème pendant la période." }, 4), {
        help: "Votes clés liés aux textes de ce thème, avec la position majoritaire de chaque groupe (calculée à partir des votes de ses membres).",
      })}
      ${petitionsBlock(view.petitions)}
      ${block(
        "Ce que les groupes ont annoncé",
        stanceCards(stances, {
          heading: (stance) => escapeHtml(partyLabel(stance.party)),
          showSpeaker: true,
          empty: "Aucune annonce de vote explicite repérée sur ce thème pendant la période.",
        }),
        { help: STANCE_HELP },
      )}
      ${block(
        "Qui en parle le plus",
        barList(
          (view.speakers || [])
            .filter((speaker) => partyVisible(speaker.party))
            .map((speaker) => ({
              label: speaker.name,
              detail: partyLabel(speaker.party),
              value: speaker.speechCount,
              color: partyColor(speaker.party),
              data: { "select-politician": speaker.id },
            })),
          { limit: 12 },
        ),
      )}
      ${block("Extraits", renderExcerptList(view.excerpts))}
      <div class="newsletter-wrap" data-newsletter-slot></div>
    </div>`;
}

// The « M'abonner » block of the newsletter at the bottom of a theme: the
// server writes it into a template, newsletter.js handles it.
function mountNewsletterSlots() {
  const template = $("newsletterTheme");
  if (!template || !window.HemiscopeLettre) {
    return;
  }
  document.querySelectorAll("[data-newsletter-slot]:empty").forEach((slot) => {
    slot.append(template.content.cloneNode(true));
    window.HemiscopeLettre.mount(slot);
  });
}

// ---------------------------------------------------------------- assembly

function renderAssemblyPanel() {
  const path = assemblyPath();
  const view = views.get(path);
  const header = `<h2>L'Assemblée</h2><p class="source-note">Sur ${escapeHtml(periodLabel())}</p>`;
  if (!view) {
    return `<div class="detail-body">${header}${statusBlock(path)}</div>`;
  }
  const totals = view.totals || {};
  const parties = (view.parties || []).filter((row) => partyVisible(row.party));
  return `
    <div class="detail-body fiche">
      ${header}
      ${statGrid([
        ["Interventions", fmtInt(totals.speeches)],
        ["Mots prononcés", fmtCompact(totals.words)],
        ["Séances", fmtInt(totals.sittings)],
        ["Scrutins", fmtInt(totals.votes)],
      ])}
      ${note(`Dont ${plural(totals.keyVotes, "vote clé", "votes clés")} (votes sur l'ensemble d'un texte, motions de censure, scrutins solennels).`)}
      ${block(
        "Temps de parole par groupe",
        barList(
          parties.map((row) => ({
            label: partyLabel(row.party),
            value: row.words,
            display: `${fmtCompact(row.words)} mots`,
            color: partyColor(row.party),
            title: `${partyLabel(row.party)} : ${plural(row.speeches, "intervention", "interventions")}, ${plural(row.speakers, "orateur", "orateurs")}`,
            data: { "select-party": row.party },
          })),
        ),
        { help: "Le gouvernement et les présidents de séance apparaissent si la case « Afficher le gouvernement et les autres intervenants » est cochée." },
      )}
      ${block("Les thèmes les plus débattus", barList(themeRows(view.themes), { limit: 12 }), { help: "Nombre d'interventions rattachées à chaque thème. Cliquez pour ouvrir le thème." })}
      ${palmaresBlock(view.palmares, view.period)}
      ${risingBlock(view.rising)}
      ${block("Les mots de l'hémicycle", `<div class="panel-control">${ngramSelect()}</div>${barList(phraseRows(rowsForNgram(view.words?.common), false))}`)}
    </div>`;
}

// ---------------------------------------------------------------- palmarès

const CAMP_LABELS = {
  NFP: "Nouveau Front populaire",
  LIOT: "LIOT",
  Ensemble: "Ensemble",
  DR: "Droite républicaine",
  "RN-UDR": "RN et UDR",
};
const PALMARES_ORDERS = [
  ["perSitting", "Par séance"],
  ["total", "Au total"],
];
const PALMARES_HELP =
  "Les députés présents dans au moins 10 séances sur la période, en tant que députés : ce qu'ils ont dit ou fait comme membres du gouvernement n'est pas compté. Une séance de présence est une séance où ils ont parlé ou interrompu (la présence elle-même n'est pas publique). « Par séance » rapporte chaque nombre à ces séances, « Au total » le prend tel quel : un député très présent peut être premier au total sans l'être par séance.";
const CAMP_HELP =
  "Les camps sont les alliances électorales de juin 2024 (NFP : LFI, socialistes, écologistes, GDR ; Ensemble : EPR, Démocrates, Horizons ; RN et UDR) ; DR et LIOT forment chacun le leur, les non-inscrits ne sont pas classés.";

// Each row opens the deputy, and its « voir les N » the occurrences counted
// over the period shown (the rate is per sitting, the link gives the count).
function palmaresRows(list, counted, singular, pluralForm, period) {
  const byTotal = state.palmaresOrder === "total";
  return (list?.[byTotal ? "total" : "perSitting"] || []).map((row, index) => ({
    label: `${index + 1}. ${row.name}`,
    detail: partyLabel(row.party),
    value: byTotal ? row.count : row.perSitting,
    // "0,14" and "0,09" would both read "0,1".
    display: byTotal ? fmtInt(row.count) : `${row.perSitting < 1 ? fmtFixed(row.perSitting, 2) : fmtRate(row.perSitting)} / séance`,
    title: `${row.name} : ${plural(row.count, singular, pluralForm)} en ${plural(row.sittings, "séance", "séances")}`,
    color: partyColor(row.party),
    data: { "select-politician": row.id },
    link: countedLink(row, period, counted, row.count),
  }));
}

// Who a list counts: the one who interrupts, or the speaker the benches react to.
function countedNote(text) {
  return note(text, "palmares-counted");
}

function palmaresList(title, help, rows, empty = "Personne sur cette période.") {
  return `<h4 class="sub-title">${escapeHtml(title)}${infoTip(help)}</h4>${barList(rows, { empty })}`;
}

function palmaresBlock(palmares, period) {
  if (!palmares) {
    return "";
  }
  const toggle = `
    <div class="segmented palmares-order" role="group" aria-label="Classer les députés">
      ${PALMARES_ORDERS.map(([value, label]) => {
        const active = state.palmaresOrder === value;
        return `<button type="button" data-palmares-order="${value}" class="${active ? "is-active" : ""}" aria-pressed="${active}">${escapeHtml(label)}</button>`;
      }).join("")}
    </div>`;
  const camps = (palmares.crossCamp || [])
    .map(
      (camp) => `
        <p class="palmares-camp">${escapeHtml(CAMP_LABELS[camp.camp] || camp.camp)}</p>
        ${barList(palmaresRows(camp, "applaudissements", "applaudissement", "applaudissements", period), { empty: "Aucun applaudissement venu d'un autre camp." })}`,
    )
    .join("");
  const givers = (palmares.givers || []).map((row) => ({
    label: partyLabel(row.party),
    detail: `${fmtInt(row.toOtherCamps)} sur ${fmtInt(row.given)}`,
    value: row.share,
    display: fmtPct(row.share),
    title: `${partyLabel(row.party)} : ${plural(row.given, "applaudissement", "applaudissements")} à des députés, dont ${fmtInt(row.toOtherCamps)} à un autre camp et ${fmtInt(row.toOtherGroups)} à un autre groupe, alliés compris`,
    color: partyColor(row.party),
    data: { "select-party": row.party },
  }));
  const body = `
    <div class="palmares-head">
      ${toggle}
      ${note(`${plural(palmares.deputies, "député classé", "députés classés")} : ceux présents dans au moins ${palmares.minSittings} séances.`)}
    </div>
    ${palmaresList(
      "Ceux qui interrompent le plus",
      "Les interruptions notées comme telles au compte rendu, lancées depuis les bancs pendant qu'un autre orateur a la parole.",
      palmaresRows(palmares.interruptions, "interruptions", "interruption", "interruptions", period),
    )}
    ${countedNote("Compté : le député qui interrompt, depuis les bancs.")}
    ${
      palmares.crossCamp
        ? `<h4 class="sub-title">Les plus applaudis par un autre camp${infoTip(
            `Les applaudissements que le compte rendu attribue à au moins un groupe d'un autre camp que celui de l'orateur. ${CAMP_HELP} Un groupe seul dans son camp est applaudi « par un autre camp » dès qu'un autre groupe l'applaudit : c'est pourquoi le classement est donné camp par camp.`,
          )}</h4>${camps}${countedNote("Compté : l’orateur applaudi, qui avait la parole.")}`
        : ""
    }
    ${
      palmares.protests
        ? palmaresList(
            "Les plus chahutés par un autre camp",
            "Les protestations, exclamations et huées que le compte rendu attribue à au moins un groupe d'un autre camp, juste après une phrase du député. Celles qui visent quelqu'un d'autre (« à l'adresse des députés du groupe… ») ne sont pas comptées.",
            palmaresRows(palmares.protests, "protestations", "protestation", "protestations", period),
          ) + countedNote("Compté : l’orateur visé, qui avait la parole.")
        : ""
    }
    ${
      palmares.ownCamp
        ? palmaresList(
            "Les plus applaudis par leur seul camp",
            "Les applaudissements venus uniquement de groupes du camp de l'orateur (son groupe et ses alliés de juin 2024). Ils mesurent le soutien d'un camp aux siens en séance plus que l'accueil fait à l'orateur au-delà.",
            palmaresRows(palmares.ownCamp, "applaudissements-camp", "applaudissement", "applaudissements", period),
          ) + countedNote("Compté : l’orateur applaudi, qui avait la parole.")
        : ""
    }
    ${
      palmares.givers
        ? `<h4 class="sub-title">Les groupes qui applaudissent le plus les autres camps${infoTip(
            `Part des applaudissements d'un groupe adressés à des députés d'un autre camp (ce classement ne dépend pas du choix « Par séance » ou « Au total »). ${CAMP_HELP} DR et LIOT, seuls dans leur camp, comptent donc tous leurs applaudissements aux autres groupes. Le survol d'une barre donne aussi la part adressée à un autre groupe, alliés compris.`,
          )}</h4>${barList(givers, { empty: "Trop peu d'applaudissements sur cette période." })}${countedNote("Compté : le groupe qui applaudit.")}`
        : ""
    }
    <p class="source-note">Qui publie ces listes, pourquoi, d’où viennent les données et vos droits : <a href="/conditions#donnees-deputes">Données des député·es</a>. Comment chaque chiffre est compté : <a href="${METHOD_URL}#qui-est-compte">la méthode</a>.</p>
    ${reportLine(false, "palmares")}`;
  return block("Palmarès de l'hémicycle", body, { help: PALMARES_HELP, id: "palmares" });
}

// ---------------------------------------------------------------- language style (detailed mode)

const METRIC_LABELS = {
  LD: ["Mots porteurs de sens", "Part des noms, verbes et adjectifs, par rapport aux petits mots grammaticaux."],
  BW: ["Mots longs", "Part des mots de plus de 6 lettres."],
  MWL: ["Longueur des mots", "Nombre moyen de lettres par mot."],
  MSL: ["Longueur des phrases", "Nombre moyen de mots par phrase."],
  TTR: ["Variété du vocabulaire", "Plus le score est élevé, moins le discours se répète."],
};
const pronounKeys = ["nous", "je", "il", "vous"];
const lexicalMetricKeys = ["LD", "BW", "MWL", "MSL", "TTR"];
const palette = ["#2f6f73", "#b35d32", "#6f5b9e", "#2d9b68", "#c43b58", "#3156a3", "#e4a72c", "#8e4bb5"];
const languagePartyNames = {
  LFI_NFP: "La France Insoumise",
  GDR: "Parti communiste français",
  EcoS: "Europe Écologie Les Verts",
  SOC: "Parti socialiste",
  Dem: "Ensemble",
  EPR: "Ensemble",
  HOR: "Ensemble",
  DR: "Les Républicains",
  RN: "Rassemblement national",
};

function languageMetric(key) {
  const source = languageMetricMap.get(key) || { key, unit: "value" };
  const [label, description] = METRIC_LABELS[key] || [source.label || key, "Occurrences pour mille mots."];
  return { key, unit: source.unit || "value", label: `${label}${METRIC_LABELS[key] ? ` (${key})` : ""}`, shortLabel: key, description };
}

function languageValue(row, key) {
  return Number(row?.values?.[key] || 0);
}

function fmtLanguageValue(key, value) {
  const unit = languageMetric(key).unit;
  const number = Number(value || 0);
  const fixed = (amount, digits) =>
    amount.toLocaleString("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  if (unit === "percent") {
    return `${fixed(number * 100, 1)}\u202f%`;
  }
  if (unit === "ratio") {
    return fixed(number, 3);
  }
  if (unit === "perMille") {
    return `${fixed(number, 1)}\u202f‰`;
  }
  if (unit === "chars") {
    return `${fixed(number, 1)} car.`;
  }
  if (unit === "words") {
    return `${fixed(number, 1)} mots`;
  }
  return fixed(number, 2);
}

function languageRowForParty(partyId) {
  const name = languagePartyNames[partyId];
  return name ? (data.languageMarkers?.partyRows || []).find((row) => row.party === name) || null : null;
}

function pronounStack(row) {
  const total = pronounKeys.reduce((sum, key) => sum + languageValue(row, key), 0);
  if (!total) {
    return `<div class="pronoun-stack is-empty"></div>`;
  }
  return `
    <div class="pronoun-stack">
      ${pronounKeys
        .map((key, index) => {
          const value = languageValue(row, key);
          return `<span data-style="width:${((value / total) * 100).toFixed(1)}%; background:${palette[index]}" title="${escapeHtml(key)} ${escapeHtml(fmtLanguageValue(key, value))}"></span>`;
        })
        .join("")}
    </div>`;
}

function pronounLegend() {
  return `<div class="pronoun-legend">${pronounKeys
    .map((key, index) => `<span><span class="swatch" data-style="background:${palette[index]}"></span>${escapeHtml(key)}</span>`)
    .join("")}</div>`;
}

function renderPartyLanguageProfile(row) {
  if (!row) {
    return note("Aucun profil de langage n'est associé à ce groupe dans la source.");
  }
  return `
    ${note(`Source : ${row.party} (profil calculé par parti, pas par groupe parlementaire).`)}
    <div class="language-mini-grid">
      ${lexicalMetricKeys
        .map((key) => {
          const metric = languageMetric(key);
          return `<div class="stat" title="${escapeHtml(metric.description)}"><span>${escapeHtml(metric.shortLabel)}</span><strong>${escapeHtml(fmtLanguageValue(key, languageValue(row, key)))}</strong></div>`;
        })
        .join("")}
    </div>
    <div class="party-pronoun-card">${pronounStack(row)}${pronounLegend()}</div>`;
}

function renderStylePanel() {
  const markers = data.languageMarkers || { metrics: [], partyRows: [], summary: {} };
  const metricKey = state.languageMetric;
  const metric = languageMetric(metricKey);
  const rows = [...(markers.partyRows || [])].sort((a, b) => languageValue(b, metricKey) - languageValue(a, metricKey));
  const values = rows.map((row) => languageValue(row, metricKey));
  const min = Math.min(...values);
  const range = Math.max(0.0001, Math.max(...values) - min);
  return `
    <div class="detail-body language-dashboard">
      <h2>Style de langage${infoTip("Indicateurs lexicaux agrégés par parti politique, calculés sur une source distincte (metrics_CSV). Les partis ne correspondent pas exactement aux groupes parlementaires.")}</h2>
      <div class="panel-control">
        <label class="field">
          <span>Indicateur</span>
          <select data-control="language-metric">
            ${(markers.metrics || [])
              .map((item) => `<option value="${escapeHtml(item.key)}" ${item.key === metricKey ? "selected" : ""}>${escapeHtml(languageMetric(item.key).label)}</option>`)
              .join("")}
          </select>
        </label>
      </div>
      ${note(metric.description)}
      <div class="language-bars">
        ${rows
          .map((row, index) => {
            const value = languageValue(row, metricKey);
            return `
              <div class="language-bar-row">
                <div class="language-bar-label"><span>${escapeHtml(row.party)}</span><strong>${escapeHtml(fmtLanguageValue(metricKey, value))}</strong></div>
                <div class="language-track" aria-hidden="true"><span class="language-fill" data-style="width:${(12 + ((value - min) / range) * 88).toFixed(1)}%; background:${palette[index % palette.length]}"></span></div>
              </div>`;
          })
          .join("")}
      </div>
      <h3 class="section-title">Répartition des pronoms</h3>
      ${pronounLegend()}
      <div class="pronoun-list">
        ${rows
          .map(
            (row) => `
              <div class="pronoun-row">
                <div class="language-bar-label"><span>${escapeHtml(row.party)}</span></div>
                ${pronounStack(row)}
              </div>`,
          )
          .join("")}
      </div>
      ${note(`Source : ${markers.source || ""}`)}
    </div>`;
}

// ---------------------------------------------------------------- render

// ---------------------------------------------------------------- votes

// « Qui vote quoi » reads public records: the server does not meter it.
const VOTE_SEAT_RADIUS = 6.4;
const VOTE_PAGE = 30;
const VOTE_STATUS_LABELS = {
  pour: "Pour",
  contre: "Contre",
  abstention: "Abstention",
  "non-votant": "Non-votant",
  "sans-vote": "N'a pas pris part au vote",
  "hors-mandat": "Pas député à cette date",
};
// The orders of the list; the balance index is server/src/balance.ts (R20).
const VOTE_SORT_LABELS = {
  recents: "Les plus récents",
  anciens: "Les plus anciens",
  serres: "Les votes les plus serrés",
  consensuels: "Les plus consensuels",
};
const VOTE_SORT_NOTES = {
  recents: "du plus récent au plus ancien",
  anciens: "du plus ancien au plus récent",
  serres: "du plus serré au plus consensuel (équilibre pour / contre)",
  consensuels: "du plus consensuel au plus serré (équilibre pour / contre)",
};
const isBalanceSort = () => state.voteSort === "serres" || state.voteSort === "consensuels";
const voteLists = new Map();
const voteDetails = new Map();
const voteStatus = new Map();
let voteSearchTimer = null;

function voteListKey(offset = 0) {
  const params = new URLSearchParams();
  if (state.themeId) {
    params.set("theme", state.themeId);
  }
  if (state.voteKeyOnly) {
    params.set("cles", "1");
  }
  if (state.voteQuery.trim()) {
    params.set("q", state.voteQuery.trim());
  }
  if (state.voteSort !== "recents") {
    params.set("tri", state.voteSort);
  }
  if (isBalanceSort() && state.voteAllVoters) {
    params.set("tous", "1");
  }
  if (offset) {
    params.set("offset", String(offset));
  }
  return `/api/votes?${params}`;
}

function currentVote() {
  return state.tab === "votes" && state.voteNumber ? voteDetails.get(state.voteNumber) || null : null;
}

// A deputy the vote does not list did not take part in it, if he or she sat
// then: between the first and the last public vote that lists him or her.
function voteStatusOf(person, vote) {
  const position = vote.positions?.[person.id];
  if (position) {
    return position;
  }
  if (person.votedFrom && person.votedFrom <= vote.date && vote.date <= person.votedUntil) {
    return "sans-vote";
  }
  return "hors-mandat";
}

async function fetchVoteJson(path) {
  const response = await fetch(path, { credentials: "include", headers: { Accept: "application/json" } });
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

async function loadVotes() {
  if (state.tab !== "votes") {
    return;
  }
  const tasks = [];
  if (state.voteNumber && !voteDetails.has(state.voteNumber) && voteStatus.get(state.voteNumber) !== "loading") {
    const number = state.voteNumber;
    voteStatus.set(number, "loading");
    tasks.push(
      fetchVoteJson(`/api/vote/${number}`)
        .then((vote) => {
          voteDetails.set(number, vote);
          voteStatus.delete(number);
        })
        .catch((error) => voteStatus.set(number, error.status === 404 ? "missing" : "error")),
    );
  }
  const key = voteListKey();
  if (!state.voteNumber && !voteLists.has(key) && voteStatus.get(key) !== "loading") {
    voteStatus.set(key, "loading");
    tasks.push(
      fetchVoteJson(key)
        .then((page) => {
          voteLists.set(key, { total: page.total, minVoters: page.minVoters || 0, votes: page.votes });
          voteStatus.delete(key);
        })
        .catch(() => voteStatus.set(key, "error")),
    );
  }
  if (tasks.length) {
    render();
    await Promise.all(tasks);
    render();
  }
}

async function loadMoreVotes() {
  const key = voteListKey();
  const list = voteLists.get(key);
  if (!list || voteStatus.get(`${key}:more`) === "loading") {
    return;
  }
  voteStatus.set(`${key}:more`, "loading");
  try {
    const page = await fetchVoteJson(voteListKey(list.votes.length));
    list.votes.push(...page.votes);
  } finally {
    voteStatus.delete(`${key}:more`);
    render();
  }
}

function selectVote(number) {
  state.voteNumber = number;
  state.tab = "votes";
  commit();
  analysisContent.scrollTop = 0;
}

function renderVoteLegend(tally) {
  $("partyLegend").innerHTML = Object.keys(VOTE_STATUS_LABELS)
    .filter((status) => tally.get(status) && status !== "hors-mandat")
    .map(
      (status) => `
        <span class="legend-item">
          <span class="swatch vote-mark vote-${status}"></span>
          <span>${escapeHtml(VOTE_STATUS_LABELS[status])} ${fmtInt(tally.get(status))}</span>
        </span>`,
    )
    .join("");
}

function voteGroupGrid(vote) {
  const parties = data.partyOrder.filter((party) => vote.counts?.[party] && party !== "_total");
  if (!parties.length) {
    return "";
  }
  return `
    <div class="vote-group-grid" aria-label="Position de chaque groupe">
      ${parties
        .map((party) => {
          const counts = vote.counts[party];
          const position = vote.groups?.[party] || "";
          const detail = `${partyMap.get(party)?.name || partyLabel(party)} : ${fmtInt(counts.pour)} pour, ${fmtInt(counts.contre)} contre, ${fmtInt(counts.abstention)} abstentions${counts.members ? ` sur ${fmtInt(counts.members)} membres` : ""}`;
          return `
            <span class="vote-group-cell pos-${escapeHtml(position || "none")}" title="${escapeHtml(detail)}">
              <span class="swatch" data-style="background:${partyColor(party)}"></span>
              <span class="vote-group-name">${escapeHtml(partyLabel(party))}</span>
              <span class="vote-group-pos">${escapeHtml(POSITION_LABELS[position] || "Partagé")}</span>
            </span>`;
        })
        .join("")}
    </div>`;
}

// R16: what the voted amendment proposed, in its author's words (cut by the
// server), the article it aims at, its outcome and its source. Nothing when the
// vote is not on a known amendment; no quote when the exposé is empty.
function voteAmendment(amendment) {
  if (!amendment) {
    return "";
  }
  const lines = [
    amendment.target ? `<p class="vote-card-amendment">${escapeHtml(amendment.target)}</p>` : "",
    amendment.summary ? `<p class="vote-card-amendment">Selon son auteur : « ${escapeHtml(amendment.summary)} »</p>` : "",
    `<p class="source-note">${amendment.status ? `Sort de l'amendement : ${escapeHtml(amendment.status.toLowerCase())}. ` : ""}<a href="${escapeHtml(amendment.url)}" target="_blank" rel="noopener">Lire l'amendement ↗</a></p>`,
  ];
  return lines.join("");
}

function voteCard(vote) {
  const total = vote.total || { pour: 0, contre: 0, abstention: 0 };
  const sum = Math.max(1, total.pour + total.contre + total.abstention);
  const title = vote.dossier || capitalize(voteTitle(vote));
  const themes = (vote.themes || [])
    .map((theme) => `<button type="button" class="link-button" data-vote-theme="${escapeHtml(theme.id)}">${escapeHtml(theme.label)}</button>`)
    .join(" · ");
  return `
    <article class="vote-card">
      <div class="vote-head">
        <span class="vote-date">${escapeHtml(fmtDate(vote.date))}</span>
        ${vote.adopted ? `<span class="vote-result is-adopted">Adopté</span>` : `<span class="vote-result is-rejected">Rejeté</span>`}
        ${vote.isKey ? `<span class="vote-key">Vote clé</span>` : ""}
      </div>
      <h3 class="vote-card-title">${escapeHtml(title)}</h3>
      ${vote.dossier ? `<p class="vote-card-object">${escapeHtml(capitalize(voteTitle(vote)))}</p>` : ""}
      ${voteAmendment(vote.amendment)}
      <div class="vote-tally">
        <span class="tally-pour"><strong>${fmtInt(total.pour)}</strong> pour</span>
        <span class="tally-contre"><strong>${fmtInt(total.contre)}</strong> contre</span>
        <span class="tally-abstention"><strong>${fmtInt(total.abstention)}</strong> ${total.abstention > 1 ? "abstentions" : "abstention"}</span>
      </div>
      <div class="vote-bar" aria-hidden="true">
        <span data-style="width:${((total.pour / sum) * 100).toFixed(2)}%;" class="vote-mark vote-pour"></span>
        <span data-style="width:${((total.contre / sum) * 100).toFixed(2)}%;" class="vote-mark vote-contre"></span>
        <span data-style="width:${((total.abstention / sum) * 100).toFixed(2)}%;" class="vote-mark vote-abstention"></span>
      </div>
      ${sectionTitle("Position de chaque groupe", "La position majoritaire parmi les membres du groupe qui ont voté ; « Partagé » quand aucune ne l'emporte, « Aucun vote » quand aucun membre n'a voté. Survolez un groupe pour son décompte.")}
      ${voteGroupGrid(vote)}
      ${themes ? `<p class="source-note">Thème : ${themes}</p>` : ""}
      <p class="vote-foot">
        <span>Ne pas voter peut avoir de nombreuses raisons (commission, délégation, mission) : voir la méthode.</span>
        <span class="vote-foot-links"><a class="share-button fiche-link" href="/scrutin/${vote.number}">Voir la fiche du scrutin</a><a href="${escapeHtml(vote.url)}" target="_blank" rel="noopener">Scrutin n° ${vote.number} ↗</a></span>
      </p>
    </article>`;
}

// The pour / contre / abstention gauge of a vote in the list, each segment next
// to its label and count. A motion of censure only records the votes for it:
// no gauge, its count only.
function voteGauge(vote) {
  const total = vote.total;
  if (!total) {
    return "";
  }
  if (vote.type === "MOC") {
    return `<span class="vote-pick-total">${fmtInt(total.pour)} voix pour la motion de censure</span>`;
  }
  const voters = total.pour + total.contre + total.abstention;
  const width = (count) => ((count / Math.max(1, voters)) * 100).toFixed(2);
  const segments = [
    ["pour", total.pour, "pour"],
    ["contre", total.contre, "contre"],
    ["abstention", total.abstention, total.abstention > 1 ? "abstentions" : "abstention"],
  ];
  const balance = vote.balance
    ? ` · équilibre pour / contre ${vote.balance.index.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : "";
  return `
      <span class="vote-bar vote-pick-bar" aria-hidden="true">
        ${segments.map(([status, count]) => `<span data-style="width:${width(count)}%;" class="vote-mark vote-${status}"></span>`).join("")}
      </span>
      <span class="vote-pick-total">
        ${segments
          .map(
            ([status, count, label]) =>
              `<span class="legend-item"><span class="swatch vote-mark vote-${status}"></span>${fmtInt(count)} ${label}</span>`,
          )
          .join("")}
        <span>${plural(voters, "votant", "votants")}${balance}</span>
      </span>`;
}

function voteListRow(vote) {
  return `
    <button type="button" class="vote-pick" data-select-vote="${vote.number}">
      <span class="vote-head">
        <span class="vote-date">${escapeHtml(fmtDate(vote.date))}</span>
        ${vote.adopted ? `<span class="vote-result is-adopted">Adopté</span>` : `<span class="vote-result is-rejected">Rejeté</span>`}
        ${vote.isKey ? `<span class="vote-key">Vote clé</span>` : ""}
      </span>
      <span class="vote-pick-title">${escapeHtml(vote.dossier || capitalize(voteTitle(vote)))}</span>
      ${vote.dossier ? `<span class="vote-pick-object">${escapeHtml(capitalize(voteTitle(vote)))}</span>` : ""}
      ${voteGauge(vote)}
    </button>`;
}

function renderVotesPanel() {
  const header = `<h2>Qui vote quoi</h2>`;
  if (state.voteNumber) {
    const vote = voteDetails.get(state.voteNumber);
    const status = voteStatus.get(state.voteNumber);
    const back = `<button type="button" class="link-button vote-back" data-vote-back="true">← Tous les scrutins</button>`;
    let body = `<p class="source-note loading-note">Chargement du scrutin…</p>`;
    if (vote) {
      body = voteCard(vote);
    } else if (status === "missing") {
      body = note("Ce scrutin n'existe pas dans nos données.");
    } else if (status === "error") {
      body = `${note("Ce scrutin n'a pas pu être chargé.")}<button class="gate-secondary" type="button" data-vote-retry="true">Réessayer</button>`;
    }
    return `<div class="detail-body">${back}${header}${body}</div>`;
  }
  const key = voteListKey();
  const list = voteLists.get(key);
  const status = voteStatus.get(key);
  const controls = `
    <div class="vote-controls">
      <label class="field">
        <span>Chercher un texte</span>
        <input type="search" data-vote-search value="${escapeHtml(state.voteQuery)}" autocomplete="off" placeholder="Retraites, aide à mourir, budget…" maxlength="80" />
      </label>
      <label class="toggle-field">
        <input type="checkbox" data-vote-key ${state.voteKeyOnly ? "checked" : ""} />
        <span>Votes clés seulement (ensemble d'un texte, motions de censure)</span>
      </label>
      <label class="field">
        <span>Trier</span>
        <select data-vote-sort>
          ${Object.entries(VOTE_SORT_LABELS)
            .map(([value, label]) => `<option value="${value}" ${state.voteSort === value ? "selected" : ""}>${escapeHtml(label)}</option>`)
            .join("")}
        </select>
      </label>
      ${
        isBalanceSort()
          ? `<label class="toggle-field">
        <input type="checkbox" data-vote-all-voters ${state.voteAllVoters ? "checked" : ""} />
        <span>Inclure les scrutins de moins de 30 votants</span>
      </label>`
          : ""
      }
    </div>`;
  let body = `<p class="source-note loading-note">Chargement des scrutins…</p>`;
  if (list) {
    const more =
      list.votes.length < list.total
        ? `<button type="button" class="gate-secondary" data-vote-more="true">Afficher plus (${fmtInt(list.total - list.votes.length)} restants)</button>`
        : "";
    body = list.votes.length
      ? `<p class="source-note">${plural(list.total, "scrutin", "scrutins")}${list.minVoters ? ` d'au moins ${fmtInt(list.minVoters)} votants` : ""}, ${VOTE_SORT_NOTES[state.voteSort]}. Choisissez-en un pour voir le vote de chaque député dans l'hémicycle.${isBalanceSort() ? ` <a href="${METHOD_URL}#equilibre">Comment l'équilibre est calculé</a>` : ""}</p>
         <div class="vote-picks">${list.votes.map(voteListRow).join("")}</div>${more}`
      : note("Aucun scrutin ne correspond.");
  } else if (status === "error") {
    body = `${note("La liste des scrutins n'a pas pu être chargée.")}<button class="gate-secondary" type="button" data-vote-retry="true">Réessayer</button>`;
  }
  return `<div class="detail-body">${header}${controls}${body}</div>`;
}

// ---------------------------------------------------------------- texts debated

const textLists = new Map();
const textStatus = new Map();
const openTexts = new Set();
let textSearchTimer = null;
const TEXTS_PAGE = 20;

const textsPath = () => apiPath("/api/texts", { theme: state.themeId });

async function loadTexts() {
  if (state.tab !== "textes") {
    return;
  }
  const path = textsPath();
  if (textLists.has(path) || textStatus.get(path) === "loading") {
    return;
  }
  textStatus.set(path, "loading");
  render();
  try {
    textLists.set(path, await fetchVoteJson(path));
    textStatus.delete(path);
  } catch (error) {
    textStatus.set(path, "error");
  }
  render();
}

function textMatches(text, query) {
  const words = foldText(query).split(/\s+/).filter((word) => word.length >= 2);
  const haystack = foldText(`${text.title} ${text.billNumbers.join(" ")} ${text.domain?.label || ""}`);
  return words.every((word) => haystack.includes(word));
}

function foldText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

function textFigures(text) {
  const period = text.inPeriod;
  const parts = [plural(period.days, "jour de débat", "jours de débat"), plural(period.speeches, "intervention", "interventions")];
  if (period.votes) {
    parts.push(plural(period.votes, "scrutin public", "scrutins publics"));
  }
  return parts.join(" · ");
}

function textOrigin(item) {
  const who = item.role ? `${item.author}, ${item.role}` : item.author;
  return `${who}, le ${fmtDate(item.date)}`;
}

function textFinalVote(text) {
  const vote = text.finalVote;
  if (!vote) {
    return "";
  }
  const cells = data.partyOrder
    .filter((party) => vote.groups?.[party])
    .map((party) => {
      const position = vote.groups[party];
      return `
        <span class="vote-group-cell pos-${escapeHtml(position)}">
          <span class="swatch" data-style="background:${partyColor(party)}"></span>
          <span class="vote-group-name">${escapeHtml(partyLabel(party))}</span>
          <span class="vote-group-pos">${escapeHtml(POSITION_LABELS[position] || "Partagé")}</span>
        </span>`;
    })
    .join("");
  return `
    <div class="text-final-vote">
      ${sectionTitle("Vote sur l'ensemble du texte", "La position majoritaire parmi les membres de chaque groupe qui ont voté ; « Partagé » quand aucune ne l'emporte, « Aucun vote » quand aucun membre n'a voté.", "h4")}
      <p class="vote-head">
        <span class="vote-date">${escapeHtml(fmtDate(vote.date))}</span>
        ${vote.adopted ? `<span class="vote-result is-adopted">Adopté</span>` : `<span class="vote-result is-rejected">Rejeté</span>`}
      </p>
      <div class="vote-group-grid" aria-label="Position de chaque groupe">${cells}</div>
      <button type="button" class="link-button" data-select-vote="${vote.number}">Voir qui a voté quoi, député par député</button>
    </div>`;
}

function textDescription(text) {
  const description = text.description;
  if (!description) {
    return note("Pas de description automatique pour ce texte.");
  }
  const provides = (description.provides || [])
    .map(
      (item) => `
        <li>
          <span>${escapeHtml(item.text)}</span>
          <span class="text-origin">D'après la présentation de ${escapeHtml(textOrigin(item))}</span>
        </li>`,
    )
    .join("");
  const questions = (description.questions || [])
    .map(
      (item) => `
        <li class="text-question">
          <p class="text-question-title">${escapeHtml(item.question)}</p>
          ${item.positions
            .map(
              (position) => `
                <blockquote class="text-quote">
                  <p>« ${escapeHtml(position.quote)} »</p>
                  <footer>
                    <span class="swatch" data-style="background:${partyColor(position.group)}"></span>
                    ${escapeHtml(partyLabel(position.group))} · ${escapeHtml(textOrigin(position))}
                  </footer>
                </blockquote>`,
            )
            .join("")}
        </li>`,
    )
    .join("");
  // Same three headings for every group, in the same order; an empty heading says so instead of being hidden.
  const headings = [
    ["these", "Thèse défendue"],
    ["arguments", "Arguments factuels avancés"],
    ["mesures", "Amendements ou mesures proposées"],
  ];
  const groups = (description.groups || [])
    .map(
      (group) => `
        <li class="text-group">
          <p class="text-question-title">
            <span class="swatch" data-style="background:${partyColor(group.group)}"></span>
            ${escapeHtml(partyLabel(group.group))}
          </p>
          ${headings
            .map(([key, label]) => {
              const quotes = group[key] || [];
              const body = quotes.length
                ? quotes
                    .map(
                      (item) => `
                        <blockquote class="text-quote">
                          <p>« ${escapeHtml(item.quote)} »</p>
                          <footer>${escapeHtml(textOrigin(item))}</footer>
                        </blockquote>`,
                    )
                    .join("")
                : `<p class="source-note">Non abordé dans les interventions retenues.</p>`;
              return `<div class="text-group-heading"><h5>${label}</h5>${body}</div>`;
            })
            .join("")}
        </li>`,
    )
    .join("");
  const status = description.reviewed
    ? "Relue par une personne de l'équipe."
    : "Elle n'a pas été relue par l'équipe.";
  return `
    <p class="text-ai-notice"><strong>Fiche générée par IA, sans relecture humaine.</strong> Elle peut contenir des erreurs et n'engage pas Hemiscope. Les citations sont vérifiées mot pour mot ; seules les interventions sources font foi.</p>
    ${provides ? `${sectionTitle("Ce que prévoit le texte", "Chaque phrase s'appuie sur la présentation du texte faite en séance par le Gouvernement ou le rapporteur.", "h4")}<ul class="text-provides">${provides}</ul>` : ""}
    ${groups ? `${sectionTitle("Positions des groupes", "La même grille pour chaque groupe, remplie uniquement de citations exactes. Nous ne résumons pas leurs positions.", "h4")}<ul class="text-questions text-groups">${groups}</ul>` : ""}
    ${questions ? `${sectionTitle("Points de divergence", "Chaque question est suivie de citations exactes de députés de groupes différents. Nous ne résumons pas leurs positions.", "h4")}<ul class="text-questions">${questions}</ul>` : ""}
    <p class="source-note text-auto">Rédigé automatiquement le ${escapeHtml(fmtDate(description.generatedOn))} à partir des débats en séance publique (${escapeHtml(description.model)}, version ${escapeHtml(description.promptVersion)}). ${status} Une erreur ? Utilisez « Signaler une erreur ». <a href="${METHOD_URL}#textes">Voir la méthode</a></p>`;
}

// R20: the debate gauge (server/src/debate.ts), over the legislature, with its
// three raw figures; a text never debated in the chamber has none.
const TEXT_SORT_LABELS = {
  debattus: "Les plus débattus",
  "moins-debattus": "Les moins débattus",
  recents: "Les plus récents",
  anciens: "Les plus anciens",
};
const TEXT_SORT_NOTES = {
  debattus: "du plus débattu au moins débattu",
  "moins-debattus": "du moins débattu au plus débattu",
  recents: "du plus récent au plus ancien (dernier jour de débat)",
  anciens: "du plus ancien au plus récent (dernier jour de débat)",
};

function sortedTexts(texts) {
  const pool = state.textNoBudget ? texts.filter((text) => !text.budget) : texts.slice();
  const score = (text) => text.debate?.score ?? null;
  const lastDay = (text) => text.lastDate || text.inPeriod.to || "";
  const byTitle = (a, b) => a.title.localeCompare(b.title, "fr");
  if (state.textSort === "recents" || state.textSort === "anciens") {
    const sign = state.textSort === "recents" ? -1 : 1;
    return pool.sort((a, b) => (lastDay(a) === lastDay(b) ? byTitle(a, b) : lastDay(a) < lastDay(b) ? -sign : sign));
  }
  const sign = state.textSort === "moins-debattus" ? 1 : -1;
  return pool.sort((a, b) => {
    if (score(a) === null || score(b) === null) {
      return (score(a) === null) - (score(b) === null) || byTitle(a, b);
    }
    return sign * (score(a) - score(b)) || byTitle(a, b);
  });
}

function textGauge(text) {
  const debate = text.debate;
  if (!debate || debate.score === null) {
    return `<span class="vote-pick-total">Pas encore débattu en séance</span>`;
  }
  const figures = [
    plural(debate.days, "jour de séance", "jours de séance"),
    plural(debate.speeches, "intervention", "interventions"),
    plural(debate.votes, "scrutin public", "scrutins publics"),
  ].join(", ");
  return `
        <span class="debate-gauge" aria-hidden="true"><span class="debate-gauge-fill" data-style="width:${debate.score}%;"></span></span>
        <span class="vote-pick-total"><strong>Débattu : ${debate.score} / 100</strong> sur la législature (${escapeHtml(figures)})</span>`;
}

function textCard(text) {
  const open = openTexts.has(text.uid);
  const official = text.url
    ? `<a href="${escapeHtml(text.url)}" target="_blank" rel="noopener">Fiche du dossier sur assemblee-nationale.fr ↗</a>`
    : "";
  // A text whose dossier is missing from the analytics base has no page.
  const page = text.hasPage ? `<a class="share-button fiche-link" href="/texte/${encodeURIComponent(text.uid)}">Voir la fiche du texte</a>` : "";
  const link = page || official ? `<span class="vote-foot-links">${page}${official}</span>` : "";
  const meta = [text.procedure, text.domain?.label].filter(Boolean).join(" · ");
  return `
    <article class="vote-card text-card ${open ? "is-open" : ""}">
      <button type="button" class="text-toggle" data-text-toggle="${escapeHtml(text.uid)}" aria-expanded="${open ? "true" : "false"}">
        <span class="vote-head">
          <span class="vote-date">${escapeHtml(`${fmtDate(text.inPeriod.from)} → ${fmtDate(text.inPeriod.to)}`)}</span>
          ${text.finalVote ? (text.finalVote.adopted ? `<span class="vote-result is-adopted">Adopté</span>` : `<span class="vote-result is-rejected">Rejeté</span>`) : ""}
          ${text.description ? `<span class="vote-key">Fiche</span>` : ""}
        </span>
        <span class="vote-pick-title">${escapeHtml(text.title)}</span>
        ${meta ? `<span class="vote-pick-object">${escapeHtml(meta)}</span>` : ""}
        <span class="vote-pick-total">${escapeHtml(textFigures(text))}</span>
        ${textGauge(text)}
      </button>
      ${
        open
          ? `<div class="text-body">
              ${textDescription(text)}
              ${textFinalVote(text)}
              <p class="vote-foot"><span>${text.billNumbers.length ? `Texte n° ${escapeHtml(text.billNumbers.join(", "))}` : ""}</span>${link}</p>
            </div>`
          : ""
      }
    </article>`;
}

function renderTextsPanel() {
  const header = `<h2>Textes débattus</h2>`;
  const path = textsPath();
  const payload = textLists.get(path);
  const status = textStatus.get(path);
  if (!payload) {
    const body =
      status === "error"
        ? `${note("La liste des textes n'a pas pu être chargée.")}<button class="gate-secondary" type="button" data-text-retry="true">Réessayer</button>`
        : `<p class="source-note loading-note">Chargement des textes…</p>`;
    return `<div class="detail-body">${header}${body}</div>`;
  }
  if (!payload.available) {
    return `<div class="detail-body">${header}${note("La liste des textes sera disponible à la prochaine mise à jour des données.")}</div>`;
  }
  const range = periodRange();
  const pool = sortedTexts(payload.texts);
  const matching = pool.filter((text) => !state.textQuery.trim() || textMatches(text, state.textQuery));
  const shown = matching.slice(0, state.textsShown);
  const more =
    shown.length < matching.length
      ? `<button type="button" class="gate-secondary" data-text-more="true">Afficher plus (${fmtInt(matching.length - shown.length)} restants)</button>`
      : "";
  const onTheme = state.themeId ? ` sur le thème « ${escapeHtml(themeLabel(state.themeId))} »` : "";
  const intro = `<p class="source-note">${plural(pool.length, "texte débattu", "textes débattus")}${onTheme} en séance publique entre ${escapeHtml(fmtMonth(range.from))} et ${escapeHtml(fmtMonth(range.to))}${state.textNoBudget ? ", hors budget" : ""}, ${TEXT_SORT_NOTES[state.textSort]}. Choisissez-en un pour voir ce qu'il prévoit et les questions qui ont divisé les groupes. <a href="${METHOD_URL}#debattu">Comment la jauge « débattu » est calculée</a></p>`;
  const controls = `
    <div class="vote-controls">
      <label class="field">
        <span>Chercher un texte</span>
        <input type="search" data-text-search value="${escapeHtml(state.textQuery)}" autocomplete="off" placeholder="Budget, fin de vie, immigration…" maxlength="80" />
      </label>
      <label class="field">
        <span>Trier</span>
        <select data-text-sort>
          ${Object.entries(TEXT_SORT_LABELS)
            .map(([value, label]) => `<option value="${value}" ${state.textSort === value ? "selected" : ""}>${escapeHtml(label)}</option>`)
            .join("")}
        </select>
      </label>
      <label class="toggle-field">
        <input type="checkbox" data-text-no-budget ${state.textNoBudget ? "checked" : ""} />
        <span>Exclure le budget (lois de finances et de financement de la sécurité sociale)</span>
      </label>
    </div>`;
  const empty = state.themeId && !payload.total ? "Aucun texte de ce thème n'a été débattu sur cette période." : "Aucun texte ne correspond.";
  const list = shown.length ? `<div class="text-list">${shown.map(textCard).join("")}</div>${more}` : note(empty);
  return `<div class="detail-body">${header}${intro}${controls}${list}</div>`;
}

// The top of each tab says whether the chosen theme applies to it, so the
// tabs that cover every theme (Groupe, Assemblée, Style) are not mistaken
// for filtered ones.
const THEME_SCOPE_WHAT = {
  depute: "les interventions et les votes sur ce sujet",
  votes: "les scrutins sur ce sujet",
  textes: "les textes sur ce sujet",
  auditions: "les auditions sur ce sujet",
};

function renderThemeScope() {
  if (state.tab === "themes") {
    return "";
  }
  const label = state.themeId ? escapeHtml(themeLabel(state.themeId)) : "";
  const pick = `<button type="button" class="link-button" data-theme-pick="true">${state.themeId ? "Changer de thème" : "Choisir un thème"}</button>`;
  if (THEME_TABS.has(state.tab)) {
    if (!state.themeId) {
      return `<p class="theme-scope">Tous les thèmes. ${pick} pour ne garder que ${THEME_SCOPE_WHAT[state.tab]}.</p>`;
    }
    return `
      <div class="theme-scope is-filtered">
        <span>Filtré par le thème</span>
        <span class="theme-chip">${label}<button type="button" data-theme-id="" aria-label="Retirer le thème « ${label} »">×</button></span>
        ${pick}
      </div>`;
  }
  if (!state.themeId) {
    return "";
  }
  return `
    <p class="theme-scope is-unfiltered">
      Cet onglet couvre tous les thèmes : le thème « ${label} » ne s'y applique pas.
      Il filtre ${THEME_TAB_NAMES}.
      <button type="button" class="link-button" data-tab="themes">Voir le thème « ${label} »</button>
    </p>`;
}

// ---------------------------------------------------------------- committee hearings

const hearingLists = new Map();
const hearingStatus = new Map();
let hearingSearchTimer = null;
// Longer lists of people heard fold under « Voir les N personnes et organismes ».
const HEARING_LINES_SHOWN = 4;

function hearingListKey(offset = 0) {
  const params = new URLSearchParams();
  if (state.themeId) {
    params.set("theme", state.themeId);
  } else if (state.hearingNoTheme) {
    params.set("theme", "sans-theme");
  }
  if (state.hearingQuery.trim()) {
    params.set("q", state.hearingQuery.trim());
  }
  if (offset) {
    params.set("offset", String(offset));
  }
  return `/api/auditions?${params}`;
}

async function loadHearings() {
  if (state.tab !== "auditions") {
    return;
  }
  const key = hearingListKey();
  if (hearingLists.has(key) || hearingStatus.get(key) === "loading") {
    return;
  }
  hearingStatus.set(key, "loading");
  render();
  try {
    const page = await fetchVoteJson(key);
    hearingLists.set(key, { total: page.total, hearings: page.hearings });
    hearingStatus.delete(key);
  } catch (error) {
    hearingStatus.set(key, error.status === 503 ? "missing" : "error");
  }
  render();
}

async function loadMoreHearings() {
  const key = hearingListKey();
  const list = hearingLists.get(key);
  if (!list || hearingStatus.get(`${key}:more`) === "loading") {
    return;
  }
  hearingStatus.set(`${key}:more`, "loading");
  try {
    const page = await fetchVoteJson(hearingListKey(list.hearings.length));
    list.hearings.push(...page.hearings);
  } finally {
    hearingStatus.delete(`${key}:more`);
    render();
  }
}

function hearingTime(hearing) {
  const time = /T(\d{2}):(\d{2})/.exec(hearing.startsAt || "");
  return time ? ` à ${Number(time[1])} h${time[2] === "00" ? "" : ` ${time[2]}`}` : "";
}

function hearingCard(hearing) {
  const [first, ...rest] = hearing.lines;
  const shown = rest.slice(0, HEARING_LINES_SHOWN - 1);
  const folded = rest.slice(HEARING_LINES_SHOWN - 1);
  const lines = (items) => items.map((line) => `<li>${escapeHtml(line)}</li>`).join("");
  const themes = (hearing.themes || [])
    .map((theme) => `<button type="button" class="link-button" data-hearing-theme="${escapeHtml(theme.id)}">${escapeHtml(theme.label)}</button>`)
    .join(" · ");
  const themeOrigin = hearing.themeSource === "organe" ? "d'après le nom de la commission ou de la mission"
    : hearing.themeSource === "classifieur" ? "attribué par un classifieur automatique, voir la page Méthode"
    : "d'après l'objet de l'audition";
  const organ = hearing.organ || hearing.organKind;
  const report = hearing.reportUrl
    ? `<a href="${escapeHtml(hearing.reportUrl)}" target="_blank" rel="noopener">Compte rendu ↗</a>`
    : `<span>${hearing.upcoming ? "Compte rendu publié après la réunion" : "Compte rendu pas encore publié"}</span>`;
  return `
    <article class="vote-card hearing-card">
      <div class="vote-head">
        <span class="vote-date">${escapeHtml(fmtDate(hearing.date))}${escapeHtml(hearingTime(hearing))}</span>
        ${hearing.upcoming ? `<span class="vote-key hearing-upcoming">À venir${hearing.state === "eventuel" ? " (à confirmer)" : ""}</span>` : ""}
        ${hearing.openToPress ? `<span class="vote-key">Ouverte à la presse</span>` : ""}
        ${hearing.video ? `<span class="vote-key">Filmée</span>` : ""}
      </div>
      <p class="hearing-organ"><strong>${escapeHtml(organ)}</strong>${hearing.organ && hearing.organKind ? ` <span>· ${escapeHtml(hearing.organKind)}</span>` : ""}</p>
      <ul class="hearing-lines">
        <li class="hearing-first">${escapeHtml(first || "")}</li>
        ${lines(shown)}
      </ul>
      ${folded.length ? `<details class="hearing-more"><summary>Voir ${plural(folded.length, "ligne de plus", "lignes de plus")}</summary><ul class="hearing-lines">${lines(folded)}</ul></details>` : ""}
      ${themes ? `<p class="source-note">Thème, ${themeOrigin} : ${themes}</p>` : ""}
      <p class="vote-foot">
        ${report}
        <a href="${escapeHtml(hearing.sourceUrl)}" target="_blank" rel="noopener">Source : agenda de l'Assemblée ↗</a>
      </p>
    </article>`;
}

function renderHearingsPanel() {
  const header = `<h2>Qui les députés écoutent</h2>
    <p class="source-note">Avant d'examiner un texte, ou pour contrôler le Gouvernement, les commissions et missions de l'Assemblée entendent des ministres, des experts, des associations, des syndicats ou des entreprises. Ce sont les auditions et les tables rondes. Voici celles que l'Assemblée a annoncées dans son agenda, de la plus récente à la plus ancienne, telles qu'elle les a rédigées.</p>`;
  // The theme itself is shown by the scope line above the panel.
  const themeNote = state.themeId
    ? `<p class="source-note"><a href="${METHOD_URL}#auditions">Comment le thème est attribué</a></p>`
    : "";
  const noTheme = state.themeId
    ? ""
    : `<label class="toggle-field">
        <input type="checkbox" data-hearing-no-theme ${state.hearingNoTheme ? "checked" : ""} />
        <span>Seulement les auditions sans thème (leur intitulé n'en nomme aucun)</span>
      </label>`;
  const controls = `
    <div class="vote-controls">
      <label class="field">
        <span>Chercher une audition</span>
        <input type="search" data-hearing-search value="${escapeHtml(state.hearingQuery)}" autocomplete="off" placeholder="Ministre, TikTok, Cour des comptes…" maxlength="80" />
      </label>
      ${noTheme}
    </div>`;
  const key = hearingListKey();
  const list = hearingLists.get(key);
  const status = hearingStatus.get(key);
  let body = `<p class="source-note loading-note">Chargement des auditions…</p>`;
  if (list) {
    const more =
      list.hearings.length < list.total
        ? `<button type="button" class="gate-secondary" data-hearing-more="true">Afficher plus (${fmtInt(list.total - list.hearings.length)} restantes)</button>`
        : "";
    body = list.hearings.length
      ? `<p class="source-note">${plural(list.total, "réunion d'audition", "réunions d'audition")}.</p>
         <div class="vote-picks">${list.hearings.map(hearingCard).join("")}</div>${more}`
      : note("Aucune audition ne correspond.");
  } else if (status === "missing") {
    body = note("Les auditions seront disponibles à la prochaine mise à jour de l'agenda.");
  } else if (status === "error") {
    body = `${note("La liste des auditions n'a pas pu être chargée.")}<button class="gate-secondary" type="button" data-hearing-retry="true">Réessayer</button>`;
  }
  return `<div class="detail-body">${header}${themeNote}${controls}${body}</div>`;
}

function renderAnalysis() {
  const renderers = {
    themes: renderThemePanel,
    depute: () => renderPoliticianDetail(state.selectedId),
    groupe: renderPartyPanel,
    assemblee: renderAssemblyPanel,
    votes: renderVotesPanel,
    textes: renderTextsPanel,
    auditions: renderHearingsPanel,
    style: renderStylePanel,
  };
  // A re-render must not take the cursor out of a search box being typed in.
  const focusedSearch = ["[data-deputy-search]", "[data-vote-search]", "[data-text-search]", "[data-hearing-search]"].find(
    (selector) => document.activeElement?.matches(selector) && analysisContent.contains(document.activeElement),
  );
  analysisContent.innerHTML = renderThemeScope() + (renderers[state.tab] || renderThemePanel)() + reportLine();
  if (focusedSearch) {
    const input = analysisContent.querySelector(focusedSearch);
    input?.focus();
    input?.setSelectionRange(input.value.length, input.value.length);
  }
}

function renderDialog() {
  const person = politiciansById.get(state.selectedId);
  if (!person) {
    return;
  }
  dialogTitle.textContent = person.name;
  dialogContent.innerHTML = renderPoliticianDetail(person.id) + reportLine(true);
}

function render() {
  if (!data) {
    return;
  }
  syncControls();
  renderSummary();
  renderSearchResults();
  renderChamber();
  renderAnalysis();
  mountNewsletterSlots();
  if (dialog.open) {
    renderDialog();
  }
  if (shareAnchor && !shareAnchor.isConnected) {
    closeShareMenu();
  }
}

// ---------------------------------------------------------------- actions

function selectPolitician(personId, openDialog = true) {
  const person = politiciansById.get(personId);
  if (!person) {
    return;
  }
  if (hasDeputyFiche(person)) {
    window.location.href = deputyFichePath(person);
    return;
  }
  state.selectedId = person.id;
  state.tab = "depute";
  if (isOtherParty(person.party)) {
    state.showOthers = true;
  }
  if (openDialog && !dialog.open) {
    renderDialog();
    dialog.showModal();
  }
  commit();
}

function clearPolitician() {
  state.selectedId = null;
  state.deputyQuery = "";
  state.tab = "depute";
  if (dialog.open) {
    dialog.close();
  }
  commit();
}

function pickPolitician(personId) {
  selectPolitician(personId, false);
  // On desktop the tab panel scrolls on its own; on phones the page does.
  analysisContent.scrollTop = 0;
  if (analysisContent.getBoundingClientRect().top < 0) {
    analysisContent.scrollIntoView({ block: "start" });
  }
}

function selectParty(partyId) {
  if (!partyMap.has(partyId)) {
    return;
  }
  state.partyId = partyId;
  state.tab = "groupe";
  if (isOtherParty(partyId)) {
    state.showOthers = true;
  }
  if (dialog.open) {
    dialog.close();
  }
  commit();
}

function selectTheme(themeId) {
  state.themeId = themeMap.has(themeId) ? themeId : "";
  state.themeQuery = "";
  state.themeMenuOpen = false;
  // A filtered tab stays open with the new theme; another one opens the theme.
  if (state.themeId && !THEME_TABS.has(state.tab)) {
    state.tab = "themes";
  }
  state.textsShown = TEXTS_PAGE;
  if (dialog.open && state.tab !== "depute") {
    dialog.close();
  }
  themeSearch.blur();
  commit();
}

function setPeriodPreset(preset) {
  if (preset === "custom" && state.period.preset !== "custom") {
    const { from, to } = periodRange();
    state.period.from = from;
    state.period.to = to;
  }
  state.period.preset = preset;
  commit();
}

function setCustomPeriod() {
  let from = periodFrom.value;
  let to = periodTo.value;
  if (!/^\d{4}-\d{2}$/.test(from) || !/^\d{4}-\d{2}$/.test(to)) {
    return;
  }
  if (from > to) {
    [from, to] = [to, from];
  }
  state.period.from = clampMonth(from);
  state.period.to = clampMonth(to);
  commit();
}

document.body.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof Element)) {
    return;
  }
  const infoButton = target.closest(".info-tip");
  if (infoButton) {
    event.preventDefault();
    event.stopPropagation();
    infoButton.focus();
    return;
  }
  const modeButton = target.closest("[data-audience-mode]");
  if (modeButton) {
    state.mode = modeButton.dataset.audienceMode === "scientific" ? "scientific" : "citizen";
    if (state.tab === "style" && !isScientific()) {
      state.tab = "themes";
    }
    commit();
    return;
  }
  if (target.closest("[data-theme-pick]")) {
    filtersPanel.open = true;
    themeSearch.scrollIntoView({ block: "center", behavior: "smooth" });
    themeSearch.focus({ preventScroll: true });
    return;
  }
  const tab = target.closest("[data-tab]");
  if (tab) {
    state.tab = tab.dataset.tab;
    commit();
    return;
  }
  const votePick = target.closest("[data-select-vote]");
  if (votePick) {
    selectVote(Number(votePick.dataset.selectVote));
    return;
  }
  const textToggle = target.closest("[data-text-toggle]");
  if (textToggle) {
    const uid = textToggle.dataset.textToggle;
    if (openTexts.has(uid)) {
      openTexts.delete(uid);
    } else {
      openTexts.add(uid);
    }
    render();
    return;
  }
  if (target.closest("[data-text-more]")) {
    state.textsShown += TEXTS_PAGE;
    render();
    return;
  }
  if (target.closest("[data-text-retry]")) {
    textStatus.clear();
    loadTexts();
    return;
  }
  if (target.closest("[data-hearing-more]")) {
    loadMoreHearings();
    return;
  }
  if (target.closest("[data-hearing-retry]")) {
    hearingStatus.clear();
    loadHearings();
    return;
  }
  const hearingTheme = target.closest("[data-hearing-theme]");
  if (hearingTheme && themeMap.has(hearingTheme.dataset.hearingTheme)) {
    state.themeId = hearingTheme.dataset.hearingTheme;
    commit();
    return;
  }
  if (target.closest("[data-vote-back]")) {
    state.voteNumber = null;
    commit();
    return;
  }
  if (target.closest("[data-vote-more]")) {
    loadMoreVotes();
    return;
  }
  if (target.closest("[data-vote-retry]")) {
    for (const [key, value] of voteStatus) {
      if (value === "error") {
        voteStatus.delete(key);
      }
    }
    loadVotes();
    return;
  }
  const voteTheme = target.closest("[data-vote-theme]");
  if (voteTheme && themeMap.has(voteTheme.dataset.voteTheme)) {
    state.themeId = voteTheme.dataset.voteTheme;
    state.voteNumber = null;
    commit();
    return;
  }
  if (target.closest("[data-open-gate]")) {
    Gate.show();
    return;
  }
  const followToggle = target.closest("[data-follow]");
  if (followToggle) {
    toggleFollow(followToggle.dataset.follow);
    return;
  }
  const themeToggle = target.closest("[data-theme-follow]");
  if (themeToggle) {
    toggleThemeFollow(themeToggle.dataset.themeFollow);
    return;
  }
  const themeUnfollow = target.closest("[data-theme-unfollow]");
  if (themeUnfollow) {
    changeThemeFollow(themeUnfollow.dataset.themeUnfollow, false);
    return;
  }
  const unfollowButton = target.closest("[data-unfollow]");
  if (unfollowButton) {
    changeFollow(unfollowButton.dataset.unfollow, false);
    return;
  }
  const reportButton = target.closest("[data-report]");
  if (reportButton) {
    openReport(reportButton);
    return;
  }
  const shareToggle = target.closest("[data-share]");
  if (shareToggle) {
    openShareMenu(shareToggle);
    return;
  }
  const copyButton = target.closest("[data-share-copy]");
  if (copyButton) {
    copyShareLink(copyButton);
    return;
  }
  const nativeButton = target.closest("[data-share-native]");
  if (nativeButton) {
    nativeShare(nativeButton);
    return;
  }
  if (target.closest(".share-menu a")) {
    closeShareMenu();
    return;
  }
  if (target.closest("[data-retry]")) {
    [...viewStatus.entries()].forEach(([path, status]) => ["error", "throttled"].includes(status) && viewStatus.delete(path));
    load();
    return;
  }
  const markerButton = target.closest("[data-marker-category]");
  if (markerButton) {
    state.markerCategory = markerButton.dataset.markerCategory;
    render();
    return;
  }
  const personButton = target.closest("[data-select-politician]");
  if (personButton) {
    state.search = "";
    communeSearches.top.status = "idle";
    selectPolitician(personButton.dataset.selectPolitician);
    return;
  }
  const pickButton = target.closest("[data-pick-politician]");
  if (pickButton) {
    pickPolitician(pickButton.dataset.pickPolitician);
    return;
  }
  if (target.closest("[data-clear-politician]")) {
    clearPolitician();
    return;
  }
  const partyButton = target.closest("[data-select-party]");
  if (partyButton) {
    selectParty(partyButton.dataset.selectParty);
    return;
  }
  const palmaresButton = target.closest("[data-palmares-order]");
  if (palmaresButton) {
    state.palmaresOrder = palmaresButton.dataset.palmaresOrder === "total" ? "total" : "perSitting";
    render();
    return;
  }
  const seatButton = target.closest("[data-seat-metric]");
  if (seatButton) {
    state.seatMetric = seatButton.dataset.seatMetric;
    render();
    return;
  }
  const themeButton = target.closest("[data-theme-id]");
  if (themeButton) {
    selectTheme(themeButton.dataset.themeId);
  }
});

chamberSvg.addEventListener("click", (event) => {
  const dot = event.target.closest("[data-politician-id]");
  if (dot) {
    selectPolitician(dot.dataset.politicianId);
  }
});

chamberSvg.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") {
    return;
  }
  const dot = event.target.closest("[data-politician-id]");
  if (dot) {
    event.preventDefault();
    selectPolitician(dot.dataset.politicianId);
  }
});

// On a phone, seats are a few pixels wide: a tap that lands between seats
// picks the nearest one within a finger's reach.
const SEAT_TAP_REACH_PX = 14;

chamberSvg.addEventListener("click", (event) => {
  if (event.target.closest?.("[data-politician-id]")) {
    return;
  }
  const matrix = chamberSvg.getScreenCTM();
  if (!matrix) {
    return;
  }
  let nearest = null;
  let best = SEAT_TAP_REACH_PX;
  chamberSvg.querySelectorAll(".seat-dot:not(.is-filtered)").forEach((dot) => {
    const point = new DOMPoint(Number(dot.getAttribute("cx")), Number(dot.getAttribute("cy"))).matrixTransform(matrix);
    const distance = Math.hypot(point.x - event.clientX, point.y - event.clientY);
    if (distance < best) {
      best = distance;
      nearest = dot;
    }
  });
  if (nearest) {
    selectPolitician(nearest.dataset.politicianId);
  }
});

// The tabs follow the WAI-ARIA tabs pattern: arrows, Home and End move to a
// tab and open it.
const TAB_KEYS = { ArrowRight: 1, ArrowLeft: -1, Home: "first", End: "last" };

$("analysisTabs").addEventListener("keydown", (event) => {
  const move = TAB_KEYS[event.key];
  if (move === undefined || !event.target.closest("[role=tab]")) {
    return;
  }
  const tabs = [...document.querySelectorAll("#analysisTabs [role=tab]")].filter((tab) => tab.getClientRects().length);
  const index = tabs.indexOf(event.target.closest("[role=tab]"));
  const next =
    move === "first" ? 0 : move === "last" ? tabs.length - 1 : (index + move + tabs.length) % tabs.length;
  event.preventDefault();
  tabs[next].focus();
  state.tab = tabs[next].dataset.tab;
  commit();
});

// The filters panel is collapsed on phones and always open on wider screens.
const filtersPanel = $("filtersPanel");
const wideScreen = window.matchMedia("(min-width: 901px)");
function syncFiltersPanel() {
  if (wideScreen.matches) {
    filtersPanel.open = true;
  }
}
wideScreen.addEventListener("change", syncFiltersPanel);
syncFiltersPanel();

partyFilter.addEventListener("change", () => {
  state.partyFilter = partyFilter.value;
  if (state.partyFilter !== "ALL") {
    state.partyId = state.partyFilter;
    state.tab = "groupe";
  }
  commit();
});

searchInput.addEventListener("input", () => {
  state.search = searchInput.value;
  queueCommuneSearch("top", state.search, () => {
    renderSearchResults();
    renderChamber();
  });
  render();
});

themeSearch.addEventListener("focus", () => {
  state.themeMenuOpen = true;
  state.themeQuery = "";
  syncControls();
});

themeSearch.addEventListener("input", () => {
  state.themeQuery = themeSearch.value;
  state.themeMenuOpen = true;
  renderThemeMenu();
});

themeSearch.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    state.themeMenuOpen = false;
    themeSearch.blur();
    syncControls();
  }
});

document.addEventListener("click", (event) => {
  if (state.themeMenuOpen && !event.target.closest(".theme-field")) {
    state.themeMenuOpen = false;
    syncControls();
  }
  if (shareAnchor && !event.target.closest(".share-menu, [data-share]")) {
    closeShareMenu();
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && shareAnchor) {
    const anchor = shareAnchor;
    closeShareMenu();
    anchor.focus();
    // Keeps an open deputy dialog from closing too.
    event.preventDefault();
  }
});

window.addEventListener("resize", closeShareMenu);

showOthers.addEventListener("change", () => {
  state.showOthers = showOthers.checked;
  if (!state.showOthers && isOtherParty(state.partyFilter)) {
    state.partyFilter = "ALL";
  }
  render();
});

periodSelect.addEventListener("change", () => setPeriodPreset(periodSelect.value));
periodFrom.addEventListener("change", setCustomPeriod);
periodTo.addEventListener("change", setCustomPeriod);

// The deputy modal renders the same controls outside analysisContent.
function handlePanelChange(event) {
  const control = event.target.dataset?.control;
  if (control === "ngram") {
    state.ngram = event.target.value;
    render();
  } else if (control === "party") {
    selectParty(event.target.value);
  } else if (control === "language-metric") {
    state.languageMetric = event.target.value;
    render();
  }
}

analysisContent.addEventListener("change", handlePanelChange);
dialogContent.addEventListener("change", handlePanelChange);

analysisContent.addEventListener("change", (event) => {
  if (event.target.matches("[data-vote-key]")) {
    state.voteKeyOnly = event.target.checked;
    commit();
  }
  if (event.target.matches("[data-vote-sort]") && event.target.value in VOTE_SORT_LABELS) {
    state.voteSort = event.target.value;
    commit();
  }
  if (event.target.matches("[data-vote-all-voters]")) {
    state.voteAllVoters = event.target.checked;
    commit();
  }
  if (event.target.matches("[data-text-sort]") && event.target.value in TEXT_SORT_LABELS) {
    state.textSort = event.target.value;
    state.textsShown = TEXTS_PAGE;
    render();
  }
  if (event.target.matches("[data-text-no-budget]")) {
    state.textNoBudget = event.target.checked;
    state.textsShown = TEXTS_PAGE;
    render();
  }
  if (event.target.matches("[data-hearing-no-theme]")) {
    state.hearingNoTheme = event.target.checked;
    commit();
  }
});

analysisContent.addEventListener("input", (event) => {
  if (event.target.matches("[data-vote-search]")) {
    state.voteQuery = event.target.value.slice(0, 80);
    clearTimeout(voteSearchTimer);
    voteSearchTimer = setTimeout(commit, 300);
    return;
  }
  if (event.target.matches("[data-hearing-search]")) {
    state.hearingQuery = event.target.value.slice(0, 80);
    clearTimeout(hearingSearchTimer);
    hearingSearchTimer = setTimeout(commit, 300);
    return;
  }
  if (event.target.matches("[data-text-search]")) {
    state.textQuery = event.target.value.slice(0, 80);
    state.textsShown = TEXTS_PAGE;
    clearTimeout(textSearchTimer);
    textSearchTimer = setTimeout(render, 150);
    return;
  }
  if (event.target.matches("[data-commune-search]")) {
    queueCommuneSearch("panel", event.target.value, refreshCommuneFinder);
    refreshCommuneFinder();
    return;
  }
  if (!event.target.matches("[data-deputy-search]")) {
    return;
  }
  state.deputyQuery = event.target.value;
  const list = analysisContent.querySelector("[data-deputy-list]");
  if (list) {
    list.innerHTML = deputyPickerList();
  }
});

dialog.addEventListener("click", (event) => {
  if (event.target === dialog) {
    dialog.close();
  }
});
$("closeDialog").addEventListener("click", () => dialog.close());

window.addEventListener("hemiscope:unlocked", () => {
  [...viewStatus.entries()].forEach(([path, status]) => status === "locked" && viewStatus.delete(path));
  load();
  Promise.all([loadFollows(), loadThemeFollows()]).then(render);
  window.HemiscopeLettre?.refresh();
});

window.addEventListener("hemiscope:account", () => {
  renderAccountFollows();
  renderAccountThemes();
  window.HemiscopeLettre?.refresh();
});

// ---------------------------------------------------------------- boot

function hydrate(payload) {
  data = payload;
  partyMap = new Map(data.parties.map((party) => [party.id, party]));
  politiciansById = new Map(data.politicians.map((person) => [person.id, person]));
  seatIndex = new Map(
    data.politicians.filter((person) => person.seat?.current).map((person) => [`${person.seat.dept}-${person.seat.circo}`, person]),
  );
  const catalog = data.analytics?.themes || [];
  themeMap = new Map([...catalog.filter((theme) => theme.type === "domain"), ...catalog.filter((theme) => theme.type !== "domain")].map((theme) => [theme.id, theme]));
  languageMetricMap = new Map((data.languageMarkers?.metrics || []).map((metric) => [metric.key, metric]));
  Gate.updateFrom(payload);
}

async function boot() {
  Gate.bind();
  const response = await fetch("/api/bootstrap", { credentials: "include", headers: { Accept: "application/json" } });
  if (!response.ok) {
    analysisContent.innerHTML = `<div class="detail-body">${note("Les données n'ont pas pu être chargées. Réessayez dans un instant.")}</div>`;
    return;
  }
  hydrate(await response.json());
  if (!data.analytics) {
    analysisContent.innerHTML = `<div class="detail-body">${note("La base d'analyse est absente : lancez build_analytics_db.py puis redémarrez le serveur.")}</div>`;
    return;
  }
  const pendingFollow = new URLSearchParams(window.location.search).get("suivre");
  const signingIn = new URLSearchParams(window.location.search).has("connexion");
  const pendingTheme = new URLSearchParams(window.location.search).get("abonner");
  readUrl();
  commit();
  if (state.search) {
    queueCommuneSearch("top", state.search, () => {
      renderSearchResults();
      renderChamber();
    });
    searchInput.focus();
  }
  await Promise.all([loadFollows(), loadThemeFollows()]);
  // Back from the emailed link of « Suivre » (?suivre=ID): finish the follow.
  if (pendingFollow && Gate.state.session && politiciansById.has(pendingFollow) && !follows.ids.has(pendingFollow)) {
    await changeFollow(pendingFollow, true);
  } else {
    render();
  }
  // Sent here signed out by « Suivre » on a deputy page: ask for the address
  // now, the emailed link keeps ?suivre= (readUrl has already dropped it).
  if (pendingFollow && !Gate.state.session && politiciansById.has(pendingFollow)) {
    askToFollow(pendingFollow);
  } else if (!signingIn && hasDeputyFiche(politiciansById.get(state.selectedId))) {
    // Back signed in (or followed): the deputy's page is where the analyses are.
    window.location.replace(deputyFichePath(politiciansById.get(state.selectedId)));
    return;
  }
  // Same for « S'abonner » on a theme: the consent is asked here, once signed in.
  if (pendingTheme && canFollowTheme(pendingTheme) && !themeFollows.ids.has(pendingTheme)) {
    if (Gate.state.session) {
      openThemeConsent(pendingTheme);
    } else {
      askToFollowTheme(pendingTheme);
    }
  }
}

boot();
