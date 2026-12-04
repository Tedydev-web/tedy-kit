#!/usr/bin/env node
export * from "../plugin/lib/kit-ctl.mjs";
import { pathToFileURL } from "node:url";
import { run } from "../plugin/lib/kit-ctl.mjs";
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
