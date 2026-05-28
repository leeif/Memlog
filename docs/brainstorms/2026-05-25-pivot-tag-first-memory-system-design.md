# Tag-First Memory System Design / 标签优先记忆系统设计

## Context / 上下文

### 设计哲学

借鉴 Logseq 的核心理念：**不要先分类，先写流水账，标记 tag，随着 tag 越标越多，自然构建索引，实现分类。**

与传统 agent 记忆系统（如 OpenViking、Mem0）的 schema-on-write 模式不同，本方案采用 **schema-on-read** 策略：

- 写入时零分类成本，只做 tag 提取
- 不预定义 persona / episodic / instruction 等类别
- 结构从数据中涌现，而非预设

### 学术定位

本设计处于 "预定义结构" 到 "涌现式组织" 光谱的右侧：


| 系统                            | 定位                      |
| ----------------------------- | ----------------------- |
| Mem0, OpenViking              | 预定义分类 (schema-on-write) |
| PISA, LightMem                | 动态演化 schema             |
| **本方案**, A-Mem, Karta, tagmem | 涌现式组织 (schema-on-read)  |


相关论文：

- **A-Mem** (arXiv 2502.12110) — Zettelkasten + Agent Memory，动态 tag + link 涌现
- **LightMem** (OpenReview 2025) — 非参数聚类自动构建层级记忆树
- **PISA** (arXiv 2510.15966) — 皮亚杰 schema assimilation/accommodation
- **DimMem** (arXiv 2605.15759) — 维度化结构，写入和查询共用同一 schema
- **FluxMem** (arXiv 2602.14038) — 自适应记忆结构选择

### Goals / 目标

1. 实现两层架构：Layer 1 (Fragment Store) + Layer 3 (Tag Co-occurrence Graph)
2. 支持两种数据源：Agent Conversation 和 File
3. 支持时间维度：fragment 时间线 + 冲突检测 + 状态演化
4. 支持报告生成：基于时间窗口 + tag 热度的日报/周报

### Non-Goals / 非目标

- Layer 2 (Knowledge Graph / Fact Triple Store) 作为可选层，本期不实现
- 多租户隔离（后续扩展）
- 实时协作编辑

---

## Architecture Overview / 架构概览

```
┌─────────────────────────────────────────────────────────────┐
│                    Ingestion Layer                           │
│  ┌─────────────────────┐   ┌─────────────────────────────┐  │
│  │ Conversation Ingest │   │      File Ingest            │  │
│  │ (per turn-pair)     │   │ (structure-preserving chunk) │  │
│  └──────────┬──────────┘   └──────────────┬──────────────┘  │
│             └──────────────┬───────────────┘                │
│                            ↓                                │
│  ┌─────────────────────────────────────────────────────────┐│
│  │          Tag Extraction + Canonicalization               ││
│  │  raw content → LLM extract → alias lookup → normalize   ││
│  └─────────────────────────┬───────────────────────────────┘│
│                            ↓                                │
│  ┌─────────────────────────────────────────────────────────┐│
│  │          Conflict Detection (same-tag timeline)         ││
│  └─────────────────────────┬───────────────────────────────┘│
└────────────────────────────┼────────────────────────────────┘
                             ↓
┌────────────────────────────────────────────────────────────┐
│  Layer 1: Fragment Store (Source of Truth)                  │
│  - Immutable content + embedding                           │
│  - canonical_tags via join table                           │
│  - Temporal: occurred_at + observed_at                     │
│  - Provenance: session/turn/file/symbol                    │
│  - Trust scoring                                           │
├────────────────────────────────────────────────────────────┤
│  Layer 3: Tag Co-occurrence Graph                          │
│  - Nodes = canonical_tags                                  │
│  - Edges = NPMI strength                                   │
│  - Sparse: min support + max degree + decay                │
│  - Tag activity time series (heat tracking)                │
├────────────────────────────────────────────────────────────┤
│  Retrieval Layer                                           │
│  - Vector ANN + Tag Filter → Candidate recall              │
│  - Tag Graph one-hop expansion → Query expansion           │
│  - Rerank: vector + tag overlap + trust + recency          │
│  - Context stitching (adjacent fragments)                  │
├────────────────────────────────────────────────────────────┤
│  Report Layer                                              │
│  - Tag activity aggregation (daily/weekly)                 │
│  - Timeline view per tag                                   │
│  - LLM-generated 日报/周报                                 │
└────────────────────────────────────────────────────────────┘
```

