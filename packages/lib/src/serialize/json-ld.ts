/**
 * JSON-LD serializer/deserializer for PROV-O.
 *
 * Implements: https://www.w3.org/TR/prov-o/ in https://www.w3.org/TR/json-ld11/
 *
 * Shape: a `@context` declaring the prefixes, and a flat top-level `@graph`
 * of node objects.
 *
 *   {
 *     "@context": { "prov": "...", "ex": "..." },
 *     "@graph": [
 *       { "@id": "ex:d", "@type": "prov:Entity", "prov:wasGeneratedBy": { "@id": "ex:run" } }
 *     ]
 *   }
 *
 * There is deliberately no `@id` or `@type` beside the top-level `@graph`.
 * That would make the whole document a *named* graph, and an ordinary parse
 * would then see the wrapper rather than its contents — a document that looks
 * right and yields three statements where it should yield sixty.
 *
 * A bundle is a named graph, which is what a bundle is in RDF, but nested
 * inside the top-level array where it does not hide anything.
 *
 * Relations are written as binary PROV-O properties — `prov:wasGeneratedBy`,
 * `prov:used` — and where PROV-O gives a relation's time a property of its own,
 * `prov:generatedAtTime` and `prov:invalidatedAtTime` carry it on the subject.
 *
 * Detail that neither can hold (a usage's time, an association's plan, an
 * attribute on a relation) moves into a qualified node, and then the binary
 * property is NOT also written. Stating both is redundant — the qualified form
 * entails the unqualified one — and the reference implementation counts them as
 * two separate statements, so a document asserting both round-trips with its
 * usages doubled. This is the shape the reference implementation itself emits.
 *
 * Reading is more forgiving than writing: a document that does assert both is
 * read as one statement, since foreign documents legitimately do.
 */

import { ProvDocument } from '../model/document.js'
import { Bundle } from '../model/bundle.js'
import {
  resolvesAsAttributeName,
  unresolvableNameAdvice,
} from '../model/attributes.js'
import {
  REQUIRED_PREFIXES,
  XSD_DATE_TIME,
  ATTRIBUTE_PROPERTIES,
  ATTRIBUTE_BY_PROPERTY,
  DATE_TIME_PROPERTIES,
  ENTITY_CLASS,
  ACTIVITY_CLASS,
  AGENT_CLASS,
  BUNDLE_CLASS,
  AGENT_SUBCLASSES,
  ENTITY_SUBCLASSES,
  RELATIONS,
  DERIVATION_SUBTYPE_PROPERTIES,
  DERIVATION_SUBTYPE_BY_PROPERTY,
  isTypeReference,
  type RelationTerms,
} from './prov-o.js'

/** A JSON-LD node object */
export type Node = Record<string, unknown>

// --- Writing ---

/** Nodes for one document body, keyed by subject, built in a stable order */
class NodeSet {
  private nodes = new Map<string, Node>()

  for(id: string): Node {
    let node = this.nodes.get(id)
    if (!node) {
      node = { '@id': id }
      this.nodes.set(id, node)
    }
    return node
  }

  /** Add a value, collecting into an array when the property is repeated */
  add(id: string, property: string, value: unknown): void {
    const node = this.for(id)
    const existing = node[property]
    if (existing === undefined) {
      node[property] = value
    } else if (Array.isArray(existing)) {
      existing.push(value)
    } else {
      node[property] = [existing, value]
    }
  }

  addType(id: string, type: string): void {
    const node = this.for(id)
    const existing = node['@type']
    if (existing === undefined) {
      node['@type'] = type
    } else {
      const types = Array.isArray(existing) ? existing : [existing]
      if (!types.includes(type)) types.push(type)
      node['@type'] = types
    }
  }

  toArray(): Node[] {
    return [...this.nodes.values()]
  }
}

function reference(id: string): Node {
  return { '@id': id }
}

function typedLiteral(value: unknown, property: string): unknown {
  if (DATE_TIME_PROPERTIES.has(property) && typeof value === 'string') {
    return { '@value': value, '@type': XSD_DATE_TIME }
  }
  return value
}

/**
 * Write one element's attributes onto its node.
 *
 * `type` becomes rdf:type when its value can stand as one. A bare word cannot
 * — it would be read as a relative IRI — so it is kept as a `prov:type`
 * literal rather than emitted as malformed RDF.
 */
