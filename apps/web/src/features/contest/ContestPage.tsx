import {
  can,
  fromLocal,
  MAX_SCORE,
  toLocal,
  type Contest,
  type CreatedJudge,
  type Criterion,
  type Judge,
  type Results,
  type Team,
} from '@elswarm/shared';
import { useState, type FormEvent } from 'react';
import { useParams } from 'react-router';
import { toast } from 'sonner';
import { Check } from '@/components/Check';
import { ConfirmButton } from '@/components/ConfirmButton';
import { CopyField } from '@/components/CopyField';
import { QueryState } from '@/components/QueryState';
import { TextField } from '@/components/TextField';
import { Button } from '@/components/ui/button';
import { useSchedule } from '@/features/events/api';
import { useOrganization } from '@/features/organizations/api';
import { useContest, useContestChanges, type Ids } from './api';
import { ProjectLinks } from './ProjectLinks';

type Changes = ReturnType<typeof useContestChanges>;
const showError = { onError: (error: Error) => toast.error(error.message) };
const newId = () => crypto.randomUUID().replaceAll('-', '').slice(0, 12);
const SUGGESTED = [
  ['Idea', 'New, or a new way to do something known', 3],
  ['Use', 'Somebody would really use it', 3],
  ['Work', 'How well it is made, and how much of it works', 3],
  ['Presentation', 'Clear and to the point', 1],
] as const;

// Setting it up ----------------------------------------------------------------------------------

