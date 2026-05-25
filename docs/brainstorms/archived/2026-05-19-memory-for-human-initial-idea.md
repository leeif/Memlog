# Memory for Human：初步想法

## 核心想法

做一个面向 Agent 时代的人类 memory / journal 系统。它不是给 Agent 记住用户，而是把用户每天和不同 Agent 的互动沉淀成人类可读、可回顾、可总结的记录。

## 核心洞察

Agent 产品越来越多，用户每天会让不同 Agent 做项目开发、feature 设计、bug 修复、学习研究、产品 brainstorm 等任务。但这些对话和 Agent 输出通常散落在不同工具里，最后因为信息太多而被遗忘。

这个产品关注的是反向过程：不是 AI memory for agents，而是 memory for humans from agent interactions。

## 记录方式

借鉴 Logseq Journal，不要求用户一开始分类。系统每天先按时间记录当天发生的事情，形成 daily journal。

每天包含一个 topics list。每个 topic 表示当天和 Agent 聊过或一起完成的一件事，例如：

- [[Memory for Human 产品定位]]
- [[某个 feature 开发]]
- [[某个 bug 修复]]
- [[Transformer 架构学习]]

## Topic 结构

每个 topic 下面从两个角度总结。

### Agent 角度

记录 Agent 做了什么、主导了什么、推荐了什么。

例如：

- Agent 给出了哪些建议
- Agent 提出了哪些框架
- Agent 做了哪些修改
- Agent 推荐了哪些下一步
- Agent 对用户想法做了哪些判断或 critique

### Human 角度

记录用户提出了什么问题、要求 Agent 怎么改、表达了什么意见或判断。

例如：

- 用户提出了什么 idea
- 用户如何纠正 Agent 的方向
- 用户提出了哪些修改要求
- 用户做出了哪些取舍或偏好表达

## 设计原则

先记流水账，再做结构化总结。

不要求用户当天就整理成知识库，也不强行分类。发生的事情先被记录下来；当记录积累到一定数量后，再通过 weekly / monthly summary 进行结构化提炼。

## 链接方式

支持类似 Logseq 的 `[[双链]]` 和 `#tag`：

- `[[topic]]` 链接到主题页或原始对话
- `#tag` 表示领域、项目、类型
- journal、topic、summary 之间可以互相引用

## 定期总结

系统可以定期生成 summary，例如 weekly summary 或 monthly summary。

summary 可以提炼：

- 活跃 topics
- Agent 给出的重要建议
- Human 做出的重要判断
- 已经形成的决策
- 反复出现的问题
- open loops
- 后续行动

## 第一期采集范围决策

第一期不做 manual import，而是优先验证 hooks-first / plugin-first 的自动同步体验。

第一期目标不是覆盖所有 AI 产品，而是覆盖开发者常用的 CLI / IDE Agent，让用户安装集成后，Agent 会话可以自动进入 Memory for Human，并生成 daily journal。

### 第一期支持来源

| Agent | 第一版接入方式 | 支持边界 |
| --- | --- | --- |
| Claude Code | Native hooks + `transcript_path` / 本地 transcript fallback | 采集 CLI coding session；优先 session 结束后的完整记录 |
| Cursor | Official Agent hooks + `transcript_path` | 采集 Cursor Agent session；不承诺覆盖所有普通 chat / composer 历史 |
| Hermes | Plugin hook，优先 `post_llm_call` | 采集每轮 user / assistant 交互，可覆盖 CLI 与 gateway 场景 |
| OpenCode | Plugin / event hooks | 采集 OpenCode session；具体事件和 transcript 获取方式后续验证 |
| OpenClaw | Plugin / lifecycle hooks | 采集 OpenClaw session；具体事件和 transcript 获取方式后续验证 |
| Codex CLI | Hooks 配置；必要时 fallback 到 session JSONL watcher | 采集 Codex CLI session；不优先做 GUI app 历史 |

### 产品表述

对外不说“所有 Agent 都以完全相同的方式支持 hook”，而是说：

> Memory for Human automatically captures sessions from supported developer agents through native hooks and plugin integrations.

中文表达：

> Memory for Human 通过各 Agent 的原生 hooks / plugin 机制，自动捕获开发者 Agent 会话并生成 daily journal。

### 第一期明确不承诺

- 不做 manual import 作为核心路径
- 不承诺实时逐 token 捕获
- 不承诺完整历史回溯
- 不承诺所有工具的 tool call 细节完全一致
- 不承诺 Cursor 普通 chat / composer 全覆盖
- 不承诺 GUI app / web app 全覆盖

### 关键工程原则

- 每个来源都要记录 source provenance：来自哪个 Agent、哪个 hook、哪个 transcript。
- hook 同步失败不能影响原 Agent 正常工作。
- journal 应该从 raw snapshot / normalized messages 派生，方便后续重新生成。
- 不做 credential scraping、token 抓取、加密数据库绕过或不透明的 UI scraping。

## 未来方向

定期 summary 未来可以作为高质量 context 提供给 Agent，让 Agent 理解用户最近在做什么、已经讨论过什么、有哪些项目背景。但这不是第一阶段重点。

## 当前产品定位

一个面向 Agent 用户的 journal-first memory system：

> A Logseq-like journal for your life with agents.

或者：

> 把每天和 Agent 发生的事情先记录下来，再周期性总结成人类可读、可复用的 memory。
