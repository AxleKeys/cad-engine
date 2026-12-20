// Headless replicad runner — executes Studio model code in Node, exactly as
// cadWorker does in the browser (same buildApi surface, same new Function call).
// Foundation for: eval harness, parameter range sweeps, and example-library
// verification.
//
// ⭐ THIS IS THE ENGINE, AND IT LIVES HERE ON PURPOSE (t22-localpack L1, 2026-08-10).
// It used to sit at scripts/headless/runner.mjs, which still exists as a one-line
// re-export shim so the 17 scripts that import it kept working. The move is what lets
// services/geometry (and, later, the published local pack) depend on a PACKAGE rather
// than reach across the tree — the local pack must never become a sixth copy of this
// execution path. A shim holds no logic, so unlike a copy it cannot drift.
//
// ⚠ THE app/lib IMPORTS BELOW ARE RELATIVE AND DEPTH-DEPENDENT (../../app/lib/*). They
// resolve because packages/engine sits exactly as deep as scripts/headless did. Anything
// that relocates this file — including the L4 exporter building the published pack — must
// carry app/lib at the same relative depth, or move these imports with it.
//
// ⚠ THIS FILE RUNS NO VALIDATOR — its header claimed "same validator" until 2026-08-08 and
// that was never true (nothing here imports one). The checks an agent sees live in
// services/geometry/server.mjs defaultProblems, layered on top of this result; sweeps use
// scripts/headless/sweep.mjs checkRun. What runModel DOES contribute is the one check that
// cannot be made after the fact: interference, measured while the B-rep shapes are alive
// (opts.interference — see app/lib/interference.ts and board row t4-overlap-truth).
//
// ⚠ opts.interference IS NO LONGER JUST A BOOLEAN. It is an InterferenceSpec: false/absent
// = do not measure, true = the interactive 64-pair/400ms defaults, "exhaustive" = the cap
// lifted (what certify_model asks for), or an explicit MeasureOpts. Existing boolean callers
// are unchanged by construction — resolveMeasureOpts() maps true→{} and false→null — and it
// is the ONE normaliser, shared with cadWorker, so the browser and this runner cannot come
// to disagree about what a spec means (t4-overlap-exhaustive).
//
// The OCC build is loaded BY NAME. occ-js 1.0.0 publishes an exports map with a real
// `require` condition, so there is no conversion step and the engine writes no file at
// runtime — see the block where ensureCjsBuild() used to be for why keeping it would have
// broken engine start rather than merely wasted a copy.

import { classifyCadEdges } from "../../app/lib/cadEdgeClasses.js";
import { createRequire } from "module";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { readFileSync } from "fs";
// The ONE oriented-bbox implementation, shared with app/cadWorker.ts so the browser
// build and this one can't report different cut dims for the same model (B1b).
import { orientedExtents } from "../../app/lib/obb.js";
// The ONE op-profiler, shared with app/cadWorker.ts for the same reason obb is:
// the browser verdict and the agent's push verdict must not be able to disagree
// about where a build spent itself (t8-7).
import { profileApi, compactProfile } from "../../app/lib/execProfile.js";
// The ONE entity-report shape + version stamp, shared with app/cadWorker.ts for the same
// reason obb is: the browser's build verdict and the agent's headless one must not be able
// to describe the same model's bays differently (t13-workspace P3b, ADR-4).
import { ENTITY_REPORT_VERSION } from "../../app/lib/entityReport.js";
// `api.joint()` — the fifth declaration (spine S4 / context/plans/agent-platform/create-language.md §h C1).
// ⚠ IMPORTED, NOT MIRRORED, unlike declareAnchor/declareEntity below — and that is a
// deliberate break with this file's own pattern. A mirrored anchor validator that drifts
// produces two MESSAGES; a mirrored joint validator that drifts produces two `data.joints`
// SETS, because this declaration writes. app/cadWorker.ts imports the same module.
import { declareJoint, resolveDeclaredJoints } from "../../app/lib/jointDeclare.js";
// `api.path()` (t46-api-path) — shared with app/cadWorker.ts for the same reason.
import { declarePath, collectAnchorInto, collectJointInto } from "../../app/lib/jointPath.js";
// `api.entity()` — validated by the same module app/cadWorker.ts calls (sub-assemblies-plan G1).
import { validateEntitySpec, checkDeclaredEntities } from "../../app/lib/entityDeclare.js";
import { createHash } from "node:crypto";
// The ONE overlap rule, shared with app/cadWorker.ts + app/lib/validator.ts for the same
// reason obb is: the browser verdict and the agent's push verdict must not be able to
// disagree about whether two parts are jointed or colliding (t4-overlap-truth).
import { measureInterference, resolveMeasureOpts } from "../../app/lib/interference.js";
// The ONE B-rep soundness rule set (t31-solidverdict). Same seam, same window, same reason as
// interference above: it reads the SHAPES, not the mesh, so it can only run here.
import { measureSoundness } from "../../app/lib/soundness.js";
// Each part's solid count, taken in the same live-shape window (app/lib/connectivity.ts). A fact on
// every build; only certify's sweep (scripts/headless/sweep.mjs) compares it with the code as saved.
import { countPieces } from "../../app/lib/connectivity.js";
// The ONE swept-collision rule (t7-sweptcheck). Third module in the same live-shape window, and
// the only one whose input is not in the code: it poses the model's JOINTS across their declared
// ranges and re-measures interference, so it needs `opts.joints` handed to it.
import { measureSweptCollision, sweptFailure } from "../../app/lib/sweptCollision.js";
// The ONE throw-attribution, shared with app/cadWorker.ts for the same reason obb is:
// a build that fails in the browser and the same build failing headlessly must name the
// same line and the same operation (t25-w3).
import { attributeExecError } from "../../app/lib/execError.js";
// The ONE exception decode, shared with app/cadWorker.ts for the same reason obb is: an OCC
// throw is a bare pointer on 0.23 and a WebAssembly.Exception on 1.0.0, and the browser's
// verdict and this one must not turn the same throw into two sentences (§3 F4, §8 K3 P1).
import { occErrorText, ocFrom } from "../../app/lib/occError.js";
// The ONE zero-extent rule, shared with app/cadWorker.ts for the same reason obb is: a
// degenerate call that the browser refuses and this runner builds would be a verdict the
// two surfaces disagree about — and on 1.0.0 the disagreement is a wedged worker (§3 F14).
import { guardExtents, installExtrudeGuard } from "../../app/lib/degenerate.js";
// Notes booleans given a compound whose solids touch or overlap, for one warning in checks.mjs. No shape changes.
import { installCompoundWatch, openCompoundWatch, closeCompoundWatch } from "../../app/lib/compoundWatch.js";

const require = createRequire(import.meta.url);
const __dir = dirname(fileURLToPath(import.meta.url));

// ⭐ RESOLVED, NOT PATH-JOINED (t22-localpack L1). This block used to compute
// `root = __dir/../..` and join a literal "node_modules/…" onto it — which silently
// encoded "this file is exactly two levels below a checkout that owns node_modules".
// True in the repo, true in the Docker image by careful arrangement, and false the
// moment the engine is published to a customer's disk. Node's own resolver knows where
// its dependencies are; ask it.
// ⚠⚠ BY NAME, AND THE WASM BY ITS OWN NAME (t42 K3). This block used to resolve the deep path
// `replicad-opencascadejs/src/replicad_with_exceptions.js` and derive the wasm from it by string
// surgery. occ-js 1.0.0 breaks BOTH halves, and only one of them breaks loudly:
//   · the deep path is gone AND unexported — ERR_PACKAGE_PATH_NOT_EXPORTED. Loud. Fine.
//   · `OC_JS.replace(/\.js$/, ".wasm")` — SILENT. By-name resolution lands on the `require`
//     condition, `dist/replicad_single.cjs`, and `/\.js$/` does not match `.cjs`, so the
//     "derived" wasm path is the JS path unchanged. No throw; a wasmBinary read of the glue.
//     Measured, not reasoned: scripts/headless/kernel-arms/leg-j-resolve.mjs.
// The package now names the wasm itself, so the pair comes from the exports map rather than
// from a regex, which is what actually keeps them from being a mismatched set.
// ⚠ RESOLVED LAZILY, not at module load. `require.resolve` THROWS when the subpath is not
// published, and at top level that throw escapes as a bare MODULE_NOT_FOUND stack before any
// of this file's error handling exists — so every consumer (test:kernel's legs, evals, the
// server, the CLI) would die with a raw trace naming an internal loader frame. Inside
// initReplicad it becomes the EngineStartError below, which is the difference between exit 3
// "the engine never ran" and exit 1 "your model has problems" [[feedback_refusal_must_be_legible]].
// It matters immediately: between this commit and `npm install` in main, node_modules still
// holds 0.23, which publishes no "./wasm" subpath at all.
const resolveKernel = () => ({
  OC_JS: require.resolve("replicad-opencascadejs"),
  OC_WASM: require.resolve("replicad-opencascadejs/wasm"),
});