type SetupProps = { saved: Contest; timezone: string; changes: Changes };
function Setup({ saved, timezone, changes }: SetupProps) {
  const [isOn, setOn] = useState(saved.isOn);
  const [size, setSize] = useState(String(saved.maxTeamSize));
  const [until, setUntil] = useState(
    saved.submissionsUntil ? toLocal(saved.submissionsUntil, timezone) : '',
  );
  const [criteria, setCriteria] = useState<Criterion[]>(saved.criteria);
  const isSize = /^([1-9]|1\d|20)$/.test(size);
  const moment = until ? fromLocal(until, timezone) : null;
  const isRight =
    isSize && (!until || moment !== null) && criteria.every(({ name }) => name.trim().length > 0);
  const change = (id: string, values: Partial<Criterion>) =>
    setCriteria((all) => all.map((one) => (one.id === id ? { ...one, ...values } : one)));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    changes.save.mutate(
      { isOn, maxTeamSize: Number(size), submissionsUntil: moment, criteria },
      { ...showError, onSuccess: () => toast.success('Saved') },
    );
  };
  return (
    <form noValidate onSubmit={submit} className="space-y-5">
      <Check
        label="People with a ticket can make teams and hand in projects"
        checked={isOn}
        onChange={setOn}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="People in a team at most"
          inputMode="numeric"
          value={size}
          error={isSize ? undefined : 'From 1 to 20'}
          onChange={({ target }) => setSize(target.value)}
        />
        <TextField
          label="Projects can be handed in until (optional)"
          type="datetime-local"
          value={until}
          onChange={({ target }) => setUntil(target.value)}
        />
      </div>
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">What judges score, from 0 to {MAX_SCORE}</legend>
        {criteria.map(({ id, name, description, weight }, at) => (
          <div key={id} className="grid items-end gap-3 sm:grid-cols-[1fr_2fr_5rem_auto]">
            <TextField
              label={`Criterion ${at + 1}`}
              value={name}
              maxLength={80}
              onChange={({ target }) => change(id, { name: target.value })}
            />
            <TextField
              label="What a high score means"
              value={description}
              maxLength={300}
              onChange={({ target }) => change(id, { description: target.value })}
            />
            <TextField
              label="Weight"
              type="number"
              min={1}
              max={10}
              value={weight}
              onChange={({ target }) =>
                change(id, {
                  weight: Math.min(10, Math.max(1, Math.trunc(Number(target.value)) || 1)),
                })
              }
            />
            <Button
              variant="outline"
              aria-label={`Remove criterion ${at + 1}`}
              onClick={() => setCriteria((all) => all.filter((one) => one.id !== id))}
            >
              Remove
            </Button>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={criteria.length >= 10}
            onClick={() =>
              setCriteria((all) => [...all, { id: newId(), name: '', description: '', weight: 1 }])
            }
          >
            Add a criterion
          </Button>
          {criteria.length === 0 && (
            <Button
              variant="outline"
              onClick={() =>
                setCriteria(
                  SUGGESTED.map(([name, description, weight]) => ({
                    id: newId(),
                    name,
                    description,
                    weight,
                  })),
                )
              }
            >
              Begin with four common ones
            </Button>
          )}
        </div>
      </fieldset>
      <Button type="submit" disabled={!isRight || changes.save.isPending}>
        Save
      </Button>
    </form>
  );
}

// Teams ------------------------------------------------------------------------------------------

function Teams({ teams }: { teams: Team[] }) {
  if (teams.length === 0) return <p>No teams yet. People make them on the page of their ticket.</p>;
  return (
    <ul aria-label="Teams" className="divide-y rounded-lg border">
      {teams.map(({ id, name, members, project }) => (
        <li key={id} className="flex flex-wrap items-center gap-3 p-4">
          <span className="min-w-52 flex-1">
            <span className="block font-medium">{name}</span>
            <span className="block text-sm text-muted-foreground">{members.join(', ')}</span>
          </span>
          {project ? (
            <span className="text-sm">
              <span className="block">{project.title}</span>
              <ProjectLinks project={project} />
            </span>
          ) : (
            <span className="text-sm text-muted-foreground">Nothing handed in yet</span>
          )}
        </li>
      ))}
    </ul>
  );
}

// Judges -----------------------------------------------------------------------------------------

function NewJudge({ created }: { created: CreatedJudge }) {
  return (
    <div role="status" className="space-y-3 rounded-lg border border-primary p-4">
      <p>
        <strong>Send this link to {created.name}.</strong> It is shown only now. Whoever has it can
        score as {created.name}. No account is needed.
      </p>
      <CopyField
        label={`Link for ${created.name}`}
        value={`${window.location.origin}/judge#${created.key}`}
      />
    </div>
  );
}

function JudgeRow({ judge, teams, changes }: { judge: Judge; teams: Team[]; changes: Changes }) {
  const [isOpen, setOpen] = useState(false);
  const { id, name, conflicts, assigned, scored } = judge;
  return (
    <li className="space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="min-w-52 flex-1">
          <span className="block font-medium">{name}</span>
          <span className="block text-sm text-muted-foreground">
            {assigned === 0 ? 'No projects yet' : `${scored} of ${assigned} scored`}
            {conflicts.length > 0 && ` · must not get ${conflicts.length}`}
          </span>
        </span>
        <Button
          size="sm"
          variant="outline"
          aria-expanded={isOpen}
          aria-label={`Conflicts of ${name}`}
          onClick={() => setOpen(!isOpen)}
        >
          Conflicts
        </Button>
        <ConfirmButton
          size="sm"
          variant="outline"
          aria-label={`Remove ${name}`}
          question={`Remove ${name}?`}
          consequence="Their link stops working, and their scores are deleted."
          action="Remove"
          onConfirm={() => changes.removeJudge.mutate(id, showError)}
        >
          Remove
        </ConfirmButton>
      </div>
      {isOpen && (
        <fieldset className="space-y-2 rounded-lg border p-3">
          <legend className="px-1 text-sm">Teams that {name} knows too well</legend>
          {teams.length === 0 && <p className="text-sm">There are no teams yet.</p>}
          {teams.map((team) => (
            <Check
              key={team.id}
              label={team.name}
              checked={conflicts.includes(team.id)}
              onChange={(isConflict) =>
                changes.setConflicts.mutate(
                  {
                    id,
                    teamIds: isConflict
                      ? [...conflicts, team.id]
                      : conflicts.filter((other) => other !== team.id),
                  },
                  showError,
                )
              }
            />
          ))}
        </fieldset>
      )}
    </li>
  );
}

function Judges({ judges, teams, changes }: { judges: Judge[]; teams: Team[]; changes: Changes }) {
  const [name, setName] = useState('');
  const { addJudge, assign } = changes;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    addJudge.mutate(name, { ...showError, onSuccess: () => setName('') });
  };
  return (
    <div className="space-y-4">
      {addJudge.data && <NewJudge created={addJudge.data} />}
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
        <TextField
          label="Name of the judge"
          className="min-w-52 flex-1"
          value={name}
          maxLength={100}
          onChange={({ target }) => setName(target.value)}
        />
        <Button type="submit" variant="outline" disabled={!name.trim() || addJudge.isPending}>
          Add judge
        </Button>
      </form>
      {judges.length > 0 && (
        <>
          <ul aria-label="Judges" className="divide-y rounded-lg border">
            {judges.map((judge) => (
              <JudgeRow key={judge.id} judge={judge} teams={teams} changes={changes} />
            ))}
          </ul>
          <Button disabled={assign.isPending} onClick={() => assign.mutate(undefined, showError)}>
            Share the projects out
          </Button>
        </>
      )}
      {assign.data && (
        <p role="status">
          {assign.data.projects} projects for {assign.data.judges} judges: each has{' '}
          {assign.data.fewest === assign.data.most
            ? assign.data.most
            : `${assign.data.fewest} or ${assign.data.most}`}
          .
          {assign.data.short.length > 0 &&
            ` Seen by fewer judges, because of conflicts: ${assign.data.short.join(', ')}.`}
        </p>
      )}
    </div>
  );
}

// Results ----------------------------------------------------------------------------------------

type ResultsProps = { results: Results; contest: Contest; changes: Changes };
function ResultTable({ results: data, contest, changes }: ResultsProps) {
  const { results, unscored, isAdjusted } = data;
  const { confirmedBy, isLocked, isPublished } = contest;
  const { decide } = changes;
  const act = (what: 'confirm' | 'unconfirm' | 'publish') => decide.mutate(what, showError);
  if (results.length === 0) return <p>Nobody has scored anything yet.</p>;
  return (
    <div className="space-y-4">
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Results</caption>
          <thead className="border-b text-muted-foreground">
            <tr>
              {[
                'Place',
                'Team',
                'Project',
                'Average',
                ...(isAdjusted ? ['Adjusted'] : []),
                'Judges',
              ].map((head) => (
                <th key={head} scope="col" className="p-3 font-normal">
                  {head}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {results.map(({ teamId, place, team, title, raw, adjusted, scores }) => (
              <tr key={teamId}>
                <td className="p-3 font-medium">{place}</td>
                <td className="p-3">{team}</td>
                <td className="p-3">{title}</td>
                <td className="p-3 tabular-nums">{raw.toFixed(1)}</td>
                {isAdjusted && (
                  <td className="p-3 font-medium tabular-nums">{adjusted.toFixed(1)}</td>
                )}
                <td className="p-3">{scores}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-sm text-muted-foreground">
        {isAdjusted
          ? 'Points are out of 100. Some judges are stricter than others. “Adjusted” moves each judge to the same average and the same spread, so that luck does not decide who gets a strict one. The place follows the adjusted points.'
          : 'Points are out of 100. They are not adjusted for strict judges, because that needs at least five projects for each judge.'}
      </p>
      {unscored.length > 0 && <p>Not scored yet: {unscored.join(', ')}.</p>}
      {isPublished ? (
        <p role="status">The results are public, and each team can read the notes of its judges.</p>
      ) : isLocked ? (
        <div className="space-y-3">
          <p role="status">Locked by {confirmedBy.join(' and ')}. Nothing can change any more.</p>
          <ConfirmButton
            question="Show the results to everybody?"
            consequence="They appear on the public page, and teams can read the notes of their judges. This cannot be taken back."
            action="Publish"
            onConfirm={() => act('publish')}
          >
            Publish the results
          </ConfirmButton>
        </div>
      ) : (
        <div className="space-y-3">
          {confirmedBy.length > 0 && (
            <p role="status">{confirmedBy[0]} has confirmed. One more person has to.</p>
          )}
          <div className="flex flex-wrap gap-2">
            <ConfirmButton
              question="Are these results right?"
              consequence="When two people have confirmed, they are locked for good, and judges cannot score any more."
              action="Yes, they are right"
              onConfirm={() => act('confirm')}
            >
              Confirm the results
            </ConfirmButton>
            {confirmedBy.length > 0 && (
              <Button variant="outline" onClick={() => act('unconfirm')}>
                Take the confirmation back
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Sections({ ids, timezone }: { ids: Ids; timezone: string }) {
  const { contest, teams, judges, results } = useContest(ids);
  const changes = useContestChanges(ids);
  return (
    <QueryState query={contest}>
      {(saved) => (
        <>
          <section aria-labelledby="setup" className="space-y-4">
            <h2 id="setup" className="display text-xl">
              How it works here
            </h2>
            <Setup
              key={JSON.stringify([
                saved.isOn,
                saved.maxTeamSize,
                saved.submissionsUntil,
                saved.criteria,
              ])}
              saved={saved}
              timezone={timezone}
              changes={changes}
            />
          </section>
          <QueryState query={teams}>
            {(teamList) => (
              <>
                <section aria-labelledby="teams" className="space-y-4">
                  <h2 id="teams" className="display text-xl">
                    Teams
                  </h2>
                  <Teams teams={teamList} />
                </section>
                <section aria-labelledby="judges" className="space-y-4">
                  <h2 id="judges" className="display text-xl">
                    Judges
                  </h2>
                  <QueryState query={judges}>
                    {(list) => <Judges judges={list} teams={teamList} changes={changes} />}
                  </QueryState>
                </section>
              </>
            )}
          </QueryState>
          <section aria-labelledby="results" className="space-y-4">
            <h2 id="results" className="display text-xl">
              Results
            </h2>
            <QueryState query={results}>
              {(data) => <ResultTable results={data} contest={saved} changes={changes} />}
            </QueryState>
          </section>
        </>
      )}
    </QueryState>
  );
}

/** Teams, projects and judging, for hackathons and every other contest. */
export function ContestPage() {
  const { orgId = '', eventId = '' } = useParams();
  const organization = useOrganization(orgId);
  const schedule = useSchedule(orgId, eventId);
  return (
    <QueryState query={schedule}>
      {({ event }) => (
        <div className="space-y-10">
          <div>
            <h1 className="display text-3xl">Contest</h1>
            <p className="text-muted-foreground">
              Teams hand in their projects with their ticket. Judges score them on their phone, and
              two people lock the results.
            </p>
          </div>
          <QueryState query={organization}>
            {({ role }) =>
              can(role, 'event:edit') ? (
                <Sections ids={{ orgId, eventId }} timezone={event.timezone} />
              ) : (
                <p>Only people who plan events can see this.</p>
              )
            }
          </QueryState>
        </div>
      )}
    </QueryState>
  );
}
