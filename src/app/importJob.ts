// an import under way: how far it is, for the window that shows it, and whether it was stopped
export interface ImportStep {
  text: string;
  // from 0 to 1, null when there is no telling
  share: number | null;
}

export class ImportJob {
  stopped = false;
  private current: ImportStep = { text: '', share: null };
  private readonly listeners = new Set<() => void>();
  private pages = 0;
  private files = 0;
  private rested = performance.now();

  constructor(
    readonly name: string,
    private readonly onStop: () => void,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  step = (): ImportStep => this.current;

  stop = (): void => {
    if (this.stopped) return;
    this.stopped = true;
    this.onStop();
  };

  // how long the pages and then the files take, of which the bar shows a share. how many of the files are used is
  // only known once the pages are read, and the bar never goes back for it
  plan(pages: number, files: number): void {
    this.pages = pages;
    this.files = files;
  }

  planFiles(files: number): void {
    this.files = files;
  }

  // the share of the pages that is done, or how much of the time of the files
  say(text: string, pages: number | null, files?: number): void {
    const total = this.pages + this.files;
    const done = files === undefined ? this.pages * (pages ?? 0) : this.pages + files;
    const share = pages === null && files === undefined ? null : pages === 1 ? 1 : total ? done / total : 0;
    this.current = { text, share: share === null ? null : Math.min(1, share) };
    for (const listener of this.listeners) listener();
  }

  check(): void {
    if (this.stopped) throw new Error('stopped');
  }

  // lets the app draw and answer once a piece of work has taken long enough to notice, true when it did
  async breathe(now = false): Promise<boolean> {
    if (!now && performance.now() - this.rested < 40) return false;
    await new Promise((resolve) => setTimeout(resolve));
    this.rested = performance.now();
    this.check();
    return true;
  }
}
