# Investment Note Agent

基于 React、NestJS 和 SQLite 的投资笔记与 AI 检索助手，支持文本/语音笔记、个人知识库问答、用户记忆、专题研究和 RAG 评测。

> 当前是单用户原型，没有登录鉴权。请勿直接暴露到公网；发布源码与上线服务是两件事。

## 界面预览

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/home.jpg" width="260" alt="首页">
      <br><sub>首页 · 从一句话开始记录</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/notes.jpg" width="260" alt="笔记库">
      <br><sub>笔记库 · 搜索、筛选与语音/文字录入</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/assistant-skills.jpg" width="260" alt="投资助手与投资技能">
      <br><sub>投资助手 · 一键切换投资技能</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/assistant-answer.jpg" width="260" alt="问答与执行过程">
      <br><sub>问答与执行过程 · 召回笔记并给出结论</sub>
    </td>
  </tr>
</table>

## 功能

- **投资笔记**：文本/语音录入、Markdown 编辑、标签、搜索、版本历史与数据快照。
- **个人知识库问答**：关键词 + 向量混合检索、重排、引用溯源，支持指定笔记、标签和时间范围。
- **用户记忆**：User Profile、实时记忆抽取、周期归纳、记忆库与时间线。
- **专题研究**：按标签聚合笔记，多角色投研分析，可叠加金融 Skill。
- **评测运营台**：用例管理、批量/单条评测、LLM Judge、检索指标、运行历史与版本对比。
- **模型配置**：生成、评测、查询规划三类任务独立配置，支持受管模型下拉切换。

## 架构

```text
React H5 / 评测运营台
        │  HTTP · SSE · WebSocket
        ▼
NestJS API
  ├─ 笔记、检索、会话、记忆、专题、评测
  ├─ AI Gateway（LLM / Embedding / Rerank / ASR）
  └─ SQLite（FTS5 + sqlite-vec）+ 本地文件存储
```

更完整的设计见 [第一轮技术方案](docs/设计文档/AI投资笔记助手第一轮POC-技术方案设计.md)、[第二轮技术方案](docs/设计文档/AI投资笔记助手第二轮POC-技术方案设计.md) 和 [系统架构图](docs/设计文档/系统架构图/AI投资笔记助手系统架构图.png)。

## 项目结构

```text
server/src                 NestJS 后端
web/src                    主 H5 前端
web/evaluation-console     评测运营台
etc/prompts                提示词
etc/skills                 金融 Skill
test/                      单元测试与 E2E
docs/原始产品需求          PRD、原型与 Prompt
docs/设计文档              架构、流程图与数据模型
docs/说明文档              RAG 配置、数据模型、评测指南
docs/testing               验收场景
examples/seed-notes         28 篇爬取源笔记（可选启动数据）
```

## 文档

- 产品需求：[第一轮 PRD](docs/原始产品需求/poc-phase1/prd.md)、[二期记忆 PRD](docs/原始产品需求/poc-phase2/prd1.md)、[User Profile 与 Timeline PRD](docs/原始产品需求/poc-phase2/prd2.md)、[专题问答 PRD](docs/原始产品需求/poc-phase2/prd3.md)
- 技术方案：[第一轮](docs/设计文档/AI投资笔记助手第一轮POC-技术方案设计.md)、[第二轮](docs/设计文档/AI投资笔记助手第二轮POC-技术方案设计.md)
- 数据与配置：[系统数据模型](docs/说明文档/系统数据模型.md)、[RAG 关键配置说明](docs/说明文档/RAG关键配置说明.md)
- 评测：[评测标准、指标与运营工具使用指南](docs/说明文档/RAG评测标准、指标与运营工具使用指南.md)
- 验收：[E2E 验收场景](docs/testing/acceptance.md)

## 本地运行

需要 Node.js 22.12+（建议 Node.js 22 LTS）及 npm。

```bash
npm ci
cp .env.example .env.local
# 填写 .env.local 中模板引用的 AI 服务配置
npm run dev
```

