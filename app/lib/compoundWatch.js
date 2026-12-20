// Notices a boolean given a compound whose solids touch or overlap, so the build verdict can warn.
// It changes no shape: every `cut`, `fuse` and `intersect` still runs replicad's own method.
//
// WHY. replicad hands OCC each side of a boolean as ONE argument, and an OCC argument may not
// intersect itself. Solids of a compound that overlap, or share a face, can be lost with no error
// and a passing verdict (measured: context/reference/wasm-rules.md). Correcting the boolean was
// tried and withdrawn; that file says why.
//
// HOW. packages/engine/runner.mjs installs the watch once and opens it around each model's main().
// The record lives in this module and not on a kernel object, because the pure scoring build
// refuses a run that changed one. Guard S27 gives this file the rule id.
//
// ⚠ It compares bounding boxes, so it also fires for solids that are close but apart (two L shapes
// nested in each other). Hence a warning, and wording that says "can".

/** Boxes closer than this (mm) touch. BRepBndLib pads each box by the shape's tolerance (1e-7), so
 *  faces in contact already read as slightly overlapping; this covers float noise on top. */
const TOUCH_GAP = 1e-6;

const METHODS = ["cut", "fuse", "intersect"]         ;
                                       
/** "base" is the shape the method is called on, "tool" the shape passed to it. */
                            

/** Plain data: the geometry service serializes a build result. */
                                 
                                              
                   
                                                                              
                               
 

                                  
                               
                      
                  
 

/** The open build's record, or null outside a build. */
let open                        = null;

/** Start a fresh record. Anything left by an earlier build is dropped. */
export function openCompoundWatch()       { open = { booleans: 0, seen: {} }; }

/** End the record and return it. */
export function closeCompoundWatch()                        {
  const record = open;
  open = null;
  return record;
}

function boxOf(oc     , solid     )                  {
  const box = new oc.Bnd_Box();
  try {
    // ⚠ false = ignore any mesh on the shape: a mesh sits inside a curved face, so its box is too small.
    oc.BRepBndLib.Add(solid, box, false);
    return box.IsVoid() ? null
      : [box.GetXMin(), box.GetXMax(), box.GetYMin(), box.GetYMax(), box.GetZMin(), box.GetZMax()];
  } finally { box.delete(); }
}

/** The box of every solid in `wrapped`, at any depth. */
function solidBoxes(oc     , wrapped     )             {
  const T = oc.TopAbs_ShapeEnum;
  const boxes             = [];
  const exp = new oc.TopExp_Explorer(wrapped, T.TopAbs_SOLID, T.TopAbs_SHAPE);
  try {
    for (; exp.More(); exp.Next()) {
      const solid = exp.Current();   // a copy on this kernel, so it is ours to free
      try {
        const box = boxOf(oc, solid);
        if (box) boxes.push(box);
      } finally { solid.delete(); }
    }
  } finally { exp.delete(); }
  return boxes;
}

/** Is this a compound holding two or more solids whose boxes touch or penetrate? */
function solidsMeet(oc     , wrapped     )          {
  if (typeof wrapped?.IsNull !== "function" || wrapped.IsNull()) return false;
  if (wrapped.ShapeType() !== oc.TopAbs_ShapeEnum.TopAbs_COMPOUND) return false;
  // Swept along X, so a long row stays cheap.
  const boxes = solidBoxes(oc, wrapped).sort((a, b) => a[0] - b[0]);
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length && boxes[j][0] < boxes[i][1] + TOUCH_GAP; j++) {
      const [a, b] = [boxes[i], boxes[j]];
      if ([0, 2, 4].every((k) => Math.min(a[k + 1], b[k + 1]) - Math.max(a[k], b[k]) > -TOUCH_GAP)) return true;
    }
  }
  return false;
}

function note(record                , method        , base     , tool     )       {
  const sides         = [];
  if (solidsMeet(base.oc, base.wrapped)) sides.push("base");
  if (solidsMeet(base.oc, tool?.wrapped)) sides.push("tool");
  if (!sides.length) return;
  record.booleans++;
  for (const side of sides) record.seen[`${method} ${side}`] = (record.seen[`${method} ${side}`] ?? 0) + 1;
}

const INSTALLED = Symbol.for("axle.compoundWatch.installed");

/** Wrap `cut`, `fuse` and `intersect` on replicad's 3D shape class, once per process. The wrapper
 *  looks, then calls replicad's method with the caller's own arguments. */
export function installCompoundWatch(replicad     )       {
  const proto = replicad?._3DShape?.prototype;
  for (const m of METHODS) {
    if (typeof proto?.[m] !== "function") throw new Error(`installCompoundWatch: replicad._3DShape.prototype.${m} is not a function.`);
  }
  if (proto[INSTALLED]) return;
  let warned = false;
  for (const method of METHODS) {
    const original = proto[method];
    proto[method] = function (           ...args       ) {
      if (open) {
        try { note(open, method, this, args[0]); } catch (e) {
          // Looking must never fail a build. One line per process, so a kernel change that breaks it is seen.
          if (!warned) console.warn(`[compoundWatch] could not read a boolean's solids: ${(e       )?.message ?? e}`);
          warned = true;
        }
      }
      return original.apply(this, args);
    };
  }
  proto[INSTALLED] = true;
}

/** The build's one warning, or nothing. */
export function compoundProblems(record                                   )                    {
  if (!record?.booleans) return [];
  const n = record.booleans;
  const where = Object.entries(record.seen).map(([key, count]) => `${key} ${count}×`).join(", ");
  // ⚠ Each case has its own advice. Intersecting with each tool in turn keeps only what the tools all share,
  // and fusing a tool onto each solid of a base would leave that tool in the result several times.
  const advice = [
    record.seen["cut tool"] ? "cut with the tools one at a time, or fuse them into one shape first" : "",
    record.seen["intersect tool"] ? "fuse the tools of an intersect into one shape first" : "",
    record.seen["fuse tool"] || record.seen["fuse base"] ? "for a fuse, fuse all the solids one at a time into one shape" : "",
    record.seen["cut base"] || record.seen["intersect base"] ? "where the base of a cut or an intersect is the compound, work on each of its solids, then compound the results" : "",
  ].filter(Boolean).join("; ");
  return [{
    rule: "compound_solids_meet",
    severity: "warning",
    message: `${n} boolean${n === 1 ? " was" : "s were"} given a compound whose solids touch or overlap, judged by their bounding boxes (${where}). `
      + `The kernel can lose some of those solids without an error, so the shape may be wrong. `
      + `To be sure: ${advice}. Then check the volume.`,
  }];
}
