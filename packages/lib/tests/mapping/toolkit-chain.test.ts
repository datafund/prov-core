/**
 * The Provenance Toolkit's chain JSON, read as it really comes out.
 *
 * The fixtures in ../fixtures/toolkit-chain were not typed by hand:
 * - single, linear, merge, depth-limited and cli-error are the stdout of
 *   `swarm-prov-upload chain get <hash> --follow --json`, run from the CLI's
 *   v0.14.0 source with its ChainClient mocked to return the records (the
 *   same way the CLI's own tests do), so key order, nulls and the top-level
 *   {chain, depth, root} are the CLI's.
 * - mcp-model is the swarm-provenance MCP server's own ChainProvenanceRecord
 *   model (development branch), dumped as JSON: the CLI's fields plus
 *   `expanded` and `read_error`.
 * - *-upper-case-query.* come from the MCP's own walk (ChainClient.
 *   get_provenance_chain at v0.3.2 and d310afe, undecorated, over a mocked
 *   contract), asked with an upper-case data hash: the text in both layouts
 *   and the record model from d310afe. The walk keys visited hashes as typed
 *   and reads neighbours in lower case, so it lists the queried record twice.
 * - mcp-text-* are the text that server's get_provenance_chain tool returns,
 *   produced by running handle_get_provenance_chain from a git archive of its
 *   v0.3.2 tag with its ChainClient mocked to return the records, so
 *   banners, caps, quoting and hints are the server's own. mcp-text-dev-*
 *   come the same way from its development branch at d310afe (after
 *   datafund/swarm_provenance_MCP#338 and datafund/swarm_provenance_MCP#345): Status carries " (on-chain record status)", a "Swarm reference:"
 *   line follows it, and an edge without a child reads "Transform (child data
 *   hash not recorded)". The other dev fixtures are byte-identical to the
 *   output of 6282361.
 * The hashes are invented.
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { _resetBlankNodeCounter } from '../../src/model/index.js'
import { chainToProvDocument, fromProvDocument } from '../../src/mapping/data-provenance.js'
import { fromToolkitChain, ChainInputError } from '../../src/mapping/toolkit-chain.js'

const dir = resolve(dirname(fileURLToPath(import.meta.url)), '../fixtures/toolkit-chain')
const text = (name: string) => readFileSync(resolve(dir, name), 'utf-8')
const json = (name: string) => JSON.parse(text(`${name}.json`))

const A = '1a'.repeat(32)
const B = '2b'.repeat(32)
const C = '3c'.repeat(32)
const D = '4d'.repeat(32)
const M = '5e'.repeat(32)
const E = '6f'.repeat(32)
const REF = '9f'.repeat(32)
const OWNER = '0x742d35Cc6634C0532925a3b844Bc454e4438f44e'
const OWNER2 = '0x8ba1f109551bD432803012645Ac136ddd64DBA72'

beforeEach(() => {
  _resetBlankNodeCounter()
})

/** The activity that generated an entity */
function generatingActivity(doc: ReturnType<typeof chainToProvDocument>, entityId: string) {
  const gens = [...doc.generations.values()].filter((g) => g.entity === entityId)
  expect(gens).toHaveLength(1)
  return doc.getActivity(gens[0].activity)!
}

function derivationPairs(doc: ReturnType<typeof chainToProvDocument>): string[][] {
  return [...doc.derivations.values()].map((d) => [d.generatedEntity, d.usedEntity])
}

