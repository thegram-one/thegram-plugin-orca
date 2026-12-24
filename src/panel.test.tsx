import type { TreeItem } from 'orca'
import { assert, test, type TestPanel } from 'orca/testing'
import { mountPlugin, random, withKey, withThegram, type Call } from './fake'

const TREE = { role: 'tree' }
const TABS = { role: 'tablist' }
const KEY = { type: 'Input', label: 'API key' }
const SEARCH = { type: 'Input', label: 'Search' }

function library({ headers, tool, args }: Call): Record<string, unknown> {
  const key = headers.authorization!.slice('Bearer '.length)
  if (args.shape === 'work') {
    const items = [{ ref: `${args.scope}/w.gram#t1`, title: `work in ${args.scope} by ${key}`, status: 'open' }]
    return { ok: true, mine: 2, blocked: 1, total: 3, more: false, items }
  }
  if (args.shape === 'find') {
    const units = [['r1', `hit for ${args.text} by ${key}`, 'because', 1]]
    return { ok: true, type: 'decision', ref: '@mounts/{doc}.gram#{id}', hits: [{ doc: 'v0/found', vault: 'Dev', units }] }
  }
  assert.equal(tool, 'vault_read')
  const [ref] = args.refs as [string]
  if (ref.includes('§')) return { ok: true, items: [{ text: `${ref} by ${key}` }] }
  if (ref.endsWith('.gram')) {
    const outline = ['# Plan', '## Risks', '## Costs', '### Detail']
    return { ok: true, items: [{ title: `${ref} by ${key}`, open: 'https://vault.thegram.one/d/x', outline }] }
  }
  const entries =
    ref === '@mounts'
      ? [
          { ref: '@mounts/v0', name: `Dev by ${key}`, kind: 'vault', access: 'write' },
          { ref: '@mounts/v1', name: `Dev by ${key}`, kind: 'vault', access: 'read' }
        ]
      : [
          { ref: `${ref}/f`, name: `folder by ${key}`, kind: 'folder' },
          { ref: `${ref}/a.gram`, name: `plan by ${key}`, kind: 'document' }
        ]
  return { ok: true, items: [{ entries }] }
}

const pause = () => new Promise<void>((resolve) => setImmediate(resolve))
const until = async (ready: () => unknown): Promise<void> => {
  for (let turn = 0; !ready(); turn++) {
    assert.ok(turn < 1000, `never came: ${ready}`)
    await pause()
  }
}
const words = (view: TestPanel): string => JSON.stringify(view.tree())
const items = (view: TestPanel): TreeItem[] => (view.find(TREE)?.props.items ?? []) as TreeItem[]
const all = (from: readonly TreeItem[]): TreeItem[] => from.flatMap((item) => [item, ...all(item.children ?? [])])
const rows = (view: TestPanel) => view.find({ type: 'Table' })?.props.rows as { cells: { title: string } }[]
const waiting = (view: TestPanel): TreeItem[] => {
  const expanded = (view.find(TREE)?.props.expanded ?? []) as string[]
  return all(items(view)).filter((item) => expanded.includes(item.key) && !item.children)
}

test('opens a folder lazily, then a document that shows its first section, and reads another heading', () =>
  withThegram(library, async (seen) => {
    const view = await mountPlugin(withKey)
    const asked = (): unknown[] => seen.flatMap((call) => call.args.refs)
    assert.deepEqual(asked(), ['@mounts'])
    assert.deepEqual(items(view).map((item) => item.description), [undefined, 'Shared, read only'])
    await view.expand(TREE, '@mounts/v0')
    assert.deepEqual(asked(), ['@mounts', '@mounts/v0'])
    await view.activateItem(TREE, '@mounts/v0/a.gram')
    assert.ok(view.find({ type: 'Heading', text: /a\.gram by/ }), 'the title')
    assert.ok(view.find({ text: /a\.gram§Risks by/ }), 'the first ## section is read without a press')
    await view.press({ text: '- Detail' })
    assert.ok(view.find({ text: /a\.gram§Detail by/ }), 'the pressed section')
    await view.press({ text: 'Back' })
    seen.length = 0
    await view.press({ label: 'Reload' })
    assert.deepEqual(asked(), ['@mounts', '@mounts/v0'], 'a reload reads what is open again')
    assert.deepEqual([view.errors, view.warnings, view.refusals], [[], [], []])
    await view.unmount()
  }))

