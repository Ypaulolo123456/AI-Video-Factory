import type { VectorAsset } from "@ys/core";
import { Box3, DataTexture, DirectionalLight, Group, Mesh, ShaderMaterial, ShadowMaterial, Vector3, Vector4, type Object3D } from "three";
import { describe, expect, it, vi } from "vitest";
import { project, stageCam, unproject, baseView, WORLD } from "../src/world.ts";
import { buildCard, buildKeyboard, buildLaptop, buildLights, buildRoom, buildSeat, buildShadowFloor, buildTable, canvasTexture, mainColour, ROOM, roomProjection, TONE } from "../src/world3d.ts";

const cam = stageCam(700);
const size = (o: Object3D) => new Box3().setFromObject(o).getSize(new Vector3());
const bounds = (o: Object3D) => new Box3().setFromObject(o);
const meshes = (o: Object3D) => {
  const out: Mesh[] = [];
  o.traverse((c) => {
    if ((c as Mesh).isMesh) out.push(c as Mesh);
  });
  return out;
};

describe("3D sahnenin parçaları (world3d)", () => {
  it("oda: zemin ve arka duvar, boya taban kameradan izdüşürülür (taban kamera matrisi 2D sahneyle aynı)", () => {
    const map = new DataTexture();
    const dispose = vi.spyOn(map, "dispose");
    const room = buildRoom(cam, map, "#334455");
    const [floor, wall] = meshes(room.object);
    expect(floor!.position.z).toBeCloseTo(ROOM.front - (cam.back + ROOM.front) / 2, 6);
    expect(wall!.position.z).toBeCloseTo(-cam.back, 6);
    const mat = floor!.material as ShaderMaterial;
    expect(mat.uniforms.hasMap!.value).toBe(1);
    // Taban kameranın izdüşümü: sahnedeki bir zemin noktası 2D'deki yerine (NDC) düşer.
    const p = unproject(cam, 700, 1000, 5);
    const ndc = new Vector4(p[0], p[1], p[2], 1).applyMatrix4(roomProjection(cam));
    const at = project(cam, baseView(cam), p)!;
    expect(((ndc.x / ndc.w) * 0.5 + 0.5) * 1920).toBeCloseTo(at[0], 3);
    expect((1 - ((ndc.y / ndc.w) * 0.5 + 0.5)) * 1080).toBeCloseTo(at[1], 3);
    room.dispose();
    expect(dispose).toHaveBeenCalled();
    // Kenar renkleri: duvar yanda ve üstte, zemin yanda ve altta (verilmezse paletin rengi).
    const edged = buildRoom(cam, map, "#334455", { wall: { l: "#ff0000", r: "#00ff00", t: "#0000ff" }, floor: { l: "#111111", r: "#222222", b: "#333333" } });
    const [f2, w2] = meshes(edged.object);
    const u = (m: Mesh) => (m.material as ShaderMaterial).uniforms;
    expect(u(w2!).sideL!.value.getHexString()).toBe("ff0000");
    expect(u(w2!).edge!.value.getHexString()).toBe("0000ff");
    expect(u(w2!).isFloor!.value).toBe(0);
    expect(u(f2!).edge!.value.getHexString()).toBe("333333");
    expect(u(f2!).isFloor!.value).toBe(1);
    expect(u(floor!).sideL!.value.getHexString()).toBe("334455");
    edged.dispose();
    // Çizimsiz oda paletin rengiyle.
    const plain = buildRoom(cam, undefined, "#334455");
    expect((meshes(plain.object)[0]!.material as ShaderMaterial).uniforms.hasMap!.value).toBe(0);
    plain.dispose();
  });

  it("gölge zemini yalnız gölge çizer; ışıklar odanın ışık yanından, ana ışık gölge düşürür", () => {
    const floor = buildShadowFloor(cam);
    expect((floor.object as Mesh).material).toBeInstanceOf(ShadowMaterial);
    expect(floor.object.receiveShadow).toBe(true);
    floor.dispose();
    for (const side of [-1, 1] as const) {
      const lights = buildLights(cam, side);
      const key = (lights.object as Group).children.find((c) => c instanceof DirectionalLight && c.castShadow) as DirectionalLight;
      expect(Math.sign(key.position.x)).toBe(side);
      lights.dispose();
    }
  });

  it("masa: tabla verilen yükseklikte, önü z = 0, derinliği arkaya; dört ayak", () => {
    const t = buildTable(1.2, 0.75, 0.6, "#8a6440");
    const b = bounds(t.object);
    expect(b.max.y).toBeCloseTo(0.75, 6);
    expect(b.min.y).toBeCloseTo(0, 6);
    expect(b.max.z).toBeCloseTo(0, 6);
    expect(b.min.z).toBeCloseTo(-0.6, 6);
    expect(size(t.object).x).toBeCloseTo(1.2, 6);
    expect(meshes(t.object)).toHaveLength(5);
    t.dispose();
  });

  it("oturak: oturağın üstünde boy kalıyorsa arkalık; yoksa yok", () => {
    const chair = buildSeat(0.45, 0.45, 0.95, WORLD.seat.depth, "#333333");
    expect(meshes(chair.object)).toHaveLength(6);
    expect(bounds(chair.object).max.y).toBeCloseTo(0.95, 6);
    const stool = buildSeat(0.45, 0.45, 0.5, WORLD.seat.depth, "#333333");
    expect(meshes(stool.object)).toHaveLength(5);
    chair.dispose();
    stool.dispose();
  });

  it("dizüstü: taban, klavye bölgesi, geriye yatık kapak; ekran dokusu çizimin ekranı kadar (u, v üstten)", () => {
    const screen = new DataTexture();
    const lap = buildLaptop(0.34, "#555a60", screen, [0.1, 0.2, 0.9, 0.7]);
    const glass = meshes(lap.object).find((m) => (m.material as { map?: unknown }).map === screen)!;
    const uv = glass.geometry.attributes.uv!;
    const us = new Set<number>();
    const vs = new Set<number>();
    for (let i = 0; i < uv.count; i++) {
      us.add(Math.round(uv.getX(i) * 1000) / 1000);
      vs.add(Math.round(uv.getY(i) * 1000) / 1000);
    }
    expect([...us].sort()).toEqual([0.1, 0.9]);
    expect([...vs].sort()).toEqual([0.3, 0.8]);
    // Kapak menteşede geriye yatık: üstü tabanın arkasından da geride.
    expect(bounds(lap.object).min.z).toBeLessThan(-0.34 * WORLD.laptop.depth);
    lap.dispose();
    // Dokusuz dizüstünün ekranı koyu.
    const dark = buildLaptop(0.34, "#555a60", undefined);
    expect(meshes(dark.object).some((m) => (m.material as { map?: unknown }).map)).toBe(false);
    dark.dispose();
  });

  it("klavye ince levha; levha alt ortasından yükselir, ışıktan etkilenmez", () => {
    const k = buildKeyboard(0.4, "#222222");
    expect(size(k.object).y).toBeCloseTo(WORLD.keyboard.slab, 6);
    k.dispose();
    const card = buildCard(0.5, 1.2, new DataTexture());
    expect(bounds(card.object).min.y).toBeCloseTo(0, 6);
    expect(bounds(card.object).max.y).toBeCloseTo(1.2, 6);
    expect(((card.object as Mesh).material as { toneMapped: boolean }).toneMapped).toBe(false);
    card.dispose();
  });

  it("tuval dokusu: levha sRGB, oda ham", () => {
    const canvas = { width: 4, height: 4 } as HTMLCanvasElement;
    expect(canvasTexture(canvas).colorSpace).toBe("srgb");
    expect(canvasTexture(canvas, false).colorSpace).toBe("");
  });

  it("ana renk: en geniş orta parlaklıktaki düz dolgu; kontur siyahı ve kâğıt beyazı değil; yoksa en geniş; hiç yoksa ahşap", () => {
    const svg = (shapes: string) => ({ id: "x", kind: "prop", width: 100, height: 100, meta: {}, svg: `<svg viewBox="0 0 100 100">${shapes}</svg>` }) as VectorAsset;
    const desk = svg('<rect x="0" y="0" width="100" height="100" fill="#111111"/><rect x="10" y="10" width="60" height="30" fill="#c08040"/><rect x="0" y="80" width="90" height="20" fill="#ffffff"/>');
    expect(mainColour(desk)).toBe("#c08040");
    // Önbellek: aynı çizim aynı renk.
    expect(mainColour(desk)).toBe("#c08040");
    expect(mainColour(svg('<rect x="0" y="0" width="100" height="100" fill="#000000"/>'))).toBe("#000000");
    expect(mainColour(svg('<rect x="0" y="0" width="100" height="100" fill="url(#g)"/>'))).toBe("#7a5a3c");
    expect(mainColour({ ...desk, svg: "<svg/>" })).toBe("#7a5a3c");
    expect(TONE.dark).toBeLessThan(TONE.light);
  });
});
