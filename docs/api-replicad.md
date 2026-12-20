# Replicad API Master Reference

---

## Studio File Format

```js
const main = ({ makeBox, makeCylinder, Sketcher, draw, compoundShapes, ... }) => {
  // destructure only what you need from the first argument
  return solid; // or [{ name, shape }] or compoundShapes(parts)
};
```

**Critical:** Destructure directly from the first argument — never `const { makeBox } = replicad`.

---

## Primitive Functions

```js
makeBox([x1,y1,z1], [x2,y2,z2])              // box between two corner points — explicit, unambiguous
makeBaseBox(xLen, yLen, zLen)                  // box by dimensions: X/Y centred at origin, Z sits on Z=0 (spans [0, zLen])
makeCylinder(radius, height)                   // upright cylinder, base at Z=0, centred on X/Y origin
makeCylinder(radius, height, location, dir)    // positioned; location & dir are [x,y,z] Points
makeSphere(radius)                             // sphere centred at origin
makeEllipsoid(aLength, bLength, cLength)       // three independent radii along X/Y/Z
```

**`makeBaseBox` placement:** X and Y are centred (`[-xLen/2, xLen/2]`); Z is NOT centred — it sits on Z=0 (`[0, zLen]`). Use `makeBox` when you need fully explicit corner placement.

---

## Boolean Operations

```js
solid.fuse(other)       // union
solid.cut(tool)         // difference (subtract tool from solid)
solid.intersect(tool)   // intersection
```

---

## Transforms

```js
solid.translate(x, y, z)
solid.translateX(d) / .translateY(d) / .translateZ(d)
```

```js
// rotate: angleDeg in degrees, second arg is pivot POINT, third is axis DIRECTION
solid.rotate(angleDeg, [pivotX, pivotY, pivotZ], [axisX, axisY, axisZ])
// e.g. 45° around Y axis through origin:
solid.rotate(45, [0, 0, 0], [0, 1, 0])

solid.scale(factor, center?)
solid.mirror("XY" | "XZ" | "YZ", origin?)
```

**Common mistake:** `.rotate(90, [1,0,0])` sets the PIVOT to [1,0,0], not the axis. Always pass both pivot and axis.

---

## Modifications

```js
solid.fillet(radius, edgeFilter?)    // round edges; no filter = all edges
solid.chamfer(size, edgeFilter?)     // chamfer edges

// Hollow a solid — removes the matched face, creates walls of given thickness
solid.shell(thickness, faceFilter?)
// e.g. hollow a box removing the top face:
box.shell(wallThickness, (f) => f.inPlane("XY", boxHeight))

solid.draft(angle, faceFinder, neutralPlane)  // draft angle for moulding
solid.simplify()                               // remove redundant edges after booleans
```

**Warning:** `.shell()` is unreliable when followed by `.cut()` on the same body — can produce degenerate topology. Build hollow bodies from individual wall panels instead. See Lessons file.

---

## EdgeFinder & FaceFinder

Used as filter arguments in `.fillet()`, `.chamfer()`, `.shell()`, `.draft()`.

```js
// EdgeFinder examples
solid.fillet(3, (e) => e.inDirection("Z"))           // all Z-aligned edges
solid.fillet(3, (e) => e.inPlane("XY", 0))           // edges in bottom plane
solid.fillet(3, (e) => e.containsPoint([x,y,z]))      // edge through point
solid.fillet(3, (e) => e.ofLength(25))                // edges of exact length
solid.fillet(3, (e) => e.ofCurveType("LINE"))         // straight edges only
solid.fillet(3, (e) => e.not(f => f.inDirection("Z")))           // all except Z
solid.fillet(3, (e) => e.and([f => f.inPlane("XY",0), f => f.ofLength(l)]))
solid.fillet(3, (e) => e.either([f => f.inDirection("X"), f => f.inDirection("Y")]))

// FaceFinder examples
solid.shell(5, (f) => f.inPlane("XY", height))        // top face
solid.shell(5, (f) => f.inPlane("XZ", 0))             // front face
solid.shell(5, (f) => f.containsPoint([x,y,z]))       // face containing point
solid.shell(5, (f) => f.ofSurfaceType("PLANE"))       // planar faces only
```

### EdgeFinder methods

| Method | Notes |
|---|---|
| `.inDirection("X"\|"Y"\|"Z")` | Edges aligned to axis |
| `.inPlane(name, origin?)` | Edges lying in a named plane |
| `.parallelTo(plane)` | Edges parallel to plane |
| `.atDistance(dist, point)` | Edges at exact distance from point |
| `.withinDistance(dist, point)` | Edges within radius of point |
| `.containsPoint(point)` | Edge passes through point |
| `.ofLength(length)` | Edges of exact length |
| `.ofCurveType(type)` | `"LINE"`, `"CIRCLE"`, `"ELLIPSE"`, etc. |
| `.inBox(c1, c2)` | Within bounding box |
| `.when(fn)` | Custom boolean predicate |
| `.not(finderFn)` | Invert a filter |
| `.and([...finderFns])` | All filters must match |
| `.either([...finderFns])` | Any filter must match |

