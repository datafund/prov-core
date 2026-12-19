/**
 * PROV-CONSTRAINTS Validator
 *
 * Implements: https://www.w3.org/TR/prov-constraints/
 *
 * Constraint categories:
 *
 * Time-ordering checks apply where explicit times are recorded; PROV's
 * inferred event ordering is not computed.
 *
 * 0. Naming (PROV-DM qualified names)
 *    - Every attribute name must resolve: prefixed, a PROV-DM attribute, or
 *      covered by a declared default namespace
 *
 * 1. Type Constraints (Section 6.1)
 *    - Entity and Activity are disjoint types — an identifier
 *      cannot denote both an entity and an activity
 *    - Agent is NOT disjoint — an entity or activity can also be an agent
 *
 * 2. Uniqueness Constraints (Section 6.2)
 *    - An entity is invalidated at most once by any one activity
 *
 * 3. Ordering Constraints (Section 6.3)
 *    - Start of activity must precede or equal its end
 *    - Generation time must fall within the associated activity's interval
 *    - Usage time must fall within the associated activity's interval
 *    - Invalidation time must fall within the associated activity's interval
 *    - An entity cannot be invalidated before it was generated
 *    - An entity cannot be used after it was invalidated
 *
 * 4. Impossibility Constraints (Section 6.4)
 *    - No entity can be derived from itself via a cycle of
 *      wasDerivedFrom relations (strict derivation cycles)
 *    - An empty collection cannot have members
 */

import type { ProvDocument } from '../model/document.js'
import { EMPTY_COLLECTION_TYPE } from '../model/entity.js'
import { resolvesAsAttributeName, unresolvableNameAdvice } from '../model/attributes.js'

/** Result of a single constraint check */
export interface ConstraintViolation {
  /** Which constraint was violated */
  constraint: string
  /** W3C spec section reference */
  section: string
  /** Severity: error (invalid) or warning (suspicious) */
  severity: 'error' | 'warning'
  /** Human-readable explanation */
  message: string
  /** Identifiers of the elements involved */
  elements: string[]
}

/** Result of validating a document against PROV-CONSTRAINTS */
export interface ValidationResult {
  /** Whether the document is valid (no errors; warnings allowed) */
  valid: boolean
  /** List of constraint violations found */
  violations: ConstraintViolation[]
  /** Number of elements checked */
  stats: {
    entities: number
    activities: number
    agents: number
    relations: number
  }
}

// --- Naming (PROV-DM qualified names) ---

/**
 * An attribute name that resolves to nothing is not a validity question PROV-CONSTRAINTS
 * covers, but it is the difference between a document the standard toolchain reads and
 * one it refuses outright — so validate() reports it rather than leaving the caller to
 * discover it at serialization time.
 */
function checkNamingConstraints(doc: ProvDocument): ConstraintViolation[] {
  const violations: ConstraintViolation[] = []
  const hasDefaultNamespace = doc.defaultNamespace !== undefined

  const elements: Array<[string, ReadonlyMap<string, { attributes: Record<string, unknown> }>]> = [
    ['Entity', doc.entities],
    ['Activity', doc.activities],
    ['Agent', doc.agents],
  ]

  for (const [kind, collection] of elements) {
    for (const [id, element] of collection) {
      for (const key of Object.keys(element.attributes)) {
        if (resolvesAsAttributeName(key, hasDefaultNamespace)) continue
        violations.push({
          constraint: 'unresolvable-attribute-name',
          section: 'PROV-DM qualified names',
          severity: 'error',
          message: `${kind} "${id}": ${unresolvableNameAdvice(key)}`,
          elements: [id],
        })
      }
    }
  }

  return violations
}

// --- Type Constraints (Section 6.1) ---

function checkTypeConstraints(doc: ProvDocument): ConstraintViolation[] {
  const violations: ConstraintViolation[] = []

  // Entity and Activity are disjoint — an ID cannot appear as both
  for (const entityId of doc.entities.keys()) {
    if (doc.activities.has(entityId)) {
      violations.push({
        constraint: 'type-disjointness',
        section: '6.1',
        severity: 'error',
        message: `Identifier "${entityId}" is used as both an entity and an activity. Entity and Activity are disjoint types in PROV-DM.`,
        elements: [entityId],
      })
    }
  }

  // Note: Agent is NOT disjoint — an entity or activity CAN also be an agent.
  // This is by design in PROV-DM (e.g., a SoftwareAgent is both an entity and an agent).

  return violations
}

// --- Uniqueness Constraints (Section 6.2) ---