---

## Data Model / 数据模型

### Core Tables

```sql
-- ============================================================
-- Layer 1: Fragment Store
-- ============================================================

CREATE TABLE fragments (
    id              TEXT PRIMARY KEY,    -- ULID, 有序且唯一
    content         TEXT NOT NULL,       -- 原文，不可变
    embedding       BLOB,               -- dense vector (e.g. 1024d)
    source_type     TEXT NOT NULL,       -- "conversation" | "file"
    trust           REAL DEFAULT 0.9,   -- 可信度 0-1
    status          TEXT DEFAULT 'active', -- "active" | "superseded" | "conflicted"
    
    -- 时间维度
    occurred_at     DATETIME,           -- 事件实际发生时间
    observed_at     DATETIME NOT NULL,  -- 被系统记录的时间
    
    -- 上下文链
    prev_id         TEXT,               -- 前一个 fragment
    next_id         TEXT,               -- 后一个 fragment
    supersedes      TEXT,               -- 我更新了谁
    superseded_by   TEXT,               -- 谁更新了我
    
    -- Provenance (JSON)
    provenance      TEXT NOT NULL,      -- JSON: session_id, turn_id, speaker,
                                        --       file_path, revision, line_span,
                                        --       heading, symbol_name
    
    -- 原始 tags (审计用，不参与查询)
    raw_tags        TEXT,               -- JSON array of raw tag strings
    
    -- 统计
    accessed_count  INTEGER DEFAULT 0,
    created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_fragments_observed_at ON fragments(observed_at);
CREATE INDEX idx_fragments_occurred_at ON fragments(occurred_at);
CREATE INDEX idx_fragments_source_type ON fragments(source_type);
CREATE INDEX idx_fragments_status ON fragments(status);

-- ============================================================
-- Tag System
-- ============================================================

CREATE TABLE canonical_tags (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    name            TEXT UNIQUE NOT NULL,  -- "topic:auth", "tech:rust"
    namespace       TEXT NOT NULL,         -- "topic", "tech", "action", etc.
    fragment_count  INTEGER DEFAULT 0,     -- 冗余计数
    status          TEXT DEFAULT 'active', -- "active" | "cold" | "broad"
    last_seen_at    DATETIME,
    created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_canonical_tags_namespace ON canonical_tags(namespace);
CREATE INDEX idx_canonical_tags_status ON canonical_tags(status);

CREATE TABLE tag_aliases (
    raw_tag           TEXT PRIMARY KEY,      -- "authentication", "authn", "认证"
    canonical_tag_id  INTEGER NOT NULL REFERENCES canonical_tags(id),
    confidence        REAL DEFAULT 1.0,      -- 自动合并的置信度
    created_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE fragment_tags (
    fragment_id       TEXT NOT NULL REFERENCES fragments(id),
    canonical_tag_id  INTEGER NOT NULL REFERENCES canonical_tags(id),
    PRIMARY KEY (fragment_id, canonical_tag_id)
);

CREATE INDEX idx_fragment_tags_tag ON fragment_tags(canonical_tag_id);

-- ============================================================
-- Layer 3: Tag Co-occurrence Graph
-- ============================================================

CREATE TABLE tag_edges (
    tag_a_id            INTEGER NOT NULL REFERENCES canonical_tags(id),
    tag_b_id            INTEGER NOT NULL REFERENCES canonical_tags(id),
    co_occurrence_count INTEGER DEFAULT 1,
    npmi                REAL DEFAULT 0.0,
    last_updated        DATETIME,
    PRIMARY KEY (tag_a_id, tag_b_id),
    CHECK (tag_a_id < tag_b_id)  -- 去重：小 id 在前
);

CREATE INDEX idx_tag_edges_a ON tag_edges(tag_a_id);
CREATE INDEX idx_tag_edges_b ON tag_edges(tag_b_id);

-- ============================================================
-- Analytics
-- ============================================================

CREATE TABLE tag_activity (
    canonical_tag_id  INTEGER NOT NULL REFERENCES canonical_tags(id),
    date              DATE NOT NULL,
    new_fragments     INTEGER DEFAULT 0,
    access_count      INTEGER DEFAULT 0,
    PRIMARY KEY (canonical_tag_id, date)
);

CREATE TABLE access_log (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    fragment_id   TEXT NOT NULL REFERENCES fragments(id),
    accessed_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    query_text    TEXT  -- 触发检索的原始 query (可选)
);

CREATE INDEX idx_access_log_fragment ON access_log(fragment_id);
CREATE INDEX idx_access_log_time ON access_log(accessed_at);
```

