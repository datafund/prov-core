# Storage MCP Contract

This document specifies the contract that all storage MCP servers must implement to work with prov-core. Any backend that implements these three tools can serve as a provenance storage adapter.

## Design Principles

1. **Storage is decoupled from the model.** Storage adapters treat PROV-JSON as opaque JSON. They do not need to understand the W3C PROV data model.
2. **References are URIs.** Each stored record gets a URI reference using the adapter's native scheme (`file://`, `bzz://`, `s3://`, `ipfs://`).
3. **Cross-adapter lineage.** A PROV document can reference entities stored in different adapters via URI links. The consuming application resolves the URI scheme to the appropriate adapter.

## Required Tools

Every storage MCP server MUST implement exactly these three tools.

### prov_store

Save a PROV-JSON record and return a URI reference.

**Input Schema:**
```json
{
  "type": "object",
  "properties": {
    "record": {
      "type": "string",
      "description": "PROV-JSON document string to store"
    },
    "id": {
      "type": "string",
      "description": "Custom identifier. If not provided, the adapter generates one (content-hash recommended)."
    },
    "overwrite": {
      "type": "boolean",
      "description": "Whether to allow overwriting an existing record. Default: false.",
      "default": false
    }
  },
  "required": ["record"]
}
```

**Output Schema:**
```json
{
  "type": "object",
  "properties": {
    "reference": {
      "type": "string",
      "description": "URI reference to the stored record (e.g., file:///path, bzz://hash, s3://bucket/key)"
    },
    "id": {
      "type": "string",
      "description": "The identifier used for storage"
    },
    "created": {
      "type": "string",
      "description": "ISO 8601 timestamp of creation"
    }
  },
  "required": ["reference", "id", "created"]
}
```

**Behavior:**
- MUST validate that `record` is valid JSON (but need not validate PROV structure)
- MUST return a URI reference using the adapter's native scheme
- MUST return an error if `overwrite` is false and a record with the same ID already exists
- SHOULD generate a content-hash ID when none is provided (for deduplication)
- SHOULD store a metadata sidecar with creation timestamp and size

### prov_retrieve

Load a PROV-JSON record by URI reference.

**Input Schema:**
```json
{
  "type": "object",
  "properties": {
    "reference": {
      "type": "string",
      "description": "URI reference returned by prov_store"
    }
  },
  "required": ["reference"]
}
```

**Output Schema:**
```json
{
  "type": "object",
  "properties": {
    "record": {
      "type": "object",
      "description": "The stored PROV-JSON document"
    },
    "metadata": {
      "type": "object",
      "properties": {
        "id": { "type": "string" },
        "created": { "type": "string" },
        "size": { "type": "number" }
      }
    }
  },
  "required": ["record"]
}
```

**Behavior:**
- MUST validate the URI scheme matches this adapter
- MUST return an error for non-existent references
- MUST protect against path traversal (for filesystem adapters)
- SHOULD return metadata when available

### prov_list

List stored records with optional filtering.

**Input Schema:**
```json
{
  "type": "object",
  "properties": {
    "after": {
      "type": "string",
      "description": "ISO 8601 date -- only records created after this date"
    },
    "before": {
      "type": "string",
      "description": "ISO 8601 date -- only records created before this date"
    },
    "limit": {
      "type": "number",
      "description": "Maximum number of results. Default: 100.",
      "default": 100
    }
  }
}
```

**Output Schema:**
```json
{
  "type": "object",
  "properties": {
    "references": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "reference": { "type": "string" },
          "id": { "type": "string" },
          "created": { "type": "string" },
          "size": { "type": "number" }
        }
      }
    },
    "total": {
      "type": "number",
      "description": "Total number of matching records (may exceed returned count)"
    },
    "hasMore": {
      "type": "boolean",
      "description": "Whether there are more results beyond the limit"
    }
  },
  "required": ["references", "total", "hasMore"]
}
```

**Behavior:**
- MUST return results sorted by creation date, newest first
- MUST respect the limit parameter
- SHOULD support glob pattern matching on entity IDs
- SHOULD support date range filtering

## URI Schemes

| Adapter | URI Scheme | Example |
|---------|------------|---------|
| Local Filesystem | `file://` | `file:///home/user/.prov-store/provenance/abc123/record.prov.json` |
| Ethereum Swarm | `bzz://` | `bzz://abc123def456789...` |
| Amazon S3 | `s3://` | `s3://my-bucket/provenance/abc123.prov.json` |
| IPFS | `ipfs://` | `ipfs://QmXyz...` |

## Cross-Adapter Lineage

A PROV document stored in one adapter can reference entities stored in another via the entity's `prov:atLocation` attribute:

```json
{
  "entity": {
    "ex:dataset": {
      "prov:atLocation": "bzz://abc123def456...",
      "prov:type": "Dataset"
    },
    "ex:local-copy": {
      "prov:atLocation": "file:///data/dataset.csv",
      "prov:type": "Dataset"
    }
  },
  "wasDerivedFrom": {
    "_:d1": {
      "prov:generatedEntity": "ex:local-copy",
      "prov:usedEntity": "ex:dataset"
    }
  }
}
```

The consuming application resolves URI schemes to the appropriate storage adapter.

## Building a New Storage Adapter

1. Create a new npm package (e.g., `@dataprovenance/prov-mcp-swarm`)
2. Implement an MCP server with exactly three tools: `prov_store`, `prov_retrieve`, `prov_list`
3. Use your native URI scheme for references
4. Follow the input/output schemas above
5. Add a `bin` entry so it can be started with `npx`
6. Document any required environment variables (API keys, endpoints, etc.)

### Minimal template

```typescript
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'

const server = new Server(
  { name: 'prov-my-adapter', version: '0.1.0' },
  { capabilities: { tools: {} } }
)

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    { name: 'prov_store', description: '...', inputSchema: { ... } },
    { name: 'prov_retrieve', description: '...', inputSchema: { ... } },
    { name: 'prov_list', description: '...', inputSchema: { ... } },
  ]
}))

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  switch (request.params.name) {
    case 'prov_store': return handleStore(request.params.arguments)
    case 'prov_retrieve': return handleRetrieve(request.params.arguments)
    case 'prov_list': return handleList(request.params.arguments)
  }
})

const transport = new StdioServerTransport()
await server.connect(transport)
```

## Conformance

A storage adapter is conformant if:

1. It implements all three required tools (`prov_store`, `prov_retrieve`, `prov_list`)
2. It uses the specified input/output schemas
3. Stored records are retrievable by their returned reference
4. References use a consistent URI scheme
5. It protects against path traversal and other security issues
6. It returns proper MCP errors for invalid inputs

### Local filesystem read failures

The local filesystem adapter requires valid `metadata.json` for every existing
record it retrieves or lists. Missing, malformed or schema-invalid metadata
causes an explicit tool error naming the sidecar that needs repair. Retrieval
never invents a creation time, and listing fails rather than silently omitting
a damaged record and presenting an incomplete list as complete. Neither read
operation changes the record or its metadata. Restore valid metadata from a
trusted source before retrying. Unrelated directories without a record file
are not treated as stored records.

Date filters accept an ISO calendar date (`2026-01-01`) or timestamp with a
specified timezone (`2026-01-01T00:00:00Z`, or an explicit offset). Invalid,
empty and impossible calendar dates are rejected before scanning, even for an
empty store. Date bounds remain inclusive. Valid successful response schemas
are unchanged.
