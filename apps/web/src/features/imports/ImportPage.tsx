import type { Import, ImportStatus } from '@elswarm/shared';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { ConfirmButton } from '@/components/ConfirmButton';
import { QueryState } from '@/components/QueryState';
import { Button } from '@/components/ui/button';
import { useImport, useImportStep } from './api';
import { CheckedRows } from './CheckedRows';
import { MatchColumns } from './MatchColumns';

const BUSY: Partial<Record<ImportStatus, string>> = {
  reading: 'Reading the file…',
  checking: 'Checking every row…',
  applying: 'Importing…',
  undoing: 'Taking it back…',
};

/** "2 people", "1 session" */
const say = (kind: Import['kind'], count: number) => {
  const [one, many] = kind === 'people' ? ['person', 'people'] : ['session', 'sessions'];
  return `${count.toLocaleString('en-GB')} ${count === 1 ? one : many}`;
};

function Result({
  data,
  onUndo,
  isSaving,
}: {
  data: Import;
  onUndo: () => void;
  isSaving: boolean;
}) {
  const { kind, counts, undoUntil, status, kept } = data;
  if (status === 'undone') {
    return (
      <p role="status">
        The import was taken back.
        {kept > 0 && ` ${say(kind, kept)} stayed, because they are in use or were changed since.`}
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <p role="status">
        Done. {say(kind, counts.new)} added{counts.changed > 0 && `, ${counts.changed} changed`}.
        {kind === 'schedule' && ' They are drafts. Publish them in the schedule.'}
      </p>
      {undoUntil && (
        <ConfirmButton
          variant="outline"
          disabled={isSaving}
          question="Take this import back?"
          consequence={
            kind === 'people'
              ? 'The people from this file go again. Who is in a session or was changed since stays.'
              : 'The sessions from this file go again.'
          }
          action="Take it back"
          onConfirm={onUndo}
        >
          Undo (until {new Date(undoUntil).toLocaleString()})
        </ConfirmButton>
      )}
    </div>
  );
}

function Steps({ orgId, data }: { orgId: string; data: Import }) {
  const step = useImportStep(orgId, data.id);
  const [isMatching, setMatching] = useState(false);
  const { id, status, kind, counts, problem } = data;
  const showError = { onError: (error: Error) => toast.error(error.message) };
  const busy = BUSY[status];
  const count = counts.new + counts.changed;

  if (busy) return <p role="status">{busy}</p>;
  if (status === 'failed') return <p role="alert">{problem}</p>;
  return (
    <div className="space-y-6">
      {problem && (
        <p role="alert" className="text-destructive">
          {problem}
        </p>
      )}
      {status === 'matching' || (status === 'checked' && isMatching) ? (
        <MatchColumns
          key={id}
          data={data}
          isSaving={step.isPending}
          onCheck={(body) =>
            step.mutate(
              { step: 'check', body },
              { ...showError, onSuccess: () => setMatching(false) },
            )
          }
        />
      ) : (
        <>
          {status === 'checked' ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                disabled={step.isPending || count === 0}
                onClick={() => step.mutate({ step: 'apply' }, showError)}
              >
                {count === 0 ? 'Nothing to import' : `Import ${say(kind, count)}`}
              </Button>
              <Button variant="outline" onClick={() => setMatching(true)}>
                Choose other columns
              </Button>
            </div>
          ) : (
            <Result
              data={data}
              isSaving={step.isPending}
              onUndo={() => step.mutate({ step: 'undo' }, showError)}
            />
          )}
          <CheckedRows orgId={orgId} data={data} />
        </>
      )}
    </div>
  );
}

export function ImportPage() {
  const { orgId = '', importId = '' } = useParams();
  const found = useImport(orgId, importId);
  return (
    <QueryState query={found}>
      {(data) => {
        const isPeople = data.kind === 'people';
        const back = isPeople
          ? `/app/orgs/${orgId}/people`
          : `/app/orgs/${orgId}/events/${data.eventId ?? ''}`;
        return (
          <div className="space-y-8">
            <div>
              <Link to={back} className="text-sm text-muted-foreground underline">
                {isPeople ? 'Back to people' : 'Back to the schedule'}
              </Link>
              <h1 className="display text-3xl">Import</h1>
              <p className="break-all text-muted-foreground">{data.fileName}</p>
            </div>
            <Steps orgId={orgId} data={data} />
            <p>
              <Link to={`${back}/import`} className="underline">
                Import another file
              </Link>
            </p>
          </div>
        );
      }}
    </QueryState>
  );
}
