import { beforeEach, afterEach, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile, readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { store } from '../src/tools/store.js'
import { retrieve } from '../src/tools/retrieve.js'
import { list } from '../src/tools/list.js'
let base: string
beforeEach(async () => { base = await mkdtemp(join(tmpdir(), 'prov-metadata-')) })
afterEach(async () => { await rm(base, { recursive: true, force: true }) })
it.each(['missing', '{', 'null', '{}', '{"id":1,"created":"2026-01-01","size":2}', '{"id":"x","created":"yesterday","size":2}', '{"id":"x","created":"2026-01-01","size":-1}'])('reports %s metadata consistently without changing the record', async bad => {
  const saved = await store(base, { record: '{}', id: 'x' })
  const path = join(base, 'provenance/x/metadata.json')
  if (bad === 'missing') await rm(path)
  else await writeFile(path, bad)
  await expect(retrieve(base, { reference: saved.reference })).rejects.toThrow(/metadata/i)
  await expect(list(base)).rejects.toThrow(/metadata/i)
  expect(await readFile(saved.reference.slice(7), 'utf8')).toBe('{}')
})
it.each(['after', 'before'] as const)('rejects invalid %s on empty and populated stores', async key => {
  for (const populated of [false, true]) {
    if (populated) await store(base, { record: '{}' })
    for (const value of ['', 'last tuesday', '2026-02-30', '2026-13-01', '01/02/2026']) {
      await expect(list(base, { [key]: value })).rejects.toThrow(new RegExp(`Invalid "${key}" date`))
    }
  }
})
it('accepts ISO date-only and timezone-bearing filters', async () => {
  await store(base, { record: '{}' })
  for (const after of ['2000-01-01', '2000-01-01T00:00:00Z', '2000-01-01T00:00:00+05:30']) {
    expect((await list(base, { after })).total).toBe(1)
  }
})
it('does not mistake unrelated empty directories for stored records', async () => {
  await mkdir(join(base, 'provenance/unrelated'), { recursive: true })
  expect((await list(base)).total).toBe(0)
})
it('lists healthy records alongside unrelated files', async () => {
  await store(base, { record: '{}', id: 'healthy' })
  await writeFile(join(base, 'provenance/.DS_Store'), 'unrelated')
  expect((await list(base)).references.map(entry => entry.id)).toEqual(['healthy'])
})
