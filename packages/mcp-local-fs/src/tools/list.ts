/**
 * prov_list — List stored PROV records with optional filtering.
 */

import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { parseDate, readMetadata } from './metadata.js'

export interface ListInput {
  after?: string   // ISO date — records created after
  before?: string  // ISO date — records created before
  limit?: number   // Max results (default: 100)
}

export interface ListEntry {
  reference: string
  id: string
  created: string
  size: number
}

export interface ListResult {
  references: ListEntry[]
  total: number
  hasMore: boolean
}

export async function list(baseDir: string, input: ListInput = {}): Promise<ListResult> {
  const afterTime = input.after !== undefined ? parseDate(input.after, 'after') : undefined
  const beforeTime = input.before !== undefined ? parseDate(input.before, 'before') : undefined
  const provDir = join(baseDir, 'provenance')
  const limit = input.limit ?? 100

  let entries: ListEntry[] = []

  // Scan for record directories
  let dirs: string[]
  try {
    dirs = await readdir(provDir)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { references: [], total: 0, hasMore: false }
    }
    throw err
  }

  for (const dir of dirs) {
    const metadataPath = join(provDir, dir, 'metadata.json')
    const recordPath = join(provDir, dir, 'record.prov.json')

    // Unrelated directories are not records. Existing records must have valid metadata.
    try {
      if (!(await stat(recordPath)).isFile()) continue
    } catch (err) {
      if (['ENOENT', 'ENOTDIR'].includes((err as NodeJS.ErrnoException).code ?? '')) continue
      throw err
    }
    const metadata = await readMetadata(metadataPath)
    const createdTime = Date.parse(metadata.created)
    if (afterTime !== undefined && createdTime < afterTime) continue
    if (beforeTime !== undefined && createdTime > beforeTime) continue

    entries.push({
      reference: `file://${recordPath}`,
      id: metadata.id,
      created: metadata.created,
      size: metadata.size,
    })
  }

  // Sort by creation date descending (newest first)
  entries.sort((a, b) => Date.parse(b.created) - Date.parse(a.created))

  const total = entries.length
  const hasMore = total > limit
  if (hasMore) {
    entries = entries.slice(0, limit)
  }

  return { references: entries, total, hasMore }
}
