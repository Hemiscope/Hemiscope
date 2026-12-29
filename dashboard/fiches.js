/* Hemiscope, fiches (scrutin, texte, député·e): the few things the browser adds
   to pages that are complete without it. Plain ES5-style script, no module:
   - initDeputyLookup: « Et votre député·e ? » on a vote page, by name or commune;
   - initReport: « Signalez-la » opens a small form posting to /api/reports;
   - initGroupPicker: one group's panel at a time on a text page;
   - initTrack: the shuttle line between the steps of a text page;
   - initFollow: « Suivre son activité » on a deputy page, through /api/follows;
   - initBackLink: the breadcrumb of a vote goes back through the history when the
     visitor came from its text, so the text opens where they left it;
   - openTarget: a link to one vote of a text opens the folds around it;
   - keepFolds: the folds a visitor opened come back when they return through
     the history, so the browser puts them back at the same height.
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

  // prefill: what the message starts with (the « voir les N » window of
  // counted.js names the indicator, the deputy and the period).
  function initReport(button, prefill) {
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
      if (prefill) form.elements.message.value = prefill;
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

  // « Ce que chaque groupe en a dit » on a text page. Without JavaScript every
  // group's panel is shown in turn; here one stays visible, chosen from the
  // row of acronyms (aria-pressed, left and right arrows) or the hemicycle.
  function initGroupPicker(root) {
    var buttons = [].slice.call(root.querySelectorAll(".gtab[data-party]"));
    var panels = [].slice.call(root.querySelectorAll(".gpanel[data-party]"));
    var seats = [].slice.call(root.querySelectorAll(".gpick__hemi use[data-party]"));
    var row = root.querySelector(".gtabs");
    if (!buttons.length || !panels.length) return;
    var revealed = root.querySelectorAll("[data-picker-only]");
    for (var i = 0; i < revealed.length; i++) revealed[i].hidden = false;

    function select(index, focus) {
      var party = buttons[index].getAttribute("data-party");
      buttons.forEach(function (button, k) {
        button.setAttribute("aria-pressed", k === index ? "true" : "false");
        button.tabIndex = k === index ? 0 : -1;
      });
      panels.forEach(function (panel) {
        panel.hidden = panel.getAttribute("data-party") !== party;
      });
      seats.forEach(function (seat) {
        seat.classList.toggle("is-on", seat.getAttribute("data-party") === party);
      });
      var button = buttons[index];
      if (focus) button.focus();
      // Keep the chosen acronym in view when the row scrolls (phones).
      if (row && row.scrollWidth > row.clientWidth) {
        var left = button.offsetLeft - row.offsetLeft;
        var right = left + button.offsetWidth;
        if (left < row.scrollLeft || right > row.scrollLeft + row.clientWidth) row.scrollLeft = Math.max(0, left - 16);
      }
    }

    function indexOf(party) {
      for (var k = 0; k < buttons.length; k++) if (buttons[k].getAttribute("data-party") === party) return k;
      return -1;
    }

    buttons.forEach(function (button, index) {
      button.addEventListener("click", function () { select(index, false); });
      button.addEventListener("keydown", function (event) {
        if (event.key === "ArrowRight") {
          event.preventDefault();
          select((index + 1) % buttons.length, true);
        } else if (event.key === "ArrowLeft") {
          event.preventDefault();
          select((index + buttons.length - 1) % buttons.length, true);
        }
      });
    });
    var hemi = root.querySelector(".gpick__hemi svg");
    if (hemi) {
      hemi.addEventListener("click", function (event) {
        var seat = event.target.closest ? event.target.closest("use[data-party]") : null;
        var index = seat ? indexOf(seat.getAttribute("data-party")) : -1;
        if (index >= 0) select(index, false);
      });
    }
    // First the first group that said something, else the first group.
    var first = 0;
    for (var k = 0; k < buttons.length; k++) {
      var party = buttons[k].getAttribute("data-party");
      var spoke = panels.some(function (panel) {
        return panel.getAttribute("data-party") === party && !panel.querySelector(".gnone");
      });
      if (spoke) { first = k; break; }
    }
    select(first, false);
  }

  // The shuttle line of a text page: joins the step dots in order, from one
  // lane to the other. Decoration only (aria-hidden); the steps are in the HTML.
  var SVG_NS = "http://www.w3.org/2000/svg";
  function initTrack(track) {
    var svg = track.querySelector("svg.path");
    if (!svg) return;
    function draw() {
      var box = track.getBoundingClientRect();
      var wide = window.matchMedia("(min-width: 960px)").matches;
      var dots = track.querySelectorAll(".stp__dot");
      var points = [].map.call(dots, function (dot) {
        var r = dot.getBoundingClientRect();
        return [r.left - box.left + r.width / 2, r.top - box.top + r.height / 2];
      });
      var done = "";
      var next = "";
      // The way to a step still to come (on the agenda, or announced) is drawn dashed.
      var upcoming = [].map.call(dots, function (dot) {
        return dot.parentNode.classList.contains("stp--next") || dot.parentNode.classList.contains("stp--planned");
      });
      points.forEach(function (p, i) {
        if (!i) return;
        var a = points[i - 1];
        var segment;
        if (Math.abs(a[0] - p[0]) < 2) {
          segment = "M" + a[0] + " " + a[1] + " L" + p[0] + " " + p[1];
        } else if (wide) {
          var mid = (a[0] + p[0]) / 2;
          segment = "M" + a[0] + " " + a[1] + " C" + mid + " " + a[1] + " " + mid + " " + p[1] + " " + p[0] + " " + p[1];
        } else {
          var y = p[1] - 34;
          segment = "M" + a[0] + " " + a[1] + " L" + a[0] + " " + y + " C" + a[0] + " " + (y + 20) + " " + p[0] + " " + (y + 14) + " " + p[0] + " " + p[1];
        }
        if (upcoming[i]) next += segment;
        else done += segment;
      });
      while (svg.firstChild) svg.removeChild(svg.firstChild);
      [[done, "path__done"], [next, "path__next"]].forEach(function (item) {
        if (!item[0]) return;
        var path = document.createElementNS(SVG_NS, "path");
        path.setAttribute("d", item[0]);
        path.setAttribute("class", item[1]);
        svg.appendChild(path);
      });
    }
    var pending = false;
    window.addEventListener("resize", function () {
      if (pending) return;
      pending = true;
      window.requestAnimationFrame(function () { pending = false; draw(); });
    });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(draw);
    draw();
  }

  // « Suivre son activité ». The cached page always says « not followed »: the
  // real state comes from /api/follows (never cached). A visitor who is not
  // signed in goes to the dashboard with ?suivre=: app.js opens its « Suivre »
  // dialog there, whose emailed link brings the visitor back signed in to
  // ?depute=&suivre=, and app.js then finishes the follow.
  function initFollow(button) {
    var id = button.getAttribute("data-follow") || "";
    var label = button.querySelector("span");
    var use = button.querySelector("use");
    var message = document.querySelector("[data-follow-message]");
    var signedIn = null;
    var busy = false;

    function render(on) {
      button.setAttribute("aria-pressed", on ? "true" : "false");
      if (label) label.textContent = button.getAttribute(on ? "data-label-on" : "data-label-off") || "";
      if (use) use.setAttribute("href", on ? "#i-check" : "#i-bell");
    }

    function say(text) {
      if (!message) return;
      message.textContent = text;
      message.hidden = !text;
    }

    function signIn() {
      window.location.href = "/hemicycle?depute=" + encodeURIComponent(id) + "&suivre=" + encodeURIComponent(id);
    }

    function read(payload) {
      var follows = (payload && payload.follows) || [];
      var on = false;
      for (var i = 0; i < follows.length; i++) if (follows[i].id === id) on = true;
      render(on);
    }

    fetch("/api/follows", { credentials: "same-origin", headers: { accept: "application/json" } })
      .then(function (response) {
        if (response.status === 401) {
          signedIn = false;
          return null;
        }
        if (!response.ok) return null;
        signedIn = true;
        return response.json().then(read);
      })
      .catch(function () { return null; });

    button.addEventListener("click", function () {
      if (busy) return;
      if (signedIn === false) {
        signIn();
        return;
      }
      var on = button.getAttribute("aria-pressed") !== "true";
      busy = true;
      say("");
      var request = on
        ? fetch("/api/follows", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ politicianId: id }),
        })
        : fetch("/api/follows/" + encodeURIComponent(id), { method: "DELETE", credentials: "same-origin" });
      request
        .then(function (response) {
          if (response.status === 401) {
            signedIn = false;
            signIn();
            return null;
          }
          return response.json().then(function (payload) {
            if (!response.ok) {
              say(payload && payload.error === "follow_limit"
                ? "Vous suivez déjà le nombre maximal de député·es. Retirez-en un depuis « Mon compte »."
                : "Le suivi n'a pas pu être enregistré. Réessayez dans un instant.");
              return;
            }
            signedIn = true;
            read(payload);
          });
        })
        .catch(function () { say("Le suivi n'a pas pu être enregistré. Vérifiez votre connexion et réessayez."); })
        .then(function () { busy = false; });
    });
  }

  // Same page as the link (path only): the visitor came from there.
  function cameFrom(link) {
    if (!document.referrer || window.history.length < 2) return false;
    try {
      var from = new URL(document.referrer);
      var to = new URL(link.href, window.location.href);
      return from.origin === window.location.origin && from.pathname === to.pathname;
    } catch (error) {
      return false;
    }
  }

  function initBackLink(link) {
    link.addEventListener("click", function (event) {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (!cameFrom(link)) return;
      event.preventDefault();
      window.history.back();
    });
  }

  // Opens every <details> around the element the address points to, then shows it.
  function openTarget() {
    var id = window.location.hash.slice(1);
    if (!/^v-\d+$/.test(id)) return;
    var target = document.getElementById(id);
    if (!target) return;
    for (var node = target; node; node = node.parentElement) {
      if (node.tagName === "DETAILS") node.open = true;
    }
    var own = target.querySelector("details");
    if (own) own.open = true;
    target.scrollIntoView({ block: "center" });
  }

  // The deputy page's analyses count as one free analysis, like the tool's
  // deputy view (same key on the server: reopening the page is free). The
  // cached HTML holds them for everyone; past the free analyses, an anonymous
  // visitor sees the headings and the sign-up panel. Crawlers are not counted.
  var CRAWLER = /bot|crawl|spider|slurp|facebookexternalhit|preview|lighthouse|headless/i;
  function initMeter(panel) {
    if (CRAWLER.test(navigator.userAgent || "")) return;
    var id = panel.getAttribute("data-depute") || "";
    var theme = panel.getAttribute("data-theme") || "";
    var url = "/api/meter?depute=" + encodeURIComponent(id) + (theme ? "&theme=" + encodeURIComponent(theme) : "");
    fetch(url, { method: "POST", credentials: "same-origin", headers: { accept: "application/json" } })
      .then(function (response) {
        if (response.status !== 429) return;
        document.body.classList.add("is-metered");
        panel.hidden = false;
      })
      .catch(function () { return null; });
  }

  var FOLDS_KEY = "hemiscope-folds:";

  function foldsOf() {
    return document.querySelectorAll("details.acc, details.vdet");
  }

  function keepFolds() {
    var folds = foldsOf();
    if (!folds.length || !window.sessionStorage) return;
    var key = FOLDS_KEY + window.location.pathname;
    var entry = window.performance && performance.getEntriesByType ? performance.getEntriesByType("navigation")[0] : null;
    if (entry && entry.type === "back_forward") {
      var saved = null;
      try { saved = JSON.parse(sessionStorage.getItem(key) || "null"); } catch (error) { saved = null; }
      if (saved && saved.length === folds.length) {
        for (var i = 0; i < folds.length; i++) folds[i].open = saved[i] === 1;
      }
    }
    window.addEventListener("pagehide", function () {
      var state = [];
      for (var j = 0; j < folds.length; j++) state.push(folds[j].open ? 1 : 0);
      try { sessionStorage.setItem(key, JSON.stringify(state)); } catch (error) { /* storage full or off */ }
    });
  }

  function start() {
    var lookups = document.querySelectorAll("[data-deputy-lookup]");
    for (var i = 0; i < lookups.length; i++) initDeputyLookup(lookups[i]);
    var buttons = document.querySelectorAll("[data-report-subject]");
    for (var j = 0; j < buttons.length; j++) initReport(buttons[j]);
    var pickers = document.querySelectorAll("[data-group-picker]");
    for (var k = 0; k < pickers.length; k++) initGroupPicker(pickers[k]);
    var tracks = document.querySelectorAll("[data-track]");
    for (var t = 0; t < tracks.length; t++) initTrack(tracks[t]);
    var follows = document.querySelectorAll("[data-follow]");
    for (var f = 0; f < follows.length; f++) initFollow(follows[f]);
    var meter = document.querySelector("[data-meter-lock]");
    if (meter) initMeter(meter);
    var backs = document.querySelectorAll("a[data-back]");
    for (var b = 0; b < backs.length; b++) initBackLink(backs[b]);
    keepFolds();
    openTarget();
    window.addEventListener("hashchange", openTarget);
  }

  window.HemiscopeFiches = { initDeputyLookup: initDeputyLookup, initReport: initReport, initGroupPicker: initGroupPicker, initTrack: initTrack, initFollow: initFollow, initBackLink: initBackLink, initMeter: initMeter, openTarget: openTarget };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
