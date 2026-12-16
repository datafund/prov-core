#!/usr/bin/env node
/**
 * PROV Core MCP Server
 *
 * Exposes the prov-core library as MCP tools for AI agents.
 * Works with any MCP-compatible runtime (Claude, GPT, Gemini, Ollama, etc.)
 *
 * Tools:
 * - prov_construct: Build PROV documents from structured input
 * - prov_validate: Check document against PROV-CONSTRAINTS
 * - prov_serialize: Convert between PROV-JSON and JSON-LD (PROV-O)
 * - prov_lineage: Trace derivation chains
 * - prov_from_chain: Turn the Provenance Toolkit's chain JSON into a PROV document
 *
 * Usage:
 *   npx @dataprovenance/prov-mcp
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { construct } from './tools/construct.js'
import { validateDocument } from './tools/validate.js'
import { serializeDocument } from './tools/serialize.js'
import { traceLineage } from './tools/lineage.js'
import { fromChain } from './tools/from-chain.js'

const server = new McpServer({
  name: 'prov-core',
  version: '0.1.0',
})

// --- prov_construct ---
server.tool(
  'prov_construct',
  'Build a W3C PROV document from structured input (entities, activities, agents, relations). Returns valid PROV-JSON.',
  {
    namespaces: z.record(z.string(), z.string()).optional().describe('Namespace prefix mappings, e.g. {"ex": "http://example.org/"}'),
    defaultNamespace: z.string().optional().describe('Namespace that unprefixed attribute names belong to. Attribute names must either carry a prefix ("ex:size") or be covered by this, otherwise the document is refused as non-conformant.'),
    entities: z.array(z.object({
      id: z.string().describe('Entity identifier, e.g. "ex:dataset"'),
    }).passthrough()).optional().describe('Entities (things that exist)'),
    activities: z.array(z.object({
      id: z.string().describe('Activity identifier'),
      startTime: z.string().optional().describe('ISO 8601 start time'),
      endTime: z.string().optional().describe('ISO 8601 end time'),
    }).passthrough()).optional().describe('Activities (things that happen)'),
    agents: z.array(z.object({
      id: z.string().describe('Agent identifier'),
    }).passthrough()).optional().describe('Agents (responsible parties)'),
    relations: z.array(z.object({
      type: z.enum(['wasGeneratedBy', 'wasInvalidatedBy', 'used', 'wasDerivedFrom', 'wasAttributedTo', 'wasAssociatedWith', 'actedOnBehalfOf', 'wasInformedBy', 'hadMember']).describe('Relation type'),
    }).passthrough()).optional().describe('Relations between elements'),
    validate: z.boolean().optional().describe('Run PROV-CONSTRAINTS validation (default: false)'),
  },
  async (args) => {
    try {
      const result = construct(args)
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      }
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Error: ${(err as Error).message}` }],
        isError: true,
      }
    }
  },
)

// --- prov_validate ---
server.tool(
  'prov_validate',
  'Validate a PROV-JSON or JSON-LD document against W3C PROV-CONSTRAINTS. Checks type disjointness, temporal ordering, and derivation cycles.',
  {
    document: z.string().describe('Document string to validate'),
    format: z.enum(['prov-json', 'json-ld']).optional().describe('Input format (default: prov-json)'),
  },
  async (args) => {
    try {
      const result = validateDocument(args)
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      }
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Error: ${(err as Error).message}` }],
        isError: true,
      }
    }
  },
)

// --- prov_serialize ---
server.tool(
  'prov_serialize',
  'Convert a PROV document between formats. Reads PROV-JSON and JSON-LD; writes those plus Turtle and N-Triples (PROV-O). Use json-ld when the record is to be shared, since that is what the surrounding RDF ecosystem reads.',
  {
    document: z.string().describe('The document to convert'),
    inputFormat: z.enum(['prov-json', 'json-ld']).optional().describe('Format of the input (default: prov-json)'),
    format: z.enum(['prov-json', 'json-ld', 'turtle', 'n-triples']).optional().describe('Format to convert to (default: prov-json). turtle and n-triples are write-only.'),
    pretty: z.boolean().optional().describe('Pretty-print output (default: true)'),
  },
  async (args) => {
    try {
      const result = serializeDocument(args)
      return {
        content: [{ type: 'text', text: result.output }],
      }
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Error: ${(err as Error).message}` }],
        isError: true,
      }
    }
  },
)

// --- prov_lineage ---
server.tool(
  'prov_lineage',
  'Trace derivation lineage in a PROV document. Given an entity, follows wasDerivedFrom relations to find ancestors or descendants.',
  {
    document: z.string().describe('Document string'),
    format: z.enum(['prov-json', 'json-ld']).optional().describe('Input format (default: prov-json)'),
    entity: z.string().describe('Entity ID to trace from'),
    direction: z.enum(['ancestors', 'descendants']).optional().describe('Trace direction (default: ancestors)'),
    maxDepth: z.number().optional().describe('Maximum traversal depth (default: 10)'),
  },
  async (args) => {
    try {
      const result = traceLineage(args)
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      }
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Error: ${(err as Error).message}` }],
        isError: true,
      }
    }
  },
)

// --- prov_from_chain ---
server.tool(
  'prov_from_chain',
  'Turn a Provenance Toolkit lineage into a W3C PROV document. Takes the output of `swarm-prov-upload chain get <hash> --follow --json` unchanged, or the text the swarm-provenance MCP tool get_provenance_chain returns, passed as is (or that server\'s record model as JSON). get_provenance_chain text is read in both formats: v0.3.2 (no storage references) and the newer one with a "Swarm reference:" line per record (mapped to dp:storageRef). It is refused when it is partial or capped (an INCOMPLETE banner, "... more not shown", "output capped", a value truncated to 200 characters); the error says why. Returns the document validated, in prov-json, json-ld, turtle or n-triples, with notes on anything the chain leaves unknown.',
  {
    chain: z.union([z.string(), z.record(z.string(), z.unknown()), z.array(z.unknown())]).describe('The chain: the CLI JSON as printed or parsed, or the get_provenance_chain text as returned'),
    format: z.enum(['prov-json', 'json-ld', 'turtle', 'n-triples']).optional().describe('Format to write (default: prov-json)'),
    pretty: z.boolean().optional().describe('Pretty-print output (default: true)'),
  },
  async (args) => {
    try {
      const result = fromChain(args)
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      }
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Error: ${(err as Error).message}` }],
        isError: true,
      }
    }
  },
)

// --- Start server ---
async function main() {
  const transport = new StdioServerTransport()
  await server.connect(transport)
}

main().catch(console.error)