// ⚠ replicad CANNOT be reached the same way, and the reason is worth keeping:
//   • Its package.json declares an `exports` map with only "." (and, from 1.0.1, "./types"),
//     so require.resolve("replicad/dist/replicad.cjs") throws ERR_PACKAGE_PATH_NOT_EXPORTED
//     — as does "replicad/package.json". The subpath is unreachable by name.
//   • require.resolve("replicad") DOES resolve, but to dist/replicad.umd.cjs — a
//     DIFFERENT ARTIFACT from the dist/replicad.cjs this runner has always loaded
//     (642,500 bytes vs 600,282, different hash). Switching to it would swap the geometry
//     bundle underneath production while every test still passed. Never do that silently.
// ✅ RE-MEASURED ON 1.0.1 (t42 K3, leg-j-resolve.mjs) — both bullets still hold, so this
// anchor-and-join STAYS. 1.0.1's map is {".": {import: dist/replicad.js, require:
// dist/replicad.umd.cjs}, "./types": …}; the subpath is still unexported and require() still
// lands on the umd build. Do not "simplify" this to a by-name resolve on the strength of the
// bump having tidied the OC side.
// So: anchor on the OC resolve, which lands in the same node_modules tree, and join the
// same relative path as before. This also asserts something real — replicad and its OCC
// build must come from ONE tree; a pair resolved from two is the version drift that makes
// a "parity" claim meaningless.
// ⚠ The depth survived the bump BY COINCIDENCE, not by design: `…/replicad-opencascadejs/
// src/x.js` and `…/replicad-opencascadejs/dist/x.cjs` are both three levels below
// node_modules. Asserted rather than assumed by leg-j-resolve.mjs, so the next layout change
// fails there instead of building paths under the wrong root.
const replicadCjsFrom = (OC_JS) => join(dirname(dirname(dirname(OC_JS))), "replicad", "dist", "replicad.cjs");

/**
 * THE ENGINE CANNOT START error. Typed, because the difference between "this model is
 * broken" and "this engine never ran" is the difference between exit 1/2 and exit 3, and
 * an untyped throw loses it — `verify` classified an engine failure as DID_NOT_BUILD, and
 * a bare `axle build` inherited Node's default uncaught-exception code of 1, which this
 * CLI's own table defines as "built, errors found". Both told a customer their model was
 * at fault when the kernel was never asked.
 */
export class EngineStartError extends Error {
  constructor(message, options) { super(message, options); this.name = "EngineStartError"; }
}

// ⛔⛔ ensureCjsBuild() WAS HERE, AND ON 1.0.0 IT WAS NOT MERELY REDUNDANT — IT WAS BROKEN.
// Deleted 2026-09-12 (t42 K3) with the version pins, and the reason is worth more than the code:
//
// It existed for ONE file. 0.23's occ-js shipped no `exports` map and `main:
// src/replicad_single.js`, and that build was always requireable; the build this runner
// deliberately loaded instead was `src/replicad_with_exceptions.js` — the only one that
// surfaced OCC throws, and the only one ending `export default Module;`. That literal is what
// the transform rewrote. occ-js 1.0.0 deleted the build entirely (F1) and publishes a real
// `require` condition, so there is nothing left to convert.
//
// ⚠⚠ AND CONVERTING IT ANYWAY WOULD HAVE BROKEN ENGINE START, SILENTLY-LOOKING-DELIBERATE.
// `dist/replicad_single.cjs` is a 107-BYTE SHIM whose whole body is
//     module.exports = (...args) => import("./replicad_single.js").then(({default: init}) => init(...args));
// — a RELATIVE import. The transform copies file TEXT into a cache directory, so the copy's
// `./replicad_single.js` would resolve against the cache dir, where nothing of that name
// exists. Measured, not reasoned: relocating the file and calling it gives
// `ERR_MODULE_NOT_FOUND … replicad_single.js` — the copy hunting a sibling that is not
// beside it. The regex would not have matched either, so this would have been a byte copy
// that quietly relocated an import — which is why "it is
// probably unnecessary now" was the wrong question and "what happens if it stays" was the
// right one.
//
// What went with it: the two CACHE_DIRS, the mtime freshness check, and the pid-unique
// write-then-rename. The engine now writes NO file at runtime at all — which is a stronger
// version of the property services/geometry/Dockerfile's USER-drop was built around.
// ⭐ EngineStartError STAYS and gains a better thrower (see initReplicad below). The lesson
// those two shipped incidents bought was never "caches can be unwritable" — it was that an
// engine which never ran must exit 3, and must name ITSELF rather than the customer's model.
// That contract outlives the mechanism, and it now covers the failure that actually happens
// in the field: a kernel that is not installed or cannot load.
let replicad = null;

/** Initialize OCC + replicad once per process. Returns the replicad module. */
export async function initReplicad() {
  if (replicad) return replicad;
  // ⭐ THE EXIT-3 CONTRACT, MOVED TO WHERE IT NOW BELONGS (t42 K3). EngineStartError used to be
  // thrown only by ensureCjsBuild's "no cache directory was writable". With the shim gone, the
  // engine writes no file at all, so that failure cannot happen — but the CONTRACT it protected
  // still must: an engine that never ran exits 3 and names ITSELF, never the customer's model.
  // `packages/engine/cli.mjs` and `verify.mjs` both branch on this name.
  // ⚠ Wrapped around LOADING and STARTING the kernel, which is the failure that actually
  // happens in the field — a missing, unresolvable or unloadable install. Untyped, that throw
  // inherited Node's default exit 1, which `verify.EXIT_MEANING` defines as "built, problems
  // found": telling a customer their geometry was wrong about a kernel that was never asked.
  let opencascade, r, oc;
  try {
    const { OC_JS, OC_WASM } = resolveKernel();
    const mod = require(OC_JS);
    opencascade = mod?.default ?? mod;
    r = require(replicadCjsFrom(OC_JS));
    oc = await opencascade({
      wasmBinary: readFileSync(OC_WASM),
      locateFile: () => OC_WASM,
    });
  } catch (e) {
    // ⚠ Node appends "Require stack:\n- <internal path>" to MODULE_NOT_FOUND, and it is the one
    // part of the cause a customer must not be shown: it names a file inside the engine, which
    // is precisely the "blame something the reader cannot act on" this whole path exists to
    // avoid. The `cause` keeps the full original for anyone debugging.
    const why = String(e?.message ?? e).split(/\n\s*Require stack:/)[0].trim();
    throw new EngineStartError(
      "the geometry kernel could not be started.\n\n" +
      `  ${why}\n\n` +
      "  This is an ENGINE problem, not a problem with your model — nothing was built, so\n" +
      "  nothing about your geometry has been judged. Usual causes: a partial or corrupted\n" +
      "  install, a kernel version this engine was not built against, or a tree where\n" +
      "  replicad-opencascadejs cannot be resolved.\n\n" +
      "    npm install @axle-keys/cad-engine        (reinstall)\n",
      { cause: e },
    );
  }
  r.setOC(oc);
  await loadDrawingFont(r);
  // Zero-extent guard on `.extrude()` — a METHOD, so it never passes through buildApi and
  // has to be installed on the class once (§3 F14; app/lib/degenerate.ts explains why a
  // prototype patch is the right shape here). Mirrored in app/cadWorker.ts's init.
  installExtrudeGuard(r);
  installCompoundWatch(r);
  replicad = r;
  return r;
}

/** K14 (PK3) — give `api.drawText` / `api.sketchText` something to draw with.
 *
 *  ⚠ These two have been on the API surface, in `apiSurface.js`, in the skill pack and in
 *  BOTH buildApi mirrors since the beginning — and they could not work. replicad keeps a
 *  module-level FONT_REGISTER that starts EMPTY; `textBlueprints` looks the family up, gets
 *  `undefined`, warns "please load it first", falls back to the default — which is also
 *  undefined — and then throws inside opentype. So a model that called `api.drawText("A")`
 *  got a TypeError from a function the docs told it to call. Loading the bundled face at
 *  init is the whole fix, and it registers as BOTH "Inter" and the default family.
 *
 *  Non-fatal on purpose: a missing font must not stop every model in the process from
 *  building. It is logged, and `drawText` then fails exactly as loudly as it does today. */
/** ⭐ EXPORTED for the kernel-arms legs (t42 K3). A leg that loads a kernel WITHOUT initReplicad
 *  has to reproduce everything init does, or it measures a differently-set-up engine: skipping
 *  this made `drawText` throw `Cannot read properties of undefined (reading 'getPath')`, which
 *  read as a guard hole on 1.0.0 and was an instrument gap [[feedback_validate_the_instrument]]. */