---

## Ingestion Pipeline / 入库流程

### Scenario 1: Agent Conversation

**触发时机**: 每轮对话完成后 (user + assistant turn-pair)

**流程**:

```
Turn-pair 完成
      ↓
┌─────────────────────────────────────────┐
│ Step 1: 主题切分                         │
│                                          │
│ 一个 turn 可能包含多个主题:              │
│ "我把 auth 改成 OAuth2，另外 CI 也改了"  │
│        ↓                                 │
│ Fragment A: "auth 改成 OAuth2"           │
│ Fragment B: "CI 也改了"                  │
│                                          │
│ 切分策略:                                │
│ - 单主题 turn → 整条作为 1 fragment      │
│ - 多主题 turn → 按主题切分               │
│ - 长段落 → 按语义边界切 (150-400 tokens) │
└─────────────────┬───────────────────────┘
                  ↓
┌─────────────────────────────────────────┐
│ Step 2: Tag 提取 + 规范化                │
│                                          │
│ LLM Prompt:                              │
│   "从以下内容提取 3-8 个 tag，           │
│    格式: namespace:value                  │
│    可用 namespace: topic, tech, action,   │
│    pattern, entity, type                  │
│    避免泛化词: code, programming, work"   │
│                                          │
│ 输出 raw_tags → 查 alias_table 规范化    │
│ → 无匹配则新建 canonical_tag             │
└─────────────────┬───────────────────────┘
                  ↓
┌─────────────────────────────────────────┐
│ Step 3: Trust 评估                       │
│                                          │
│ | 来源              | 默认 trust |       │
│ |-------------------|-----------|        │
│ | 用户显式陈述       | 0.95      |       │
│ | 用户偏好推断       | 0.80      |       │
│ | Assistant 建议(未确认) | 0.60  |       │
│ | Assistant 推测     | 0.40      |       │
│                                          │
│ 用户确认 assistant 建议 → trust 升至 0.9 │
└─────────────────┬───────────────────────┘
                  ↓
┌─────────────────────────────────────────┐
│ Step 4: 时间提取                         │
│                                          │
│ LLM 从内容中提取 occurred_at:            │
│ "我昨天迁移了数据库"                     │
│   → occurred_at = observed_at - 1day     │
│                                          │
│ 无时间信号 → occurred_at = observed_at   │
└─────────────────┬───────────────────────┘
                  ↓
┌─────────────────────────────────────────┐
│ Step 5: 冲突检测 (详见下文)              │
└─────────────────┬───────────────────────┘
                  ↓
┌─────────────────────────────────────────┐
│ Step 6: 持久化                           │
│                                          │
│ - 写入 fragments 表                      │
│ - 写入 fragment_tags 关联               │
│ - 更新 canonical_tags.fragment_count     │
│ - 更新 tag_edges 共现计数               │
│ - 更新 tag_activity 当日统计            │
│ - 生成 embedding → 写入 vector index    │
└─────────────────────────────────────────┘
```

**Provenance 示例**:

```json
{
    "session_id": "ses_abc123",
    "turn_id": 5,
    "speaker": "user",
    "agent_id": "agent_001"
}
```

### Scenario 2: File Ingestion

**触发时机**: 手动导入文件 / watch 检测文件变更

**Chunk 策略 (结构优先，大小兜底)**:


| 文件类型        | 切分策略                   | Fragment 粒度                |
| ----------- | ---------------------- | -------------------------- |
| Markdown/文档 | 按 heading section      | 150-400 tokens per section |
| 代码          | 按 function/class/block | 整个 symbol 优先               |
| 配置文件        | 按顶层 key                | 一个配置块 = 一个 fragment        |
| 纯文本         | 按段落组                   | 150-400 tokens, 小量重叠       |


