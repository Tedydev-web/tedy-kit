# Security Policy

## What the kit protects against

The kit's gates and checks catch the mistakes of an honest but careless agent: a push to an integration branch, a merge, a publish or a release that the user did not approve, and private text reaching a public file. They are not a security boundary. An agent set on getting around them, a script the gates do not read, and anything the agent's own credentials allow are out of scope. The "Known limitations" list in the Gates section of [README.md](README.md#gates) names the forms known to pass, and [ADR 0029](docs/adr/0029-devops-role-boundary-is-credentials.md) sets the boundary for infrastructure commands.

## Supported versions

Only the latest release tag gets fixes. A fix lands on `main` and ships in a newer tag; older tags are not patched.

## Reporting a problem

Report a gate that lets through a form it claims to stop, a check that misses what it claims to catch, or a leak of private data in a tracked file:

- through a private security advisory on this repository (the Security tab, "Report a vulnerability"), when the report itself would expose private data or a way around a gate; or
- as an issue on this repository otherwise.

Name the kit version (`plugin/.claude-plugin/plugin.json`), the exact command or file, and what you expected the gate or check to do.