function checkUniquenessConstraints(doc: ProvDocument): ConstraintViolation[] {
  const violations: ConstraintViolation[] = []

  // An entity is invalidated at most once by any one activity — a second
  // statement of the same invalidation is not a second event.
  const seen = new Set<string>()
  for (const invalidation of doc.invalidations.values()) {
    const key = `${invalidation.entity}\u0000${invalidation.activity}`
    if (seen.has(key)) {
      violations.push({
        constraint: 'unique-invalidation',
        section: '6.2',
        severity: 'error',
        message: `Entity "${invalidation.entity}" is invalidated more than once by activity "${invalidation.activity}". An entity can only stop being valid once.`,
        elements: [invalidation.entity, invalidation.activity],
      })
    }
    seen.add(key)
  }

  return violations
}

// --- Ordering Constraints (Section 6.3) ---

/**
 * Group relations by the entity they concern.
 *
 * The invalidation checks pair each invalidation against the generations and
 * usages of the same entity. Scanning for them would make validation quadratic
 * in the number of statements, which bites on documents large enough to be
 * worth validating.
 */
function indexByEntity<T extends { entity: string }>(
  relations: ReadonlyMap<string, T>,
): Map<string, T[]> {
  const index = new Map<string, T[]>()
  for (const relation of relations.values()) {
    const existing = index.get(relation.entity)
    if (existing) {
      existing.push(relation)
    } else {
      index.set(relation.entity, [relation])
    }
  }
  return index
}

function parseTime(timeStr: string | undefined): number | null {
  if (!timeStr) return null
  const t = Date.parse(timeStr)
  return isNaN(t) ? null : t
}

function checkOrderingConstraints(doc: ProvDocument): ConstraintViolation[] {
  const violations: ConstraintViolation[] = []

  // Activity start must precede or equal end
  for (const [id, activity] of doc.activities) {
    const start = parseTime(activity.startTime)
    const end = parseTime(activity.endTime)
    if (start !== null && end !== null && start > end) {
      violations.push({
        constraint: 'activity-ordering',
        section: '6.3',
        severity: 'error',
        message: `Activity "${id}" has startTime (${activity.startTime}) after endTime (${activity.endTime}).`,
        elements: [id],
      })
    }
  }

  // Generation time must fall within the associated activity's interval
  for (const [, gen] of doc.generations) {
    const genTime = parseTime(gen.time)
    if (genTime === null) continue

    const activity = doc.getActivity(gen.activity)
    if (!activity) continue

    const start = parseTime(activity.startTime)
    const end = parseTime(activity.endTime)

    if (start !== null && genTime < start) {
      violations.push({
        constraint: 'generation-within-activity',
        section: '6.3',
        severity: 'error',
        message: `Generation of "${gen.entity}" at ${gen.time} is before the start of activity "${gen.activity}" at ${activity.startTime}.`,
        elements: [gen.entity, gen.activity],
      })
    }
    if (end !== null && genTime > end) {
      violations.push({
        constraint: 'generation-within-activity',
        section: '6.3',
        severity: 'error',
        message: `Generation of "${gen.entity}" at ${gen.time} is after the end of activity "${gen.activity}" at ${activity.endTime}.`,
        elements: [gen.entity, gen.activity],
      })
    }
  }

  // Usage time must fall within the associated activity's interval
  for (const [, usage] of doc.usages) {
    const useTime = parseTime(usage.time)
    if (useTime === null) continue

    const activity = doc.getActivity(usage.activity)
    if (!activity) continue

    const start = parseTime(activity.startTime)
    const end = parseTime(activity.endTime)

    if (start !== null && useTime < start) {
      violations.push({
        constraint: 'usage-within-activity',
        section: '6.3',
        severity: 'error',
        message: `Usage of "${usage.entity}" at ${usage.time} is before the start of activity "${usage.activity}" at ${activity.startTime}.`,
        elements: [usage.entity, usage.activity],
      })
    }
    if (end !== null && useTime > end) {
      violations.push({
        constraint: 'usage-within-activity',
        section: '6.3',
        severity: 'error',
        message: `Usage of "${usage.entity}" at ${usage.time} is after the end of activity "${usage.activity}" at ${activity.endTime}.`,
        elements: [usage.entity, usage.activity],
      })
    }
  }

  // Invalidation time must fall within the associated activity's interval
  for (const invalidation of doc.invalidations.values()) {
    const invalidTime = parseTime(invalidation.time)
    if (invalidTime === null) continue

    const activity = doc.getActivity(invalidation.activity)
    if (!activity) continue

    const start = parseTime(activity.startTime)
    const end = parseTime(activity.endTime)

    if (start !== null && invalidTime < start) {
      violations.push({
        constraint: 'invalidation-within-activity',
        section: '6.3',
        severity: 'error',
        message: `Invalidation of "${invalidation.entity}" at ${invalidation.time} is before the start of activity "${invalidation.activity}" at ${activity.startTime}.`,
        elements: [invalidation.entity, invalidation.activity],
      })
    }
    if (end !== null && invalidTime > end) {
      violations.push({
        constraint: 'invalidation-within-activity',
        section: '6.3',
        severity: 'error',
        message: `Invalidation of "${invalidation.entity}" at ${invalidation.time} is after the end of activity "${invalidation.activity}" at ${activity.endTime}.`,
        elements: [invalidation.entity, invalidation.activity],
      })
    }
  }

  // An entity cannot be invalidated before it was generated, nor used after
  if (doc.invalidations.size > 0) {
    const generationsByEntity = indexByEntity(doc.generations)
    const usagesByEntity = indexByEntity(doc.usages)

    for (const invalidation of doc.invalidations.values()) {
      const invalidTime = parseTime(invalidation.time)
      if (invalidTime === null) continue

      for (const gen of generationsByEntity.get(invalidation.entity) ?? []) {
        const genTime = parseTime(gen.time)
        if (genTime === null) continue

        if (invalidTime < genTime) {
          violations.push({
            constraint: 'generation-precedes-invalidation',
            section: '6.3',
            severity: 'error',
            message: `Entity "${invalidation.entity}" is invalidated at ${invalidation.time}, before it was generated at ${gen.time}.`,
            elements: [invalidation.entity],
          })
        }
      }

      for (const usage of usagesByEntity.get(invalidation.entity) ?? []) {
        const useTime = parseTime(usage.time)
        if (useTime === null) continue

        if (useTime > invalidTime) {
          violations.push({
            constraint: 'usage-precedes-invalidation',
            section: '6.3',
            severity: 'error',
            message: `Entity "${invalidation.entity}" is used by activity "${usage.activity}" at ${usage.time}, after it was invalidated at ${invalidation.time}.`,
            elements: [invalidation.entity, usage.activity],
          })
        }
      }
    }
  }

  return violations
}

