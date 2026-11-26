# Changelog

All notable changes to MYOB MCP Server are listed here.

## 0.1.0 (2026-11-27)

First release. A Model Context Protocol server that connects Claude to MYOB AccountRight invoices, payments and customer balances.

- Read-only tools for overdue invoices, cash position and customer balances.
- Demo mode with no API key, using demo books for a fictional Melbourne electrician.
- Refreshes an expired OAuth token once and retries.
- Tests and CI on every push.
