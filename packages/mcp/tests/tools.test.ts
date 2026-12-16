import { describe, it, expect } from 'vitest'
import { construct } from '../src/tools/construct.js'
import { validateDocument } from '../src/tools/validate.js'
import { serializeDocument } from '../src/tools/serialize.js'
import { traceLineage } from '../src/tools/lineage.js'
import { fromChain } from '../src/tools/from-chain.js'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const chainFixtures = resolve(dirname(fileURLToPath(import.meta.url)), '../../lib/tests/fixtures/toolkit-chain')
const chainFixture = (file: string) => readFileSync(resolve(chainFixtures, file), 'utf-8')

describe('prov_construct', () => {
  it('constructs a document from structured input', () => {
    const result = construct({
      namespaces: { ex: 'http://example.org/' },
      entities: [{ id: 'ex:dataset', type: 'Dataset' }],
      activities: [{ id: 'ex:training' }],
      agents: [{ id: 'ex:researcher', type: 'Person' }],
      relations: [
        { type: 'wasGeneratedBy', entity: 'ex:dataset', activity: 'ex:training' },
        { type: 'wasAssociatedWith', activity: 'ex:training', agent: 'ex:researcher' },
      ],
    })

    expect(result.stats.entities).toBe(1)
    expect(result.stats.activities).toBe(1)
    expect(result.stats.agents).toBe(1)
    expect(result.stats.relations).toBe(2)

    const parsed = JSON.parse(result.document)
    expect(parsed.entity['ex:dataset']['prov:type']).toBe('Dataset')
    expect(parsed.agent['ex:researcher']['prov:type']).toBe('Person')
  })

  it('handles namespaces in input', () => {
    const result = construct({
      namespaces: { ex: 'http://example.org/' },
      entities: [{ id: 'ex:thing' }],
    })
    const parsed = JSON.parse(result.document)
    expect(parsed.prefix.ex).toBe('http://example.org/')
  })

  it('validates constructed document when requested', () => {
    // Valid document
    const valid = construct({
      namespaces: { ex: 'http://example.org/' },
      entities: [{ id: 'ex:a' }],
      validate: true,
    })
    expect(valid.valid).toBe(true)

    // Invalid: entity-activity conflict
    const invalid = construct({
      namespaces: { ex: 'http://example.org/' },
      entities: [{ id: 'ex:conflict' }],
      activities: [{ id: 'ex:conflict' }],
      validate: true,
    })
    expect(invalid.valid).toBe(false)
    expect(invalid.violations).toBeDefined()
    expect(invalid.violations!.length).toBeGreaterThan(0)
  })

  it('returns PROV-JSON output', () => {
    const result = construct({
      namespaces: { ex: 'http://example.org/' },
      entities: [{ id: 'ex:data', 'prov:type': 'Dataset' }],
    })
    const parsed = JSON.parse(result.document)
    expect(parsed.entity['ex:data']['prov:type']).toBe('Dataset')
  })

  it('handles empty input', () => {
    const result = construct({})
    expect(result.stats.entities).toBe(0)
    expect(result.stats.relations).toBe(0)
    const parsed = JSON.parse(result.document)
    expect(parsed).toEqual({})
  })

  it('rejects relations with missing required fields', () => {
    expect(() => construct({
      namespaces: { ex: 'http://example.org/' },
      relations: [
        { type: 'wasGeneratedBy', entity: 'ex:e' } as any, // missing activity
      ],
    })).toThrow('wasGeneratedBy requires "entity" and "activity"')
  })

  it('rejects multiple bad relations with all errors', () => {
    expect(() => construct({
      namespaces: { ex: 'http://example.org/' },
      relations: [
        { type: 'wasGeneratedBy' } as any,        // missing both
        { type: 'used', activity: 'ex:a' } as any, // missing entity
      ],
    })).toThrow('Invalid relations')
  })

  it('constructs ML training lineage (demo scenario)', () => {
    const result = construct({
      namespaces: { ex: 'http://example.org/' },
      entities: [
        { id: 'ex:raw', type: 'Dataset', 'ex:source': 'CommonCrawl' },
        { id: 'ex:curated', type: 'Dataset' },
        { id: 'ex:model', type: 'Model', 'ex:framework': 'PyTorch' },
      ],
      activities: [
        { id: 'ex:curation', startTime: '2026-05-01T00:00:00Z' },
        { id: 'ex:training', startTime: '2026-05-15T00:00:00Z' },
      ],
      agents: [{ id: 'ex:team', type: 'Organization' }],
      relations: [
        { type: 'wasGeneratedBy', entity: 'ex:curated', activity: 'ex:curation' },
        { type: 'wasGeneratedBy', entity: 'ex:model', activity: 'ex:training' },
        { type: 'used', activity: 'ex:curation', entity: 'ex:raw' },
        { type: 'used', activity: 'ex:training', entity: 'ex:curated' },
        { type: 'wasDerivedFrom', generatedEntity: 'ex:curated', usedEntity: 'ex:raw' },
        { type: 'wasDerivedFrom', generatedEntity: 'ex:model', usedEntity: 'ex:curated' },
        { type: 'wasAssociatedWith', activity: 'ex:training', agent: 'ex:team' },
      ],
      validate: true,
    })

    expect(result.valid).toBe(true)
    expect(result.stats.entities).toBe(3)
    expect(result.stats.activities).toBe(2)
    expect(result.stats.relations).toBe(7)
  })

  it('keeps relation fields beyond the endpoints', () => {
    const result = construct({
      namespaces: { ex: 'http://example.org/' },
      relations: [
        { type: 'wasGeneratedBy', entity: 'ex:out', activity: 'ex:run', time: '2026-08-21T09:00:00Z' },
        { type: 'used', activity: 'ex:run', entity: 'ex:in', time: '2026-08-21T08:00:00Z' },
        { type: 'wasAssociatedWith', activity: 'ex:run', agent: 'ex:team', plan: 'ex:sop-7' },
        { type: 'actedOnBehalfOf', delegate: 'ex:bot', responsible: 'ex:team', activity: 'ex:run' },
      ],
    })

    const doc = JSON.parse(result.document)
    expect(Object.values(doc.wasGeneratedBy)[0]).toMatchObject({ 'prov:time': '2026-08-21T09:00:00Z' })
    expect(Object.values(doc.used)[0]).toMatchObject({ 'prov:time': '2026-08-21T08:00:00Z' })
    expect(Object.values(doc.wasAssociatedWith)[0]).toMatchObject({ 'prov:hadPlan': 'ex:sop-7' })
    expect(Object.values(doc.actedOnBehalfOf)[0]).toMatchObject({ 'prov:activity': 'ex:run' })
  })

  it('keeps domain-specific attributes on relations', () => {
    const result = construct({
      namespaces: { ex: 'http://example.org/' },
      relations: [
        { type: 'wasGeneratedBy', entity: 'ex:out', activity: 'ex:run', 'ex:confidence': 0.9 },
      ],
    })

    const doc = JSON.parse(result.document)
    expect(Object.values(doc.wasGeneratedBy)[0]).toMatchObject({ 'ex:confidence': 0.9 })
  })

  it('refuses an attribute name that resolves to nothing, and says how to fix it', () => {
    expect(() => construct({
      namespaces: { ex: 'http://example.org/' }, entities: [{ id: 'ex:d', size: '500GB' }] }))
      .toThrow(/"size".*no namespace prefix/s)
  })

  it('accepts bare attribute names once defaultNamespace says what they mean', () => {
    const result = construct({
      defaultNamespace: 'http://example.org/',
      entities: [{ id: 'd', size: '500GB' }],
    })

    const doc = JSON.parse(result.document)
    expect(doc.prefix.default).toBe('http://example.org/')
    expect(doc.entity.d).toEqual({ size: '500GB' })
  })

  it('qualifies the PROV attributes an agent passes by their plain names', () => {
    const result = construct({
      namespaces: { ex: 'http://example.org/' },
      entities: [{ id: 'ex:d', type: 'Dataset', label: 'A dataset' }],
      activities: [{ id: 'ex:a', startTime: '2026-08-01T00:00:00Z' }],
    })

    const doc = JSON.parse(result.document)
    expect(doc.entity['ex:d']).toEqual({ 'prov:type': 'Dataset', 'prov:label': 'A dataset' })
    expect(doc.activity['ex:a']).toEqual({ 'prov:startTime': '2026-08-01T00:00:00Z' })
  })

  it('records collection membership', () => {
    const result = construct({
      namespaces: { ex: 'http://example.org/' },
      entities: [
        { id: 'ex:pack', 'prov:type': 'prov:Collection' },
        { id: 'ex:item' },
      ],
      relations: [
        { type: 'hadMember', collection: 'ex:pack', entity: 'ex:item' },
      ],
    })

    const doc = JSON.parse(result.document)
    expect(Object.values(doc.hadMember)[0]).toEqual({
      'prov:collection': 'ex:pack',
      'prov:entity': 'ex:item',
    })
    expect(result.stats.relations).toBe(1)
  })

  it('reports a member of an empty collection', () => {
    const result = construct({
      namespaces: { ex: 'http://example.org/' },
      entities: [{ id: 'ex:nothing', 'prov:type': 'prov:EmptyCollection' }],
      relations: [
        { type: 'hadMember', collection: 'ex:nothing', entity: 'ex:item' },
      ],
      validate: true,
    })

    expect(result.valid).toBe(false)
    expect(result.violations!.map(v => v.constraint)).toContain('empty-collection-membership')
  })

  it('records an invalidation', () => {
    const result = construct({
      namespaces: { ex: 'http://example.org/' },
      entities: [{ id: 'ex:claim' }],
      activities: [{ id: 'ex:retraction' }],
      relations: [
        { type: 'wasInvalidatedBy', entity: 'ex:claim', activity: 'ex:retraction', time: '2026-08-21T12:00:00Z' },
      ],
    })

    const doc = JSON.parse(result.document)
    expect(Object.values(doc.wasInvalidatedBy)[0]).toEqual({
      'prov:entity': 'ex:claim',
      'prov:activity': 'ex:retraction',
      'prov:time': '2026-08-21T12:00:00Z',
    })
    expect(result.stats.relations).toBe(1)
  })

  it('reports an invalidation that precedes its generation', () => {
    const result = construct({
      namespaces: { ex: 'http://example.org/' },
      relations: [
        { type: 'wasGeneratedBy', entity: 'ex:claim', activity: 'ex:assert', time: '2026-08-03T00:00:00Z' },
        { type: 'wasInvalidatedBy', entity: 'ex:claim', activity: 'ex:retract', time: '2026-08-01T00:00:00Z' },
      ],
      validate: true,
    })

    expect(result.valid).toBe(false)
    expect(result.violations!.map(v => v.constraint)).toContain('generation-precedes-invalidation')
  })

  it('records a derivation subtype given as "subtype"', () => {
    const result = construct({
      namespaces: { ex: 'http://example.org/' },
      relations: [
        { type: 'wasDerivedFrom', from: 'ex:v2', to: 'ex:v1', subtype: 'Revision' },
      ],
    })

    const doc = JSON.parse(result.document)
    expect(Object.values(doc.wasDerivedFrom)[0]).toMatchObject({ 'prov:type': 'Revision' })
  })
})

