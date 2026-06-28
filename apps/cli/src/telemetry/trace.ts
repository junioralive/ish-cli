const DEBUG_FLAG = "ISH_DEBUG";

export interface TraceFields {
  [key: string]: string | number | boolean | undefined;
}

export function isDebugEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env[DEBUG_FLAG]?.trim().toLowerCase();
  return value === "1" || value === "true" || value === "yes";
}

export function formatTrace(event: string, fields: TraceFields = {}): string {
  const suffix = Object.entries(fields)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(" ");
  return suffix ? `[ish:debug] ${event} ${suffix}` : `[ish:debug] ${event}`;
}

export function trace(event: string, fields: TraceFields = {}): void {
  if (!isDebugEnabled()) return;
  process.stderr.write(`${formatTrace(event, fields)}\n`);
}

export function nowMs(): number {
  return Date.now();
}

export function elapsedMs(startedAt: number): number {
  return Math.max(0, Date.now() - startedAt);
}