### FaceFinder methods

| Method | Notes |
|---|---|
| `.inPlane(name, origin?)` | Faces contained in plane |
| `.parallelTo(plane)` | Faces parallel to plane |
| `.ofSurfaceType(type)` | `"PLANE"`, `"CYLINDRE"`, etc. |
| `.atAngleWith(dir, angle?)` | Faces at angle to a direction |
| `.atDistance(dist, point?)` | Faces at distance from point |
| `.withinDistance(dist, point?)` | Faces within radius |
| `.containsPoint(point)` | Face contains point |
| `.inBox(c1, c2)` | Within bounding box |
| `.when(fn)` | Custom boolean predicate |
| `.not(finderFn)` | Invert a filter |
| `.and([...finderFns])` | All filters must match |
| `.either([...finderFns])` | Any filter must match |

---

## Sketcher — 2D Profiles

The right tool for any non-rectangular cross-section: arches, gables, L-profiles, wedges, etc.

```js
// Second argument is an OFFSET along the plane's normal — NOT a world coordinate:
new Sketcher("YZ", d)   // plane at world X = +d ; extrude runs +X   → X: d … d+len
new Sketcher("XY", d)   // plane at world Z = +d ; extrude runs +Z   → Z: d … d+len
new Sketcher("XZ", d)   // plane at world Y = −d ; extrude runs −Y   → Y: −d … −d−len
                        // ⚠⚠ XZ FLIPS BOTH SIGNS. To occupy y = a … b, write
                        //    new Sketcher("XZ", -b).extrude(b - a)
new Sketcher(planeObject)   // also accepts a Plane object
```

⚠⚠ **XZ IS THE ODD ONE, AND BOTH ITS SIGNS FLIP — the offset's as well as the extrusion's.**
Measured 2026-09-11 by building all three at a **non-zero** offset (`.extrude(10)` on a closed
20×20 rectangle) and reading the bounding boxes:

| plane | call | measured X | measured Y | measured Z |
|---|---|---|---|---|
| YZ | `Sketcher("YZ", 30).extrude(10)` | **30 → 40** | 0 → 20 | 0 → 20 |
| XY | `Sketcher("XY", 30).extrude(10)` | 0 → 20 | 0 → 20 | **30 → 40** |
| XZ | `Sketcher("XZ", 30).extrude(10)` | 0 → 20 | **−40 → −30** | 0 → 20 |

⭐ **Measure at a non-zero offset or you cannot see this.** At `d = 0` the offset's sign is
invisible, so the plane looks like it sits where you asked and only the extrusion direction is
wrong. The rule was written twice from an offset-0 reading and came out wrong both times.

The XZ plane's normal is negative world Y (right-handed: X × Z = −Y), so the extrusion runs
*toward the viewer's front*, and the offset walks the plane the same way. The consequence:

```js
// To occupy y = 0 … 60 — MEASURED, both forms built:
new Sketcher("XZ", -60).extrude(60)   // ✅ Y:    0 →   60
new Sketcher("XZ",  60).extrude(60)   // ✗ Y: −120 → −60   — twice the offset, wrong side
```

The same normal is why `EdgeFinder.inPlane("XZ", offset)` selects an exterior face at world
`y` with `offset = -y`.

This was documented three ways over months — the table first said `+Y`; the correction said
`−Y` but kept a positive offset in its worked example, which places the body at **twice** the
intended distance on the wrong side. Two runtime lessons said "place the sketch at the negative
of the intended far Y face" the whole time, and those lessons were right. A model built on
either wrong version is displaced by its own depth — a shift no dimension check catches,
because every part is still the correct SIZE.

### Drawing methods (all return `this`)

```js
.movePointerTo([a, b])           // move without drawing (local sketch-plane coords)
.lineTo([a, b])                  // line to absolute point
.line(da, db)                    // line by relative delta
.hLine(distance) / .hLineTo(x)
.vLine(distance) / .vLineTo(z)
.polarLine(distance, angle)
.tangentLine(distance)

// Arcs
.sagittaArcTo([x, z], sagitta)          // sagitta = bulge above chord midpoint
.threePointsArcTo([endX, endZ], [midX, midZ])
.tangentArcTo([x, z])
.bulgeArcTo([x, z], bulge)
.hSagittaArc(xDist, sagitta)
.vSagittaArc(yDist, sagitta)
.hBulgeArc(xDist, bulge)
.vBulgeArc(yDist, bulge)

// Ellipse arcs
.ellipseTo([x, z], hRadius, vRadius, rotation, longAxis, sweep)
.halfEllipseTo([x, z], verticalRadius, sweep)

// Curves
.quadraticBezierCurveTo([x, z], [ctrlX, ctrlZ])
.cubicBezierCurveTo([x, z], [ctrl1X, ctrl1Z], [ctrl2X, ctrl2Z])
.bezierCurveTo([x, z], controlPoints)    // generic, multiple control points
.smoothSplineTo([x, z], { startTangent?, endTangent? })

// Corner treatment (apply before next segment)
.customCorner(radius)              // fillet at upcoming corner
.customCorner(radius, "chamfer")

// Completion
.close()             // close with straight line → Sketch
.done()              // end without closing → Sketch
.closeWithMirror()   // close by mirroring (useful for symmetric profiles)
```

