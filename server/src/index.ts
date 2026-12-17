import { existsSync } from "node:fs";
import { serve } from "@hono/node-server";
import { loadDotEnv } from "./load-env.ts";
import { assertSafeHostBinding, loadConfig } from "./config.ts";
import { createApp, unfilledPages } from "./app.ts";
import { downloadAgenda, openAgenda, startAgendaRefresh } from "./agenda.ts";
import { openAnalytics } from "./analytics.ts";
import { startThemeAlerts } from "./theme-alerts.ts";
import { schedulePurge } from "./edge-cache.ts";

loadDotEnv();

const config = loadConfig();
assertSafeHostBinding(config);

if (config.usingDevSecret) {
  console.warn("Auth secret is a development default. Set BETTER_AUTH_SECRET before production.");
}
if (config.isProduction && !config.signupNotifyEmail) {
  console.warn("SIGNUP_NOTIFY_EMAIL is not set: nobody is notified of new accounts.");
}
if (config.exposeMagicLink) {
  console.warn("No Resend mailer configured: magic links are logged and shown in the browser (development only).");
}
if (config.isProduction && !config.turnstileSiteKey) {
  console.warn("No Turnstile keys: robots can request sign-in links until EMAIL_DAILY_LIMIT is reached.");
}
if (!existsSync(config.analyticsPath)) {
  console.warn("Analytics database missing:", config.analyticsPath, "- run build_analytics_db.py.");
}
if (config.isProduction) {
  const unfilled = unfilledPages(config.dashboardDir);
  if (unfilled.length) {
    console.warn(`Pages still holding "[À compléter" placeholders (legal notice, contacts): ${unfilled.join(", ")}.`);
  }
}

const { app, db } = await createApp(config);
startAgendaRefresh(config);
// One email a day, from 9 a.m. in Paris, to accounts following a theme.
// The agenda is fetched again first: it carries yesterday's votes.
startThemeAlerts(config, db, async () => {
  if (config.agendaUrl) {
    await downloadAgenda(config.agendaUrl, config.agendaPath).catch((error: Error) => console.warn("Agenda refresh before theme alerts failed:", error.message));
  }
  return { agenda: openAgenda(config.agendaPath), analytics: openAnalytics(config.analyticsPath) };
});
schedulePurge(config);

serve(
  {
    fetch: app.fetch,
    port: config.port,
    hostname: config.host,
  },
  (info) => {
    console.log(`Hemiscope listening on http://${info.address}:${info.port}`);
  },
);
