import type { FigureSpec } from "@ys/core";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cancelRender, continueRender, delayRender, getRemotionEnvironment } from "remotion";
import { NeutralToneMapping, PCFShadowMap, PerspectiveCamera, Scene, SRGBColorSpace, WebGLRenderer, type Object3D } from "three";
import { buildFigure, poseFigure, type Figure, type FigurePart, type PartPose } from "./figure3d.ts";
import { frustum, rasterKey, roomEdges, seamOf, type Crop, type Raster, type StageCam, type View, type WorldItem } from "./world.ts";
import { buildCard, buildKeyboard, buildLaptop, buildLights, buildRoom, buildSeat, buildShadowFloor, buildTable, canvasTexture, type Built } from "./world3d.ts";

/** Tuval sahne boyunda (kırpma kameranın içinde: görüntü ekran çözünürlüğünde çizilir). */
const W = 1920;
const H = 1080;
const NEAR = 0.05;

/** Kameranın kırpılmış görüntüsü ve yeri (three kamerasına). */
function aim(camera: PerspectiveCamera, cam: StageCam, view: View, crop: Crop): void {
  const [l, r, t, b] = frustum(cam, crop, NEAR);
  camera.projectionMatrix.makePerspective(l, r, t, b, NEAR, 200);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  camera.position.set(view.pos[0], view.pos[1], view.pos[2]);
  camera.rotation.set(0, view.yaw, 0);
  camera.updateMatrixWorld(true);
}

/**
 * WebGL açılamadı. Render'da render düşer (hata "WebGL" der: render bir kez yazılım GL ile yeniden dener, isGpuFailure);
 * sekme başına 2D'ye dönmek bir çekimin içinde 2D ve 3D kareleri karıştırır, parça önbelleği de onları saklardı. Stüdyo
 * oynatıcısında çekim 2D çizilir (onFail).
 */
function failed(onFail: () => void): void {
  if (getRemotionEnvironment().isRendering) cancelRender(new Error("WebGL context could not be created for the 3D scene"));
  else onFail();
}

/** WebGL çizicisi; açılamazsa undefined. */
function renderer(canvas: HTMLCanvasElement, alpha: boolean): WebGLRenderer | undefined {
  try {
    const r = new WebGLRenderer({ canvas, antialias: true, alpha, preserveDrawingBuffer: true });
    r.setPixelRatio(1);
    r.setSize(W, H, false);
    r.outputColorSpace = SRGBColorSpace;
    r.toneMapping = NeutralToneMapping;
    if (alpha) r.setClearColor(0x000000, 0);
    return r;
  } catch {
    return undefined;
  }
}

