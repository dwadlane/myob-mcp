# Changelog

All notable changes to MYOB MCP Server are listed here.

## 0.2.0 (2026-11-27)

- New read tool `chase_plan`: for every open invoice, Chase 1 (7 to 20 days overdue), Chase 2 (21 to 40), Call the customer (over 40, no email) or Skip, with a one-line reason and a plain-English headline.
- Skips invoices not yet due, customers with a payment logged in the last 7 days, and a configurable skip list (`MYOB_SKIP_INVOICES` or the `skip` input).
- New gated tool `draft_reminder`: writes the reminder email for one invoice, under 120 words, from the data only. Dry run unless `confirm=true`. It never sends email. Registered only when `MYOB_ALLOW_WRITES=1`, or always in demo mode.
- Demo books now produce all four outcomes.
- 16 tests.

## 0.1.0 (2026-11-27)

First release. A Model Context Protocol server that connects Claude to MYOB AccountRight invoices, payments and customer balances.

- Read-only tools for overdue invoices, cash position and customer balances.
- Demo mode with no API key, using demo books for a fictional Melbourne electrician.
- Refreshes an expired OAuth token once and retries.
- Tests and CI on every push.
