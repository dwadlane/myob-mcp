import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { MyobClient } from "./client.js";
import * as t from "./tools.js";

const text = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const safe = <A,>(fn: (a: A) => Promise<unknown>) => async (a: A) => {
  try {
    return text(await fn(a));
  } catch (e) {
    return { isError: true, content: [{ type: "text" as const, text: e instanceof Error ? e.message : String(e) }] };
  }
};

export function buildServer(client: MyobClient) {
  const server = new McpServer({ name: "myob-mcp", version: "0.1.0" });
  const read = { readOnlyHint: true, openWorldHint: true };

  server.registerTool("overdue_invoices", {
    title: "Overdue invoices",
    description: "Unpaid invoices past their due date, most overdue first, with an ageing breakdown and total. Use for 'who owes us money?'",
    inputSchema: {},
    annotations: read,
  }, safe(() => t.overdueInvoices(client)));

  server.registerTool("cash_summary", {
    title: "Cash summary",
    description: "Total customers owe, how much is overdue, and payments received over recent days.",
    inputSchema: { days: z.number().int().min(1).max(365).default(30) },
    annotations: read,
  }, safe(({ days }) => t.cashSummary(client, days)));

  server.registerTool("customer_balance", {
    title: "Customer balance",
    description: "A customer's balance and open invoices, by name search.",
    inputSchema: { search: z.string().min(1) },
    annotations: read,
  }, safe(({ search }) => t.customerBalance(client, search)));

  server.registerTool("list_invoices", {
    title: "List invoices",
    description: "Invoices newest first, optionally Open or Closed only, searchable by number or customer.",
    inputSchema: {
      status: z.enum(["Open", "Closed"]).optional(),
      search: z.string().optional(),
      limit: z.number().int().min(1).max(100).default(25),
    },
    annotations: read,
  }, safe((a) => t.listInvoices(client, a)));

  server.registerTool("recent_payments", {
    title: "Recent payments",
    description: "Customer payments received over recent days, newest first.",
    inputSchema: { days: z.number().int().min(1).max(365).default(30) },
    annotations: read,
  }, safe(({ days }) => t.recentPayments(client, days)));

  return server;
}
