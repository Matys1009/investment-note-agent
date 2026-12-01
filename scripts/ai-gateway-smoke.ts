import { AppConfigService, findProjectRoot } from '../server/src/config';
import { readFileSync } from 'fs';
import { join } from 'path';
import { LlmGatewayService } from '../server/src/ai/llm-gateway.service';
import { EmbeddingService } from '../server/src/ai/embedding.service';
import { RerankerService } from '../server/src/ai/reranker.service';
import { AsrService } from '../server/src/ai/asr.service';

function createMockConfig() {
  const config = JSON.parse(readFileSync(join(findProjectRoot(), 'etc', 'config.json'), 'utf-8'));
  for (const llm of config.ai.llms) {
    llm.provider = 'mock';
    llm.baseUrl = 'https://mock.example.com';
    llm.apiKey = 'mock-key';
  }
  config.ai.embedding.provider = 'mock';
  config.ai.embedding.baseUrl = 'https://mock.example.com';
  config.ai.embedding.apiKey = 'mock-key';
  config.ai.reranker.provider = 'mock';
  config.ai.reranker.baseUrl = 'https://mock.example.com';
  config.ai.reranker.apiKey = 'mock-key';
  config.ai.asr.provider = 'mock';
  config.ai.asr.appKey = 'mock-appkey';
  config.ai.asr.accessKeyId = 'mock-ak';
  config.ai.asr.accessKeySecret = 'mock-sk';
  return config;
}

async function main() {
  const config = createMockConfig();
  const appConfig = new AppConfigService();
  appConfig.replaceConfig(config);
  const llm = new LlmGatewayService(appConfig);
  const embedding = new EmbeddingService(appConfig);
  const reranker = new RerankerService(appConfig);
  const asr = new AsrService(appConfig);

  console.log('--- LLM Gateway SSE ---');
  for await (const event of llm.stream({
    messages: [
      {
        role: 'user',
        content: [{ type: 'text', text: '你好' }],
      },
    ],
  })) {
    console.log(event);
  }

  console.log('--- Embedding ---');
  const embeddings = await embedding.embed(['hello world', 'investment note']);
  console.log('count:', embeddings.length, 'dim:', embeddings[0]?.length);

  console.log('--- Reranker ---');
  const ranked = await reranker.rerank('investment', [
    { id: '1', text: 'stock investment' },
    { id: '2', text: 'weather today' },
  ]);
  console.log(ranked);

  console.log('--- ASR ---');
  const sessionId = asr.createSession();
  console.log('sessionId:', sessionId);
  const session = asr.getSession(sessionId);
  console.log('status:', session?.status);

  console.log('All smoke tests passed.');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
