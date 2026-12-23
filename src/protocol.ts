export {}

declare module 'orca' {
  interface PluginRequests {
    'key.status': { output: { connected: boolean } }
    'key.save': { input: { key: string }; output: { connected: boolean } }
    'key.clear': { output: { connected: boolean } }
    'vault.children': {
      input: { ref: string }
      output: {
        entries: { ref: string; name: string; kind: 'vault' | 'folder' | 'document'; access?: 'write' | 'read' }[]
        more: boolean
      }
    }
    'doc.outline': {
      input: { ref: string }
      output: { title: string; open: string | null; headings: string[] }
    }
    'doc.section': {
      input: { ref: string; heading: string }
      output: { text: string; truncated: boolean }
    }
    'work.list': {
      input: { scope: string }
      output: {
        mine: number
        blocked: number
        total: number
        more: boolean
        items: { ref: string; title: string; status: string; kind: string }[]
      }
    }
    'search.find': {
      input: { text: string; scope?: string }
      output: { hits: { ref: string; title: string; type: string; vault: string; snippet: string }[] }
    }
  }
}
