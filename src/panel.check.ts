import { defineCheck } from 'orca/testing'

const vault = (ref: string, name: string, readOnly: boolean) => ({ ref, name, kind: 'vault' as const, readOnly })

const vaults = {
  entries: [vault('@mounts/v1', 'Product', false), vault('@mounts/v2', 'Engineering', false), vault('@mounts/v3', 'Public data', true)],
  more: ''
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
      'vault.children': () => ({ entries: [], more: '' })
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
