// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
export {}

declare module 'orca' {
  interface PluginRequests {
    /** Whether an API key is stored. */
    'key.status': { output: { connected: boolean } }
    /** Checks the key against Thegram, then stores it. Rejects when Thegram refuses it. */
    'key.save': { input: { key: string }; output: { connected: boolean } }
    'key.clear': { output: { connected: boolean } }
    /**
     * The vaults (`ref` '@mounts'), or what a vault or folder holds. The worker follows Thegram's
     * pages up to a cap; `more` says entries were left out. `access` is set on vaults.
     */
    'vault.children': {
      input: { ref: string }
      output: {
        entries: { ref: string; name: string; kind: 'vault' | 'folder' | 'document'; access?: 'write' | 'read' }[]
        more: boolean
      }
    }
    /** A document's title, its address in Thegram and its headings. */
    'doc.outline': {
      input: { ref: string }
      output: { title: string; open: string | null; headings: string[] }
    }
    /** One section of a document, as Markdown; `truncated` when it was cut at the panel's cap. */
    'doc.section': {
      input: { ref: string; heading: string }
      output: { text: string; truncated: boolean }
    }
    /** The work the connection's person holds in one vault, and the counts Thegram's board shows. */
    'work.list': {
      input: { scope: string }
      output: {
        mine: number
        blocked: number
        total: number
        /** True when Thegram holds more of your work here than the rows returned. */
        more: boolean
        items: { ref: string; title: string; status: string; kind: string }[]
      }
    }
    /** Documents and records that match words. Candidates, not a count; `scope` is a vault name. */
    'search.find': {
      input: { text: string; scope?: string }
      output: { hits: { ref: string; title: string; type: string; vault: string; snippet: string }[] }
    }
  }
}
