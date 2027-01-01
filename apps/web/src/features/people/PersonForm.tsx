import { EmailSchema, type CreatePerson, type Person } from '@elswarm/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { TextField } from '@/components/TextField';
import { Button } from '@/components/ui/button';

const empty = z.literal('');
const FormSchema = z.object({
  name: z.string().trim().min(1, 'Give a name').max(300),
  email: z.union([empty, EmailSchema], 'This is not an email address'),
  phone: z.union(
    [empty, z.string().regex(/^\+?[\d\s().-]{6,25}$/)],
    'Use digits, such as +91 98765 43210',
  ),
});

type Props = {
  person?: Person;
  isSaving: boolean;
  error: Error | null;
  onSave: (values: CreatePerson, done: () => void) => void;
  onCancel?: () => void;
};

/** For a new person, or with `person` for a change. */
export function PersonForm({ person, isSaving, error, onSave, onCancel }: Props) {
  const { register, handleSubmit, reset, formState } = useForm({
    resolver: zodResolver(FormSchema),
    defaultValues: {
      name: person?.name ?? '',
      email: person?.email ?? '',
      phone: person?.phone ?? '',
    },
  });
  const { errors } = formState;
  const submit = handleSubmit(({ name, email, phone }) =>
    onSave({ name, email: email || null, phone: phone || null }, () => reset()),
  );
  return (
    <form noValidate onSubmit={submit} className="grid gap-3 sm:grid-cols-3">
      <TextField label="Name" error={errors.name?.message} {...register('name')} />
      <TextField
        label="Email address"
        type="email"
        autoComplete="off"
        error={errors.email?.message}
        {...register('email')}
      />
      <TextField label="Phone" type="tel" error={errors.phone?.message} {...register('phone')} />
      <div className="flex gap-2 sm:col-span-3">
        <Button type="submit" disabled={isSaving}>
          {person ? 'Save' : 'Add person'}
        </Button>
        {onCancel && (
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-destructive sm:col-span-3">
          {error.message}
        </p>
      )}
    </form>
  );
}
