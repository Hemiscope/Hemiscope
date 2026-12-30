import { timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import path from "node:path";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import type { AppConfig } from "./config.ts";
import { DEVICE_COOKIE_NAME, EMAIL_MAX_PER_DAY, EMAIL_RESEND_COOLDOWN_SECONDS } from "./config.ts";
import { Analytics, openAnalytics, PeriodError, VOTE_SORTS, type Period, type VoteSort } from "./analytics.ts";
import { isCountedList } from "./palmares.ts";
import { createAuthInstance, type AuthInstance, type PendingMagicLink } from "./auth.ts";
import { loadCommunes, searchCommunes } from "./communes.ts";
import { bootstrapPayload, loadDashboardData, politicianMarkers, type DashboardBundle } from "./data.ts";
import { isDisposableEmail, isValidEmail, normalizeEmail } from "./emails.ts";
import {
  accountRateLimited,
  clientIp,
  consumeInteraction,
  createDeviceId,
  describeClientIp,
  deviceCookieHeader,
  emailCooldownSeconds,
  emailDailyLimitSeconds,
  emailServiceLimitSeconds,
  ipHourlyLimited,
  ipRateLimited,
  parseDeviceCookie,
  readQuota,
  recordEmailSend,
  registerRateLimited,
  unlimitedQuota,
} from "./quota.ts";
import { openStore, purgeStale, type Store } from "./store.ts";
import { requestContext, withClientIp } from "./request-context.ts";
import {
  adminOverview,
  blockUser,
  findUser,
  isBlocked,
  isBlockedEmail,
  recordActivity,
  unblockUser,
} from "./admin.ts";
import { createGeoLocator } from "./geo.ts";
import { buildCard, ficheCanonical, headTags, isCachedCard, renderCard, shareTarget, withHeadTags, type ShareKind } from "./share.ts";
import { addFollow, listFollows, MAX_FOLLOWS, removeAllFollows, removeFollow, verifyUnsubscribe } from "./follows.ts";
import { addThemeFollow, isFollowableTheme, listThemeFollows, removeAllThemeFollows, removeThemeFollow, THEME_PREFIX } from "./theme-alerts.ts";
import { sendFollowAlerts, type AlertRun } from "./alerts.ts";
import { escapeHtml, sendEmail } from "./mailer.ts";
import {
  confirmEmail,
  confirmUrl,
  isNewsletterSource,
  isSubscribed,
  NEWSLETTER_CONSENT_TEXT,
  NEWSLETTER_CONSENT_VERSION,
  readConfirmToken,
  subscribe,
  unsubscribe,
  verifyUnsubscribeToken,
} from "./newsletter.ts";
import { campaignOf, campaignReport, isCrawler, isPublicPage, recordCampaignVisit } from "./campaigns.ts";
import { closeReport, createReport, listReports, notifyReport, parseReport, REPORTS_PER_HOUR, type Report } from "./reports.ts";
import { LANDING_PAGE, opensDashboard, withLandingFigures } from "./landing.ts";
import { hearingList, openAgenda, parisToday } from "./agenda.ts";
import { AGENDA_PAGE, withAgenda, withAgendaTeaser } from "./agenda-page.ts";
import { withLatestVote } from "./home.ts";
import { finalVoteNumber, isFinanceBill, TEXT_PAGE, withTextPage, type TextExtras } from "./text-page.ts";
import { DEPUTY_THEME_MIN } from "./deputy-analysis.ts";
import { deputyThemePath, DEPUTY_PAGE, withDeputyPage } from "./deputy-page.ts";
import { BUDGET_PAGE, missionShare, withMissionPage, withMissionsIndex } from "./budget-page.ts";
import { VOTE_PAGE, withVotePage } from "./vote-page.ts";
import { votePath } from "./fiche-parts.ts";
import { deputyMarkdown, textMarkdown, voteMarkdown } from "./fiche-markdown.ts";
import { EDGE_CACHE_HEADER, edgeCacheValue } from "./edge-cache.ts";
import { budgetSitemapPaths, llmsTxt, MISSION_SLUG, robotsTxt, SITEMAP_KINDS, sitemapIndex, sitemapPart, sitemapPaths } from "./crawl.ts";
import { GLOSSARY_PAGE, withGlossary } from "./glossary.ts";
import { petitionsPublished } from "./petitions.ts";
import { SITE_MENU_SCRIPT, sitePageOf, siteFooter, siteHeader, withSiteChrome } from "./site-chrome.ts";
import { withNewsletter } from "./newsletter-block.ts";

type SessionUser = { id?: string; email?: string | null } | null;
type NodeBindings = { incoming?: IncomingMessage };

const STATIC_FILES: Record<string, string> = {
  "/": LANDING_PAGE,
  "/hemicycle": "index.html",
  "/index.html": "index.html",
  "/conditions": "conditions.html",
  "/methode": "methode.html",
  "/a-propos": "a-propos.html",
  "/mentions-legales": "mentions-legales.html",
  "/agenda": AGENDA_PAGE,
  "/app.js": "app.js",
  "/pages.js": "pages.js",
  "/site-menu.js": "site-menu.js",
  "/styles.css": "styles.css",
  "/tokens.css": "tokens.css",
  "/fiches.css": "fiches.css",
  "/budget.css": "budget.css",
  "/fiches.js": "fiches.js",
  "/counted.js": "counted.js",
  "/quota-gate.js": "quota-gate.js",
  "/newsletter.js": "newsletter.js",
  "/admin":"admin.html",
  "/admin.js": "admin.js",
  "/assets/manrope.woff2": "assets/manrope.woff2",
  "/assets/bitcount-single.woff2": "assets/bitcount-single.woff2",
  "/assets/hemiscope-logo-nuit.svg": "assets/hemiscope-logo-nuit.svg",
  "/assets/hemiscope-logo-glace.svg": "assets/hemiscope-logo-glace.svg",
  "/assets/hemiscope-symbole-nuit.svg": "assets/hemiscope-symbole-nuit.svg",
  "/assets/hemiscope-symbole-surligneur.svg": "assets/hemiscope-symbole-surligneur.svg",
  "/assets/palais-bourbon-face.webp": "assets/palais-bourbon-face.webp",
  "/assets/lune.webp": "assets/lune.webp",
  "/assets/vague.webp": "assets/vague.webp",
  "/assets/bulle.webp": "assets/bulle.webp",
  "/assets/hemicycle-deputes.webp": "assets/hemicycle-deputes.webp",
  "/assets/exclamation.svg": "assets/exclamation.svg",
  "/assets/exclamation-nuit.svg": "assets/exclamation-nuit.svg",
  "/assets/grain.svg": "assets/grain.svg",
  // E-mail signatures already sent load these from this exact path: never move them.
  "/signature/img/symbole-72.png": "signature/img/symbole-72.png",
  "/signature/img/symbole-40.png": "signature/img/symbole-40.png",
  "/signature/img/instagram-24.png": "signature/img/instagram-24.png",
  "/signature/img/x-24.png": "signature/img/x-24.png",
  "/signature/img/facebook-24.png": "signature/img/facebook-24.png",
};

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

// The only Better Auth endpoints the dashboard needs. Everything else (the
// magic-link sender above all) would skip the checks of /api/register.
const AUTH_ROUTES = new Set(["GET /api/auth/magic-link/verify", "POST /api/auth/sign-out"]);

const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";
const RETURN_TO_PATTERN = /^\?[A-Za-z0-9=&_.%-]{1,400}$/;
const PURGE_INTERVAL_MS = 60 * 60 * 1000;
const COMMUNE_SEARCHES_PER_MINUTE = 120;
const VOTE_LOOKUPS_PER_MINUTE = 120;
const CARD_RENDERS_PER_MINUTE = 30;
const CARD_MAX_AGE_SECONDS = 24 * 60 * 60;
// Beyond this, one address is replaying links, not following them.
const CAMPAIGN_VISITS_PER_MINUTE = 10;
// Quotes naming the Cour des comptes shown on a text or deputy page, newest first.
const COURT_QUOTES_SHOWN = 5;
// Petitions listed on a text page or a domain page, newest first (petitions.ts).
const PETITIONS_SHOWN = 10;

function simplePage(title: string, body: string, status = 200): Response {
  const html = `<!doctype html>
<html lang="fr">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <title>${escapeHtml(title)} · Hemiscope</title>
    <link rel="icon" href="/assets/hemiscope-symbole-nuit.svg" type="image/svg+xml" />
    <link rel="stylesheet" href="/tokens.css?v=hemiscope-1" />
    <link rel="stylesheet" href="/styles.css?v=pages-7" />
    ${SITE_MENU_SCRIPT}
  </head>
  <body class="page-body">
    ${siteHeader("none")}
    <main id="contenu" tabindex="-1" class="page">
      <header class="page-hero"><div class="page-wrap"><h1 class="page-title">${escapeHtml(title)}</h1></div></header>
      <div class="page-wrap page-layout"><div class="page-main"><section class="page-card">${body}</section></div></div>
    </main>
    ${siteFooter("none")}
  </body>
</html>`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

export function unfilledPages(dashboardDir: string): string[] {
  return [...new Set(Object.values(STATIC_FILES))]
    .filter((relative) => relative.endsWith(".html"))
    .filter((relative) => {
      const absolute = path.join(dashboardDir, relative);
      return existsSync(absolute) && readFileSync(absolute, "utf8").includes("[À compléter");
    });
}

function bundleOrNull(config: AppConfig): DashboardBundle | null {
  try {
    return existsSync(config.dashboardDataPath) ? loadDashboardData(config.dashboardDataPath) : null;
  } catch {
    return null;
  }
}

function originAllowed(config: AppConfig, origin: string | undefined): boolean {
  return Boolean(origin && config.trustedOrigins.includes(origin));
}

function sameOriginOrSafeGet(config: AppConfig, request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin) {
    return originAllowed(config, origin);
  }
  return request.method === "GET" || request.method === "HEAD";
}

function requestIp(): string {
  return requestContext.getStore()?.ip || "inconnue";
}

function deviceFromRequest(config: AppConfig, request: Request): { deviceId: string; isNew: boolean } {
  const raw = request.headers
    .get("cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${DEVICE_COOKIE_NAME}=`))
    ?.slice(DEVICE_COOKIE_NAME.length + 1);
  const parsed = parseDeviceCookie(config.secret, raw);
  if (parsed) {
    return { deviceId: parsed, isNew: false };
  }
  return { deviceId: createDeviceId(), isNew: true };
}

function applyDeviceCookie(config: AppConfig, response: Response, deviceId: string): Response {
  const secure = config.baseURL.startsWith("https://");
  response.headers.append("Set-Cookie", deviceCookieHeader(config.secret, deviceId, secure));
  return response;
}

function setCookiesOf(response: Response): string[] {
  if (typeof response.headers.getSetCookie === "function") {
    return response.headers.getSetCookie();
  }
  const single = response.headers.get("set-cookie");
  return single ? [single] : [];
}

// A blocked account is treated as signed out, even while its session cookie
// cache is still valid.
async function currentSession(
  auth: AuthInstance,
  db: Store,
  request: Request,
): Promise<{ user: SessionUser } | null> {
  try {
    const session = await auth.api.getSession({ headers: withClientIp(request.headers, requestIp()) });
    if (!session || isBlocked(db, session.user?.id)) {
      return null;
    }
    return { user: session.user };
  } catch {
    return null;
  }
}

async function verifyTurnstile(config: AppConfig, token: string, ip: string): Promise<boolean> {
  if (!config.turnstileSecretKey) {
    return true;
  }
  if (!token) {
    return false;
  }
  try {
    const response = await fetch(`${TURNSTILE_ORIGIN}/turnstile/v0/siteverify`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret: config.turnstileSecretKey, response: token, remoteip: ip }),
    });
    const payload = (await response.json()) as { success?: boolean };
    return Boolean(payload.success);
  } catch {
    return false;
  }
}

