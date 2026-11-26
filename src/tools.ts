import type { MyobClient, Row } from "./client.js";

const num = (v: unknown) => Number(v ?? 0) || 0;
const day = (v: unknown) => String(v ?? "").slice(0, 10);
const money = (n: number) => `$${Math.round(n).toLocaleString("en-AU")}`;
const daysBetween = (from: string, now: Date) => Math.floor((now.getTime() - Date.parse(from.slice(0, 10))) / 86_400_000);
const custName = (r: Row) => String(r.Customer?.Name ?? r.CompanyName ?? `${r.FirstName ?? ""} ${r.LastName ?? ""}`.trim() ?? "Unknown");

function invoiceView(i: Row, now: Date) {
  const due = day(i.Terms?.DueDate) || day(i.Date);
  const overdue = Math.max(0, daysBetween(due, now));
  return {
    uid: String(i.UID),
    customer_uid: String(i.Customer?.UID ?? ""),
    number: String(i.Number ?? ""),
    customer: custName(i),
    issued: day(i.Date),
    due,
    total: num(i.TotalAmount),
    balance_due: num(i.BalanceDueAmount),
    days_overdue: num(i.BalanceDueAmount) > 0 ? overdue : 0,
  };
}

const BUCKETS = [
  ["1 to 30 days", 1, 30],
  ["31 to 60 days", 31, 60],
  ["61 to 90 days", 61, 90],
  ["Over 90 days", 91, Infinity],
] as const;

async function openInvoices(c: MyobClient, now: Date) {
  const rows = await c.list("Sale/Invoice", { filter: "Status eq 'Open'", orderby: "Date" });
  return rows.filter((i) => i.Status === "Open" && num(i.BalanceDueAmount) > 0).map((i) => invoiceView(i, now));
}

/** Who owes money and how late it is. The list an Owner should work through every Monday. */
export async function overdueInvoices(c: MyobClient, now = new Date()) {
  const late = (await openInvoices(c, now)).filter((i) => i.days_overdue > 0).sort((a, b) => b.days_overdue - a.days_overdue);
  const total = late.reduce((s, i) => s + i.balance_due, 0);
  const ageing = BUCKETS.map(([label, lo, hi]) => {
    const inB = late.filter((i) => i.days_overdue >= lo && i.days_overdue <= hi);
    return { bucket: label, count: inB.length, amount: inB.reduce((s, i) => s + i.balance_due, 0) };
  });
  return {
    count: late.length,
    total_overdue: total,
    headline: late.length ? `${money(total)} is overdue across ${late.length} invoices. The oldest is ${late[0].days_overdue} days late.` : "Nothing overdue. Lovely.",
    ageing,
    invoices: late,
  };
}

export async function cashSummary(c: MyobClient, days = 30, now = new Date()) {
  const open = await openInvoices(c, now);
  const since = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  const payments = (await c.list("Sale/CustomerPayment", { filter: `Date ge datetime'${since}T00:00:00'` })).filter((p) => day(p.Date) >= since);
  const owed = open.reduce((s, i) => s + i.balance_due, 0);
  const overdue = open.filter((i) => i.days_overdue > 0).reduce((s, i) => s + i.balance_due, 0);
  const received = payments.reduce((s, p) => s + num(p.AmountReceived), 0);
  return {
    total_owed: owed,
    overdue,
    not_yet_due: owed - overdue,
    received_last_days: { days, amount: received, payments: payments.length },
    headline: `Customers owe ${money(owed)}, ${money(overdue)} of it overdue. ${money(received)} came in over the last ${days} days.`,
  };
}

export async function customerBalance(c: MyobClient, search: string, now = new Date()) {
  const q = search.toLowerCase();
  const customers = (await c.list("Contact/Customer")).filter((r) => custName(r).toLowerCase().includes(q)).slice(0, 10);
  const open = await openInvoices(c, now);
  return customers.map((r) => {
    const mine = open.filter((i) => i.customer === custName(r));
    return {
      uid: String(r.UID),
      name: custName(r),
      balance: num(r.CurrentBalance),
      open_invoices: mine,
      overdue: mine.filter((i) => i.days_overdue > 0).reduce((s, i) => s + i.balance_due, 0),
    };
  });
}

export async function listInvoices(c: MyobClient, opts: { status?: "Open" | "Closed"; search?: string; limit?: number }, now = new Date()) {
  const rows = await c.list("Sale/Invoice", { filter: opts.status ? `Status eq '${opts.status}'` : undefined, orderby: "Date desc" });
  const q = opts.search?.toLowerCase();
  return rows
    .filter((i) => !opts.status || i.Status === opts.status)
    .map((i) => ({ ...invoiceView(i, now), status: String(i.Status) }))
    .filter((i) => !q || `${i.number} ${i.customer}`.toLowerCase().includes(q))
    .sort((a, b) => b.issued.localeCompare(a.issued))
    .slice(0, opts.limit ?? 25);
}

export async function recentPayments(c: MyobClient, days = 30, now = new Date()) {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  return (await c.list("Sale/CustomerPayment", { filter: `Date ge datetime'${since}T00:00:00'`, orderby: "Date desc" }))
    .filter((p) => day(p.Date) >= since)
    .map((p) => ({ date: day(p.Date), customer: custName(p), amount: num(p.AmountReceived) }))
    .sort((a, b) => b.date.localeCompare(a.date));
}

