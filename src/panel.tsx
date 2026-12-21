// The Thegram sidebar. It has no network: every read goes to src/worker.ts with plugin.request.
// No build step: Orca strips the types and compiles the JSX when the panel loads.
import {
  atom,
  Badge,
  Button,
  Callout,
  EmptyState,
  Heading,
  IconButton,
  Input,
  Link,
  List,
  ListItem,
  Markdown,
  plugin,
  read,
  Row,
  Select,
  set,
  shell,
  Spinner,
  Stack,
  Tab,
  Table,
  Tabs,
  Text,
  Tree,
  update,
  type TreeItem
} from 'orca'

type Node = { ref: string; name: string; kind: 'vault' | 'folder' | 'document'; children?: Node[] }
type Doc = { ref: string; title: string; open: string | null; headings: string[]; heading?: string; text?: string }
type Work = { mine: number; blocked: number; items: { ref: string; title: string; status: string }[] }

const connected = atom<boolean | null>(null)
const keyDraft = atom('') // unkeyed: the key is never persisted by the panel
const notice = atom<string | null>(null)
const roots = atom<Node[]>([])
const openKeys = atom<string[]>([])
const doc = atom<Doc | null>(null)
const tab = atom('vaults')
const scope = atom('')
const work = atom<Work | null>(null)

const fail = (error: unknown): void => set(notice, error instanceof Error ? error.message : String(error))

const graft = (nodes: Node[], ref: string, children: Node[]): Node[] =>
  nodes.map((n) =>
    n.ref === ref ? { ...n, children } : n.children ? { ...n, children: graft(n.children, ref, children) } : n
  )
const find = (nodes: Node[], ref: string): Node | undefined => {
  for (const n of nodes) {
    const hit = n.ref === ref ? n : n.children && find(n.children, ref)
    if (hit) return hit
  }
}
const ICON = { vault: 'database', folder: 'folder', document: 'file' } as const
const toItems = (nodes: Node[]): TreeItem[] =>
  nodes.map((n) => ({
    key: n.ref,
    label: n.name,
    icon: ICON[n.kind],
    hasChildren: n.kind !== 'document',
    ...(n.children ? { children: toItems(n.children) } : {})
  }))

async function loadRoots(): Promise<void> {
  try {
    set(roots, (await plugin.request('vault.children', { ref: '@mounts' })).entries)
    set(notice, null)
  } catch (error) {
    fail(error)
  }
}

async function connect(): Promise<void> {
  try {
    await plugin.request('key.save', { key: read(keyDraft) })
    set(keyDraft, '')
    set(connected, true)
    await loadRoots()
  } catch (error) {
    fail(error)
  }
}

async function disconnect(): Promise<void> {
  await plugin.request('key.clear')
  set(connected, false)
  set(roots, [])
  set(doc, null)
  set(work, null)
}

async function toggle(ref: string, open: boolean): Promise<void> {
  update(openKeys, (keys) => (open ? [...keys, ref] : keys.filter((k) => k !== ref)))
  if (!open || find(read(roots), ref)?.children) return
  try {
    const { entries } = await plugin.request('vault.children', { ref })
    update(roots, (nodes) => graft(nodes, ref, entries))
  } catch (error) {
    fail(error)
  }
}

async function openNode(ref: string): Promise<void> {
  if (find(read(roots), ref)?.kind !== 'document') return
  try {
    set(doc, { ref, ...(await plugin.request('doc.outline', { ref })) })
  } catch (error) {
    fail(error)
  }
}

async function showSection(heading: string): Promise<void> {
  const current = read(doc)
  if (!current) return
  try {
    const { text } = await plugin.request('doc.section', { ref: current.ref, heading })
    set(doc, { ...current, heading, text })
  } catch (error) {
    fail(error)
  }
}

async function loadWork(vault: string): Promise<void> {
  set(scope, vault)
  try {
    set(work, await plugin.request('work.list', { scope: vault }))
  } catch (error) {
    fail(error)
  }
}

export function setup(): void {
  plugin
    .request('key.status')
    .then(async ({ connected: yes }) => {
      set(connected, yes)
      if (yes) await loadRoots()
    })
    .catch(fail)
}

function Connect() {
  const message = read(notice)
  return (
    <Stack gap="md">
      <Heading>Thegram</Heading>
      <Text muted size="sm">
        Paste a scoped API key. Orca keeps it in its secret store; only this plugin's worker reads it.
      </Text>
      <Input label="API key" type="password" value={read(keyDraft)} onChange={(v) => set(keyDraft, v)} onSubmit={connect} />
      <Row gap="sm">
        <Button onPress={connect}>Connect</Button>
        <Link href="https://vault.thegram.one/settings/ai-connect">Make a key</Link>
      </Row>
      {message ? <Callout tone="danger">{message}</Callout> : null}
    </Stack>
  )
}

function DocView({ current }: { current: Doc }) {
  const url = current.open
  return (
    <Stack gap="md">
      <Row justify="between">
        <Button variant="ghost" onPress={() => set(doc, null)}>Back</Button>
        {url ? <Button variant="outline" onPress={() => void shell.openExternal(url)}>Open in Thegram</Button> : null}
      </Row>
      <Heading level={2}>{current.title}</Heading>
      <List label="Headings">
        {current.headings.map((h, i) => (
          <ListItem key={String(i)} title={h.replace(/^#+\s*/, '')} current={h === current.heading} onPress={() => showSection(h)} />
        ))}
      </List>
      {current.text ? <Markdown content={current.text} /> : <EmptyState title="Pick a heading" icon="file" />}
    </Stack>
  )
}

function Home() {
  const message = read(notice)
  const vaults = read(roots).filter((n) => n.kind === 'vault')
  const w = read(work)
  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading>Thegram</Heading>
        <Row gap="xs">
          <IconButton icon="refresh" label="Reload" onPress={loadRoots} />
          <IconButton icon="close" label="Disconnect" onPress={disconnect} />
        </Row>
      </Row>
      {message ? <Callout tone="danger">{message}</Callout> : null}
      <Tabs label="Thegram" value={read(tab)} onChange={(v) => set(tab, v)}>
        <Tab value="vaults" label="Vaults">
          <Tree
            label="Vaults"
            items={toItems(read(roots))}
            expanded={read(openKeys)}
            onToggle={({ key, expanded }) => toggle(key, expanded)}
            onAction={({ key }) => openNode(key)}
          />
        </Tab>
        <Tab value="work" label="Work">
          <Stack gap="sm">
            <Select
              label="Vault"
              value={read(scope)}
              placeholder="Pick a vault"
              options={vaults.map((v) => ({ value: v.name, label: v.name }))}
              onChange={loadWork}
            />
            {w ? (
              <Row gap="xs">
                <Badge tone="accent">{w.mine} mine</Badge>
                <Badge tone={w.blocked ? 'warning' : 'neutral'}>{w.blocked} blocked</Badge>
              </Row>
            ) : null}
            <Table
              label="Work"
              columns={[
                { key: 'title', label: 'Task', minWidth: 'md' },
                { key: 'status', label: 'Status', hideBelow: 'sm' }
              ]}
              rows={(w?.items ?? []).map((i) => ({ key: i.ref, cells: { title: i.title, status: i.status } }))}
              emptyText="Nothing to show."
            />
          </Stack>
        </Tab>
      </Tabs>
    </Stack>
  )
}

export default function Panel() {
  const state = read(connected)
  if (state === null) return <Spinner label="Connecting" />
  if (!state) return <Connect />
  const current = read(doc)
  return current ? <DocView current={current} /> : <Home />
}
