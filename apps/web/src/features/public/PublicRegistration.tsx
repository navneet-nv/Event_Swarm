import {
  checkAnswers,
  formatPaise,
  NEWS_CONSENT,
  PublicRegistrationSchema,
  RegisteredSchema,
  type PublicRegistration as Offer,
  type Question,
  type Register,
  type Registered,
} from '@elswarm/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { Check } from '@/components/Check';
import { SelectField } from '@/components/SelectField';
import { TextField } from '@/components/TextField';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { useApiClient } from '@/lib/api-client-context';

const STATE_TEXT = { free: '', full: 'All places are taken', closed: 'Not given out any more' };
const NOT_CHOSEN = { value: '', text: 'Please choose' };
const YES_NO = [
  { value: 'yes', text: 'Yes' },
  { value: 'no', text: 'No' },
];

type FieldProps = {
  question: Question;
  value: string;
  error: string | undefined;
  onChange: (value: string) => void;
};
function QuestionField({ question, value, error, onChange }: FieldProps) {
  const label = question.isRequired ? question.label : `${question.label} (optional)`;
  if (question.kind === 'text') {
    return (
      <TextField
        label={label}
        value={value}
        maxLength={1000}
        error={error}
        onChange={({ target }) => onChange(target.value)}
      />
    );
  }
  const options =
    question.kind === 'yes_no'
      ? YES_NO
      : question.options.map((option) => ({ value: option, text: option }));
  return (
    <SelectField
      label={label}
      value={value}
      error={error}
      options={[NOT_CHOSEN, ...options]}
      onChange={({ target }) => onChange(target.value)}
    />
  );
}

function RegistrationForm({ slug, offer }: { slug: string; offer: Offer }) {
  const api = useApiClient();
  const navigate = useNavigate();
  const group = useId();
  const { ticketTypes, questions, canWait } = offer;
  const first = ticketTypes.find(({ state }) => state === 'free') ?? ticketTypes[0];
  const [typeId, setTypeId] = useState(first?.id ?? '');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [wantsNews, setWantsNews] = useState(false);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const chosen = ticketTypes.find(({ id }) => id === typeId);
  const state = chosen?.state ?? 'closed';
  const register = useMutation({
    mutationFn: (body: Register) =>
      api.request(`/public/events/${slug}/registration`, {
        method: 'POST',
        body,
        schema: RegisteredSchema,
      }),
    onSuccess: ({ code }) => {
      if (code) void navigate(`/ticket/${code}`);
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = {
      ...(!name.trim() && { name: 'Write your name' }),
      ...(!/^\S+@\S+\.\S+$/.test(email.trim()) && { email: 'Write your email address' }),
      ...checkAnswers(questions, answers),
    };
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    const body = { ticketTypeId: typeId, name, email: email.trim(), answers, wantsNews };
    register.mutate({ ...body, canWait: state === 'full' });
  };
  if (register.data) return <Done registered={register.data} email={email} />;
  return (
    <form noValidate onSubmit={submit} className="space-y-4">
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Ticket</legend>
        {ticketTypes.map((type) => (
          <Label key={type.id} className="items-start font-normal">
            <input
              type="radio"
              name={group}
              checked={type.id === typeId}
              disabled={type.state === 'closed' || (type.state === 'full' && !canWait)}
              onChange={() => setTypeId(type.id)}
              className="mt-0.5 size-4 shrink-0 accent-primary"
            />
            <span>
              <span className="font-medium">{type.name}</span>
              {type.pricePaise > 0 && ` · ${formatPaise(type.pricePaise)}`}
              {STATE_TEXT[type.state] && (
                <span className="text-muted-foreground"> · {STATE_TEXT[type.state]}</span>
              )}
              {type.description && (
                <span className="block text-muted-foreground">{type.description}</span>
              )}
            </span>
          </Label>
        ))}
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Your name"
          autoComplete="name"
          value={name}
          maxLength={200}
          error={problems['name']}
          onChange={({ target }) => setName(target.value)}
        />
        <TextField
          label="Your email address"
          type="email"
          autoComplete="email"
          value={email}
          maxLength={254}
          error={problems['email']}
          onChange={({ target }) => setEmail(target.value)}
        />
      </div>
      {questions.map((question) => (
        <QuestionField
          key={question.id}
          question={question}
          value={answers[question.id] ?? ''}
          error={problems[question.id]}
          onChange={(value) => setAnswers((all) => ({ ...all, [question.id]: value }))}
        />
      ))}
      <Check label={NEWS_CONSENT} checked={wantsNews} onChange={setWantsNews} />
      {register.error && (
        <p role="alert" className="text-destructive">
          {register.error.message}
        </p>
      )}
      <Button
        type="submit"
        disabled={register.isPending || state === 'closed' || (state === 'full' && !canWait)}
      >
        {state === 'full' && canWait
          ? 'Wait for a place'
          : chosen && chosen.pricePaise > 0
            ? 'Continue to payment'
            : 'Get my ticket'}
      </Button>
      <p className="text-sm text-muted-foreground">
        The organisers see what you write here and tell you about changes at the event.
      </p>
    </form>
  );
}

function Done({ registered, email }: { registered: Registered; email: string }) {
  return (
    <p role="status" className="text-lg">
      {registered.status === 'waiting'
        ? `You are on the waiting list. We write to ${email} as soon as a place is free.`
        : `Look into your inbox: we have sent a link to ${email}. Your place is certain when you have opened it and confirmed.`}
    </p>
  );
}

/** Registering on the page of an event. Not there while the organisers give out no tickets. */
export function PublicRegistration({ slug }: { slug: string }) {
  const api = useApiClient();
  const [isOpen, setOpen] = useState(false);
  const offer = useQuery({
    queryKey: ['public', slug, 'registration'],
    queryFn: ({ signal }) =>
      api.request(`/public/events/${slug}/registration`, {
        schema: PublicRegistrationSchema,
        signal,
      }),
  });
  if (!offer.data || offer.data.ticketTypes.length === 0) return null;
  return (
    <section aria-labelledby="registration" className="space-y-4 rounded-lg border p-4 md:p-6">
      <h2 id="registration" className="display text-2xl">
        Be there
      </h2>
      {isOpen ? (
        <RegistrationForm slug={slug} offer={offer.data} />
      ) : (
        <Button size="lg" onClick={() => setOpen(true)}>
          Register
        </Button>
      )}
    </section>
  );
}
