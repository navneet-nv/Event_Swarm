/** Turns events that push sound into something that can be looped over. */
export type Sounds = AsyncIterable<Buffer> & {
  push(sound: Buffer): void;
  end(error?: Error): void;
};

export function createSounds(): Sounds {
  const waiting: Buffer[] = [];
  let isOver = false;
  let failure: Error | undefined;
  let wake = () => {};
  return {
    push(sound) {
      waiting.push(sound);
      wake();
    },
    end(error) {
      if (isOver) return;
      isOver = true;
      failure = error;
      wake();
    },
    async *[Symbol.asyncIterator]() {
      for (;;) {
        const next = waiting.shift();
        if (next) yield next;
        else if (failure) throw failure;
        else if (isOver) return;
        else await new Promise<void>((resolve) => (wake = resolve));
      }
    },
  };
}