test('a section that fails after its document was closed says nothing', async () => {
  let fail: ((error: Error) => void) | undefined
  const hang = (): Promise<never> => new Promise((_, reject) => (fail = reject))
  await withThegram(
    (call) => (String(call.args.refs).endsWith('§Costs') ? hang() : library(call)),
    async () => {
      const view = await mountPlugin(withKey)
      await view.expand(TREE, '@mounts/v0')
      await view.activateItem(TREE, '@mounts/v0/a.gram')
      const pressed = view.press({ text: 'Costs' })
      await until(() => fail)
      const closed = view.press({ text: 'Back' })
      fail!(new Error('socket hang up'))
      await Promise.all([pressed, closed])
      assert.ok(view.find(TREE))
      assert.equal(view.find({ type: 'Callout' }), null)
      await view.unmount()
    }
  )
})

test('work shows the counts, and a row opens its document', () =>
  withThegram(library, async (seen) => {
    const view = await mountPlugin(withKey)
    await view.select(TABS, 'work')
    for (const text of ['2 yours', '1 blocked', '3 in all']) assert.ok(view.find({ text }), text)
    assert.equal(view.find({ text: /Showing the first/ }), null, 'nothing is left out, so no note')
    await view.activateRow({ type: 'Table' }, '0')
    assert.deepEqual(seen.at(-2)?.args.refs, ['@mounts/v0/w.gram'], 'a record ref opens its document')
    await view.unmount()
  }))

test('work asks for no more rows than Thegram answers and says when it holds more', async () => {
  for (let seed = 0; seed < 60; seed++) {
    const mine = random(seed).int(60)
    const work = ({ args }: Call): unknown => {
      if (Number(args.limit) > 20) return { ok: false, error: 'E_INCOMPLETE' }
      const own = Array.from({ length: mine }, (_, n) => ({ ref: `${args.scope}/a.gram#t${n}`, title: `Task ${n}` }))
      return { ok: true, mine, blocked: 0, total: mine, more: mine > 20, items: own.slice(0, Number(args.limit)) }
    }
    await withThegram(
      (call) => (call.args.shape === 'work' ? work(call) : library(call)),
      async () => {
        const view = await mountPlugin(withKey)
        await view.select(TABS, 'work')
        assert.equal(view.find({ type: 'Callout' }), null)
        assert.equal(rows(view).length, Math.min(mine, 20))
        const note = view.find({ text: `Showing the first 20 of ${mine} that are yours. Open Thegram for the rest.` })
        assert.equal(Boolean(note), mine > 20)
        await view.unmount()
      }
    )
  }
})

test('search skips blank words, lists candidates, and a result opens its document', () =>
  withThegram(library, async (seen) => {
    const view = await mountPlugin(withKey)
    await view.select(TABS, 'search')
    await view.type(SEARCH, '  ', { submit: true })
    assert.ok(view.find({ text: /Search Thegram/ }), 'nothing was asked')
    await view.type(SEARCH, 'pricing ', { submit: true })
    assert.deepEqual(seen.at(-1)?.args, { shape: 'find', text: 'pricing', limit: 20 })
    await view.press({ text: /hit for pricing by k-1/ })
    assert.deepEqual(seen.at(-2)?.args.refs, ['@mounts/v0/found.gram'])
    await view.unmount()
  }))

