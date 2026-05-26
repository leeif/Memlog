export interface TagItem {
  id: number;
  name: string;
  namespace: string;
  status: "active" | "cold" | "broad" | "merged";
  fragment_count: number;
  last_seen_at: string | null;
  created_at: string;
}

export interface TagNeighbor {
  neighborId: number;
  neighborName: string;
  coOccurrenceCount: number;
  npmi: number;
}

export interface V2IngestContext {
  ingestConversation(args: {
    source: string;
    messages: Array<{ speaker: "user" | "assistant"; text: string; agentId?: string }>;
    occurred_at?: string;
  }): Promise<Array<{ id: string; contentSummary: string; tagIds: number[] }>>;
  ingestFile(args: {
    source: string;
    path: string;
    content: string;
    occurred_at?: string;
  }): Promise<Array<{ id: string; contentSummary: string; tagIds: number[] }>>;
}

export interface V2RetrieveContext {
  retrieve(args: { query: string; k?: number; withDebug?: boolean }): Promise<{
    fragments: Array<{ id: string; content: string; score: number; tagIds: number[] }>;
    debug?: { reasoning: string; expandedTags: string[] };
  }>;
}

export interface V2TagsContext {
  listTags(args: {
    status: "active" | "cold" | "broad" | "merged";
    limit: number;
    cursor?: string;
  }): { tags: TagItem[]; nextCursor?: string };
  getTag(id: number): { tag: TagItem; edges: TagNeighbor[] } | null;
  getGraph(args: {
    status: "active" | "cold" | "broad" | "merged";
    minNpmi: number;
    limit: number;
  }): {
    nodes: Array<{ id: number; name: string; fragmentCount: number; status: TagItem["status"] }>;
    edges: Array<{ source: number; target: number; coOccurrenceCount: number; npmi: number }>;
  };
}

export interface V2ReportsContext {
  getOrCreateReport(args: {
    period: "daily" | "weekly";
    key: string;
  }): Promise<{ markdown: string; generated_at: string; model: string }>;
}

export interface V2JobsContext {
  runJob(type: string): { jobId: number };
  knownTypes: readonly string[];
}

export interface V2LifecycleStatus {
  scheduler: "running" | "stopped";
  worker: "running" | "stopped";
  dbVersion: number;
}

export interface V2Context {
  ingest: V2IngestContext;
  retrieve: V2RetrieveContext;
  tags: V2TagsContext;
  reports: V2ReportsContext;
  jobs: V2JobsContext;
  lifecycle: () => V2LifecycleStatus;
}
