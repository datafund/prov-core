import { describe, it, expect } from 'vitest'
import { ProvDocument } from '../../src/model/index.js'

function document(): ProvDocument {
  const doc = new ProvDocument()
  doc.addPrefix('ex', 'http://example.org/')
  return doc
}

describe('declared PROV-JSON prefixes', () => {
  it.each(['entity', 'activity', 'agent'] as const)('refuses an undeclared %s id', (kind) => {
    const doc = document()
    doc[kind]('missing:record')
    expect(() => doc.serialize()).toThrow(/prefix "missing".*addPrefix/s)
  })

  it('refuses an undeclared attribute prefix, even with a default namespace', () => {
    const doc = document()
    doc.setDefaultNamespace('http://default.example/')
    doc.entity('ex:e', { 'missing:size': 1 })
    expect(() => doc.serialize()).toThrow(/missing:size.*prefix "missing".*addPrefix/s)
  })

  it('checks relation identifiers and references', () => {
    const doc = ProvDocument.deserialize(JSON.stringify({
      prefix: { ex: 'http://example.org/' },
      entity: { 'ex:e': {} },
      activity: { 'ex:a': {} },
      wasGeneratedBy: { 'missing:g': { 'prov:entity': 'ex:e', 'prov:activity': 'ex:a' } },
    }))
    expect(() => doc.serialize()).toThrow(/missing:g.*prefix "missing"/s)
    const reference = document()
    reference.entity('ex:e')
    reference.wasGeneratedBy('ex:e', 'missing:a')
    expect(() => reference.serialize()).toThrow(/missing:a.*prefix "missing"/s)
  })

  it('checks bundle identifiers using inherited and bundle-local prefixes', () => {
    const doc = document()
    const bundle = doc.bundle('missing:b')
    expect(() => doc.serialize()).toThrow(/missing:b.*prefix "missing"/s)
    bundle.addPrefix('missing', 'http://bundle.example/')
    expect(() => doc.serialize()).not.toThrow()
  })

  it('inherits parent prefixes and accepts bundle-local prefixes without leaking them', () => {
    const doc = document()
    const bundle = doc.bundle('ex:b')
    bundle.addPrefix('local', 'http://bundle.example/')
    bundle.entity('local:e', { 'ex:note': 'literal:without-a-namespace' })
    bundle.wasGeneratedBy('local:e', 'ex:a')
    expect(() => doc.serialize()).not.toThrow()
    doc.entity('local:outside')
    expect(() => doc.serialize()).toThrow(/local:outside.*prefix "local"/s)
  })

  it('does not let one bundle declare names in a sibling', () => {
    const doc = document()
    doc.bundle('ex:first').addPrefix('local', 'http://bundle.example/')
    doc.bundle('ex:second').entity('local:e')
    expect(() => doc.serialize()).toThrow(/local:e.*prefix "local"/s)
  })

  it('accepts built-in prefixes and generated blank relation identifiers', () => {
    const doc = document()
    doc.entity('ex:e', { 'xsd:custom': 'literal:unchanged', 'prov:entity': 'literal:also-unchanged', label: 'name' })
    doc.activity('ex:a')
    doc.wasGeneratedBy('ex:e', 'ex:a')
    expect(() => doc.serialize()).not.toThrow()
  })
})


describe('relation reference positions', () => {
  it('checks the association plan under its emitted prov:hadPlan key', () => {
    const doc = document()
    doc.wasAssociatedWith('ex:a', 'ex:person', { plan: 'missing:plan' })
    expect(() => doc.serialize()).toThrow(/missing:plan.*prefix "missing"/s)
  })
})
