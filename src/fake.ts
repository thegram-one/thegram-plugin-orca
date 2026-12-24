import https from 'node:https'
import { mockHost, mount, mountWorker, type MockHostOptions, type MountOptions, type TestPanel } from 'orca/testing'
import * as panel from './panel'
import * as worker from './worker'

export type Call = {
  url: string
  method: string
  headers: Record<string, string>
  tool: string
  args: Record<string, unknown>
}
type Answer = (call: Call) => unknown

export async function withThegram(answer: Answer, run: (seen: Call[]) => Promise<void>): Promise<void> {
  const real = https.request
  const seen: Call[] = []
  https.request = (url, { method, headers }, answered) => {
    let failed = (_: Error): void => {}
    const end = async (body: string): Promise<void> => {
      const { params } = JSON.parse(body)
      const call = { url, method, headers, tool: params.name, args: params.arguments }
      seen.push(call)
      try {
        const structuredContent = await answer(call)
        const text = JSON.stringify({ jsonrpc: '2.0', id: 1, result: { structuredContent } })
        const response = {
          statusCode: typeof structuredContent === 'number' ? structuredContent : 200,
          setEncoding: () => {},
          on(event: string, listener: (value: never) => void) {
            if (event !== 'error') queueMicrotask(() => listener(text as never))
            return response
          }
        }
        answered(response)
      } catch (error) {
        failed(error as Error)
      }
    }
    return { on: (_, listener) => ((failed = listener), { end }) }
  }
  try {
    await run(seen)
  } finally {
    https.request = real
  }
}

export const mountPlugin = async (host: MockHostOptions, options?: MountOptions): Promise<TestPanel> => {
  const shared = mockHost(host)
  await mountWorker(worker, { host: shared })
  return mount(panel, { ...options, host: shared })
}

export const withKey: MockHostOptions = { secrets: { apiKey: 'k-1' } }

export type Random = { int(below: number): number; pick<T>(from: readonly T[]): T; text(alphabet: string[], most: number): string }

export function random(seed: number): Random {
  let state = seed
  const int = (below: number): number => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) % below
  }
  return {
    int,
    pick: (from) => from[int(from.length)]!,
    text: (alphabet, most) => Array.from({ length: int(most + 1) }, () => alphabet[int(alphabet.length)]).join('')
  }
}
