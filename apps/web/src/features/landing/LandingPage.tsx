import { Link } from 'react-router';
import { Button } from '@/components/ui/button';

export function LandingPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col justify-center gap-6 p-6">
      <p className="display text-lg text-primary">EL Swarm</p>
      <h1 className="display text-4xl md:text-5xl">
        Plan your event, and keep two talks out of one room.
      </h1>
      <p className="max-w-prose text-lg text-muted-foreground">
        Organisations, events, rooms and a shared schedule work today. Messages, tickets and the AI
        assistant are still being built.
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
