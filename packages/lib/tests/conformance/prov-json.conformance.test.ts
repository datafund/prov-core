import { describe, it, expect, beforeAll } from 'vitest'
import { ProvDocument } from '../../src/model/index.js'
import { corpus } from '../fixtures/documents.js'
import { findOracle, askOracle, askOracleOne, count, SETUP_HINT } from './oracle.js'

/**
 * Conformance: does an implementation we did not write accept our output?
 *
 * Everything else in the suite checks the library against itself, which is how
 * 167 passing tests coexisted with documents the reference implementation
 * refused to parse. These are the tests with an outside oracle.
 */

const oracleAvailable = findOracle() !== null

beforeAll(() => {
  if (!oracleAvailable) {
    // Loud, so an unchecked run cannot be mistaken for a clean one.
    console.warn(`\n  ⚠ SKIPPING PROV CONFORMANCE TESTS — ${SETUP_HINT}\n`)
  }
})

describe.skipIf(!oracleAvailable)('PROV-JSON conformance (reference implementation)', () => {
  it('the reference implementation accepts every fixture', () => {
    const verdicts = askOracle(
      corpus().map(({ name, doc }) => ({ name, format: 'json' as const, content: doc.serialize() })),
    )
    const rejected = verdicts.filter(v => !v.ok)
    expect(rejected.map(v => `${v.name}: ${v.error}`)).toEqual([])
  })

  it('the document that issue #15 reported now parses and keeps its label', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.entity('ex:d', { 'prov:type': 'Dataset', label: 'Quality-controlled dataset' })

    const verdict = askOracleOne({ name: '#15', format: 'json', content: doc.serialize() })
    expect(verdict.error).toBeNull()
    expect(count(verdict, 'entity')).toBe(1)
  })

  it('counts survive the crossing', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    for (const id of ['a', 'b', 'c']) doc.entity(`ex:${id}`, { type: 'Dataset' })
    doc.activity('ex:run')
    doc.activity('ex:run2')
    doc.agent('ex:who', { type: 'Person' })
    doc.wasDerivedFrom('ex:b', 'ex:a')
    doc.wasDerivedFrom('ex:c', 'ex:b')

    const verdict = askOracleOne({ name: 'counts', format: 'json', content: doc.serialize() })
    expect(verdict.error).toBeNull()
    expect(verdict.counts).toMatchObject({
      entity: 3,
      activity: 2,
      agent: 1,
      derivation: 2,
    })
  })

  it('re-serializing after the oracle has read it is stable', () => {
    // serialize -> reference implementation accepts -> read back -> serialize.
    // The oracle in the middle is the point: our own round-trip tests would
    // pass just as happily if both directions were wrong together.
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.entity('ex:clean', { type: 'Dataset', label: 'Clean' })
    doc.entity('ex:raw', { type: 'Dataset' })
    doc.activity('ex:curation', { startTime: '2026-08-01T00:00:00Z' })
    doc.wasDerivedFrom('ex:clean', 'ex:raw', { type: 'Revision' })
    doc.wasGeneratedBy('ex:clean', 'ex:curation', { time: '2026-08-01T00:30:00Z' })

    const first = doc.serialize()
    expect(askOracleOne({ name: 'stable', format: 'json', content: first }).error).toBeNull()

    const second = ProvDocument.deserialize(first).serialize()
    expect(JSON.parse(second)).toEqual(JSON.parse(first))
    expect(askOracleOne({ name: 'stable-2', format: 'json', content: second }).error).toBeNull()
  })

  it('rejects what we would have emitted before the fix', () => {
    // Guards the oracle itself: if this ever passes, the oracle has stopped
    // discriminating and the tests above prove nothing.
    const bare = JSON.stringify({
      prefix: { ex: 'http://example.org/' },
      entity: { 'ex:d': { 'prov:type': 'Dataset', label: 'Quality-controlled dataset' } },
    })
    const verdict = askOracleOne({ name: 'bare-label', format: 'json', content: bare })
    expect(verdict.ok).toBe(false)
    // The wording differs between prov versions (3.2: "Invalid Qualified Name:
    // label"; 3.3: "the qualified name 'label' does not resolve"), so check only
    // that the error names the bare attribute.
    expect(verdict.error).toMatch(/\blabel\b/)
  })
})


describe.skipIf(!oracleAvailable)('declared prefix conformance', () => {
  it('the reference rejects an undeclared prefix that serialization now refuses', () => {
    const undeclared = JSON.stringify({ entity: { 'missing:e': {} } })
    const verdict = askOracleOne({ name: 'undeclared-prefix', format: 'json', content: undeclared })
    expect(verdict.ok).toBe(false)
    expect(verdict.error).toContain('missing')
    const doc = new ProvDocument()
    doc.entity('missing:e')
    expect(() => doc.serialize()).toThrow(/undeclared prefix "missing"/)
  })

  it('the reference accepts declared, inherited and bundle-local prefixes', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.entity('ex:e', { 'xsd:custom': 'literal:not-a-qualified-name', label: 'name' })
    doc.activity('ex:a')
    doc.wasGeneratedBy('ex:e', 'ex:a')
    const bundle = doc.bundle('ex:b')
    bundle.addPrefix('local', 'http://bundle.example/')
    bundle.entity('local:e', { 'ex:note': 'value' })
    bundle.activity('ex:a')
    bundle.wasGeneratedBy('local:e', 'ex:a')
    const verdict = askOracleOne({ name: 'declared-scopes', format: 'json', content: doc.serialize() })
    expect(verdict.error).toBeNull()
    expect(verdict.ok).toBe(true)
  })
})


describe.skipIf(!oracleAvailable)('bundle identifier prefix conformance', () => {
  it('resolves a bundle identifier against declarations inside that bundle', () => {
    const doc = new ProvDocument()
    const bundle = doc.bundle('local:b')
    bundle.addPrefix('local', 'http://bundle.example/')
    bundle.entity('local:e')
    const verdict = askOracleOne({ name: 'local-bundle-id', format: 'json', content: doc.serialize() })
    expect(verdict.error).toBeNull()
    expect(verdict.ok).toBe(true)
  })
})
