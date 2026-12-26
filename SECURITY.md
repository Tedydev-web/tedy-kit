# Security Policy

## What the kit protects against

The kit's gates and checks catch the mistakes of an honest but careless agent: a push to an integration branch, a merge, a publish or a release that the user did not approve, and private text reaching a public file. They are not a security boundary. An agent set on getting around them, a script the gates do not read, and anything the agent's own credentials allow are out of scope. The "Known limitations" list in the Gates section of [README.md](README.md#gates) names the forms known to pass, and [ADR 0029](docs/adr/0029-devops-role-boundary-is-credentials.md) sets the boundary for infrastructure commands.

## What the gates do not cover

- **Secret files hold only where named.** The gates hold the tracker token file, `<state>/infra-secrets/`, the profile's `config.json` and `rules.md`, every direct `pass` command, and `gpg` decryption and key work ([ADR 0056](docs/adr/0056-the-gates-close-four-measured-routes-and-record-a-fifth-as-a-limit.md)). Any other file a command can read, such as a cloud credentials file or a dotenv file, is open to the agent.
- **The reviewer reads every file.** The `tedy:reviewer` agent reads untrusted pull request text. Its gate refuses writes and asks before network use, but not reads, so a value it reads can leave through its report.
- **Host tools are gated by name.** A host's MCP tool whose name holds a pull request, an issue, a review or a comment and a write verb is refused ([ADR 0060](docs/adr/0060-host-pull-request-and-issue-writes-are-refused-and-three-read-forms-pass.md)). Other host tools that write outside the shell are not gated.
- **Scripts are not read.** A script file runs what it holds; the gates read the command line only.
- **The leak scan runs at release.** `release.mjs` scans the file tree and the commit messages since the last tag with the maintainer's own denylist before a tag. A contributor's pull request and CI do not run it, and the text of a pull request is not scanned.

## Supported versions

Only the latest release tag gets fixes. A fix lands on `main` and ships in a newer tag; older tags are not patched.

## Reporting a problem

Report a gate that lets through a form it claims to stop, a check that misses what it claims to catch, or a leak of private data in a tracked file:

- through a private security advisory on this repository (the Security tab, "Report a vulnerability"), when the report itself would expose private data or a way around a gate; or
- as an issue on this repository otherwise.

Name the kit version (`plugin/.claude-plugin/plugin.json`), the exact command or file, and what you expected the gate or check to do.
