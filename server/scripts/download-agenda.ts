// Downloads agenda.sqlite.gz into the instance cache (CACHE_DIR) during the
// build, so that a new instance serves the agenda as soon as it starts. The
// server refreshes it every three hours afterwards. Never fails: the server
// downloads it at start when the file is missing.
//   npm run agenda
import { downloadAgenda } from "../src/agenda.ts";
import { loadConfig } from "../src/config.ts";
import { loadDotEnv } from "../src/load-env.ts";

loadDotEnv();
const config = loadConfig();

if (!config.agendaUrl) {
  console.log("AGENDA_DB_URL is not set: nothing to download.");
} else {
  try {
    await downloadAgenda(config.agendaUrl, config.agendaPath);
    console.log(`${config.agendaUrl} -> ${config.agendaPath}`);
  } catch (error) {
    console.error("[agenda]", error instanceof Error ? error.message : error);
  }
}
