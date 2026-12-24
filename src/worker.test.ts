import { assert, mockHost, mountWorker, test, type MockHost, type TestWorker } from 'orca/testing'
import { random, withKey, withThegram, type Call } from './fake'
import * as main from './worker'

const withWorker = (
  answer: (call: Call) => unknown,
  run: (worker: TestWorker, seen: Call[], host: MockHost) => Promise<void>,
  options = withKey
): Promise<void> =>
  withThegram(answer, async (seen) => {
    const host = mockHost(options)
    const worker = await mountWorker(main, { host })
    await run(worker, seen, host)
    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  })

test('without a key nothing leaves the machine', () =>
  withWorker(
    () => ({}),
    async (worker, seen) => {
      assert.deepEqual(await worker.request('key.status'), { connected: false })
      await assert.rejects(worker.request('vault.children', { ref: '@mounts', cursor: '' }), /Add a Thegram API key/)
      await assert.rejects(worker.request('search.find', { text: 'risk' }), /Add a Thegram API key/)
      assert.equal(seen.length, 0)
    },
    {}
  ))

test('a refused key is not stored', () =>
  withWorker(
    () => 401,
    async (worker, _, host) => {
      await assert.rejects(worker.request('key.save', { key: 'bad' }), /refused the key/)
      assert.deepEqual(host.data().secrets, {})
    },
    {}
  ))

test('a good key is stored, sent only to the gateway as a Bearer header, and forgotten when cleared', () =>
  withWorker(
    () => ({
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
    async (worker, seen, host) => {
      const vaults = {
        entries: [
          { ref: '@mounts/v1', name: 'Thegram-dev', kind: 'vault', readOnly: false },
          { ref: '@mounts/hub', name: 'Public data', kind: 'vault', readOnly: true }
        ],
        more: ''
      }
      assert.deepEqual(await worker.request('key.save', { key: ' k-1 ' }), vaults)
      assert.deepEqual(host.data().secrets, { apiKey: 'k-1' })
      assert.deepEqual(await worker.request('vault.children', { ref: '@mounts', cursor: '' }), vaults)
      assert.equal(seen.length, 2)
      for (const { url, method, headers } of seen) {
        assert.deepEqual([url, method], ['https://vault.thegram.one/mcp', 'POST'])
        assert.equal(headers.authorization, 'Bearer k-1')
      }
      await worker.request('key.clear')
      assert.deepEqual(host.data().secrets, {})
    },
    {}
  ))

test('a redirect is an error and is not followed', () =>
  withWorker(
    () => 302,
    async (worker, seen) => {
      await assert.rejects(worker.request('work.list', { scope: 'x' }), /Thegram answered 302/)
      assert.equal(seen.length, 1)
    }
  ))

test('a tool error is reported in the words of Thegram, not read as an empty answer', async () => {
  const unread = { ok: false, error: 'not all requested data could be read; inspect items' }
  const cases: [unknown, RegExp][] = [
    [{ ok: false, error: 'E_SCOPE', message: 'AGENT_SCOPE_DENIED' }, /^Error: AGENT_SCOPE_DENIED$/],
    [{ ...unread, items: [{ kind: 'error', message: 'No such document' }] }, /^Error: No such document$/],
    [unread, /^Error: not all requested data/],
    [{ ok: false }, /^Error: Thegram refused the call\.$/]
  ]
  for (const [reply, words] of cases) {
    await withWorker(
      () => reply,
      (worker) => assert.rejects(worker.request('doc.outline', { ref: 'x' }), words)
    )
  }
})

test('a section is asked for without the hashes of its heading, page by page', () =>
  withWorker(
    ({ args }) => ({ items: [{ kind: 'section', text: 'One risk.', ...(args.cursor ? {} : { more: 'p2' }) }] }),
    async (worker, seen) => {
      const section = { ref: '@mounts/v1/a.gram', heading: '## Risks' }
      assert.deepEqual(await worker.request('doc.section', { ...section, cursor: '' }), { text: 'One risk.', more: 'p2' })
      assert.deepEqual(await worker.request('doc.section', { ...section, cursor: 'p2' }), { text: 'One risk.', more: '' })
      const refs = ['@mounts/v1/a.gram§Risks']
      assert.deepEqual(seen.map((call) => call.args), [{ refs }, { refs, cursor: 'p2' }])
    }
  ))

test('hits listed by document are read best first, each with a ref that opens it, whatever the names hold', async () => {
  const names = ['a', '한', '/', ' ', '$&', '$1', '{id}', '{doc}', '.gram']
  for (let seed = 0; seed < 300; seed++) {
    const { int, pick, text } = random(seed)
    const hits = Array.from({ length: int(4) }, () => ({ doc: `v1/${text(names, 5)}`, vault: 'Product', units: [] as unknown[] }))
    const wanted = Array.from({ length: hits.length && int(12) }, (_, place) => {
      const [hit, id, title, type] = [pick(hits), pick(['', 'r9', 'r.45-4']), text(names, 3), pick([undefined, 'row'])]
      hit.units.splice(int(hit.units.length + 1), 0, [id, title, `snippet ${place}`, place + 1, ...(type ? [{ type }] : [])])
      const ref = `@mounts/${hit.doc}.gram${id && `#${id}`}`
      return { ref, title: title || hit.doc, type: type ?? 'decision', vault: 'Product', snippet: `snippet ${place}` }
    })
    await withWorker(
      () => ({ ok: true, shape: 'find', type: 'decision', ref: '@mounts/{doc}.gram#{id}', hits }),
      async (worker, seen) => {
        assert.deepEqual((await worker.request('search.find', { text: 'pricing' })).hits, wanted, `seed ${seed}`)
        assert.deepEqual(seen[0]?.args, { shape: 'find', text: 'pricing', limit: 20 })
      }
    )
  }
})

test('work counts come from Thegram, and total falls back to the rows', () =>
  withWorker(
    () => ({
      ok: true,
      mine: 2,
      blocked: 1,
      items: [
        { ref: '@mounts/v1/a.gram#t1', title: 'Ship it', status: 'open' },
        { ref: '@mounts/v1/a.gram#t2', title: 'Fix it', status: 'waiting' }
      ]
    }),
    async (worker) => {
      const work = await worker.request('work.list', { scope: '@mounts/v1' })
      assert.deepEqual([work.mine, work.blocked, work.total, work.items.length, work.more], [2, 1, 2, 2, false])
    }
  ))
