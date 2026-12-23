import { defineCheck } from 'orca/testing'

const vault = (ref: string, name: string, access: 'write' | 'read') => ({ ref, name, kind: 'vault' as const, access })

const vaults = {
  entries: [vault('@mounts/v1', 'Product', 'write'), vault('@mounts/v2', 'Engineering', 'write'), vault('@mounts/v3', 'Public data', 'read')],
  more: false
}

export default defineCheck({
  'no key': {},
  'connected, vault list': {
    secrets: { apiKey: 'k-1' },
    requests: {
      'key.status': () => ({ connected: true }),
      'vault.children': () => vaults
    }
  },
  'connected, no vault': {
    requests: {
      'key.status': () => ({ connected: true }),
      'vault.children': () => ({ entries: [], more: false })
    }
  },
  'connected, Thegram did not answer': {
    requests: {
      'key.status': () => ({ connected: true }),
      'vault.children': () => {
        throw new Error('Thegram answered 503.')
      }
    }
  }
})
