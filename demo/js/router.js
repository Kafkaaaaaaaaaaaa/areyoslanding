// Unified multi-floor routing graph engine (Dijkstra with polyline segment lengths & step-free filter)

export function getEdgePoints(edge, nodeMap, fromNodeId = edge.from) {
  const nFrom = nodeMap.get(edge.from);
  const nTo = nodeMap.get(edge.to);
  if (!nFrom || !nTo) return [];
  const wps = Array.isArray(edge.waypoints) ? edge.waypoints : [];
  const pts = [{ x: nFrom.x, y: nFrom.y }, ...wps.map((p) => ({ x: p.x, y: p.y })), { x: nTo.x, y: nTo.y }];
  return fromNodeId === edge.from ? pts : pts.reverse();
}

export function polylineLength(pts) {
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  return total;
}

export function edgeWeight(edge, nodeMap) {
  if (edge.mode === "lift" || edge.mode === "stairs") {
    return Number(edge.extraCost || (edge.mode === "lift" ? 120 : 140));
  }
  const pts = getEdgePoints(edge, nodeMap, edge.from);
  return polylineLength(pts) + Number(edge.extraCost || 0);
}

export function buildAdjacency(venue, { stepFree = false } = {}) {
  const nodeMap = new Map(venue.nodes.map((n) => [n.id, n]));
  const adj = new Map(venue.nodes.map((n) => [n.id, []]));
  for (const edge of venue.edges) {
    if (stepFree && edge.mode === "stairs") continue;
    if (!nodeMap.has(edge.from) || !nodeMap.has(edge.to)) continue;
    const w = edgeWeight(edge, nodeMap);
    adj.get(edge.from).push({ to: edge.to, edge, weight: w });
    adj.get(edge.to).push({ to: edge.from, edge, weight: w });
  }
  return { nodeMap, adj };
}

export function findRoute(venue, startId, endId, { stepFree = false } = {}) {
  if (!venue || !startId || !endId) return null;
  if (startId === endId) return null;

  const { nodeMap, adj } = buildAdjacency(venue, { stepFree });
  if (!nodeMap.has(startId) || !nodeMap.has(endId)) return null;

  // Dijkstra across all 3 floors simultaneously (single shared graph)
  const dist = new Map();
  const prev = new Map();
  const visited = new Set();

  for (const n of venue.nodes) dist.set(n.id, Infinity);
  dist.set(startId, 0);

  while (true) {
    let cur = null;
    let best = Infinity;
    for (const [id, d] of dist.entries()) {
      if (!visited.has(id) && d < best) {
        best = d;
        cur = id;
      }
    }
    if (cur === null || best === Infinity) break;
    if (cur === endId) break;
    visited.add(cur);

    for (const nbr of adj.get(cur) || []) {
      if (visited.has(nbr.to)) continue;
      const alt = best + nbr.weight;
      if (alt < dist.get(nbr.to)) {
        dist.set(nbr.to, alt);
        prev.set(nbr.to, { nodeId: cur, edge: nbr.edge });
      }
    }
  }

  if (!prev.has(endId)) {
    return null;
  }

  // Reconstruct node + edge path
  const nodeIds = [];
  const edgeSteps = [];
  let cursor = endId;
  while (cursor !== startId) {
    nodeIds.push(cursor);
    const p = prev.get(cursor);
    edgeSteps.push({ from: p.nodeId, to: cursor, edge: p.edge });
    cursor = p.nodeId;
  }
  nodeIds.push(startId);
  nodeIds.reverse();
  edgeSteps.reverse();

  const legs = splitIntoFloorLegs(venue, nodeMap, nodeIds, edgeSteps);
  const floorChanges = legs.length - 1;
  const usesStairs = edgeSteps.some((s) => s.edge.mode === "stairs");
  const usesLift = edgeSteps.some((s) => s.edge.mode === "lift");

  // Rough walking estimate (floor units ~ 0.08m each; calm indoor walking ~ 1.2 m/s)
  let walkUnits = 0;
  for (const s of edgeSteps) {
    if (s.edge.mode === "walk") {
      walkUnits += polylineLength(getEdgePoints(s.edge, nodeMap, s.from));
    }
  }
  const approxMeters = Math.max(5, Math.round(walkUnits * 0.08));
  const approxMins = Math.max(1, Math.ceil((approxMeters / 72) + floorChanges * 0.6));

  return {
    venueId: venue.id,
    startId,
    endId,
    stepFree,
    totalCost: dist.get(endId),
    approxMeters,
    approxMins,
    floorChanges,
    usesStairs,
    usesLift,
    nodeIds,
    edgeSteps,
    legs,
  };
}

