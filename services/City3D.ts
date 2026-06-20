
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GridCell, Intersection, Vehicle, PathNode, NeighborFlags, TrafficLightMeshes, TrafficLightPhase, IntersectionType } from '../types';

export class City3D {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private controls: OrbitControls;
  private tileGroup: THREE.Group;
  private raycaster: THREE.Raycaster;
  private mouse: THREE.Vector2;
  private animationId: number | null = null;
  private lastTime: number = 0;

  // Configuration constants
  private readonly GRID_SIZE = 15; 
  private readonly TILE_SIZE = 1;
  private readonly groundHeight = 0.08;
  private readonly tileHeight = 0.02;
  private readonly ROAD_HALF_NORM = 0.34;
  
  // Sidewalk Calculation
  private readonly SIDEWALK_WIDTH_NORM = 0.16; 
  private readonly SIDEWALK_CENTER_WORLD = 0.42; // (0.5 - 0.08)
  
  // Roundabout specifics - Synced for perfect connection
  // The visual radius of the asphalt circle
  private readonly R_ASPHALT = 0.85; 
  // The visual radius of the sidewalk circle
  private readonly R_SIDEWALK = 1.01; 
  // The RADIUS traffic actually drives on (Middle of the lane)
  private readonly R_DRIVE = 0.65;

  // State
  private grid: GridCell[][] = [];
  private intersections: Intersection[] = [];
  private intersectionMap: Map<string, Intersection> = new Map();
  private vehicles: Vehicle[] = [];
  private roadCount = 0;
  private decorationFrequency = 0.3;
  private trafficIntensity = 0.5;
  private trafficEnabled = false;
  private spawnAccumulator = 0;
  private readonly baseSpawnInterval = 1.0;

  constructor(container: HTMLElement) {
    // Scene Setup
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x7ea7e0);

    this.camera = new THREE.PerspectiveCamera(
      55,
      container.clientWidth / container.clientHeight,
      0.1,
      1000
    );
    this.camera.position.set(15, 20, 15); 
    this.camera.lookAt(0, 0, 0);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 0, 0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;

    // Lighting
    const hemi = new THREE.HemisphereLight(0xffffff, 0x556633, 0.9);
    this.scene.add(hemi);
    
    const dir = new THREE.DirectionalLight(0xffffff, 0.55);
    dir.position.set(14, 22, 8);
    dir.castShadow = true;
    
    // Configure shadow properties
    dir.shadow.mapSize.width = 2048;
    dir.shadow.mapSize.height = 2048;
    const d = 20; 
    dir.shadow.camera.left = -d;
    dir.shadow.camera.right = d;
    dir.shadow.camera.top = d;
    dir.shadow.camera.bottom = -d;
    dir.shadow.camera.near = 0.1;
    dir.shadow.camera.far = 60;
    dir.shadow.bias = -0.0005;
    
    this.scene.add(dir);

    // Helpers
    const gridHelper = new THREE.GridHelper(
      this.GRID_SIZE * this.TILE_SIZE,
      this.GRID_SIZE,
      0x444444,
      0x888888
    );
    gridHelper.position.y = 0.001;
    this.scene.add(gridHelper);

    this.tileGroup = new THREE.Group();
    this.scene.add(this.tileGroup);

    this.raycaster = new THREE.Raycaster();
    this.mouse = new THREE.Vector2();

