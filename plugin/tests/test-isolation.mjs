import { join } from "node:path";
import { tempDir } from "./temp-dir-for-tests.mjs";

const scratch = tempDir("tedy-test-env-");

Object.assign(process.env, {
  HOME: join(scratch, "home"),
  TEDY_PROFILE_DIR: join(scratch, "profile"),
  TEDY_STATE_DIR: join(scratch, "state"),
  TEDY_CLAUDE_SETTINGS: join(scratch, "settings.json"),
  TEDY_RELEASE_DIR: join(scratch, "release"),
  TEDY_CLAUDE_MD: join(scratch, "CLAUDE.md"),
  TEDY_KNOWN_MARKETPLACES: join(scratch, "known_marketplaces.json"),
  TEDY_INSTALLED_PLUGINS: join(scratch, "installed_plugins.json"),
  TEDY_GEMINI_DIR: join(scratch, "gemini"),
  TEDY_T3_PROVIDERS_DIR: join(scratch, "t3-providers"),
});
delete process.env.CLAUDE_PROJECT_DIR;

export const HOST_SESSION_MARKERS = [
  "CLAUDECODE",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_ENV_FILE",
  "CLAUDE_PLUGIN_ROOT",
  "CLAUDE_CONFIG_DIR",
  "DBUS_SESSION_BUS_ADDRESS",
  "T3CODE_THREAD_ID",
  "T3CODE_HOME",
  "ANTIGRAVITY_CONVERSATION_ID",
  "ANTIGRAVITY_CONFIG_DIR",
  "ANTIGRAVITY_APP_DATA_DIR",
  "GEMINI_HOME",
  "GEMINI_CLI_HOME",
  "TEDY_SESSION_ID",
];
const PLACES_BESIDE_HOME = [
  "CODEX_HOME",
  "OP_SYNC_DIR",
  "TEDY_CLAUDE_PROJECTS_DIR",
  "TEDY_CODEX_DIR",
  "TEDY_DEV_DIR",
  "TEDY_GEMINI_MD",
  "TEDY_RUNTIME_POOLS",
  "TEDY_SHARED_CORE",
  "TEDY_T3_SETTINGS",
  "TEDY_TRANSCRIPTS_DIR",
  "USERPROFILE",
  "XDG_CONFIG_HOME",
  "XDG_RUNTIME_DIR",
  "XDG_STATE_HOME",
];
for (const name of [...HOST_SESSION_MARKERS, ...PLACES_BESIDE_HOME]) delete process.env[name];
