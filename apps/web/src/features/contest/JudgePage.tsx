import { JudgingSchema, MAX_SCORE, type Judging, type SaveScore } from '@elswarm/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { QueryState } from '@/components/QueryState';
import { TextArea } from '@/components/TextArea';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PublicRoot } from '@/features/public/PublicRoot';
import { useApiClient } from '@/lib/api-client-context';
import { ProjectLinks } from './ProjectLinks';

const KEY = 'judge';
type Project = Judging['projects'][number];
/** What was typed and is not saved yet, so that a dead connection or a closed page loses nothing. */
const draftKey = (teamId: string) => `judge:${teamId}`;
const DraftSchema = z.strictObject({ scores: z.record(z.string(), z.number()), note: z.string() });
function readDraft(teamId: string): SaveScore | null {
  try {
    return DraftSchema.parse(JSON.parse(localStorage.getItem(draftKey(teamId)) ?? ''));
  } catch {
    return null;
  }
}

type CardProps = { judging: Judging; project: Project };
function ProjectCard({ judging, project: entry }: CardProps) {
  const { criteria, isLocked } = judging;
  const { teamId, team, project, score } = entry;
  const api = useApiClient();
  const cache = useQueryClient();
  const [value, setValue] = useState<SaveScore>(
    () => readDraft(teamId) ?? score ?? { scores: {}, note: '' },
  );
  const [isOpen, setOpen] = useState(false);
  const save = useMutation({
    mutationFn: () =>
      api.request(`/public/judge/teams/${teamId}/score`, {
        method: 'POST',
        body: value,
        schema: z.undefined(),
      }),
    onSuccess: () => {
      localStorage.removeItem(draftKey(teamId));
      setOpen(false);
      return cache.invalidateQueries({ queryKey: ['judge'] });
    },
  });
  const change = (next: SaveScore) => {
    setValue(next);
    localStorage.setItem(draftKey(teamId), JSON.stringify(next));
  };
  const isComplete = criteria.every(({ id }) => value.scores[id] !== undefined);
  const isSaved = score !== null && JSON.stringify(score) === JSON.stringify(value);
  return (
    <li className="space-y-4 rounded-2xl border p-4">
      <div className="space-y-2">
        <div className="flex items-start justify-between gap-3">
          <h2 className="display text-xl wrap-anywhere">{project.title}</h2>
          <Badge variant={score ? 'default' : 'secondary'}>{score ? 'Scored' : 'Open'}</Badge>
        </div>
        <p className="text-sm text-muted-foreground">{team}</p>
        {project.summary && <p className="whitespace-pre-line wrap-anywhere">{project.summary}</p>}
        <ProjectLinks project={project} />
      </div>
      {!isLocked && !isOpen && (
        <Button
          className="w-full"
          variant={score ? 'outline' : 'default'}
          aria-label={`${score ? 'Change' : 'Score'}: ${project.title}`}
          onClick={() => setOpen(true)}
        >
          {score ? 'Change my score' : 'Score'}
        </Button>
      )}
      {isOpen && !isLocked && (
        <div className="space-y-5">
          {criteria.map(({ id, name, description }) => (
            <fieldset key={id} className="space-y-2">
              <legend className="font-medium">{name}</legend>
              {description && <p className="text-sm text-muted-foreground">{description}</p>}
              <div className="grid grid-cols-11 gap-1">
                {Array.from({ length: MAX_SCORE + 1 }, (_, points) => (
                  <label
                    key={points}
                    className="grid h-11 cursor-pointer place-items-center rounded-md border text-sm has-checked:border-primary has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:ring-2 has-focus-visible:ring-ring"
                  >
                    <input
                      type="radio"
                      name={`${teamId}${id}`}
                      className="sr-only"
                      aria-label={`${name}: ${points}`}
                      checked={value.scores[id] === points}
                      onChange={() =>
                        change({ ...value, scores: { ...value.scores, [id]: points } })
                      }
                    />
                    <span aria-hidden="true">{points}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          <TextArea
            label="A note for the team (optional)"
            hint="They can read it after the results are public, without your name."
            value={value.note}
            maxLength={1000}
            onChange={({ target }) => change({ ...value, note: target.value })}
          />
          {save.error && (
            <p role="alert" className="text-destructive">
              {save.error.message} What you have chosen stays on this phone.
            </p>
          )}
          <Button
            className="w-full"
            disabled={!isComplete || isSaved || save.isPending}
            onClick={() => save.mutate()}
          >
            {isComplete ? 'Save my score' : 'Score each criterion first'}
          </Button>
        </div>
      )}
    </li>
  );
}

function Projects() {
  const api = useApiClient();
  const judging = useQuery({
    queryKey: ['judge'],
    queryFn: ({ signal }) => api.request('/public/judge', { schema: JudgingSchema, signal }),
  });
  return (
    <QueryState query={judging}>
      {(data) => {
        const open = data.projects.filter(({ score }) => !score).length;
        return (
          <>
            <header>
              <p className="text-muted-foreground">{data.event}</p>
              <h1 className="display text-3xl">Hello {data.judge}</h1>
              <p role="status">
                {data.isLocked
                  ? 'The results are locked. Thank you for judging!'
                  : data.projects.length === 0
                    ? 'You have no projects yet. The organisers share them out when everything is handed in.'
                    : open === 0
                      ? 'You have scored everything. Thank you! You can still change it.'
                      : open === 1
                        ? '1 project waits for your score.'
                        : `${open} projects wait for your score.`}
              </p>
            </header>
            <ul aria-label="Projects" className="space-y-4">
              {data.projects.map((project) => (
                <ProjectCard key={project.teamId} judging={data} project={project} />
              ))}
            </ul>
          </>
        );
      }}
    </QueryState>
  );
}

/** For a judge with a phone and no account. */
export function JudgePage() {
  // The key is behind the # of the link, which browsers never send to a server
  const [key] = useState(() => window.location.hash.slice(1) || localStorage.getItem(KEY));
  useEffect(() => {
    if (key) localStorage.setItem(KEY, key);
    window.history.replaceState(null, '', '/judge');
  }, [key]);
  return (
    <PublicRoot {...(key && { judge: key })}>
      <title>Judging</title>
      <meta name="robots" content="noindex" />
      <main className="mx-auto max-w-xl space-y-6 px-4 py-6">
        {key ? <Projects /> : <p>Open the link that the organisers have sent you.</p>}
      </main>
    </PublicRoot>
  );
}
