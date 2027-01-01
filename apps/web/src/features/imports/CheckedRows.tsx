import { ROW_STATES, type Import, type RowState } from '@elswarm/shared';
import { useState } from 'react';
import { toast } from 'sonner';
import { QueryState } from '@/components/QueryState';
import { Button } from '@/components/ui/button';
import { download, toCsv } from '@/lib/csv';
import { useBrokenRows, useImportRows } from './api';

const STATE_TEXT: Record<RowState, { name: string; what: string }> = {
  new: { name: 'New', what: 'These will be added.' },
  changed: { name: 'Changed', what: 'These are here already and will be changed.' },
  same: { name: 'Same', what: 'These are here already. Nothing happens to them.' },
  duplicate: { name: 'Twice in the file', what: 'Only the first one of each is used.' },
  broken: { name: 'Broken', what: 'These are left out. Correct them and import them again.' },
};

/** Every row with what it would do, or what it did. */
export function CheckedRows({ orgId, data }: { orgId: string; data: Import }) {
  const { counts, header } = data;
  const filled = ROW_STATES.filter((state) => counts[state] > 0);
  const [chosen, setChosen] = useState<RowState | null>(null);
  // Problems first: nobody looks for them behind a button
  const state = chosen ?? (counts.broken > 0 ? 'broken' : (filled[0] ?? 'new'));
  const rows = useImportRows(orgId, data, state);
  const broken = useBrokenRows(orgId, data.id);
  const save = () =>
    broken.mutate(undefined, {
      onSuccess: (list) =>
        download(
          'rows-to-correct.csv',
          toCsv([
            [...header, 'What is wrong'],
            ...list.map(({ cells, reason }) => [...cells, reason ?? '']),
          ]),
        ),
      onError: (error) => toast.error(error.message),
    });
  return (
    <section aria-label="Rows" className="space-y-3">
      <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
        {filled.map((name) => (
          <Button
            key={name}
            size="sm"
            variant={name === state ? 'default' : 'outline'}
            aria-pressed={name === state}
            onClick={() => setChosen(name)}
          >
            {STATE_TEXT[name].name}: {counts[name]}
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p>{STATE_TEXT[state].what}</p>
        {state === 'broken' && counts.broken > 0 && (
          <Button size="sm" variant="outline" disabled={broken.isPending} onClick={save}>
            Download these rows
          </Button>
        )}
      </div>
      <QueryState query={rows}>
        {({ pages }) => (
          <>
            {/* A wide table scrolls by itself; the keyboard has to be able to do that too */}
            <div
              tabIndex={0}
              role="region"
              aria-label="Table of rows"
              className="overflow-x-auto rounded-lg border"
            >
              <table className="w-full text-left text-sm">
                <thead className="border-b bg-muted">
                  <tr>
                    <th scope="col" className="p-2">
                      Row
                    </th>
                    {(state === 'broken' || state === 'changed' || state === 'duplicate') && (
                      <th scope="col" className="p-2">
                        {state === 'changed' ? 'Change' : 'Why'}
                      </th>
                    )}
                    {header.map((title, number) => (
                      <th key={number} scope="col" className="p-2 whitespace-nowrap">
                        {title}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {pages
                    .flatMap(({ data: list }) => list)
                    .map(({ id, number, cells, reason }) => (
                      <tr key={id}>
                        <th scope="row" className="p-2 font-normal text-muted-foreground">
                          {number}
                        </th>
                        {(state === 'broken' || state === 'changed' || state === 'duplicate') && (
                          <td className="min-w-52 p-2">{reason}</td>
                        )}
                        {cells.map((cell, n) => (
                          <td key={n} className="max-w-72 truncate p-2">
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            {rows.hasNextPage && (
              <Button
                variant="outline"
                disabled={rows.isFetchingNextPage}
                onClick={() => void rows.fetchNextPage()}
              >
                Show more
              </Button>
            )}
          </>
        )}
      </QueryState>
    </section>
  );
}