describe('fromToolkitChain — CLI output, unchanged', () => {
  it('takes the CLI text exactly as printed, and the parsed object, to the same document', () => {
    const fromText = chainToProvDocument(text('linear.json')).serialize('prov-json')
    _resetBlankNodeCounter()
    const fromObject = chainToProvDocument(json('linear')).serialize('prov-json')
    expect(fromText).toBe(fromObject)
  })

  it('a single record becomes one anchored entity with its on-chain fields', () => {
    const doc = chainToProvDocument(json('single'))

    expect(doc.entities.size).toBe(1)
    const entity = doc.getEntity(`dp:${A}`)!
    expect(entity.getAttribute('prov:type')).toBe('dp:AnchoredData')
    expect(entity.getAttribute('dp:storageRef')).toBe(REF) // verbatim, no scheme added
    expect(entity.getAttribute('dp:dataType')).toBe('dataset')
    expect(entity.getAttribute('dp:status')).toBe('ACTIVE')
    expect(entity.getAttribute('prov:generatedAtTime')).toBe('2023-11-14T22:13:20.000Z')

    expect(doc.getAgent(`dp:${OWNER}`)).toBeDefined()
    expect(doc.derivations.size).toBe(0)
    expect(doc.delegations.size).toBe(0) // no notary in toolkit JSON
    expect(doc.validate().valid).toBe(true)
  })

  it('a linear chain becomes a derivation per edge, whatever order the walk listed it in', () => {
    // Queried from the leaf: the CLI lists C, B, A
    const doc = chainToProvDocument(json('linear'))

    expect(doc.entities.size).toBe(3)
    expect(derivationPairs(doc)).toHaveLength(2)
    expect(derivationPairs(doc)).toContainEqual([`dp:${C}`, `dp:${B}`])
    expect(derivationPairs(doc)).toContainEqual([`dp:${B}`, `dp:${A}`])
    expect(doc.getEntity(`dp:${A}`)!.getAttribute('prov:type')).toBe('dp:AnchoredData')
    expect(doc.getEntity(`dp:${C}`)!.getAttribute('prov:type')).toBe('dp:TransformedData')
    expect(doc.getAgent(`dp:${OWNER2}`)).toBeDefined()
    expect(doc.validate().valid).toBe(true)
  })

  it("puts each edge's description on the activity that generated the child, not on the parent", () => {
    // The CLI stores "Filtered and deduplicated" on A, the parent, as A's edge to B
    const doc = chainToProvDocument(json('linear'))

    const madeB = generatingActivity(doc, `dp:${B}`)
    expect(madeB.label).toBe('Filtered and deduplicated')
    expect(madeB.getAttribute('dp:description')).toBe('Filtered and deduplicated')

    const madeC = generatingActivity(doc, `dp:${C}`)
    expect(madeC.label).toBe('Trained a classifier')

    // The anchor of A carries no description: nothing produced A
    const madeA = generatingActivity(doc, `dp:${A}`)
    expect(madeA.label).toBeUndefined()

    // The activity used the parent
    const used = [...doc.usages.values()].filter((u) => u.activity === madeC.id)
    expect(used.map((u) => u.entity)).toEqual([`dp:${B}`])
  })

  it('a record with two parents gets one activity that used both, and two derivations', () => {
    const doc = chainToProvDocument(json('merge'))

    expect(doc.entities.size).toBe(3)
    const merged = derivationPairs(doc).filter(([child]) => child === `dp:${M}`)
    expect(merged.map(([, parent]) => parent).sort()).toEqual([`dp:${A}`, `dp:${D}`])

    const made = generatingActivity(doc, `dp:${M}`)
    // Both parents' edges say the same thing; it is stated once
    expect(made.label).toBe('Merged the two surveys')
    const used = [...doc.usages.values()].filter((u) => u.activity === made.id)
    expect(used.map((u) => u.entity).sort()).toEqual([`dp:${A}`, `dp:${D}`])

    expect(doc.getEntity(`dp:${M}`)!.getAttribute('dp:status')).toBe('RESTRICTED')
    expect(doc.validate().valid).toBe(true)
  })

  it('keeps every description when parents describe their edges to one child differently', () => {
    const input = json('merge')
    input.chain[2].transformations[0].description = 'Added the 2025 wave'
    const doc = chainToProvDocument(input)

    const made = generatingActivity(doc, `dp:${M}`)
    expect(made.label).toEqual(['Merged the two surveys', 'Added the 2025 wave'])
    expect(doc.validate().valid).toBe(true)
  })

  it('a depth-limited chain is read, says what it does not know, and claims nothing it cannot', () => {
    // From B at depth 1: A and C are listed with parents null
    const { chain, notes } = fromToolkitChain(json('depth-limited'))
    const doc = chainToProvDocument(chain)

    // A's parents were not read: it is not claimed to be an anchor
    const a = doc.getEntity(`dp:${A}`)!
    expect(a.getAttribute('prov:type')).toBeUndefined()
    expect([...doc.generations.values()].filter((g) => g.entity === `dp:${A}`)).toHaveLength(0)
    expect([...doc.attributions.values()].filter((t) => t.entity === `dp:${A}`)).toHaveLength(1)

    // C's parents were not read either, but B's edge names C as its child
    expect(derivationPairs(doc)).toContainEqual([`dp:${C}`, `dp:${B}`])
    expect(derivationPairs(doc)).toContainEqual([`dp:${B}`, `dp:${A}`])
    expect(generatingActivity(doc, `dp:${C}`).label).toBe('Trained a classifier')

    expect(notes).toHaveLength(2)
    expect(notes.join('\n')).toContain(`${A}: its parents were not read (the walk stopped at this node at its depth limit)`)
    expect(notes.join('\n')).toContain(`${C}: its parents were not read (the walk stopped at this node at its depth limit)`)
    expect(doc.validate().valid).toBe(true)
  })

  it('a complete chain with nothing left out has no notes', () => {
    for (const name of ['single', 'merge']) {
      expect(fromToolkitChain(json(name)).notes).toEqual([])
    }
  })

  it('notes accessors, which are not mapped', () => {
    // linear's A has one accessor on-chain
    expect(fromToolkitChain(json('linear')).notes).toEqual([
      `${A}: 1 accessor address is recorded on-chain but not mapped to PROV`,
    ])
  })

  it('notes a parent the chain does not list', () => {
    // The CLI does not print this itself: it lists every parent of an
    // expanded node, or fails. A chain with A's record removed shows it.
    const input = json('linear')
    input.chain.pop()
    input.depth = 2
    const { chain, notes } = fromToolkitChain(input)
    expect(notes).toEqual([
      `${A}: named as a parent of ${B} but not in the chain, so it appears without its own record`,
    ])
    expect(derivationPairs(chainToProvDocument(chain))).toContainEqual([`dp:${B}`, `dp:${A}`])
  })

  it('keeps an edge to a child the chain does not list, and says so', () => {
    const input = json('single')
    input.chain[0].transformations = [{ description: 'Anonymised', new_data_hash: B }]
    const { chain, notes } = fromToolkitChain(input)
    const doc = chainToProvDocument(chain)

    expect(derivationPairs(doc)).toEqual([[`dp:${B}`, `dp:${A}`]])
    expect(generatingActivity(doc, `dp:${B}`).label).toBe('Anonymised')
    expect(notes).toEqual([expect.stringContaining(`${B}: named as a child of ${A}`)])
    expect(doc.validate().valid).toBe(true)
  })

  it('reports an edge with no child hash instead of dropping it silently', () => {
    const input = json('single')
    input.chain[0].transformations = [{ description: 'Lost child', new_data_hash: null }]
    const { notes } = fromToolkitChain(input)
    expect(notes).toEqual([expect.stringContaining('"Lost child" has no child hash')])
  })

  it('treats 0x-prefixed and upper-case hashes as the same hash', () => {
    const input = json('linear')
    input.root = `0x${C.toUpperCase()}`
    input.chain[0].parents = [`0x${B.toUpperCase()}`]
    const doc = chainToProvDocument(input)
    expect(doc.entities.size).toBe(3)
    expect(derivationPairs(doc)).toContainEqual([`dp:${C}`, `dp:${B}`])
  })

  it('takes a root typed with an upper-case 0X, which the CLI prints as typed', () => {
    // `chain get 0X3C3C... --follow --json`: the walk lower-cases the hash and
    // strips the prefix, but root is printed exactly as it was given
    const input = json('linear')
    input.root = `0X${C.toUpperCase()}`
    input.chain[0].parents = [`0X${B}`]
    input.chain[1].transformations[0].new_data_hash = `0X${C}`
    const { chain } = fromToolkitChain(input)
    expect(chain.head.hash).toBe(C)
    const doc = chainToProvDocument(chain)
    expect(doc.entities.size).toBe(3)
    expect(derivationPairs(doc)).toContainEqual([`dp:${C}`, `dp:${B}`])
    expect(generatingActivity(doc, `dp:${C}`).label).toBe('Trained a classifier')
  })

  it('names the root record as the head', () => {
    const { chain } = fromToolkitChain(json('linear'))
    expect(chain.head.hash).toBe(C)
  })

  it('maps back through fromProvDocument with the description on the child', () => {
    const records = fromProvDocument(chainToProvDocument(json('linear')))
    const b = records.find((r) => r.hash === B)!
    expect(b.description).toBe('Filtered and deduplicated')
    expect(b.parents).toEqual([A])
    expect(b.owner).toBe(OWNER)
  })
})

