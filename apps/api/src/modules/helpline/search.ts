/** Parts of an article that are found and given to the model one by one. */
export type Part = { articleId: string; title: string; text: string };
export type Found = Part & { score: number };

const MAX_PART = 900;

/** Words that are in every text say nothing about what it is about. */
const COMMON = new Set(
  'a an and any are at be by can do does for from have how i if in is it me my of on or our the there this to we what when where which who will with you your है हैं का की के को में से पर और क्या कब कहाँ कैसे कौन यह वह मैं हम आप kya hai hain ka ki ke ko mein se par aur kab kahan kaise kaun main hum aap'.split(
    ' ',
  ),
);

/** Word endings of English that do not change what a word is about. */
const stem = (word: string) =>
  /^[a-z]+$/.test(word) && word.length > 4 ? word.replace(/(?:ing|ies|es|s|ed)$/, '') : word;

export const wordsOf = (text: string): string[] =>
  (text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [])
    .filter((word) => !COMMON.has(word))
    .map(stem);

/** Cuts a long article at its empty lines, and at the end of a sentence where a piece is too long. */
export function toParts({ id, title, text }: { id: string; title: string; text: string }): Part[] {
  const pieces: string[] = [];
  let current = '';
  const sentences = text
    .split(/\n\s*\n/)
    .flatMap((block) =>
      block.length <= MAX_PART ? [block] : (block.match(/[^.!?।]+[.!?।]*\s*/gu) ?? [block]),
    )
    .flatMap((piece) => piece.match(new RegExp(`[\\s\\S]{1,${MAX_PART}}`, 'g')) ?? []);
  for (const sentence of sentences) {
    if (current && current.length + sentence.length > MAX_PART) {
      pieces.push(current.trim());
      current = '';
    }
    current += `${current && !current.endsWith(' ') ? '\n' : ''}${sentence}`;
  }
  if (current.trim()) pieces.push(current.trim());
  return pieces.map((piece) => ({ articleId: id, title, text: piece }));
}

// The usual values for BM25
const K = 1.2;
const B = 0.75;
/** A word in the title says more than one somewhere in the text. */
const TITLE_WEIGHT = 2;

/** Finds the parts that fit a question best by their words (BM25). */
export function findByWords(question: string, parts: readonly Part[], limit: number): Found[] {
  const wanted = new Set(wordsOf(question));
  if (wanted.size === 0) return [];
  const all = parts.map((part) => {
    const words = [
      ...Array.from({ length: TITLE_WEIGHT }, () => wordsOf(part.title)).flat(),
      ...wordsOf(part.text),
    ];
    const counts = new Map<string, number>();
    for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
    return { part, counts, length: words.length };
  });
  const average = all.reduce((sum, { length }) => sum + length, 0) / (all.length || 1);
  const scoreOf = (word: string, { counts, length }: (typeof all)[number]) => {
    const count = counts.get(word) ?? 0;
    if (count === 0) return 0;
    const having = all.filter((other) => other.counts.has(word)).length;
    const rarity = Math.log(1 + (all.length - having + 0.5) / (having + 0.5));
    return (rarity * count * (K + 1)) / (count + K * (1 - B + (B * length) / average));
  };
  return all
    .map((one) => ({
      ...one.part,
      score: [...wanted].reduce((sum, word) => sum + scoreOf(word, one), 0),
    }))
    .filter(({ score }) => score > 0)
    .toSorted((a, b) => b.score - a.score)
    .slice(0, limit);
}

export function similarity(a: readonly number[], b: readonly number[]): number {
  let [product, lengthA, lengthB] = [0, 0, 0];
  for (const [at, value] of a.entries()) {
    const other = b[at] ?? 0;
    product += value * other;
    lengthA += value * value;
    lengthB += other * other;
  }
  return lengthA && lengthB ? product / Math.sqrt(lengthA * lengthB) : 0;
}

/** Below this, two texts have nothing to do with each other. */
const MIN_SIMILARITY = 0.25;

/** Finds the parts that fit by their meaning, also in another language. */
export function findByMeaning(
  question: readonly number[],
  parts: readonly (Part & { vector: readonly number[] | null })[],
  limit: number,
): Found[] {
  return parts
    .flatMap(({ vector, ...part }) =>
      vector ? [{ ...part, score: similarity(question, vector) }] : [],
    )
    .filter(({ score }) => score >= MIN_SIMILARITY)
    .toSorted((a, b) => b.score - a.score)
    .slice(0, limit);
}

/** Puts rankings together by the place of each part in them, because their scores mean different things. */
export function fuse(rankings: readonly Found[][], limit: number): Found[] {
  const all = new Map<string, Found>();
  for (const ranking of rankings) {
    for (const [place, part] of ranking.entries()) {
      const key = `${part.articleId}|${part.text}`;
      const score = (all.get(key)?.score ?? 0) + 1 / (60 + place);
      all.set(key, { ...part, score });
    }
  }
  return [...all.values()].toSorted((a, b) => b.score - a.score).slice(0, limit);
}
