import { Link } from 'react-router';
import { Button } from '@/components/ui/button';

export function LandingPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col justify-center gap-6 p-6">
      <p className="display text-lg text-primary">EL Swarm</p>
      <h1 className="display text-4xl md:text-5xl">
        Talk to your event. Decide about every change.
      </h1>
      <p className="max-w-prose text-lg text-muted-foreground">
        Say that the keynote is 30 minutes late. The assistant prepares the new schedule, checks
        that no room and no speaker is needed twice, and waits for your yes. Messages and tickets
        are still being built.
      </p>
      <div className="flex flex-wrap gap-3">
        <Button asChild size="lg">
          <Link to="/sign-up">Create an account</Link>
        </Button>
        <Button asChild size="lg" variant="outline">
          <Link to="/sign-in">Sign in</Link>
        </Button>
      </div>
    </main>
  );
}
