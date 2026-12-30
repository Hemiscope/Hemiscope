// Loaded in <head> by every public page. On small screens the header links
// fold into a menu opened by a button; without this script they simply wrap.
// Outside the tool, it also turns « Se connecter » into the reader's account
// once it knows the reader is signed in (the pages are cached, so the server
// writes the same link for everyone).
document.documentElement.classList.add("has-site-menu");

// The signed-in reader's address, from /api/newsletter (never cached). When
// the page has a newsletter block, newsletter.js has already asked: reuse it.
function readerSession() {
  const pending = window.HemiscopeLettre?.session?.();
  if (pending) {
    return pending;
  }
  return fetch("/api/newsletter", { credentials: "same-origin", headers: { accept: "application/json" } }).then((response) =>
    response.ok ? response.json().then((payload) => ({ signedIn: true, email: String(payload?.email || "") })) : null,
  );
}

function showAccount() {
  const link = document.querySelector("[data-site-account]");
  if (!link) {
    return;
  }
  readerSession()
    .then((session) => {
      const email = session?.signedIn ? session.email : "";
      if (!email) {
        return;
      }
      link.className = "site-account";
      link.textContent = email;
      link.href = "/hemicycle?compte=1";
      link.title = `Votre compte : ${email}`;
    })
    .catch(() => {});
}

document.addEventListener("DOMContentLoaded", () => {
  showAccount();
  const button = document.querySelector(".site-menu-button");
  const nav = document.getElementById("siteNav");
  if (!button || !nav) {
    return;
  }
  const setOpen = (open) => {
    button.setAttribute("aria-expanded", String(open));
    nav.classList.toggle("is-open", open);
  };
  button.addEventListener("click", () => setOpen(button.getAttribute("aria-expanded") !== "true"));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && button.getAttribute("aria-expanded") === "true") {
      setOpen(false);
      button.focus();
    }
  });
});
