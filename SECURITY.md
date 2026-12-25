# Security and code signing policy

## Vulnerability reports

Please report suspected vulnerabilities privately through GitHub's **Report a vulnerability** feature for this repository. Include the affected version, impact, and a minimal reproduction when possible. Do not include real player identifiers, account data, access tokens, or private match data. The maintainers will acknowledge reports and coordinate a fix and disclosure; please allow time for that process before public disclosure.

## Windows code signing

Official Windows release builds are currently unsigned. Users should verify the SHA-256 checksums published in the official release manifest before running downloaded installers.

If code signing is enabled in the future, only a release built from a version tag by this repository's GitHub-hosted `windows-latest` workflow may be submitted for signing. Repository roles are separated as follows: Committers propose reviewed source changes; Reviewers verify code and release provenance; Approvers authorize eligible signing requests. A person must not approve their own signing request. Signing secrets and service credentials belong only in protected GitHub Actions secrets and must never be stored in source or local release artifacts.

## Privacy

HexBuddy is a Windows game companion. The application must not collect game account identifiers, chat, screenshots, or process memory. Optional anonymous match contributions are minimized and documented in the application and repository. Diagnostic bundles must be sanitized before export and must not contain install identifiers, account identifiers, raw endpoints, or screenshots. See the repository documentation for the current collection and retention behavior.

### Severe-error diagnostic reports and archiving

Starting in `v1.1.4` (config schema `v9`), automatic severe-error diagnostic reporting defaults to enabled and can be turned off at any time in Settings (`诊断与更新`). When enabled, recoverable abnormal exits (`unclean-exit`) and explicit crashes (`renderer-crash`, `uncaught-exception`, `unhandled-rejection`) are sanitized on both client and server (stripping local usernames while preserving `<app>/out/...` frames, redacting tokens/IPs/emails, and never collecting minidumps, screenshots, raw OCR text, game chat, game credentials, or direct account identifiers).

Starting in `v1.1.5`, the HexBuddy HTTPS service applies Option C noise reduction:
- All sanitized diagnostic samples (up to 240 redacted log lines per sample, keyed only by a purpose-scoped hashed device digest) are archived in the maintainer-only server SQLite store for 30 days and pruned automatically.
- Explicit crashes create or merge into a public GitHub Issue immediately (capped to a 20 KiB UTF-8 Markdown budget with truncation disclosure).
- Recoverable `unclean-exit` reports are archived silently until at least 3 distinct devices hit the same fault group, preventing single-machine shutdown noise from spamming public GitHub Issues.

Manually sending a report remains an explicit user action: the player reviews a sanitized preview and separately confirms that the report and description may be submitted. Client installations never contain a maintainer GitHub token or app private key. Disabling automatic reporting deletes locally queued automatic reports. A public GitHub Issue already created cannot be recalled by clearing the local queue.

### Anonymous product usage counters

HexBuddy collects strictly anonymous, zero-PII aggregate feature usage counters (such as augment recommendation rank adoption, OCR engine path share, HUD interaction counts, and coarse display/preference buckets) flushed only outside active matches (on match end or app exit) with zero in-match I/O. Client identifiers are hashed with a daily rotating salt on the server and retained for at most 90 days.

### Server credentials and operations console

The server's GitHub token is a deployment-only secret file (loaded via systemd `LoadCredential` or Docker file secret) and is never placed in the client, source tree, deployment archive, database, or application logs. Use a fine-grained credential with access restricted to this repository and only `Issues: write`.

The maintainer operations console (`/admin/`) is served as a static SPA by Caddy with `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `Cache-Control: no-store`. On first boot, the server generates a 24-character initial admin password (`0600`) beside the database and deletes that plaintext file automatically once the password is changed. Passwords are stored with per-user salted `scrypt` hashes, browser sessions use `HttpOnly; SameSite=Strict` cookies, and the optional CLI read-only Bearer token (`admin-read-token.txt`, `0600`) is strictly restricted to `GET` read endpoints and rejected on all mutations.
