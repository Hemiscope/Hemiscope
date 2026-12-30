/* « La lettre d'Hemiscope »: the « M'abonner » blocks ([data-newsletter]).
   The pages are cached, so the state is read here from /api/newsletter
   (never cached): a signed-in reader subscribes in one click, a visitor
   without an account gives an address and gets a confirmation link by email
   (nothing is stored before it is opened). app.js mounts the block it adds
   to a theme with window.HemiscopeLettre.mount(node), and calls refresh()
   after a sign-in or a sign-out. */
(function () {
  "use strict";

  var blocks = [];
  // null: not read yet; { signedIn, subscribed, email } once read (email:
  // the signed-in reader's own address, from /api/newsletter, never cached).
  var state = null;
  var loading = null;
  var asked = false;
  var turnstileLoading = null;

  function load() {
    asked = true;
    loading = fetch("/api/newsletter", { credentials: "same-origin", headers: { accept: "application/json" } })
      .then(function (response) {
        if (response.status === 401) return { signedIn: false, subscribed: false, email: "" };
        if (!response.ok) return null;
        return response.json().then(function (payload) {
          return { signedIn: true, subscribed: Boolean(payload && payload.subscribed), email: String((payload && payload.email) || "") };
        });
      })
      .catch(function () { return null; })
      .then(function (next) {
        state = next;
        loading = null;
        blocks.forEach(render);
        if (state && state.signedIn && takeFollowChoice() && !state.subscribed) return followSubscribe();
        return next;
      });
    return loading;
  }

  function parts(block) {
    return {
      form: block.querySelector("form"),
      email: block.querySelector("[data-newsletter-email]"),
      input: block.querySelector("[data-newsletter-email] input"),
      website: block.querySelector('input[name="website"]'),
      submit: block.querySelector("[data-newsletter-submit]"),
      status: block.querySelector("[data-newsletter-status]"),
      consent: block.querySelector(".newsletter-consent"),
      turnstile: block.querySelector("[data-newsletter-turnstile]"),
      address: block.querySelector("[data-newsletter-address]"),
    };
  }

  function say(block, text, isError) {
    var status = parts(block).status;
    if (!status) return;
    status.textContent = text || "";
    status.hidden = !text;
    status.classList.toggle("is-error", Boolean(isError));
  }

  function render(block) {
    var p = parts(block);
    if (!p.submit) return;
    if (block.dataset.newsletterSent === "1") return;
    var subscribed = Boolean(state && state.subscribed);
    p.email.hidden = !state || state.signedIn;
    p.consent.hidden = subscribed;
    p.submit.disabled = !state;
    p.submit.textContent = subscribed ? "Me désabonner" : "M’abonner";
    p.submit.classList.toggle("is-on", subscribed);
    showAddress(p.address);
    if (subscribed) {
      say(block, "Vous êtes abonné·e à la lettre d’Hemiscope.");
    } else if (!state && !loading) {
      say(block, "L’abonnement est indisponible pour le moment. Réessayez plus tard.", true);
    } else if (block.dataset.newsletterSaid !== "1") {
      say(block, "");
    }
  }

  // A signed-in reader subscribes without typing an address: say which one.
  function showAddress(node) {
    if (!node) return;
    var email = state && state.signedIn ? state.email : "";
    node.textContent = !email
      ? ""
      : state.subscribed
        ? "La lettre sera envoyée à " + email + "."
        : "Vous êtes connecté·e avec " + email + ". La lettre sera envoyée à cette adresse.";
    node.hidden = !email;
  }

  // Turnstile, when it is set up, loads only once the visitor starts typing.
  function showTurnstile(block) {
    var key = block.getAttribute("data-turnstile-sitekey");
    var slot = parts(block).turnstile;
    if (!key || !slot || slot.dataset.widget !== undefined) return;
    slot.dataset.widget = "";
    slot.hidden = false;
    turnstileLoading = turnstileLoading || new Promise(function (resolve) {
      if (window.turnstile) return resolve();
      var script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js";
      script.async = true;
      script.onload = function () { resolve(); };
      document.head.appendChild(script);
    });
    turnstileLoading.then(function () {
      if (window.turnstile) slot.dataset.widget = String(window.turnstile.render(slot, { sitekey: key, language: "fr" }));
    });
  }

  function turnstileToken(block) {
    var slot = parts(block).turnstile;
    if (!slot || !slot.dataset.widget || !window.turnstile) return "";
    return window.turnstile.getResponse(slot.dataset.widget) || "";
  }

  var ERRORS = {
    invalid_email: "Cette adresse email ne semble pas valide.",
    disposable_email: "Les adresses jetables ne sont pas acceptées.",
    captcha_failed: "La vérification anti-robot a échoué. Réessayez.",
    resend_cooldown: "Un lien vient d’être envoyé à cette adresse. Patientez une minute avant d’en demander un autre.",
    email_daily_limit: "Trop de liens envoyés à cette adresse aujourd’hui. Réessayez demain.",
    daily_limit: "Le service a atteint sa limite d’envois du jour. Réessayez demain.",
    rate_limited: "Trop de demandes depuis votre connexion. Réessayez dans une heure.",
    account_blocked: "Cette adresse ne peut pas être abonnée.",
  };

  function post(url, method, body) {
    return fetch(url, {
      method: method,
      credentials: "same-origin",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    }).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (payload) {
        return { status: response.status, ok: response.ok, payload: payload || {} };
      });
    });
  }

  function submit(block) {
    var p = parts(block);
    var source = block.getAttribute("data-newsletter") || "";
    if (!state || p.submit.disabled) return;
    p.submit.disabled = true;
    block.dataset.newsletterSaid = "";
    var request;
    if (state.signedIn) {
      request = state.subscribed ? post("/api/newsletter", "DELETE") : post("/api/newsletter", "POST", { source: source });
      request = request.then(function (result) {
        if (result.status === 401) {
          state = { signedIn: false, subscribed: false, email: "" };
          blocks.forEach(render);
          return;
        }
        if (!result.ok) {
          block.dataset.newsletterSaid = "1";
          say(block, "L’opération a échoué. Réessayez dans un instant.", true);
          return;
        }
        var wasSubscribed = state.subscribed;
        state = { signedIn: true, subscribed: Boolean(result.payload.subscribed), email: state.email };
        blocks.forEach(render);
        if (wasSubscribed && !state.subscribed) {
          block.dataset.newsletterSaid = "1";
          say(block, "Vous êtes désabonné·e. Vos alertes, si vous en avez, ne changent pas.");
        }
      });
    } else {
      var email = (p.input.value || "").trim();
      if (!email) {
        block.dataset.newsletterSaid = "1";
        say(block, "Indiquez votre adresse email.", true);
        p.submit.disabled = false;
        p.input.focus();
        return;
      }
      request = post("/api/newsletter/request", "POST", {
        email: email,
        source: source,
        website: p.website ? p.website.value : "",
        turnstileToken: turnstileToken(block),
      }).then(function (result) {
        block.dataset.newsletterSaid = "1";
        if (!result.ok) {
          say(block, ERRORS[result.payload.error] || "L’envoi a échoué. Réessayez dans un instant.", true);
          if (window.turnstile && p.turnstile && p.turnstile.dataset.widget) window.turnstile.reset(p.turnstile.dataset.widget);
          return;
        }
        block.dataset.newsletterSent = "1";
        p.email.hidden = true;
        p.consent.hidden = true;
        p.submit.hidden = true;
        if (p.turnstile) p.turnstile.hidden = true;
        say(block, "Vérifiez votre boîte de réception : un lien de confirmation, valable 48 heures, vient d’être envoyé à " + email + ". Rien n’est enregistré tant que vous ne l’avez pas ouvert.");
        if (result.payload.devLink) {
          var link = document.createElement("a");
          link.href = result.payload.devLink;
          link.textContent = " Mode développement : ouvrir le lien de confirmation.";
          p.status.appendChild(link);
        }
      });
    }
    request
      .catch(function () {
        block.dataset.newsletterSaid = "1";
        say(block, "L’opération a échoué. Vérifiez votre connexion et réessayez.", true);
      })
      .then(function () {
        if (block.dataset.newsletterSent !== "1") p.submit.disabled = !state;
      });
  }

  // The box of a follow window (D-064). It is shown only to a reader who is
  // not subscribed, is never needed to follow, and records the source
  // « suivi » only: never which deputy or theme was followed.
  var FOLLOW_KEY = "hemiscope.lettre-suivi";
  var FOLLOW_TTL = 30 * 60 * 1000;

  function followBox(input) {
    var box = input && input.closest("[data-newsletter-box]");
    if (!box) return;
    input.checked = false;
    box.hidden = !state || state.subscribed;
  }

  function followSubscribe() {
    return post("/api/newsletter", "POST", { source: "suivi" })
      .then(function (result) {
        if (result.ok) state = { signedIn: true, subscribed: Boolean(result.payload.subscribed), email: state ? state.email : "" };
        blocks.forEach(render);
        return state;
      })
      .catch(function () { return state; });
  }

  // Ticked in the address form of « Suivre »: kept in this browser until the
  // emailed link is opened (the same browser, maybe another tab), then used once.
  function rememberFollowChoice() {
    try { window.localStorage.setItem(FOLLOW_KEY, String(Date.now())); } catch (error) { /* private mode */ }
  }

  function forgetFollowChoice() {
    try { window.localStorage.removeItem(FOLLOW_KEY); } catch (error) { /* private mode */ }
  }

  function takeFollowChoice() {
    var at = 0;
    try { at = Number(window.localStorage.getItem(FOLLOW_KEY) || 0); } catch (error) { return false; }
    forgetFollowChoice();
    return at > 0 && Date.now() - at < FOLLOW_TTL;
  }

  function mount(root) {
    var found = root.matches && root.matches("[data-newsletter]") ? [root] : Array.prototype.slice.call(root.querySelectorAll("[data-newsletter]"));
    found.forEach(function (block) {
      if (block.dataset.newsletterMounted === "1") return;
      block.dataset.newsletterMounted = "1";
      blocks.push(block);
      var p = parts(block);
      if (!p.form) return;
      p.form.addEventListener("submit", function (event) {
        event.preventDefault();
        submit(block);
      });
      if (p.input) p.input.addEventListener("focus", function () { showTurnstile(block); });
      render(block);
    });
    blocks = blocks.filter(function (block) { return block.isConnected; });
    if (!state && !loading && found.length) load();
  }

  window.HemiscopeLettre = {
    mount: mount,
    refresh: function () {
      blocks = blocks.filter(function (block) { return block.isConnected; });
      blocks.forEach(function (block) { block.dataset.newsletterSent = ""; block.dataset.newsletterSaid = ""; parts(block).submit.hidden = false; });
      return load();
    },
    state: function () { return state; },
    // The header (site-menu.js) shows the account from the same answer:
    // a promise once the block has asked, null when no block did.
    session: function () { return loading || (asked ? Promise.resolve(state) : null); },
    // The follow windows (app.js, quota-gate.js).
    followBox: followBox,
    followSubscribe: followSubscribe,
    rememberFollowChoice: rememberFollowChoice,
    forgetFollowChoice: forgetFollowChoice,
  };

  function start() { mount(document); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
