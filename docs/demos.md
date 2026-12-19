# Demo Use Cases

Three demo scenarios showing the full prov-core capability. Each demonstrates a different user type and workflow.

## Demo 1: Developer — ML Training Lineage

**Scenario:** A data scientist fine-tunes a model and needs to record the provenance of the training pipeline for EU AI Act compliance.

**Flow:**

```
                    CommonCrawl (DataProvider)
                         │
                         ▼
               ┌─────────────────┐
               │   Raw Dataset   │  prov:Entity
               │  (CommonCrawl)  │  ex:source = "CommonCrawl"
               └────────┬────────┘  ex:license = "CC-BY-4.0"
                         │
                    used │
                         ▼
               ┌─────────────────┐
               │  Data Curation  │  prov:Activity
               │  May 1-10 2026  │  (filtering, dedup)
               └────────┬────────┘
                         │
              wasGeneratedBy
                         │
                         ▼
               ┌─────────────────┐
               │ Curated Dataset │  prov:Entity
               │  (120GB, clean) │  wasDerivedFrom → Raw Dataset
               └────────┬────────┘
                         │
                    used │
                         ▼
               ┌─────────────────┐
               │  Training Run   │  prov:Activity
               │  May 15-20 2026 │  ex:epochs = 3
               │  8x A100 GPUs   │  ex:gpu = "A100x8"
               └────────┬────────┘
                         │                    ML Team (Agent)
              wasGeneratedBy                 wasAssociatedWith ──┘
                         │
                         ▼
               ┌─────────────────┐
               │ Fine-tuned Model│  prov:Entity
               │  (PyTorch, 7B)  │  wasDerivedFrom → Curated Dataset
               └─────────────────┘
```

**Code:**

```typescript
import { ProvDocument } from '@dataprovenance/prov-core'

const doc = new ProvDocument()
doc.addPrefix('ex', 'http://example.org/')

// Data lineage: raw → curated → model
doc.entity('ex:raw-dataset', { 'prov:type': 'Dataset', 'ex:source': 'CommonCrawl', 'ex:license': 'CC-BY-4.0' })
doc.entity('ex:curated-dataset', { 'prov:type': 'Dataset', 'ex:method': 'dedup+filter', 'ex:size': '120GB' })
doc.entity('ex:fine-tuned-model', { 'prov:type': 'Model', 'ex:framework': 'PyTorch', 'ex:parameters': '7B' })

// Processing steps
doc.activity('ex:data-curation', { startTime: '2026-05-01T09:00:00Z', endTime: '2026-05-10T18:00:00Z' })
doc.activity('ex:training-run', { startTime: '2026-05-15T00:00:00Z', endTime: '2026-05-20T12:00:00Z', 'ex:epochs': 3, 'ex:gpu': 'A100x8' })

// Who did it
doc.agent('ex:ml-team', { 'prov:type': 'Organization', 'ex:name': 'Datafund AI Lab' })
doc.agent('ex:commoncrawl', { 'prov:type': 'Organization' })

// Provenance relationships
doc.wasGeneratedBy('ex:curated-dataset', 'ex:data-curation')
doc.wasGeneratedBy('ex:fine-tuned-model', 'ex:training-run')
doc.used('ex:data-curation', 'ex:raw-dataset')
doc.used('ex:training-run', 'ex:curated-dataset')
doc.wasDerivedFrom('ex:curated-dataset', 'ex:raw-dataset')
doc.wasDerivedFrom('ex:fine-tuned-model', 'ex:curated-dataset')
doc.wasAttributedTo('ex:raw-dataset', 'ex:commoncrawl')
doc.wasAssociatedWith('ex:data-curation', 'ex:ml-team')
doc.wasAssociatedWith('ex:training-run', 'ex:ml-team')

// Validate and serialize
const result = doc.validate()
console.log('Valid:', result.valid)              // true
console.log('Stats:', result.stats)              // { entities: 3, activities: 2, agents: 2, relations: 9 }

const provJson = doc.serialize('prov-json')
console.log(provJson)                            // Valid W3C PROV-JSON
```