describe('fromToolkitChain — the swarm-provenance MCP record model', () => {
  it('takes a bare list of records with expanded and read_error', () => {
    // max_depth=1 from B: C keeps its parents (the MCP reads them even at the
    // limit) and is marked expanded: false, because the depth limit cut off
    // its parent E, which is therefore not in the list
    const { chain, notes } = fromToolkitChain(json('mcp-model'))
    const doc = chainToProvDocument(chain)

    expect(doc.entities.size).toBe(4)
    expect(derivationPairs(doc)).toContainEqual([`dp:${B}`, `dp:${A}`])
    expect(derivationPairs(doc)).toContainEqual([`dp:${C}`, `dp:${B}`])
    expect(derivationPairs(doc)).toContainEqual([`dp:${C}`, `dp:${E}`])
    expect(doc.getEntity(`dp:${C}`)!.getAttribute('prov:type')).toBe('dp:TransformedData')
    expect(doc.getEntity(`dp:${A}`)!.getAttribute('dp:status')).toBe('DELETED')
    expect(notes).toEqual([
      expect.stringContaining(`${C}: not expanded (the depth limit was reached)`),
      expect.stringContaining(`${E}: named as a parent of ${C} but not in the list; the depth limit`),
    ])
    expect(doc.validate().valid).toBe(true)
  })

  it('says the depth limit stopped the walk before a left-out parent whose child was not expanded', () => {
    // In the MCP's walk (chain/client.py follow()), a neighbour past max_depth
    // is cut off and its node marked expanded: false. C is that node, E the parent.
    const { notes } = fromToolkitChain(json('mcp-model'))
    expect(notes.filter((n) => n.startsWith(`${E}:`))).toEqual([
      `${E}: named as a parent of ${C} but not in the list; the depth limit most likely stopped ` +
      `the walk before it (${C} was not expanded), otherwise the swarm-provenance MCP could not ` +
      `read it or it is not registered, so it appears without its own record`,
    ])
  })

  it('gives the read or registration reason for a left-out parent when no child was cut short', () => {
    // B is expanded, so the depth limit did not leave A out: the MCP's walk
    // skips a record it could not read, and a non-root hash that is not
    // registered, and the hash survives only in its child's parents
    const records = json('mcp-model').filter((r: { data_hash: string }) => r.data_hash !== A)
    const { notes } = fromToolkitChain(records)
    expect(notes.filter((n) => n.startsWith(`${A}:`))).toEqual([
      `${A}: named as a parent of ${B} but not in the list; the swarm-provenance MCP leaves out ` +
      `records it could not read and hashes that are not registered, so it appears without its own record`,
    ])
  })

  it('notes possibly missing children when both MCP link reads failed', () => {
    const records = json('mcp-model')
    records[0].parents = null
    records[0].read_error = 'child link read failed (ContractLogicError); parent read failed (ContractLogicError)'
    const { notes } = fromToolkitChain(records)
    const aboutB = notes.filter((n) => n.startsWith(`${B}:`))
    expect(aboutB).toEqual([
      `${B}: its parents could not be read (child link read failed (ContractLogicError); parent read failed (ContractLogicError)), so it may have parents the document does not show`,
      `${B}: its child links could not be read (child link read failed (ContractLogicError); parent read failed (ContractLogicError)), so some of its children may be missing from the document`,
    ])
  })

  it('takes the same list under "chain"', () => {
    const doc = chainToProvDocument({ chain: json('mcp-model') })
    expect(doc.entities.size).toBe(4)
  })

  it('says a failed parent read, not a depth limit, when an MCP record has parents null', () => {
    // In the MCP's walk, parents is None only when the parent read failed;
    // the depth limit shows as expanded: false with parents present
    const records = json('mcp-model')
    records[2].parents = null
    records[2].read_error = 'parent read failed: ContractLogicError'
    const { notes } = fromToolkitChain(records)
    const aboutA = notes.filter((n) => n.startsWith(`${A}:`))
    expect(aboutA).toEqual([
      `${A}: its parents could not be read (parent read failed: ContractLogicError), so it may have parents the document does not show`,
    ])
    expect(aboutA.join('\n')).not.toMatch(/walk stopped|depth limit/)
  })

  it('notes a node that was not expanded, and one whose links failed to read', () => {
    const records = json('mcp-model')
    records[0].expanded = false
    records[2].read_error = 'link read failed: ContractLogicError'
    const { notes } = fromToolkitChain(records)
    expect(notes.join('\n')).toContain(`${B}: not expanded`)
    expect(notes.join('\n')).toContain(`${A}: its child links could not be read (link read failed: ContractLogicError)`)
    expect(notes.join('\n')).not.toContain(`${A}: its parents`)
  })
})

