// `api.path()` — one number moves a part along a track (context/plans/agent-platform/create-language.md §h C1, the block
// dated 2026-11-17, row t46-api-path). A CONVENIENCE THAT EMITS THE COMPOSITION, the same law as
// `dof`: there is no path joint type. The call writes what a model can already say by hand with
// `api.anchor()` and `api.joint()`:
//
//   · a MASTER `<name>` — a prismatic with no parts and range [0, length]: the one number;
//   · one LINK `<name>-k` per moving segment — a prismatic for a line, a revolute for an arc or a
//     pivot — chained by `parent`, the riding parts on the LAST link, each `driven` from the master
//     by a table that holds 0 before its segment, ramps across it and holds its end value after;
//   · one anchor per joint, registered by this call. A link's anchor is the track point PULLED
//     BACK through the full travel of the earlier links (rest point = G⁻¹·world point, G = the
//     product of the earlier links' end transforms), which is exact because the tables hold every
//     earlier link at its end for as long as this one moves.
//
// ⭐ Why the pull-back is right, in one line: link k's composed transform is G·L_k, and choosing
// L_k = G⁻¹·E_k·G (E_k = the segment's own motion in world space) gives G·L_k = E_k·G — the track
// so far, then this segment. Conjugating a slide or a turn by G moves its axis and its point by
// G⁻¹, which is exactly the anchor and axis written below.
//
// ⚠ SHARED, NOT MIRRORED — imported by app/cadWorker.ts and packages/engine/runner.mjs for the
// reason `jointDeclare.ts` gives: this declaration WRITES `data.joints`, so two copies would
// produce two rigs. Every joint it emits goes through `declareJoint`, so a path can never record
// a joint that `api.joint()` itself would refuse.
//
// ⚠ Dependency-free at runtime (types only, plus `.ts` siblings in app/lib): the engine imports it
// under Node's type-stripping and scripts/export-cad-engine.mjs type-erases it into the npm package.

                                           
import { declareJoint,                                } from "./jointDeclare.js";

                                     

/** One segment of a track, in order. Exactly one key per segment. */
                         
                    
                                              
                                               
                     

/** What a model's code hands `api.path()`. */
                           
                                                                             
                  
                                                                         
                                         
                                                                                       
            
                          
                                                                                    
                  
                 
 

/** One segment's span of the master, in master units. */
                                                         

/** What `api.path()` returns, so the program can drive followers from the same number. */
                                                                       

// ── Rigid transforms: p ↦ m·p + t, m row-major 3×3 ───────────────────────────
                                        
const IDENTITY        = { m: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] };
const mul = (m          , p      )       => [
  m[0] * p[0] + m[1] * p[1] + m[2] * p[2],
  m[3] * p[0] + m[4] * p[1] + m[5] * p[2],
  m[6] * p[0] + m[7] * p[1] + m[8] * p[2],
];
const mulT = (m          , p      )       => [
  m[0] * p[0] + m[3] * p[1] + m[6] * p[2],
  m[1] * p[0] + m[4] * p[1] + m[7] * p[2],
  m[2] * p[0] + m[5] * p[1] + m[8] * p[2],
];
const add = (a      , b      )       => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a      , b      )       => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a      , k        )       => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a      , b      )         => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a      , b      )       => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a      )       => scale(a, 1 / Math.hypot(a[0], a[1], a[2]));
/** a ∘ b — b acts first. */
const compose = (a       , b       )        => {
  const m = new Array(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    m[r * 3 + c] = a.m[r * 3] * b.m[c] + a.m[r * 3 + 1] * b.m[3 + c] + a.m[r * 3 + 2] * b.m[6 + c];
  }
  return { m, t: add(mul(a.m, b.t), a.t) };
};
const applyRigid = (g       , p      )       => add(mul(g.m, p), g.t);
/** g⁻¹·p for a rigid g: mᵀ·(p − t). */
const pullBack = (g       , p      )       => mulT(g.m, sub(p, g.t));
/** Rodrigues, about a unit axis, right-handed, degrees. The convention `jointBounds.ts` poses by. */
const rotation = (axis      , deg        )           => {
  const [x, y, z] = unit(axis);
  const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r), k = 1 - c;
  return [
    c + x * x * k, x * y * k - z * s, x * z * k + y * s,
    y * x * k + z * s, c + y * y * k, y * z * k - x * s,
    z * x * k - y * s, z * y * k + x * s, c + z * z * k,
  ];
};
/** A turn of `deg` about `axis` through `point`. */
const turnAbout = (axis      , point      , deg        )        => {
  const m = rotation(axis, deg);
  return { m, t: sub(point, mul(m, point)) };
};

const isVec3 = (v         )            =>
  Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number" && Number.isFinite(n));
const isPos = (n         )              => typeof n === "number" && Number.isFinite(n) && n > 0;
const isNonZero = (n         )              => typeof n === "number" && Number.isFinite(n) && n !== 0;

