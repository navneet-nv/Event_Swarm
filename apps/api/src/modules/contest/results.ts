import { MAX_SCORE, MIN_FOR_ADJUSTING, type Criterion } from '@elswarm/shared';

export type Score = { judgeId: string; teamId: string; scores: Record<string, number> };
export type Points = {
  teamId: string;
  raw: number;
  adjusted: number;
  scores: number;
  place: number;
};

const mean = (list: number[]) => list.reduce((sum, value) => sum + value, 0) / list.length;
const spread = (list: number[]) => {
  const middle = mean(list);
  return Math.sqrt(mean(list.map((value) => (value - middle) ** 2)));
};
const round = (value: number) => Math.round(value * 100) / 100;

/** The points of one judge for one project, out of 100. */
export function pointsOf(criteria: readonly Criterion[], scores: Record<string, number>): number {
  const weights = criteria.reduce((sum, { weight }) => sum + weight, 0);
  if (weights === 0) return 0;
  const sum = criteria.reduce((all, { id, weight }) => all + (scores[id] ?? 0) * weight, 0);
  return (sum / (weights * MAX_SCORE)) * 100;
}

/**
 * The results from nothing but the scores, so they can be worked out again at any time.
 *
 * Some judges give everybody eight points and others give everybody four. Luck should not decide who gets
 * which. So for the adjusted points, each judge is moved to the same average and the same spread. That is
 * only fair when each judge has seen enough projects; otherwise everybody keeps the raw points.
 */
export function rank(
  criteria: readonly Criterion[],
  all: readonly Score[],
): { points: Points[]; isAdjusted: boolean } {
  // prettier-ignore
  const each = all.map(({ judgeId, teamId, scores }) => ({
    judgeId,
    teamId,
    points: pointsOf(criteria, scores),
  }));
  const byJudge = Map.groupBy(each, ({ judgeId }) => judgeId);
  const isAdjusted =
    byJudge.size > 1 && [...byJudge.values()].every(({ length }) => length >= MIN_FOR_ADJUSTING);
  const every = each.map(({ points }) => points);
  const [middle, width] = every.length > 0 ? [mean(every), spread(every)] : [0, 0];
  const adjust = ({ judgeId, points }: (typeof each)[number]) => {
    const own = (byJudge.get(judgeId) ?? []).map((one) => one.points);
    const ownWidth = spread(own);
    // Somebody who gives everybody the same has said nothing about who is better
    return ownWidth === 0 ? middle : middle + ((points - mean(own)) / ownWidth) * width;
  };
  const list = [...Map.groupBy(each, ({ teamId }) => teamId)].map(([teamId, own]) => {
    const raw = mean(own.map(({ points }) => points));
    const adjusted = isAdjusted ? Math.min(100, Math.max(0, mean(own.map(adjust)))) : raw;
    return { teamId, raw: round(raw), adjusted: round(adjusted), scores: own.length };
  });
  // The ID last, so that the order never depends on how the database felt today
  const sorted = list.toSorted(
    (a, b) => b.adjusted - a.adjusted || b.raw - a.raw || a.teamId.localeCompare(b.teamId),
  );
  // Whoever has the same points has the same place, and the next one is counted on
  const points = sorted.map((one) => ({
    ...one,
    place: sorted.findIndex(({ adjusted }) => adjusted === one.adjusted) + 1,
  }));
  return { points, isAdjusted };
}
