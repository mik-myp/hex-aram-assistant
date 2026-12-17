# Security and code signing policy

## Vulnerability reports

Please report suspected vulnerabilities privately through GitHub's **Report a vulnerability** feature for this repository. Include the affected version, impact, and a minimal reproduction when possible. Do not include real player identifiers, account data, access tokens, or private match data. The maintainers will acknowledge reports and coordinate a fix and disclosure; please allow time for that process before public disclosure.

## Windows code signing

The project is preparing to use the SignPath Foundation open source signing program. The required attribution is: **Free code signing provided by SignPath.io, certificate by SignPath Foundation.** This statement describes the intended policy and does not claim that a particular build has been signed.

When signing is enabled, only a release built from a version tag by this repository's GitHub-hosted `windows-latest` workflow may be submitted for signing. Signing requests must follow SignPath Foundation's current program and project policies. Repository roles are separated as follows: Committers propose reviewed source changes; Reviewers verify code and release provenance; Approvers authorize eligible signing requests. A person must not approve their own signing request. Signing secrets and service credentials belong only in protected GitHub Actions secrets and must never be stored in source or local release artifacts.

## Privacy

HexBuddy is a Windows game companion. The application must not collect game account identifiers, chat, screenshots, or process memory. Optional anonymous match contributions are minimized and documented in the application and repository. Diagnostic bundles must be sanitized before export and must not contain install identifiers, account identifiers, raw endpoints, or screenshots. See the repository documentation for the current collection and retention behavior.

### Public crash and feedback reports

The independent automatic severe-error report preference defaults to off; it does not reuse or infer consent from anonymous match statistics. When explicitly enabled, a recoverable abnormal exit is held locally and may be submitted on the next launch, only while consent remains enabled. Reports go through the HexBuddy HTTPS service, which creates a public GitHub Issue; they can disclose system and application details to anyone. Minidumps, screenshots, raw OCR, game chat, game credentials, and direct account identifiers are not collected for this feature. Logs are redacted, selected fields are allowlisted, and public Issue content is capped to a 20 KiB UTF-8 budget; any omitted log content must be disclosed as truncated.

Manually sending a report is a separate action: the player reviews a sanitized preview and separately confirms that this report and the written description may be made public. Client installations never contain a maintainer GitHub token or app private key. Queued reports may contain diagnostic data locally until submitted, deleted, or expired; disabling automatic reporting deletes its queued automatic reports. A public Issue or copied log cannot be recalled by deleting the local queue.

The server's GitHub token is a deployment-only secret file and is never placed in the client, source tree, deployment archive, database, or application logs. Use a fine-grained credential with access restricted to this repository and only Issues: write. Public Issues and logs remain visible under GitHub's public repository policies; do not include private reproduction details in this channel.
