export {}

declare module 'orca' {
  interface PluginRequests {
    'key.status': { output: { connected: boolean } }
    'key.save': { input: { key: string }; output: PluginRequestOutput<'vault.children'> }
    'key.clear': {}
    'vault.children': {
      input: { ref: string; cursor: string }
      output: {
        entries: { ref: string; name: string; kind: 'vault' | 'folder' | 'document'; readOnly: boolean }[]
        more: string
      }
    }
    'doc.outline': {
      input: { ref: string }
      output: { title: string; open: string | null; headings: string[] }
    }
    'doc.section': {
      input: { ref: string; heading: string; cursor: string }
      output: { text: string; more: string }
    }
    'work.list': {
      input: { scope: string }
      output: {
        mine: number
        blocked: number
        total: number
        more: boolean
        items: { ref: string; title: string; status: string }[]
      }
    }
    'search.find': {
      input: { text: string }
      output: { hits: { ref: string; title: string; type: string; vault: string; snippet: string }[] }
    }
  }
}
