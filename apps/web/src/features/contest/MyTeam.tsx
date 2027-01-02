import { MyTeamSchema, type MyTeam as Mine, type SaveProject } from '@elswarm/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { ConfirmButton } from '@/components/ConfirmButton';
import { TextArea } from '@/components/TextArea';
import { TextField } from '@/components/TextField';
import { Button } from '@/components/ui/button';
import { formatDay, formatTime } from '@/features/events/format';
import { useApiClient } from '@/lib/api-client-context';

function useMyTeam(code: string) {
  const api = useApiClient();
  const cache = useQueryClient();
  const queryKey = ['public', 'ticket', code, 'team'];
  const path = `/public/tickets/${code}/team`;
  const post = (to: string, body?: object) =>
    api.request(`${path}${to}`, {
      method: 'POST',
      ...(body && { body }),
      schema: MyTeamSchema,
    });
  return {
    mine: useQuery({
      queryKey,
      queryFn: ({ signal }) => api.request(path, { schema: MyTeamSchema, signal }),
    }),
    act: useMutation({
      mutationFn: ({ to, body }: { to: string; body?: object }) => post(to, body),
      onSuccess: (changed) => cache.setQueryData(queryKey, changed),
    }),
  };
}
type Act = ReturnType<typeof useMyTeam>['act'];

function NoTeam({ act }: { act: Act }) {
  const [name, setName] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const submit = (to: string, body: object) => (event: FormEvent) => {
    event.preventDefault();
    act.mutate({ to, body });
  };
  return (
    <div className="space-y-4">
      <form onSubmit={submit('', { name })} className="flex items-end gap-2">
        <TextField
          label="Make a team"
          placeholder="Name of your team"
          className="flex-1"
          value={name}
          maxLength={80}
          onChange={({ target }) => setName(target.value)}
        />
        <Button type="submit" disabled={!name.trim() || act.isPending}>
          Make it
        </Button>
      </form>
      <form onSubmit={submit('/join', { code: joinCode })} className="flex items-end gap-2">
        <TextField
          label="Or join one with its code"
          placeholder="ABC234"
          className="flex-1"
          autoCapitalize="characters"
          autoComplete="off"
          value={joinCode}
          maxLength={6}
          onChange={({ target }) => setJoinCode(target.value)}
        />
        <Button
          type="submit"
          variant="outline"
          disabled={joinCode.trim().length !== 6 || act.isPending}
        >
          Join
        </Button>
      </form>
    </div>
  );
}

function ProjectForm({ mine, act }: { mine: Mine; act: Act }) {
  const project = mine.team?.project;
  const [title, setTitle] = useState(project?.title ?? '');
  const [summary, setSummary] = useState(project?.summary ?? '');
  const [repository, setRepository] = useState(project?.repository ?? '');
  const [demo, setDemo] = useState(project?.demo ?? '');
  const save = (isFinal: boolean) => {
    const body: SaveProject = {
      title,
      summary,
      repository: repository.trim() || null,
      demo: demo.trim() || null,
      isFinal,
    };
    act.mutate(
      { to: '/project', body },
      {
        onSuccess: () =>
          toast.success(
            isFinal ? 'Handed in. You can hand in again until the end.' : 'Saved for your team',
          ),
      },
    );
  };
  return (
    <div className="space-y-3">
      <TextField
        label="Title of your project"
        value={title}
        maxLength={150}
        onChange={({ target }) => setTitle(target.value)}
      />
      <TextArea
        label="What it does, and for whom"
        value={summary}
        maxLength={3000}
        onChange={({ target }) => setSummary(target.value)}
      />
      <TextField
        label="Link to the code (optional)"
        type="url"
        placeholder="https://"
        value={repository}
        onChange={({ target }) => setRepository(target.value)}
      />
      <TextField
        label="Link to a demo or video (optional)"
        type="url"
        placeholder="https://"
        value={demo}
        onChange={({ target }) => setDemo(target.value)}
      />
      <div className="flex flex-wrap gap-2">
        <Button disabled={!title.trim() || act.isPending} onClick={() => save(true)}>
          Hand in
        </Button>
        <Button
          variant="outline"
          disabled={!title.trim() || act.isPending}
          onClick={() => save(false)}
        >
          Save as a draft
        </Button>
      </div>
    </div>
  );
}

/** The team of somebody with a ticket. Nothing is shown at an event without a contest. */
export function MyTeam({ code, timezone }: { code: string; timezone: string }) {
  const { mine, act } = useMyTeam(code);
  const { data } = mine;
  if (!data || (!data.isOn && !data.team)) return null;
  const { team, result, submissionsUntil, canSubmit, maxTeamSize } = data;
  const when = (iso: string) => `${formatTime(iso, timezone)} on ${formatDay(iso, timezone)}`;
  return (
    <section aria-labelledby="team" className="space-y-4 rounded-xl border p-5">
      <h2 id="team" className="display text-2xl">
        {team ? team.name : 'Your team'}
      </h2>
      {result && (
        <div role="status" className="space-y-2 rounded-lg bg-accent p-4 text-accent-foreground">
          <p className="display text-xl">
            Place {result.place} of {result.of}, with {result.points.toFixed(1)} points
          </p>
          {result.notes.length > 0 && (
            <ul aria-label="Notes of the judges" className="space-y-1">
              {result.notes.map((note, at) => (
                <li key={at}>“{note}”</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {!team ? (
        <NoTeam act={act} />
      ) : (
        <>
          <p>
            {team.members.join(', ')}
            {canSubmit && team.members.length < maxTeamSize && (
              <span className="block text-sm text-muted-foreground">
                Others join with the code{' '}
                <strong className="font-mono text-base tracking-widest text-foreground">
                  {team.joinCode}
                </strong>
              </span>
            )}
          </p>
          <p role="status">
            {team.submittedAt
              ? `Handed in at ${when(team.submittedAt)}.`
              : 'You have not handed in anything yet.'}{' '}
            {submissionsUntil &&
              (canSubmit
                ? `You can until ${when(submissionsUntil)}.`
                : `It was possible until ${when(submissionsUntil)}.`)}
          </p>
          {canSubmit && <ProjectForm mine={data} act={act} />}
          {canSubmit && (
            <ConfirmButton
              size="sm"
              variant="outline"
              question={`Leave ${team.name}?`}
              consequence="You can join another team, or come back with the code."
              action="Leave"
              onConfirm={() => act.mutate({ to: '/leave' })}
            >
              Leave the team
            </ConfirmButton>
          )}
        </>
      )}
      {act.error && (
        <p role="alert" className="text-destructive">
          {act.error.message}
        </p>
      )}
    </section>
  );
}