describe('prov_validate', () => {
  it('validates a valid PROV-JSON document', () => {
    const doc = JSON.stringify({
      prefix: { ex: 'http://example.org/' },
      entity: { 'ex:data': { type: 'Dataset' } },
      activity: { 'ex:process': {} },
      wasGeneratedBy: { '_:g1': { 'prov:entity': 'ex:data', 'prov:activity': 'ex:process' } },
    })

    const result = validateDocument({ document: doc })
    expect(result.valid).toBe(true)
    expect(result.violations).toEqual([])
  })

  it('reports violations for invalid document', () => {
    const doc = JSON.stringify({
      prefix: { ex: 'http://example.org/' },
      entity: { 'ex:conflict': {} },
      activity: { 'ex:conflict': {} },
    })

    const result = validateDocument({ document: doc })
    expect(result.valid).toBe(false)
    expect(result.violations.length).toBeGreaterThan(0)
    expect(result.violations[0].constraint).toBe('type-disjointness')
  })

  it('returns stats about checked elements', () => {
    const doc = JSON.stringify({
      prefix: { ex: 'http://example.org/' },
      entity: { 'ex:a': {}, 'ex:b': {} },
      activity: { 'ex:p': {} },
      agent: { 'ex:ag': {} },
    })

    const result = validateDocument({ document: doc })
    expect(result.stats.entities).toBe(2)
    expect(result.stats.activities).toBe(1)
    expect(result.stats.agents).toBe(1)
  })

  it('rejects invalid JSON input', () => {
    expect(() => validateDocument({ document: 'not json' })).toThrow()
  })

  it('validates empty document', () => {
    const result = validateDocument({ document: '{}' })
    expect(result.valid).toBe(true)
    expect(result.stats.entities).toBe(0)
  })

  it('detects derivation cycles', () => {
    const doc = JSON.stringify({
      prefix: { ex: 'http://example.org/' },
      entity: { 'ex:a': {}, 'ex:b': {} },
      wasDerivedFrom: {
        '_:d1': { 'prov:generatedEntity': 'ex:a', 'prov:usedEntity': 'ex:b' },
        '_:d2': { 'prov:generatedEntity': 'ex:b', 'prov:usedEntity': 'ex:a' },
      },
    })

    const result = validateDocument({ document: doc })
    expect(result.valid).toBe(false)
    expect(result.violations.some(v => v.constraint === 'derivation-cycle')).toBe(true)
  })
})

