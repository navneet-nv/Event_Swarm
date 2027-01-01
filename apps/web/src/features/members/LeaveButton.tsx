import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { ConfirmButton } from '@/components/ConfirmButton';
import { useLeave } from './api';

export function LeaveButton({ orgId, name }: { orgId: string; name: string }) {
  const leave = useLeave(orgId);
  const navigate = useNavigate();
  return (
    <ConfirmButton
      variant="outline"
      size="sm"
      disabled={leave.isPending}
      question={`Leave ${name}?`}
      consequence="You lose access at once. You need a new invitation to come back."
      action="Leave"
      onConfirm={() =>
        leave.mutate(undefined, {
          onSuccess: () => void navigate('/app', { replace: true }),
          onError: (error) => toast.error(error.message),
        })
      }
    >
      Leave organisation
    </ConfirmButton>
  );
}
