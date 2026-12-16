import { describe, it, expect, beforeEach } from 'vitest'
import { ProvDocument, _resetBlankNodeCounter } from '../../src/model/index.js'

beforeEach(() => {
  _resetBlankNodeCounter()
})

/**
 * Compare PROV-JSON objects ignoring blank node IDs (keys like _:id1).
 * Blank nodes are auto-generated and will differ between serialize cycles.
 */
function valuesEqual(a: Record<string, Record<string, unknown>> | undefined, b: Record<string, Record<string, unknown>> | undefined): boolean {
  if (!a && !b) return true
  if (!a || !b) return false
  const aVals = Object.values(a).map(v => JSON.stringify(v, Object.keys(v).sort())).sort()
  const bVals = Object.values(b).map(v => JSON.stringify(v, Object.keys(v).sort())).sort()
  return JSON.stringify(aVals) === JSON.stringify(bVals)
}

function assertProvJsonEqual(actual: string, expected: string): void {
  const a = JSON.parse(actual)
  const b = JSON.parse(expected)
  // Compare non-relation sections directly
  expect(a.prefix).toEqual(b.prefix)
  expect(a.entity).toEqual(b.entity)
  expect(a.activity).toEqual(b.activity)
  expect(a.agent).toEqual(b.agent)
  // Compare relation sections by values (ignoring blank node keys)
  expect(valuesEqual(a.wasGeneratedBy, b.wasGeneratedBy)).toBe(true)
  expect(valuesEqual(a.used, b.used)).toBe(true)
  expect(valuesEqual(a.wasDerivedFrom, b.wasDerivedFrom)).toBe(true)
  expect(valuesEqual(a.wasAttributedTo, b.wasAttributedTo)).toBe(true)
  expect(valuesEqual(a.wasAssociatedWith, b.wasAssociatedWith)).toBe(true)
  expect(valuesEqual(a.actedOnBehalfOf, b.actedOnBehalfOf)).toBe(true)
  expect(valuesEqual(a.wasInformedBy, b.wasInformedBy)).toBe(true)
}