function turnPhrase(p0, p1, p2) {
  const v1x = p1.x - p0.x;
  const v1y = p1.y - p0.y;
  const v2x = p2.x - p1.x;
  const v2y = p2.y - p1.y;
  const l1 = Math.hypot(v1x, v1y);
  const l2 = Math.hypot(v2x, v2y);
  if (l1 < 5 || l2 < 5) return null;
  const dot = (v1x * v2x + v1y * v2y) / (l1 * l2);
  const cross = (v1x * v2y - v1y * v2x) / (l1 * l2);
  // Note: SVG y grows downward, so positive cross = clockwise = RIGHT turn visually
  if (dot > 0.88) return null;
  if (cross > 0.35) return "Turn right";
  if (cross < -0.35) return "Turn left";
  return null;
}

function compressTurnInstructions(pts, startNode, endNode, floorName) {
  const clean = [];
  for (const p of pts) {
    if (clean.length === 0 || Math.hypot(p.x - clean[clean.length - 1].x, p.y - clean[clean.length - 1].y) > 2) {
      clean.push(p);
    }
  }
  const instructions = [];
  if (clean.length >= 2) {
    const startLabel = startNode.type === "corridor" ? `${floorName} corridor` : startNode.name;
    instructions.push(`Start at ${startLabel}.`);
  }
  let turnCount = 0;
  for (let i = 1; i < clean.length - 1; i++) {
    const phrase = turnPhrase(clean[i - 1], clean[i], clean[i + 1]);
    if (phrase) {
      turnCount++;
      const distNext = Math.round(Math.hypot(clean[i + 1].x - clean[i].x, clean[i + 1].y - clean[i].y) * 0.08);
      if (distNext >= 4) {
        instructions.push(`${phrase} and continue straight (~${distNext} m).`);
      } else {
        instructions.push(`${phrase} into the next corridor.`);
      }
    }
  }
  if (turnCount === 0 && clean.length >= 2) {
    instructions.push("Walk straight along the marked path.");
  }
  if (endNode) {
    if (endNode.type === "lift" || endNode.type === "stairs") {
      instructions.push(`Head into ${endNode.name}.`);
    } else {
      instructions.push(`Arrive at ${endNode.name}.`);
    }
  }
  return instructions;
}

