import mongoose, { type ClientSession, type Types } from 'mongoose';
import { conflict } from '../../lib/errors.ts';
import { CallListModel } from '../calls/call.models.ts';
import { ImportModel, ImportRowModel } from '../imports/import.models.ts';
import { CampaignModel, DeliveryModel } from '../messages/campaign.models.ts';
import { ExpenseModel, SponsorModel } from '../money/money.models.ts';
import { PaymentModel } from '../payments/payment.models.ts';
import { removeAll as removeTickets } from '../tickets/ticket.repo.ts';
import * as events from './event.repo.ts';

type Scope = { organizationId: string; eventId: string };

/** What must not vanish in the middle, or not at all. */
export async function requireRemovable(scope: Scope, session: ClientSession): Promise<void> {
  const hasMoney =
    (await PaymentModel.exists({ ...scope }).session(session)) ??
    (await ExpenseModel.exists({ ...scope, status: 'paid' }).session(session)) ??
    (await SponsorModel.exists({ ...scope, stage: 'paid' }).session(session));
  if (hasMoney) {
    throw conflict(
      'event-has-payments',
      'There are payments for this event, and records of money have to stay. Archive it instead.',
    );
  }
  const isBusy =
    (await CampaignModel.exists({ ...scope, status: 'sending' }).session(session)) ??
    (await CallListModel.exists({ ...scope, status: 'calling' }).session(session));
  if (isBusy) {
    throw conflict(
      'event-is-busy',
      'Messages or calls are on their way. Stop them, or wait until they have ended.',
    );
  }
}

const among = (docs: { _id: Types.ObjectId }[]) =>
  mongoose.trusted({ $in: docs.map(({ _id }) => _id) });

/**
 * An event and everything that belongs to it. Every model with an eventId is part of that, so a new part of
 * the app cannot be forgotten here. People, files and the log belong to the organisation and stay.
 */
export async function removeEvent(scope: Scope, session: ClientSession): Promise<void> {
  const { organizationId, eventId } = scope;
  const write = { session };
  // These know the event only through something else, which has to be there still
  const campaigns = await CampaignModel.find({ ...scope }, { _id: 1 }, write);
  await DeliveryModel.deleteMany({ organizationId, campaignId: among(campaigns) }, write);
  const imports = await ImportModel.find({ ...scope }, { _id: 1 }, write);
  await ImportRowModel.deleteMany({ organizationId, importId: among(imports) }, write);
  await removeTickets(scope, session);

  for (const name of mongoose.modelNames()) {
    const model = mongoose.model(name);
    if (model.schema.path('eventId')) await model.deleteMany({ ...scope }, write);
  }
  await events.deleteEvent(organizationId, eventId, session);
}
