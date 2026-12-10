# Islecraft progress (resume: paste the original spec + this file + existing files)
Done: B1 = package.json, vite.config.ts, tsconfig.json, index.html, style.css (root); B2 = src/town/{types,grid}.ts; B3 = {dualGrid,ocean}.ts; B4 = {textures,camera}.ts; B5 = mesher/{buckets,foundationMesher,buildingMesher}.ts
Stack: three ~0.187 (+@types/three), TS ~7.0, Vite ^8.4; lint = `tsc --noEmit`; strict + verbatimModuleSyntax (use `import type`)
DOM: #app, #palette, #toast(.show), #sun(0..1), #btn-{undo,redo,grid,sound,share,shot,export,import,clear}, #file-import; button.swatch role=radio aria-checked style="--c:#hex"; grid/sound use aria-pressed
types: PALETTE[14]{name,wall,roof}, Vec2{x,z}, Quad<T>, CornerKind, Town=Map<VoxelKey,paletteIdx>, voxelKey/keyCell/keyLevel, levelBottom/levelTop(L); WATER_LEVEL, FOUNDATION_HEIGHT, STORY_HEIGHT, MAX_LEVEL, CHUNKS_PER_SIDE, SLATE_IRON, TRIM_WHITE, STONE, LAWN
Grid{vertices,cells,vertexCells(unsorted),boundaryVertex,radius,findCell}; GridCell{id,verts(CCW),center,neighbors,edgeNormals,edgeMidpoints,edgeLengths,chunk}; edge i = verts[i]->[i+1]
grid.ts: createGrid(), createRng(seed), signedArea>0 = CCW; 822 cells, radius ~15.3, corners 48-132 deg
dualGrid: buildDualTopology(grid)->DualVertex{cells(CCW),spokes,angles,closed}[]; mapQuadBilinear(q,u,v); cellCorners(grid,c); Filled=(cell)=>boolean (per level)
classifyCorner(grid,dual,v,cell,filled)->{kind,offset}; buildFootprint(grid,dual,cell,filled,rounding?,segments?)->OutlinePoint{x,z,ox,oz,edge,exposed,curve}[]; offsetPoint(p,d). All meshers must use these
ocean: new Ocean(grid){group,update(t),setHover(Vec2|null),setGridVisible,setColors(water,horizon),setShore([ax,az,bx,bz..] = exposed level-0 footprint segments),dispose}
textures: createMaterials()->{plaster,roof,stone,plain} Lambert; geometry needs position,normal,uv (world units),color (hue + AO + moss); shadowUniforms{uShadowTint,uShadowLift}
camera: new CameraRig(canvas,grid.radius){camera,controls,update(dt s),resize(w,h),dispose}; LEFT unused; AO: GTAOPass, skipped on software WebGL; right click vs drag = move threshold
mesher: createBuckets()->{plaster,roof,stone,plain} GeometryBucket{face,wall,cap,prism,box,arch,ring,walls,build()->geo|null}; ctx MeshContext{grid,dual,town,buckets}; tone,aoPaint,has,hash01,facades,lerp2
meshFoundationCell(ctx,cell), meshBuildingCell(ctx,cell,level>=1); flat caps at levelTop(L) always emitted (roofs sit on top); isTerrace(grid,town,cell,level) => NO roof; B7 dirty radius >= MAX_LAWN_CELLS(6) rings
Next: B6 = src/town/mesher/roofMesher.ts + src/town/{fx,audio,persistence}.ts
