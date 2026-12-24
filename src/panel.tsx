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
  type OrcaNode,
  type PluginRequestArgs,
  type PluginRequestInput,
  type PluginRequestOutput,
  type PluginRequests,
  type TreeItem
} from 'orca'

type Listing = PluginRequestOutput<'vault.children'>
type Entry = Listing['entries'][number]
type Folder = { entries: Entry[]; more: boolean }
type Section = { text: string; more: boolean }
type Doc = PluginRequestOutput<'doc.outline'> & { ref: string; heading?: string; sections: Record<string, Section> }
type Job = (signal: AbortSignal) => Promise<() => void>

const KEYS_URL = 'https://vault.thegram.one/settings/ai-connect'
const MOUNTS = '@mounts'
const MAX_ENTRIES = 500
const MAX_SECTION = 20_000
const MAX_SNIPPET = 200
const MAX_LABEL = 1000
const MAX_PAGES = 12
const TREE_DEPTH = 16
const TREE_CHARS = 470_000
const ITEM_CHARS = 240
const ICON = { vault: 'database', folder: 'folder', document: 'file' } as const

const connected = atom<boolean | null>(null)
const draft = atom('')
const busy = atom<string[]>([])
const notice = atom<{ lane: string; message: string; again: () => void } | null>(null)
const folders = atom<Record<string, Folder>>({})
const openKeys = atom<string[]>([])
const doc = atom<Doc | null>(null)
const tab = atom('tab', 'vaults', { persist: 'plugin' })
const scope = atom('scope', '', { persist: 'plugin' })
const work = atom<PluginRequestOutput<'work.list'> | null>(null)
const query = atom('')
const hits = atom<PluginRequestOutput<'search.find'>['hits'] | null>(null)

const lanes = new Map<string, AbortController>()

function stop(lane: string): void {
  lanes.get(lane)?.abort()
  lanes.delete(lane)
  update(busy, (all) => all.filter((name) => name !== lane))
}

async function run(lane: string, job: Job): Promise<void> {
  stop(lane)
  const control = new AbortController()
  lanes.set(lane, control)
  update(busy, (all) => [...all, lane])
  update(notice, (shown) => (shown?.lane === lane ? null : shown))
  let settle: () => void
  try {
    settle = await job(control.signal)
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).replace(/^.*?action_failed: /s, '')
    settle = () => set(notice, { lane, message, again: () => void run(lane, job) })
  }
  if (control.signal.aborted) return
  stop(lane)
  settle()
}

function act(lane: string, job: Job): Promise<void> {
  set(notice, null)
  return run(lane, job)
}

async function request<K extends keyof PluginRequests>(
  signal: AbortSignal,
  name: K,
  input?: PluginRequestInput<K>
): Promise<PluginRequestOutput<K>> {
  const answer = await plugin.request(name, ...([input, { signal }] as PluginRequestArgs<K>))
  signal.throwIfAborted()
  return answer
}

async function pages<P extends { more: string }>(
  ask: (cursor: string) => Promise<P>,
  add: (page: P) => boolean,
  early: () => unknown
): Promise<boolean> {
  let cursor = ''
  for (let page = 1; ; page++) {
    const answer = await ask(cursor)
    cursor = answer.more
    if (!add(answer) || !cursor || page === MAX_PAGES) return Boolean(cursor)
    if (page === 1) early()
  }
}