export type Outcome = "Chase 1" | "Chase 2" | "Call the customer" | "Skip";

export interface ChaseOptions {
  /** Invoice UIDs or numbers to leave alone, such as a disputed invoice. */
  skip?: string[];
  /** A payment logged within this many days pauses the chase. Default 7. */
  recentPaymentDays?: number;
}

const stageFor = (daysOverdue: number): Outcome | null =>
  daysOverdue >= 41 ? "Call the customer" : daysOverdue >= 21 ? "Chase 2" : daysOverdue >= 7 ? "Chase 1" : null;

/** Decide, for every open invoice, whether to send a friendly note, a firm note, ask the Owner to call, or leave it alone. */
export async function chasePlan(c: MyobClient, opts: ChaseOptions = {}, now = new Date()) {
  const open = await openInvoices(c, now);
  const days = opts.recentPaymentDays ?? 7;
  const since = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  const payments = (await c.list("Sale/CustomerPayment", { filter: `Date ge datetime'${since}T00:00:00'` })).filter((p) => day(p.Date) >= since);
  const paidRecently = new Set(payments.flatMap((p) => [String(p.Customer?.UID ?? ""), custName(p)]).filter(Boolean));
  const skipList = new Set((opts.skip ?? []).map((s) => s.trim().toLowerCase()).filter(Boolean));

  const rows = open
    .map((i) => {
      let outcome: Outcome;
      let reason: string;
      if (skipList.has(i.uid.toLowerCase()) || skipList.has(i.number.toLowerCase())) {
        outcome = "Skip";
        reason = "On the skip list, for example a disputed invoice. Left for the Owner.";
      } else if (i.days_overdue === 0) {
        outcome = "Skip";
        reason = `Not due yet. Due ${i.due}.`;
      } else if (paidRecently.has(i.customer_uid) || paidRecently.has(i.customer)) {
        outcome = "Skip";
        reason = `${i.customer} logged a payment in the last ${days} days.`;
      } else {
        const stage = stageFor(i.days_overdue);
        if (!stage) {
          outcome = "Skip";
          reason = `Only ${i.days_overdue} days late. We wait until day 7.`;
        } else {
          outcome = stage;
          reason =
            stage === "Chase 1" ? `${i.days_overdue} days overdue. A friendly reminder.`
            : stage === "Chase 2" ? `${i.days_overdue} days overdue. A firmer reminder.`
            : `${i.days_overdue} days overdue. Over 40 days, so the Owner phones. No email.`;
        }
      }
      return { uid: i.uid, number: i.number, customer: i.customer, amount: i.balance_due, due: i.due, days_overdue: i.days_overdue, outcome, reason };
    })
    .sort((a, b) => b.days_overdue - a.days_overdue);

  const n = (o: Outcome) => rows.filter((r) => r.outcome === o).length;
  const chase = rows.length - n("Skip");
  const plural = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  return {
    to_chase: chase,
    skipped: n("Skip"),
    headline: chase
      ? `${plural(chase, "invoice", "invoices")} to chase: ${plural(n("Chase 1"), "friendly reminder", "friendly reminders")}, ${plural(n("Chase 2"), "firm reminder", "firm reminders")}, ${plural(n("Call the customer"), "call", "calls")} for you. ${n("Skip")} skipped.`
      : `Nothing to chase. ${n("Skip")} skipped.`,
    rows,
  };
}

/** Writes the reminder email for one invoice. It never sends anything: MYOB has no send endpoint. */
export async function draftReminder(c: MyobClient, uid: string, confirm = false, opts: ChaseOptions = {}, now = new Date()) {
  const plan = await chasePlan(c, opts, now);
  const row = plan.rows.find((r) => r.uid === uid);
  if (!row) return { found: false, status: `No open invoice with UID ${uid}.` };
  const base = { invoice: row.number, customer: row.customer, outcome: row.outcome, sent: false as const };
  if (row.outcome === "Skip") return { ...base, status: `No reminder: ${row.reason}` };
  if (row.outcome === "Call the customer") return { ...base, status: `No email. ${row.reason} Over to you.` };
  const amount = money(row.amount);
  const subject = row.outcome === "Chase 1" ? `Friendly reminder: invoice ${row.number}` : `Overdue: invoice ${row.number}`;
  const body = row.outcome === "Chase 1"
    ? `Hi ${row.customer},\n\nA quick reminder that invoice ${row.number} for ${amount} was due on ${row.due} and is ${row.days_overdue} days overdue. If it has already been paid, thank you, and please ignore this note.\n\nOtherwise, could you arrange payment this week? Let us know if you need anything from us.\n\nKind regards,\nAccounts`
    : `Hi ${row.customer},\n\nInvoice ${row.number} for ${amount} was due on ${row.due} and is now ${row.days_overdue} days overdue. We haven't yet received payment or a reply.\n\nPlease pay in full within 7 days, or contact us today if there is a problem we should know about.\n\nKind regards,\nAccounts`;
  const word_count = body.split(/\s+/).filter(Boolean).length;
  return confirm
    ? { ...base, status: "Ready to send", note: "Nothing has been sent. Copy this into your email. This server cannot send email.", subject, body, word_count }
    : { ...base, status: "Dry run. Nothing sent.", note: "Call again with confirm=true to get the final email.", subject, body, word_count };
}
