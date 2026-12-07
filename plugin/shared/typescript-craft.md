# TypeScript Craft & Boundary Type Modeling

Load on demand when authoring or refactoring TypeScript domain models, API contracts, schemas, or complex state machines (`0` idle tokens otherwise).

## 1. Constructive Domain Modeling (Unrepresentable Invalid States)

- **Prefer discriminated unions over boolean bags:** Replace `{ loading?: boolean; error?: string; data?: T }` with `{ status: "idle" } | { status: "loading" } | { status: "error"; error: Error } | { status: "ready"; data: T }` so impossible combinations cannot compile.
- **Exhaustive handling via `never`:** Switch on every union discriminant and pass the `default` branch to an `assertNever(x: never): never` helper so adding a new variant breaks compilation at every unhandled call site.
- **Brand critical scalars at boundaries:** Distinguish `UserId`, `TenantId`, `OrderId`, `MinorUnits` (`bigint`), and `IsoUtcString` with lightweight nominal brands when passing multiple primitives of the same underlying type through money, signing, or multi-tenant functions.
- **Keep domain types immutable by default:** Mark input records, arrays, and maps `readonly` / `ReadonlyArray<T>` across module boundaries so callers cannot silently mutate shared state.

## 2. Lock Runtime Schemas to Static Types (`Schema <-> Type`)

- **One source of truth at I/O boundaries:** When the repository uses Zod, Valibot, TypeBox, or Effect Schema, define the runtime schema first and derive the TypeScript type from it (`type Payload = z.infer<typeof PayloadSchema>`). Never maintain a hand-written interface beside a runtime validator for the same payload.
- **Parse at the edge, trust inside:** Validate untrusted HTTP bodies, query strings, env vars, webhook payloads, and IPC/JSON blobs once at the ingress boundary; internal domain functions accept only parsed domain types.
- **Strict object parsing:** Prefer `.strict()` / `additionalProperties: false` on write payloads so unexpected fields fail loudly instead of slipping into ORM writes.

## 3. Five-Rung Type Narrowing Ladder

Move down a rung only when every higher rung is genuinely infeasible:

| Rung | Mechanism | Allowed when |
|---|---|---|
| 1 | Discriminated union + exhaustive `switch` / control-flow narrowing | Always preferred for internal domain state and protocol variants |
| 2 | Built-in guards (`typeof`, `Array.isArray`, `instanceof`, `in`) or narrow type predicates (`x is Foo`) | Checking runtime shapes inside a single module; keep predicate bodies trivially verifiable |
| 3 | Boundary schema parse (`Schema.safeParse(raw)`) | Any external JSON, network response, DB JSONB column, `localStorage`, or env payload |
| 4 | Explicit assertion function (`assertDefined`, `assertInvariant`) throwing a diagnostic error | A non-local invariant the type system cannot express (e.g., array guaranteed non-empty after guard) |
| 5 | `as T` type assertion | Only immediately after a checked runtime condition on the same line; never `as any`, `as unknown as T`, or `@ts-ignore` to silence a type mismatch |

## 4. Boundary Hygiene

- **Explicit return types on exported functions:** Annotate exported module APIs so an accidental internal refactor cannot silently widen a public return type across callers.
- **Use `unknown`, never `any`:** Catch clauses, generic JSON helpers, and untrusted adapters start at `unknown` and narrow via Rung 2–4.
- **Check `tsconfig` strictness:** Never disable `strict`, `noImplicitAny`, `strictNullChecks`, or `noUncheckedIndexedAccess` to clear a compiler error; fix the type boundary instead.