function splitIntoFloorLegs(venue, nodeMap, nodeIds, edgeSteps) {
  const floorMap = new Map(venue.floors.map((f) => [f.id, f]));
  const legs = [];
  let curLeg = null;

  for (let i = 0; i < edgeSteps.length; i++) {
    const step = edgeSteps[i];
    const nFrom = nodeMap.get(step.from);
    const nTo = nodeMap.get(step.to);
    const fFrom = floorMap.get(nFrom.floorId);
    const fTo = floorMap.get(nTo.floorId);

    if (step.edge.mode === "lift" || step.edge.mode === "stairs" || nFrom.floorId !== nTo.floorId) {
      // Collapse consecutive same-mode vertical hops (e.g. Lift F0 -> F1 -> F2 becomes ONE direct step to F2!)
      const mode = step.edge.mode;
      let j = i;
      let finalTo = nTo;
      while (j + 1 < edgeSteps.length) {
        const nxt = edgeSteps[j + 1];
        const nxtTo = nodeMap.get(nxt.to);
        if (nxt.edge.mode === mode && nxtTo.floorId !== nodeMap.get(nxt.from).floorId) {
          j++;
          finalTo = nxtTo;
        } else {
          break;
        }
      }
      const fFinalTo = floorMap.get(finalTo.floorId);

      // Finish current leg with manual floor-switch transition
      if (!curLeg) {
        curLeg = {
          floorId: fFrom.id,
          floorLevel: fFrom.level,
          floorName: fFrom.name,
          shortName: fFrom.shortName || fFrom.name,
          startNodeId: nFrom.id,
          endNodeId: nFrom.id,
          segments: [],
          polyline: [{ x: nFrom.x, y: nFrom.y }],
          transition: null,
          steps: [`You are at ${nFrom.name}.`],
        };
        legs.push(curLeg);
      }
      const direction = fFinalTo.level > fFrom.level ? "up" : "down";
      const modeWord = mode === "lift" ? "lift" : "stairs";
      curLeg.transition = {
        mode,
        direction,
        fromFloorId: fFrom.id,
        targetFloorId: fFinalTo.id,
        targetFloorLevel: fFinalTo.level,
        targetFloorName: fFinalTo.name,
        targetShortName: fFinalTo.shortName || fFinalTo.name,
        connectorName: nFrom.name,
        instruction: `Take the ${modeWord} ${direction} to ${fFinalTo.name}.`,
      };
      curLeg.steps.push(`Take the ${modeWord} ${direction} to ${fFinalTo.name}.`);
      curLeg = null;
      i = j; // skip collapsed intermediate floors
      continue;
    }

    if (!curLeg || curLeg.floorId !== fFrom.id) {
      curLeg = {
        floorId: fFrom.id,
        floorLevel: fFrom.level,
        floorName: fFrom.name,
        shortName: fFrom.shortName || fFrom.name,
        startNodeId: nFrom.id,
        endNodeId: nTo.id,
        segments: [],
        polyline: [],
        transition: null,
        steps: [],
      };
      legs.push(curLeg);
    }

    const pts = getEdgePoints(step.edge, nodeMap, step.from);
    curLeg.segments.push({ edgeId: step.edge.id, mode: step.edge.mode, pts });
    if (curLeg.polyline.length === 0) {
      curLeg.polyline.push(...pts);
    } else {
      curLeg.polyline.push(...pts.slice(1));
    }
    curLeg.endNodeId = nTo.id;
  }

  // Handle single-floor edge case if destination arrived directly after vertical connector
  const finalNode = nodeMap.get(nodeIds[nodeIds.length - 1]);
  if (!curLeg && finalNode) {
    const fFinal = floorMap.get(finalNode.floorId);
    legs.push({
      floorId: fFinal.id,
      floorLevel: fFinal.level,
      floorName: fFinal.name,
      shortName: fFinal.shortName || fFinal.name,
      startNodeId: finalNode.id,
      endNodeId: finalNode.id,
      segments: [],
      polyline: [{ x: finalNode.x, y: finalNode.y }],
      transition: null,
      steps: [`Arrive at ${finalNode.name}.`],
    });
  }

  // Build crisp written step-by-step instructions per leg
  for (const leg of legs) {
    if (leg.polyline.length >= 2) {
      const sNode = nodeMap.get(leg.startNodeId);
      const eNode = nodeMap.get(leg.endNodeId);
      const walkSteps = compressTurnInstructions(leg.polyline, sNode, eNode, leg.floorName);
      if (leg.transition) {
        // Keep floor-change instruction as the final action of the leg
        leg.steps = [...walkSteps, leg.transition.instruction];
      } else {
        leg.steps = walkSteps;
      }
    }
  }

  return legs;
}

export function analyzeGraph(venue) {
  const nodeMap = new Map(venue.nodes.map((n) => [n.id, n]));
  const searchable = venue.nodes.filter((n) => n.searchable);
  const startNode =
    venue.nodes.find((n) => n.slug === "main-entrance") ||
    venue.nodes.find((n) => n.type === "entrance") ||
    searchable[0];

  const unreachable = [];
  const stepFreeUnreachable = [];
  if (startNode) {
    for (const target of searchable) {
      if (target.id === startNode.id) continue;
      if (!findRoute(venue, startNode.id, target.id, { stepFree: false })) {
        unreachable.push(target);
      }
      if (!findRoute(venue, startNode.id, target.id, { stepFree: true })) {
        stepFreeUnreachable.push(target);
      }
    }
  }

  // Connectors missing cross-floor links
  const unlinkedConnectors = [];
  for (const n of venue.nodes) {
    if (n.type !== "lift" && n.type !== "stairs") continue;
    const hasLink = venue.edges.some((e) => {
      if (e.from !== n.id && e.to !== n.id) return false;
      const otherId = e.from === n.id ? e.to : e.from;
      const other = nodeMap.get(otherId);
      return other && other.floorId !== n.floorId;
    });
    if (!hasLink) unlinkedConnectors.push(n);
  }

  // Duplicate QR slugs
  const slugCount = new Map();
  for (const n of venue.nodes) {
    if (!n.slug) continue;
    slugCount.set(n.slug, (slugCount.get(n.slug) || 0) + 1);
  }
  const duplicateSlugs = [...slugCount.entries()].filter(([, c]) => c > 1).map(([s]) => s);

  return {
    startNodeId: startNode?.id || null,
    totalNodes: venue.nodes.length,
    searchableNodes: searchable.length,
    totalEdges: venue.edges.length,
    unreachable,
    stepFreeUnreachable,
    unlinkedConnectors,
    duplicateSlugs,
  };
}