describe('fromToolkitChain — the swarm-provenance MCP get_provenance_chain text', () => {
  // The records behind mcp-text-complete.txt: A and B merged into C, C into D
  const TRICKY = 'Joined "a" and \\b; tab\there, zero​width, été \u{1F600}'
  const STORAGE_NOTE = 'the get_provenance_chain text does not show storage references'
  const ACCESSOR_NOTE = 'the get_provenance_chain text does not show accessor addresses'

  function rejectsText(name: string | { text: string }, message: RegExp) {
    let error: unknown
    try {
      fromToolkitChain(typeof name === 'string' ? text(name) : name.text)
    } catch (err) {
      error = err
    }
    expect(error).toBeInstanceOf(ChainInputError)
    expect((error as Error).message).toMatch(message)
  }

  it('reads complete text into the same chain as the record model, without storage references', () => {
    const { chain, notes } = fromToolkitChain(text('mcp-text-complete.txt'))
    const model = [
      { data_hash: D, owner: OWNER2, timestamp: 1700000300, data_type: 'model', status: 2, parents: [C], transformations: [] },
      { data_hash: C, owner: OWNER, timestamp: 1700000200, data_type: 'dataset', status: 0, parents: [A, B],
        transformations: [{ description: 'Trained a classifier', new_data_hash: D }] },
      { data_hash: A, owner: OWNER, timestamp: 1700000000, data_type: 'dataset', status: 0, parents: [],
        transformations: [{ description: TRICKY, new_data_hash: C }] },
      { data_hash: B, owner: OWNER, timestamp: 1700000100, data_type: 'csv "v2"', status: 1, parents: [],
        transformations: [{ description: TRICKY, new_data_hash: C }] },
    ].map((r) => ({ ...r, expanded: true, read_error: null }))
    expect(chain).toEqual(fromToolkitChain(model).chain)
    // The first entry is the hash get_provenance_chain was asked about
    expect(chain.head.hash).toBe(D)
    expect(chain.records.every((r) => r.swarmRef === undefined)).toBe(true)
    expect(notes).toEqual([expect.stringContaining(STORAGE_NOTE), expect.stringContaining(ACCESSOR_NOTE)])

    const doc = chainToProvDocument(chain)
    expect(doc.validate().valid).toBe(true)
    expect(generatingActivity(doc, `dp:${C}`).getAttribute('dp:description')).toBe(TRICKY)
    expect(doc.getEntity(`dp:${D}`)!.getAttribute('dp:status')).toBe('DELETED')
    expect(doc.getEntity(`dp:${B}`)!.getAttribute('dp:dataType')).toBe('csv "v2"')
  })

  it('reads the time to the second, as the chain stores it', () => {
    const { chain } = fromToolkitChain(text('mcp-text-complete.txt'))
    // 2023-11-14 22:13:20 UTC in the text
    expect(chain.records.find((r) => r.hash === A)!.timestamp).toBe(1700000000)
  })

  it('decodes the escape the server writes for a hidden character outside the BMP', () => {
    // quote() escapes U+F0000 (private use) as \U000f0000, which JSON has no form for
    const { chain } = fromToolkitChain(text('mcp-text-private-use.txt'))
    expect(chain.records.find((r) => r.hash === B)!.description).toBe('pu \u{F0000} end')
  })

  it('notes an edge whose child hash is not recorded, as for the record model', () => {
    const { notes } = fromToolkitChain(text('mcp-text-no-child-hash.txt'))
    expect(notes).toEqual([
      `${A}: the transformation "legacy edge" has no child hash recorded, so it is not in the document`,
      expect.stringContaining(STORAGE_NOTE),
      expect.stringContaining(ACCESSOR_NOTE),
    ])
  })

  it('accepts CRLF line ends', () => {
    const { chain } = fromToolkitChain(text('mcp-text-complete.txt').replace(/\n/g, '\r\n'))
    expect(chain.records).toHaveLength(4)
  })

  it('refuses text behind an INCOMPLETE banner', () => {
    rejectsText('mcp-text-incomplete.txt', /^the swarm-provenance MCP tool get_provenance_chain says this lineage is partial \(INCOMPLETE: this lineage is partial: 1 node not expanded \(max_depth reached\)\.\)/)
    rejectsText('mcp-text-parent-read-failed.txt', /lineage is partial \(INCOMPLETE: this lineage is partial: 1 node could not be read\.\).*Retry/)
  })

  it('refuses text whose entries were capped', () => {
    rejectsText('mcp-text-output-capped.txt', /^get_provenance_chain capped its output: showing 83 of 199 entries\. It stops adding entries once its text passes 32 KiB \(32,768 characters\), so the lineage is not complete/)
  })

  it('refuses text with a list cut at 50 items', () => {
    rejectsText('mcp-text-many-parents.txt', /^get_provenance_chain left items out of a list \("\.\.\. and 1 more not shown"\)/)
  })

  it('refuses a description or type cut at 200 characters', () => {
    rejectsText('mcp-text-long-description.txt', new RegExp(`^${A}: get_provenance_chain cut a quoted value to 200 characters`))
  })

  it('refuses a registration time the server printed as unknown', () => {
    rejectsText('mcp-text-unknown-time.txt', new RegExp(`^${A}\\.Registered: expected a UTC time .* got "unknown"`))
  })

  it('refuses text that is cut short or edited', () => {
    const complete = text('mcp-text-complete.txt')
    // Cut before the closing line
    rejectsText({ text: complete.slice(0, complete.indexOf('Quoted values')) }, /^this get_provenance_chain text is cut short/)
    // An entry removed: the header still says 4
    const blocks = complete.split('\n\n')
    rejectsText({ text: [...blocks.slice(0, 1), ...blocks.slice(2)].join('\n\n') }, /^the get_provenance_chain header says 4 entries but the text has 3/)
    // A line that get_provenance_chain does not print
    rejectsText({ text: complete.replace(`   Parents: ${C}`, `   Parents: ${C}\n   Note: hello`) }, /line "   Note: hello" is not one get_provenance_chain prints/)
    // A shortened hash
    rejectsText({ text: complete.replace(`Parents: ${C}`, `Parents: ${C.slice(0, 12)}`) }, /\.parents\[0\]: expected 64 hex characters/)
    // An unknown status
    rejectsText({ text: complete.replace('Status: DELETED', 'Status: UNKNOWN (7)') }, /\.status: expected ACTIVE, RESTRICTED or DELETED, got "UNKNOWN \(7\)"/)
    // A record without its Parents line: the parent read failed
    rejectsText({ text: complete.replace(`\n   Parents: ${C}`, '') }, new RegExp(`^${D}: no Parents line`))
    // Text before the header that is not the server's banner
    rejectsText({ text: `Here is the chain:\n${complete}` }, /^unexpected text before the get_provenance_chain header/)
  })

  it('reads a complete text whose Type and description contain "No provenance chain found"', () => {
    // Anyone can write that phrase on-chain; it is not the tool's no-chain answer
    const { chain } = fromToolkitChain(text('mcp-text-phrase.txt'))
    expect(chain.records).toHaveLength(2)
    expect(chain.records[0].metadata!.dataType).toBe('No provenance chain found')
    expect(chain.records[1].description).toBe('No provenance chain found')
  })

  it('says a parent left out of a complete text is not registered', () => {
    // Without a banner no read failed and the depth limit cut nothing off;
    // the MCP's walk skips a linked hash that is not registered (datafund/swarm_provenance_MCP#265)
    const { notes } = fromToolkitChain(text('mcp-text-unlisted-parent.txt'))
    expect(notes.filter((n) => n.startsWith(`${A}:`))).toEqual([
      `${A}: named as a parent of ${B} but not in the list; get_provenance_chain printed no INCOMPLETE ` +
      'banner, so no read failed and the depth limit cut nothing off: the swarm-provenance MCP leaves ' +
      'out a linked hash that is not registered, so it appears without its own record',
    ])
  })

  it('accepts exactly 50 parents and exactly 50 child links, the most the tool lists uncapped', () => {
    const parents = fromToolkitChain(text('mcp-text-fifty-parents.txt')).chain
    expect(parents.head.parents).toHaveLength(50)
    const links = fromToolkitChain(text('mcp-text-fifty-links.txt')).chain
    expect(links.records).toHaveLength(51)
    expect(links.records.slice(1).every((r) => r.parents.length === 1 && r.description === 'split')).toBe(true)
  })

  it('accepts the longest text the tool prints without capping it', () => {
    const raw = text('mcp-text-under-cap.txt')
    // The tool checks the 32 KiB cap before each entry, so the last one may end past it
    expect(raw.length).toBeGreaterThan(32 * 1024 - 1000)
    expect(raw).not.toContain('output capped')
    const { chain } = fromToolkitChain(raw)
    expect(chain.records).toHaveLength(Number(/Provenance Chain \((\d+) entries\)/.exec(raw)![1]))
  })

  it('refuses an edge printed under another node', () => {
    const complete = text('mcp-text-complete.txt')
    const edited = complete.replace(`Edge: ${C} -> ${D}`, `Edge: ${A} -> ${D}`)
    rejectsText({ text: edited }, new RegExp(`^${C}: an Edge line starts at ${A}`))
  })
})