**Provenance 示例**:

```json
{
    "file_path": "src/auth/oauth2.py",
    "symbol_name": "OAuth2Client.authorize",
    "line_span": [15, 28],
    "revision": "abc123def",
    "heading": null
}
```

**文件更新策略**:

```
文件变更检测
      ↓
对比旧 fragments (by file_path + line_span)
      ↓
├── 新增 symbol/section → 创建新 fragment
├── 删除 symbol/section → 标记旧 fragment status="superseded"
└── 修改 symbol/section → 创建新 fragment + 旧的标记 superseded
```

---

## Tag System / 标签系统

### Tag 命名规范

```
格式: namespace:value
规则: lowercase, hyphen-separated, english-preferred

Namespace 列表 (不超过 10 个):
  topic:     业务领域        topic:auth, topic:database
  tech:      具体技术/库     tech:oauth2, tech:postgresql
  action:    行为动作        action:migration, action:fix, action:debug
  pattern:   设计模式/方法   pattern:singleton, pattern:retry
  entity:    具名实体        entity:stripe, entity:google
  type:      片段类型        type:decision, type:preference, type:bug
  domain:    业务域          domain:payment, domain:user-mgmt
  env:       环境相关        env:production, env:staging
  lang:      编程语言        lang:rust, lang:python
  status:    状态标记        status:resolved, status:blocked
```

### Tag 规范化流程

```
LLM 输出 raw_tag: "authentication"
          ↓
Step 1: 精确匹配 alias_table
        "authentication" → canonical_tag_id=5 ("topic:auth")
        ✓ 命中 → 使用
          ↓ (未命中)
Step 2: Embedding 相似度匹配
        embed("authentication") vs 所有 canonical_tag embeddings
        cosine > 0.92 → 自动创建 alias, confidence=0.9
          ↓ (未命中)
Step 3: Namespace 推断 + 新建
        LLM 判断 namespace → 创建 "topic:authentication"
        或合并到已有的近义 tag
```

### Generic Tag Stoplist

以下 tag 不创建或自动降权：

```
code, programming, software, development, work, project,
important, note, todo, misc, general, other, stuff
```

### Tag 演化机制

#### 合并 (Merge)

```
触发条件 (ALL must be true):
  - 两个 tag 的 fragment 集合 Jaccard overlap > 0.7
  - tag embedding cosine similarity > 0.85
  - 两个 tag 都还在 active 状态

执行:
  - 保留 fragment_count 更大的作为 canonical
  - 另一个降级为 alias
  - fragment_tags 无需修改 (alias 解析自动生效)
  - tag_edges 合并 (sum co-occurrence counts)

示例: "tech:github-action" + "tech:github-actions" → 保留后者
```

#### 拆分 (Split)

```
触发条件 (ALL must be true):
  - 一个 tag fragment_count > 100
  - 其 fragments 聚类成 2+ 明显簇 (inter-cluster cosine < 0.5)
  - 至少两个簇各有 >20 fragments

执行:
  - 为每个簇创建子 tag
  - 旧 tag 标记 status="broad"
  - 旧 tag 保留但不参与 graph expansion
  - fragment_tags 更新为新子 tag

示例: "topic:api" → "topic:rest-api" + "topic:graphql-api"
```

#### Consolidation Job (日频)

```
每日执行:
  1. 扫描 merge 候选 (高 Jaccard + 高 cosine 的 tag pairs)
  2. 扫描 split 候选 (高 fragment_count + 低内聚的 tags)
  3. 标记 cold: last_seen_at > 60 days → status="cold"
  4. 重算 tag_edges.npmi (基于当前 fragment 总数)
  5. Prune edges: co_occurrence_count < 5 → 删除
  6. Decay: 90 天未更新的边 → co_occurrence_count *= 0.5
```

---

## Temporal Dimension / 时间维度

### Fragment 时间模型

