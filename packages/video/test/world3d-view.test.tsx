// @vitest-environment happy-dom
import { FigureSpec } from "@ys/core";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rem = vi.hoisted(() => ({ delayed: [] as string[], continued: [] as number[], next: 1, rendering: false, cancelled: [] as string[] }));
vi.mock("remotion", async (orig) => ({
  ...(await orig<typeof import("remotion")>()),
  getRemotionEnvironment: () => ({ isRendering: rem.rendering, isStudio: false, isPlayer: !rem.rendering, isReadOnlyStudio: false, isClientSideRendering: false }),
  cancelRender: (e: Error) => rem.cancelled.push(e.message),
  delayRender: (label: string) => {
    rem.delayed.push(label);
    return rem.next++;
  },
  continueRender: (h: number) => rem.continued.push(h),
}));

// Yalnız WebGL sahte: sahne, figür ve mobilya gerçek three ile kurulur.
const gl = vi.hoisted(() => ({ fail: false, renders: [] as { scene: { children: unknown[] }; camera: { position: { x: number }; rotation: { y: number }; projectionMatrix: { elements: number[] } } }[], disposed: 0, clear: [] as number[] }));
vi.mock("three", async (orig) => {
  const real = await orig<typeof import("three")>();
  class WebGLRenderer {
    shadowMap = { enabled: false, type: 0 };
    outputColorSpace = "";
    toneMapping = 0;
    constructor(public options: Record<string, unknown>) {
      if (gl.fail) throw new Error("WebGL yok");
    }
    setPixelRatio() {}
    setSize() {}
    setClearColor(_c: number, a: number) {
      gl.clear.push(a);
    }
    render(scene: never, camera: never) {
      gl.renders.push({ scene, camera });
    }
    dispose() {
      gl.disposed++;
    }
  }
  return { ...real, WebGLRenderer };
});

// Görsel: "bad" içeren SVG çözülemez.
class FakeImage {
  src = "";
  decode() {
    return this.src.includes("bad") ? Promise.reject(new Error("bozuk")) : Promise.resolve();
  }
}

const { WorldRoom, WorldStage, rasterize, sized, place, build } = await import("../src/World3D.tsx");
const { stageCam, baseView } = await import("../src/world.ts");
const SPEC = FigureSpec.parse({ skin: "#f1c7a5", hair: { style: "short", color: "#3a2a20" }, top: { style: "sweater", color: "#5b7fbf" }, bottom: { style: "trousers", color: "#3b3f4a" }, shoes: "#2b2622" });
const cam = stageCam(700);
const view = baseView(cam);
const crop = { x: 0, y: 0, scale: 1 };
const flush = () => act(async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
});

beforeEach(() => {
  vi.stubGlobal("Image", FakeImage);
  HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ drawImage: vi.fn(), getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }) })) as never;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Object.assign(gl, { fail: false, renders: [], disposed: 0, clear: [] });
  Object.assign(rem, { delayed: [], continued: [], next: 1, rendering: false, cancelled: [] });
});

describe("3D sahne: rasterlama", () => {
  it("SVG verilen boyda tuvale çizilir; çözülemeyen çizim boş kalır", async () => {
    const ok = await rasterize({ svg: "<svg/>", px: [30, 20] });
    expect([ok.width, ok.height]).toEqual([30, 20]);
    const bad = await rasterize({ svg: "<svg id='bad'/>", px: [5, 5] });
    expect(bad.width).toBe(5);
    // Alan derinliği: çizim bulanık basılır.
    const ctx = { drawImage: vi.fn(), filter: "none" };
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ctx) as never;
    await rasterize({ svg: "<svg/>", px: [30, 20], blur: 2.5 });
    expect(ctx.filter).toBe("blur(2.5px)");
    expect(ctx.drawImage).toHaveBeenCalled();
  });

  it("kök <svg> piksel boyunda, kutuyu doldurarak", () => {
    expect(sized('<svg width="10" height="20" preserveAspectRatio="none" viewBox="0 0 1 1"><g/></svg>', 100, 50)).toBe('<svg viewBox="0 0 1 1" width="100" height="50" preserveAspectRatio="xMidYMid slice"><g/></svg>');
  });
});

