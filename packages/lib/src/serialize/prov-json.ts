/**
 * PROV-JSON Serializer/Deserializer
 *
 * Implements: https://www.w3.org/Submission/prov-json/
 *
 * PROV-JSON structure:
 * {
 *   "prefix": { "ex": "http://example.org/" },
 *   "entity": { "ex:e1": { "prov:type": "Document" } },
 *   "activity": { ... },
 *   "agent": { ... },
 *   "wasGeneratedBy": { "_:g1": { "prov:entity": "ex:e1", ... } },
 *   "wasInvalidatedBy": { "_:i1": { "prov:entity": "ex:e1", ... } },
 *   "hadMember": { "_:m1": { "prov:collection": "ex:c1", "prov:entity": "ex:e1" } },
 *   ...
 *   "bundle": { "ex:b1": { "entity": { ... }, ... } }
 * }
 */

import type { Serializer } from './types.js'
import { ProvDocument } from '../model/document.js'
import { Bundle } from '../model/bundle.js'
import type { Entity } from '../model/entity.js'
import type { Activity } from '../model/activity.js'
import type { Agent } from '../model/agent.js'
import {
  ELEMENT_FIELDS,
  ELEMENT_FIELD_BY_PROV_NAME,
  isProvAttribute,
  resolvesAsAttributeName,
  unresolvableNameAdvice,
} from '../model/attributes.js'
import type {
  Generation,
  Invalidation,
  Usage,
  Derivation,
  Attribution,
  Association,
  Delegation,
  Communication,
  Membership,
} from '../model/relations.js'

/** The raw JSON structure of a PROV-JSON document */
export interface ProvJsonObject {
  prefix?: Record<string, string>
  entity?: Record<string, Record<string, unknown>>
  activity?: Record<string, Record<string, unknown>>
  agent?: Record<string, Record<string, unknown>>
  wasGeneratedBy?: Record<string, Record<string, unknown>>
  wasInvalidatedBy?: Record<string, Record<string, unknown>>
  used?: Record<string, Record<string, unknown>>
  wasDerivedFrom?: Record<string, Record<string, unknown>>
  wasAttributedTo?: Record<string, Record<string, unknown>>
  wasAssociatedWith?: Record<string, Record<string, unknown>>
  actedOnBehalfOf?: Record<string, Record<string, unknown>>
  wasInformedBy?: Record<string, Record<string, unknown>>
  hadMember?: Record<string, Record<string, unknown>>
  bundle?: Record<string, ProvJsonObject>
}

/** Refuse undeclared qualified names instead of emitting unreadable PROV-JSON. */
function assertDeclaredPrefixes(
  body: ProvJsonObject,
  inherited: ReadonlySet<string> = new Set(['prov', 'xsd']),
): void {
  const prefixes = new Set([...inherited, ...Object.keys(body.prefix ?? {})])
  const check = (name: string, allowBlank = false, scope = prefixes): void => {
    const colon = name.indexOf(':')
    if (colon < 1) return
    const prefix = name.slice(0, colon)
    if ((allowBlank && prefix === '_') || scope.has(prefix)) return
    throw new Error(
      `Qualified name "${name}" uses undeclared prefix "${prefix}". ` +
      `Declare it with addPrefix('${prefix}', namespaceURI) before serializing.`,
    )
  }
  for (const [section, records] of Object.entries(body)) {
    if (section === 'prefix') continue
    if (section === 'bundle') {
      for (const [id, bundle] of Object.entries(body.bundle ?? {})) {
        // The reference implementation resolves a bundle's ID after reading
        // its local prefix declarations, as well as those inherited here.
        check(id, true, new Set([...prefixes, ...Object.keys(bundle.prefix ?? {})]))
        assertDeclaredPrefixes(bundle, prefixes)
      }
      continue
    }
    for (const [id, attributes] of Object.entries(records as Record<string, Record<string, unknown>>)) {
      check(id, true)
      for (const [name, value] of Object.entries(attributes)) {
        check(name)
        if (REFERENCE_FIELDS_BY_SECTION[section]?.has(name) && typeof value === 'string') check(value, true)
      }
    }
  }
}

/**
 * Model field name -> PROV-JSON key, per relation type.
 *
 * One table per relation, used by both the serializer and the deserializer so
 * the two directions cannot drift apart. Anything not listed here is a
 * domain-specific attribute and is carried through under its own key.
 */