function writeAttributes(
  nodes: NodeSet,
  kind: string,
  id: string,
  attributes: Record<string, unknown>,
  hasDefaultNamespace: boolean,
): void {
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined) continue

    if (key === 'type' || key === 'prov:type') {
      for (const single of Array.isArray(value) ? value : [value]) {
        if (isTypeReference(single)) {
          nodes.addType(id, single)
        } else {
          nodes.add(id, 'prov:type', single)
        }
      }
      continue
    }

    const property = ATTRIBUTE_PROPERTIES[key]
    if (property) {
      nodes.add(id, property, typedLiteral(value, property))
      continue
    }

    if (!resolvesAsAttributeName(key, hasDefaultNamespace)) {
      throw new Error(`${kind} "${id}": ${unresolvableNameAdvice(key)}`)
    }
    nodes.add(id, key, value)
  }
}

/** Everything on a relation that the binary property and shortcut cannot carry */
function qualifiedDetail(
  relation: Record<string, unknown>,
  terms: RelationTerms,
  subtypeProperty?: string,
): Record<string, unknown> {
  const detail: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(relation)) {
    if (value === undefined) continue
    if (key === terms.subject || key === 'attributes') continue
    if (key === terms.shortcutField) continue
    // A subtype PROV-O names gets its own property. One it does not name has
    // nowhere else to go, so it stays here and forces a qualified node rather
    // than migrating onto the entity as a type.
    if (terms.collection === 'derivations' && key === 'type' && subtypeProperty) continue
    detail[key] = value
  }
  // The object end is always in the qualified node, so it stands alone.
  delete detail[terms.object]
  return detail
}

function writeRelations(nodes: NodeSet, doc: ProvDocument | Bundle): void {
  for (const terms of RELATIONS) {
    const relations = doc[terms.collection] as ReadonlyMap<string, Record<string, unknown>>
    for (const [relationId, relation] of relations) {
      const subject = relation[terms.subject]
      const object = relation[terms.object]
      if (typeof subject !== 'string' || typeof object !== 'string') continue

      // A derivation subtype is its own PROV-O property, not a type on the statement.
      const subtypeProperty =
        terms.collection === 'derivations' && typeof relation.type === 'string'
          ? DERIVATION_SUBTYPE_PROPERTIES[relation.type]
          : undefined

      const detail = qualifiedDetail(relation, terms, subtypeProperty)
      const needsQualified = Object.keys(detail).length > 0

      // A subtype property is a subproperty of the plain one, so a consumer
      // without reasoning sees nothing unless both are written — the reference
      // implementation reads prov:wasRevisionOf alone as no derivation at all.
      // Writing both does not double-count: they are different predicates.
      if (subtypeProperty) {
        nodes.add(subject, subtypeProperty, reference(object))
      }

      // The qualified form entails the binary one, so only one of those two.
      if (!needsQualified) {
        nodes.add(subject, terms.property, reference(object))
      }

      if (terms.shortcutField && terms.shortcutProperty) {
        const shortcut = relation[terms.shortcutField]
        if (shortcut !== undefined) {
          nodes.add(subject, terms.shortcutProperty, typedLiteral(shortcut, terms.shortcutProperty))
        }
      }

      if (!needsQualified) continue

      const qualified: Node = {
        '@id': relationId,
        '@type': terms.qualifiedClass,
        [terms.qualifiedFields[terms.object] ?? 'prov:entity']: reference(object),
      }
      for (const [key, value] of Object.entries(detail)) {
        const property = terms.qualifiedFields[key]
        if (property) {
          qualified[property] = DATE_TIME_PROPERTIES.has(property)
            ? typedLiteral(value, property)
            : reference(String(value))
        } else {
          qualified[key] = value
        }
      }
      if (terms.qualifiedFields.time && relation.time !== undefined) {
        qualified['prov:atTime'] = typedLiteral(relation.time, 'prov:atTime')
      }
      nodes.add(subject, terms.qualifiedProperty, qualified)
    }
  }
}

function writeBody(doc: ProvDocument | Bundle, hasDefaultNamespace: boolean): Node[] {
  const nodes = new NodeSet()

  for (const [id, entity] of doc.entities) {
    nodes.addType(id, ENTITY_CLASS)
    writeAttributes(nodes, 'Entity', id, entity.attributes, hasDefaultNamespace)
  }
  for (const [id, activity] of doc.activities) {
    nodes.addType(id, ACTIVITY_CLASS)
    writeAttributes(nodes, 'Activity', id, activity.attributes, hasDefaultNamespace)
  }
  for (const [id, agent] of doc.agents) {
    nodes.addType(id, AGENT_CLASS)
    writeAttributes(nodes, 'Agent', id, agent.attributes, hasDefaultNamespace)
  }

  writeRelations(nodes, doc)
  return nodes.toArray()
}