// --- Impossibility Constraints (Section 6.4) ---

function checkImpossibilityConstraints(doc: ProvDocument): ConstraintViolation[] {
  const violations: ConstraintViolation[] = []

  // Build derivation graph: generatedEntity → usedEntity
  const derivationEdges = new Map<string, Set<string>>()
  for (const deriv of doc.derivations.values()) {
    let targets = derivationEdges.get(deriv.generatedEntity)
    if (!targets) {
      targets = new Set()
      derivationEdges.set(deriv.generatedEntity, targets)
    }
    targets.add(deriv.usedEntity)
  }

  // Detect cycles via DFS
  const visited = new Set<string>()
  const inStack = new Set<string>()

  function dfs(node: string, path: string[]): boolean {
    if (inStack.has(node)) {
      // Found cycle — extract the cycle from path
      const cycleStart = path.indexOf(node)
      const cycle = path.slice(cycleStart)
      cycle.push(node)
      violations.push({
        constraint: 'derivation-cycle',
        section: '6.4',
        severity: 'error',
        message: `Derivation cycle detected: ${cycle.join(' → ')}. An entity cannot be derived from itself.`,
        elements: cycle,
      })
      return true
    }

    if (visited.has(node)) return false

    visited.add(node)
    inStack.add(node)
    path.push(node)

    const targets = derivationEdges.get(node)
    if (targets) {
      for (const target of targets) {
        dfs(target, path)
      }
    }

    path.pop()
    inStack.delete(node)
    return false
  }

  for (const node of derivationEdges.keys()) {
    if (!visited.has(node)) {
      dfs(node, [])
    }
  }

  // An empty collection has no members, by definition
  for (const membership of doc.memberships.values()) {
    const collection = doc.getEntity(membership.collection)
    if (collection?.hasType(EMPTY_COLLECTION_TYPE)) {
      violations.push({
        constraint: 'empty-collection-membership',
        section: '6.4',
        severity: 'error',
        message: `Collection "${membership.collection}" is typed ${EMPTY_COLLECTION_TYPE} but has "${membership.entity}" as a member.`,
        elements: [membership.collection, membership.entity],
      })
    }
  }

  return violations
}

// --- Public API ---

/**
 * Validate a ProvDocument against W3C PROV-CONSTRAINTS.
 *
 * Returns a ValidationResult with:
 * - valid: true if no errors (warnings are allowed)
 * - violations: list of constraint violations with explanations
 * - stats: count of elements checked
 */
export function validate(doc: ProvDocument): ValidationResult {
  const violations: ConstraintViolation[] = [
    ...checkNamingConstraints(doc),
    ...checkTypeConstraints(doc),
    ...checkUniquenessConstraints(doc),
    ...checkOrderingConstraints(doc),
    ...checkImpossibilityConstraints(doc),
  ]

  const relationCount =
    doc.generations.size +
    doc.invalidations.size +
    doc.usages.size +
    doc.derivations.size +
    doc.attributions.size +
    doc.associations.size +
    doc.delegations.size +
    doc.communications.size +
    doc.memberships.size

  return {
    valid: violations.every(v => v.severity !== 'error'),
    violations,
    stats: {
      entities: doc.entities.size,
      activities: doc.activities.size,
      agents: doc.agents.size,
      relations: relationCount,
    },
  }
}