/** SVG'yi verilen boyda tuvale rasterlar (çözülemeyen çizim boş kalır, render düşmez). */
export async function rasterize(raster: Raster): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = raster.px;
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(raster.svg)}`;
  try {
    await img.decode();
    const ctx = canvas.getContext("2d");
    if (ctx && raster.blur) ctx.filter = `blur(${raster.blur}px)`;
    ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);
  } catch {
    // Bozuk çizim: levha boş kalır.
  }
  return canvas;
}

const tuvalStyle = { position: "absolute", left: 0, top: 0, width: W, height: H } as const;

/**
 * Oda tuvali: çizili arka plan taban kameradan zemine ve arka duvara izdüşürülür, hareketli kameradan çizilir (kişiler,
 * figüranlar ve eşya ayrı tuvallerde üstünde). WebGL açılamazsa onFail.
 */
export function WorldRoom({
  cam,
  view,
  crop,
  svg,
  tint,
  blur = 0,
  onFail,
}: {
  cam: StageCam;
  view: View;
  crop: Crop;
  svg?: string | undefined;
  tint: string;
  /** Alan derinliği (ekran px); kenar sahnenin zeminine karışmasın diye tuval o kadar büyütülür. */
  blur?: number;
  onFail: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [stage, setStage] = useState<{ r: WebGLRenderer; scene: Scene; camera: PerspectiveCamera }>();
  const [handle] = useState(() => delayRender("world-room"));
  useEffect(() => {
    const r = renderer(canvas.current!, false);
    if (!r) {
      failed(onFail);
      continueRender(handle);
      return;
    }
    let room: Built | undefined;
    let live = true;
    void (async () => {
      const canvas = svg ? await rasterize({ svg: sized(svg, W * 2, H * 2), px: [W * 2, H * 2] }) : undefined;
      // Odanın çiziminin dışı kenar renkleriyle sürer: kamera geniş çekimde de dönebilir.
      const pixels = canvas?.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height);
      const edges = pixels ? roomEdges(pixels.data, pixels.width, pixels.height, seamOf(cam) * 2) : undefined;
      const map = canvas ? canvasTexture(canvas, false) : undefined;
      // Çizim hazır olmadan sökülen çekim: doku bırakılır, sahne kurulmaz.
      if (!live) {
        map?.dispose();
        return;
      }
      room = buildRoom(cam, map, tint, edges);
      const scene = new Scene();
      scene.add(room.object);
      setStage({ r, scene, camera: new PerspectiveCamera() });
    })();
    return () => {
      live = false;
      room?.dispose();
      r.dispose();
    };
  }, [cam, svg, tint, handle, onFail]);
  useLayoutEffect(() => {
    if (!stage) return;
    aim(stage.camera, cam, view, crop);
    stage.r.render(stage.scene, stage.camera);
    continueRender(handle);
  }, [stage, cam, view, crop, handle]);
  return <canvas data-world="room" ref={canvas} style={blur ? { ...tuvalStyle, filter: `blur(${blur.toFixed(2)}px)`, transform: `scale(${(1 + (2 * blur) / H).toFixed(4)})` } : tuvalStyle} />;
}

/** Kök <svg>'yi verilen piksel boyunda, kutuyu dolduracak şekilde ("slice") ayarlar (arka plan dokusu). */
export function sized(svg: string, w: number, h: number): string {
  return svg.replace(/<svg\b([^>]*)>/, (_m, attrs: string) => `<svg${attrs.replace(/\s(width|height|preserveAspectRatio)="[^"]*"/g, "")} width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice">`);
}

/** Figürün o anki pozu ve görünüşü. */
export interface FigureState {
  spec: FigureSpec;
  pose: Partial<Record<FigurePart, PartPose>>;
  turn?: number | undefined;
  profile?: boolean | undefined;
}

/** Sahnedeki bir öğenin kurulmuş hali: three nesnesi, dokusunun anahtarı, figürse figür. */
interface Live {
  kind: WorldItem["kind"];
  built: Built;
  key?: string;
  figure?: Figure;
}

/** Oturanın kalçası oturağın bu kadar üstünde (m; minder). */
const CUSHION = 0.03;

/** Öğenin kareye göre yeri, ölçeği, dönüşü ve saydamlığı (kurulmuş nesneye). */
export function place(live: Live, item: WorldItem, state?: FigureState): void {
  const o = live.built.object;
  o.position.set(item.pos[0], item.pos[1], item.pos[2]);
  if (item.kind === "figure" && live.figure) {
    const s = item.height / 800;
    poseFigure(live.figure, state?.pose ?? {}, { turn: state?.turn, profile: state?.profile });
    o.scale.set(item.flip ? -s : s, s, s);
    if (item.sitting) {
      // Kalça (bacağın dönme noktası) oturağın üstüne: oturan figürün ayakları yere değmeyebilir, gövdesi oturağa oturur.
      const hip = live.figure.parts["leg-l"].position.y * s;
      o.position.y = item.sitting.seat + CUSHION - hip;
    }
  }
  if (item.kind === "laptop" && item.away) o.rotation.y = Math.PI;
  if (item.kind === "card") {
    o.scale.x = item.flip ? -1 : 1;
    o.rotation.z = (-item.rotate * Math.PI) / 180;
  }
  o.visible = item.opacity > 0.001;
  o.traverse((c) => {
    const m = (c as { material?: { opacity: number; transparent: boolean } }).material;
    if (!m || item.kind === "figure") return;
    m.transparent = m.transparent || item.opacity < 1;
    m.opacity = item.opacity;
  });
}

/** Öğeyi kurar (dokusu hazırsa); figür, mobilya ve dokusuz dizüstü hemen. */
export function build(item: WorldItem, state: FigureState | undefined, canvas?: HTMLCanvasElement): Live | undefined {
  if (item.kind === "figure") {
    if (!state) return undefined;
    const figure = buildFigure(state.spec);
    figure.root.traverse((o: Object3D) => {
      if ((o as { isMesh?: boolean }).isMesh) o.castShadow = true;
    });
    return { kind: "figure", built: { object: figure.root, dispose: () => figure.dispose() }, figure };
  }
  if (item.kind === "table") return { kind: "table", built: buildTable(item.w, item.top, item.depth, item.colour) };
  if (item.kind === "seat") return { kind: "seat", built: buildSeat(item.w, item.seat, item.back, item.depth, item.colour) };
  if (item.kind === "keyboard") return { kind: "keyboard", built: buildKeyboard(item.w, item.colour) };
  if (item.kind === "laptop") return { kind: "laptop", built: buildLaptop(item.w, item.colour, canvas ? canvasTexture(canvas) : undefined, item.uv), ...(item.raster ? { key: rasterKey(item.raster) } : {}) };
  return { kind: "card", built: buildCard(item.w, item.h, canvasTexture(canvas!)), key: rasterKey(item.raster) };
}

/** Öğenin dokusu (levha ve ekranlı dizüstü); dokusu yoksa undefined. */
const rasterOf = (item: WorldItem): Raster | undefined => (item.kind === "card" ? item.raster : item.kind === "laptop" && item.uv ? item.raster : undefined);

/**
 * Sahnenin kişileri ve eşyası: 3D figürler, kod mobilyası, levhalar; zemine gölge düşer. Öğeler bir kez kurulur, her
 * karede yalnız yerleri, pozları ve saydamlıkları değişir; çizimi değişen levha (kukla, elle çizim) o karede yeniden
 * rasterlanır (kare dokular hazır olunca çizilir). WebGL açılamazsa onFail.
 */
export function WorldStage({
  cam,
  view,
  crop,
  items,
  figures,
  side,
  onFail,
}: {
  cam: StageCam;
  view: View;
  crop: Crop;
  items: WorldItem[];
  figures: Map<number, FigureState>;
  side: -1 | 1;
  onFail: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [stage, setStage] = useState<{ r: WebGLRenderer; scene: Scene; camera: PerspectiveCamera; live: Map<number, Live>; gone: { v: boolean } }>();
  const [handle] = useState(() => delayRender("world-stage"));
  useEffect(() => {
    const r = renderer(canvas.current!, true);
    if (!r) {
      failed(onFail);
      continueRender(handle);
      return;
    }
    r.shadowMap.enabled = true;
    r.shadowMap.type = PCFShadowMap;
    const scene = new Scene();
    const lights = buildLights(cam, side);
    const floor = buildShadowFloor(cam);
    scene.add(lights.object, floor.object);
    const live = new Map<number, Live>();
    const gone = { v: false };
    setStage({ r, scene, camera: new PerspectiveCamera(), live, gone });
    return () => {
      gone.v = true;
      for (const l of live.values()) l.built.dispose();
      lights.dispose();
      floor.dispose();
      r.dispose();
    };
  }, [cam, side, handle, onFail]);
  useLayoutEffect(() => {
    if (!stage) return;
    const { live, scene } = stage;
    // Dokusu değişen ya da yeni levhalar rasterlanır; hazır olanlar hemen yerleşir.
    const jobs: Promise<void>[] = [];
    const seen = new Set<number>();
    for (const item of items) {
      seen.add(item.index);
      const state = figures.get(item.index);
      const raster = rasterOf(item);
      const have = live.get(item.index);
      if (have && (!raster || have.key === rasterKey(raster))) {
        place(have, item, state);
        continue;
      }
      const make = (canvas?: HTMLCanvasElement) => {
        // Doku hazır olmadan sökülen sahneye bir şey kurulmaz.
        if (stage.gone.v) return;
        const next = build(item, state, canvas);
        if (!next) return;
        const old = live.get(item.index);
        if (old) {
          scene.remove(old.built.object);
          old.built.dispose();
        }
        live.set(item.index, next);
        scene.add(next.built.object);
        place(next, item, state);
      };
      if (raster) jobs.push(rasterize(raster).then(make));
      else make();
    }
    // Bu karede olmayan öğe (düşen katman) gizlenir.
    for (const [i, l] of live) if (!seen.has(i)) l.built.object.visible = false;
    const draw = () => {
      aim(stage.camera, cam, view, crop);
      stage.r.render(scene, stage.camera);
    };
    if (!jobs.length) {
      draw();
      continueRender(handle);
      return;
    }
    const wait = delayRender("world-raster");
    void Promise.all(jobs).then(() => {
      if (!stage.gone.v) draw();
      continueRender(wait);
      continueRender(handle);
    });
  }, [stage, items, figures, cam, view, crop, handle]);
  return <canvas data-world="stage" ref={canvas} style={tuvalStyle} />;
}
