import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

type Seen = { url: string; init: RequestInit }

/** Swaps global fetch for one that records its calls and answers `reply`. */
async function withFetch(reply: () => Response, run: (seen: Seen[]) => Promise<void>): Promise<void> {
  const real = globalThis.fetch
  const seen: Seen[] = []
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    seen.push({ url, init })
    return reply()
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

test('without a key nothing leaves the machine', async () => {
  await withFetch(
    () => answer({}),
    async (seen) => {
      const worker = await mountWorker(main, { host: mockHost() })
      assert.deepEqual(await worker.request('key.status'), { connected: false })
      await assert.rejects(worker.request('vault.children', { ref: '@mounts' }))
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
        items: [{ kind: 'vaults', entries: [{ kind: 'vault', name: 'Thegram-dev', ref: '@mounts/v1' }] }]
      }),
    async (seen) => {
      const worker = await mountWorker(main, { host })
      assert.deepEqual(await worker.request('key.save', { key: ' k-1 ' }), { connected: true })
      assert.deepEqual(host.data().secrets, { apiKey: 'k-1' })
      assert.deepEqual(await worker.request('vault.children', { ref: '@mounts' }), {
        entries: [{ ref: '@mounts/v1', name: 'Thegram-dev', kind: 'vault' }]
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
