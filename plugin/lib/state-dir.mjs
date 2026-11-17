import { homedir } from "node:os";
import { join } from "node:path";

export const stateDir = (env = process.env) => env.TEDY_STATE_DIR ?? join(homedir(), ".local", "state", "tedy");

export const STATE_DIR = stateDir();
