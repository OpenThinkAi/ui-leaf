# Changelog

Per-release notes live in `RELEASE_NOTES_vX.Y.Z.md`; this file collects
changes that have landed on `main` but are not yet released.

## Unreleased

## 1.9.0 — 2026-12-09

Minor bump: the new `UI_LEAF_PRINT_URL` environment variable adds public
surface. Two behaviour changes (framing headers on every response, token URL
printed only to a terminal), see below and `RELEASE_NOTES_v1.9.0.md`.

### Security

- **`X-Frame-Options: DENY` and `X-Content-Type-Options: nosniff` on every
  response (AGT-2944). Behaviour change.** They are sent whatever `csp` is
  set to. Framing a view under `csp: "off"` now needs a raw CSP that sets
  `frame-ancestors` (which browsers honour over `X-Frame-Options`).
- **Warning when `debugPort` is combined with a persistent `profile`
  (AGT-2944).** Written to stderr on every such launch; the launch still
  goes ahead.
- **Relative `PATH` entries are skipped** when resolving the Linux Chromium
  binary, so a `.` or empty segment can't pick up a binary from the working
  directory (AGT-2944).
- **Postinstall says when `UI_LEAF_BINARY_PATH` skips checksum
  verification** (AGT-2944).
- **CI hardening (AGT-2944).** `test.yml` installs with `--ignore-scripts`
  and builds the React bundles explicitly. The bot-PR-to-issue workflow gates
  on the PR author rather than `github.actor` and links the PR instead of
  copying its body into the issue.
- **npm publishing is bound to the `npm-publish` environment.** The
  publish workflow's `publish` job (the only one holding `id-token: write`)
  now runs in the `npm-publish` GitHub Environment, which accepts only
  `main`, so the npm Trusted Publisher can be bound to workflow
  `publish.yml` plus that environment. Renaming either breaks publishing
  until the npm side is updated.

### Changed

- **The tokened view URL is printed only to a terminal (AGT-2944).** When
  `UI_LEAF_NO_OPEN` or an SSH session suppresses the browser launch, the
  stderr notice now carries the `#token=` URL only if stderr is a TTY. Into a
  pipe, log file or CI output it shows the fragment-free URL and a hint
  instead. New `UI_LEAF_PRINT_URL`: `1` prints the token URL even off a
  terminal (for consumers and smoke tests that scrape it), `0` never prints
  it. The JS wrapper sets `UI_LEAF_PRINT_URL=1` for the binary when its own
  stderr is a terminal and `silent` is off, so `mount()`-based CLIs behave as
  before in an SSH terminal. **Action needed** only if you spawn the binary
  (or a `mount()` CLI) with stderr captured and parse the token from it: set
  `UI_LEAF_PRINT_URL=1`.

### Fixed

