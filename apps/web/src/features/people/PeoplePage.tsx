import { can, type Person } from '@elswarm/shared';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { ConfirmButton } from '@/components/ConfirmButton';
import { QueryState } from '@/components/QueryState';
import { TextField } from '@/components/TextField';
import { Button } from '@/components/ui/button';
import { useOrganization } from '@/features/organizations/api';
import { useDebounced } from '@/lib/use-debounced';
import { usePeopleList, usePersonChanges } from './api';
import { PersonForm } from './PersonForm';

type Changes = ReturnType<typeof usePersonChanges>;

function PersonRow({ person, changes }: { person: Person; changes: Changes }) {
  const [isEditing, setEditing] = useState(false);
  const { id, name, email, phone, version } = person;
  if (isEditing) {
    return (
      <li className="p-4">
        <PersonForm
          person={person}
          isSaving={changes.update.isPending}
          error={changes.update.error}
          onSave={(values) =>
            changes.update.mutate(
              { id, version, ...values },
              { onSuccess: () => setEditing(false) },
            )
          }
          onCancel={() => setEditing(false)}
        />
      </li>
    );
  }
  return (
    <li className="flex flex-wrap items-center gap-3 p-4">
      <span className="min-w-52 flex-1">
        <span className="block font-medium">{name}</span>
        <span className="block text-sm break-all text-muted-foreground">
          {[email, phone].filter(Boolean).join(' · ') || 'No contact details'}
        </span>
      </span>
      <Button
        variant="outline"
        size="sm"
        aria-label={`Edit ${name}`}
        onClick={() => {
          changes.update.reset();
          setEditing(true);
        }}
      >
        Edit
      </Button>
      <ConfirmButton
        variant="outline"
        size="sm"
        aria-label={`Delete ${name}`}
        question={`Delete ${name}?`}
        consequence="This cannot be undone. It is refused while they are in a session."
        action="Delete"
        onConfirm={() =>
          changes.remove.mutate(id, { onError: (error) => toast.error(error.message) })
        }
      >
        Delete
      </ConfirmButton>
    </li>
  );
}

function People({ orgId }: { orgId: string }) {
  const [typed, setTyped] = useState('');
  const q = useDebounced(typed.trim());
  const people = usePeopleList(orgId, q);
  const changes = usePersonChanges(orgId);
  return (
    <>
      <section aria-labelledby="new-person" className="space-y-4">
        <h2 id="new-person" className="display text-xl">
          New person
        </h2>
        <PersonForm
          isSaving={changes.add.isPending}
          error={changes.add.error}
          onSave={(values, done) => changes.add.mutate(values, { onSuccess: done })}
        />
      </section>
      <TextField
        label="Search by name or address"
        type="search"
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
      />
      <QueryState query={people}>
        {({ pages }) => {
          const list = pages.flatMap(({ data }) => data);
          if (list.length === 0) return <p>{q ? `Nobody matches “${q}”.` : 'Nobody yet.'}</p>;
          return (
            <>
              <ul className="divide-y rounded-lg border">
                {list.map((person) => (
                  <PersonRow key={person.id} person={person} changes={changes} />
                ))}
              </ul>
              {people.hasNextPage && (
                <Button
                  variant="outline"
                  disabled={people.isFetchingNextPage}
                  onClick={() => void people.fetchNextPage()}
                >
                  Show more
                </Button>
              )}
            </>
          );
        }}
      </QueryState>
    </>
  );
}

export function PeoplePage() {
  const { orgId = '' } = useParams();
  const organization = useOrganization(orgId);
  return (
    <QueryState query={organization}>
      {({ name, role }) => (
        <div className="space-y-8">
          <div>
            <Link to={`/app/orgs/${orgId}`} className="text-sm text-muted-foreground underline">
              {name}
            </Link>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="display text-3xl">People</h1>
              {can(role, 'event:edit') && (
                <Button asChild variant="outline" size="sm">
                  <Link to="import">Import</Link>
                </Button>
              )}
            </div>
            <p className="text-muted-foreground">
              Speakers, hosts, judges and mentors. They do not need an account.
            </p>
          </div>
          {can(role, 'event:edit') ? (
            <People orgId={orgId} />
          ) : (
            <p>Only people who plan events can see contact details.</p>
          )}
        </div>
      )}
    </QueryState>
  );
}
