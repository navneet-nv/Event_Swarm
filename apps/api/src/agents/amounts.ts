/** Amounts of money in a text, in paise: "₹1,200.50", "Rs 500", "2 lakh rupees". */
export function amountsIn(text: string): number[] {
  const SIZES: Record<string, number> = { thousand: 1e3, lakh: 1e5, lakhs: 1e5, crore: 1e7 };
  const NUMBER = String.raw`(\d[\d,]*(?:\.\d+)?)\s*(thousand|lakhs?|crore)?`;
  const found = [
    ...text.matchAll(new RegExp(String.raw`(?:₹|\brs\.?|\binr)\s*-?\s*${NUMBER}`, 'gi')),
    ...text.matchAll(new RegExp(String.raw`${NUMBER}\s*(?:rupees|rupaye|रुपये)`, 'giu')),
  ];
  const amounts = found.map(([, number = '', size = '']) => {
    const rupees = Number(number.replaceAll(',', '')) * (SIZES[size.toLowerCase()] ?? 1);
    return Math.round(rupees * 100);
  });
  return [...new Set(amounts)];
}

/** Everything that a tool has given to the model, and the same in words for a person. */
export type Figures = { paise: Set<number>; lines: string[] };

/**
 * A model that talks about money can still get a number wrong, or make one up. Then the person gets the
 * figures themselves, which code has added up. null when everything that was said is right.
 */
export function correctionOf(
  answer: string,
  figures: Figures,
  saidBefore: readonly string[],
): string | null {
  const known = new Set([...figures.paise, ...saidBefore.flatMap(amountsIn)]);
  // "₹500 less than planned" is said without the minus
  if (amountsIn(answer).every((amount) => known.has(amount))) return null;
  if (figures.lines.length === 0) {
    return 'I have not looked that amount up, so please do not rely on it.';
  }
  return ['An amount above is not in the budget. These are the right ones:', ...figures.lines].join(
    '\n',
  );
}