/** A document as JSON-LD: the prefix map, and the node objects of its graph */
export interface JsonLdGraph {
  context: Record<string, string>
  graph: Node[]
}

/**
 * Build the node graph without rendering it.
 *
 * The Turtle and N-Triples writers work from this rather than walking the
 * model again, so the three formats cannot end up describing the same document
 * differently.
 */
export function buildGraph(doc: ProvDocument): JsonLdGraph {
  const context: Record<string, string> = { ...REQUIRED_PREFIXES }
  for (const [prefix, uri] of doc.namespaces) context[prefix] = uri
  if (doc.defaultNamespace !== undefined) {
    context['@vocab'] = doc.defaultNamespace
    context['@base'] = doc.defaultNamespace
  }

  const hasDefaultNamespace = doc.defaultNamespace !== undefined
  const graph = writeBody(doc, hasDefaultNamespace)

  for (const [id, bundle] of doc.bundles) {
    graph.push({
      '@id': id,
      '@type': [BUNDLE_CLASS, ENTITY_CLASS],
      '@graph': writeBody(bundle, hasDefaultNamespace),
    })
  }

  return { context, graph }
}

export function serialize(doc: ProvDocument, pretty = true): string {
  const { context, graph } = buildGraph(doc)
  // No @id or @type out here — see the note at the top of this file.
  const document = { '@context': context, '@graph': graph }
  return pretty ? JSON.stringify(document, null, 2) : JSON.stringify(document)
}

// --- Reading ---

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [value]
}

/** The IRI a node reference points at, or undefined if the value is not one */
function referenceId(value: unknown): string | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const node = value as Node
    const id = node['@id']
    if (typeof id === 'string' && Object.keys(node).length === 1) return id
  }
  return undefined
}

/** Unwrap a typed literal to its value, leaving anything else as it stands */
function literalValue(value: unknown): unknown {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const node = value as Node
    if ('@value' in node) return node['@value']
  }
  return value
}

/** Read one relation's far end and its detail out of a qualified node */
function readQualified(
  qualified: Node,
  terms: RelationTerms,
): { object?: string; detail: Record<string, unknown> } {
  const fieldForProperty = new Map(Object.entries(terms.qualifiedFields).map(([f, p]) => [p, f]))
  const detail: Record<string, unknown> = {}
  let object: string | undefined

  for (const [property, raw] of Object.entries(qualified)) {
    if (property === '@id' || property === '@type') continue
    const field = fieldForProperty.get(property)
    const value = referenceId(raw) ?? literalValue(raw)
    if (field === terms.object) {
      if (typeof value === 'string') object = value
    } else if (field) {
      detail[field] = value
    } else if (property === 'prov:atTime') {
      detail.time = value
    } else {
      detail[property] = raw
    }
  }
  return { object, detail }
}

const RELATION_BY_PROPERTY = new Map<string, RelationTerms>(
  RELATIONS.map(terms => [terms.property, terms]),
)
const RELATION_BY_INVERSE = new Map<string, RelationTerms>(
  RELATIONS.flatMap(terms => (terms.inverseProperties ?? []).map(p => [p, terms] as const)),
)
const RELATION_BY_QUALIFIED = new Map<string, RelationTerms>(
  RELATIONS.map(terms => [terms.qualifiedProperty, terms]),
)
const RELATION_BY_SHORTCUT = new Map<string, RelationTerms>(
  RELATIONS.filter(terms => terms.shortcutProperty !== undefined)
    .map(terms => [terms.shortcutProperty as string, terms]),
)

/** A relation read off a node, held until shortcuts can be folded into it */
interface PendingRelation {
  terms: RelationTerms
  subject: string
  object: string
  detail: Record<string, unknown>
  id?: string
  /**
   * Read from a subtype property such as prov:wasRevisionOf. It states the
   * same fact as the plain property and as any qualified node beside it, so it
   * merges into those rather than standing as a second statement.
   */
  fromSubtype?: boolean
}

function addRelation(target: ProvDocument | Bundle, pending: PendingRelation): void {
  const { terms, subject, object, detail, id } = pending
  const attributes = { ...detail }
  // The endpoints travel as positional arguments.
  delete attributes[terms.subject]
  delete attributes[terms.object]

  switch (terms.collection) {
    case 'generations': target.wasGeneratedBy(subject, object, attributes, id); break
    case 'invalidations': target.wasInvalidatedBy(subject, object, attributes, id); break
    case 'usages': target.used(subject, object, attributes, id); break
    case 'derivations': target.wasDerivedFrom(subject, object, attributes, id); break
    case 'attributions': target.wasAttributedTo(subject, object, attributes, id); break
    case 'associations': target.wasAssociatedWith(subject, object, attributes, id); break
    case 'delegations': target.actedOnBehalfOf(subject, object, attributes, id); break
    case 'communications': target.wasInformedBy(subject, object, attributes, id); break
    case 'memberships': target.hadMember(subject, object, attributes, id); break
  }
}

