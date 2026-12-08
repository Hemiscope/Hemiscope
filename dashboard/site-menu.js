// Loaded in <head> by every public page. On small screens the header links
// fold into a menu opened by a button; without this script they simply wrap.
document.documentElement.classList.add("has-site-menu");

document.addEventListener("DOMContentLoaded", () => {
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