const GENERATION_FIELDS = {
  entity: 'prov:entity',
  activity: 'prov:activity',
  time: 'prov:time',
}

const INVALIDATION_FIELDS = {
  entity: 'prov:entity',
  activity: 'prov:activity',
  time: 'prov:time',
}

const USAGE_FIELDS = {
  activity: 'prov:activity',
  entity: 'prov:entity',
  time: 'prov:time',
}

const DERIVATION_FIELDS = {
  generatedEntity: 'prov:generatedEntity',
  usedEntity: 'prov:usedEntity',
  activity: 'prov:activity',
  generation: 'prov:generation',
  usage: 'prov:usage',
  type: 'prov:type',
}

const ATTRIBUTION_FIELDS = {
  entity: 'prov:entity',
  agent: 'prov:agent',
}

const ASSOCIATION_FIELDS = {
  activity: 'prov:activity',
  agent: 'prov:agent',
  plan: 'prov:hadPlan',
}

const DELEGATION_FIELDS = {
  delegate: 'prov:delegate',
  responsible: 'prov:responsible',
  activity: 'prov:activity',
}

const COMMUNICATION_FIELDS = {
  informed: 'prov:informed',
  informant: 'prov:informant',
}

const MEMBERSHIP_FIELDS = {
  collection: 'prov:collection',
  entity: 'prov:entity',
}

/** Reference positions come from the same field maps used to write each relation. */
const REFERENCE_FIELDS_BY_SECTION: Readonly<Record<string, ReadonlySet<string>>> = Object.fromEntries(
  Object.entries({
    wasGeneratedBy: GENERATION_FIELDS,
    wasInvalidatedBy: INVALIDATION_FIELDS,
    used: USAGE_FIELDS,
    wasDerivedFrom: DERIVATION_FIELDS,
    wasAttributedTo: ATTRIBUTION_FIELDS,
    wasAssociatedWith: ASSOCIATION_FIELDS,
    actedOnBehalfOf: DELEGATION_FIELDS,
    wasInformedBy: COMMUNICATION_FIELDS,
    hadMember: MEMBERSHIP_FIELDS,
  }).map(([section, fields]) => [section, new Set(
    Object.values(fields).filter(name => name !== 'prov:time' && name !== 'prov:type'),
  )]),
)

// --- Serialization helpers ---

/**
 * Qualify one element's attributes for output.
 *
 * A PROV-DM attribute gets its `prov:` name from ELEMENT_FIELDS. Anything
 * already carrying a prefix passes through untouched. A bare key that is
 * neither is unresolvable unless the document declares a default namespace,
 * so it is refused rather than written out — see assertQualified.
 */
function serializeElementAttributes(
  kind: string,
  id: string,
  raw: Record<string, unknown>,
  hasDefaultNamespace: boolean,
): Record<string, unknown> {
  const attrs: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue
    if (isProvAttribute(key)) {
      const qualified = ELEMENT_FIELDS[key]
      if (qualified in raw) {
        throw new Error(
          `${kind} "${id}" sets both "${key}" and "${qualified}". ` +
          `They are the same PROV attribute — keep one.`,
        )
      }
      attrs[qualified] = value
    } else {
      if (!resolvesAsAttributeName(key, hasDefaultNamespace)) {
        throw new Error(`${kind} "${id}": ${unresolvableNameAdvice(key)}`)
      }
      attrs[key] = value
    }
  }
  return attrs
}

function serializeElements(
  kind: string,
  elements: ReadonlyMap<string, { attributes: Record<string, unknown> }>,
  hasDefaultNamespace: boolean,
): Record<string, Record<string, unknown>> | undefined {
  if (elements.size === 0) return undefined
  const result: Record<string, Record<string, unknown>> = {}
  for (const [id, element] of elements) {
    result[id] = serializeElementAttributes(kind, id, element.attributes, hasDefaultNamespace)
  }
  return result
}

