import { QuestionSchema, type Question } from '@elswarm/shared';
import { useState } from 'react';
import { toast } from 'sonner';
import { Check } from '@/components/Check';
import { QueryState } from '@/components/QueryState';
import { SelectField } from '@/components/SelectField';
import { TextArea } from '@/components/TextArea';
import { TextField } from '@/components/TextField';
import { Button } from '@/components/ui/button';
import { useForm, useSaveForm } from './api';

const KINDS = [
  { value: 'text', text: 'Free text' },
  { value: 'choice', text: 'One of several answers' },
  { value: 'yes_no', text: 'Yes or no' },
];
/** Answers are typed one per line, so the text is kept until it is saved. */
type Draft = Omit<Question, 'options'> & { lines: string };
const toDraft = ({ options, ...question }: Question): Draft => ({
  ...question,
  lines: options.join('\n'),
});
const toQuestion = ({ lines, ...draft }: Draft): Question => ({
  ...draft,
  label: draft.label.trim(),
  options:
    draft.kind === 'choice'
      ? lines
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean)
      : [],
});

type EditorProps = {
  draft: Draft;
  number: number;
  onChange: (changes: Partial<Draft>) => void;
  onRemove: () => void;
};
function QuestionEditor({ draft, number, onChange, onRemove }: EditorProps) {
  const checked = QuestionSchema.safeParse(toQuestion(draft));
  return (
    <li className="space-y-3 rounded-lg border p-4">
      <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
        <TextField
          label={`Question ${number}`}
          value={draft.label}
          maxLength={200}
          onChange={({ target }) => onChange({ label: target.value })}
        />
        <SelectField
          label="Answer"
          value={draft.kind}
          options={KINDS}
          onChange={({ target }) => onChange({ kind: target.value as Question['kind'] })}
        />
      </div>
      {draft.kind === 'choice' && (
        <TextArea
          label="Answers to choose from, one in each line"
          value={draft.lines}
          onChange={({ target }) => onChange({ lines: target.value })}
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Check
          label="It has to be answered"
          checked={draft.isRequired}
          onChange={(isRequired) => onChange({ isRequired })}
        />
        <Button
          size="sm"
          variant="outline"
          aria-label={`Remove question ${number}`}
          onClick={onRemove}
        >
          Remove
        </Button>
      </div>
      {!checked.success && (
        <p className="text-sm text-muted-foreground">{checked.error.issues[0]?.message}</p>
      )}
    </li>
  );
}

function Editor({ orgId, eventId, saved }: { orgId: string; eventId: string; saved: Question[] }) {
  const save = useSaveForm(orgId, eventId);
  const [drafts, setDrafts] = useState(() => saved.map(toDraft));
  const questions = drafts.map(toQuestion);
  const isSame = JSON.stringify(questions) === JSON.stringify(saved.map(toDraft).map(toQuestion));
  const isRight = questions.every((question) => QuestionSchema.safeParse(question).success);
  const change = (id: string, changes: Partial<Draft>) =>
    setDrafts((all) => all.map((one) => (one.id === id ? { ...one, ...changes } : one)));
  const add = () =>
    setDrafts((all) => [
      ...all,
      {
        id: crypto.randomUUID().replaceAll('-', '').slice(0, 12),
        label: '',
        kind: 'text',
        lines: '',
        isRequired: false,
      },
    ]);
  return (
    <div className="space-y-4">
      {drafts.length > 0 && (
        <ol aria-label="Questions" className="space-y-4">
          {drafts.map((draft, at) => (
            <QuestionEditor
              key={draft.id}
              draft={draft}
              number={at + 1}
              onChange={(changes) => change(draft.id, changes)}
              onRemove={() => setDrafts((all) => all.filter(({ id }) => id !== draft.id))}
            />
          ))}
        </ol>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={drafts.length >= 15} onClick={add}>
          Add a question
        </Button>
        <Button
          disabled={isSame || !isRight || save.isPending}
          onClick={() =>
            save.mutate(questions, {
              onSuccess: () => toast.success('Saved'),
              onError: (error) => toast.error(error.message),
            })
          }
        >
          Save questions
        </Button>
      </div>
    </div>
  );
}

/** What people are asked when they register, besides their name and address. */
export function FormBuilder({ orgId, eventId }: { orgId: string; eventId: string }) {
  const form = useForm(orgId, eventId);
  return (
    <QueryState query={form}>
      {({ questions }) => <Editor orgId={orgId} eventId={eventId} saved={questions} />}
    </QueryState>
  );
}
