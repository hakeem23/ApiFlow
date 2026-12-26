// Works out how the end-to-end tests start ApiFlow.
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import electronPath from 'electron'

function packagedApp() {
  const path = resolve('dist', {
    win32: 'win-unpacked/ApiFlow.exe',
    darwin: `${process.arch === 'arm64' ? 'mac-arm64' : 'mac'}/ApiFlow.app/Contents/MacOS/ApiFlow`,
    linux: 'linux-unpacked/apiflow'
  }[process.platform])
  if (!existsSync(path)) throw new Error(`No packaged app at ${path}. Run "npm run dist" first.`)
  return path
}

/** Uses the build in `out`, or with APIFLOW_PACKAGED=1 the packaged app in `dist`. */
export function launchOptions(userData) {
  const env = { ...process.env, APIFLOW_USER_DATA: userData }
  return process.env.APIFLOW_PACKAGED
    ? { executablePath: packagedApp(), args: [], env }
    : { executablePath: electronPath, args: [join(resolve(process.env.APIFLOW_OUT ?? 'out'), 'main/index.js')], env }
}
