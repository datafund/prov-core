import { afterEach, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { fileURLToPath } from 'node:url'
import { ProvDocument } from '@dataprovenance/prov-core'

let client: Client | undefined
async function connect(): Promise<Client> {
  client = new Client({ name: 'format-test', version: '1.0.0' })
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../dist/index.js', import.meta.url))],
  }))
  return client
}
afterEach(async () => { await client?.close(); client = undefined })
function document(): ProvDocument {
  const doc = new ProvDocument()
  doc.addPrefix('ex', 'http://example.org/')
  doc.entity('ex:raw')
  doc.entity('ex:clean')
  doc.wasDerivedFrom('ex:clean', 'ex:raw')
  return doc
}
function payload(result: unknown): any {
  const response = result as { isError?: boolean; content: Array<{ text: string }> }
  expect(response.isError).not.toBe(true)
  return JSON.parse(response.content[0].text)
}
describe('MCP input format', () => {
  it('validates actual JSON-LD statements rather than an empty document', async () => {
    const api = await connect()
    const doc = document()
    doc.activity('ex:run', { startTime: '2026-08-02T00:00:00Z', endTime: '2026-08-01T00:00:00Z' })
    const result = payload(await api.callTool({ name: 'prov_validate', arguments: { document: doc.serialize('json-ld'), format: 'json-ld' } }))
    expect(result.valid).toBe(false)
    expect(result.violations.length).toBeGreaterThan(0)
  })
  it('traces JSON-LD derivations through the server', async () => {
    const api = await connect()
    const result = payload(await api.callTool({ name: 'prov_lineage', arguments: { document: document().serialize('json-ld'), format: 'json-ld', entity: 'ex:clean' } }))
    expect(result.chain).toEqual(['ex:clean', 'ex:raw'])
    expect(result.relations).toHaveLength(1)
  })
  it('retains the default PROV-JSON format', async () => {
    const api = await connect()
    const result = payload(await api.callTool({ name: 'prov_lineage', arguments: { document: document().serialize(), entity: 'ex:clean' } }))
    expect(result.chain).toEqual(['ex:clean', 'ex:raw'])
  })
  it('advertises and enforces only readable formats on both tools', async () => {
    const api = await connect()
    const tools = await api.listTools()
    for (const name of ['prov_validate', 'prov_lineage']) {
      const schema = tools.tools.find(tool => tool.name === name)!.inputSchema
      expect(schema.properties?.format).toMatchObject({ enum: ['prov-json', 'json-ld'] })
      const result = await api.callTool({ name, arguments: { document: '{}', entity: 'ex:clean', format: 'turtle' } })
      expect(result.isError).toBe(true)
    }
  })
})
