// SPDX-License-Identifier: AGPL-3.0-or-later
// Lo mínimo de Node que usa el worker, para revisar tipos sin instalar @types/node.
declare module 'node:child_process' {
  export type Child = {
    stdin: { write(text: string): boolean; end(): void; on(event: 'error', fn: (e: Error) => void): void }
    stdout: { setEncoding(e: string): void; on(event: 'data', fn: (chunk: string) => void): void }
    stderr: { setEncoding(e: string): void; on(event: 'data', fn: (chunk: string) => void): void }
    on(event: 'exit' | 'close', fn: (code: number | null) => void): void
    on(event: 'error', fn: (error: Error) => void): void
    kill(): boolean
  }
  export function spawn(file: string, args: string[], options: Record<string, unknown>): Child
}
declare module 'node:fs' {
  export function existsSync(path: string): boolean
}
declare module 'node:os' {
  export function homedir(): string
}
declare module 'node:path' {
  export function join(...parts: string[]): string
  export function dirname(path: string): string
}
declare module 'node:url' {
  export function fileURLToPath(url: string): string
}
declare const process: { env: Record<string, string | undefined>; platform: string }
interface ImportMeta {
  url: string
}