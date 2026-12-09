/* Hemiscope, fiches (scrutin, texte, député·e): the few things the browser adds
   to pages that are complete without it. Plain ES5-style script, no module:
   - initDeputyLookup: « Et votre député·e ? » on a vote page, by name or commune;
   - initReport: « Signalez-la » opens a small form posting to /api/reports.
   Everything personal (sign-in, follows, quota) is read here, never in the
   cached HTML. */
(function () {
  "use strict";

  var LOOKUP_LIMIT = 8;
  var COMMUNE_DELAY_MS = 250;
  var REPORT_MIN = 10;
  var REPORT_MAX = 2000;
  var POSITION_LABEL = { pour: "Pour", contre: "Contre", abstention: "Abstention", nv: "N'a pas voté" };

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function readJson(id) {
    var node = document.getElementById(id);
    if (!node) return null;
    try {
      return JSON.parse(node.textContent || "null");
    } catch (error) {
      return null;
    }
  }

  // Same normalisation as the server's commune search: no accents, no case.
  function normalize(value) {
    var text = String(value || "").toLowerCase();
    if (text.normalize) text = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    return text.replace(/[^a-z0-9]+/g, " ").trim();
  }

  // Same sprite as the server's voteMark().
  function voteMark(position) {
    var label = POSITION_LABEL[position] || "";
    return '<svg class="vote-mark vote-' + position + '" role="img" aria-label="' + escapeHtml(label) + '"><use href="#v-' + position + '"/></svg>';
  }

  function row(person, groups) {
    var group = groups[person.party] || { label: person.party, color: "" };
    // A checked hex as an SVG attribute: the security policy forbids style
    // attributes. Without one, fiches.css paints the dot in a neutral token.
    var fill = /^#[0-9a-fA-F]{3,8}$/.test(group.color || "") ? ' fill="' + group.color + '"' : "";
    var place = person.place ? ", " + escapeHtml(person.place) : "";
    return '<li class="who__row"><a href="/depute/' + encodeURIComponent(person.id) + '">' + escapeHtml(person.name) + "</a>" +
      '<small><span class="grp"><svg class="grp__dot" viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="5"' + fill + "/></svg>" +
      escapeHtml(group.label) + "</span>" + place + "</small>" +
      '<span class="pos">' + voteMark(person.position) + escapeHtml(POSITION_LABEL[person.position] || "") + "</span></li>";
  }

  function note(text) {
    return '<li class="who__note">' + escapeHtml(text) + "</li>";
  }

  function initDeputyLookup(root) {
    var positions = readJson("vote-positions");
    var groups = readJson("vote-groups") || {};
    var form = root.querySelector("form.search");
    var input = root.querySelector("input[type=search]");
    var results = root.querySelector(".who__res");
    var fallback = root.querySelector(".who__fallback");
    if (!positions || !form || !input || !results) return;
    var byCirco = {};
    positions.forEach(function (person) {
      person.key = normalize(person.name);
      if (person.circo) (byCirco[person.circo] = byCirco[person.circo] || []).push(person);
    });
    form.hidden = false;
    if (fallback) fallback.hidden = true;
    var request = 0;
    var timer = null;

    function show(list, empty) {
      results.innerHTML = list.length ? list.slice(0, LOOKUP_LIMIT).map(function (person) { return row(person, groups); }).join("") : empty ? note(empty) : "";
    }

    function byName(query) {
      var words = normalize(query).split(" ");
      return positions.filter(function (person) {
        return words.every(function (word) { return person.key.indexOf(word) !== -1; });
      });
    }

    function byCommune(query, done) {
      var current = ++request;
      clearTimeout(timer);
      timer = setTimeout(function () {
        fetch("/api/communes?q=" + encodeURIComponent(query), { credentials: "same-origin", headers: { Accept: "application/json" } })
          .then(function (response) { return response.ok ? response.json() : { results: [] }; })
          .then(function (payload) {
            if (current !== request) return;
            var found = [];
            var seen = {};
            (payload.results || []).forEach(function (commune) {
              (commune.circos || []).forEach(function (circo) {
                (byCirco[commune.dept + "-" + circo] || []).forEach(function (person) {
                  if (!seen[person.id]) {
                    seen[person.id] = true;
                    found.push(person);
                  }
                });
              });
            });
            done(found);
          })
          .catch(function () {
            if (current === request) done([]);
          });
      }, COMMUNE_DELAY_MS);
    }

    function update() {
      var query = input.value.trim();
      if (normalize(query).length < 2) {
        request++;
        show([], "");
        return;
      }
      var names = /^\d+$/.test(query.replace(/\s/g, "")) ? [] : byName(query);
      show(names, "");
      byCommune(query, function (found) {
        var list = names.slice();
        found.forEach(function (person) {
          if (list.indexOf(person) === -1) list.push(person);
        });
        show(list, "Aucun·e député·e ni aucune commune ne correspond.");
      });
    }

    input.addEventListener("input", update);
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      update();
    });
  }

  function initReport(button) {
    var subject = button.getAttribute("data-report-subject") || "accueil";
    var holder = button.closest("p") || button.parentNode;
    var form = null;

    function open() {
      if (form) {
        form.hidden = !form.hidden;
        if (!form.hidden) form.querySelector("textarea").focus();
        return;
      }
      form = document.createElement("form");
      form.className = "report-form u-mt-4";
      form.innerHTML =
        '<label class="report-form__field"><span>Votre message</span><textarea name="message" rows="4" required minlength="' + REPORT_MIN + '" maxlength="' + REPORT_MAX + '"></textarea></label>' +
        '<label class="report-form__field"><span>Votre e-mail (facultatif, pour vous répondre)</span><input type="email" name="email" autocomplete="email" /></label>' +
        '<label class="report-form__trap" aria-hidden="true">Site web <input type="text" name="website" tabindex="-1" autocomplete="off" /></label>' +
        '<p><button type="submit" class="btn btn--nuit">Envoyer</button></p>' +
        '<p class="report-form__status" role="status"></p>';
      holder.parentNode.insertBefore(form, holder.nextSibling);
      var status = form.querySelector(".report-form__status");
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        var message = form.elements.message.value.trim();
        if (message.length < REPORT_MIN) {
          status.textContent = "Décrivez l'erreur en " + REPORT_MIN + " caractères au moins.";
          return;
        }
        var sendButton = form.querySelector("button[type=submit]");
        sendButton.disabled = true;
        status.textContent = "Envoi…";
        fetch("/api/reports", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            subject: subject,
            page: "",
            message: message.slice(0, REPORT_MAX),
            email: form.elements.email.value.trim(),
            website: form.elements.website.value,
          }),
        })
          .then(function (response) {
            if (!response.ok) throw new Error(String(response.status));
            form.innerHTML = '<p class="report-form__status" role="status">Merci, votre signalement est envoyé. Nous le relisons et datons chaque correction.</p>';
          })
          .catch(function () {
            sendButton.disabled = false;
            status.textContent = "L'envoi n'a pas abouti. Réessayez dans un moment.";
          });
      });
      form.querySelector("textarea").focus();
    }

    button.setAttribute("aria-expanded", "false");
    button.addEventListener("click", function () {
      open();
      button.setAttribute("aria-expanded", form && !form.hidden ? "true" : "false");
    });
  }

  function start() {
    var lookups = document.querySelectorAll("[data-deputy-lookup]");
    for (var i = 0; i < lookups.length; i++) initDeputyLookup(lookups[i]);
    var buttons = document.querySelectorAll("[data-report-subject]");
    for (var j = 0; j < buttons.length; j++) initReport(buttons[j]);
  }

  window.HemiscopeFiches = { initDeputyLookup: initDeputyLookup, initReport: initReport };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
