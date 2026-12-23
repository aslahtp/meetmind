// Password protection for a backup file: a key from the password (scrypt), then the file in
// AES-256-GCM chunks. Each chunk's nonce holds its number and whether it is the last, so chunks
// can't be changed, reordered or cut off unnoticed. Fixed-size chunks let a reader decrypt any part
// of a large file on its own, so nothing is ever written to disk decrypted.
//
// File: magic (8) | version (1) | log2 N, r, p (3) | salt (16) | password check (16) | nonce prefix (7) | chunks
// Chunk: up to 1 MB of data + a 16-byte tag. An empty file is one empty chunk.

import { createCipheriv, createDecipheriv, randomBytes, scrypt, timingSafeEqual } from 'crypto';
import type { FileHandle } from 'fs/promises';
import { Transform, type TransformCallback } from 'stream';

const MAGIC = Buffer.from('MMBACKUP');
const VERSION = 1;
const HEADER_BYTES = 51;
const CHUNK_BYTES = 1024 * 1024;
const TAG_BYTES = 16;
const SCRYPT = { logN: 17, r: 8, p: 1 };   // about 128 MB and half a second

/** Something the user can act on; its message is shown as it is. */
class BackupError extends Error {}

const DAMAGED = 'This backup file is damaged or incomplete.';
const WRONG_PASSWORD = 'That password doesn’t open this backup.';

function deriveKey(password: string, salt: Buffer, { logN, r, p }: typeof SCRYPT): Promise<{ key: Buffer; check: Buffer }> {
  return new Promise((resolve, reject) => {
    // The same password typed on another system may be composed of other code points.
    scrypt(password.normalize('NFKC'), salt, 48, { N: 2 ** logN, r, p, maxmem: 512 * 1024 * 1024 }, (err, derived) => {
      if (err) reject(err);
      else resolve({ key: derived.subarray(0, 32), check: derived.subarray(32) });
    });
  });
}

function nonce(prefix: Buffer, index: number, last: boolean) {
  const iv = Buffer.alloc(12);
  prefix.copy(iv);
  iv.writeUInt32BE(index, 7);
  iv[11] = last ? 1 : 0;
  return iv;
}

/** Encrypts what is piped through it. */
class EncryptStream extends Transform {
  private pending: Buffer[] = [];
  private pendingBytes = 0;
  private index = 0;

  constructor(private readonly key: Buffer, private readonly header: Buffer) {
    super();
    this.push(header);
  }

  private seal(data: Buffer, last: boolean) {
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce(this.header.subarray(HEADER_BYTES - 7), this.index++, last));
    cipher.setAAD(this.header);
    this.push(Buffer.concat([cipher.update(data), cipher.final(), cipher.getAuthTag()]));
  }

  override _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback) {
    this.pending.push(chunk);
    this.pendingBytes += chunk.length;
    // A full chunk waits for more data, because the last one is marked as such.
    if (this.pendingBytes > CHUNK_BYTES) {
      let data = Buffer.concat(this.pending);
      while (data.length > CHUNK_BYTES) {
        this.seal(data.subarray(0, CHUNK_BYTES), false);
        data = data.subarray(CHUNK_BYTES);
      }
      this.pending = [data];
      this.pendingBytes = data.length;
    }
    done();
  }

  override _flush(done: TransformCallback) {
    this.seal(Buffer.concat(this.pending), true);
    done();
  }
}

async function createEncryptStream(password: string) {
  const salt = randomBytes(16);
  const { key, check } = await deriveKey(password, salt, SCRYPT);
  const header = Buffer.concat([MAGIC, Buffer.from([VERSION, SCRYPT.logN, SCRYPT.r, SCRYPT.p]), salt, check, randomBytes(7)]);
  return new EncryptStream(key, header);
}

async function readExactly(file: FileHandle, length: number, position: number) {
  const buffer = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const { bytesRead } = await file.read(buffer, done, length - done, position + done);
    if (bytesRead === 0) throw new BackupError(DAMAGED);
    done += bytesRead;
  }
  return buffer;
}

async function isEncryptedBackup(file: FileHandle) {
  const { bytesRead, buffer } = await file.read(Buffer.alloc(MAGIC.length), 0, MAGIC.length, 0);
  return bytesRead === MAGIC.length && buffer.equals(MAGIC);
}

/** Reads any part of an encrypted backup, checking each chunk it touches. */
interface DecryptedFile {
  size: number;
  read(position: number, length: number): Promise<Buffer>;
}

/** Throws a BackupError for a wrong password, or a file that is damaged, cut off or too new. */
async function openEncrypted(file: FileHandle, password: string): Promise<DecryptedFile> {
  const { size: fileSize } = await file.stat();
  if (fileSize < HEADER_BYTES + TAG_BYTES) throw new BackupError(DAMAGED);
  const header = await readExactly(file, HEADER_BYTES, 0);
  if (header[8] > VERSION) throw new BackupError('This backup was made by a newer version of MeetMind. Update MeetMind to restore it.');
  const params = { logN: header[9], r: header[10], p: header[11] };
  // A made-up header must not make scrypt take minutes or gigabytes.
  if (params.logN < 10 || params.logN > 18 || params.r !== 8 || params.p !== 1) throw new BackupError(DAMAGED);

  const { key, check } = await deriveKey(password, header.subarray(12, 28), params);
  if (!timingSafeEqual(check, header.subarray(28, 44))) throw new BackupError(WRONG_PASSWORD);

  const sealed = CHUNK_BYTES + TAG_BYTES;
  const body = fileSize - HEADER_BYTES;
  const chunks = Math.ceil(body / sealed);
  const size = body - chunks * TAG_BYTES;
  if (size < 0) throw new BackupError(DAMAGED);

  let cached: { index: number; data: Buffer } | null = null;
  async function chunk(index: number) {
    if (cached?.index === index) return cached.data;
    const start = index * sealed;
    const raw = await readExactly(file, Math.min(sealed, body - start), HEADER_BYTES + start);
    if (raw.length < TAG_BYTES) throw new BackupError(DAMAGED);
    const decipher = createDecipheriv('aes-256-gcm', key, nonce(header.subarray(HEADER_BYTES - 7), index, index === chunks - 1));
    decipher.setAAD(header);
    decipher.setAuthTag(raw.subarray(-TAG_BYTES));
    let data: Buffer;
    try {
      data = Buffer.concat([decipher.update(raw.subarray(0, -TAG_BYTES)), decipher.final()]);
    } catch {
      throw new BackupError(DAMAGED);
    }
    cached = { index, data };
    return data;
  }

  await chunk(chunks - 1);   // a file cut off at a chunk boundary has no last chunk

  return {
    size,
    async read(position, length) {
      if (position < 0 || length < 0 || position + length > size) throw new BackupError(DAMAGED);
      const parts: Buffer[] = [];
      for (let at = position; at < position + length;) {
        const data = await chunk(Math.floor(at / CHUNK_BYTES));
        const from = at % CHUNK_BYTES;
        const part = data.subarray(from, Math.min(data.length, from + position + length - at));
        parts.push(part);
        at += part.length;
      }
      return Buffer.concat(parts);
    },
  };
}

export type { DecryptedFile };
export { BackupError, DAMAGED, CHUNK_BYTES, createEncryptStream, isEncryptedBackup, openEncrypted };
