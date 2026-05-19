export interface DaemonStatus {
  status: "ok";
}

export function getDaemonStatus(): DaemonStatus {
  return { status: "ok" };
}
