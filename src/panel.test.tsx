import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'

const outline = { title: 'Plan', open: 'https://vault.thegram.one/d/x', headings: ['# Plan', '## Risks', '### Detail'] }

type Requests = NonNullable<NonNullable<Parameters<typeof mockHost>[0]>['requests']>

function connectedHost(extra: Requests = {}, asked: string[] = []) {
  return mockHost({
    requests: {
      'key.status': () => ({ connected: true }),
      'vault.children': ({ ref }) => {
        asked.push(ref)
        return ref === '@mounts'
          ? {
              entries: [
                { ref: '@mounts/v1', name: 'Dev', kind: 'vault' as const, access: 'write' as const },
                { ref: '@mounts/hub', name: 'Public data', kind: 'vault' as const, access: 'read' as const }
              ],
              more: false
            }
          : { entries: [{ ref: '@mounts/v1/a.gram', name: 'plan', kind: 'document' as const }], more: false }
      },
      'doc.outline': () => outline,
      'doc.section': ({ heading }) => ({ text: `body of ${heading}`, truncated: false }),
      ...extra
    }
  })
}

test('opens a folder lazily, then a document that shows its first section, and reads another heading', async () => {
  const asked: string[] = []
  const view = await mount(panel, { host: connectedHost({}, asked) })
  assert.ok(view.find({ text: /Dev/ }), 'vault Dev')
  assert.ok(view.find({ text: /Public data/ }), 'hub vault')
  assert.deepEqual(asked, ['@mounts'])

  await view.expand({ role: 'tree' }, '@mounts/v1')
  assert.deepEqual(asked, ['@mounts', '@mounts/v1'])

  await view.activateItem({ role: 'tree' }, '@mounts/v1/a.gram')
  assert.ok(view.find({ type: 'Heading', text: 'Plan' }), 'title heading')
  assert.ok(view.find({ text: /body of ## Risks/ }), 'the first ## section is read without a press')

  await view.press({ text: '- Detail' })
  assert.ok(view.find({ text: /body of ### Detail/ }), 'detail section')
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('a section the worker cut says so', async () => {
  const host = connectedHost({ 'doc.section': () => ({ text: 'long', truncated: true }) })
  const view = await mount(panel, { host })
  await view.expand({ role: 'tree' }, '@mounts/v1')
  await view.activateItem({ role: 'tree' }, '@mounts/v1/a.gram')
  assert.ok(view.find({ text: /longer than the panel shows/ }))
  await view.unmount()
})

test('work shows the counts, and a row opens its document', async () => {
  const sections: string[] = []
  const host = connectedHost({
    'work.list': ({ scope }) => ({
      mine: 2,
      blocked: 1,
      total: 3,
      more: false,
      items: [{ ref: `@mounts/${scope}/a.gram#t1`, title: 'Ship it', status: 'open' }].map((i) => ({ ...i, kind: 'mine' }))
    }),
    'doc.outline': ({ ref }) => {
      sections.push(ref)
      return outline
    }
  })
  const view = await mount(panel, { host })
  await view.select({ role: 'tablist' }, 'work')
  assert.ok(view.find({ text: '2 yours' }))
  assert.ok(view.find({ text: '1 blocked' }))
  assert.ok(view.find({ text: '3 in all' }))
  await view.activateRow({ type: 'Table' }, '@mounts/Dev/a.gram#t1')
  assert.deepEqual(sections, ['@mounts/Dev/a.gram'], 'a record ref opens its document')
  assert.equal(view.find({ text: /Showing the first/ }), null, 'nothing is left out, so no note')
  await view.unmount()
})

test('work says when Thegram holds more of your work than the rows it gave', async () => {
  const host = connectedHost({
    'work.list': ({ scope }) => ({
      mine: 41,
      blocked: 0,
      total: 41,
      more: true,
      items: Array.from({ length: 20 }, (_, n) => ({ ref: `@mounts/${scope}/a.gram#t${n}`, title: `Task ${n}`, status: 'open', kind: 'mine' }))
    })
  })
  const view = await mount(panel, { host })
  await view.select({ role: 'tablist' }, 'work')
  assert.ok(view.find({ text: /Showing the first 20 of 41 that are yours/ }))
  await view.unmount()
})

test('search lists candidates and a result opens its document', async () => {
  const opened: string[] = []
  const host = connectedHost({
    'search.find': ({ text }) => ({
      hits: [{ ref: '@mounts/v1/a.gram#r1', title: `About ${text}`, type: 'decision', vault: 'Dev', snippet: 'because' }]
    }),
    'doc.outline': ({ ref }) => {
      opened.push(ref)
      return outline
    }
  })
  const view = await mount(panel, { host })
  await view.select({ role: 'tablist' }, 'search')
  assert.ok(view.find({ text: /Search Thegram/ }))
  await view.type({ label: 'Search' }, 'pricing', { submit: true })
  await view.press({ text: /About pricing/ })
  assert.deepEqual(opened, ['@mounts/v1/a.gram'])
  await view.unmount()
})

test('a key without vaults says so, and a failed listing offers another try', async () => {
  const empty = await mount(panel, { host: connectedHost({ 'vault.children': () => ({ entries: [], more: false }) }) })
  assert.ok(empty.find({ text: /No vaults yet/ }))
  await empty.unmount()

  let calls = 0
  const flaky = await mount(panel, {
    host: connectedHost({
      'vault.children': () => {
        if (calls++ === 0) throw new Error('Thegram answered 503.')
        return { entries: [{ ref: '@mounts/v1', name: 'Dev', kind: 'vault' as const }], more: false }
      }
    })
  })
  assert.ok(flaky.find({ text: /answered 503/ }))
  await flaky.press({ text: 'Try again' })
  assert.ok(flaky.find({ text: /Dev/ }))
  await flaky.unmount()
})

test('a refused key shows the reason and stays on the connect screen', async () => {
  const host = mockHost({
    requests: {
      'key.status': () => ({ connected: false }),
      'key.save': () => {
        throw new Error('Thegram refused the key.')
      }
    }
  })
  const view = await mount(panel, { host })
  await view.type({ label: 'API key' }, 'bad', { submit: true })
  assert.ok(view.find({ text: /refused the key/ }))
  assert.ok(view.find({ role: 'button', text: 'Connect' }))
  await view.unmount()
})
