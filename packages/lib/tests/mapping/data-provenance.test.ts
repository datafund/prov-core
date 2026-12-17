import { describe, it, expect, beforeEach } from 'vitest'
import { ProvDocument, _resetBlankNodeCounter } from '../../src/model/index.js'
import {
  toProvDocument,
  chainToProvDocument,
  fromProvDocument,
} from '../../src/mapping/data-provenance.js'
import type { OnChainRecord, ProvenanceChain } from '../../src/mapping/data-provenance.js'

beforeEach(() => {
  _resetBlankNodeCounter()
})

const ZERO = '0x0000000000000000000000000000000000000000'

describe('toProvDocument — single record', () => {
  it('converts an anchor record to W3C PROV', () => {
    const record: OnChainRecord = {
      hash: '0xabc123',
      owner: '0x742d35Cc',
      timestamp: 1716537600, // 2024-05-24T12:00:00Z
      notary: ZERO,
      parents: [],
      swarmRef: 'bzz://def456',
    }

    const doc = toProvDocument(record)

    // Entity
    expect(doc.entities.size).toBe(1)
    const entity = doc.getEntity('dp:abc123')!
    expect(entity).toBeDefined()
    expect(entity.getAttribute('prov:type')).toBe('dp:AnchoredData')
    expect(entity.getAttribute('dp:storageRef')).toBe('bzz://def456')
    expect(entity.getAttribute('prov:generatedAtTime')).toBeDefined()

    // Agent
    expect(doc.agents.size).toBe(1)
    const agent = doc.getAgent('dp:0x742d35Cc')!
    expect(agent).toBeDefined()
    expect(agent.getAttribute('prov:type')).toBe('dp:WalletOwner')

    // Activity
    expect(doc.activities.size).toBe(1)

    // Relations
    expect(doc.generations.size).toBe(1)
    expect(doc.attributions.size).toBe(1)
    expect(doc.associations.size).toBe(1)
    expect(doc.delegations.size).toBe(0) // no notary

    // Validate
    expect(doc.validate().valid).toBe(true)
  })

  it('converts a transform record with parent', () => {
    const record: OnChainRecord = {
      hash: '0xdef789',
      owner: '0x742d35Cc',
      timestamp: 1716624000,
      notary: ZERO,
      parents: ['0xabc123'],
      description: 'Filtered and deduplicated',
    }

    const doc = toProvDocument(record)

    // Transformed entity
    const entity = doc.getEntity('dp:def789')!
    expect(entity.getAttribute('prov:type')).toBe('dp:TransformedData')

    // Parent entity (created as placeholder)
    expect(doc.getEntity('dp:abc123')).toBeDefined()

    // Derivation
    expect(doc.derivations.size).toBe(1)
    const deriv = [...doc.derivations.values()][0]
    expect(deriv.generatedEntity).toBe('dp:def789')
    expect(deriv.usedEntity).toBe('dp:abc123')

    // Usage
    expect(doc.usages.size).toBe(1)

    // Activity has description
    const activity = [...doc.activities.values()][0]
    expect(activity.getAttribute('dp:description')).toBe('Filtered and deduplicated')

    expect(doc.validate().valid).toBe(true)
  })

  it('includes notary as delegated agent', () => {
    const record: OnChainRecord = {
      hash: '0xabc123',
      owner: '0x742d35Cc',
      timestamp: 1716537600,
      notary: '0xNotary99',
      parents: [],
    }

    const doc = toProvDocument(record)

    // Notary agent
    expect(doc.agents.size).toBe(2)
    const notary = doc.getAgent('dp:0xNotary99')!
    expect(notary.getAttribute('prov:type')).toBe('dp:Notary')

    // Delegation
    expect(doc.delegations.size).toBe(1)
    const deleg = [...doc.delegations.values()][0]
    expect(deleg.delegate).toBe('dp:0xNotary99')
    expect(deleg.responsible).toBe('dp:0x742d35Cc')
  })

  it('includes custom metadata', () => {
    const record: OnChainRecord = {
      hash: '0xabc123',
      owner: '0x742d35Cc',
      timestamp: 1716537600,
      notary: ZERO,
      parents: [],
      metadata: { dataType: 'dataset', format: 'csv' },
    }

    const doc = toProvDocument(record)
    const entity = doc.getEntity('dp:abc123')!
    expect(entity.getAttribute('dp:dataType')).toBe('dataset')
    expect(entity.getAttribute('dp:format')).toBe('csv')
  })

  it('adds namespaces', () => {
    const record: OnChainRecord = {
      hash: '0xabc',
      owner: '0x123',
      timestamp: 1716537600,
      notary: ZERO,
      parents: [],
    }

    const doc = toProvDocument(record)
    expect(doc.namespaces.get('dp')).toBe('http://dataprovenance.app/ns/')
    expect(doc.namespaces.get('prov')).toBe('http://www.w3.org/ns/prov#')
  })

  it('serializes to valid PROV-JSON', () => {
    const record: OnChainRecord = {
      hash: '0xabc123',
      owner: '0x742d35Cc',
      timestamp: 1716537600,
      notary: ZERO,
      parents: [],
      swarmRef: 'bzz://def456',
    }

    const doc = toProvDocument(record)
    const json = doc.serialize()
    const parsed = JSON.parse(json)

    expect(parsed.prefix.dp).toBe('http://dataprovenance.app/ns/')
    expect(parsed.entity['dp:abc123']['dp:storageRef']).toBe('bzz://def456')
    expect(parsed.agent['dp:0x742d35Cc']['prov:type']).toBe('dp:WalletOwner')
  })
})

