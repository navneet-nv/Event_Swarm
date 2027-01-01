import {
  CreateInvitationSchema,
  INVITATION_DAYS,
  type CreatedInvitation,
  type CreateInvitation,
  type Role,
} from '@elswarm/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useId } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { TextField } from '@/components/TextField';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import type { usePeopleChanges } from './api';
import { ROLE_TEXT } from './roles';
import { RoleSelect } from './RoleSelect';

function InvitationLink({ invitation }: { invitation: CreatedInvitation }) {
  const link = `${window.location.origin}/invite/${invitation.token}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast.success('Link copied');
    } catch {
      toast.error('The browser did not allow copying. Select the link instead.');
    }
  };
  return (
    <div role="status" className="space-y-3 rounded-lg border bg-accent p-4 text-accent-foreground">
      <p>
        <strong>Send this link to {invitation.email} yourself.</strong> EL Swarm does not send email
        yet, and the link is not shown again.
      </p>
      <p className="rounded-md bg-background p-3 font-mono text-sm break-all text-foreground">
        {link}
      </p>
      <Button onClick={() => void copy()}>Copy link</Button>
      <p className="text-sm">
        It works once, for {INVITATION_DAYS} days, and only for that address.
      </p>
    </div>
  );
}

const NEW: CreateInvitation = { email: '', role: 'organizer' };

type Props = {
  actor: Role;
  invite: ReturnType<typeof usePeopleChanges>['invite'];
  /** IDs of the invitations that still work. */
  open: string[];
};

export function InviteForm({ actor, invite, open }: Props) {
  const roleField = useId();
  const { register, handleSubmit, reset, control, formState } = useForm({
    resolver: zodResolver(CreateInvitationSchema),
    defaultValues: NEW,
  });
  const role = useWatch({ control, name: 'role' });

  return (
    <section aria-labelledby="invite" className="space-y-4">
      <h2 id="invite" className="display text-xl">
        Invite somebody
      </h2>
      <form
        noValidate
        onSubmit={handleSubmit((values) =>
          invite.mutate(values, { onSuccess: () => reset({ email: '', role: values.role }) }),
        )}
        className="flex flex-wrap items-start gap-3"
      >
        <TextField
          label="Email address"
          type="email"
          autoComplete="off"
          className="min-w-60 flex-1"
          error={formState.errors.email?.message}
          {...register('email')}
        />
        <div>
          <Label htmlFor={roleField} className="mb-1.5">
            Role
          </Label>
          <RoleSelect
            id={roleField}
            actor={actor}
            aria-describedby={`${roleField}-about`}
            {...register('role')}
          />
        </div>
        <Button type="submit" className="mt-5" disabled={invite.isPending}>
          {invite.isPending ? 'Creating…' : 'Create invitation'}
        </Button>
      </form>
      <p id={`${roleField}-about`} className="text-sm text-muted-foreground">
        {ROLE_TEXT[role].name}: {ROLE_TEXT[role].about}.
      </p>
      {invite.error && (
        <p role="alert" className="text-destructive">
          {invite.error.message}
        </p>
      )}
      {/* A link that was taken back must not stay there to be copied */}
      {invite.data && open.includes(invite.data.id) && <InvitationLink invitation={invite.data} />}
    </section>
  );
}
