import { describe, it, expect } from 'vitest'
import { ProvDocument } from '../../src/model/index.js'
import { corpus } from '../fixtures/documents.js'

/**
 * Every attribute name a document emits has to mean something.
 *
 * PROV-JSON permits unprefixed names, but they bind to the default namespace.
 * Emit one without declaring that namespace and it resolves to nothing: the
 * reference implementation refuses the document, and a lenient reader gets an
 * attribute with no semantics attached.
 */

/** Every attribute key on every element of a serialized document, bundles included */
function elementAttributeKeys(json: string): string[] {
  const parsed = JSON.parse(json)
  const keys: string[] = []
  const collect = (body: Record<string, Record<string, Record<string, unknown>>>) => {
    for (const section of ['entity', 'activity', 'agent']) {
      for (const attrs of Object.values(body[section] ?? {})) {
        keys.push(...Object.keys(attrs))
      }
    }
  }
  collect(parsed)
  for (const bundle of Object.values(parsed.bundle ?? {})) {
    collect(bundle as Record<string, Record<string, Record<string, unknown>>>)
  }
  return keys
}

describe('attribute qualification', () => {
  describe('the invariant', () => {
    it('holds for every element attribute across a document using everything', () => {
      // One assertion standing in for every field anyone adds later: a key is
      // prefixed, or the document says what bare names mean.
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.entity('ex:dataset', { type: 'Dataset', label: 'A', location: 'ex:here', 'ex:size': '1GB' })
      doc.activity('ex:run', { startTime: '2026-08-01T00:00:00Z', endTime: '2026-08-02T00:00:00Z', label: 'B' })
      doc.agent('ex:who', { type: 'Person', label: 'C', 'ex:email': 'c@example.org' })
      doc.collection('ex:pack', { label: 'D' })
      const bundle = doc.bundle('ex:record')
      bundle.entity('ex:inner', { label: 'E', type: 'Dataset' })

      const unqualified = elementAttributeKeys(doc.serialize()).filter(key => !key.includes(':'))
      expect(unqualified).toEqual([])
    })

    it.each(corpus().map(f => f.name))('holds for the %s fixture', (name) => {
      // #16 asks for the invariant across the whole corpus, which only means
      // something if there is one corpus. Adding a fixture in
      // tests/fixtures/documents.ts adds it here.
      const fixture = corpus().find(f => f.name === name)!
      const hasDefault = fixture.doc.defaultNamespace !== undefined

      const unqualified = elementAttributeKeys(fixture.doc.serialize()).filter(k => !k.includes(':'))
      if (hasDefault) {
        expect(JSON.parse(fixture.doc.serialize()).prefix.default).toBeDefined()
      } else {
        expect(unqualified, `${name} emits unresolvable names`).toEqual([])
      }
    })

    it('allows bare names once a default namespace says what they mean', () => {
      const doc = new ProvDocument()
      doc.setDefaultNamespace('http://example.org/')
      doc.entity('d', { size: '500GB' })

      const parsed = JSON.parse(doc.serialize())
      expect(parsed.prefix.default).toBe('http://example.org/')
      expect(parsed.entity.d).toEqual({ size: '500GB' })
    })

    it('round-trips the default namespace', () => {
      // It was settable and readable but never written out, so it did not survive.
      const doc = new ProvDocument()
      doc.setDefaultNamespace('http://example.org/')
      doc.entity('d', { size: '500GB' })

      const reloaded = ProvDocument.deserialize(doc.serialize())
      expect(reloaded.defaultNamespace).toBe('http://example.org/')
      expect(reloaded.getEntity('d')!.getAttribute('size')).toBe('500GB')
    })
  })

  describe('the PROV-DM attributes', () => {
    it.each([
      ['type', 'prov:type', 'Dataset'],
      ['label', 'prov:label', 'A label'],
      ['location', 'prov:location', 'ex:somewhere'],
      ['role', 'prov:role', 'ex:curator'],
      ['value', 'prov:value', 'a value'],
    ])('writes %s as %s', (field, expectedKey, value) => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.entity('ex:e', { [field]: value })
      expect(JSON.parse(doc.serialize()).entity['ex:e']).toEqual({ [expectedKey]: value })
    })

    it.each([
      ['startTime', 'prov:startTime'],
      ['endTime', 'prov:endTime'],
    ])('writes %s as %s', (field, expectedKey) => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.activity('ex:a', { [field]: '2026-08-01T00:00:00Z' })
      expect(JSON.parse(doc.serialize()).activity['ex:a']).toEqual({
        [expectedKey]: '2026-08-01T00:00:00Z',
      })
    })

    it('qualifies the same way on entities, activities and agents', () => {
      // The bug came from three separate code paths for one rule. Elements and
      // relations diverging is what let it happen; so can the three elements.
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.entity('ex:e', { label: 'x', type: 'T' })
      doc.activity('ex:a', { label: 'x', type: 'T' })
      doc.agent('ex:g', { label: 'x', type: 'T' })

      const parsed = JSON.parse(doc.serialize())
      const expected = { 'prov:label': 'x', 'prov:type': 'T' }
      expect(parsed.entity['ex:e']).toEqual(expected)
      expect(parsed.activity['ex:a']).toEqual(expected)
      expect(parsed.agent['ex:g']).toEqual(expected)
    })

    it('qualifies elements and relations by the same rule', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.entity('ex:e', { type: 'Dataset' })
      doc.wasDerivedFrom('ex:e', 'ex:src', { type: 'Revision' })

      const parsed = JSON.parse(doc.serialize())
      const [derivation] = Object.values(parsed.wasDerivedFrom) as Record<string, unknown>[]
      expect(parsed.entity['ex:e']['prov:type']).toBe('Dataset')
      expect(derivation['prov:type']).toBe('Revision')
    })

    it('leaves an already-qualified key alone rather than prefixing it twice', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.entity('ex:e', { 'prov:label': 'direct', 'ex:license': 'CC-BY' })

      expect(JSON.parse(doc.serialize()).entity['ex:e']).toEqual({
        'prov:label': 'direct',
        'ex:license': 'CC-BY',
      })
    })

    it.each(['type', 'label', 'location'])('reads prov:%s back onto the typed field', (field) => {
      // Ingesting third-party PROV has to land on the model's fields, not leave
      // them as opaque prefixed keys the accessors cannot see.
      const input = JSON.stringify({
        prefix: { ex: 'http://example.org/' }, entity: { 'ex:e': { [`prov:${field}`]: 'v' } } })
      const entity = ProvDocument.deserialize(input).getEntity('ex:e')!

      expect(entity.getAttribute(field)).toBe('v')
      expect(entity.getAttribute(`prov:${field}`)).toBeUndefined()
    })

    it('reads a label back through the typed accessor', () => {
      const input = JSON.stringify({
        prefix: { ex: 'http://example.org/' }, entity: { 'ex:e': { 'prov:label': 'From elsewhere' } } })
      expect(ProvDocument.deserialize(input).getEntity('ex:e')!.label).toBe('From elsewhere')
    })
  })

  describe('refusing what cannot be written', () => {
    it('names the attribute, the element and the remedy', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.entity('ex:thing', { size: '500GB' })

      expect(() => doc.serialize()).toThrow(/Entity "ex:thing".*"size".*no namespace prefix/s)
      expect(() => doc.serialize()).toThrow(/setDefaultNamespace/)
    })

    it.each([
      ['Entity', (d: ProvDocument) => d.entity('ex:x', { oops: 1 })],
      ['Activity', (d: ProvDocument) => d.activity('ex:x', { oops: 1 })],
      ['Agent', (d: ProvDocument) => d.agent('ex:x', { oops: 1 })],
    ])('refuses on a %s too', (kind, add) => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      add(doc)
      expect(() => doc.serialize()).toThrow(new RegExp(`${kind} "ex:x"`))
    })

    it('refuses a bare name inside a bundle', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.bundle('ex:record').entity('ex:inner', { oops: 1 })
      expect(() => doc.serialize()).toThrow(/"oops"/)
    })

    it('refuses an attribute set twice under both its names', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.entity('ex:e', { label: 'one', 'prov:label': 'two' })

      expect(() => doc.serialize()).toThrow(/sets both "label" and "prov:label"/)
    })
  })

  describe('validate() agrees with the serializer', () => {
    it('reports an unresolvable name instead of calling the document valid', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.entity('ex:thing', { size: '500GB' })

      const result = doc.validate()
      expect(result.valid).toBe(false)
      const violation = result.violations.find(v => v.constraint === 'unresolvable-attribute-name')
      expect(violation).toBeDefined()
      expect(violation!.elements).toEqual(['ex:thing'])
      expect(violation!.message).toContain('setDefaultNamespace')
    })

    it('accepts the same document once a default namespace is declared', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.setDefaultNamespace('http://example.org/')
      doc.entity('ex:thing', { size: '500GB' })

      expect(doc.validate().valid).toBe(true)
    })

    it('does not flag the PROV-DM attributes or prefixed keys', () => {
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.entity('ex:e', { label: 'x', type: 'T', location: 'l', 'ex:custom': 1 })
      doc.activity('ex:a', { startTime: '2026-08-01T00:00:00Z' })

      expect(doc.validate().valid).toBe(true)
    })

    it('refuses exactly what the serializer refuses', () => {
      // The two disagreeing is how the original bug survived: valid() said yes
      // to a document the serializer then wrote in a form nothing would read.
      const doc = new ProvDocument()
      doc.addPrefix('ex', 'http://example.org/')
      doc.entity('ex:thing', { size: '500GB' })

      expect(doc.validate().valid).toBe(false)
      expect(() => doc.serialize()).toThrow()
    })
  })
})
