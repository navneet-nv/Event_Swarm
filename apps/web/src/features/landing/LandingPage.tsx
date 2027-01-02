import {
  BotIcon,
  CheckCheckIcon,
  LifeBuoyIcon,
  PhoneIcon,
  ScanLineIcon,
  TicketIcon,
  type LucideIcon,
} from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';

const CODE = 'https://github.com/navneet-nv/Event_Swarm';

const PARTS: { icon: LucideIcon; title: string; text: string }[] = [
  {
    icon: BotIcon,
    title: 'An assistant to talk to',
    text: 'In English, Hindi or both mixed. It reads the schedule, finds clashes and free rooms, and prepares changes. Interrupt it at any time.',
  },
  {
    icon: PhoneIcon,
    title: 'Calls that bring back an answer',
    text: '“Call the speaker and ask if half past nine is fine.” Practise the call in the browser, approve it, and read what they said.',
  },
  {
    icon: LifeBuoyIcon,
    title: 'A helpline for visitors',
    text: 'On the page of your event and on a phone number. It answers from what you wrote down, names its source, and passes on what it does not know.',
  },
  {
    icon: TicketIcon,
    title: 'Tickets, free or paid',
    text: 'Your own questions, limits that hold when everybody comes at once, a waiting list, and refunds that somebody approves.',
  },
  {
    icon: ScanLineIcon,
    title: 'A door that works without internet',
    text: 'Any phone scans tickets after opening a link. Volunteers need no account, and a lost phone is locked out with one click.',
  },
  {
    icon: CheckCheckIcon,
    title: 'You decide about everything',
    text: 'The assistant can read and suggest, and nothing else. A change, an email, a call or a refund happens when a person says yes to exactly that.',
  },
];

/** What a talk looks like. It says that it is an example, because nothing of it happened. */
function Example() {
  return (
    <figure className="space-y-4 rounded-2xl border bg-card p-5 shadow-sm md:p-6">
      <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-primary px-4 py-2.5 text-primary-foreground">
        The keynote is 30 minutes late. Tell everyone affected.
      </p>
      <p className="w-fit max-w-[85%] rounded-2xl rounded-bl-sm bg-muted px-4 py-2.5">
        I prepared the change and an email with the new time. Both wait for your yes.
      </p>
      <div className="space-y-3 rounded-xl border p-4 text-sm">
        <div className="space-y-1 border-l-2 border-primary pl-3">
          <p>
            <strong>Before:</strong> Opening keynote, 09:00–10:00, Hall A
          </p>
          <p>
            <strong>After:</strong> Opening keynote, 09:30–10:30, Hall A
          </p>
        </div>
        <div className="space-y-1 border-l-2 border-primary pl-3">
          <p>
            <strong>Email to 1 person:</strong> Hello Dr. Maya Patel, your keynote now starts at
            09:30 in Hall A.
          </p>
        </div>
      </div>
      <figcaption className="text-sm text-muted-foreground">
        An example. On a real event there are two buttons here: approve and reject.
      </figcaption>
    </figure>
  );
}

export function LandingPage() {
  return (
    <div className="min-h-dvh">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-4 py-5 md:px-6">
        <p className="display text-lg text-primary">EL Swarm</p>
        <Button asChild variant="outline" size="sm">
          <Link to="/sign-in">Sign in</Link>
        </Button>
      </header>
      <main className="mx-auto max-w-6xl space-y-24 px-4 pt-10 pb-24 md:px-6 md:pt-16">
        <section className="grid items-center gap-12 lg:grid-cols-[1.1fr_1fr]">
          <div className="space-y-6">
            <h1 className="display text-4xl sm:text-5xl lg:text-6xl">
              Talk to your event. Decide about every change.
            </h1>
            <p className="max-w-prose text-lg text-muted-foreground">
              An AI agent for hackathons, college fests and conferences. Say what has changed. It
              works out the new schedule, writes to the people it concerns, and calls the speaker.
              Nothing happens until you say yes.
            </p>
            <div className="flex flex-wrap gap-3">
              <Button asChild size="lg">
                <Link to="/sign-up">Create an account</Link>
              </Button>
              <Button asChild size="lg" variant="outline">
                <a href={CODE}>See the code</a>
              </Button>
            </div>
          </div>
          <Example />
        </section>

        <section aria-labelledby="parts" className="space-y-8">
          <h2 id="parts" className="display max-w-2xl text-3xl">
            One place, from the first idea to the last guest
          </h2>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {PARTS.map(({ icon: Icon, title, text }) => (
              <li key={title} className="space-y-3 rounded-2xl border p-5">
                <span className="grid size-10 place-items-center rounded-lg bg-accent text-accent-foreground">
                  <Icon aria-hidden="true" className="size-5" />
                </span>
                <h3 className="font-medium">{title}</h3>
                <p className="text-sm text-muted-foreground">{text}</p>
              </li>
            ))}
          </ul>
        </section>

        <section
          aria-labelledby="safe"
          className="space-y-6 rounded-2xl bg-accent p-6 text-accent-foreground md:p-10"
        >
          <h2 id="safe" className="display max-w-2xl text-3xl">
            Made for days on which nothing may go wrong
          </h2>
          <ul className="grid gap-6 md:grid-cols-3">
            <li>
              <strong className="block">Code does the numbers</strong>
              The model says “30 minutes later”. Times, prices and limits are worked out by code,
              and a room is never booked twice.
            </li>
            <li>
              <strong className="block">One switch stops everything</strong>
              Messages, calls and the assistant end within seconds, for your whole team at once.
            </li>
            <li>
              <strong className="block">Nothing is shown that did not happen</strong>
              “Sent” is never called “arrived”, and a service that is not connected says so.
            </li>
          </ul>
        </section>
      </main>
      <footer className="border-t">
        <p className="mx-auto max-w-6xl px-4 py-6 text-sm text-muted-foreground md:px-6">
          The code of EL Swarm is public.{' '}
          <a href={CODE} className="underline">
            Read how it works
          </a>
        </p>
      </footer>
    </div>
  );
}
