# Security policy

## Report a vulnerability

Do not open a public issue for a security problem. Use the repository's
private vulnerability reporting instead: open the **Security** tab and choose
**Report a vulnerability**.

Include the version or commit, the steps to reproduce, and the impact you
expect. We aim to acknowledge a report within five working days.

## Scope

SIMUX runs commands on hosts you configure, over SSH, with your own keys. The
following are in scope:

- Command injection through lane names, paths, hosts or note contents.
- Reading or writing files outside the paths SIMUX documents.
- Leaking credentials, tokens or account data into logs, notes or the webview.
- The embedded browser escaping its sandbox or reaching local services it
  should not reach.

A host you already control running commands you asked for is not a
vulnerability.

## Supported versions

Only the latest commit on `main` receives security fixes while SIMUX is below
version 1.0.
