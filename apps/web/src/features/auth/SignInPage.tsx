import { SignIn } from '@clerk/react';
import { AuthPage } from './AuthPage';

export function SignInPage() {
  return (
    <AuthPage title="Sign in">
      <SignIn routing="path" path="/sign-in" />
    </AuthPage>
  );
}
