# ui-leaf v1.9.0

A hardening release. Two behaviour changes can affect existing callers: read the first two sections before upgrading.

Install:

```bash
npm install @openthink/ui-leaf
# or: bun add @openthink/ui-leaf  /  pnpm add @openthink/ui-leaf
```

The postinstall script detects your platform, downloads the right binary from this release, and verifies its SHA-256 against the `checksums.txt` pinned inside the npm package.

---

## Behaviour change: every response sends `X-Frame-Options: DENY` and `nosniff`

The mount server now sends `X-Frame-Options: DENY` and `X-Content-Type-Options: nosniff` on every response, whatever `csp` is set to. Before, `csp: "off"` (or a raw CSP without `frame-ancestors`) left a view open to being framed by another page.

**What you must do:** only if you deliberately frame a view in another page. Under `csp: "off"` that is now blocked. Pass a raw CSP string that sets `frame-ancestors` to the origins allowed to frame it; browsers honour `frame-ancestors` over `X-Frame-Options`.

```js
await mount({ view: "report", viewsRoot, data, csp: "default-src 'self'; frame-ancestors <your-embedding-origin>" });
```

Views that are not framed need no change.

---

## Behaviour change: the tokened URL is printed only to a terminal

When `UI_LEAF_NO_OPEN` or an SSH session suppresses the browser launch, ui-leaf prints a notice to stderr. That notice used to carry the full `http://127.0.0.1:<port>/#token=…` URL unconditionally, so the token could end up in log files, CI output or a parent process's captured stderr.

From 1.9.0 the `#token=` URL is printed only when stderr is a terminal. Into a pipe or file the notice shows the URL without the token, the `ssh -L` tunnel hint, and how to opt in. A new environment variable controls it:

| `UI_LEAF_PRINT_URL` | Token URL in the notice |
|---|---|
| unset | only when stderr is a terminal |
| any other value, e.g. `1` | always, even into a pipe or log |
| `0` / `false` / `no` | never |

The JS wrapper reads the binary's stderr through a pipe, so when its own stderr is a terminal and `silent` is off it sets `UI_LEAF_PRINT_URL=1` for the binary. CLIs built on `mount()` keep showing the URL in an SSH terminal with no change.

**What you must do:** only if you spawn the binary, or a CLI built on `mount()`, with stderr captured and parse the token out of it (for example a smoke test that sets `UI_LEAF_NO_OPEN=1` and calls `/api/data`). Set `UI_LEAF_PRINT_URL=1` in that process's environment. Do that only where the captured output stays private: in CI logs or shared log files it puts the token back where this release keeps it out.

---

## Other changes

### Security

- **Warning for `debugPort` with a persistent `profile`.** Every launch that combines the two writes a warning to stderr. The launch still goes ahead, since DRM and SSO pages rely on it.
- **Relative `PATH` entries are skipped** when looking for Chromium on Linux, so a relative or empty segment can't pick up a browser binary planted in the working directory.
- **Postinstall says when `UI_LEAF_BINARY_PATH` skips checksum verification.**
- **DNS-rebinding 403 is not cached.** It now carries `Cache-Control: no-store, private` like every other response.
- **CI and publishing hardened.** The test workflow installs with `--ignore-scripts`. The bot-PR-to-issue workflow checks the PR author and links the PR instead of copying its body. The npm publish job runs in the `npm-publish` environment, which accepts only `main`, and the release step uses a real `action-gh-release` input.

### Docs

- README: the `UI_LEAF_NO_OPEN` section documents `UI_LEAF_PRINT_URL`; the sensitive-data note lists the `csp` and `debugPort` relaxations; the `csp` row mentions the framing headers.

---

Full commit history is auto-appended below.
