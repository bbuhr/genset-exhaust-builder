import { EPS, Vec3, anyPerpendicular, round4 } from './math3d.ts';
import type {
  ArcPrimitive3D,
  BoundingBox2D,
  CADLayerName,
  Entity2D,
  Flange3D,
  PartGeometry3D,
  ProjectedAnchor,
  Projection2D,
  StraightPrimitive3D,
  ViewType,
} from './types.ts';

interface ViewCamera {
  view: ViewType;
  title: string;
  u: Vec3;
  v: Vec3;
  w: Vec3;
}

const ISO_W = new Vec3(1, -1, 1).normalized();
const ISO_U = new Vec3(0, 0, 1).cross(ISO_W).normalized();
const ISO_V = ISO_W.cross(ISO_U).normalized();

export const VIEW_CAMERAS: Record<ViewType, ViewCamera> = {
  FRONT: {
    view: 'FRONT',
    title: 'VISTA FRONTAL',
    u: new Vec3(1, 0, 0),
    v: new Vec3(0, 0, 1),
    w: new Vec3(0, -1, 0),
  },
  TOP: {
    view: 'TOP',
    title: 'VISTA SUPERIOR',
    u: new Vec3(1, 0, 0),
    v: new Vec3(0, 1, 0),
    w: new Vec3(0, 0, 1),
  },
  LEFT_SIDE: {
    view: 'LEFT_SIDE',
    title: 'VISTA LATERAL ESQUERDA',
    u: new Vec3(0, -1, 0),
    v: new Vec3(0, 0, 1),
    w: new Vec3(-1, 0, 0),
  },
  ISOMETRIC: {
    view: 'ISOMETRIC',
    title: 'VISTA ISOMÉTRICA',
    u: ISO_U,
    v: ISO_V,
    w: ISO_W,
  },
};

function projectPt(cam: ViewCamera, p: Vec3): [number, number] {
  return [round4(p.dot(cam.u)), round4(p.dot(cam.v))];
}

function projectCircleOrEllipse(
  cam: ViewCamera,
  center: Vec3,
  normal: Vec3,
  radius: number,
  layer: CADLayerName,
  visibility: 'visible' | 'hidden' = 'visible',
): Entity2D {
  const [cx, cy] = projectPt(cam, center);
  const cosTilt = Math.abs(normal.normalized().dot(cam.w));
  if (cosTilt > 1 - 1e-5) {
    return {
      entityType: 'circle',
      layer,
      cx,
      cy,
      radius: round4(radius),
      visibility,
    };
  }
  const majorRaw = cam.w.cross(normal.normalized());
  const major3d = majorRaw.norm() < EPS ? anyPerpendicular(cam.w) : majorRaw.normalized();
  const [mu, mv] = projectPt(cam, major3d);
  const rotDeg = round4((Math.atan2(mv, mu) * 180) / Math.PI);
  return {
    entityType: 'ellipse',
    layer,
    cx,
    cy,
    rx: round4(radius),
    ry: round4(Math.max(0.01, radius * cosTilt)),
    rotationDeg: rotDeg,
    visibility,
  };
}

