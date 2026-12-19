# DataProvenance <-> W3C PROV Mapping

This document describes the bidirectional mapping between the existing DataProvenance smart contract model and the W3C PROV standard. The mapping is implemented in `packages/lib/src/mapping/data-provenance.ts`.

## Background

The DataProvenance smart contract (deployed on Base Sepolia) records provenance as content hashes with ownership, timestamps, and parent-child relationships (transforms). The W3C PROV standard provides a richer, standardized vocabulary for expressing the same concepts with greater detail and interoperability.

The contract does not record a notary. Its `DataRecord` has no notary field, and the toolkit's chain JSON has none either, so `fromToolkitChain()` sets `notary` to the zero address. The toolkit's gateway can sign an upload as a notary, with an EIP-191 signature that it stores with the document on Swarm, not on chain. prov-core does not read that signature. A `dp:Notary` agent appears only if you set the `notary` field of an `OnChainRecord` yourself to an address other than the zero address.

## Mapping Table

### Contract -> W3C PROV

| DataProvenance Concept | W3C PROV Concept | Notes |
|------------------------|------------------|-------|
| Content hash (`bytes32`) | `prov:Entity` (identifier) | Hash becomes the entity ID: `dp:{hash}` |
| `anchor_hash` operation | `prov:Activity` + `prov:wasGeneratedBy` | Activity type: `dp:AnchorActivity` |
| `record_transform` operation | `prov:Activity` + `prov:wasDerivedFrom` | Activity type: `dp:TransformActivity` |
| `record_merge_transform` | `prov:Activity` + multiple `prov:wasDerivedFrom` | Activity type: `dp:TransformActivity` |
| Owner address (`address`) | `prov:Agent` + `prov:wasAttributedTo` | Agent type: `dp:WalletOwner` |
| `notary` address (set by the caller; not in the contract) | `prov:Agent` + `prov:actedOnBehalfOf` the owner | Agent type: `dp:Notary` |
| `notary` is the zero address (`0x000...`) | No notary agent | The owner is the only agent |
| Timestamp (`uint256`) | `prov:generatedAtTime` | Converted from Unix epoch to ISO 8601 |
| Parent hash(es) | `prov:wasDerivedFrom` (usedEntity) | Each parent becomes a derivation source |
| Swarm reference | `dp:storageRef` on Entity | Value: the reference exactly as given, with no scheme added. The toolkit prints a Swarm reference as 64 hexadecimal characters with no `bzz://` prefix, so documents built from its output hold that form |
| Provenance chain | Recursive `prov:wasDerivedFrom` | Chain becomes a derivation tree |

### W3C PROV -> Contract (Lossy)

Converting from W3C PROV to the on-chain model is inherently lossy because the contract model is simpler:

| W3C PROV Concept | DataProvenance Concept | What is lost |
|------------------|------------------------|-------------|
| `prov:Entity` | Content hash | Labels, types, extra attributes |
| `prov:Activity` | Implicit (anchor or transform) | Activity details, times, names |
| `prov:Agent` (first) | Owner address | Only one owner per record |
| `prov:Agent` of type `dp:Notary` | Not read: `notary` is always the zero address | The notary |
| `prov:wasGeneratedBy` | `anchor_hash` (if no parents) | Qualified relation details |
| `prov:wasDerivedFrom` | `record_transform` parent | Only direct parents, no chain |
| `prov:wasAttributedTo` | Owner field | Only primary owner |
| `prov:actedOnBehalfOf` | Not read | The delegation |
| `prov:generatedAtTime` | Timestamp | Stored as Unix epoch |
| `dp:storageRef` | Swarm reference (`swarmRef`) | Nothing: any non-empty value is read back as it is, with or without a scheme. If the entity has no `dp:storageRef`, its `prov:atLocation` value is read instead, whatever it holds |
| Bundles | Not supported | Flattened to single record |
| Qualified relations | Not supported | Simplified to basic relations |
| Multiple agents | Not supported | Only the owner is kept |
| `prov:used` | Not supported | Activity detail lost |
| `prov:wasAssociatedWith` | Partially (owner) | Association details lost |
| `prov:wasInformedBy` | Not supported | Activity-activity links lost |

## Examples

### Example 1: Anchor Hash -> W3C PROV