主页面：https://localhost:5173；评测台：https://localhost:5175。开发 HTTPS 使用自签证书。配置注入要求模板内的所有占位变量非空；模型列表及两家模型供应商字段目前也需要填写。

```bash
npm run typecheck
npm test
CONFIG_PATH=etc/config.json.tpl npm run build:web
CONFIG_PATH=etc/config.json.tpl npm run build:evaluation
npx playwright install chromium
CONFIG_PATH=etc/config.test.json npm run test:e2e
```

## 示例启动数据

仓库附带 28 篇源笔记：36氪 5 篇、东方财富 1 篇、财联社 22 篇。它们是独立文本资料，不包含聊天、用户画像、记忆、录音或现有数据库。启动应用并配置 AI 服务后，可按 [导入说明](examples/seed-notes/README.md) 初始化自己的笔记库；导入会调用配置的 AI 服务建立索引。默认启动不会自动写入这批数据。

## 后台大模型下拉切换

`/system/config` 的三类大模型任务支持从环境变量提供的模型列表中下拉切换。受管模型被选中后，Base URL 和 API Key 会随模型一起切换；这两个字段在页面中只读，API Key 不会返回到浏览器。当前不在受管列表中的其他模型仍沿用原来的手工配置。

在 `.env.local` 中配置：

```dotenv
AI_LLM_SELECTABLE_MODEL_IDS=deepseek-v4-pro,deepseek-v4-flash,qwen3.6-35b-a3b,qwen3.6-27b,qwen3-30b-a3b
AI_LLM_DEEPSEEK_BASE_URL=https://your-deepseek-endpoint.example
AI_LLM_DEEPSEEK_API_KEY=your-deepseek-api-key
AI_LLM_QWEN_BASE_URL=https://your-qwen-endpoint.example
AI_LLM_QWEN_API_KEY=your-qwen-api-key
```

模型 ID 以 `deepseek-` 开头时使用 DeepSeek URL/API Key，以 `qwen` 开头时使用 Qwen URL/API Key。修改环境变量后需要重新执行 `npm run config:inject` 并重启服务。

## 独立评测运营台

评测运营台与原有 H5 页面使用不同入口和端口：

```bash
npm run dev:evaluation:full
```

- 评测运营台：`https://localhost:5175`
- 专用 API：`http://localhost:3000/api/evaluation-ops`
- 评测运行不会创建聊天会话，也不会进入原有 H5 路由。

支持用例维护、JSON 导入、真实 RAG 运行、LLM Judge、检索指标、运行历史和版本对比。

评测标准、指标解读、调优方法和运营流程见 [RAG 评测标准、指标与运营工具使用指南](docs/说明文档/RAG评测标准、指标与运营工具使用指南.md)。

## 数据维护脚本

### 清理用户画像

`scripts/purge-user-profile.sh` 用于清理用户画像内容、已软删除条目、画像变更记录，以及实时抽取和定时归纳运行记录。脚本默认只预览；执行写入前应先停止应用服务，再显式添加 `--apply`：

```bash
npm run profile:purge
npm run profile:purge -- --apply
```

默认清理 `storage/app.db` 中 `user_id = default` 的数据。其他数据库或全部用户可分别使用 `--db <路径>`、`--all-users`。脚本会在事务内删除数据，验证目标记录归零，然后执行 SQLite `secure_delete`、WAL 截断和 `VACUUM`。它不会删除聊天会话、聊天消息、笔记、评测数据或外部备份。

### 重新分配导入笔记时间

`scripts/redistribute-imported-note-times.sh` 用于重新分配 `source_type = imported` 的笔记时间。脚本会把每篇笔记的 `created_at`、`published_at` 和 `updated_at` 设为同一时间，同步更新 `note_chunks.metadata_json` 中的 `publishedAt`，并把该笔记的版本历史重建为一条同一时间的“新增”记录，因此时间线不会继续显示重新分配前的编辑记录；其他来源的现存笔记不会被修改。

