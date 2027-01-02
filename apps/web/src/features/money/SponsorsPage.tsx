import {
  can,
  formatPaise,
  parseRupees,
  SPONSOR_STAGES,
  type Sponsor,
  type SponsorPromise,
  type SponsorStage,
} from '@elswarm/shared';
import { useState, type FormEvent } from 'react';
import { useParams } from 'react-router';
import { toast } from 'sonner';
import { Check } from '@/components/Check';
import { ConfirmButton } from '@/components/ConfirmButton';
import { CopyField } from '@/components/CopyField';
import { QueryState } from '@/components/QueryState';
import { SelectField } from '@/components/SelectField';
import { TextArea } from '@/components/TextArea';
import { TextField } from '@/components/TextField';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useOrganization } from '@/features/organizations/api';
import { useSponsors, type Ids } from './api';

const STAGES: Record<SponsorStage, string> = {
  idea: 'An idea',
  contacted: 'Written to',
  talking: 'Talking',
  agreed: 'Agreed',
  paid: 'Paid',
  declined: 'Said no',
};
const showError = { onError: (error: Error) => toast.error(error.message) };
type Changes = ReturnType<typeof useSponsors>;

type PromisesProps = {
  value: SponsorPromise[];
  onChange: (value: SponsorPromise[]) => void;
  send: Changes['send'];
};
function Promises({ value, onChange, send }: PromisesProps) {
  const [sending, setSending] = useState<string | null>(null);
  const change = (id: string, changes: Partial<SponsorPromise>) =>
    onChange(value.map((one) => (one.id === id ? { ...one, ...changes } : one)));
  const attach = async (id: string, file: File | undefined) => {
    if (!file) return;
    setSending(id);
    try {
      change(id, { proofId: await send(file) });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The photo could not be sent.');
    } finally {
      setSending(null);
    }
  };
  return (
    <fieldset className="space-y-3">
      <legend className="font-medium">What we have promised</legend>
      {value.map(({ id, text, dueOn, isDone, proofId }, at) => (
        <div key={id} className="space-y-2 rounded-md border p-3">
          <div className="flex flex-wrap items-end gap-2">
            <TextField
              label={`Promise ${at + 1}`}
              className="min-w-48 flex-1"
              value={text}
              maxLength={300}
              onChange={({ target }) => change(id, { text: target.value })}
            />
            <TextField
              label="Until"
              type="date"
              value={dueOn ?? ''}
              onChange={({ target }) => change(id, { dueOn: target.value || null })}
            />
            <Button
              type="button"
              variant="ghost"
              aria-label={`Remove promise ${at + 1}`}
              onClick={() => onChange(value.filter((one) => one.id !== id))}
            >
              Remove
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <Check
              label="Done"
              checked={isDone}
              onChange={(checked) => change(id, { isDone: checked })}
            />
            <label className="flex cursor-pointer items-center gap-2 underline has-focus-visible:ring-2">
              {sending === id ? 'Sending…' : proofId ? 'Another photo as proof' : 'Photo as proof'}
              <input
                type="file"
                aria-label={`Photo for promise ${at + 1}`}
                accept="image/jpeg,image/png"
                className="sr-only"
                disabled={sending !== null}
                onClick={(event) => (event.currentTarget.value = '')}
                onChange={({ target }) => void attach(id, target.files?.[0])}
              />
            </label>
            {proofId && <span>There is a photo. The sponsor sees it on their page.</span>}
          </div>
        </div>
      ))}
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={value.length >= 50}
        onClick={() =>
          onChange([
            ...value,
            { id: crypto.randomUUID(), text: '', dueOn: null, isDone: false, proofId: null },
          ])
        }
      >
        Add a promise
      </Button>
    </fieldset>
  );
}

