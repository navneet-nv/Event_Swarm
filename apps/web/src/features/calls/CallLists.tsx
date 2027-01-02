import type { Call, CallList, CallResult } from '@elswarm/shared';
import { useState } from 'react';
import { QueryState } from '@/components/QueryState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useCallLists, useCalls, useTalk } from './api';
import { outcomeOf, RESULT_TEXT } from './results';
import { Talk } from './Talk';

const STATUS_TEXT: Record<CallList['status'], string> = {
  calling: 'Calling…',
  finished: 'Finished',
  stopped: 'Stopped',
};

function summary({ counts, results }: CallList): string {
  const number = (...names: Call['status'][]) =>
    names.reduce((sum, name) => sum + (counts[name] ?? 0), 0);
  const all = Object.values(counts).reduce((sum, count) => sum + count, 0);
  const answers = Object.entries(results).map(([name, count]): [number, string] => [
    count,
    RESULT_TEXT[name as CallResult].toLowerCase(),
  ]);
  const rest: [number, string][] = [
    [number('waiting', 'dialing', 'ringing', 'talking'), 'still open'],
    [number('no_answer', 'failed', 'unknown', 'cancelled'), 'not reached'],
  ];
  const parts = [...answers, ...rest]
    .filter(([count]) => count > 0)
    .map(([count, text]) => `${count} ${text}`);
  return [`Talked to ${number('done')} of ${all}`, ...parts].join(', ');
}

function CallRow({ orgId, call }: { orgId: string; call: Call }) {
  const [isOpen, setOpen] = useState(false);
  const { name, note, problem, seconds, status } = call;
  return (
    <li className="space-y-3 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="min-w-40 font-medium">{name}</span>
        <span className="flex-1 text-sm">
          {outcomeOf(call)}
          {note && <span className="block text-muted-foreground">{note}</span>}
          {problem && <span className="block text-muted-foreground">{problem}</span>}
        </span>
        {status === 'done' && (
          <Button
            size="sm"
            variant="outline"
            aria-expanded={isOpen}
            aria-label={`What was said: ${name}`}
            onClick={() => setOpen(!isOpen)}
          >
            What was said{seconds !== null && ` (${seconds} s)`}
          </Button>
        )}
      </div>
      {isOpen && <CallTalkView orgId={orgId} call={call} />}
    </li>
  );
}

function CallTalkView({ orgId, call }: { orgId: string; call: Call }) {
  const talk = useTalk(orgId, call.id);
  return (
    <QueryState query={talk}>
      {({ lines }) => <Talk label={`The call with ${call.name}`} lines={lines} />}
    </QueryState>
  );
}

function Calls({ orgId, list }: { orgId: string; list: CallList }) {
  const calls = useCalls(orgId, list.id, list.status === 'calling');
  return (
    <QueryState query={calls}>
      {(all) => (
        <ul
          aria-label={`Who answered “${list.question || list.say}”`}
          className="divide-y border-t"
        >
          {all.map((call) => (
            <CallRow key={call.id} orgId={orgId} call={call} />
          ))}
        </ul>
      )}
    </QueryState>
  );
}

/** Who was called, and what they said. */
export function CallLists({ orgId, eventId }: { orgId: string; eventId: string }) {
  const lists = useCallLists(orgId, eventId);
  return (
    <QueryState query={lists}>
      {({ pages }) => {
        const all = pages.flatMap(({ data }) => data);
        if (all.length === 0) return <p>Nobody was called yet.</p>;
        return (
          <div className="space-y-4">
            <ul aria-label="Calls" className="space-y-4">
              {all.map((list) => (
                <li key={list.id} className="space-y-3 rounded-lg border p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <span className="min-w-52 flex-1">
                      <span className="block">{list.say}</span>
                      {list.question && <span className="block font-medium">{list.question}</span>}
                      <span className="block text-sm text-muted-foreground">
                        {new Date(list.createdAt).toLocaleString()}. {summary(list)}
                      </span>
                    </span>
                    <Badge variant={list.status === 'calling' ? 'default' : 'secondary'}>
                      {STATUS_TEXT[list.status]}
                    </Badge>
                  </div>
                  <Calls orgId={orgId} list={list} />
                </li>
              ))}
            </ul>
            {lists.hasNextPage && (
              <Button variant="outline" onClick={() => void lists.fetchNextPage()}>
                Show older ones
              </Button>
            )}
          </div>
        );
      }}
    </QueryState>
  );
}