如需同时清除已经删除的笔记所遗留的操作记录，可显式添加 `--purge-deleted-history`。该选项会清除所有来源的已删除笔记历史：

```bash
bash scripts/redistribute-imported-note-times.sh --apply --purge-deleted-history
```

默认只生成预览，不写入数据库：

```bash
bash scripts/redistribute-imported-note-times.sh
```

确认预览结果后，添加 `--apply` 才会实际写入：

```bash
bash scripts/redistribute-imported-note-times.sh --apply
```

默认分配规则如下：

- 最近 7 个自然日保留 5 篇，其中 3 篇位于最近 3 个自然日。
- 第 8、9 个自然日保持空档，其余笔记从第 10 个自然日开始分配，每个自然日最多 10 篇。例如基准日为 16 号时，最近 7 天覆盖 10～16 号，更早的笔记直接从 7 号开始分配。
- `random` 方法按随机种子打乱笔记后分配时间；`ordered` 方法按当前 `updated_at` 从新到旧迁移，并保持所有笔记的相对顺序。

常用示例：

```bash
# 预览，并保持笔记当前的时间先后顺序
bash scripts/redistribute-imported-note-times.sh --method ordered

# 预览自定义分布
bash scripts/redistribute-imported-note-times.sh \
  --method ordered \
  --keep-recent 8 \
  --keep-last-3-days 3 \
  --per-day 6 \
  --now '2026-07-15T12:00:00+08:00'

# 确认预览后，使用完全相同的参数执行写入
bash scripts/redistribute-imported-note-times.sh \
  --apply \
  --method ordered \
  --keep-recent 8 \
  --keep-last-3-days 3 \
  --per-day 6 \
  --now '2026-07-15T12:00:00+08:00'
```

全部选项：

| 选项 | 说明 |
| --- | --- |
| `--apply` | 实际写入数据库；不传时仅预览。 |
| `--purge-deleted-history` | 同时清除所有已经删除的笔记所遗留的操作记录。 |
| `--db <路径>` | SQLite 数据库文件，默认为 `storage/app.db`。 |
| `--method <方法>` | `random` 或 `ordered`，默认为 `random`。 |
| `--keep-recent <数量>` | 最近 7 个自然日保留的笔记数，默认为 `5`。 |
| `--keep-last-3-days <数量>` | 最近 3 个自然日保留的笔记数，默认为 `3`，且不会超过 `--keep-recent`。 |
| `--per-day <数量>` | 第 10 个自然日起每个自然日的笔记数，默认为 `10`。 |
| `--seed <文本>` | `random` 方法使用的随机种子，默认为基准日期 `YYYY-MM-DD`。 |
| `--now <时间>` | 分配时间的基准，默认为当前时间；支持 ISO 时间，例如 `2026-07-15T12:00:00+08:00`。 |
| `--help` | 显示脚本帮助。 |

使用 `random` 方法时，预览和执行必须使用相同的 `--seed` 与 `--now` 才能得到完全一致的结果；使用 `ordered` 方法时，应使用相同的 `--now`，并确保两次运行之间数据库内容没有变化。建议先备份数据库，再执行 `--apply`。

脚本依赖 Bash、SQLite CLI、`sort`、`awk`、`date`、`realpath`，以及 `sha256sum` 或 `shasum`；在 macOS 等非 GNU `date` 环境中还需要 Python 3。

## 应用数据版本 API

后端支持创建完整应用快照、查询当前匹配版本，并一键重置到指定版本。新版本包含全部业务数据（笔记、聊天、专题、记忆、技能、评测等）、检索索引、音频文件和系统页面可编辑的运行配置。重置时会保留数据版本及切换记录本身，避免恢复入口随历史数据一起被回滚。

