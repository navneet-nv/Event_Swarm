import type { Guest } from '@elswarm/shared';
import { CheckIcon, TriangleAlertIcon, XIcon, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { TextField } from '@/components/TextField';
import { Button } from '@/components/ui/button';
import { formatTime } from '@/features/events/format';
import { PublicRoot } from '@/features/public/PublicRoot';
import { readSaved, search } from './door';
import { keepPage } from './keep-page';
import { Scanner } from './Scanner';
import { createSignal } from './signal';
import { useDoor, type Outcome } from './use-door';

/** How long "Welcome" stays. Everything else waits for a tap. */
const WELCOME_MS = 1500;
/** The same code in front of the camera is the same person until this much time has passed. */
const SAME_MS = 4000;

type Look = { title: string; text: string; color: string; icon: LucideIcon };
// A colour, a word and a sign: nobody has to tell colours apart
const LOOKS: Record<Outcome['result'], Look> = {
  ok: { title: 'Welcome', text: '', color: 'bg-[#0b6b3a]', icon: CheckIcon },
  again: {
    title: 'Used already',
    text: 'Somebody came in with this ticket before.',
    color: 'bg-[#8a4b00]',
    icon: TriangleAlertIcon,
  },
  unconfirmed: {
    title: 'Not confirmed',
    text: 'They have to open the link in their email and confirm. Then scan again.',
    color: 'bg-[#8a4b00]',
    icon: TriangleAlertIcon,
  },
  unpaid: {
    title: 'Not paid',
    text: 'They have to open the link to their ticket and pay. Then scan again.',
    color: 'bg-[#8a4b00]',
    icon: TriangleAlertIcon,
  },
  not_valid: {
    title: 'Not valid',
    text: 'This ticket was cancelled or given back.',
    color: 'bg-[#a11b14]',
    icon: XIcon,
  },
  unknown: {
    title: 'Not a ticket',
    text: 'This code belongs to no ticket of this event.',
    color: 'bg-[#a11b14]',
    icon: XIcon,
  },
  offline: {
    title: 'Not in the list',
    text: 'It may be new. This phone needs internet to find out.',
    color: 'bg-[#8a4b00]',
    icon: TriangleAlertIcon,
  },
};

function ResultScreen(props: { outcome: Outcome; timezone: string; onNext: () => void }) {
  const { outcome, timezone, onNext } = props;
  const { result, guest } = outcome;
  const { title, text, color, icon: Icon } = LOOKS[result];
  const next = useRef<HTMLButtonElement>(null);
  useEffect(() => next.current?.focus(), []);
  return (
    <div
      role="alertdialog"
      aria-label={title}
      aria-describedby="result"
      className={`fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 p-6 text-center text-white ${color}`}
    >
      <Icon aria-hidden="true" className="size-32" strokeWidth={3} />
      <p className="display text-5xl">{title}</p>
      <div id="result" className="space-y-1 text-xl">
        {guest && <p className="font-medium">{guest.name}</p>}
        {guest && <p>{guest.ticket}</p>}
        {text && <p>{text}</p>}
        {result === 'again' && guest?.checkedInAt && (
          <p>First at {formatTime(guest.checkedInAt, timezone)}</p>
        )}
      </div>
      <Button ref={next} size="lg" variant="secondary" onClick={onNext}>
        Next
      </Button>
    </div>
  );
}

function FindByName({ guests, onLetIn }: { guests: Guest[]; onLetIn: (guest: Guest) => void }) {
  const [typed, setTyped] = useState('');
  const found = search(guests, typed);
  return (
    <section aria-labelledby="by-name" className="space-y-3">
      <h2 id="by-name" className="display text-xl">
        Somebody without a phone
      </h2>
      <TextField
        label="Name"
        type="search"
        autoComplete="off"
        value={typed}
        onChange={({ target }) => setTyped(target.value)}
      />
      {typed.trim().length > 1 && found.length === 0 && <p>Nobody with a ticket has this name.</p>}
      {found.length > 0 && (
        <ul aria-label="Matches" className="divide-y rounded-lg border">
          {found.map((guest) => (
            <li key={guest.id} className="flex items-center gap-3 p-3">
              <span className="min-w-0 flex-1">
                <span className="block font-medium wrap-anywhere">{guest.name}</span>
                <span className="block text-sm text-muted-foreground">
                  {guest.ticket}
                  {guest.checkedInAt && ' · is here already'}
                </span>
              </span>
              <Button
                aria-label={`Let in: ${guest.name}`}
                onClick={() => {
                  setTyped('');
                  onLetIn(guest);
                }}
              >
                Let in
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Door({ doorKey }: { doorKey: string }) {
  const door = useDoor(doorKey);
  const { saved, isOnline, problem, doubles } = door;
  const [isScanning, setScanning] = useState(false);
  const [isKept, setKept] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const signal = useRef<ReturnType<typeof createSignal> | null>(null);
  const last = useRef({ text: '', at: 0 });
  const isBusy = useRef(false);
  const hasList = saved !== null;
  useEffect(() => {
    if (hasList) void keepPage().then(setKept);
  }, [hasList]);
  // A phone that goes to sleep between two guests is a queue
  useEffect(() => {
    if (!isScanning) return;
    let lock: WakeLockSentinel | undefined;
    navigator.wakeLock?.request('screen').then(
      (given) => (lock = given),
      () => undefined, // For example because the battery is low
    );
    return () => void lock?.release();
  }, [isScanning]);

  const show = (next: Outcome) => {
    signal.current?.(next.result === 'ok');
    setOutcome(next);
    if (next.result === 'ok') {
      setTimeout(() => setOutcome((now) => (now === next ? null : now)), WELCOME_MS);
    }
  };
  const onText = (text: string) => {
    const { current } = last;
    const isSame = current.text === text && Date.now() - current.at < SAME_MS;
    if (isSame) current.at = Date.now();
    if (isSame || isBusy.current || outcome) return;
    last.current = { text, at: Date.now() };
    isBusy.current = true;
    void door.check(text).then((next) => {
      isBusy.current = false;
      show(next);
    });
  };
  if (!saved) {
    return problem ? <p role="alert">{problem}</p> : <p role="status">Getting the list…</p>;
  }
  const { event, guests, queue } = saved;
  const expected = guests.filter(({ status }) => status === 'confirmed');
  const here = expected.filter(({ checkedInAt }) => checkedInAt);
  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <p className="text-muted-foreground">{event.name}</p>
        <h1 className="display text-3xl">{saved.door}</h1>
        <p role="status">
          {here.length} of {expected.length} are here.{' '}
          {isOnline
            ? 'Connected.'
            : `No internet. You can go on, ${queue.length} ${queue.length === 1 ? 'scan waits' : 'scans wait'} here.`}
        </p>
        {isKept && (
          <p className="text-sm text-muted-foreground">This page also opens without internet.</p>
        )}
      </header>
      {doubles.length > 0 && (
        <div role="alert" className="space-y-2 rounded-lg border border-destructive p-4">
          <p>
            <strong>Let in twice:</strong> {doubles.map(({ name }) => name).join(', ')}. Another
            door had let in the same ticket while there was no internet. Tell your supervisor.
          </p>
          <Button size="sm" variant="outline" onClick={door.clearDoubles}>
            I have told them
          </Button>
        </div>
      )}
      {isScanning ? (
        <Scanner onText={onText} />
      ) : (
        <Button
          size="lg"
          className="h-16 w-full text-lg"
          onClick={() => {
            // Sound has to begin with a click, or browsers refuse it
            signal.current ??= createSignal();
            setScanning(true);
          }}
        >
          Start scanning
        </Button>
      )}
      <FindByName guests={guests} onLetIn={(guest) => show(door.letIn(guest))} />
      {outcome && (
        <ResultScreen
          outcome={outcome}
          timezone={event.timezone}
          onNext={() => {
            last.current = { text: last.current.text, at: Date.now() };
            setOutcome(null);
          }}
        />
      )}
    </div>
  );
}

/** For a phone at the door. No account, no menu, and everything large. */
export function DoorPage() {
  // The key is behind the # of the link, which browsers never send to a server
  const [key] = useState(() => window.location.hash.slice(1) || readSaved()?.key || null);
  // Out of the address, so that nobody reads it over a shoulder or from a picture
  useEffect(() => window.history.replaceState(null, '', '/door'), []);
  return (
    <PublicRoot {...(key && { door: key })}>
      <title>Door</title>
      <meta name="robots" content="noindex" />
      <link rel="manifest" href="/door.webmanifest" />
      <main className="mx-auto max-w-md px-4 py-6">
        {key ? (
          <Door doorKey={key} />
        ) : (
          <p>Open the link that the organisers have given you, or scan their code.</p>
        )}
      </main>
    </PublicRoot>
  );
}
