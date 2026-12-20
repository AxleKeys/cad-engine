                                                                  
                                                     

// Triples of [first segment, segment count, kind]. Unlisted segments are features.
export const TANGENT_EDGE = 1;
export const SURFACE_SEAM = 2;

export function classifyCadEdges(oc                     , shape          , groups                                                             )           {
  const faces = shape.faces;
  const owned         = [];
  const incident = new Map                                                           ();
  try {
    for (const face of faces) {
      for (const edge of face.edges) {
        owned.push(edge);
        const prior = incident.get(edge.hashCode);
        if (!prior) incident.set(edge.hashCode, { edge, faces: [face], collision: false });
        else if (edge.wrapped.IsSame(prior.edge.wrapped)) prior.faces.push(face);
        else prior.collision = true;
      }
    }
    const ranges           = [];
    for (const { edgeId, start, count } of groups) {
      const entry = incident.get(edgeId);
      if (!entry || entry.collision) continue;
      const edge = entry.edge.wrapped;
      let kind = 0;
      try {
        if (oc.BRep_Tool.Degenerated(edge) || entry.faces.some(face => oc.BRep_Tool.IsClosed(edge, face.wrapped))) {
          kind = SURFACE_SEAM;
        } else if (entry.faces.length === 2) {
          const [a, b] = entry.faces;
          let continuity = oc.BRep_Tool.Continuity(edge, a.wrapped, b.wrapped);
          if (continuity === oc.GeomAbs_Shape.GeomAbs_C0) {
            continuity = oc.BRepLib.ContinuityOfFaces(edge, a.wrapped, b.wrapped, 0.001);
          }
          if (continuity !== oc.GeomAbs_Shape.GeomAbs_C0) kind = TANGENT_EDGE;
        }
      } catch { /* Preserve an edge when the kernel cannot classify this join. */ }
      if (kind) ranges.push(start / 2, count / 2, kind);
    }
    return ranges;
  } finally {
    for (const edge of owned) edge.delete();
    for (const face of faces) face.delete();
  }
}
