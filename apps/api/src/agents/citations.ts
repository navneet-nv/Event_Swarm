/** "[[2]]" behind a sentence says that it comes from source 2. */
const MARK = /[ \t]?\[\[(\d{1,3})\]\]/g;
/** The beginning of one at the end of a piece, or only the space before it. */
const MAYBE = /[ \t]?(?:\[(?:\[\d{0,3}\]?)?)?$/;

export type Citations = {
  /** Gives back the text without marks. What may become a mark waits for the next piece. */
  push(text: string): string;
  rest(): string;
  /** The numbers so far, each once, in the order of the text. */
  cited(): number[];
};

/** Takes the marks for sources out of an answer while it is written. People see the sources below it. */
export function createCitations(): Citations {
  const found = new Set<number>();
  let waiting = '';
  return {
    push(text) {
      const all = (waiting + text).replace(MARK, (_mark, number: string) => {
        found.add(Number(number));
        return '';
      });
      waiting = MAYBE.exec(all)?.[0] ?? '';
      return all.slice(0, all.length - waiting.length);
    },
    rest() {
      const text = waiting;
      waiting = '';
      return text;
    },
    cited: () => [...found],
  };
}
