import { mayGrant, ROLES, type Role } from '@elswarm/shared';
import type { ComponentProps } from 'react';
import { NativeSelect } from '@/components/ui/native-select';
import { ROLE_TEXT } from './roles';

/** Offers only the roles that this person may give. The API checks it again. */
export function RoleSelect({
  actor,
  ...select
}: ComponentProps<typeof NativeSelect> & { actor: Role }) {
  return (
    <NativeSelect {...select}>
      {ROLES.filter((role) => mayGrant(actor, role)).map((role) => (
        <option key={role} value={role}>
          {ROLE_TEXT[role].name}
        </option>
      ))}
    </NativeSelect>
  );
}