### Sketch → Solid

```js
sketch.extrude(distance)
sketch.revolve(axis?, { angle?, origin? }?)
// e.g. revolve a profile around the Z axis for a full revolution:
// new Sketcher("XZ", 0).movePointerTo([r, 0]).lineTo([r, h]).lineTo([0, h]).close().revolve()
// e.g. partial revolution (180°):
// sketch.revolve([0,0,1], { angle: 180, origin: [0,0,0] })
sketch.loftWith([otherSketch], loftConfig?)
sketch.sweepSketch(sketchOnPlane, sweepConfig?)
sketch.face()   // → Face (closed sketch only)
```

---

## Drawing API (2D)

```js
drawRectangle(width, height)           // → Drawing
drawCircle(radius)                     // → Drawing
drawRoundedRectangle(w, h, r)         // → Drawing
drawPolysides(radius, sides)           // → Drawing (regular polygon)
draw(initialPoint?)                    // → DrawingPen (chain same methods as Sketcher)

// Drawing → 3D
drawing.sketchOnPlane("XY" | "XZ" | "YZ", origin?)   // → Sketch
```

---

## Orthographic Projection (3D → 2D drawings)

Projects a solid to a 2D `Drawing` using OpenCascade's exact hidden-line removal.
This is how technical / shop drawings are produced.

```js
drawProjection(shape, "front")   // → { visible: Drawing, hidden: Drawing }
// planes: "front" | "back" | "top" | "bottom" | "left" | "right"  (first-angle)

// Custom viewpoint
const camera = new ProjectionCamera([100, 100, 100]).lookAt(shape);
drawProjection(shape, camera);

lookFromPlane("front")                          // → ProjectionCamera
makeProjectedEdges(shape, camera, withHidden?)  // → { visible: Edge[], hidden: Edge[] }
```

`visible` and `hidden` are ordinary `Drawing`s — compose a sheet with the normal 2D
algebra (`translate` / `scale` / `fuse`), then emit one `toSVG()`.

```js
const { visible } = drawProjection(shape, "front");
const sheet = visible.scale(0.25).translate(120, 80)
  .fuse(drawProjection(shape, "top").visible.scale(0.25).translate(120, 200));
sheet.toSVG(5);   // → SVG string
```

Notes:
- Project the **compound** (`compoundShapes(parts)`) to draw a whole assembly.
- Cost is ~10–30 ms per view — cheap enough to regenerate on a parameter change.
- `hidden` contains retraced duplicate segments; dedup before rendering as dashed.
- `.clone()` the shape before projecting if you still need it afterwards.

---

## Compound & Multi-Shape

```js
// Combine shapes into one compound — no boolean merge, keeps parts separate
compoundShapes([shape1, shape2, shape3])   // → Compound
makeCompound([shape1, shape2, shape3])     // → Compound

// Compound takes the same calls as a Solid: translate/rotate/scale,
// fillet/chamfer/shell, mesh/blobSTEP/blobSTL, and fuse/cut/intersect
// when its members stand clearly apart (see the warning below)
```

**Reach for a compound instead of a fuse chain when members only need to LOOK
adjacent** — a lattice, a slat screen, spindles, battens. Booleans are the
expensive part of a build (on one real model, `fuse` was 73% of the whole exec);
compounding the same 10 members instead of fusing them was 3.4× faster with an
identical bounding box. Costs: `measureVolume` double-counts overlaps, and STEP
carries the members as separate solids inside that part. Bounding boxes and cut
dimensions are unaffected. Use a real fuse when the result must be one
manufactured body.

⚠ **`cut`, `fuse` and `intersect` can lose members of a compound that touch or
overlap**, whether it is the base or the tool. Nothing throws: the shape looks
plausible (measured: 48 vertices instead of 432, one axis clipped by 40%). The
server's build verdict warns with `compound_solids_meet`; Studio's own build,
certification and older local engines don't, so no warning is not proof. Clip
each member first:

```js
// ✅ clip each, THEN compound
makeCompound(members.map(m => m.intersect(clipBox())))
// ❌ compound, then clip — can be WRONG
makeCompound(members).intersect(clipBox())
```

