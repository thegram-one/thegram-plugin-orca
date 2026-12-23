import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

type Seen = { url: string; init: RequestInit; tool: string; args: Record<string, unknown> }

/** Swaps global fetch for one that records its calls and answers `reply`. */
async function withFetch(reply: (call: Seen) => Response, run: (seen: Seen[]) => Promise<void>): Promise<void> {
  const real = globalThis.fetch
  const seen: Seen[] = []
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const { params } = JSON.parse(String(init.body))
    const call = { url, init, tool: params.name as string, args: params.arguments as Record<string, unknown> }
    seen.push(call)
    return reply(call)
  }) as typeof fetch
  try {
    await run(seen)
  } finally {
    globalThis.fetch = real
  }
}

const answer = (structuredContent: unknown) =>
  new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { structuredContent } }), {
    headers: { 'content-type': 'application/json' }
  })

const docs = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => ({ kind: 'document', name: `d${from + i}`, ref: `@mounts/v1/d${from + i}.gram` }))

test('without a key nothing leaves the machine', async () => {
  await withFetch(
    () => answer({}),
    async (seen) => {
      const worker = await mountWorker(main, { host: mockHost() })
      assert.deepEqual(await worker.request('key.status'), { connected: false })
      await assert.rejects(worker.request('vault.children', { ref: '@mounts' }))
      await assert.rejects(worker.request('search.find', { text: 'risk' }))
      assert.equal(seen.length, 0)
      await worker.deactivate()
    }
  )
})

test('a refused key is not stored', async () => {
  const host = mockHost()
  await withFetch(
    () => new Response('', { status: 401 }),
    async () => {
      const worker = await mountWorker(main, { host })
      await assert.rejects(worker.request('key.save', { key: 'bad' }), /refused the key/)
      assert.deepEqual(host.data().secrets, {})
      await worker.deactivate()
    }
  )
})

test('a good key is stored and sent only to the gateway, as a Bearer header, without redirects', async () => {
  const host = mockHost()
  await withFetch(
    () =>
      answer({
        ok: true,
        items: [
          {
            kind: 'vaults',
            entries: [
              { kind: 'vault', name: 'Thegram-dev', ref: '@mounts/v1', access: 'write' },
              { kind: 'vault', name: 'Public data', ref: '@mounts/hub', access: 'read' }
            ]
          }
        ]
      }),
    async (seen) => {
      const worker = await mountWorker(main, { host })
      assert.deepEqual(await worker.request('key.save', { key: ' k-1 ' }), { connected: true })
      assert.deepEqual(host.data().secrets, { apiKey: 'k-1' })
      assert.deepEqual(await worker.request('vault.children', { ref: '@mounts' }), {
        entries: [
          { ref: '@mounts/v1', name: 'Thegram-dev', kind: 'vault', access: 'write' },
          { ref: '@mounts/hub', name: 'Public data', kind: 'vault', access: 'read' }
        ],
        more: false
      })
      assert.ok(seen.length >= 2)
      for (const { url, init } of seen) {
        assert.equal(url, 'https://vault.thegram.one/mcp')
        assert.equal(init.redirect, 'error')
        assert.equal((init.headers as Record<string, string>).authorization, 'Bearer k-1')
      }
      assert.deepEqual(worker.refusals, [])
      await worker.deactivate()
    }
  )
})

test('a tool error is reported, not read as an empty answer', async () => {
  const host = mockHost({ secrets: { apiKey: 'k-1' } })
  await withFetch(
    () => answer({ ok: false, error: 'E_SCOPE', message: 'AGENT_SCOPE_DENIED' }),
    async () => {
      const worker = await mountWorker(main, { host })
      await assert.rejects(worker.request('work.list', { scope: 'x' }), /AGENT_SCOPE_DENIED/)
      await worker.deactivate()
    }
  )
})

test('a folder of 60 documents is read in two pages, by Thegram cursor', async () => {
  const host = mockHost({ secrets: { apiKey: 'k-1' } })
  await withFetch(
    ({ args }) =>
      args.cursor === '50'
        ? answer({ ok: true, items: [{ kind: 'folder', total: 60, entries: docs(50, 10) }] })
        : answer({ ok: true, items: [{ kind: 'folder', total: 60, more: '50', entries: docs(0, 50) }] }),
    async (seen) => {
      const worker = await mountWorker(main, { host })
      const { entries, more } = await worker.request('vault.children', { ref: '@mounts/v1/Dev' })
      assert.equal(entries.length, 60)
      assert.equal(entries[59]?.name, 'd59')
      assert.equal(more, false)
      assert.deepEqual(
        seen.map((s) => s.args.cursor),
        [undefined, '50']
      )
      await worker.deactivate()
    }
  )
})

test('a huge folder stops at 500 entries and says there are more', async () => {
  const host = mockHost({ secrets: { apiKey: 'k-1' } })
  await withFetch(
    ({ args }) => {
      const from = Number(args.cursor ?? 0)
      return answer({ ok: true, items: [{ kind: 'folder', more: String(from + 50), entries: docs(from, 50) }] })
    },
    async (seen) => {
      const worker = await mountWorker(main, { host })
      const { entries, more } = await worker.request('vault.children', { ref: '@mounts/v1/Big' })
      assert.equal(entries.length, 500)
      assert.equal(more, true)
      assert.equal(seen.length, 10)
      await worker.deactivate()
    }
  )
})

