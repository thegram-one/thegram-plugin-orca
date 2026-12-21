// The plugin's worker: the only part that talks to Thegram. The panel has no network, so it asks
// with plugin.request; the API key lives in orca.secrets and never reaches the panel.
import type { OrcaWorkerApi } from 'orca/worker'
import { ask, list, record, type Json } from './thegram'

const KEY = 'apiKey'
const MAX_SECTION = 20_000

export default function activate(orca: OrcaWorkerApi): void {
  const call = async (tool: string, args: Json): Promise<Json> => {
    const key = await orca.secrets.get(KEY)
    if (typeof key !== 'string' || !key) throw new Error('Add a Thegram API key first.')
    return ask(key, tool, args)
  }
  const firstItem = async (ref: string): Promise<Json> =>
    record(list((await call('vault_read', { refs: [ref] })).items)[0])

  orca.panels.handle('key.status', async () => ({ connected: Boolean(await orca.secrets.get(KEY)) }))

  orca.panels.handle('key.save', async ({ key }) => {
    const trimmed = key.trim()
    if (!trimmed) throw new Error('Paste the key first.')
    await ask(trimmed, 'vault_read', { refs: ['@mounts'] }) // a refused key is never stored
    await orca.secrets.set(KEY, trimmed)
    return { connected: true }
  })

  orca.panels.handle('key.clear', async () => {
    await orca.secrets.delete(KEY)
    return { connected: false }
  })

  orca.panels.handle('vault.children', async ({ ref }) => ({
    entries: list((await firstItem(ref)).entries).map((entry) => {
      const e = record(entry)
      const kind = e.kind === 'vault' ? 'vault' : e.kind === 'folder' ? 'folder' : 'document'
      return { ref: String(e.ref), name: String(e.name), kind } as const
    })
  }))

  orca.panels.handle('doc.outline', async ({ ref }) => {
    const item = await firstItem(ref)
    return {
      title: String(item.title ?? ref),
      open: typeof item.open === 'string' ? item.open : null,
      headings: list(item.outline).map(String)
    }
  })

  orca.panels.handle('doc.section', async ({ ref, heading }) => {
    const item = await firstItem(`${ref}§${heading.replace(/^#+\s*/, '')}`)
    return { text: String(item.text ?? '').slice(0, MAX_SECTION) }
  })

  orca.panels.handle('work.list', async ({ scope }) => {
    const answer = await call('vault_query', { shape: 'work', scope, limit: 100 })
    return {
      mine: Number(answer.mine ?? 0),
      blocked: Number(answer.blocked ?? 0),
      items: list(answer.items).map((item) => {
        const i = record(item)
        return {
          ref: String(i.ref),
          title: String(i.title),
          status: String(i.status ?? ''),
          kind: String(i.kind ?? '')
        }
      })
    }
  })
}
