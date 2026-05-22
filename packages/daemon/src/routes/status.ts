export interface DaemonStatus {
  status: "ok";
  pid: number;
  host: string;
  port: number;
  listenAddress: string;
  startedAt: string;
  uptimeMs: number;
  logFile?: string;
  recentLogs: string[];
}

export interface GetDaemonStatusOptions {
  host: string;
  port: number;
  startedAt: string;
  logFile?: string;
  recentLogs?: string[];
  now?: () => Date;
}

export function getDaemonStatus(options: GetDaemonStatusOptions): DaemonStatus {
  const now = options.now ?? (() => new Date());
  return {
    status: "ok",
    pid: process.pid,
    host: options.host,
    port: options.port,
    listenAddress: `http://${options.host}:${options.port}`,
    startedAt: options.startedAt,
    uptimeMs: Math.max(0, now().getTime() - Date.parse(options.startedAt)),
    logFile: options.logFile,
    recentLogs: options.recentLogs ?? [],
  };
}