```text
POST /api/dataset-versions                    创建版本
GET  /api/dataset-versions                    查询版本列表
GET  /api/dataset-versions/current            查询当前数据匹配的版本
GET  /api/dataset-versions/:id                查询版本详情
POST /api/dataset-versions/:id/switch         一键重置到指定版本
DELETE /api/dataset-versions/:id              删除指定版本及其快照
GET  /api/dataset-versions/switches            查询切换记录
GET  /api/dataset-versions/switches/:switchId 查询切换详情
```

版本快照保存在 `storage/dataset-versions/<version-id>/`，其中包含 `snapshot.db`、`config.json`、`audio/` 和 `manifest.json`。创建和重置会等待在途笔记写入及检索上下文构建完成；数据库恢复在单个 SQLite 事务内完成，配置和音频恢复失败时会回滚到重置前状态。

`config.json` 会包含恢复运行配置所需的 API 密钥，因此整个 `storage/dataset-versions/` 都应按敏感数据管理，不要提交到版本库或通过静态文件服务暴露。

### 使用示例

以下示例默认后端运行在本机 `3000` 端口：

```bash
BASE_URL="http://localhost:3000/api"
```

#### 1. 创建当前应用数据版本

```bash
curl -X POST "$BASE_URL/dataset-versions" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "2026-07-14 评测基线",
    "description": "导入真实笔记后的基线版本"
  }'
```

响应示例：

```json
{
  "id": "d858728f-8b6e-47c4-b6dd-56bc076611c0",
  "name": "2026-07-14 评测基线",
  "description": "导入真实笔记后的基线版本",
  "versionType": "manual",
  "status": "ready",
  "noteCount": 150,
  "activeNoteCount": 150,
  "contentHash": "6db9...",
  "fileSizeBytes": 20971520,
  "isCurrent": true
}
```

保存版本 ID，供后续命令使用：

```bash
VERSION_ID="d858728f-8b6e-47c4-b6dd-56bc076611c0"
```

如果安装了 `jq`，可以创建版本并直接提取 ID：

```bash
VERSION_ID=$(
  curl -s -X POST "$BASE_URL/dataset-versions" \
    -H "Content-Type: application/json" \
    -d '{
      "name": "2026-07-14 评测基线",
      "description": "导入真实笔记后的基线版本"
    }' |
  jq -r '.id'
)

echo "$VERSION_ID"
```

#### 2. 查询版本列表

```bash
curl "$BASE_URL/dataset-versions"
```

限制返回数量：

```bash
curl "$BASE_URL/dataset-versions?limit=20"
```

版本列表中的主要字段：

- `versionType=manual`：用户手动创建的版本。
- `versionType=safety`：旧版本逻辑产生的安全版本；新版本切换不再自动创建。
- `status=ready`：版本可以用于评测或一键重置。
- `isCurrent=true`：当前在线笔记内容与该版本一致。

#### 3. 查询版本详情

```bash
curl "$BASE_URL/dataset-versions/$VERSION_ID"
```

格式化输出：

```bash
curl -s "$BASE_URL/dataset-versions/$VERSION_ID" | jq
```

#### 4. 查询当前数据匹配的版本

```bash
curl "$BASE_URL/dataset-versions/current"
```

响应示例：

```json
{
  "contentHash": "6db9...",
  "noteCount": 150,
  "activeNoteCount": 150,
  "matchedVersionIds": [
    "d858728f-8b6e-47c4-b6dd-56bc076611c0"
  ]
}
```

如果当前数据在创建版本后又被修改，`matchedVersionIds` 可能为空数组。

#### 5. 一键重置到指定版本

重置会直接恢复全部业务数据、可编辑运行配置、音频和技能，不会自动保存重置前的当前状态。建议在需要保留当前状态时先手动创建版本。版本管理记录本身不会被回滚。

```bash
curl -X POST "$BASE_URL/dataset-versions/$VERSION_ID/switch" \
  -H "Content-Type: application/json" \
  -d '{}'
```

响应示例：

```json
{
  "id": "91cc8121-10d1-45cb-89f8-8f111460a401",
  "versionId": "d858728f-8b6e-47c4-b6dd-56bc076611c0",
  "safetyVersionId": null,
  "status": "completed",
  "stage": "completed",
  "error": null,
  "createdAt": "2026-07-14 13:30:00",
  "completedAt": "2026-07-14 13:30:01"
}
```

