import { describe, expect, it } from 'vitest'
import { ProvDocument } from '../../src/model/index.js'
import { fromProvDocument } from '../../src/mapping/data-provenance.js'

function documentWith(attributes: Record<string, unknown>): ProvDocument {
  return ProvDocument.deserialize(JSON.stringify({
    prefix: { dp: 'https://dataprovenance.app/ns#' },
    entity: { 'dp:abc': { 'prov:generatedAtTime': '2026-01-01T00:00:00Z', ...attributes } },
  }), 'prov-json')
}

describe('fromProvDocument storage references', () => {
  for (const attribute of ['dp:storageRef', 'prov:atLocation']) {
    it.each(['abc', 'bzz://abc', ''])(`preserves a plain ${attribute}: %j`, (value) => {
      expect(fromProvDocument(documentWith({ [attribute]: value }))[0].swarmRef).toBe(value)
    })

    it(`unwraps a typed ${attribute} without changing the document`, () => {
      const literal = { $: 'abc', type: 'xsd:anyURI' }
      const doc = documentWith({ [attribute]: literal })
      expect(fromProvDocument(doc)[0].swarmRef).toBe('abc')
      expect(doc.getEntity('dp:abc')!.getAttribute(attribute)).toEqual(literal)
    })

    it.each([42, false, [], {}, { $: 42, type: 'xsd:anyURI' }, { $: {} }])(
      `rejects a non-string ${attribute}: %j`, (value) => {
        expect(() => fromProvDocument(documentWith({ [attribute]: value })))
          .toThrow(/storage reference.*dp:abc.*string/i)
      },
    )
  }

  it('leaves absent references undefined', () => {
    expect(fromProvDocument(documentWith({}))[0].swarmRef).toBeUndefined()
  })

  it.each([undefined, null])('falls back when storageRef is %j', (value) => {
    expect(fromProvDocument(documentWith({ 'dp:storageRef': value, 'prov:atLocation': 'fallback' }))[0].swarmRef)
      .toBe('fallback')
  })

  it.each(['preferred', { $: 'preferred', type: 'xsd:anyURI' }])('prefers storageRef: %j', (value) => {
    expect(fromProvDocument(documentWith({ 'dp:storageRef': value, 'prov:atLocation': 'fallback' }))[0].swarmRef)
      .toBe('preferred')
  })

  it('rejects an invalid preferred reference even when a fallback exists', () => {
    expect(() => fromProvDocument(documentWith({ 'dp:storageRef': 42, 'prov:atLocation': 'fallback' })))
      .toThrow(/storage reference.*dp:abc.*string/i)
  })
})
