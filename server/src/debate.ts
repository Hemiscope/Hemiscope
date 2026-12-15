// R20, « Les textes les plus débattus » (docs/plans/2026-12-03-jauges-et-veille-lobbying.md § 1.2).
// For each text debated in the chamber during the legislature:
//   j = days of sitting, i = speeches, s = public votes on the text,
//   r(x) = percentile rank of x among those texts (0 to 1, ties at their mean rank),
//   D = 100 × (r(j) + r(i) + r(s)) / 3, rounded to the unit.
// Ranks rather than raw figures, so that the finance bills do not squash every
// other text; equal weights, so that no hidden editorial choice weighs one figure
// more. A text with no day of sitting has no gauge. The gauge measures a volume
// of debate, not the importance of a text.
// Method version shown on the Méthode page: DEBATE_METHOD_VERSION.

export const DEBATE_METHOD_VERSION = 1;

export function percentileRanks(values: number[]): number[] {
  if (values.length === 1) {
    return [0.5];
  }
  const order = values.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
  const ranks = new Array<number>(values.length);
  let start = 0;
  while (start < order.length) {
    let end = start;
    while (end + 1 < order.length && order[end + 1].value === order[start].value) {
      end += 1;
    }
    const rank = (start + end) / 2 / (values.length - 1);
    for (let position = start; position <= end; position += 1) {
      ranks[order[position].index] = rank;
    }
    start = end + 1;
  }
  return ranks;
}

export type DebateFigures = { tid: number; days: number; speeches: number; votes: number };

export function debateScores(texts: DebateFigures[]): Map<number, number | null> {
  const scores = new Map<number, number | null>();
  const debated = texts.filter((text) => text.days > 0);
  const days = percentileRanks(debated.map((text) => text.days));
  const speeches = percentileRanks(debated.map((text) => text.speeches));
  const votes = percentileRanks(debated.map((text) => text.votes));
  debated.forEach((text, index) => {
    scores.set(text.tid, Math.round((100 * (days[index] + speeches[index] + votes[index])) / 3));
  });
  for (const text of texts) {
    if (!scores.has(text.tid)) {
      scores.set(text.tid, null);
    }
  }
  return scores;
}

// The budget the « exclure le budget » option hides: the finance bills (initial,
// amending, end of management, approval of the accounts) and the social security
// financing bills, by their official procedure or title.
const BUDGET_TITLE =
  /^projet de loi (de finances|de financement de la sécurité sociale)\b|^projet de loi relatif aux résultats de la gestion et portant approbation des comptes\b/i;
const BUDGET_PROCEDURE = /loi de finances|loi de financement de la sécurité sociale|loi de règlement|approbation des comptes/i;

export function isBudgetText(text: { title: string; procedure: string }): boolean {
  return BUDGET_TITLE.test((text.title || "").trim()) || BUDGET_PROCEDURE.test(text.procedure || "");
}
