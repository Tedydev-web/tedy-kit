const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function isTypeOnlyEdge(edge) {
  return !edge || edge.typeOnly === true || edge.kind === "type-imports";
}

function isEagerEdge(edge) {
  if (isTypeOnlyEdge(edge)) return false;
  if (edge.deferred === true) return false;
  if (edge.kind === "dynamic-imports") return false;
  if (edge.kind && edge.kind !== "imports") return false;
  return true;
}

function isRuntimeEdge(edge) {
  if (isTypeOnlyEdge(edge)) return false;
  if (edge.kind && edge.kind !== "imports" && edge.kind !== "dynamic-imports") return false;
  return true;
}

function rotateCycleCanonical(cycle) {
  if (!cycle || cycle.length < 2) return cycle;
  const ring = cycle.slice(0, -1);
  let bestIdx = 0;
  for (let i = 1; i < ring.length; i += 1) {
    if (cmp(ring[i], ring[bestIdx]) < 0) bestIdx = i;
  }
  const rotated = [...ring.slice(bestIdx), ...ring.slice(0, bestIdx)];
  rotated.push(rotated[0]);
  return rotated;
}

function tarjanScc(nodes, adjacency) {
  const sortedNodes = [...nodes].sort(cmp);
  const indexOf = new Map(sortedNodes.map((n, i) => [n, i]));
  const disc = new Int32Array(sortedNodes.length);
  const low = new Int32Array(sortedNodes.length);
  const onStack = new Uint8Array(sortedNodes.length);
  const stack = [];
  let timer = 0;
  const components = [];

  for (let root = 0; root < sortedNodes.length; root += 1) {
    if (disc[root] !== 0) continue;
    const frames = [{ u: root, neighbors: [...(adjacency.get(sortedNodes[root]) ?? [])].sort(cmp), idx: 0 }];
    timer += 1;
    disc[root] = timer;
    low[root] = timer;
    stack.push(root);
    onStack[root] = 1;

    while (frames.length > 0) {
      const top = frames[frames.length - 1];
      if (top.idx < top.neighbors.length) {
        const nextName = top.neighbors[top.idx];
        top.idx += 1;
        const w = indexOf.get(nextName);
        if (w === undefined) continue;
        if (disc[w] === 0) {
          timer += 1;
          disc[w] = timer;
          low[w] = timer;
          stack.push(w);
          onStack[w] = 1;
          frames.push({ u: w, neighbors: [...(adjacency.get(nextName) ?? [])].sort(cmp), idx: 0 });
        } else if (onStack[w] && disc[w] < low[top.u]) {
          low[top.u] = disc[w];
        }
      } else {
        frames.pop();
        if (frames.length > 0) {
          const parent = frames[frames.length - 1];
          if (low[top.u] < low[parent.u]) low[parent.u] = low[top.u];
        }
        if (low[top.u] === disc[top.u]) {
          const comp = [];
          while (stack.length > 0) {
            const w = stack.pop();
            onStack[w] = 0;
            comp.push(sortedNodes[w]);
            if (w === top.u) break;
          }
          comp.sort(cmp);
          components.push(comp);
        }
      }
    }
  }
  return components.sort((a, b) => cmp(a[0], b[0]));
}

export function partitionSccEdges(edges, components) {
  const owner = new Map();
  for (const comp of components) {
    const key = comp[0];
    for (const node of comp) owner.set(node, key);
  }
  const byKey = new Map();
  for (const comp of components) byKey.set(comp[0], []);
  for (const edge of edges) {
    const fromKey = owner.get(edge.from);
    if (fromKey !== undefined && fromKey === owner.get(edge.to)) {
      byKey.get(fromKey).push(edge);
    }
  }
  return byKey;
}

export function indexPathEdges(edges) {
  const best = new Map();
  const sorted = [...edges].sort((a, b) => cmp(a.from, b.from) || cmp(a.to, b.to));
  for (const edge of sorted) {
    const key = `${edge.from}\0${edge.to}`;
    const prev = best.get(key);
    if (!prev || (!isEagerEdge(prev) && isEagerEdge(edge))) {
      best.set(key, edge);
    }
  }
  return best;
}

