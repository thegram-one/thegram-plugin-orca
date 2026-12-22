// The plugin's worker: the only part that talks to Thegram. The panel has no network, so it asks
// with plugin.request; the API key lives in orca.secrets and never reaches the panel.
import type { OrcaWorkerApi } from 'orca/worker'
import { ask, list, record, type Json } from './thegram'

const KEY = 'apiKey'
/** Entries a folder listing may hold, and the pages read to get them (Thegram pages by 50). */
const MAX_ENTRIES = 500
const MAX_PAGES = 12
/** The most Markdown one section gives the panel (Orca draws at most 64 KiB of it). */
const MAX_SECTION = 20_000
/** The most work rows Thegram gives in one answer. */
const WORK_ROWS = 20

export default function activate(orca: OrcaWorkerApi): void {
  const call = async (tool: string, args: Json): Promise<Json> => {
    const key = await orca.secrets.get(KEY)
    if (typeof key !== 'string' || !key) throw new Error('Add a Thegram API key first.')
    return ask(key, tool, args)
  }

  /** Reads one ref and follows Thegram's `more` cursor, handing each page to `take`, until `take` says stop. */
  const readPages = async (ref: string, take: (item: Json) => boolean): Promise<{ first: Json; more: boolean }> => {
    let first: Json = {}
    let cursor: string | undefined
    for (let page = 0; page < MAX_PAGES; page++) {
      const answer = await call('vault_read', { refs: [ref], ...(cursor ? { cursor } : {}) })
      const item = record(list(answer.items)[0])
      if (page === 0) first = item
      cursor = typeof item.more === 'string' && item.more ? item.more : undefined
      if (!take(item) || !cursor) break
    }
    return { first, more: Boolean(cursor) }
  }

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

  orca.panels.handle('vault.children', async ({ ref }) => {
    const rows: unknown[] = []
    const { more } = await readPages(ref, (item) => {
      rows.push(...list(item.entries))
      return rows.length < MAX_ENTRIES
    })
    return {
      entries: rows.slice(0, MAX_ENTRIES).map((entry) => {
        const e = record(entry)
        const kind: 'vault' | 'folder' | 'document' =
          e.kind === 'vault' ? 'vault' : e.kind === 'folder' ? 'folder' : 'document'
        const access: 'write' | 'read' | undefined =
          e.access === 'write' ? 'write' : e.access === 'read' ? 'read' : undefined
        return { ref: String(e.ref), name: String(e.name), kind, ...(access ? { access } : {}) }
      }),
      more: more || rows.length > MAX_ENTRIES
    }
  })

  orca.panels.handle('doc.outline', async ({ ref }) => {
    const { first } = await readPages(ref, () => false)
    return {
      title: String(first.title ?? ref),
      open: typeof first.open === 'string' ? first.open : null,
      headings: list(first.outline).map(String)
    }
  })

  orca.panels.handle('doc.section', async ({ ref, heading }) => {
    let text = ''
    const { more } = await readPages(`${ref}§${heading.replace(/^#+\s*/, '')}`, (item) => {
      text += String(item.text ?? '')
      return text.length < MAX_SECTION
    })
    return { text: text.slice(0, MAX_SECTION), truncated: more || text.length > MAX_SECTION }
  })

  orca.panels.handle('work.list', async ({ scope }) => {
    // Thegram answers at most 20 rows; asking for more makes it flag the answer incomplete and refuse it.
    const answer = await call('vault_query', { shape: 'work', scope, limit: WORK_ROWS })
    const items = list(answer.items).map((item) => {
      const i = record(item)
      return { ref: String(i.ref), title: String(i.title), status: String(i.status ?? ''), kind: String(i.kind ?? '') }
    })
    return {
      mine: Number(answer.mine ?? 0),
      blocked: Number(answer.blocked ?? 0),
      total: Number(answer.total ?? items.length),
      more: answer.more === true,
      items
    }
  })

  orca.panels.handle('search.find', async ({ text, scope }) => {
    const words = text.trim()
    if (!words) return { hits: [] }
    const answer = await call('vault_query', { shape: 'find', text: words, limit: 20, ...(scope ? { scope } : {}) })
    return {
      hits: rows(answer).map((h) => ({
        ref: String(h.ref),
        title: String(h.title || h.ref),
        type: String(h.type ?? ''),
        vault: String(h.vault ?? ''),
        snippet: String(h.snippet ?? '').slice(0, 200)
      }))
    }
  })
}

/**
 * The hits of a find, best first. Thegram lists them by document, each unit as `[id, title, text, place, more?]`, and `ref` shows how a
 * unit's ref is made. A server that does not do so yet answers one row for each hit.
 */
function rows(answer: Json): Json[] {
  const found: { place: number; hit: Json }[] = []
  for (const entry of list(answer.hits)) {
    const document = record(entry)
    if (!Array.isArray(document.units)) {
      found.push({ place: found.length, hit: document })
      continue
    }
    const ref = String(answer.ref).replace('{doc}', () => String(document.doc))
    for (const unit of document.units) {
      const [id, title, text, place, more] = list(unit)
      found.push({
        place: Number(place),
        hit: {
          ref: ref.replace('{id}', () => String(id)).replace(/#$/, ''),
          title: title || document.doc,
          type: record(more).type ?? answer.type,
          vault: document.vault,
          snippet: text
        }
      })
    }
  }
  return found.sort((a, b) => a.place - b.place).map(({ hit }) => hit)
}
