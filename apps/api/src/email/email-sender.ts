export type Email = {
  /** The same for every attempt at the same email, for services that can recognise repeats. */
  key: string;
  to: string;
  subject: string;
  text: string;
  /** The organisation, as the name in front of our own address. */
  fromName?: string;
  /** Where an answer goes. */
  replyTo?: string;
  /** For the button that mail programs show. It has to work with a POST and without signing in. */
  unsubscribeUrl?: string;
  /** Come back with every event about this email. */
  tags?: Record<string, string>;
};

export type SendResult =
  | { kind: 'sent'; providerId: string }
  /** It will never work, for example because the address does not exist. */
  | { kind: 'refused'; reason: string }
  /** It was certainly not sent, and may work later. */
  | { kind: 'later'; reason: string };

/**
 * A service that sends email. It must throw when it cannot know whether the email went out, such as
 * after a timeout. Such an email is not sent again: one that is missing is better than two.
 */
export type EmailSender = {
  send(email: Email): Promise<SendResult>;
  /** What the service allows. */
  perSecond: number;
};