describe('prov_serialize', () => {
  it('serializes to PROV-JSON', () => {
    const doc = JSON.stringify({
      prefix: { ex: 'http://example.org/' },
      entity: { 'ex:data': { type: 'Dataset' } },
    })

    const result = serializeDocument({ document: doc })
    expect(result.format).toBe('prov-json')
    const parsed = JSON.parse(result.output)
    expect(parsed.entity['ex:data']['prov:type']).toBe('Dataset')
  })

  it('supports pretty=false for compact output', () => {
    const doc = JSON.stringify({
      prefix: { ex: 'http://example.org/' },
      entity: { 'ex:data': {} },
    })

    const pretty = serializeDocument({ document: doc, pretty: true })
    const compact = serializeDocument({ document: doc, pretty: false })
    expect(pretty.output).toContain('\n')
    expect(compact.output).not.toContain('\n')
  })

  it('rejects unsupported formats', () => {
    const doc = JSON.stringify({
      prefix: { ex: 'http://example.org/' }, entity: { 'ex:data': {} } })
    expect(() => serializeDocument({
      document: doc,
      format: 'prov-n' as any,
    })).toThrow('Unsupported format')
  })

  it('rejects invalid JSON input', () => {
    expect(() => serializeDocument({ document: 'bad json' })).toThrow()
  })
})

