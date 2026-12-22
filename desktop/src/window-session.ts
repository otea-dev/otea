// The window and the session it sends the server it shows. While the watch has lost that server,
// each request of the window waits for it to show it is still this computer's: another program may
// have its port by then. A session that ended by itself is taken again, and the page stays as it is.
export type Shown = { url: string; cookie: string; project: { home: string } };

export type WindowSessionDeps<C extends Shown> = {
  shown: () => C | undefined;
  // Whether the server at `origin` shows it holds the home's key (server.ts).
  prove: (origin: string, home: string) => Promise<boolean>;
  // The cookie that signs the app in on the connection's server now (appSession).
  signIn: (connection: C) => Promise<string>;
  // Puts the new session in the window and watches with it. The page is not loaded again.
  adopt: (connection: C) => Promise<void>;
};

export function windowSession<C extends Shown>(deps: WindowSessionDeps<C>) {
  let lost = false;
  let proving: Promise<boolean> | undefined;
  let signing = false;
  return {
    // The watch has the server, or a connect just proved it; or the watch lost it.
    reached(there: boolean): void {
      lost = !there;
    },

    // Whether a request of the window to `url` is cancelled. The page reads that as a server that is
    // down, and asks again.
    async held(url: string): Promise<boolean> {
      const shown = deps.shown();
      if (!lost || !shown) return false;
      const { origin } = new URL(shown.url);
      if (!url.startsWith(`${origin}/`)) return false;
      // One question at a time, however many requests wait on it.
      proving ??= deps
        .prove(origin, shown.project.home)
        .catch(() => false)
        .finally(() => {
          proving = undefined;
        });
      return !(await proving);
    },

    async signInAgain(): Promise<void> {
      const shown = deps.shown();
      if (!shown || signing) return;
      signing = true;
      try {
        const cookie = await deps.signIn(shown);
        if (cookie !== shown.cookie && deps.shown() === shown) {
          await deps.adopt({ ...shown, cookie });
        }
      } catch {
        // The server is away: the watch goes on asking.
      } finally {
        signing = false;
      }
    },
  };
}