test('a long section is cut at 20,000 characters and flagged', async () => {
  const host = mockHost({ secrets: { apiKey: 'k-1' } })
  await withFetch(
    ({ args }) => {
      const n = Number(args.cursor ?? 0)
      return answer({ ok: true, items: [{ kind: 'section', text: 'a'.repeat(8000), more: String(n + 1) }] })
    },
    async () => {
      const worker = await mountWorker(main, { host })
      const { text, truncated } = await worker.request('doc.section', { ref: '@mounts/v1/a.gram', heading: '## Risks' })
      assert.equal(text.length, 20_000)
      assert.equal(truncated, true)
      await worker.deactivate()
    }
  )
})

test('a short section is whole and not flagged; the heading is read without its hashes', async () => {
  const host = mockHost({ secrets: { apiKey: 'k-1' } })
  await withFetch(
    () => answer({ ok: true, items: [{ kind: 'section', text: '## Risks\nOne risk.' }] }),
    async (seen) => {
      const worker = await mountWorker(main, { host })
      assert.deepEqual(await worker.request('doc.section', { ref: '@mounts/v1/a.gram', heading: '## Risks' }), {
        text: '## Risks\nOne risk.',
        truncated: false
      })
      assert.deepEqual(seen[0]?.args.refs, ['@mounts/v1/a.gram§Risks'])
      await worker.deactivate()
    }
  )
})

test('search sends the words, caps the snippet and skips blank input', async () => {
  const host = mockHost({ secrets: { apiKey: 'k-1' } })
  await withFetch(
    () =>
      answer({
        ok: true,
        hits: [{ ref: '@mounts/v1/a.gram#r1', title: 'Pricing decision', type: 'decision', vault: 'Product', snippet: 'x'.repeat(500) }]
      }),
    async (seen) => {
      const worker = await mountWorker(main, { host })
      assert.deepEqual(await worker.request('search.find', { text: '   ' }), { hits: [] })
      assert.equal(seen.length, 0)
      const { hits } = await worker.request('search.find', { text: ' pricing ' })
      assert.equal(hits[0]?.title, 'Pricing decision')
      assert.equal(hits[0]?.snippet.length, 200)
      assert.deepEqual(seen[0]?.args, { shape: 'find', text: 'pricing', limit: 20 })
      await worker.deactivate()
    }
  )
})

test('hits listed by document are read best first, each with a ref that opens it', async () => {
  const host = mockHost({ secrets: { apiKey: 'k-1' } })
  await withFetch(
    () =>
      answer({
        ok: true,
        shape: 'find',
        type: 'decision',
        ref: '@mounts/{doc}.gram#{id}',
        hits: [
          { doc: 'v1/plan', vault: 'Product', units: [['r2', 'Trial length', 'Two weeks.', 3], ['r9', 'Pricing $& decision', 'x'.repeat(500), 1]] },
          { doc: 'v2/pricing', vault: 'Sales', units: [['', '', '', 2, { type: 'document' }]] }
        ]
      }),
    async () => {
      const worker = await mountWorker(main, { host })
      const { hits } = await worker.request('search.find', { text: 'pricing' })
      assert.deepEqual(hits, [
        { ref: '@mounts/v1/plan.gram#r9', title: 'Pricing $& decision', type: 'decision', vault: 'Product', snippet: 'x'.repeat(200) },
        { ref: '@mounts/v2/pricing.gram', title: 'v2/pricing', type: 'document', vault: 'Sales', snippet: '' },
        { ref: '@mounts/v1/plan.gram#r2', title: 'Trial length', type: 'decision', vault: 'Product', snippet: 'Two weeks.' }
      ])
      await worker.deactivate()
    }
  )
})

test('work counts come from Thegram, and total falls back to the rows', async () => {
  const host = mockHost({ secrets: { apiKey: 'k-1' } })
  await withFetch(
    () =>
      answer({
        ok: true,
        mine: 2,
        blocked: 1,
        items: [
          { ref: '@mounts/v1/a.gram#t1', title: 'Ship it', status: 'open', kind: 'mine' },
          { ref: '@mounts/v1/a.gram#t2', title: 'Fix it', status: 'waiting', kind: 'blocked' }
        ]
      }),
    async () => {
      const worker = await mountWorker(main, { host })
      const work = await worker.request('work.list', { scope: 'Product' })
      assert.deepEqual([work.mine, work.blocked, work.total, work.items.length, work.more], [2, 1, 2, 2, false])
      await worker.deactivate()
    }
  )
})

test('work asks for the 20 rows Thegram answers and reports when it holds more', async () => {
  const host = mockHost({ secrets: { apiKey: 'k-1' } })
  await withFetch(
    () =>
      answer({
        ok: true,
        mine: 41,
        blocked: 0,
        total: 41,
        more: true,
        items: Array.from({ length: 20 }, (_, n) => ({ ref: `@mounts/v1/a.gram#t${n}`, title: `Task ${n}`, status: 'open', kind: 'mine' }))
      }),
    async (seen) => {
      const worker = await mountWorker(main, { host })
      const work = await worker.request('work.list', { scope: 'ai-room' })
      assert.deepEqual(seen[0]?.args, { shape: 'work', scope: 'ai-room', limit: 20 })
      assert.deepEqual([work.mine, work.items.length, work.more], [41, 20, true])
      await worker.deactivate()
    }
  )
})
