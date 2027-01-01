import { SignUp } from '@clerk/react';
import { AuthPage } from './AuthPage';

export function SignUpPage() {
  return (
    <AuthPage title="Create your account">
      <SignUp routing="path" path="/sign-up" />
    </AuthPage>
  );
}
