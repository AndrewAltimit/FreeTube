import { createHash } from 'crypto'
import { createWriteStream } from 'fs'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'

/**
 * Streams a download to disk, hashing it on the way.
 * @param {ReadableStream<Uint8Array>} body
 * @param {string} filePath
 * @param {number} total the expected size in bytes, 0 if unknown
 * @param {(fraction: number) => void} onProgress
 * @param {AbortSignal} [signal]
 * @returns {Promise<string>} the SHA-256 of the file as lowercase hex
 */
export async function saveAndHash(body, filePath, total, onProgress, signal) {
  const hash = createHash('sha256')
  let received = 0
  let lastReported = 0

  await pipeline(
    // Converted, as aborting doesn't interrupt a pending read of a web stream
    Readable.fromWeb(body),
    async function * (chunks) {
      for await (const chunk of chunks) {
        hash.update(chunk)
        yield chunk

        received += chunk.byteLength
        if (total > 0 && received - lastReported >= total / 100) {
          lastReported = received
          onProgress(received / total)
        }
      }
    },
    createWriteStream(filePath),
    { signal }
  )

  return hash.digest('hex')
}