describe('fromToolkitChain — get_provenance_chain text with a Swarm reference line (MCP development)', () => {
  const STORAGE_NOTE = 'the get_provenance_chain text does not show storage references'

  it('reads the status label and the Swarm reference, and drops the storage note', () => {
    const { chain, notes } = fromToolkitChain(text('mcp-text-dev-complete.txt'))
    const old = fromToolkitChain(text('mcp-text-complete.txt')).chain
    // The same records as the v0.3.2 text, plus A's storage reference
    expect(chain.records.map((r) => r.hash)).toEqual(old.records.map((r) => r.hash))
    expect(chain.records.find((r) => r.hash === A)!.swarmRef).toBe(REF)
    expect(chain.records.filter((r) => r.swarmRef !== undefined)).toHaveLength(1)
    expect(chain.records.map((r) => r.metadata!.status)).toEqual(old.records.map((r) => r.metadata!.status))
    expect(notes.join('\n')).not.toContain(STORAGE_NOTE)
    expect(notes).toEqual([expect.stringContaining('does not show accessor addresses')])
    expect(chainToProvDocument(chain).getEntity(`dp:${A}`)!.getAttribute('dp:storageRef')).toBe(REF)
  })

  it('reads "none recorded" as no storage reference', () => {
    const { chain } = fromToolkitChain(text('mcp-text-dev-storage.txt'))
    expect(chain.records.find((r) => r.hash === A)!.swarmRef).toBe(REF)
    expect(chain.records.find((r) => r.hash === B)!.swarmRef).toBeUndefined()
    expect(chain.records.find((r) => r.hash === C)!.swarmRef).toBeUndefined()
  })

  it('notes a record whose contract version has no storage reference field', () => {
    const { chain, notes } = fromToolkitChain(text('mcp-text-dev-storage-unsupported.txt'))
    expect(chain.records[0].swarmRef).toBeUndefined()
    expect(notes).toEqual([
      `${A}: its contract version has no storage reference field ("not supported by this contract ` +
      'version"), so whether it has a storage reference is not known',
      expect.stringContaining('does not show accessor addresses'),
    ])
  })

  it("reads the development wording for an edge without a child, 'child data hash not recorded'", () => {
    // d310afe (datafund/swarm_provenance_MCP#345) renamed 'child hash' to 'child data hash' in this line
    const { chain, notes } = fromToolkitChain(text('mcp-text-dev-no-child-hash.txt'))
    expect(chain.records).toHaveLength(1)
    expect(notes).toEqual([
      `${A}: the transformation "legacy edge" has no child hash recorded, so it is not in the document`,
      expect.stringContaining('does not show accessor addresses'),
    ])
  })

  it('refuses the development text behind an INCOMPLETE banner', () => {
    expect(() => fromToolkitChain(text('mcp-text-dev-incomplete.txt'))).toThrow(/get_provenance_chain says this lineage is partial/)
  })

  it('refuses a Swarm reference line it does not know, and one in the wrong place', () => {
    const dev = text('mcp-text-dev-storage.txt')
    expect(() => fromToolkitChain(dev.replace(`Swarm reference: ${REF}`, 'Swarm reference: 9f9f'))).toThrow(
      new RegExp(`^${A}\\.Swarm reference: expected 64 hex characters, "none recorded" or "not supported by this contract version", got "9f9f"`),
    )
    // The development format without its Swarm reference line
    expect(() => fromToolkitChain(dev.replace(`\n   Swarm reference: ${REF}`, ''))).toThrow(
      new RegExp(`^${A}: no Swarm reference line after a status with " \\(on-chain record status\\)"`),
    )
    // A Swarm reference line under a v0.3.2 status
    const old = text('mcp-text-complete.txt').replace('   Status: DELETED', '   Status: DELETED\n   Swarm reference: none recorded')
    expect(() => fromToolkitChain(old)).toThrow(new RegExp(`^${D}: a Swarm reference line after a status without`))
  })
})