function shortestPathBfs(start, target, sortedAdj) {
  if (start === target) return [start];
  const queue = [start];
  let head = 0;
  const visited = new Set([start]);
  const parent = new Map();
  while (head < queue.length) {
    const cur = queue[head];
    head += 1;
    for (const nxt of sortedAdj.get(cur) ?? []) {
      if (nxt === target) {
        const path = [target];
        let step = cur;
        while (step !== start) {
          path.push(step);
          step = parent.get(step);
        }
        path.push(start);
        path.reverse();
        return path;
      }
      if (!visited.has(nxt)) {
        visited.add(nxt);
        parent.set(nxt, cur);
        queue.push(nxt);
      }
    }
  }
  return null;
}

export function shortestDirectedCycle(nodes, edges = [], { includeDeferred = false } = {}) {
  const nodeSet = new Set(nodes);
  const sortedNodes = [...nodeSet].sort(cmp);
  if (!sortedNodes.length) return null;
  const rawList = Array.isArray(edges) ? edges : (edges?.moduleEdges ?? []);
  const filtered = rawList.filter((e) => (includeDeferred ? isRuntimeEdge(e) : isEagerEdge(e)));
  const adj = new Map(sortedNodes.map((n) => [n, new Set()]));
  for (const edge of indexPathEdges(filtered).values()) {
    if (nodeSet.has(edge.from) && nodeSet.has(edge.to)) {
      adj.get(edge.from).add(edge.to);
    }
  }
  const sortedAdj = new Map([...adj.entries()].map(([k, v]) => [k, [...v].sort(cmp)]));
  for (const node of sortedNodes) {
    if (sortedAdj.get(node)?.includes(node)) return [node, node];
  }
  let best = null;
  for (const start of sortedNodes) {
    const queue = [start];
    let head = 0;
    const parent = new Map();
    const visited = new Set();
    let found = null;
    while (head < queue.length && !found) {
      const cur = queue[head];
      head += 1;
      for (const nxt of sortedAdj.get(cur) ?? []) {
        if (nxt === start) {
          const path = [start];
          let step = cur;
          while (step !== start) {
            path.push(step);
            step = parent.get(step);
          }
          path.push(start);
          path.reverse();
          found = path;
          break;
        }
        if (!visited.has(nxt)) {
          visited.add(nxt);
          parent.set(nxt, cur);
          queue.push(nxt);
        }
      }
    }
    if (found && (!best || found.length < best.length || (found.length === best.length && cmp(found.join("\0"), best.join("\0")) < 0))) {
      best = found;
    }
  }
  return best;
}

function shortestDeferredCycle(nodes, compEdges) {
  const nodeSet = new Set(nodes);
  const sortedNodes = [...nodeSet].sort(cmp);
  const adj = new Map(sortedNodes.map((n) => [n, new Set()]));
  const deferredEdges = [];
  for (const edge of compEdges) {
    if (!isRuntimeEdge(edge) || !nodeSet.has(edge.from) || !nodeSet.has(edge.to)) continue;
    adj.get(edge.from).add(edge.to);
    if (!isEagerEdge(edge)) deferredEdges.push(edge);
  }
  const sortedAdj = new Map([...adj.entries()].map(([k, v]) => [k, [...v].sort(cmp)]));
  deferredEdges.sort((a, b) => cmp(a.from, b.from) || cmp(a.to, b.to));
  let best = null;
  for (const edge of deferredEdges) {
    const candidate =
      edge.from === edge.to
        ? [edge.from, edge.from]
        : (() => {
            const back = shortestPathBfs(edge.to, edge.from, sortedAdj);
            return back ? rotateCycleCanonical([edge.from, ...back]) : null;
          })();
    if (candidate && (!best || candidate.length < best.length || (candidate.length === best.length && cmp(candidate.join("\0"), best.join("\0")) < 0))) {
      best = candidate;
    }
  }
  return best ?? shortestDirectedCycle(nodes, compEdges, { includeDeferred: true });
}

