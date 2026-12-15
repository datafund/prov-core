/**
 * Integration test: Demo 1, a developer using the library directly.
 *
 * Validates the complete developer flow:
 *   construct → validate → serialize → deserialize → verify round-trip
 *
 * The scenario is an ML training lineage: a raw dataset is curated, the curated
 * dataset trains a model, and a team and a data provider are the agents.
 * docs/demos.md walks through the same flow.
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { ProvDocument, _resetBlankNodeCounter } from '../../src/model/index.js'

beforeEach(() => {
  _resetBlankNodeCounter()
})

describe('POC Demo 1: Developer Library Usage', () => {
  it('runs the full ML training lineage demo', () => {
    // 1. Construct a provenance record
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.addPrefix('prov', 'http://www.w3.org/ns/prov#')

    const rawData = doc.entity('ex:raw-dataset', {
      'prov:type': 'Dataset',
      'ex:source': 'CommonCrawl',
      'ex:license': 'CC-BY-4.0',
      'ex:size': '500GB',
    })

    const curatedData = doc.entity('ex:curated-dataset', {
      'prov:type': 'Dataset',
      'ex:method': 'dedup+filter',
      'ex:size': '120GB',
    })

    const model = doc.entity('ex:fine-tuned-model', {
      'prov:type': 'Model',
      'ex:framework': 'PyTorch',
      'ex:parameters': '7B',
    })

    const curation = doc.activity('ex:data-curation', {
      startTime: '2026-05-01T09:00:00Z',
      endTime: '2026-05-10T18:00:00Z',
    })

    const training = doc.activity('ex:training-run', {
      startTime: '2026-05-15T00:00:00Z',
      endTime: '2026-05-20T12:00:00Z',
      'ex:epochs': 3,
      'ex:gpu': 'A100x8',
    })

    const team = doc.agent('ex:ml-team', {
      'prov:type': 'Organization',
      'ex:name': 'Datafund AI Lab',
    })

    const dataProvider = doc.agent('ex:commoncrawl', {
      'prov:type': 'Organization',
    })

    // Record relationships
    doc.wasGeneratedBy(curatedData, curation)
    doc.wasGeneratedBy(model, training)
    doc.used(curation, rawData)
    doc.used(training, curatedData)
    doc.wasDerivedFrom(curatedData, rawData)
    doc.wasDerivedFrom(model, curatedData)
    doc.wasAttributedTo(rawData, dataProvider)
    doc.wasAssociatedWith(curation, team)
    doc.wasAssociatedWith(training, team)

    // 2. Validate against PROV-CONSTRAINTS
    const result = doc.validate()
    expect(result.valid).toBe(true)
    expect(result.violations).toEqual([])
    expect(result.stats).toEqual({
      entities: 3,
      activities: 2,
      agents: 2,
      relations: 9,
    })

    // 3. Serialize to W3C PROV-JSON
    const provJson = doc.serialize('prov-json')
    const parsed = JSON.parse(provJson)

    // Verify it's valid W3C PROV-JSON structure
    expect(parsed.prefix).toBeDefined()
    expect(parsed.prefix.ex).toBe('http://example.org/')
    expect(parsed.entity).toBeDefined()
    expect(Object.keys(parsed.entity)).toHaveLength(3)
    expect(parsed.activity).toBeDefined()
    expect(Object.keys(parsed.activity)).toHaveLength(2)
    expect(parsed.agent).toBeDefined()
    expect(Object.keys(parsed.agent)).toHaveLength(2)
    expect(parsed.wasGeneratedBy).toBeDefined()
    expect(parsed.used).toBeDefined()
    expect(parsed.wasDerivedFrom).toBeDefined()
    expect(parsed.wasAttributedTo).toBeDefined()
    expect(parsed.wasAssociatedWith).toBeDefined()

    // Verify specific content
    expect(parsed.entity['ex:raw-dataset']['ex:source']).toBe('CommonCrawl')
    expect(parsed.entity['ex:fine-tuned-model']['ex:framework']).toBe('PyTorch')
    expect(parsed.activity['ex:training-run']['prov:startTime']).toBe('2026-05-15T00:00:00Z')
    expect(parsed.activity['ex:training-run']['ex:epochs']).toBe(3)
    expect(parsed.agent['ex:ml-team']['ex:name']).toBe('Datafund AI Lab')

    // 4. Deserialize back and verify round-trip
    const doc2 = ProvDocument.deserialize(provJson)
    expect(doc2.validate().valid).toBe(true)
    expect(doc2.entities.size).toBe(3)
    expect(doc2.activities.size).toBe(2)
    expect(doc2.agents.size).toBe(2)
    expect(doc2.generations.size).toBe(2)
    expect(doc2.usages.size).toBe(2)
    expect(doc2.derivations.size).toBe(2)
    expect(doc2.attributions.size).toBe(1)
    expect(doc2.associations.size).toBe(2)

    // Verify attribute preservation
    expect(doc2.getEntity('ex:raw-dataset')!.getAttribute('ex:source')).toBe('CommonCrawl')
    expect(doc2.getEntity('ex:fine-tuned-model')!.getAttribute('ex:parameters')).toBe('7B')
    expect(doc2.getActivity('ex:training-run')!.startTime).toBe('2026-05-15T00:00:00Z')
    expect(doc2.getActivity('ex:training-run')!.getAttribute('ex:epochs')).toBe(3)
  })

  it('detects invalid provenance (cycle)', () => {
    const doc = new ProvDocument()
    doc.entity('ex:a')
    doc.entity('ex:b')
    doc.wasDerivedFrom('ex:a', 'ex:b')
    doc.wasDerivedFrom('ex:b', 'ex:a')

    const result = doc.validate()
    expect(result.valid).toBe(false)
    expect(result.violations.length).toBeGreaterThan(0)
    expect(result.violations[0].message).toContain('cycle')
  })

  it('detects invalid provenance (bad timestamps)', () => {
    const doc = new ProvDocument()
    doc.entity('ex:output')
    doc.activity('ex:process', {
      startTime: '2026-05-20T00:00:00Z',
      endTime: '2026-05-15T00:00:00Z',
    })
    doc.wasGeneratedBy('ex:output', 'ex:process')

    const result = doc.validate()
    expect(result.valid).toBe(false)
    expect(result.violations[0].constraint).toBe('activity-ordering')
  })

  it('produces output compatible with W3C PROV-JSON spec', () => {
    // Minimal W3C example: entity attributed to agent
    const doc = new ProvDocument()
    doc.addPrefix('ex', 'http://example.org/')
    doc.entity('ex:article', { 'prov:type': 'Document' })
    doc.agent('ex:derek', { 'prov:type': 'Person' })
    doc.wasAttributedTo('ex:article', 'ex:derek')

    const json = doc.serialize()
    const parsed = JSON.parse(json)

    // Should match W3C PROV-JSON structure
    expect(parsed).toHaveProperty('prefix')
    expect(parsed).toHaveProperty('entity')
    expect(parsed).toHaveProperty('agent')
    expect(parsed).toHaveProperty('wasAttributedTo')
    expect(parsed.entity['ex:article']['prov:type']).toBe('Document')

    // Attribution should reference by prov: prefixed keys
    const attrs = Object.values(parsed.wasAttributedTo) as Record<string, unknown>[]
    expect(attrs[0]['prov:entity']).toBe('ex:article')
    expect(attrs[0]['prov:agent']).toBe('ex:derek')
  })
})

describe('POC Demo 3: Bridge — On-Chain to W3C PROV (structure only)', () => {
  it('can represent an on-chain anchor as W3C PROV', () => {
    // Build by hand the structure that toProvDocument() writes
    const doc = new ProvDocument()
    doc.addPrefix('dp', 'http://dataprovenance.app/ns/')
    doc.addPrefix('prov', 'http://www.w3.org/ns/prov#')

    // Entity for the anchored data
    doc.entity('dp:0xabc123', {
      'prov:type': 'dp:AnchoredData',
      'dp:storageRef': 'bzz://def456',
      'prov:generatedAtTime': '2026-05-20T10:00:00Z',
    })

    // Agent for the data owner
    doc.agent('dp:0x742d35Cc', {
      'prov:type': 'dp:WalletOwner',
    })

    // Activity for the anchoring
    doc.activity('dp:anchor-0xabc123', {
      'prov:type': 'dp:AnchorActivity',
      startTime: '2026-05-20T10:00:00Z',
      endTime: '2026-05-20T10:00:00Z',
    })

    // Relations
    doc.wasGeneratedBy('dp:0xabc123', 'dp:anchor-0xabc123')
    doc.wasAttributedTo('dp:0xabc123', 'dp:0x742d35Cc')
    doc.wasAssociatedWith('dp:anchor-0xabc123', 'dp:0x742d35Cc')

    // Valid W3C PROV
    const result = doc.validate()
    expect(result.valid).toBe(true)

    // Serializes to standard PROV-JSON
    const json = doc.serialize()
    const parsed = JSON.parse(json)
    expect(parsed.entity['dp:0xabc123']['dp:storageRef']).toBe('bzz://def456')
    expect(parsed.agent['dp:0x742d35Cc']['prov:type']).toBe('dp:WalletOwner')
  })

  it('can represent a transformation chain as W3C PROV', () => {
    const doc = new ProvDocument()

    // Original data
    doc.entity('dp:original', { 'prov:generatedAtTime': '2026-05-18T00:00:00Z' })
    // Transformed data
    doc.entity('dp:transformed', { 'prov:generatedAtTime': '2026-05-20T00:00:00Z' })
    // Transform activity
    doc.activity('dp:transform', {
      startTime: '2026-05-20T00:00:00Z',
      'dp:description': 'Filtered and deduplicated',
    })
    // Owner
    doc.agent('dp:owner')

    doc.wasDerivedFrom('dp:transformed', 'dp:original')
    doc.wasGeneratedBy('dp:transformed', 'dp:transform')
    doc.used('dp:transform', 'dp:original')
    doc.wasAssociatedWith('dp:transform', 'dp:owner')

    const result = doc.validate()
    expect(result.valid).toBe(true)

    // Lineage is visible in derivation
    const derivs = [...doc.derivations.values()]
    expect(derivs).toHaveLength(1)
    expect(derivs[0].generatedEntity).toBe('dp:transformed')
    expect(derivs[0].usedEntity).toBe('dp:original')
  })
})
