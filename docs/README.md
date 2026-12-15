# prov-core Architecture

## Overview

prov-core is a TypeScript monorepo implementing the W3C PROV standard for data provenance. It is part of the [dataprovenance.app](https://dataprovenance.app) ecosystem and is designed to work with the [Provenance Toolkit](https://github.com/datafund/provenance). [How prov-core fits the Provenance Toolkit](../README.md#how-prov-core-fits-the-provenance-toolkit) in the README explains the toolkit's parts and the terms used below.

The idea in one paragraph: provenance records should be written once, in the W3C standard, by whoever does the work, human or software agent. The library gives developers the PROV data model, its serializations and its constraints. The MCP server gives the same to AI agents as tools. Storage adapters keep the records wherever they need to live behind one small contract, so lineage can cross storage backends through URIs. Today there is one adapter, for the local filesystem; adapters for [Swarm](https://ethswarm.org) (a decentralized storage network), S3 and IPFS are meant to implement the same contract.

## Three-Layer Design

```
                    AI Agents / Applications
                           |
              +------------+------------+
              |                         |
    +---------v---------+    +---------v----------+
    |   prov-mcp        |    |  prov-mcp-local-fs |
    |   (Core Tools)    |    |  (Storage Adapter)  |
    +--------+----------+    +---------+----------+
              |                         |
              |    +--------------------+
              |    |
    +---------v----v----+
    |   prov-core       |
    |   (Library)       |
    +-------------------+
```

### Layer 1: Library (`@dataprovenance/prov-core`)

Pure TypeScript library with no runtime dependencies. Implements:

- **W3C PROV-DM** -- Data model with entities, activities, agents, and all 9 relation types plus qualified forms
- **W3C PROV-O** -- RDF vocabulary: read and written as JSON-LD, written as Turtle and N-Triples
- **PROV-JSON** -- Serialization/deserialization per the W3C Submission
- **PROV-CONSTRAINTS** -- Validation against the W3C constraint specification
- **DataProvenance Mapping** -- Bidirectional conversion between records of the on-chain [DataProvenance contract](https://github.com/datafund/ConsentsBasedDataProvenance) and W3C PROV. Terms of those records use the `dp:` prefix (`http://dataprovenance.app/ns/`); see [prov-mapping.md](prov-mapping.md)
- **Toolkit chain input** -- `fromToolkitChain()` reads the Provenance Toolkit's chain JSON (`swarm-prov-upload chain get <hash> --follow --json`; `swarm-prov-upload` is the command of the toolkit's [CLI](https://github.com/datafund/swarm_provenance_CLI)) unchanged; `chainToProvDocument()` accepts it directly. See [prov-mapping.md](prov-mapping.md#provenance-toolkit-chain-json)

This layer is usable by any TypeScript/JavaScript project, independent of MCP or AI agents.

### Layer 2: MCP Server (`@dataprovenance/prov-mcp`)

Thin wrapper that exposes the library as MCP tools. Any MCP-compatible AI runtime (Claude, GPT, Gemini, Ollama + mcphost, etc.) can construct, validate, and serialize provenance records.

Tools:
- `prov_construct` -- Build PROV documents from structured input
- `prov_validate` -- Check against PROV-CONSTRAINTS
- `prov_serialize` -- Convert between formats: reads PROV-JSON and JSON-LD, writes those plus Turtle and N-Triples (PROV-N and PROV-XML are not supported)
- `prov_lineage` -- Query derivation chains
- `prov_from_chain` -- Turn the Provenance Toolkit's chain JSON into a validated PROV document

### Layer 3: Storage MCP (`@dataprovenance/prov-mcp-local-fs`)

Implements the Storage MCP Contract for the local filesystem. It is the only storage adapter so far; future adapters (for example Swarm, S3 or IPFS) are meant to implement the same contract with different backends.

Tools (Storage MCP Contract):
- `prov_store` -- Save PROV-JSON, return a URI reference
- `prov_retrieve` -- Load PROV-JSON by URI reference
- `prov_list` -- List stored records with filtering

## How Packages Relate

```
prov-core (library)
  ^
  |  workspace dependency
  |
prov-mcp (MCP server)      prov-mcp-local-fs (storage MCP)
  |                           |
  |  uses prov-core to        |  standalone -- does not depend
  |  construct/validate/      |  on prov-core. Only handles
  |  serialize documents      |  PROV-JSON as opaque JSON.
  |                           |
  v                           v
  MCP protocol (stdio)       MCP protocol (stdio)
```

Key design decision: `prov-mcp-local-fs` does NOT depend on `prov-core`. It treats PROV-JSON as opaque JSON. This keeps storage adapters simple and decoupled -- a new adapter only needs to store and retrieve JSON, not understand the PROV data model.

## Broader Ecosystem

```
dataprovenance.app
  |
  +-- prov-core (this repo)        -- W3C PROV library + MCP
  +-- swarm-provenance MCP         -- On-chain provenance (existing)
```

### Relationship to swarm-provenance MCP

The existing [`swarm-provenance` MCP server](https://github.com/datafund/swarm_provenance_MCP) provides on-chain operations (anchor_hash, record_transform, get_provenance_chain). prov-core complements this by providing:

1. **Standards compliance** -- W3C PROV representation of on-chain records
2. **Richer model** -- Qualified relations, bundles, multiple agents
3. **Format interop** -- PROV-JSON export for sharing with other tools
4. **Validation** -- PROV-CONSTRAINTS checking before anchoring
5. **Storage abstraction** -- One storage contract, implemented today by the local filesystem adapter and meant for future Swarm, S3 and IPFS adapters

The mapping module (`packages/lib/src/mapping/data-provenance.ts`) provides bidirectional conversion between the on-chain model and W3C PROV.

## W3C PROV Standards Implemented

| Spec | Status | Package |
|------|--------|---------|
| [PROV-DM](https://www.w3.org/TR/prov-dm/) | Data model | `prov-core` |
| [PROV-JSON](https://www.w3.org/Submission/prov-json/) | Serialization | `prov-core` |
| [PROV-CONSTRAINTS](https://www.w3.org/TR/prov-constraints/) | Validation | `prov-core` |
| [PROV-N](https://www.w3.org/TR/prov-n/) | Planned | `prov-core` |
| [PROV-O](https://www.w3.org/TR/prov-o/) | JSON-LD (read and write), Turtle and N-Triples (write) | `prov-core` |

## Development

```bash
# Install dependencies
npm install

# Build all packages
npm run build

# Run tests
npm test

# Type-check everything: source, tests and examples
npm run typecheck
```

The conformance tests also need the PROV reference implementation in Python. [conformance.md](conformance.md#the-oracle) gives the install command for the reference implementation.

### Adding a new serialization format

1. Create `packages/lib/src/serialize/{format}.ts`
2. Implement the `Serializer` interface from `types.ts`
3. Register in the serializer registry
4. Add tests in `packages/lib/tests/serialize/{format}.test.ts`

### Adding a new storage adapter

1. Create a new package `packages/mcp-{adapter}/`
2. Implement the three Storage MCP Contract tools: `prov_store`, `prov_retrieve`, `prov_list`
3. Use the adapter's native URI scheme (e.g., `bzz://` for Swarm, `s3://` for S3)
4. See `docs/storage-contract.md` for the full specification
