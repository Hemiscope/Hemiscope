import { escapeHtml } from "./mailer.ts";
import { NEWSLETTER_CONSENT_TEXT, type NewsletterSource } from "./newsletter.ts";

// The « M'abonner » block of « La lettre d'Hemiscope », written into the
// <!-- lettre:SOURCE --> slots of a page (home, fiches, the theme view of the
// tool, « Votre compte »). Static: the pages are cached at the edge, so
// newsletter.js reads the visitor's state (signed in, subscribed) in the browser.
// A dedicated button, no box ticked in advance, no window over the page.

type BlockSource = Exclude<NewsletterSource, "suivi">;
const SLOT = /<!-- lettre:(compte|accueil|theme|fiche) -->/g;

export function newsletterBlock(source: BlockSource, turnstileSiteKey: string): string {
  const heading = source === "compte" ? "h3" : "h2";
  const id = `lettre-${source}-titre`;
  const siteKey = turnstileSiteKey ? ` data-turnstile-sitekey="${escapeHtml(turnstileSiteKey)}"` : "";
  return `<section class="newsletter" data-newsletter="${source}" data-feature="lettre" aria-labelledby="${id}"${siteKey}>
      <${heading} class="newsletter-title" id="${id}">La lettre d’Hemiscope</${heading}>
      <p class="newsletter-consent">${escapeHtml(NEWSLETTER_CONSENT_TEXT)}</p>
      <form class="newsletter-form" novalidate>
        <label class="newsletter-email" data-newsletter-email hidden>
          <span>Adresse email</span>
          <input type="email" name="email" autocomplete="email" maxlength="254" placeholder="vous@exemple.fr" />
        </label>
        <label class="gate-honeypot" aria-hidden="true">
          <span>Site web (laisser vide)</span>
          <input type="text" name="website" tabindex="-1" autocomplete="off" />
        </label>
        <div class="newsletter-turnstile" data-newsletter-turnstile hidden></div>
        <button class="page-button newsletter-submit" type="submit" data-newsletter-submit>M’abonner</button>
        <p class="newsletter-status" data-newsletter-status role="status" hidden></p>
      </form>
      <p class="newsletter-note"><a href="/conditions#lettre">Ce que nous faisons de votre adresse</a></p>
    </section>`;
}

// The box of a follow window (D-064), written into <!-- lettre-case:ID -->:
// unticked, never needed to follow, hidden until newsletter.js knows the
// reader is not subscribed yet. Ticking it records the source « suivi » only.
const BOX_SLOT = /<!-- lettre-case:([A-Za-z]+) -->/g;

export function newsletterBox(id: string): string {
  return `<label class="newsletter-box" data-newsletter-box hidden>
          <input type="checkbox" id="${escapeHtml(id)}" name="lettre" />
          <span>${escapeHtml(NEWSLETTER_CONSENT_TEXT)} <a href="/conditions#lettre" target="_blank" rel="noopener">En savoir plus</a></span>
        </label>`;
}

export function withNewsletter(html: string, turnstileSiteKey: string): string {
  return html
    .replace(SLOT, (_slot, source: BlockSource) => newsletterBlock(source, turnstileSiteKey))
    .replace(BOX_SLOT, (_slot, id: string) => newsletterBox(id));
}
