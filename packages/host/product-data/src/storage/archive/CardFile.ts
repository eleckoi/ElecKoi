import { copyFileSync, linkSync, constants, readFileSync } from 'node:fs'

/** Only the Host constructs these handles. JSON from a card can never supply a filesystem path. */
export class CardFile {
  constructor(readonly path: string, readonly size: number, readonly hash?: string) {}

  install(destination: string) {
    // Preview and owner normally share the same private volume. Link the verified
    // file during the transaction; releasing the preview removes only its link.
    try { linkSync(this.path, destination) }
    catch (error) {
      if (!['EXDEV', 'EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EMLINK'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
      copyFileSync(this.path, destination, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
    }
  }
}

export function metadataBytes(value: Uint8Array | CardFile): Buffer {
  return value instanceof CardFile ? readFileSync(value.path) : Buffer.from(value)
}
