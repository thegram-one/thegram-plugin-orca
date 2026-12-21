// The Thegram sidebar. It has no network: every read goes to src/worker.ts with plugin.request.
// No build step: Orca strips the types and compiles the JSX when the panel loads.
import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  EmptyState,
  Heading,
  IconButton,
  Image,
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
  Skeleton,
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

type Node = {
  ref: string
  name: string
  kind: 'vault' | 'folder' | 'document'
  access?: 'write' | 'read'
  children?: Node[]
  more?: boolean
}
type Doc = {
  ref: string
  title: string
  open: string | null
  headings: string[]
  heading?: string
  text?: string
  truncated?: boolean
  loading?: boolean
}
type Hit = { ref: string; title: string; type: string; vault: string; snippet: string }
type Work = { mine: number; blocked: number; total: number; more: boolean; items: { ref: string; title: string; status: string }[] }

const KEYS_URL = 'https://vault.thegram.one/settings/ai-connect'

const connected = atom<boolean | null>(null)
const draft = atom('') // unkeyed: the key is never persisted by the panel
const connecting = atom(false)
const notice = atom<string | null>(null)
const roots = atom<Node[] | null>(null) // null while the first listing loads
const openKeys = atom<string[]>([])
const doc = atom<Doc | null>(null)
const tab = atom('tab', 'vaults', { persist: 'plugin' })
const scope = atom('scope', '', { persist: 'plugin' })
const work = atom<Work | null>(null)
const workLoading = atom(false)
const query = atom('')
const hits = atom<Hit[] | null>(null)
const searching = atom(false)

/** What a rejected plugin.request says, without the worker-error prefix Orca puts in front. */
function fail(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error)
  const at = message.indexOf('action_failed: ')
  set(notice, at >= 0 ? message.slice(at + 'action_failed: '.length) : message)
}

const graft = (nodes: Node[], ref: string, children: Node[], more: boolean): Node[] =>
  nodes.map((n) =>
    n.ref === ref ? { ...n, children, more } : n.children ? { ...n, children: graft(n.children, ref, children, more) } : n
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
    ...(n.access === 'read' ? { description: 'Shared, read only' } : {}),
    hasChildren: n.kind !== 'document',
    ...(n.children
      ? {
          children: [
            ...toItems(n.children),
            ...(n.more
              ? [{ key: `${n.ref}:more`, label: 'More entries are not shown', icon: 'more' as const, disabled: true }]
              : [])
          ]
        }
      : {})
  }))