function serializeRelationMap<T extends { attributes?: Record<string, unknown> }>(
  relations: ReadonlyMap<string, T>,
  fieldMap: Record<string, string>,
): Record<string, Record<string, unknown>> | undefined {
  if (relations.size === 0) return undefined
  const result: Record<string, Record<string, unknown>> = {}
  for (const [id, rel] of relations) {
    const obj: Record<string, unknown> = {}
    for (const [sourceKey, targetKey] of Object.entries(fieldMap)) {
      const value = (rel as Record<string, unknown>)[sourceKey]
      if (value !== undefined) {
        obj[targetKey] = value
      }
    }
    // Copy extra attributes
    const mapped = new Set(Object.keys(fieldMap))
    for (const [key, value] of Object.entries(rel)) {
      if (!mapped.has(key) && key !== 'attributes' && value !== undefined) {
        obj[key] = value
      }
    }
    if (rel.attributes) {
      for (const [key, value] of Object.entries(rel.attributes as Record<string, unknown>)) {
        obj[key] = value
      }
    }
    result[id] = obj
  }
  return result
}

interface BodyContext {
  /** Prefixes to declare on this body */
  namespaces?: Map<string, string>
  /** Default namespace to declare here, as the reserved "default" prefix */
  declareDefault?: string
  /** Whether a default namespace is in force, declared here or by the enclosing document */
  hasDefault: boolean
}

function serializeDocumentBody(
  doc: ProvDocument | Bundle,
  context: BodyContext,
): ProvJsonObject {
  const obj: ProvJsonObject = {}

  // Prefixes. The default namespace travels as the reserved "default" prefix,
  // which is what makes unprefixed attribute names resolvable. A bundle
  // inherits the enclosing document's rather than redeclaring it.
  const prefixes: Record<string, string> = {}
  if (context.declareDefault !== undefined) prefixes.default = context.declareDefault
  if (context.namespaces) {
    for (const [prefix, uri] of context.namespaces) prefixes[prefix] = uri
  }
  if (Object.keys(prefixes).length > 0) {
    obj.prefix = prefixes
  }

  // Elements
  const hasDefault = context.hasDefault

  const entities = serializeElements('Entity', doc.entities, hasDefault)
  if (entities) obj.entity = entities

  const activities = serializeElements('Activity', doc.activities, hasDefault)
  if (activities) obj.activity = activities

  const agents = serializeElements('Agent', doc.agents, hasDefault)
  if (agents) obj.agent = agents

  // Relations
  const generations = serializeRelationMap(doc.generations, GENERATION_FIELDS)
  if (generations) obj.wasGeneratedBy = generations

  const invalidations = serializeRelationMap(doc.invalidations, INVALIDATION_FIELDS)
  if (invalidations) obj.wasInvalidatedBy = invalidations

  const usages = serializeRelationMap(doc.usages, USAGE_FIELDS)
  if (usages) obj.used = usages

  const derivations = serializeRelationMap(doc.derivations, DERIVATION_FIELDS)
  if (derivations) obj.wasDerivedFrom = derivations

  const attributions = serializeRelationMap(doc.attributions, ATTRIBUTION_FIELDS)
  if (attributions) obj.wasAttributedTo = attributions

  const associations = serializeRelationMap(doc.associations, ASSOCIATION_FIELDS)
  if (associations) obj.wasAssociatedWith = associations

  const delegations = serializeRelationMap(doc.delegations, DELEGATION_FIELDS)
  if (delegations) obj.actedOnBehalfOf = delegations

  const communications = serializeRelationMap(doc.communications, COMMUNICATION_FIELDS)
  if (communications) obj.wasInformedBy = communications

  const memberships = serializeRelationMap(doc.memberships, MEMBERSHIP_FIELDS)
  if (memberships) obj.hadMember = memberships

  // Bundles (only on ProvDocument, not on Bundle)
  if (doc instanceof ProvDocument && doc.bundles.size > 0) {
    const bundles: Record<string, ProvJsonObject> = {}
    for (const [id, bundle] of doc.bundles) {
      bundles[id] = serializeDocumentBody(bundle, {
        namespaces: bundle.namespaces,
        hasDefault: context.hasDefault,
      })
    }
    obj.bundle = bundles
  }

  return obj
}

// --- Deserialization helpers ---

/**
 * Map an element's PROV-JSON attributes back onto the model's typed fields.
 *
 * The inverse of serializeElementAttributes, using the same table, so a
 * conformant document written by anyone lands on `label`, `type`, `location`
 * and the rest rather than staying as opaque `prov:`-prefixed keys.
 */
