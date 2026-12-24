import https from 'node:https'

const ENDPOINT = 'https://vault.thegram.one/mcp'
const TIMEOUT_MS = 25_000
const agent = new https.Agent({ keepAlive: true, timeout: 60_000 })

export type Json = Record<string, unknown>

export const record = (value: unknown): Json =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {}
export const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

const post = (key: string, body: string, signal: AbortSignal): Promise<{ status: number; text: string }> =>
  new Promise((resolve, reject) => {
    const failed = (error: Error): void => reject(signal.aborted ? signal.reason : error)
    const headers = {
      authorization: `Bearer ${key}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream'
    }
    https
      .request(ENDPOINT, { method: 'POST', agent, signal, headers }, (response) => {
        let text = ''
        response.setEncoding('utf8')
        response
          .on('data', (part: string) => (text += part))
          .on('error', failed)
          .on('end', () => resolve({ status: response.statusCode, text }))
      })
      .on('error', failed)
      .end(body)
  })

export async function ask(key: string, tool: string, args: Json, signal: AbortSignal): Promise<Json> {
  const { status, text } = await post(
    key,
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }),
    AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)])
  )
  if (status === 401) throw new Error('Thegram refused the key. Make a new one in Settings > Connect AI.')
  if (status !== 200) throw new Error(`Thegram answered ${status}.`)
  const body = record(JSON.parse(text))
  const result = record(body.result)
  const answer = record(result.structuredContent)
  if (body.error || result.isError || answer.ok === false) {
    const reasons = [record(body.error).message, record(list(answer.items)[0]).message, answer.message, answer.error]
    throw new Error(String(reasons.find(Boolean) ?? 'Thegram refused the call.'))
  }
  return answer
}
