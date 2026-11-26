import { describe, expect, it, vi } from "vitest";
import { HttpClient } from "../src/client.js";
import { DemoClient } from "../src/demo.js";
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