// ── Name ownership ───────────────────────────────────────────────────────────
// A path registers anchors and joints under names it derives (`<name>`, `<name>-1…n`). An
// api.anchor() is last-wins by design, so without this a later `api.anchor("track-2", …)` would
// silently move a link's hinge, and an earlier one would be silently replaced by the path's. Both
// directions are refused at the second declaration, naming the path. Anchors and joints that no
// path emitted keep their old rules exactly (last-wins; a duplicate joint is refused at resolve).
const PATH_OWNER = new WeakMap                ();
const ownerOf = (x                    )                     => (x ? PATH_OWNER.get(x) : undefined);
const collisionError = (kind        , id        , first                    , second                    )        => {
  const who = (owner                    , fallback        ) => (owner ? `api.path("${owner}")` : fallback);
  return new Error(
    `${who(second, `api.${kind}("${id}")`)}: the ${kind} name "${id}" is already taken by ${who(first, `api.${kind}("${id}")`)}. `
    + `A path owns the ${kind}s it registers — "<name>" for its master and "<name>-1", "<name>-2", … for its links — so nothing else may reuse those names. Rename one of the two.`,
  );
};

/** The anchor collector a build hands `buildApi`: last-wins as before, except that a name a path
 *  registered (or is about to register) cannot be shared. */
export const collectAnchorInto = (map                          ) => (a             )       => {
  const prev = map.get(a.name);
  if (prev && (ownerOf(prev) || ownerOf(a))) throw collisionError("anchor", a.name, ownerOf(prev), ownerOf(a));
  map.set(a.name, a);
};

/** The joint collector a build hands `buildApi`: appends as before, except that a name a path
 *  emitted (or is about to emit) is refused here, naming the path, rather than at resolve time as
 *  an unexplained "declared twice". */
export const collectJointInto = (list             ) => (d           )       => {
  const prev = list.find((x) => x.name === d.name);
  if (prev && (ownerOf(prev) || ownerOf(d))) throw collisionError("joint", d.name, ownerOf(prev), ownerOf(d));
  list.push(d);
};

const describe = (seg         )         => {
  try { return JSON.stringify(seg); } catch { return String(seg); }
};

/** The track math, pure: every joint and anchor a path emits, plus its stations. Exported so a
 *  test can read the arithmetic without a build. Throws on a malformed spec, naming the segment. */
