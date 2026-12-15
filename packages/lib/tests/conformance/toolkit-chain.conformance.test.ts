import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { _resetBlankNodeCounter } from '../../src/model/index.js'
import { chainToProvDocument } from '../../src/mapping/data-provenance.js'
import { askOracle, askOracleOne, count, findOracle, SETUP_HINT } from './oracle.js'

/**
 * The Provenance Toolkit's chain JSON, in as the CLI prints it, out as PROV
 * the reference implementation accepts.
 *
 * Also a SPARQL check: a plain `?a prov:wasDerivedFrom ?b`, run
 * without inference, must find every edge. The derivations this mapping
 * writes carry no qualified detail, so the plain property is written; a
 * qualified node would replace it (see docs/prov-o.md), and this test is what
 * would notice.
 */

const dir = resolve(dirname(fileURLToPath(import.meta.url)), '../fixtures/toolkit-chain')
// get_provenance_chain text fixtures are .txt, the rest are the CLI's JSON
const fixture = (name: string) =>
  readFileSync(resolve(dir, name.startsWith('mcp-text') ? `${name}.txt` : `${name}.json`), 'utf-8')
const oracleAvailable = findOracle() !== null

const PLAIN_DERIVATIONS =
  'PREFIX prov: <http://www.w3.org/ns/prov#> SELECT ?a ?b WHERE { ?a prov:wasDerivedFrom ?b }'

/** What each fixture must come out as */
const expected: Record<string, { entity: number; activity: number; agent: number; derivation: number }> = {
  single: { entity: 1, activity: 1, agent: 1, derivation: 0 },
  linear: { entity: 3, activity: 3, agent: 2, derivation: 2 },
  merge: { entity: 3, activity: 3, agent: 1, derivation: 2 },
  'depth-limited': { entity: 3, activity: 2, agent: 1, derivation: 2 },
  'mcp-model': { entity: 4, activity: 3, agent: 1, derivation: 3 },
  'mcp-text-complete': { entity: 4, activity: 4, agent: 2, derivation: 3 },
  'mcp-text-dev-complete': { entity: 4, activity: 4, agent: 2, derivation: 3 },
}
const names = Object.keys(expected)

beforeAll(() => {
  if (!oracleAvailable) {
    console.warn(`\n  ⚠ SKIPPING TOOLKIT CHAIN CONFORMANCE TESTS — ${SETUP_HINT}\n`)
  }
})

beforeEach(() => {
  _resetBlankNodeCounter()
})

describe.skipIf(!oracleAvailable)('Toolkit chain JSON conformance (reference implementation)', () => {
  it.each(names)('the reference implementation reads the PROV-JSON made from %s', (name) => {
    const doc = chainToProvDocument(fixture(name))
    expect(doc.validate().valid).toBe(true)

    const verdict = askOracleOne({ name, format: 'json', content: doc.serialize('prov-json') })
    expect(verdict.error).toBeNull()
    for (const [key, value] of Object.entries(expected[name])) {
      expect(count(verdict, key), `${name}: ${key}`).toBe(value)
    }
  })

  it.each(names)('the reference implementation reads the JSON-LD and Turtle made from %s', (name) => {
    const doc = chainToProvDocument(fixture(name))
    const verdicts = askOracle([
      { name: `${name}.jsonld`, format: 'prov-rdf', content: doc.serialize('json-ld'), rdfFormat: 'json-ld' },
      { name: `${name}.ttl`, format: 'prov-rdf', content: doc.serialize('turtle'), rdfFormat: 'turtle' },
    ])
    for (const verdict of verdicts) {
      expect(verdict.error, verdict.name).toBeNull()
      const derivations = expected[name].derivation
      if (derivations > 0) expect(count(verdict, 'Derivation'), verdict.name).toBe(derivations)
      else expect(verdict.counts?.Derivation, verdict.name).toBeUndefined()
      expect(count(verdict, 'Entity'), verdict.name).toBe(expected[name].entity)
    }
  })

  it.each(names)('a plain SPARQL query finds every edge of %s, in JSON-LD, Turtle and N-Triples', (name) => {
    const doc = chainToProvDocument(fixture(name))
    const verdicts = askOracle([
      { name: `${name}.jsonld`, format: 'rdf', content: doc.serialize('json-ld'), rdfFormat: 'json-ld', query: PLAIN_DERIVATIONS },
      { name: `${name}.ttl`, format: 'rdf', content: doc.serialize('turtle'), rdfFormat: 'turtle', query: PLAIN_DERIVATIONS },
      { name: `${name}.nt`, format: 'rdf', content: doc.serialize('n-triples'), rdfFormat: 'nt', query: PLAIN_DERIVATIONS },
    ])
    for (const verdict of verdicts) {
      expect(verdict.error, verdict.name).toBeNull()
      expect(count(verdict, 'query_rows'), verdict.name).toBe(expected[name].derivation)
    }
  })

  it('the query would notice the plain property missing', () => {
    // Negative control: the same N-Triples without the plain statements
    const nt = chainToProvDocument(fixture('linear')).serialize('n-triples')
    const stripped = nt
      .split('\n')
      .filter((line) => !line.includes('<http://www.w3.org/ns/prov#wasDerivedFrom>'))
      .join('\n')
    expect(stripped).not.toBe(nt)

    const verdict = askOracleOne({ name: 'stripped', format: 'rdf', content: stripped, rdfFormat: 'nt', query: PLAIN_DERIVATIONS })
    expect(verdict.error).toBeNull()
    expect(count(verdict, 'query_rows')).toBe(0)
  })
})
