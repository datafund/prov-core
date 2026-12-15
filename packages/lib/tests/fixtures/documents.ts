/**
 * The corpus: one document per construct the serializers can emit.
 *
 * Shared, so that the conformance tests and the invariant tests cover the same
 * ground. The attribute-qualification invariant must hold across the
 * whole serializer corpus, which is only meaningful if there is one corpus
 * rather than a set of documents each test invented for itself.
 *
 * Adding a fixture here adds it to every check that iterates the corpus.
 */

import { ProvDocument } from '../../src/model/index.js'

export interface Fixture {
  name: string
  doc: ProvDocument
}

function base(): ProvDocument {
  const doc = new ProvDocument()
  doc.addPrefix('ex', 'http://example.org/')
  doc.addPrefix('prov', 'http://www.w3.org/ns/prov#')
  return doc
}

export function corpus(): Fixture[] {
  const typedFields = base()
  typedFields.entity('ex:dataset', {
    type: 'Dataset',
    label: 'Quality-controlled dataset',
    location: 'ex:shelf',
  })
  typedFields.activity('ex:run', {
    label: 'Nightly run',
    startTime: '2026-08-01T00:00:00Z',
    endTime: '2026-08-01T01:00:00Z',
  })
  typedFields.agent('ex:team', { type: 'Organization', label: 'Curation team' })

  const relations = base()
  relations.entity('ex:raw')
  relations.entity('ex:clean')
  relations.activity('ex:curation', { startTime: '2026-08-01T00:00:00Z' })
  relations.activity('ex:intake')
  relations.agent('ex:curator', { type: 'Person' })
  relations.wasGeneratedBy('ex:clean', 'ex:curation', { time: '2026-08-01T00:30:00Z' })
  relations.used('ex:curation', 'ex:raw', { time: '2026-08-01T00:10:00Z' })
  relations.wasDerivedFrom('ex:clean', 'ex:raw', { type: 'Revision' })
  relations.wasAttributedTo('ex:clean', 'ex:curator')
  relations.wasAssociatedWith('ex:curation', 'ex:curator', { plan: 'ex:sop' })
  relations.actedOnBehalfOf('ex:curator', 'ex:team')
  relations.wasInformedBy('ex:curation', 'ex:intake')

  const derivationSubtypes = base()
  derivationSubtypes.wasDerivedFrom('ex:v2', 'ex:v1', { type: 'Revision' })
  derivationSubtypes.wasDerivedFrom('ex:quote', 'ex:source', { type: 'Quotation' })
  derivationSubtypes.wasDerivedFrom('ex:derived', 'ex:original', { type: 'PrimarySource' })

  const invalidation = base()
  invalidation.entity('ex:claim')
  invalidation.activity('ex:retraction')
  invalidation.wasInvalidatedBy('ex:claim', 'ex:retraction', { time: '2026-08-21T12:00:00Z' })

  const collections = base()
  collections.collection('ex:pack', { label: 'Release 3' })
  collections.emptyCollection('ex:nothing')
  collections.entity('ex:member-a')
  collections.entity('ex:member-b')
  collections.hadMember('ex:pack', 'ex:member-a')
  collections.hadMember('ex:pack', 'ex:member-b')

  const bundles = base()
  const bundle = bundles.bundle('ex:record')
  bundle.entity('ex:data', { type: 'Dataset', label: 'Bundled' })
  bundle.agent('ex:author', { type: 'Person' })
  bundle.wasAttributedTo('ex:data', 'ex:author')

  const customAttributes = base()
  customAttributes.entity('ex:thing', {
    'ex:size': '500GB',
    'ex:verified': true,
    'ex:count': 42,
  })

  const defaultNamespace = new ProvDocument()
  defaultNamespace.setDefaultNamespace('http://example.org/')
  defaultNamespace.entity('d', { label: 'Bare names are legal here', size: '500GB' })

  const everything = base()
  everything.entity('ex:clean', { type: 'ex:Dataset', label: 'Clean', 'ex:size': '1GB' })
  everything.entity('ex:raw')
  everything.activity('ex:curation', {
    startTime: '2026-08-01T00:00:00Z',
    endTime: '2026-08-02T00:00:00Z',
  })
  everything.agent('ex:team', { type: 'prov:Organization' })
  everything.wasGeneratedBy('ex:clean', 'ex:curation', { time: '2026-08-01T12:00:00Z' })
  everything.used('ex:curation', 'ex:raw', { time: '2026-08-01T06:00:00Z' })
  everything.wasDerivedFrom('ex:clean', 'ex:raw', { type: 'Revision' })
  everything.wasAttributedTo('ex:clean', 'ex:team')
  everything.wasAssociatedWith('ex:curation', 'ex:team', { plan: 'ex:sop' })
  everything.wasInvalidatedBy('ex:raw', 'ex:curation', { time: '2026-08-02T00:00:00Z' })
  everything.actedOnBehalfOf('ex:team', 'ex:org')
  everything.wasInformedBy('ex:curation', 'ex:intake')
  everything.collection('ex:pack')
  everything.hadMember('ex:pack', 'ex:clean')
  everything.bundle('ex:record').entity('ex:inner', { label: 'Inside' })

  return [
    { name: 'typed fields', doc: typedFields },
    { name: 'every relation', doc: relations },
    { name: 'derivation subtypes', doc: derivationSubtypes },
    { name: 'invalidation', doc: invalidation },
    { name: 'collections', doc: collections },
    { name: 'bundles', doc: bundles },
    { name: 'custom attributes', doc: customAttributes },
    { name: 'default namespace', doc: defaultNamespace },
    { name: 'everything at once', doc: everything },
  ]
}

/** The one fixture exercising every construct together */
export function everythingDocument(): ProvDocument {
  return corpus().find(f => f.name === 'everything at once')!.doc
}