describe('prov_serialize: JSON-LD', () => {
  const provJson = JSON.stringify({
    prefix: { ex: 'http://example.org/' },
    entity: { 'ex:d': { 'prov:type': 'ex:Dataset', 'prov:label': 'A dataset' } },
    activity: { 'ex:run': { 'prov:startTime': '2026-08-01T00:00:00Z' } },
    wasGeneratedBy: { '_:g1': { 'prov:entity': 'ex:d', 'prov:activity': 'ex:run' } },
  })

  it('converts PROV-JSON to JSON-LD', () => {
    const result = serializeDocument({ document: provJson, format: 'json-ld' })

    const parsed = JSON.parse(result.output)
    expect(result.format).toBe('json-ld')
    expect(parsed['@context'].prov).toBe('http://www.w3.org/ns/prov#')
    expect(Array.isArray(parsed['@graph'])).toBe(true)
    // Not a named graph at the top level, or a plain parse sees the wrapper.
    expect(parsed['@id']).toBeUndefined()

    const entity = parsed['@graph'].find((n: Record<string, unknown>) => n['@id'] === 'ex:d')
    expect(entity['@type']).toEqual(['prov:Entity', 'ex:Dataset'])
    expect(entity['rdfs:label']).toBe('A dataset')
    expect(entity['prov:wasGeneratedBy']).toEqual({ '@id': 'ex:run' })
  })

  it('converts JSON-LD back to PROV-JSON', () => {
    const jsonLd = serializeDocument({ document: provJson, format: 'json-ld' }).output
    const back = serializeDocument({ document: jsonLd, inputFormat: 'json-ld', format: 'prov-json' })

    const parsed = JSON.parse(back.output)
    expect(parsed.entity['ex:d']).toMatchObject({ 'prov:label': 'A dataset' })
    expect(parsed.activity['ex:run']).toMatchObject({ 'prov:startTime': '2026-08-01T00:00:00Z' })
    expect(Object.values(parsed.wasGeneratedBy)[0]).toMatchObject({
      'prov:entity': 'ex:d',
      'prov:activity': 'ex:run',
    })
  })

  it('validates a JSON-LD document', () => {
    const jsonLd = serializeDocument({ document: provJson, format: 'json-ld' }).output
    expect(validateDocument({ document: jsonLd, format: 'json-ld' }).valid).toBe(true)
  })

  it('traces lineage through a JSON-LD document', () => {
    const source = JSON.stringify({
      prefix: { ex: 'http://example.org/' },
      wasDerivedFrom: {
        '_:d1': { 'prov:generatedEntity': 'ex:b', 'prov:usedEntity': 'ex:a' },
      },
    })
    const jsonLd = serializeDocument({ document: source, format: 'json-ld' }).output

    const result = traceLineage({ document: jsonLd, format: 'json-ld', entity: 'ex:b' })
    expect(result.chain).toEqual(['ex:b', 'ex:a'])
  })
})