Cutters that touch or overlap: cut with them one at a time, or fuse them first,
then check the volume. Full rings (360° revolves) and spheres that overlap
anything need a volume check either way.

---

## Advanced Extrusion & Sweep

```js
// Loft between wires
loft([wire1, wire2, wire3], { ruled?: boolean, startPoint?: Point, endPoint?: Point })
// → Shape3D

// Sweep profile along a path
sketch.sweepSketch(sketchOnPlane, {
  frenet?: boolean,
  auxiliarySpine?: Edge | Wire,
  transitionMode?: "right" | "transformed" | "round",
  withContact?: boolean,
})

// Twisted extrusion
twistExtrude(wire, angleDegrees, center, normal, profileShape?)
```

⭐ **`genericSweep` and the OCC-level surface are documented in `api-occ-advanced`**, not here:
`genericSweep`, `makeBSplineApproximation`, `makeNonPlanarFace`, `makeOffset`, `iterTopo`,
`cast`, `downcast`, `getOC`, `localGC`, `GCWithScope`. They are in the `api` object like
everything else — load that section when you need them rather than guessing a signature.

---

## Wire & Curve Constructors

```js
makeHelix(pitch, height, radius, center?, dir?, lefthand?)   // → Wire
makePolygon(points)           // → Face (planar polygon from Point array)
makeLine(point1, point2)      // → Edge
makeCircle(radius, center?, normal?)
makeEllipse(rMaj, rMin, center?, normal?)
makeEllipseArc(rMaj, rMin, startAngle, endAngle, center?, normal?)
makeBezierCurve(points)
makeThreePointArc(start, mid, end)
makeTangentArc(start, startTangent, end)
assembleWire(edgesOrWires)    // → Wire (joins an array of Edges/Wires into one)
```

---

## Sketch Shortcuts

⚠⚠ **The plane is an OBJECT, not a positional string.** Five of these six take a single
`planeConfig` object — `{ plane?, origin? }` — after their shape arguments. Passing a bare
`"XZ"` where the object belongs does **not** throw and does **not** warn: the argument is
ignored, the default XY plane silently stands, and the build returns a green verdict for a
solid on the wrong plane.

```js
sketchCircle(radius, planeConfig?)
sketchRectangle(xLength, yLength, planeConfig?)
sketchEllipse(xRadius?, yRadius?, planeConfig?)
sketchPolysides(radius, sidesCount, sagitta?, planeConfig?)   // ⚠ sagitta sits in slot 3
sketchRoundedRectangle(width, height, r?, planeConfig?)        // r may be { rx, ry }
sketchHelix(pitch, height, radius, center?, dir?, lefthand?)   // ⚠ no planeConfig; height
                                                               //   BEFORE radius
// planeConfig: { plane?: PlaneName | Plane, origin?: Point | number }
sketchCircle(10, { plane: "XZ", origin: 40 })
```

**Measured 2026-09-11**, `sketchCircle(10, …).extrude(5)`, bounding boxes from a build:

| call | measured | verdict |
|---|---|---|
| `sketchCircle(10, "XZ")` | Z **0 → 5** | ✗ built on the **default XY plane** — the string was ignored, and the build was green |
| `sketchCircle(10, { plane: "XZ" })` | Y **−5 → 0** | ✅ genuinely on XZ |
| `sketchCircle(10, { plane: "XZ", origin: 40 })` | Y **−45 → −40** | ✅ plane at world Y = −40 |

⭐ `origin` obeys the same law as `new Sketcher`: on XZ, `origin: d` puts the plane at world
Y = **−d** and the extrusion runs −Y. The two APIs do not disagree — see the Sketcher section.

---

## Measurement

```js
measureArea(shape)
measureVolume(shape)
measureLength(shape)
measureDistanceBetween(a, b)
```

---

## BoundingBox

Returned by `solid.boundingBox`. Useful for positioning parts relative to each other.

```js
const bb = solid.boundingBox
bb.bounds    // [minCorner, maxCorner] as [x,y,z] Points
bb.center    // center point [x,y,z]
bb.width     // x extent
bb.height    // z extent
bb.depth     // y extent

// Common pattern: position a part flush to another
const top = body.boundingBox.bounds[1][2]   // max Z of body
shelf.translateZ(top)
```

---

## Mating Anchors — `api.anchor()`

Declares a named point + direction other models can mate to in an assembly. Costs no
geometry; it just records a handle. Model-local OCC coords (z up), same frame as the
shapes you return.

```js
api.anchor("hingeAxis", {
  origin: [width - 30, 0, height / 2],  // the point mates coincide on
  axis:   [0, 0, 1],                    // the mate direction (a pin/hole axis)
  up:     [1, 0, 0],                    // OPTIONAL — fixes roll about `axis`
  connector: "shelfPin",                // OPTIONAL — a System connector type
})
```

**Write anchors as expressions over your parameters, not as literals.** They are
recomputed on every build, so `width - 30` follows `width`; a hard-coded `570` is
correct once and silently wrong at every other size.

