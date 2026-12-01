import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { HealthController } from './health.controller';
import { NotesController } from './api/notes.controller';
import { SkillsController } from './api/skills.controller';
import { ChatController } from './api/chat.controller';
import { EvaluationController } from './api/evaluation.controller';
import { EvaluationOpsController } from './api/evaluation-ops.controller';
import { SystemConfigController } from './api/system-config.controller';
import { DatasetVersionsController } from './api/dataset-versions.controller';
import { NoteStore } from './store/note.store';
import { NoteVersionStore } from './store/note-version.store';
import { SkillStore } from './store/skill.store';
import { ChatStore } from './store/chat.store';
import { NoteService } from './services/note.service';
import { SkillService } from './services/skill.service';
import { SkillLoader } from './services/skill-loader.service';
import { VoiceService } from './services/voice.service';
import { VoiceWebSocketHandler } from './services/voice-websocket.handler';
import { ChunkingService } from './services/chunking.service';
import { NoteIndexService } from './services/note-index.service';
import { NoteSearchService } from './services/note-search.service';
import { LocalFileImportService } from './services/local-file-import.service';
import { RagService } from './services/rag.service';
import { EvaluationJudgeService } from './services/evaluation-judge.service';
import { EvaluationOpsService } from './services/evaluation-ops.service';
import { EvaluationStore } from './store/evaluation.store';
import { TokenizationService } from './services/tokenization.service';
import { NoteIndexStore } from './store/note-index.store';
import { AiModule } from './ai/ai.module';
import { ConfigModule } from './config/config.module';
import { HttpRequestLoggerMiddleware } from './common/logging/http-request-logger.middleware';
import { DatasetVersionStore } from './store/dataset-version.store';
import { DatasetVersionService } from './services/dataset-version.service';
import { NoteMutationCoordinatorService } from './services/note-mutation-coordinator.service';
import { UserProfileController } from './api/user-profile.controller';
import { MemoryStore } from './store/memory.store';
import { MemoryService } from './services/memory.service';
import { ChatArchiveService } from './services/chat-archive.service';
import { ChatArchiveStore } from './store/chat-archive.store';
import { OfflineLlmTaskQueueService } from './services/offline-llm-task-queue.service';
import { ResearchTopicsController } from './api/research-topics.controller';
import { ResearchTopicStore } from './store/research-topic.store';
import { ResearchTopicService } from './services/research-topic.service';
import { TopicResearchService } from './services/topic-research.service';

@Module({
  imports: [ScheduleModule.forRoot(), ConfigModule, AiModule],
  controllers: [HealthController, NotesController, SkillsController, ChatController, EvaluationController, EvaluationOpsController, SystemConfigController, DatasetVersionsController, UserProfileController, ResearchTopicsController],
  providers: [
    NoteStore,
    NoteVersionStore,
    NoteIndexStore,
    ChatStore,
    ChatArchiveStore,
    NoteService,
    NoteIndexService,
    NoteSearchService,
    ChunkingService,
    LocalFileImportService,
    RagService,
    EvaluationJudgeService,
    EvaluationOpsService,
    EvaluationStore,
    TokenizationService,
    SkillStore,
    SkillService,
    SkillLoader,
    VoiceService,
    VoiceWebSocketHandler,
    DatasetVersionStore,
    DatasetVersionService,
    NoteMutationCoordinatorService,
    MemoryStore,
    MemoryService,
    ChatArchiveService,
    OfflineLlmTaskQueueService,
    ResearchTopicStore,
    ResearchTopicService,
    TopicResearchService,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(HttpRequestLoggerMiddleware).forRoutes('{*path}');
  }
}
