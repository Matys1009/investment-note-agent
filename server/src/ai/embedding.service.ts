import { Logger } from "@nestjs/common";
import OpenAI from "openai";
import { AppConfigService } from "../config/app-config.service";

export interface EmbeddingDocument {
  id: string;
  text: string;
}

export interface EmbeddingResult {
  id: string;
  embedding: number[];
}

export class EmbeddingService {
  private readonly logger = new Logger(EmbeddingService.name);

  constructor(private readonly config: AppConfigService) {}

  async embed(texts: string[]): Promise<number[][]> {
    const config = this.config.getEmbeddingConfig();

    if (texts.length === 0) {
      return [];
    }

    const startedAt = Date.now();

    if (config.provider === "mock") {
      const embeddings = texts.map((_, index) => this.mockEmbedding(index));
      this.logger.log(
        JSON.stringify({
          event: "embedding_completed",
          provider: config.provider,
          model: config.model,
          textCount: texts.length,
          durationMs: Date.now() - startedAt,
        }),
      );
      return embeddings;
    }

    try {
      const openai = new OpenAI({
        apiKey: config.apiKey,
        baseURL: config.baseUrl,
        timeout: config.timeoutMs,
      });
      const maxBatchSize = 10;
      const embeddings = new Array<number[]>(texts.length);
      let promptTokens = 0;
      let totalTokens = 0;

      for (let i = 0; i < texts.length; i += maxBatchSize) {
        const batch = texts.slice(i, i + maxBatchSize);
        const response = await openai.embeddings.create({
          model: config.model,
          input: batch,
          ...(config.dimensions ? { dimensions: config.dimensions } : {}),
        });

        for (const item of response.data) {
          embeddings[i + item.index] = item.embedding;
        }

        promptTokens += response.usage?.prompt_tokens ?? 0;
        totalTokens += response.usage?.total_tokens ?? 0;
      }

      this.logger.log(
        JSON.stringify({
          event: "embedding_completed",
          provider: config.provider,
          model: config.model,
          baseUrl: config.baseUrl,
          textCount: texts.length,
          totalTextLength: texts.reduce((sum, text) => sum + text.length, 0),
          promptTokens: promptTokens || null,
          totalTokens: totalTokens || null,
          durationMs: Date.now() - startedAt,
        }),
      );

      return embeddings;
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: "embedding_failed",
          provider: config.provider,
          model: config.model,
          baseUrl: config.baseUrl,
          textCount: texts.length,
          totalTextLength: texts.reduce((sum, text) => sum + text.length, 0),
          message: error instanceof Error ? error.message : String(error),
          durationMs: Date.now() - startedAt,
        }),
      );
      throw error;
    }
  }

  async embedDocuments(
    documents: EmbeddingDocument[],
  ): Promise<EmbeddingResult[]> {
    if (documents.length === 0) return [];

    const config = this.config.getEmbeddingConfig();
    const batchSize = config.batchSize;
    const results: EmbeddingResult[] = [];

    for (let i = 0; i < documents.length; i += batchSize) {
      const batch = documents.slice(i, i + batchSize);
      const embeddings = await this.embed(batch.map((doc) => doc.text));
      for (let j = 0; j < batch.length; j++) {
        results.push({ id: batch[j].id, embedding: embeddings[j] });
      }
    }

    return results;
  }

  async embedQuery(text: string): Promise<number[]> {
    this.logger.log(
      JSON.stringify({
        event: "embedding_start",
        text: text,
      }),
    );

    const [embedding] = await this.embed([text]);
    return embedding;
  }

  private mockEmbedding(seed: number): number[] {
    const dimensions = 1024;
    const vector: number[] = [];
    for (let i = 0; i < dimensions; i++) {
      const x = Math.sin(seed + i * 0.1) * 10000;
      vector.push(x - Math.floor(x));
    }
    return vector;
  }
}
