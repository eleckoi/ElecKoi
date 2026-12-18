import { copyFileSync, linkSync, constants, readFileSync } from 'node:fs'

/** Only the Host constructs these handles. JSON from a card can never supply a filesystem path. */
export class CardFile {
  constructor(readonly path: string, readonly size: number, readonly hash?: string) {}

  install(destination: string) {
    // Android can deny link with EACCES even on the same private volume.
    // Reuse the verified file where possible, otherwise copy it exclusively
    // without buffering or hashing its contents again.
    try { linkSync(this.path, destination) }
    catch (error) {
      if (!['EXDEV', 'EPERM', 'EACCES', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EMLINK'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
      copyFileSync(this.path, destination, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
    }
  }
}

export function metadataBytes(value: Uint8Array | CardFile): Buffer {
  return value instanceof CardFile ? readFileSync(value.path) : Buffer.from(value)
}
