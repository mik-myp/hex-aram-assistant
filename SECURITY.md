# Security and code signing policy

## Vulnerability reports

Please report suspected vulnerabilities privately through GitHub's **Report a vulnerability** feature for this repository. Include the affected version, impact, and a minimal reproduction when possible. Do not include real player identifiers, account data, access tokens, or private match data. The maintainers will acknowledge reports and coordinate a fix and disclosure; please allow time for that process before public disclosure.

## Windows code signing

The project is preparing to use the SignPath Foundation open source signing program. The required attribution is: **Free code signing provided by SignPath.io, certificate by SignPath Foundation.** This statement describes the intended policy and does not claim that a particular build has been signed.

When signing is enabled, only a release built from a version tag by this repository's GitHub-hosted `windows-latest` workflow may be submitted for signing. Signing requests must follow SignPath Foundation's current program and project policies. Repository roles are separated as follows: Committers propose reviewed source changes; Reviewers verify code and release provenance; Approvers authorize eligible signing requests. A person must not approve their own signing request. Signing secrets and service credentials belong only in protected GitHub Actions secrets and must never be stored in source or local release artifacts.

## Privacy

HexBuddy is a Windows game companion. The application must not collect game account identifiers, chat, screenshots, or process memory. Optional anonymous match contributions are minimized and documented in the application and repository. Diagnostic bundles must be sanitized before export and must not contain install identifiers, account identifiers, raw endpoints, or screenshots. See the repository documentation for the current collection and retention behavior.