describe("3D sahne: oda tuvali", () => {
  it("çizim rasterlanır, oda kurulur, taban kamerayla çizilir; söküldüğünde bırakılır", async () => {
    const onFail = vi.fn();
    const { container, rerender, unmount } = render(<WorldRoom cam={cam} view={view} crop={crop} svg="<svg/>" tint="#334455" onFail={onFail} />);
    expect(container.querySelector("canvas[data-world=room]")).not.toBeNull();
    await flush();
    expect(gl.renders).toHaveLength(1);
    expect(rem.continued).toContain(1);
    const camera = gl.renders[0]!.camera;
    expect(camera.rotation.y).toBe(0);
    rerender(<WorldRoom cam={cam} view={{ pos: [0.2, cam.h, 0], yaw: 0.1 }} crop={crop} svg="<svg/>" tint="#334455" onFail={onFail} />);
    expect(gl.renders.at(-1)!.camera.position.x).toBeCloseTo(0.2, 9);
    unmount();
    expect(gl.disposed).toBe(1);
    expect(onFail).not.toHaveBeenCalled();
  });

  it("çizimsiz odada palet rengi (hemen kurulur); çizim hazır olmadan sökülürse sahne kurulmaz", async () => {
    const plain = render(<WorldRoom cam={cam} view={view} crop={crop} tint="#334455" onFail={() => {}} />);
    expect(gl.renders).toHaveLength(1);
    plain.unmount();
    const early = render(<WorldRoom cam={cam} view={view} crop={crop} svg="<svg/>" tint="#334455" onFail={() => {}} />);
    early.unmount();
    await flush();
    expect(gl.renders).toHaveLength(1);
  });

  it("alan derinliği: oda tuvali bulanık, kenarı zemine karışmasın diye o kadar büyük", () => {
    const { container } = render(<WorldRoom cam={cam} view={view} crop={crop} tint="#334455" blur={5.4} onFail={() => {}} />);
    const style = container.querySelector<HTMLCanvasElement>("canvas[data-world=room]")!.style;
    expect(style.filter).toBe("blur(5.40px)");
    expect(style.transform).toBe(`scale(${(1 + 10.8 / 1080).toFixed(4)})`);
  });

  it("WebGL açılamazsa onFail ve kare bekletilmez", () => {
    gl.fail = true;
    const onFail = vi.fn();
    render(<WorldRoom cam={cam} view={view} crop={crop} tint="#334455" onFail={onFail} />);
    expect(onFail).toHaveBeenCalled();
    expect(rem.continued).toContain(1);
  });
});

describe("3D sahne: öğelerin kurulumu ve yeri", () => {
  it("figür: poz, ölçek, ayna; oturan figürün kalçası oturağın üstünde", () => {
    const item = { index: 0, kind: "figure" as const, pos: [1, 0, -5] as const, opacity: 1, height: 1.7, flip: true };
    expect(build(item, undefined)).toBeUndefined();
    const live = build(item, { spec: SPEC, pose: {} })!;
    place(live, item, { spec: SPEC, pose: {} });
    const o = live.built.object;
    expect(o.scale.x).toBeCloseTo(-1.7 / 800, 9);
    expect(o.position.y).toBe(0);
    const hip = live.figure!.parts["leg-l"].position.y * (1.7 / 800);
    place(live, { ...item, flip: false, sitting: { seat: 0.45 } }, undefined);
    expect(o.position.y).toBeCloseTo(0.45 + 0.03 - hip, 9);
    live.built.dispose();
  });

  it("mobilya, dizüstü (yazana dönük), klavye ve levha; saydamlık ve görünürlük", () => {
    const base = { index: 1, pos: [0, 0, -5] as const, opacity: 1 };
    const canvas = document.createElement("canvas");
    for (const item of [
      { ...base, kind: "table" as const, w: 1, top: 0.75, depth: 0.5, colour: "#884422" },
      { ...base, kind: "seat" as const, w: 0.4, seat: 0.45, back: 0.9, depth: 0.45, colour: "#333333" },
      { ...base, kind: "keyboard" as const, w: 0.4, colour: "#222222" },
    ]) {
      const live = build(item, undefined)!;
      expect(live.kind).toBe(item.kind);
      place(live, { ...item, opacity: 0.4 });
      const mat = (live.built.object.children[0] as unknown as { material: { opacity: number; transparent: boolean } }).material;
      expect(mat).toMatchObject({ opacity: 0.4, transparent: true });
      place(live, { ...item, opacity: 0 });
      expect(live.built.object.visible).toBe(false);
      live.built.dispose();
    }
    const lap = { ...base, kind: "laptop" as const, w: 0.34, colour: "#555555", raster: { svg: "<svg/>", px: [4, 4] as [number, number] }, uv: [0, 0, 1, 1] as [number, number, number, number] };
    const lapLive = build(lap, undefined, canvas)!;
    expect(lapLive.key).toBe("<svg/>");
    place(lapLive, { ...lap, away: true });
    expect(lapLive.built.object.rotation.y).toBeCloseTo(Math.PI, 9);
    lapLive.built.dispose();
    const bare = build({ ...base, kind: "laptop", w: 0.34, colour: "#555555" }, undefined)!;
    expect(bare.key).toBeUndefined();
    bare.built.dispose();
    const card = { ...base, kind: "card" as const, w: 0.5, h: 1, flip: true, rotate: 30, raster: { svg: "<svg/>", px: [4, 4] as [number, number] } };
    const cardLive = build(card, undefined, canvas)!;
    place(cardLive, card);
    expect(cardLive.built.object.scale.x).toBe(-1);
    expect(cardLive.built.object.rotation.z).toBeCloseTo((-30 * Math.PI) / 180, 9);
    place(cardLive, { ...card, flip: false });
    expect(cardLive.built.object.scale.x).toBe(1);
    cardLive.built.dispose();
  });
});

