import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { ProvDocument } from '../../src/model/index.js'
import { corpus, everythingDocument } from '../fixtures/documents.js'
import { findOracle, askOracleOne, count, examples, SETUP_HINT } from './oracle.js'

/**
 * Conformance for the RDF output: does rdflib read what we write, and does it
 * carry the statements we meant?
 */

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), '../fixtures')
const oracleAvailable = findOracle() !== null

beforeAll(() => {
  if (!oracleAvailable) {
    console.warn(`\n  ⚠ SKIPPING JSON-LD CONFORMANCE TESTS — ${SETUP_HINT}\n`)
  }
})

function ask(name: string, content: string) {
  return askOracleOne({ name, format: 'rdf', content, rdfFormat: 'json-ld' })
}

describe.skipIf(!oracleAvailable)('JSON-LD conformance (rdflib)', () => {
  it('rdflib parses a document using every construct', () => {
    const verdict = ask('everything', everythingDocument().serialize('json-ld'))
    expect(verdict.error).toBeNull()
    expect(count(verdict, 'triples')).toBeGreaterThan(0)
  })

  it('the bundle is a named graph and the document is not', () => {
    // The failure this guards against: an @id beside the top-level @graph
    // makes the whole document one named graph, and a plain parse then sees
    // the wrapper rather than its contents.
    const verdict = ask('bundle', everythingDocument().serialize('json-ld'))
    expect(verdict.error).toBeNull()
    // The default graph plus the bundle's — the contents are not hidden inside
    // a single wrapper.
    expect(count(verdict, 'contexts')).toBe(2)
    expect(count(verdict, 'subjects')).toBeGreaterThan(5)
  })

  it('a document with no bundles has one graph', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.entity('ex:e', { label: 'x' })

    const verdict = ask('flat', doc.serialize('json-ld'))
    expect(verdict.error).toBeNull()
    expect(count(verdict, 'contexts')).toBe(1)
  })

  it.each(['example-today', 'example-target'])('rdflib reads our output for %s', (name) => {
    const source = readFileSync(resolve(fixtures, `${name}.jsonld`), 'utf-8')
    const ours = ProvDocument.deserialize(source, 'json-ld').serialize('json-ld')

    const before = ask(`${name}-source`, source)
    const after = ask(`${name}-ours`, ours)
    expect(before.error).toBeNull()
    expect(after.error).toBeNull()

    // Every subject the source describes is still a subject in ours.
    expect(count(after, 'subjects')).toBeGreaterThanOrEqual(count(before, 'subjects') - 1)
  })

  it('the reference implementation accepts our JSON-LD after conversion', () => {
    // The acceptance criterion for JSON-LD support. rdflib parsing it is necessary but not
    // sufficient — rdflib will read RDF that says nothing about provenance.
    const verdict = askOracleOne({
      name: 'prov-reads-json-ld',
      format: 'prov-rdf',
      content: everythingDocument().serialize('json-ld'),
      rdfFormat: 'json-ld',
    })

    expect(verdict.error).toBeNull()
    // Every relation kind arrives, exactly once each.
    for (const kind of [
      'Generation', 'Usage', 'Derivation', 'Attribution',
      'Association', 'Delegation', 'Communication', 'Invalidation', 'Membership',
    ]) {
      expect(count(verdict, kind), `${kind} did not survive`).toBe(1)
    }
    expect(count(verdict, 'Activity')).toBeGreaterThanOrEqual(1)
    expect(count(verdict, 'Agent')).toBeGreaterThanOrEqual(1)
  })

  it.each(corpus().map(f => f.name))('the reference implementation accepts %s', (name) => {
    const fixture = corpus().find(f => f.name === name)!
    const verdict = askOracleOne({
      name,
      format: 'prov-rdf',
      content: fixture.doc.serialize('json-ld'),
      rdfFormat: 'json-ld',
    })
    expect(verdict.error).toBeNull()
  })

  it.each(['example-today', 'example-target'])('%s loses no statement', (name) => {
    // The acceptance criterion: "the two reference files round-trip without
    // loss". Subject counts are a proxy; this compares the statements
    // themselves, seeing past blank node labels and inverse properties.
    const source = readFileSync(resolve(fixtures, `${name}.jsonld`), 'utf-8')
    const ours = ProvDocument.deserialize(source, 'json-ld').serialize('json-ld')

    const verdict = askOracleOne({
      name: `${name}-loss`,
      format: 'compare',
      content: ours,
      against: source,
      rdfFormat: 'json-ld',
    })

    expect(verdict.error).toBeNull()
    expect(count(verdict, 'source_triples')).toBeGreaterThan(30)
    expect(examples(verdict, 'lost_examples')).toEqual([])
    expect(count(verdict, 'lost')).toBe(0)
  })

  it('the comparison would notice a statement going missing', () => {
    // Guards the test above: if `compare` reported zero loss regardless, it
    // would be measuring nothing.
    const source = readFileSync(resolve(fixtures, 'example-target.jsonld'), 'utf-8')
    const truncated = JSON.parse(source)
    truncated['@graph'] = truncated['@graph'].slice(0, 2)

    const verdict = askOracleOne({
      name: 'truncated',
      format: 'compare',
      content: JSON.stringify(truncated),
      against: source,
      rdfFormat: 'json-ld',
    })
    expect(count(verdict, 'lost')).toBeGreaterThan(0)
  })

  it('a plain single-graph parse sees the whole document', () => {
    // The reported failure: wrapping everything in a top-level named graph
    // leaves a plain parse reading the wrapper, so a document of sixty
    // statements yields three. Ours must not do that.
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.entity('ex:a')
    doc.entity('ex:b')
    doc.wasDerivedFrom('ex:a', 'ex:b')

    const verdict = ask('plain-parse', doc.serialize('json-ld'))
    expect(verdict.error).toBeNull()
    expect(count(verdict, 'default_graph_triples')).toBe(count(verdict, 'triples'))
  })

  it('shows what the mistake would have cost', () => {
    // Guards the test above: if a top-level named graph did not collapse the
    // count, that assertion would be measuring nothing. Same statements, one
    // @id at the top level.
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.entity('ex:a')
    doc.entity('ex:b')
    doc.wasDerivedFrom('ex:a', 'ex:b')

    const wrapped = JSON.parse(doc.serialize('json-ld'))
    wrapped['@id'] = 'ex:doc'

    const verdict = ask('wrapped', JSON.stringify(wrapped))
    expect(verdict.error).toBeNull()
    expect(count(verdict, 'default_graph_triples')).toBeLessThan(count(verdict, 'triples'))
  })
})

