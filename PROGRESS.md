# Islecraft progress (resume: paste the original spec + this file + existing files)
Done: B1 = root configs/HTML/CSS; B2 = src/town/{types,grid}.ts; B3 = {dualGrid,ocean}.ts; B4 = {textures,camera}.ts; B5 = mesher/{buckets,foundationMesher,buildingMesher}.ts; B6 = mesher/roofMesher.ts + {fx,audio,persistence}.ts
Stack: three ~0.187 (+@types/three), TS ~7.0, Vite ^8.4; lint = `tsc --noEmit`; strict + verbatimModuleSyntax (`import type`)
DOM: #app, #palette, #toast(.show), #sun(0..1), #btn-{undo,redo,grid,sound,share,shot,export,import,clear}, #file-import; button.swatch role=radio aria-checked style="--c:#hex"; grid/sound use aria-pressed
types: PALETTE[14]{name,wall,roof}, Town=Map<VoxelKey,paletteIdx>, voxelKey/keyCell/keyLevel, levelBottom/levelTop(L), WATER_LEVEL, FOUNDATION_HEIGHT, STORY_HEIGHT, MAX_LEVEL, CHUNKS_PER_SIDE
grid/dualGrid: createGrid() (822 cells, r~15.3); buildDualTopology(grid); buildFootprint/offsetPoint/classifyCorner
ocean/textures/camera: Ocean{group,update,setHover,setGridVisible,setColors,setShore,dispose}; createMaterials()+shadowUniforms; CameraRig(canvas,r){camera,controls,update,resize,dispose}
meshers: createBuckets(); meshFoundationCell(ctx,c); meshBuildingCell(ctx,c,L); meshRoofCell(ctx,c,L) (skips isTerrace, clusters ridges, tower landmarks); dirty BFS >= MAX_LAWN_CELLS(6) rings
fx: new ParticleFx(){mesh,burst(x,y,z,hex,kind?),update(dt),dispose}
audio: new TownAudio(){enabled,setEnabled,toggle,unlock,playPlace(L),playRemove(L),playPaint,dispose}
persistence: encodeTown/decodeTown, readTownFromHash/writeTownToHash, saveTownLocal/loadTownLocal/clearTownLocal, exportTownJson/importTownJson
Next: B7 = src/town/townEngine.ts + src/main.ts + build check (`npm run lint && npm run build`)