test('a key without vaults says so', () =>
  withThegram(
    () => ({ ok: true, items: [{ entries: [] }] }),
    async () => {
      const view = await mountPlugin(withKey)
      assert.ok(view.find({ text: /No vaults yet/ }))
      await view.unmount()
    }
  ))

test('a refused key shows the reason and stays on the connect screen', () =>
  withThegram(
    () => 401,
    async () => {
      const view = await mountPlugin({})
      await view.type(KEY, 'bad', { submit: true })
      assert.ok(view.find({ text: /refused the key/ }))
      assert.ok(view.find({ role: 'button', text: 'Connect' }))
      await view.unmount()
    }
  ))

test('a listing or section of any length is read by the cursor of Thegram, to a cap that is said', async () => {
  const letters = ['한', '😀', '😀', '\n']
  for (let seed = 0; seed < 80; seed++) {
    const { int, text } = random(seed)
    const names = Array.from({ length: int(seed % 2 ? 60 : 1300) }, (_, n) => `d${n}`)
    const body = text(letters, seed % 2 ? 60 : 30_000)
    const size = 50 + int(51)
    const page = (call: Call): unknown => {
      const [ref] = (call.args.refs ?? ['']) as [string]
      if (ref !== '@mounts/v0' && !ref.includes('§')) return library(call)
      const from = Number(call.args.cursor ?? 0)
      const letter = [...body]
      const step = ref.includes('§') ? size * 60 : size
      const rest = from + step < (ref.includes('§') ? letter : names).length ? { more: String(from + step) } : {}
      if (ref.includes('§')) return { ok: true, items: [{ text: letter.slice(from, from + step).join(''), ...rest }] }
      const entries = names.slice(from, from + step).map((name) => ({ ref: `${ref}/${name}`, name, kind: 'document' }))
      return { ok: true, items: [{ entries, ...rest }] }
    }
    await withThegram(page, async () => {
      const view = await mountPlugin(withKey)
      await view.expand(TREE, '@mounts/v0')
      const labels = items(view)[0]!.children!.map((item) => item.label)
      const cut = names.length > 500 ? ['More entries are not shown'] : []
      assert.deepEqual(labels, [...names.slice(0, 500), ...cut], `seed ${seed}`)
      await view.expand(TREE, '@mounts/v1')
      await view.activateItem(TREE, '@mounts/v1/a.gram')
      const shown = (view.find({ type: 'Markdown' })?.props.content ?? '') as string
      assert.ok(body.startsWith(shown), `seed ${seed}`)
      assert.ok(shown.length === body.length || shown.length >= 19_999, `seed ${seed}: ${shown.length}`)
      assert.ok(shown.length <= 20_000 && !/[\uD800-\uDBFF]$/.test(shown), `seed ${seed}`)
      assert.equal(Boolean(view.find({ text: /longer than the panel shows/ })), shown.length < body.length)
      await view.unmount()
    })
  }
})

test('the first page of a listing or section shows while the rest is read, and an entry two pages hold is drawn once', async () => {
  const held: (() => void)[] = []
  const answer = (call: Call): unknown => {
    const reply = library(call) as { items: { more?: string; entries?: object[]; text?: string }[] }
    if (call.args.cursor) {
      reply.items[0]!.entries?.push({ ref: '@mounts/v0/b.gram', name: 'moved', kind: 'document' })
      return new Promise((resolve) => held.push(() => resolve(reply)))
    }
    if (!['@mounts', '@mounts/v0/a.gram'].includes(String(call.args.refs))) reply.items[0]!.more = 'next'
    return reply
  }
  const read = async (view: TestPanel, step: Promise<void>, partly: RegExp, whole: RegExp): Promise<void> => {
    await until(() => held.length > 0)
    view.settled().catch(() => {})
    await pause()
    assert.ok(partly.test(words(view)), String(partly))
    held.pop()!()
    await step
    assert.ok(whole.test(words(view)), String(whole))
  }
  await withThegram(answer, async () => {
    const view = await mountPlugin(withKey)
    await read(view, view.expand(TREE, '@mounts/v0'), /a\.gram.*Loading more entries/, /a\.gram.*b\.gram/)
    assert.equal(/entries/.test(words(view)), false)
    assert.deepEqual([view.errors, view.warnings], [[], []])
    await read(view, view.activateItem(TREE, '@mounts/v0/a.gram'), /§Risks.*Loading the section/, /(§Risks.*){2}/)
    assert.equal(/Loading/.test(words(view)), false)
    await view.unmount()
  })
})