describe("3D sahne: kişiler ve eşya tuvali", () => {
  const figure = { index: 0, kind: "figure" as const, pos: [0, 0, -5] as const, opacity: 1, height: 1.7, flip: false };
  const table = { index: 1, kind: "table" as const, pos: [0, 0, -4] as const, opacity: 1, w: 1, top: 0.75, depth: 0.5, colour: "#884422" };
  const card = (svg: string) => ({ index: 2, kind: "card" as const, pos: [1, 0, -5] as const, opacity: 1, w: 0.5, h: 1, flip: false, rotate: 0, raster: { svg, px: [4, 4] as [number, number] } });
  const figures = new Map([[0, { spec: SPEC, pose: {} }]]);

  it("öğeler bir kez kurulur; dokulu levha rasterlanınca kare çizilir; çizimi değişen levha yeniden kurulur, eskisi bırakılır", async () => {
    const onFail = vi.fn();
    const props = { cam, view, crop, figures, side: -1 as const, onFail };
    const { rerender, unmount, container } = render(<WorldStage {...props} items={[figure, table, card("<svg id='a'/>")]} />);
    expect(container.querySelector("canvas[data-world=stage]")).not.toBeNull();
    expect(gl.clear).toEqual([0]);
    // Levhanın dokusu hazır olana kadar kare bekler.
    expect(rem.delayed).toContain("world-raster");
    await flush();
    expect(gl.renders).toHaveLength(1);
    const scene = gl.renders[0]!.scene;
    const count = scene.children.length;
    // Aynı çizim: yalnız yer değişir, hemen çizilir.
    rerender(<WorldStage {...props} items={[figure, table, { ...card("<svg id='a'/>"), pos: [2, 0, -5] as const }]} />);
    expect(gl.renders).toHaveLength(2);
    expect(scene.children).toHaveLength(count);
    // Çizim değişti (kukla, elle çizim): yeniden rasterlanır, eski levha sahneden çıkar.
    rerender(<WorldStage {...props} items={[figure, table, card("<svg id='b'/>")]} />);
    await flush();
    expect(gl.renders).toHaveLength(3);
    expect(scene.children).toHaveLength(count);
    // Yalnız bulanıklığı değişen levha da yeniden rasterlanır.
    const blurred = card("<svg id='b'/>");
    rerender(<WorldStage {...props} items={[figure, table, { ...blurred, raster: { ...blurred.raster, blur: 3 } }]} />);
    expect(rem.delayed.filter((d) => d === "world-raster").length).toBeGreaterThan(2);
    await flush();
    expect(gl.renders).toHaveLength(4);
    // Bu karede olmayan öğe gizlenir.
    rerender(<WorldStage {...props} items={[figure]} />);
    expect(gl.renders).toHaveLength(5);
    // Pozu bilinmeyen figür kurulmaz.
    rerender(<WorldStage {...props} figures={new Map()} items={[{ ...figure, index: 5 }]} />);
    unmount();
    expect(gl.disposed).toBe(1);
    expect(onFail).not.toHaveBeenCalled();
  });

  it("WebGL açılamazsa oynatıcıda onFail; render'da render düşer (yazılım GL ile yeniden denensin diye hata WebGL der)", () => {
    gl.fail = true;
    const onFail = vi.fn();
    render(<WorldStage cam={cam} view={view} crop={crop} items={[]} figures={new Map()} side={1} onFail={onFail} />);
    expect(onFail).toHaveBeenCalled();
    cleanup();
    onFail.mockClear();
    rem.rendering = true;
    render(<WorldStage cam={cam} view={view} crop={crop} items={[]} figures={new Map()} side={1} onFail={onFail} />);
    expect(onFail).not.toHaveBeenCalled();
    expect(rem.cancelled[0]).toMatch(/WebGL/);
  });
});

describe("3D sahne: söküm", () => {
  it("doku hazır olmadan sökülen sahneye öğe kurulmaz, çizilmez; kare yine de bırakılır", async () => {
    const item = { index: 2, kind: "card" as const, pos: [1, 0, -5] as const, opacity: 1, w: 0.5, h: 1, flip: false, rotate: 0, raster: { svg: "<svg/>", px: [4, 4] as [number, number] } };
    const { unmount } = render(<WorldStage cam={cam} view={view} crop={crop} items={[item]} figures={new Map()} side={1} onFail={() => {}} />);
    unmount();
    await flush();
    expect(gl.renders).toHaveLength(0);
    expect(rem.continued.length).toBeGreaterThanOrEqual(2);
  });
});

describe("3D sahne: dizüstünün ekranı", () => {
  it("ekranı bulunan dizüstü dokusuyla (rasterlanır), ekransızı hemen kurulur", async () => {
    const lap = { index: 3, kind: "laptop" as const, pos: [0, 0.75, -5] as const, opacity: 1, w: 0.34, colour: "#555555" };
    render(<WorldStage cam={cam} view={view} crop={crop} items={[{ ...lap, raster: { svg: "<svg/>", px: [4, 4] }, uv: [0, 0, 1, 1] }, { ...lap, index: 4 }]} figures={new Map()} side={1} onFail={() => {}} />);
    expect(rem.delayed).toContain("world-raster");
    await flush();
    expect(gl.renders).toHaveLength(1);
  });
});
