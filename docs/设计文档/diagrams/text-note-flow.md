# 文本笔记数据流

```mermaid
%% 文本笔记数据流时序图
%% 参考 5.3 RAG 风格：增大字号、关闭最大宽度、增加阶段 Note
%%{init: {'theme': 'base', 'themeVariables': {'fontSize': '20px', 'fontFamily': 'arial'}, 'sequence': {'useMaxWidth': false}}}%%

sequenceDiagram
    participant U as 用户
    participant H5 as H5 前端
    participant BFF as Node.js BFF
    participant LLM as LLM（GPT-5.5 / DeepSeek-V4-Pro）
    participant Embed as Qwen3-Embedding-4B
    participant Vec as sqlite-vec
    participant FTS as SQLite FTS5
    participant DB as SQLite

    Note over U, DB: 阶段一：用户输入与保存
    U->>H5: 新建文本笔记 / 批量导入 .txt
    H5->>U: 打开编辑器 / 展示导入进度
    U->>H5: 输入标题、标签、正文
    opt 用户需要 AI 润色
        U->>H5: 点击 AI 润色
        H5->>BFF: POST /notes/polish-preview<br/>{title, tags, content_markdown}
        BFF->>LLM: 润色请求<br/>输入内容 → title/tags/content
        LLM-->>BFF: 润色结果
        BFF-->>H5: 返回润色后的标题/标签/正文
        H5->>U: 展示润色结果，用户确认或编辑
    end
    U->>H5: 点击保存

    H5->>BFF: POST /notes<br/>{title, tags, content_markdown, polish=false}

    alt 批量导入流程
        U->>H5: 选择 .txt 文件
        H5->>BFF: POST /admin/import-notes<br/>{files, polish=true/false}
        BFF->>BFF: 读取原始文本
        BFF->>BFF: source_type = imported
    else 新建笔记流程
        BFF->>BFF: 使用用户确认后的标题/标签/正文
        BFF->>BFF: source_type = user
    end

    Note over BFF, DB: 阶段二：元数据持久化
    BFF->>DB: 写入 notes / note_chunks 元数据
    BFF->>FTS: 更新标题/标签/正文全文索引

    Note over BFF, Embed: 阶段三：分块与向量索引
    alt source_type == user
        BFF->>BFF: ChunkService.Split<br/>≤500 字整篇，超长递归语义分段
    else source_type == imported
        BFF->>BFF: ChunkService.Split<br/>800 字基础分段 + 主题增强融合 ≤1000 字
    end

    loop 每个 chunk
        BFF->>Embed: 生成向量
        Embed-->>BFF: 向量
    end

    BFF->>Vec: 写入 chunk 向量<br/>记录 note_id

    Note over H5, DB: 阶段四：返回结果
    BFF-->>H5: 保存成功
    H5->>U: 返回笔记列表 / 详情

    alt 入库失败
        BFF-->>H5: {error, message}
        H5->>U: 提示保存失败，保留当前编辑内容
    end
```
