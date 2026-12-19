// Visit connected records together, following recorded links before suggested matches.
export function orbitOrder(nodes) {
  const rank = (a, b) => b.facts - a.facts || b.links.length - a.links.length;
  const ordered = [];
  const seen = new Set();
  function add(node) {
    if (!seen.has(node.id)) {
      seen.add(node.id);
      ordered.push(node);
    }
  }
  for (const start of [...nodes.values()].sort(rank)) {
    if (seen.has(start.id)) continue;
    add(start);
    for (let i = ordered.length - 1; i < ordered.length; i++) {
      const node = ordered[i];
      const peer = (e) => nodes.get(node.id === e.a ? e.b : e.a);
      const next = node.links.filter((e) => !seen.has(peer(e).id));
      next.sort((a, b) => Number(!!b.facts.length) - Number(!!a.facts.length) || rank(peer(a), peer(b)));
      for (const link of next) add(peer(link));
    }
  }
  return ordered;
}

export function orbitCapacity(width) {
  if (width >= 930) return 21;
  if (width >= 720) return 19;
  if (width >= 620) return 13;
  return width >= 325 ? 9 : 7;
}

// Keep a fixed centre and evenly spaced seats. Only the small visible group is laid out.
export function orbitLayout(group, width, height) {
  const cx = width / 2, cy = height / 2 - 9;
  const rx = cx - (width < 530 ? 38 : 52), ry = cy - 38;
  const seats = [];
  const count = group.length;
  const ring = (n, scale, offset = 0) => {
    for (let i = 0; i < n; i++) {
      const angle = (i + offset) * Math.PI * 2 / n;
      seats.push({ x: cx + Math.cos(angle) * rx * scale, y: cy + Math.sin(angle) * ry * scale });
    }
  };
  if (count === 2) {
    ring(2, Math.min(0.64, 125 / rx));
  } else {
    seats.push({ x: cx, y: cy });
    const inner = count > 13 ? 6 : count > 9 ? 4 : 0;
    const outer = count - 1 - inner;
    if (inner) ring(inner, 0.51, inner === 4 ? 0.5 : 0);
    // A spare seat near the equator avoids crowding labels on odd-sized outer rings.
    const seatsNeeded = outer > 6 ? outer + outer % 2 : outer;
    ring(seatsNeeded, count <= 5 ? 0.86 : 1, outer > 9 ? 0.5 : 0);
  }

  // Prefer nearby seats with a clear line of sight.
  const costs = seats.map((a) => seats.map((b) => {
    if (a === b) return 0;
    return Math.hypot(a.x - b.x, a.y - b.y) + (blocked(a, b, seats) ? width : 0);
  }));
  const assigned = group.map((node, i) => i);
  const index = new Map(group.map((node, i) => [node.id, i]));
  const links = group.flatMap((node, i) => node.links
    .map((e) => index.get(e.a === node.id ? e.b : e.a))
    .filter((j) => j > i)
    .map((j) => [i, j]));
  const score = () => links.reduce((sum, [a, b]) => sum + costs[assigned[a]][assigned[b]], 0);
  // Two short passes keep the centre fixed while bringing neighbours closer.
  let best = score();
  for (let pass = 0; pass < 2 && best; pass++) {
    for (let i = 1; i < count; i++) {
      for (let j = i + 1; j < count; j++) {
        [assigned[i], assigned[j]] = [assigned[j], assigned[i]];
        const value = score();
        if (value < best) best = value;
        else [assigned[i], assigned[j]] = [assigned[j], assigned[i]];
      }
    }
  }
  return new Map(group.map((node, i) => {
    const r = count < 3 ? 29 : i === 0 ? 26 : width < 530 ? 17 : 19;
    return [node.id, { ...seats[assigned[i]], r }];
  }));
}

// Project the third node onto the chord, then test the curve at that point.
function blocked(a, b, seats, offsetX = 0, offsetY = 0) {
  const dx = b.x - a.x, dy = b.y - a.y;
  return seats.some((p) => {
    const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy);
    if (t <= 0 || t >= 1) return false;
    const weight = 2 * t * (1 - t);
    return Math.hypot(p.x - a.x - t * dx - weight * offsetX, p.y - a.y - t * dy - weight * offsetY) < 33;
  });
}

// Only bend links that would otherwise appear to pass through another record.
// Keep the control point fixed during the very small movements of the endpoints.
export function orbitSegment(a, b, seats, width, height) {
  if (blocked(a, b, seats)) {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    for (const offset of [92, -92, 145, -145]) {
      const dx = (b.y - a.y) * offset / length, dy = (a.x - b.x) * offset / length;
      const x = (a.x + b.x) / 2 + dx, y = (a.y + b.y) / 2 + dy;
      if (x > 0 && y > 0 && x < width && y < height && !blocked(a, b, seats, dx, dy)) {
        return 'Q' + x + ',' + y + ' ';
      }
    }
  }
  return 'L';
}
