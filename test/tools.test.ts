import { describe, expect, it, vi } from "vitest";
import { HttpClient } from "../src/client.js";
import { DemoClient } from "../src/demo.js";
import type { MyobClient, Row } from "../src/client.js";
import { buildServer } from "../src/server.js";
import * as t from "../src/tools.js";

describe("tools on demo books", () => {
  const c = new DemoClient();

  it("lists overdue invoices oldest first with ageing buckets", async () => {
    const r = await t.overdueInvoices(c);
    expect(r.count).toBe(4);
    expect(r.total_overdue).toBe(480 + 5800 + 14000 + 8400);
    expect(r.invoices[0].number).toBe("INV00004");
    expect(r.ageing.map((b) => b.count)).toEqual([1, 1, 1, 1]);
    expect(r.headline).toContain("$28,680");
  });

  it("summarizes cash owed, overdue and received", async () => {
    const r = await t.cashSummary(c, 30);
    expect(r.total_owed).toBe(480 + 5800 + 1720 + 14000 + 8400 + 3900);
    expect(r.overdue).toBe(28680);
    expect(r.received_last_days).toEqual({ days: 30, amount: 1250, payments: 1 });
  });

  it("shows a customer's balance and open invoices", async () => {
    const [k] = await t.customerBalance(c, "keilor");
    expect(k.name).toBe("Keilor Builders");
    expect(k.open_invoices).toHaveLength(2);
    expect(k.overdue).toBe(22400);
  });

  it("filters and searches invoices", async () => {
    expect(await t.listInvoices(c, { status: "Closed" })).toHaveLength(2);
    const hits = await t.listInvoices(c, { search: "northside" });
    expect(hits.map((i) => i.number).sort()).toEqual(["INV00002", "INV00003"]);
  });

  it("lists recent payments", async () => {
    expect(await t.recentPayments(c, 60)).toHaveLength(2);
    expect(await t.recentPayments(c, 10)).toHaveLength(1);
  });
});

describe("chase_plan and draft_reminder on demo books", () => {
  const c = new DemoClient();

  it("produces all four outcomes and the headline", async () => {
    const r = await t.chasePlan(c);
    const by = (o: string) => r.rows.filter((x) => x.outcome === o).map((x) => x.number);
    expect(by("Chase 1")).toEqual(["INV00001"]);
    expect(by("Chase 2")).toEqual(["INV00002"]);
    expect(by("Call the customer")).toEqual(["INV00004", "INV00005"]);
    expect(by("Skip").sort()).toEqual(["INV00003", "INV00007"]);
    expect(r.headline).toBe("4 invoices to chase: 1 friendly reminder, 1 firm reminder, 2 calls for you. 2 skipped.");
    expect(r.rows.every((x) => x.reason.length > 0)).toBe(true);
  });

  it("skips not-yet-due, listed (disputed) and recently paid customers", async () => {
    const r = await t.chasePlan(c, { skip: ["INV00005", "i-2"] });
    expect(r.rows.find((x) => x.number === "INV00003")!.reason).toMatch(/Not due yet/);
    expect(r.rows.find((x) => x.number === "INV00005")!.reason).toMatch(/skip list/);
    expect(r.rows.find((x) => x.number === "INV00002")!.outcome).toBe("Skip");

    // Harper Family pays 2 days ago: their 14 day overdue invoice is paused.
    const paid: MyobClient = {
      async list(endpoint, opts) {
        const rows: Row[] = await c.list(endpoint, opts);
        if (endpoint !== "Sale/CustomerPayment") return rows;
        const d = new Date(); d.setDate(d.getDate() - 2);
        return [...rows, { UID: "p-x", Date: `${d.toISOString().slice(0, 10)}T00:00:00`, Customer: { UID: "c-1", Name: "Harper Family" }, AmountReceived: 100 }];
      },
    };
    const p = await t.chasePlan(paid);
    const row = p.rows.find((x) => x.number === "INV00001")!;
    expect(row.outcome).toBe("Skip");
    expect(row.reason).toMatch(/logged a payment/);
  });

  it("does not chase invoices only a few days late", async () => {
    const early: MyobClient = {
      async list(endpoint, opts) {
        const rows: Row[] = await c.list(endpoint, opts);
        if (endpoint !== "Sale/Invoice") return rows;
        const d = new Date(); d.setDate(d.getDate() - 3);
        return [...rows, { UID: "i-e", Number: "INV00099", Date: d.toISOString(), Customer: { UID: "c-9", Name: "Early Co" }, TotalAmount: 100, BalanceDueAmount: 100, Status: "Open", Terms: { DueDate: d.toISOString() } }];
      },
    };
    const row = (await t.chasePlan(early)).rows.find((x) => x.number === "INV00099")!;
    expect(row.outcome).toBe("Skip");
    expect(row.reason).toMatch(/Only 3 days late/);
  });

  it("dry-run previews the email and sends nothing", async () => {
    const r = await t.draftReminder(c, "i-1");
    expect(r.status).toBe("Dry run. Nothing sent.");
    expect(r.sent).toBe(false);
    expect((r as any).body).toContain("$480");
    expect((r as any).body).toContain("INV00001");
    expect((r as any).word_count).toBeLessThan(120);
  });

  it("confirm=true says Ready to send, still sends nothing, and the firm stage is firmer", async () => {
    const r: any = await t.draftReminder(c, "i-2", true);
    expect(r.status).toBe("Ready to send");
    expect(r.sent).toBe(false);
    expect(r.note).toMatch(/cannot send email/);
    expect(r.body).toContain("$5,800");
    expect(r.body).toContain("within 7 days");
    expect(r.word_count).toBeLessThan(120);
  });

  it("writes no email for calls or skipped invoices", async () => {
    const call: any = await t.draftReminder(c, "i-4", true);
    expect(call.status).toMatch(/No email/);
    expect(call.body).toBeUndefined();
    const skip: any = await t.draftReminder(c, "i-3", true);
    expect(skip.status).toMatch(/No reminder/);
    expect(skip.body).toBeUndefined();
    expect((await t.draftReminder(c, "nope")).status).toMatch(/No open invoice/);
  });
});