describe('prov_serialize: Turtle and N-Triples', () => {
  const provJson = JSON.stringify({
    prefix: { ex: 'http://example.org/' },
    entity: { 'ex:d': { 'prov:type': 'ex:Dataset', 'prov:label': 'A dataset' } },
    activity: { 'ex:run': { 'prov:startTime': '2026-08-01T00:00:00Z' } },
    wasGeneratedBy: { '_:g1': { 'prov:entity': 'ex:d', 'prov:activity': 'ex:run' } },
  })

  it('writes Turtle', () => {
    const { output, format } = serializeDocument({ document: provJson, format: 'turtle' })
    expect(format).toBe('turtle')
    expect(output).toContain('@prefix ex: <http://example.org/> .')
    expect(output).toContain('a prov:Entity, ex:Dataset')
    expect(output).toContain('prov:wasGeneratedBy ex:run')
  })

  it('writes N-Triples', () => {
    const { output } = serializeDocument({ document: provJson, format: 'n-triples' })
    expect(output).toContain('<http://example.org/d> <http://www.w3.org/ns/prov#wasGeneratedBy> <http://example.org/run> .')
    expect(output).not.toContain('@prefix')
  })

  it('converts from JSON-LD to Turtle', () => {
    const jsonLd = serializeDocument({ document: provJson, format: 'json-ld' }).output
    const turtle = serializeDocument({ document: jsonLd, inputFormat: 'json-ld', format: 'turtle' }).output
    expect(turtle).toContain('a prov:Entity, ex:Dataset')
  })

  it('reports that Turtle cannot be read back', () => {
    const turtle = serializeDocument({ document: provJson, format: 'turtle' }).output
    expect(() => serializeDocument({ document: turtle, inputFormat: 'turtle' }))
      .toThrow(/Supported: prov-json, json-ld/)
  })
})

