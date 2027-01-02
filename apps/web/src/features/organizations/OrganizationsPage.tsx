import { zodResolver } from '@hookform/resolvers/zod';
import { CreateOrganizationSchema } from '@elswarm/shared';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router';
import { QueryState } from '@/components/QueryState';
import { TextField } from '@/components/TextField';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useCreateOrganization, useOrganizations } from './api';

function CreateOrganizationForm() {
  const create = useCreateOrganization();
  const navigate = useNavigate();
  const { register, handleSubmit, formState } = useForm({
    resolver: zodResolver(CreateOrganizationSchema),
    defaultValues: { name: '' },
  });
  return (
    <form
      noValidate
      onSubmit={handleSubmit((values) =>
        create.mutate(values, { onSuccess: ({ id }) => void navigate(`/app/orgs/${id}`) }),
      )}
      className="flex flex-wrap items-end gap-3"
    >
      <TextField
        label="Name of the organisation"
        placeholder="Robotics Club"
        className="min-w-60 flex-1"
        error={formState.errors.name?.message}
        {...register('name')}
      />
      <Button type="submit" disabled={create.isPending}>
        {create.isPending ? 'Creating…' : 'Create organisation'}
      </Button>
      {create.error && (
        <p role="alert" className="w-full text-destructive">
          {create.error.message}
        </p>
      )}
    </form>
  );
}

export function OrganizationsPage() {
  const organizations = useOrganizations();
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <h1 className="display text-3xl">Your organisations</h1>
      <QueryState query={organizations}>
        {(list) =>
          list.length === 0 ? (
            <p>You are not in an organisation yet. Create one for your club, college or company.</p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {list.map(({ id, name, role }) => (
                <li key={id}>
                  <Link
                    to={`/app/orgs/${id}`}
                    className="flex items-center justify-between gap-3 p-4 hover:bg-muted"
                  >
                    <span className="font-medium">{name}</span>
                    <Badge variant="secondary">{role}</Badge>
                  </Link>
                </li>
              ))}
            </ul>
          )
        }
      </QueryState>
      <section aria-labelledby="new-org" className="space-y-4">
        <h2 id="new-org" className="display text-xl">
          New organisation
        </h2>
        <CreateOrganizationForm />
      </section>
    </div>
  );
}
