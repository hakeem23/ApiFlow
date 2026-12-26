import type { PreparedRequest } from './types'

const quote = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`

/** Writes a request as a curl command for bash and other POSIX shells. */
export function toCurl({ method, url, headers, body }: PreparedRequest): string {
  const parts = [`curl ${quote(url)}`]
  const implied = body.kind === 'none' ? 'GET' : 'POST'
  if (method === 'HEAD') parts.push('--head')
  else if (method !== implied) parts.push(`--request ${method}`)
  for (const [key, value] of headers) {
    if ((key === 'Accept' && value === '*/*') || (key === 'User-Agent' && value === 'ApiFlow')) continue
    parts.push(`--header ${quote(`${key}: ${value}`)}`)
  }
  if (body.kind === 'text') parts.push(`--data-raw ${quote(body.text)}`)
  if (body.kind === 'file') parts.push(`--data-binary ${quote(`@${body.path}`)}`)
  if (body.kind === 'form') {
    for (const f of body.fields) {
      // --form-string keeps a value that starts with "@" from being read as a file.
      parts.push(f.type === 'file' ? `--form ${quote(`${f.key}=@"${f.value}"`)}` : `--form-string ${quote(`${f.key}=${f.value}`)}`)
    }
  }
  return parts.join(' \\\n  ')
}
