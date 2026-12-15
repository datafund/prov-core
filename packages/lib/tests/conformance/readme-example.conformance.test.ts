import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import * as provCore from '../../src/index.js'
import { findOracle, askOracleOne, count, SETUP_HINT } from './oracle.js'

/**
 * The README library example is the first code an outside user runs, so the
 * reference implementation must accept what it writes (#16).
 *
 * The example is read from README.md when the test runs, not copied here, so
 * an edit to the README is tested as written.
 */

const here = dirname(fileURLToPath(import.meta.url))
const readme = readFileSync(resolve(here, '../../../../README.md'), 'utf-8')

/** The first ```typescript block after the "### As a library" heading */
function libraryExample(): string {
  const section = readme.split(/^### As a library\s*$/m)[1]
  if (section === undefined) throw new Error('README.md has no "### As a library" section')
  const block = section.match(/```typescript\n([\s\S]*?)```/)
  if (!block) throw new Error('README.md "As a library" section has no ```typescript block')
  return block[1]
}

/** Runs the example and returns what it printed with console.log */
function runExample(code: string): string[] {
  const importLine = /^import \{([^}]+)\} from '@dataprovenance\/prov-core'\s*$/m
  const match = code.match(importLine)
  if (!match) throw new Error('the README example must import from @dataprovenance/prov-core')
  const names = match[1].split(',').map(n => n.trim()).filter(Boolean)
  const body = code.replace(importLine, '')
  if (/^\s*import\s/m.test(body)) throw new Error('the README example has an import this test does not provide')

  const exports = provCore as Record<string, unknown>
  for (const name of names) {
    if (!(name in exports)) throw new Error(`the README example imports ${name}, which prov-core does not export`)
  }

  const printed: string[] = []
  const capture = { log: (...args: unknown[]) => printed.push(args.map(String).join(' ')) }
  // The example is plain JavaScript (the README says to run it as .mjs).
  const run = new Function(...names, 'console', body)
  run(...names.map(n => exports[n]), capture)
  return printed
}

const oracleAvailable = findOracle() !== null

beforeAll(() => {
  if (!oracleAvailable) {
    console.warn(`\n  ⚠ SKIPPING README EXAMPLE CONFORMANCE TEST — ${SETUP_HINT}\n`)
  }
})

describe('README library example', () => {
  it('runs and prints one PROV-JSON document', () => {
    const printed = runExample(libraryExample())
    expect(printed).toHaveLength(1)
    expect(() => JSON.parse(printed[0])).not.toThrow()
  })
})

describe.skipIf(!oracleAvailable)('README library example (reference implementation)', () => {
  it('writes PROV-JSON the reference implementation accepts', () => {
    const [json] = runExample(libraryExample())
    const verdict = askOracleOne({ name: 'README library example', format: 'json', content: json })

    expect(verdict.error).toBeNull()
    expect(verdict.ok).toBe(true)
    expect(count(verdict, 'entity')).toBe(1)
    expect(count(verdict, 'activity')).toBe(1)
    expect(count(verdict, 'agent')).toBe(1)
  })
})