- `axis` points **outward** from the part. Two mating anchors then meet head-on,
  which is what the `concentric` mate assumes.
- Omit `up` unless the part has a genuine "this way up" — without it the mate uses
  the shortest rotation and the user dials clocking in with the constraint's `roll`.
- Anchors are a **build output**, never stored on the model. Rename one in code and
  any constraint using the old name reports `Unknown anchor "…"` and names what the
  model does declare.
- A duplicate name overwrites: last declaration wins.

Constraints reference these as `anchor:<name>` (bbox faces stay `bbox:±x|±y|±z`).
`concentric` aligns the two axes, coincides the origins, then separates them by the
mate's value; `parallel` aligns direction only; `offset` is bbox-faces-only.

---

## Named entities — `api.entity()`

Declares a named **region** of the model that a person can select and act on — a bay in a
shelving unit, a zone on a panel, a family of repeated parts. Costs no geometry; it records
a box and a meaning, with the exact numbers your code just used to lay that region out.

```js
const main = (api) => {
  // …the code already computes this box to place the bay's panels…
  api.entity("bay_third_left", {
    kind:  "bay",                          // "bay" | "zone" | "family" | "subassembly"
    label: "Third bay, left",              // OPTIONAL
    min:   [x0, y0, z0],                   // model-local OCC corners (z up)
    max:   [x0 + bayW, depth, z0 + bayH],
  });
};
```

**Write the corners as the same expressions the geometry uses** — the same law as anchors
above, for the same reason.

- The model's interaction manifest (`data.workspace`) gives an entity its label and says
  which interactions apply to it. It **never stores coordinates** — declaring `bounds` on a
  manifest entity is refused, and the error points here. Meaning in the manifest, geometry
  from the build.
- Entities are a **build output**, never stored on the model. Stop declaring one and any
  manifest entity of that id reports as unreported, naming this call.
- Ids must match the manifest's `entities[].id` exactly. Use a durable id
  (`bay_third_left`), never a part display name — renaming a part must not orphan a bay.
- `max` below `min` on any axis throws: an inverted box is a selection target nobody can hit.
- A duplicate id overwrites: last declaration wins.

Declaring entities is worthwhile when the model has repeated regions a person will want to
act on one at a time. A model with no manifest does not need them.

### Grouping parts — `family` and `subassembly`

A model with a unit built apart (a door, a drawer) names it while you write it, so its parts
arrive grouped with nothing to group by hand. A `family` is one repeated class, with a name
`pattern`; a `subassembly` holds fixed parts in `parts` and its families in `children`. The
box is optional on both. After a push the build creates the groups. A slatted door:

```js
for (let i = 0; i < slatCount; i++) parts.push({ name: `Slat ${i + 1}`, shape: slat(i) });
api.entity("slats", { kind: "family", label: "Slats", pattern: "Slat *" });
api.entity("door", {
  kind: "subassembly", label: "Door",
  parts: ["Stile Left", "Stile Right", "Rail Top", "Rail Bottom"],   // exact part names
  children: ["slats"],                                                // family ids, this code
});
```

- One rule per family. A `pattern` follows the parameters: raise `slatCount` and the new
  slats join Slats. `parts` is a fixed list, so put repeating parts in a child family.
- One level only. `children` names `kind:"family"` entities declared in the same code, and a
  family sits in one subassembly. Anything else fails the build and says why.
- A part lives in one group. A declaration that would put a part in a second group is not
  created; the build verdict names the part and the group in a warning.
- The code owns what it declares, and only what it changes. A deleted group comes back on the
  next build. When you change a `pattern` or `parts`, the group is re-filed to match. A
  person's edits (a rename, a material, a part moved in or out, a fixed list) stay until you
  change that declaration. To remove a group for good, remove its declaration. These groups
  carry `declared` in the Parts room's group list; the verdict's "Groups:" line says what a build did.

---

## Movement joints — `api.joint()`

Declares a **degree of freedom**: this part swings about that hinge, from here to there. The
model's program says what it can DO, the way it already says what shape it is. Costs no
geometry — a joint re-poses named parts at render time and never rebuilds anything.

```js
const main = (api) => {
  const width = 600;   // [400:900]
  const depth = 400, t = 18;

  api.anchor("hinge_right", { origin: [width - 30, depth, 0], axis: [0, 0, 1] });

  api.joint("door_right", {
    type:   "revolute",         // "revolute" (swings) | "prismatic" (slides) — those two
    parts:  ["Door"],           // build-part names this joint moves ([] only for a STRUCTURAL joint, below)
    anchor: "hinge_right",      // REQUIRED — an api.anchor() this same code declares
    range:  [0, 110],           // degrees (revolute) / mm of travel (prismatic)
    label:  "Right door",       // OPTIONAL — defaults to the name
    axis:   [0, 0, 1],          // OPTIONAL — omit to inherit the anchor's, re-derived every build
    parent: "carcass_tilt",     // OPTIONAL — this joint's motion composes on top of that one
    driven: { source: "door_left", ratio: -1 },   // OPTIONAL — value computed from another joint (or { source, table })
    role: "output",             // OPTIONAL (A14) — which end of a MODULE this is, for Assemble's a.link
  });

  return [{ name: "Carcass", shape: body }, { name: "Door", shape: door }];
};
```

