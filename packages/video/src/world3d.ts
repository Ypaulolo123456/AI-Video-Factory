import {
  BoxGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  DoubleSide,
  Group,
  HemisphereLight,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  ShaderMaterial,
  ShadowMaterial,
  SRGBColorSpace,
  type BufferGeometry,
  type Material,
  type Object3D,
  type Texture,
} from "three";
import { luminance, plainFill, shapesOf } from "./screen.ts";
import { WORLD, frustum, type RoomEdges, type StageCam } from "./world.ts";
import type { VectorAsset } from "@ys/core";

/**
 * 3D sahnenin three.js parçaları (world.ts'in saf ölçülerinden): izdüşürülen oda, kod mobilyası, levhalar ve ışık.
 * Her kurucu kendi geometri ve malzemesini döndürür; sahne söküldüğünde hepsi serbest bırakılır.
 */

/** Kurulan nesneler ve serbest bırakılacakları. */
export interface Built {
  object: Object3D;
  dispose: () => void;
}

/** Bir grubun bütün geometri ve malzemelerini (ve verilen dokuları) serbest bırakır. */
function disposer(root: Object3D, textures: readonly (Texture | undefined)[] = []): () => void {
  return () => {
    const geos = new Set<BufferGeometry>();
    const mats = new Set<Material>();
    root.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      geos.add(mesh.geometry);
      for (const m of ([] as Material[]).concat(mesh.material)) mats.add(m);
    });
    for (const g of geos) g.dispose();
    for (const m of mats) m.dispose();
    for (const t of textures) t?.dispose();
  };
}

/**
 * 2D sahnenin arka plan filtresi (saturate 0,78, contrast 0,86, brightness 0,94) gölgelendiricide: oda 2D'deki gibi
 * geri çekilir. Doku ham sRGB okunur, çıktı da ham yazılır (renk dönüşümü yok): çizimin renkleri aynen kalır.
 */
const ROOM_FRAGMENT = `
varying vec4 vBase;
uniform sampler2D map;
uniform vec3 tint;
uniform float hasMap;
uniform vec3 sideL;
uniform vec3 sideR;
uniform vec3 edge;
uniform float isFloor;
uniform float fade;
void main() {
  vec2 uv = vBase.xy / vBase.w * 0.5 + 0.5;
  vec3 c = hasMap > 0.5 ? texture2D(map, clamp(uv, 0.001, 0.999)).rgb : tint;
  // Çizimin dışı: duvar yanda ve üstte, zemin yanda ve altta kenar rengiyle sürer (kenarda yumuşak geçiş).
  if (hasMap > 0.5) {
    c = mix(c, sideL, clamp(-uv.x / fade, 0.0, 1.0));
    c = mix(c, sideR, clamp((uv.x - 1.0) / fade, 0.0, 1.0));
    c = mix(c, edge, isFloor > 0.5 ? clamp(-uv.y / fade, 0.0, 1.0) : clamp((uv.y - 1.0) / fade, 0.0, 1.0));
  }
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, 0.78);
  c = (c - 0.5) * 0.86 + 0.5;
  c *= 0.94;
  gl_FragColor = vec4(c, 1.0);
}`;

