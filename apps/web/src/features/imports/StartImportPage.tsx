import { can, fileTypeOf, IMPORT_FIELDS, MAX_FILE_BYTES, type ImportKind } from '@elswarm/shared';
import { useId, useState, type ChangeEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { QueryState } from '@/components/QueryState';
import { Label } from '@/components/ui/label';
import { useOrganization } from '@/features/organizations/api';
import { useStartImport } from './api';

const TITLES: Record<ImportKind, string> = {
  people: 'Import people',
  schedule: 'Import a schedule',
};

/** The same two things the API checks first, so that nobody waits for an upload that cannot work. */
function problemOf({ name, size }: File): string | null {
  const type = fileTypeOf(name);
  if (type !== 'csv' && type !== 'xlsx') return 'Choose a CSV or Excel (.xlsx) file.';
  if (size > MAX_FILE_BYTES) return 'This file is larger than 10 MB.';
  return size === 0 ? 'This file is empty.' : null;
}

function FileForm({
  orgId,
  kind,
  eventId,
}: {
  orgId: string;
  kind: ImportKind;
  eventId: string | null;
}) {
  const id = useId();
  const [problem, setProblem] = useState<string | null>(null);
  const start = useStartImport(orgId);
  const navigate = useNavigate();
  const fields = IMPORT_FIELDS[kind];
  const needed = fields.filter(({ isNeeded }) => isNeeded).map(({ label }) => label);
  const others = fields.filter(({ isNeeded }) => !isNeeded).map(({ label }) => label);

  const choose = (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;
    const wrong = problemOf(file);
    setProblem(wrong);
    start.reset();
    if (wrong) return;
    start.mutate(
      { file, kind, eventId },
      {
        onSuccess: (created) =>
          void navigate(`/app/orgs/${orgId}/imports/${created.id}`, { replace: true }),
        // The same file can be chosen again after it was corrected
        onError: () => (input.value = ''),
      },
    );
  };
  const error = problem ?? start.error?.message;
  return (
    <div className="space-y-4">
      <p>
        The first row has the names of the columns. Needed: {needed.join(', ')}. Optional:{' '}
        {others.join(', ')}. Nothing is saved before you have seen every row.
      </p>
      <div>
        <Label htmlFor={id} className="mb-1.5">
          CSV or Excel file, up to 10 MB
        </Label>
        <input
          id={id}
          type="file"
          accept=".csv,.xlsx"
          disabled={start.isPending}
          aria-invalid={!!error}
          {...(error && { 'aria-describedby': `${id}-error` })}
          onChange={choose}
          className="block w-full rounded-lg border border-input p-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1.5"
        />
      </div>
      {start.isPending && <p role="status">Sending and checking the file…</p>}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/** For people, or for a schedule when the address names an event. */
export function StartImportPage() {
  const { orgId = '', eventId = null } = useParams();
  const organization = useOrganization(orgId);
  const kind = eventId ? 'schedule' : 'people';
  const back = eventId
    ? { to: `/app/orgs/${orgId}/events/${eventId}`, text: 'Back to the schedule' }
    : { to: `/app/orgs/${orgId}/people`, text: 'Back to people' };
  return (
    <QueryState query={organization}>
      {({ role }) => (
        <div className="space-y-8">
          <div>
            <Link to={back.to} className="text-sm text-muted-foreground underline">
              {back.text}
            </Link>
            <h1 className="display text-3xl">{TITLES[kind]}</h1>
          </div>
          {can(role, 'event:edit') ? (
            <FileForm orgId={orgId} kind={kind} eventId={eventId} />
          ) : (
            <p>Only people who plan events can import.</p>
          )}
        </div>
      )}
    </QueryState>
  );
}
