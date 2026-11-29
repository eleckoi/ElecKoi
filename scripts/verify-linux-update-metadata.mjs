import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { parse } from 'yaml'

const [installerPath, metadataPath] = process.argv.slice(2)
const metadata = parse(await readFile(metadataPath, 'utf8'))
const installer = basename(installerPath)
assert.match(metadata.version, /^\d+\.\d+\.\d+$/)
assert.equal(installer, `eleckoi_${metadata.version}_amd64.deb`)
assert.equal(metadata.files?.length, 1)
assert.equal(metadata.files[0].url, installer)
assert.equal(metadata.files[0].size, (await stat(installerPath)).size)
const hash = createHash('sha512')
for await (const block of createReadStream(installerPath)) hash.update(block)
assert.equal(metadata.files[0].sha512, hash.digest('base64'))
console.log(`Verified Linux update manifest for ${installer}.`)
