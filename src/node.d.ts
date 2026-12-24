declare function setImmediate(run: () => void): void

declare module 'node:https' {
  type Emitter = { on(event: string, listener: (value: never) => void): Emitter }
  type Response = Emitter & { statusCode: number; setEncoding(encoding: string): void }
  const https: {
    Agent: new (options: { keepAlive: boolean; timeout: number }) => object
    request(
      url: string,
      options: { method: string; agent: object; signal: AbortSignal; headers: Record<string, string> },
      answered: (response: Response) => void
    ): { on(event: 'error', listener: (error: Error) => void): { end(body: string): void } }
  }
  export default https
}