export async function loadDrawingFont(r) {
  try {
    const p = new URL("../../app/lib/fonts/Inter.ttf", import.meta.url);
    const b = readFileSync(p);
    await r.loadFont(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), "Inter");
  } catch (e) {
    console.warn(`[engine] the bundled drafting face did not load (${e?.message ?? e}) — api.drawText/sketchText will throw`);
  }
}

const MESH_OPTS = { tolerance: 0.1, angularTolerance: 0.5 };

/** Mirror of cadWorker's declareAnchor — kept outside buildApi's object literal for
 *  the same reason (check-api-contract derives the API surface from that literal). */
function declareAnchor(collect, name, spec) {
  if (!name || typeof name !== "string") throw new Error("api.anchor(name, spec): name must be a non-empty string");
  if (!spec || !Array.isArray(spec.origin) || spec.origin.length !== 3 || spec.origin.some(n => !Number.isFinite(n)))
    throw new Error(`api.anchor("${name}"): origin must be [x, y, z] finite numbers`);
  if (!Array.isArray(spec.axis) || spec.axis.length !== 3 || spec.axis.some(n => !Number.isFinite(n)))
    throw new Error(`api.anchor("${name}"): axis must be [x, y, z] finite numbers`);
  if (Math.hypot(...spec.axis) < 1e-9)
    throw new Error(`api.anchor("${name}"): axis has zero length — it must point somewhere`);
  if (spec.up && Math.hypot(...spec.up) < 1e-9)
    throw new Error(`api.anchor("${name}"): up has zero length — omit it instead`);
  collect?.({ name, origin: spec.origin, axis: spec.axis, ...(spec.up ? { up: spec.up } : {}), ...(spec.connector ? { connector: spec.connector } : {}) });
}

/** cadWorker's declareEntity (t13-workspace P3b; the `subassembly` kind and a family's
 *  `pattern` since sub-assemblies-plan G1) — outside buildApi's literal for the same reason
 *  declareAnchor is. ⚠ IMPORTED, NOT MIRRORED, since G1: the validation is
 *  app/lib/entityDeclare.ts, the module app/cadWorker.ts calls, because a declaration that
 *  mints groups cannot be allowed to mint two different sets in the tab and headlessly. */
function declareEntity(collect, id, spec) {
  collect?.(validateEntitySpec(id, spec));
}

/** Synchronous STEP → Shape. Mirror of app/cadWorker.ts importSTEPSync — replicad's
 *  own importSTEP is async only for `await blob.arrayBuffer()`; with the bytes already
 *  in hand the rest is synchronous OCC, which is what lets model code stay synchronous
 *  at every exec site. Keep the two in step. */
