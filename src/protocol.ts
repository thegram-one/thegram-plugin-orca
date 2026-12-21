// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
export {}

declare module 'orca' {
  interface PluginRequests {
    /** Whether an API key is stored. */
    'key.status': { output: { connected: boolean } }
    /** Checks the key against Thegram, then stores it. Rejects when Thegram refuses it. */
    'key.save': { input: { key: string }; output: { connected: boolean } }
    'key.clear': { output: { connected: boolean } }
    /** The vaults (`ref` '@mounts'), or what a vault or folder holds. */
    'vault.children': {
      input: { ref: string }
      output: { entries: { ref: string; name: string; kind: 'vault' | 'folder' | 'document' }[] }
    }
    /** A document's title, its address in Thegram and its headings. */
    'doc.outline': {
      input: { ref: string }
      output: { title: string; open: string | null; headings: string[] }
    }
    /** One section of a document, as Markdown. */
    'doc.section': { input: { ref: string; heading: string }; output: { text: string } }
    /** The work the connection's person holds in one vault, and the counts Thegram's board shows. */
    'work.list': {
      input: { scope: string }
      output: {
        mine: number
        blocked: number
        items: { ref: string; title: string; status: string; kind: string }[]
      }
    }
  }
}
