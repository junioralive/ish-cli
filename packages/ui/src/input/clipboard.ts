import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface ClipboardImage {
  mime: string;
  base64: string;
}

export function isMacPlatform(): boolean {
  return process.platform === "darwin";
}

/** Mac: Cmd+V · Windows/Linux: Ctrl+V */
export function isPasteTextShortcut(
  name: string | undefined,
  key: { ctrl?: boolean; meta?: boolean } | undefined,
): boolean {
  if (name !== "v") return false;
  if (isMacPlatform()) return Boolean(key?.meta && !key?.ctrl);
  return Boolean(key?.ctrl && !key?.meta);
}

/** Mac: Ctrl+V · Windows/Linux: Alt+V */
export function isPasteImageShortcut(
  name: string | undefined,
  key: { ctrl?: boolean; meta?: boolean } | undefined,
): boolean {
  if (name !== "v") return false;
  if (isMacPlatform()) return Boolean(key?.ctrl && !key?.meta);
  return Boolean(key?.meta && !key?.ctrl);
}

/** Mac: Option+Enter · Windows/Linux: Alt+Enter */
export function isNewlineShortcut(
  name: string | undefined,
  key: { ctrl?: boolean; meta?: boolean; shift?: boolean } | undefined,
): boolean {
  if (name !== "return" && name !== "enter") return false;
  return Boolean(key?.meta && !key?.ctrl);
}

export function pasteTextKeyLabel(): string {
  return isMacPlatform() ? "cmd+v paste" : "ctrl+v paste";
}

export function pasteImageKeyLabel(): string {
  return isMacPlatform() ? "ctrl+v image" : "alt+v image";
}

export function newlineKeyLabel(): string {
  return isMacPlatform() ? "option+enter newline" : "alt+enter newline";
}

export function imageChip(n: number): string {
  return `[Image ${n}]`;
}

/** Read clipboard text, or null if empty / unavailable. */
export async function readClipboardText(): Promise<string | null> {
  try {
    if (process.platform === "darwin") {
      const { stdout } = await execFileAsync("osascript", ["-e", "the clipboard as text"]);
      const text = stdout.replace(/\r\n?/g, "\n");
      return text.length > 0 ? text : null;
    }
    if (process.platform === "win32") {
      const { stdout } = await execFileAsync("powershell", [
        "-NoProfile",
        "-Command",
        "Add-Type -AssemblyName System.Windows.Forms; [Console]::Out.Write([System.Windows.Forms.Clipboard]::GetText())",
      ]);
      return stdout.length > 0 ? stdout : null;
    }
    try {
      const { stdout } = await execFileAsync("wl-paste", ["-n"]);
      return stdout.length > 0 ? stdout : null;
    } catch {
      const { stdout } = await execFileAsync("xclip", ["-o", "-selection", "clipboard"]);
      return stdout.length > 0 ? stdout : null;
    }
  } catch {
    return null;
  }
}

/** Read a clipboard image as base64 (no disk write). */
export async function readClipboardImage(): Promise<ClipboardImage | null> {
  try {
    if (process.platform === "darwin") {
      const script = `
        (function () {
          ObjC.import('AppKit');
          var pb = $.NSPasteboard.generalPasteboard;
          var preferred = [
            'public.png',
            'Apple PNG pasteboard type',
            'public.tiff',
            'public.jpeg',
            'com.compuserve.gif',
          ];
          for (var i = 0; i < preferred.length; i++) {
            var data = pb.dataForType(preferred[i]);
            if (data && data.length > 0) {
              return JSON.stringify({ mime: 'image/png', base64: data.base64EncodedStringWithOptions(0).js });
            }
          }
          var classes = $.NSArray.arrayWithObject($.NSImage);
          var objs = pb.readObjectsForClassesOptions(classes, {});
          if (objs && objs.count > 0) {
            var tiff = objs.objectAtIndex(0).TIFFRepresentation;
            if (tiff && tiff.length > 0) {
              return JSON.stringify({ mime: 'image/png', base64: tiff.base64EncodedStringWithOptions(0).js });
            }
          }
          return '';
        })();
      `;
      const { stdout } = await execFileAsync("osascript", ["-l", "JavaScript", "-e", script]);
      const trimmed = stdout.trim();
      if (!trimmed) return null;
      const parsed = JSON.parse(trimmed) as ClipboardImage;
      if (!parsed?.base64) return null;
      return parsed;
    }
    if (process.platform === "win32") {
      const { stdout } = await execFileAsync("powershell", [
        "-NoProfile",
        "-Command",
        "Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName System.Drawing; " +
          "if ([System.Windows.Forms.Clipboard]::ContainsImage()) { " +
          "$img = [System.Windows.Forms.Clipboard]::GetImage(); " +
          "$ms = New-Object System.IO.MemoryStream; " +
          "$img.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png); " +
          "[Convert]::ToBase64String($ms.ToArray()) } else { '' }",
      ]);
      const base64 = stdout.trim();
      if (!base64) return null;
      return { mime: "image/png", base64 };
    }
    try {
      const { stdout } = await execFileAsync("wl-paste", ["--type", "image/png"], {
        encoding: "buffer",
        maxBuffer: 20 * 1024 * 1024,
      });
      if (stdout.length === 0) return null;
      return { mime: "image/png", base64: stdout.toString("base64") };
    } catch {
      const { stdout } = await execFileAsync("xclip", ["-selection", "clipboard", "-t", "image/png", "-o"], {
        encoding: "buffer",
        maxBuffer: 20 * 1024 * 1024,
      });
      if (stdout.length === 0) return null;
      return { mime: "image/png", base64: stdout.toString("base64") };
    }
  } catch {
    return null;
  }
}