function readElementAttributes(attrs: Record<string, unknown>): Record<string, unknown> {
  const mapped: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(attrs)) {
    mapped[ELEMENT_FIELD_BY_PROV_NAME.get(key) ?? key] = value
  }
  return mapped
}

function deserializeEntities(
  entityObj: Record<string, Record<string, unknown>>,
  target: ProvDocument | Bundle,
): void {
  for (const [id, attrs] of Object.entries(entityObj)) {
    target.entity(id, readElementAttributes(attrs))
  }
}

function deserializeActivities(
  activityObj: Record<string, Record<string, unknown>>,
  target: ProvDocument | Bundle,
): void {
  for (const [id, attrs] of Object.entries(activityObj)) {
    target.activity(id, readElementAttributes(attrs))
  }
}

function deserializeAgents(
  agentObj: Record<string, Record<string, unknown>>,
  target: ProvDocument | Bundle,
): void {
  for (const [id, attrs] of Object.entries(agentObj)) {
    target.agent(id, readElementAttributes(attrs))
  }
}

function asId(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

/**
 * Split a PROV-JSON relation object into the fields the model knows about and
 * everything else.
 *
 * Keys listed in the relation's field map become model fields; every other key
 * is a domain-specific attribute and is kept under its own name. Nothing is
 * discarded, so a document read back carries the same statements it was
 * written with.
 */
function readRelation(
  rel: Record<string, unknown>,
  fieldMap: Record<string, string>,
): Record<string, unknown> {
  const fieldForJsonKey = new Map(
    Object.entries(fieldMap).map(([field, jsonKey]) => [jsonKey, field]),
  )
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(rel)) {
    if (value === undefined) continue
    result[fieldForJsonKey.get(key) ?? key] = value
  }
  return result
}

/**
 * The endpoints of a relation are passed as positional arguments, so drop them
 * from the attribute bag to avoid setting them twice.
 */
function withoutEndpoints(
  fields: Record<string, unknown>,
  ...endpoints: string[]
): Record<string, unknown> {
  const attributes = { ...fields }
  for (const endpoint of endpoints) {
    delete attributes[endpoint]
  }
  return attributes
}

