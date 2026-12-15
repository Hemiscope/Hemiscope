// R20, « Les votes les plus serrés » (docs/plans/2026-12-03-jauges-et-veille-lobbying.md § 1.1).
// The balance index of a public vote, from its official tally:
//   E = min(pour, contre) / max(pour, contre), rounded to the hundredth,
// 0 for the most one-sided vote, 1 for as many pour as contre, whether the
// text is adopted or rejected. Ties on the rounded index go to the smaller
// share of abstentions. A vote with no pour and no contre, or a motion of
// censure (its tally only lists the votes for it), has no index and comes last.
// Method version shown on the Méthode page: BALANCE_METHOD_VERSION.

export const BALANCE_METHOD_VERSION = 1;
// The closest-votes sort leaves out the votes with fewer voters (pour, contre
// and abstention), so that a night vote won 12 to 11 does not top the list.
export const BALANCE_MIN_VOTERS = 30;

type Tally = { pour: number; contre: number; abstention: number };

// Hundredths rounded half up, in integers so that SQL and JavaScript agree.
function hundredths(pour: number, contre: number): number {
  const low = Math.min(pour, contre);
  const high = Math.max(pour, contre);
  return Math.floor((200 * low + high) / (2 * high));
}

export function balanceOf(total: Tally | undefined, voteType: string): { index: number; abstention: number; voters: number } | null {
  if (!total || voteType === "MOC") {
    return null;
  }
  const pour = Number(total.pour || 0);
  const contre = Number(total.contre || 0);
  const abstention = Number(total.abstention || 0);
  if (pour + contre === 0) {
    return null;
  }
  const voters = pour + contre + abstention;
  return { index: hundredths(pour, contre) / 100, abstention: abstention / voters, voters };
}

const POUR = "COALESCE(json_extract(group_counts, '$._total.pour'), 0)";
const CONTRE = "COALESCE(json_extract(group_counts, '$._total.contre'), 0)";
const ABSTENTION = "COALESCE(json_extract(group_counts, '$._total.abstention'), 0)";

export const votersSql = `(${POUR} + ${CONTRE} + ${ABSTENTION})`;

// The index in hundredths (0 to 100), NULL when there is none.
export const balanceSql =
  `(CASE WHEN vote_type = 'MOC' OR ${POUR} + ${CONTRE} = 0 THEN NULL ` +
  `ELSE (200 * MIN(${POUR}, ${CONTRE}) + MAX(${POUR}, ${CONTRE})) / (2 * MAX(${POUR}, ${CONTRE})) END)`;

const abstentionShareSql = `(CASE WHEN ${votersSql} = 0 THEN 0 ELSE 1.0 * ${ABSTENTION} / ${votersSql} END)`;

// ORDER BY terms: closest first ("serres") or most one-sided first ("consensuels").
export function balanceOrderSql(direction: "serres" | "consensuels"): string {
  return `${balanceSql} IS NULL, ${balanceSql} ${direction === "serres" ? "DESC" : "ASC"}, ${abstentionShareSql} ASC`;
}
