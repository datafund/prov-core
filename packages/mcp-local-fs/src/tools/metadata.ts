/** Shared strict metadata and date handling for storage readers. */
import { readFile } from 'node:fs/promises'
import type { StoreMetadata } from './store.js'

/** Accept an ISO calendar date or timestamp with an explicit timezone. */
export function parseDate(value: string, field: string): number {
  const pattern = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/
  const time = typeof value === 'string' ? Date.parse(value) : NaN
  const day = typeof value === 'string' ? value.slice(0, 10) : ''
  const calendar = new Date(day + 'T00:00:00Z')
  if (typeof value !== 'string' || !pattern.test(value) || !Number.isFinite(time) ||
      !Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== day) {
    throw new Error(`Invalid "${field}" date: "${value}". Expected ISO 8601 date or timezone-bearing timestamp.`)
  }
  return time
}

/** Missing or invalid metadata is an error, never a new timestamp or omission. */
export async function readMetadata(path: string): Promise<StoreMetadata> {
  try {
    const value: unknown = JSON.parse(await readFile(path, 'utf8'))
    if (value === null || typeof value !== 'object') throw new Error('Invalid metadata')
    const metadata = value as StoreMetadata
    if (typeof metadata.id !== 'string' || metadata.id.length === 0 ||
        !Number.isSafeInteger(metadata.size) || metadata.size < 0) throw new Error('Invalid metadata')
    parseDate(metadata.created, 'created')
    return metadata
  } catch {
    throw new Error(`Metadata unavailable or invalid: ${path}. Restore valid metadata from a trusted source; the record has not been changed.`)
  }
}
