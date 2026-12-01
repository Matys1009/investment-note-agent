import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { AsrService } from '../ai/asr.service';
import { AppConfigService } from '../config/app-config.service';
import { getDatabase } from '../store/database';

interface AudioFile {
  fieldname: string;
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

@Injectable()
export class VoiceService implements OnModuleInit {
  private readonly logger = new Logger(VoiceService.name);

  constructor(
    @Inject(AsrService)
    private readonly asrService: AsrService,
    @Inject(AppConfigService)
    private readonly config: AppConfigService,
  ) {}

  onModuleInit(): void {
    const audioDir = path.resolve(this.config.storageRoot, 'audio');
    fs.mkdirSync(audioDir, { recursive: true });
    const referencedPaths = new Set(
      getDatabase().prepare<unknown[], { audio_path: string }>(`
        SELECT audio_path FROM notes WHERE audio_path IS NOT NULL
      `).all().map((row) => row.audio_path),
    );
    let removed = 0;
    for (const entry of fs.readdirSync(audioDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      if (referencedPaths.has(`/audio/${entry.name}`)) continue;
      fs.rmSync(path.resolve(audioDir, entry.name), { force: true });
      removed += 1;
    }
    fs.rmSync(path.resolve(this.config.storageRoot, '.trash', 'audio'), {
      recursive: true,
      force: true,
    });
    if (removed > 0) {
      this.logger.log(JSON.stringify({
        event: 'orphan_audio_files_removed',
        removed,
      }));
    }
  }

  createAsrSession(): string {
    return this.asrService.createSession();
  }

  async uploadAudio(file: AudioFile): Promise<{ audioPath: string }> {
    const audioDir = path.resolve(this.config.storageRoot, 'audio');
    fs.mkdirSync(audioDir, { recursive: true });
    const ext = path.extname(file.originalname) || '.wav';
    const filename = `${randomUUID()}${ext}`;
    const filepath = path.join(audioDir, filename);
    fs.writeFileSync(filepath, file.buffer);
    return { audioPath: `/audio/${filename}` };
  }
}
