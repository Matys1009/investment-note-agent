# 语音笔记数据流

```mermaid
%% 语音笔记数据流时序图
%% 参考 5.3 RAG 风格：增大字号、关闭最大宽度、拆分 Store、增加阶段 Note
%%{init: {'theme': 'base', 'themeVariables': {'fontSize': '20px', 'fontFamily': 'arial'}, 'sequence': {'useMaxWidth': false}}}%%

sequenceDiagram
    participant U as 用户
    participant H5 as H5 前端
    participant BFF as Node.js BFF
    participant ASR as 阿里云实时 ASR
    participant LLM as LLM（GPT-5.5 / DeepSeek-V4-Pro）
    participant File as 本地文件系统
    participant DB as SQLite
    participant FTS as SQLite FTS5
    participant Embed as Qwen3-Embedding-4B
    participant Vec as sqlite-vec

    Note over U, ASR: 阶段一：实时录音与转写
    U->>H5: 点击开始录音
    H5->>BFF: POST /asr/session
    BFF-->>H5: sessionId
    H5->>BFF: WS /asr/stream/:id
    BFF->>ASR: 建立阿里云实时 ASR WebSocket 连接

    loop 录音中实时推流
        U->>H5: 说话
        H5->>BFF: binary audio chunk
        BFF->>ASR: 按阿里云协议转发音频分片
        ASR-->>BFF: partial / final 文本
        BFF-->>H5: {type: "partial", text}
        H5->>U: 实时展示转写
    end

    Note over U, DB: 阶段二：停止录音并保存草稿
    U->>H5: 点击停止
    H5->>BFF: {type: "stop"}
    BFF->>ASR: 发送结束帧
    ASR-->>BFF: 最终 transcript
    BFF->>File: 保存音频文件<br/>storage/audio/<noteId>.webm
    BFF->>DB: 保存 DRAFT 笔记<br/>音频路径 + 转写原文
    BFF-->>H5: {type: "draft_saved", noteId}

    Note over BFF, Vec: 阶段三：AI 润色与正式入库
    BFF->>LLM: 润色请求<br/>transcript → title/tags/content
    LLM-->>BFF: 润色结果
    BFF->>DB: 更新为 ACTIVE 笔记
    BFF->>FTS: 更新全文索引
    loop 每个 chunk
        BFF->>Embed: 生成向量
        Embed-->>BFF: 向量
    end
    BFF->>Vec: 写入 chunk 向量
    BFF-->>H5: {type: "polish_result", ...}
    H5->>U: 展示 AI 生成笔记，可编辑

    alt 润色或入库失败
        BFF-->>H5: {type: "error", message}
        H5->>U: 提示重试<br/>DRAFT 保留，无需重新录音
    end
```

## 关键状态

| 状态 | 说明 |
|------|------|
| DRAFT | 已保存录音路径 + 转写原文，尚未润色 |
| POLISHING | 正在调用 LLM 润色 |
| ACTIVE | 润色完成，已入库可召回 |
| FAILED | 润色/入库失败，可基于 DRAFT 重试 |
