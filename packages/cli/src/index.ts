// ui-leaf — Customizable browser views, on demand, for any CLI.
// https://github.com/OpenThinkAi/ui-leaf

import { resolve } from "node:path";
import {
  startDevServer,
  type CloseReason,
  type CspOption,
  type DevServerEvent,
  type DevServerEventListener,
  type MutationHandler,
  type Shell,
} from "./server.js";
import type { BuildError } from "./compile.js";
import { registerCloseWithReason } from "./internal/close-with-reason.js";

export type { BuildError, CloseReason, CspOption, DevServerEvent, DevServerEventListener, MutationHandler, Shell };

export interface MountOptions {
  /** View name. Resolves to <viewsRoot>/<view>.tsx. */
  view: string;
  /**
   * JSON-serializable data passed to the view as a prop.
   *
   * Privacy: the data is never inlined into the HTML served at the mount URL
   * (AGT-2350). The page fetches it from the token-gated `GET /api/data` and
   * receives updates over the token-gated `/events` stream, so a local
   * process that fetches `GET /` without the token cannot read it. It is
   * held in memory for the mount lifetime and never written to disk.
   */
  data?: unknown;
  /**
   * Async function that supplies sensitive data to the view without
   * including it in the served HTML. When provided, the loader is called
   * once during mount setup; its resolved value is served at a token-gated
   * `GET /api/data` endpoint (same per-launch token as `/mutate`) and the
   * view fetches it on first render before calling `createRoot().render()`.
   * The data never appears in the compiled HTML.
   *
   * Delivery is the same as for `data` (which is also served only from
   * `/api/data` since AGT-2350); the difference is that the value is produced
   * lazily by the loader rather than passed in.
   *
   * Error semantics: if the loader rejects, the rejection propagates to the
   * `mount()` caller (no automatic retry). Errors surface at mount time,
   * matching the synchronous `data` path's behavior.
   *
   * Mutual exclusion: passing both `data` and `dataLoader` throws at
   * mount time.
   */
  dataLoader?: () => Promise<unknown>;
  /**
   * Mutation handlers the view can call via mutate(name, args).
   * Each handler can self-type its args and return:
   *
   *   mutations: {
   *     recategorize: async (args: { id: string; category: string }) => {
   *       await db.recategorize(args.id, args.category);
   *       return { ok: true };
   *     },
   *   }
   *
   * Each request body is capped at 1 MiB; oversized POSTs are rejected
   * with a 400 and the view's mutate() promise rejects with a clear error.
   */
  // biome-ignore lint/suspicious/noExplicitAny: each handler has its own
  // arg/return types; the map can't share one shape.
  mutations?: Record<string, MutationHandler<any, any>>;
  /** Root directory holding view .tsx files. Defaults to <cwd>/views. */
  viewsRoot?: string;
  /** Browser tab title. Defaults to "ui-leaf". */
  title?: string;
  /**
   * Port to bind. Defaults to 5810 — unused by the major Node dev tools.
   * If the port is unavailable, ui-leaf bumps to the next free port and
   * the actual bound port is reflected on the returned `url` and `port`.
   * Pass `0` to let the OS pick a free port directly.
   * Override only if you need a stable URL (e.g. an external bookmark).
   */
  port?: number;
  /**
   * Open the browser when ready. Defaults to true. When false, mount()
   * returns the URL on its resolved value so the caller can drive a
   * headless browser, log the address, etc.
   *
   * Even when true, the launch is suppressed at the environment level:
   * `UI_LEAF_NO_OPEN` (any value but `0`/`false`/`no`) forces it off, and
   * an SSH session (`SSH_CONNECTION`/`SSH_TTY`) auto-suppresses — a
   * browser opening on the remote desktop is never what an SSH user
   * wants. When suppressed, the full tokened URL is printed to stderr so
   * the user can open it manually, typically through an SSH tunnel — but
   * only when stderr is a terminal, unless `UI_LEAF_PRINT_URL=1` opts in
   * (`UI_LEAF_PRINT_URL=0` never prints it). Off a terminal the notice
   * carries the fragment-free URL instead.
   * `UI_LEAF_NO_OPEN=0` overrides the SSH auto-detection.
   */
  openBrowser?: boolean;
  /**
   * Browser shell. Defaults to "tab".
   *
   * - `"tab"` — open in the user's default browser as a regular tab.
   *   Works everywhere; URL bar is visible.
   *
   * - `"app"` — try Chromium's `--app` mode for a chromeless window
   *   (no URL bar, no tabs, looks like a desktop app). Available on
   *   Chrome, Edge, and Brave. If no Chromium browser is installed,
   *   ui-leaf falls back to "tab" with a stderr note. Safari and
   *   Firefox always fall back.
   *
   * Pair with the share-link pattern (see "Sharing views across users"
   * in the README) when you want users to never see a localhost URL.
   */
  shell?: Shell;
  /** Initial Chrome window size in CSS pixels for shell:"app". Ignored in tab mode. */
  windowSize?: { width: number; height: number };
  /**
   * Initial Chrome window position for `shell: "app"`, in screen CSS pixels,
   * mapped to Chromium's `--window-position=x,y`. Pairs with `windowSize` for
   * second-screen / tiled layouts. Coordinates may be negative (a monitor to
   * the left of or above the primary). Ignored in `shell: "tab"` mode.
   * Default: Chrome's default placement.
   */
  windowPosition?: { x: number; y: number };
  /**
   * Unpacked Chrome extensions to load into the `shell: "app"` window, mapped
   * to `--load-extension` + `--disable-extensions-except`. Each entry is an
   * absolute path to an unpacked-extension directory; pass them when you need
   * a content-script extension running on the launched page (e.g. an overlay
   * on a third-party stream). Dirs that don't exist are skipped with a stderr
   * warning. Ignored in `shell: "tab"` mode. Default: none.
   *
   * Note: Chrome 149+ disabled `--load-extension` from the command line. For
   * augmenting pages on current Chrome, use `debugPort` (CDP attach) instead.
   */
  extensions?: string[];
  /**
   * Opt-in remote-debugging port for `shell: "app"`, mapped to Chromium's
   * `--remote-debugging-port=<n>` bound to `127.0.0.1`. Lets a host process
   * attach over the Chrome DevTools Protocol (CDP) — e.g. to inject an overlay
   * onto a page you don't control via `Page.addScriptToEvaluateOnNewDocument`
   * / `Runtime.evaluate`, a live two-way channel that survives Chrome's
   * `--load-extension` lockdown. Must be an integer in 1–65535; the endpoint
   * is loopback-only. If the port is already in use, Chrome still launches but
   * may fail to bind the debug endpoint (no ui-leaf-level error) — pick a free
   * port. Ignored in `shell: "tab"` mode. Default: no port.
   *
   * SECURITY: the CDP endpoint has no authentication, and loopback-only is
   * not a security boundary. Any local process, under any user account, can
   * connect and take full DevTools control of this Chrome: run JavaScript in
   * any page, read cookies and storage, and read the ui-leaf page URL with
   * its `#token=` fragment (via `/json`). Do not combine `debugPort` with a
   * persistent `profile` that holds sensitive logged-in sessions, and do not
   * use it on shared or multi-user machines.
   */
  debugPort?: number;
  /**
   * Opt-in persistent browser profile for `shell: "app"`.
   *
   * By default each mount launches Chrome with a throwaway `--user-data-dir`
   * that is discarded on unmount, so login-gated views (DRM streaming, SSO
   * dashboards, anything behind a session cookie) re-authenticate every
   * launch. Set `profile: { dir }` to point Chrome at a persistent
   * directory instead: it is created on first use, used as the
   * `--user-data-dir`, and **never deleted** on unmount, so the session
   * survives across launches.
   *
   * Ignored in `shell: "tab"` mode (the default browser owns its own
   * profile there). Pass an absolute path: a relative `dir` resolves against
   * the process's working directory. Caveat: a persistent dir is a named
   * profile, so two concurrent mounts pointed at the same `dir` share one
   * Chrome process (single-instance lock) rather than getting isolated
   * windows — use distinct dirs for concurrent app-mode mounts. Default:
   * throwaway temp profile.
   */
  profile?: { dir: string };
  /**
   * Abort to close the dev server early. The returned `closed` promise
   * resolves either way; if you need to distinguish a signal-driven close
   * from a natural tab-close, check `signal.aborted` after the await.
   */
  signal?: AbortSignal;
  /**
   * Browser silence (ms) after which the mount emits `disconnected`.
   * Defaults to 15000 — 3× the page's 5s heartbeat, so a single late or
   * clamped beat (timer jitter, GC pause, Chrome background-timer
   * throttling on an occluded window) never fires a spurious
   * `disconnected` while keeping genuine tab-close detection within one
   * timeout window. Raise it (>= 65000) for windows kept hidden/minimized
   * more than ~5 minutes, where Chrome's intensive throttling clamps
   * main-thread timers to one wake-up per minute; also raise it for
   * sessions where the page may legitimately pause (devtools paused on a
   * breakpoint, machine sleep). Note: this no longer controls when the
   * mount terminates — only when the `disconnected` event fires.
   */
  heartbeatTimeoutMs?: number;
  /**
   * Content-Security-Policy enforcement. Defaults to `"strict"`.
   *
   * - `"strict"` — ui-leaf sends a preset that browser-enforces the broker
   *   principle and allows no external origins: `connect-src 'self'`
   *   prevents views from fetching external APIs (all data flows through
   *   `data` and `mutations`); `form-action 'self'` closes the form-submit
   *   exfiltration vector; images, fonts and stylesheets load only from the
   *   ui-leaf server or inline `data:`/`blob:` URLs, so an external image
   *   or stylesheet URL can't carry data out either; `frame-ancestors
   *   'none'` blocks framing. Inline styles and scripts are permitted
   *   (React needs them). View files can only *add* further restrictions
   *   via meta tag, never remove them.
   *
   * - `"external-assets"` — the same lock on `connect-src` / `form-action`,
   *   but images, fonts and stylesheets may load from any HTTPS origin
   *   (Google Fonts, a CDN). This was the `"strict"` policy before
   *   AGT-2354. A view can leak data through such a URL, so prefer
   *   `"strict"`, or a raw CSP string naming the exact asset origins.
   *
   * - `"off"` — no CSP header sent. Views can fetch arbitrary URLs and
   *   submit forms to any origin. The data/mutations contract is
   *   honor-system only. Use this if you have a legitimate need for
   *   cross-origin access and accept the trade-off.
   *
   * - `string` — raw CSP header value for full control. Use when neither
   *   preset fits (e.g. you need `connect-src` to
   *   include a Sentry endpoint).
   *
   * Trade-off: when set to a preset or a custom string, a view file
   * cannot relax the policy at runtime. Switching back requires changing
   * the mount() call. That rigidity is a feature.
   */
  csp?: CspOption;
  /**
   * Extra hostnames accepted in the request `Host` and `Origin` headers
   * on top of the built-in loopback set (`localhost`, `127.0.0.1`, `[::1]`).
   *
   * The dev server gates every request on this set to defend against
   * DNS-rebinding attacks; non-matching requests get HTTP 403. Use this
   * escape hatch when you need to reach the dev server through a custom
   * `/etc/hosts` alias (e.g. `["my-app.local"]`) or any other loopback
   * name. Hostnames are matched case-insensitively, port-agnostic.
   *
   * Be deliberate: any hostname you add becomes a viable DNS-rebinding
   * target. Don't add wildcards, public DNS names, or LAN hostnames you
   * don't fully control.
   */
  allowedHosts?: string[];
  /**
   * Suppress ui-leaf output to stdout. Default: false.
   *
   * When you drive `mount()` programmatically — e.g. as part of a Node
   * bridge for a non-Node CLI that's spawned ui-leaf as a subprocess —
   * stdout is usually reserved for a structured protocol (line-delimited
   * JSON, etc.). Setting `silent: true` redirects `process.stdout.write`
   * to `process.stderr` for the lifetime of the server, restored on close.
   *
   * Tradeoff: any other code in the same process that writes to stdout
   * during the server's lifetime is also redirected. Hold the captured
   * `process.stdout.write` reference yourself if you need to write to the
   * real stdout from the same process.
   */
  silent?: boolean;
  /**
   * Grace period (ms) after server start before the heartbeat watcher arms.
   * Cold-loading clients sometimes take a few seconds to send their first
   * heartbeat. Defaults to 30000.
   */
  startupGraceMs?: number;
  /**
   * Test seam: heartbeat watcher tick interval (ms). Defaults to 1000.
   * Never set this in production.
   */
  _heartbeatCheckIntervalMs?: number;
  /**
   * Test seam: replace the browser-open call. Receives the launch URL with
   * the token fragment (`http://127.0.0.1:<port>/#token=<hex>`). Lets tests
   * capture the per-launch token without needing a real browser.
   * Never set this in production.
   */
  _opener?: (url: string) => Promise<void>;
  /**
   * Test seam: environment consulted for launch suppression
   * (`UI_LEAF_NO_OPEN` / SSH detection). Defaults to `process.env`.
   * Never set this in production.
   */
  _env?: Record<string, string | undefined>;
  /**
   * Test seam: whether stderr counts as a terminal when deciding to print
   * the tokened URL. Defaults to `process.stderr.isTTY`.
   * Never set this in production.
   */
  _stderrIsTTY?: boolean;
}