function projectStraight(
  cam: ViewCamera,
  prim: StraightPrimitive3D,
  pipeRadius: number,
  hasStartFlange: boolean,
  hasEndFlange: boolean,
  isFirst: boolean,
  isLast: boolean,
  entities: Entity2D[],
): void {
  const p0 = new Vec3(...prim.pStart);
  const p1 = new Vec3(...prim.pEnd);
  const d = new Vec3(...prim.direction).normalized();

  const [u0, v0] = projectPt(cam, p0);
  const [u1, v1] = projectPt(cam, p1);
  if (Math.hypot(u1 - u0, v1 - v0) > 1e-3) {
    entities.push({
      entityType: 'line',
      layer: 'EIXOS',
      x1: u0,
      y1: v0,
      x2: u1,
      y2: v1,
      visibility: 'visible',
    });
  }

  if (Math.abs(d.dot(cam.w)) > 1 - 1e-5) {
    if (isFirst || isLast) {
      entities.push(
        projectCircleOrEllipse(cam, d.dot(cam.w) > 0 ? p1 : p0, d, pipeRadius, 'GEOMETRIA'),
      );
    }
    return;
  }

  const lat = d.cross(cam.w).normalized();
  const endWallPoint = (
    base: Vec3,
    cutAngle: number,
    cutTilt: [number, number, number] | null | undefined,
    signLat: number,
  ): Vec3 => {
    const radial = lat.scale(signLat * pipeRadius);
    if (cutAngle > 0 && cutTilt) {
      const tiltV = new Vec3(...cutTilt).normalized();
      const offsetAlongD = radial.dot(tiltV) * Math.tan((cutAngle * Math.PI) / 180);
      return base.add(radial).add(d.scale(offsetAlongD));
    }
    return base.add(radial);
  };

  const a0 = endWallPoint(p0, prim.startCutAngleDeg, prim.startCutTiltDir, 1);
  const a1 = endWallPoint(p1, prim.endCutAngleDeg, prim.endCutTiltDir, 1);
  const b0 = endWallPoint(p0, prim.startCutAngleDeg, prim.startCutTiltDir, -1);
  const b1 = endWallPoint(p1, prim.endCutAngleDeg, prim.endCutTiltDir, -1);

  const [ax0, ay0] = projectPt(cam, a0);
  const [ax1, ay1] = projectPt(cam, a1);
  const [bx0, by0] = projectPt(cam, b0);
  const [bx1, by1] = projectPt(cam, b1);

  entities.push({ entityType: 'line', layer: 'GEOMETRIA', x1: ax0, y1: ay0, x2: ax1, y2: ay1, visibility: 'visible' });
  entities.push({ entityType: 'line', layer: 'GEOMETRIA', x1: bx0, y1: by0, x2: bx1, y2: by1, visibility: 'visible' });

  const emitEndCap = (
    base: Vec3,
    cutAngle: number,
    cutTilt: [number, number, number] | null | undefined,
    pa: [number, number],
    pb: [number, number],
    outward: Vec3,
  ) => {
    if (cutAngle > 0 && cutTilt) {
      const tiltV = new Vec3(...cutTilt).normalized();
      const kV = d.cross(tiltV).normalized();
      if (Math.abs(kV.dot(cam.w)) > 0.95) {
        entities.push({ entityType: 'line', layer: 'GEOMETRIA', x1: pa[0], y1: pa[1], x2: pb[0], y2: pb[1], visibility: 'visible' });
      } else {
        const pts: [number, number][] = [];
        const tanA = Math.tan((cutAngle * Math.PI) / 180);
        for (let step = 0; step <= 24; step++) {
          const psi = 2 * Math.PI * (step / 24);
          const sOff = pipeRadius * tanA * Math.cos(psi);
          const pt = base
            .add(d.scale(sOff))
            .add(tiltV.scale(pipeRadius * Math.cos(psi)))
            .add(kV.scale(pipeRadius * Math.sin(psi)));
          pts.push(projectPt(cam, pt));
        }
        entities.push({ entityType: 'polyline', layer: 'GEOMETRIA', points: pts, closed: true, visibility: 'visible' });
      }
    } else if (Math.abs(outward.dot(cam.w)) < 1e-4) {
      entities.push({ entityType: 'line', layer: 'GEOMETRIA', x1: pa[0], y1: pa[1], x2: pb[0], y2: pb[1], visibility: 'visible' });
    } else {
      entities.push(projectCircleOrEllipse(cam, base, outward, pipeRadius, 'GEOMETRIA'));
    }
  };

  if (isFirst && !hasStartFlange) {
    emitEndCap(p0, prim.startCutAngleDeg, prim.startCutTiltDir, [ax0, ay0], [bx0, by0], d.neg());
  }
  if (isLast && !hasEndFlange) {
    emitEndCap(p1, prim.endCutAngleDeg, prim.endCutTiltDir, [ax1, ay1], [bx1, by1], d);
  }
}