test('the tree stays within what Orca draws, and a full folder hides none of its neighbours', async () => {
  for (let seed = 0; seed < 12; seed++) {
    const { int, text } = random(seed)
    const names = Array.from({ length: 500 }, (_, n) => text(['a', '한', '"', '\\', ' '], seed % 3 ? 20 : 120) + n)
    const vaults = Array.from({ length: 6 }, (_, n) => ({ ref: `@mounts/v${n}`, name: `v${n}`, kind: 'vault' }))
    const kind = seed % 2 ? 'folder' : 'document'
    const listed = ({ args }: Call): unknown => {
      const [ref] = args.refs as [string]
      const from = Number(args.cursor ?? 0)
      const own = names.slice(from, from + 50).map((name) => ({ ref: `${ref}/${name}`, name, kind }))
      return { ok: true, items: [ref === '@mounts' ? { entries: vaults } : { entries: own, more: String(from + 50) }] }
    }
    await withThegram(listed, async () => {
      const view = await mountPlugin(withKey)
      for (let opened = 0; opened < 6; opened++) {
        await view.expand(TREE, `@mounts/v${opened}`)
        if (kind === 'folder') await view.expand(TREE, `@mounts/v${opened}/${names[int(20)]}`).catch(() => {})
        assert.deepEqual([view.errors, view.warnings], [[], []], `seed ${seed}, ${opened + 1} open`)
        assert.equal(items(view).length, 6)
        assert.ok(all(items(view)).length <= 2000)
        assert.deepEqual(waiting(view), [])
      }
      await view.unmount()
    })
  }
})

test('names, titles and headings of any length are drawn, and work may name a task twice', async () => {
  for (const length of [1, 999, 1000, 1001, 1024, 1025, 3000]) {
    const long = `a${'😀'.repeat(length)}`.slice(0, length)
    const answer = (call: Call): unknown => {
      const { args } = call
      const [ref] = (args.refs ?? ['']) as [string]
      if (args.shape === 'work') return { ok: true, items: [1, 2].map(() => ({ ref: 'x#1', title: long, status: 'open' })) }
      if (args.shape === 'find') return { ok: true, ref: '{doc}', hits: [{ doc: 'x.gram', units: [['', long, long, 1]] }] }
      if (ref.endsWith('.gram')) return { ok: true, items: [{ title: long, outline: [`# ${long}`, `### ${long}`] }] }
      const entries = [{ ref: '@mounts/v0/f', name: 'f', kind: 'folder' }, { ref: `@mounts/v0/${long}`, name: 'long' }]
      return ref === '@mounts' ? library(call) : { ok: true, items: [{ entries }] }
    }
    await withThegram(answer, async () => {
      const view = await mountPlugin(withKey)
      await view.expand(TREE, '@mounts/v0')
      assert.equal(items(view)[0]?.children?.[0]?.key, '@mounts/v0/f')
      await view.select(TABS, 'work')
      assert.equal(rows(view).length, 2)
      await view.select(TABS, 'search')
      await view.type(SEARCH, 'x', { submit: true })
      await view.press({ type: 'ListItem' })
      assert.equal(view.findAll({ type: 'ListItem' }).filter((item) => item.label).length, 2)
      assert.deepEqual([view.errors, view.warnings], [[], []], `${length}`)
      await view.unmount()
    })
  }
})

