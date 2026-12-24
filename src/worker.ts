import type { PluginRequestOutput } from 'orca'
import type { OrcaWorkerApi } from 'orca/worker'
import { ask, list, record, type Json } from './thegram'

const KEY = 'apiKey'
const WORK_ROWS = 20

const string = (value: unknown): string => String(value ?? '')

function listing(answer: Json): PluginRequestOutput<'vault.children'> {
  const { entries, more } = record(list(answer.items)[0])
  return {
    entries: list(entries).map((entry) => {
      const { ref, name, kind, access } = record(entry)
      return {
        ref: String(ref),
        name: String(name),
        kind: kind === 'vault' || kind === 'folder' ? kind : 'document',
        readOnly: access === 'read'
      }
    }),
    more: string(more)
  }
}

const found = (answer: Json): PluginRequestOutput<'search.find'>['hits'] =>
  list(answer.hits)
    .flatMap((entry) => {
      const { doc, vault, units } = record(entry)
      return list(units).map((unit) => {
        const [id, title, snippet, place, more] = list(unit)
        const ref = String(answer.ref).replace('{id}', () => String(id)).replace(/#$/, '')
        return {
          place: Number(place),
          ref: ref.replace('{doc}', () => String(doc)),
          title: String(title || doc),
          type: string(record(more).type ?? answer.type),
          vault: string(vault),
          snippet: string(snippet)
        }
      })
    })
    .sort((a, b) => a.place - b.place)
    .map(({ place, ...hit }) => hit)

export default function activate(orca: OrcaWorkerApi): void {
  const call = async (tool: string, args: Json, signal: AbortSignal): Promise<Json> => {
    const key = await orca.secrets.get(KEY)
    if (!key) throw new Error('Add a Thegram API key first.')
    return ask(key, tool, args, signal)
  }
  const readRef = (ref: string, cursor: string, signal: AbortSignal): Promise<Json> =>
    call('vault_read', { refs: [ref], ...(cursor ? { cursor } : {}) }, signal)

  orca.panels.handle('key.status', async () => ({ connected: Boolean(await orca.secrets.get(KEY)) }))

  orca.panels.handle('key.save', async ({ key }, { signal }) => {
    const trimmed = key.trim()
    if (!trimmed) throw new Error('Paste the key first.')
    const vaults = listing(await ask(trimmed, 'vault_read', { refs: ['@mounts'] }, signal))
    await orca.secrets.set(KEY, trimmed)
    return vaults
  })

  orca.panels.handle('key.clear', async () => {
    await orca.secrets.delete(KEY)
    return null
  })

  orca.panels.handle('vault.children', async ({ ref, cursor }, { signal }) =>
    listing(await readRef(ref, cursor, signal))
  )

  orca.panels.handle('doc.outline', async ({ ref }, { signal }) => {
    const { title, open, outline } = record(list((await readRef(ref, '', signal)).items)[0])
    return {
      title: String(title ?? ref),
      open: typeof open === 'string' ? open : null,
      headings: list(outline).map(String)
    }
  })

  orca.panels.handle('doc.section', async ({ ref, heading, cursor }, { signal }) => {
    const answer = await readRef(`${ref}§${heading.replace(/^#+\s*/, '')}`, cursor, signal)
    const { text, more } = record(list(answer.items)[0])
    return { text: string(text), more: string(more) }
  })

  orca.panels.handle('work.list', async ({ scope }, { signal }) => {
    const answer = await call('vault_query', { shape: 'work', scope, limit: WORK_ROWS }, signal)
    const items = list(answer.items).map((item) => {
      const { ref, title, status } = record(item)
      return { ref: String(ref), title: String(title), status: string(status) }
    })
    return {
      mine: Number(answer.mine ?? 0),
      blocked: Number(answer.blocked ?? 0),
      total: Number(answer.total ?? items.length),
      more: answer.more === true,
      items
    }
  })

  orca.panels.handle('search.find', async ({ text }, { signal }) => ({
    hits: found(await call('vault_query', { shape: 'find', text, limit: 20 }, signal))
  }))
}
