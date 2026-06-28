import type { Capabilities } from "agentish-ui";
import { dim, fg, getTheme } from "agentish-ui";
import { IshError } from "../provider/errors.js";

function isDebug(): boolean {
  const v = process.env.ISH_DEBUG?.trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

/** Map unknown errors to user-facing titles and hints. */
export function friendlyMessage(err: unknown): { title: string; detail?: string; hint?: string } {
  if (err instanceof IshError) {
    return { title: err.message, hint: err.hint };
  }

  const msg = err instanceof Error ? err.message : String(err);
  const code = err instanceof Error && "code" in err ? String((err as NodeJS.ErrnoException).code) : "";

  if (code === "ECONNREFUSED" || msg.includes("ECONNREFUSED")) {
    return {
      title: "Could not reach the ish API.",
      hint: "Check your network connection and ISH_BASE_URL, then try again.",
    };
  }
  if (code === "ENOTFOUND" || msg.includes("ENOTFOUND") || msg.includes("getaddrinfo")) {
    return {
      title: "Could not resolve the ish API host.",
      hint: "Check ISH_BASE_URL and your DNS/network connection.",
    };
  }
  if (code === "ETIMEDOUT" || msg.includes("timeout") || msg.includes("Timeout")) {
    return {
      title: "The request timed out.",
      hint: "The API may be slow or unreachable - try again in a moment.",
    };
  }
  if (msg.includes("fetch failed") || msg.includes("network")) {
    return {
      title: "Network error while talking to ish.",
      hint: "Check your connection and try again.",
    };
  }
  if (msg.includes("abort") || msg.includes("AbortError")) {
    return { title: "Request cancelled." };
  }
  if (msg.includes("EPERM") || msg.includes("EACCES")) {
    return {
      title: "Permission denied.",
      hint: "Check file permissions in your project or ~/.ish.",
    };
  }
  if (msg.includes("ENOENT")) {
    return {
      title: "File or directory not found.",
      detail: msg,
    };
  }

  return { title: "Something went wrong.", detail: msg };
}

/** Print a user-facing error without raw stack traces unless ISH_DEBUG=1. */
export function reportError(err: unknown, caps: Capabilities): void {
  const { title, detail, hint } = friendlyMessage(err);
  process.stdout.write(`\n  ${fg(title, getTheme().error, caps)}\n`);
  if (detail) process.stdout.write(`  ${dim(detail, caps)}\n`);
  if (hint) process.stdout.write(`  ${dim(hint, caps)}\n`);

  if (isDebug() && err instanceof Error && err.stack) {
    process.stdout.write(`\n  ${dim(err.stack, caps)}\n`);
  }
  process.stdout.write("\n");
  process.exitCode = 1;
}