describe('prov_lineage', () => {
  const chainDoc = JSON.stringify({
    prefix: { ex: 'http://example.org/' },
    entity: { 'ex:a': {}, 'ex:b': {}, 'ex:c': {}, 'ex:d': {} },
    wasDerivedFrom: {
      '_:d1': { 'prov:generatedEntity': 'ex:b', 'prov:usedEntity': 'ex:a' },
      '_:d2': { 'prov:generatedEntity': 'ex:c', 'prov:usedEntity': 'ex:b' },
      '_:d3': { 'prov:generatedEntity': 'ex:d', 'prov:usedEntity': 'ex:c' },
    },
  })

  it('traces ancestor chain', () => {
    const result = traceLineage({ document: chainDoc, entity: 'ex:d', direction: 'ancestors' })
    expect(result.chain).toEqual(['ex:d', 'ex:c', 'ex:b', 'ex:a'])
    expect(result.depth).toBe(3)
    expect(result.relations).toHaveLength(3)
  })

  it('traces descendant chain', () => {
    const result = traceLineage({ document: chainDoc, entity: 'ex:a', direction: 'descendants' })
    expect(result.chain).toEqual(['ex:a', 'ex:b', 'ex:c', 'ex:d'])
    expect(result.depth).toBe(3)
  })

  it('respects maxDepth', () => {
    const result = traceLineage({ document: chainDoc, entity: 'ex:d', direction: 'ancestors', maxDepth: 1 })
    expect(result.chain).toEqual(['ex:d', 'ex:c'])
    expect(result.depth).toBe(1)
  })

  it('handles cycles gracefully', () => {
    const cycleDoc = JSON.stringify({
      prefix: { ex: 'http://example.org/' },
      entity: { 'ex:a': {}, 'ex:b': {} },
      wasDerivedFrom: {
        '_:d1': { 'prov:generatedEntity': 'ex:a', 'prov:usedEntity': 'ex:b' },
        '_:d2': { 'prov:generatedEntity': 'ex:b', 'prov:usedEntity': 'ex:a' },
      },
    })

    // Should not infinite loop — visited set prevents it
    const result = traceLineage({ document: cycleDoc, entity: 'ex:a', direction: 'ancestors' })
    expect(result.chain).toContain('ex:a')
    expect(result.chain).toContain('ex:b')
    expect(result.chain.length).toBeLessThanOrEqual(3) // at most a, b and no more
  })

  it('returns empty chain for entity with no derivations', () => {
    const result = traceLineage({ document: chainDoc, entity: 'ex:a', direction: 'ancestors' })
    expect(result.chain).toEqual(['ex:a'])
    expect(result.depth).toBe(0)
    expect(result.relations).toEqual([])
  })

  it('handles maxDepth=0', () => {
    const result = traceLineage({ document: chainDoc, entity: 'ex:d', direction: 'ancestors', maxDepth: 0 })
    expect(result.chain).toEqual(['ex:d'])
    expect(result.depth).toBe(0)
  })

  it('handles non-existent entity', () => {
    const result = traceLineage({ document: chainDoc, entity: 'ex:nonexistent', direction: 'ancestors' })
    expect(result.chain).toEqual(['ex:nonexistent'])
    expect(result.depth).toBe(0)
  })

  it('handles branching lineage (fan-in)', () => {
    const fanDoc = JSON.stringify({
      prefix: { ex: 'http://example.org/' },
      entity: { 'ex:a': {}, 'ex:b': {}, 'ex:c': {} },
      wasDerivedFrom: {
        '_:d1': { 'prov:generatedEntity': 'ex:c', 'prov:usedEntity': 'ex:a' },
        '_:d2': { 'prov:generatedEntity': 'ex:c', 'prov:usedEntity': 'ex:b' },
      },
    })
    const result = traceLineage({ document: fanDoc, entity: 'ex:c', direction: 'ancestors' })
    expect(result.chain).toContain('ex:c')
    expect(result.chain).toContain('ex:a')
    expect(result.chain).toContain('ex:b')
    expect(result.depth).toBe(2) // two ancestors at depth 1
  })

  it('traces the ML training lineage demo', () => {
    const mlDoc = JSON.stringify({
      prefix: { ex: 'http://example.org/' },
      entity: { 'ex:raw': {}, 'ex:curated': {}, 'ex:model': {} },
      wasDerivedFrom: {
        '_:d1': { 'prov:generatedEntity': 'ex:curated', 'prov:usedEntity': 'ex:raw' },
        '_:d2': { 'prov:generatedEntity': 'ex:model', 'prov:usedEntity': 'ex:curated' },
      },
    })

    const result = traceLineage({ document: mlDoc, entity: 'ex:model', direction: 'ancestors' })
    expect(result.chain).toEqual(['ex:model', 'ex:curated', 'ex:raw'])
    expect(result.depth).toBe(2)
  })
})