function deserializeRelations(
  json: ProvJsonObject,
  target: ProvDocument | Bundle,
): void {
  if (json.wasGeneratedBy) {
    for (const [id, rel] of Object.entries(json.wasGeneratedBy)) {
      const fields = readRelation(rel, GENERATION_FIELDS)
      const entity = asId(fields.entity)
      const activity = asId(fields.activity)
      if (entity && activity) {
        target.wasGeneratedBy(entity, activity, withoutEndpoints(fields, 'entity', 'activity'), id)
      }
    }
  }

  if (json.wasInvalidatedBy) {
    for (const [id, rel] of Object.entries(json.wasInvalidatedBy)) {
      const fields = readRelation(rel, INVALIDATION_FIELDS)
      const entity = asId(fields.entity)
      const activity = asId(fields.activity)
      if (entity && activity) {
        target.wasInvalidatedBy(entity, activity, withoutEndpoints(fields, 'entity', 'activity'), id)
      }
    }
  }

  if (json.used) {
    for (const [id, rel] of Object.entries(json.used)) {
      const fields = readRelation(rel, USAGE_FIELDS)
      const activity = asId(fields.activity)
      const entity = asId(fields.entity)
      if (activity && entity) {
        target.used(activity, entity, withoutEndpoints(fields, 'activity', 'entity'), id)
      }
    }
  }

  if (json.wasDerivedFrom) {
    for (const [id, rel] of Object.entries(json.wasDerivedFrom)) {
      const fields = readRelation(rel, DERIVATION_FIELDS)
      const generatedEntity = asId(fields.generatedEntity)
      const usedEntity = asId(fields.usedEntity)
      if (generatedEntity && usedEntity) {
        target.wasDerivedFrom(
          generatedEntity,
          usedEntity,
          withoutEndpoints(fields, 'generatedEntity', 'usedEntity'),
          id,
        )
      }
    }
  }

  if (json.wasAttributedTo) {
    for (const [id, rel] of Object.entries(json.wasAttributedTo)) {
      const fields = readRelation(rel, ATTRIBUTION_FIELDS)
      const entity = asId(fields.entity)
      const agent = asId(fields.agent)
      if (entity && agent) {
        target.wasAttributedTo(entity, agent, withoutEndpoints(fields, 'entity', 'agent'), id)
      }
    }
  }

  if (json.wasAssociatedWith) {
    for (const [id, rel] of Object.entries(json.wasAssociatedWith)) {
      const fields = readRelation(rel, ASSOCIATION_FIELDS)
      const activity = asId(fields.activity)
      const agent = asId(fields.agent)
      if (activity && agent) {
        target.wasAssociatedWith(activity, agent, withoutEndpoints(fields, 'activity', 'agent'), id)
      }
    }
  }

  if (json.actedOnBehalfOf) {
    for (const [id, rel] of Object.entries(json.actedOnBehalfOf)) {
      const fields = readRelation(rel, DELEGATION_FIELDS)
      const delegate = asId(fields.delegate)
      const responsible = asId(fields.responsible)
      if (delegate && responsible) {
        target.actedOnBehalfOf(
          delegate,
          responsible,
          withoutEndpoints(fields, 'delegate', 'responsible'),
          id,
        )
      }
    }
  }

  if (json.wasInformedBy) {
    for (const [id, rel] of Object.entries(json.wasInformedBy)) {
      const fields = readRelation(rel, COMMUNICATION_FIELDS)
      const informed = asId(fields.informed)
      const informant = asId(fields.informant)
      if (informed && informant) {
        target.wasInformedBy(informed, informant, withoutEndpoints(fields, 'informed', 'informant'), id)
      }
    }
  }

  if (json.hadMember) {
    for (const [id, rel] of Object.entries(json.hadMember)) {
      const fields = readRelation(rel, MEMBERSHIP_FIELDS)
      const collection = asId(fields.collection)
      const entity = asId(fields.entity)
      if (collection && entity) {
        target.hadMember(collection, entity, withoutEndpoints(fields, 'collection', 'entity'), id)
      }
    }
  }
}

// --- Public API ---

export function serialize(doc: ProvDocument, pretty = true): string {
  const obj = serializeDocumentBody(doc, {
    namespaces: doc.namespaces,
    declareDefault: doc.defaultNamespace,
    hasDefault: doc.defaultNamespace !== undefined,
  })
  assertDeclaredPrefixes(obj)
  return pretty ? JSON.stringify(obj, null, 2) : JSON.stringify(obj)
}

export function deserialize(input: string): ProvDocument {
  let json: ProvJsonObject
  try {
    json = JSON.parse(input) as ProvJsonObject
  } catch {
    throw new Error('Invalid JSON input')
  }

  if (typeof json !== 'object' || json === null) {
    throw new Error('PROV-JSON must be a JSON object')
  }

  const doc = new ProvDocument()

  // Prefixes
  if (json.prefix) {
    for (const [prefix, uri] of Object.entries(json.prefix)) {
      if (prefix === 'default') {
        doc.setDefaultNamespace(uri)
      } else {
        doc.addPrefix(prefix, uri)
      }
    }
  }

  // Elements
  if (json.entity) deserializeEntities(json.entity, doc)
  if (json.activity) deserializeActivities(json.activity, doc)
  if (json.agent) deserializeAgents(json.agent, doc)

  // Relations
  deserializeRelations(json, doc)

  // Bundles
  if (json.bundle) {
    for (const [id, bundleJson] of Object.entries(json.bundle)) {
      const bundle = doc.bundle(id)

      if (bundleJson.prefix) {
        for (const [prefix, uri] of Object.entries(bundleJson.prefix)) {
          bundle.addPrefix(prefix, uri)
        }
      }

      if (bundleJson.entity) deserializeEntities(bundleJson.entity, bundle)
      if (bundleJson.activity) deserializeActivities(bundleJson.activity, bundle)
      if (bundleJson.agent) deserializeAgents(bundleJson.agent, bundle)
      deserializeRelations(bundleJson, bundle)
    }
  }

  return doc
}

export const ProvJsonSerializer: Serializer = {
  format: 'prov-json',
  serialize: (doc: unknown) => serialize(doc as ProvDocument),
  deserialize: (input: string) => deserialize(input) as unknown,
}