export interface MountedView {
  /** URL the view is reachable at (http://127.0.0.1:<port>). */
  url: string;
  /** Bound port. Useful when port: 0 was requested. */
  port: number;
  /** Resolves with the close reason when the mount terminates. */
  closed: Promise<CloseReason>;
  /** Force-close the dev server early. */
  close: () => Promise<void>;
  /**
   * Replace in-memory data and notify all `data-updated` listeners.
   * Preserves in-page React state — no recompile.
   */
  update: (data: unknown) => void;
  /**
   * Swap the view source on the fly. Triggers a recompile; on success replaces
   * the served HTML and notifies all `view-swapped` listeners. On compile
   * failure the previous HTML is preserved. Returns compile errors if any.
   */
  swapView: (source: string) => Promise<BuildError[]>;
  /**
   * Atomically replace both data and view source. If compilation fails neither
   * takes effect. Returns compile errors if any.
   */
  patch: (data: unknown, source: string) => Promise<BuildError[]>;
  /**
   * Re-invoke the browser-open function to launch a fresh tab at the same URL.
   * Always opens a new tab — if one is already connected, a duplicate opens.
   */
  reopen: () => Promise<void>;
  /** Subscribe to a server-side event (data-updated | view-swapped). */
  on: (event: DevServerEvent, listener: DevServerEventListener) => void;
  /** Unsubscribe a previously-registered listener. */
  off: (event: DevServerEvent, listener: DevServerEventListener) => void;
}

