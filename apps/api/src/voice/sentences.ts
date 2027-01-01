/** An end that is followed by a space. "।" ends a sentence in Hindi. */
const END = /[.!?।…]["')\]]*\s/g;
/** Points that end no sentence. */
const SHORT = /(?:\b(?:dr|mr|mrs|ms|prof|st|no|vs|etc|e\.g|i\.e)|\d)\.\s$/i;
/** "A. Patel" and "Dr. A. P. J. Kalam", but not "Hall A." */
const INITIAL = /(?:^|\b(?:Dr|Mr|Mrs|Ms|Prof)\.\s|\b[A-Z]\.\s?)[A-Z]\.\s$/;
/** The first piece may be shorter: the sooner somebody hears something, the better. */
const FIRST_MIN = 12;
const MIN = 30;
/** Without any end, at a comma or a space after this many letters. */
const MAX = 220;

export type Sentences = { push(text: string): string[]; rest(): string };

/** Cuts a text that is still being written into pieces that can be spoken one after the other. */
export function createSentences(): Sentences {
  let text = '';
  let isFirst = true;
  const cut = (): string | null => {
    const minimum = isFirst ? FIRST_MIN : MIN;
    for (const { index, 0: end } of text.matchAll(END)) {
      const to = index + end.length;
      const piece = text.slice(0, to);
      if (piece.trim().length < minimum || SHORT.test(piece) || INITIAL.test(piece)) continue;
      text = text.slice(to);
      return piece;
    }
    if (text.length < MAX) return null;
    const window = text.slice(0, MAX);
    const at = Math.max(window.lastIndexOf(', '), window.lastIndexOf('; '));
    const to = at > MIN ? at + 1 : window.lastIndexOf(' ') + 1 || MAX;
    const piece = text.slice(0, to);
    text = text.slice(to);
    return piece;
  };
  return {
    push(more) {
      text += more;
      const pieces: string[] = [];
      for (let piece = cut(); piece !== null; piece = cut()) {
        isFirst = false;
        pieces.push(piece.trim());
      }
      return pieces;
    },
    rest() {
      const piece = text.trim();
      text = '';
      return piece;
    },
  };
}