describe('fromToolkitChain — malformed input fails clearly', () => {
  /** Expect a ChainInputError whose message matches, never another error */
  function rejects(input: unknown, message: RegExp) {
    let error: unknown
    try {
      chainToProvDocument(input as never)
    } catch (err) {
      error = err
    }
    expect(error).toBeInstanceOf(ChainInputError)
    expect((error as Error).message).toMatch(message)
    // Reading toolkit JSON as OnChainRecords used to throw this TypeError
    expect((error as Error).message).not.toMatch(/Cannot read properties/)
  }

  const linear = () => json('linear')

  it('refuses an object without "chain"', () => {
    const { chain: _, ...rest } = linear()
    rejects(rest, /^chain: missing/)
  })

  it('refuses "chain" that is not an array', () => {
    rejects({ ...linear(), chain: { data_hash: A } }, /^chain: expected an array of records, got an object/)
  })

  it('refuses an empty chain', () => {
    rejects({ chain: [], depth: 0, root: A }, /chain is empty/)
    rejects([], /the record list is empty/)
  })

  it('refuses a record without data_hash, or with the wrong type', () => {
    const missing = linear()
    delete missing.chain[1].data_hash
    rejects(missing, /^chain\[1\]\.data_hash: expected 64 hex characters, got nothing/)

    const number = linear()
    number.chain[0].data_hash = 42
    rejects(number, /^chain\[0\]\.data_hash: expected 64 hex characters, got number 42/)

    const short = linear()
    short.chain[0].data_hash = 'abc'
    rejects(short, /^chain\[0\]\.data_hash: expected 64 hex characters, got the string "abc"/)
  })

  it('refuses wrong types in the other fields, naming each', () => {
    const cases: [string, (r: Record<string, unknown>) => void, RegExp][] = [
      ['owner', (r) => { r.owner = 'nobody' }, /^chain\[2\]\.owner: expected an Ethereum address/],
      ['timestamp', (r) => { r.timestamp = '1700000000' }, /^chain\[2\]\.timestamp: expected Unix seconds/],
      ['data_type', (r) => { r.data_type = 7 }, /^chain\[2\]\.data_type: expected a string/],
      ['storage_ref', (r) => { r.storage_ref = 5 }, /^chain\[2\]\.storage_ref: expected a string or null/],
      ['status', (r) => { r.status = 'ACTIVE' }, /^chain\[2\]\.status: expected 0 \(ACTIVE\)/],
      ['parents', (r) => { r.parents = A }, /^chain\[2\]\.parents: expected an array of hashes or null/],
      ['parent hash', (r) => { r.parents = ['xyz'] }, /^chain\[2\]\.parents\[0\]: expected 64 hex characters/],
      ['transformations', (r) => { r.transformations = 'none' }, /^chain\[2\]\.transformations: expected an array/],
      ['description', (r) => { r.transformations = [{ description: 3, new_data_hash: B }] }, /^chain\[2\]\.transformations\[0\]\.description: expected a string/],
      ['new_data_hash', (r) => { r.transformations = [{ description: 'x', new_data_hash: 'b' }] }, /^chain\[2\]\.transformations\[0\]\.new_data_hash: expected 64 hex/],
      ['expanded', (r) => { r.expanded = 'no' }, /^chain\[2\]\.expanded: expected true or false/],
    ]
    for (const [, mutate, message] of cases) {
      const input = linear()
      mutate(input.chain[2])
      rejects(input, message)
    }
  })

  it('refuses a record that is not an object', () => {
    rejects({ chain: ['hello'] }, /^chain\[0\]: expected a record object, got the string "hello"/)
  })

  it('refuses a root that is not in the chain', () => {
    rejects({ ...linear(), root: D }, new RegExp(`^root: ${D} is not one of the records`))
  })

  it('refuses a depth that does not match the records, as a cut-short input', () => {
    const input = linear()
    input.chain.pop()
    rejects(input, /^depth is 3 but chain has 2 record\(s\)/)
  })

  it('refuses a hash listed twice', () => {
    const input = linear()
    input.chain.push(input.chain[0])
    input.depth = 4
    rejects(input, /^chain\[3\]\.data_hash: .* is listed twice/)
  })

  it('says why the swarm-provenance MCP lists the queried record twice: it was asked in upper case', () => {
    const why = new RegExp(
      `^chain\\[2\\]\\.data_hash: ${A} is listed twice: the swarm-provenance MCP lists the queried record ` +
      'twice when the hash is given in upper case.*ask get_provenance_chain again with the hash in lower case',
    )
    rejects(text('mcp-text-upper-case-query.txt'), why)
    rejects(text('mcp-text-dev-upper-case-query.txt'), why)
    rejects(json('mcp-model-upper-case-query'), why)
  })

  it('keeps the generic error for a duplicate that is not the queried record', () => {
    const records = json('mcp-model-upper-case-query')
    // B listed twice instead of the root A
    records[2] = records[1]
    rejects(records, /^chain\[2\]\.data_hash: .* is listed twice; the toolkit lists each record once$/)
    // The reason is the MCP walk's; CLI JSON with its root listed twice keeps the generic error
    const cli = linear()
    cli.chain.push(cli.chain.find((r: { data_hash: string }) => r.data_hash === cli.root.toLowerCase())!)
    cli.depth = 4
    rejects(cli, /is listed twice; the toolkit lists each record once$/)
  })

  it("passes on the CLI's own error document", () => {
    rejects(json('cli-error'), /the toolkit reported an error instead of a chain \(not_registered: (1a)+ is not registered on-chain\.\)/)
  })

  it('refuses the CLI text output and says --json is missing', () => {
    // `chain get <hash> --follow` without --json, as CLI v0.14.0 prints it
    rejects(text('cli-text.txt'), /text output of `swarm-prov-upload chain get --follow`.*without --json.*chain get <hash> --follow --json/)
    let message = ''
    try { chainToProvDocument(text('cli-text.txt')) } catch (err) { message = (err as Error).message }
    expect(message).not.toMatch(/MCP/)
  })

  it("says the hash is not registered for the MCP's no-chain text", () => {
    // What get_provenance_chain prints for an unregistered hash (server.py, handle_get_provenance_chain)
    const notFound = `⛓️  No provenance chain found\n\n   Data Hash: ${A}\n   The hash is not registered on-chain.`
    rejects(notFound, /get_provenance_chain saying the hash is not registered on-chain, so there is no chain to convert/)
  })

  it('gives other MCP tools\' text the generic not-JSON error, not the chain one', () => {
    // get_provenance (one record) also starts with the chain emoji
    const record = `⛓️  Provenance Record\n\n   Data Hash: ${A}\n   Owner: ${OWNER}\n   Status: ACTIVE`
    rejects(record, /^the input is not JSON/)
    let message = ''
    try { chainToProvDocument(record) } catch (err) { message = (err as Error).message }
    expect(message).not.toMatch(/get_provenance_chain/)
  })

  it('recognises get_provenance_chain text behind an INCOMPLETE banner, and with one entry', () => {
    const one = `INCOMPLETE: max_depth reached\n\n⛓️  Provenance Chain (1 entry)\n\n${A}\n   Owner: ${OWNER}`
    rejects(one, /^the swarm-provenance MCP tool get_provenance_chain says this lineage is partial/)
    const cut = `⛓️  Provenance Chain (1 entry)\n\n${A}\n   Owner: ${OWNER}`
    rejects(cut, /^this get_provenance_chain text is cut short/)
  })

  it('refuses text that is not JSON', () => {
    rejects('{"chain": [', /^the input is not JSON/)
  })

  it('refuses a ProvenanceChain whose records have the toolkit field names', () => {
    // Toolkit records passed as OnChainRecords, the input that used to crash
    rejects({ head: linear().chain[0], records: linear().chain }, /^records\[0\]\.hash: expected a non-empty string \(this record has data_hash/)
  })

  it('refuses something that is neither shape', () => {
    rejects(42, /expected a ProvenanceChain .* or the Provenance Toolkit's chain JSON/)
    rejects(null, /expected a ProvenanceChain/)
    // A non-object inside JSON text goes to the toolkit reader, which says what it wanted
    rejects('42', /expected the output of `swarm-prov-upload chain get <hash> --follow --json`/)
  })
})