describe('end-to-end: construct → validate → lineage', () => {
  it('runs the full agent demo flow', () => {
    // Step 1: Construct
    const constructed = construct({
      namespaces: { ex: 'http://example.org/' },
      entities: [
        { id: 'ex:raw', type: 'Dataset' },
        { id: 'ex:filtered', type: 'Dataset' },
        { id: 'ex:model', type: 'Model' },
      ],
      activities: [{ id: 'ex:training', startTime: '2026-05-15T00:00:00Z' }],
      agents: [{ id: 'ex:user', type: 'Person' }],
      relations: [
        { type: 'wasDerivedFrom', generatedEntity: 'ex:filtered', usedEntity: 'ex:raw' },
        { type: 'wasDerivedFrom', generatedEntity: 'ex:model', usedEntity: 'ex:filtered' },
        { type: 'wasGeneratedBy', entity: 'ex:model', activity: 'ex:training' },
        { type: 'used', activity: 'ex:training', entity: 'ex:filtered' },
        { type: 'wasAssociatedWith', activity: 'ex:training', agent: 'ex:user' },
      ],
    })
    expect(constructed.stats.entities).toBe(3)

    // Step 2: Validate
    const validation = validateDocument({ document: constructed.document })
    expect(validation.valid).toBe(true)

    // Step 3: Trace lineage
    const lineage = traceLineage({
      document: constructed.document,
      entity: 'ex:model',
      direction: 'ancestors',
    })
    expect(lineage.chain).toEqual(['ex:model', 'ex:filtered', 'ex:raw'])
    expect(lineage.depth).toBe(2)

    // Step 4: Serialize (compact)
    const serialized = serializeDocument({
      document: constructed.document,
      pretty: false,
    })
    expect(serialized.output).not.toContain('\n')
    expect(JSON.parse(serialized.output).entity['ex:model']['prov:type']).toBe('Model')
  })
})

