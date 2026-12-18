import { test } from 'node:test'
import assert from 'node:assert/strict'
import { check, exceptions, locked, week } from './check.mjs'
import { filter } from './resolve.mjs'

const now = Date.parse('2026-01-08T00:00:00Z')
const iso = ms => new Date(ms).toISOString()
const lookup = async () => ({ time: {
  '1.0.0': iso(now - week),
  '2.0.0': iso(now - week + 1),
  '2.0.1': iso(now - 1000)
} })
const options = { now, lookup, fixes: new Set() }
const fixtures = {
  'package-lock.json': JSON.stringify({ packages: {
    '': { name: 'project', version: '1.0.0' },
    'node_modules/direct': { version: '1.0.0' },
    'node_modules/direct/node_modules/alias': { version: '2.0.0', optional: true,
      resolved: 'https://registry.npmjs.org/@scope/leaf/-/leaf-2.0.0.tgz' }
  } }),
  'yarn.lock': [
    '# yarn lockfile v1', '', 'direct@^1:', '  version "1.0.0"',
    '  resolved "https://registry.yarnpkg.com/direct/-/direct-1.0.0.tgz#abc"',
    '  dependencies:', '    "@scope/leaf" "^2"', '', '"@scope/leaf@^2":',
    '  version "2.0.0"', '  resolved "https://registry.yarnpkg.com/@scope/leaf/-/leaf-2.0.0.tgz"'
  ].join('\n'),
  'pnpm-lock.yaml': [
    "lockfileVersion: '9.0'", '', 'packages:', '', '  direct@1.0.0:', '    resolution: {}',
    "  '@scope/leaf@2.0.0':", '    resolution: {}', '', 'snapshots:', '  direct@1.0.0: {}'
  ].join('\n')
}
for (const [file, text] of Object.entries(fixtures)) {
  test(file + ' rejects a young nested release, accepts an exact fix only', async () => {
    const specs = locked(file, text)
    assert.deepEqual([...specs], ['direct@1.0.0', '@scope/leaf@2.0.0'])
    await assert.rejects(check(specs, options), /@scope\/leaf@2.0.0 blocked until 2026-01-08T00:00:00.001Z/)
    await check(specs, { ...options, fixes: exceptions('@scope/leaf@2.0.0') })
    specs.add('@scope/leaf@2.0.1')
    await assert.rejects(check(specs, { ...options, fixes: exceptions('@scope/leaf@2.0.0') }), /2.0.1 blocked/)
  })
}

test('rejects young direct versions and unknown dates', async () => {
  await assert.rejects(check(new Set(['direct@2.0.0']), options), /blocked/)
  await assert.rejects(check(new Set(['direct@3.0.0']), options), /no publication/)
  await assert.rejects(check(new Set(['direct@1.0.0']), { ...options,
    lookup: async () => { throw Error('offline') } }), /offline/)
})

test('rejects broad and malformed overrides', () => {
  for (const bad of ['*', 'all', 'true', 'pkg', 'pkg@^2', 'pkg@latest', 'pkg@2.0.0,other@*']) {
    assert.throws(() => exceptions(bad), /exact/)
  }
})

test('unrecognized lock formats fail closed', () => {
  for (const file of Object.keys(fixtures)) assert.throws(() => locked(file, '{}'))
  assert.throws(() => locked('yarn.lock', '# yarn lockfile v1\nfoo@1:\n  version "1.0.0"'))
  assert.throws(() => locked('package-lock.json', fixtures['package-lock.json'].replace('leaf-2', 'leaf-1')))
})

test('registry filters direct and nested candidates, including tags and missing dates', async () => {
  const pack = () => ({ name: 'direct', versions: { '1.0.0': {}, '2.0.0': {}, '2.0.1': {}, '3.0.0': {} },
    'dist-tags': { latest: '2.0.1', next: '3.0.0' } })
  const filtered = filter({ ...pack(), ...await lookup() }, now, new Set())
  assert.deepEqual(Object.keys(filtered.versions), ['1.0.0'])
  assert.deepEqual(filtered['dist-tags'], { latest: '1.0.0' })
  const urgent = filter({ ...pack(), ...await lookup() }, now, exceptions('direct@2.0.0'))
  assert.deepEqual(Object.keys(urgent.versions), ['1.0.0', '2.0.0'])
})
