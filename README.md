# Thegram for Orca

Thegram is the AI knowledge base for enterprise AX: it turns scattered documents and decisions into linked goals, decisions, requirements, evidence and sources that people and agents read as one record, with every change kept as history. This plugin brings it into [Orca](https://orca.dev) two ways:

- **A Thegram panel in the right sidebar.** Browse your vaults and folders, open a document by its headings, see the work Thegram holds for you and search by words. It is read-only.
- **A `thegram` MCP server for the agents Orca launches.** Claude Code, Codex and the other agents get Thegram's tools to find, count, cite and (when you ask) save records.

It needs the Orca desktop app, version 1.4.276 or newer.

## Install

```sh
orca plugin install thegram-one/thegram-plugin-orca
```

Orca shows what the plugin would be allowed to do and asks you to approve it:

- It runs its own code in a separate Node.js process on your computer. That code is the panel's worker, the only part that talks to Thegram.
- It stores and reads secrets in the plugin's own encrypted file. The worker keeps your API key there.
- It adds the Thegram panel and the `thegram` MCP server.

## Sidebar panel

1. In Thegram, open **Settings > Connect AI** (https://vault.thegram.one/settings/ai-connect) and make an API key for Orca. Give it only the vaults you need and read access. A key expires, and its secret is shown once.
2. Open the **Thegram** tab in Orca's right sidebar, paste the key and press **Connect**. Orca keeps it in its secret store (the operating system's key store; where there is none, Orca refuses to store it). The panel never reads it back, and the worker sends it only to `https://vault.thegram.one/mcp`. A key Thegram refuses is not stored.
3. **Vaults** lists the vaults the key reaches; shared vaults say they are read only. Open a folder to see its documents (a long folder is read in pages, up to 500 entries) and a document to read its first section; pick another heading to read that one. **Open in Thegram** shows the document on the web.
4. **Work** lists the work Thegram holds for the person the key belongs to in one vault you pick, with how many items are yours, blocked and in all. Open a row to read its document.
5. **Search** finds documents and records by their words, best match first. The results are candidates, not a count; open one to read it.

The close button in the panel removes the key from Orca. To stop server access, revoke the key in **Settings > Connect AI**.

Reads follow your key's scope. If Thegram refuses a vault, the panel shows its message instead of an empty list.

## Agents

Orca lists the server under **Settings > MCP servers > From plugins** and offers it to every agent it launches. You choose the agents and workspaces in that list. Changes apply to new sessions.

Thegram signs people in with OAuth, and Orca's own sign-in cannot do that, so each agent signs in itself:

- Claude Code: run `/mcp`, choose `thegram` and select **Authenticate**.
- Codex: run `codex mcp login thegram`.

Installing the plugin alone does not give an agent access to your data. Do not also install the `thegram-cloud` plugin or add another `thegram` server to the same agent: two registrations give the agent two sets of the same tools.

Orca plugins cannot carry a skill. The Thegram server sends its rules to every connection (its instructions and the `vault_skill` tool), so there is nothing to install for it.

## Data and permissions

The worker calls `https://vault.thegram.one/mcp` only for what you open or press in the panel. A request holds the vault, folder, document and heading you opened, or the vault whose work you ask for, and your key in the `Authorization` header. The server returns what the key may read. The plugin has no analytics and sends nothing to anyone else. Its source is in this repository, not minified.

- Privacy: https://vault.thegram.one/legal/privacy
- Terms: https://vault.thegram.one/legal/terms
- Docs: https://docs.thegram.one
- Support: https://github.com/thegram-one/thegram-plugin-orca/issues

## Develop

```sh
orca plugin types .        # writes .orca/types
tsc -p .                   # type-check
orca plugin test .         # worker and panel tests, no network
orca plugin check .        # draws the panel for each scenario in src/panel.check.ts
orca plugin dev load .     # load this folder into Orca (asks for approval)
```

`src/worker.ts` is the only code that touches the network; `src/panel.tsx` has none and asks the worker with `plugin.request`. The request shapes are in `src/protocol.ts`.

The listing cover and screenshots in `assets/` are made from `orca plugin shot` images of this panel over made-up data, which `scripts/listing/render.sh` lays out with headless Chrome and packs with `cwebp`. No real vault appears in them.

License: [Apache-2.0](LICENSE). [NOTICE](NOTICE) reserves the Thegram name and logo; the Thegram service is provided under its own [terms](https://vault.thegram.one/legal/terms).
