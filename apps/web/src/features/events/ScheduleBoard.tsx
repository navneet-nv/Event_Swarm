import type { Event, Room, Session } from '@elswarm/shared';
import { GripVerticalIcon } from 'lucide-react';
import {
  memo,
  useCallback,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ApiError } from '@/lib/api-client';
import type { useScheduleChanges } from './api';
import {
  clashOf,
  dayOf,
  hoursOf,
  isSamePlace,
  minutesOf,
  moved,
  placeOf,
  resized,
  STEP,
  toLanes,
  type Clash,
  type Lane,
  type Place,
} from './board-places';
import { formatDay, formatTime } from './format';

const PX_PER_MINUTE = 1.2;
const NO_ROOM = 'none';

/** What is held with the mouse, a finger or the keyboard, and where it would go. */
type Held = { id: string; place: Place };
type Grip = { id: string; from: Place; mode: 'move' | 'resize'; y: number };

type BlockProps = {
  session: Session;
  title: string;
  top: number;
  height: number;
  /** Both in percent of the board. */
  left: number;
  width: number;
  times: string;
  room: string;
  isHeld: boolean;
  isSaving: boolean;
  isClashing: boolean;
  onPointerDown: (event: PointerEvent<HTMLElement>, id: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>, id: string) => void;
};
const Block = memo(function Block(props: BlockProps) {
  const { session, title, top, height, left, width, times, room } = props;
  const { isHeld, isSaving, isClashing } = props;
  const { id, status } = session;
  const look = isClashing
    ? 'border-destructive bg-card ring-2 ring-destructive'
    : status === 'draft'
      ? 'border-dashed border-primary bg-card'
      : 'border-primary bg-accent text-accent-foreground';
  return (
    <div
      role="button"
      tabIndex={0}
      aria-describedby="board-help"
      aria-busy={isSaving}
      data-session={id}
      onPointerDown={(event) => props.onPointerDown(event, id)}
      onKeyDown={(event) => props.onKeyDown(event, id)}
      style={{
        top,
        height,
        left: `calc(${left}% + 2px)`,
        width: `calc(${width}% - 4px)`,
      }}
      className={`absolute cursor-grab overflow-hidden rounded-md border px-1.5 py-0.5 text-xs leading-tight outline-none select-none focus-visible:ring-2 focus-visible:ring-ring ${look} ${isHeld ? 'z-20 cursor-grabbing shadow-lg' : 'z-10'} ${isSaving ? 'opacity-60' : ''}`}
    >
      <span
        data-grip
        aria-hidden="true"
        className="float-right -mr-1 touch-none text-muted-foreground md:hidden"
      >
        <GripVerticalIcon className="size-6" />
      </span>
      <span className="block font-medium wrap-anywhere">{title}</span>{' '}
      <span className="block tabular-nums">{times}</span>{' '}
      <span className="sr-only">
        {room}
        {status === 'draft' && ', draft'}
      </span>
      <span
        data-resize
        aria-hidden="true"
        className="absolute inset-x-0 bottom-0 h-2 cursor-ns-resize touch-none"
      />
    </div>
  );
});

type Props = {
  event: Event;
  rooms: Room[];
  sessions: Session[];
  /** null for somebody who may only look. */
  changes: ReturnType<typeof useScheduleChanges> | null;
  /** It did not fit, and somebody wants to know what else would have to move. */
  onStuck: (session: Session, wish: Pick<Place, 'startsAt' | 'roomId'>) => void;
};

