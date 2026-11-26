import type { MyobClient, Row } from "./client.js";

/** Fictional books for Bright Spark Electrical. Dates are relative to today so ageing always has something to show. */
const iso = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.toISOString().slice(0, 10)}T00:00:00`;
};

export function demoData(): Record<string, Row[]> {
  const c = (uid: string, name: string, balance: number) => ({ UID: uid, CompanyName: name, IsIndividual: false, IsActive: true, CurrentBalance: balance });
  const customers = [
    c("c-1", "Harper Family", 480), c("c-2", "Northside Cafe", 7520), c("c-3", "Keilor Builders", 22400),
    c("c-4", "Dana Whitfield", 0), c("c-5", "Greenvale Dental", 3900),
  ];
  const name = (uid: string) => customers.find((x) => x.UID === uid)!.CompanyName;
  const inv = (n: number, cust: string, issuedDays: number, total: number, balance: number) => ({
    UID: `i-${n}`, Number: `INV${String(n).padStart(5, "0")}`, Date: iso(issuedDays),
    Customer: { UID: cust, Name: name(cust) }, TotalAmount: total, BalanceDueAmount: balance,
    Status: balance > 0 ? "Open" : "Closed", Terms: { DueDate: iso(issuedDays + 14) },
  });
  const invoices = [
    inv(1, "c-1", -28, 480, 480),          // 14 days overdue
    inv(2, "c-2", -50, 5800, 5800),        // 36 days overdue
    inv(3, "c-2", -10, 1720, 1720),        // not due yet
    inv(4, "c-3", -110, 14000, 14000),     // 96 days overdue
    inv(5, "c-3", -78, 8400, 8400),        // 64 days overdue
    inv(6, "c-4", -30, 1250, 0),           // paid
    inv(7, "c-5", -5, 3900, 3900),         // not due yet
    inv(8, "c-1", -60, 920, 0),            // paid
  ];
  const pay = (n: number, cust: string, days: number, amount: number, invUid: string) => ({
    UID: `p-${n}`, Date: iso(days), Customer: { UID: cust, Name: name(cust) }, AmountReceived: amount,
    Invoices: [{ UID: invUid, AmountApplied: amount }],
  });
  const payments = [pay(1, "c-4", -6, 1250, "i-6"), pay(2, "c-1", -40, 920, "i-8")];
  return { "Contact/Customer": customers, "Sale/Invoice": invoices, "Sale/CustomerPayment": payments };
}

export class DemoClient implements MyobClient {
  private readonly data = demoData();
  async list(endpoint: string): Promise<Row[]> {
    return [...(this.data[endpoint] ?? [])];
  }
}
