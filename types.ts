
import * as THREE from 'three';

export interface GridCell {
  type: 'empty' | 'road';
  baseMesh: THREE.Mesh;
  tileMesh: THREE.Mesh;
  decoGroup: THREE.Group;
  decoKind: 'tree' | 'lamp' | 'bench' | 'bus' | null;
  decoSide: number | null;
  decoAssigned: boolean;
}

export type TrafficLightPhase = 'NS_GREEN' | 'NS_YELLOW' | 'EW_GREEN' | 'EW_YELLOW';

export type IntersectionType = 'TRAFFIC_LIGHT' | 'ROUNDABOUT' | 'UNCONTROLLED';

export interface TrafficLightMeshes {
  group: THREE.Group;
  red: THREE.Mesh;
  yellow: THREE.Mesh;
  green: THREE.Mesh;
}

export interface Intersection {
  x: number;
  z: number;
  group: THREE.Group;
  type: IntersectionType;
  lightsNS: TrafficLightMeshes[];
  lightsEW: TrafficLightMeshes[];
  state: TrafficLightPhase;
  timer: number;
}

export interface PathNode {
  x: number;
  z: number;
}

export interface Vehicle {
  mesh: THREE.Group;
  path: PathNode[];
  segmentIndex: number;
  t: number;
  speed: number;
  type: 'car' | 'bus' | 'truck' | 'bike';
  radius: number;
  laneKey: string | null;
  // Anti-gridlock properties
  stuckTime: number;
  lastPos: THREE.Vector3;
}

export interface NeighborFlags {
  N: boolean;
  E: boolean;
  S: boolean;
  W: boolean;
  degree: number;
  isCross: boolean;
  isTJunction: boolean;
  isIntersectionCenter: boolean;
}
