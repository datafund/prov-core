import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { store } from '../src/tools/store.js'
import { retrieve } from '../src/tools/retrieve.js'
import { list } from '../src/tools/list.js'

const sampleDoc = JSON.stringify({
  prefix: { ex: 'http://example.org/' },
  entity: { 'ex:dataset': { type: 'Dataset' } },
  activity: { 'ex:training': { 'prov:startTime': '2026-05-15T00:00:00Z' } },
  wasGeneratedBy: { '_:g1': { 'prov:entity': 'ex:dataset', 'prov:activity': 'ex:training' } },
})

let baseDir: string

beforeEach(async () => {
  baseDir = await mkdtemp(join(tmpdir(), 'prov-test-'))
})

afterEach(async () => {
  await rm(baseDir, { recursive: true, force: true })
})

describe('prov_store', () => {
  it('stores a PROV-JSON record', async () => {
    const result = await store(baseDir, { record: sampleDoc })
    expect(result.id).toBeDefined()
    expect(result.reference).toMatch(/^file:\/\//)
    expect(result.created).toBeDefined()

    // Verify file exists
    const filePath = result.reference.slice(7)
    const content = await readFile(filePath, 'utf-8')
    expect(content).toBe(sampleDoc)
  })

  it('generates content-hash ID when not provided', async () => {
    const r1 = await store(baseDir, { record: sampleDoc })
    expect(r1.id).toHaveLength(16) // sha256 truncated to 16 hex chars

    // Same content → same ID
    await rm(join(baseDir, 'provenance', r1.id), { recursive: true })
    const r2 = await store(baseDir, { record: sampleDoc })
    expect(r2.id).toBe(r1.id)
  })

  it('uses custom ID when provided', async () => {
    const result = await store(baseDir, { record: sampleDoc, id: 'my-custom-id' })
    expect(result.id).toBe('my-custom-id')
    expect(result.reference).toContain('my-custom-id')
  })

  it('rejects overwrite when overwrite=false (default)', async () => {
    await store(baseDir, { record: sampleDoc, id: 'test-id' })
    await expect(store(baseDir, { record: sampleDoc, id: 'test-id' }))
      .rejects.toThrow('already exists')
  })

  it('allows overwrite when overwrite=true', async () => {
    await store(baseDir, { record: sampleDoc, id: 'test-id' })
    const updated = JSON.stringify({ entity: { 'ex:updated': {} } })
    const result = await store(baseDir, { record: updated, id: 'test-id', overwrite: true })
    expect(result.id).toBe('test-id')

    const content = await readFile(result.reference.slice(7), 'utf-8')
    expect(content).toBe(updated)
  })

  it('returns file:// reference', async () => {
    const result = await store(baseDir, { record: sampleDoc })
    expect(result.reference).toMatch(/^file:\/\/.*\/record\.prov\.json$/)
  })

  it('creates metadata sidecar', async () => {
    const result = await store(baseDir, { record: sampleDoc, id: 'meta-test' })
    const metadataPath = join(baseDir, 'provenance', 'meta-test', 'metadata.json')
    const metadata = JSON.parse(await readFile(metadataPath, 'utf-8'))
    expect(metadata.id).toBe('meta-test')
    expect(metadata.created).toBeDefined()
    expect(metadata.size).toBe(Buffer.byteLength(sampleDoc, 'utf-8'))
  })

  it('rejects invalid JSON input', async () => {
    await expect(store(baseDir, { record: 'not json' }))
      .rejects.toThrow('not valid JSON')
  })

  it('stores empty JSON object', async () => {
    const result = await store(baseDir, { record: '{}' })
    expect(result.id).toBeDefined()
    const retrieved = await retrieve(baseDir, { reference: result.reference })
    expect(retrieved.record).toBe('{}')
  })

  it('handles IDs with hyphens and dots', async () => {
    const result = await store(baseDir, { record: '{}', id: 'my-record.v2.1' })
    expect(result.id).toBe('my-record.v2.1')
    const retrieved = await retrieve(baseDir, { reference: result.reference })
    expect(retrieved.record).toBe('{}')
  })
})

describe('prov_retrieve', () => {
  it('retrieves a stored record by file:// reference', async () => {
    const stored = await store(baseDir, { record: sampleDoc, id: 'retrieve-test' })
    const result = await retrieve(baseDir, { reference: stored.reference })
    expect(result.record).toBe(sampleDoc)
  })

  it('returns record and metadata', async () => {
    const stored = await store(baseDir, { record: sampleDoc, id: 'meta-retrieve' })
    const result = await retrieve(baseDir, { reference: stored.reference })
    expect(result.metadata.id).toBe('meta-retrieve')
    expect(result.metadata.size).toBe(Buffer.byteLength(sampleDoc, 'utf-8'))
    expect(result.metadata.created).toBeDefined()
  })

  it('rejects path traversal attempts', async () => {
    const malicious = `file://${baseDir}/../../../etc/passwd`
    await expect(retrieve(baseDir, { reference: malicious }))
      .rejects.toThrow('Path traversal')
  })

  it('rejects path traversal via prefix collision', async () => {
    // /tmp/prov-test-abc should NOT match /tmp/prov-test-abcdef
    const siblingDir = baseDir + '-sibling'
    const malicious = `file://${siblingDir}/provenance/x/record.prov.json`
    await expect(retrieve(baseDir, { reference: malicious }))
      .rejects.toThrow('Path traversal')
  })

  it('returns error for non-existent reference', async () => {
    const ref = `file://${baseDir}/provenance/nonexistent/record.prov.json`
    await expect(retrieve(baseDir, { reference: ref }))
      .rejects.toThrow('Record not found')
  })

  it('rejects non-file:// references', async () => {
    await expect(retrieve(baseDir, { reference: 'bzz://abc123' }))
      .rejects.toThrow('must start with "file://"')
  })
})

describe('prov_list', () => {
  async function storeMultiple() {
    // Store 3 records with slight time gaps
    await store(baseDir, { record: JSON.stringify({ entity: { 'ex:first': {} } }), id: 'first' })
    // Small delay to ensure different timestamps
    await new Promise(r => setTimeout(r, 10))
    await store(baseDir, { record: JSON.stringify({ entity: { 'ex:second': {} } }), id: 'second' })
    await new Promise(r => setTimeout(r, 10))
    await store(baseDir, { record: JSON.stringify({ entity: { 'ex:third': {} } }), id: 'third' })
  }

  it('lists all stored records', async () => {
    await storeMultiple()
    const result = await list(baseDir)
    expect(result.references).toHaveLength(3)
    expect(result.total).toBe(3)
    expect(result.hasMore).toBe(false)
  })

  it('returns empty list for empty store', async () => {
    const result = await list(baseDir)
    expect(result.references).toEqual([])
    expect(result.total).toBe(0)
  })

  it('sorts by creation date descending (newest first)', async () => {
    await storeMultiple()
    const result = await list(baseDir)
    expect(result.references[0].id).toBe('third')
    expect(result.references[2].id).toBe('first')
  })

  it('respects limit parameter', async () => {
    await storeMultiple()
    const result = await list(baseDir, { limit: 2 })
    expect(result.references).toHaveLength(2)
    expect(result.total).toBe(3)
    expect(result.hasMore).toBe(true)
  })

  it('filters by date range (after)', async () => {
    await storeMultiple()
    // Get the second record's created time
    const all = await list(baseDir)
    const secondCreated = all.references.find(r => r.id === 'second')!.created

    const result = await list(baseDir, { after: secondCreated })
    // Should include only records created after 'second' → just 'third'
    expect(result.references.every(r => Date.parse(r.created) >= Date.parse(secondCreated))).toBe(true)
  })

  it('each entry has reference, id, created, size', async () => {
    await store(baseDir, { record: sampleDoc, id: 'check-fields' })
    const result = await list(baseDir)
    const entry = result.references[0]
    expect(entry.reference).toMatch(/^file:\/\//)
    expect(entry.id).toBe('check-fields')
    expect(entry.created).toBeDefined()
    expect(entry.size).toBeGreaterThan(0)
  })

  it('filters by before date', async () => {
    await storeMultiple()
    const all = await list(baseDir)
    const secondCreated = all.references.find(r => r.id === 'second')!.created

    const result = await list(baseDir, { before: secondCreated })
    expect(result.references.every(r => Date.parse(r.created) <= Date.parse(secondCreated))).toBe(true)
  })

  it('handles limit equal to record count', async () => {
    await storeMultiple()
    const result = await list(baseDir, { limit: 3 })
    expect(result.references).toHaveLength(3)
    expect(result.hasMore).toBe(false)
  })

  it('rejects invalid date strings', async () => {
    await store(baseDir, { record: '{}', id: 'test' })
    await expect(list(baseDir, { after: 'not-a-date' })).rejects.toThrow('Invalid "after" date')
  })
})

describe('end-to-end: store → retrieve → list', () => {
  it('round-trips a PROV record through storage', async () => {
    // Store
    const stored = await store(baseDir, { record: sampleDoc, id: 'e2e-test' })
    expect(stored.reference).toContain('e2e-test')

    // Retrieve
    const retrieved = await retrieve(baseDir, { reference: stored.reference })
    expect(retrieved.record).toBe(sampleDoc)
    expect(retrieved.metadata.id).toBe('e2e-test')

    // List
    const listed = await list(baseDir)
    expect(listed.references).toHaveLength(1)
    expect(listed.references[0].id).toBe('e2e-test')
    expect(listed.references[0].reference).toBe(stored.reference)
  })
})
