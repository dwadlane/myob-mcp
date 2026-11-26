# Security Policy

## Reporting a Problem

If you find a security issue, please email dwad@gaps2gains.com with the details and steps to reproduce. Please don't post it in a public issue first. We reply within a few business days and will credit you if you want.

## How MYOB MCP Server Handles Your Data

- **Read-only.** The server only reads. It can never change your books.
- **Your keys stay on your machine.** `MYOB_API_KEY`, `MYOB_ACCESS_TOKEN` and the optional refresh settings are read from environment variables and sent only to MYOB. We never log them, and they never go to us.
- Demo mode makes no network calls to MYOB.

## Supported Versions

The latest release gets fixes.