/** What one node says, held until the whole body has been read */
interface NodeReading {
  id: string
  /** The PROV-O class the node declares, if any */
  declares?: 'entity' | 'activity' | 'agent'
  attributes: Record<string, unknown>
  relations: PendingRelation[]
  /** Times stated on the subject, e.g. prov:generatedAtTime, with the raw value kept */
  shortcuts: Array<{ terms: RelationTerms; property: string; value: unknown; raw: unknown }>
}

function readNode(node: Node): NodeReading | undefined {
  const id = node['@id']
  if (typeof id !== 'string') return undefined

  // Only the three base classes are dropped, because writing re-adds them.
  // Everything else — prov:Bundle, prov:SoftwareAgent, a domain type — is the
  // document saying something, and is kept.
  const baseClasses = new Set([ENTITY_CLASS, ACTIVITY_CLASS, AGENT_CLASS])
  const types = asArray(node['@type'] ?? []).filter((t): t is string => typeof t === 'string')
  const extraTypes = types.filter(t => !baseClasses.has(t))

  const reading: NodeReading = { id, attributes: {}, relations: [], shortcuts: [] }
  const { attributes, relations, shortcuts } = reading

  for (const [property, raw] of Object.entries(node)) {
    if (property === '@id' || property === '@type' || property === '@graph') continue

    // A derivation subtype is a property of its own in PROV-O.
    const subtype = DERIVATION_SUBTYPE_BY_PROPERTY.get(property)
    if (subtype) {
      const derivationTerms = RELATION_BY_PROPERTY.get('prov:wasDerivedFrom') as RelationTerms
      for (const value of asArray(raw)) {
        const object = referenceId(value)
        if (object) {
          relations.push({
            terms: derivationTerms,
            subject: id,
            object,
            detail: { type: subtype },
            fromSubtype: true,
          })
        }
      }
      continue
    }

    const binary = RELATION_BY_PROPERTY.get(property)
    if (binary) {
      for (const value of asArray(raw)) {
        const object = referenceId(value)
        if (object) relations.push({ terms: binary, subject: id, object, detail: {} })
      }
      continue
    }

    // The same fact stated from the other end.
    const inverse = RELATION_BY_INVERSE.get(property)
    if (inverse) {
      for (const value of asArray(raw)) {
        const subject = referenceId(value)
        if (subject) relations.push({ terms: inverse, subject, object: id, detail: {} })
      }
      continue
    }

    const qualified = RELATION_BY_QUALIFIED.get(property)
    if (qualified) {
      for (const value of asArray(raw)) {
        if (!value || typeof value !== 'object') continue
        const { object, detail } = readQualified(value as Node, qualified)
        if (!object) continue
        const nodeId = (value as Node)['@id']
        relations.push({
          terms: qualified,
          subject: id,
          object,
          detail,
          id: typeof nodeId === 'string' ? nodeId : undefined,
        })
      }
      continue
    }

    const shortcut = RELATION_BY_SHORTCUT.get(property)
    if (shortcut) {
      const first = asArray(raw)[0]
      shortcuts.push({ terms: shortcut, property, value: literalValue(first), raw: first })
      continue
    }

    if (property === 'prov:type') {
      for (const value of asArray(raw)) extraTypes.push(String(literalValue(value)))
      continue
    }

    const field = ATTRIBUTE_BY_PROPERTY.get(property)
    if (field) {
      attributes[field] = literalValue(raw)
      continue
    }

    // Anything else is a domain attribute, kept exactly as it arrived so it
    // survives the round trip even though the model cannot interpret it.
    attributes[property] = raw
  }

  if (extraTypes.length > 0) {
    attributes.type = extraTypes.length === 1 ? extraTypes[0] : extraTypes
  }

  if (types.includes(ACTIVITY_CLASS)) {
    reading.declares = 'activity'
  } else if (types.includes(AGENT_CLASS) || types.some(t => AGENT_SUBCLASSES.has(t))) {
    reading.declares = 'agent'
  } else if (types.includes(ENTITY_CLASS) || types.some(t => ENTITY_SUBCLASSES.has(t))) {
    reading.declares = 'entity'
  }

  return reading
}

/**
 * Commit a body's nodes, once all of them have been read.
 *
 * Resolving node by node would not work: prov:generatedAtTime sits on the
 * entity, while the generation itself is often stated from the activity as
 * prov:generated. A shortcut has to be able to find a relation another node
 * recorded.
 */
