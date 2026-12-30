// « voir les N »: a window listing what one figure counts (date, sentence,
// link to the official report), from /api/palmares/<list>/<deputy>. Shared by
// the deputy pages (with fiches.js) and the tool (with app.js). Any link with
// data-counted-list opens it; without JavaScript the link shows the API's list.
(function () {
  "use strict";

  var LISTS = {
    interruptions: { title: "Interruptions lancées", counted: "Compté : le député qui interrompt, depuis les bancs." },
    applaudissements: { title: "Applaudissements venus d'un autre camp", counted: "Compté : l’orateur applaudi, qui avait la parole." },
    "applaudissements-camp": { title: "Applaudissements de son seul camp", counted: "Compté : l’orateur applaudi, qui avait la parole." },
    protestations: { title: "Protestations venues d'un autre camp", counted: "Compté : l’orateur visé, qui avait la parole." },
  };
  var MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function monthLabel(month) {
    var parts = String(month || "").split("-");
    return MONTHS[Number(parts[1]) - 1] ? MONTHS[Number(parts[1]) - 1] + " " + parts[0] : String(month || "");
  }

  function dayLabel(date) {
    var parts = String(date || "").split("-");
    var day = Number(parts[2]);
    return MONTHS[Number(parts[1]) - 1] ? (day === 1 ? "1er" : String(day)) + " " + MONTHS[Number(parts[1]) - 1] + " " + parts[0] : String(date || "");
  }

  function periodLabel(period) {
    if (!period) return "";
    return period.from === period.to ? monthLabel(period.from) : "de " + monthLabel(period.from) + " à " + monthLabel(period.to);
  }

  // What the report form starts with: the indicator, the deputy, the period.
  function prefill(list, name, period) {
    var info = LISTS[list] || { title: list };
    var span = periodLabel(period);
    return info.title + ", " + name + (span ? ", " + span : "") + ". Occurrence concernée : ";
  }

  function itemHtml(item) {
    var link = item.url
      ? ' <a href="' + escapeHtml(item.url) + '" target="_blank" rel="noopener">compte rendu</a>'
      : "";
    return (
      '<li class="counted-item">' +
      '<p class="counted-item__meta">' + escapeHtml(dayLabel(item.date)) + (item.debate ? ", " + escapeHtml(item.debate) : "") + link + "</p>" +
      "<blockquote><p>« " + escapeHtml(item.quote) + " »</p></blockquote>" +
      (item.detail ? '<p class="counted-item__detail">(' + escapeHtml(item.detail.replace(/^\((.*)\)$/, "$1")) + ")</p>" : "") +
      "</li>"
    );
  }

  var dialog = null;
  var current = null;

  function build() {
    dialog = document.createElement("dialog");
    dialog.className = "counted-dialog";
    dialog.setAttribute("aria-labelledby", "countedTitle");
    dialog.innerHTML =
      '<div class="counted-dialog__bar"><h2 id="countedTitle" class="counted-dialog__title" tabindex="-1"></h2>' +
      '<button type="button" class="counted-dialog__close" data-counted-close aria-label="Fermer">×</button></div>' +
      '<p class="counted-dialog__period"></p>' +
      '<ol class="counted-list"></ol>' +
      '<p class="counted-dialog__status" role="status"></p>' +
      '<p><button type="button" class="linklike link-button" data-counted-more hidden>Afficher la suite</button></p>' +
      '<p class="counted-dialog__note"></p>' +
      '<p class="counted-dialog__report">Une erreur ? <button type="button" class="linklike link-button" data-counted-report>Signaler une erreur</button></p>';
    document.body.appendChild(dialog);
    dialog.addEventListener("click", function (event) {
      if (event.target.closest("[data-counted-close]")) dialog.close();
      else if (event.target.closest("[data-counted-more]")) load(current.page + 1);
      else if (event.target.closest("[data-counted-report]")) report(event.target.closest("[data-counted-report]"));
    });
    // Escape closes a modal dialog natively; the focus goes back to the link.
    dialog.addEventListener("close", function () {
      if (current && current.trigger && current.trigger.focus) current.trigger.focus();
    });
  }

  function load(page) {
    var state = current;
    var more = dialog.querySelector("[data-counted-more]");
    var status = dialog.querySelector(".counted-dialog__status");
    more.hidden = true;
    status.textContent = "Chargement…";
    var url = new URL(state.href, window.location.href);
    if (page > 1) url.searchParams.set("page", String(page));
    fetch(url.pathname + url.search, { headers: { Accept: "application/json" }, credentials: "same-origin" })
      .then(function (response) {
        if (!response.ok) throw new Error(String(response.status));
        return response.json();
      })
      .then(function (body) {
        if (state !== current) return;
        state.page = body.page;
        state.period = body.period;
        dialog.querySelector(".counted-dialog__period").textContent =
          (body.total === 1 ? "1 occurrence" : body.total + " occurrences") + ", " + periodLabel(body.period) + ", de la plus récente à la plus ancienne.";
        dialog.querySelector(".counted-list").insertAdjacentHTML("beforeend", body.items.map(itemHtml).join(""));
        status.textContent = "";
        more.hidden = body.page >= body.pages;
      })
      .catch(function (error) {
        if (state !== current) return;
        status.textContent = error.message === "429" ? "Trop de demandes d'un coup : réessayez dans une minute." : "La liste n'a pas pu être chargée. Réessayez dans un moment.";
        more.hidden = state.page < 1;
      });
  }

  function report(button) {
    var subject = "depute:" + current.id;
    var text = prefill(current.list, current.name, current.period);
    var hooks = window.HemiscopeCounted;
    if (hooks.onReport) {
      dialog.close();
      hooks.onReport({ subject: subject, label: current.name, prefill: text });
      return;
    }
    // Deputy pages: fiches.js's own form, opened under the button.
    if (window.HemiscopeFiches && !button.hasAttribute("data-report-subject")) {
      button.setAttribute("data-report-subject", subject);
      window.HemiscopeFiches.initReport(button, text);
      button.click();
    }
  }

  function open(link) {
    if (!dialog) build();
    var list = link.getAttribute("data-counted-list");
    var info = LISTS[list] || { title: "", counted: "" };
    current = {
      list: list,
      id: link.getAttribute("data-counted-id") || "",
      name: link.getAttribute("data-counted-name") || "",
      href: link.getAttribute("href"),
      trigger: link,
      page: 0,
      period: null,
    };
    dialog.querySelector(".counted-dialog__title").textContent = info.title + " : " + current.name;
    dialog.querySelector(".counted-dialog__period").textContent = "";
    dialog.querySelector(".counted-list").innerHTML = "";
    dialog.querySelector(".counted-dialog__note").textContent = info.counted;
    // A fresh report button each time: the fiche form belongs to one list.
    var reportLine = dialog.querySelector(".counted-dialog__report");
    var form = reportLine.nextElementSibling;
    if (form && form.classList.contains("report-form")) form.remove();
    reportLine.innerHTML = 'Une erreur ? <button type="button" class="linklike link-button" data-counted-report>Signaler une erreur</button>';
    dialog.showModal();
    dialog.querySelector(".counted-dialog__title").focus();
    load(1);
  }

  window.HemiscopeCounted = { open: open, prefill: prefill, itemHtml: itemHtml, periodLabel: periodLabel, dayLabel: dayLabel, LISTS: LISTS, onReport: null };

  if (typeof document !== "undefined" && document.addEventListener) {
    document.addEventListener("click", function (event) {
      var link = event.target.closest && event.target.closest("a[data-counted-list]");
      if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (typeof HTMLDialogElement === "undefined") return;
      event.preventDefault();
      open(link);
    });
  }
})();