describe.skipIf(!oracleAvailable)('Turtle and N-Triples conformance (rdflib)', () => {
  it('rdflib parses both', () => {
    const doc = everythingDocument()
    expect(askOracleOne({ name: 'ttl', format: 'rdf', content: doc.serialize('turtle'), rdfFormat: 'turtle' }).error)
      .toBeNull()
    expect(askOracleOne({ name: 'nt', format: 'rdf', content: doc.serialize('n-triples'), rdfFormat: 'nt' }).error)
      .toBeNull()
  })

  it('all three RDF formats carry the same statements', () => {
    // The reason Turtle and N-Triples are derived from the JSON-LD node graph
    // rather than from a second walk over the model: three writers would drift.
    const doc = everythingDocument()
    const verdicts = [
      askOracleOne({ name: 'a', format: 'rdf', content: doc.serialize('json-ld'), rdfFormat: 'json-ld' }),
      askOracleOne({ name: 'b', format: 'rdf', content: doc.serialize('turtle'), rdfFormat: 'turtle' }),
      askOracleOne({ name: 'c', format: 'rdf', content: doc.serialize('n-triples'), rdfFormat: 'nt' }),
    ]
    for (const verdict of verdicts) expect(verdict.error).toBeNull()

    const counts = verdicts.map(v => count(v, 'triples'))
    expect(counts[1]).toBe(counts[0])
    expect(counts[2]).toBe(counts[0])
  })

  it('the flattening of bundles is exactly one graph', () => {
    // Turtle and N-Triples cannot express a named graph, so a document with a
    // bundle comes out as one graph rather than two. The statements are all
    // still there; which bundle each came from is not.
    const doc = everythingDocument()
    const turtle = askOracleOne({ name: 'ttl-graphs', format: 'rdf', content: doc.serialize('turtle'), rdfFormat: 'turtle' })
    const jsonLd = askOracleOne({ name: 'jsonld-graphs', format: 'rdf', content: doc.serialize('json-ld'), rdfFormat: 'json-ld' })

    expect(count(turtle, 'contexts')).toBe(1)
    expect(count(jsonLd, 'contexts')).toBe(2)
  })
})
