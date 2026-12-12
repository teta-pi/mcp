# TETA+PI MCP Server

[![CodeQL](https://github.com/teta-pi/mcp/actions/workflows/codeql.yml/badge.svg)](https://github.com/teta-pi/mcp/actions/workflows/codeql.yml) [![Dependency audit](https://github.com/teta-pi/mcp/actions/workflows/npm-audit.yml/badge.svg)](https://github.com/teta-pi/mcp/actions/workflows/npm-audit.yml) [![Deploy](https://github.com/teta-pi/mcp/actions/workflows/deploy.yml/badge.svg)](https://github.com/teta-pi/mcp/actions/workflows/deploy.yml) [![Typecheck & test](https://github.com/teta-pi/mcp/actions/workflows/test.yml/badge.svg)](https://github.com/teta-pi/mcp/actions/workflows/test.yml)

TypeScript server exposing the **TETA+PI** verified entity registry to AI
agents via the [Model Context Protocol](https://modelcontextprotocol.io).
Live at [`mcp.tetapi.dev`](https://mcp.tetapi.dev).

## Connect

```yaml
mcp_servers:
  - name: teta-pi
    url: https://mcp.tetapi.dev/mcp
```

No auth required yet — all tools are read-only. Rate-limited per IP
(see `docs/mcp.md` in `teta-pi/infra`).

## Tools (7)
| Tool | Purpose |
|---|---|
| `teta_search` | search verified entities by name/type/country |
| `teta_resolve_intent` | **flagship** — TWIRA-ranked routing from a natural-language intent, with `entity_types` + `min_trust` filters |
| `teta_verify_entity` | full verified profile + registry attestation |
| `teta_get_profile` | public profile + public blocks |
| `teta_verify_endpoint` | confirm a domain/endpoint belongs to a verified entity |
| `teta_verify_claim` | check a claim against an entity's verified blocks |
| `teta_get_proof` | raw cryptographic proof — registry hash, device signatures (Pi CAM, ECDSA P-256), Bitcoin OTS depth + downloadable `.ots` files |

Stateless — every call hits `api.tetapi.dev` over HTTP. HTTP + SSE transport,
one session per client (`@modelcontextprotocol/sdk`).

## Docs
Canonical docs live in `teta-pi/infra`, our internal infrastructure docs
repo (private).

## License
MIT © 2026 TETA+PI · tetapi.dev