**Output: W3C PROV-JSON (compatible with ProvStore, PROV-Viewer, ProvToolbox)**

```json
{
  "prefix": {
    "ex": "http://example.org/"
  },
  "entity": {
    "ex:raw-dataset": { "prov:type": "Dataset", "ex:source": "CommonCrawl", "ex:license": "CC-BY-4.0" },
    "ex:curated-dataset": { "prov:type": "Dataset", "ex:method": "dedup+filter", "ex:size": "120GB" },
    "ex:fine-tuned-model": { "prov:type": "Model", "ex:framework": "PyTorch", "ex:parameters": "7B" }
  },
  "activity": {
    "ex:data-curation": { "prov:startTime": "2026-05-01T09:00:00Z", "prov:endTime": "2026-05-10T18:00:00Z" },
    "ex:training-run": { "prov:startTime": "2026-05-15T00:00:00Z", "prov:endTime": "2026-05-20T12:00:00Z", "ex:epochs": 3, "ex:gpu": "A100x8" }
  },
  "agent": {
    "ex:ml-team": { "prov:type": "Organization", "ex:name": "Datafund AI Lab" },
    "ex:commoncrawl": { "prov:type": "Organization" }
  },
  "wasGeneratedBy": { ... },
  "used": { ... },
  "wasDerivedFrom": { ... },
  "wasAttributedTo": { ... },
  "wasAssociatedWith": { ... }
}
```

---

## Demo 2: AI Agent — Autonomous Provenance Recording

**Scenario:** An AI agent processes data and automatically records provenance via MCP tools. The agent describes what it did with PROV relation names (such as `wasDerivedFrom`) and prefixed attribute names, and the MCP tools build and check the document.

**Flow:**

```
User                          Agent                         MCP Servers
  │                             │                              │
  │ "I fine-tuned LLaMA 3      │                              │
  │  on filtered CommonCrawl.  │                              │
  │  Record the provenance."   │                              │
  │ ─────────────────────────► │                              │
  │                             │                              │
  │                             │  prov_construct({            │
  │                             │    entities: [...],          │
  │                             │    activities: [...],        │
  │                             │    relations: [...]          │
  │                             │  })                     ────►│ prov-core
  │                             │                         ◄────│ → { document, stats }
  │                             │                              │
  │                             │  prov_validate({             │
  │                             │    document: provJson        │
  │                             │  })                     ────►│ prov-core
  │                             │                         ◄────│ → { valid: true }
  │                             │                              │
  │                             │  prov_store({                │
  │                             │    record: provJson          │
  │                             │  })                     ────►│ prov-local-fs
  │                             │                         ◄────│ → file://...
  │                             │                              │
  │                             │  prov_lineage({              │
  │                             │    document: provJson,       │
  │                             │    entity: "ex:llama3-ft"    │
  │                             │  })                     ────►│ prov-core
  │                             │                         ◄────│ → chain: [llama3-ft,
  │                             │                              │   filtered-data, raw-crawl]
  │  "Provenance recorded.     │                              │
  │   Stored at file://...     │                              │
  │   Lineage: raw → filtered  │                              │
  │            → model"        │                              │
  │ ◄───────────────────────── │                              │
```

**MCP configuration:**