const cut = (text: string, length: number): string => text.slice(0, length).replace(/[\uD800-\uDBFF]$/, '')
const count = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`
const mounts = (): Entry[] => (read(folders)[MOUNTS]?.entries ?? []).filter((entry) => entry.kind === 'vault')
const docRefOf = (ref: string): string => ref.replace(/[#§].*$/s, '')
const headingLevel = (heading: string): number => /^#+/.exec(heading)?.[0].length ?? 2
const headingTitle = (heading: string): string => heading.replace(/^#+\s*/, '')

const load = (ref: string, first?: Listing): Promise<void> =>
  run(ref, async (signal) => {
    const entries = new Map<string, Entry>()
    const show = (more: boolean): void => {
      const folder = { entries: [...entries.values()].slice(0, MAX_ENTRIES), more: more || entries.size > MAX_ENTRIES }
      update(folders, (all) => ({ ...all, [ref]: folder }))
    }
    const more = await pages(
      async (cursor) => (!cursor && first) || request(signal, 'vault.children', { ref, cursor }),
      (page) => {
        for (const entry of page.entries) entries.set(entry.ref, entry)
        return entries.size < MAX_ENTRIES
      },
      () => ref in read(folders) || show(true)
    )
    return () => {
      show(more)
      for (const key of read(openKeys)) if (entries.has(key)) void load(key)
      if (ref === MOUNTS && read(tab) === 'work') ensureWork()
    }
  })

function toggle(ref: string, open: boolean): void {
  update(openKeys, (keys) => [...keys.filter((key) => key !== ref), ...(open ? [ref] : [])])
  if (open && !read(folders)[ref] && !read(busy).includes(ref)) void load(ref)
}

function loadWork(vault: string): Promise<void> {
  if (vault !== read(scope)) set(work, null)
  set(scope, vault)
  return run('work', async (signal) => {
    const answer = await request(signal, 'work.list', { scope: vault })
    return () => set(work, answer)
  })
}

function ensureWork(): void {
  const vaults = mounts()
  const vault = vaults.find((v) => v.ref === read(scope) || v.name === read(scope)) ?? vaults[0]
  if (!vault || (vault.ref === read(scope) && (read(work) || read(busy).includes('work')))) return
  void loadWork(vault.ref)
}

function reload(): void {
  set(notice, null)
  void load(MOUNTS)
  if (read(tab) === 'work' && read(scope)) void loadWork(read(scope))
}

export function setup(): void {
  void run('key', async (signal) => {
    const status = await request(signal, 'key.status').catch((error) => {
      set(connected, false)
      throw error
    })
    return () => {
      set(connected, status.connected)
      if (status.connected) reload()
    }
  })
}

const connect = (): Promise<void> =>
  act('key', async (signal) => {
    const vaults = await request(signal, 'key.save', { key: read(draft) })
    return () => {
      set(draft, '')
      set(connected, true)
      void load(MOUNTS, vaults)
    }
  })

const disconnect = (): Promise<void> =>
  act('key', async (signal) => {
    await request(signal, 'key.clear')
    return () => {
      for (const lane of lanes.keys()) stop(lane)
      set(connected, false)
      set(folders, {})
      set(openKeys, [])
      set(doc, null)
      set(work, null)
      set(hits, null)
    }
  })

async function readSection(signal: AbortSignal, heading: string): Promise<() => void> {
  const { ref, sections } = read(doc)!
  let text = ''
  const show = (more: boolean): void => {
    const section = { text: cut(text, MAX_SECTION), more: more || text.length > MAX_SECTION }
    update(doc, (d) => d && { ...d, sections: { ...d.sections, [heading]: section } })
  }
  update(doc, (d) => d && { ...d, heading })
  const more = await pages(
    (cursor) => request(signal, 'doc.section', { ref, heading, cursor }),
    (page) => (text += page.text).length < MAX_SECTION,
    () => heading in sections || show(true)
  )
  return () => show(more)
}

const openDocument = (ref: string): Promise<void> =>
  act('doc', async (signal) => {
    const outline = await request(signal, 'doc.outline', { ref })
    const first = outline.headings.find((heading) => headingLevel(heading) === 2) ?? outline.headings[0]
    set(doc, { ...outline, ref, sections: {} })
    return first ? readSection(signal, first) : () => {}
  })

function closeDocument(): void {
  stop('doc')
  set(doc, null)
  set(notice, null)
}

function search(): void {
  const text = read(query).trim()
  if (!text) return
  void act('search', async (signal) => {
    const answer = await request(signal, 'search.find', { text })
    return () => set(hits, answer.hits)
  })
}

function drawTree(): { items: TreeItem[]; expanded: string[] } {
  const expanded: string[] = []
  let room = TREE_CHARS
  const draw = (ref: string, depth: number): TreeItem[] => {
    const { entries, more } = read(folders)[ref] ?? { entries: [], more: false }
    const canOpen = (entry: Entry): boolean => entry.kind !== 'document' && depth < TREE_DEPTH
    const isOpen = (entry: Entry): boolean => canOpen(entry) && read(openKeys).includes(entry.ref)
    const shown = entries.filter((entry) => {
      room -= Math.max(ITEM_CHARS, 110 + JSON.stringify(entry).length) * (isOpen(entry) ? 3 : 1)
      return room >= 0 && entry.ref.length <= MAX_LABEL
    })
    const items = shown.map((entry): TreeItem => {
      const open = isOpen(entry)
      const loading = read(busy).includes(entry.ref) && !(entry.ref in read(folders))
      if (open) expanded.push(entry.ref)
      return {
        key: entry.ref,
        label: entry.name,
        icon: ICON[entry.kind],
        hasChildren: canOpen(entry),
        ...(entry.readOnly ? { description: 'Shared, read only' } : {}),
        ...(open && !loading ? { children: draw(entry.ref, depth + 1) } : {})
      }
    })
    if (more || shown.length < entries.length) {
      const label = read(busy).includes(ref) ? 'Loading more entries' : 'More entries are not shown'
      items.push({ key: `${ref}/`, label, icon: 'more', disabled: true })
    }
    return items
  }
  return { items: draw(MOUNTS, 1), expanded }
}

function Note({ children }: { children: OrcaNode }) {
  return (
    <Text muted size="xs">
      {children}
    </Text>
  )
}

function Problem() {
  const problem = read(notice)
  if (!problem) return null
  const refused = /refused the key/i.test(problem.message)
  return (
    <Callout tone="danger" title={refused ? 'Thegram refused the key' : 'Thegram did not answer'}>
      <Stack gap="sm">
        <Text size="sm">{problem.message}</Text>
        <Row gap="xs">
          <Button size="sm" variant="outline" onPress={refused ? disconnect : problem.again}>
            {refused ? 'Add a new key' : 'Try again'}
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
  const checking = read(busy).includes('key')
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
          disabled={checking}
          value={read(draft)}
          onChange={(v) => set(draft, v)}
          onSubmit={connect}
        />
        <Row gap="sm" align="center">
          <Button disabled={checking || read(draft).trim() === ''} onPress={connect}>
            {checking ? 'Checking the key' : 'Connect'}
          </Button>
          <Link href={KEYS_URL}>Make a key in Thegram</Link>
        </Row>
        <Note>
          Orca keeps the key in its secret store. Only this plugin's worker reads it, and it goes only to
          vault.thegram.one.
        </Note>
      </Stack>
      <Problem />
    </Stack>
  )
}

function Vaults() {
  const root = read(folders)[MOUNTS]
  if (!root) {
    if (read(busy).includes(MOUNTS)) return <Skeleton shape="text" lines={5} label="Loading vaults" />
    return (
      <Text muted size="sm">
        Vaults appear here once Thegram answers.
      </Text>
    )
  }
  if (root.entries.length === 0) {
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
  return (
    <Stack gap="xs">
      <Note>{count(root.entries.length, 'vault')}</Note>
      <Tree
        label="Vaults"
        {...drawTree()}
        onToggle={({ key, expanded }) => toggle(key, expanded)}
        onAction={({ key }) => {
          const all = Object.values(read(folders)).flatMap((folder) => folder.entries)
          if (all.some((entry) => entry.ref === key && entry.kind === 'document')) void openDocument(key)
        }}
      />
    </Stack>
  )
}

function WorkTab() {
  const vaults = mounts()
  const w = read(work)
  const none = w ? 'Nothing is assigned to you in this vault.' : 'Work appears here once Thegram answers.'
  return (
    <Stack gap="sm">
      <Select
        label="Vault"
        value={read(scope)}
        placeholder="Pick a vault"
        options={vaults.map((v) => ({ value: v.ref, label: v.name }))}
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
        loading={read(busy).includes('work')}
        columns={[
          { key: 'title', label: 'Task', minWidth: 'md' },
          { key: 'status', label: 'Status', hideBelow: 'sm' }
        ]}
        rows={(w?.items ?? []).map((item, n) => ({
          key: String(n),
          cells: { title: cut(item.title, MAX_LABEL), status: item.status }
        }))}
        emptyText={vaults.length === 0 ? 'No vault to show work for.' : none}
        onRowAction={({ key }) => openDocument(docRefOf(w!.items[Number(key)]!.ref))}
      />
      {w?.more ? (
        <Note>
          Showing the first {w.items.length} of {w.mine} that are yours. Open Thegram for the rest.
        </Note>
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
        onSubmit={search}
      />
      {read(busy).includes('search') ? (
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
          <Note>Candidates matched by words, best first. Open one to read it.</Note>
          <List label="Results">
            {found.map((h, i) => (
              <ListItem
                key={String(i)}
                title={cut(h.title, MAX_LABEL)}
                description={[[h.type, h.vault].filter(Boolean).join(' in '), cut(h.snippet, MAX_SNIPPET)]
                  .filter(Boolean)
                  .join(': ')}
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
  const { open: url, heading, headings, sections } = current
  const section = heading === undefined ? undefined : sections[heading]
  const loading = read(busy).includes('doc')
  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Button variant="ghost" onPress={closeDocument}>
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
        <Note>{count(headings.length, 'heading')}</Note>
      </Stack>
      <Problem />
      <Box border radius="md" padding="xs" maxHeight={176} scroll="y">
        <List label="Headings">
          {headings.map((h, i) => (
            <ListItem
              key={String(i)}
              title={(headingLevel(h) > 2 ? '- ' : '') + cut(headingTitle(h), MAX_LABEL)}
              current={h === heading}
              onPress={() => act('doc', (signal) => readSection(signal, h))}
            />
          ))}
        </List>
      </Box>
      {heading ? <Heading level={3}>{headingTitle(heading)}</Heading> : null}
      {section?.text ? <Markdown content={section.text} /> : null}
      {loading && (!section || section.more) ? (
        <Skeleton shape="text" lines={6} label="Loading the section" />
      ) : section?.more ? (
        <Note>This section is longer than the panel shows. Open it in Thegram to read the rest.</Note>
      ) : section?.text === '' || !heading ? (
        <EmptyState title="Nothing under this heading" description="Pick another heading above." icon="file" />
      ) : null}
    </Stack>
  )
}

function Home() {
  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Row gap="sm" align="center">
          <Image src="assets/icon.png" alt="" size="xs" rounded />
          <Heading>Thegram</Heading>
        </Row>
        <Row gap="xs" align="center">
          <Badge tone="success">Connected</Badge>
          <IconButton icon="refresh" label="Reload" onPress={reload} />
          <IconButton icon="close" label="Disconnect" onPress={disconnect} />
        </Row>
      </Row>
      <Problem />
      <Tabs
        label="Thegram"
        value={read(tab)}
        onChange={(v) => {
          set(tab, v)
          if (v === 'work') ensureWork()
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
