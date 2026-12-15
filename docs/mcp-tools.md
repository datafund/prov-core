# MCP Tools Reference

This document describes the MCP tools exposed by the prov-core MCP servers. These tools are designed for AI agents to construct, validate, and store W3C PROV provenance records.

## Servers

| Server | Package | Tools |
|--------|---------|-------|
| `prov-core` | `@dataprovenance/prov-mcp` | prov_construct, prov_validate, prov_serialize, prov_lineage, prov_from_chain |
| `prov-local-fs` | `@dataprovenance/prov-mcp-local-fs` | prov_store, prov_retrieve, prov_list |

Every tool returns one text content item. Where a result below is shown as
JSON, that text is the JSON. A failed call has `isError: true`. When the tool
itself refuses the input, the text starts with `Error: `. When the arguments do
not match the tool's input schema (a missing or wrongly typed parameter), the
text starts with `MCP error -32602: Input validation error:`.

## Configuration

The packages are not published to npm yet ([#6](https://github.com/datafund/prov-core/issues/6)), so build them from source first (see [Quick Start in the README](../README.md#quick-start)). Then add both servers to your MCP client's server configuration, with absolute paths to your clone:

```json
{
  "mcpServers": {
    "prov-core": {
      "command": "node",
      "args": ["/absolute/path/to/prov-core/packages/mcp/dist/index.js"]
    },
    "prov-local-fs": {
      "command": "node",
      "args": ["/absolute/path/to/prov-core/packages/mcp-local-fs/dist/index.js"],
      "env": { "PROV_STORE_DIR": "/absolute/path/to/store" }
    }
  }
}
```

`prov-local-fs` stores records in `PROV_STORE_DIR`, or in `~/.prov-store` when it is not set. For a client that takes a command line instead of a JSON file, use the same commands. [As an MCP server in the README](../README.md#as-an-mcp-server) has more detail.

---

## Core Tools (prov-mcp)

### prov_construct

Build a W3C PROV document from structured input.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `namespaces` | `object` | No | Prefix-to-URI mappings (e.g., `{"ex": "http://example.org/"}`) |
| `defaultNamespace` | `string` | No | Namespace that unprefixed attribute names belong to |
| `entities` | `array` | No | List of entity definitions |
| `activities` | `array` | No | List of activity definitions |
| `agents` | `array` | No | List of agent definitions |
| `relations` | `array` | No | List of relation definitions |
| `validate` | `boolean` | No | Run PROV-CONSTRAINTS validation (default: false) |

**Entity definition:**
```json
{ "id": "ex:dataset", "type": "Dataset", "label": "My Dataset" }
```

`type`, `label`, `location`, `role` and `value` are the PROV-DM attributes and
are emitted with their `prov:` names. Any attribute of your own needs a prefix
(`"ex:size"`), or set `defaultNamespace` to say what bare names mean —
otherwise the tool returns an error rather than building a document the
standard PROV toolchain would reject.

**Activity definition:**
```json
{ "id": "ex:training", "startTime": "2026-05-23T10:00:00Z", "endTime": "2026-05-23T11:00:00Z" }
```

**Agent definition:**
```json
{ "id": "ex:researcher", "type": "Person", "label": "Dr. Smith" }
```

**Relation definition:**
```json
{ "type": "wasGeneratedBy", "entity": "ex:dataset", "activity": "ex:training" }
```

Supported relation types and their endpoints:

| Type | Endpoints | Optional fields |
|------|-----------|-----------------|
| `wasGeneratedBy` | `entity`, `activity` | `time` |
| `wasInvalidatedBy` | `entity`, `activity` | `time` |
| `used` | `activity`, `entity` | `time` |
| `wasDerivedFrom` | `generatedEntity`/`from`, `usedEntity`/`to` | `subtype`, `activity`, `generation`, `usage` |
| `wasAttributedTo` | `entity`, `agent` | — |
| `wasAssociatedWith` | `activity`, `agent` | `plan` |
| `actedOnBehalfOf` | `delegate`, `responsible` | `activity` |
| `wasInformedBy` | `informed`, `informant` | — |
| `hadMember` | `collection`, `entity` | — |

Any key beyond the endpoints is kept on the relation — the optional fields
above, or a domain-specific attribute of your own:

```json
{ "type": "wasDerivedFrom", "from": "ex:v2", "to": "ex:v1",
  "subtype": "Revision", "ex:reason": "correction" }
```

`type` names the relation itself, so a derivation's subtype (`Revision`,
`Quotation`, `PrimarySource`) is given as `subtype`.

**Returns:**
```json
{
  "document": "{ ...PROV-JSON... }",
  "stats": { "entities": 1, "activities": 1, "agents": 1, "relations": 2 }
}
```

`document` is the PROV-JSON as a string. `stats` counts the elements and the
relations that were added. With `"validate": true` the result also has
`valid`, and, when the document is not valid, `violations`: a list of
`{ "constraint", "message" }`. The stats above are what the example call below
returns.

**Example call:**
```json
{
  "namespaces": { "ex": "http://example.org/" },
  "entities": [
    { "id": "ex:report", "type": "Document" }
  ],
  "activities": [
    { "id": "ex:writing", "startTime": "2026-05-23T10:00:00Z" }
  ],
  "agents": [
    { "id": "ex:author", "type": "Person" }
  ],
  "relations": [
    { "type": "wasGeneratedBy", "entity": "ex:report", "activity": "ex:writing" },
    { "type": "wasAssociatedWith", "activity": "ex:writing", "agent": "ex:author" }
  ]
}
```

---

### prov_validate

Check a PROV document against W3C PROV-CONSTRAINTS.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `document` | `string` | Yes | PROV-JSON document string to validate |

**Returns** (for a document that declares `ex:thing` as both an entity and
an activity):
```json
{
  "valid": false,
  "violations": [
    {
      "constraint": "type-disjointness",
      "section": "6.1",
      "severity": "error",
      "message": "Identifier \"ex:thing\" is used as both an entity and an activity. Entity and Activity are disjoint types in PROV-DM.",
      "elements": ["ex:thing"]
    }
  ],
  "stats": {
    "entities": 1,
    "activities": 1,
    "agents": 0,
    "relations": 0
  }
}
```

---

### prov_serialize

Convert a PROV document between formats.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `document` | `string` | Yes | The document to convert |
| `inputFormat` | `string` | No | `prov-json` or `json-ld` (default: `prov-json`) |
| `format` | `string` | No | `prov-json`, `json-ld`, `turtle` or `n-triples` (default: `prov-json`) |
| `pretty` | `boolean` | No | Pretty-print (default: true) |

`turtle` and `n-triples` are write-only, so they cannot be given as
`inputFormat`. Use `json-ld` for a record that will be shared — it is PROV-O, and what the
surrounding RDF ecosystem reads. `prov_validate` and `prov_lineage` read
PROV-JSON only, so convert a JSON-LD document to PROV-JSON with
`prov_serialize` first. They do not refuse JSON-LD: it reads as an empty
document, so `prov_validate` returns `valid: true` with every count at 0.

**Returns:** the converted document itself, as text. It is not wrapped in a
JSON object.

**Example call:**
```json
{
  "document": "{ ...PROV-JSON... }",
  "format": "json-ld"
}
```

---

### prov_lineage

Trace derivation chains in a PROV document.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `document` | `string` | Yes | PROV-JSON document string |
| `entity` | `string` | Yes | Entity ID to trace from |
| `direction` | `string` | No | `ancestors` (default) or `descendants` |
| `maxDepth` | `number` | No | Maximum traversal depth (default: 10) |

**Returns:**
```json
{
  "chain": ["ex:dataset-v3", "ex:dataset-v2", "ex:dataset-v1", "ex:raw-data"],
  "relations": [
    { "from": "ex:dataset-v3", "to": "ex:dataset-v2" },
    { "from": "ex:dataset-v2", "to": "ex:dataset-v1" },
    { "from": "ex:dataset-v1", "to": "ex:raw-data" }
  ],
  "depth": 3
}
```

`chain` starts with the entity you asked about. Each relation is a
`wasDerivedFrom`, with `from` the derived entity and `to` the entity it was
derived from, in both directions. `depth` is the number of entities found, not
counting the first one.

---

### prov_from_chain

Turn a Provenance Toolkit lineage into a W3C PROV document. Takes the output of
`swarm-prov-upload chain get <hash> --follow --json` unchanged.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `chain` | `string`, object or array | Yes | The chain: the CLI JSON as printed or parsed, or the `get_provenance_chain` text as returned |
| `format` | `string` | No | `prov-json`, `json-ld`, `turtle` or `n-triples` (default: `prov-json`) |
| `pretty` | `boolean` | No | Pretty-print (default: true) |

Also accepted:

- **The text of the swarm-provenance MCP tool `get_provenance_chain`**,
  passed as returned, when it is complete. An agent with both MCP servers can
  pass that tool's result straight to `prov_from_chain`. Two formats are
  read. The v0.3.2 text has no storage references, so the document has no
  `dp:storageRef`, and `notes` says so. The development-branch text (after
  swarm_provenance_MCP#338) has a `Swarm reference:` line per record, which
  becomes `dp:storageRef`; a record whose contract version has no such field
  gets a note. Neither format shows accessors, which `notes` also says. Text
  that is partial or capped is refused with a
  message that says why: an INCOMPLETE banner, `... and N more not shown`,
  `... output capped`, a value `(truncated to 200 characters)`, a time printed
  as `unknown`, or text cut or edited. For a partial lineage, follow the
  banner's Retry line; for storage references or a capped lineage, use the
  CLI's `--json` output.
- The swarm-provenance MCP server's chain record model as JSON (a list of
  records with `expanded` and `read_error`, bare or under `chain`).

The CLI's own text form (`--follow` without `--json`) is refused, because it
shortens hashes.

**Returns** (for a CLI lineage of three records, one of which lists an
accessor):
```json
{
  "document": "{ ...PROV document in the requested format... }",
  "format": "prov-json",
  "valid": true,
  "notes": [
    "1a1a…1a1a: 1 accessor address is recorded on-chain but not mapped to PROV"
  ],
  "stats": { "records": 3, "entities": 3, "activities": 3, "agents": 2, "derivations": 2 }
}
```

In `notes`, the hash is given in full; it is shortened here.

The document is validated before it is returned. One that violates
PROV-CONSTRAINTS (a derivation cycle in the chain, say) is an error, not a
result with `valid: false`. Malformed input is an error naming the field, such
as `chain[1].data_hash: expected 64 hex characters, got nothing`.

`notes` lists what the chain leaves unknown, one sentence each — typically the
nodes where the CLI's walk stopped at its depth limit, whose parents were not
read, or, in the MCP's record model, nodes whose parent read failed or that
were not expanded. Parents or children that appear without their own record,
accessors (which are not mapped), and the fields `get_provenance_chain` text
does not carry are noted too, so `notes` is empty only
when nothing is missing and nothing was left out. Such a chain is still
converted; a node with no parents known is simply not claimed to be an anchor.
How each field maps is in [prov-mapping.md](prov-mapping.md#provenance-toolkit-chain-json).

**Example call:**
```json
{
  "chain": "{\n  \"chain\": [ ... ],\n  \"depth\": 3,\n  \"root\": \"3c3c...\"\n}",
  "format": "json-ld"
}
```

---

## Storage Tools (prov-mcp-local-fs)

These tools implement the Storage MCP Contract. See [storage-contract.md](storage-contract.md) for the full specification.

### prov_store

Save a PROV-JSON record to local filesystem.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `record` | `string` | Yes | PROV-JSON document to store, as a string |
| `id` | `string` | No | Custom identifier (default: a hash of the record) |
| `overwrite` | `boolean` | No | Allow overwriting an existing record (default: false) |

**Returns:**
```json
{
  "reference": "file:///home/user/.prov-store/provenance/abc123/record.prov.json",
  "id": "abc123",
  "created": "2026-05-23T10:00:00Z"
}
```

---

### prov_retrieve

Load a PROV-JSON record by reference.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `reference` | `string` | Yes | `file://` URI returned by prov_store |

**Returns:** `record` is the stored PROV-JSON as a string.
```json
{
  "record": "{ ...PROV-JSON... }",
  "metadata": {
    "id": "abc123",
    "created": "2026-05-23T10:00:00Z",
    "size": 1234
  }
}
```

---

### prov_list

List stored PROV records with optional filtering.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `after` | `string` | No | ISO date -- only records created after this date |
| `before` | `string` | No | ISO date -- only records created before this date |
| `limit` | `number` | No | Max results (default: 100) |

**Returns:**
```json
{
  "references": [
    {
      "reference": "file:///home/user/.prov-store/provenance/abc123/record.prov.json",
      "id": "abc123",
      "created": "2026-05-23T10:00:00Z",
      "size": 1234
    }
  ],
  "total": 42,
  "hasMore": false
}
```

---

## Agent Usage Patterns

### Pattern 1: Record provenance for a data processing step

```
1. prov_construct({ namespaces: {...}, entities: [input, output], activities: [process], relations: [...] })
2. prov_validate({ document: result.document })
3. prov_store({ record: result.document })
```

### Pattern 2: Verify lineage before using data

```
1. prov_retrieve({ reference: "file:///.../record.prov.json" })
2. prov_lineage({ document: result.record, entity: "ex:dataset", direction: "ancestors" })
3. prov_validate({ document: result.record })
```

### Pattern 3: Combine provenance from multiple sources

```
1. prov_retrieve({ reference: ref1 })
2. prov_retrieve({ reference: ref2 })
3. prov_construct({ ... merge both into new document ... })
4. prov_store({ record: merged.document })
```
