import { formatPaise, parseRupees, PriceSchema, type TicketType } from '@elswarm/shared';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { ConfirmButton } from '@/components/ConfirmButton';
import { QueryState } from '@/components/QueryState';
import { TextField } from '@/components/TextField';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useTicketTypeChanges, useTicketTypes } from './api';

type Ids = { orgId: string; eventId: string };
type Changes = ReturnType<typeof useTicketTypeChanges>;
const showError = { onError: (error: Error) => toast.error(error.message) };

const places = ({ limit, taken, waiting, pricePaise }: TicketType) =>
  [
    ...(pricePaise > 0 ? [formatPaise(pricePaise)] : []),
    limit === null ? `${taken} given out, no limit` : `${taken} of ${limit} given out`,
    ...(waiting > 0 ? [`${waiting} waiting`] : []),
  ].join(', ');

type FormProps = {
  type?: TicketType;
  button: string;
  isSaving: boolean;
  error: Error | null;
  onSave: (
    values: { name: string; description: string; limit: number | null; pricePaise: number },
    done: () => void,
  ) => void;
  onCancel?: () => void;
};
function TypeForm({ type, button, isSaving, error, onSave, onCancel }: FormProps) {
  const [name, setName] = useState(type?.name ?? '');
  const [description, setDescription] = useState(type?.description ?? '');
  const [limit, setLimit] = useState(type?.limit?.toString() ?? '');
  const [price, setPrice] = useState(type?.pricePaise ? String(type.pricePaise / 100) : '');
  const isNumber = /^([1-9]\d{0,4})?$/.test(limit.trim());
  const pricePaise = price.trim() ? parseRupees(price) : 0;
  const isPrice = PriceSchema.safeParse(pricePaise).success;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const values = { name, description, limit: limit.trim() ? Number(limit) : null };
    onSave({ ...values, pricePaise: pricePaise ?? 0 }, () => {
      setName('');
      setDescription('');
      setLimit('');
      setPrice('');
    });
  };
  return (
    <form noValidate onSubmit={submit} className="space-y-3">
      <div className="grid gap-4 sm:grid-cols-[2fr_1fr_1fr]">
        <TextField
          label="Name of the ticket"
          placeholder="Visitor"
          value={name}
          maxLength={100}
          onChange={({ target }) => setName(target.value)}
        />
        <TextField
          label="Places"
          placeholder="No limit"
          inputMode="numeric"
          value={limit}
          error={isNumber ? undefined : 'Use a whole number, or leave it empty'}
          onChange={({ target }) => setLimit(target.value)}
        />
        <TextField
          label="Price in ₹"
          placeholder="Free"
          inputMode="decimal"
          value={price}
          error={isPrice ? undefined : 'Use an amount like 299 or 299.50'}
          onChange={({ target }) => setPrice(target.value)}
        />
        <TextField
          label="What it is for (optional)"
          className="sm:col-span-3"
          value={description}
          maxLength={500}
          onChange={({ target }) => setDescription(target.value)}
        />
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error.message}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          type="submit"
          variant="outline"
          disabled={!name.trim() || !isNumber || !isPrice || isSaving}
        >
          {button}
        </Button>
        {onCancel && (
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

function TypeRow({ type, changes }: { type: TicketType; changes: Changes }) {
  const [isEditing, setEditing] = useState(false);
  const { id, name, description, isOpen, version } = type;
  const { update, remove } = changes;
  if (isEditing) {
    return (
      <li className="p-4">
        <TypeForm
          type={type}
          button="Save ticket"
          isSaving={update.isPending}
          error={update.error}
          onSave={(values) =>
            update.mutate({ id, version, ...values }, { onSuccess: () => setEditing(false) })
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
        {description && <span className="block text-sm">{description}</span>}
        <span className="block text-sm text-muted-foreground">{places(type)}</span>
      </span>
      <Badge variant={isOpen ? 'default' : 'secondary'}>{isOpen ? 'open' : 'closed'}</Badge>
      <span className="flex gap-2">
        <Button
          size="sm"
          variant="outline"
          aria-label={`Edit: ${name}`}
          onClick={() => {
            update.reset();
            setEditing(true);
          }}
        >
          Edit
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={update.isPending}
          aria-label={`${isOpen ? 'Close' : 'Open'}: ${name}`}
          onClick={() => update.mutate({ id, version, isOpen: !isOpen }, showError)}
        >
          {isOpen ? 'Close' : 'Open'}
        </Button>
        {type.taken === 0 && (
          <ConfirmButton
            size="sm"
            variant="outline"
            aria-label={`Delete: ${name}`}
            question={`Delete the ticket “${name}”?`}
            consequence="Nobody can choose it any more."
            action="Delete"
            onConfirm={() => remove.mutate(id, showError)}
          >
            Delete
          </ConfirmButton>
        )}
      </span>
    </li>
  );
}

/** Which tickets there are, and how many are left. */
export function TicketTypes({ orgId, eventId }: Ids) {
  const types = useTicketTypes(orgId, eventId);
  const changes = useTicketTypeChanges(orgId, eventId);
  return (
    <div className="space-y-4">
      <QueryState query={types}>
        {(list) =>
          list.length === 0 ? (
            <p>There are no tickets yet, so nobody can register.</p>
          ) : (
            <ul aria-label="Kinds of tickets" className="divide-y rounded-lg border">
              {list.map((type) => (
                <TypeRow key={type.id} type={type} changes={changes} />
              ))}
            </ul>
          )
        }
      </QueryState>
      <TypeForm
        button="Add ticket"
        isSaving={changes.add.isPending}
        error={changes.add.error}
        onSave={(values, done) => changes.add.mutate(values, { onSuccess: done })}
      />
    </div>
  );
}
