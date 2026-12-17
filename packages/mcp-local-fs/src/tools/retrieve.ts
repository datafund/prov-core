/**
 * prov_retrieve — Load a PROV-JSON record from local filesystem.
 */

import { readFile } from 'node:fs/promises'
import { resolve, normalize } from 'node:path'
import type { StoreMetadata } from './store.js'
import { readMetadata } from './metadata.js'

export interface RetrieveInput {
  reference: string  // file:// URI
}

export interface RetrieveResult {
  record: string
  metadata: StoreMetadata
}

function parseFileUri(uri: string): string {
  if (!uri.startsWith('file://')) {
    throw new Error(`Invalid reference: must start with "file://". Got: "${uri}"`)
  }
  return uri.slice(7) // Remove 'file://'
}

export async function retrieve(baseDir: string, input: RetrieveInput): Promise<RetrieveResult> {
  const filePath = parseFileUri(input.reference)

  // Security: ensure path is within baseDir (no path traversal)
  // Add trailing separator to prevent prefix false positives (/tmp/x matching /tmp/xyz)
  const resolvedPath = resolve(filePath)
  const resolvedBase = resolve(baseDir) + '/'
  if (!resolvedPath.startsWith(resolvedBase)) {
    throw new Error('Path traversal detected: reference points outside the store directory')
  }

  // Read record
  let record: string
  try {
    record = await readFile(resolvedPath, 'utf-8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(`Record not found: ${input.reference}`)
    }
    throw err
  }

  // Read metadata
  const metadataPath = resolvedPath.replace(/record\.prov\.json$/, 'metadata.json')
  const metadata = await readMetadata(metadataPath)

  return { record, metadata }
}
