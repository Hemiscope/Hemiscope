// The header and footer shared by every public page. The server writes them
// into the <!-- site-header --> and <!-- site-footer --> slots of each page,
// so no page carries its own copy. Static strings only: they must not depend
// on the visitor, since the edge caches the pages (sign-in state is resolved
// in the browser by quota-gate.js on the tool, site-menu.js elsewhere).

export type SitePage = "accueil" | "deputes" | "votes" | "agenda" | "budget" | "methode" | "a-propos" | "conditions" | "mentions-legales" | "none";

const HEADER_SLOT = "<!-- site-header -->";
const FOOTER_SLOT = "<!-- site-footer -->";

// Only features already live: no link to a page that does not exist yet. The
// Budget entry shows only when the data holds missions (the caller says so).
const NAV: Array<[SitePage, string, string]> = [
  ["deputes", "/hemicycle?onglet=depute", "Député·es"],
  ["votes", "/hemicycle?onglet=votes", "Votes"],
  ["agenda", "/agenda", "Agenda"],
  ["budget", "/budget", "Budget"],
  ["methode", "/methode", "Méthode"],
  ["a-propos", "/a-propos", "À propos"],
];

const MENU_ICON =
  '<svg class="site-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';

function current(page: SitePage, target: SitePage): string {
  return page === target ? ' aria-current="page"' : "";
}

// The dashboard drives sign-in from its own buttons (quota-gate.js finds them
// by id); every other page links to the dashboard's sign-in dialog. A fiche
// page marks a dashboard entry as current but has no quota-gate.js: it links.
function isTool(page: SitePage, signInLink: boolean): boolean {
  return !signInLink && (page === "deputes" || page === "votes");
}

function tools(page: SitePage, signInLink: boolean): string {
  if (isTool(page, signInLink)) {
    return (
      '<button class="site-signin" id="signInButton" type="button">Se connecter</button>' +
      '<button class="site-account" id="accountButton" type="button" hidden></button>'
    );
  }
  // site-menu.js turns it into the account of a signed-in reader (HEM-144).
  return '<a class="site-signin" href="/hemicycle?connexion=1" data-site-account>Se connecter</a>';
}

// The tool fills the screen, so its header and footer do too (logo at the left edge,
// menu and account at the right, on the tool's own margins); editorial pages
// keep the centred column.
export function siteHeader(page: SitePage, signInLink = false, budget = false): string {
  const links = NAV.filter(([id]) => id !== "budget" || budget).map(([id, href, label]) => `<a href="${href}"${current(page, id)} data-nav="${id}">${label}</a>`).join("");
  return `<a class="skip-link" href="#contenu">Aller au contenu</a>
    <header class="${isTool(page, signInLink) ? "site-top site-top--app" : "site-top"}" data-theme="nuit">
      <div class="site-top-in">
        <a class="site-logo" href="/"${current(page, "accueil")}><img src="/assets/hemiscope-logo-glace.svg" alt="Hemiscope, accueil" width="477" height="52" /></a>
        <nav class="site-nav" id="siteNav" aria-label="Navigation principale">${links}</nav>
        <div class="site-tools">${tools(page, signInLink)}</div>
        <button class="site-menu-button" type="button" aria-controls="siteNav" aria-expanded="false">${MENU_ICON}<span>Menu</span></button>
      </div>
    </header>`;
}

// Credits go with the photos: only the home page shows them.
const PHOTO_CREDITS = `<p class="site-foot-credits">
          Photos via Wikimedia Commons, détourées et mises en couleur : Palais Bourbon, ZeusUpsistos
          (<a href="https://commons.wikimedia.org/wiki/Special:Redirect/page/141130271" target="_blank" rel="noopener">source</a>,
          <a href="https://creativecommons.org/licenses/by-sa/4.0/deed.fr" target="_blank" rel="noopener">CC BY-SA 4.0</a>) ;
          hémicycle, Ministère de l’Enseignement supérieur et de la Recherche
          (<a href="https://www.flickr.com/photos/ministere-enseignementsup-recherche/" target="_blank" rel="noopener">source</a>,
          <a href="https://creativecommons.org/licenses/by-sa/2.0/deed.fr" target="_blank" rel="noopener">CC BY-SA 2.0</a>).
        </p>`;

export function siteFooter(page: SitePage, signInLink = false): string {
  return `<footer class="${isTool(page, signInLink) ? "site-foot site-foot--app" : "site-foot"}" data-theme="nuit">
      <div class="site-foot-in">
        <div class="site-foot-grid">
          <div class="site-foot-about">
            <img src="/assets/hemiscope-logo-glace.svg" alt="Hemiscope" width="477" height="52" loading="lazy" />
            <p>Hemiscope rend lisible l’activité de l’Assemblée nationale à partir de ses données officielles. Gratuit, sans publicité, indépendant de tout parti.</p>
          </div>
          <div>
            <h2>Comprendre</h2>
            <ul>
              <li><a href="/methode">Méthode et limites</a></li>
              <li><a href="/glossaire">Glossaire</a></li>
              <li><a href="/agenda">Agenda</a></li>
            </ul>
          </div>
          <div>
            <h2>Hemiscope</h2>
            <ul>
              <li><a href="/a-propos">Qui sommes-nous</a></li>
              <li><a href="/conditions"${current(page, "conditions")}>Conditions et données personnelles</a></li>
              <li><a href="/mentions-legales"${current(page, "mentions-legales")}>Mentions légales</a></li>
              <li><a href="https://github.com/Hemiscope/Hemiscope" target="_blank" rel="noopener">Code source (AGPL)</a></li>
            </ul>
          </div>
        </div>
        <p class="site-foot-source">
          Source des données : comptes rendus, scrutins et agenda publiés par l’Assemblée nationale en open data
          (<a href="https://data.assemblee-nationale.fr" target="_blank" rel="noopener">data.assemblee-nationale.fr</a>). Le compte rendu officiel fait foi.
        </p>
        ${page === "accueil" ? PHOTO_CREDITS : ""}
      </div>
    </footer>`;
}

// Script loaded in <head> by every page that has the header: it collapses the
// links into a menu on small screens (without it, they simply wrap).
export const SITE_MENU_SCRIPT = '<script src="/site-menu.js?v=entete-2"></script>';

export function withSiteChrome(html: string, page: SitePage, signInLink = false, budget = false): string {
  return html.replace(HEADER_SLOT, siteHeader(page, signInLink, budget)).replace(FOOTER_SLOT, siteFooter(page, signInLink));
}

// Which link a served page marks as current. The dashboard opens on the
// deputies; its votes tab has its own entry (app.js keeps it in sync). Each
// fiche marks the entry of the tool it details.
export function sitePageOf(relative: string, query: URLSearchParams): SitePage {
  switch (relative) {
    case "accueil.html":
      return "accueil";
    case "index.html":
      return query.get("onglet") === "votes" || query.has("scrutin") ? "votes" : "deputes";
    case "agenda.html":
      return "agenda";
    case "scrutin.html":
      return "votes";
    case "depute.html":
      return "deputes";
    // No « Textes » entry in the menu yet.
    case "texte.html":
      return "none";
    case "budget.html":
      return "budget";
    case "methode.html":
    case "glossaire.html":
      return "methode";
    case "a-propos.html":
      return "a-propos";
    case "conditions.html":
      return "conditions";
    case "mentions-legales.html":
      return "mentions-legales";
    default:
      return "none";
  }
}
