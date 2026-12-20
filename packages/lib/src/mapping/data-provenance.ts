/**
 * Mapping between existing DataProvenance contract model and W3C PROV.
 *
 * Bidirectional conversion:
 * - toProvDocument(record) → ProvDocument
 * - chainToProvDocument(chain) → ProvDocument (also takes the Provenance
 *   Toolkit's chain JSON; see toolkit-chain.ts)
 * - fromProvDocument(doc) → OnChainRecord[] (lossy — W3C PROV is richer)
 */

import { ProvDocument } from '../model/document.js'
import { ChainInputError, fromToolkitChain, isToolkitChainInput } from './toolkit-chain.js'
import type { ToolkitChainInput } from './toolkit-chain.js'

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'
const NS_DP = 'http://dataprovenance.app/ns/'

/** Represents an on-chain provenance record from the DataProvenance contract */
export interface OnChainRecord {
  /** Content hash (bytes32) */
  hash: string
  /** Owner Ethereum address */
  owner: string
  /** Timestamp (Unix epoch seconds) */
  timestamp: number
  /** Notary address (0x0 if self-notarized) */
  notary: string
  /** Parent hashes (empty for anchors, populated for transforms) */
  parents: string[]
  /**
   * False when the parents were not read, so `parents` may be incomplete.
   * The record is then not claimed to be an anchor. Default: true.
   */
  parentsKnown?: boolean
  /** Optional Swarm reference for the content */
  swarmRef?: string
  /** Optional description (from record_transform); several when the edges from different parents say different things */
  description?: string | string[]
  /** Optional metadata stored alongside */
  metadata?: Record<string, unknown>
}

/** Represents a chain of provenance records */
export interface ProvenanceChain {
  /** The root record (most recent) */
  head: OnChainRecord
  /**
   * All records in the chain. Order does not matter to the mapping: a list
   * built from the contract is usually newest to oldest, and the toolkit's
   * chain JSON is its walk, breadth-first from the root in both directions.
   */
  records: OnChainRecord[]
  /**
   * Children known only from an edge on a listed parent, with no record of
   * their own (the walk stopped at the parent). Each becomes a bare entity
   * derived from those parents.
   */
  unlistedChildren?: UnlistedChild[]
}

/** A child hash named in a parent's edge but not listed in the chain */
export interface UnlistedChild {
  hash: string
  parents: string[]
  description?: string | string[]
}

function hashToEntityId(hash: string): string {
  return `dp:${hash}`
}

function addressToAgentId(address: string): string {
  return `dp:${address}`
}

function timestampToIso(timestamp: number): string {
  return new Date(timestamp * 1000).toISOString()
}

/**
 * Convert a single on-chain record to a W3C PROV document.
 */
export function toProvDocument(record: OnChainRecord): ProvDocument {
  const doc = new ProvDocument()
  doc.addPrefix('dp', NS_DP)
  doc.addPrefix('prov', 'http://www.w3.org/ns/prov#')

  addRecordToDocument(doc, record)
  return doc
}

/**
 * Convert a full provenance chain to a single W3C PROV document.
 * Creates wasDerivedFrom relations between consecutive records.
 *
 * Also takes the Provenance Toolkit's chain JSON unchanged — the output of
 * `swarm-prov-upload chain get <hash> --follow --json`, as an object or as
 * text — and reads it with fromToolkitChain first. Use fromToolkitChain
 * directly to also get the notes on what that input leaves unknown.
 *
 * @throws ChainInputError when the input is neither shape
 */
export function chainToProvDocument(chain: ProvenanceChain | ToolkitChainInput): ProvDocument {
  const provenanceChain = isToolkitChainInput(chain)
    ? fromToolkitChain(chain).chain
    : checkProvenanceChain(chain)

  const doc = new ProvDocument()
  doc.addPrefix('dp', NS_DP)
  doc.addPrefix('prov', 'http://www.w3.org/ns/prov#')

  // Add all records
  for (const record of provenanceChain.records) {
    addRecordToDocument(doc, record)
  }
  for (const child of provenanceChain.unlistedChildren ?? []) {
    addUnlistedChild(doc, child)
  }

  return doc
}

