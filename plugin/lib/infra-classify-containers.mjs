const table = (rows) => new Map(Object.entries(rows).flatMap(([cls, verbs]) => verbs.split(" ").map((verb) => [verb, cls])));

const DOCKER_VALUE_FLAGS = new Set(["-H", "--host", "-c", "--context", "--config", "-l", "--log-level", "--tlscacert", "--tlscert", "--tlskey"]);
const COMPOSE_VALUE_FLAGS = new Set(["-f", "--file", "-p", "--project-name", "--project-directory", "--env-file", "--profile", "--ansi", "--progress", "--parallel"]);
const KUBECTL_VALUE_FLAGS = new Set(["--context", "--kubeconfig", "-n", "--namespace", "--cluster", "--user", "-s", "--server", "--as", "--as-group", "--request-timeout", "-o", "--output", "-l", "--selector", "-f", "--filename", "-c", "--container", "--token"]);

const DOCKER = table({
  R0: "ps images version info top port history diff search stats wait help",
  R1: "inspect logs save export",
  M: "run start stop restart pull push create kill pause unpause rename update build tag commit load import login logout exec cp attach",
  D: "rm rmi",
});

const MANAGEMENT = {
  container: table({ R0: "ls list ps top port diff stats wait", R1: "inspect logs export", D: "rm prune" }),
  image: table({ R0: "ls list history", R1: "inspect save", M: "pull push build tag load import", D: "rm prune" }),
  network: table({ R0: "ls list inspect", M: "create connect disconnect", D: "rm prune" }),
  volume: table({ R0: "ls list inspect", M: "create update", D: "rm prune" }),
  service: table({ R0: "ls list ps", R1: "inspect logs", M: "create update scale rollback", D: "rm" }),
  stack: table({ R0: "ls list ps services", R1: "config", M: "deploy up", D: "rm" }),
  secret: table({ R0: "ls list inspect", P: "create", D: "rm" }),
  config: table({ R0: "ls list", R1: "inspect", M: "create", D: "rm" }),
  node: table({ R0: "ls list ps inspect", M: "update promote demote", D: "rm" }),
  swarm: table({ R1: "unlock-key join-token", M: "init join leave update ca unlock" }),
  system: table({ R0: "df info events", D: "prune" }),
  context: table({ R0: "ls list show inspect", M: "use create update import export", D: "rm" }),
  buildx: table({ R0: "ls inspect version du", M: "build bake create use stop", D: "prune rm" }),
  builder: table({ R0: "ls inspect", M: "build", D: "prune" }),
};

const COMPOSE = table({
  R0: "ps ls images version top port events",
  R1: "config logs",
  M: "up pull build push create start stop restart pause unpause kill run exec cp scale watch attach wait",
  D: "rm",
});

const KUBECTL = table({
  R0: "get describe top api-resources api-versions version cluster-info explain diff wait events",
  R1: "logs exec cp port-forward attach proxy",
  M: "apply create patch edit scale set label annotate cordon uncordon taint autoscale expose run replace certificate",
  D: "delete drain",
});

function split(args, valueFlags) {
  const flags = new Map();
  const positional = [];
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    if (!token.startsWith("-") || token === "-") {
      positional.push(token);
      continue;
    }
    const [name, inline] = token.includes("=") ? [token.slice(0, token.indexOf("=")), token.slice(token.indexOf("=") + 1)] : [token, undefined];
    if (valueFlags.has(name) && inline === undefined) {
      flags.set(name, args[index + 1] ?? "");
      index += 1;
    } else flags.set(name, inline ?? true);
  }
  return { flags, positional };
}

const firstPositional = (args, valueFlags) => {
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    if (!token.startsWith("-")) return index;
    if (valueFlags.has(token)) index += 1;
  }
  return args.length;
};

