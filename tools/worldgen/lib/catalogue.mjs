/**
 * The pillar shapes that are baked. Every pillar in the world is one of these,
 * turned, scaled and sunk to a different depth, so a dozen shapes read as
 * hundreds of different pillars.
 *
 * Sizes are in metres and follow the reference photos: towers 25 to 50 m
 * across and 200 to 300 m tall, standing on wider shoulders.
 *
 * Plants: in the photos most towers carry streaks of green down their walls,
 * so the towers and groups have more wall plants than the default
 * (`wallPlants` above 1), and the needles of the central group, whose walls
 * are half hidden by trees in the main photo, have the most. Seen from across
 * the valley the towers wear a cap of crowns, so the trees on their summits and
 * ledges are grown larger (`topTrees`).
 *
 * @type {import("./pillar.mjs").PillarSpec[]}
 */
export const SHAPES = [
  // Slender towers.
  { id: "spire-a", topTrees: 1.5, wallPlants: 1.3, kind: "spire", height: 255, radiusU: 25, radiusV: 20, cell: 10, core: 0.66, shoulder: 0.62, skirt: 0.22 },
  { id: "spire-b", topTrees: 1.5, wallPlants: 1.3, kind: "spire", height: 235, radiusU: 30, radiusV: 22, cell: 11, core: 0.6, shoulder: 0.56, lean: [0.012, -0.008], skirt: 0.22 },
  { id: "spire-c", topTrees: 1.5, wallPlants: 1.3, kind: "spire", height: 272, radiusU: 34, radiusV: 21, cell: 11, core: 0.55, shoulder: 0.65, fingers: 0.2, skirt: 0.22 },
  { id: "spire-d", topTrees: 1.5, wallPlants: 1.3, kind: "spire", height: 205, radiusU: 32, radiusV: 29, cell: 12, core: 0.62, shoulder: 0.53, skirt: 0.22 },
  { id: "spire-e", topTrees: 1.5, wallPlants: 1.3, kind: "spire", height: 228, radiusU: 16, radiusV: 14, cell: 9, core: 0.85, shoulder: 0.66, taper: 0.08, lean: [-0.02, 0.01], skirt: 0.22 },
  // Slim spires, for the crowded stone forest across the valley: seen from afar, most of the
  // pillars in the photos are this slender.
  { id: "spire-f", topTrees: 1.5, wallPlants: 1.3, kind: "spire", height: 246, radiusU: 13, radiusV: 11, cell: 8, core: 0.82, shoulder: 0.6, fingers: 0.12, taper: 0.1, lean: [0.012, 0.018], skirt: 0.18, budget: 0.8 },
  { id: "spire-g", topTrees: 1.5, wallPlants: 1.3, kind: "spire", jointAngle: 0.4, height: 262, radiusU: 19, radiusV: 9.5, cell: 8.5, core: 0.7, shoulder: 0.62, fingers: 0.16, taper: 0.12, skirt: 0.18, budget: 0.8 },
  // Needles: slim towers for the hand-placed groups, which stand on hills so that most of
  // their height shows.
  { id: "needle-a", kind: "spire", height: 96, radiusU: 9, radiusV: 7.5, cell: 6, core: 0.9, shoulder: 0.6, taper: 0.16, ribs: 0.9, treeScale: 1.0, wallPlants: 2.6, skirt: 0.1, voxelScale: 0.55, budget: 0.7 },
  { id: "needle-b", kind: "spire", jointAngle: 0, height: 88, radiusU: 13, radiusV: 8, cell: 8.5, core: 0.6, shoulder: 0.6, fingers: 0.1, taper: 0.14, ribs: 0.9, treeScale: 1.0, wallPlants: 2.6, lean: [0.015, 0.01], skirt: 0.1, voxelScale: 0.55, budget: 0.9 },
  { id: "needle-c", kind: "spire", height: 80, radiusU: 11.5, radiusV: 10, cell: 8, core: 0.62, shoulder: 0.62, fingers: 0.08, taper: 0.18, ribs: 0.9, treeScale: 1.0, wallPlants: 2.6, skirt: 0.1, voxelScale: 0.55, budget: 0.9 },
  // Rock heads: stubs that stand out of the trees close to the viewpoint. Their joints are
  // welded, so each is one block, with beds that have weathered into rounded courses. As in
  // the photo, a head stands on a broad foot of lower blocks (the outer columns are a shoulder
  // of about half the height) and narrows as it rises, to a rounded top with a tuft of shrubs.
  { id: "head-a", kind: "stub", height: 46, radiusU: 8, radiusV: 6.5, cell: 4.4, clefts: 0, core: 0.55, shoulder: 0.42, taper: 0.5, rough: 1.0, lumps: 0.35, ribs: 0, slabs: true, blocks: 1.1, blockSize: [5.6, 4.2], crownEdge: 2.2, wallPlants: 0.25, treeScale: 0.55, skirt: 0.05, voxelScale: 0.42, budget: 1.5 },
  { id: "head-b", kind: "stub", height: 40, radiusU: 7, radiusV: 6, cell: 4.8, clefts: 0, core: 0.95, shoulder: 0.62, taper: 0.2, rough: 1.0, lumps: 0.35, ribs: 0, slabs: true, blocks: 1.4, blockSize: [4.8, 3.3], wallPlants: 0.3, treeScale: 0.5, lean: [0.03, -0.02], skirt: 0.05, voxelScale: 0.42, budget: 1.3 },
  // A leaning column, the right-hand head in the photo: its top is a ledge of shrubs. The lean is
  // in the shape's own axes; turned by 215° where it stands, it leans to the right of the view.
  { id: "head-c", kind: "stub", height: 42, radiusU: 4.8, radiusV: 4.2, cell: 4.2, clefts: 0, core: 0.8, shoulder: 0.5, taper: 0.3, rough: 1.0, lumps: 0.35, ribs: 0, slabs: true, blocks: 1.1, blockSize: [5.2, 4.0], crownEdge: 1.8, wallPlants: 0.3, treeScale: 0.8, lean: [-0.16, -0.11], skirt: 0.05, voxelScale: 0.42, budget: 1.3 },
  // Groups of towers on one base.
  { id: "cluster-a", topTrees: 1.5, wallPlants: 1.6, kind: "cluster", height: 252, radiusU: 48, radiusV: 31, cell: 12, core: 0.4, shoulder: 0.65, fingers: 0.2, voxelScale: 1.25, budget: 1.5, skirt: 0.22 },
  { id: "cluster-b", topTrees: 1.5, wallPlants: 1.6, kind: "cluster", height: 226, radiusU: 40, radiusV: 36, cell: 13, core: 0.45, shoulder: 0.60, fingers: 0.14, voxelScale: 1.25, budget: 1.5, skirt: 0.22 },
  // A fin: what is left of a wall between two joints.
  { id: "wall-a", topTrees: 1.5, kind: "cluster", jointAngle: 0, height: 240, radiusU: 68, radiusV: 15, cell: 12, core: 0.72, shoulder: 0.66, fingers: 0.1, voxelScale: 1.25, budget: 1.5, skirt: 0.22 },
  // Pieces of the plateau rim.
  { id: "massif-a", topTrees: 1.3, kind: "massif", jointAngle: 0, height: 300, radiusU: 120, radiusV: 82, cell: 18, core: 0.78, shoulder: 0.62, fingers: 0.22, taper: 0.06, skirt: 0.14, voxelScale: 1.8, budget: 1.7 },
  { id: "massif-b", topTrees: 1.3, kind: "massif", jointAngle: 0, height: 292, radiusU: 88, radiusV: 104, cell: 17, core: 0.74, shoulder: 0.58, fingers: 0.25, taper: 0.06, skirt: 0.14, voxelScale: 1.8, budget: 1.7 },
];

/** Grid spacing and triangle budgets. `draft` is for quick looks while tuning. */
export const QUALITY = {
  full: {
    voxel: 0.8,
    canopyVoxel: 0.9,
    rockLods: [
      { error: 0.14, maxTriangles: 36000 },
      { error: 0.5, maxTriangles: 9000 },
      { error: 1.6, maxTriangles: 2400 },
      { error: 5, maxTriangles: 640 },
    ],
    canopyLods: [
      { error: 0.2, maxTriangles: 22000 },
      { error: 0.6, maxTriangles: 6000 },
      { error: 1.6, maxTriangles: 1600 },
      { error: 4.5, maxTriangles: 440 },
    ],
  },
  draft: {
    voxel: 1.25,
    canopyVoxel: 1.3,
    rockLods: [
      { error: 0.3, maxTriangles: 30000 },
      { error: 0.8, maxTriangles: 9000 },
      { error: 2, maxTriangles: 2400 },
      { error: 5, maxTriangles: 700 },
    ],
    canopyLods: [
      { error: 0.35, maxTriangles: 20000 },
      { error: 0.8, maxTriangles: 6000 },
      { error: 2, maxTriangles: 1600 },
      { error: 4.5, maxTriangles: 500 },
    ],
  },
};