保存切换记录 ID：

```bash
SWITCH_ID="91cc8121-10d1-45cb-89f8-8f111460a401"
```

#### 6. 查询版本切换记录

查询最近的切换记录：

```bash
curl "$BASE_URL/dataset-versions/switches"
```

查询某次切换详情：

```bash
curl "$BASE_URL/dataset-versions/switches/$SWITCH_ID"
```

切换失败时，可以通过 `stage` 和 `error` 判断失败阶段，例如：

```json
{
  "status": "failed",
  "stage": "switching",
  "error": "版本快照与当前服务的向量维度不兼容"
}
```

#### 7. 使用指定版本运行批量评测

先查询评测用例：

```bash
curl "$BASE_URL/evaluation-ops/cases"
```

创建指定版本的评测运行：

```bash
curl -X POST "$BASE_URL/evaluation-ops/runs" \
  -H "Content-Type: application/json" \
  -d "{
    \"name\": \"历史版本基线评测\",
    \"datasetVersionId\": \"$VERSION_ID\",
    \"caseIds\": [\"case-1\", \"case-2\"],
    \"metrics\": [
      \"faithfulness\",
      \"answerAccuracy\",
      \"retrievalRecall\",
      \"retrievalPrecision\",
      \"citationAccuracy\"
    ]
  }"
```

保存响应中的评测运行 ID：

```bash
RUN_ID="evaluation-run-id"
```

查询评测状态和结果：

```bash
curl "$BASE_URL/evaluation-ops/runs/$RUN_ID"
```

#### 8. 使用指定版本执行单条评测用例

```bash
CASE_ID="case-1"

curl -X POST "$BASE_URL/evaluation-ops/cases/$CASE_ID/execute" \
  -H "Content-Type: application/json" \
  -d "{
    \"datasetVersionId\": \"$VERSION_ID\",
    \"metrics\": [\"retrievalRecall\", \"answerAccuracy\"]
  }"
```

评测接口的 `datasetVersionId` 是可选字段：

```json
{
  "name": "历史版本评测",
  "datasetVersionId": "<version-id>",
  "caseIds": ["case-1"]
}
```

未传该字段时继续读取当前在线数据；传入时只有笔记和检索索引读取只读历史快照，评测用例、运行记录和结果仍保存在当前主库，不会切换在线版本。

#### 9. 推荐操作顺序

1. 完成一批笔记新增、编辑或导入。
2. 调用 `POST /api/dataset-versions` 创建基线版本。
3. 使用 `datasetVersionId` 在历史版本上运行评测，不切换在线数据。
4. 只有确实需要恢复在线状态时，才调用一键重置接口。
5. 重置后调用 `/api/dataset-versions/current` 和 `/api/dataset-versions/switches` 检查结果。

## 数据与安全

- 运行时数据保存在 `storage/`，本地配置生成在 `etc/config.json`，环境变量保存在 `.env.local`；这些路径都已被 `.gitignore` 排除。
- 数据版本快照中的 `config.json` 可能包含 API 密钥，整个 `storage/dataset-versions/` 都应按敏感数据管理。
- 当前没有登录鉴权。配置修改、笔记、导入、音频和评测接口不应直接暴露到公网；公网使用前需要增加身份认证与访问控制。
- 上传接口目前缺少文件类型与大小限制。部署到不可信网络前应先补齐这些限制。

## 许可与使用

代码版权归作者所有。欢迎阅读、学习、借鉴、fork、修改和二次开发，无需事先申请；转载或发布衍生作品时请注明来源。

图片、角色头像、第三方商标、新闻配图及引用内容的权利归各自权利人所有，不属于上述代码使用范围。公开传播或商用前，请自行确认已获得相应授权。

AI 生成内容仅用于功能演示，不构成任何投资建议。