/**
 * Extract anchorable records from a W3C PROV document.
 * Lossy conversion — W3C PROV captures more detail than the contract model.
 * Returns one OnChainRecord per entity that has a generatedAtTime.
 */
export function fromProvDocument(doc: ProvDocument): OnChainRecord[] {
  const records: OnChainRecord[] = []

  for (const [id, entity] of doc.entities) {
    // Find associated agent (owner)
    let owner = ZERO_ADDRESS
    for (const attr of doc.attributions.values()) {
      if (attr.entity === id) {
        owner = attr.agent.replace(/^dp:/, '')
        break
      }
    }

    // Find parent derivations
    const parents: string[] = []
    for (const deriv of doc.derivations.values()) {
      if (deriv.generatedEntity === id) {
        parents.push(deriv.usedEntity.replace(/^dp:/, ''))
      }
    }

    // Extract timestamp
    const genTime = entity.getAttribute('prov:generatedAtTime') as string | undefined
    let timestamp = 0
    if (genTime) {
      timestamp = Math.floor(Date.parse(genTime) / 1000)
    }

    // Extract swarm ref
    const swarmRef = storageReference(
      entity.getAttribute('dp:storageRef') ?? entity.getAttribute('prov:atLocation'),
      id,
    )

    // Extract description from generating activity
    let description: string | string[] | undefined
    for (const gen of doc.generations.values()) {
      if (gen.entity === id) {
        const activity = doc.getActivity(gen.activity)
        if (activity) {
          description = activity.getAttribute('dp:description') as string | string[] | undefined
        }
        break
      }
    }

    const record: OnChainRecord = {
      hash: id.replace(/^dp:/, ''),
      owner,
      timestamp,
      notary: ZERO_ADDRESS,
      parents,
    }

    if (swarmRef !== undefined) record.swarmRef = swarmRef
    if (description) record.description = description

    records.push(record)
  }

  return records
}

// --- Internal helpers ---

function storageReference(value: unknown, entityId: string): string | undefined {
  if (value == null) return undefined
  if (typeof value === 'string') return value
  if (typeof value === 'object' && !Array.isArray(value) &&
      Object.prototype.hasOwnProperty.call(value, '$')) {
    const literal = value as { $: unknown }
    if (typeof literal.$ === 'string') return literal.$
  }
  throw new Error(`Invalid storage reference for entity ${entityId}: expected a string or a string-valued PROV literal`)
}


/**
 * Check a ProvenanceChain's shape, so a wrong input fails with the field it
 * lacks rather than a TypeError from deep inside the mapping.
 */
function checkProvenanceChain(chain: unknown): ProvenanceChain {
  const value = chain as Partial<ProvenanceChain> | null
  if (typeof value !== 'object' || value === null || !Array.isArray(value.records)) {
    throw new ChainInputError(
      'expected a ProvenanceChain ({head, records: OnChainRecord[]}) or the Provenance Toolkit\'s ' +
      'chain JSON ({chain: [...]}, from `swarm-prov-upload chain get <hash> --follow --json`)',
    )
  }
  value.records.forEach((record: unknown, i: number) => {
    const r = record as Partial<OnChainRecord> | null
    const path = `records[${i}]`
    if (typeof r !== 'object' || r === null) {
      throw new ChainInputError(`${path}: expected an OnChainRecord object`)
    }
    if (typeof r.hash !== 'string' || r.hash === '') {
      const hint = 'data_hash' in r ? ' (this record has data_hash: pass the whole toolkit JSON, {chain: [...]}, instead)' : ''
      throw new ChainInputError(`${path}.hash: expected a non-empty string${hint}`)
    }
    if (typeof r.owner !== 'string') {
      throw new ChainInputError(`${path}.owner: expected an address string`)
    }
    if (typeof r.timestamp !== 'number' || !Number.isFinite(r.timestamp)) {
      throw new ChainInputError(`${path}.timestamp: expected Unix seconds as a number`)
    }
    if (!Array.isArray(r.parents) || !r.parents.every((p) => typeof p === 'string')) {
      throw new ChainInputError(`${path}.parents: expected an array of hash strings`)
    }
  })
  return value as ProvenanceChain
}