function reachesWithoutNode(start, target, forbidden, adj) {
  if (start === forbidden) return null;
  if (start === target) return [start];
  const queue = [start];
  let head = 0;
  const visited = new Set([start, forbidden]);
  const parent = new Map();
  while (head < queue.length) {
    const cur = queue[head];
    head += 1;
    for (const nxt of adj.get(cur) ?? []) {
      if (nxt === target) {
        const path = [target];
        let step = cur;
        while (step !== start) {
          path.push(step);
          step = parent.get(step);
        }
        path.push(start);
        path.reverse();
        return path;
      }
      if (!visited.has(nxt)) {
        visited.add(nxt);
        parent.set(nxt, cur);
        queue.push(nxt);
      }
    }
  }
  return null;
}

export function findPartialInitCandidates(edges, moduleBindings = {}) {
  const eagerEdges = edges.filter(isEagerEdge);
  const eagerAdj = new Map();
  for (const e of eagerEdges) {
    if (!eagerAdj.has(e.from)) eagerAdj.set(e.from, new Set());
    eagerAdj.get(e.from).add(e.to);
  }
  const sortedAdj = new Map([...eagerAdj.entries()].map(([k, v]) => [k, [...v].sort(cmp)]));
  const candidates = [];
  for (const importerEdge of eagerEdges) {
    const targetMod = importerEdge.to;
    const importerMod = importerEdge.from;
    if (targetMod === importerMod) continue;
    const targetBindings = moduleBindings?.[targetMod];
    if (!targetBindings || typeof targetBindings !== "object") continue;
    const importedNames = Array.isArray(importerEdge.imports) ? importerEdge.imports : [];
    for (const sym of importedNames) {
      const boundLine = Number(targetBindings[sym]);
      if (!Number.isFinite(boundLine)) continue;
      for (const outEdge of eagerEdges) {
        if (outEdge.from !== targetMod || !Number.isFinite(outEdge.line) || outEdge.line >= boundLine) continue;
        const tail = reachesWithoutNode(outEdge.to, importerMod, targetMod, sortedAdj);
        if (tail) {
          candidates.push({
            kind: "partial-init-candidate",
            entryModule: targetMod,
            importerModule: importerMod,
            symbol: sym,
            boundAtLine: boundLine,
            exitedAtLine: outEdge.line,
            path: [targetMod, ...tail],
          });
        }
      }
    }
  }
  return candidates.sort((a, b) => cmp(a.entryModule, b.entryModule) || cmp(a.importerModule, b.importerModule) || cmp(a.symbol, b.symbol));
}

export function analyzeImportCycles(edges, { moduleBindings = {} } = {}) {
  const validEdges = (Array.isArray(edges) ? edges : []).filter((e) => e && e.from && e.to && isRuntimeEdge(e));
  const allNodes = new Set();
  const allAdj = new Map();
  const eagerAdj = new Map();
  const selfLoops = new Set();
  const eagerSelfLoops = new Set();

  for (const e of validEdges) {
    allNodes.add(e.from);
    allNodes.add(e.to);
    if (!allAdj.has(e.from)) allAdj.set(e.from, new Set());
    allAdj.get(e.from).add(e.to);
    if (e.from === e.to) selfLoops.add(e.from);
    if (isEagerEdge(e)) {
      if (!eagerAdj.has(e.from)) eagerAdj.set(e.from, new Set());
      eagerAdj.get(e.from).add(e.to);
      if (e.from === e.to) eagerSelfLoops.add(e.from);
    }
  }

  const allComponents = tarjanScc(allNodes, allAdj).filter((c) => c.length > 1 || selfLoops.has(c[0]));
  const eagerComponents = tarjanScc(allNodes, eagerAdj).filter((c) => c.length > 1 || eagerSelfLoops.has(c[0]));
  const allPartition = partitionSccEdges(validEdges, allComponents);
  const eagerEdgesOnly = validEdges.filter(isEagerEdge);
  const eagerPartition = partitionSccEdges(eagerEdgesOnly, eagerComponents);

  const eagerKeys = new Set(eagerComponents.map((c) => c.join("\0")));
  const eagerCycles = eagerComponents.map((nodes) => {
    const compEdges = eagerPartition.get(nodes[0]) ?? [];
    return {
      severity: "error",
      tier: "eager",
      nodes,
      witness: shortestDirectedCycle(nodes, compEdges),
    };
  });
  const deferredCycles = allComponents
    .filter((nodes) => !eagerKeys.has(nodes.join("\0")))
    .map((nodes) => {
      const compEdges = allPartition.get(nodes[0]) ?? [];
      return {
        severity: "warning",
        tier: "deferred",
        nodes,
        witness: shortestDeferredCycle(nodes, compEdges),
      };
    });

  return {
    ok: eagerCycles.length === 0,
    eagerCycles,
    deferredCycles,
    partialInitCandidates: findPartialInitCandidates(validEdges, moduleBindings),
  };
}

