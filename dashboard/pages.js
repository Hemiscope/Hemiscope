(function accountPage() {
  const status = document.getElementById("accountStatus");
  const actions = document.getElementById("accountActions");
  const message = document.getElementById("accountMessage");
  if (!status || !actions) {
    return;
  }

  function say(text) {
    message.textContent = text;
    message.hidden = !text;
  }

  async function refresh() {
    try {
      const response = await fetch("/api/quota", { credentials: "include", headers: { Accept: "application/json" } });
      const payload = await response.json();
      if (payload.session?.email) {
        status.textContent = `Connecté avec ${payload.session.email}.`;
        actions.hidden = false;
      } else {
        const remaining = payload.quota?.remaining;
        status.textContent =
          remaining === undefined
            ? "Vous n’êtes pas connecté."
            : `Vous n’êtes pas connecté. Analyses sans inscription restantes sur cet appareil : ${remaining}.`;
        actions.hidden = true;
      }
    } catch {
      status.textContent = "Impossible de vérifier votre session pour le moment.";
    }
  }

  document.getElementById("signOutButton")?.addEventListener("click", async () => {
    await fetch("/api/auth/sign-out", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    say("Vous êtes déconnecté.");
    refresh();
    window.HemiscopeLettre?.refresh();
  });

  document.getElementById("deleteAccountButton")?.addEventListener("click", async () => {
    if (!window.confirm("Supprimer définitivement votre compte, votre adresse email et votre abonnement à la lettre ?")) {
      return;
    }
    const response = await fetch("/api/account/delete", { method: "POST", credentials: "include" });
    say(response.ok ? "Votre compte et votre adresse ont été supprimés." : "La suppression a échoué. Réessayez.");
    refresh();
    window.HemiscopeLettre?.refresh();
  });

  refresh();
})();

(function methodCoveragePage() {
  const body = document.getElementById("coverageRows");
  if (!body) {
    return;
  }
  const LABELS = [
    ["vote_dossier", "Scrutins reliés à leur dossier"],
    ["speech_dossier", "Interventions sur un texte reliées à leur dossier"],
    ["amendment_dossier", "Amendements reliés à leur dossier"],
    ["amendment_author", "Amendements de député reliés à leur auteur"],
    ["amendment_group", "Amendements de député reliés à un groupe"],
    ["amendment_mission", "Amendements de l’état B reliés à une page mission"],
    ["court_citations", "Phrases citant la Cour des comptes française, à côté des mentions de « cour des comptes » dans les interventions"],
    ["court_notes", "Notes de la Cour reliées à une mission"],
    ["question_author", "Questions reliées à leur auteur"],
  ];
  const nf = new Intl.NumberFormat("fr-FR");
  // Rows whose two numbers are not in the same unit: no rate, and each number named.
  const UNITS = { court_citations: ["phrases", "mentions"] };

  function cell(row, text) {
    const td = document.createElement("td");
    td.textContent = text;
    row.appendChild(td);
  }

  function fill(rows) {
    body.replaceChildren(...rows);
  }

  function message(text) {
    const row = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 3;
    td.textContent = text;
    row.appendChild(td);
    fill([row]);
  }

  async function load() {
    try {
      const response = await fetch("/api/method", { headers: { Accept: "application/json" } });
      if (!response.ok) {
        message("Impossible de charger la couverture pour le moment.");
        return;
      }
      const payload = await response.json();
      const coverage = payload.joinCoverage;
      if (!coverage) {
        message("Non mesurée sur cette version de la base.");
        return;
      }
      const rows = LABELS.filter(([key]) => coverage[key]).map(([key, label]) => {
        const { matched, total } = coverage[key];
        const row = document.createElement("tr");
        cell(row, label);
        const units = UNITS[key];
        cell(row, units || total <= 0 ? "—" : `${Math.round((matched / total) * 100)} %`);
        cell(row, units ? `${nf.format(matched)} ${units[0]}, ${nf.format(total)} ${units[1]}` : `${nf.format(matched)} sur ${nf.format(total)}`);
        return row;
      });
      if (rows.length === 0) {
        message("Non mesurée sur cette version de la base.");
        return;
      }
      fill(rows);
      const dateNode = document.getElementById("coverageDate");
      if (dateNode && payload.dataDate) {
        const day = new Date(`${payload.dataDate}T00:00:00`);
        if (!Number.isNaN(day.getTime())) {
          const long = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long" }).format(day);
          dateNode.textContent = ` (données jusqu’au ${long})`;
        }
      }
    } catch {
      message("Impossible de charger la couverture pour le moment.");
    }
  }

  load();
})();