export function dockerTarget(value) {
  if (typeof value !== "string" || !value) return null;
  const ssh = value.match(/^ssh:\/\/(?:[^@/]+@)?([^:/]+)/);
  if (ssh) return { kind: "host", name: ssh[1] };
  if (/^(?:unix|npipe):\/\//.test(value)) return { kind: "local" };
  return { kind: "host", name: value.replace(/^\w+:\/\//, "").replace(/[:/].*$/, "") };
}

function composeClass(args, base) {
  const at = firstPositional(args, COMPOSE_VALUE_FLAGS);
  const verb = args[at];
  const { flags } = split(args.slice(at + 1), new Set());
  const verdict = (cls, why, extra = {}) => ({ ...base, tool: "compose", cls, why, verb, ...extra });
  if (verb === undefined) return verdict("P", "compose with no subcommand");
  if (args.slice(0, at).includes("--dry-run")) return verdict("R0", `compose ${verb} --dry-run changes nothing`);
  if (verb === "down") return flags.has("-v") || flags.has("--volumes") ? verdict("D", "compose down -v deletes volumes") : verdict("M", "compose down stops and removes the containers");
  if (verb === "up") return verdict("P", "compose up deploys", { deploy: true });
  const cls = COMPOSE.get(verb);
  return cls ? verdict(cls, `compose ${verb}`) : verdict("P", `compose ${verb} is a subcommand the gate does not know`);
}

export function classifyDocker(args, { env = {}, defaultTarget = null } = {}) {
  const at = firstPositional(args, DOCKER_VALUE_FLAGS);
  const { flags } = split(args.slice(0, at), DOCKER_VALUE_FLAGS);
  const host = flags.get("-H") ?? flags.get("--host") ?? env.DOCKER_HOST;
  const context = flags.get("-c") ?? flags.get("--context") ?? env.DOCKER_CONTEXT;
  const target = host ? dockerTarget(host) : context ? { kind: "context", name: context } : defaultTarget;
  const base = { tool: "docker", target };
  const verdict = (cls, why, extra = {}) => ({ ...base, cls, why, ...extra });
  const [verb, ...rest] = args.slice(at);
  if (verb === undefined) return verdict(flags.has("-v") || flags.has("--version") ? "R0" : "P", "docker with no subcommand");
  if (verb === "compose") return composeClass(rest, base);
  if (verb === "login" && rest.some((word) => word === "-p" || word.startsWith("--password=") || word === "--password")) return verdict("P", "docker login with a password in the command line", { refused: true });
  if (verb === "stack" && (rest[0] === "deploy" || rest[0] === "up")) return verdict("P", "docker stack deploy deploys", { deploy: true });
  if (verb === "service" && rest[0] === "update" && rest.some((word) => word === "--image" || word.startsWith("--image="))) return verdict("P", "docker service update --image deploys", { deploy: true });
  const sub = MANAGEMENT[verb];
  if (sub) {
    const cls = sub.get(rest.find((word) => !word.startsWith("-")) ?? "");
    return cls ? verdict(cls, `docker ${verb} ${rest[0]}`) : verdict("P", `docker ${verb} ${rest[0] ?? ""} is a subcommand the gate does not know`.trim());
  }
  if (verb === "rm" && rest.some((word) => /^-[a-z]*v/.test(word) || word === "--volumes")) return verdict("D", "docker rm -v deletes volumes");
  const cls = DOCKER.get(verb);
  return cls ? verdict(cls, `docker ${verb}`) : verdict("P", `docker ${verb} is a subcommand the gate does not know`);
}

export const classifyCompose = (args, options = {}) => composeClass(args, { tool: "compose", target: options.env?.DOCKER_HOST ? dockerTarget(options.env.DOCKER_HOST) : (options.defaultTarget ?? null) });

export function classifyKubectl(args) {
  const { flags, positional } = split(args, KUBECTL_VALUE_FLAGS);
  const context = flags.get("--context");
  const target = typeof context === "string" ? { kind: "context", name: context } : null;
  const verdict = (cls, why, extra = {}) => ({ tool: "kubectl", target, cls, why, ...extra });
  const [verb, second] = positional;
  if (flags.has("--token")) return verdict("P", "kubectl with a token in the command line", { refused: true });
  if (verb === undefined) return verdict("P", "kubectl with no subcommand");
  const dryRun = flags.get("--dry-run");
  if (dryRun === "server" || dryRun === "client" || dryRun === true) return verdict("R0", `kubectl ${verb} --dry-run changes nothing`);
  if (verb === "auth") return second === "can-i" || second === "whoami" ? verdict("R0", `kubectl auth ${second}`) : verdict("M", `kubectl auth ${second ?? ""}`.trim());
  if (verb === "rollout") return second === "status" || second === "history" ? verdict("R0", `kubectl rollout ${second}`) : verdict("M", `kubectl rollout ${second ?? ""} changes a workload`.trim());
  if (verb === "config") {
    if (["get-contexts", "current-context", "get-clusters", "get-users"].includes(second)) return verdict("R0", `kubectl config ${second}`);
    if (second === "view") return flags.has("--raw") ? verdict("R1", "kubectl config view --raw prints credentials") : verdict("R0", "kubectl config view redacts credentials");
    return verdict("M", `kubectl config ${second ?? ""} changes the ambient context`.trim());
  }
  const printsBodies = [...flags.keys()].some((flag) => /^(?:-o|--output|--template)$|^-o./.test(flag));
  const kinds = String(second ?? "").split(",").map((item) => item.split("/")[0]);
  if (verb === "get" && printsBodies && kinds.some((item) => /^(?:secrets?|all)$/.test(item))) return verdict("R1", "kubectl get secret with an output format prints secret values");
  if (verb === "replace" && flags.has("--force")) return verdict("D", "kubectl replace --force deletes and recreates");
  if (verb === "set" && second === "image") return verdict("P", "kubectl set image deploys", { deploy: true });
  const cls = KUBECTL.get(verb);
  return cls ? verdict(cls, `kubectl ${verb}`) : verdict("P", `kubectl ${verb} is a subcommand the gate does not know`);
}
