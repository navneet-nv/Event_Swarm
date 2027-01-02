import type { CallTalk } from '@elswarm/shared';

/** What both sides said, one after the other. */
export function Talk({ lines, label }: { lines: CallTalk['lines']; label: string }) {
  return (
    <ol aria-label={label} className="space-y-2 text-sm">
      {lines.map(({ by, text }, at) => (
        <li
          key={at}
          className={`w-fit max-w-[85%] rounded-lg px-3 py-2 break-words ${by === 'person' ? 'ml-auto bg-muted' : 'border'}`}
        >
          <span className="sr-only">{by === 'person' ? 'The person: ' : 'The AI: '}</span>
          {text}
        </li>
      ))}
    </ol>
  );
}