function addUnlistedChild(doc: ProvDocument, child: UnlistedChild): void {
  const entityId = hashToEntityId(child.hash)
  doc.entity(entityId)
  const activityId = `dp:transform-${child.hash.slice(0, 12)}`
  const activityAttrs: Record<string, unknown> = { 'prov:type': 'dp:TransformActivity' }
  if (child.description !== undefined) {
    activityAttrs.label = child.description
    activityAttrs['dp:description'] = child.description
  }
  doc.activity(activityId, activityAttrs)
  doc.wasGeneratedBy(entityId, activityId)
  for (const parentHash of child.parents) {
    const parentEntityId = hashToEntityId(parentHash)
    doc.entity(parentEntityId)
    doc.wasDerivedFrom(entityId, parentEntityId)
    doc.used(activityId, parentEntityId)
  }
}

function addRecordToDocument(doc: ProvDocument, record: OnChainRecord): void {
  const entityId = hashToEntityId(record.hash)
  const ownerId = addressToAgentId(record.owner)
  const isoTime = timestampToIso(record.timestamp)

  const isTransform = record.parents.length > 0
  // With the parents unread and none known, it may be an anchor or a
  // transform; claim neither, and invent no activity.
  const kindUnknown = !isTransform && record.parentsKnown === false

  // Entity for the data
  const entityAttrs: Record<string, unknown> = {
    'prov:generatedAtTime': isoTime,
  }
  if (!kindUnknown) {
    entityAttrs['prov:type'] = isTransform ? 'dp:TransformedData' : 'dp:AnchoredData'
  }
  if (record.swarmRef) {
    entityAttrs['dp:storageRef'] = record.swarmRef
  }
  if (record.metadata) {
    for (const [key, value] of Object.entries(record.metadata)) {
      entityAttrs[`dp:${key}`] = value
    }
  }
  doc.entity(entityId, entityAttrs)

  // Agent for the owner
  doc.agent(ownerId, { 'prov:type': 'dp:WalletOwner' })

  if (kindUnknown) {
    doc.wasAttributedTo(entityId, ownerId)
    return
  }

  // Activity for the operation
  const activityId = `dp:${isTransform ? 'transform' : 'anchor'}-${record.hash.slice(0, 12)}`
  const activityAttrs: Record<string, unknown> = {
    'prov:type': isTransform ? 'dp:TransformActivity' : 'dp:AnchorActivity',
    startTime: isoTime,
    endTime: isoTime,
  }
  if (record.description !== undefined && record.description.length > 0) {
    activityAttrs.label = record.description
    activityAttrs['dp:description'] = record.description
  }
  doc.activity(activityId, activityAttrs)

  // Relations
  doc.wasGeneratedBy(entityId, activityId)
  doc.wasAttributedTo(entityId, ownerId)
  doc.wasAssociatedWith(activityId, ownerId)

  // Notary as delegated agent
  if (record.notary && record.notary !== ZERO_ADDRESS) {
    const notaryId = addressToAgentId(record.notary)
    doc.agent(notaryId, { 'prov:type': 'dp:Notary' })
    doc.actedOnBehalfOf(notaryId, ownerId)
  }

  // Derivation from parents
  for (const parentHash of record.parents) {
    const parentEntityId = hashToEntityId(parentHash)
    // Ensure parent entity exists (may be added later in chain processing)
    doc.entity(parentEntityId)
    doc.wasDerivedFrom(entityId, parentEntityId)
    doc.used(activityId, parentEntityId)
  }
}