function SponsorForm({ sponsor, changes }: { sponsor: Sponsor; changes: Changes }) {
  const { id, version } = sponsor;
  const [value, setValue] = useState(sponsor);
  const [amount, setAmount] = useState(String(sponsor.amountPaise / 100));
  const amountPaise = parseRupees(amount);
  const set = (next: Partial<Sponsor>) => setValue((now) => ({ ...now, ...next }));
  const { update, remove } = changes;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (amountPaise === null) return;
    const { name, stage, contact, note, promises } = value;
    update.mutate(
      { id, version, name, stage, amountPaise, contact, note, promises },
      { ...showError, onSuccess: () => toast.success('Saved') },
    );
  };
  return (
    <form onSubmit={submit} className="space-y-4 border-t pt-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Name"
          value={value.name}
          maxLength={200}
          onChange={({ target }) => set({ name: target.value })}
        />
        <SelectField
          label="Where we are"
          value={value.stage}
          options={SPONSOR_STAGES.map((stage) => ({ value: stage, text: STAGES[stage] }))}
          onChange={({ target }) => set({ stage: target.value as SponsorStage })}
        />
        <TextField
          label="Amount in ₹"
          inputMode="decimal"
          value={amount}
          onChange={({ target }) => setAmount(target.value)}
        />
        <TextField
          label="Who to talk to, and how"
          value={value.contact}
          maxLength={300}
          onChange={({ target }) => set({ contact: target.value })}
        />
      </div>
      <TextArea
        label="Note"
        hint="Only for the team."
        rows={2}
        value={value.note}
        maxLength={2000}
        onChange={({ target }) => set({ note: target.value })}
      />
      <Promises
        value={value.promises}
        onChange={(promises) => set({ promises })}
        send={changes.send}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          disabled={
            !value.name.trim() ||
            amountPaise === null ||
            value.promises.some(({ text }) => !text.trim()) ||
            update.isPending
          }
        >
          Save
        </Button>
        {sponsor.stage !== 'paid' && (
          <ConfirmButton
            variant="outline"
            question={`Remove ${sponsor.name}?`}
            consequence="With everything that is written down here. Their page closes."
            action="Remove"
            onConfirm={() => remove.mutate(id, showError)}
          >
            Remove
          </ConfirmButton>
        )}
      </div>
    </form>
  );
}

function TheirPage({ sponsor, changes }: { sponsor: Sponsor; changes: Changes }) {
  const { openPage, closePage } = changes;
  const { id, name, hasPage } = sponsor;
  const key = openPage.variables === id ? openPage.data?.key : undefined;
  return (
    <div className="space-y-2 border-t pt-4 text-sm">
      <p>
        {name} can have a page of their own, with what was promised and what is done. They see
        nothing else, and no other sponsor.
      </p>
      {key && (
        <>
          <CopyField
            label={`Address of the page for ${name}`}
            value={`${window.location.origin}/sponsor#${key}`}
          />
          <p>It is shown only now. Send it to them yourself.</p>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => openPage.mutate(id, showError)}>
          {hasPage ? 'Make a new address' : 'Make the page'}
        </Button>
        {hasPage && (
          <Button size="sm" variant="outline" onClick={() => closePage.mutate(id, showError)}>
            Close the page
          </Button>
        )}
      </div>
    </div>
  );
}

function Row({ sponsor, changes }: { sponsor: Sponsor; changes: Changes }) {
  const { id, version, name, stage, amountPaise, promises } = sponsor;
  const done = promises.filter(({ isDone }) => isDone).length;
  return (
    <li>
      <details className="p-4">
        <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-3">
          <span className="min-w-0">
            <span className="block font-medium wrap-anywhere">{name}</span>
            <span className="text-sm text-muted-foreground">
              {formatPaise(amountPaise)}
              {promises.length > 0 && ` · ${done} of ${promises.length} promises kept`}
            </span>
          </span>
          <Badge variant={stage === 'paid' ? 'default' : 'secondary'}>{STAGES[stage]}</Badge>
        </summary>
        <div className="mt-4 space-y-4">
          <SponsorForm key={`${id}:${version}`} sponsor={sponsor} changes={changes} />
          <TheirPage sponsor={sponsor} changes={changes} />
        </div>
      </details>
    </li>
  );
}

function Sections({ ids }: { ids: Ids }) {
  const changes = useSponsors(ids);
  const { sponsors, add } = changes;
  const [name, setName] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    add.mutate({ name }, { ...showError, onSuccess: () => setName('') });
  };
  return (
    <>
      <form onSubmit={submit} className="flex items-end gap-2">
        <TextField
          label="Add a sponsor"
          placeholder="Name of the company"
          className="flex-1"
          value={name}
          maxLength={200}
          onChange={({ target }) => setName(target.value)}
        />
        <Button type="submit" disabled={!name.trim() || add.isPending}>
          Add
        </Button>
      </form>
      <QueryState query={sponsors}>
        {(list) =>
          list.length === 0 ? (
            <p>No sponsors yet.</p>
          ) : (
            <ul aria-label="Sponsors" className="divide-y rounded-lg border">
              {list.map((sponsor) => (
                <Row key={sponsor.id} sponsor={sponsor} changes={changes} />
              ))}
            </ul>
          )
        }
      </QueryState>
    </>
  );
}

export function SponsorsPage() {
  const { orgId = '', eventId = '' } = useParams();
  const organization = useOrganization(orgId);
  return (
    <QueryState query={organization}>
      {({ role }) => (
        <div className="space-y-8">
          <h1 className="display text-3xl">Sponsors</h1>
          {can(role, 'money:view') ? (
            <Sections ids={{ orgId, eventId }} />
          ) : (
            <p>Only people who plan events, and finance, can see this.</p>
          )}
        </div>
      )}
    </QueryState>
  );
}