```
occurred_at:  事件实际发生时间 (从内容中 LLM 提取)
observed_at:  被系统记录的时间 (= 写入时间)

区分意义:
  "我昨天把数据库迁移了"
  → observed_at: 2024-03-15 10:30 (对话时间)
  → occurred_at: 2024-03-14       (事件时间)
```

### Tag Timeline

每个 tag 下的 fragments 按 `occurred_at` 排序，形成该主题的时间线：

```
tag: "tech:postgresql"

2024-03-14  "从 MySQL 迁移到 PostgreSQL"              [trust=0.95]
2024-03-16  "连接池配了 20 个"                        [trust=0.95]
2024-03-20  "高峰期报 too many connections"            [trust=0.95, type:bug]
2024-03-21  "连接池改成 50，加了 PgBouncer"            [trust=0.95, supersedes↑]
```

### Conflict Detection / 冲突检测

**触发时机**: 每个 fragment 写入时

```python
async def detect_conflicts(new_fragment: Fragment) -> Optional[ConflictResult]:
    """
    检测新 fragment 与同 tag 下近期 fragments 的冲突。
    """
    # 1. 找同 tag 下的近期 active fragments
    related = query_fragments(
        tags=new_fragment.canonical_tags,
        status="active",
        time_range=(now - timedelta(days=30), now),
        limit=10,
        sort_by="occurred_at DESC"
    )
    
    # 2. 筛选高相似度候选 (主题相似但内容可能矛盾)
    candidates = [
        f for f in related
        if cosine(new_fragment.embedding, f.embedding) > 0.7
    ]
    
    if not candidates:
        return None
    
    # 3. LLM 判断关系
    for old_fragment in candidates:
        relation = await llm_judge_relation(
            old=old_fragment.content,
            new=new_fragment.content,
            prompt="""判断这两条记忆的关系:
                - supersede: 新的替代了旧的 (信息更新)
                - conflict: 两条矛盾，需要人工裁决
                - supplement: 新的补充了旧的，不矛盾
                - duplicate: 重复信息
            """
        )
        
        if relation == "supersede":
            old_fragment.status = "superseded"
            old_fragment.superseded_by = new_fragment.id
            new_fragment.supersedes = old_fragment.id
        elif relation == "conflict":
            old_fragment.status = "conflicted"
            new_fragment.status = "conflicted"
            # 等待用户裁决或后续信息确认
        elif relation == "duplicate":
            # 不写入新 fragment，只更新旧的 accessed_count
            return ConflictResult(action="skip_duplicate")
    
    return None
```

---

## Layer 3: Tag Co-occurrence Graph / 标签共现图

### 图的本质

这是一个 **Topic Affinity Graph** (主题亲和图)，类似：

- 搜索引擎的 "People also search for"
- 电商的 "买了 A 的人也买了 B"
- 论文检索的 keyword co-occurrence network

**不是** Knowledge Graph。无类型边，无方向，无推理能力。

### 构建规则

```python
def update_co_occurrence(fragment: Fragment):
    """每次写入 fragment 时更新共现计数。"""
    tags = fragment.canonical_tag_ids
    for tag_a, tag_b in combinations(sorted(tags), 2):
        edge = get_or_create_edge(tag_a, tag_b)
        edge.co_occurrence_count += 1
        edge.last_updated = now()
```

### NPMI 计算 (日频 consolidation 时)

```python
def compute_npmi(tag_a_id: int, tag_b_id: int, total_fragments: int) -> float:
    """
    Normalized Pointwise Mutual Information.
    范围 [-1, 1]，1 = 完全共现，0 = 独立，-1 = 互斥。
    """
    count_a = get_tag_fragment_count(tag_a_id)
    count_b = get_tag_fragment_count(tag_b_id)
    count_ab = get_co_occurrence_count(tag_a_id, tag_b_id)
    
    if count_ab == 0:
        return -1.0
    
    p_a = count_a / total_fragments
    p_b = count_b / total_fragments
    p_ab = count_ab / total_fragments
    
    pmi = log(p_ab / (p_a * p_b))
    npmi = pmi / (-log(p_ab))
    
    return npmi
```

### 稀疏化策略


