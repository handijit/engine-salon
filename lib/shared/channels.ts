import {
  ENGINE_KIT_INTERNAL_CHANNELS,
  ENGINE_KIT_OPERATIONS,
  engineChannels,
} from "@handijitcom/engine-kit";
import type { ChannelAccess } from "@handijitcom/engine-kit";

import { RECORDS, SERVICE_RECORDS } from "./records";

/** The outputs main asks the data process for, never a page. */
const SALON_OUTPUT_CHANNELS = Object.freeze([
  "outputs.render",
  "outputs.merge",
  "outputs.excel",
] as const);

/** The hand-written operations (engine document section 5.2), each with its access. */
const SALON_OPERATIONS: Readonly<Record<string, ChannelAccess>> = Object.freeze(
  {
    "party.duplicates.find": "read",
    "party.duplicates.merge": "write",
    "party.alert.close": "write",
    "party.alert.ack": "write",
    "party.account.state": "read",
    "party.account.statement": "read",
    "party.account.due": "write",
    "party.account.debtors": "read",
    "party.client.summary": "read",
    "catalog.service.duration": "read",
    "catalog.interval.nextDue": "read",
    "staff.leave.preview": "read",
    "staff.leave.handover": "write",
    "staff.leave.undo": "write",
    "staff.absence.list": "read",
    "staff.absence.add": "write",
    "staff.absence.remove": "write",
    "resources.counter.post": "write",
    "calendar.day": "read",
    "calendar.slots.suggest": "read",
    "calendar.appointment.detail": "read",
    "calendar.appointment.book": "write",
    "calendar.appointment.move": "write",
    "calendar.appointment.transition": "write",
    "calendar.appointment.reminded": "write",
    "calendar.walkIn": "write",
    "calendar.step.start": "write",
    "calendar.step.finish": "write",
    "calendar.timers.due": "read",
    "calendar.reminders.list": "read",
    "calendar.hours.get": "read",
    "calendar.hours.save": "write",
    "calendar.closedDays.save": "write",
    "calendar.closedDays.remove": "write",
    "packages.sell": "write",
    "packages.detail": "read",
    "packages.usable": "read",
    "packages.freeze": "write",
    "packages.unfreeze": "write",
    "packages.extend": "write",
    "packages.cancel": "write",
    "packages.refund": "write",
    "packages.refund.preview": "read",
    "packages.installments.due": "read",
    "billing.pending": "read",
    "billing.receipt.open": "write",
    "billing.receipt.cover": "write",
    "billing.receipt.useSession": "write",
    "billing.items.find": "read",
    "billing.receipt.detail": "read",
    "billing.receipt.addLine": "write",
    "billing.receipt.updateLine": "write",
    "billing.receipt.removeLine": "write",
    "billing.receipt.discount": "write",
    "billing.receipt.pay": "write",
    "billing.refund": "write",
    "billing.collect": "write",
    "billing.payment.detail": "read",
    "billing.collect.reverse": "write",
    "billing.deposit.list": "read",
    "billing.deposit.take": "write",
    "billing.deposit.forfeit": "write",
    "billing.invoice.draft": "write",
    "billing.invoice.return": "write",
    "billing.invoice.issue": "write",
    "billing.invoice.detail": "read",
    "billing.invoice.eInvoice.check": "read",
    "billing.invoice.eInvoice": "read",
    "billing.invoice.eArchive.portal": "read",
    "billing.invoice.eDocument": "write",
    "billing.tips.pool": "read",
    "billing.tips.distribute": "write",
    "treasury.session.read": "write",
    "treasury.session.close": "write",
    "treasury.session.list": "read",
    "dashboard.today": "read",
    "dashboard.report.list": "read",
    "dashboard.report.get": "read",
    "dashboard.report.page": "read",
  }
);

/** The engine's channels: the records', the shared operations and its own. */
const SALON_CHANNELS = engineChannels({
  records: [...RECORDS, ...SERVICE_RECORDS],
  operations: { ...ENGINE_KIT_OPERATIONS, ...SALON_OPERATIONS },
  internal: [...ENGINE_KIT_INTERNAL_CHANNELS, ...SALON_OUTPUT_CHANNELS],
});

export { SALON_CHANNELS, SALON_OPERATIONS, SALON_OUTPUT_CHANNELS };