function projectArc(
  cam: ViewCamera,
  prim: ArcPrimitive3D,
  pipeRadius: number,
  entities: Entity2D[],
): void {
  const center = new Vec3(...prim.center);
  const pStart = new Vec3(...prim.pStart);
  const pEnd = new Vec3(...prim.pEnd);
  const tStart = new Vec3(...prim.tStart).normalized();
  const bendDir = new Vec3(...prim.bendDir).normalized();
  const nPlane = tStart.cross(bendDir).normalized();
  const angRad = (prim.angleDeg * Math.PI) / 180;

  if (Math.abs(nPlane.dot(cam.w)) > 1 - 1e-5) {
    const [cx, cy] = projectPt(cam, center);
    const [sx, sy] = projectPt(cam, pStart);
    const [ex, ey] = projectPt(cam, pEnd);
    const r0x = sx - cx;
    const r0y = sy - cy;
    const [t0x, t0y] = projectPt(cam, tStart);
    const ccw = r0x * t0y - r0y * t0x > 0;
    const aStart = round4((Math.atan2(sy - cy, sx - cx) * 180) / Math.PI);
    const aEnd = round4((Math.atan2(ey - cy, ex - cx) * 180) / Math.PI);

    entities.push({
      entityType: 'arc',
      layer: 'EIXOS',
      cx,
      cy,
      radius: round4(prim.radiusMm),
      startAngleDeg: aStart,
      endAngleDeg: aEnd,
      ccw,
      visibility: 'visible',
    });
    entities.push({
      entityType: 'arc',
      layer: 'GEOMETRIA',
      cx,
      cy,
      radius: round4(prim.radiusMm + pipeRadius),
      startAngleDeg: aStart,
      endAngleDeg: aEnd,
      ccw,
      visibility: 'visible',
    });
    if (prim.radiusMm - pipeRadius > EPS) {
      entities.push({
        entityType: 'arc',
        layer: 'GEOMETRIA',
        cx,
        cy,
        radius: round4(prim.radiusMm - pipeRadius),
        startAngleDeg: aStart,
        endAngleDeg: aEnd,
        ccw,
        visibility: 'visible',
      });
    }
    return;
  }

  const steps = 24;
  const clPts: [number, number][] = [];
  const sideA: [number, number][] = [];
  const sideB: [number, number][] = [];
  let fallbackLat = nPlane;

  for (let s = 0; s <= steps; s++) {
    const theta = angRad * (s / steps);
    const pt = center
      .sub(bendDir.scale(prim.radiusMm * Math.cos(theta)))
      .add(tStart.scale(prim.radiusMm * Math.sin(theta)));
    const tang = tStart.scale(Math.cos(theta)).add(bendDir.scale(Math.sin(theta))).normalized();
    clPts.push(projectPt(cam, pt));

    const sil = tang.cross(cam.w);
    let lat: Vec3;
    if (sil.norm() > 1e-4) {
      lat = sil.normalized();
      fallbackLat = lat;
    } else {
      lat = fallbackLat;
    }
    sideA.push(projectPt(cam, pt.add(lat.scale(pipeRadius))));
    sideB.push(projectPt(cam, pt.sub(lat.scale(pipeRadius))));
  }

  entities.push({ entityType: 'polyline', layer: 'EIXOS', points: clPts, closed: false, visibility: 'visible' });
  entities.push({ entityType: 'polyline', layer: 'GEOMETRIA', points: sideA, closed: false, visibility: 'visible' });
  entities.push({ entityType: 'polyline', layer: 'GEOMETRIA', points: sideB, closed: false, visibility: 'visible' });
}

