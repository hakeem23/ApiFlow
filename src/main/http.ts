import http from 'node:http'
import https from 'node:https'
import zlib from 'node:zlib'
import { promisify } from 'node:util'
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { CookieJar } from 'tough-cookie'
import type { HttpResponse, HttpResult, PreparedBody, PreparedRequest, SendOptions } from '../shared/types'

const MAX_REDIRECTS = 10
const jars = new Map<string, CookieJar>()
const active = new Map<string, AbortController>()

export const clearJar = (jar: string): void => void jars.delete(jar)
export const cancel = (id: string): void => active.get(id)?.abort(new Error('Request cancelled'))

export async function send(request: PreparedRequest, options: SendOptions): Promise<HttpResult> {
  const controller = new AbortController()
  active.set(options.id, controller)
  const timer = options.timeoutMs > 0
    ? setTimeout(() => controller.abort(new Error(`Timed out after ${options.timeoutMs} ms`)), options.timeoutMs)
    : undefined
  try {
    return { ok: true, response: await follow(request, options, controller.signal) }
  } catch (error) {
    const reason = controller.signal.aborted ? controller.signal.reason : error
    const message = describe(reason)
    return { ok: false, error: message, cancelled: message === 'Request cancelled' }
  } finally {
    clearTimeout(timer)
    active.delete(options.id)
  }
}

function describe(error: unknown): string {
  // Node reports a failed dual-stack connection as an AggregateError with an empty message.
  if (error instanceof AggregateError && error.errors.length) return describe(error.errors[0])
  const e = error as NodeJS.ErrnoException
  switch (e?.code) {
    case 'ECONNREFUSED': return `Connection refused. Is the server running? (${e.message})`
    case 'ENOTFOUND': return `Host not found (${e.message})`
    case 'ENOENT': return `File not found: ${e.path}`
    case 'DEPTH_ZERO_SELF_SIGNED_CERT':
    case 'SELF_SIGNED_CERT_IN_CHAIN':
    case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE':
      return `Certificate is not trusted (${e.code}). You can turn off certificate checks in Settings.`
    default: return e?.message || String(error)
  }
}

async function follow(request: PreparedRequest, options: SendOptions, signal: AbortSignal): Promise<HttpResponse> {
  let jar = jars.get(options.jar)
  if (!jar) jars.set(options.jar, (jar = new CookieJar(undefined, { looseMode: true })))

  const started = performance.now()
  let url = parseUrl(request.url)
  let { method, headers } = request
  let body = await encodeBody(request.body)

  for (let hop = 0; ; hop++) {
    signal.throwIfAborted()
    const response = await exchange(url, method, headers, body, jar, options.verifyTls, signal)
    const location = response.message.headers.location
    if (![301, 302, 303, 307, 308].includes(response.status) || !location) {
      return finish(response, url, performance.now() - started)
    }
    if (hop >= MAX_REDIRECTS) throw new Error(`Stopped after ${MAX_REDIRECTS} redirects`)

    const target = new URL(location, url)
    if (response.status === 303 ? method !== 'HEAD' : response.status < 303 && method === 'POST') {
      method = 'GET'
      body = { data: null }
      headers = headers.filter(([k]) => !/^content-/i.test(k))
    }
    // Never hand credentials to a different origin.
    if (target.origin !== url.origin) {
      headers = headers.filter(([k]) => !/^(authorization|cookie|host|proxy-authorization)$/i.test(k))
    }
    url = parseUrl(target.href)
  }
}

function parseUrl(text: string): URL {
  if (!text) throw new Error('Enter a URL first')
  let url: URL
  try { url = new URL(text) } catch { throw new Error(`Invalid URL: ${text}`) }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`Unsupported protocol: ${url.protocol}`)
  return url
}

interface EncodedBody { data: Buffer | null; contentType?: string }

async function encodeBody(body: PreparedBody): Promise<EncodedBody> {
  switch (body.kind) {
    case 'none': return { data: null }
    case 'text': return { data: Buffer.from(body.text) }
    case 'file': return { data: await readFile(body.path) }
    case 'form': {
      const form = new FormData()
      for (const field of body.fields) {
        if (field.type === 'file') form.append(field.key, new Blob([await readFile(field.value)]), basename(field.value))
        else form.append(field.key, field.value)
      }
      const encoded = new Response(form)
      return { data: Buffer.from(await encoded.arrayBuffer()), contentType: encoded.headers.get('content-type')! }
    }
  }
}

