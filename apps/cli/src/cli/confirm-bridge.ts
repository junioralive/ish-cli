/** Lets the interactive loop show tool-approval pickers while the input bar is active. */
export class ConfirmBridge {
  private pending: { title: string; detail: string; resolve: (ok: boolean) => void } | null = null;

  hasPending(): boolean {
    return this.pending !== null;
  }

  peek(): { title: string; detail: string } | null {
    if (!this.pending) return null;
    return { title: this.pending.title, detail: this.pending.detail };
  }

  request(title: string, detail: string): Promise<boolean> {
    return new Promise((resolve) => {
      this.pending = { title, detail, resolve };
    });
  }

  resolvePending(ok: boolean): void {
    this.pending?.resolve(ok);
    this.pending = null;
  }
}

let activeBridge: ConfirmBridge | null = null;

export function setConfirmBridge(bridge: ConfirmBridge | null): void {
  activeBridge = bridge;
}

export function getConfirmBridge(): ConfirmBridge | null {
  return activeBridge;
}
