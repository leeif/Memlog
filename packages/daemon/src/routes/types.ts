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

export interface DaemonIngestContext {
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

export interface DaemonRetrieveContext {
  retrieve(args: { query: string; k?: number; withDebug?: boolean }): Promise<{
    fragments: Array<{ id: string; content: string; score: number; tagIds: number[] }>;
    debug?: { reasoning: string; expandedTags: string[] };
  }>;
}

export interface DaemonTagsContext {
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

export interface DaemonReportsContext {
  getOrCreateReport(args: {
    period: "daily" | "weekly";
    key: string;
  }): Promise<{ markdown: string; generated_at: string; model: string }>;
}

export type JobStatus = "pending" | "running" | "done" | "failed";

export interface JobSummary {
  id: number;
  type: string;
  status: JobStatus;
  attempts: number;
  scheduled_at: string;
  updated_at: string;
  last_error?: string;
}

export interface JobDetail extends JobSummary {
  payload: unknown;
  created_at: string;
}

export interface DaemonJobsContext {
  runJob(type: string): { jobId: number };
  knownTypes: readonly string[];
  listInflight(limit: number): { jobs: JobSummary[] };
  getJob(id: number): JobDetail | null;
}

export interface DaemonLifecycleStatus {
  scheduler: "running" | "stopped";
  worker: "running" | "stopped";
  dbVersion: number;
  startedAt: string;
  uptimeMs: number;
}

export interface DaemonContext {
  ingest: DaemonIngestContext;
  retrieve: DaemonRetrieveContext;
  tags: DaemonTagsContext;
  reports: DaemonReportsContext;
  jobs: DaemonJobsContext;
  lifecycle: () => DaemonLifecycleStatus;
}
