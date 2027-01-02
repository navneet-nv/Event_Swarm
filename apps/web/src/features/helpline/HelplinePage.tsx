import { can, type Article, type Helpline, type OpenQuestion } from '@elswarm/shared';
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { Check } from '@/components/Check';
import { ConfirmButton } from '@/components/ConfirmButton';
import { CopyField } from '@/components/CopyField';
import { QueryState } from '@/components/QueryState';
import { TextArea } from '@/components/TextArea';
import { TextField } from '@/components/TextField';
import { Button } from '@/components/ui/button';
import { useAiStatus } from '@/features/assistant/api';
import { useSchedule } from '@/features/events/api';
import { useOrganization } from '@/features/organizations/api';
import {
  useArticleChanges,
  useArticles,
  useHelpline,
  useHelplinePhone,
  useOpenQuestions,
  useSaveHelpline,
} from './api';

type Ids = { orgId: string; eventId: string };
type Changes = ReturnType<typeof useArticleChanges>;
const showError = { onError: (error: Error) => toast.error(error.message) };

/** How the helpline presents itself. What it may do is fixed, and not a setting. */
function SetupForm({ orgId, eventId, saved }: Ids & { saved: Helpline }) {
  const save = useSaveHelpline(orgId, eventId);
  const [values, setValues] = useState(saved);
  const set = (changes: Partial<Helpline>) => setValues((now) => ({ ...now, ...changes }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate(values, { ...showError, onSuccess: () => toast.success('Saved') });
  };
  const isSame = JSON.stringify(values) === JSON.stringify(saved);
  return (
    <form onSubmit={submit} className="space-y-4">
      <Check
        label="Visitors can ask the helpline"
        checked={values.isOn}
        onChange={(isOn) => set({ isOn })}
      />
      <Check
        label="They can also talk to it"
        checked={values.hasVoice}
        onChange={(hasVoice) => set({ hasVoice })}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Its name"
          value={values.name}
          maxLength={40}
          required
          onChange={(event) => set({ name: event.target.value })}
        />
        <TextField
          label="How it should sound (optional)"
          value={values.style}
          maxLength={300}
          placeholder="Short and cheerful"
          onChange={(event) => set({ style: event.target.value })}
        />
        <TextField
          label="What it says first"
          className="sm:col-span-2"
          value={values.greeting}
          maxLength={300}
          required
          onChange={(event) => set({ greeting: event.target.value })}
        />
      </div>
      <Button type="submit" disabled={isSame || save.isPending}>
        Save
      </Button>
    </form>
  );
}

type ArticleFormProps = {
  title?: string;
  text?: string;
  button: string;
  isSaving: boolean;
  onSave: (values: { title: string; text: string }, done: () => void) => void;
  onCancel?: () => void;
};

function ArticleForm({ button, isSaving, onSave, onCancel, ...start }: ArticleFormProps) {
  const [title, setTitle] = useState(start.title ?? '');
  const [text, setText] = useState(start.text ?? '');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSave({ title, text }, () => {
      setTitle('');
      setText('');
    });
  };
  return (
    <form onSubmit={submit} className="space-y-3">
      <TextField
        label="Question or title"
        value={title}
        maxLength={200}
        onChange={(event) => setTitle(event.target.value)}
      />
      <TextArea
        label="Answer"
        value={text}
        maxLength={10_000}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="flex gap-2">
        <Button type="submit" disabled={!title.trim() || !text.trim() || isSaving}>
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

function QuestionRow({ question, changes }: { question: OpenQuestion; changes: Changes }) {
  const [isAnswering, setAnswering] = useState(false);
  const { id, text, count } = question;
  return (
    <li className="space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="min-w-52 flex-1">
          <span className="block font-medium break-words">{text}</span>
          <span className="block text-sm text-muted-foreground">
            {count === 1 ? 'Asked once' : `Asked ${count} times`}
          </span>
        </span>
        {!isAnswering && (
          <>
            <Button size="sm" aria-label={`Answer: ${text}`} onClick={() => setAnswering(true)}>
              Answer
            </Button>
            <Button
              size="sm"
              variant="outline"
              aria-label={`Put away: ${text}`}
              onClick={() => changes.remove.mutate({ questionId: id }, showError)}
            >
              Put away
            </Button>
          </>
        )}
      </div>
      {isAnswering && (
        <ArticleForm
          title={text}
          button="Save answer"
          isSaving={changes.save.isPending}
          onSave={(values) => changes.save.mutate({ ...values, questionId: id }, showError)}
          onCancel={() => setAnswering(false)}
        />
      )}
    </li>
  );
}

function ArticleRow({ article, changes }: { article: Article; changes: Changes }) {
  const [isEditing, setEditing] = useState(false);
  const { id, title, text } = article;
  if (isEditing) {
    return (
      <li className="p-4">
        <ArticleForm
          title={title}
          text={text}
          button="Save article"
          isSaving={changes.save.isPending}
          onSave={(values) =>
            changes.save.mutate(
              { ...values, article },
              { ...showError, onSuccess: () => setEditing(false) },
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
        <span className="block font-medium">{title}</span>
        <span className="line-clamp-2 text-sm text-muted-foreground">{text}</span>
      </span>
      <Button
        size="sm"
        variant="outline"
        aria-label={`Edit: ${title}`}
        onClick={() => setEditing(true)}
      >
        Edit
      </Button>
      <ConfirmButton
        size="sm"
        variant="outline"
        aria-label={`Delete: ${title}`}
        question={`Delete “${title}”?`}
        consequence="The helpline will not know this any more."
        action="Delete"
        onConfirm={() => changes.remove.mutate({ articleId: id }, showError)}
      >
        Delete
      </ConfirmButton>
    </li>
  );
}

function Knowledge({ orgId, eventId }: Ids) {
  const articles = useArticles(orgId, eventId);
  const questions = useOpenQuestions(orgId, eventId);
  const changes = useArticleChanges(orgId, eventId);
  return (
    <>
      <section aria-labelledby="open" className="space-y-3">
        <h2 id="open" className="display text-xl">
          What it could not answer
        </h2>
        <QueryState query={questions}>
          {(list) =>
            list.length === 0 ? (
              <p>No open questions.</p>
            ) : (
              <ul className="divide-y rounded-lg border">
                {list.map((question) => (
                  <QuestionRow key={question.id} question={question} changes={changes} />
                ))}
              </ul>
            )
          }
        </QueryState>
      </section>
      <section aria-labelledby="articles" className="space-y-4">
        <div>
          <h2 id="articles" className="display text-xl">
            What it knows
          </h2>
          <p className="text-muted-foreground">
            It always knows the public schedule. Write down the rest: the way there, food, Wi-Fi,
            rules. Everything here can be told to everybody.
          </p>
        </div>
        <QueryState query={articles}>
          {(list) =>
            list.length > 0 && (
              <ul className="divide-y rounded-lg border">
                {list.map((article) => (
                  <ArticleRow key={article.id} article={article} changes={changes} />
                ))}
              </ul>
            )
          }
        </QueryState>
        <ArticleForm
          button="Add"
          isSaving={changes.save.isPending}
          onSave={(values, done) => changes.save.mutate(values, { ...showError, onSuccess: done })}
        />
      </section>
    </>
  );
}

/** For visitors without a smartphone, and for everybody who would rather call. */
function PhoneNumber({ orgId, eventId }: Ids) {
  const [isOpen, setOpen] = useState(false);
  const phone = useHelplinePhone(orgId, eventId, isOpen);
  return (
    <section aria-labelledby="phone" className="space-y-3">
      <h2 id="phone" className="display text-xl">
        A phone number for it
      </h2>
      <p className="text-muted-foreground">
        Visitors can call the helpline and talk to it, also from an old phone. You need a number at
        Twilio.
      </p>
      {!isOpen ? (
        <Button variant="outline" onClick={() => setOpen(true)}>
          Connect a number
        </Button>
      ) : (
        <QueryState query={phone}>
          {({ address }) =>
            address ? (
              <ol className="list-decimal space-y-3 pl-5">
                <li>Buy a number at Twilio that can take voice calls, or use one that you have.</li>
                <li>
                  Open the settings of the number. Under “A call comes in”, choose “Webhook”, and
                  put this address there:
                  <div className="mt-2">
                    <CopyField label="Address for the phone number" value={address} />
                  </div>
                </li>
                <li>
                  Call the number. The helpline has to be switched on, with talking, and the event
                  has to be published. We do not keep the numbers of those who call.
                </li>
              </ol>
            ) : (
              <p>No voice is connected to this server, so nobody could be talked to.</p>
            )
          }
        </QueryState>
      )}
    </section>
  );
}

/** Where organisers give the helpline a name and teach it what visitors ask. */
export function HelplinePage() {
  const { orgId = '', eventId = '' } = useParams();
  const organization = useOrganization(orgId);
  const schedule = useSchedule(orgId, eventId);
  const status = useAiStatus(orgId);
  const helpline = useHelpline(orgId, eventId);
  return (
    <QueryState query={schedule}>
      {({ event }) => (
        <div className="space-y-10">
          <div>
            <Link
              to={`/app/orgs/${orgId}/events/${eventId}`}
              className="text-sm text-muted-foreground underline"
            >
              {event.name}
            </Link>
            <h1 className="display text-3xl">Helpline</h1>
            <p className="text-muted-foreground">
              Answers visitors on the public page, in writing and aloud, day and night. It reads
              what is public and cannot change anything.
            </p>
            <p>
              <Link to="../talks" relative="path" className="underline">
                See what visitors ask
              </Link>
            </p>
            {event.status !== 'published' && (
              <p role="status">It opens when the event is published.</p>
            )}
            {status.data?.assistant === false && (
              <p role="status">
                No AI model is connected to this server, so visitors do not see it yet.
              </p>
            )}
          </div>
          <QueryState query={organization}>
            {({ role }) =>
              can(role, 'event:edit') ? (
                <>
                  <QueryState query={helpline}>
                    {(saved) => (
                      <SetupForm
                        key={JSON.stringify(saved)}
                        orgId={orgId}
                        eventId={eventId}
                        saved={saved}
                      />
                    )}
                  </QueryState>
                  <PhoneNumber orgId={orgId} eventId={eventId} />
                  <Knowledge orgId={orgId} eventId={eventId} />
                </>
              ) : (
                <p>Only people who plan events can set it up.</p>
              )
            }
          </QueryState>
        </div>
      )}
    </QueryState>
  );
}