describe('chainToProvDocument — full chain', () => {
  it('converts a 3-record chain', () => {
    const chain: ProvenanceChain = {
      head: {
        hash: '0xCCC',
        owner: '0xOwner',
        timestamp: 1716710400,
        notary: ZERO,
        parents: ['0xBBB'],
        description: 'Final analysis',
      },
      records: [
        {
          hash: '0xCCC',
          owner: '0xOwner',
          timestamp: 1716710400,
          notary: ZERO,
          parents: ['0xBBB'],
          description: 'Final analysis',
        },
        {
          hash: '0xBBB',
          owner: '0xOwner',
          timestamp: 1716624000,
          notary: ZERO,
          parents: ['0xAAA'],
          description: 'Processed',
        },
        {
          hash: '0xAAA',
          owner: '0xOwner',
          timestamp: 1716537600,
          notary: ZERO,
          parents: [],
          swarmRef: 'bzz://original',
        },
      ],
    }

    const doc = chainToProvDocument(chain)

    // 3 entities
    expect(doc.entities.size).toBe(3)
    expect(doc.getEntity('dp:aaa')).toBeDefined()
    expect(doc.getEntity('dp:bbb')).toBeDefined()
    expect(doc.getEntity('dp:ccc')).toBeDefined()

    // Original is AnchoredData, others are TransformedData
    expect(doc.getEntity('dp:aaa')!.getAttribute('prov:type')).toBe('dp:AnchoredData')
    expect(doc.getEntity('dp:bbb')!.getAttribute('prov:type')).toBe('dp:TransformedData')
    expect(doc.getEntity('dp:ccc')!.getAttribute('prov:type')).toBe('dp:TransformedData')

    // Derivation chain
    expect(doc.derivations.size).toBe(2)
    const derivs = [...doc.derivations.values()]
    const derivPairs = derivs.map(d => [d.generatedEntity, d.usedEntity])
    expect(derivPairs).toContainEqual(['dp:bbb', 'dp:aaa'])
    expect(derivPairs).toContainEqual(['dp:ccc', 'dp:bbb'])

    // Swarm ref only on original
    expect(doc.getEntity('dp:aaa')!.getAttribute('dp:storageRef')).toBe('bzz://original')

    // Valid PROV
    expect(doc.validate().valid).toBe(true)
  })

  it('converts a single-record chain', () => {
    const record: OnChainRecord = {
      hash: '0xOnly',
      owner: '0xOwner',
      timestamp: 1716537600,
      notary: ZERO,
      parents: [],
    }
    const chain: ProvenanceChain = { head: record, records: [record] }

    const doc = chainToProvDocument(chain)
    expect(doc.entities.size).toBe(1)
    expect(doc.derivations.size).toBe(0)
    expect(doc.validate().valid).toBe(true)
  })

  it('handles merge transform (multiple parents)', () => {
    const chain: ProvenanceChain = {
      head: {
        hash: '0xMerged',
        owner: '0xOwner',
        timestamp: 1716710400,
        notary: ZERO,
        parents: ['0xA', '0xB'],
        description: 'Merged datasets',
      },
      records: [
        {
          hash: '0xMerged',
          owner: '0xOwner',
          timestamp: 1716710400,
          notary: ZERO,
          parents: ['0xA', '0xB'],
          description: 'Merged datasets',
        },
        { hash: '0xA', owner: '0xOwner', timestamp: 1716537600, notary: ZERO, parents: [] },
        { hash: '0xB', owner: '0xOwner', timestamp: 1716537600, notary: ZERO, parents: [] },
      ],
    }

    const doc = chainToProvDocument(chain)

    expect(doc.entities.size).toBe(3)
    // Merged entity has 2 derivations
    const derivs = [...doc.derivations.values()].filter(d => d.generatedEntity === 'dp:merged')
    expect(derivs).toHaveLength(2)
    expect(derivs.map(d => d.usedEntity).sort()).toEqual(['dp:a', 'dp:b'])

    expect(doc.validate().valid).toBe(true)
  })
})

