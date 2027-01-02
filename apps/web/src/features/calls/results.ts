import type { Call, CallResult } from '@elswarm/shared';

export const RESULT_TEXT: Record<CallResult, string> = {
  yes: 'Yes',
  no: 'No',
  other: 'Another answer',
  later: 'Call again later',
  wrong_person: 'Somebody else answered',
  voicemail: 'Voicemail',
  no_more_calls: 'Does not want calls',
};
const STATUS_TEXT: Record<Exclude<Call['status'], 'done'>, string> = {
  waiting: 'Waiting',
  dialing: 'Being called',
  ringing: 'Ringing',
  talking: 'Talking',
  no_answer: 'Not reached',
  failed: 'Did not work',
  unknown: 'Not known',
  cancelled: 'Not called',
};
/** One short text for what is known about a call. */
export function outcomeOf({ status, result }: Pick<Call, 'status' | 'result'>): string {
  if (status !== 'done') return STATUS_TEXT[status];
  return result ? RESULT_TEXT[result] : 'Ended without an answer';
}
