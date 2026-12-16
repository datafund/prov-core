import { describe, it, expect, beforeEach } from 'vitest'
import { ProvDocument, _resetBlankNodeCounter, _resetBundleBlankCounter } from '../../src/model/index.js'

beforeEach(() => {
  _resetBlankNodeCounter()
  _resetBundleBlankCounter()
})

/** Serialize, read back, and return the reloaded document. */
function roundTrip(doc: ProvDocument): ProvDocument {
  return ProvDocument.deserialize(doc.serialize())
}

/** The single relation of its kind in a document, for tests that write exactly one. */
function only<T>(relations: ReadonlyMap<string, T>): T {
  expect(relations.size).toBe(1)
  return [...relations.values()][0]
}

describe('relation round-trip fidelity', () => {
  describe('derivation subtypes', () => {
    it.each(['Revision', 'Quotation', 'PrimarySource'])('preserves a %s derivation', (subtype) => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.wasDerivedFrom('ex:v2', 'ex:v1', { type: subtype })

      expect(only(roundTrip(doc).derivations).type).toBe(subtype)
    })

    it('preserves a subtype outside the three PROV-DM defines', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.wasDerivedFrom('ex:summary', 'ex:source', { type: 'ex:Summarisation' })

      expect(only(roundTrip(doc).derivations).type).toBe('ex:Summarisation')
    })

    it('leaves a plain derivation without a subtype', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.wasDerivedFrom('ex:b', 'ex:a')

      expect(only(roundTrip(doc).derivations).type).toBeUndefined()
    })
  })

  describe('times', () => {
    it('preserves generation time', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.wasGeneratedBy('ex:data', 'ex:run', { time: '2026-08-21T09:00:00Z' })

      expect(only(roundTrip(doc).generations).time).toBe('2026-08-21T09:00:00Z')
    })

    it('preserves usage time', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.used('ex:run', 'ex:input', { time: '2026-08-21T08:30:00Z' })

      expect(only(roundTrip(doc).usages).time).toBe('2026-08-21T08:30:00Z')
    })
  })

  describe('optional relation fields', () => {
    it('preserves the plan on an association', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.wasAssociatedWith('ex:run', 'ex:operator', { plan: 'ex:recipe-v3' })

      expect(only(roundTrip(doc).associations).plan).toBe('ex:recipe-v3')
    })

    it('preserves the activity on a delegation', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.actedOnBehalfOf('ex:assistant', 'ex:researcher', { activity: 'ex:run' })

      expect(only(roundTrip(doc).delegations).activity).toBe('ex:run')
    })

    it('preserves the activity, generation and usage on a derivation', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.wasGeneratedBy('ex:out', 'ex:run', undefined, '_:g1')
      doc.used('ex:run', 'ex:in', undefined, '_:u1')
      doc.wasDerivedFrom('ex:out', 'ex:in', {
        activity: 'ex:run',
        generation: '_:g1',
        usage: '_:u1',
      })

      const derivation = only(roundTrip(doc).derivations)
      expect(derivation.activity).toBe('ex:run')
      expect(derivation.generation).toBe('_:g1')
      expect(derivation.usage).toBe('_:u1')
    })
  })

  describe('domain-specific attributes', () => {
    it('preserves attributes on every relation type', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.wasGeneratedBy('ex:data', 'ex:run', { 'ex:confidence': 0.92 })
      doc.used('ex:run', 'ex:input', { 'ex:mode': 'streaming' })
      doc.wasDerivedFrom('ex:data', 'ex:input', { 'ex:method': 'aggregate' })
      doc.wasAttributedTo('ex:data', 'ex:team', { 'ex:role': 'publisher' })
      doc.wasAssociatedWith('ex:run', 'ex:team', { 'ex:role': 'operator' })
      doc.actedOnBehalfOf('ex:bot', 'ex:team', { 'ex:scope': 'ingest' })
      doc.wasInformedBy('ex:run', 'ex:previous-run', { 'ex:trigger': 'schedule' })

      const reloaded = roundTrip(doc)
      expect(only(reloaded.generations)['ex:confidence']).toBe(0.92)
      expect(only(reloaded.usages)['ex:mode']).toBe('streaming')
      expect(only(reloaded.derivations)['ex:method']).toBe('aggregate')
      expect(only(reloaded.attributions)['ex:role']).toBe('publisher')
      expect(only(reloaded.associations)['ex:role']).toBe('operator')
      expect(only(reloaded.delegations)['ex:scope']).toBe('ingest')
      expect(only(reloaded.communications)['ex:trigger']).toBe('schedule')
    })

    it('preserves non-string attribute values', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.wasGeneratedBy('ex:data', 'ex:run', {
        'ex:count': 42,
        'ex:verified': true,
        'ex:tags': ['a', 'b'],
        'ex:nested': { unit: 'kg' },
      })

      const generation = only(roundTrip(doc).generations)
      expect(generation['ex:count']).toBe(42)
      expect(generation['ex:verified']).toBe(true)
      expect(generation['ex:tags']).toEqual(['a', 'b'])
      expect(generation['ex:nested']).toEqual({ unit: 'kg' })
    })
  })

  describe('relation identifiers', () => {
    it('keeps the identifiers a document was written with', () => {
      const input = JSON.stringify({
        prefix: { ex: 'http://example.org/' },
        wasGeneratedBy: { '_:g1': { 'prov:entity': 'ex:out', 'prov:activity': 'ex:run' } },
        used: { '_:u1': { 'prov:activity': 'ex:run', 'prov:entity': 'ex:in' } },
      })

      const doc = ProvDocument.deserialize(input)
      expect([...doc.generations.keys()]).toEqual(['_:g1'])
      expect([...doc.usages.keys()]).toEqual(['_:u1'])
    })

    it('keeps a derivation pointing at the same generation after a round trip', () => {
      const input = JSON.stringify({
        prefix: { ex: 'http://example.org/' },
        wasGeneratedBy: { '_:g1': { 'prov:entity': 'ex:out', 'prov:activity': 'ex:run' } },
        wasDerivedFrom: {
          '_:d1': {
            'prov:generatedEntity': 'ex:out',
            'prov:usedEntity': 'ex:in',
            'prov:generation': '_:g1',
          },
        },
      })

      const doc = ProvDocument.deserialize(input)
      const generationId = only(doc.derivations).generation!
      expect(doc.generations.has(generationId)).toBe(true)
    })

    it('does not reuse a read-back identifier for a newly added relation', () => {
      // A fresh process starts its counter at _:id1, which is exactly what this
      // document already uses — the new relation must not overwrite it.
      const doc = ProvDocument.deserialize(JSON.stringify({
        prefix: { ex: 'http://example.org/' },
        wasGeneratedBy: { '_:id1': { 'prov:entity': 'ex:out', 'prov:activity': 'ex:run' } },
      }))

      doc.wasGeneratedBy('ex:other', 'ex:run')

      expect(doc.generations.size).toBe(2)
      expect(doc.generations.get('_:id1')!.entity).toBe('ex:out')
    })
  })

  describe('invalidation', () => {
    it('writes wasInvalidatedBy in PROV-JSON form', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.wasInvalidatedBy('ex:claim', 'ex:retraction', { time: '2026-08-21T12:00:00Z' }, '_:i1')

      const parsed = JSON.parse(doc.serialize())
      expect(parsed.wasInvalidatedBy['_:i1']).toEqual({
        'prov:entity': 'ex:claim',
        'prov:activity': 'ex:retraction',
        'prov:time': '2026-08-21T12:00:00Z',
      })
    })

    it('reads an invalidation back with its time and attributes', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.wasInvalidatedBy('ex:claim', 'ex:retraction', {
        time: '2026-08-21T12:00:00Z',
        'ex:reason': 'superseded',
      })

      const invalidation = only(roundTrip(doc).invalidations)
      expect(invalidation.entity).toBe('ex:claim')
      expect(invalidation.activity).toBe('ex:retraction')
      expect(invalidation.time).toBe('2026-08-21T12:00:00Z')
      expect(invalidation['ex:reason']).toBe('superseded')
    })

    it('reads an invalidation back inside a bundle', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      const bundle = doc.bundle('ex:record')
      bundle.wasInvalidatedBy('ex:claim', 'ex:retraction', { time: '2026-08-21T12:00:00Z' })

      const reloaded = roundTrip(doc).bundles.get('ex:record')!
      expect(only(reloaded.invalidations).time).toBe('2026-08-21T12:00:00Z')
    })

    it('keeps a withdrawn entity distinguishable from an absent one', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.entity('ex:withdrawn')
      doc.entity('ex:current')
      doc.wasInvalidatedBy('ex:withdrawn', 'ex:retraction')

      const reloaded = roundTrip(doc)
      expect(reloaded.getInvalidation('ex:withdrawn')).toBeDefined()
      expect(reloaded.getInvalidation('ex:current')).toBeUndefined()
    })
  })

  describe('collections', () => {
    it('writes hadMember in PROV-JSON form', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.hadMember('ex:pack', 'ex:item', undefined, '_:m1')

      const parsed = JSON.parse(doc.serialize())
      expect(parsed.hadMember['_:m1']).toEqual({
        'prov:collection': 'ex:pack',
        'prov:entity': 'ex:item',
      })
    })

    it('writes the collection type on the entity', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.collection('ex:pack')
      doc.emptyCollection('ex:nothing')

      const parsed = JSON.parse(doc.serialize())
      expect(parsed.entity['ex:pack']).toEqual({ 'prov:type': 'prov:Collection' })
      expect(parsed.entity['ex:nothing']).toEqual({ 'prov:type': 'prov:EmptyCollection' })
    })

    it('reads a collection and its members back', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.collection('ex:pack', { label: 'Release 3' })
      doc.hadMember('ex:pack', 'ex:a')
      doc.hadMember('ex:pack', 'ex:b')

      const reloaded = roundTrip(doc)
      expect(reloaded.getEntity('ex:pack')!.isCollection).toBe(true)
      expect(reloaded.getEntity('ex:pack')!.getAttribute('label')).toBe('Release 3')
      expect(reloaded.getMembers('ex:pack')).toEqual(['ex:a', 'ex:b'])
    })

    it('reads an empty collection back as empty', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.emptyCollection('ex:nothing')

      const reloaded = roundTrip(doc)
      expect(reloaded.getEntity('ex:nothing')!.hasType('prov:EmptyCollection')).toBe(true)
      expect(reloaded.getMembers('ex:nothing')).toEqual([])
    })

    it('keeps attributes on a membership', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.hadMember('ex:pack', 'ex:item', { 'ex:position': 3 })

      expect(only(roundTrip(doc).memberships)['ex:position']).toBe(3)
    })

    it('reads memberships back inside a bundle', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      const bundle = doc.bundle('ex:record')
      bundle.collection('ex:pack')
      bundle.hadMember('ex:pack', 'ex:item')

      const reloaded = roundTrip(doc).bundles.get('ex:record')!
      expect(reloaded.getMembers('ex:pack')).toEqual(['ex:item'])
      expect(reloaded.getEntity('ex:pack')!.isCollection).toBe(true)
    })

    it('keeps nesting intact', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.collection('ex:outer')
      doc.collection('ex:inner')
      doc.hadMember('ex:outer', 'ex:inner')
      doc.hadMember('ex:inner', 'ex:leaf')

      const reloaded = roundTrip(doc)
      expect(reloaded.getMembers('ex:outer')).toEqual(['ex:inner'])
      expect(reloaded.getMembers('ex:inner')).toEqual(['ex:leaf'])
    })
  })

  describe('whole documents', () => {
    it('re-serializes to exactly the same PROV-JSON', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.entity('ex:raw', { 'prov:type': 'Dataset' })
      doc.entity('ex:clean', { 'prov:type': 'Dataset' })
      doc.activity('ex:curation', { startTime: '2026-08-01T00:00:00Z', endTime: '2026-08-02T00:00:00Z' })
      doc.agent('ex:team', { 'prov:type': 'Organization' })

      doc.wasGeneratedBy('ex:clean', 'ex:curation', { time: '2026-08-02T00:00:00Z' }, '_:g1')
      doc.wasInvalidatedBy('ex:raw', 'ex:curation', { time: '2026-08-02T00:00:00Z' }, '_:i1')
      doc.used('ex:curation', 'ex:raw', { time: '2026-08-01T06:00:00Z' }, '_:u1')
      doc.wasDerivedFrom('ex:clean', 'ex:raw', {
        type: 'Revision',
        activity: 'ex:curation',
        generation: '_:g1',
        usage: '_:u1',
        'ex:method': 'dedupe',
      }, '_:d1')
      doc.wasAssociatedWith('ex:curation', 'ex:team', { plan: 'ex:sop-7' }, '_:a1')
      doc.wasAttributedTo('ex:clean', 'ex:team', undefined, '_:at1')
      doc.actedOnBehalfOf('ex:bot', 'ex:team', { activity: 'ex:curation' }, '_:del1')
      doc.wasInformedBy('ex:curation', 'ex:intake', undefined, '_:c1')
      doc.collection('ex:release')
      doc.hadMember('ex:release', 'ex:clean', { 'ex:position': 1 }, '_:m1')

      const json = doc.serialize()
      const again = roundTrip(doc).serialize()

      expect(JSON.parse(again)).toEqual(JSON.parse(json))
    })

    it('preserves relation detail inside bundles', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      const bundle = doc.bundle('ex:record')
      bundle.entity('ex:data')
      bundle.wasGeneratedBy('ex:data', 'ex:run', { time: '2026-08-21T10:00:00Z' })
      bundle.wasDerivedFrom('ex:data', 'ex:source', { type: 'PrimarySource' })
      bundle.wasAssociatedWith('ex:run', 'ex:agent', { plan: 'ex:plan-1', 'ex:role': 'curator' })

      const reloaded = roundTrip(doc).bundles.get('ex:record')!
      expect(only(reloaded.generations).time).toBe('2026-08-21T10:00:00Z')
      expect(only(reloaded.derivations).type).toBe('PrimarySource')
      expect(only(reloaded.associations).plan).toBe('ex:plan-1')
      expect(only(reloaded.associations)['ex:role']).toBe('curator')
    })
  })
})
