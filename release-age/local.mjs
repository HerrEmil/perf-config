import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { check, exceptions, readLocks, week } from './check.mjs'
import { registry } from './resolve.mjs'

const [binary, ...args] = process.argv.slice(2)
const tool = basename(binary)
const yarn = tool === 'yarn' || tool === 'yarnpkg'
const npm = tool === 'npm' || tool === 'npx'
const locks = ['npm-shrinkwrap.json', 'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml']
const installCommands = new Set([
  'ci', 'clean-install', 'ic', 'install-clean', 'isntall-clean', 'install', 'i', 'in',
  'ins', 'inst', 'insta', 'instal', 'isnt', 'isnta', 'isntal', 'isntall', 'add',
  'up', 'update', 'upgrade', 'upgrade-interactive', 'install-test', 'it',
  'install-ci-test', 'cit', 'dedupe', 'rebuild', 'remove', 'uninstall', 'rm',
  'audit', 'dlx', 'import', 'link'
])

function project() {
  let directory = process.cwd()
  let command
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--') break
    if (/^(--prefix|--cwd|--dir|-C)$/.test(arg)) directory = resolve(args[++i])
    else if (/^--(prefix|cwd|dir)=/.test(arg)) directory = resolve(arg.split('=')[1])
    else if (!command && !arg.startsWith('-')) command = arg
  }
  while (!existsSync(join(directory, 'package.json')) && !existsSync(join(directory, '.git')) &&
    !locks.some(file => existsSync(join(directory, file))) && directory !== dirname(directory)) {
    directory = dirname(directory)
  }
  return { directory, command }
}

let server
try {
  const { directory, command } = project()
  const installs = tool !== 'npx' && (installCommands.has(command) ||
    (yarn && !command && !args.some(arg => ['-v', '--version', '--help'].includes(arg))))
  const fixes = exceptions(process.env.URGENT_SECURITY_FIXES)
  if (installs) {
    const files = locks.map(file => join(directory, file)).filter(file => existsSync(file))
    await check(readLocks(files), { fixes })
  }
  const env = { ...process.env }
  if (npm) env.npm_config_before = new Date(Date.now() - week).toISOString()
  if (tool === 'pnpm') env.npm_config_minimum_release_age = '10080'
  // Classic lacks a release cutoff. An explicit exception also needs tighter
  // filtering than a package-wide allowlist in npm or pnpm would provide.
  if ((yarn && installs) || (fixes.size && (installs || tool === 'npx' || command === 'exec'))) {
    server = await registry(fixes)
    const address = 'http://127.0.0.1:' + server.address().port
    if (yarn) args.unshift('--registry', address)
    else {
      delete env.npm_config_before
      delete env.npm_config_minimum_release_age
      env.npm_config_registry = address
      env.npm_config_replace_registry_host = 'never'
    }
  }
  const child = spawn(binary, args, { stdio: 'inherit', env })
  const [code] = await once(child, 'exit')
  process.exitCode = code ?? 1
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
} finally {
  server?.close()
}