interface RawResponse { status: number; message: http.IncomingMessage; data: Buffer }

async function exchange(
  url: URL, method: string, headers: [string, string][], body: EncodedBody,
  jar: CookieJar, verifyTls: boolean, signal: AbortSignal
): Promise<RawResponse> {
  const merged = new Map<string, [string, string | string[]]>()
  for (const [key, value] of headers) {
    const existing = merged.get(key.toLowerCase())
    merged.set(key.toLowerCase(), [key, existing ? [existing[1], value].flat() : value])
  }
  // The multipart boundary must match the encoded body, so it wins over a typed header.
  if (body.contentType) merged.set('content-type', ['Content-Type', body.contentType])
  if (!merged.has('accept-encoding')) merged.set('accept-encoding', ['Accept-Encoding', 'gzip, deflate, br'])
  if (body.data || ['POST', 'PUT', 'PATCH'].includes(method)) {
    if (!merged.has('content-length')) merged.set('content-length', ['Content-Length', String(body.data?.length ?? 0)])
  }
  const stored = await jar.getCookieString(url.href)
  if (stored) {
    const typed = merged.get('cookie')?.[1]
    merged.set('cookie', ['Cookie', typed ? `${[typed].flat().join('; ')}; ${stored}` : stored])
  }

  const raw = await new Promise<RawResponse>((resolve, reject) => {
    const secure = url.protocol === 'https:'
    const request = (secure ? https : http).request(url, {
      method, signal, headers: Object.fromEntries(merged.values()),
      ...(secure ? { rejectUnauthorized: verifyTls } : {})
    }, (message) => {
      const chunks: Buffer[] = []
      message.on('data', (chunk: Buffer) => chunks.push(chunk))
      message.on('end', () => resolve({ status: message.statusCode ?? 0, message, data: Buffer.concat(chunks) }))
      message.on('error', reject)
    })
    request.on('error', reject)
    request.end(body.data ?? undefined)
  })
  for (const cookie of raw.message.headers['set-cookie'] ?? []) {
    await jar.setCookie(cookie, url.href, { ignoreError: true })
  }
  return raw
}

const inflaters: Record<string, (data: Buffer) => Promise<Buffer>> = {
  gzip: promisify<Buffer, Buffer>(zlib.gunzip),
  br: promisify<Buffer, Buffer>(zlib.brotliDecompress),
  deflate: (data) => promisify<Buffer, Buffer>(zlib.inflate)(data).catch(() => promisify<Buffer, Buffer>(zlib.inflateRaw)(data))
}
inflaters['x-gzip'] = inflaters.gzip!

async function finish({ status, message, data }: RawResponse, url: URL, timeMs: number): Promise<HttpResponse> {
  let content = data
  if (data.length) {
    for (const coding of (message.headers['content-encoding'] ?? '').split(',').map((c) => c.trim().toLowerCase()).reverse()) {
      const inflate = inflaters[coding]
      if (inflate) content = await inflate(content)
    }
  }
  const headers: [string, string][] = []
  for (let i = 0; i < message.rawHeaders.length; i += 2) headers.push([message.rawHeaders[i]!, message.rawHeaders[i + 1]!])

  const type = message.headers['content-type'] ?? ''
  const text = /^(image|audio|video|font)\/(?!svg)/i.test(type) ? undefined : decode(content, type)
  return {
    status, statusText: message.statusMessage ?? '', headers, url: url.href,
    body: text ?? '',
    ...(text === undefined ? { binaryBase64: content.toString('base64') } : {}),
    size: content.length, timeMs: Math.round(timeMs)
  }
}

/** Returns undefined when the bytes are not text. */
function decode(data: Buffer, contentType: string): string | undefined {
  const charset = /charset="?([^";\s]+)/i.exec(contentType)?.[1]
  if (charset && !/^utf-?8$/i.test(charset)) {
    try { return new TextDecoder(charset).decode(data) } catch { /* unknown charset: try UTF-8 */ }
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(data)
    return text.includes('\0') ? undefined : text
  } catch {
    return /^text\/|json|xml/i.test(contentType) ? data.toString('latin1') : undefined
  }
}