describe('prov_from_chain', () => {
  const A = '1a'.repeat(32)
  const B = '2b'.repeat(32)
  const C = '3c'.repeat(32)

  it('takes the CLI output unchanged and returns a validated PROV-JSON document', () => {
    const result = fromChain({ chain: chainFixture('linear.json') })

    expect(result.format).toBe('prov-json')
    expect(result.valid).toBe(true)
    // Only that linear's first record lists an accessor, which is not mapped
    expect(result.notes).toEqual([expect.stringContaining('1 accessor address is recorded on-chain but not mapped')])
    expect(result.stats).toEqual({ records: 3, entities: 3, activities: 3, agents: 2, derivations: 2 })

    // The document reads back, and prov_validate agrees
    expect(validateDocument({ document: result.document }).valid).toBe(true)
    const lineage = traceLineage({ document: result.document, entity: `dp:${C}` })
    expect(lineage.chain).toEqual([`dp:${C}`, `dp:${B}`, `dp:${A}`])
  })

  it('takes the parsed object too', () => {
    const fromText = fromChain({ chain: chainFixture('merge.json') })
    const fromObject = fromChain({ chain: JSON.parse(chainFixture('merge.json')) })
    expect(fromObject.stats).toEqual(fromText.stats)
  })

  it('writes every format prov_serialize writes', () => {
    const jsonld = fromChain({ chain: chainFixture('linear.json'), format: 'json-ld' })
    expect(jsonld.format).toBe('json-ld')
    expect(JSON.parse(jsonld.document)['@context']).toBeDefined()
    expect(jsonld.document).toContain('prov:wasDerivedFrom')

    const turtle = fromChain({ chain: chainFixture('linear.json'), format: 'turtle' })
    expect(turtle.document).toContain('prov:wasDerivedFrom')

    const nt = fromChain({ chain: chainFixture('linear.json'), format: 'n-triples' })
    expect(nt.document).toContain('<http://www.w3.org/ns/prov#wasDerivedFrom>')

    const compact = fromChain({ chain: chainFixture('single.json'), pretty: false })
    expect(compact.document).not.toContain('\n')
  })

  it('returns notes for a depth-limited chain', () => {
    const result = fromChain({ chain: chainFixture('depth-limited.json') })
    expect(result.notes).toHaveLength(2)
    expect(result.notes[0]).toContain('its parents were not read')
  })

  it('takes the swarm-provenance MCP record model', () => {
    const result = fromChain({ chain: chainFixture('mcp-model.json') })
    expect(result.stats.derivations).toBe(3)
    expect(result.notes).toEqual([
      expect.stringContaining('not expanded (the depth limit was reached)'),
      expect.stringContaining('named as a parent of'),
    ])
  })

  it('takes the text of the swarm-provenance MCP tool get_provenance_chain, and says what it lacks', () => {
    const result = fromChain({ chain: chainFixture('mcp-text-complete.txt') })
    expect(result.valid).toBe(true)
    expect(result.stats).toEqual({ records: 4, entities: 4, activities: 4, agents: 2, derivations: 3 })
    expect(result.notes).toEqual([
      expect.stringContaining('does not show storage references'),
      expect.stringContaining('does not show accessor addresses'),
    ])
  })

  it('takes the development text with its Swarm reference line, and writes the storage reference', () => {
    const result = fromChain({ chain: chainFixture('mcp-text-dev-complete.txt') })
    expect(result.stats).toEqual({ records: 4, entities: 4, activities: 4, agents: 2, derivations: 3 })
    expect(result.notes).toEqual([expect.stringContaining('does not show accessor addresses')])
    expect(result.document).toContain('9f'.repeat(32))
  })

  it('refuses get_provenance_chain text that is capped', () => {
    expect(() => fromChain({ chain: chainFixture('mcp-text-output-capped.txt') })).toThrow(/capped its output: showing 83 of 199 entries/)
  })

  it('refuses malformed input with a clear message', () => {
    expect(() => fromChain({ chain: '{"depth": 1}' })).toThrow(/^chain: missing/)
    expect(() => fromChain({ chain: { chain: [{ data_hash: 7 }] } })).toThrow(/^chain\[0\]\.data_hash: expected 64 hex characters/)
    expect(() => fromChain({ chain: chainFixture('mcp-text-incomplete.txt') })).toThrow(/get_provenance_chain says this lineage is partial.*chain get <hash> --follow --json/)
    expect(() => fromChain({ chain: chainFixture('cli-error.json') })).toThrow(/not_registered/)
  })

  it('refuses a chain that maps to an invalid document rather than return it', () => {
    // A derives from B and B from A: a derivation cycle
    const input = JSON.parse(chainFixture('linear.json'))
    input.chain[2].parents = [C]
    expect(() => fromChain({ chain: input })).toThrow(/violates PROV-CONSTRAINTS/)
  })
})


describe('prov_construct namespace errors', () => {
  it('refuses an undeclared prefix rather than inventing its namespace', () => {
    expect(() => construct({ entities: [{ id: 'missing:e' }] })).toThrow(/prefix "missing".*addPrefix/s)
  })

  it('accepts the same input once its namespace is supplied', () => {
    const result = construct({ namespaces: { missing: 'http://example.org/' }, entities: [{ id: 'missing:e' }] })
    expect(JSON.parse(result.document).prefix.missing).toBe('http://example.org/')
  })
})
