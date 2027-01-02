import { can, formatPaise, type Budget, type Role } from '@elswarm/shared';
import { useParams } from 'react-router';
import { QueryState } from '@/components/QueryState';
import { useOrganization } from '@/features/organizations/api';
import { useMoney, useMoneyChanges, type Ids } from './api';
import { AskForm } from './AskForm';
import { BudgetTable } from './BudgetTable';
import { ExpenseList } from './ExpenseList';

function Totals({ budget }: { budget: Budget }) {
  const { total, income, resultPaise } = budget;
  const comesIn = income.ticketsPaise + income.sponsorsPaidPaise + income.sponsorsOpenPaise;
  const tiles = [
    ['Planned', total.plannedPaise, 'for everything'],
    ['Given out', total.paidPaise + total.approvedPaise, `${formatPaise(total.paidPaise)} of it paid`],
    ['Coming in', comesIn, `tickets ${formatPaise(income.ticketsPaise)}, sponsors ${formatPaise(income.sponsorsPaidPaise + income.sponsorsOpenPaise)}`],
    [resultPaise < 0 ? 'Missing in the end' : 'Over in the end', Math.abs(resultPaise), 'when all of this is paid'],
  ] as const; // prettier-ignore
  return (
    <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {tiles.map(([label, paise, note]) => (
        <div key={label} className="rounded-lg border p-4">
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="text-2xl font-semibold">{formatPaise(paise)}</dd>
          <dd className="text-sm text-muted-foreground">{note}</dd>
        </div>
      ))}
    </dl>
  );
}

function Sections({ ids, role }: { ids: Ids; role: Role }) {
  const { budget, expenses } = useMoney(ids);
  const changes = useMoneyChanges(ids);
  const mayDecide = can(role, 'money:approve');
  return (
    <QueryState query={budget}>
      {(data) => (
        <div className="space-y-10">
          <Totals budget={data} />
          <BudgetTable budget={data} changes={changes} mayDecide={mayDecide} />
          {data.lines.length > 0 && (
            <section aria-labelledby="expenses" className="space-y-4">
              <h2 id="expenses" className="display text-xl">
                What we buy
              </h2>
              <p className="text-muted-foreground">
                Anybody in the team asks, and finance decides. “Paid” is only written down here: no
                money moves.
              </p>
              <AskForm lines={data.lines} changes={changes} />
              <QueryState query={expenses}>
                {(list) => (
                  <ExpenseList
                    expenses={list}
                    lines={data.lines}
                    changes={changes}
                    mayDecide={mayDecide}
                  />
                )}
              </QueryState>
            </section>
          )}
        </div>
      )}
    </QueryState>
  );
}

/** What the event costs, what it brings in, and who has decided about it. */
export function MoneyPage() {
  const { orgId = '', eventId = '' } = useParams();
  const organization = useOrganization(orgId);
  return (
    <QueryState query={organization}>
      {({ role }) => (
        <div className="space-y-8">
          <h1 className="display text-3xl">Budget</h1>
          {can(role, 'money:view') ? (
            <Sections ids={{ orgId, eventId }} role={role} />
          ) : (
            <p>Only people who plan events, and finance, can see this.</p>
          )}
        </div>
      )}
    </QueryState>
  );
}
