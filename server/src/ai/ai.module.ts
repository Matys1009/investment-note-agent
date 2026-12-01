import { Module } from "@nestjs/common";
import { AppConfigService } from "../config/app-config.service";
import { ConfigModule } from "../config/config.module";
import { LlmGatewayService } from "./llm-gateway.service";
import { EmbeddingService } from "./embedding.service";
import { RerankerService } from "./reranker.service";
import { AsrService } from "./asr.service";
import { AsrWebSocketHandler } from "./asr-websocket.handler";
import { AiController } from "./ai.controller";

@Module({
  imports: [ConfigModule],
  controllers: [AiController],
  providers: [
    {
      provide: LlmGatewayService,
      useFactory: (config: AppConfigService) => new LlmGatewayService(config),
      inject: [AppConfigService],
    },
    {
      provide: EmbeddingService,
      useFactory: (config: AppConfigService) => new EmbeddingService(config),
      inject: [AppConfigService],
    },
    {
      provide: RerankerService,
      useFactory: (config: AppConfigService) => new RerankerService(config),
      inject: [AppConfigService],
    },
    {
      provide: AsrService,
      useFactory: (config: AppConfigService) => new AsrService(config),
      inject: [AppConfigService],
    },
    AsrWebSocketHandler,
  ],
  exports: [
    LlmGatewayService,
    EmbeddingService,
    RerankerService,
    AsrService,
    AsrWebSocketHandler,
  ],
})
export class AiModule {}