- **The DNS-rebinding 403 now carries `Cache-Control: no-store, private`
  (#107).** It was the one mount-server response without it, despite the
  1.8.0 note that every response carries the header.
- **Release step uses a real input (#106).** The publish workflow passed
  `allow_updates` to `softprops/action-gh-release`, which has no such input.
  It now sets `overwrite_files: true` (the action's default), so a rerun
  still replaces existing release assets.

## 1.8.0 — 2026-11-12

Minor bump: the new `csp: "external-assets"` preset adds public surface. The
default `csp: "strict"` policy is tighter (behaviour change, see below). See
`RELEASE_NOTES_v1.8.0.md`.

### Security

- **`csp: "strict"` now allows no external origins (AGT-2354). Behaviour
  change.** The strict preset (the default) used to allow images, fonts and
  stylesheets from any `https:` origin, so view code could leak data through
  an external image or stylesheet URL even though `connect-src` was locked.
  Strict now loads images, fonts and styles only from the ui-leaf server or
  inline `data:`/`blob:` URLs, and adds `frame-ancestors 'none'` (sent in the
  header only; browsers ignore it in a meta tag). **If your view loads
  external images, fonts or stylesheets (Google Fonts, a CDN), they are now
  blocked under the default:** pass `csp: "external-assets"`, a new preset
  with the previous strict behaviour (plus `blob:` images and
  `frame-ancestors 'none'`), or a raw CSP string naming the exact origins.
- **Responses are no longer cacheable, and temp Chrome profiles are cleaned
  up (AGT-2354).** Every response from the mount server now carries
  `Cache-Control: no-store, private`, so view HTML and `GET /api/data`
  payloads stay out of the browser's HTTP cache. A `shell: "app"` mount's
  throwaway `ui-leaf-chrome-*` profile in the temp dir is now removed about
  a second after its Chrome exits, and each `shell: "app"` mount sweeps
  leftover `ui-leaf-chrome-*` dirs older than a day that no running Chrome
  holds (left behind when the host exited before Chrome). A persistent
  `profile.dir` is never touched.
- **`debugPort` risk documented (AGT-2351).** The README, `MountOptions`
  docs and the IPC schema now warn that the remote-debugging port has no
  authentication. Any local process gets full DevTools control: it can run
  JavaScript in the page, read cookies and storage, and read the ui-leaf
  token. It must not be combined with a persistent `profile` holding
  sensitive sessions. Behaviour is unchanged.
- **Mount data is never inlined into the served HTML (AGT-2350).** `GET /`
  needs no token, and it used to embed `data` (and every later `update`/
  `patch` payload) in the page. Now the page holds only the view bundle. It
  fetches data from the token-gated `GET /api/data` and receives updates over
  the token-gated `/events` stream, as `dataLoader` mounts already did. A
  local process that reads `GET /` without the token gets no data. The README
  "Sensitive-data callers" note and the `MountOptions` table now match the
  code. The page now makes one extra loopback request before its first
  render; the API is unchanged.
- **Postinstall verifies the binary against checksums pinned in the npm
  package (AGT-2352).** The release workflow copies the binaries'
  `checksums.txt` into `@openthink/ui-leaf` before packing, so the expected
  SHA-256 digests are covered by the tarball's npm provenance. Postinstall
  no longer fetches `checksums.txt` from the GitHub Release, so swapping a
  release binary together with its checksum no longer passes verification.
  A published package missing its pinned `checksums.txt` now fails the
  install instead of trusting the network.
- **Publish workflow hardened (AGT-2354).** Workflow-level permissions are
  empty and each job holds only what it needs. Dependencies are installed
  with `--ignore-scripts`. The npm publish job only downloads a prebuilt
  tarball and publishes it with a pinned npm. The release job no longer
  installs or builds anything while holding `contents: write`. npm publishes
  only after the GitHub Release has its binaries.

### Docs

- README install section no longer says the binaries and global install are
  "available with the v1.0.0 release"; the security table lists the mount-data
  protections. `ui-leaf mount --help` now shows a config example with the
  required `"version":"1"` field and links to the existing
  "Quickstart: non-JS callers" README section.

## 1.7.0 — 2026-10-11

### Fixed

- **`shell: "app"` mounts now end when their Chrome goes away (#101).**
  `closed` resolves — with the new reason `"browser"` — when the launched
  Chrome exits for any reason (⌘Q, SIGTERM, crash). When the last app window
  closes but Chrome lingers with no windows (macOS), ui-leaf notices within
  about 3 seconds, quits that Chrome gracefully, and resolves `closed`. The
  window watch uses a private CDP pipe (`--remote-debugging-pipe`, POSIX
  only), not a network port; a minimized window keeps its page target and is
  never closed. Shutdown signals only the Chrome pid tree the mount spawned,
  never a process group (#67).
- **`ui-leaf mount` no longer orphans when its parent dies (#101).** Besides
  stdin EOF, the binary watches its parent pid and closes (reason `"signal"`)
  once it has been reparented, with a 5s hard-exit deadline. Its app-mode
  Chrome goes down with it: Chrome quits when its CDP pipe disconnects, even
  if ui-leaf-bin is SIGKILLed.

### Changed

- `closed` / `{type:"closed"}` / the `closing` SSE event can carry
  `reason: "browser"`; the binary exits 0 for it. This widens the exported
  `CloseReason` union, so release it as a **minor** bump: TypeScript callers
  with an exhaustive switch (`default: assertNever(reason)`) need a
  `"browser"` arm.
