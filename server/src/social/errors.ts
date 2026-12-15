// A card the generator refuses to draw. The message, in French, is the reason
// written on the draft: the card is fixed by hand, never cut or bent to fit.
export class Refusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

// A text that does not fit at any allowed size.
export class OverflowError extends Refusal {}

// A character the brand fonts cannot draw (no fallback font is ever used).
export class MissingGlyphError extends Refusal {}

// A text, figure or logo placed outside the safe zone of its format.
export class SafeZoneError extends Refusal {}