**Write the range and the anchor as expressions over your parameters.** The joint is
re-derived on every build, so a hinge declared against `width - 30` follows `width`. That is
the whole reason to declare it here rather than typing it into a form: a measured pivot is
correct once, and a revolute joint DOUBLES that error at the open end.

- `anchor` is **required**, and there is no `pivot`. A joint declared in the program must not
  be able to freeze a coordinate — the build fills the fallback pivot in from the anchor's
  live origin every time. An anchor the code does not declare fails the build and names what
  it does declare.
- **Two types, and that is the whole list.** A **ball** joint is not a type: pass
  `dof: ["x","y","z"]` on a revolute and this emits one revolute per degree of freedom, all at
  the same anchor, chained — ids `<name>-x`, `<name>-y`, `<name>-z`, in application order, and
  the parts land on the deepest. A **cylindrical** joint is a revolute plus a prismatic on one
  axis: two calls. A **fixed** joint is what `api.anchor()` already is.
- `range` is required today. It is meant to be omittable for a continuous joint, and the
  record cannot express that yet, so an omitted range is refused rather than quietly turned
  into stops you did not write.
- Omit `axis` to inherit the anchor's direction, which re-derives with the parameters — the
  only way a hinge whose DIRECTION moves (a hatch on an adjustable roof) stays right. An
  anchor's axis points outward by mating convention, so negate it in the `api.anchor()` call
  if the swing comes out backwards.
- `parent` is STRUCTURE (a shoulder carries its elbow); `driven` is VALUES
  (`value = source × ratio + offset`, clamped). A joint may use either or both. A cycle in
  either, among the joints this program declares, fails the build.
- **A driver table** makes `driven` non-linear: `driven: { source, table: [[sourceValue,
  thisValue], …] }`. Between rows the value interpolates; outside the first and last rows it
  holds the end row, then this joint's own `range` clamps it. The rules, the same ones the
  Joints room applies: at least two rows; each row two finite numbers; source values never
  decrease (two rows at the same source value are a **step**, read as the value after it); and
  never beside `ratio` or `offset`, because a driver is linear OR tabulated. A table that breaks
  one fails the build and names the row. If you compute the relation as a function, sample it
  into rows in `main()`.
- **A STRUCTURAL joint has no parts.** `parts: []` is legal only when another `api.joint()` in
  the same code names this joint as its `parent` or its `driven.source`. That is how a chain is
  driven by one number: a master joint that owns nothing holds the value, every link is driven
  from it by a table, and the riding parts sit on the last link. A parts-less joint that nothing
  names would move nothing, so it fails the build and says how to make it legal. You do not need
  hidden marker parts to hold a chain together.

  ```js
  api.joint("drive", { type: "prismatic", parts: [], anchor: "track", range: [0, 200] });  // the one number
  api.joint("leg-1", { type: "prismatic", parts: [], anchor: "track", range: [0, 100],
    driven: { source: "drive", table: [[0, 0], [100, 100], [200, 100]] } });               // runs, then holds
  api.joint("leg-2", { type: "revolute", parts: ["Rider"], anchor: "bend", range: [0, 90], parent: "leg-1",
    driven: { source: "drive", table: [[0, 0], [100, 0], [200, 90]] } });                  // holds, then turns
  ```

  A child link's anchor is carried by every link before it, so declare it where it sits at REST:
  the world point pulled back through the earlier links' full travel (`leg-2` turns at world
  `[100, 50, 0]` after `leg-1` has run 100 mm, so its `bend` anchor is `[0, 50, 0]`).
- A joint may be declared **before** the anchor it names — the build resolves them together
  once `main()` has returned.
- `role: "input" | "output"` (A14, ⚖️ RULED 2026-10-03) says which end of a **module** — a
  multi-part model whose own code declares its joints — this is, so Assemble's `a.link` knows
  which end to drive (`input`, where motion enters) and which to read from (`output`, where
  motion leaves — the way a physical input/output shaft works). Most joints carry no role at
  all. `role: "input"` on a
  `driven` joint is refused — a driven value is already computed, so it cannot also be what a
  link drives — and a role is refused on a `dof` ball joint, since it would land on one of
  several chained revolutes and mean nothing: declare a single-axis joint for a module's input
  or output instead.