/** One day with its rooms side by side. Everything works with the keyboard as well. */
export function ScheduleBoard({ event, rooms, sessions, changes, onStuck }: Props) {
  const { timezone } = event;
  const active = useMemo(() => sessions.filter(({ status }) => status !== 'cancelled'), [sessions]);
  const days = useMemo(
    () => [...new Set(active.map(({ startsAt }) => dayOf(startsAt, timezone)))].toSorted(),
    [active, timezone],
  );
  const [chosenDay, setDay] = useState<string | null>(null);
  const day = chosenDay && days.includes(chosenDay) ? chosenDay : days[0];
  const [held, setHeld] = useState<Held | null>(null);
  const [saving, setSaving] = useState<Held | null>(null);
  const grip = useRef<Grip | null>(null);
  const grid = useRef<HTMLDivElement>(null);

  const columns = useMemo(() => {
    const named = rooms.map(({ id, name }) => ({ id, name }));
    const needsMore = rooms.length === 0 || active.some(({ roomId }) => !roomId);
    return needsMore ? [...named, { id: null, name: 'No room yet' }] : named;
  }, [rooms, active]);

  const placeNow = (session: Session): Place => {
    if (held?.id === session.id) return held.place;
    return saving?.id === session.id ? saving.place : placeOf(session);
  };
  const sessionOf = (id: string) => active.find((one) => one.id === id);

  const save = async (session: Session, place: Place) => {
    setHeld(null);
    if (!changes || isSamePlace(placeOf(session), place)) return;
    setSaving({ id: session.id, place });
    try {
      const { id, version } = session;
      const after = await changes.updateSession.mutateAsync({ id, version, ...place });
      const back = () =>
        changes.updateSession.mutate(
          { id, version: after.version, ...placeOf(session) },
          { onError: (error) => toast.error(error.message) },
        );
      toast.success(`${session.title}: ${describe(place)}`, {
        action: { label: 'Undo', onClick: back },
      });
    } catch (error) {
      const { startsAt, roomId } = place;
      toast.error(error instanceof Error ? error.message : 'It could not be moved.', {
        ...(error instanceof ApiError &&
          error.status === 409 && {
            action: { label: 'Find a way', onClick: () => onStuck(session, { startsAt, roomId }) },
          }),
      });
    } finally {
      setSaving(null);
    }
  };
  const roomName = (id: string | null) =>
    columns.find((one) => one.id === id)?.name ?? 'No room yet';
  const describe = ({ startsAt, endsAt, roomId }: Place) =>
    `${formatTime(startsAt, timezone)}–${formatTime(endsAt, timezone)}, ${roomName(roomId)}`;
  const explain = ({ title, who }: Clash) =>
    who ? `${who} is in “${title}” at that time.` : `“${title}” is there at that time.`;

  // With the mouse or a finger ------------------------------------------------------------------------

  const placeAt = (pointer: PointerEvent, { from, mode, y }: Grip): Place => {
    const area = grid.current?.getBoundingClientRect();
    if (!area) return from;
    // From the top of the board and not of the window, so that scrolling in between does not matter
    const steps = Math.round((pointer.clientY - area.top - y) / (STEP * PX_PER_MINUTE));
    if (mode === 'resize') return resized(from, steps * STEP);
    const under = [...(grid.current?.querySelectorAll<HTMLElement>('[data-column]') ?? [])].find(
      (column) => {
        const { left, right } = column.getBoundingClientRect();
        return pointer.clientX >= left && pointer.clientX < right;
      },
    );
    const column = under?.dataset['column'];
    const roomId = column === undefined ? from.roomId : column === NO_ROOM ? null : column;
    return moved(from, steps * STEP, roomId);
  };
  const onPointerDown = (pointer: PointerEvent<HTMLElement>, id: string) => {
    const session = sessionOf(id);
    const target = pointer.target as HTMLElement;
    const mode = target.closest('[data-resize]') ? 'resize' : 'move';
    // A finger on a session scrolls the page. Only the handles hold it.
    const isHandle = mode === 'resize' || !!target.closest('[data-grip]');
    if (!session || !changes || saving || pointer.button !== 0) return;
    if (pointer.pointerType === 'touch' && !isHandle) return;
    const top = grid.current?.getBoundingClientRect().top ?? 0;
    grip.current = { id, from: placeNow(session), mode, y: pointer.clientY - top };
    grid.current?.setPointerCapture(pointer.pointerId);
  };
  const onPointerMove = (pointer: PointerEvent) => {
    const holding = grip.current;
    if (!holding) return;
    const place = placeAt(pointer, holding);
    setHeld((before) =>
      before?.id === holding.id && isSamePlace(before.place, place)
        ? before
        : { id: holding.id, place },
    );
  };
  const onPointerUp = (pointer: PointerEvent) => {
    const holding = grip.current;
    grip.current = null;
    const session = holding && sessionOf(holding.id);
    if (session) void save(session, placeAt(pointer, holding));
  };
  const letGo = () => {
    grip.current = null;
    setHeld(null);
  };

  // With the keyboard ---------------------------------------------------------------------------------

  const onKeyDown = (key: KeyboardEvent, id: string) => {
    const session = sessionOf(id);
    if (!session || !changes || saving) return;
    const place = placeNow(session);
    const at = columns.findIndex((one) => one.id === place.roomId);
    const next = (by: number) => columns[Math.min(Math.max(at + by, 0), columns.length - 1)];
    const isLength = key.shiftKey;
    const go: Partial<Record<string, () => Place>> = {
      ArrowUp: () => (isLength ? resized(place, -STEP) : moved(place, -STEP, place.roomId)),
      ArrowDown: () => (isLength ? resized(place, STEP) : moved(place, STEP, place.roomId)),
      ArrowLeft: () => ({ ...place, roomId: next(-1)?.id ?? null }),
      ArrowRight: () => ({ ...place, roomId: next(1)?.id ?? null }),
    };
    const to = go[key.key];
    if (to) setHeld({ id, place: to() });
    else if (key.key === 'Enter' && held) void save(session, held.place);
    else if (key.key === 'Escape') letGo();
    else return;
    key.preventDefault();
  };

  // The blocks are remembered, so that only the one that moves is drawn again
  const handlers = useRef({ onPointerDown, onKeyDown });
  // eslint-disable-next-line react-hooks/refs -- always the newest ones, without drawing 150 blocks again
  handlers.current = { onPointerDown, onKeyDown };
  const pointerDown = useCallback<BlockProps['onPointerDown']>(
    (...args) => handlers.current.onPointerDown(...args),
    [],
  );
  const keyDown = useCallback<BlockProps['onKeyDown']>(
    (...args) => handlers.current.onKeyDown(...args),
    [],
  );

  if (!day) return <p>No sessions yet.</p>;
  const placed = active
    .map((session) => ({ session, place: placeNow(session) }))
    // What is held stays in sight, also when it has gone past midnight
    .filter(
      ({ session, place }) => session.id === held?.id || dayOf(place.startsAt, timezone) === day,
    )
    .map(({ session, place }) => ({
      session,
      place,
      from: minutesOf(place.startsAt, day, timezone),
      to: minutesOf(place.endsAt, day, timezone),
    }));
  // While something is held, the board must not change its size under the pointer
  const [first, last] = hoursOf(
    active
      .filter(({ startsAt }) => dayOf(startsAt, timezone) === day)
      .map(({ startsAt, endsAt }) => ({
        from: minutesOf(startsAt, day, timezone),
        to: minutesOf(endsAt, day, timezone),
      })),
  );
  const hours = Array.from({ length: (last - first) / 60 }, (_, at) => first / 60 + at);
  const heldSession = held && sessionOf(held.id);
  const clash = held && heldSession ? clashOf(active, heldSession, held.place) : null;
  // What is held lies on top and pushes nobody aside
  const resting = placed.filter(({ session }) => session.id !== held?.id);
  const lanes = new Map(
    columns.flatMap(({ id }) => [
      ...toLanes(
        resting
          .filter(({ place }) => place.roomId === id)
          .map(({ session, place }) => ({ id: session.id, ...place })),
      ),
    ]),
  );

  return (
    <div className="space-y-3">
      <div role="group" aria-label="Day" className="flex flex-wrap gap-2">
        {days.map((one) => (
          <Button
            key={one}
            size="sm"
            variant={one === day ? 'default' : 'outline'}
            aria-pressed={one === day}
            onClick={() => setDay(one)}
          >
            {formatDay(`${one}T12:00:00Z`, 'UTC')}
          </Button>
        ))}
      </div>
      <p id="board-help" className="text-sm text-muted-foreground">
        {changes
          ? 'Drag a session to another time or room, or pull at its lower edge. With the keyboard: arrows move it, Shift and an arrow make it longer or shorter, Enter saves, Escape leaves it where it was. Dashed ones are drafts.'
          : 'Dashed ones are drafts.'}
      </p>
      {/* At the edge of the window: anything above the board would push it away under the pointer */}
      <div
        role="status"
        className="pointer-events-none fixed inset-x-4 bottom-4 z-40 mx-auto max-w-xl"
      >
        {held && heldSession && (
          <p
            className={`rounded-lg border bg-card p-3 text-center shadow-lg ${clash ? 'border-destructive text-destructive' : ''}`}
          >
            <strong>{heldSession.title}</strong>: {describe(held.place)}.{' '}
            {clash ? explain(clash) : 'Nothing is in the way.'}
          </p>
        )}
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <div style={{ minWidth: 56 + columns.length * 140 }}>
          <div className="sticky top-0 z-30 flex border-b bg-background">
            <span className="w-14 shrink-0" />
            {columns.map(({ id, name }) => (
              <span
                key={id ?? NO_ROOM}
                className="flex-1 truncate border-l p-2 text-sm font-medium"
              >
                {name}
              </span>
            ))}
          </div>
          <div
            ref={grid}
            className="relative flex"
            style={{ height: (last - first) * PX_PER_MINUTE }}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={letGo}
          >
            <div aria-hidden="true" className="w-14 shrink-0">
              {hours.map((hour) => (
                <span
                  key={hour}
                  className="absolute left-0 w-full border-t pl-1.5 text-xs text-muted-foreground tabular-nums"
                  style={{ top: (hour * 60 - first) * PX_PER_MINUTE }}
                >
                  {String(hour % 24).padStart(2, '0')}:00
                </span>
              ))}
            </div>
            {columns.map(({ id }) => (
              <div
                key={id ?? NO_ROOM}
                data-column={id ?? NO_ROOM}
                aria-hidden="true"
                className="flex-1 border-l"
              />
            ))}
            {/* All in one layer: a session that changes its room stays the same element and keeps the focus */}
            <div className="absolute inset-y-0 right-0 left-14">
              {placed.map(({ session, place, from, to }) => {
                const isHeld = held?.id === session.id;
                const column = columns.findIndex(({ id }) => id === place.roomId);
                const { lane, lanes: count } = lanes.get(session.id) ?? WHOLE;
                return (
                  <Block
                    key={session.id}
                    session={session}
                    title={session.title}
                    top={(from - first) * PX_PER_MINUTE}
                    height={Math.max(to - from, STEP) * PX_PER_MINUTE}
                    left={((column + lane / count) * 100) / columns.length}
                    width={100 / count / columns.length}
                    times={`${formatTime(place.startsAt, timezone)}–${formatTime(place.endsAt, timezone)}`}
                    room={roomName(place.roomId)}
                    isHeld={isHeld}
                    isSaving={saving?.id === session.id}
                    isClashing={isHeld && clash !== null}
                    onPointerDown={pointerDown}
                    onKeyDown={keyDown}
                  />
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
const WHOLE: Lane = { lane: 0, lanes: 1 };
