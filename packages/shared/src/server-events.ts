export type ServerEvent = { data: string; id?: string };

/** Reads Server-Sent Events from the text of an answer, in whatever pieces it arrives. */
export async function* readServerEvents(
  pieces: AsyncIterable<string>,
): AsyncGenerator<ServerEvent> {
  let rest = '';
  for await (const piece of pieces) {
    rest += piece;
    const blocks = rest.split(/\r?\n\r?\n/);
    rest = blocks.pop() ?? '';
    for (const block of blocks) {
      const lines = block.split(/\r?\n/);
      const valueOf = (field: string) =>
        lines
          .filter((line) => line.startsWith(`${field}:`))
          .map((line) => line.slice(field.length + 1).replace(/^ /, ''));
      const data = valueOf('data').join('\n');
      const [id] = valueOf('id');
      if (data) yield { data, ...(id !== undefined && { id }) };
    }
  }
}