| 规则                    | 阈值                         | 作用          |
| --------------------- | -------------------------- | ----------- |
| Minimum support       | `co_occurrence_count >= 5` | 过滤偶然关联      |
| Max degree per node   | 15 edges (保留 NPMI 最高的)     | 防止 hub 节点   |
| Generic tag dampening | broad status tag 的边权重 ×0.3 | 抑制泛化 tag 污染 |
| Time decay            | 90 天未更新 → count ×= 0.5     | 保持时效性       |
| NPMI threshold        | 仅暴露 NPMI > 0.1 的边          | 过滤噪声关联      |


---

## Retrieval / 检索

### 完整检索流程

```
Query: "上次 OAuth2 token 刷新出了什么 bug"
          ↓
┌──────────────────────────────────────────────────────────┐
│ Step 1: Query 解析                                        │
│                                                           │
│ embedding = embed(query)                                  │
│ seed_tags = LLM_extract(query)                           │
│           → ["tech:oauth2", "topic:token-refresh", "type:bug"] │
│ canonicalize via alias_table                              │
└──────────────────────┬───────────────────────────────────┘
                       ↓
┌──────────────────────────────────────────────────────────┐
│ Step 2: Tag Graph Expansion (Layer 3)                     │
│                                                           │
│ 对每个 seed_tag, 取共现图中 NPMI > 0.3 的 top-2 邻居:    │
│                                                           │
│ tech:oauth2       → [topic:auth, tech:pkce]              │
│ topic:token-refresh → [topic:session, action:fix]        │
│ type:bug          → [action:debug]                       │
│                                                           │
│ expanded_tags = seed_tags ∪ graph_neighbors               │
└──────────────────────┬───────────────────────────────────┘
                       ↓
┌──────────────────────────────────────────────────────────┐
│ Step 3: Candidate Recall (双路召回)                        │
│                                                           │
│ Path A: Vector ANN                                        │
│   → top-50 by embedding similarity                       │
│   → filter: status = "active"                            │
│                                                           │
│ Path B: Tag Inverted Index                               │
│   → fragments 含任一 seed_tag (精确匹配)                  │
│   → 不限数量                                             │
│                                                           │
│ candidates = union(Path_A, Path_B), deduplicate by id     │
└──────────────────────┬───────────────────────────────────┘
                       ↓
┌──────────────────────────────────────────────────────────┐
│ Step 4: Rerank                                            │
│                                                           │
│ score = 0.50 × vector_similarity                         │
│       + 0.25 × seed_tag_overlap                          │
│       + 0.10 × expanded_tag_overlap                      │
│       + 0.10 × trust                                     │
│       + 0.05 × recency_score                             │
│                                                           │
│ seed_tag_overlap = |frag.tags ∩ seed_tags| / |seed_tags| │
│ expanded_tag_overlap = |frag.tags ∩ expanded| / |expanded| │
│ recency_score = exp(-λ × days_since_occurred)            │
└──────────────────────┬───────────────────────────────────┘
                       ↓
┌──────────────────────────────────────────────────────────┐
│ Step 5: Context Stitching                                 │
│                                                           │
│ 对 top-K 结果:                                            │
│ - 如果 fragment 有 prev_id/next_id → 拼接相邻 fragments  │
│ - 如果来自同一 file → 附加 provenance 路径信息           │
│ - 如果同 tag 下有 supersede 链 → 附加最新状态注释        │
│                                                           │
│ 返回: List[RetrievedFragment]                            │
└──────────────────────────────────────────────────────────┘
```

### Layer 3 对检索的价值

纯 vector 搜索的盲区：


| 场景                                         | Vector 能找到吗     | Tag Graph 能补上吗       |
| ------------------------------------------ | --------------- | -------------------- |
| 同义词 ("token refresh" vs "session renewal") | 可能              | ✅ 通过共现 tag 桥接        |
| 跨模态 ("OAuth2 bug" → 找到相关 code fragment)    | 弱               | ✅ tech:oauth2 tag 连接 |
| 概念邻近 ("auth" 相关但没直接提 auth 的)               | 不能              | ✅ graph expansion    |
| 时间距离远的相关记忆                                 | embedding drift | ✅ tag 是稳定锚点          |


---

## Report Generation / 报告生成

### 数据源