**These joints are re-derived, and they are the program's.** Each build replaces what the
previous one declared, so deleting the `api.joint()` call removes the joint. Joints added by
hand or in the Joints room sit alongside untouched and always win a name collision. Going the
other way, the Joints room's edit and remove **refuse** on a joint declared here and tell you
to edit the code — an edit made there would be silently overwritten by your next push. Its
resting value (`default`) and its region tag (`group`) stay editable, because this declaration
does not state them.

## Paths — `api.path()`

One number moves a part along a track. `api.path()` writes the structural chain above for you:
a master joint that holds the distance along the track, one link per straight, bend or turn,
each driven from the master by a table, and the riding parts on the last link. It is a
convenience, like `dof`. There is no path joint type, and everything it emits is an ordinary
`api.anchor()` and `api.joint()`.

```js
const main = (api) => {
  const trip = api.path("trolley", {
    parts: ["Carriage"],                                  // the riding parts, built at the start pose
    start: { origin: [-600, 0, 0], heading: [1, 0, 0] }, // where the track begins and which way it points
    up: [0, 0, 1],                                        // OPTIONAL, default [0, 0, 1]: every turn is about this axis
    segments: [
      { line: 600 },                                      // a straight, mm
      { wait: 10 },                                       // the master advances, the rider holds (a lock, a dwell)
      { pivot: { angle: 90, units: 90 } },                // turn in place, spread over 90 master units
      { wait: 10 },
      { line: 500 },
      { arc: { radius: 146.05, angle: 90 } },             // a bend; positive angle turns LEFT about up
      { line: 100 },
    ],
    parent: "base_lift",                                  // OPTIONAL: a joint the whole track rides on
    label: "Trolley",                                     // OPTIONAL: defaults to the name
  });
  // trip.length   → 1539.41 (600 + 10 + 90 + 10 + 500 + the arc's 229.41 + 100)
  // trip.stations → [{ from: 0, to: 600 }, { from: 600, to: 610 }, { from: 610, to: 700 }, …]
  return [{ name: "Carriage", shape: carriage }];
};
```

**The segment kinds**, in order along the track:

| Segment | Moves the rider | Master units it spans | Emits |
|---|---|---|---|
| `{ line: mm }` | straight ahead by `mm` | `mm` | a prismatic link |
| `{ arc: { radius, angle } }` | round a bend of `radius` mm through `angle` degrees; negative turns right | the arc length: `radius` × the angle in radians, unsigned | a revolute link at the bend's centre |
| `{ pivot: { angle, units } }` | turns `angle` degrees in place, as on a turntable | `units` | a revolute link at the rider's point |
| `{ wait: units }` | nothing | `units` | no link |

**What it emits.** A master `<name>`: a prismatic with no parts and range `[0, length]`. This is
the one number a frame or a slider sets. Then links `<name>-1`, `<name>-2`, … one per line, arc or
pivot (waits emit none), each chained onto the one before it by `parent`, with the parts on the
last. Each link is `driven: { source: <name>, table }`: 0 before its segment, a ramp across it,
its end value after. So the trip cannot be posed out of order. Each joint's anchor is registered
by the call under the joint's own name, at the track point pulled back through the full travel of
the earlier links, which is the arithmetic the structural-chain example above does by hand.

**What it returns.** `{ length, stations }`. `stations[i]` is `{ from, to }` in master units for
`segments[i]`, waits and pivots included. Use it to drive followers from the same number. A
turntable deck fixed to the track that turns while the rider pivots on it:

```js
const turn = trip.stations[2];                            // the pivot's span of the master
api.anchor("deck_axis", { origin: [0, 0, 0], axis: [0, 0, 1] });
api.joint("deck", { type: "revolute", parts: ["Deck"], anchor: "deck_axis", range: [0, 90],
  driven: { source: "trolley", table: [[turn.from, 0], [turn.to, 90]] } });
```

**Refused, naming the problem:** a segment that is not exactly one of the four kinds, a
non-positive line, wait, radius or pivot span, a zero angle (each names `segments[i]`); an empty
`segments`; a path of waits only (zero length: the rider never moves); empty `parts`; a heading
not perpendicular to `up`. The names `<name>` and `<name>-1…n` belong to the path: an
`api.anchor()` or `api.joint()` that reuses one, before or after the call, fails the build.

**Limits.**

- It is forward kinematics. Nothing makes a follower follow: a truck's steering angle, a lock
  pin, a swivel are tables your program writes from `stations`.
- A rigid rider's centre stays on the track's centreline through a bend, so its ends sit off the
  curve by the sagitta (about 3 mm for a 63.5 mm wheelbase on a 146 mm bend). Size the track or
  the rider for it.
- Planar: every arc and pivot turns about the one `up` axis, and the heading must lie in the
  plane it defines.
- One path is one chain. Branching is not expressed.

---

## Export