describe("tool registration gate", () => {
  const names = (s: ReturnType<typeof buildServer>) => Object.keys((s as any)._registeredTools);
  it("only registers draft_reminder when writes are allowed", () => {
    const c = new DemoClient();
    expect(names(buildServer(c))).toContain("chase_plan");
    expect(names(buildServer(c))).not.toContain("draft_reminder");
    expect(names(buildServer(c, { allowWrites: true }))).toContain("draft_reminder");
  });
});

describe("HttpClient", () => {
  const cfg = { apiKey: "key", companyFileUri: "https://api.myob.com/accountright/abc", accessToken: "tok", cfUsername: "Administrator", cfPassword: "" };

  it("sends the MYOB headers, filter and paging", async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ Items: [{ UID: 1 }], NextPageLink: "https://api.myob.com/accountright/abc/Sale/Invoice?$skip=400" })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ Items: [{ UID: 2 }], NextPageLink: null })));
    const rows = await new HttpClient({ ...cfg }, f as unknown as typeof fetch).list("Sale/Invoice", { filter: "Status eq 'Open'" });
    expect(rows).toHaveLength(2);
    const [url, init] = f.mock.calls[0];
    expect(url).toContain("/accountright/abc/Sale/Invoice?%24filter=Status%20eq%20%27Open%27");
    const h = init.headers as Record<string, string>;
    expect(h["x-myobapi-key"]).toBe("key");
    expect(h["x-myobapi-version"]).toBe("v2");
    expect(h.Authorization).toBe("Bearer tok");
    expect(h["x-myobapi-cftoken"]).toBe(Buffer.from("Administrator:").toString("base64"));
  });

  it("refreshes an expired token once and retries", async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(new Response("", { status: 401 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: "new", refresh_token: "r2" })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ Items: [] })));
    await new HttpClient({ ...cfg, refreshToken: "r1", clientSecret: "s" }, f as unknown as typeof fetch).list("Contact/Customer");
    expect(f.mock.calls[1][0]).toBe("https://secure.myob.com/oauth2/v1/authorize");
    expect((f.mock.calls[2][1].headers as Record<string, string>).Authorization).toBe("Bearer new");
  });

  it("explains a 401 when it can't refresh", async () => {
    const f = vi.fn().mockResolvedValue(new Response("", { status: 401 }));
    await expect(new HttpClient({ ...cfg }, f as unknown as typeof fetch).list("Sale/Invoice")).rejects.toThrow(/credentials/);
  });

  it("refuses to start without a key or company file", () => {
    expect(() => new HttpClient({ apiKey: "", companyFileUri: "x" })).toThrow(/MYOB_API_KEY/);
    expect(() => new HttpClient({ apiKey: "k", companyFileUri: "" })).toThrow(/COMPANY_FILE/);
  });
});