/**
 * Mount a customizable browser view from a CLI. Spins up a local dev server
 * and renders the chosen view with the given data. Returns once the server
 * is ready; await `result.closed` to block until the mount terminates.
 *
 * Mutations triggered in the view are dispatched to the registered handlers
 * here; the view never reaches the CLI's backing API directly.
 *
 * **Lifecycle.** Browser tab close (heartbeat silence) emits a `disconnected`
 * event on `result` but does NOT resolve `closed` or stop the server. The
 * mount only terminates — and `closed` resolves — when you call
 * `result.close()`, receive SIGINT/SIGTERM, or an internal error occurs —
 * or, in `shell: "app"`, when the launched Chrome exits or its last window
 * closes (reason `"browser"`, ui-leaf#101). Listen for `disconnected` and
 * call `result.close()` yourself if you want fast shutdown on tab close.
 *
 * **Multi-tab note.** The heartbeat is a single high-water mark across all
 * open tabs; `disconnected` fires only when all tabs go silent. Closing one
 * tab while another is open emits no event.
 *
 * Ctrl+C: this function installs SIGINT and SIGTERM handlers that close
 * the server before exiting.
 */
export async function mount(opts: MountOptions): Promise<MountedView> {
  const viewsRoot = opts.viewsRoot ?? resolve(process.cwd(), "views");

  const server = await startDevServer({
    view: opts.view,
    data: opts.data,
    dataLoader: opts.dataLoader,
    viewsRoot,
    mutations: opts.mutations,
    title: opts.title,
    port: opts.port,
    openBrowser: opts.openBrowser,
    shell: opts.shell,
    windowSize: opts.windowSize,
    windowPosition: opts.windowPosition,
    extensions: opts.extensions,
    debugPort: opts.debugPort,
    profile: opts.profile,
    heartbeatTimeoutMs: opts.heartbeatTimeoutMs,
    startupGraceMs: opts.startupGraceMs,
    csp: opts.csp,
    allowedHosts: opts.allowedHosts,
    silent: opts.silent,
    _heartbeatCheckIntervalMs: opts._heartbeatCheckIntervalMs,
    _opener: opts._opener,
    _env: opts._env,
    _stderrIsTTY: opts._stderrIsTTY,
  });

  const onSignal = (signal: NodeJS.Signals): void => {
    void (async () => {
      await server.close("signal");
      // Re-raise so default exit codes still apply.
      process.kill(process.pid, signal);
    })();
  };
  const sigint = (): void => onSignal("SIGINT");
  const sigterm = (): void => onSignal("SIGTERM");
  process.once("SIGINT", sigint);
  process.once("SIGTERM", sigterm);

  if (opts.signal) {
    if (opts.signal.aborted) {
      process.off("SIGINT", sigint);
      process.off("SIGTERM", sigterm);
      await server.close();
      return {
        url: server.url,
        port: server.port,
        closed: Promise.resolve<CloseReason>("caller"),
        close: () => server.close(),
        update: server.update.bind(server),
        swapView: (source: string) => server.swapView(source),
        patch: (data: unknown, source: string) => server.patch(data, source),
        reopen: server.reopen.bind(server),
        on: server.on.bind(server),
        off: server.off.bind(server),
      };
    }
    opts.signal.addEventListener(
      "abort",
      () => void server.close(),
      { once: true },
    );
  }

  const closed = server.closed.finally(() => {
    process.off("SIGINT", sigint);
    process.off("SIGTERM", sigterm);
  });

  const view: MountedView = {
    url: server.url,
    port: server.port,
    closed,
    close: () => server.close(),
    update: server.update.bind(server),
    swapView: (source: string) => server.swapView(source),
    patch: (data: unknown, source: string) => server.patch(data, source),
    reopen: server.reopen.bind(server),
    on: server.on.bind(server),
    off: server.off.bind(server),
  };
  registerCloseWithReason(view, (reason) => server.close(reason));
  return view;
}
