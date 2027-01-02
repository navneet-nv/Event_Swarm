/**
 * Gives each project to `perProject` judges, none of whom has a conflict with it, so that no judge has more
 * than one project more than another.
 *
 * It is a flow problem: first every project finds its judges, and may push another project to somebody else
 * for that. Then projects move from the judge with the most to the one with the fewest, over as many steps
 * as it takes. The same input always gives the same answer.
 */
export function assign(
  projects: readonly string[],
  judges: readonly string[],
  hasConflict: (judge: string, project: string) => boolean,
  perProject: number,
): Map<string, string[]> {
  const byJudge = new Map<string, Set<string>>(judges.map((judge) => [judge, new Set()]));
  const load = (judge: string) => byJudge.get(judge)?.size ?? 0;
  const has = (judge: string, project: string) => byJudge.get(judge)?.has(project) ?? false;
  const may = (judge: string, project: string) =>
    !hasConflict(judge, project) && !has(judge, project);

  /** Moves projects along a chain of judges, so that only the last one of them has more than before. */
  const shift = (from: string, isGoal: (judge: string) => boolean): boolean => {
    const cameFrom = new Map<string, { judge: string; project: string }>();
    const queue = [from];
    const seen = new Set(queue);
    for (let judge = queue.shift(); judge !== undefined; judge = queue.shift()) {
      if (judge !== from && isGoal(judge)) {
        for (let at = judge; at !== from;) {
          const step = cameFrom.get(at);
          if (!step) return false;
          byJudge.get(step.judge)?.delete(step.project);
          byJudge.get(at)?.add(step.project);
          at = step.judge;
        }
        return true;
      }
      for (const project of byJudge.get(judge) ?? []) {
        for (const next of judges) {
          if (seen.has(next) || !may(next, project)) continue;
          seen.add(next);
          cameFrom.set(next, { judge, project });
          queue.push(next);
        }
      }
    }
    return false;
  };

  for (const project of projects) {
    for (let n = 0; n < perProject; n += 1) {
      // The one with the least to do. Whether that is fair in the end is the work of the second part.
      const [judge] = judges
        .filter((candidate) => may(candidate, project))
        .toSorted((a, b) => load(a) - load(b));
      if (judge === undefined) break;
      byJudge.get(judge)?.add(project);
    }
  }
  for (;;) {
    const sorted = judges.toSorted((a, b) => load(b) - load(a));
    const fewest = load(sorted.at(-1) ?? '');
    // Not only the very first one: the one with the most can have conflicts that leave no way out
    const moved = sorted.some(
      (judge) => load(judge) > fewest + 1 && shift(judge, (other) => load(other) < load(judge) - 1),
    );
    if (!moved) break;
  }
  return new Map([...byJudge].map(([judge, list]) => [judge, [...list]]));
}
