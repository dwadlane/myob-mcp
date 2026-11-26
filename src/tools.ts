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