```sql
-- 日报/周报数据聚合
WITH period_fragments AS (
    SELECT f.*, array_agg(ct.name) as tags
    FROM fragments f
    JOIN fragment_tags ft ON f.id = ft.fragment_id
    JOIN canonical_tags ct ON ft.canonical_tag_id = ct.id
    WHERE f.observed_at > :period_start
      AND f.status = 'active'
    GROUP BY f.id
),
period_accessed AS (
    SELECT f.id, f.content, array_agg(ct.name) as tags
    FROM access_log al
    JOIN fragments f ON al.fragment_id = f.id
    JOIN fragment_tags ft ON f.id = ft.fragment_id
    JOIN canonical_tags ct ON ft.canonical_tag_id = ct.id
    WHERE al.accessed_at > :period_start
    GROUP BY f.id
),
tag_heat AS (
    SELECT ct.name,
           SUM(ta.new_fragments) * 2 + SUM(ta.access_count) as heat,
           -- 与上周对比
           ... as heat_delta
    FROM tag_activity ta
    JOIN canonical_tags ct ON ta.canonical_tag_id = ct.id
    WHERE ta.date BETWEEN :period_start AND :period_end
    GROUP BY ct.name
    ORDER BY heat DESC
    LIMIT 10
)
SELECT * FROM period_fragments, period_accessed, tag_heat;
```

### 报告生成 Pipeline

```
┌─────────────────────────────────────────────────────────────┐
│ Step 1: 数据收集                                             │
│                                                              │
│ - 时间窗口内新增 fragments (按 tag 分组, 按 occurred_at 排序)  │
│ - 时间窗口内被检索的旧 fragments (表示持续关注)               │
│ - 状态变更: superseded / conflicted 的 fragments             │
│ - Tag 热度 top-10 + 趋势 (↑↓→ vs 上一周期)                  │
└──────────────────────┬──────────────────────────────────────┘
                       ↓
┌─────────────────────────────────────────────────────────────┐
│ Step 2: 结构化组织                                           │
│                                                              │
│ 按 tag 热度排序分组:                                         │
│                                                              │
│ ## topic:auth (heat=42, ↑15)                                │
│ Timeline:                                                    │
│   03-14: "从 JWT 切到 OAuth2"                               │
│   03-16: "加了 PKCE flow"                                   │
│   03-18: "token refresh 有 bug" [conflicted]                │
│                                                              │
│ ## tech:postgresql (heat=28, ↑20, NEW)                      │
│ Timeline:                                                    │
│   03-14: "迁移到 PostgreSQL"                                │
│   03-20: "连接池爆了" → 03-21: "改成 PgBouncer" [superseded] │
└──────────────────────┬──────────────────────────────────────┘
                       ↓
┌─────────────────────────────────────────────────────────────┐
│ Step 3: LLM 生成报告                                         │
│                                                              │
│ Prompt Template:                                             │
│ """                                                          │
│ 基于以下结构化记忆数据生成{日报/周报}:                        │
│                                                              │
│ [TAG 热度排序]:                                              │
│ {tag_heat_data}                                              │
│                                                              │
│ [按主题分组的时间线]:                                         │
│ {grouped_timelines}                                          │
│                                                              │
│ [状态变更]:                                                  │
│ {superseded_and_conflicted}                                  │
│                                                              │
│ 请生成:                                                      │
│ 1. 本{日/周}重点 (top 3-5 事项，按投入精力排序)              │
│ 2. 关键决策和变更 (标注旧状态 → 新状态)                      │
│ 3. 未解决问题/冲突                                           │
│ 4. 下{日/周}可能需要关注的延续事项                           │
│ """                                                          │
└─────────────────────────────────────────────────────────────┘
```

### 日报 vs 周报差异


| 维度          | 日报          | 周报               |
| ----------- | ----------- | ---------------- |
| 时间窗口        | 24h         | 7d               |
| Fragment 展示 | 逐条列出        | 按 tag 聚合摘要       |
| 视角          | "今天做了什么"    | "本周主题和趋势"        |
| Tag 分析      | 当日 top tags | 热度趋势对比上周         |
| 冲突          | 列出当天        | 汇总: 解决了几个 + 遗留几个 |
| 篇幅          | 200-500 字   | 500-1500 字       |


---

