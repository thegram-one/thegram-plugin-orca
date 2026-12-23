# Changelog

## 5.19.3 — 2026-12-23

- Search reads the shorter answer Thegram is about to give, which lists hits by document. It still reads the one it gives today. Update before Thegram changes over: an older version would show rows without a name.

## 5.19.2 — 2026-12-21

- The Work tab no longer fails on a vault where more than 20 items are yours. The panel asked Thegram for 100 rows; Thegram answers at most 20 and refused the rest as incomplete, so the tab showed an error. It now asks for 20 and says "Showing the first 20 of N that are yours" when there are more.

## 5.19.1 — 2026-12-21

- Folders and sections are read in full. A folder of more than 50 documents showed only its first page; the worker now follows Thegram's pages up to 500 entries and the panel says when more were left out. A long section is read in pages up to 20,000 characters and says when it was cut.
- New Search tab: documents and records by their words, best match first.
- The Work tab picks the first vault for you, shows how many items are yours, blocked and in all, and opens a row's document.
- A document opens on its first section. Loading, empty and error states are drawn: placeholders while Thegram answers, a message when a key reaches no vault, and a callout with Try again when Thegram does not answer or refuses the key.
- Shared vaults say they are read only. The panel carries the Thegram mark on its connect screen and header.
- Listing: a cover and five screenshots made from made-up data.

## 5.19.0 — 2026-12-21

- First release, at the same version as the Claude, Codex and API-key plugins.
- Thegram panel in Orca's right sidebar: vaults, folders, documents by heading, and the work Thegram holds for you. Read-only. The panel has no network; its worker calls `https://vault.thegram.one/mcp` with a scoped API key kept in Orca's secret store.
- `thegram` MCP server for the agents Orca launches. Each agent signs in with Thegram's OAuth itself.
- Permission asked: `secrets:own`. Execution profile: `trusted-worker`. Needs Orca 1.4.276 or newer.