    this.initGrid();
    this.createDefaultLayout(); 
    this.animate();
  }

  // --- Initialization ---

  private groundColorFor(x: number, z: number): number {
    const even = (x + z) % 2 === 0;
    return even ? 0xa78f5b : 0x7ca54a;
  }

  private initGrid() {
    const baseGeom = new THREE.BoxGeometry(this.TILE_SIZE, this.groundHeight, this.TILE_SIZE);
    const tileGeom = new THREE.BoxGeometry(this.TILE_SIZE, this.tileHeight, this.TILE_SIZE);

    for (let gz = 0; gz < this.GRID_SIZE; gz++) {
      this.grid[gz] = [];
      for (let gx = 0; gx < this.GRID_SIZE; gx++) {
        const baseMat = new THREE.MeshStandardMaterial({
          color: this.groundColorFor(gx, gz),
          roughness: 0.95,
          metalness: 0.02
        });

        const base = new THREE.Mesh(baseGeom, baseMat);
        base.position.set(
          (gx - this.GRID_SIZE / 2 + 0.5) * this.TILE_SIZE,
          -this.groundHeight / 2,
          (gz - this.GRID_SIZE / 2 + 0.5) * this.TILE_SIZE
        );
        base.receiveShadow = true;
        base.castShadow = false; 
        base.userData = { gridX: gx, gridZ: gz };

        const tileMat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: null,
          transparent: true, 
          alphaTest: 0.5
        });
        const tileMesh = new THREE.Mesh(tileGeom, tileMat);
        tileMesh.position.set(0, this.groundHeight / 2 + this.tileHeight / 2 + 0.002, 0);
        tileMesh.receiveShadow = true;
        tileMesh.castShadow = true; 
        tileMesh.visible = false;

        const decoGroup = new THREE.Group();
        decoGroup.position.set(0, this.groundHeight / 2 + this.tileHeight + 0.01, 0);
        decoGroup.visible = false;
        base.add(decoGroup);

        base.add(tileMesh);
        this.tileGroup.add(base);

        this.grid[gz][gx] = {
          type: 'empty',
          baseMesh: base,
          tileMesh,
          decoGroup,
          decoKind: null,
          decoSide: null,
          decoAssigned: false
        };
      }
    }
  }

  private createDefaultLayout() {
    this.roadCount = 0;

    // Create a perimeter
    for (let i = 0; i < this.GRID_SIZE; i++) {
      this.grid[0][i].type = 'road'; 
      this.grid[this.GRID_SIZE - 1][i].type = 'road'; 
      this.grid[i][0].type = 'road'; 
      this.grid[i][this.GRID_SIZE - 1].type = 'road'; 
    }

    // Create Manhattan Grid
    for (let z = 0; z < this.GRID_SIZE; z++) {
        for (let x = 0; x < this.GRID_SIZE; x++) {
            if (x % 3 === 0 || z % 3 === 0) {
                this.grid[z][x].type = 'road';
            }
        }
    }

    this.roadCount = 0;
    for(let z=0; z<this.GRID_SIZE; z++){
      for(let x=0; x<this.GRID_SIZE; x++){
        if(this.grid[z][x].type === 'road') this.roadCount++;
      }
    }
    
    this.rebuildIntersections();
  }

  // --- Logic API ---

  public clearMap() {
      this.toggleTraffic(false);
      this.vehicles.forEach(v => this.scene.remove(v.mesh));
      this.vehicles = [];
      this.roadCount = 0;

      for (let z = 0; z < this.GRID_SIZE; z++) {
          for (let x = 0; x < this.GRID_SIZE; x++) {
              const cell = this.grid[z][x];
              cell.type = 'empty';
              this.updateTile(x, z);
          }
      }
      this.rebuildIntersections();
  }

  public setDecorationDensity(val: number) {
    this.decorationFrequency = val / 100;
    for (let z = 0; z < this.GRID_SIZE; z++) {
      for (let x = 0; x < this.GRID_SIZE; x++) {
        const cell = this.grid[z][x];
        if (cell.type === 'road') {
          cell.decoAssigned = false;
          cell.decoKind = null;
          cell.decoSide = null;
          this.updateTile(x, z);
        } else {
          cell.decoGroup.visible = false;
        }
      }
    }
  }

  public setTrafficIntensity(val: number) {
    this.trafficIntensity = val / 100;
  }

  public toggleTraffic(enabled: boolean) {
    this.trafficEnabled = enabled;
    if (!enabled) {
      for (let i = this.vehicles.length - 1; i >= 0; i--) {
        this.scene.remove(this.vehicles[i].mesh);
      }
      this.vehicles = [];
      this.spawnAccumulator = 0;
    }
  }

  public handleResize(width: number, height: number) {
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  public handleClick(clientX: number, clientY: number) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.mouse.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.mouse.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.mouse, this.camera);
    const intersects = this.raycaster.intersectObjects(this.tileGroup.children, true);

    if (intersects.length > 0) {
      let obj: THREE.Object3D | null = intersects[0].object;
      while (obj && !obj.userData.hasOwnProperty('gridX')) {
        obj = obj.parent;
      }
      if (!obj) return;

      const gx = obj.userData.gridX;
      const gz = obj.userData.gridZ;
      const cell = this.grid[gz][gx];

      if (cell.type === 'road') {
        cell.type = 'empty';
        this.roadCount = Math.max(0, this.roadCount - 1);
      } else {
        cell.type = 'road';
        this.roadCount += 1;
      }

      // Update wide area to catch neighbors of neighbors
      this.updateTileAndNeighbors(gx, gz);
      this.rebuildIntersections();
    }
  }

  public dispose() {
    if (this.animationId !== null) cancelAnimationFrame(this.animationId);
    this.renderer.dispose();
    if (this.renderer.domElement && this.renderer.domElement.parentNode) {
        this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
    }
  }

  // --- Grid & Texture Logic ---

  private isInsideGrid(x: number, z: number) {
    return x >= 0 && x < this.GRID_SIZE && z >= 0 && z < this.GRID_SIZE;
  }

  private isRoadCell(x: number, z: number) {
    return this.isInsideGrid(x, z) && this.grid[z][x].type === 'road';
  }

  private getNeighborFlags(x: number, z: number): NeighborFlags {
    const N = this.isRoadCell(x, z - 1);
    const E = this.isRoadCell(x + 1, z);
    const S = this.isRoadCell(x, z + 1);
    const W = this.isRoadCell(x - 1, z);

    const degree = (N ? 1 : 0) + (E ? 1 : 0) + (S ? 1 : 0) + (W ? 1 : 0);
    const isCross = degree === 4;
    const isTJunction = degree === 3;
    const isIntersectionCenter = isCross || isTJunction;

    return { N, E, S, W, degree, isCross, isTJunction, isIntersectionCenter };
  }

  private neighborIsIntersectionCenter(nx: number, nz: number) {
    if (!this.isInsideGrid(nx, nz)) return false;
    if (!this.isRoadCell(nx, nz)) return false;
    const nf = this.getNeighborFlags(nx, nz);
    return nf.isIntersectionCenter;
  }

  private createRoadSidewalkTexture(
      N: boolean, E: boolean, S: boolean, W: boolean, 
      crossN: boolean, crossE: boolean, crossS: boolean, crossW: boolean, 
      isRoundabout: boolean,
      roundaboutNeighbors: { N: boolean, E: boolean, S: boolean, W: boolean },
      diagonalRoundabout: { NE: boolean, SE: boolean, SW: boolean, NW: boolean } | null
  ) {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const center = size / 2;
    const roadHalf = this.ROAD_HALF_NORM * size; 
    
    // Visual Radii for the 9-tile Mega Roundabout
    const rAsphalt = this.R_ASPHALT * size;
    const rSidewalk = this.R_SIDEWALK * size; 

    // --- Case 1: DIAGONAL GROUND TILE (Corner of 9-tile roundabout) ---
    if (diagonalRoundabout) {
        ctx.clearRect(0, 0, size, size); // Start transparent

        const drawDiagonalArcs = (cx: number, cy: number) => {
             // 1. Draw Sidewalk Border
             ctx.fillStyle = '#d8d8d8';
             ctx.beginPath();
             ctx.arc(cx, cy, rSidewalk, 0, Math.PI * 2);
             ctx.fill();

             // 2. Draw Asphalt Inner
             ctx.fillStyle = '#555555';
             ctx.beginPath();
             ctx.arc(cx, cy, rAsphalt, 0, Math.PI * 2);
             ctx.fill();
        };

        if (diagonalRoundabout.NE) drawDiagonalArcs(size * 1.5, -size * 0.5); 
        if (diagonalRoundabout.SE) drawDiagonalArcs(size * 1.5, size * 1.5); 
        if (diagonalRoundabout.SW) drawDiagonalArcs(-size * 0.5, size * 1.5); 
        if (diagonalRoundabout.NW) drawDiagonalArcs(-size * 0.5, -size * 0.5);

        const t = new THREE.CanvasTexture(canvas);
        t.anisotropy = 8;
        t.minFilter = THREE.LinearMipMapLinearFilter;
        return t;
    }

    // --- Case 2: CENTER TILE ---
    if (isRoundabout) {
        ctx.fillStyle = '#555555';
        ctx.fillRect(0,0,size,size);

        const innerRadius = size * 0.3;
        ctx.fillStyle = '#5a8f5a';
        ctx.beginPath();
        ctx.arc(center, center, innerRadius, 0, Math.PI * 2);
        ctx.fill();

        for (let i = 0; i < 8; i++) {
            const angle = (i / 8) * Math.PI * 2;
            const r = innerRadius * 0.6;
            const fx = center + Math.cos(angle) * r;
            const fy = center + Math.sin(angle) * r;
            ctx.fillStyle = i % 2 === 0 ? '#ff6666' : '#ffff66';
            ctx.beginPath();
            ctx.arc(fx, fy, size * 0.03, 0, Math.PI * 2);
            ctx.fill();
        }
        
    } else {
        // --- Case 3: STANDARD / ADJACENT TILES ---
        
        const isNeighbor = roundaboutNeighbors.N || roundaboutNeighbors.E || roundaboutNeighbors.S || roundaboutNeighbors.W;

        // 0. Background (Sidewalk color)
        ctx.fillStyle = '#d8d8d8';
        ctx.fillRect(0, 0, size, size);

        // 1. DRAW FLARES FIRST (The "Funnel" to the roundabout)
        if (isNeighbor) {
             const drawFlare = (cx: number, cy: number) => {
                // Outer Sidewalk Curve
                ctx.fillStyle = '#d8d8d8';
                ctx.beginPath();
                ctx.arc(cx, cy, rSidewalk, 0, Math.PI*2);
                ctx.fill();
                
                // Inner Asphalt Curve
                ctx.fillStyle = '#555555';
                ctx.beginPath();
                ctx.arc(cx, cy, rAsphalt, 0, Math.PI*2);
                ctx.fill();
            };

            if (roundaboutNeighbors.N) drawFlare(size/2, -size/2); 
            if (roundaboutNeighbors.S) drawFlare(size/2, size*1.5);
            if (roundaboutNeighbors.E) drawFlare(size*1.5, size/2);
            if (roundaboutNeighbors.W) drawFlare(-size/2, size/2);
        }

        // 2. DRAW STRAIGHT ROADS SECOND 
        ctx.fillStyle = '#555555';
        ctx.fillRect(center - roadHalf, center - roadHalf, roadHalf * 2, roadHalf * 2);

        if (N) ctx.fillRect(center - roadHalf, 0, roadHalf * 2, center);
        if (S) ctx.fillRect(center - roadHalf, center, roadHalf * 2, size - center);
        if (W) ctx.fillRect(0, center - roadHalf, center, roadHalf * 2);
        if (E) ctx.fillRect(center, center - roadHalf, size - center, roadHalf * 2);
        
        // 5. Dashes & Crosswalks
        // DISABLE DASHES IF THIS TILE IS A ROUNDABOUT NEIGHBOR TO PREVENT OVERLAP
        if (!isNeighbor) {
            ctx.strokeStyle = '#f6f6f6';
            ctx.lineCap = 'round';
            ctx.lineWidth = size * 0.05;
            const dashLen = size * 0.18;
            const dash = (x1: number, y1: number, x2: number, y2: number) => {
                ctx.beginPath();
                ctx.moveTo(x1, y1);
                ctx.lineTo(x2, y2);
                ctx.stroke();
            };
            
            // Only draw dashes if NO crosswalk in that direction
            if (N && !crossN) dash(center, center - dashLen, center, center - dashLen * 1.6);
            if (S && !crossS) dash(center, center + dashLen, center, center + dashLen * 1.6);
            if (W && !crossW) dash(center - dashLen, center, center - dashLen * 1.6, center);
            if (E && !crossE) dash(center + dashLen, center, center + dashLen * 1.6, center);
        }
        
        // Crosswalks
        const anyCross = crossN || crossE || crossS || crossW;
        if (anyCross) {
             ctx.fillStyle = '#fefefe';
              const stripeWidth = size * 0.02;     
              const stripeLength = size * 0.24; // Double Length as requested
              const stripeGap = size * 0.025;      
              const stripesCount = 14; // Increased to span the full road width
              const stopThickness = size * 0.04;   
              const stopGap = size * 0.03;         
              const totalStripeWidth = (stripesCount * stripeWidth) + ((stripesCount - 1) * stripeGap);
              
              const drawCW = (side: string, isRNeighbor: boolean) => {
                // Fix: Push crosswalk significantly back away from the flare (0.55)
                const rOffset = size * 0.55; 

                if (side === 'N') {
                    const yCW = isRNeighbor ? rOffset : (center - roadHalf + stripeWidth*1.5);
                    const xStart = center - totalStripeWidth / 2;
                    for (let i = 0; i < stripesCount; i++) ctx.fillRect(xStart + i * (stripeWidth + stripeGap), yCW, stripeWidth, stripeLength);
                    
                    const yStop = isRNeighbor ? (yCW + stripeLength + stopGap) : (yCW + stripeLength + stopGap);
                    ctx.fillRect(center - roadHalf, yStop, roadHalf * 2, stopThickness);
                } 
                else if (side === 'S') {
                    const yCW = isRNeighbor ? (size - rOffset - stripeLength) : (center + roadHalf - stripeWidth*1.5 - stripeLength);
                    const xStart = center - totalStripeWidth / 2;
                    for (let i = 0; i < stripesCount; i++) ctx.fillRect(xStart + i * (stripeWidth + stripeGap), yCW, stripeWidth, stripeLength);
                    
                    const yStop = isRNeighbor ? (yCW - stopGap - stopThickness) : (yCW - stopGap - stopThickness);
                    ctx.fillRect(center - roadHalf, yStop, roadHalf * 2, stopThickness);
                } 
                else if (side === 'W') {
                    const xCW = isRNeighbor ? rOffset : (center - roadHalf + stripeWidth*1.5);
                    const yStart = center - totalStripeWidth / 2;
                    for (let i = 0; i < stripesCount; i++) ctx.fillRect(xCW, yStart + i * (stripeWidth + stripeGap), stripeLength, stripeWidth);
                    const xStop = isRNeighbor ? (xCW + stripeLength + stopGap) : (xCW + stripeLength + stopGap);
                    ctx.fillRect(xStop, center - roadHalf, stopThickness, roadHalf * 2);
                } 
                else if (side === 'E') {
                    const xCW = isRNeighbor ? (size - rOffset - stripeLength) : (center + roadHalf - stripeWidth*1.5 - stripeLength);
                    const yStart = center - totalStripeWidth / 2;
                    for (let i = 0; i < stripesCount; i++) ctx.fillRect(xCW, yStart + i * (stripeWidth + stripeGap), stripeLength, stripeWidth);
                    const xStop = isRNeighbor ? (xCW - stopGap - stopThickness) : (xCW - stopGap - stopThickness);
                    ctx.fillRect(xStop, center - roadHalf, stopThickness, roadHalf * 2);
                }
              };

              if (crossN) drawCW('N', roundaboutNeighbors.N);
              if (crossS) drawCW('S', roundaboutNeighbors.S);
              if (crossW) drawCW('W', roundaboutNeighbors.W);
              if (crossE) drawCW('E', roundaboutNeighbors.E);
        }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.anisotropy = 8;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipMapLinearFilter;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    return tex;
  }

  private updateTile(x: number, z: number) {
    if (!this.isInsideGrid(x, z)) return;
    const cell = this.grid[z][x];
    const { baseMesh, tileMesh } = cell;

    const getInterType = (nx:number, nz:number) => this.intersectionMap.get(`${nx},${nz}`)?.type;
    
    // Special Case: Empty Tile that is diagonal to a Roundabout
    if (cell.type !== 'road') {
        const diagR = {
            NE: getInterType(x+1, z-1) === 'ROUNDABOUT',
            SE: getInterType(x+1, z+1) === 'ROUNDABOUT',
            SW: getInterType(x-1, z+1) === 'ROUNDABOUT',
            NW: getInterType(x-1, z-1) === 'ROUNDABOUT'
        };
        
        if (diagR.NE || diagR.SE || diagR.SW || diagR.NW) {
            const tex = this.createRoadSidewalkTexture(
                false, false, false, false, 
                false, false, false, false, 
                false, 
                {N:false, E:false, S:false, W:false},
                diagR
            );
            // @ts-ignore
            tileMesh.material.map = tex;
            // @ts-ignore
            tileMesh.material.needsUpdate = true;
            tileMesh.visible = true;
            // @ts-ignore
            baseMesh.material.color.setHex(this.groundColorFor(x, z));
        } else {
            tileMesh.visible = false;
            // @ts-ignore
            baseMesh.material.color.setHex(this.groundColorFor(x, z));
        }
        
        this.updateDecoration(cell, { N: false, E: false, S: false, W: false, degree: 0, isCross: false, isTJunction: false, isIntersectionCenter: false });
        return;
    }

    const flags = this.getNeighborFlags(x, z);
    
    const crossN = !flags.isIntersectionCenter && this.neighborIsIntersectionCenter(x, z - 1);
    const crossS = !flags.isIntersectionCenter && this.neighborIsIntersectionCenter(x, z + 1);
    const crossE = !flags.isIntersectionCenter && this.neighborIsIntersectionCenter(x + 1, z);
    const crossW = !flags.isIntersectionCenter && this.neighborIsIntersectionCenter(x - 1, z);

    const intersection = this.intersectionMap.get(`${x},${z}`);
    const isRoundabout = intersection?.type === 'ROUNDABOUT';

    const roundaboutNeighbors = {
        N: getInterType(x, z-1) === 'ROUNDABOUT',
        S: getInterType(x, z+1) === 'ROUNDABOUT',
        E: getInterType(x+1, z) === 'ROUNDABOUT',
        W: getInterType(x-1, z) === 'ROUNDABOUT'
    };

    const tex = this.createRoadSidewalkTexture(
        flags.N, flags.E, flags.S, flags.W, 
        crossN, crossE, crossS, crossW, 
        isRoundabout, roundaboutNeighbors,
        null 
    );

    if (tex) {
        // @ts-ignore
        tileMesh.material.map = tex;
        // @ts-ignore
        tileMesh.material.needsUpdate = true;
    }
    tileMesh.visible = true;

    // @ts-ignore
    baseMesh.material.color.setHex(this.groundColorFor(x, z) - 0x101010);
    this.updateDecoration(cell, flags, isRoundabout);
  }

  private updateTileAndNeighbors(x: number, z: number) {
    // Increased range to catch diagonal neighbors
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
         this.updateTile(x + dx, z + dz);
      }
    }
  }

  // --- Decorations ---

  private updateDecoration(cell: GridCell, flags: NeighborFlags, isRoundabout: boolean = false) {
    const { decoGroup } = cell;
    const { N, E, S, W } = flags;

    if (cell.type !== 'road') {
        decoGroup.visible = false;
        return;
    }

    if (isRoundabout) {
        decoGroup.clear();
        decoGroup.visible = false;
        return;
    }

    const availableSides: number[] = [];
    if (!N) availableSides.push(0);
    if (!E) availableSides.push(1);
    if (!S) availableSides.push(2);
    if (!W) availableSides.push(3);

    if (availableSides.length === 0 || this.decorationFrequency <= 0) {
        decoGroup.visible = false;
        cell.decoAssigned = true;
        decoGroup.clear();
        return;
    }

    if (!cell.decoAssigned) {
        cell.decoAssigned = true;
        if (Math.random() < this.decorationFrequency) {
            const kinds = ['tree', 'lamp', 'bench', 'bus'] as const;
            cell.decoKind = kinds[Math.floor(Math.random() * kinds.length)];
            cell.decoSide = availableSides[Math.floor(Math.random() * availableSides.length)];
        } else {
            cell.decoKind = null;
            cell.decoSide = null;
        }
    } else {
        if (cell.decoKind && (cell.decoSide === null || !availableSides.includes(cell.decoSide))) {
            cell.decoSide = availableSides[Math.floor(Math.random() * availableSides.length)];
        }
    }

    decoGroup.clear();
    if (cell.decoKind && cell.decoSide !== null) {
        const obj = this.createDecorationModel(cell.decoKind);
        if (obj) {
            this.positionDecorationOnSide(obj, cell.decoSide);
            decoGroup.add(obj);
            decoGroup.visible = true;
        } else {
            decoGroup.visible = false;
        }
    } else {
        decoGroup.visible = false;
    }
  }

  private positionDecorationOnSide(obj: THREE.Object3D, sideIndex: number) {
      const d = this.SIDEWALK_CENTER_WORLD;
      obj.rotation.set(0, 0, 0);
      switch (sideIndex) {
          case 0: // North
              obj.position.set(0, 0, -d);
              obj.rotation.y = 0;
              break;
          case 1: // East
              obj.position.set(d, 0, 0);
              obj.rotation.y = -Math.PI / 2;
              break;
          case 2: // South
              obj.position.set(0, 0, d);
              obj.rotation.y = Math.PI;
              break;
          case 3: // West
              obj.position.set(-d, 0, 0);
              obj.rotation.y = Math.PI / 2;
              break;
      }
  }

  private createDecorationModel(kind: string): THREE.Group {
      const g = new THREE.Group();
      const addMesh = (mesh: THREE.Mesh) => {
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          g.add(mesh);
      };

      if (kind === 'tree') {
          const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.16, 8), new THREE.MeshStandardMaterial({ color: 0x8b5a2b }));
          trunk.position.y = 0.08;
          addMesh(trunk);
          
          const halfSw = this.SIDEWALK_WIDTH_NORM * 0.5;
          const crown = new THREE.Mesh(new THREE.SphereGeometry(halfSw * this.TILE_SIZE * 2.5, 16, 16), new THREE.MeshStandardMaterial({ color: 0x2f7b32 }));
          crown.position.y = 0.18 + (halfSw * this.TILE_SIZE) * 0.4;
          addMesh(crown);
      } else if (kind === 'lamp') {
          const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.32, 12), new THREE.MeshStandardMaterial({ color: 0xaaaaaa, metalness: 0.4, roughness: 0.5 }));
          pole.position.y = 0.16;
          addMesh(pole);
          const head = new THREE.Mesh(new THREE.SphereGeometry(0.05, 14, 14), new THREE.MeshStandardMaterial({ color: 0xfff6c0, emissive: 0xfff3a0, emissiveIntensity: 0.7 }));
          head.position.y = 0.34;
          addMesh(head);
      } else if (kind === 'bench') {
          const depth = 0.16 * this.TILE_SIZE * 0.9;
          const seatMat = new THREE.MeshStandardMaterial({ color: 0xb0753a, roughness: 0.7 });
          const seat = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.04, depth), seatMat);
          seat.position.y = 0.14;
          addMesh(seat);
          const back = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.12, depth * 0.35), seatMat);
          back.position.set(0, 0.20, -depth * 0.3);
          addMesh(back);
          const legGeom = new THREE.BoxGeometry(0.03, 0.14, 0.03);
          const legMat = new THREE.MeshStandardMaterial({ color: 0x444444 });
          const legZ = depth * 0.28;
          const legPositions = [[-0.16, 0.07, -legZ], [0.16, 0.07, -legZ], [-0.16, 0.07, legZ], [0.16, 0.07, legZ]];
          legPositions.forEach(p => {
              const leg = new THREE.Mesh(legGeom, legMat);
              leg.position.set(p[0], p[1], p[2]);
              addMesh(leg);
          });
      } else if (kind === 'bus') {
           const depth = 0.16 * this.TILE_SIZE * 0.9;
           const poleMat = new THREE.MeshStandardMaterial({ color: 0x999999 });
           const p1 = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.30, 12), poleMat); 
           p1.position.set(-0.18, 0.15, -depth*0.1); addMesh(p1);
           const p2 = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.30, 12), poleMat); 
           p2.position.set(0.18, 0.15, -depth*0.1); addMesh(p2);
           
           const roof = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.04, depth), new THREE.MeshStandardMaterial({ color: 0x4a6fa8, metalness: 0.2, roughness: 0.5 }));
           roof.position.set(0, 0.32, -depth * 0.1); addMesh(roof);
           
           const sign = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.14, 0.02), new THREE.MeshStandardMaterial({ color: 0xffffff }));
           sign.position.set(0.23, 0.27, -depth * 0.55);
           addMesh(sign);
      }
      return g;
  }

  // --- Intersections ---

  private rebuildIntersections() {
      const existingTypes = new Map<string, IntersectionType>();
      this.intersections.forEach(i => {
          existingTypes.set(`${i.x},${i.z}`, i.type);
      });

      this.intersections.forEach(i => this.scene.remove(i.group));
      this.intersections = [];
      this.intersectionMap.clear();

      const poleHeight = 0.45;
      const poleGeom = new THREE.CylinderGeometry(0.02, 0.02, poleHeight, 10);
      const poleMat = new THREE.MeshStandardMaterial({ color: 0x333333, metalness: 0.4, roughness: 0.5 });
      const housingGeom = new THREE.BoxGeometry(0.10, 0.26, 0.06); 
      const housingMat = new THREE.MeshStandardMaterial({ color: 0x111111 });
      const bulbGeom = new THREE.SphereGeometry(0.03, 16, 16);
      const bulbOffMat = new THREE.MeshStandardMaterial({ color: 0x330000, emissive: 0x000000, emissiveIntensity: 0 });
      
      // Island for 3D
      const islandGeom = new THREE.CylinderGeometry(0.2, 0.2, 0.05, 32);
      const islandMat = new THREE.MeshStandardMaterial({ color: 0x5a8f5a });

      const createTrafficLight = (ox: number, oz: number, facing: 'N'|'S'|'E'|'W'): TrafficLightMeshes => {
          const g = new THREE.Group();
          g.position.set(ox, 0, oz);
          
          const pole = new THREE.Mesh(poleGeom, poleMat);
          pole.position.y = poleHeight / 2;
          pole.castShadow = true;
          pole.receiveShadow = true;
          g.add(pole);

          const housing = new THREE.Mesh(housingGeom, housingMat);
          housing.position.set(0, poleHeight + 0.02, 0);
          
          if (facing === 'N') housing.rotation.y = Math.PI;
          else if (facing === 'E') housing.rotation.y = -Math.PI / 2;
          else if (facing === 'S') housing.rotation.y = 0;
          else if (facing === 'W') housing.rotation.y = Math.PI / 2;

          housing.castShadow = true;
          housing.receiveShadow = true;
          g.add(housing);

          const red = new THREE.Mesh(bulbGeom, bulbOffMat.clone());
          const yellow = new THREE.Mesh(bulbGeom, bulbOffMat.clone());
          const green = new THREE.Mesh(bulbGeom, bulbOffMat.clone());
          const zOffset = 0.035; 
          red.position.set(0, 0.08, zOffset);
          yellow.position.set(0, 0, zOffset);
          green.position.set(0, -0.08, zOffset);

          housing.add(red);
          housing.add(yellow);
          housing.add(green);

          return { group: g, red, yellow, green };
      };

      for (let z = 0; z < this.GRID_SIZE; z++) {
          for (let x = 0; x < this.GRID_SIZE; x++) {
              if (!this.isRoadCell(x, z)) continue;
              const flags = this.getNeighborFlags(x, z);
              if (!flags.isIntersectionCenter) continue;

              const center = this.tileCenterWorld(x, z);
              const group = new THREE.Group();
              group.position.copy(center);

              let type: IntersectionType = 'TRAFFIC_LIGHT';
              const key = `${x},${z}`;
              const prevType = existingTypes.get(key);

              if (flags.isTJunction) {
                  type = 'UNCONTROLLED';
              } else if (flags.isCross) {
                   if (prevType === 'ROUNDABOUT' || prevType === 'TRAFFIC_LIGHT') {
                       type = prevType;
                   } else {
                       if (Math.random() < 0.3) type = 'ROUNDABOUT';
                       else type = 'TRAFFIC_LIGHT';
                   }
              }

              const lightsNS: TrafficLightMeshes[] = [];
              const lightsEW: TrafficLightMeshes[] = [];
              
              if (type === 'ROUNDABOUT') {
                  const island = new THREE.Mesh(islandGeom, islandMat);
                  island.position.y = 0.025;
                  island.receiveShadow = true;
                  island.castShadow = true;
                  group.add(island);
              } 
              else if (type === 'TRAFFIC_LIGHT') {
                  const o = this.TILE_SIZE * 0.45;
                  if (flags.N) {
                      const l = createTrafficLight(-o, -o, 'N');
                      group.add(l.group);
                      lightsNS.push(l);
                  }
                  if (flags.S) {
                      const l = createTrafficLight(o, o, 'S');
                      group.add(l.group);
                      lightsNS.push(l);
                  }
                  if (flags.E) {
                      const l = createTrafficLight(o, -o, 'E');
                      group.add(l.group);
                      lightsEW.push(l);
                  }
                  if (flags.W) {
                      const l = createTrafficLight(-o, o, 'W');
                      group.add(l.group);
                      lightsEW.push(l);
                  }
              }

              this.scene.add(group);
              const inter: Intersection = { x, z, group, type, lightsNS, lightsEW, state: 'NS_GREEN', timer: 0 };
              this.intersections.push(inter);
              this.intersectionMap.set(`${x},${z}`, inter);
          }
      }
      
      // Re-update all tiles to apply new textures
      for (let z = 0; z < this.GRID_SIZE; z++) {
        for (let x = 0; x < this.GRID_SIZE; x++) {
             this.updateTile(x, z);
        }
      }

      this.intersections.forEach(this.updateIntersectionLightColors);
  }

  private updateIntersectionLightColors = (inter: Intersection) => {
    if (inter.type !== 'TRAFFIC_LIGHT') return;

    const RED_C = 0xff0000;
    const YEL_C = 0xffaa00;
    const GRN_C = 0x00ff00;

    const setLights = (meshes: TrafficLightMeshes[], color: 'RED' | 'YELLOW' | 'GREEN') => {
        meshes.forEach(m => {
            // @ts-ignore
            m.red.material.emissiveIntensity = 0;
            // @ts-ignore
            m.yellow.material.emissiveIntensity = 0;
            // @ts-ignore
            m.green.material.emissiveIntensity = 0;

            if (color === 'RED') {
                // @ts-ignore
                m.red.material.color.setHex(RED_C);
                // @ts-ignore
                m.red.material.emissive.setHex(RED_C);
                // @ts-ignore
                m.red.material.emissiveIntensity = 1;
            } else if (color === 'YELLOW') {
                // @ts-ignore
                m.yellow.material.color.setHex(YEL_C);
                // @ts-ignore
                m.yellow.material.emissive.setHex(YEL_C);
                // @ts-ignore
                m.yellow.material.emissiveIntensity = 1;
            } else if (color === 'GREEN') {
                // @ts-ignore
                m.green.material.color.setHex(GRN_C);
                // @ts-ignore
                m.green.material.emissive.setHex(GRN_C);
                // @ts-ignore
                m.green.material.emissiveIntensity = 1;
            }
        });
    };

    switch (inter.state) {
        case 'NS_GREEN':
            setLights(inter.lightsNS, 'GREEN');
            setLights(inter.lightsEW, 'RED');
            break;
        case 'NS_YELLOW':
            setLights(inter.lightsNS, 'YELLOW');
            setLights(inter.lightsEW, 'RED');
            break;
        case 'EW_GREEN':
            setLights(inter.lightsNS, 'RED');
            setLights(inter.lightsEW, 'GREEN');
            break;
        case 'EW_YELLOW':
            setLights(inter.lightsNS, 'RED');
            setLights(inter.lightsEW, 'YELLOW');
            break;
    }
  }

  private updateIntersections(dt: number) {
      const GREEN_TIME = 9.0; 
      const YELLOW_TIME = 2.0;
      const TOTAL_CYCLE = (GREEN_TIME + YELLOW_TIME) * 2;

      this.intersections.forEach(inter => {
          if (inter.type !== 'TRAFFIC_LIGHT') return;

          inter.timer = (inter.timer + dt) % TOTAL_CYCLE;
          
          let newState: TrafficLightPhase = inter.state;
          
          if (inter.timer < GREEN_TIME) {
              newState = 'NS_GREEN';
          } else if (inter.timer < GREEN_TIME + YELLOW_TIME) {
              newState = 'NS_YELLOW';
          } else if (inter.timer < GREEN_TIME + YELLOW_TIME + GREEN_TIME) {
              newState = 'EW_GREEN';
          } else {
              newState = 'EW_YELLOW';
          }

          if (newState !== inter.state) {
              inter.state = newState;
              this.updateIntersectionLightColors(inter);
          }
      });
  }

  // --- Traffic ---

  private tileCenterWorld(x: number, z: number, target = new THREE.Vector3()) {
    target.set(
      (x - this.GRID_SIZE / 2 + 0.5) * this.TILE_SIZE,
      0.022,
      (z - this.GRID_SIZE / 2 + 0.5) * this.TILE_SIZE
    );
    return target;
  }

  private getVehicleRadius(type: string) {
      if (type === 'bus') return 0.40;
      if (type === 'truck') return 0.38;
      if (type === 'bike') return 0.22;
      return 0.32; 
  }
  
  private getVehicleLength(type: string) {
      if (type === 'bus') return 0.80;
      if (type === 'truck') return 0.80; 
      if (type === 'bike') return 0.22;
      return 0.46; 
  }

  private spawnVehicle(): boolean {
      if (this.roadCount < 2) return false;
      
      const candidates: PathNode[] = [];
      for (let z = 0; z < this.GRID_SIZE; z++) {
          for (let x = 0; x < this.GRID_SIZE; x++) {
              if (this.isRoadCell(x, z)) candidates.push({ x, z });
          }
      }
      if (candidates.length === 0) return false;
      const start = candidates[Math.floor(Math.random() * candidates.length)];
      
      const startCenter = this.tileCenterWorld(start.x, start.z);
      for (const v of this.vehicles) {
          if (v.mesh.position.distanceTo(startCenter) < 1.2) {
              return false; 
          }
      }

      const path: PathNode[] = [start];
      let curr = start;
      for(let i=0; i<24; i++) {
        const neighbors = [[curr.x, curr.z-1], [curr.x+1, curr.z], [curr.x, curr.z+1], [curr.x-1, curr.z]]
            .filter(([nx, nz]) => this.isRoadCell(nx, nz))
            .map(([nx, nz]) => ({x: nx, z: nz}));
        
        const prev = path[path.length - 2];
        const validNext = prev ? neighbors.filter(n => !(n.x === prev.x && n.z === prev.z)) : neighbors;
        
        if (validNext.length === 0) break;
        const next = validNext[Math.floor(Math.random() * validNext.length)];
        path.push(next);
        curr = next;
      }
      if (path.length < 2) return false;

      const types = ['car', 'bus', 'truck', 'bike'] as const;
      const type = types[Math.floor(Math.random() * types.length)];
      const mesh = this.createVehicleMesh(type);
      
      const pA = this.tileCenterWorld(path[0].x, path[0].z, new THREE.Vector3());
      const pB = this.tileCenterWorld(path[1].x, path[1].z, new THREE.Vector3());
      const dx = pB.x - pA.x;
      const dz = pB.z - pA.z;
      
      const startPos = pA.clone();
      this.applyLaneOffset(startPos, dx, dz);
      mesh.position.copy(startPos);
      mesh.rotation.y = Math.atan2(dx, dz);

      const vehicle: Vehicle = {
          mesh, path, segmentIndex: 0, t: 0,
          speed: (type === 'bus' || type === 'truck') ? 0.7 + Math.random() * 0.2 : 1.0 + Math.random() * 0.4,
          type, radius: this.getVehicleRadius(type), laneKey: null,
          stuckTime: 0,
          lastPos: startPos.clone()
      };
      
      vehicle.laneKey = this.computeLaneKey(path[0], path[1]);
      
      if (this.willCollide(vehicle, startPos, vehicle.laneKey)) return false;

      this.scene.add(mesh);
      this.vehicles.push(vehicle);
      return true;
    }

    private applyLaneOffset(pos: THREE.Vector3, dx: number, dz: number) {
      const LANE_OFFSET = this.ROAD_HALF_NORM * this.TILE_SIZE * 0.5;
      const len = Math.sqrt(dx * dx + dz * dz);
      if (len < 1e-5) return;
      pos.x += (-dz / len) * LANE_OFFSET;
      pos.z += (dx / len) * LANE_OFFSET;
  }

  private computeLaneKey(a: PathNode, b: PathNode) {
      if (a.x === b.x && a.z === b.z) return null;
      if (a.x !== b.x) {
          const dir = (b.x - a.x) >= 0 ? 1 : -1;
          return `EW:${a.z}:${dir}`;
      } else {
          const dir = (b.z - a.z) >= 0 ? 1 : -1;
          return `NS:${a.x}:${dir}`;
      }
  }

  private willCollide(veh: Vehicle, pos: THREE.Vector3, laneKey: string | null): boolean {
      if (!laneKey) return false;
      for (const other of this.vehicles) {
          if (other === veh) continue;
          if (other.laneKey !== laneKey) continue;
          const dSq = pos.distanceToSquared(other.mesh.position);
          const minDist = (veh.radius + other.radius) * 1.02; 
          if (dSq < minDist * minDist) return true;
      }
      return false;
  }
  
  private isTileClear(node: PathNode, excludeVeh: Vehicle): boolean {
      const center = this.tileCenterWorld(node.x, node.z);
      for (const other of this.vehicles) {
          if (other === excludeVeh) continue;
          if (other.mesh.position.distanceTo(center) < 0.55) { 
              return false;
          }
      }
      return true;
  }

  private isExitClear(fromNode: PathNode, toNode: PathNode, excludeVeh: Vehicle): boolean {
      if (excludeVeh.stuckTime > 2.0) return true;

      const targetLaneKey = this.computeLaneKey(fromNode, toNode);
      
      for (const other of this.vehicles) {
          if (other === excludeVeh) continue;
          if (other.laneKey && other.laneKey !== targetLaneKey) {
              continue; 
          }
          
          const otherStart = other.path[other.segmentIndex];
          const otherEnd = other.path[other.segmentIndex + 1];
          
          if (otherStart.x === fromNode.x && otherStart.z === fromNode.z &&
              otherEnd.x === toNode.x && otherEnd.z === toNode.z) {
               if (other.stuckTime < 0.5 || other.t > 0.3) return true; 
               return false; 
          }
          
          if (otherStart.x === toNode.x && otherStart.z === toNode.z && other.stuckTime > 2.0) {
              return false;
          }
      }
      return true;
  }

  private updateVehicles(dt: number) {
    if (this.trafficEnabled && this.trafficIntensity > 0 && this.roadCount > 1) {
        const maxVehicles = Math.max(0, Math.round(this.trafficIntensity * 45)); 
        if (this.vehicles.length < maxVehicles) {
            this.spawnAccumulator += dt * this.trafficIntensity;
            while(this.vehicles.length < maxVehicles && this.spawnAccumulator >= this.baseSpawnInterval) {
                if(!this.spawnVehicle()) break;
                this.spawnAccumulator -= this.baseSpawnInterval;
            }
        }
    }

    for(let i = this.vehicles.length - 1; i >= 0; i--) {
        const v = this.vehicles[i];
        
        const distMoved = v.mesh.position.distanceTo(v.lastPos);
        if (distMoved < 0.01) {
            v.stuckTime += dt;
        } else {
            v.stuckTime = 0;
            v.lastPos.copy(v.mesh.position);
        }

        const aCurr = v.path[v.segmentIndex];
        const bCurr = v.path[v.segmentIndex+1];
        
        // Slow down in roundabouts (Orbiting or Entering)
        let moveSpeed = v.speed;
        const iStart = this.intersectionMap.get(`${aCurr.x},${aCurr.z}`);
        const iEnd = this.intersectionMap.get(`${bCurr.x},${bCurr.z}`);
        
        if ((iStart && iStart.type === 'ROUNDABOUT') || (iEnd && iEnd.type === 'ROUNDABOUT')) {
            moveSpeed *= 0.7; // Reduce speed by 30%
        }

        let newT = v.t + moveSpeed * dt;

        const axisCurr = aCurr.x !== bCurr.x ? 'EW' : 'NS';
        const intersectionNext = this.intersectionMap.get(`${bCurr.x},${bCurr.z}`);
        
        const vehLength = this.getVehicleLength(v.type);
        const stopT = 0.5 - (vehLength * 0.5) - 0.05; 

        const isApproachingStopLine = (v.t <= stopT);
        let shouldStop = false;

        if (intersectionNext && isApproachingStopLine) {
             if (intersectionNext.type === 'TRAFFIC_LIGHT') {
                 if (axisCurr === 'NS') {
                     if (intersectionNext.state !== 'NS_GREEN') shouldStop = true;
                 } else {
                     if (intersectionNext.state !== 'EW_GREEN') shouldStop = true;
                 }
                 
                 if (!shouldStop) {
                    const cCurr = v.path[v.segmentIndex + 2];
                    if (cCurr) {
                        if (!this.isExitClear(bCurr, cCurr, v)) {
                            shouldStop = true;
                        }
                    }
                 }
             } 
             else if (intersectionNext.type === 'ROUNDABOUT') {
                 // YIELD TO TRAFFIC IN ROUNDABOUT
                 // Check if any other vehicle is currently inside the roundabout tile
                 for (const other of this.vehicles) {
                     if (other === v) continue;
                     
                     // Get other vehicle's current segment
                     const otherCurr = other.path[other.segmentIndex];
                     const otherNext = other.path[other.segmentIndex + 1];

                     // Case 1: Other vehicle is currently IN the roundabout tile
                     if (otherCurr.x === bCurr.x && otherCurr.z === bCurr.z) {
                         shouldStop = true;
                         break;
                     }
                     // Case 2: Other vehicle is entering the roundabout and is already deep in
                     if (otherNext.x === bCurr.x && otherNext.z === bCurr.z && other.t > 0.5) {
                         shouldStop = true;
                         break;
                     }
                 }
             }
             else {
                 // UNCONTROLLED
                 if (!this.isTileClear(bCurr, v)) {
                     shouldStop = true;
                 }
             }
        }

        if (shouldStop) {
            if (newT > stopT) {
                newT = stopT;
            }
        }

        let newSeg = v.segmentIndex;
        while (newT >= 1 && newSeg < v.path.length - 1) {
            newT -= 1;
            newSeg++;
        }

        if (newSeg >= v.path.length - 1) {
            this.scene.remove(v.mesh);
            this.vehicles.splice(i, 1);
            continue;
        }

        const a2 = v.path[newSeg];
        const b2 = v.path[newSeg+1];
        
        if (!this.isRoadCell(a2.x, a2.z) || !this.isRoadCell(b2.x, b2.z)) {
             this.scene.remove(v.mesh);
             this.vehicles.splice(i, 1);
             continue;
        }

        const pA = this.tileCenterWorld(a2.x, a2.z, new THREE.Vector3());
        const pB = this.tileCenterWorld(b2.x, b2.z, new THREE.Vector3());
        
        const intersectionStart = this.intersectionMap.get(`${a2.x},${a2.z}`);
        const intersectionNextForMove = this.intersectionMap.get(`${b2.x},${b2.z}`);

        let pos = new THREE.Vector3();
        let angleY = 0;

        if (intersectionStart && intersectionStart.type === 'ROUNDABOUT') {
            // --- EXITING / ORBITING ROUNDABOUT ---
            const prevNode = v.path[newSeg - 1];
            if (!prevNode) {
                pos.lerpVectors(pA, pB, newT);
                const d = new THREE.Vector3().subVectors(pB, pA);
                angleY = Math.atan2(d.x, d.z);
            } else {
                const dxIn = this.tileCenterWorld(prevNode.x, prevNode.z).x - pA.x;
                const dzIn = this.tileCenterWorld(prevNode.x, prevNode.z).z - pA.z;
                const angleToPrev = Math.atan2(dxIn, dzIn); 
                
                const angleIn = angleToPrev; 

                const dxOut = pB.x - pA.x;
                const dzOut = pB.z - pA.z;
                const angleOut = Math.atan2(dxOut, dzOut);

                let startAngle = angleIn;
                let endAngle = angleOut;

                // Force Counter-Clockwise (Increasing Angle)
                while (endAngle < startAngle) endAngle += Math.PI * 2;

                const currentAngle = startAngle + (endAngle - startAngle) * newT;
                
                // Use the driving radius (Center of Lane)
                const radius = this.R_DRIVE * this.TILE_SIZE;
                
                // Calculate position at T
                pos.x = pA.x + radius * Math.sin(currentAngle);
                pos.z = pA.z + radius * Math.cos(currentAngle);
                
                // Calculate position at slightly future T to determine facing direction
                const futureAngle = currentAngle + 0.05; // Look ahead slightly
                const futureX = pA.x + radius * Math.sin(futureAngle);
                const futureZ = pA.z + radius * Math.cos(futureAngle);

                angleY = Math.atan2(futureX - pos.x, futureZ - pos.z);
            }
        } 
        else if (intersectionNextForMove && intersectionNextForMove.type === 'ROUNDABOUT') {
            // --- ENTERING ROUNDABOUT ---
            // Fix: Offset pA first to match the incoming lane so we don't jump to center
            this.applyLaneOffset(pA, pB.x - pA.x, pB.z - pA.z);

            const driveRadius = this.R_DRIVE * this.TILE_SIZE;
            // Vector from Center to Start
            const dir = new THREE.Vector3().subVectors(pA, pB).normalize();
            // The point on the ring
            const ringPoint = pB.clone().add(dir.multiplyScalar(driveRadius));
            
            pos.lerpVectors(pA, ringPoint, newT);
            
            // Calculate direction based on movement vector
            const nextPos = new THREE.Vector3().lerpVectors(pA, ringPoint, newT + 0.01);
            angleY = Math.atan2(nextPos.x - pos.x, nextPos.z - pos.z);

        } else {
             // --- STANDARD MOVEMENT ---
             pos.lerpVectors(pA, pB, newT);
             const dx = pB.x - pA.x;
             const dz = pB.z - pA.z;
             this.applyLaneOffset(pos, dx, dz);
             angleY = Math.atan2(dx, dz);
        }
        
        const newLaneKey = this.computeLaneKey(a2, b2);
        
        if (this.willCollide(v, pos, newLaneKey)) {
             // Collision imminent
        } else {
            v.t = newT;
            v.segmentIndex = newSeg;
            v.laneKey = newLaneKey;
            v.mesh.position.copy(pos);
            v.mesh.rotation.y = angleY;
        }
    }
  }

  // --- Specific Vehicle Creation Methods ---

  private createVehicleMesh(type: string): THREE.Group {
    switch (type) {
        case 'bus': return this.createBusMesh();
        case 'truck': return this.createTruckMesh();
        case 'bike': return this.createBikeMesh();
        default: return this.createCarMesh();
    }
  }

  private createCarMesh(): THREE.Group {
    const g = new THREE.Group();
    const addMesh = (mesh: THREE.Mesh) => {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        g.add(mesh);
    };

    const bodyGeom = new THREE.BoxGeometry(0.24, 0.08, 0.46);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xff4444, metalness: 0.2, roughness: 0.6 });
    const body = new THREE.Mesh(bodyGeom, bodyMat);
    body.position.y = 0.06;
    addMesh(body);

    const hoodGeom = new THREE.BoxGeometry(0.24, 0.04, 0.12);
    const hoodMat = new THREE.MeshStandardMaterial({ color: 0xff6666, roughness: 0.4 });
    const hood = new THREE.Mesh(hoodGeom, hoodMat);
    hood.position.set(0, 0.06, 0.17);
    addMesh(hood);

    const headGeom = new THREE.BoxGeometry(0.05, 0.03, 0.02);
    const headMat = new THREE.MeshStandardMaterial({ color: 0xfff6a0, emissive: 0xfff6a0, emissiveIntensity: 0.7 });
    const headL = new THREE.Mesh(headGeom, headMat);
    headL.position.set(-0.07, 0.07, 0.23);
    addMesh(headL);
    const headR = new THREE.Mesh(headGeom, headMat);
    headR.position.set(0.07, 0.07, 0.23);
    addMesh(headR);

    const cabinGeom = new THREE.BoxGeometry(0.20, 0.07, 0.20);
    const cabinMat = new THREE.MeshStandardMaterial({ color: 0xf5f5f5, roughness: 0.3 });
    const cabin = new THREE.Mesh(cabinGeom, cabinMat);
    cabin.position.set(0, 0.11, -0.02);
    addMesh(cabin);

    const rearGeom = new THREE.BoxGeometry(0.24, 0.04, 0.10);
    const rearMat = new THREE.MeshStandardMaterial({ color: 0xcc3333, roughness: 0.5 });
    const rear = new THREE.Mesh(rearGeom, rearMat);
    rear.position.set(0, 0.06, -0.19);
    addMesh(rear);

    const tailGeom = new THREE.BoxGeometry(0.05, 0.02, 0.02);
    const tailMat = new THREE.MeshStandardMaterial({ color: 0xff3333, emissive: 0x550000, emissiveIntensity: 0.8 });
    const tailL = new THREE.Mesh(tailGeom, tailMat);
    tailL.position.set(-0.07, 0.06, -0.24);
    addMesh(tailL);
    const tailR = new THREE.Mesh(tailGeom, tailMat);
    tailR.position.set(0.07, 0.06, -0.24);
    addMesh(tailR);

    const wheelGeom = new THREE.CylinderGeometry(0.033, 0.033, 0.03, 12);
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x222222 });
    const positions = [
        [-0.13, 0.033, 0.13],
        [0.13, 0.033, 0.13],
        [-0.13, 0.033, -0.13],
        [0.13, 0.033, -0.13]
    ];
    positions.forEach(p => {
        const w = new THREE.Mesh(wheelGeom, wheelMat);
        w.rotation.z = Math.PI / 2;
        w.position.set(p[0], p[1], p[2]);
        addMesh(w);
    });

    return g;
  }

  private createBusMesh(): THREE.Group {
    const g = new THREE.Group();
    const addMesh = (mesh: THREE.Mesh) => {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        g.add(mesh);
    };

    const bodyGeom = new THREE.BoxGeometry(0.30, 0.16, 0.80);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x2266cc, metalness: 0.25, roughness: 0.55 });
    const body = new THREE.Mesh(bodyGeom, bodyMat);
    body.position.y = 0.10;
    addMesh(body);

    const windowMat = new THREE.MeshStandardMaterial({ color: 0xe6f4ff, roughness: 0.25 });
    const sideWindowGeom = new THREE.BoxGeometry(0.02, 0.08, 0.70);
    const leftWindows = new THREE.Mesh(sideWindowGeom, windowMat);
    leftWindows.position.set(-0.16, 0.14, 0);
    addMesh(leftWindows);
    const rightWindows = new THREE.Mesh(sideWindowGeom, windowMat);
    rightWindows.position.set(0.16, 0.14, 0);
    addMesh(rightWindows);

    const frontWindowGeom = new THREE.BoxGeometry(0.22, 0.10, 0.02);
    const frontWindow = new THREE.Mesh(frontWindowGeom, windowMat);
    frontWindow.position.set(0, 0.14, 0.41);
    addMesh(frontWindow);

    const headGeom = new THREE.BoxGeometry(0.05, 0.04, 0.02);
    const headMat = new THREE.MeshStandardMaterial({ color: 0xfff6a0, emissive: 0xfff6a0, emissiveIntensity: 0.8 });
    const headL = new THREE.Mesh(headGeom, headMat);
    headL.position.set(-0.08, 0.08, 0.42);
    addMesh(headL);
    const headR = new THREE.Mesh(headGeom, headMat);
    headR.position.set(0.08, 0.08, 0.42);
    addMesh(headR);

    const tailGeom = new THREE.BoxGeometry(0.04, 0.04, 0.02);
    const tailMat = new THREE.MeshStandardMaterial({ color: 0xff3333, emissive: 0x550000, emissiveIntensity: 0.8 });
    const tailL = new THREE.Mesh(tailGeom, tailMat);
    tailL.position.set(-0.10, 0.08, -0.41);
    addMesh(tailL);
    const tailR = new THREE.Mesh(tailGeom, tailMat);
    tailR.position.set(0.10, 0.08, -0.41);
    addMesh(tailR);

    const wheelGeom = new THREE.CylinderGeometry(0.045, 0.045, 0.04, 12);
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x222222 });
    const positions = [
        [-0.16, 0.045, 0.25],
        [0.16, 0.045, 0.25],
        [-0.16, 0.045, -0.25],
        [0.16, 0.045, -0.25]
    ];
    positions.forEach(p => {
        const w = new THREE.Mesh(wheelGeom, wheelMat);
        w.rotation.z = Math.PI / 2;
        w.position.set(p[0], p[1], p[2]);
        addMesh(w);
    });

    return g;
  }

  private createTruckMesh(): THREE.Group {
    const g = new THREE.Group();
    const addMesh = (mesh: THREE.Mesh) => {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        g.add(mesh);
    };

    const cabinGeom = new THREE.BoxGeometry(0.24, 0.10, 0.28);
    const cabinMat = new THREE.MeshStandardMaterial({ color: 0xffaa00, metalness: 0.25, roughness: 0.55 });
    const cabin = new THREE.Mesh(cabinGeom, cabinMat);
    cabin.position.set(0, 0.07, 0.15);
    addMesh(cabin);

    const cargoGeom = new THREE.BoxGeometry(0.26, 0.12, 0.45);
    const cargoMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 });
    const cargo = new THREE.Mesh(cargoGeom, cargoMat);
    cargo.position.set(0, 0.09, -0.12);
    addMesh(cargo);

    const headGeom = new THREE.BoxGeometry(0.05, 0.03, 0.02);
    const headMat = new THREE.MeshStandardMaterial({ color: 0xfff6a0, emissive: 0xfff6a0, emissiveIntensity: 0.7 });
    const headL = new THREE.Mesh(headGeom, headMat);
    headL.position.set(-0.07, 0.07, 0.30);
    addMesh(headL);
    const headR = new THREE.Mesh(headGeom, headMat);
    headR.position.set(0.07, 0.07, 0.30);
    addMesh(headR);

    const tailGeom = new THREE.BoxGeometry(0.04, 0.04, 0.02);
    const tailMat = new THREE.MeshStandardMaterial({ color: 0xff3333, emissive: 0x550000, emissiveIntensity: 0.8 });
    const tailL = new THREE.Mesh(tailGeom, tailMat);
    tailL.position.set(-0.10, 0.06, -0.35);
    addMesh(tailL);
    const tailR = new THREE.Mesh(tailGeom, tailMat);
    tailR.position.set(0.10, 0.06, -0.35);
    addMesh(tailR);

    const wheelGeom = new THREE.CylinderGeometry(0.045, 0.045, 0.04, 12);
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x222222 });
    const positions = [
        [-0.13, 0.045, 0.18],
        [0.13, 0.045, 0.18],
        [-0.14, 0.045, -0.10],
        [0.14, 0.045, -0.10],
        [-0.14, 0.045, -0.25],
        [0.14, 0.045, -0.25]
    ];
    positions.forEach(p => {
        const w = new THREE.Mesh(wheelGeom, wheelMat);
        w.rotation.z = Math.PI / 2;
        w.position.set(p[0], p[1], p[2]);
        addMesh(w);
    });

    return g;
  }

  private createBikeMesh(): THREE.Group {
    const g = new THREE.Group();
    const addMesh = (mesh: THREE.Mesh) => {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        g.add(mesh);
    };

    const wheelGeom = new THREE.CylinderGeometry(0.05, 0.05, 0.02, 12);
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x111111, metalness: 0.4, roughness: 0.3 });
    const frontWheel = new THREE.Mesh(wheelGeom, wheelMat);
    frontWheel.rotation.z = Math.PI / 2;
    frontWheel.position.set(0.0, 0.03, 0.10);
    addMesh(frontWheel);
    const backWheel = new THREE.Mesh(wheelGeom, wheelMat);
    backWheel.rotation.z = Math.PI / 2;
    backWheel.position.set(0.0, 0.03, -0.10);
    addMesh(backWheel);

    const bodyGeom = new THREE.BoxGeometry(0.08, 0.05, 0.22);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x00aaff, metalness: 0.3, roughness: 0.4 });
    const body = new THREE.Mesh(bodyGeom, bodyMat);
    body.position.y = 0.08;
    addMesh(body);

    const tankGeom = new THREE.BoxGeometry(0.06, 0.04, 0.10);
    const tankMat = new THREE.MeshStandardMaterial({ color: 0x0077cc, roughness: 0.4 });
    const tank = new THREE.Mesh(tankGeom, tankMat);
    tank.position.set(0, 0.10, 0.00);
    addMesh(tank);

    const headGeom = new THREE.BoxGeometry(0.03, 0.03, 0.02);
    const headMat = new THREE.MeshStandardMaterial({ color: 0xfff6a0, emissive: 0xfff6a0, emissiveIntensity: 0.8 });
    const head = new THREE.Mesh(headGeom, headMat);
    head.position.set(0, 0.09, 0.14);
    addMesh(head);

    const tailGeom = new THREE.BoxGeometry(0.03, 0.03, 0.02);
    const tailMat = new THREE.MeshStandardMaterial({ color: 0xff3333, emissive: 0x550000, emissiveIntensity: 0.8 });
    const tail = new THREE.Mesh(tailGeom, tailMat);
    tail.position.set(0, 0.09, -0.12);
    addMesh(tail);

    return g;
  }

  private animate = () => {
    this.animationId = requestAnimationFrame(this.animate);
    const now = performance.now();
    const dt = Math.min((now - this.lastTime) / 1000, 0.1);
    this.lastTime = now;

    this.updateIntersections(dt);
    this.updateVehicles(dt);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };
}
