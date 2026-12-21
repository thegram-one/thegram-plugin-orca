// One call to Thegram's MCP gateway. The gateway answers a plain tools/call with the tool's own
// answer in `structuredContent`; no initialize or session is needed. The key goes only to this
// address, and a redirect is an error, so it can never follow one elsewhere.
const ENDPOINT = 'https://vault.thegram.one/mcp'
const TIMEOUT_MS = 25_000

export type Json = Record<string, unknown>

export const record = (value: unknown): Json =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {}
export const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

export async function ask(key: string, tool: string, args: Json): Promise<Json> {
  const response = await fetch(ENDPOINT, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: {
      authorization: `Bearer ${key}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream'
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: tool, arguments: args }
    })
  })
  if (response.status === 401) {
    throw new Error('Thegram refused the key. Make a new one in Settings > Connect AI.')
  }
  if (!response.ok) throw new Error(`Thegram answered ${response.status}.`)
  const body = record(await response.json())
  if (body.error) throw new Error(String(record(body.error).message ?? 'Thegram refused the call.'))
  const result = record(body.result)
  const answer = record(result.structuredContent)
  if (result.isError || answer.ok === false) {
    throw new Error(String(answer.message ?? answer.error ?? 'Thegram refused the call.'))
  }
  return answer
}