function projectFlange(cam: ViewCamera, fl: Flange3D, entities: Entity2D[]): void {
  const cf = new Vec3(...fl.centerFace);
  const n = new Vec3(...fl.outwardNormal).normalized();
  const cBack = cf.sub(n.scale(fl.thicknessMm));
  const rf = fl.outerDiameterMm / 2;
  const rp = fl.pipeOuterDiameterMm / 2;

  const alignment = Math.abs(n.dot(cam.w));
  const vis: 'visible' | 'hidden' = n.dot(cam.w) >= -1e-4 ? 'visible' : 'hidden';

  if (alignment > 1 - 1e-5) {
    entities.push(projectCircleOrEllipse(cam, cf, n, rf, 'FLANGES', vis));
    entities.push(projectCircleOrEllipse(cam, cf, n, rp, 'GEOMETRIA', vis));
    if (fl.boltCount && fl.boltCircleDiameterMm && fl.boltHoleDiameterMm) {
      const pcdR = fl.boltCircleDiameterMm / 2;
      const holeR = fl.boltHoleDiameterMm / 2;
      entities.push(projectCircleOrEllipse(cam, cf, n, pcdR, 'EIXOS', vis));
      let uFl = anyPerpendicular(n);
      let vFl = n.cross(uFl).normalized();
      if (Math.abs(cam.v.dot(n)) < 0.9) {
        vFl = cam.v.sub(n.scale(cam.v.dot(n))).normalized();
        uFl = vFl.cross(n).normalized();
      }
      for (let k = 0; k < fl.boltCount; k++) {
        const ang = (fl.boltAngleOffsetDeg * Math.PI) / 180 + 2 * Math.PI * (k / fl.boltCount);
        const hCenter = cf.add(vFl.scale(pcdR * Math.cos(ang))).add(uFl.scale(pcdR * Math.sin(ang)));
        const [hx, hy] = projectPt(cam, hCenter);
        entities.push({
          entityType: 'circle',
          layer: 'FLANGES',
          cx: hx,
          cy: hy,
          radius: round4(holeR),
          visibility: vis,
        });
      }
    }
  } else if (alignment < 1e-5) {
    const lat = n.cross(cam.w).normalized();
    const c1 = projectPt(cam, cf.add(lat.scale(rf)));
    const c2 = projectPt(cam, cf.sub(lat.scale(rf)));
    const c3 = projectPt(cam, cBack.sub(lat.scale(rf)));
    const c4 = projectPt(cam, cBack.add(lat.scale(rf)));
    entities.push({
      entityType: 'polyline',
      layer: 'FLANGES',
      points: [c1, c2, c3, c4],
      closed: true,
      visibility: 'visible',
    });
  } else {
    entities.push(projectCircleOrEllipse(cam, cf, n, rf, 'FLANGES', 'visible'));
    entities.push(projectCircleOrEllipse(cam, cBack, n, rf, 'FLANGES', 'visible'));
    entities.push(projectCircleOrEllipse(cam, cf, n, rp, 'GEOMETRIA', 'visible'));
    const lat = n.cross(cam.w).normalized();
    const pTopF = projectPt(cam, cf.add(lat.scale(rf)));
    const pTopB = projectPt(cam, cBack.add(lat.scale(rf)));
    const pBotF = projectPt(cam, cf.sub(lat.scale(rf)));
    const pBotB = projectPt(cam, cBack.sub(lat.scale(rf)));
    entities.push({ entityType: 'line', layer: 'FLANGES', x1: pTopF[0], y1: pTopF[1], x2: pTopB[0], y2: pTopB[1], visibility: 'visible' });
    entities.push({ entityType: 'line', layer: 'FLANGES', x1: pBotF[0], y1: pBotF[1], x2: pBotB[0], y2: pBotB[1], visibility: 'visible' });
  }
}

