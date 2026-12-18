// Yarn Classic has no publication cutoff. Serve only eligible npm metadata
// over loopback during resolution. Tarballs still come directly from npm.
import { createServer } from 'node:http'
import { once } from 'node:events'
import { metadata, week } from './check.mjs'

export function filter(pack, now, fixes) {
  for (const version of Object.keys(pack.versions)) {
    const published = Date.parse(pack.time?.[version])
    if (!Number.isFinite(published) || (published > now - week && !fixes.has(pack.name + '@' + version))) {
      delete pack.versions[version]
    }
  }
  const tags = pack['dist-tags']
  for (const tag of Object.keys(tags)) {
    if (!pack.versions[tags[tag]]) delete tags[tag]
  }
  if (!tags.latest) {
    // When latest is too new, offer the highest eligible stable version.
    const stable = Object.keys(pack.versions).filter(v => /^\d+\.\d+\.\d+$/.test(v))
    stable.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    if (stable.length) tags.latest = stable.at(-1)
  }
  return pack
}

export async function registry(fixes, now = Date.now()) {
  const server = createServer(async (req, res) => {
    try {
      const name = decodeURIComponent(req.url.slice(1).split('?')[0])
      if (req.method !== 'GET' || name.startsWith('-/')) {
        res.writeHead(404).end()
        return
      }
      // pnpm constructs the tarball URL from the registry on frozen installs.
      // The version was already checked in the lock or in filtered metadata.
      if (/^(?:@[\w.-]+\/)?[\w.-]+\/-\/[\w.+-]+\.tgz$/.test(name)) {
        res.writeHead(302, { Location: 'https://registry.npmjs.org/' + name }).end()
        return
      }
      const pack = filter(await metadata(name), now, fixes)
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(pack))
    } catch (error) {
      console.error(error.message)
      res.writeHead(502).end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server
}