test('folders nested deeper than Orca draws cannot be opened, and the rest stays', () =>
  withThegram(library, async () => {
    const view = await mountPlugin(withKey)
    let ref = '@mounts/v0'
    for (let depth = 1; depth < 16; depth++, ref += '/f') await view.expand(TREE, ref)
    assert.equal(all(items(view)).find((item) => item.key === ref)?.hasChildren, false)
    assert.deepEqual([view.errors, view.warnings, items(view).length], [[], [], 2])
    await view.unmount()
  }))

test('a ref opens the document the server would read for it, for every ref of up to four signs', async () => {
  const signs = ['a', '#', '§', '.']
  let refs = ['']
  const every: string[] = []
  for (let length = 1; length <= 4; length++) every.push(...(refs = refs.flatMap((ref) => signs.map((sign) => ref + sign))))
  const units = every.map((ref, place) => [ref, `at ${place}`, '', place])
  await withThegram(
    ({ args }) =>
      args.shape === 'find' ? { ok: true, type: 'x', ref: 'd{id}', hits: [{ doc: 'x', units }] } : { ok: true, items: [{}] },
    async (seen) => {
      const view = await mountPlugin(withKey)
      await view.select(TABS, 'search')
      await view.type(SEARCH, 'x', { submit: true })
      for (const [place, ref] of every.entries()) {
        await view.press({ type: 'ListItem', label: `at ${place}` })
        const [document] = `d${ref}`.replace(/#$/, '').split('§')[0]!.split('#')
        assert.deepEqual(seen.at(-1)?.args.refs, [document], ref)
        await view.press({ text: 'Back' })
      }
      await view.unmount()
    }
  )
})

test('whatever failed says why, leaves nothing loading or untrue, and is what Try again does again', async () => {
  const untrue = (view: TestPanel): boolean => {
    const table = view.find({ type: 'Table' })?.props
    const empty = view.find({ type: 'EmptyState', text: /No vaults yet|Nothing under this heading|No matches/ })
    return Boolean(empty || (table && rows(view).length === 0 && /Nothing is assigned/.test(String(table.emptyText))))
  }
  const steps: Record<string, (view: TestPanel) => Promise<void>> = {
    vaults: (view) => view.press({ label: 'Reload' }),
    folder: (view) => view.expand(TREE, '@mounts/v0'),
    work: (view) => view.select(TABS, 'work'),
    vault: (view) => view.select({ label: 'Vault' }, '@mounts/v1'),
    'search tab': (view) => view.select(TABS, 'search'),
    search: (view) => view.type(SEARCH, 'x', { submit: true }),
    document: (view) => view.press({ text: /hit for x/ }),
    section: (view) => view.press({ text: 'Costs' })
  }
  for (const failing of Object.keys(steps).filter((name) => name !== 'search tab')) {
    let down = false
    await withThegram(
      (call) => (down ? 503 : library(call)),
      async (seen) => {
        const view = await mountPlugin(withKey)
        for (const [name, step] of Object.entries(steps)) {
          down = name === failing
          const from = seen.length
          await step(view)
          if (!down) continue
          const failed = seen.slice(from).map((call) => call.args)
          assert.ok(view.find({ type: 'Callout', text: /Thegram answered 503\./ }), failing)
          assert.equal(untrue(view), false, failing)
          assert.deepEqual(waiting(view), [], failing)
          down = false
          await view.press({ text: 'Try again' })
          assert.equal(view.find({ type: 'Callout' }), null, failing)
          assert.deepEqual(seen.slice(from + failed.length, from + 2 * failed.length).map((call) => call.args), failed)
        }
        assert.ok(view.find({ text: /found\.gram§Costs by k-1/ }), failing)
        await view.unmount()
      }
    )
  }
})

test('with answers in any order the panel shows only what was asked last, by the key in use', async () => {
  for (let seed = 0; seed < 150; seed++) {
    const { int, pick } = random(seed)
    const held: (() => void)[] = []
    let hold = false
    const answer = (call: Call): unknown =>
      hold ? new Promise((resolve) => held.push(() => resolve(library(call)))) : library(call)
    await withThegram(answer, async () => {
      const view = await mountPlugin({ secrets: { apiKey: '0' } })
      hold = true
      let [key, query, asked, open, heading] = ['0', '', '', '', '']
      const at = `seed ${seed}`
      const draw = async (): Promise<void> => {
        view.settled().catch(() => {})
        await pause()
        await pause()
      }
      const act = async (step: Promise<void>): Promise<void> => {
        step.catch((error) => assert.fail(`${at}: ${error}`))
        await draw()
      }
      const check = (): void => {
        const drawn = words(view)
        for (const [, by] of drawn.matchAll(/by (\d)/g)) assert.equal(by, key, at)
        for (const row of rows(view) ?? []) assert.equal(row.cells.title, `work in ${view.valueOf({ type: 'Select' })} by ${key}`, at)
        for (const [, hit] of drawn.matchAll(/hit for (\S*) by/g)) assert.equal(hit, asked, at)
        const text = view.find({ type: 'Markdown' })?.props.content
        if (text) assert.equal(text, `${open}§${heading} by ${key}`, at)
      }
      for (let step = 0; step < 25; step++) {
        if (view.find(KEY)) {
          key = String(int(10))
          await act(view.type(KEY, key))
          await act(view.submit(KEY))
          await until(() => {
            held.splice(0).forEach((release) => release())
            void draw()
            return !view.find(KEY)
          })
          asked = open = heading = ''
        } else if (view.find({ text: 'Back' })) {
          heading = pick(['Risks', 'Costs', 'Plan'])
          if (int(4)) await act(view.press({ type: 'ListItem', text: heading }))
          else await act(view.press({ text: 'Back' }))
          if (!view.find({ text: 'Back' })) open = heading = ''
        } else {
          const openKeys = (view.find(TREE)?.props.expanded ?? []) as string[]
          const folder = pick(all(items(view)).filter((item) => item.hasChildren).concat({ key: '', label: '' })).key
          const document = pick(all(items(view)).filter((item) => /gram$/.test(item.key)).concat({ key: '', label: '' })).key
          const move = int(9)
          if (move < 2) await act(view.select(TABS, pick(['vaults', 'work', 'search'])))
          else if (move === 2) await act(view.press({ label: 'Reload' }))
          else if (move === 3 && !int(3)) await act(view.press({ label: 'Disconnect' }))
          else if (view.find(SEARCH)) {
            query += pick(['a', 'b'])
            await act(view.type(SEARCH, query.at(-1)!))
            asked = query
            await act(view.submit(SEARCH))
          } else if (view.find({ type: 'Select' })) await act(view.select({ type: 'Select' }, pick(['@mounts/v0', '@mounts/v1'])))
          else if (document && int(3) === 0) {
            ;[open, heading] = [document, 'Risks']
            await act(view.activateItem(TREE, document))
          } else if (folder && openKeys.includes(folder)) await act(view.collapse(TREE, folder))
          else if (folder) await act(view.expand(TREE, folder))
        }
        check()
        for (let count = int(3); count > 0 && held.length > 0; count--) held.splice(int(held.length), 1)[0]!()
        await draw()
        check()
      }
      hold = false
      held.splice(0).forEach((release) => release())
      await view.settled()
      check()
      assert.equal(view.find({ type: 'Callout' }), null, at)
      assert.equal(view.find({ type: 'Skeleton' }), null, at)
      assert.deepEqual([view.errors, view.warnings], [[], []], at)
      if (open) assert.ok(view.find({ type: 'Markdown' }), at)
      assert.deepEqual(waiting(view), [], at)
      if (view.find({ type: 'Table' })) assert.equal(rows(view).length, 1, at)
      if (asked && view.find(SEARCH)) assert.ok(view.find({ text: /hit for/ }), at)
      await view.unmount()
    })
  }
})
