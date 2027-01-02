import type { Message, Model, ModelPart, ModelRequest } from '../../src/agents/model.ts';

type Call = [tool: string, input: unknown];
/** "think for ever" waits until somebody stops it. */
type Turn = string | Call[] | Error;
type Script = Turn | ((request: ModelRequest) => Turn);

const THINK: Turn = 'think for ever';

async function* play(turn: Turn, { signal }: ModelRequest): AsyncGenerator<ModelPart> {
  if (turn instanceof Error) throw turn;
  if (turn === THINK) {
    signal.throwIfAborted();
    await new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true });
    });
  } else if (typeof turn === 'string') {
    for (const text of turn.match(/\S+\s*/g) ?? []) yield { type: 'text', text };
  } else {
    for (const [at, [name, input]] of turn.entries()) {
      const text = typeof input === 'string' ? input : JSON.stringify(input);
      yield { type: 'tool_call', call: { id: `call-${at}`, name, arguments: text } };
    }
  }
  yield { type: 'usage', input: 100, output: 10 };
}

/** Says and does what the test wants, one turn after the other. The last one is repeated. */
export function scripted(...turns: Script[]): Model & { requests: ModelRequest[] } {
  const requests: ModelRequest[] = [];
  return {
    name: 'scripted',
    requests,
    stream(request) {
      const turn = turns[Math.min(requests.length, turns.length - 1)] ?? '';
      requests.push({ ...request, messages: [...request.messages] });
      return play(typeof turn === 'function' ? turn(request) : turn, request);
    },
  };
}

const contentOf = (message: Message | undefined) => message?.content ?? '';
type Line = { id: string; title: string; day: string; start: string; end: string };

/** The helpline of the browser tests: looks everything up, and passes on what it does not find. */
function visitorTurn(last: Message | undefined): Turn {
  if (last?.role === 'user') return [['search_articles', { question: last.content }]];
  const { results } = JSON.parse(contentOf(last)) as {
    results?: { number: number; text: string }[];
  };
  if (!results) return 'I do not know that. The organisers will see your question.';
  const [found] = results;
  return found
    ? `${found.text} [[${found.number}]]`
    : [['ask_a_person', { question: 'Is there a nursing room?' }]];
}

/**
 * For the browser tests: follows simple rules instead of understanding anything, but uses the real
 * tools, so everything behind it is real.
 */
export const ruleModel: Model = {
  name: 'rules',
  stream(request) {
    const last = request.messages.at(-1);
    if (request.mustUse === 'save_fields') {
      const fields = { title: 'Lunch boxes', vendor: 'Sagar Caterers', total: '₹ 12,450.00' };
      return play([['save_fields', fields]], request);
    }
    if (contentOf(request.messages[0]).startsWith('You are the helpline')) {
      return play(visitorTurn(last), request);
    }
    if (contentOf(request.messages[0]).startsWith('You are on the phone')) {
      const answer = { result: 'yes', note: 'Comes at half past nine.' };
      return play(
        last?.role === 'user' ? [['finish_call', answer]] : 'Thank you, goodbye!',
        request,
      );
    }
    const question = contentOf(request.messages.findLast(({ role }) => role === 'user'));
    const late = /(\w+) is (\d+) minutes late/i.exec(question);
    let turn: Turn;
    if (last?.role === 'user') {
      turn = [['find_sessions', { text: late?.[1] ?? null, day: null, room: null, person: null }]];
    } else {
      const result = JSON.parse(contentOf(last)) as { sessions?: Line[]; error?: string };
      const [session] = result.sessions ?? [];
      if (result.error) turn = `That did not work: ${result.error}`;
      else if (!result.sessions) turn = 'I prepared the change. Please look at it and decide.';
      else if (!session) turn = 'I found no session like that.';
      else if (!late) {
        turn = result.sessions
          .map(({ title, start, end }) => `${title}, ${start} to ${end}.`)
          .join(' ');
      } else {
        const rest = { day: null, start: null, end: null, room: null, status: null, title: null };
        const change = { session: session.id, shiftMinutes: Number(late[2]), ...rest };
        turn = [['propose_schedule_changes', { changes: [change], reason: question }]];
      }
    }
    return play(turn, request);
  },
};