// A theme of the lexicon (a domain or a theme), as the deputy's theme page names it.
function themeInfo(analytics: Analytics, id: string): { id: string; label: string } | null {
  const theme = analytics.meta.themes.find((item) => item.id === id);
  return theme ? { id: theme.id, label: theme.label } : null;
}

// Query parameters of a sign-in or follow journey: the tool must handle them itself.
const TOOL_JOURNEY = ["suivre", "verifie", "error", "connexion", "abonner"];

type MeteredView = (analytics: Analytics, period: Period, c: Context) => Record<string, unknown> | null;

export async function createApp(config: AppConfig) {
  const db = openStore(config.sqlitePath);
  const pending = new Map<string, PendingMagicLink>();
  const geo = createGeoLocator(config);
  const auth = await createAuthInstance(config, db, pending, geo);
  purgeStale(db);
  if (!config.isTest) {
    setInterval(() => purgeStale(db), PURGE_INTERVAL_MS).unref();
  }

  const adminEmails = new Set(config.adminEmails);
  const accountLimits = { perMinute: config.accountRequestsPerMinute, perDay: config.accountRequestsPerDay };
  const app = new Hono<{ Bindings: NodeBindings }>();
  // The menu links to /budget only when /budget has something to show: the shares of the general
  // budget, which need a credits file (same answer for every visitor; budgetShares() is cached).
  const hasBudget = () => {
    const analytics = openAnalytics(config.analyticsPath);
    return Boolean(analytics?.budgetShares() || analytics?.publicMoney());
  };
  const turnstile = config.turnstileSiteKey ? [TURNSTILE_ORIGIN] : [];

  let warnedUntrustedProxy = false;
  app.use("*", (c, next) => {
    const socketIp = c.env?.incoming?.socket?.remoteAddress || "inconnue";
    const ip = clientIp(c.req.raw.headers, config, socketIp);
    if (config.isProduction && !config.trustProxy && !warnedUntrustedProxy && c.req.header("x-forwarded-for")) {
      warnedUntrustedProxy = true;
      console.warn(
        "TRUST_PROXY is probably wrong: a request carries X-Forwarded-For while TRUST_PROXY=0." +
          " Every visitor may share the proxy's address, hence one quota. See /admin, « Adresse IP vue par le serveur ».",
      );
    }
    return requestContext.run({ ip, socketIp, headers: c.req.raw.headers }, next);
  });

  // Share cards are fetched by other sites' crawlers and may be cached. This
  // runs last on the way out, after secureHeaders and the no-store default.
  // Signature images are loaded by webmail pages on other origins.
  app.use("/signature/img/*", async (c, next) => {
    await next();
    if (c.res.status === 200) {
      c.res.headers.set("Cache-Control", `public, max-age=${CARD_MAX_AGE_SECONDS}`);
      c.res.headers.set("Cross-Origin-Resource-Policy", "cross-origin");
    }
  });

  app.use("/og/*", async (c, next) => {
    await next();
    if (c.res.status === 200) {
      c.res.headers.set("Cache-Control", `public, max-age=${CARD_MAX_AGE_SECONDS}`);
      c.res.headers.set("Cross-Origin-Resource-Policy", "cross-origin");
    }
  });

  // Counts a visit brought by a tagged link (utm_*) on any public page. Tagged
  // answers are never kept at the edge, so every such visit reaches here.
  app.use("*", async (c, next) => {
    await next();
    const url = new URL(c.req.url);
    const campaign = campaignOf(url.searchParams);
    if (
      campaign &&
      isPublicPage(url.pathname, c.res) &&
      !isCrawler(c.req.raw) &&
      !ipRateLimited(db, config.secret, "campaign", requestIp(), CAMPAIGN_VISITS_PER_MINUTE)
    ) {
      recordCampaignVisit(db, campaign, url.pathname);
    }
  });

  // Marks answers the Cloudflare edge may keep; see edge-cache.ts.
  app.use("*", async (c, next) => {
    await next();
    const url = new URL(c.req.url);
    const value = edgeCacheValue(c.req.method, url.pathname, url.searchParams, c.res);
    if (value) {
      c.res.headers.set(EDGE_CACHE_HEADER, value);
    }
  });

  app.use(
    "*",
    secureHeaders({
      xFrameOptions: "DENY",
      xContentTypeOptions: "nosniff",
      referrerPolicy: "strict-origin-when-cross-origin",
      strictTransportSecurity: config.baseURL.startsWith("https://")
        ? "max-age=15552000; includeSubDomains"
        : false,
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", ...turnstile],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", "data:"],
        connectSrc: ["'self'", ...turnstile],
        frameSrc: turnstile.length ? turnstile : ["'none'"],
        fontSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    }),
  );

  app.use(
    "/api/*",
    bodyLimit({
      maxSize: 16 * 1024,
      onError: (c) => c.json({ error: "payload_too_large" }, 413),
    }),
  );

  app.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (config.baseURL.startsWith("https://")) {
      c.header("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
    }
    await next();
    c.res.headers.delete("x-powered-by");
  });

  app.onError((error, c) => {
    console.error(error);
    return c.json({ error: "internal" }, 500);
  });

  app.all("/api/auth/*", (c) => {
    if (!AUTH_ROUTES.has(`${c.req.method} ${c.req.path}`)) {
      return c.json({ error: "not_found" }, 404);
    }
    if (!sameOriginOrSafeGet(config, c.req.raw)) {
      return c.json({ error: "forbidden" }, 403);
    }
    return auth.handler(new Request(c.req.raw, { headers: withClientIp(c.req.raw.headers, requestIp()) }));
  });

  app.get("/api/health", (c) => c.json({ ok: true }));

  // Public and free: the Méthode page publishes how well each join resolved.
  app.get("/api/method", (c) => {
    const analytics = openAnalytics(config.analyticsPath);
    if (!analytics) {
      return c.json({ error: "analytics_missing" }, 503);
    }
    c.header("Cache-Control", "public, max-age=3600");
    return c.json({ joinCoverage: analytics.meta.joinCoverage, dataDate: analytics.meta.lastDate });
  });

  function authInfo() {
    return {
      verification: true,
      exposeMagicLink: config.exposeMagicLink,
      turnstileSiteKey: config.turnstileSiteKey || null,
      resendCooldown: EMAIL_RESEND_COOLDOWN_SECONDS,
    };
  }

  // The first screen never consumes an analysis.
  app.get("/api/bootstrap", async (c) => {
    if (!existsSync(config.dashboardDataPath)) {
      return c.json({ error: "dashboard_data_missing" }, 503);
    }
    const { deviceId } = deviceFromRequest(config, c.req.raw);
    const ip = requestIp();
    const session = await currentSession(auth, db, c.req.raw);
    const data = loadDashboardData(config.dashboardDataPath);
    const analytics = openAnalytics(config.analyticsPath);
    const quota = session?.user
      ? unlimitedQuota
      : readQuota(db, config.secret, ip, deviceId, config.freeRequestLimit);
    const body = {
      ...bootstrapPayload(data),
      analytics: analytics
        ? {
            firstDate: analytics.meta.firstDate,
            lastDate: analytics.meta.lastDate,
            months: analytics.meta.months,
            sessions: analytics.meta.sessions,
            themes: analytics.meta.themes,
          }
        : null,
      quota,
      session: session?.user?.email ? { email: session.user.email } : null,
      auth: authInfo(),
    };
    return applyDeviceCookie(config, c.json(body), deviceId);
  });

  app.get("/api/quota", async (c) => {
    const { deviceId } = deviceFromRequest(config, c.req.raw);
    const ip = requestIp();
    const session = await currentSession(auth, db, c.req.raw);
    const quota = session?.user
      ? unlimitedQuota
      : readQuota(db, config.secret, ip, deviceId, config.freeRequestLimit);
    return applyDeviceCookie(
      config,
      c.json({
        quota,
        session: session?.user?.email ? { email: session.user.email } : null,
      }),
      deviceId,
    );
  });

  // Every analysis (a person, a group, a theme or the Assembly, for a period)
  // goes through here and is counted for anonymous visitors.
  async function metered(c: Context, kind: string, id: string, view: MeteredView) {
    if (!sameOriginOrSafeGet(config, c.req.raw)) {
      return c.json({ error: "forbidden" }, 403);
    }
    const { deviceId } = deviceFromRequest(config, c.req.raw);
    const analytics = openAnalytics(config.analyticsPath);
    if (!analytics) {
      return applyDeviceCookie(config, c.json({ error: "analytics_missing" }, 503), deviceId);
    }
    if (id && !analytics.isValidId(id)) {
      return applyDeviceCookie(config, c.json({ error: "not_found" }, 404), deviceId);
    }
    let period: Period;
    try {
      period = analytics.period(c.req.query("from"), c.req.query("to"));
    } catch (error) {
      if (error instanceof PeriodError) {
        return applyDeviceCookie(config, c.json({ error: error.message }, 400), deviceId);
      }
      throw error;
    }
    const session = await currentSession(auth, db, c.req.raw);
    let quota: unknown = unlimitedQuota;
    const ip = requestIp();
    if (session?.user?.id) {
      const isAdmin = adminEmails.has(normalizeEmail(session.user.email || ""));
      if (!isAdmin && accountRateLimited(db, config.secret, session.user.id, accountLimits)) {
        return applyDeviceCookie(config, c.json({ error: "account_rate_limited" }, 429), deviceId);
      }
      recordActivity(db, session.user.id, geo.locate(ip, c.req.raw.headers), "request");
    } else {
      const theme = c.req.query("theme") || "";
      const result = consumeInteraction(db, config.secret, ip, deviceId, config.freeRequestLimit, {
        interactionId: c.req.header("x-interaction-id"),
        view: [kind, id, theme, period.from, period.to].join(":"),
      });
      const { allowed: _allowed, counted: _counted, ...view } = result;
      if (!result.allowed) {
        return applyDeviceCookie(config, c.json({ error: "quota_exceeded", quota: view }, 429), deviceId);
      }
      quota = view;
    }
    const payload = view(analytics, period, c);
    if (!payload) {
      return applyDeviceCookie(config, c.json({ error: "not_found" }, 404), deviceId);
    }
    return applyDeviceCookie(config, c.json({ ...payload, quota }), deviceId);
  }

  app.get("/api/politician/:id", (c) =>
    metered(c, "politician", c.req.param("id"), (analytics, period) => {
      const payload = analytics.politician(c.req.param("id"), period, c.req.query("theme") || "");
      if (!payload) {
        return null;
      }
      const markers = existsSync(config.dashboardDataPath)
        ? politicianMarkers(loadDashboardData(config.dashboardDataPath), payload.id)
        : null;
      return { ...payload, markers };
    }),
  );

  // A deputy page (or its theme page) opened in a browser: the same analysis as
  // the tool's deputy view over the legislature, counted under the same key, so
  // opening one after the other costs one analysis. fiches.js folds the page's
  // analyses when this answers 429. Unknown deputies and themes cost nothing.
  app.post("/api/meter", (c) => {
    if (!sameOriginOrSafeGet(config, c.req.raw)) {
      return c.json({ error: "forbidden" }, 403);
    }
    const id = c.req.query("depute") || "";
    const theme = c.req.query("theme") || "";
    const analytics = openAnalytics(config.analyticsPath);
    if (c.req.query("from") || c.req.query("to")) {
      return c.json({ error: "bad_request" }, 400);
    }
    if (analytics && (!analytics.isValidId(id) || !analytics.hasDeputyPage(id) || (theme && !themeInfo(analytics, theme)))) {
      return c.json({ error: "not_found" }, 404);
    }
    return metered(c, "politician", id, () => ({}));
  });

  app.get("/api/party/:id", (c) =>
    metered(c, "party", c.req.param("id"), (analytics, period) => analytics.party(c.req.param("id"), period)),
  );

  app.get("/api/theme/:id", (c) =>
    metered(c, "theme", c.req.param("id"), (analytics, period) => {
      const view = analytics.theme(c.req.param("id"), period);
      const petitions = view && petitionsPublished() ? analytics.petitionsOfDomain(c.req.param("id"), PETITIONS_SHOWN) : null;
      return petitions ? { ...view, petitions } : view;
    }),
  );

  app.get("/api/assembly", (c) => metered(c, "assembly", "", (analytics, period) => analytics.assembly(period)));

  // « Qui vote quoi » reads public records (who voted what in a public vote):
  // not an analysis, so not metered, but rate limited against scraping.
  function voteLookup(c: Context, view: (analytics: Analytics) => Response) {
    if (!sameOriginOrSafeGet(config, c.req.raw)) {
      return c.json({ error: "forbidden" }, 403);
    }
    if (ipRateLimited(db, config.secret, "votes", requestIp(), VOTE_LOOKUPS_PER_MINUTE)) {
      return c.json({ error: "rate_limited" }, 429);
    }
    const analytics = openAnalytics(config.analyticsPath);
    if (!analytics) {
      return c.json({ error: "analytics_missing" }, 503);
    }
    return view(analytics);
  }

  app.get("/api/votes", (c) =>
    voteLookup(c, (analytics) => {
      const theme = c.req.query("theme") || "";
      if (theme && !analytics.themeIds.has(theme)) {
        return c.json({ error: "unknown_theme" }, 400);
      }
      const sort = c.req.query("tri") || "recents";
      if (!(VOTE_SORTS as readonly string[]).includes(sort)) {
        return c.json({ error: "unknown_sort" }, 400);
      }
      return c.json(
        analytics.voteList({
          theme,
          sort: sort as VoteSort,
          allVoters: c.req.query("tous") === "1",
          keyOnly: c.req.query("cles") === "1",
          query: (c.req.query("q") || "").slice(0, 80),
          offset: Number(c.req.query("offset")) || 0,
        }),
      );
    }),
  );

  // « Textes » lists what the chamber debated (public records) and the
  // descriptions written from those debates: not metered, rate limited.
  app.get("/api/texts", (c) =>
    voteLookup(c, (analytics) => {
      const theme = c.req.query("theme") || "";
      if (theme && !analytics.themeIds.has(theme)) {
        return c.json({ error: "unknown_theme" }, 400);
      }
      try {
        const period = analytics.period(c.req.query("from"), c.req.query("to"));
        return c.json(analytics.texts(period, { showUnreviewed: config.showUnreviewedTexts, theme }));
      } catch (error) {
        if (error instanceof PeriodError) {
          return c.json({ error: error.message }, 400);
        }
        throw error;
      }
    }),
  );

  const NO_THEME = "sans-theme";
  // « Auditions » lists the committees' hearings from the agenda (public
  // records): not metered, rate limited like the votes.
  app.get("/api/auditions", (c) => {
    if (!sameOriginOrSafeGet(config, c.req.raw)) {
      return c.json({ error: "forbidden" }, 403);
    }
    if (ipRateLimited(db, config.secret, "votes", requestIp(), VOTE_LOOKUPS_PER_MINUTE)) {
      return c.json({ error: "rate_limited" }, 429);
    }
    const theme = c.req.query("theme") || "";
    if (theme && !/^[a-z-]{1,40}$/.test(theme)) {
      return c.json({ error: "unknown_theme" }, 400);
    }
    const agenda = openAgenda(config.agendaPath);
    const list = agenda
      ? hearingList(agenda, parisToday(), {
          // « sans-theme »: the hearings that name no theme.
          theme: theme === NO_THEME ? "" : theme,
          noTheme: theme === NO_THEME,
          query: (c.req.query("q") || "").slice(0, 80),
          offset: Number(c.req.query("offset")) || 0,
        })
      : null;
    return list ? c.json(list) : c.json({ error: "agenda_missing" }, 503);
  });

  // What a figure of the palmarès or of a deputy page counts (M-10 of the
  // impact assessment): extracts of the public reports, to check a figure or
  // dispute it, so not metered, rate limited like the votes, and cached at the
  // edge. Anything outside the expected shape is refused, never answered 200,
  // so that made-up queries cannot fill the cache.
  app.get("/api/palmares/:list/:id", (c) =>
    voteLookup(c, (analytics) => {
      const list = c.req.param("list");
      if (!isCountedList(list)) {
        return c.json({ error: "not_found" }, 404);
      }
      const url = new URL(c.req.url);
      const keys = [...url.searchParams.keys()];
      const values = [...url.searchParams.values()];
      if (keys.some((key) => !["from", "to", "page"].includes(key)) || new Set(keys).size !== keys.length || values.some((value) => !value)) {
        return c.json({ error: "bad_request" }, 400);
      }
      const pageText = url.searchParams.get("page") ?? "1";
      if (!/^[1-9][0-9]{0,4}$/.test(pageText)) {
        return c.json({ error: "bad_page" }, 400);
      }
      let period: Period;
      try {
        period = analytics.period(url.searchParams.get("from"), url.searchParams.get("to"));
      } catch (error) {
        if (error instanceof PeriodError) {
          return c.json({ error: error.message }, 400);
        }
        throw error;
      }
      const counted = analytics.countedOccurrences(list, c.req.param("id"), period, Number(pageText));
      if (!counted) {
        return c.json({ error: "not_found" }, 404);
      }
      if ("outOfRange" in counted) {
        return c.json({ error: "bad_page" }, 400);
      }
      return c.json(counted);
    }),
  );

  app.get("/api/vote/:number{[0-9]{1,6}}", (c) =>
    voteLookup(c, (analytics) => {
      const vote = analytics.vote(Number(c.req.param("number")));
      return vote ? c.json(vote) : c.json({ error: "not_found" }, 404);
    }),
  );

  // « Trouver mon député » only maps a place to constituencies, so it is not metered.
  app.get("/api/communes", (c) => {
    if (!sameOriginOrSafeGet(config, c.req.raw)) {
      return c.json({ error: "forbidden" }, 403);
    }
    if (ipRateLimited(db, config.secret, "communes", requestIp(), COMMUNE_SEARCHES_PER_MINUTE)) {
      return c.json({ error: "rate_limited" }, 429);
    }
    const index = loadCommunes(config.communesPath);
    if (!index) {
      return c.json({ error: "communes_missing" }, 503);
    }
    const query = (c.req.query("q") || "").slice(0, 80);
    return c.json({ results: searchCommunes(index, query) });
  });

  const cardHost = new URL(config.baseURL).host;

  async function cardResponse(c: Context, kind: ShareKind, id: string) {
    const analytics = openAnalytics(config.analyticsPath);
    const bundle = bundleOrNull(config);
    const version = `${analytics?.meta.builtOn || ""}:${String(bundle?.meta.builtOn || "")}`;
    const cacheKey = `${kind}:${id}:${version}`;
    if (!isCachedCard(cacheKey)) {
      if (ipRateLimited(db, config.secret, "card", requestIp(), CARD_RENDERS_PER_MINUTE)) {
        return c.json({ error: "rate_limited" }, 429);
      }
    }
    const card = buildCard(kind, id, analytics, bundle);
    if (!card) {
      return c.json({ error: "not_found" }, 404);
    }
    const png = await renderCard(card, cardHost, cacheKey);
    return c.body(new Uint8Array(png), 200, { "Content-Type": "image/png" });
  }

  app.get("/og/accueil.png", (c) => cardResponse(c, "accueil", ""));
  app.get("/og/budget.png", (c) => cardResponse(c, "budget", ""));

  app.get("/og/:kind{depute|groupe|theme|texte|scrutin}/:file{[^/]+\\.png}", (c) =>
    cardResponse(c, c.req.param("kind") as ShareKind, decodeURIComponent(c.req.param("file").slice(0, -4))),
  );

  // The shared header and footer, and the newsletter blocks of the page.
  function pageChrome(...args: Parameters<typeof withSiteChrome>): string {
    return withNewsletter(withSiteChrome(...args), config.turnstileSiteKey);
  }

  let budgetWarnedAt = 0;
  // Checks shared by every email a visitor asks for (the sign-in link, the
  // newsletter confirmation): the answer to send back, or null when it may go.
  async function emailRequestRefused(c: Context, email: string, ip: string, deviceId: string, turnstileToken: string): Promise<Response | null> {
    if (!isValidEmail(email)) {
      return c.json({ error: "invalid_email" }, 400);
    }
    if (isDisposableEmail(email)) {
      return c.json({ error: "disposable_email" }, 400);
    }
    if (isBlockedEmail(db, email)) {
      return applyDeviceCookie(config, c.json({ error: "account_blocked" }, 403), deviceId);
    }
    if (!(await verifyTurnstile(config, turnstileToken, ip))) {
      return c.json({ error: "captcha_failed" }, 400);
    }
    const wait = emailCooldownSeconds(db, config.secret, email, EMAIL_RESEND_COOLDOWN_SECONDS);
    if (wait > 0) {
      return applyDeviceCookie(config, c.json({ error: "resend_cooldown", retryAfter: wait }, 429), deviceId);
    }
    const dailyWait = emailDailyLimitSeconds(db, config.secret, email, EMAIL_MAX_PER_DAY);
    if (dailyWait > 0) {
      return applyDeviceCookie(config, c.json({ error: "email_daily_limit", retryAfter: dailyWait }, 429), deviceId);
    }

    const serviceWait = emailServiceLimitSeconds(db, config.secret, config.emailDailyLimit);
    if (serviceWait > 0) {
      if (Date.now() - budgetWarnedAt > PURGE_INTERVAL_MS) {
        budgetWarnedAt = Date.now();
        console.warn(`[register] EMAIL_DAILY_LIMIT (${config.emailDailyLimit}) reached: no link is sent until it frees up.`);
      }
      return applyDeviceCookie(config, c.json({ error: "daily_limit", retryAfter: serviceWait }, 503), deviceId);
    }
    return null;
  }

  app.post("/api/register", async (c) => {
    if (!originAllowed(config, c.req.header("origin"))) {
      return c.json({ error: "forbidden" }, 403);
    }
    const { deviceId } = deviceFromRequest(config, c.req.raw);
    const ip = requestIp();
    if (registerRateLimited(db, config.secret, ip)) {
      return applyDeviceCookie(config, c.json({ error: "rate_limited" }, 429), deviceId);
    }

    let body: { email?: string; website?: string; turnstileToken?: string; returnTo?: string };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "invalid_json" }, 400);
    }
    const checkEmail = { ok: true, checkEmail: true, resendIn: EMAIL_RESEND_COOLDOWN_SECONDS };
    // Honeypot: people never see this field, form-filling robots do.
    if (String(body.website || "").trim()) {
      return applyDeviceCookie(config, c.json(checkEmail), deviceId);
    }
    const email = normalizeEmail(String(body.email || ""));
    const refused = await emailRequestRefused(c, email, ip, deviceId, String(body.turnstileToken || ""));
    if (refused) {
      return refused;
    }

    // Only a query string of the dashboard is accepted, so the link can never
    // send the visitor to another path or origin.
    const returnTo = String(body.returnTo || "");
    const query = RETURN_TO_PATTERN.test(returnTo) ? returnTo.slice(1) : "";
    const callbackURL = `/?${query ? `${query}&` : ""}verifie=1`;
    await auth.api.signInMagicLink({
      body: { email, name: email.split("@")[0], callbackURL },
      headers: withClientIp(c.req.raw.headers, ip),
    });
    recordEmailSend(db, config.secret, email);
    const magic = pending.get(email);
    pending.delete(email);
    return applyDeviceCookie(
      config,
      c.json({ ...checkEmail, ...(config.exposeMagicLink && magic ? { devLink: magic.url } : {}) }),
      deviceId,
    );
  });

  app.post("/api/account/delete", async (c) => {
    if (!originAllowed(config, c.req.header("origin"))) {
      return c.json({ error: "forbidden" }, 403);
    }
    const session = await currentSession(auth, db, c.req.raw);
    const user = session?.user;
    if (!user?.id) {
      return c.json({ error: "not_signed_in" }, 401);
    }
    const signedOut = await auth.api.signOut({ headers: withClientIp(c.req.raw.headers, requestIp()), asResponse: true });
    db.prepare(`DELETE FROM "user" WHERE id = ?`).run(user.id);
    if (user.email) {
      // The newsletter goes with the account (the address joins the opt-outs).
      unsubscribe(db, config.secret, user.email);
      // Magic-link rows hold {"email","name"} as JSON; other verification rows may not be JSON.
      db.prepare(
        `DELETE FROM verification
         WHERE CASE WHEN json_valid(value) THEN lower(json_extract(value, '$.email')) END = ?`,
      ).run(normalizeEmail(user.email));
    }
    const response = c.json({ ok: true, deleted: true });
    for (const cookie of setCookiesOf(signedOut)) {
      response.headers.append("Set-Cookie", cookie);
    }
    return response;
  });

  function personName(bundle: DashboardBundle | null, id: string): { name: string; party: string } {
    const person = bundle?.politicians.find((item) => item.id === id);
    return { name: String(person?.name || id), party: String(person?.party || "") };
  }

  function followPayload(userId: string) {
    const bundle = bundleOrNull(config);
    return {
      limit: MAX_FOLLOWS,
      follows: listFollows(db, userId).map((follow) => ({ id: follow.politicianId, ...personName(bundle, follow.politicianId), since: follow.createdAt })),
    };
  }

  async function followUser(c: Context, write: boolean): Promise<{ id: string } | Response> {
    const sameOrigin = write ? originAllowed(config, c.req.header("origin")) : sameOriginOrSafeGet(config, c.req.raw);
    if (!sameOrigin) {
      return c.json({ error: "forbidden" }, 403);
    }
    const user = (await currentSession(auth, db, c.req.raw))?.user;
    if (!user?.id) {
      return c.json({ error: "not_signed_in" }, 401);
    }
    return { id: user.id };
  }

  app.get("/api/follows", async (c) => {
    const user = await followUser(c, false);
    return user instanceof Response ? user : c.json(followPayload(user.id));
  });

  app.post("/api/follows", async (c) => {
    const user = await followUser(c, true);
    if (user instanceof Response) {
      return user;
    }
    let body: { politicianId?: string };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "invalid_json" }, 400);
    }
    const politicianId = String(body.politicianId || "");
    if (!bundleOrNull(config)?.politicians.some((person) => person.id === politicianId)) {
      return c.json({ error: "not_found" }, 404);
    }
    const since = openAnalytics(config.analyticsPath)?.meta.lastDate || new Date().toISOString().slice(0, 10);
    const result = addFollow(db, user.id, politicianId, since);
    if (result === "limit") {
      return c.json({ error: "follow_limit", limit: MAX_FOLLOWS }, 400);
    }
    return c.json({ ok: true, added: result === "added", ...followPayload(user.id) });
  });

  app.delete("/api/follows/:id", async (c) => {
    const user = await followUser(c, true);
    if (user instanceof Response) {
      return user;
    }
    removeFollow(db, user.id, c.req.param("id"));
    return c.json({ ok: true, ...followPayload(user.id) });
  });

  // « S'abonner à un thème ». Only the 31 themes, never a domain. A followed
  // theme can reveal an opinion (GDPR article 9): the request must carry the
  // visitor's explicit consent, given in the dialog that explains it.
  function themeFollowPayload(userId: string) {
    const labels = new Map((openAnalytics(config.analyticsPath)?.meta.themes || []).map((theme) => [theme.id, theme.label]));
    return { themes: listThemeFollows(db, userId).map((follow) => ({ id: follow.theme, label: labels.get(follow.theme) || follow.theme, since: follow.createdAt })) };
  }

  app.get("/api/theme-follows", async (c) => {
    const user = await followUser(c, false);
    return user instanceof Response ? user : c.json(themeFollowPayload(user.id));
  });

  app.post("/api/theme-follows", async (c) => {
    const user = await followUser(c, true);
    if (user instanceof Response) {
      return user;
    }
    let body: { theme?: string; consent?: boolean };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "invalid_json" }, 400);
    }
    const theme = String(body.theme || "");
    if (!isFollowableTheme(openAnalytics(config.analyticsPath), theme)) {
      return c.json({ error: "not_found" }, 404);
    }
    if (body.consent !== true) {
      return c.json({ error: "consent_required" }, 400);
    }
    const added = addThemeFollow(db, user.id, theme);
    return c.json({ ok: true, added, ...themeFollowPayload(user.id) });
  });

  app.delete("/api/theme-follows/:id", async (c) => {
    const user = await followUser(c, true);
    if (user instanceof Response) {
      return user;
    }
    removeThemeFollow(db, user.id, c.req.param("id"));
    return c.json({ ok: true, ...themeFollowPayload(user.id) });
  });

  // « La lettre d'Hemiscope » (newsletter.ts). A signed-in reader has already
  // proven the address: one click. A visitor without an account gets a signed
  // link by email, and nothing is stored before it is opened.
  async function newsletterReader(c: Context, write: boolean): Promise<{ email: string } | Response> {
    const sameOrigin = write ? originAllowed(config, c.req.header("origin")) : sameOriginOrSafeGet(config, c.req.raw);
    if (!sameOrigin) {
      return c.json({ error: "forbidden" }, 403);
    }
    const user = (await currentSession(auth, db, c.req.raw))?.user;
    if (!user?.id || !user.email) {
      return c.json({ error: "not_signed_in" }, 401);
    }
    return { email: user.email };
  }

  app.get("/api/newsletter", async (c) => {
    const reader = await newsletterReader(c, false);
    // The account's address, so the block can say where the newsletter goes
    // (HEM-141): same origin, never cached, never written into a page.
    return reader instanceof Response ? reader : c.json({ subscribed: isSubscribed(db, reader.email), email: reader.email });
  });

  app.post("/api/newsletter", async (c) => {
    const reader = await newsletterReader(c, true);
    if (reader instanceof Response) {
      return reader;
    }
    let body: { source?: string };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "invalid_json" }, 400);
    }
    if (!isNewsletterSource(body.source)) {
      return c.json({ error: "invalid_source" }, 400);
    }
    subscribe(db, config.secret, reader.email, body.source, NEWSLETTER_CONSENT_VERSION);
    return c.json({ ok: true, subscribed: true });
  });

  app.delete("/api/newsletter", async (c) => {
    const reader = await newsletterReader(c, true);
    if (reader instanceof Response) {
      return reader;
    }
    unsubscribe(db, config.secret, reader.email);
    return c.json({ ok: true, subscribed: false });
  });

  app.post("/api/newsletter/request", async (c) => {
    if (!originAllowed(config, c.req.header("origin"))) {
      return c.json({ error: "forbidden" }, 403);
    }
    const { deviceId } = deviceFromRequest(config, c.req.raw);
    const ip = requestIp();
    if (registerRateLimited(db, config.secret, ip)) {
      return applyDeviceCookie(config, c.json({ error: "rate_limited" }, 429), deviceId);
    }
    let body: { email?: string; source?: string; website?: string; turnstileToken?: string };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "invalid_json" }, 400);
    }
    const checkEmail = { ok: true, checkEmail: true, resendIn: EMAIL_RESEND_COOLDOWN_SECONDS };
    if (String(body.website || "").trim()) {
      return applyDeviceCookie(config, c.json(checkEmail), deviceId);
    }
    if (!isNewsletterSource(body.source)) {
      return c.json({ error: "invalid_source" }, 400);
    }
    const email = normalizeEmail(String(body.email || ""));
    const refused = await emailRequestRefused(c, email, ip, deviceId, String(body.turnstileToken || ""));
    if (refused) {
      return refused;
    }
    // Already on the list: no new email, and the same answer, so the form
    // tells nobody who is subscribed.
    if (isSubscribed(db, email)) {
      return applyDeviceCookie(config, c.json(checkEmail), deviceId);
    }
    const link = confirmUrl(config.baseURL, config.secret, email, body.source);
    if (config.hasMailer) {
      await sendEmail(config, { to: email, subject: "Confirmez votre abonnement à la lettre d’Hemiscope", html: confirmEmail(link) });
    } else if (!config.isProduction) {
      console.info(`[newsletter] confirmation link for ${email}: ${link}`);
    }
    recordEmailSend(db, config.secret, email);
    return applyDeviceCookie(config, c.json({ ...checkEmail, ...(config.exposeMagicLink ? { devLink: link } : {}) }), deviceId);
  });

  const invalidLetterLink = () =>
    simplePage(
      "Lien invalide ou expiré",
      "<p>Ce lien est incomplet, a été modifié ou a expiré (il est valable 48 heures). Demandez-en un nouveau depuis le site, ou gérez votre abonnement depuis « Votre compte ».</p>",
      400,
    );

  // Mail scanners open links, so GET only asks for confirmation; the POST acts.
  app.get("/lettre/confirmer", (c) => {
    if (!readConfirmToken(config.secret, c.req.query("t") || "")) {
      return invalidLetterLink();
    }
    const query = new URLSearchParams({ t: c.req.query("t") || "" });
    return simplePage(
      "Confirmer votre abonnement",
      `<p>${escapeHtml(NEWSLETTER_CONSENT_TEXT)}</p>
       <form method="post" action="/lettre/confirmer?${escapeHtml(query.toString())}">
         <button class="page-button" type="submit">Je confirme mon abonnement</button>
       </form>`,
    );
  });

  app.post("/lettre/confirmer", (c) => {
    const request = readConfirmToken(config.secret, c.req.query("t") || "");
    if (!request) {
      return invalidLetterLink();
    }
    subscribe(db, config.secret, request.email, request.source, request.version);
    return simplePage(
      "C’est noté",
      "<p>Vous êtes abonné·e à la lettre d’Hemiscope. Chaque lettre contient un lien pour vous désabonner en un clic.</p>",
    );
  });

  function letterUnsubscribeTarget(c: Context): string | null {
    const email = normalizeEmail(c.req.query("e") || "");
    return email && verifyUnsubscribeToken(config.secret, email, c.req.query("t") || "") ? email : null;
  }

  app.get("/lettre/desabonnement", (c) => {
    const email = letterUnsubscribeTarget(c);
    if (!email) {
      return invalidLetterLink();
    }
    const query = new URLSearchParams({ e: email, t: c.req.query("t") || "" });
    return simplePage(
      "Se désabonner de la lettre",
      `<p>Vous allez arrêter la lettre d’Hemiscope pour ${escapeHtml(email)}. Vos alertes et votre compte, si vous en avez un, ne changent pas.</p>
       <form method="post" action="/lettre/desabonnement?${escapeHtml(query.toString())}">
         <button class="page-button" type="submit">Confirmer</button>
       </form>`,
    );
  });

  // Also the target of one-click List-Unsubscribe (RFC 8058).
  app.post("/lettre/desabonnement", (c) => {
    const email = letterUnsubscribeTarget(c);
    if (!email) {
      return invalidLetterLink();
    }
    unsubscribe(db, config.secret, email);
    return simplePage("C’est noté", "<p>Vous ne recevrez plus la lettre d’Hemiscope. Vous pouvez vous réabonner à tout moment depuis le site.</p>");
  });

  // Linked from every alert. Mail scanners open links, so GET only asks for
  // confirmation; the POST (also used by one-click List-Unsubscribe) acts.
  function unsubscribeTarget(c: Context) {
    const userId = c.req.query("u") || "";
    const politicianId = c.req.query("p") || "";
    if (!userId || !verifyUnsubscribe(config.secret, userId, politicianId, c.req.query("t") || "")) {
      return null;
    }
    return { userId, politicianId };
  }

  // "theme:sante" names a theme, anything else a deputy.
  function targetLabel(id: string): string {
    if (id.startsWith(THEME_PREFIX)) {
      const themeId = id.slice(THEME_PREFIX.length);
      const label = openAnalytics(config.analyticsPath)?.meta.themes.find((theme) => theme.id === themeId)?.label || themeId;
      return `le thème « ${label} »`;
    }
    return personName(bundleOrNull(config), id).name;
  }

  const invalidUnsubscribe = () =>
    simplePage(
      "Lien de désabonnement invalide",
      "<p>Ce lien est incomplet ou a été modifié. Utilisez celui de votre dernier email, ou gérez vos alertes depuis « Mon compte » sur le site.</p>",
      400,
    );

  app.get("/desabonnement", (c) => {
    const target = unsubscribeTarget(c);
    if (!target) {
      return invalidUnsubscribe();
    }
    const what = target.politicianId
      ? `les alertes sur ${targetLabel(target.politicianId)}`
      : "toutes vos alertes (députés et thèmes suivis)";
    const query = new URLSearchParams({ u: target.userId, ...(target.politicianId ? { p: target.politicianId } : {}), t: c.req.query("t") || "" });
    return simplePage(
      "Arrêter les alertes",
      `<p>Vous allez arrêter ${escapeHtml(what)}. Votre compte reste actif.</p>
       <form method="post" action="/desabonnement?${escapeHtml(query.toString())}">
         <button class="page-button" type="submit">Confirmer</button>
       </form>`,
    );
  });

  app.post("/desabonnement", (c) => {
    const target = unsubscribeTarget(c);
    if (!target) {
      return invalidUnsubscribe();
    }
    if (target.politicianId.startsWith(THEME_PREFIX)) {
      removeThemeFollow(db, target.userId, target.politicianId.slice(THEME_PREFIX.length));
    } else if (target.politicianId) {
      removeFollow(db, target.userId, target.politicianId);
    } else {
      removeAllFollows(db, target.userId);
      removeAllThemeFollows(db, target.userId);
    }
    return simplePage(
      "C’est noté",
      `<p>Vous ne recevrez plus ${target.politicianId ? `d’alerte sur ${escapeHtml(targetLabel(target.politicianId))}` : "aucune alerte"}. Vous pouvez suivre à nouveau un député depuis sa fiche, ou un thème depuis sa page.</p>`,
    );
  });

  function subjectLabel(subject: string): string {
    const [kind, id = ""] = subject.split(":");
    const bundle = bundleOrNull(config);
    if (kind === "depute" && id) {
      return personName(bundle, id).name;
    }
    if (kind === "groupe" && id) {
      const parties = (bundle?.parties || []) as Array<{ id: string; label?: string }>;
      return `groupe ${parties.find((item) => item.id === id)?.label || id}`;
    }
    if (kind === "theme" && id) {
      return `thème « ${openAnalytics(config.analyticsPath)?.themeIds.get(id)?.label || id} »`;
    }
    if (kind === "scrutin" && id) {
      return `scrutin n° ${id}`;
    }
    if (kind === "petition" && id) {
      return `pétition i-${id} (https://petitions.assemblee-nationale.fr/initiatives/i-${id})`;
    }
    if (kind === "texte" && id) {
      return `texte « ${openAnalytics(config.analyticsPath)?.dossierTitle(id) || id} »`;
    }
    if (kind === "budget") {
      const mission = id ? openAnalytics(config.analyticsPath)?.missionPage(id) : null;
      return mission ? `mission « ${mission.label} »` : "la page Budget de l'État";
    }
    return { assemblee: "l'Assemblée (vue d'ensemble)", palmares: "le palmarès de l'hémicycle", style: "les styles de parole" }[kind] || "la page d'accueil";
  }

  app.post("/api/reports", async (c) => {
    if (!originAllowed(config, c.req.header("origin"))) {
      return c.json({ error: "forbidden" }, 403);
    }
    let body: Record<string, unknown>;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "invalid_json" }, 400);
    }
    // Honeypot: a robot filled the hidden field; pretend all went well.
    if (String(body.website || "")) {
      return c.json({ ok: true });
    }
    const report = parseReport(body);
    if ("error" in report) {
      return c.json(report, 400);
    }
    if (ipHourlyLimited(db, config.secret, "report", requestIp(), REPORTS_PER_HOUR)) {
      return c.json({ error: "rate_limited" }, 429);
    }
    const id = createReport(db, report);
    notifyReport(config, { ...report, id }, subjectLabel(report.subject)).catch((error: Error) =>
      console.error("Report notification failed:", error.message),
    );
    return c.json({ ok: true, id });
  });

  type AdminCheck = { admin: { id: string; email: string } } | { response: Response };

  async function signedInAdmin(request: Request): Promise<{ id: string; email: string } | null> {
    if (!adminEmails.size) {
      return null;
    }
    const user = (await currentSession(auth, db, request))?.user;
    const email = normalizeEmail(user?.email || "");
    return user?.id && adminEmails.has(email) ? { id: user.id, email } : null;
  }

  // The admin pages only exist for a signed-in administrator: anyone else,
  // signed in or not, gets the same 404 as an unknown path.
  async function requireAdmin(c: Context, write: boolean): Promise<AdminCheck> {
    const admin = await signedInAdmin(c.req.raw);
    if (!admin) {
      return { response: c.json({ error: "not_found" }, 404) };
    }
    const sameOrigin = write ? originAllowed(config, c.req.header("origin")) : sameOriginOrSafeGet(config, c.req.raw);
    if (!sameOrigin) {
      return { response: c.json({ error: "forbidden" }, 403) };
    }
    return { admin };
  }

  for (const adminPath of ["/admin", "/admin.js"]) {
    app.use(adminPath, async (c, next) => {
      if (!(await signedInAdmin(c.req.raw))) {
        return c.json({ error: "not_found" }, 404);
      }
      await next();
      c.res.headers.set("X-Robots-Tag", "noindex, nofollow");
    });
  }

  app.get("/api/admin/overview", async (c) => {
    const check = await requireAdmin(c, false);
    if ("response" in check) {
      return check.response;
    }
    return c.json({
      ...adminOverview(db, config.adminEmails),
      me: { email: check.admin.email },
      geoSource: geo.source(),
    });
  });

  app.get("/api/admin/ip-check", async (c) => {
    const check = await requireAdmin(c, false);
    if ("response" in check) {
      return check.response;
    }
    const socketIp = requestContext.getStore()?.socketIp || "inconnue";
    return c.json(describeClientIp(c.req.raw.headers, config, socketIp));
  });

  type AlertJob = { startedAt: string; startedBy: string; finishedAt: string | null; run: AlertRun | null; error: string | null };
  let alertJob: AlertJob | null = null;

  app.get("/api/admin/campaigns", async (c) => {
    const check = await requireAdmin(c, false);
    if ("response" in check) {
      return check.response;
    }
    return c.json(campaignReport(db));
  });

  app.get("/api/admin/alerts", async (c) => {
    const check = await requireAdmin(c, false);
    if ("response" in check) {
      return check.response;
    }
    const analytics = openAnalytics(config.analyticsPath);
    if (!analytics) {
      return c.json({ error: "analytics_missing" }, 503);
    }
    const bundle = bundleOrNull(config);
    const preview = await sendFollowAlerts(config, db, analytics, bundle, { dryRun: true });
    const totals = db.prepare("SELECT COUNT(*) AS follows, COUNT(DISTINCT user_id) AS followers FROM follows").get() as {
      follows: number;
      followers: number;
    };
    const top = (
      db
        .prepare("SELECT politician_id AS id, COUNT(*) AS followers FROM follows GROUP BY politician_id ORDER BY followers DESC, id LIMIT 10")
        .all() as Array<{ id: string; followers: number }>
    ).map((row) => {
      const person = personName(bundle, row.id);
      const party = ((bundle?.parties || []) as Array<{ id?: string; label?: string }>).find((item) => item.id === person.party);
      return { ...person, party: String(party?.label || person.party), id: row.id, followers: Number(row.followers) };
    });
    return c.json({
      preview,
      follows: Number(totals.follows),
      followers: Number(totals.followers),
      top,
      job: alertJob,
      hasMailer: config.hasMailer,
    });
  });

  // Sending takes a while (the mail API is rate limited): the job runs in the
  // background and GET /api/admin/alerts reports it.
  function startAlertJob(startedBy: string): { job: AlertJob } | { error: string; status: 400 | 409 | 503 } {
    if (!config.hasMailer) {
      return { error: "mailer_missing", status: 400 };
    }
    if (alertJob && !alertJob.finishedAt) {
      return { error: "already_running", status: 409 };
    }
    const analytics = openAnalytics(config.analyticsPath);
    if (!analytics) {
      return { error: "analytics_missing", status: 503 };
    }
    const job: AlertJob = { startedAt: new Date().toISOString(), startedBy, finishedAt: null, run: null, error: null };
    alertJob = job;
    sendFollowAlerts(config, db, analytics, bundleOrNull(config))
      .then((run) => {
        job.run = run;
      })
      .catch((error: Error) => {
        job.error = error.message;
      })
      .finally(() => {
        job.finishedAt = new Date().toISOString();
      });
    return { job };
  }

  app.post("/api/admin/alerts/send", async (c) => {
    const check = await requireAdmin(c, true);
    if ("response" in check) {
      return check.response;
    }
    const started = startAlertJob(check.admin.email);
    if ("error" in started) {
      return c.json({ error: started.error, ...(started.status === 409 ? { job: alertJob } : {}) }, started.status);
    }
    return c.json({ ok: true, job: started.job });
  });

  // The data refresh workflow sends the alerts once the server runs the corpus
  // it just built. It holds a bearer token instead of an admin session; without
  // ALERTS_CRON_TOKEN, or with another token, the route is an unknown path.
  function cronAllowed(c: Context): boolean {
    const expected = Buffer.from(config.alertsCronToken);
    const given = Buffer.from((c.req.header("authorization") || "").replace(/^Bearer\s+/i, ""));
    return expected.length > 0 && expected.length === given.length && timingSafeEqual(expected, given);
  }

  // What the public Actions log shows: counts only, never an address.
  function cronJob(job: AlertJob | null) {
    if (!job) {
      return null;
    }
    const run = job.run && { through: job.run.through, recipients: job.run.recipients, sent: job.run.sent, failed: job.run.failed, upToDate: job.run.upToDate };
    return { startedAt: job.startedAt, startedBy: job.startedBy === "cron" ? "cron" : "admin", finishedAt: job.finishedAt, run, error: job.error };
  }

  app.get("/api/cron/alerts", (c) => {
    if (!cronAllowed(c)) {
      return c.json({ error: "not_found" }, 404);
    }
    return c.json({ job: cronJob(alertJob) });
  });

  // `through` is the last corpus day of the database the workflow published:
  // until the server runs it (or a newer one), nothing is sent.
  app.post("/api/cron/alerts", async (c) => {
    if (!cronAllowed(c)) {
      return c.json({ error: "not_found" }, 404);
    }
    const body = (await c.req.json().catch(() => ({}))) as { through?: unknown };
    const expected = typeof body?.through === "string" ? body.through : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expected)) {
      return c.json({ error: "through_required" }, 400);
    }
    if (!config.hasMailer) {
      return c.json({ error: "mailer_missing" }, 400);
    }
    const through = openAnalytics(config.analyticsPath)?.meta.lastDate || "";
    if (through < expected) {
      return c.json({ error: "stale", through }, 409);
    }
    const started = startAlertJob("cron");
    if ("error" in started) {
      return c.json({ error: started.error, job: cronJob(alertJob) }, started.status);
    }
    return c.json({ ok: true, job: cronJob(started.job) });
  });

  app.get("/api/admin/reports", async (c) => {
    const check = await requireAdmin(c, false);
    if ("response" in check) {
      return check.response;
    }
    const { open, done } = listReports(db);
    const withLabel = (report: Report) => ({ ...report, label: subjectLabel(report.subject) });
    return c.json({ open: open.map(withLabel), done: done.map(withLabel) });
  });

  app.post("/api/admin/reports/:id{[0-9]+}/close", async (c) => {
    const check = await requireAdmin(c, true);
    if ("response" in check) {
      return check.response;
    }
    if (!closeReport(db, Number(c.req.param("id")), check.admin.email)) {
      return c.json({ error: "not_found" }, 404);
    }
    return c.json({ ok: true });
  });

  app.post("/api/admin/users/:id/:action{block|unblock}", async (c) => {
    const check = await requireAdmin(c, true);
    if ("response" in check) {
      return check.response;
    }
    const target = findUser(db, c.req.param("id"));
    if (!target) {
      return c.json({ error: "not_found" }, 404);
    }
    if (c.req.param("action") === "unblock") {
      unblockUser(db, target.id);
      return c.json({ ok: true, id: target.id, blocked: false });
    }
    if (adminEmails.has(normalizeEmail(target.email))) {
      return c.json({ error: "cannot_block_admin" }, 400);
    }
    blockUser(db, target.id, check.admin.email);
    return c.json({ ok: true, id: target.id, blocked: true });
  });

  // Each fiche also has a Markdown variant (<fiche>.md) for agents: same data,
  // loaded by the same functions as the HTML page, which stays the reference
  // (the variant is noindex). An unknown fiche answers a plain 404, never cached.
  function markdownResponse(body: string | null): Response {
    if (body === null) {
      return new Response("Cette fiche n'existe pas.\n", {
        status: 404,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
      });
    }
    return new Response(body, {
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "X-Robots-Tag": "noindex",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  const withoutMd = (file: string) => file.slice(0, -".md".length);

  // Vote pages are free and indexed: public data, the same for every visitor,
  // so the edge keeps them (edge-cache.ts). An unknown number gets the site's
  // « not found » page, never cached.
  function loadVote(number: number | null) {
    const analytics = number ? openAnalytics(config.analyticsPath) : null;
    const bundle = bundleOrNull(config);
    const vote = analytics && number ? analytics.votePage(number, bundle?.partyOrder || []) : null;
    return { bundle, vote };
  }
  // The template is the same for every vote: read it once per process.
  let votePageTemplate: string | null = null;
  function votePageResponse(number: number | null): Response {
    const { bundle, vote } = loadVote(number);
    votePageTemplate ??= pageChrome(readFileSync(path.join(config.dashboardDir, VOTE_PAGE), "utf8"), sitePageOf(VOTE_PAGE, new URLSearchParams()), true, hasBudget());
    return new Response(withVotePage(votePageTemplate, vote, bundle, config.baseURL), {
      status: vote ? 200 : 404,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
  }
  // The text is a vote's home (votePath): /scrutin/<n> of a vote with a text, or a vote under
  // the wrong text, moves for good to /texte/<uid>/scrutin/<n>. Never towards a missing page.
  function moved(location: string): Response {
    return new Response(null, { status: 301, headers: { Location: location, "Cache-Control": "no-store" } });
  }
  function voteMarkdownResponse(number: number, uid: string | null): Response {
    const { bundle, vote } = loadVote(number);
    if (vote && vote.home !== uid) return moved(`${votePath(vote.number, vote.home)}.md`);
    return markdownResponse(vote ? voteMarkdown(vote, { baseURL: config.baseURL, bundle }) : null);
  }
  function voteRoomResponse(number: number, uid: string | null): Response {
    const { vote } = loadVote(number);
    if (vote && vote.home !== uid) return moved(votePath(vote.number, vote.home));
    return votePageResponse(vote ? number : null);
  }
  app.get("/scrutin/:file{[0-9]{1,6}\\.md}", (c) => voteMarkdownResponse(Number(withoutMd(c.req.param("file"))), null));
  app.get("/scrutin/:number{[0-9]{1,6}}", (c) => voteRoomResponse(Number(c.req.param("number")), null));
  app.get("/texte/:uid{DL[A-Z0-9]{2,30}}/scrutin/:file{[0-9]{1,6}\\.md}", (c) =>
    voteMarkdownResponse(Number(withoutMd(c.req.param("file"))), c.req.param("uid")));
  app.get("/texte/:uid{DL[A-Z0-9]{2,30}}/scrutin/:number{[0-9]{1,6}}", (c) => voteRoomResponse(Number(c.req.param("number")), c.req.param("uid")));
  app.get("/scrutin/*", () => votePageResponse(null));
  app.get("/scrutin", () => votePageResponse(null));

  // Text pages: same rules as vote pages. The AI description follows the
  // visibility rule of /api/texts (config.showUnreviewedTexts).
  function loadText(uid: string | null) {
    const analytics = uid ? openAnalytics(config.analyticsPath) : null;
    const bundle = bundleOrNull(config);
    const dossier = analytics && uid ? analytics.dossier(uid, { showUnreviewed: config.showUnreviewedTexts }) : null;
    const finalNumber = dossier ? finalVoteNumber(dossier) : null;
    const finalVote = analytics && finalNumber ? analytics.votePage(finalNumber, bundle?.partyOrder || []) : null;
    // A fixed number of quotes: no query parameter decides how many.
    const extras: TextExtras = analytics && dossier
      ? {
          procedure: analytics.procedureFacts(dossier.uid),
          court: analytics.courtMentionsOfDossier(dossier.uid, COURT_QUOTES_SHOWN),
          missions: isFinanceBill(dossier) ? analytics.missions() : null,
          petitions: petitionsPublished() && dossier.domain ? analytics.petitionsOfDomain(dossier.domain.id, PETITIONS_SHOWN) : null,
        }
      : {};
    return { bundle, dossier, finalVote, extras };
  }
  let textPageTemplate: string | null = null;
  function textPageResponse(uid: string | null): Response {
    const { bundle, dossier, finalVote, extras } = loadText(uid);
    textPageTemplate ??= pageChrome(readFileSync(path.join(config.dashboardDir, TEXT_PAGE), "utf8"), sitePageOf(TEXT_PAGE, new URLSearchParams()), true, hasBudget());
    return new Response(withTextPage(textPageTemplate, dossier, bundle, config.baseURL, finalVote, extras), {
      status: dossier ? 200 : 404,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
  }
  app.get("/texte/:file{DL[A-Z0-9]{2,30}\\.md}", (c) => {
    const { bundle, dossier, finalVote, extras } = loadText(withoutMd(c.req.param("file")));
    return markdownResponse(dossier ? textMarkdown(dossier, { baseURL: config.baseURL, bundle, finalVote, extras }) : null);
  });
  app.get("/texte/:uid{DL[A-Z0-9]{2,30}}", (c) => textPageResponse(c.req.param("uid")));
  app.get("/texte/*", () => textPageResponse(null));
  app.get("/texte", () => textPageResponse(null));

  // Deputy pages: same rules as vote pages. Only public data: the follow
  // button's state is read by fiches.js from /api/follows, never cached.
  function loadDeputy(id: string | null, themeId: string | null = null, withAnalysis = true) {
    const analytics = id ? openAnalytics(config.analyticsPath) : null;
    const bundle = bundleOrNull(config);
    const deputy = analytics && id ? analytics.deputyPage(id) : null;
    const court = analytics && deputy && !themeId ? analytics.courtMentionsOfDeputy(deputy.id, COURT_QUOTES_SHOWN) : null;
    const theme = analytics && themeId ? themeInfo(analytics, themeId) : null;
    // The tool's analyses over the whole legislature, filtered by the theme if any.
    const analysis = analytics && deputy && withAnalysis && (!themeId || theme)
      ? analytics.politician(deputy.id, analytics.period(), theme?.id || "")
      : null;
    const themeLabel = (key: string) => (analytics ? themeInfo(analytics, key)?.label : "") || key;
    return { bundle, deputy, firstDate: analytics?.meta.firstDate || "", court, extras: { analysis, theme, themeLabel } };
  }
  let deputyPageTemplate: string | null = null;
  function deputyPageResponse(id: string | null, themeId: string | null = null): Response {
    const { bundle, deputy, firstDate, court, extras } = loadDeputy(id, themeId);
    // An unknown theme is a missing page, like an unknown deputy.
    const found = Boolean(deputy && (!themeId || extras.theme));
    deputyPageTemplate ??= pageChrome(readFileSync(path.join(config.dashboardDir, DEPUTY_PAGE), "utf8"), sitePageOf(DEPUTY_PAGE, new URLSearchParams()), true, hasBudget());
    return new Response(withDeputyPage(deputyPageTemplate, found ? deputy : null, bundle, config.baseURL, firstDate, court, extras), {
      status: found ? 200 : 404,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
  }
  function deputyMarkdownResponse(id: string, themeId: string | null): Response {
    const { bundle, deputy, firstDate, court, extras } = loadDeputy(id, themeId);
    const found = deputy && (!themeId || extras.theme);
    return markdownResponse(found ? deputyMarkdown(deputy, { baseURL: config.baseURL, bundle, firstDate, court, ...extras }) : null);
  }
  app.get("/depute/:file{[a-z0-9-]{3,80}\\.md}", (c) => deputyMarkdownResponse(withoutMd(c.req.param("file")), null));
  app.get("/depute/:id{[a-z0-9-]{3,80}}", (c) => deputyPageResponse(c.req.param("id")));
  app.get("/depute/:id{[a-z0-9-]{3,80}}/theme/:file{[a-z-]{2,40}\\.md}", (c) => deputyMarkdownResponse(c.req.param("id"), withoutMd(c.req.param("file"))));
  app.get("/depute/:id{[a-z0-9-]{3,80}}/theme/:theme{[a-z-]{2,40}}", (c) => deputyPageResponse(c.req.param("id"), c.req.param("theme")));
  app.get("/depute/*", () => deputyPageResponse(null));
  app.get("/depute", () => deputyPageResponse(null));

  // Budget pages: same rules as the fiches. No query parameter is read, so every
  // visitor gets the same page and the edge may keep it; an unknown or malformed
  // slug gets the site's « not found » page, never cached.
  let budgetPageTemplate: string | null = null;
  function budgetTemplate(): string {
    budgetPageTemplate ??= pageChrome(readFileSync(path.join(config.dashboardDir, BUDGET_PAGE), "utf8"), sitePageOf(BUDGET_PAGE, new URLSearchParams()), true, hasBudget());
    return budgetPageTemplate;
  }
  const htmlResponse = (html: string, found: boolean) =>
    new Response(html, {
      status: found ? 200 : 404,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
  function missionPageResponse(slug: string | null): Response {
    const analytics = slug ? openAnalytics(config.analyticsPath) : null;
    const mission = analytics && slug ? analytics.missionPage(slug) : null;
    const share = analytics && mission ? missionShare(analytics.budgetShares(), mission.slug) : null;
    return htmlResponse(withMissionPage(budgetTemplate(), mission, config.baseURL, { share, bundle: bundleOrNull(config) }), mission !== null);
  }
  let glossaryPageTemplate: string | null = null;
  app.get("/glossaire", () => {
    glossaryPageTemplate ??= withGlossary(pageChrome(readFileSync(path.join(config.dashboardDir, GLOSSARY_PAGE), "utf8"), sitePageOf(GLOSSARY_PAGE, new URLSearchParams()), true, hasBudget()), config.baseURL);
    return htmlResponse(glossaryPageTemplate, true);
  });
  app.get("/budget", () => {
    const analytics = openAnalytics(config.analyticsPath);
    const shares = analytics?.budgetShares() || null;
    const money = analytics?.publicMoney() || null;
    const reports = analytics?.courtReports() || [];
    return htmlResponse(withMissionsIndex(budgetTemplate(), shares, config.baseURL, money, reports), shares !== null || money !== null);
  });
  app.get(`/budget/:slug{${MISSION_SLUG.source.slice(1, -1)}}`, (c) => missionPageResponse(c.req.param("slug")));
  app.get("/budget/*", () => missionPageResponse(null));

  // What robots read first. The same for every visitor, so the edge keeps them a day;
  // the purge after each data refresh brings the sitemap up to date.
  const textResponse = (body: string, type: string) =>
    new Response(body, { headers: { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
  app.get("/robots.txt", () => textResponse(robotsTxt(config.baseURL), "text/plain; charset=utf-8"));
  app.get("/llms.txt", () => textResponse(llmsTxt(config.baseURL, hasBudget()), "text/plain; charset=utf-8"));
  app.get("/sitemap.xml", () => {
    const lastmod = openAnalytics(config.analyticsPath)?.meta.lastDate || "";
    return textResponse(sitemapIndex(config.baseURL, lastmod), "application/xml; charset=utf-8");
  });
  for (const kind of SITEMAP_KINDS) {
    app.get(`/sitemap-${kind}.xml`, () => {
      const analytics = openAnalytics(config.analyticsPath);
      const lastmod = analytics?.meta.lastDate || "";
      const paths = kind === "budget"
        ? budgetSitemapPaths(analytics ? analytics.missions().filter((mission) => analytics.missionPage(mission.slug)?.indexable).map((mission) => mission.slug) : null, Boolean(analytics?.budgetShares() || analytics?.publicMoney()))
        : sitemapPaths(kind, kind === "pages" || !analytics ? null : { ...analytics.indexableFiches(), deputyThemes: kind === "deputes" ? analytics.deputyThemePages(DEPUTY_THEME_MIN) : [] });
      return textResponse(sitemapPart(kind, config.baseURL, paths.map((path) => ({ path, lastmod }))), "application/xml; charset=utf-8");
    });
  }

  for (const [urlPath, file] of Object.entries(STATIC_FILES)) {
    app.get(urlPath, (c) => {
      const query = new URL(c.req.url).searchParams;
      const relative = file === LANDING_PAGE && opensDashboard(query) ? "index.html" : file;
      const absolute = path.resolve(config.dashboardDir, relative);
      if (!absolute.startsWith(path.resolve(config.dashboardDir) + path.sep)) {
        return c.json({ error: "not_found" }, 404);
      }
      if (!existsSync(absolute)) {
        return c.json({ error: "not_found" }, 404);
      }
      const ext = path.extname(absolute);
      const page = sitePageOf(relative, query);
      // The agenda is free: not an analysis, and it should be indexed.
      if (relative === AGENDA_PAGE) {
        const html = withAgenda(
          pageChrome(readFileSync(absolute, "utf8"), page, false, hasBudget()),
          openAgenda(config.agendaPath),
          openAnalytics(config.analyticsPath),
          bundleOrNull(config),
          parisToday(),
        );
        return new Response(html, {
          headers: { "Content-Type": CONTENT_TYPES[ext], "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
        });
      }
      if (relative === "index.html" || relative === LANDING_PAGE) {
        const analytics = openAnalytics(config.analyticsPath);
        // The deputy's page is the deputy's home: a link to the tool's deputy view
        // moves there for good, unless the tool has a sign-in or follow to finish.
        const deputyId = query.get("depute") || "";
        if (analytics && deputyId && !TOOL_JOURNEY.some((key) => query.has(key)) && analytics.isValidId(deputyId) && analytics.hasDeputyPage(deputyId)) {
          const theme = themeInfo(analytics, query.get("theme") || "");
          // Campaign tags follow, so the visit is still counted (on the fiche).
          const tags = new URLSearchParams([...query].filter(([key]) => key.startsWith("utm_"))).toString();
          return moved(`${theme ? deputyThemePath(deputyId, theme.id) : `/depute/${encodeURIComponent(deputyId)}`}${tags ? `?${tags}` : ""}`);
        }
        const bundle = bundleOrNull(config);
        const target = shareTarget(query, bundle, analytics);
        const canonical = ficheCanonical(config.baseURL, query, analytics, bundle?.partyOrder || []);
        let html = withHeadTags(pageChrome(readFileSync(absolute, "utf8"), page, false, hasBudget()), headTags(config.baseURL, target, bundle, analytics, canonical));
        if (canonical) {
          const fichePath = canonical.slice(config.baseURL.length);
          html = html.replace("<!-- noscript-fiche -->", ` (<a href="${escapeHtml(fichePath)}">la fiche de ce lien</a>)`);
        }
        if (relative === LANDING_PAGE) {
          html = withLandingFigures(html, bundle, analytics);
          html = withAgendaTeaser(html, openAgenda(config.agendaPath), analytics, bundle, parisToday());
          html = withLatestVote(html, analytics);
        }
        return new Response(html, {
          headers: { "Content-Type": CONTENT_TYPES[ext], "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
        });
      }
      if (ext === ".html") {
        return new Response(pageChrome(readFileSync(absolute, "utf8"), page, false, hasBudget()), {
          headers: { "Content-Type": CONTENT_TYPES[ext], "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
        });
      }
      return new Response(readFileSync(absolute), {
        headers: {
          "Content-Type": CONTENT_TYPES[ext] || "application/octet-stream",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    });
  }

  app.notFound((c) => c.json({ error: "not_found" }, 404));

  return { app, db, auth, pending };
}