function commitBody(readings: NodeReading[], target: ProvDocument | Bundle): void {
  const relations = readings.flatMap(reading => reading.relations)

  for (const reading of readings) {
    for (const shortcut of reading.shortcuts) {
      const field = shortcut.terms.shortcutField as string
      const match = relations.find(
        r => r.terms === shortcut.terms && r.subject === reading.id && r.detail[field] === undefined,
      )
      if (match) {
        match.detail[field] = shortcut.value
      } else {
        // Nothing to attach to, so the time stands on its own. The raw value is
        // kept, typed literal and all, so it survives being written back out.
        reading.attributes[shortcut.property] = shortcut.raw
      }
    }
  }

  // An element is declared by its PROV-O class. A node carrying nothing but
  // relations is a subject, not a declaration — but one carrying attributes is
  // saying something about a thing, so it becomes an entity.
  for (const reading of readings) {
    const kind = reading.declares
      ?? (Object.keys(reading.attributes).length > 0 ? 'entity' : undefined)
    if (kind === 'activity') target.activity(reading.id, reading.attributes)
    else if (kind === 'agent') target.agent(reading.id, reading.attributes)
    else if (kind === 'entity') target.entity(reading.id, reading.attributes)
  }

  // A document may state one relation several ways — the plain property, a
  // subtype property, a qualified node. That is one statement, not three.
  const key = (r: PendingRelation) => [r.terms.collection, r.subject, r.object].join(' ')
  const substantial = relations.filter(
    r => !r.fromSubtype && (Object.keys(r.detail).length > 0 || r.id !== undefined),
  )
  const substantialKeys = new Set(substantial.map(key))

  // A subtype folds into the statement it describes, if there is one.
  for (const relation of relations) {
    if (!relation.fromSubtype) continue
    const host = substantial.find(r => key(r) === key(relation))
    if (host) host.detail.type = relation.detail.type
  }

  // Of the mergeable statements of one fact, keep the one that says most. A
  // document is free to list prov:wasDerivedFrom before prov:wasRevisionOf,
  // and the subtype must not be lost to the order they happen to appear in.
  const chosen = new Map<string, PendingRelation>()
  for (const relation of relations) {
    const isMergeable =
      relation.fromSubtype || (Object.keys(relation.detail).length === 0 && relation.id === undefined)
    if (!isMergeable || substantialKeys.has(key(relation))) continue
    const existing = chosen.get(key(relation))
    if (!existing || (relation.fromSubtype && !existing.fromSubtype)) {
      chosen.set(key(relation), relation)
    }
  }

  for (const relation of relations) {
    const isMergeable =
      relation.fromSubtype || (Object.keys(relation.detail).length === 0 && relation.id === undefined)
    if (isMergeable && chosen.get(key(relation)) !== relation) continue
    addRelation(target, relation)
  }
}

export function deserialize(input: string): ProvDocument {
  let json: unknown
  try {
    json = JSON.parse(input)
  } catch {
    throw new Error('Invalid JSON input')
  }
  if (typeof json !== 'object' || json === null) {
    throw new Error('JSON-LD must be a JSON object')
  }

  const root = json as Node
  const doc = new ProvDocument()

  const context = root['@context']
  if (context && typeof context === 'object' && !Array.isArray(context)) {
    for (const [term, value] of Object.entries(context as Record<string, unknown>)) {
      if (typeof value !== 'string') continue
      if (term === '@vocab' || term === '@base') {
        doc.setDefaultNamespace(value)
      } else if (!term.startsWith('@') && !(term in REQUIRED_PREFIXES)) {
        doc.addPrefix(term, value)
      }
    }
  }

  const graph = root['@graph']
  const nodes: unknown[] = Array.isArray(graph) ? graph : [root]

  const readings: NodeReading[] = []
  for (const candidate of nodes) {
    if (!candidate || typeof candidate !== 'object') continue
    const node = candidate as Node

    // A nested named graph is a bundle, and is read as a body of its own.
    if (Array.isArray(node['@graph'])) {
      const bundleId = node['@id']
      if (typeof bundleId === 'string') {
        const bundle = doc.bundle(bundleId)
        const inner: NodeReading[] = []
        for (const child of node['@graph'] as unknown[]) {
          if (!child || typeof child !== 'object') continue
          const reading = readNode(child as Node)
          if (reading) inner.push(reading)
        }
        commitBody(inner, bundle)
        continue
      }
    }

    const reading = readNode(node)
    if (reading) readings.push(reading)
  }

  commitBody(readings, doc)
  return doc
}
