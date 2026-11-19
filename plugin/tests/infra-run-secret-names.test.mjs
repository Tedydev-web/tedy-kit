import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { projectSecrets, redactor } from "../lib/infra-run-secrets.mjs";

const shown = (value, key = "Value") => JSON.parse(redactor([], new Set())(projectSecrets(JSON.stringify({ Parameter: { Name: "/amplify-app/app/deploy/dev/dotenv", [key]: value } })))).Parameter[key];

test("every name of a dotenv value survives the scrub, also after a name that looks like a token or a key", () => {
  const value = ["VITE_APP_ALLOWED_HOSTS=a.example", "GITHUB_TOKEN=ghp_0123456789abcdef", "VITE_APP_LIFI_API_KEY=k-123456", "VITE_APP_OKX_SECRET_KEY=s-123456", "VITE_APP_ENV=dev"].join("\n");
  assert.deepEqual(shown(value), ["VITE_APP_ALLOWED_HOSTS=***", "GITHUB_TOKEN=***", "VITE_APP_LIFI_API_KEY=***", "VITE_APP_OKX_SECRET_KEY=***", "VITE_APP_ENV=***"]);
});

test("a JSON secret shows its keys, and a value with no names shows only its length, never the value", () => {
  assert.deepEqual(shown(JSON.stringify({ DB_PASSWORD: "1", HOST: "h" }), "SecretString"), ["DB_PASSWORD=***", "HOST=***"]);
  assert.equal(shown("opaque-secret-value"), "*** (19 characters)");
});