describe('PROV-JSON Serializer', () => {
  it('serializes empty document', () => {
    const doc = new ProvDocument()
    const json = doc.serialize('prov-json')
    const parsed = JSON.parse(json)
    expect(parsed).toEqual({})
  })

  it('serializes namespace prefixes', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.addPrefix('prov', 'http://www.w3.org/ns/prov#')
    const parsed = JSON.parse(doc.serialize())
    expect(parsed.prefix).toEqual({
      ex: 'http://example.org/',
      prov: 'http://www.w3.org/ns/prov#',
    })
  })

  it('serializes entities with attributes, qualifying the PROV ones', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.entity('ex:dataset', { type: 'Dataset', label: 'My Dataset', 'ex:size': '500GB' })
    const parsed = JSON.parse(doc.serialize())
    expect(parsed.entity['ex:dataset']).toEqual({
      'prov:type': 'Dataset',
      'prov:label': 'My Dataset',
      'ex:size': '500GB',
    })
  })

  it('serializes entity with no attributes as empty object', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.entity('ex:thing')
    const parsed = JSON.parse(doc.serialize())
    expect(parsed.entity['ex:thing']).toEqual({})
  })

  it('serializes activities with timestamps', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.activity('ex:training', {
      startTime: '2026-05-15T00:00:00Z',
      endTime: '2026-05-20T12:00:00Z',
      type: 'TrainingRun',
    })
    const parsed = JSON.parse(doc.serialize())
    expect(parsed.activity['ex:training']).toEqual({
      'prov:startTime': '2026-05-15T00:00:00Z',
      'prov:endTime': '2026-05-20T12:00:00Z',
      'prov:type': 'TrainingRun',
    })
  })

  it('serializes agents', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.addPrefix('foaf', 'http://xmlns.com/foaf/0.1/')
    doc.agent('ex:researcher', { type: 'Person', 'foaf:name': 'Alice' })
    const parsed = JSON.parse(doc.serialize())
    expect(parsed.agent['ex:researcher']).toEqual({
      'prov:type': 'Person',
      'foaf:name': 'Alice',
    })
  })

  it('serializes wasGeneratedBy', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.wasGeneratedBy('ex:report', 'ex:analysis')
    const parsed = JSON.parse(doc.serialize())
    const rels = Object.values(parsed.wasGeneratedBy)
    expect(rels).toHaveLength(1)
    expect(rels[0]).toEqual({
      'prov:entity': 'ex:report',
      'prov:activity': 'ex:analysis',
    })
  })

  it('serializes used', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.used('ex:training', 'ex:dataset')
    const parsed = JSON.parse(doc.serialize())
    const rels = Object.values(parsed.used)
    expect(rels).toHaveLength(1)
    expect(rels[0]).toEqual({
      'prov:activity': 'ex:training',
      'prov:entity': 'ex:dataset',
    })
  })

  it('serializes wasDerivedFrom', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.wasDerivedFrom('ex:summary', 'ex:paper')
    const parsed = JSON.parse(doc.serialize())
    const rels = Object.values(parsed.wasDerivedFrom)
    expect(rels).toHaveLength(1)
    expect(rels[0]).toEqual({
      'prov:generatedEntity': 'ex:summary',
      'prov:usedEntity': 'ex:paper',
    })
  })

  it('serializes wasAttributedTo', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.wasAttributedTo('ex:model', 'ex:lab')
    const parsed = JSON.parse(doc.serialize())
    const rels = Object.values(parsed.wasAttributedTo)
    expect(rels[0]).toEqual({
      'prov:entity': 'ex:model',
      'prov:agent': 'ex:lab',
    })
  })

  it('serializes wasAssociatedWith', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.wasAssociatedWith('ex:training', 'ex:researcher')
    const parsed = JSON.parse(doc.serialize())
    const rels = Object.values(parsed.wasAssociatedWith)
    expect(rels[0]).toEqual({
      'prov:activity': 'ex:training',
      'prov:agent': 'ex:researcher',
    })
  })

  it('serializes actedOnBehalfOf', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.actedOnBehalfOf('ex:contractor', 'ex:org')
    const parsed = JSON.parse(doc.serialize())
    const rels = Object.values(parsed.actedOnBehalfOf)
    expect(rels[0]).toEqual({
      'prov:delegate': 'ex:contractor',
      'prov:responsible': 'ex:org',
    })
  })

  it('serializes wasInformedBy', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.wasInformedBy('ex:review', 'ex:audit')
    const parsed = JSON.parse(doc.serialize())
    const rels = Object.values(parsed.wasInformedBy)
    expect(rels[0]).toEqual({
      'prov:informed': 'ex:review',
      'prov:informant': 'ex:audit',
    })
  })

  it('serializes bundles', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    const b = doc.bundle('ex:bundle1')
    b.entity('ex:data', { type: 'Dataset' })
    b.activity('ex:process')
    b.wasGeneratedBy('ex:data', 'ex:process')

    const parsed = JSON.parse(doc.serialize())
    expect(parsed.bundle).toBeDefined()
    expect(parsed.bundle['ex:bundle1'].entity['ex:data']).toEqual({ 'prov:type': 'Dataset' })
    expect(parsed.bundle['ex:bundle1'].activity['ex:process']).toEqual({})
    const rels = Object.values(parsed.bundle['ex:bundle1'].wasGeneratedBy)
    expect(rels[0]).toEqual({
      'prov:entity': 'ex:data',
      'prov:activity': 'ex:process',
    })
  })

  it('omits empty sections', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.entity('ex:thing')
    const parsed = JSON.parse(doc.serialize())
    expect(parsed.activity).toBeUndefined()
    expect(parsed.agent).toBeUndefined()
    expect(parsed.wasGeneratedBy).toBeUndefined()
    expect(parsed.bundle).toBeUndefined()
  })

  it('deserializes valid PROV-JSON', () => {
    const input = JSON.stringify({
      prefix: { ex: 'http://example.org/' },
      entity: { 'ex:dataset': { type: 'Dataset' } },
      activity: { 'ex:training': { 'prov:startTime': '2026-05-15T00:00:00Z' } },
      agent: { 'ex:researcher': { type: 'Person' } },
      wasGeneratedBy: { '_:g1': { 'prov:entity': 'ex:model', 'prov:activity': 'ex:training' } },
      used: { '_:u1': { 'prov:activity': 'ex:training', 'prov:entity': 'ex:dataset' } },
      wasDerivedFrom: { '_:d1': { 'prov:generatedEntity': 'ex:model', 'prov:usedEntity': 'ex:dataset' } },
      wasAttributedTo: { '_:at1': { 'prov:entity': 'ex:model', 'prov:agent': 'ex:researcher' } },
      wasAssociatedWith: { '_:aw1': { 'prov:activity': 'ex:training', 'prov:agent': 'ex:researcher' } },
    })

    const doc = ProvDocument.deserialize(input)
    expect(doc.namespaces.get('ex')).toBe('http://example.org/')
    expect(doc.entities.size).toBe(1)
    expect(doc.getEntity('ex:dataset')!.getAttribute('type')).toBe('Dataset')
    expect(doc.activities.size).toBe(1)
    expect(doc.getActivity('ex:training')!.startTime).toBe('2026-05-15T00:00:00Z')
    expect(doc.agents.size).toBe(1)
    expect(doc.generations.size).toBe(1)
    expect(doc.usages.size).toBe(1)
    expect(doc.derivations.size).toBe(1)
    expect(doc.attributions.size).toBe(1)
    expect(doc.associations.size).toBe(1)
  })

  it('deserializes bundles', () => {
    const input = JSON.stringify({
      prefix: { ex: 'http://example.org/' },
      bundle: {
        'ex:b1': {
          entity: { 'ex:data': { type: 'File' } },
          wasGeneratedBy: { '_:g1': { 'prov:entity': 'ex:data', 'prov:activity': 'ex:upload' } },
        },
      },
    })

    const doc = ProvDocument.deserialize(input)
    expect(doc.bundles.size).toBe(1)
    const b = doc.bundles.get('ex:b1')!
    expect(b.entities.size).toBe(1)
    expect(b.getEntity('ex:data')!.getAttribute('type')).toBe('File')
    expect(b.generations.size).toBe(1)
  })

  it('rejects invalid JSON', () => {
    expect(() => ProvDocument.deserialize('not json')).toThrow('Invalid JSON')
  })

  it('rejects non-object JSON', () => {
    expect(() => ProvDocument.deserialize('"just a string"')).toThrow('must be a JSON object')
  })

  it('round-trips complex documents', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')

    doc.entity('ex:raw', { type: 'Dataset', 'ex:source': 'CommonCrawl' })
    doc.entity('ex:curated', { type: 'Dataset' })
    doc.entity('ex:model', { type: 'Model', 'ex:framework': 'PyTorch' })
    doc.activity('ex:curation', { startTime: '2026-05-01T00:00:00Z', endTime: '2026-05-10T00:00:00Z' })
    doc.activity('ex:training', { startTime: '2026-05-15T00:00:00Z' })
    doc.agent('ex:team', { type: 'Organization' })
    doc.agent('ex:provider', { type: 'Organization' })

    doc.wasGeneratedBy('ex:curated', 'ex:curation')
    doc.wasGeneratedBy('ex:model', 'ex:training')
    doc.used('ex:curation', 'ex:raw')
    doc.used('ex:training', 'ex:curated')
    doc.wasDerivedFrom('ex:curated', 'ex:raw')
    doc.wasDerivedFrom('ex:model', 'ex:curated')
    doc.wasAttributedTo('ex:raw', 'ex:provider')
    doc.wasAssociatedWith('ex:curation', 'ex:team')
    doc.wasAssociatedWith('ex:training', 'ex:team')

    // Serialize
    const json = doc.serialize()

    // Deserialize
    const doc2 = ProvDocument.deserialize(json)

    // Verify structure preserved
    expect(doc2.namespaces.get('ex')).toBe('http://example.org/')
    expect(doc2.entities.size).toBe(3)
    expect(doc2.activities.size).toBe(2)
    expect(doc2.agents.size).toBe(2)
    expect(doc2.generations.size).toBe(2)
    expect(doc2.usages.size).toBe(2)
    expect(doc2.derivations.size).toBe(2)
    expect(doc2.attributions.size).toBe(1)
    expect(doc2.associations.size).toBe(2)

    // Verify attributes preserved
    expect(doc2.getEntity('ex:raw')!.getAttribute('ex:source')).toBe('CommonCrawl')
    expect(doc2.getEntity('ex:model')!.getAttribute('ex:framework')).toBe('PyTorch')
    expect(doc2.getActivity('ex:curation')!.startTime).toBe('2026-05-01T00:00:00Z')
    expect(doc2.getActivity('ex:curation')!.endTime).toBe('2026-05-10T00:00:00Z')

    // Re-serialize and compare (ignoring blank node IDs)
    const json2 = doc2.serialize()
    assertProvJsonEqual(json2, json)
  })

  it('round-trips with bundles', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    const b = doc.bundle('ex:provenance-record')
    b.entity('ex:data', { type: 'Dataset' })
    b.agent('ex:creator', { type: 'Person' })
    b.wasAttributedTo('ex:data', 'ex:creator')

    const json = doc.serialize()
    const doc2 = ProvDocument.deserialize(json)

    expect(doc2.bundles.size).toBe(1)
    const b2 = doc2.bundles.get('ex:provenance-record')!
    expect(b2.entities.size).toBe(1)
    expect(b2.agents.size).toBe(1)
    expect(b2.attributions.size).toBe(1)
  })

  it('produces compact JSON with pretty=false', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.entity('ex:thing')
    const compact = doc.serialize('prov-json', false)
    expect(compact).not.toContain('\n')
  })

  it('handles the ML training lineage demo scenario', () => {
    // This is the POC Demo 1 from the architecture spec
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.addPrefix('prov', 'http://www.w3.org/ns/prov#')

    doc.entity('ex:raw-dataset', { 'prov:type': 'Dataset', 'ex:source': 'CommonCrawl', 'ex:license': 'CC-BY-4.0' })
    doc.entity('ex:curated-dataset', { 'prov:type': 'Dataset', 'ex:method': 'dedup+filter' })
    doc.entity('ex:fine-tuned-model', { 'prov:type': 'Model', 'ex:framework': 'PyTorch', 'ex:parameters': '7B' })

    doc.activity('ex:data-curation', { startTime: '2026-05-01T09:00:00Z', endTime: '2026-05-10T18:00:00Z' })
    doc.activity('ex:training-run', { startTime: '2026-05-15T00:00:00Z', endTime: '2026-05-20T12:00:00Z' })

    doc.agent('ex:ml-team', { 'prov:type': 'Organization', 'ex:name': 'Datafund AI Lab' })
    doc.agent('ex:commoncrawl', { 'prov:type': 'Organization' })

    doc.wasGeneratedBy('ex:curated-dataset', 'ex:data-curation')
    doc.wasGeneratedBy('ex:fine-tuned-model', 'ex:training-run')
    doc.used('ex:data-curation', 'ex:raw-dataset')
    doc.used('ex:training-run', 'ex:curated-dataset')
    doc.wasDerivedFrom('ex:curated-dataset', 'ex:raw-dataset')
    doc.wasDerivedFrom('ex:fine-tuned-model', 'ex:curated-dataset')
    doc.wasAttributedTo('ex:raw-dataset', 'ex:commoncrawl')
    doc.wasAssociatedWith('ex:data-curation', 'ex:ml-team')
    doc.wasAssociatedWith('ex:training-run', 'ex:ml-team')

    const json = doc.serialize()
    const parsed = JSON.parse(json)

    // Verify W3C PROV-JSON structure
    expect(parsed.prefix.ex).toBe('http://example.org/')
    expect(parsed.entity['ex:raw-dataset']['ex:source']).toBe('CommonCrawl')
    expect(parsed.entity['ex:fine-tuned-model']['ex:framework']).toBe('PyTorch')
    expect(parsed.activity['ex:training-run']['prov:startTime']).toBe('2026-05-15T00:00:00Z')
    expect(parsed.agent['ex:ml-team']['ex:name']).toBe('Datafund AI Lab')
    expect(Object.values(parsed.wasGeneratedBy)).toHaveLength(2)
    expect(Object.values(parsed.wasDerivedFrom)).toHaveLength(2)
    expect(Object.values(parsed.wasAttributedTo)).toHaveLength(1)

    // Verify round-trip (ignoring blank node IDs)
    const doc2 = ProvDocument.deserialize(json)
    assertProvJsonEqual(doc2.serialize(), json)
  })

  it('serializes type arrays', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.entity('ex:thing', { type: ['Dataset', 'Collection'] })
    const parsed = JSON.parse(doc.serialize())
    expect(parsed.entity['ex:thing']['prov:type']).toEqual(['Dataset', 'Collection'])
  })

  it('preserves complex attribute types through round-trip', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.entity('ex:thing', {
      'ex:count': 42,
      'ex:active': true,
      'ex:tags': ['a', 'b'],
      'ex:meta': { nested: 'value' },
    })
    const json = doc.serialize()
    const doc2 = ProvDocument.deserialize(json)
    const e = doc2.getEntity('ex:thing')!
    expect(e.getAttribute('ex:count')).toBe(42)
    expect(e.getAttribute('ex:active')).toBe(true)
    expect(e.getAttribute('ex:tags')).toEqual(['a', 'b'])
    expect(e.getAttribute('ex:meta')).toEqual({ nested: 'value' })
  })

  it('serializes activity with only startTime', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.activity('ex:running', { startTime: '2026-05-15T00:00:00Z' })
    const parsed = JSON.parse(doc.serialize())
    expect(parsed.activity['ex:running']).toEqual({
      'prov:startTime': '2026-05-15T00:00:00Z',
    })
    expect(parsed.activity['ex:running']['prov:endTime']).toBeUndefined()
  })

  it('deserializes default namespace', () => {
    const input = JSON.stringify({
      prefix: { default: 'http://example.org/' },
    })
    const doc = ProvDocument.deserialize(input)
    expect(doc.defaultNamespace).toBe('http://example.org/')
  })

  it('deserializes relations with missing optional fields', () => {
    const input = JSON.stringify({
      prefix: { ex: 'http://example.org/' },
      wasDerivedFrom: {
        '_:d1': { 'prov:generatedEntity': 'ex:b', 'prov:usedEntity': 'ex:a' },
      },
      wasAssociatedWith: {
        '_:a1': { 'prov:activity': 'ex:act', 'prov:agent': 'ex:ag' },
      },
    })
    const doc = ProvDocument.deserialize(input)
    expect(doc.derivations.size).toBe(1)
    expect(doc.associations.size).toBe(1)
  })

  it('silently skips relations with missing required fields', () => {
    const input = JSON.stringify({
      prefix: { ex: 'http://example.org/' },
      wasGeneratedBy: {
        '_:g1': { 'prov:entity': 'ex:e' },  // missing prov:activity
        '_:g2': { 'prov:entity': 'ex:e2', 'prov:activity': 'ex:a2' },  // valid
      },
    })
    const doc = ProvDocument.deserialize(input)
    expect(doc.generations.size).toBe(1)
  })

  it('handles empty document round-trip', () => {
    const doc = new ProvDocument()
    const json = doc.serialize()
    const doc2 = ProvDocument.deserialize(json)
    expect(doc2.entities.size).toBe(0)
    expect(doc2.activities.size).toBe(0)
    expect(doc2.agents.size).toBe(0)
  })

  it('handles document with only namespaces', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    const json = doc.serialize()
    const doc2 = ProvDocument.deserialize(json)
    expect(doc2.namespaces.get('ex')).toBe('http://example.org/')
    expect(doc2.entities.size).toBe(0)
  })

  it('preserves multiple relations of same type', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.wasGeneratedBy('ex:a', 'ex:act1')
    doc.wasGeneratedBy('ex:b', 'ex:act1')
    doc.wasGeneratedBy('ex:c', 'ex:act2')
    const parsed = JSON.parse(doc.serialize())
    expect(Object.values(parsed.wasGeneratedBy)).toHaveLength(3)
  })

  it('handles derivation subtypes', () => {
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.wasDerivedFrom('ex:v2', 'ex:v1', { type: 'Revision' })
    const parsed = JSON.parse(doc.serialize())
    const rels = Object.values(parsed.wasDerivedFrom) as Record<string, unknown>[]
    expect(rels[0]['prov:type']).toBe('Revision')
  })
})
