# Changelog

## 5.19.0 — 2026-12-21

- First release, at the same version as the Claude, Codex and API-key plugins.
- Thegram panel in Orca's right sidebar: vaults, folders, documents by heading, and the work Thegram holds for you. Read-only. The panel has no network; its worker calls `https://vault.thegram.one/mcp` with a scoped API key kept in Orca's secret store.
- `thegram` MCP server for the agents Orca launches. Each agent signs in with Thegram's OAuth itself.
- Permission asked: `secrets:own`. Execution profile: `trusted-worker`. Needs Orca 1.4.276 or newer.
