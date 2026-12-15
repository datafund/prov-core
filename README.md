# prov-core

W3C PROV-DM TypeScript library and MCP server for standards-compliant data provenance.

> **Status:** Not yet published to npm; run it from source (below). Publishing the packages is planned ([#6](https://github.com/datafund/prov-core/issues/6)).

## What is this?

A TypeScript implementation of the [W3C PROV](https://www.w3.org/TR/prov-overview/) standard. It builds provenance records, checks them against PROV-CONSTRAINTS, and reads and writes them as PROV-JSON and JSON-LD. It also writes Turtle and N-Triples.

Three packages:
- **@dataprovenance/prov-core** -- Library for developers. Construct PROV documents programmatically.
- **@dataprovenance/prov-mcp** -- MCP server for AI agents. Any MCP-compatible runtime can construct provenance.
- **@dataprovenance/prov-mcp-local-fs** -- Local filesystem storage. For development, testing, and offline use.

## How prov-core fits the Provenance Toolkit

prov-core is designed to work with the [Provenance Toolkit](https://github.com/datafund/provenance). The toolkit stores data on Swarm with provenance metadata. It can also anchor the data: record the data's hash in a smart contract on a blockchain, so anyone can later check when the hash was registered and by whom. prov-core does not upload or anchor data. It takes the records that the toolkit writes as input and turns them into W3C PROV.

- **Swarm** ([ethswarm.org](https://ethswarm.org)): a decentralized storage network. The toolkit stores data there, and each upload has a Swarm reference that identifies it.
- **CLI** ([datafund/swarm_provenance_CLI](https://github.com/datafund/swarm_provenance_CLI)): a Python command-line tool for uploads, downloads and anchoring. It also manages postage stamps, which pay for storage on Swarm. Its command is `swarm-prov-upload`. The MCP tool `prov_from_chain` (listed below) and the library function `fromToolkitChain()` read the output of `swarm-prov-upload chain get <hash> --follow --json`.
- **SDK** ([datafund/swarm_provenance_SDK](https://github.com/datafund/swarm_provenance_SDK)): a TypeScript library for browser and Node.js apps.
- **swarm-provenance MCP server** ([datafund/swarm_provenance_MCP](https://github.com/datafund/swarm_provenance_MCP)): a Python MCP server that gives AI agents the toolkit, with optional chain anchoring. `prov_from_chain` also reads the text that its `get_provenance_chain` tool returns.
- **DataProvenance contract** ([datafund/ConsentsBasedDataProvenance](https://github.com/datafund/ConsentsBasedDataProvenance)): Solidity smart contracts that record data hashes and their transformations on chain (Base Sepolia testnet). `toProvDocument()` and `chainToProvDocument()` turn its records into PROV.

prov-core writes the terms of these records with the `dp:` prefix, which stands for the namespace `http://dataprovenance.app/ns/`. Examples are `dp:storageRef` for a Swarm reference and `dp:WalletOwner` for the wallet that owns a record. The toolkit's gateway can also sign an upload as a notary, with an EIP-191 signature that confirms the data. prov-core does not read that signature, and the records it reads from the toolkit name no notary. If you set the `notary` field of an `OnChainRecord` yourself to an address other than the zero address, `toProvDocument()` writes that address as an agent of type `dp:Notary` that acts on behalf of the owner. [docs/prov-mapping.md](docs/prov-mapping.md) has the full mapping.

prov-core is not published on npm yet ([#6](https://github.com/datafund/prov-core/issues/6)). The CLI, the SDK, the swarm-provenance MCP server and the contract do not need prov-core. You need prov-core only to turn their records into W3C PROV.

## Quick Start

The packages are not on npm yet, so build them from source first:

```bash
git clone https://github.com/datafund/prov-core.git
cd prov-core
npm install
npm run build
```

This builds each package into `packages/*/dist`.

### As a library

Until the packages are published, import from the built workspace package (inside this repo) or point your project at `packages/lib` with a local path dependency.

```typescript
import { ProvDocument } from '@dataprovenance/prov-core'

const doc = new ProvDocument()

// Declare every prefix you use in identifiers and attribute names
doc.addPrefix('ex', 'http://example.org/')

// Create provenance elements
const dataset = doc.entity('ex:dataset', { 'prov:type': 'Dataset' })
const training = doc.activity('ex:training', { startTime: '2026-05-23T10:00:00Z' })
const researcher = doc.agent('ex:researcher', { 'prov:type': 'Person' })

// Record relationships
doc.wasGeneratedBy(dataset, training)
doc.wasAssociatedWith(training, researcher)

// Serialize to PROV-JSON
const json = doc.serialize('prov-json')
console.log(json)
```

To run this example, save it as `example.mjs` in the root of your clone and run `node example.mjs`. The example uses no TypeScript-only syntax, so Node runs it as JavaScript.

### As an MCP server

Both servers speak MCP over stdio. After building, run them with Node from the repo root:

```bash
# PROV tools
node packages/mcp/dist/index.js

# Local filesystem storage (records go to ~/.prov-store unless PROV_STORE_DIR is set)
PROV_STORE_DIR=/path/to/store node packages/mcp-local-fs/dist/index.js
```

Started by hand, each one waits for an MCP client on stdin. To use them from an MCP client, add them to its server configuration with absolute paths to your clone:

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

Tools in `prov-core`:
- `prov_construct`: build a PROV document from structured input
- `prov_validate`: check a document against PROV-CONSTRAINTS
- `prov_serialize`: read PROV-JSON or JSON-LD; write PROV-JSON, JSON-LD, Turtle or N-Triples
- `prov_lineage`: trace a derivation chain
- `prov_from_chain`: turn a Provenance Toolkit lineage into PROV, from the output of `swarm-prov-upload chain get <hash> --follow --json` or the swarm-provenance MCP's `get_provenance_chain` text

Tools in `prov-local-fs`:
- `prov_store`: save a PROV-JSON record, return a `file://` reference
- `prov_retrieve`: load a record by its reference
- `prov_list`: list stored records, with filters

## Development

```bash
npm install
npm run build
npm test
```

## Known limitations

These are open and not yet fixed:

- **Reading drops statements it does not understand ([#7](https://github.com/datafund/prov-core/issues/7)).** PROV-JSON relations the library does not model (such as `specializationOf`, `alternateOf`, `wasStartedBy`), relations missing a required endpoint, and unknown top-level sections are skipped with no error or warning, so a document read and written back can be smaller than the original.
- **Validation can report `valid: true` without having checked much ([#8](https://github.com/datafund/prov-core/issues/8)).** A relation that points at an activity the document never declares is skipped instead of reported, and ordering checks only run where both events have explicit times, so a document with no timestamps passes them without a single comparison.
- **The MCP tools can answer confidently on input they did not handle ([#9](https://github.com/datafund/prov-core/issues/9)).** `prov_lineage` stops at `maxDepth` (default 10) without saying the chain was cut short, and returns the same result for an unknown entity as for one with no ancestors. When called directly, `construct()` silently drops a relation with an unrecognised type.
- **The local filesystem adapter does not report damaged metadata or bad filters ([#10](https://github.com/datafund/prov-core/issues/10)).** If a record's `metadata.json` is missing or unreadable, `prov_retrieve` returns the current time as its creation time and `prov_list` leaves the record out. An `after`/`before` date that cannot be parsed is ignored rather than rejected.

## Architecture

See [docs/README.md](docs/README.md) for full architecture documentation.

## License

MIT -- Copyright (c) 2026 Datafund
