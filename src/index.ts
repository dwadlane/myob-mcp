#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { HttpClient } from "./client.js";
import { DemoClient } from "./demo.js";
import { buildServer } from "./server.js";

const e = process.env;
const demo = e.MYOB_DEMO === "1" || !e.MYOB_API_KEY;
const client = demo
  ? new DemoClient()
  : new HttpClient({
      apiKey: e.MYOB_API_KEY!,
      companyFileUri: e.MYOB_COMPANY_FILE_URI ?? "",
      accessToken: e.MYOB_ACCESS_TOKEN,
      refreshToken: e.MYOB_REFRESH_TOKEN,
      clientSecret: e.MYOB_CLIENT_SECRET,
      cfUsername: e.MYOB_CF_USERNAME,
      cfPassword: e.MYOB_CF_PASSWORD,
    });

if (demo) console.error("myob-mcp: no MYOB_API_KEY, running on demo data (Bright Spark Electrical).");
const allowWrites = demo || e.MYOB_ALLOW_WRITES === "1";
const skip = (e.MYOB_SKIP_INVOICES ?? "").split(",").map((x) => x.trim()).filter(Boolean);
await buildServer(client, { allowWrites, skip }).connect(new StdioServerTransport());