**On-chain record:**
```json
{
  "hash": "0xabc123",
  "owner": "0x742d35Cc",
  "timestamp": 1716451200,
  "notary": "0x0000000000000000000000000000000000000000",
  "parents": [],
  "swarmRef": "def456"
}
```

`def456` stands for a Swarm reference. A real one is 64 hexadecimal characters, which is how the toolkit prints it. `toProvDocument()` copies `swarmRef` to `dp:storageRef` exactly as given: an input of `bzz://def456` gives `"dp:storageRef": "bzz://def456"`.

**W3C PROV-JSON (actual output from `toProvDocument()`):**
```json
{
  "prefix": {
    "dp": "http://dataprovenance.app/ns/",
    "prov": "http://www.w3.org/ns/prov#"
  },
  "entity": {
    "dp:0xabc123": {
      "prov:generatedAtTime": "2024-05-23T08:00:00.000Z",
      "prov:type": "dp:AnchoredData",
      "dp:storageRef": "def456"
    }
  },
  "activity": {
    "dp:anchor-0xabc123": {
      "prov:type": "dp:AnchorActivity",
      "prov:startTime": "2024-05-23T08:00:00.000Z",
      "prov:endTime": "2024-05-23T08:00:00.000Z"
    }
  },
  "agent": {
    "dp:0x742d35Cc": {
      "prov:type": "dp:WalletOwner"
    }
  },
  "wasGeneratedBy": {
    "_:id1": {
      "prov:entity": "dp:0xabc123",
      "prov:activity": "dp:anchor-0xabc123"
    }
  },
  "wasAttributedTo": {
    "_:id2": {
      "prov:entity": "dp:0xabc123",
      "prov:agent": "dp:0x742d35Cc"
    }
  },
  "wasAssociatedWith": {
    "_:id3": {
      "prov:activity": "dp:anchor-0xabc123",
      "prov:agent": "dp:0x742d35Cc"
    }
  }
}
```

### Example 2: Transform with Notary -> W3C PROV

**On-chain record:**
```json
{
  "hash": "0xdef789",
  "owner": "0x742d35Cc",
  "timestamp": 1716537600,
  "notary": "0x8Ba1f109",
  "parents": ["0xabc123"],
  "description": "Filtered and deduplicated"
}
```

The contract and the toolkit give no notary, so the `notary` value in this record was set by hand.

**Additional W3C PROV elements (beyond the anchor pattern):**
- Entity `dp:0xdef789` with `prov:type: "dp:TransformedData"`
- Activity `dp:transform-0xdef789` with `dp:description: "Filtered and deduplicated"`
- Agent `dp:0x8Ba1f109` with `prov:type: "dp:Notary"`
- `wasDerivedFrom`: `dp:0xdef789` from `dp:0xabc123`
- `used`: transform activity used `dp:0xabc123`
- `actedOnBehalfOf`: notary on behalf of owner

### Example 3: Full Provenance Chain -> W3C PROV

A chain of three records (C derived from B derived from A) produces:

```
Entity A  <--wasDerivedFrom--  Entity B  <--wasDerivedFrom--  Entity C
    |                              |                              |
    wasGeneratedBy                 wasGeneratedBy                 wasGeneratedBy
    |                              |                              |
Activity: anchor-A            Activity: transform-B          Activity: transform-C
    |                              |                              |
    wasAssociatedWith              wasAssociatedWith              wasAssociatedWith
    |                              |                              |
Agent: owner                  Agent: owner                   Agent: owner
```

All entities, activities, agents, and relations are included in a single ProvDocument. The `prov_lineage` tool can then traverse the `wasDerivedFrom` chain from Entity C back to Entity A.

## Provenance Toolkit chain JSON

The toolkit prints a lineage with `swarm-prov-upload chain get <hash> --follow --json`:

```json
{
  "chain": [
    {
      "data_hash": "2b2b...",
      "owner": "0x742d35Cc6634C0532925a3b844Bc454e4438f44e",
      "timestamp": 1700000100,
      "data_type": "dataset",
      "storage_ref": null,
      "status": 0,
      "accessors": [],
      "transformations": [{ "description": "Trained a classifier", "new_data_hash": "3c3c..." }],
      "parents": ["1a1a..."]
    }
  ],
  "depth": 1,
  "root": "2b2b..."
}
```