## Failure Modes & Mitigations / 风险与防护


| 风险              | 后果                      | 防护措施                                               |
| --------------- | ----------------------- | -------------------------------------------------- |
| Tag 爆炸 (同义词泛滥)  | Graph 变密，检索噪声增大         | 写入时强制 alias 匹配 + 日频 consolidation merge            |
| 泛化 tag 成为 hub   | Graph expansion 全命中无区分度 | Stoplist + status="broad" + 边权重 ×0.3               |
| Fragment 切碎丢失语境 | 检索到碎片化信息                | prev/next 链 + context stitching                    |
| Assistant 幻觉入库  | 错误信息被检索返回               | Trust 分层 + 检索时 trust > 0.8 过滤                      |
| 冲突检测误判          | 有效记忆被 superseded        | 高阈值 (cosine > 0.7) + LLM 判断 + 保留 superseded 可查     |
| 旧记忆永远不淘汰        | 存储膨胀 + 噪声               | accessed_count decay + cold 标记 + 检索时 recency_score |
| Tag 活动量太大报告过长   | LLM 生成质量下降              | Top-K tag 限制 + 低热度 tag 折叠                          |
| 时间提取不准          | Timeline 混乱             | occurred_at 标注置信度 + fallback 到 observed_at         |


---

## Future Extensions / 未来扩展

### Layer 2: Lightweight Fact Store (可选)

```sql
-- 当检索需要精确 fact query 时启用
facts (
    id, fragment_id,   -- 来源 fragment
    subject, predicate, object,
    confidence,
    valid_from, valid_until  -- 时间有效性
)
```

从 fragments 中异步提取，不影响主路径。

### Tag Cluster Summarization (借鉴 OpenViking L0/L1)

当 tag 下 fragment 数量超过阈值时，自动生成 cluster summary:

```
tag: "topic:auth" (fragment_count=50)
  → abstract: "用户的认证系统从 JWT 迁移到 OAuth2+PKCE，
              主要痛点是 token refresh 和连接池配置"
  → overview: 结构化概览 (最新状态 + 决策历史 + 未解决问题)
```

这些 summary 本身也是可检索的 fragment (trust=0.7, type:summary)。

### Tag Map Visualization

```
基于 Layer 3 graph + tag_activity 生成可视化:
- 节点大小 = heat_score
- 边粗细 = NPMI
- 颜色 = namespace
- 动画 = 时间维度变化 (本周 vs 上周)
```

---

## Implementation Priority / 实现优先级


| Phase  | 内容                                        | 预计工作量 |
| ------ | ----------------------------------------- | ----- |
| P0     | Fragment 表 + Tag 表 + fragment_tags + 基础写入 | 2-3 天 |
| P0     | Conversation ingestion pipeline           | 2-3 天 |
| P0     | Embedding + Vector ANN 检索                 | 1-2 天 |
| P1     | Tag alias + canonicalization              | 2 天   |
| P1     | Tag co-occurrence graph + NPMI            | 1-2 天 |
| P1     | 检索 with graph expansion                   | 1-2 天 |
| P1     | File ingestion pipeline                   | 2-3 天 |
| P2     | Conflict detection                        | 2 天   |
| P2     | Time extraction + timeline view           | 1-2 天 |
| P2     | Tag consolidation job (merge/split)       | 2-3 天 |
| P3     | Tag activity tracking + 报告生成              | 2-3 天 |
| P3     | Tag map visualization                     | 2-3 天 |
| Future | Layer 2 fact store                        | -     |
| Future | Cluster summarization                     | -     |


---

## References / 参考

- A-Mem: Agentic Memory for LLM Agents (arXiv 2502.12110)
- LightMem: Lightweight Domain-Adaptive Memory (OpenReview 2025)
- PISA: Pragmatic Psych-Inspired Unified Memory System (arXiv 2510.15966)
- DimMem: Dimensional Structuring for Agent Memory (arXiv 2605.15759)
- FluxMem: Adaptive Memory Structures for LLM Agents (arXiv 2602.14038)
- Memory for Autonomous LLM Agents: Survey (arXiv 2603.07670)
- tagmem (github.com/codysnider/tagmem)
- Karta (github.com/rohithzr/karta)