export function computeBBox2D(entities: Entity2D[]): BoundingBox2D {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const ent of entities) {
    if (ent.entityType === 'line') {
      xs.push(ent.x1, ent.x2);
      ys.push(ent.y1, ent.y2);
    } else if (ent.entityType === 'circle' || ent.entityType === 'arc') {
      xs.push(ent.cx - ent.radius, ent.cx + ent.radius);
      ys.push(ent.cy - ent.radius, ent.cy + ent.radius);
    } else if (ent.entityType === 'ellipse') {
      const m = Math.max(ent.rx, ent.ry);
      xs.push(ent.cx - m, ent.cx + m);
      ys.push(ent.cy - m, ent.cy + m);
    } else if (ent.entityType === 'polyline') {
      for (const pt of ent.points) {
        xs.push(pt[0]);
        ys.push(pt[1]);
      }
    } else if (ent.entityType === 'text') {
      xs.push(ent.x - ent.height, ent.x + ent.height * Math.max(1, ent.text.length * 0.6));
      ys.push(ent.y - ent.height, ent.y + ent.height);
    }
  }
  if (xs.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  }
  const minX = round4(Math.min(...xs));
  const maxX = round4(Math.max(...xs));
  const minY = round4(Math.min(...ys));
  const maxY = round4(Math.max(...ys));
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: round4(maxX - minX),
    height: round4(maxY - minY),
  };
}

export function determineRecommendedViews(geom3d: PartGeometry3D): ViewType[] {
  const sz = geom3d.boundingBox.size;
  const pipeOd = geom3d.effectivePipeOdMm;
  const hasYVar = sz[1] > pipeOd + 1;
  const hasZVar = sz[2] > pipeOd + 1;

  const views: ViewType[] = ['FRONT'];
  if (hasYVar) views.push('TOP');
  if (hasYVar && hasZVar) views.push('LEFT_SIDE');

  for (const prim of geom3d.primitives) {
    if (prim.kind === 'straight') {
      for (const tilt of [prim.startCutTiltDir, prim.endCutTiltDir]) {
        if (tilt && Math.abs(tilt[1]) > 0.3 && !views.includes('TOP')) {
          views.push('TOP');
        }
      }
    }
  }
  views.push('ISOMETRIC');
  return views;
}

export function generateProjections(geom3d: PartGeometry3D): Record<ViewType, Projection2D> {
  const pipeR = geom3d.effectivePipeOdMm / 2;
  const hasStartFlange = geom3d.flanges.some((f) => f.positionLabel === 'start');
  const hasEndFlange = geom3d.flanges.some((f) => f.positionLabel === 'end');
  const nPrims = geom3d.primitives.length;

  const result = {} as Record<ViewType, Projection2D>;

  for (const viewKey of Object.keys(VIEW_CAMERAS) as ViewType[]) {
    const cam = VIEW_CAMERAS[viewKey];
    const entities: Entity2D[] = [];
    geom3d.primitives.forEach((prim, idx) => {
      if (prim.kind === 'straight') {
        projectStraight(
          cam,
          prim,
          pipeR,
          hasStartFlange,
          hasEndFlange,
          idx === 0,
          idx === nPrims - 1,
          entities,
        );
      } else {
        projectArc(cam, prim, pipeR, entities);
      }
    });
    for (const fl of geom3d.flanges) {
      projectFlange(cam, fl, entities);
    }

    const projectedAnchors: ProjectedAnchor[] = geom3d.dimensionAnchors.map((anc) => ({
      code: anc.code,
      label: anc.label,
      dimType: anc.dimType,
      value: anc.value,
      unit: anc.unit,
      p1_2d: anc.p1_3d ? projectPt(cam, new Vec3(...anc.p1_3d)) : undefined,
      p2_2d: anc.p2_3d ? projectPt(cam, new Vec3(...anc.p2_3d)) : undefined,
      vertex_2d: anc.vertex_3d ? projectPt(cam, new Vec3(...anc.vertex_3d)) : undefined,
    }));

    result[viewKey] = {
      view: viewKey,
      title: cam.title,
      entities,
      dimensions: [],
      boundingBox: computeBBox2D(entities),
      projectedAnchors,
    };
  }
  return result;
}