`fromToolkitChain(json)` reads it — as text or parsed — into a
`ProvenanceChain`, plus `notes` on what it leaves unknown, and
`chainToProvDocument(json)` accepts it directly:

```typescript
import { chainToProvDocument, fromToolkitChain } from '@dataprovenance/prov-core'

const doc = chainToProvDocument(cliOutput)          // text or object
const { chain, notes } = fromToolkitChain(cliOutput) // with the notes
```

| Toolkit field | W3C PROV |
|---|---|
| `data_hash` | Entity `dp:{hash}` (lower case, no `0x`) |
| `owner` | Agent `dp:{address}`, with `wasAttributedTo` and `wasAssociatedWith` |
| `timestamp` | `prov:generatedAtTime`, and the activity's start and end |
| `data_type` | `dp:dataType` on the entity |
| `storage_ref` | `dp:storageRef` on the entity, copied verbatim whatever its form (no scheme added) |
| `status` | `dp:status`: `ACTIVE`, `RESTRICTED` or `DELETED` |
| `parents` | `wasDerivedFrom` per parent, and `used` by the child's activity |
| `transformations[]` | The parent's edges to its children: each `description` goes on the activity that generated the **child**, as the label (`prov:label` in PROV-JSON, `rdfs:label` in RDF, as PROV-O has it) and `dp:description` |
| `accessors` | Not mapped; a record that has any gets a note |
| notary | Not in the toolkit's chain JSON; no notary agent is made. The gateway's EIP-191 notary signature is stored with the document on Swarm and is not read |

Details:

- **Descriptions sit on the parent** in the toolkit's output, under
  `transformations`. They are moved to the child's generating activity. If a
  child's parents describe their edges differently, every description is kept,
  which is why `OnChainRecord.description` is now `string | string[]`.
- **Depth-limited chains are accepted.** In the CLI's output, a node the walk
  stopped at (its depth limit) has `parents: null`. With no parents known, it
  is not claimed to be an anchor and gets no activity, and `notes` says the
  walk stopped there. An edge to a child the chain does not list is kept, with
  the child as a bare entity.
- **The swarm-provenance MCP record model** is accepted too: the same records
  plus `expanded` and `read_error`, as a bare list or under `chain`. There a
  null `parents` means the parent read **failed** (`read_error` says why), and
  the note says so. The MCP's walk reads parents even at the depth limit and
  marks the limit with `expanded: false` instead, which gets a note of its
  own, as does a failed child-link read. Three kinds of hash are absent from
  that list: neighbours the depth limit cut off (the usual case; the node
  that names them has `expanded: false`), records whose read failed, and
  non-root hashes that are not registered (the list's `failed` and
  `scan_note` are not part of the JSON). Their hashes appear only as bare
  entities, each with a note: a parent named in a listed record's `parents`,
  or a child named in its `transformations`. A left-out parent's note says
  the depth limit most likely stopped the walk before it when a child naming
  it was not expanded, and otherwise gives the read or registration reason.
