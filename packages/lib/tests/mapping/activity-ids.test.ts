import { describe, it, expect, beforeEach } from 'vitest'
import { _resetBlankNodeCounter } from '../../src/model/index.js'
import type { ProvDocument } from '../../src/model/document.js'
import { chainToProvDocument, toProvDocument } from '../../src/mapping/data-provenance.js'
import type { OnChainRecord } from '../../src/mapping/data-provenance.js'

/**
 * Activity ids carry the full hash, so two hashes that share their first 12
 * hex characters get two activities (#38). The contract accepts any 64-hex
 * value, so such a pair can be registered on purpose.
 */

// Two hashes that share their first 12 hex characters and differ after them
const PREFIX = 'abcdef012345'
const HASH_A = PREFIX + '1'.repeat(52)
const HASH_B = PREFIX + '2'.repeat(52)
const PARENT = '9'.repeat(64)
const OWNER = '0x742d35Cc6634C0532925a3b844Bc454e4438f44e'
const ZERO = '0x0000000000000000000000000000000000000000'

function record(hash: string, parents: string[], description?: string): OnChainRecord {
  const r: OnChainRecord = { hash, owner: OWNER, timestamp: 1700000000, notary: ZERO, parents }
  if (description !== undefined) r.description = description
  return r
}

/** The activity that generated the given entity, with its description */
function generatingActivity(doc: ProvDocument, entityId: string): { id: string; description: unknown } {
  const gens = [...doc.generations.values()].filter((g) => g.entity === entityId)
  expect(gens, `generations of ${entityId}`).toHaveLength(1)
  const id = gens[0].activity!
  return { id, description: doc.getActivity(id)!.getAttribute('dp:description') }
}

function activitiesOfType(doc: ProvDocument, type: string): string[] {
  return [...doc.activities.values()].filter((a) => a.getAttribute('prov:type') === type).map((a) => a.id)
}

beforeEach(() => {
  _resetBlankNodeCounter()
})

describe('activity ids use the full hash (#38)', () => {
  it('gives two listed children that share a 12-character prefix two activities, each with its own description', () => {
    const doc = chainToProvDocument({
      head: record(HASH_A, [PARENT], 'Cleaned'),
      records: [record(PARENT, []), record(HASH_A, [PARENT], 'Cleaned'), record(HASH_B, [PARENT], 'Anonymised')],
    })

    expect(activitiesOfType(doc, 'dp:TransformActivity').sort()).toEqual(
      [`dp:transform-0x${HASH_A}`, `dp:transform-0x${HASH_B}`].sort(),
    )
    expect(generatingActivity(doc, `dp:${HASH_A}`)).toEqual({ id: `dp:transform-0x${HASH_A}`, description: 'Cleaned' })
    expect(generatingActivity(doc, `dp:${HASH_B}`)).toEqual({ id: `dp:transform-0x${HASH_B}`, description: 'Anonymised' })
    expect(doc.validate().valid).toBe(true)
  })

  it('gives two unlisted children that share a 12-character prefix two activities, each with its own description', () => {
    const doc = chainToProvDocument({
      head: record(PARENT, []),
      records: [record(PARENT, [])],
      unlistedChildren: [
        { hash: HASH_A, parents: [PARENT], description: 'Cleaned' },
        { hash: HASH_B, parents: [PARENT], description: 'Anonymised' },
      ],
    })

    expect(activitiesOfType(doc, 'dp:TransformActivity').sort()).toEqual(
      [`dp:transform-0x${HASH_A}`, `dp:transform-0x${HASH_B}`].sort(),
    )
    expect(generatingActivity(doc, `dp:${HASH_A}`).description).toBe('Cleaned')
    expect(generatingActivity(doc, `dp:${HASH_B}`).description).toBe('Anonymised')
    expect(doc.validate().valid).toBe(true)
  })

  it('keeps both unlisted children of a toolkit chain apart', () => {
    const toolkitJson = JSON.stringify({
      chain: [
        {
          data_hash: PARENT,
          owner: OWNER,
          timestamp: 1700000000,
          data_type: 'dataset',
          storage_ref: null,
          status: 0,
          accessors: [],
          transformations: [
            { description: 'Cleaned', new_data_hash: HASH_A },
            { description: 'Anonymised', new_data_hash: HASH_B },
          ],
          parents: [],
        },
      ],
      depth: 1,
      root: PARENT,
    })
    const doc = chainToProvDocument(toolkitJson)

    expect(activitiesOfType(doc, 'dp:TransformActivity')).toHaveLength(2)
    const madeA = generatingActivity(doc, `dp:${HASH_A}`)
    const madeB = generatingActivity(doc, `dp:${HASH_B}`)
    expect(madeA.id).not.toBe(madeB.id)
    expect(madeA.description).toBe('Cleaned')
    expect(madeB.description).toBe('Anonymised')
  })

  it('gives two anchors that share a 12-character prefix two activities, each with its own description', () => {
    const doc = chainToProvDocument({
      head: record(HASH_A, [], 'Survey upload'),
      records: [record(HASH_A, [], 'Survey upload'), record(HASH_B, [], 'Sensor export')],
    })

    expect(activitiesOfType(doc, 'dp:AnchorActivity').sort()).toEqual(
      [`dp:anchor-0x${HASH_A}`, `dp:anchor-0x${HASH_B}`].sort(),
    )
    expect(generatingActivity(doc, `dp:${HASH_A}`)).toEqual({ id: `dp:anchor-0x${HASH_A}`, description: 'Survey upload' })
    expect(generatingActivity(doc, `dp:${HASH_B}`)).toEqual({ id: `dp:anchor-0x${HASH_B}`, description: 'Sensor export' })
  })

  it('writes the hash in lower case with one 0x, however the input spells it', () => {
    for (const spelling of [HASH_A, HASH_A.toUpperCase(), '0x' + HASH_A, '0X' + HASH_A.toUpperCase()]) {
      const anchor = toProvDocument(record(spelling, []))
      expect([...anchor.activities.keys()], spelling).toEqual([`dp:anchor-0x${HASH_A}`])
      const transform = toProvDocument(record(spelling, [PARENT]))
      expect([...transform.activities.keys()], spelling).toEqual([`dp:transform-0x${HASH_A}`])
    }
  })
})
