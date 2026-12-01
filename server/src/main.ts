import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { AsrWebSocketHandler } from './ai/asr-websocket.handler';
import { VoiceWebSocketHandler } from './services/voice-websocket.handler';
import { SkillLoader } from './services/skill-loader.service';
import { AppConfigService } from './config/app-config.service';
import { initializeDatabase } from './store/database';
import { FileJsonLogger } from './common/logging/file-json-logger';
import * as express from 'express';
import * as path from 'node:path';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: new FileJsonLogger() });
  const logger = new Logger('Bootstrap');
  const appConfig = app.get(AppConfigService);

  initializeDatabase(appConfig.databaseUrl, appConfig.getEmbeddingConfig().dimensions);

  const skillLoader = app.get(SkillLoader);
  skillLoader.load();

  app.enableCors();
  app.setGlobalPrefix('api');

  const webDistPath = path.resolve('web', 'dist');
  const evaluationDistPath = path.resolve('web', 'dist-evaluation');
  const audioPath = path.resolve(appConfig.storageRoot, 'audio');
  app.use('/audio', express.static(audioPath));
  app.use('/api/audio', express.static(audioPath));
  const evaluationStatic = express.static(evaluationDistPath);
  app.use((req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.header('x-evaluation-console') !== 'true') {
      next();
      return;
    }
    if (req.method !== 'GET' || req.path.startsWith('/api') || req.path.startsWith('/audio')) {
      next();
      return;
    }
    evaluationStatic(req, res, (error?: unknown) => {
      if (error) {
        next(error);
        return;
      }
      res.sendFile(path.join(evaluationDistPath, 'index.html'));
    });
  });
  app.use(express.static(webDistPath));
  app.use((req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.method !== 'GET' || req.path.startsWith('/api') || req.path.startsWith('/audio')) {
      next();
      return;
    }
    res.sendFile(path.join(webDistPath, 'index.html'));
  });

  await app.listen(appConfig.port, appConfig.host);

  const httpServer = app.getHttpServer() as import('node:http').Server;
  const asrHandler = app.get(AsrWebSocketHandler);
  const voiceHandler = app.get(VoiceWebSocketHandler);
  asrHandler.attach(httpServer);
  voiceHandler.attach(httpServer);

  logger.log(`Server listening on http://${appConfig.host}:${appConfig.port}`);
}

void bootstrap();