function importSTEPSync(r, bytes) {
  const oc = r.getOC();
  const [track, gc] = r.localGC();
  const fileName = `axle-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  oc.FS.writeFile(`/${fileName}`, view);
  try {
    const reader = track(new oc.STEPControl_Reader());
    if (!reader.ReadFile(fileName)) throw new Error("OCC could not parse the file as STEP");
    reader.TransferRoots(track(new oc.Message_ProgressRange()));
    return r.cast(track(reader.OneShape()));
  } finally {
    try { oc.FS.unlink(`/${fileName}`); } catch { /* already gone */ }
    gc();
  }
}

// ── THE PURE SCORING BUILD (t29-intake G2a · geometry-intake-plan.md §R10, HKH 2026-09-26) ─────
//
// ⭐⭐ WHY IT EXISTS. The rebuild gym rules a driver's REBUILD against its source with the overlay
// ruler, and a rebuild that reads the source's geometry in has rebuilt nothing. Round 0 tried to
// DETECT that by byte matching, and three rebuilds that do no rebuilding scored a recipe through
// the real service anyway: a size-switched api.importSTEP of pre-exported files, STEP text embedded
// in the code and read through api.getOC()'s file system and STEPControl_Reader, and the source's
// export with one byte appended. HKH's ruling: rule the rebuild in a build where reading geometry
// in is UNAVAILABLE, so an imported rebuild FAILS TO BUILD instead of being detected.
//
// What a pure build takes away (the kernel's JS bindings, enumerated 2026-09-26 on occ-js 1.0.0,
// 500 keys — see PURE_DENIED_KEY below for the rule that keeps a new reader from slipping in):
//   · api.importSTEP (and no assets are passed at all);
//   · api.deserializeShape (BREP text → shape, through BRepToolsWrapper.Read, no file needed);
//   · on the kernel object itself, so EVERY route to it is covered (api.getOC(), replicad's own
//     module, the require cache): the Emscripten FS, STEPControl_Reader, XSControl_Reader,
//     XSControl_WorkSession, IFSelect_WorkSession (ReadFile), StlAPI_Reader, the document and
//     data-model classes (TDocStd_*, XCAF*, StepData_StepModel, Interface_InterfaceModel), and
//     every static named Read* (BRepTools.Read, BRepToolsWrapper.Read, BinTools.Read, StlAPI.Read).
// Everything that BUILDS geometry is untouched: primitives, sketches, booleans, fillets, meshing,
// raw OCC construction — and BRepTools' other statics (replicad's OuterWire/UVBounds and the ruler's
// Clean still work).
//
// ⭐ AND IT WATCHES FOR TAMPERING. The ruler runs in the same JavaScript realm as the rebuild's code,
// so a rebuild that REPLACED a kernel boolean, a replicad method or a built-in (Math.abs, a typed
// array's method) could make the ruler read a false zero without importing anything. `check()`
// compares every own property of the kernel object, its classes and their prototypes, replicad's
// exports and their prototypes, and the realm's core built-ins (REALM_OBJECTS: the objects and their
// prototypes) against the snapshot taken when the window opened — and, since round 2 (review N4), the
// GLOBAL BINDINGS that name those built-ins (GLOBAL_BINDINGS: `globalThis.Math`, `globalThis.Float64Array`,
// … — descriptor and identity), because a rebuild could leave every built-in object untouched and simply
// point the global name at another one (`globalThis.Math = Object.create(Math)`). A change is refused
// (the rebuild does not build), and `leave()` puts the snapshot back. A NEW global the model creates is
// not a change to any of these and is not refused; the fresh worker per pure job discards it.
//
// ⚠ WHAT IT IS NOT: a sandbox. Model code still runs with the process's authority (the t22 security
// review: RCE by design, isolated per machine). It closes the routes from model code to the kernel's
// readers through JavaScript; a program that drives the raw wasm function table or schedules work to
// run after the job is outside it, and is stated in the lane handoff as a limit.
//
// ⚠ NON-PURE BUILDS ARE UNCHANGED: nothing below runs unless a caller passes `pure: true`.
/** The pure build's own version, reported by the geometry service beside a pure operand's facts so a
 *  ruling can be pinned to the rules it was built under (review m4). Bump it when what is taken away
 *  changes. */
export const PURE_BUILD_VERSION = "pure/1";
export const PURE_BUILD_SENTENCE = "this is a PURE scoring build: importing geometry, bound files and the kernel's file readers are switched off, so a model here can BUILD its geometry but never read it in. Rebuild the object from its parameters";

/** Kernel keys a pure build takes away: the file system, every reader and reader session, and the
 *  document / data-model classes a reader fills. A pattern, not a list, so a reader a future kernel
 *  build adds (IGESControl_Reader, RWStl, RWGltf_CafReader, DE_Wrapper …) is covered on arrival. */
const PURE_DENIED_KEY = /^FS$|Reader(?:_|$)|WorkSession$|^RW[A-Z]|^DE_|^TDocStd_|^TDF_|^XCAF|^PCDM|^StdStorage|^Storage_|^BinXCAF|^XmlXCAF|^BinTObj|^StepData_StepModel$|^Interface_InterfaceModel$|^IGES|^Vrml|^STEPCAFControl_Reader/;
/** Statics a pure build takes away on any kernel class: every Read* (BRepTools.Read, BinTools.Read, …). */
const PURE_DENIED_STATIC = /^Read/;

const pureRefusal = (what) => new Error(`${what} is unavailable — ${PURE_BUILD_SENTENCE}.`);
/** An api entry that a pure build refuses; outside one, the entry itself. */
const pureOr = (pure, what, fn) => (pure ? () => { throw pureRefusal(what); } : fn);

let pureState = null;   // { depth, restores, snapshot } while a pure window is open

// The realm's core built-ins the ruler leans on. A rebuild that replaced one of their methods could
// bend a measurement; `check()` refuses that.
const REALM_OBJECTS = () => [
  ["Object", Object], ["Object.prototype", Object.prototype], ["Function.prototype", Function.prototype],
  ["Array", Array], ["Array.prototype", Array.prototype], ["Math", Math], ["JSON", JSON], ["Number", Number],
  ["Number.prototype", Number.prototype], ["String.prototype", String.prototype], ["Map.prototype", Map.prototype],
  ["Set.prototype", Set.prototype], ["WeakMap.prototype", WeakMap.prototype], ["Promise", Promise],
  ["Promise.prototype", Promise.prototype], ["Reflect", Reflect], ["Error", Error], ["Error.prototype", Error.prototype],
  ["Date", Date], ["Symbol", Symbol], ["ArrayBuffer.prototype", ArrayBuffer.prototype], ["DataView.prototype", DataView.prototype],
  ["TypedArray.prototype", Object.getPrototypeOf(Uint8Array.prototype)], ["Uint8Array.prototype", Uint8Array.prototype],
  ["Uint32Array.prototype", Uint32Array.prototype], ["Int32Array.prototype", Int32Array.prototype],
  ["Float32Array.prototype", Float32Array.prototype], ["Float64Array.prototype", Float64Array.prototype],
  ["Uint16Array.prototype", Uint16Array.prototype],
  // Round 2 (review N4): the constructors whose statics the ruler or the kernel's glue can reach.
  ["String", String], ["Boolean", Boolean], ["Map", Map], ["Set", Set], ["WeakMap", WeakMap], ["ArrayBuffer", ArrayBuffer],
  ["DataView", DataView], ["TypedArray", Object.getPrototypeOf(Uint8Array)], ["Uint8Array", Uint8Array], ["Uint16Array", Uint16Array],
  ["Uint32Array", Uint32Array], ["Int32Array", Int32Array], ["Float32Array", Float32Array], ["Float64Array", Float64Array],
  ["WebAssembly", WebAssembly], ["WebAssembly.Memory.prototype", WebAssembly.Memory.prototype],
  // Round 3 (t29-gymfix round 1): the intrinsics code reaches WITHOUT a global name, which the ruler and the
  // answer use after the check — every for-of, spread and destructuring goes through an iterator prototype
  // (a pure B that replaced %ArrayIteratorPrototype%.next ran its own code inside the ruler, unrefused) — and
  // the remaining constructors and prototypes the realm hands out: RegExp, the primitive wrappers, the Error
  // subclasses, the remaining typed arrays, the generator and async function prototypes, weak references,
  // and the WebAssembly prototypes the kernel's glue calls through.
  ...realmIntrinsics(),
];

function realmIntrinsics() {
  const proto = Object.getPrototypeOf;
  const arrayIter = proto([][Symbol.iterator]());
  const gen = proto(function* () {}), asyncGen = proto(async function* () {});
  const pairs = (...ctors) => ctors.filter((C) => typeof C === "function").flatMap((C) => [[C.name, C], [`${C.name}.prototype`, C.prototype]]);
  return [
    ["%IteratorPrototype%", proto(arrayIter)], ["%ArrayIteratorPrototype%", arrayIter],
    ["%MapIteratorPrototype%", proto(new Map()[Symbol.iterator]())], ["%SetIteratorPrototype%", proto(new Set()[Symbol.iterator]())],
    ["%StringIteratorPrototype%", proto(""[Symbol.iterator]())], ["%RegExpStringIteratorPrototype%", proto(/./[Symbol.matchAll](""))],
    ["%GeneratorFunction.prototype%", gen], ["%GeneratorPrototype%", gen.prototype],
    ["%AsyncFunction.prototype%", proto(async function () {})],
    ["%AsyncGeneratorFunction.prototype%", asyncGen], ["%AsyncGeneratorPrototype%", asyncGen.prototype], ["%AsyncIteratorPrototype%", proto(asyncGen.prototype)],
    ["Symbol.prototype", Symbol.prototype], ["Boolean.prototype", Boolean.prototype], ["Date.prototype", Date.prototype], ["Function", Function],
    ["Proxy", Proxy], ["Atomics", Atomics],
    ...pairs(RegExp, BigInt, WeakSet, WeakRef, FinalizationRegistry, SharedArrayBuffer, globalThis.Iterator,
      EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError, AggregateError,
      Int8Array, Uint8ClampedArray, Int16Array, BigInt64Array, BigUint64Array),
    ...["Module", "Instance", "Table", "Global"].filter((k) => typeof WebAssembly[k] === "function").map((k) => [`WebAssembly.${k}.prototype`, WebAssembly[k].prototype]),
  ];
}

/** The GLOBAL BINDINGS a pure window protects (round 2, review N4): the names by which the ruler, the
 *  kernel's glue and replicad reach the built-ins. Checked by descriptor and identity on `globalThis`;
 *  only these names — a model that creates a new global of its own changes none of them. */
const GLOBAL_BINDINGS = [
  "Object", "Function", "Array", "Math", "JSON", "Number", "String", "Boolean", "Symbol", "BigInt", "Map", "Set",
  "WeakMap", "WeakSet", "WeakRef", "Promise", "Reflect", "Proxy", "Error", "TypeError", "RangeError", "Date",
  "ArrayBuffer", "SharedArrayBuffer", "DataView", "Int8Array", "Uint8Array", "Uint8ClampedArray", "Int16Array",
  "Uint16Array", "Int32Array", "Uint32Array", "Float32Array", "Float64Array", "BigInt64Array", "BigUint64Array",
  "WebAssembly", "globalThis", "parseFloat", "parseInt", "isFinite", "isNaN",
  // Round 3 (t29-gymfix round 1): the names of the intrinsics added to REALM_OBJECTS.
  "RegExp", "Atomics", "WeakRef", "FinalizationRegistry", "EvalError", "ReferenceError", "SyntaxError", "URIError",
  "AggregateError", "Iterator",
];
// ⚠ ECMAScript's own built-ins only: Node's web APIs (TextEncoder, queueMicrotask, …) are lazy getters on
// globalThis that REPLACE themselves on first use, so their descriptors change under an honest build.

function snapshotRealm(r, oc) {
  const objs = new Map();   // object → the name a refusal calls it
  const add = (o, name) => { if (o && (typeof o === "object" || typeof o === "function") && !objs.has(o)) objs.set(o, name); };
  for (const [name, o] of REALM_OBJECTS()) add(o, name);
  add(oc, "the kernel");
  for (const k of Object.keys(oc)) {
    const d = Object.getOwnPropertyDescriptor(oc, k);
    if (d && "value" in d && typeof d.value === "function") {
      add(d.value, `the kernel's ${k}`);
      // Its prototype and every ancestor up to Object.prototype (round 3, t29-gymfix round 1): the kernel's
      // handles inherit delete/clone/isDeleted from the binding layer's base prototype, which no kernel key
      // names — a pure B that replaced its `delete` ran its own code inside the ruler, unrefused.
      for (let p = d.value.prototype; p && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
        add(p, p === d.value.prototype ? `the kernel's ${k}.prototype` : "the kernel's handle base prototype");
      }
    }
  }
  add(r, "replicad");
  for (const k of Object.keys(r)) {
    const d = Object.getOwnPropertyDescriptor(r, k);
    if (d && "value" in d && typeof d.value === "function") {
      add(d.value, `replicad's ${k}`);
      // replicad's classes: their prototype chain up to Object.prototype (Shape3D → Shape …).
      for (let p = d.value.prototype; p && p !== Object.prototype; p = Object.getPrototypeOf(p)) add(p, `replicad's ${p.constructor?.name ?? k}.prototype`);
    }
  }
  const snap = [];
  for (const [o, name] of objs) {
    const keys = Reflect.ownKeys(o);
    snap.push({ o, name, keys, keySet: new Set(keys), descs: keys.map((k) => Object.getOwnPropertyDescriptor(o, k)) });
  }
  // The global bindings: a PARTIAL entry — only these names are compared and restored, and a global the
  // model adds is neither "added" here nor deleted on leave.
  const gkeys = GLOBAL_BINDINGS.filter((k) => Object.prototype.hasOwnProperty.call(globalThis, k));
  snap.push({ o: globalThis, name: "globalThis", keys: gkeys, keySet: new Set(gkeys), descs: gkeys.map((k) => Object.getOwnPropertyDescriptor(globalThis, k)), partial: true });
  return snap;
}

// Object.is, not ===: a snapshot of Number.NaN must equal Number.NaN.
const sameDesc = (a, b) => !!a && !!b && Object.is(a.value, b.value) && a.get === b.get && a.set === b.set;

/**
 * Open a pure window on the kernel. Returns `{ leave, check }`:
 *   leave()  restores every denied property and, if the window found tampering, the snapshot;
 *   check()  → [] when the kernel, replicad and the core built-ins are as the window found them, else
 *            the changed properties by name (the caller refuses the build).
 * Nested windows share the outermost one; only the outermost leave() restores.
 */