const ROOM_VERTEX = `
varying vec4 vBase;
uniform mat4 base;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vBase = base * w;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

/** Odanın taban kamerası (zoom 1, kırpmasız): boya bu kameradan zemine ve arka duvara izdüşürülür. */
export function roomProjection(cam: StageCam): Matrix4 {
  const near = 0.1;
  const [l, r, t, b] = frustum(cam, { x: 0, y: 0, scale: 1 }, near);
  return new Matrix4().makePerspective(l, r, t, b, near, 200).multiply(new Matrix4().makeTranslation(0, -cam.h, 0));
}

/**
 * Odanın boyutu (m): arka duvar ve zemin hareketli kameranın göreceğinden geniş (köşeler roomHolds ile denetlenir); fade:
 * çizimin kenarından kenar rengine geçişin genişliği (görselin kesri).
 */
export const ROOM = { half: 30, front: 4, height: 20, fade: 0.04 } as const;

/**
 * Oda: zemin (y = 0) ve arka duvar (taban kameradan cam.back uzakta), çizili arka plan taban kameradan izdüşürülür.
 * Çizim yoksa paletin rengi.
 */
export function buildRoom(cam: StageCam, map: Texture | undefined, tint: string, edges?: RoomEdges): Built {
  const base = roomProjection(cam);
  const material = (floor: boolean) => {
    const [l, r, e] = floor ? [edges?.floor.l, edges?.floor.r, edges?.floor.b] : [edges?.wall.l, edges?.wall.r, edges?.wall.t];
    return new ShaderMaterial({
      uniforms: {
        map: { value: map ?? null },
        base: { value: base },
        tint: { value: new Color(tint) },
        hasMap: { value: map ? 1 : 0 },
        sideL: { value: new Color(l ?? tint) },
        sideR: { value: new Color(r ?? tint) },
        edge: { value: new Color(e ?? tint) },
        isFloor: { value: floor ? 1 : 0 },
        fade: { value: ROOM.fade },
      },
      vertexShader: ROOM_VERTEX,
      fragmentShader: ROOM_FRAGMENT,
      side: DoubleSide,
    });
  };
  const group = new Group();
  const depth = cam.back + ROOM.front;
  const floor = new Mesh(new PlaneGeometry(ROOM.half * 2, depth), material(true));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, 0, ROOM.front - depth / 2);
  const wall = new Mesh(new PlaneGeometry(ROOM.half * 2, ROOM.height), material(false));
  wall.position.set(0, ROOM.height / 2, -cam.back);
  group.add(floor, wall);
  return { object: group, dispose: disposer(group, [map]) };
}

/** Zemine düşen gölgeler (yalnız gölge çizen saydam zemin; oda ayrı tuvalde). */
export function buildShadowFloor(cam: StageCam): Built {
  const floor = new Mesh(new PlaneGeometry(ROOM.half * 2, cam.back + ROOM.front), new ShadowMaterial({ opacity: 0.28 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, 0.001, ROOM.front - (cam.back + ROOM.front) / 2);
  floor.receiveShadow = true;
  return { object: floor, dispose: disposer(floor) };
}

/**
 * Stüdyo ışığı: odanın ışık yanından (light.ts) sıcak ana ışık, öbür yandan soğuk kenar ışığı, gökyüzü/zemin dolgusu.
 * Ana ışık gölge düşürür; gölge kamerası odayı kaplar.
 */
export function buildLights(cam: StageCam, side: -1 | 1): Built {
  const group = new Group();
  const centre = -cam.d0 * 1.5;
  const key = new DirectionalLight(0xfff1e2, 2.3);
  key.position.set(side * 4, 7, centre + 6);
  key.target.position.set(0, 0, centre);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.0006;
  Object.assign(key.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 0.5, far: 40 });
  const rim = new DirectionalLight(0xd6e6ff, 1.1);
  rim.position.set(-side * 5, 4, centre - 6);
  rim.target.position.set(0, 0, centre);
  group.add(new HemisphereLight(0xffffff, 0xb8a493, 1.15), key, key.target, rim, rim.target);
  return { object: group, dispose: () => key.shadow.map?.dispose() };
}

const solid = (colour: string, roughness = 0.7) => new MeshStandardMaterial({ color: new Color(colour), roughness });

/** Gölge düşüren ve alan kutu. */
function box(w: number, h: number, d: number, material: Material, x: number, y: number, z: number): Mesh {
  const mesh = new Mesh(new BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

/** Kod masası: tabla (önü z = 0'da, derinliği arkaya) ve dört ayak. Konumu önünün alt ortası. */
export function buildTable(w: number, top: number, depth: number, colour: string): Built {
  const { slab, leg } = WORLD.desk;
  const m = solid(colour);
  const group = new Group();
  group.add(box(w, slab, depth, m, 0, top - slab / 2, -depth / 2));
  const legH = Math.max(0.01, top - slab);
  for (const sx of [-1, 1]) for (const z of [-leg / 2, -depth + leg / 2]) group.add(box(leg, legH, leg, m, sx * (w / 2 - leg / 2), legH / 2, z));
  return { object: group, dispose: disposer(group) };
}

/** Kod oturağı: oturak, dört ayak ve (oturağın üstünde boy kalıyorsa) arkalık. */
export function buildSeat(w: number, seat: number, back: number, depth: number, colour: string): Built {
  const { slab, leg } = WORLD.seat;
  const m = solid(colour, 0.8);
  const group = new Group();
  group.add(box(w, slab, depth, m, 0, seat - slab / 2, -depth / 2));
  const legH = Math.max(0.01, seat - slab);
  for (const sx of [-1, 1]) for (const z of [-leg / 2, -depth + leg / 2]) group.add(box(leg, legH, leg, m, sx * (w / 2 - leg / 2), legH / 2, z));
  if (back > seat + 0.1) group.add(box(w, back - seat, slab, m, 0, (seat + back) / 2, -depth + slab / 2));
  return { object: group, dispose: disposer(group) };
}

/**
 * Kod dizüstü: taban (klavye) ve arkadaki menteşeden geriye yatık kapak; kapağın önünde ekran (çizimin ekranı, içerik
 * varsa o) dokusu. Konumu tabanın önünün alt ortası.
 */
export function buildLaptop(w: number, colour: string, screen: Texture | undefined, uv?: readonly [number, number, number, number]): Built {
  const { depth, lid, slab, lidHeight } = WORLD.laptop;
  const d = w * depth;
  const m = solid(colour, 0.45);
  const group = new Group();
  group.add(box(w, slab, d, m, 0, slab / 2, -d / 2));
  // Klavye bölgesi: tabanın üstünde koyu ince katman.
  const keys = new Mesh(new PlaneGeometry(w * 0.86, d * 0.5), new MeshStandardMaterial({ color: 0x2a2d33, roughness: 0.9 }));
  keys.rotation.x = -Math.PI / 2;
  keys.position.set(0, slab + 0.001, -d * 0.55);
  group.add(keys);
  const hinge = new Group();
  hinge.position.set(0, slab, -d);
  hinge.rotation.x = (-lid * Math.PI) / 180;
  const lidH = d * lidHeight;
  hinge.add(box(w, lidH, 0.008, m, 0, lidH / 2, 0));
  const face = new PlaneGeometry(w * 0.92, lidH * 0.88);
  if (uv) {
    // Ekran dokunun yalnız çizimin ekranı kadarı (u0, v0 üstten; three'nin v'si alttan).
    const [u0, v0, u1, v1] = uv;
    const a = face.attributes.uv!;
    for (let i = 0; i < a.count; i++) a.setXY(i, a.getX(i) ? u1 : u0, a.getY(i) ? 1 - v0 : 1 - v1);
  }
  const glass = new Mesh(face, screen ? new MeshBasicMaterial({ map: screen, toneMapped: false }) : new MeshBasicMaterial({ color: 0x151820 }));
  glass.position.set(0, lidH / 2, 0.0045);
  hinge.add(glass);
  group.add(hinge);
  return { object: group, dispose: disposer(group, [screen]) };
}

/** Kod klavye: ince koyu levha. */
export function buildKeyboard(w: number, colour: string): Built {
  const { depth, slab } = WORLD.keyboard;
  const group = new Group();
  group.add(box(w, slab, w * depth, solid(colour, 0.6), 0, slab / 2, (-w * depth) / 2));
  return { object: group, dispose: disposer(group) };
}

/** Levha: çizimin dokusu, alt ortası konumda (yerden yükselir), ışıktan etkilenmez (çizimin renkleri aynen). */
export function buildCard(w: number, h: number, map: Texture): Built {
  const geo = new PlaneGeometry(w, h);
  geo.translate(0, h / 2, 0);
  const mesh = new Mesh(geo, new MeshBasicMaterial({ map, transparent: true, alphaTest: 0.04, side: DoubleSide, toneMapped: false }));
  return { object: mesh, dispose: disposer(mesh, [map]) };
}

/** Tuvalden sRGB doku (levha ve ekran: renk dönüşümü gidiş-dönüş eşit). */
export function canvasTexture(canvas: HTMLCanvasElement, srgb = true): CanvasTexture {
  const t = new CanvasTexture(canvas);
  if (srgb) t.colorSpace = SRGBColorSpace;
  return t;
}

/** Ana rengin parlaklık aralığı: konturun siyahı ve kâğıdın beyazı mobilyanın rengi sayılmaz. */
export const TONE = { dark: 0.14, light: 0.9 } as const;

const colours = new WeakMap<VectorAsset, string>();

/**
 * Çizimin ana rengi (kod mobilyasının rengi): yeterince örtücü düz dolgulu şekillerin en genişi, kontur gibi çok koyu ya
 * da kâğıt gibi çok açık olmayanlardan (yoksa hepsinden); bulunamazsa koyu ahşap.
 */
export function mainColour(asset: VectorAsset): string {
  const hit = colours.get(asset);
  if (hit) return hit;
  const shapes = shapesOf(asset.svg)?.shapes ?? [];
  const hex = shapes.filter((s) => plainFill(s.fill) && s.alpha >= 0.5 && /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(s.fill!)).sort((a, b) => b.area - a.area);
  const mid = hex.filter((s) => {
    const l = luminance(s.fill!);
    return l >= TONE.dark && l <= TONE.light;
  });
  const colour = (mid[0] ?? hex[0])?.fill ?? "#7a5a3c";
  colours.set(asset, colour);
  return colour;
}
