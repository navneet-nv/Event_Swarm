import type { AccessKey, CreatedAccessKey } from '@elswarm/shared';
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { ConfirmButton } from '@/components/ConfirmButton';
import { QueryState } from '@/components/QueryState';
import { TextField } from '@/components/TextField';
import { Button } from '@/components/ui/button';
import { useApiClient } from '@/lib/api-client-context';
import { useAccessKeyChanges, useAccessKeys } from './api';

const day = (iso: string) => new Date(iso).toLocaleDateString();

function CopyField({ label, value }: { label: string; value: string }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success('Copied');
    } catch {
      toast.error('The browser did not allow it. Please select the text and copy it.');
    }
  };
  return (
    <div className="flex items-end gap-2">
      <TextField
        label={label}
        className="flex-1"
        readOnly
        value={value}
        onFocus={(event) => event.target.select()}
      />
      <Button variant="outline" aria-label={`Copy: ${label}`} onClick={() => void copy()}>
        Copy
      </Button>
    </div>
  );
}

function NewKey({ created, address }: { created: CreatedAccessKey; address: string }) {
  return (
    <div role="status" className="space-y-4 rounded-lg border border-primary p-4">
      <p>
        <strong>This key is shown only now.</strong> Put it into the other app, and nowhere else.
        Whoever has it can read this event and prepare changes in your name.
      </p>
      <CopyField label="Address of the MCP server" value={address} />
      <CopyField label="Access key" value={created.key} />
      <p className="text-sm text-muted-foreground">
        The app sends it as “Authorization: Bearer” with this key. Ask it, for example, what is on
        in Hall A.
      </p>
    </div>
  );
}

function KeyRow({ data, onRemove }: { data: AccessKey; onRemove: () => void }) {
  const { name, expiresAt, lastUsedAt } = data;
  return (
    <li className="flex flex-wrap items-center gap-3 p-4">
      <span className="min-w-52 flex-1">
        <span className="block font-medium">{name}</span>
        <span className="block text-sm text-muted-foreground">
          {lastUsedAt ? `Last used on ${day(lastUsedAt)}` : 'Not used yet'}. Ends on{' '}
          {day(expiresAt)}
        </span>
      </span>
      <ConfirmButton
        variant="outline"
        size="sm"
        aria-label={`Take back: ${name}`}
        question={`Take the key for ${name} back?`}
        consequence="The app loses its access at once. What it has prepared stays in the approvals."
        action="Take it back"
        onConfirm={onRemove}
      >
        Take back
      </ConfirmButton>
    </li>
  );
}

/** Keys for other AI apps that speak MCP. */
export function ConnectPage() {
  const { orgId = '', eventId = '' } = useParams();
  const api = useApiClient();
  const keys = useAccessKeys(orgId, eventId);
  const { create, remove } = useAccessKeyChanges(orgId, eventId);
  const [name, setName] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate(name, { onSuccess: () => setName('') });
  };
  return (
    <div className="space-y-8">
      <div>
        <Link to="../assistant" relative="path" className="text-sm text-muted-foreground underline">
          Assistant
        </Link>
        <h1 className="display text-3xl">Connect another AI app</h1>
        <p className="text-muted-foreground">
          An app that can use MCP servers gets the same tools as our assistant: it reads this event
          and prepares changes. Only a person can approve them, here in EL Swarm.
        </p>
      </div>
      {create.data && <NewKey created={create.data} address={api.address('/mcp')} />}
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
        <TextField
          label="Which app is the key for?"
          className="min-w-52 flex-1"
          value={name}
          maxLength={60}
          autoComplete="off"
          error={create.error?.message}
          onChange={(event) => setName(event.target.value)}
        />
        <Button type="submit" disabled={!name.trim() || create.isPending}>
          Make a key
        </Button>
      </form>
      <QueryState query={keys}>
        {(list) =>
          list.length === 0 ? (
            <p>No app is connected.</p>
          ) : (
            <ul aria-label="Access keys" className="divide-y rounded-lg border">
              {list.map((data) => (
                <KeyRow
                  key={data.id}
                  data={data}
                  onRemove={() => {
                    if (create.data?.id === data.id) create.reset();
                    remove.mutate(data.id, { onError: (error) => toast.error(error.message) });
                  }}
                />
              ))}
            </ul>
          )
        }
      </QueryState>
    </div>
  );
}