export function enterPureKernel(r) {
  const oc = r.getOC();
  if (pureState) {
    pureState.depth++;
    let left = false;
    return { leave: () => { if (!left) { left = true; pureState.depth--; } }, check: () => checkPure() };
  }
  // Snapshot BEFORE the denials, so the snapshot is the kernel as every other build sees it.
  const snapshot = snapshotRealm(r, oc);
  const restores = [];
  const getters = new Set();
  const deniedOn = new Map();   // object → Set of its denied keys
  const denied = [];
  const deny = (obj, key, label) => {
    const desc = Object.getOwnPropertyDescriptor(obj, key);
    if (!desc || !desc.configurable) return;
    const get = () => { throw pureRefusal(label); };
    getters.add(get);
    Object.defineProperty(obj, key, { configurable: true, enumerable: desc.enumerable, get, set: get });
    restores.push(() => Object.defineProperty(obj, key, desc));
    if (!deniedOn.has(obj)) deniedOn.set(obj, new Set());
    deniedOn.get(obj).add(key);
    denied.push(label.replace(/^the kernel's /, ""));
  };
  for (const key of Object.keys(oc)) {
    if (PURE_DENIED_KEY.test(key)) { deny(oc, key, `the kernel's ${key}`); continue; }
    const d = Object.getOwnPropertyDescriptor(oc, key);
    const v = d && "value" in d ? d.value : null;
    if (typeof v !== "function") continue;
    for (const s of Object.getOwnPropertyNames(v)) {
      if (PURE_DENIED_STATIC.test(s)) deny(v, s, `the kernel's ${key}.${s}`);
    }
  }
  pureState = { depth: 1, restores, snapshot, getters, deniedOn, denied };
  let left = false;
  return {
    leave: () => {
      if (left) return;
      left = true;
      if (--pureState.depth > 0) return;
      const st = pureState;
      pureState = null;
      for (const undo of st.restores.splice(0).reverse()) { try { undo(); } catch { /* keep restoring the rest */ } }
      // Put the realm back as the window found it, whatever the model changed.
      for (const { o, keys, keySet, descs, partial } of st.snapshot) {
        if (!partial) {
          for (const k of Reflect.ownKeys(o)) {
            if (!keySet.has(k)) { try { delete o[k]; } catch { /* non-configurable */ } }
          }
        }
        keys.forEach((k, i) => {
          if (!sameDesc(Object.getOwnPropertyDescriptor(o, k), descs[i])) { try { Object.defineProperty(o, k, descs[i]); } catch { /* non-configurable */ } }
        });
      }
    },
    check: () => checkPure(),
  };
}

/** What a pure window took away, by name — for a caller that reports it. [] outside a window. */
export const pureDenied = () => (pureState ? [...pureState.denied] : []);

function checkPure() {
  if (!pureState) return [];
  const changed = [];
  for (const { o, name, keys, keySet, descs, partial } of pureState.snapshot) {
    if (!partial) {
      for (const k of Reflect.ownKeys(o)) {
        if (!keySet.has(k)) changed.push(`${name}.${String(k)} (added)`);
      }
    }
    const mine = pureState.deniedOn.get(o);
    keys.forEach((k, i) => {
      const d = Object.getOwnPropertyDescriptor(o, k);
      if (sameDesc(d, descs[i])) return;
      // A property the window itself replaced is expected to differ — while it still holds the
      // window's own getter. A model that swapped THAT getter is tampering too.
      if (mine?.has(k) && d && pureState.getters.has(d.get)) return;
      changed.push(`${name}.${String(k)}${d ? "" : " (deleted)"}`);
    });
  }
  return changed;
}

/** Mirror of cadWorker's buildApi() — keep in sync (checked by check-api-contract).
 *  `collect` receives api.anchor() declarations, same contract as the worker.
 *  `assets` is name → bytes for model code that imports stored geometry (t9-step).
 *  `collectEntity` receives api.entity() declarations — APPENDED, not slotted beside
 *  `collect`, because several probe scripts call `buildApi(r)` / `buildApi(r, collect)`
 *  positionally and an inserted parameter would have shifted `assets` under them.
 *  `collectJoint` receives api.joint() declarations (t46-api-joint), APPENDED for the same
 *  reason — every positional caller of this function stays correct.
 *  `opts.pure` (t29-intake §R10, APPENDED too): the PURE scoring build — importSTEP and
 *  deserializeShape refuse, and `assets` is ignored. The kernel's readers are taken away by
 *  enterPureKernel, which runModel opens around the build. */
export function buildApi(r, collect, assets, collectEntity, collectJoint, opts = {}) {
  const pure = opts?.pure === true;
  if (pure) assets = undefined;
  return {
    // Primitives — the extent-bearing ones go through guardExtents (§3 F14 / K3 P3).
    // ⚠ Keep the KEYS literal: scripts/lib/apiKeys.mjs harvests them to hold this mirror
    // and cadWorker's together, and it reads text, not runtime values.
    makeBox: r.makeBox, makeCylinder: guardExtents("makeCylinder", r.makeCylinder),
    makeSphere: guardExtents("makeSphere", r.makeSphere),
    makeEllipsoid: guardExtents("makeEllipsoid", r.makeEllipsoid),
    makeSolid: r.makeSolid, makeBaseBox: guardExtents("makeBaseBox", r.makeBaseBox),
    // Sketcher
    Sketcher: r.Sketcher,
    // Drawing / 2D
    draw: r.draw, drawCircle: guardExtents("drawCircle", r.drawCircle),
    drawEllipse: guardExtents("drawEllipse", r.drawEllipse),
    drawRectangle: guardExtents("drawRectangle", r.drawRectangle),
    drawRoundedRectangle: guardExtents("drawRoundedRectangle", r.drawRoundedRectangle),
    drawPolysides: r.drawPolysides, drawSingleCircle: r.drawSingleCircle,
    drawText: r.drawText, drawParametricFunction: r.drawParametricFunction,
    drawPointsInterpolation: r.drawPointsInterpolation, drawFaceOutline: r.drawFaceOutline,
    // Sketch shortcuts
    sketchCircle: guardExtents("sketchCircle", r.sketchCircle),
    sketchRectangle: guardExtents("sketchRectangle", r.sketchRectangle),
    sketchPolysides: r.sketchPolysides,
    sketchRoundedRectangle: guardExtents("sketchRoundedRectangle", r.sketchRoundedRectangle),
    sketchEllipse: guardExtents("sketchEllipse", r.sketchEllipse), sketchHelix: r.sketchHelix,
    sketchFaceOffset: r.sketchFaceOffset, sketchText: r.sketchText,
    // Compound / multi-part
    compoundShapes: r.compoundShapes, makeCompound: r.makeCompound,
    // Wire / face / geometry constructors
    makeHelix: r.makeHelix, makePolygon: r.makePolygon, makeOffset: r.makeOffset,
    makeLine: r.makeLine, makeFace: r.makeFace, makeVertex: r.makeVertex,
    makeCircle: r.makeCircle, makeEllipse: r.makeEllipse, makeEllipseArc: r.makeEllipseArc,
    makeBezierCurve: r.makeBezierCurve, makeThreePointArc: r.makeThreePointArc,
    makeTangentArc: r.makeTangentArc,
    assembleWire: r.assembleWire, addHolesInFace: r.addHolesInFace,
    weldShellsAndFaces: r.weldShellsAndFaces,
    // Plane helpers
    makePlane: r.makePlane, makePlaneFromFace: r.makePlaneFromFace,
    createNamedPlane: r.createNamedPlane,
    // Advanced extrusion / sweep
    loft: r.loft, revolution: r.revolution, genericSweep: r.genericSweep,
    twistExtrude: r.twistExtrude, complexExtrude: r.complexExtrude,
    // Measurement
    measureVolume: r.measureVolume, measureArea: r.measureArea,
    measureLength: r.measureLength, measureDistanceBetween: r.measureDistanceBetween,
    // 2D booleans
    fuse2D: r.fuse2D, cut2D: r.cut2D, intersect2D: r.intersect2D,
    // Orthographic projection (OCC exact HLR) — { visible, hidden } Drawings
    drawProjection: r.drawProjection, makeProjectedEdges: r.makeProjectedEdges,
    ProjectionCamera: r.ProjectionCamera, lookFromPlane: r.lookFromPlane,
    // Serialization — in a pure build, reading a serialized shape in is reading geometry in (§R10).
    deserializeShape: pureOr(pure, "api.deserializeShape", r.deserializeShape),
    // Type guards
    isShape3D: r.isShape3D, isWire: r.isWire,
    // Raw OCC access + bridge
    getOC: () => r.getOC(),
    cast: r.cast, downcast: r.downcast, shapeType: r.shapeType, iterTopo: r.iterTopo,
    // Advanced curve/surface helpers
    makeBSplineApproximation: r.makeBSplineApproximation,
    makeNonPlanarFace: r.makeNonPlanarFace, getSingleFace: r.getSingleFace,
    // WASM memory scopes
    localGC: r.localGC, GCWithScope: r.GCWithScope,
    // Named mating anchor (see cadWorker.ts for the full contract + rationale)
    anchor: declareAnchor.bind(null, collect),
    // Named spatial entity — a bay/zone/family the manifest can point interactions at.
    // Build-reported bounds, never stored (ADR-4); see cadWorker.ts for the full contract.
    entity: declareEntity.bind(null, collectEntity),
    // Declared degree of freedom — the program saying its own rig (spine S4). Costs no
    // geometry: it records a typed DOF against an anchor this same code declares, and the
    // build merges it into `data.joints` as a DERIVED set. The contract, the validation and
    // the ball expansion live in app/lib/jointDeclare.ts, shared with cadWorker rather than
    // mirrored here, because this declaration writes.
    joint: declareJoint.bind(null, collectJoint),
    // One number moves a part along a track (t46-api-path): a parts-less master and one
    // table-driven link per moving segment, emitted through the anchor and joint collectors.
    // Returns { length, stations }. Contract: app/lib/jointPath.ts.
    path: declarePath.bind(null, collect, collectJoint),
    // Imported B-rep geometry by asset name (t9-step) — bytes resolved before main()
    // runs, so this is synchronous like every other api call. Throws on an unbound
    // name rather than returning nothing: an empty shape would surface later as a
    // blank drawing or a zero-part export.
    importSTEP: (name) => {
      // ⛔ A pure scoring build reads no geometry in, whatever is bound (§R10). Checked FIRST, so the
      // refusal is the same sentence whether or not the name is bound.
      if (pure) throw pureRefusal(`api.importSTEP(${JSON.stringify(String(name))})`);
      if (typeof name !== "string" || !name)
        throw new Error('api.importSTEP(name): name must be the asset\'s name, e.g. api.importSTEP("hull.step")');
      const bytes = assets?.[name];
      if (!bytes) {
        const known = Object.keys(assets ?? {});
        // ⚠ The empty-map sentence describes the BINDING this build was handed, never a file
        // store — the engine cannot see one. It used to say "This model has no attached
        // files.", which was FALSE the moment someone had uploaded a file and not bound it
        // (Notebook fe81f7ff). The literal is mirrored by NO_BINDING_SENTENCE in
        // mcp/lib/stepBinding.js, where the worker recognises it and adds what the file
        // store actually holds; test:stepbinding pins the two equal.
        throw new Error(`api.importSTEP("${name}"): no asset by that name is bound to this model.`
          + (known.length ? ` Bound: ${known.map(k => `"${k}"`).join(", ")}.` : " No geometry asset is bound to this model — an uploaded or attached file is not a build input until it is bound as a geometry asset."));
      }
      try {
        return importSTEPSync(r, bytes);
      } catch (err) {
        // OCC's own failure text names neither the file nor the operation.
        throw new Error(`api.importSTEP("${name}"): could not read this file as STEP — ${err?.message ?? String(err)}`);
      }
    },
    // Constants
    DEG2RAD: Math.PI / 180, RAD2DEG: 180 / Math.PI,
  };
}

function bbox(vertices) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < vertices.length; i += 3) {
    const x = vertices[i], y = vertices[i + 1], z = vertices[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  return { minX, maxX, minY, maxY, minZ, maxZ, sizeX: maxX - minX, sizeY: maxY - minY, sizeZ: maxZ - minZ };
}

/**
 * Execute model code exactly as cadWorker does. Returns:
 * { ok, error?, parts: [{ name, bbox, obb, volume, vertexCount, solids, smallestSolidMm3? }], overall, elapsedMs }
 * Shapes are meshed and deleted — safe to call repeatedly (sweeps).
 *
 * opts.edges: also attach mesh.edgeLines (flat segment-endpoint pairs from
 * shape.meshEdges — the exact cadWorker call, app/cadWorker.ts:76-84) so the
 * widget viewer can draw the CAD edge overlay. Default OFF — sweeps/validate
 * don't pay for edges they never read.
 *
 * opts.interference: measure the REAL shared volume of every pair whose bounding boxes
 * penetrate, while the shapes are still alive, and return it as `interference` (a Map keyed
 * by pairKey(i, j)). Default OFF because it costs a boolean per suspect pair — but any
 * caller that reports overlaps to a human or an agent MUST pass it, or the report degrades
 * to the bounding-box guess this whole exercise exists to retire.
 *
 * opts.joints: the model's `ModelJoint[]`. Supplying them turns on the SWEPT-COLLISION pass —
 * every joint posed across its declared min→max, with the real intersection volume re-measured
 * at each step (`swept`, and `opts.swept` for its knobs). Absent ⇒ no sweep, and the verdict
 * says nothing about what the rig reaches. It is the one input here that does not come from
 * `code`: joints are model data, so no default can supply them.
 *
 * opts.pieceVolumes: a Set of part names. Every part reports `solids`, the number of solids its
 * shape holds (app/lib/connectivity.ts countPieces; null when the walk threw). A part whose name is
 * in this Set, holding 2 to PIECE_VOLUME_CAP solids, also reports `smallestSolidMm3`. When the Set
 * is absent no volume is read: push, /validate, /execute and drawings pay the walk alone. Only
 * certify's sweep (scripts/headless/sweep.mjs) passes it.
 *
 * opts.keepShapes: also return `shapes`, the LIVE named parts `[{ name, shape }]` in the order the
 * model returned them, so a caller can measure them after the build (the geometry service's
 * /overlay job hands two builds' shapes to app/lib/overlayRuler.ts). ⚠ The caller then OWNS them:
 * delete them when done, in the same thread, before the next build. Default off, and nothing else
 * in the result changes — every other caller gets exactly what it got before. Absent on a failed
 * build: a build that threw returns no shapes.
 *
 * opts.pure (t29-intake §R10): the PURE scoring build — no assets, no importSTEP, no
 * deserializeShape, and the kernel's file system and readers taken away for the whole build
 * (enterPureKernel). A model that reads geometry in FAILS TO BUILD with the pure sentence; a model
 * that changes the kernel, replicad or a core built-in is refused the same way. Default off: a
 * non-pure build runs exactly the code path it always did.
 */
export async function runModel(code, opts = {}) {
  const r = await initReplicad();
  const oc = r.getOC();
  if (opts.pure !== true) return runModelIn(r, oc, code, opts);
  const win = enterPureKernel(r);
  try {
    const res = await runModelIn(r, oc, code, { ...opts, assets: undefined });
    const tampered = win.check();
    if (res.ok && tampered.length) {
      return {
        ok: false,
        error: `the model changed ${tampered.length === 1 ? "a property" : `${tampered.length} properties`} of the kernel, replicad or the language's built-ins (${tampered.slice(0, 4).join(", ")}${tampered.length > 4 ? ", …" : ""}) — refused, because ${PURE_BUILD_SENTENCE}, and a model that rewrites the instrument that measures it cannot be measured`,
        parts: [], anchors: [], declaredJoints: null, elapsedMs: res.elapsedMs, pure: true,
      };
    }
    return { ...res, pure: true };
  } finally {
    win.leave();
  }
}

async function runModelIn(r, oc, code, opts) {
  const t0 = Date.now();
  // Visible to the catch below — the profiler is the only thing that knows which
  // operation an OCC pointer-throw came out of (t25-w3).
  let profRef = null;
  try {
    // Named anchors are a build output — this is the headless discovery path an
    // agent uses to find out what a model offers to mate against.
    const anchorMap = new Map();
    // Same for named entities — this is the headless discovery path for "what can be
    // selected and acted on in this model", and it must agree with the tab's answer.
    const entityMap = new Map();
    // ⚠ An ARRAY, not a Map: a duplicate joint name is REFUSED rather than overwritten
    // (resolveDeclaredJoints). Last-wins is right for an anchor, which is a handle; a joint
    // owns PARTS, and dropping the first declaration would leave them moving with nothing.
    const jointDecls = [];
    // A name api.path() registered cannot be shared (app/lib/jointPath.ts); otherwise unchanged.
    const rawApi = buildApi(r, collectAnchorInto(anchorMap), opts.assets, e => entityMap.set(e.id, e), collectJointInto(jointDecls), opts.pure === true ? { pure: true } : undefined);
    // t8-7: the op-level split of exec. On by default because this IS the agent's
    // only window into build cost — the browser console is not available to a
    // headless push. `opts.profile: false` opts out. ⚠ restore() runs in a finally
    // and BEFORE meshing, or mesh/meshEdges land in the exec profile and every
    // share is quoted against the wrong denominator.
    const prof = opts.profile === false ? null : profileApi(rawApi);
    profRef = prof;
    const api = prof ? prof.api : rawApi;
    const tExec0 = Date.now();
    let result;
    let compounds = null;
    openCompoundWatch();
    try {
      const execFn = new Function("api", `${code}\nreturn main(api);`);
      result = execFn(api);
    } finally {
      compounds = closeCompoundWatch();   // in the finally, so a failed build leaves nothing behind
      prof?.restore();
    }
    const execMs = Date.now() - tExec0;
    const ops = compactProfile(prof?.report());
    // ⚠ `declaredJoints: null`, not `[]` — the soundness/swept vocabulary of this file. A build
    // that did not finish CANNOT TELL what its code declares, and `[]` is the claim "it
    // declares none", which mergeDeclaredJoints would act on by deleting the model's rig.
    if (!result) return { ok: false, error: "main() returned nothing", parts: [], anchors: [], declaredJoints: null, elapsedMs: Date.now() - t0 };

    // ⭐ Resolved AFTER main() returned, because a joint may name an anchor declared further
    // down the file — and inside this try, so an unresolvable anchor or a declaration cycle is
    // a legible BUILD ERROR rather than a joint that quietly is not there. The same shared
    // module app/cadWorker.ts calls: the tab and this headless door cannot report two
    // different rigs for one program.
    const declaredJoints = resolveDeclaredJoints(jointDecls, [...anchorMap.values()]);
    // ⭐ G1: a subassembly's children must be families THIS build declares — checked after main()
    // returned, inside this try, the same call app/cadWorker.ts makes.
    checkDeclaredEntities([...entityMap.values()]);
    // ⚠⚠ `declaredJoints`, NEVER `joints`, and the name is load-bearing rather than verbose.
    // `opts.joints` on this same function means the model's STORED rig, handed in so the
    // swept-collision pass can sweep it. This is the opposite direction — what the code just
    // DECLARED, on its way out to be merged into that stored rig. One word for two concepts is
    // how a reader comes to pass one where the other belongs
    // [[feedback_shared_word_is_not_shared_concept]], and here that would sweep a model
    // against the joints it declares instead of the joints it has.

    const namedParts = Array.isArray(result)
      ? result
      : [{ name: "model", shape: result }];

    const tMesh0 = Date.now();
    const parts = namedParts.map(({ name, shape }) => {
      const mesh = shape.mesh(MESH_OPTS);
      if (opts.edges) {
        try {
          const edges = shape.meshEdges(MESH_OPTS);
          mesh.edgeLines = edges?.lines ?? [];
          try { mesh.edgeStyles = classifyCadEdges(oc, shape, edges.edgeGroups); } catch { /* retain fixed edges */ }
        }
        catch { mesh.edgeLines = []; /* edges are decoration — never fail the build for them */ }
      }
      let volume = null;
      try { volume = r.measureVolume(shape); } catch { /* compounds can fail */ }
      const bb = mesh.vertices?.length ? bbox(mesh.vertices) : null;
      // The oriented blank (t14-sweep B1b) — must be taken while the shape is still
      // alive, and AFTER mesh() so AddOBB reuses that triangulation. Mirrors
      // cadWorker's call site exactly; both go through app/lib/obb.ts.
      const ob = bb
        ? orientedExtents(oc, shape.wrapped, { w: bb.sizeX, d: bb.sizeY, h: bb.sizeZ })
        : null;
      // How many solids this part is (app/lib/connectivity.ts), read after mesh() while the shape is
      // alive. Plain numbers only: the geometry service serializes this object. A piece volume is
      // read only for the names a sweep hands over in opts.pieceVolumes.
      const pc = countPieces(oc, shape.wrapped, { volumes: !!opts.pieceVolumes?.has?.(name) });
      return {
        name, bbox: bb, obb: ob, volume, vertexCount: (mesh.vertices?.length ?? 0) / 3,
        solids: pc.solids,
        ...(pc.smallestSolidMm3 != null ? { smallestSolidMm3: pc.smallestSolidMm3 } : {}),
        mesh,
      };
    });
    const meshMs = Date.now() - tMesh0;

    // ⚠ Must run while `namedParts` still holds live shapes. runModel never deletes them
    // (they die with the process / the GC), but a caller that measures LATER has only the
    // meshes — which is exactly how the overlap rule ended up comparing boxes.
    const tInt0 = Date.now();
    let interference = null;
    const interferenceOpts = resolveMeasureOpts(opts.interference);
    if (interferenceOpts) {
      try {
        interference = measureInterference(oc, namedParts.map(({ name, shape }, i) => ({
          name, shape, bb: parts[i]?.bbox ?? null,
        })), interferenceOpts);
      } catch (e) {
        // No map ⇒ every overlap finding hedges and says it could not measure. Never a
        // silent pass: the degraded state is visible in the message the agent reads.
        console.warn(`[runner] interference sweep failed — overlap findings fall back to bounding boxes: ${e?.message ?? e}`);
      }
    }
    const interferenceMs = Date.now() - tInt0;

    // ⚠ SAME WINDOW, SAME REASON as the interference pass above — this reads the B-rep, and
    // every caller downstream of the mesh pass has only meshes. It is the first check in this
    // engine that asks whether each SOLID is actually a solid; everything else reads the
    // triangulation, which is how a single solid holding more volume than its own bounding box
    // has been passing green (scripts/headless/probe-solid-soundness.mjs, 7 of 7).
    //
    // ⭐ IT RIDES `opts.interference`'s SWITCH BY DEFAULT, and that is deliberate. Both passes
    // answer the same question — "is this build being REPORTED to a human or an agent?" — so
    // tying them means no reporting caller can forget to ask for one of the two: the geometry
    // service's /validate route and buildVerdict() both get it by construction, with no edit.
    // `opts.soundness` overrides in either direction when a caller genuinely wants one and not
    // the other — the escape hatch is named rather than implied [[feedback_degrade_dont_remove]].
    //
    // ⚠⚠ RIDING THE SWITCH IS NOT ENOUGH FOR A MULTI-POINT CALLER, and the S1 build proved it.
    // The default hands EVERY point the full per-build budget, so a sweep pays it N times over.
    // scripts/headless/sweep.mjs therefore passes `soundness` EXPLICITLY, from
    // `soundnessOptsForPoints()` — the same shape as `exhaustiveOptsForPoints`. Any new caller
    // that builds the same code many times must do the same, or it silently blows its own clock.
    const tSnd0 = Date.now();
    let soundness = null;
    const soundnessSpec = opts.soundness === undefined ? (interferenceOpts ? true : false) : opts.soundness;
    const soundnessOpts = soundnessSpec === false || soundnessSpec == null
      ? null
      : (soundnessSpec === true ? {} : soundnessSpec);
    if (soundnessOpts) {
      try {
        soundness = measureSoundness(oc, namedParts.map(({ name, shape }) => ({ name, shape })), soundnessOpts);
      } catch (e) {
        // Left null ⇒ soundnessProblems() reports "no soundness check ran on this build"
        // rather than silence. A verdict that could not look must never read as a clean one.
        console.warn(`[runner] soundness pass failed — the verdict will say it could not check the solids: ${e?.message ?? e}`);
      }
    }
    const soundnessMs = Date.now() - tSnd0;

    // ⭐⭐ THE SWEPT PASS (t7-sweptcheck) — the same window again, and the first check that asks
    // about a pose this build never produced. Everything above measures the model AS BUILT, which
    // is joints-at-rest, always; a rig is INVISIBLE AT REST (app/lib/jointTree.ts), so the Base
    // Cabinet's door swung through its own side panel through a declared 0–100° range with every
    // instrument green (Notebook bdb97023). This poses each joint across its range and re-measures
    // the real intersection volume at each step.
    //
    // ⚠ IT DOES NOT RIDE `opts.interference`'s SWITCH, and that is not an oversight. Interference
    // and soundness are derivable from the CODE, so a default can decide for them. Joints are
    // MODEL DATA — nothing in `code` mentions them — so there is nothing to default to: a caller
    // that has the rig passes `opts.joints`, and one that does not gets silence rather than a
    // guess. `opts.swept` tunes it (steps / budgetMs / maxPairs); `false` turns it off with the
    // joints still in hand.
    //
    // ⚠ AND IT IS NOT ON THE INTERACTIVE PATH. app/cadWorker.ts does not call this: a sweep is the
    // interference cost multiplied by the step count, and a slider drag must not pay it.
    const tSwp0 = Date.now();
    let swept = null;
    const sweptOpts = opts.swept === false || opts.swept == null ? (opts.swept === false ? null : {}) : (opts.swept === true ? {} : opts.swept);
    if (Array.isArray(opts.joints) && opts.joints.length && sweptOpts) {
      try {
        swept = measureSweptCollision(
          oc,
          namedParts.map(({ name, shape }, i) => ({ name, shape, bb: parts[i]?.bbox ?? null })),
          opts.joints,
          // The rest verdicts the interference pass just produced, keyed over THIS SAME array —
          // so the baseline ("which pairs are already inside each other before anything moves")
          // costs nothing when it has already been paid for.
          { ...sweptOpts, restVerdicts: interference },
        );
      } catch (e) {
        // ⚠⚠ NOT LEFT NULL ANY MORE, AND THAT USED TO READ AS CLEAN (t7-sweepdoor).
        // `null` is this pass's encoding for "no joints were supplied" — sweptProblems() turns it
        // into SILENCE, deliberately, because most models have no rig. A THROW was writing the
        // same value, so a sweep that crashed was indistinguishable from one nobody asked for: it
        // dropped `sweptMs` with it (the `swept ?` in `timings` below), left zero findings, and
        // its only trace was this console.warn — which an MCP caller, whose whole point is that
        // there is no browser console, never sees. Interference and soundness both leave a VISIBLE
        // degraded state on throw; this was the one pass that did not
        // [[feedback_silent_catch_hides_holes]].
        // Now the throw becomes a finding, so it travels to every reader of the verdict through
        // the machinery that was already there. `sweptFailure` lives in app/lib/sweptCollision.ts
        // because that module CONSTRUCTS both rule ids and nothing else may (guard S27) — a
        // `rule:` literal here would trip it, and rightly.
        swept = sweptFailure(String(e?.message ?? e));
        console.warn(`[runner] swept-collision pass failed — this verdict says nothing about what the joints reach: ${e?.message ?? e}`);
      }
    }
    const sweptMs = Date.now() - tSwp0;

    const withGeom = parts.filter(p => p.bbox);
    const overall = withGeom.length ? {
      minX: Math.min(...withGeom.map(p => p.bbox.minX)), maxX: Math.max(...withGeom.map(p => p.bbox.maxX)),
      minY: Math.min(...withGeom.map(p => p.bbox.minY)), maxY: Math.max(...withGeom.map(p => p.bbox.maxY)),
      minZ: Math.min(...withGeom.map(p => p.bbox.minZ)), maxZ: Math.max(...withGeom.map(p => p.bbox.maxZ)),
    } : null;
    if (overall) {
      overall.sizeX = overall.maxX - overall.minX;
      overall.sizeY = overall.maxY - overall.minY;
      overall.sizeZ = overall.maxZ - overall.minZ;
    }

    return {
      ok: true, parts, overall, anchors: [...anchorMap.values()], elapsedMs: Date.now() - t0,
      // The api.joint() declarations, resolved against THIS build's anchors (spine S4).
      // ⭐ An ARRAY here is a claim the consumer acts on: `[]` means "this code declares no
      // joints" and the merge deletes the derived set accordingly, while an ABSENT/null field
      // means "this build cannot tell" and the merge must do nothing. Keep the two tellable
      // apart at every hop — services/geometry/server.mjs builds its /validate response
      // field-by-field, which is exactly how `anchors` was silently dropped for months.
      declaredJoints,
      // Stamped even when empty — [] is "this code declares none", absent is "nobody looked".
      entityReport: { v: ENTITY_REPORT_VERSION, codeHash: createHash("sha256").update(code).digest("hex"), entities: [...entityMap.values()] },
      // A Map — in-process only. ⚠ services/geometry/server.mjs strips it before any
      // response is serialized (JSON.stringify would render a Map as `{}`).
      interference,
      // ⚠ A PLAIN ARRAY, and that is load-bearing rather than a style choice — see the Map
      // warning three lines up. `[]` means the pass ran and found nothing; `null` means nobody
      // looked, and soundnessProblems() says so out loud rather than reading as clean.
      soundness,
      // ⚠ A PLAIN ARRAY OR `null`, for the same serialization reason as `soundness` — and here
      // `null` means the sweep did not run (no joints were supplied, or it threw), which
      // sweptProblems() reports as SILENCE rather than as a hole. That asymmetry is argued in
      // full on sweptProblems; it is the one absence in this file that is not a claim.
      swept,
      // Booleans given a compound whose solids touch or overlap (app/lib/compoundWatch.ts).
      compounds,
      // Mirrors the cadWorker message's `timings` field for field, so the two
      // build verdicts an agent can receive describe cost the same way.
      timings: { execMs, meshMs, ...(interferenceOpts ? { interferenceMs } : {}), ...(soundnessOpts ? { soundnessMs } : {}), ...(swept ? { sweptMs } : {}), ...(ops ? { ops } : {}) },
      // LIVE shapes, only when asked (see opts.keepShapes above). Never serialize this field.
      ...(opts.keepShapes ? { shapes: namedParts } : {}),
    };
  } catch (e) {
    // Decoded through the ONE helper rather than inline, so this verdict and cadWorker's
    // cannot describe the same OCC throw differently — and so the 1.0.0 value type is
    // handled in one place instead of six (app/lib/occError.ts, §3 F4, §8 K3 P1).
    const msg = occErrorText(e, ocFrom(r));
    // ⭐ t25-w3: say WHERE. `Cannot read properties of undefined (reading 0)` with no line,
    // no operation and a verdict telling the agent to "fix ONLY the broken operation" is
    // an instruction that cannot be followed — the reporting driver rewrote its placement
    // logic wholesale. Appends only; the message prefix stays byte-identical so the learned
    // -rule citations that match on it keep matching (app/lib/execError.ts).
    // ⚠ `profRef` is captured OUTSIDE the try, because the throw can happen before or after
    // `prof` is assigned and a `let` declared in the try body is not in scope here.
    return {
      ok: false,
      error: attributeExecError(msg, e, code, profRef?.failedOp?.() ?? null),
      parts: [], anchors: [], declaredJoints: null, elapsedMs: Date.now() - t0,
    };
  }
}

/**
 * Execute model code and serialize the result to a CAD interchange format.
 * format: "step" (named multi-part assembly) | "stl" (single mesh, parts compounded).
 * Returns a Buffer.
 */
export async function exportModel(code, format = "step") {
  const r = await initReplicad();
  const api = buildApi(r);
  const execFn = new Function("api", `${code}\nreturn main(api);`);
  const result = execFn(api);
  if (!result) throw new Error("main() returned nothing");
  const named = Array.isArray(result) ? result : [{ name: "model", shape: result }];

  let blob;
  if (format === "step") {
    blob = await r.exportSTEP(
      named.map(({ shape, name }) => ({ shape, name: name ?? "part" })),
      { modelUnit: "MM" }
    );
  } else if (format === "stl") {
    const shape = named.length === 1 ? named[0].shape : r.compoundShapes(named.map(p => p.shape));
    blob = shape.blobSTL({ tolerance: 0.05, angularTolerance: 0.3 });
  } else {
    throw new Error(`Unsupported format: ${format} (use "step" or "stl")`);
  }
  return Buffer.from(await blob.arrayBuffer());
}

/** Parse `const name = value; // [min:max]` annotations (same grammar as Studio).
 * Also recognizes `[0:1] toggle` and `[0:N] choices: a|b|c` — values stay numeric
 * (toggle 0/1, enum index), so sweeps exercise every topology branch automatically. */
export function parseParams(code) {
  const params = [];
  const re = /const\s+(\w+)\s*=\s*(-?[\d.]+)\s*;?\s*\/\/[^\[\n]*\[(-?[\d.]+):(-?[\d.]+)\]([^\n]*)/g;
  let m;
  while ((m = re.exec(code))) {
    const p = { name: m[1], value: parseFloat(m[2]), min: parseFloat(m[3]), max: parseFloat(m[4]) };
    const tail = m[5] ?? "";
    const choices = tail.match(/choices:\s*([\w][\w \-|]*)/);
    if (choices) { p.kind = "enum"; p.choices = choices[1].split("|").map(s => s.trim()).filter(Boolean); }
    else if (/\btoggle\b/.test(tail)) p.kind = "toggle";
    params.push(p);
  }
  return params;
}

/** The COMPLEMENT of parseParams: numeric consts that carry NO `// [min:max]` annotation.
 *
 * `axle explain` prints these beside the parameters so the answer to "why won't --param take
 * railLength?" is on the page instead of in the file: the const exists, it is a number, and
 * nothing declared a range for it. It sits HERE, beside parseParams, so the const grammar has
 * one home — a second reader of `const NAME = 10;` in cli.mjs would drift from this one the
 * day the annotation grammar grows. Same scope rule as parseParams (anywhere in the code, not
 * only top level), so what this lists and what --param refuses are the same set. */
export function parsePlainConsts(code) {
  const annotated = new Set(parseParams(code).map((p) => p.name));
  const out = [];
  const re = /const\s+(\w+)\s*=\s*(-?[\d.]+)\s*;?[ \t]*(?:\/\/[^\n]*)?(?=\r?\n|$)/g;
  let m;
  while ((m = re.exec(code))) {
    if (!annotated.has(m[1])) out.push({ name: m[1], value: parseFloat(m[2]) });
  }
  return out;
}

/** Rewrite a parameter literal in code (same mechanism as Studio's slider). */
export function setParam(code, name, value) {
  return code.replace(new RegExp(`(const\\s+${name}\\s*=\\s*)-?[\\d.]+`), `$1${value}`);
}
