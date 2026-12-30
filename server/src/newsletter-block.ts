import { escapeHtml } from "./mailer.ts";
import { NEWSLETTER_CONSENT_TEXT, type NewsletterSource } from "./newsletter.ts";

// The « M'abonner » block of « La lettre d'Hemiscope », written into the
// <!-- lettre:SOURCE --> slots of a page (home, fiches, the theme view of the
// tool, « Votre compte »). Static: the pages are cached at the edge, so
// newsletter.js reads the visitor's state (signed in, subscribed) in the browser.
// A dedicated button, no box ticked in advance, no window over the page.
// Outside « Votre compte », a Nuit banner as wide as the page's content, with
// the brand's speech bubble and symbol (decorative, hidden from screen readers).

type BlockSource = Exclude<NewsletterSource, "suivi">;
const SLOT = /<!-- lettre:(compte|accueil|theme|fiche) -->/g;

export function newsletterBlock(source: BlockSource, turnstileSiteKey: string): string {
  const heading = source === "compte" ? "h3" : "h2";
  const id = `lettre-${source}-titre`;
  const siteKey = turnstileSiteKey ? ` data-turnstile-sitekey="${escapeHtml(turnstileSiteKey)}"` : "";
  const banner = source !== "compte";
  const attributes = banner ? ` class="newsletter newsletter--banner" data-theme="nuit"` : ` class="newsletter"`;
  const visual = banner
    ? `
      <div class="newsletter-visual" aria-hidden="true">
        <img class="newsletter-art newsletter-art--moon" src="/assets/lune.webp" width="746" height="753" alt="" loading="lazy" decoding="async" />
        <img class="newsletter-art newsletter-art--bubble" src="/assets/bulle.webp" width="400" height="268" alt="" loading="lazy" decoding="async" />
        <img class="newsletter-art newsletter-art--symbol" src="/assets/hemiscope-symbole-surligneur.svg" width="512" height="512" alt="" loading="lazy" decoding="async" />
      </div>`
    : "";
  return `<section${attributes} data-newsletter="${source}" data-feature="lettre" aria-labelledby="${id}"${siteKey}>${visual}
      <div class="newsletter-body">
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
      <p class="newsletter-address" data-newsletter-address hidden></p>
      <p class="newsletter-note"><a href="/conditions#lettre">Ce que nous faisons de votre adresse</a></p>
      </div>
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
