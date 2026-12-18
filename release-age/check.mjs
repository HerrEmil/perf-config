import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { pathToFileURL } from 'node:url'

export const week = 7 * 24 * 60 * 60 * 1000
const packageName = /^(?:@[\w.-]+\/)?[\w.-]+$/
const release = /^((?:@[\w.-]+\/)?[\w.-]+)@(\d+\.\d+\.\d+(?:[-+][\w.+-]+)?)$/

export function exceptions(value = '') {
  const fixes = new Set(value.split(/[\s,]+/).filter(Boolean))
  for (const spec of fixes) {
    if (!release.test(spec)) throw Error('URGENT_SECURITY_FIXES requires exact name@version entries')
    console.warn('Urgent security exception for ' + spec)
  }
  return fixes
}

// Read the complete resolved graph, including nested, dev and optional packages.
// Never use a lockfile-supplied host for metadata requests.
export function locked(file, text) {
  const specs = new Set()
  function add(spec) {
    if (!release.test(spec)) throw Error('Unsupported registry entry in ' + file + ': ' + spec)
    specs.add(spec)
  }
  function tarball(url, version) {
    const match = /^https:\/\/registry\.(?:npmjs\.org|yarnpkg\.com)\/(.+?)\/-\/([^/]+)\.tgz(?:#.*)?$/.exec(url)
    if (!match) throw Error('Cannot verify registry tarball in ' + file)
    const name = decodeURIComponent(match[1])
    if (match[2] !== basename(name) + '-' + version) throw Error('Inconsistent release in ' + file)
    add(name + '@' + version)
  }
  switch (basename(file)) {
    case 'yarn.lock': {
      if (!text.includes('# yarn lockfile v1')) throw Error('Expected Yarn Classic in ' + file)
      for (const block of text.split(/\r?\n(?=\S)/)) {
        if (/^(?:#|\s*$)/.test(block)) continue
        const version = /^  version "([^"]+)"\r?$/m.exec(block)?.[1]
        tarball(/^  resolved "([^"]+)"\r?$/m.exec(block)?.[1], version)
      }
      break
    }
    case 'pnpm-lock.yaml': {
      if (!/^lockfileVersion: ['"]?9\.0['"]?\r?$/m.test(text)) throw Error('Expected pnpm lockfile v9')
      const section = text.split(/^packages:\s*$/m)[1]?.split(/^\S/m)[0]
      if (!section) throw Error('Missing packages in ' + file)
      for (const line of section.split('\n')) {
        if (/^  \S/.test(line)) add(line.trim().replace(/:$/, '').replace(/^['"]|['"]$/g, ''))
      }
      break
    }
    default: {
      const { packages } = JSON.parse(text)
      if (!packages) throw Error('Expected npm lockfile v2 or v3 in ' + file)
      for (const [path, entry] of Object.entries(packages)) {
        if (!path.includes('node_modules/') || entry.link || entry.inBundle) continue
        if (entry.resolved) tarball(entry.resolved, entry.version)
        else add((entry.name ?? path.split('node_modules/').pop()) + '@' + entry.version)
      }
    }
  }
  return specs
}

export async function metadata(name) {
  if (!packageName.test(name)) throw Error('Invalid npm package name')
  const url = 'https://registry.npmjs.org/' + name.replace('/', '%2f')
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30000) })
      if (!response.ok) throw Error('HTTP ' + response.status)
      return await response.json()
    } catch (error) {
      if (attempt === 2) throw Error('Unable to verify ' + name + ': ' + (error.cause?.message ?? error.message))
      await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)))
    }
  }
}

export async function check(specs, { now = Date.now(), fixes = exceptions(process.env.URGENT_SECURITY_FIXES), lookup = metadata } = {}) {
  const byName = new Map()
  for (const spec of specs) {
    const [, name, version] = release.exec(spec)
    if (!byName.has(name)) byName.set(name, [])
    byName.get(name).push(version)
  }
  const pending = byName.entries()
  const errors = []
  async function worker() {
    for (const [name, versions] of pending) {
      const { time } = await lookup(name)
      for (const version of versions) {
        const published = Date.parse(time?.[version])
        const spec = name + '@' + version
        if (!Number.isFinite(published)) errors.push(spec + ' has no publication date')
        else if (published > now - week && !fixes.has(spec)) {
          errors.push(spec + ' blocked until ' + new Date(published + week).toISOString())
        }
      }
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker))
  if (errors.length) throw Error(errors.sort().join('\n'))
  console.log('Seven-day release check passed for ' + specs.size + ' locked versions')
}

export function projectLocks() {
  const files = execFileSync('git', ['ls-files', '-z', '--', ':(glob)**/package-lock.json',
    ':(glob)**/npm-shrinkwrap.json', ':(glob)**/yarn.lock', ':(glob)**/pnpm-lock.yaml'], { encoding: 'utf8' })
  return files.split('\0').filter(Boolean)
}

export function readLocks(files) {
  const specs = new Set()
  for (const file of files) {
    for (const spec of locked(file, readFileSync(file, 'utf8'))) specs.add(spec)
  }
  return specs
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const files = process.argv.length > 2 ? process.argv.slice(2) : projectLocks()
    await check(readLocks(files))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