Build prov-core from source first (see [Quick Start in the README](../README.md#quick-start)). Then use absolute paths to your clone:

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
      "env": { "PROV_STORE_DIR": "/absolute/path/to/provenance-store" }
    }
  }
}
```

**What the agent calls (sequence):**

```
1. prov_construct
   Input:
     namespaces: { ex: "http://example.org/" }
     entities:
       - { id: "ex:raw-crawl", type: "Dataset", "ex:source": "CommonCrawl" }
       - { id: "ex:filtered-data", type: "Dataset", "ex:method": "filtered" }
       - { id: "ex:llama3-ft", type: "Model", "ex:base": "LLaMA 3" }
     activities:
       - { id: "ex:filtering", type: "DataCuration" }
       - { id: "ex:training", type: "TrainingRun",
           startTime: "2026-05-15T00:00:00Z", endTime: "2026-05-20T00:00:00Z" }
     agents:
       - { id: "ex:user", type: "Person" }
     relations:
       - { type: "wasDerivedFrom", generatedEntity: "ex:filtered-data", usedEntity: "ex:raw-crawl" }
       - { type: "wasDerivedFrom", generatedEntity: "ex:llama3-ft", usedEntity: "ex:filtered-data" }
       - { type: "wasGeneratedBy", entity: "ex:llama3-ft", activity: "ex:training" }
       - { type: "used", activity: "ex:training", entity: "ex:filtered-data" }
       - { type: "wasAssociatedWith", activity: "ex:training", agent: "ex:user" }
   Output: { document: "...", stats: { entities: 3, activities: 2, agents: 1, relations: 5 } }

2. prov_validate
   Input:  { document: "<document from step 1>" }
   Output: { valid: true, violations: [], stats: { ... } }

3. prov_store
   Input:  { record: "<document from step 1>" }
   Output: { reference: "file:///path/to/provenance/abc123/record.prov.json", id: "abc123", created: "2026-05-24..." }

4. prov_lineage
   Input:  { document: "<document from step 1>", entity: "ex:llama3-ft", direction: "ancestors" }
   Output: { chain: ["ex:llama3-ft", "ex:filtered-data", "ex:raw-crawl"],
             relations: [{ from: "ex:llama3-ft", to: "ex:filtered-data" },
                         { from: "ex:filtered-data", to: "ex:raw-crawl" }],
             depth: 2 }
```

---

## Demo 3: Bridge — On-Chain DataProvenance to W3C PROV

**Scenario:** An existing provenance record anchored on-chain via the DataProvenance contract gets converted to W3C PROV format for interoperability.

**Flow:**

```
On-Chain (DataProvenance Contract)              W3C PROV

┌─────────────────────────┐            ┌──────────────────────────────┐
│ anchor_hash(0xabc123)   │            │ prov:Entity "dp:0xabc123"    │
│   owner: 0x742d...      │  ──map──►  │   prov:type: AnchoredData    │
│   timestamp: 1716537600 │            │   generatedAtTime: 2026-05-20│
│   storageRef: def456... │            │   dp:storageRef: def456...   │
└─────────────────────────┘            └──────────────────────────────┘

┌─────────────────────────┐            ┌──────────────────────────────┐
│ record_transform(       │            │ prov:Activity "dp:transform"  │
│   original: 0x789...,   │  ──map──►  │   dp:description: "Filtered" │
│   new: 0xabc123,        │            │                              │
│   desc: "Filtered")     │            │ ex:new wasDerivedFrom ex:orig│
└─────────────────────────┘            │ ex:new wasGeneratedBy dp:xfm │
                                       └──────────────────────────────┘

┌─────────────────────────┐            ┌──────────────────────────────┐
│ Owner: 0x742d35Cc...    │  ──map──►  │ prov:Agent "dp:0x742d35Cc"   │
│                         │            │   prov:type: WalletOwner      │
│                         │            │                              │
│                         │            │ dp:0xabc123 wasAttributedTo   │
│                         │            │   dp:0x742d35Cc              │
└─────────────────────────┘            └──────────────────────────────┘
```

**Mapping table (implemented by `toProvDocument()` and `chainToProvDocument()` in `packages/lib/src/mapping/data-provenance.ts`):**

| DataProvenance Contract | W3C PROV Equivalent |
|------------------------|---------------------|
| `anchor_hash(hash)` | `prov:Entity` + `prov:wasGeneratedBy` anchoring Activity |
| `record_transform(orig, new, desc)` | `new prov:wasDerivedFrom orig` + Activity with description |
| `get_provenance_chain` output | `chainToProvDocument()` maps the list of records it is given: one entity per record and a `prov:wasDerivedFrom` for each parent link |
| Owner address | `prov:Agent` (wallet) + `prov:wasAttributedTo` |
| Timestamp | `prov:generatedAtTime` on Entity |
| Notary address (set by the caller) | `prov:Agent` of type `dp:Notary` + `prov:actedOnBehalfOf` the owner |
| `storageRef` | Custom attribute `dp:storageRef` on Entity, with the value exactly as given (no `bzz://` or other scheme is added) |

