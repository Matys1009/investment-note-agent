import { Body, Controller, Inject, Logger, Post, Res } from "@nestjs/common";
import type { Response } from "express";
import {
  LlmGatewayService,
  LlmStreamEvent,
  LlmStreamRequest,
} from "./llm-gateway.service";
import { EmbeddingService } from "./embedding.service";
import { RerankerService } from "./reranker.service";

interface ChatStreamRequest {
  model?: string;
  messages: Array<{
    role: "user" | "assistant";
    content: Array<{ type: "text"; text: string }> | string;
  }>;
  system?: Array<{ type: "text"; text: string }>;
  maxTokens?: number;
  temperature?: number;
}

interface EmbeddingRequest {
  texts: string[];
}

interface RerankRequest {
  query: string;
  documents: Array<{ id: string; text: string }>;
}

@Controller("ai")
export class AiController {
  private readonly logger = new Logger(AiController.name);

  @Inject(LlmGatewayService)
  private readonly llmGateway!: LlmGatewayService;

  @Inject(EmbeddingService)
  private readonly embeddingService!: EmbeddingService;

  @Inject(RerankerService)
  private readonly rerankerService!: RerankerService;

  @Post("chat/stream")
  async chatStream(
    @Body() body: ChatStreamRequest,
    @Res() response: Response,
  ): Promise<void> {
    response.setHeader("Content-Type", "text/event-stream");
    response.setHeader("Cache-Control", "no-cache");
    response.setHeader("Connection", "keep-alive");
    response.setHeader("X-Accel-Buffering", "no");
    response.status(200);
    response.flushHeaders();

    const request: LlmStreamRequest = {
      purpose: "ai-chat-stream",
      model: body.model,
      messages: body.messages.map((m) => ({
        role: m.role,
        content:
          typeof m.content === "string"
            ? [{ type: "text" as const, text: m.content }]
            : m.content,
      })),
      system: body.system,
      maxTokens: body.maxTokens,
      temperature: body.temperature,
    };

    const startedAt = Date.now();
    let eventCount = 0;

    try {
      for await (const event of this.llmGateway.stream(request)) {
        eventCount += 1;
        this.writeSseEvent(response, event);
      }
      this.logger.log(
        JSON.stringify({
          event: "chat_stream_completed",
          model: request.model ?? null,
          messageCount: request.messages.length,
          eventCount,
          durationMs: Date.now() - startedAt,
        }),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        JSON.stringify({
          event: "chat_stream_failed",
          model: request.model ?? null,
          messageCount: request.messages.length,
          eventCount,
          message,
          durationMs: Date.now() - startedAt,
        }),
      );
      this.writeSseEvent(response, { type: "error", error: message });
    } finally {
      response.end();
    }
  }

  @Post("embeddings")
  async embeddings(@Body() body: EmbeddingRequest): Promise<{
    embeddings: number[][];
  }> {
    const embeddings = await this.embeddingService.embed(body.texts);
    return { embeddings };
  }

  @Post("rerank")
  async rerank(@Body() body: RerankRequest) {
    return this.rerankerService.rerank(body.query, body.documents);
  }

  private writeSseEvent(response: Response, event: LlmStreamEvent): void {
    response.write(`data: ${JSON.stringify(event)}\n\n`);
  }
}