```js
// Single solid
solid.blobSTEP()
solid.blobSTL({ tolerance: 0.1 })
solid.mesh({ tolerance: 0.1, angularTolerance: 0.5 })   // → triangle mesh for Three.js
solid.meshEdges(options?)
solid.serialize()

// Named multi-part STEP assembly
exportSTEP(
  [{ shape: body, name: "body" }, { shape: lid, name: "lid" }],
  { modelUnit: "MM" }
)  // → Blob
```

---

## Import — stored geometry (`api.importSTEP`)

A model can import a STEP file attached to it as an **asset**, by name:

```js
const main = (api) => api.importSTEP("hull.step");
```

The result is an ordinary shape — booleans, transforms and `api.anchor()` all work on it,
so imported geometry composes with authored geometry:

```js
const main = (api) => {
  const hull = api.importSTEP("hull.step");
  const bore = api.makeCylinder(8, 100).translate([0, 0, -50]);
  return hull.cut(bore);
};
```

- The argument is the asset's **name** as attached to the model — a plain string, not a
  URL or a file path.
- **Synchronous**, like every other api call. `main` never needs to be `async`.
- A name with no asset behind it **throws**, and the error lists what is attached. It
  never returns an empty shape.
- Imported B-rep carries no parameters of its own; the parametric part is the code you
  write around it.

---

## Memory Management (important in WASM workers)

Replicad wraps OpenCascade objects on the WASM heap — they are not garbage collected by JS.

```js
shape.delete()   // free WASM memory when a shape is no longer needed

// Auto-cleanup within a scope
const gc = GCWithScope();
const tempShape = gc(makeBox([0,0,0], [10,10,10]));

// Manual scope
const [r, c] = localGC();
const s = r(makeBox([0,0,0], [10,10,10]));
c();  // deletes s
```

---

## Constants & Types

```js
DEG2RAD   // Math.PI / 180
RAD2DEG   // 180 / Math.PI

// Point types
type Point   = [number, number, number]   // 3D
type Point2D = [number, number]           // 2D
```

---

## PlaneName Values

```
"XY" | "YZ" | "XZ" | "ZX" | "YX" | "ZY"
"front" | "back" | "left" | "right" | "top" | "bottom"
```

## CurveType Values (for EdgeFinder.ofCurveType)

```
"LINE" | "CIRCLE" | "ELLIPSE" | "HYPERBOLA" | "PARABOLA"
"BEZIER_CURVE" | "BSPLINE_CURVE" | "OFFSET_CURVE" | "OTHER_CURVE"
```

## SurfaceType Values (for FaceFinder.ofSurfaceType)

```
"PLANE" | "CYLINDRE" | "CONE" | "SPHERE" | "TORUS"
"BEZIER_SURFACE" | "BSPLINE_SURFACE" | "REVOLUTION_SURFACE"
"EXTRUSION_SURFACE" | "OFFSET_SURFACE" | "OTHER_SURFACE"
```

Note: `"CYLINDRE"` — correct spelling in the API (not `"CYLINDER"`).

---

## Also Available (full runtime surface)

Less-common functions also exposed in the `api` object:

```js
// Solids & faces
makeSolid(facesOrShells)        // assemble faces/shells into a solid
makeFace(wire)                  // planar face from a closed wire
makeVertex(point)
makeCompound(shapes)            // like compoundShapes
addHolesInFace(face, holeWires)
weldShellsAndFaces(shells)

// 2D drawing extras
drawEllipse(rx, ry)
drawSingleCircle(r)
drawText(text, { fontFamily?, fontSize? })     // requires a loaded font
drawParametricFunction(fn, { pointsCount? })   // fn: t → [x, y]
drawPointsInterpolation(points2D)              // smooth curve through 2D points
drawFaceOutline(face)
sketchFaceOffset(face, offset)
sketchText(text, options?)

// Planes
makePlane(planeName?, origin?)
makePlaneFromFace(face)
createNamedPlane(planeName, origin?)

// Extrusion extra
complexExtrude(wire, center, normal, profileFn?)

// 2D booleans (Drawings)
fuse2D(a, b) / cut2D(a, b) / intersect2D(a, b)

// Utilities
deserializeShape(buffer)
isShape3D(x) / isWire(x)
shapeType(topoShape)            // raw TopoDS_Shape → type enum
getSingleFace(finderFn, shape)
```

---

## Coordinate System — Replicad → Three.js

Replicad uses OpenCASCADE Z-up convention. Three.js uses Y-up. The mesh data from `.mesh()` must be remapped when building `BufferGeometry`:

| Replicad / OCC | Three.js |
|---|---|
| X | X (unchanged) |
| Z | Y (OCC up → Three.js up) |
| Y | −Z (flipped to preserve winding) |

```ts
out[i]     =  src[i];      // X → X
out[i + 1] =  src[i + 2];  // Z → Y
out[i + 2] = -src[i + 1];  // Y → -Z
```

Apply the same transform to normals. This is already handled in the cadWorker — do not re-apply it in model code.