describe('fromProvDocument — reverse mapping', () => {
  it('extracts anchor record from PROV document', () => {
    const record: OnChainRecord = {
      hash: '0xabc123',
      owner: '0x742d35Cc',
      timestamp: 1716537600,
      notary: ZERO,
      parents: [],
      swarmRef: 'bzz://def456',
    }

    const doc = toProvDocument(record)
    const extracted = fromProvDocument(doc)

    // Should find the main entity
    const main = extracted.find(r => r.hash === 'abc123')
    expect(main).toBeDefined()
    expect(main!.owner).toBe('0x742d35Cc')
    expect(main!.timestamp).toBeGreaterThan(0)
    expect(main!.parents).toEqual([])
    expect(main!.swarmRef).toBe('bzz://def456')
  })

  it('extracts transform record preserving derivation', () => {
    const chain: ProvenanceChain = {
      head: {
        hash: '0xNew',
        owner: '0xOwner',
        timestamp: 1716624000,
        notary: ZERO,
        parents: ['0xOld'],
        description: 'Filtered',
      },
      records: [
        {
          hash: '0xNew',
          owner: '0xOwner',
          timestamp: 1716624000,
          notary: ZERO,
          parents: ['0xOld'],
          description: 'Filtered',
        },
        { hash: '0xOld', owner: '0xOwner', timestamp: 1716537600, notary: ZERO, parents: [] },
      ],
    }

    const doc = chainToProvDocument(chain)
    const extracted = fromProvDocument(doc)

    const newRecord = extracted.find(r => r.hash === 'new')!
    expect(newRecord.parents).toContain('old')
    expect(newRecord.description).toBe('Filtered')
  })

  it('round-trips a simple record', () => {
    const original: OnChainRecord = {
      hash: '0xRoundTrip',
      owner: '0xOwner',
      timestamp: 1716537600,
      notary: ZERO,
      parents: [],
      swarmRef: 'bzz://roundtrip',
    }

    const doc = toProvDocument(original)
    const extracted = fromProvDocument(doc)
    const roundTripped = extracted.find(r => r.hash === 'roundtrip')!

    expect(roundTripped.owner).toBe(original.owner)
    expect(roundTripped.swarmRef).toBe(original.swarmRef)
    expect(roundTripped.parents).toEqual(original.parents)
    // Timestamp may differ slightly due to ISO conversion precision
    expect(roundTripped.timestamp).toBe(original.timestamp)
  })

  it('extracts multiple entities from a chain', () => {
    const chain: ProvenanceChain = {
      head: { hash: '0xC', owner: '0xOwner', timestamp: 1716710400, notary: ZERO, parents: ['0xB'] },
      records: [
        { hash: '0xC', owner: '0xOwner', timestamp: 1716710400, notary: ZERO, parents: ['0xB'] },
        { hash: '0xB', owner: '0xOwner', timestamp: 1716624000, notary: ZERO, parents: ['0xA'] },
        { hash: '0xA', owner: '0xOwner', timestamp: 1716537600, notary: ZERO, parents: [] },
      ],
    }

    const doc = chainToProvDocument(chain)
    const extracted = fromProvDocument(doc)

    expect(extracted).toHaveLength(3)
    expect(extracted.map(r => r.hash).sort()).toEqual(['a', 'b', 'c'])
  })

  it('handles document with no dp: prefix entities', () => {
    // A plain PROV document not created by toProvDocument
    const doc = new ProvDocument()
    doc.entity('ex:thing', { 'prov:generatedAtTime': '2026-05-24T00:00:00Z' })
    doc.agent('ex:user')
    doc.wasAttributedTo('ex:thing', 'ex:user')

    const extracted = fromProvDocument(doc)
    expect(extracted).toHaveLength(1)
    expect(extracted[0].hash).toBe('ex:thing') // no dp: prefix to strip
    expect(extracted[0].owner).toBe('ex:user')
  })
})

describe('serialization integration', () => {
  it('toProvDocument output serializes to valid PROV-JSON and round-trips', () => {
    const record: OnChainRecord = {
      hash: '0xSerialize',
      owner: '0xOwner',
      timestamp: 1716537600,
      notary: ZERO,
      parents: [],
      swarmRef: 'bzz://content',
    }

    const doc = toProvDocument(record)
    const json = doc.serialize()

    // Deserialize back
    const doc2 = ProvDocument.deserialize(json)
    expect(doc2.entities.size).toBe(1)
    expect(doc2.getEntity('dp:serialize')!.getAttribute('dp:storageRef')).toBe('bzz://content')
    expect(doc2.validate().valid).toBe(true)
  })
})
