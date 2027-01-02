import mongoose, { type ClientSession, type Types } from 'mongoose';
import {
  PaymentModel,
  PaymentOwnerModel,
  RefundModel,
  type PaymentDoc,
  type RefundDoc,
} from './payment.models.ts';

/** Whose order or refund this is, by its ID at the service. */
export async function ownerOf(id: string): Promise<string | null> {
  const found = await PaymentOwnerModel.findOne({ _id: id }).lean<{
    organizationId: Types.ObjectId;
  }>();
  return found?.organizationId.toString() ?? null;
}
export async function setOwner(
  id: string,
  organizationId: string,
  session: ClientSession | null = null,
): Promise<void> {
  await PaymentOwnerModel.updateOne(
    { _id: id },
    { $setOnInsert: { organizationId: new mongoose.Types.ObjectId(organizationId) } },
    { upsert: true, ...(session && { session }) },
  );
}

type NewPayment = {
  organizationId: string;
  eventId: string;
  registrationId: string;
  orderId: string;
  amountPaise: number;
};
export async function insert(values: NewPayment, session: ClientSession): Promise<void> {
  await PaymentModel.create([{ ...values, checkedAt: new Date() }], { session });
}
export async function findByOrder(
  organizationId: string,
  orderId: string,
  session: ClientSession | null = null,
): Promise<PaymentDoc | null> {
  return PaymentModel.findOne({ organizationId, orderId }).session(session).lean<PaymentDoc>();
}
export async function listFor(
  organizationId: string,
  registrationIds: string[],
  session: ClientSession | null = null,
): Promise<PaymentDoc[]> {
  if (registrationIds.length === 0) return [];
  return PaymentModel.find({
    organizationId,
    registrationId: mongoose.trusted({ $in: registrationIds }),
  })
    .sort({ _id: 1 })
    .session(session)
    .lean<PaymentDoc[]>();
}
/** Changes one that is still open. False when somebody was quicker. */
export async function settle(
  { _id, organizationId }: Pick<PaymentDoc, '_id' | 'organizationId'>,
  changes: Pick<PaymentDoc, 'status' | 'paymentId' | 'paidAt'>,
  session: ClientSession,
): Promise<boolean> {
  const { modifiedCount } = await PaymentModel.updateOne(
    { organizationId, _id, status: 'open' },
    { $set: changes },
    { session },
  );
  return modifiedCount > 0;
}
export async function noteChecked({
  _id,
  organizationId,
}: Pick<PaymentDoc, '_id' | 'organizationId'>): Promise<void> {
  await PaymentModel.updateOne({ organizationId, _id }, { $set: { checkedAt: new Date() } });
}
/** Open ones of the last day that nobody has asked about for a while. */
export async function listUnchecked(
  organizationId: string,
  { createdAfter, checkedBefore }: { createdAfter: Date; checkedBefore: Date },
): Promise<PaymentDoc[]> {
  return PaymentModel.find({
    organizationId,
    status: 'open',
    checkedAt: mongoose.trusted({ $lt: checkedBefore }),
    createdAt: mongoose.trusted({ $gt: createdAfter }),
  })
    .limit(100)
    .lean<PaymentDoc[]>();
}

/** What tickets have brought in, without what went back or is on its way back. */
export async function ticketIncome(scope: {
  organizationId: string;
  eventId: string;
}): Promise<number> {
  const ids = {
    organizationId: new mongoose.Types.ObjectId(scope.organizationId),
    eventId: new mongoose.Types.ObjectId(scope.eventId),
  };
  const total = { $group: { _id: null, sum: { $sum: '$amountPaise' } } };
  type Row = { sum: number };
  const [[paid], [back]] = await Promise.all([
    PaymentModel.aggregate<Row>([{ $match: { ...ids, status: 'paid' } }, total]),
    // Money that came too late or twice was never counted above
    RefundModel.aggregate<Row>([
      { $match: { ...ids, reason: 'approved', status: { $ne: 'failed' } } },
      total,
    ]),
  ]);
  return Math.max(0, (paid?.sum ?? 0) - (back?.sum ?? 0));
}

// Refunds ----------------------------------------------------------------------------------------

type NewRefund = {
  organizationId: string;
  eventId: string;
  registrationId: string;
} & Pick<RefundDoc, 'paymentId' | 'amountPaise' | 'reason'>;
export async function insertRefund(values: NewRefund, session: ClientSession): Promise<string> {
  const [created] = await RefundModel.create([{ ...values, touchedAt: new Date() }], { session });
  if (!created) throw new Error('MongoDB returned no refund');
  return created._id.toString();
}
export async function hasAutomaticRefund(
  organizationId: string,
  paymentId: string,
  session: ClientSession,
): Promise<boolean> {
  const reason = mongoose.trusted({
    $in: ['too_late', 'paid_twice'] satisfies RefundDoc['reason'][],
  });
  return (
    (await RefundModel.exists({ organizationId, paymentId, reason }).session(session)) !== null
  );
}
export async function findRefund(
  organizationId: string,
  refundId: string,
): Promise<RefundDoc | null> {
  return RefundModel.findOne({ organizationId, _id: refundId }).lean<RefundDoc>();
}
export async function listRefundsFor(
  organizationId: string,
  registrationIds: string[],
  session: ClientSession | null = null,
): Promise<RefundDoc[]> {
  if (registrationIds.length === 0) return [];
  return RefundModel.find({
    organizationId,
    registrationId: mongoose.trusted({ $in: registrationIds }),
  })
    .session(session)
    .lean<RefundDoc[]>();
}
export async function updateRefund(
  { _id, organizationId }: Pick<RefundDoc, '_id' | 'organizationId'>,
  changes: Partial<Pick<RefundDoc, 'status' | 'refundId' | 'problem'>>,
): Promise<void> {
  await RefundModel.updateOne(
    { organizationId, _id },
    { $set: { ...changes, touchedAt: new Date() } },
  );
}
/** News from the service. A refund that was processed stays so, whatever comes late. */
export async function noteRefund(
  organizationId: string,
  refundId: string,
  status: 'pending' | 'processed' | 'failed',
): Promise<void> {
  const from = mongoose.trusted({
    $in: ['waiting', 'pending', 'failed'] satisfies RefundDoc['status'][],
  });
  await RefundModel.updateOne(
    { organizationId, refundId, status: from },
    {
      $set: {
        status,
        touchedAt: new Date(),
        problem: status === 'failed' ? 'The payment service could not send the money back.' : null,
      },
    },
  );
}
/** Approved, but the service was not asked yet and nobody is at it. */
export async function listWaitingRefunds(
  organizationId: string,
  since: Date,
): Promise<RefundDoc[]> {
  const touchedAt = mongoose.trusted({ $lt: since });
  return RefundModel.find({ organizationId, status: 'waiting', touchedAt })
    .limit(100)
    .lean<RefundDoc[]>();
}
