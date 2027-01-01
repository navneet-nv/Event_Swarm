import { useNavigate, useParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useAcceptInvitation, useInvitation } from './api';
import { ROLE_TEXT } from './roles';

/** Opening the link only shows the invitation. Joining takes a click. */
export function InvitePage() {
  const { token = '' } = useParams();
  const invitation = useInvitation(token);
  const accept = useAcceptInvitation(token);
  const navigate = useNavigate();

  if (invitation.error) {
    return (
      <div role="alert" className="space-y-3">
        <h1 className="display text-3xl">This invitation does not work</h1>
        <p>{invitation.error.message}</p>
      </div>
    );
  }
  if (!invitation.data) {
    return (
      <div role="status" aria-label="Loading">
        <Skeleton className="h-9 w-72" />
      </div>
    );
  }
  const { organizationName, role } = invitation.data;
  return (
    <div className="space-y-6">
      <h1 className="display text-3xl">Join {organizationName}</h1>
      <p>
        Your role will be <strong>{ROLE_TEXT[role].name}</strong>: {ROLE_TEXT[role].about}.
      </p>
      <Button
        size="lg"
        disabled={accept.isPending}
        onClick={() =>
          accept.mutate(undefined, {
            onSuccess: ({ id }) => void navigate(`/app/orgs/${id}`, { replace: true }),
          })
        }
      >
        {accept.isPending ? 'Joining…' : 'Join'}
      </Button>
      {accept.error && (
        <p role="alert" className="text-destructive">
          {accept.error.message}
        </p>
      )}
    </div>
  );
}