function driftEdgeTag(edge) {
  const baseKind = edge.kind || "imports";
  if (edge.typeOnly === true && baseKind !== "type-imports") return `${baseKind}:type-only`;
  if (edge.deferred === true && baseKind !== "dynamic-imports") return `${baseKind}:deferred`;
  return baseKind;
}

export function compareArchitectureDrift(baseGraph, headGraph) {
  const collect = (graph) => {
    const rawEdges = Array.isArray(graph?.moduleEdges) ? graph.moduleEdges : Array.isArray(graph?.edges) ? graph.edges : [];
    const mods = new Set();
    const edgeKeys = new Set();
    const fanInPairs = new Set();
    const fanIn = new Map();
    const edges = [];
    for (const e of rawEdges) {
      if (!e || !e.from || !e.to) continue;
      if (e.kind && e.kind !== "imports" && e.kind !== "dynamic-imports" && e.kind !== "type-imports") continue;
      mods.add(e.from);
      mods.add(e.to);
      const key = `${e.from} -> ${e.to} [${driftEdgeTag(e)}]`;
      if (!edgeKeys.has(key)) {
        edgeKeys.add(key);
        edges.push(e);
      }
      if (isRuntimeEdge(e)) {
        const pair = `${e.from}\0${e.to}`;
        if (!fanInPairs.has(pair)) {
          fanInPairs.add(pair);
          fanIn.set(e.to, (fanIn.get(e.to) ?? 0) + 1);
        }
      }
    }
    const cycles = analyzeImportCycles(edges);
    const cycleKeys = new Set([
      ...cycles.eagerCycles.map((c) => `eager:${c.nodes.join(",")}`),
      ...cycles.deferredCycles.map((c) => `deferred:${c.nodes.join(",")}`),
    ]);
    return { mods, edgeKeys, fanIn, cycleKeys };
  };

  const b = collect(baseGraph);
  const h = collect(headGraph);
  const addedModules = [...h.mods].filter((m) => !b.mods.has(m)).sort(cmp);
  const removedModules = [...b.mods].filter((m) => !h.mods.has(m)).sort(cmp);
  const addedEdges = [...h.edgeKeys].filter((k) => !b.edgeKeys.has(k)).sort(cmp);
  const removedEdges = [...b.edgeKeys].filter((k) => !h.edgeKeys.has(k)).sort(cmp);
  const newCycles = [...h.cycleKeys].filter((k) => !b.cycleKeys.has(k)).sort(cmp);
  const resolvedCycles = [...b.cycleKeys].filter((k) => !h.cycleKeys.has(k)).sort(cmp);
  const fanInRegressions = [...h.fanIn.entries()]
    .filter(([mod, count]) => count > (b.fanIn.get(mod) ?? 0))
    .map(([module, headFanIn]) => ({ module, baseFanIn: b.fanIn.get(module) ?? 0, headFanIn, delta: headFanIn - (b.fanIn.get(module) ?? 0) }))
    .sort((x, y) => y.delta - x.delta || cmp(x.module, y.module));

  return {
    hasDrift: addedModules.length > 0 || removedModules.length > 0 || addedEdges.length > 0 || removedEdges.length > 0 || newCycles.length > 0,
    addedModules,
    removedModules,
    addedEdges,
    removedEdges,
    newCycles,
    resolvedCycles,
    fanInRegressions,
  };
}
