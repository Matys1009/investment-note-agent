# 业务架构图

```mermaid
%% 业务架构图
%% AI 投资笔记助手 POC
%%{init: {'theme': 'base', 'themeVariables': {'fontSize': '14px', 'fontFamily': 'arial'}, 'flowchart': {'useMaxWidth': true, 'htmlLabels': true, 'curve': 'basis'}}}%%

flowchart LR
    subgraph Frontend["前端层"]
        direction TB
        F1["笔记管理"]
        F2["语音录入"]
        F3["笔记助手"]
    end

    subgraph Backend["后台服务层"]
        direction TB
        B1["会话管理"]
        B2["笔记问答"]
        B3["笔记管理"]
        B4["技能管理"]
        B5["ASR 适配"]
    end

    subgraph Capability["能力层"]
        direction TB
        C1["LLM"]
        C2["Embedding"]
        C3["sqlite-vec<br/>向量召回"]
        C4["SQLite FTS5<br/>关键词检索"]
        C5["云 ASR<br/>WebSocket"]
    end

    subgraph Infra["基础设施层"]
        direction TB
        I1["SQLite"]
        I2["本地文件系统"]
        I3["配置管理"]
    end

    Frontend --> Backend
    Backend --> Capability
    Backend --> Infra

    classDef layerTitle fill:#a6a6a6,stroke:#8c8c8c,stroke-width:1px,color:#fff
    classDef module fill:#4d4d4d,stroke:#404040,stroke-width:1px,color:#fff

    class Frontend,Backend,Capability,Infra layerTitle
    class F1,F2,F3,B1,B2,B3,B4,B5,B6,B7,C1,C2,C3,C4,C5,I1,I2,I3 module

    linkStyle default stroke:#666666,stroke-width:2px
```
