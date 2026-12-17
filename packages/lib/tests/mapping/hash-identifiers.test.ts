import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { chainToProvDocument, toProvDocument, fromProvDocument } from '../../src/mapping/data-provenance.js'
import { fromToolkitChain } from '../../src/mapping/toolkit-chain.js'

const hash = 'ab'.repeat(32)
const owner = '0x742d35Cc6634C0532925a3b844Bc454e4438f44e'
const record = { hash, owner, timestamp: 1700000000, notary: '', parents: [] as string[] }

describe('canonical content entity identifiers', () => {
  it.each([hash, hash.toUpperCase(), '0x' + hash, '0X' + hash.toUpperCase()])('normalizes %s without mutating the input', input => {
    const value = { ...record, hash: input }
    const doc = toProvDocument(value)
    expect([...doc.entities.keys()]).toEqual(['dp:' + hash])
    expect(doc.getAgent('dp:' + owner)).toBeDefined()
    expect(fromProvDocument(doc)[0].hash).toBe(hash)
    expect(value.hash).toBe(input)
  })
  it('joins a differently spelled parent to the existing record', () => {
    const child = { ...record, hash: 'cd'.repeat(32), parents: ['0X' + hash.toUpperCase()] }
    const doc = chainToProvDocument({ head: child, records: [record, child] })
    expect(doc.entities.size).toBe(2)
    expect([...doc.derivations.values()][0].usedEntity).toBe('dp:' + hash)
    expect(fromProvDocument(doc).find(r => r.hash === child.hash)!.parents).toEqual([hash])
  })
  it('uses the same entity IDs for toolkit and on-chain forms', () => {
    const text = readFileSync(new URL('../fixtures/toolkit-chain/mcp-text-complete.txt', import.meta.url), 'utf8')
    const parsed = fromToolkitChain(text).chain
    const records = parsed.records.map(r => ({ ...r, hash: '0X' + r.hash.toUpperCase(), parents: r.parents.map(h => '0x' + h.toUpperCase()) }))
    const mapped = chainToProvDocument({ ...parsed, head: records[0], records })
    const toolkit = chainToProvDocument(text)
    expect([...mapped.entities.keys()].sort()).toEqual([...toolkit.entities.keys()].sort())
  })
})