**Code (a simplified version, built by hand, of what `toProvDocument()` writes; the real output types a record with parents as `dp:TransformedData`, with its own transform activity):**

```typescript
import { ProvDocument } from '@dataprovenance/prov-core'

// A simplified version of what toProvDocument() writes
const doc = new ProvDocument()
doc.addPrefix('dp', 'http://dataprovenance.app/ns/')

// Entity for anchored data
doc.entity('dp:0xabc123', {
  'prov:type': 'dp:AnchoredData',
  'dp:storageRef': 'def456', // stands for a Swarm reference: 64 hex characters, no scheme
  'prov:generatedAtTime': '2026-05-20T10:00:00Z',
})

// Agent for data owner
doc.agent('dp:0x742d35Cc', { 'prov:type': 'dp:WalletOwner' })

// Anchoring activity
doc.activity('dp:anchor-0xabc123', {
  'prov:type': 'dp:AnchorActivity',
  startTime: '2026-05-20T10:00:00Z',
})

// Relations
doc.wasGeneratedBy('dp:0xabc123', 'dp:anchor-0xabc123')
doc.wasAttributedTo('dp:0xabc123', 'dp:0x742d35Cc')

// Transformation chain
doc.entity('dp:0x789', { 'prov:generatedAtTime': '2026-05-18T00:00:00Z' })
doc.wasDerivedFrom('dp:0xabc123', 'dp:0x789')

console.log(doc.validate().valid)  // true
console.log(doc.serialize())       // Standard W3C PROV-JSON
```

---

## Architecture: How the Pieces Fit Together

```
┌────────────────────────────────────────────────────────────┐
│                      USER / AGENT                          │
│                                                            │
│  Developer: import { ProvDocument } from 'prov-core'       │
│  Agent: calls MCP tools (prov_construct, prov_validate...) │
└────────────┬─────────────────────────────────┬─────────────┘
             │                                 │
             ▼                                 ▼
┌─────────────────────────┐     ┌──────────────────────────┐
│   @dataprovenance/       │     │   @dataprovenance/        │
│   prov-core (library)    │     │   prov-mcp (MCP server)   │
│                          │     │                           │
│  ProvDocument             │◄───│  prov_construct            │
│  .entity() .activity()   │     │  prov_validate             │
│  .wasGeneratedBy()       │     │  prov_serialize            │
│  .validate()             │     │  prov_lineage              │
│  .serialize('prov-json') │     │                            │
└─────────────────────────┘     └──────────────────────────┘
                                             │
                                             │ stores via
                                             ▼
                              ┌──────────────────────────┐
                              │   Storage MCP Servers     │
                              │                           │
                              │  prov-local-fs (file://)  │
                              │  planned, not built yet:  │
                              │  bzz:// (Swarm), s3://,   │
                              │  ipfs://                  │
                              │                           │
                              │  Contract:                │
                              │    prov_store              │
                              │    prov_retrieve           │
                              │    prov_list               │
                              └──────────────────────────┘
```

## Quick Reference: Which Demo for Which Audience

| Audience | Demo | What to Show |
|----------|------|-------------|
| **Developer** | Demo 1 | Library API, TypeScript, PROV-JSON output |
| **AI/Agent builder** | Demo 2 | MCP tools: the agent names PROV relations, the tools build and check the document |
| **Existing provenance users** | Demo 3 | On-chain ↔ W3C PROV bridge |
| **Enterprise/Government** | Demo 1 + 3 | W3C standards compliance, interoperability |
| **Swarm ecosystem** | Demo 3 | Swarm storage + on-chain anchoring in standard format |
