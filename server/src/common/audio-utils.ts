import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Read WAV header and calculate duration in seconds.
 * Returns null if the file cannot be read or is not a valid WAV.
 */
export function getWavDurationSeconds(
  audioPath: string,
  storageRoot = path.resolve('storage'),
): number | null {
  try {
    // audioPath from DB is like "/audio/uuid.wav"
    const filename = audioPath.replace(/^\/audio\//, '');
    const filePath = path.join(path.resolve(storageRoot, 'audio'), filename);

    const fd = fs.openSync(filePath, 'r');
    const header = Buffer.alloc(44);
    fs.readSync(fd, header, 0, 44, 0);
    fs.closeSync(fd);

    // Verify RIFF header
    if (header.toString('ascii', 0, 4) !== 'RIFF') return null;
    if (header.toString('ascii', 8, 12) !== 'WAVE') return null;

    const byteRate = header.readUInt32LE(28);
    const dataSize = header.readUInt32LE(40);

    if (byteRate === 0) return null;
    return Math.round(dataSize / byteRate);
  } catch {
    return null;
  }
}
