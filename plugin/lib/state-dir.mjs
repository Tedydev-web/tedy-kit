import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

export const xdgDir = (value, fallback) => join(value && isAbsolute(value) ? value : fallback, "tedy");

export const stateDir = (env = process.env) => env.TEDY_STATE_DIR ?? xdgDir(env.XDG_STATE_HOME, join(homedir(), ".local", "state"));

export const STATE_DIR = stateDir();

export const KILL_FILE = "infra-off";

export const statusBatchDir = () => join(stateDir(), "status-batches");
