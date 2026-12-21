import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'

test('opens a folder lazily, then a document, and reads one heading', async () => {
  const asked: string[] = []
  const host = mockHost({
    requests: {
      'key.status': () => ({ connected: true }),
      'vault.children': ({ ref }) => {
        asked.push(ref)
        return ref === '@mounts'
          ? { entries: [{ ref: '@mounts/v1', name: 'Dev', kind: 'vault' }] }
          : { entries: [{ ref: '@mounts/v1/a.gram', name: 'plan', kind: 'document' }] }
      },
      'doc.outline': () => ({ title: 'Plan', open: 'https://vault.thegram.one/d/x', headings: ['# Plan', '## Risks'] }),
      'doc.section': ({ heading }) => ({ text: `body of ${heading}` })
    }
  })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: 'Dev' }))
  assert.deepEqual(asked, ['@mounts'])

  await view.expand({ role: 'tree' }, '@mounts/v1')
  assert.deepEqual(asked, ['@mounts', '@mounts/v1'])

  await view.activateItem({ role: 'tree' }, '@mounts/v1/a.gram')
  assert.ok(view.find({ text: 'Plan' }))

  await view.press({ text: 'Risks' })
  assert.ok(view.find({ text: /body of ## Risks/ }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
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
