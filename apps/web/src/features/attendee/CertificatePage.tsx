import { CertificateSchema, type Certificate } from '@elswarm/shared';
import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router';
import { QrCode } from '@/components/QrCode';
import { TextField } from '@/components/TextField';
import { Button } from '@/components/ui/button';
import { formatDay } from '@/features/events/format';
import { PublicRoot } from '@/features/public/PublicRoot';
import { ApiError } from '@/lib/api-client';
import { useApiClient } from '@/lib/api-client-context';

function Paper({ certificate }: { certificate: Certificate }) {
  const { code, name, text, event, organization, startsAt, endsAt, timezone } = certificate;
  const [first, last] = [formatDay(startsAt, timezone), formatDay(endsAt, timezone)];
  const year = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, year: 'numeric' }).format(
    Date.parse(endsAt),
  );
  return (
    <>
      <title>{`Certificate for ${name}`}</title>
      <article
        aria-label="Certificate"
        className="flex flex-col items-center gap-6 rounded-2xl border-4 border-double border-[#0b6b63] bg-white p-8 text-center text-[#10201f] md:p-14 print:rounded-none"
      >
        <p className="text-lg text-[#4b6361]">{organization}</p>
        <h1 className="display text-4xl text-[#0b6b63] md:text-5xl">Certificate</h1>
        <p>This says that</p>
        <p className="display text-3xl wrap-anywhere md:text-4xl">{name}</p>
        <p className="text-lg">
          {text} <strong>{event}</strong>
          <span className="block text-base">
            {first === last ? first : `${first} to ${last}`} {year}
          </span>
        </p>
        <div className="flex items-center gap-4 text-left text-sm">
          <div className="w-24">
            <QrCode
              text={`${window.location.origin}/certificate/${code}`}
              label="A code that leads to this page"
            />
          </div>
          <p>
            Anybody can check it:
            <span className="block font-mono text-base tracking-widest">{code}</span>
          </p>
        </div>
      </article>
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <p role="status" className="flex-1">
          ✓ This certificate is real. {organization} has made it.
        </p>
        <Button onClick={() => window.print()}>Print or save as PDF</Button>
      </div>
    </>
  );
}

function AskForCode() {
  const navigate = useNavigate();
  const [typed, setTyped] = useState('');
  // As it is on the paper, with the spaces that people add
  const code = typed.replace(/[\s-]/g, '').toUpperCase();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void navigate(`/certificate/${code}`);
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
      <TextField
        label="Code on the certificate"
        className="min-w-60 flex-1 font-mono"
        value={typed}
        maxLength={30}
        autoComplete="off"
        onChange={({ target }) => setTyped(target.value)}
      />
      <Button type="submit" disabled={!/^[A-Z0-9]{12}$/.test(code)}>
        Check
      </Button>
    </form>
  );
}

function Check({ code }: { code: string }) {
  const api = useApiClient();
  const certificate = useQuery({
    queryKey: ['certificate', code],
    queryFn: ({ signal }) =>
      api.request(`/public/certificates/${encodeURIComponent(code)}`, {
        schema: CertificateSchema,
        signal,
      }),
  });
  if (certificate.data) return <Paper certificate={certificate.data} />;
  if (!certificate.error) return <p role="status">Looking it up…</p>;
  const isUnknown = certificate.error instanceof ApiError && certificate.error.status === 404;
  return (
    <div role="alert" className="space-y-2">
      <h1 className="display text-3xl">{isUnknown ? 'Not valid' : 'We could not look it up'}</h1>
      <p>
        {isUnknown
          ? 'There is no certificate with this code. Look at each letter again. If it is right, somebody has made this certificate up.'
          : certificate.error.message}
      </p>
      {isUnknown && <AskForCode />}
    </div>
  );
}

/** A certificate, and the proof that it is real. Anybody with the code can look at it. */
export function CertificatePage() {
  const { code = '' } = useParams();
  return (
    <PublicRoot key={code}>
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-8 print:p-0">
        {code ? (
          <Check code={code.toUpperCase()} />
        ) : (
          <>
            <title>Is this certificate real?</title>
            <h1 className="display text-3xl">Is this certificate real?</h1>
            <p>Type the code that is printed on it.</p>
            <AskForCode />
          </>
        )}
      </main>
    </PublicRoot>
  );
}
