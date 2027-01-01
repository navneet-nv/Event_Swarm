import { can, mayGrant, type Invitation, type Member, type Role } from '@elswarm/shared';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { ConfirmButton } from '@/components/ConfirmButton';
import { QueryState } from '@/components/QueryState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useOrganization } from '@/features/organizations/api';
import { useMe, usePeople, usePeopleChanges } from './api';
import { InviteForm } from './InviteForm';
import { ROLE_TEXT } from './roles';
import { RoleSelect } from './RoleSelect';

type Changes = ReturnType<typeof usePeopleChanges>;
const showError = { onError: (error: Error) => toast.error(error.message) };

type MemberRowProps = {
  member: Member;
  actor: Role;
  /** Undefined until we know who we are. No row can be changed before that. */
  isMe: boolean | undefined;
  changes: Changes;
};

function MemberRow({ member, actor, isMe, changes }: MemberRowProps) {
  const { userId, name, email, role, version } = member;
  // Nobody locks themselves out by accident: leaving is a separate button
  const mayChange = isMe === false && mayGrant(actor, role);
  return (
    <li className="flex flex-wrap items-center gap-3 p-4">
      <span className="min-w-52 flex-1">
        <span className="block font-medium">
          {name}
          {isMe && <span className="font-normal text-muted-foreground"> (you)</span>}
        </span>
        <span className="block text-sm break-all text-muted-foreground">{email}</span>
      </span>
      {mayChange ? (
        <>
          <RoleSelect
            actor={actor}
            aria-label={`Role of ${name}`}
            value={role}
            disabled={changes.changeRole.isPending}
            onChange={(event) =>
              changes.changeRole.mutate(
                { userId, version, role: event.target.value as Role },
                showError,
              )
            }
          />
          <ConfirmButton
            variant="outline"
            size="sm"
            aria-label={`Remove ${name}`}
            question={`Remove ${name}?`}
            consequence="They lose access at once, and open invitations they made stop working."
            action="Remove"
            onConfirm={() => changes.remove.mutate(userId, showError)}
          >
            Remove
          </ConfirmButton>
        </>
      ) : (
        <Badge variant="secondary">{ROLE_TEXT[role].name}</Badge>
      )}
    </li>
  );
}

function InvitationRow({ invitation, changes }: { invitation: Invitation; changes: Changes }) {
  const { id, email, role, expiresAt, isExpired } = invitation;
  const day = new Date(expiresAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
  return (
    <li className="flex flex-wrap items-center gap-3 p-4">
      <span className="min-w-52 flex-1">
        <span className="block font-medium break-all">{email}</span>
        <span className="block text-sm text-muted-foreground">
          {isExpired ? 'Too old. Invite them again for a new link.' : `Works until ${day}`}
        </span>
      </span>
      <Badge variant="secondary">{ROLE_TEXT[role].name}</Badge>
      <Button
        variant="outline"
        size="sm"
        aria-label={`Take back the invitation for ${email}`}
        disabled={changes.revoke.isPending}
        onClick={() => changes.revoke.mutate(id, showError)}
      >
        Take back
      </Button>
    </li>
  );
}

function People({ orgId, actor }: { orgId: string; actor: Role }) {
  const people = usePeople(orgId);
  const me = useMe();
  const changes = usePeopleChanges(orgId);
  return (
    <QueryState query={people}>
      {({ members, invitations }) => (
        <>
          <ul className="divide-y rounded-lg border">
            {members.map((member) => (
              <MemberRow
                key={member.userId}
                member={member}
                actor={actor}
                isMe={me.data && me.data.id === member.userId}
                changes={changes}
              />
            ))}
          </ul>
          <InviteForm
            actor={actor}
            invite={changes.invite}
            open={invitations.map(({ id }) => id)}
          />
          {invitations.length > 0 && (
            <section aria-labelledby="open-invitations" className="space-y-4">
              <h2 id="open-invitations" className="display text-xl">
                Open invitations
              </h2>
              <ul className="divide-y rounded-lg border">
                {invitations.map((invitation) => (
                  <InvitationRow key={invitation.id} invitation={invitation} changes={changes} />
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </QueryState>
  );
}

export function MembersPage() {
  const { orgId = '' } = useParams();
  const organization = useOrganization(orgId);
  return (
    <QueryState query={organization}>
      {({ name, role }) => (
        <div className="space-y-8">
          <div>
            <Link to={`/app/orgs/${orgId}`} className="text-sm text-muted-foreground underline">
              {name}
            </Link>
            <h1 className="display text-3xl">Members</h1>
          </div>
          {can(role, 'members:manage') ? (
            <People orgId={orgId} actor={role} />
          ) : (
            <p>Only owners and admins can see and change the members.</p>
          )}
        </div>
      )}
    </QueryState>
  );
}
