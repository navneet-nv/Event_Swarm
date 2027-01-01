import type { AuthUser } from './auth/auth-provider.ts';
import type { OrgContext } from './middleware/require-org.ts';
import type { ValidatedRequest } from './middleware/validate.ts';

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      /** Set by requireUser. The only place user IDs for database queries may come from. */
      user?: AuthUser;
      /** Set by requireOrg. The only place organisation IDs for database queries may come from. */
      org?: OrgContext;
      /** Set by validate(). Read it with validated(). */
      valid?: ValidatedRequest;
    }
  }
}