/** A hit or work ref names a record (`doc#id`) or a section (`doc§heading`); the document is what opens. */
const docRefOf = (ref: string): string => ref.split('#')[0]!.split('§')[0]!
const headingLevel = (h: string): number => /^#+/.exec(h)?.[0].length ?? 2
const headingTitle = (h: string): string => h.replace(/^#+\s*/, '')

async function loadRoots(): Promise<void> {
  try {
    const { entries } = await plugin.request('vault.children', { ref: '@mounts' })
    set(roots, entries)
    set(notice, null)
  } catch (error) {
    set(roots, [])
    fail(error)
  }
}

async function loadWork(vault: string): Promise<void> {
  set(scope, vault)
  set(workLoading, true)
  try {
    set(work, await plugin.request('work.list', { scope: vault }))
  } catch (error) {
    fail(error)
  } finally {
    set(workLoading, false)
  }
}

/** The Work tab shows one vault: the one picked before if it is still there, else the first. */
async function ensureWork(): Promise<void> {
  const names = (read(roots) ?? []).filter((n) => n.kind === 'vault').map((n) => n.name)
  const wanted = names.includes(read(scope)) ? read(scope) : names[0]
  if (wanted && (read(work) === null || wanted !== read(scope))) await loadWork(wanted)
}

async function start(): Promise<void> {
  await loadRoots()
  if (read(tab) === 'work') await ensureWork()
}

async function connect(): Promise<void> {
  set(connecting, true)
  try {
    await plugin.request('key.save', { key: read(draft) })
    set(draft, '')
    set(connected, true)
    set(notice, null)
    await start()
  } catch (error) {
    fail(error)
  } finally {
    set(connecting, false)
  }
}

async function disconnect(): Promise<void> {
  await plugin.request('key.clear')
  set(connected, false)
  set(notice, null)
  set(roots, null)
  set(doc, null)
  set(work, null)
  set(hits, null)
}

async function toggle(ref: string, open: boolean): Promise<void> {
  update(openKeys, (keys) => (open ? [...keys, ref] : keys.filter((k) => k !== ref)))
  if (!open || find(read(roots) ?? [], ref)?.children) return
  try {
    const { entries, more } = await plugin.request('vault.children', { ref })
    update(roots, (nodes) => graft(nodes ?? [], ref, entries, more))
  } catch (error) {
    fail(error)
  }
}

async function showSection(heading: string): Promise<void> {
  const current = read(doc)
  if (!current) return
  set(doc, { ...current, heading, loading: true })
  try {
    const { text, truncated } = await plugin.request('doc.section', { ref: current.ref, heading })
    set(doc, { ...current, heading, text, truncated, loading: false })
  } catch (error) {
    set(doc, { ...current, heading, loading: false })
    fail(error)
  }
}

/** Opens a document and shows its first section, so the page is never empty. */
async function openDocument(ref: string): Promise<void> {
  try {
    const outline = await plugin.request('doc.outline', { ref })
    set(doc, { ref, ...outline })
    set(notice, null)
    const first = outline.headings.find((h) => headingLevel(h) === 2) ?? outline.headings[0]
    if (first) await showSection(first)
  } catch (error) {
    fail(error)
  }
}

async function runSearch(): Promise<void> {
  const text = read(query).trim()
  if (!text) return
  set(searching, true)
  try {
    set(hits, (await plugin.request('search.find', { text })).hits)
    set(notice, null)
  } catch (error) {
    fail(error)
  } finally {
    set(searching, false)
  }
}

async function refresh(): Promise<void> {
  await loadRoots()
  const vault = read(scope)
  if (read(tab) === 'work' && vault) await loadWork(vault)
}

export function setup(): void {
  plugin
    .request('key.status')
    .then(async ({ connected: yes }) => {
      set(connected, yes)
      if (yes) await start()
    })
    .catch((error) => {
      set(connected, false)
      fail(error)
    })
}

function Problem() {
  const message = read(notice) ?? ''
  const keyIssue = /refused the key/i.test(message)
  return (
    <Callout tone="danger" title={keyIssue ? 'Thegram refused the key' : 'Thegram did not answer'}>
      <Stack gap="sm">
        <Text size="sm">{message}</Text>
        <Row gap="xs">
          <Button size="sm" variant="outline" onPress={keyIssue ? disconnect : refresh}>
            {keyIssue ? 'Add a new key' : 'Try again'}
          </Button>
          <Button size="sm" variant="ghost" onPress={() => set(notice, null)}>
            Dismiss
          </Button>
        </Row>
      </Stack>
    </Callout>
  )
}

function Connect() {
  return (
    <Stack gap="lg">
      <Stack gap="sm" align="center">
        <Image src="assets/icon.png" alt="" size="md" rounded />
        <Heading>Thegram</Heading>
        <Text muted size="sm">
          Your knowledge base in Orca: vaults, documents and the work Thegram holds for you.
        </Text>
      </Stack>
      <Stack gap="sm">
        <Input
          label="API key"
          type="password"
          placeholder="Paste a scoped key"
          disabled={read(connecting)}
          value={read(draft)}
          onChange={(v) => set(draft, v)}
          onSubmit={connect}
        />
        <Row gap="sm" align="center">
          <Button disabled={read(connecting) || read(draft).trim() === ''} onPress={connect}>
            {read(connecting) ? 'Checking the key' : 'Connect'}
          </Button>
          <Link href={KEYS_URL}>Make a key in Thegram</Link>
        </Row>
        <Text muted size="xs">
          Orca keeps the key in its secret store. Only this plugin's worker reads it, and it goes only to
          vault.thegram.one.
        </Text>
      </Stack>
      {read(notice) ? <Problem /> : null}
    </Stack>
  )
}

function Header() {
  return (
    <Row justify="between" align="center">
      <Row gap="sm" align="center">
        <Image src="assets/icon.png" alt="" size="xs" rounded />
        <Heading>Thegram</Heading>
      </Row>
      <Row gap="xs" align="center">
        <Badge tone="success">Connected</Badge>
        <IconButton icon="refresh" label="Reload" onPress={refresh} />
        <IconButton icon="close" label="Disconnect" onPress={disconnect} />
      </Row>
    </Row>
  )
}

function Vaults() {
  const nodes = read(roots)
  if (nodes === null) return <Skeleton shape="text" lines={5} label="Loading vaults" />
  if (nodes.length === 0 && read(notice)) {
    return (
      <Text muted size="sm">
        Vaults appear here once Thegram answers.
      </Text>
    )
  }
  if (nodes.length === 0) {
    return (
      <EmptyState
        title="No vaults yet"
        description="This key reaches no vault. Choose the vaults it may read in Thegram."
        icon="database"
      >
        <Link href={KEYS_URL}>Open Connect AI</Link>
      </EmptyState>
    )
  }
  const count = nodes.length
  return (
    <Stack gap="xs">
      <Text muted size="xs">
        {count === 1 ? '1 vault' : `${count} vaults`}
      </Text>
      <Tree
        label="Vaults"
        items={toItems(nodes)}
        expanded={read(openKeys)}
        onToggle={({ key, expanded }) => toggle(key, expanded)}
        onAction={({ key }) => {
          const node = find(nodes, key)
          if (node?.kind === 'document') void openDocument(node.ref)
        }}
      />
    </Stack>
  )
}

function WorkTab() {
  const vaults = (read(roots) ?? []).filter((n) => n.kind === 'vault')
  const w = read(work)
  return (
    <Stack gap="sm">
      <Select
        label="Vault"
        value={read(scope)}
        placeholder="Pick a vault"
        options={vaults.map((v) => ({ value: v.name, label: v.name }))}
        onChange={loadWork}
      />
      {w ? (
        <Row gap="xs" wrap>
          <Badge tone="accent">{w.mine} yours</Badge>
          <Badge tone={w.blocked > 0 ? 'warning' : 'neutral'}>{w.blocked} blocked</Badge>
          <Badge tone="neutral">{w.total} in all</Badge>
        </Row>
      ) : null}
      <Table
        label="Work"
        loading={read(workLoading)}
        columns={[
          { key: 'title', label: 'Task', minWidth: 'md' },
          { key: 'status', label: 'Status', hideBelow: 'sm' }
        ]}
        rows={(w?.items ?? []).map((i) => ({ key: i.ref, cells: { title: i.title, status: i.status } }))}
        emptyText={vaults.length === 0 ? 'No vault to show work for.' : 'Nothing is assigned to you in this vault.'}
        onRowAction={({ key }) => openDocument(docRefOf(key))}
      />
      {w?.more ? (
        <Text muted size="xs">
          Showing the first {w.items.length} of {w.mine} that are yours. Open Thegram for the rest.
        </Text>
      ) : null}
    </Stack>
  )
}

function SearchTab() {
  const found = read(hits)
  return (
    <Stack gap="sm">
      <Input
        label="Search"
        labelHidden
        type="search"
        placeholder="Search your vaults by words"
        value={read(query)}
        onChange={(v) => set(query, v)}
        onSubmit={runSearch}
      />
      {read(searching) ? (
        <Skeleton shape="text" lines={4} label="Searching" />
      ) : found === null ? (
        <EmptyState
          title="Search Thegram"
          description="Find decisions, risks, tasks and documents by the words they use. Press Enter to search."
          icon="search"
        />
      ) : found.length === 0 ? (
        <EmptyState title="No matches" description="Try other words, or fewer of them." icon="search" />
      ) : (
        <Stack gap="xs">
          <Text muted size="xs">
            Candidates matched by words, best first. Open one to read it.
          </Text>
          <List label="Results">
            {found.map((h, i) => (
              <ListItem
                key={`${i}:${h.ref}`}
                title={h.title}
                description={[h.type, h.vault].filter(Boolean).join(' in ') + (h.snippet ? `: ${h.snippet}` : '')}
                onPress={() => openDocument(docRefOf(h.ref))}
              />
            ))}
          </List>
        </Stack>
      )}
    </Stack>
  )
}

function DocView({ current }: { current: Doc }) {
  const url = current.open
  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Button variant="ghost" onPress={() => set(doc, null)}>
          Back
        </Button>
        {url ? (
          <Button variant="outline" icon="open-external" onPress={() => void shell.openExternal(url)}>
            Open in Thegram
          </Button>
        ) : null}
      </Row>
      <Stack gap="xs">
        <Heading level={2}>{current.title}</Heading>
        <Text muted size="xs">
          {current.headings.length === 1 ? '1 heading' : `${current.headings.length} headings`}
        </Text>
      </Stack>
      {read(notice) ? <Problem /> : null}
      <Box border radius="md" padding="xs" maxHeight={176} scroll="y">
        <List label="Headings">
          {current.headings.map((h, i) => (
            <ListItem
              key={String(i)}
              title={(headingLevel(h) > 2 ? '- ' : '') + headingTitle(h)}
              current={h === current.heading}
              onPress={() => showSection(h)}
            />
          ))}
        </List>
      </Box>
      {current.heading ? <Heading level={3}>{headingTitle(current.heading)}</Heading> : null}
      {current.loading ? (
        <Skeleton shape="text" lines={6} label="Loading the section" />
      ) : current.text ? (
        <Stack gap="xs">
          <Markdown content={current.text} />
          {current.truncated ? (
            <Text muted size="xs">
              This section is longer than the panel shows. Open it in Thegram to read the rest.
            </Text>
          ) : null}
        </Stack>
      ) : (
        <EmptyState title="Nothing under this heading" description="Pick another heading above." icon="file" />
      )}
    </Stack>
  )
}

function Home() {
  return (
    <Stack gap="md">
      <Header />
      {read(notice) ? <Problem /> : null}
      <Tabs
        label="Thegram"
        value={read(tab)}
        onChange={(v) => {
          set(tab, v)
          if (v === 'work') void ensureWork()
        }}
      >
        <Tab value="vaults" label="Vaults" icon="database">
          <Vaults />
        </Tab>
        <Tab value="work" label="Work" icon="check">
          <WorkTab />
        </Tab>
        <Tab value="search" label="Search" icon="search">
          <SearchTab />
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