- **The swarm-provenance MCP's `get_provenance_chain` text** is read too,
  as returned, when it is complete. It is what an agent with that MCP server
  gets. Checked against the server's code at v0.3.2 (`handle_get_provenance_chain`),
  the text gives each record's fields exactly: the full 64-character hashes and
  owner address, the time to the second in UTC (the chain stores whole
  seconds), the status, and the type and descriptions as JSON strings, which
  are decoded. The first entry is the hash the tool was asked about. Both
  text formats are read:
  - **v0.3.2** prints `Status: ACTIVE` and no storage reference. Every document
    read from it has a note that `storage_ref` is missing, so no entity gets
    `dp:storageRef`.
  - **The development branch** (d310afe, after datafund/swarm_provenance_MCP#338 and
    datafund/swarm_provenance_MCP#345, not yet in a release) prints `Status: ACTIVE (on-chain record
    status)` and then a `Swarm reference:` line, and writes an edge without
    a child as `Transform (child data hash not recorded)` where v0.3.2 writes
    `child hash`; both wordings are read. A 64-character hash there becomes `dp:storageRef`.
    `none recorded` means the record has none. `not supported by this contract
    version` means it is not known, and that record gets a note.

  `accessors` are in neither format, and every document read from text has
  a note saying so. A parent or child named in complete text but not listed
  is noted as not registered: without a banner, no read failed and the depth
  limit cut nothing off, and the MCP's walk leaves out a linked hash that is
  not registered.
  The text is **refused** when it is not complete or not as the tool prints it:
  - an INCOMPLETE banner (a node could not be read or was not expanded, or the
    event index failed), or a `Read error` or `Not expanded` line;
  - a list cut at 50 items (`... and N more not shown`), or the output capped
    (`... output capped: showing i of N entries`). The tool checks before each
    entry whether its text has passed 32 KiB (32,768 characters), so a complete
    text can run past that length, and only the marker says it was capped;
  - a type or description cut at 200 characters (`(truncated to 200 characters)`);
  - a registration time printed as `unknown`, or a status printed as `UNKNOWN (...)`;
  - text cut before the tool's closing line ("Quoted values are third-party
    data ..."), an entry count that differs from the header, a mix of the two
    formats, or any line the tool does not print.

  Its "No provenance chain found" answer, on a line of its own, is reported as
  an unregistered hash. The same words inside a type or description are
  data, not that answer.
  The CLI's own text form (`--follow` without `--json`) is refused, because
  it shortens hashes. To keep storage references, use the CLI's `--json`
  output.
- **`notes` is empty only when nothing is missing and nothing was left out.**
  Every bare entity (a parent or child without its own record), every node
  whose links were not fully read, and every unmapped accessor list gets one.
- **Malformed input throws `ChainInputError`** naming the field. So do a
  `depth` that does not match the number of records (a cut-short input), a
  `root` that is not in the chain, and the CLI's own error document.
- **The plain `prov:wasDerivedFrom`** is written in JSON-LD, Turtle and
  N-Triples, so a SPARQL query without inference finds every edge. A
  conformance test checks this.

## Namespace Convention

The mapping uses the following namespace prefix:

```
dp: http://dataprovenance.app/ns/
```

Entity IDs use the content hash prefixed with `dp:`, e.g., `dp:0xabc123`. This is deliberately short to keep PROV-JSON readable while remaining unambiguous.

## Type Vocabulary

| dp: Type | Meaning |
|----------|---------|
| `dp:AnchoredData` | Entity anchored directly (no parents) |
| `dp:TransformedData` | Entity derived from one or more parents |
| `dp:AnchorActivity` | The act of anchoring a hash on-chain |
| `dp:TransformActivity` | The act of transforming/deriving data |
| `dp:WalletOwner` | Agent identified by Ethereum wallet address |
| `dp:Notary` | Agent for a non-zero `notary` address that the caller sets on an `OnChainRecord` |

Attributes: `dp:storageRef`, `dp:dataType` and `dp:status` on entities;
`dp:description` (with the label: `prov:label` in PROV-JSON, `rdfs:label` in RDF) on activities. The `dp:storageRef` and
`dp:dataType` names follow the toolkit's PROV export design
([datafund/provenance#45](https://github.com/datafund/provenance/issues/45)).
The issue's opening post listed the `dp:` namespace as an open question; its
design comment records prov-core's namespace, `http://dataprovenance.app/ns/`,
as decided (one of the decisions of 14 December 2026). The rest of that design
(term values, time and completeness flags) differs from this mapping, which
[datafund/prov-core#15](https://github.com/datafund/prov-core/issues/15) tracks.

## Implementation Notes

- `toProvDocument()` handles single records and always produces a complete, valid ProvDocument
- `chainToProvDocument()` handles full chains and deduplicates shared entities/agents
- `fromProvDocument()` returns `OnChainRecord[]` (one per entity) — lossy by design
- Records whose `notary` is the zero address (`0x000...0`) do not produce a notary Agent or `actedOnBehalfOf` relation. Records from the toolkit, and records that `fromProvDocument()` returns, always have the zero address
- Timestamps are converted from Unix epoch seconds to ISO 8601 UTC strings
- Swarm references are stored as the `dp:storageRef` attribute on the Entity, exactly as given; no `bzz://` or other scheme is added
- `fromProvDocument()` reads a non-empty `dp:storageRef` back as it is, with or without a scheme. If an entity has no `dp:storageRef`, it reads `prov:atLocation` instead and returns that value as `swarmRef`, whatever it holds
