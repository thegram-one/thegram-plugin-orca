// `orca plugin check` renders the panel once per scenario, each with the worker on a fresh host.
import { defineCheck } from 'orca/testing'

const vaults = {
  entries: [
    { ref: '@mounts/v1', name: 'Thegram-dev', kind: 'vault' as const },
    { ref: '@mounts/v2', name: 'amaze-brain', kind: 'vault' as const }
  ]
}

export default defineCheck({
  'no key': {},
  'connected, vault list': {
    secrets: { apiKey: 'k-1' },
    requests: {
      'key.status': () => ({ connected: true }),
      'vault.children': () => vaults
    }
  }
})