export function planPath(name        , spec          )   
                         
                                              
                     
  {
  const where = `api.path("${name}")`;
  if (!name || typeof name !== "string") throw new Error("api.path(name, spec): name must be a non-empty string");
  if (!spec || typeof spec !== "object" || Array.isArray(spec))
    throw new Error(`${where}: the second argument must be { parts, start: { origin, heading }, segments, up?, parent?, label? }`);
  if (!Array.isArray(spec.parts) || !spec.parts.length || spec.parts.some((p) => typeof p !== "string" || !p))
    throw new Error(`${where}: parts must name at least one build part — the names this model's own main() returns. They ride on the path.`);
  const start = spec.start;
  if (!start || typeof start !== "object" || !isVec3(start.origin) || !isVec3(start.heading))
    throw new Error(`${where}: start must be { origin: [x, y, z], heading: [x, y, z] } — where the track begins and which way it points`);
  const up = spec.up === undefined ? ([0, 0, 1]        ) : spec.up;
  if (!isVec3(up) || Math.hypot(...up) < 1e-9)
    throw new Error(`${where}: up must be a non-zero [x, y, z] — the one axis every arc and pivot turns about (default [0, 0, 1])`);
  if (Math.hypot(...start.heading) < 1e-9) throw new Error(`${where}: start.heading has zero length — it must point along the track`);
  const upN = unit(up);
  if (Math.abs(dot(unit(start.heading), upN)) > 1e-6)
    throw new Error(
      `${where}: start.heading ${JSON.stringify(start.heading)} is not perpendicular to up ${JSON.stringify(up)}. `
      + `A path is planar in v1: it runs in the plane whose normal is up, and every arc turns about up.`,
    );
  if (spec.label !== undefined && typeof spec.label !== "string") throw new Error(`${where}: label must be a string when given`);
  if (!Array.isArray(spec.segments) || !spec.segments.length)
    throw new Error(`${where}: segments is empty — give at least one of { line: mm }, { arc: { radius, angle } }, { pivot: { angle, units } }, { wait: units }`);

  // ── Validate every segment first, so a bad one late in the list is named before anything is emitted.
  const KINDS = ["line", "arc", "pivot", "wait"];
  spec.segments.forEach((seg, i) => {
    const at = `${where}: segments[${i}] ${describe(seg)}`;
    if (!seg || typeof seg !== "object" || Array.isArray(seg))
      throw new Error(`${at} — a segment must be an object with one key: line, arc, pivot or wait`);
    const keys = Object.keys(seg);
    if (keys.length !== 1 || !KINDS.includes(keys[0]))
      throw new Error(`${at} — a segment has exactly one key, one of line, arc, pivot or wait (got ${keys.length ? keys.join(", ") : "none"})`);
    const s = seg                       ;
    if ("line" in s && !isPos(s.line)) throw new Error(`${at} — line must be a positive length in mm`);
    if ("wait" in s && !isPos(s.wait)) throw new Error(`${at} — wait must be a positive number of master units`);
    if ("arc" in s) {
      const a = s.arc;
      if (!a || typeof a !== "object" || !isPos(a.radius) || !isNonZero(a.angle))
        throw new Error(`${at} — arc must be { radius, angle }: a positive radius in mm and a non-zero angle in degrees (positive turns left about up)`);
    }
    if ("pivot" in s) {
      const p = s.pivot;
      if (!p || typeof p !== "object" || !isNonZero(p.angle) || !isPos(p.units))
        throw new Error(`${at} — pivot must be { angle, units }: a non-zero angle in degrees and the positive number of master units the turn spans`);
    }
  });
  if (spec.segments.every((seg) => "wait" in (seg          )))
    throw new Error(`${where}: the path has zero length — every segment is a wait, so the rider never moves. Add a line, an arc or a pivot.`);

  // ── Walk the track.
  const base = spec.label ?? name;
  let P       = [start.origin[0], start.origin[1], start.origin[2]];
  let h       = unit(start.heading);
  let G        = IDENTITY;
  let s = 0;
  const stations                = [];
  const links                                                           = [];
  for (const raw of spec.segments) {
    const seg = raw                       ;
    let units        ;
    let move                                                                                                          = null;
    if ("line" in seg) {
      units = seg.line;
      move = { type: "prismatic", point: P, axis: h, end: seg.line, E: { m: IDENTITY.m.slice(), t: scale(h, seg.line) }, kind: `line ${seg.line}` };
    } else if ("arc" in seg) {
      const { radius, angle } = seg.arc;
      const sign = Math.sign(angle);
      const centre = add(P, scale(unit(cross(upN, h)), sign * radius));
      units = (radius * Math.abs(angle) * Math.PI) / 180;
      move = { type: "revolute", point: centre, axis: scale(upN, sign), end: Math.abs(angle), E: turnAbout(upN, centre, angle), kind: `arc r${radius} ${angle}°` };
    } else if ("pivot" in seg) {
      const { angle } = seg.pivot;
      units = seg.pivot.units;
      move = { type: "revolute", point: P, axis: scale(upN, Math.sign(angle)), end: Math.abs(angle), E: turnAbout(upN, P, angle), kind: `pivot ${angle}°` };
    } else {
      units = seg.wait;
    }
    const station = { from: s, to: s + units };
    stations.push(station);
    s += units;
    if (!move) continue;
    const k = links.length + 1;
    const id = `${name}-${k}`;
    // Pulled back through the earlier links at their ends (G), the header's conjugation.
    const axis = mulT(G.m, move.axis);
    const anchor              = { name: id, origin: pullBack(G, move.point), axis };
    links.push({
      name: id,
      anchor,
      spec: {
        type: move.type,
        parts: [],
        anchor: id,
        axis,
        range: [0, move.end],
        label: `${base} ${k} (${move.kind})`,
        ...(k === 1 ? (spec.parent !== undefined ? { parent: spec.parent } : {}) : { parent: `${name}-${k - 1}` }),
        driven: { source: name, table: [[station.from, 0], [station.to, move.end]] },
      },
    });
    G = compose(move.E, G);
    P = applyRigid(move.E, P);
    h = unit(mul(move.E.m, h));
  }
  links[links.length - 1].spec.parts = [...spec.parts];

  const length = s;
  const master              = { name, origin: [start.origin[0], start.origin[1], start.origin[2]], axis: unit(start.heading) };
  return {
    anchors: [master, ...links.map((l) => l.anchor)],
    joints: [
      { name, spec: { type: "prismatic", parts: [], anchor: name, axis: master.axis, range: [0, length], label: base } },
      ...links.map((l) => ({ name: l.name, spec: l.spec })),
    ],
    result: { length, stations },
  };
}

/** `api.path(name, spec)` — bound in both buildApi mirrors as
 *  `declarePath.bind(null, collectAnchor, collectJoint)`, OUTSIDE the object literal for the
 *  reason `declareJoint` is (scripts/lib/apiKeys.mjs reads that literal's keys). Every joint goes
 *  through `declareJoint`, so its shape rules are the ones `api.joint()` applies. */
export const declarePath = (
  collectAnchor                                        ,
  collectJoint                                      ,
  name        ,
  spec          ,
)             => {
  const plan = planPath(name, spec);
  for (const a of plan.anchors) {
    PATH_OWNER.set(a, name);
    collectAnchor?.(a);
  }
  for (const j of plan.joints) {
    declareJoint((d) => { PATH_OWNER.set(d, name); collectJoint?.(d); }, j.name, j.spec);
  }
  return { length: plan.result.length, stations: plan.result.stations.map((st) => ({ ...st })) };
};
