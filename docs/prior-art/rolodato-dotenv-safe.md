---
name: rolodato/dotenv-safe
pinned: https://github.com/rolodato/dotenv-safe/tree/6e452c6075d5e01d993e800cbc780be47c14e07e
license: MIT
studied: 2026-11-19
channel: github
domains: infra, security
use-when: a check must tell whether an environment holds every env name the code needs
---

# rolodato/dotenv-safe

A Node loader that reads the names an app needs from the committed `.env.example` and throws at start when the environment lacks any of them. Studied for ADR 0033 because the kit needed the established contract for env names: the example file is the list, the check is by name only. It fails at run time, after a deploy, not at review.

## Evidence
- https://github.com/rolodato/dotenv-safe/blob/6e452c6075d5e01d993e800cbc780be47c14e07e/README.markdown#L4 "The names of the needed variables are read from `.env.example`, which should be commited along with your project."
- https://github.com/rolodato/dotenv-safe/blob/6e452c6075d5e01d993e800cbc780be47c14e07e/README.markdown#L81 "If any variables are missing from the environment, a [`MissingEnvVarsError`](MissingEnvVarsError.js) will be thrown, which lists the missing variables."

## Lessons
- The committed example is the contract of names an environment must hold, checked by name and never by value.
