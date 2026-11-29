import { KEYBOARD_NAME, STAGE, tableTop, type PlacedLayer, type VectorAsset, type VectorShot } from "@ys/core";
import { seedOf } from "./lens.ts";

/**
 * 3D sahne (world modu, 28 Kas; kullanıcı: "sahneleri daha 3D yapmak üzere karakterleri 3D yaparak kameranın da sürekli
 * hareket edebileceği ... three.js ile"). 2D sahne zaten bir iğne deliği kameradır: derinlik 0'da 1 m = pxPerMeter px,
 * derinlik 1 yarı ölçekte (iki kat uzakta), ayak çizgisi floorNear'dan floorY + 20'ye. Buradan kameranın odak uzaklığı,
 * yüksekliği ve ufku çıkar; her katman rolüne göre bir uzaklığa taşınır ve taban kamerada 2D kareyle aynı yere düşer.
 * Kamera bu tabanın etrafında hareket eder; 2D kameranın zoom'u ve odağı lens kaydırmasıyla (kırpma) üstüne biner.
 * Bu dosya saf matematiktir (three yok): render, denetim ve testler aynı sonucu görür.
 */
export const WORLD = {
  /** Odak uzaklığı (px): 1080 px'e ~35° dikey açı; derinlik 0'ın uzaklığı f / pxPerMeter (4,28 m). */
  f: 1712,
  /** Arka duvar derinlik 1'in bu kadar arkasında (m): derinlik 1'deki katman duvara gömülmez. */
  back: 0.3,
  /** Duvardaki/havadaki nesne duvarın bu kadar önünde (m). */
  wall: 0.02,
  /** Elde tutulan nesne tutanın bu kadar önünde (m). */
  held: 0.08,
  /**
   * 3D figürle 2D'de üst üste binen levha ya da mobilya çizim sırasına göre en az bu kadar ayrılır (m): figürün gövdesi
   * ve dizleri hacimlidir, aynı düzlemdeki levha onu keserdi.
   */
  apart: 0.25,
  /** Üst üste binen iki levha (ya da levha ile kod mobilyası) çizim sırasıyla bu kadar ayrılır (m): aynı düzlemde titreşmez. */
  stack: 0.03,
  /** Levha olarak duran oturağa (taht, banket) oturan, levhanın bu kadar önünde (m): gövdesi oturağın içine gömülmez. */
  perch: 0.12,
  /**
   * Oturan kişinin dizi: yerden boyunun knee kesri yükseklikte, kalçadan thigh kesri önde. Tablası dizinin altında kalan
   * (alçak) masa dizlerden önce biter: oturan keşişin dizleri alçak masanın üstüne taşıyordu (Bulgaristan s3-sh1).
   */
  knee: 0.3,
  thigh: 0.25,
  /** Kod masası: derinlik (m; arkasındaki kişiye gap kalır), en az min, tabla kalınlığı, ayak kalınlığı. */
  desk: { depth: 0.7, min: 0.3, gap: 0.12, slab: 0.04, leg: 0.045, none: 0.6 },
  /** Kod oturağı: oturak derinliği ve genişliği (çizimin genişliğinin kesri). */
  seat: { depth: 0.45, width: 0.8, slab: 0.05, leg: 0.04 },
  /** Kod dizüstü: tabanın derinliği (genişliğin kesri), kapağın açısı (dikeyden geriye, derece), kalınlık. */
  laptop: { depth: 0.68, lid: 15, slab: 0.018, lidHeight: 0.85 },
  /** Kod klavye: derinlik (genişliğin kesri), kalınlık. */
  keyboard: { depth: 0.34, slab: 0.025 },
} as const;

export type Vec3 = readonly [number, number, number];

/** 2D sahneyle aynı görüntüyü veren kamera: odak f (px), ana nokta (cx, cy), göz yüksekliği h (m), derinlik 0'ın uzaklığı d0. */
export interface StageCam {
  f: number;
  cx: number;
  cy: number;
  h: number;
  d0: number;
  /** Arka duvarın uzaklığı (m). */
  back: number;
}

/**
 * Odanın zemin çizgisinden kamera. Derinlik d'deki ayak çizgisi y = floorNear − (floorNear − floorY − 20)·d, ölçeği
 * 1 − (1 − farScale)·d; iğne deliğinde y − cy = f·h / D ve D = d0 / ölçek. İki ucu eşitleyince cy = 2(floorY + 20) −
 * floorNear (farScale 0,5 için) ve h = (floorNear − cy) / pxPerMeter: floorY 700'de göz 1,65 m, ufuk y 390.
 */
export function stageCam(floorY: number): StageCam {
  const far = STAGE.farScale;
  // Genel farScale için: (floorNear − cy)·far = floorY + 20 − cy.
  const cy = (floorY + 20 - STAGE.floorNear * far) / (1 - far);
  const d0 = WORLD.f / STAGE.pxPerMeter;
  return { f: WORLD.f, cx: STAGE.width / 2, cy, h: (STAGE.floorNear - cy) / STAGE.pxPerMeter, d0, back: d0 / far + WORLD.back };
}

/** Duvarla zeminin birleştiği çizgi (sahne px): derinlik 1'in ayak çizgisi, floorY + 20. */
export const seamOf = (cam: StageCam): number => cam.cy * (1 - STAGE.farScale) + STAGE.floorNear * STAGE.farScale;

/** Odanın çiziminin kenar renkleri: çizimin dışında duvar (sol, sağ, üst) ve zemin (sol, sağ, alt) bunlarla sürer. */
export interface RoomEdges {
  wall: { l: string; r: string; t: string };
  floor: { l: string; r: string; b: string };
}

/** Kenar bandının kalınlığı (görselin kesri) ve örnekleme adımı (px). */
export const ROOM_EDGE = { band: 0.03, step: 3 } as const;

/**
 * Rasterlanmış oda çiziminin kenar bantlarının ortalama renkleri (RGBA görüntü, seam: duvar–zemin çizgisi, görsel px).
 * Zemin bandı yoksa (çizgi görselin altında) duvarın rengi.
 */
export function roomEdges(data: Uint8ClampedArray, w: number, h: number, seam: number): RoomEdges {
  const bx = Math.max(1, Math.round(w * ROOM_EDGE.band));
  const by = Math.max(1, Math.round(h * ROOM_EDGE.band));
  const cut = Math.min(h, Math.max(0, Math.round(seam)));
  const mean = (x0: number, x1: number, y0: number, y1: number): string | undefined => {
    const sum = [0, 0, 0];
    let n = 0;
    for (let y = y0; y < y1; y += ROOM_EDGE.step)
      for (let x = x0; x < x1; x += ROOM_EDGE.step) {
        const i = (y * w + x) * 4;
        for (let c = 0; c < 3; c++) sum[c]! += data[i + c]!;
        n++;
      }
    return n ? `#${sum.map((v) => Math.round(v / n).toString(16).padStart(2, "0")).join("")}` : undefined;
  };
  const wall = { l: mean(0, bx, 0, cut) ?? "#808080", r: mean(w - bx, w, 0, cut) ?? "#808080", t: mean(0, w, 0, Math.min(by, cut)) ?? "#808080" };
  return {
    wall,
    floor: { l: mean(0, bx, cut, h) ?? wall.l, r: mean(w - bx, w, cut, h) ?? wall.r, b: mean(0, w, Math.max(cut, h - by), h) ?? wall.t },
  };
}

/** Kameranın yeri ve dikey eksende dönüşü (radyan; three'deki rotation.y). Eğim yok: dikeyler dik kalır (lens kaydırması). */
export interface View {
  pos: Vec3;
  yaw: number;
}

export const baseView = (cam: StageCam): View => ({ pos: [0, cam.h, 0], yaw: 0 });

/** Taban kameradan uzaklık D'deki sahne noktasının dünya konumu (m; kamera −z'ye bakar). */
export function unproject(cam: StageCam, sx: number, sy: number, d: number): Vec3 {
  return [((sx - cam.cx) * d) / cam.f, cam.h - ((sy - cam.cy) * d) / cam.f, -d];
}

/** Dünya noktasının sahne koordinatı (px) ve kameraya uzaklığı; kameranın arkasındaysa undefined. */
export function project(cam: StageCam, view: View, p: Vec3): [number, number, number] | undefined {
  const rx = p[0] - view.pos[0];
  const ry = p[1] - view.pos[1];
  const rz = p[2] - view.pos[2];
  const s = Math.sin(view.yaw);
  const c = Math.cos(view.yaw);
  // Sağ (cos, 0, −sin), ileri (−sin, 0, −cos).
  const x = rx * c - rz * s;
  const z = -rx * s - rz * c;
  if (z <= 1e-6) return undefined;
  return [cam.cx + (cam.f * x) / z, cam.cy - (cam.f * ry) / z, z];
}

/** Ekranın sahnede gördüğü dikdörtgen (2D kameranın kırpması): sol üst köşe ve ölçek. */
export interface Crop {
  x: number;
  y: number;
  scale: number;
}

/** Kırpılmış görüntünün yakın düzlemdeki kesik piramidi (three makePerspective sırası: sol, sağ, üst, alt). */
export function frustum(cam: StageCam, crop: Crop, near: number): [number, number, number, number] {
  const k = near / cam.f;
  const w = STAGE.width / crop.scale;
  const h = STAGE.height / crop.scale;
  return [(crop.x - cam.cx) * k, (crop.x + w - cam.cx) * k, (cam.cy - crop.y) * k, (cam.cy - crop.y - h) * k];
}

/** Sahne noktasının ekran noktası (kırpmadan sonra). */
export const toScreen = (crop: Crop, sx: number, sy: number): [number, number] => [(sx - crop.x) * crop.scale, (sy - crop.y) * crop.scale];

/** Katmanın 3D'deki rolü: figür, levha (çizim), duvar levhası ya da kod mobilyası. */
export type WorldRole = "figure" | "puppet" | "card" | "wall" | "table" | "seat" | "laptop" | "keyboard";

/**
 * Kod mobilyası yalnız sıradan masa ve oturaktır (kullanıcının seçimi, 28 Kas): bütün zaman çizelgelerinde yüzeyli 241
 * eşyanın çoğu kutu, dolap, raf, tahta, monitör, buzdolabı, yatak, kamyon, sunucu dolabı ya da set eşyasıydı; onlar
 * referanstan çizilmiş özel nesnelerdir ve çizimleriyle levha kalır. Taht gibi döneme özgü oturak da levha.
 */
const TABLE_NAME = /desk|table|masa|sehpa|workbench|labbench/i;
const SEAT_NAME = /chair|stool|sofa|couch|bench|armchair|seat|pew|sandalye|koltuk|kanepe|tabure|bank/i;
const LAPTOP_NAME = /laptop|notebook|macbook|dizüstü/i;
const KEYS_NAME = /keyboard|klavye/i;

export interface WorldLayer {
  index: number;
  role: WorldRole;
  /** Taban kameraya uzaklık (m); levha bu düzlemde, mobilyanın önü bu düzlemde. */
  d: number;
  /** Kod masası ve oturağın derinliği (m, önden arkaya). */
  depth?: number;
  /** Kod masası: arkasında oturanın dizleri için ek boşluk (m; alçak masa). */
  clear?: number;
  /** Yüzeydeki nesne: tabanının üstünde (yükseklik m, derinlik ortası). */
  rest?: { y: number; d: number };
}

interface Roles {
  spec: VectorShot;
  safe: Record<string, VectorAsset>;
  placed: PlacedLayer[];
}

/** Bu katman bir 3D figür olarak çizilebilir mi (karakter ve figür tarifi var). */
const figureOf = (asset: VectorAsset) => asset.kind === "character" && asset.meta.figure !== undefined;

const builtCache = new WeakMap<object, boolean>();
/**
 * Kod mobilyası (masa, oturak, dizüstü, klavye) yalnız 3D figürlü bölümde (3D görünümlü paket): çizimli pakette eşya da
 * kişiler gibi kendi çizimiyle levha kalır (28 Kas, kullanıcı: "sahnedeki her şey 2D iken önde karakterleri alakasız bir
 * stille 3D yaptık"; düz renkli kod sandalyesi ve masası da gravür çizimin içinde aynı uyumsuzluktu). Bölüm boyunca
 * tek karar: varlıkların hepsine bakılır, art arda çekimler farklı kurulmaz.
 */
export function builtWorld(safe: Record<string, VectorAsset>): boolean {
  const known = builtCache.get(safe);
  if (known !== undefined) return known;
  const built = Object.values(safe).some(figureOf);
  builtCache.set(safe, built);
  return built;
}

/** 2D kutu (alt orta, boy, genişlik) üst üste biniyor mu. */
const overlaps = (a: PlacedLayer, b: PlacedLayer) => Math.abs(a.x - b.x) < (a.width + b.width) / 2 && a.y - a.height < b.y && b.y - b.height < a.y;

/** Katmanın rolü: kişiler figür (tarifsiz kukla), yerde duran yüzeyli eşya masa ya da oturak, dizüstü ve klavye kod geometrisi. */
export function roleOf({ spec, safe, placed }: Roles, pl: PlacedLayer): WorldRole {
  const layer = spec.layers[pl.index]!;
  const asset = safe[layer.asset]!;
  if (asset.kind === "character") return figureOf(asset) ? "figure" : "puppet";
  if (!pl.grounded && pl.heldBy === undefined && pl.on === undefined) return "wall";
  if (!builtWorld(safe)) return "card";
  if (pl.on !== undefined && LAPTOP_NAME.test(layer.asset)) return "laptop";
  if (pl.on !== undefined && KEYS_NAME.test(layer.asset)) return "keyboard";
  // Yerde duran, üstü olan sıradan eşya: üstünde biri oturan oturak, üstünde bir şey duran ya da başında yazan biri olan
  // masa. Klavyeli makine (daktilo, teleks), uzaktaki dev nesne ve öteki her şey çizimiyle levha kalır.
  if (pl.grounded && pl.on === undefined && !pl.distant && asset.meta.surface !== undefined && !KEYBOARD_NAME.test(layer.asset)) {
    if (SEAT_NAME.test(layer.asset)) return placed.some((o) => o.sitting && o.on === pl.index) ? "seat" : "card";
    const used = placed.some((o) => o.on === pl.index) || placed.some((o) => spec.layers[o.index]!.anims.some((a) => a.type === "typing" || a.type === "writing") && overlaps(o, pl));
    if (TABLE_NAME.test(layer.asset) && used) return "table";
  }
  return "card";
}

/**
 * Her katmanın uzaklığı ve rolü (çekim boyunca sabit; yürüyen kişi kendi derinliğinde kalır). Yerdeki katman ölçeğinden
 * (D = d0 / ölçek), oturan oturağının ortasında, yüzeydeki nesne tabanının (kod mobilyasıysa tablanın ortasında),
 * elde tutulan tutanın önünde, duvar/havadaki arka duvarda. Sonra çizim sırası: 2D'de bir figürle üst üste binen ve
 * ondan sonra çizilen katman en az `apart` önüne, önce çizilen arkasına alınır (ilişkili çiftler hariç: oturak–oturan,
 * masa–üstündeki, tutan–tutulan).
 */
export function worldLayers(model: Roles, cam: StageCam): Map<number, WorldLayer> {
  const { spec, safe, placed } = model;
  const out = new Map<number, WorldLayer>();
  const byIndex = new Map(placed.map((pl) => [pl.index, pl]));
  const wall = cam.back - WORLD.wall;
  const ground = (pl: PlacedLayer) => Math.min(wall, cam.d0 / pl.scale);
  // Önce yerdekiler (masa, oturak, kişi, levha), sonra onlara bağlı olanlar.
  for (const pl of placed) {
    const role = roleOf(model, pl);
    if (pl.on === undefined && pl.heldBy === undefined) out.set(pl.index, { index: pl.index, role, d: role === "wall" ? wall : ground(pl) });
  }
  // Masanın derinliği: arkasında ona değen kişiye kadar (yoksa none).
  for (const w of out.values()) {
    if (w.role !== "table" && w.role !== "seat") continue;
    if (w.role === "seat") {
      w.depth = WORLD.seat.depth;
      continue;
    }
    const pl = byIndex.get(w.index)!;
    const m = (p: PlacedLayer, d: number) => (p.height * d) / cam.f;
    const top = m(pl, w.d) * tableTop(safe[spec.layers[pl.index]!.asset]!.meta)!;
    // Oturan kişinin yeri oturağından (henüz çözülmedi): oturağın ölçeğinden, oturağın ortasında.
    const seated = (o: PlacedLayer) => (o.on !== undefined && out.get(o.on)?.role === "seat" ? out.get(o.on)!.d + WORLD.seat.depth / 2 : undefined);
    const gaps = placed
      .filter((o) => o.index !== w.index && safe[spec.layers[o.index]!.asset]!.kind === "character" && (out.has(o.index) || seated(o) !== undefined) && overlaps(o, pl))
      .map((o) => {
        const d = out.get(o.index)?.d ?? seated(o)!;
        const h = m(o, d);
        // Alçak masada oturanın dizleri tablanın önüne değil üstüne gelirdi: masa dizlerden önce biter.
        const knees = o.sitting && top < h * WORLD.knee ? h * WORLD.thigh : 0;
        w.clear = Math.max(w.clear ?? 0, knees);
        return d - w.d - WORLD.desk.gap - knees;
      });
    w.depth = Math.max(WORLD.desk.min, Math.min(WORLD.desk.depth, ...(gaps.length ? gaps : [WORLD.desk.none])));
  }
  // Bağlı olanlar (tabanı/tutanı önce çözülür; zincir olabilir: masadaki kutunun üstündeki).
  const pending = placed.filter((pl) => !out.has(pl.index));
  for (let round = 0; round < placed.length && pending.length; round++) {
    for (let n = pending.length - 1; n >= 0; n--) {
      const pl = pending[n]!;
      const host = out.get((pl.on ?? pl.heldBy)!);
      if (!host) continue;
      const role = roleOf(model, pl);
      let d = host.d;
      let rest: WorldLayer["rest"];
      if (pl.heldBy !== undefined) d = host.d - WORLD.held;
      // Levhanın üstünde oturan ya da duran kişi levhanın önünde (aynı uzaklıkta iki levha titreşirdi).
      else if ((pl.sitting || safe[spec.layers[pl.index]!.asset]!.kind === "character") && host.role !== "seat") d = host.d - WORLD.perch;
      else if (host.role === "table" || host.role === "seat") {
        // Kod mobilyasının üstünde: tablanın ortasında, tablanın yüksekliğinde. Oturan kişi oturağın ortasında.
        d = host.d + host.depth! / 2;
        const base = byIndex.get(host.index)!;
        const baseAsset = safe[spec.layers[base.index]!.asset]!;
        const top = (host.role === "seat" ? baseAsset.meta.surface : tableTop(baseAsset.meta))!;
        if (!pl.sitting) rest = { y: ((base.height * host.d) / cam.f) * top, d };
      }
      out.set(pl.index, { index: pl.index, role, d, ...(rest ? { rest } : {}) });
      pending.splice(n, 1);
    }
  }
  // Tabanı çizilmeyen (düşmüş) bağlı katman kendi ölçeğinde durur.
  for (const pl of pending) out.set(pl.index, { index: pl.index, role: roleOf(model, pl), d: ground(pl) });
  separate(model, out);
  return out;
}

/** İlişkili iki katman (oturak–oturan, taban–üstündeki, tutan–tutulan). */
const related = (a: PlacedLayer, b: PlacedLayer) => a.on === b.index || b.on === a.index || a.heldBy === b.index || b.heldBy === a.index;

/** Kod mobilyası ya da figür: kendi hacmi var (ilişkili çiftte yeri kurgudan gelir, ayrılmaz). */
const solid = (w: WorldLayer) => w.role === "figure" || w.role === "table" || w.role === "seat";

/**
 * 2D'de üst üste binen katmanlar çizim sırasına göre derinlikte ayrılır (bkz. worldLayers): sonra çizilen önde. Figürle
 * en az apart, öteki çiftler stack kadar; önde duran kod mobilyasının arkası da arkadakinin önünde kalır (arkadaki figüre
 * desk.gap). Duvar levhaları yalnız birbirleriyle; ilişkili çift yalnız iki levhaysa (levhanın üstündeki levha).
 */
function separate({ placed }: Roles, out: Map<number, WorldLayer>): void {
  const order = [...placed].sort((a, b) => a.z - b.z);
  for (const [n, pl] of order.entries()) {
    const me = out.get(pl.index)!;
    for (const prev of order.slice(0, n)) {
      const them = out.get(prev.index)!;
      if ((me.role === "wall") !== (them.role === "wall") || !overlaps(pl, prev)) continue;
      if (related(pl, prev) && (solid(me) || solid(them))) continue;
      const figure = me.role === "figure" || them.role === "figure";
      // Önde duran kod mobilyası arkasıyla birlikte: arkadaki figüre masa boşluğu, levhaya stack.
      const need = me.depth !== undefined ? me.depth + (figure ? WORLD.desk.gap + (me.clear ?? 0) : WORLD.stack) : figure ? WORLD.apart : WORLD.stack;
      if (me.d > them.d - need) {
        const d = them.d - need;
        const shift = d - me.d;
        me.d = d;
        if (me.rest) me.rest = { ...me.rest, d: me.rest.d + shift };
      }
    }
  }
  // Üstündekiler tabanlarıyla birlikte kayar (masa öne alındıysa dizüstü de).
  for (const pl of placed) {
    const me = out.get(pl.index)!;
    const host = pl.on !== undefined ? out.get(pl.on) : undefined;
    if (!host || !me.rest) continue;
    // rest yalnız kod mobilyasının (masa, oturak) üstünde olur: derinliği vardır.
    const want = host.d + host.depth! / 2;
    me.rest = { ...me.rest, d: want };
    me.d = want;
  }
}

/** Kamera hareketi: yörünge (öznenin dikey ekseni etrafında), yaklaşma, yan kayma, vinç; ya da yok. */
export type MoveKind = "arc" | "push" | "truck" | "crane" | "none";

export interface WorldMove {
  kind: MoveKind;
  /** Tam genlik: yörüngede radyan, yaklaşmada uzaklığın kesri, kaymada ve vinçte metre; işaretli. */
  amount: number;
  /** Hareketin ekseni: öznenin noktası (yörünge onun etrafında döner, yaklaşma ona doğru). */
  pivot: Vec3;
  /**
   * Hareket çekimin ortasında değil başında 2D kareden başlar (0 → genlik): ileri yaklaşma kareyi yalnız daraltır, oda
   * boyasının dışı hiç görünmez. Yoksa ortadan geçer (−yarı → +yarı).
   */
  from?: true;
}

/**
 * Hareketlerin tam genliği ve çekime göre sırası. Genlik izdüşürülen oda boyasının dışı görünmeyecek ve yüzler kadrajda
 * kalacak kadar küçültülür (moveFor). Yörünge ±%50 genlikle ortadan geçer: çekimin ortası 2D kareye denk gelir.
 */
export const MOVE = {
  arc: (10 * Math.PI) / 180,
  push: 0.12,
  truck: 0.4,
  crane: 0.3,
  kinds: ["arc", "push", "arc", "truck", "crane"] as const,
  /** İstenen hareket ve düz kareden yaklaşma tutmazsa aynı genlikle denenenler, sırayla. */
  fallback: ["truck", "arc"] as const,
  /** Genlik yarıya inerek en çok bu kadar denenir; olmazsa kamera durur. */
  tries: 4,
  /**
   * Kare odanın çiziminin bu kadar dışını görebilir (sahne genişliğinin/yüksekliğinin kesri): orada oda, çizimin kenar
   * renkleriyle sürer (roomEdges, world3d buildRoom). Yanda ve üstte duvar, altta zemin.
   */
  reach: { side: 0.12, top: 0.08, bottom: 0.15 },
} as const;

/** Yönetmenin seçebileceği hareket (VectorShot.camera.move): kameranın kendi gidiş yönü. */
export type CameraMove = NonNullable<VectorShot["camera"]["move"]>;

/** Hareketin türü ve yönü (genlik MOVE'dan). */
export interface WantedMove {
  kind: Exclude<MoveKind, "none">;
  sign: 1 | -1;
}

/** Yönetmenin hareketi → tür ve yön: yörüngede artı kamerayı sağa, kaymada sağa, yaklaşmada öne, vinçte yukarı götürür. */
export const CAMERA_MOVES: Record<CameraMove, WantedMove> = {
  orbit_left: { kind: "arc", sign: -1 },
  orbit_right: { kind: "arc", sign: 1 },
  push_in: { kind: "push", sign: 1 },
  pull_out: { kind: "push", sign: -1 },
  slide_left: { kind: "truck", sign: -1 },
  slide_right: { kind: "truck", sign: 1 },
  rise: { kind: "crane", sign: 1 },
  lower: { kind: "crane", sign: -1 },
};

/** Yakın çekim: yaklaşma (2D'nin CLOSE_UP eşiği). */
export const SHOT_MOVE = { close: 1.5 } as const;

/**
 * Çekimin hareketi anlatımdan: yönetmenin seçtiği (camera.move); yoksa çekimin içeriğinden: yürüyen biri varsa onun
 * yönünde yana kayma, yakın çekimde nesneye yaklaşma ya da yüzün çevresinde yörünge, iki ve daha çok kişide aralarında yörünge, kişisiz
 * çekimde yükselen vinç, tek kişide tohumlu. Yaklaşma ve uzaklaşmada 2D kameranın zoom yönü kazanır (son zoom içeri
 * giderse yaklaşma). Önceden her çekim tohumla seçiliyordu: hareket gösterdiğiyle ilgisizdi.
 */
export function shotMove(o: { move?: CameraMove | undefined; zoom: readonly [number, number]; people: number; walk?: number | undefined; detail?: boolean | undefined; shotId: string }): WantedMove {
  const seeded: 1 | -1 = seedOf(`${o.shotId}-dir`) < 0.5 ? -1 : 1;
  const [from, to] = o.zoom;
  const zoomSign = (fallback: 1 | -1): 1 | -1 => (to > from ? 1 : to < from ? -1 : fallback);
  if (o.move) {
    const want = CAMERA_MOVES[o.move];
    return want.kind === "push" ? { kind: "push", sign: zoomSign(want.sign) } : want;
  }
  if (o.walk) return { kind: "truck", sign: o.walk > 0 ? 1 : -1 };
  // Yakın çekim: konusu bir nesneyse (anahtar nesne, yakın çekimin öznesi) ona yaklaşma, kişilerse yüzün çevresinde yörünge
  // (yakın çekimlerin hepsi yaklaşınca 2452 çekimin 1447'si yaklaşmaydı).
  if (Math.max(from, to) >= SHOT_MOVE.close) return o.detail || !o.people ? { kind: "push", sign: zoomSign(1) } : { kind: "arc", sign: seeded };
  if (o.people >= 2) return { kind: "arc", sign: seeded };
  if (o.people === 0) return { kind: "crane", sign: 1 };
  const kind = MOVE.kinds[Math.floor(seedOf(`${o.shotId}-world`) * MOVE.kinds.length)]!;
  return { kind, sign: kind === "push" ? zoomSign(seeded) : seeded };
}

/** Hareketin k (0–1, yumuşatılmış) anındaki kamerası. */
export function viewAt(cam: StageCam, move: WorldMove, k: number): View {
  const base = baseView(cam);
  const q = (move.from ? k : k - 0.5) * move.amount;
  const [px, , pz] = move.pivot;
  if (move.kind === "arc") {
    const rx = base.pos[0] - px;
    const rz = base.pos[2] - pz;
    const s = Math.sin(q);
    const c = Math.cos(q);
    return { pos: [px + rx * c + rz * s, base.pos[1], pz - rx * s + rz * c], yaw: q };
  }
  if (move.kind === "push") return { pos: [base.pos[0] + (px - base.pos[0]) * q, base.pos[1], base.pos[2] + (pz - base.pos[2]) * q], yaw: 0 };
  if (move.kind === "truck") return { pos: [base.pos[0] + q, base.pos[1], base.pos[2]], yaw: 0 };
  if (move.kind === "crane") return { pos: [base.pos[0], base.pos[1] + q, base.pos[2]], yaw: 0 };
  return base;
}

/** Ekran köşesinden çıkan ışının arka duvarda ya da zeminde değdiği nokta (önce hangisi). */
function hitRoom(cam: StageCam, view: View, sx: number, sy: number): Vec3 | undefined {
  const x = (sx - cam.cx) / cam.f;
  const y = -(sy - cam.cy) / cam.f;
  const s = Math.sin(view.yaw);
  const c = Math.cos(view.yaw);
  // Kamera uzayındaki (x, y, −1) yönü dünyaya: sağ·x + yukarı·y + ileri.
  const dir: Vec3 = [x * c - s, y, -x * s - c];
  const hits: number[] = [];
  if (dir[2] < 0) hits.push((-cam.back - view.pos[2]) / dir[2]);
  if (dir[1] < 0) hits.push(-view.pos[1] / dir[1]);
  const t = Math.min(...hits.filter((h) => h > 0));
  return Number.isFinite(t) ? [view.pos[0] + dir[0] * t, view.pos[1] + dir[1] * t, view.pos[2] + dir[2] * t] : undefined;
}

/** Kırpılmış kare bu kameradan oda boyasının içinde mi (köşelerden çıkan ışınlar taban kamerada sahnenin içine düşer). */
export function roomHolds(cam: StageCam, view: View, crop: Crop): boolean {
  const w = STAGE.width / crop.scale;
  const h = STAGE.height / crop.scale;
  const base = baseView(cam);
  for (const [sx, sy] of [
    [crop.x, crop.y],
    [crop.x + w, crop.y],
    [crop.x, crop.y + h],
    [crop.x + w, crop.y + h],
  ] as const) {
    const hit = hitRoom(cam, view, sx, sy);
    const at = hit && project(cam, base, hit);
    const { side, top, bottom } = MOVE.reach;
    if (!at || at[0] < -side * STAGE.width || at[0] > (1 + side) * STAGE.width || at[1] < -top * STAGE.height || at[1] > (1 + bottom) * STAGE.height) return false;
  }
  return true;
}

/** Kadrajda tutulacak nokta kümesi (bir yüzün köşeleri, dünya m). */
export type Keep = readonly Vec3[];

/** Taban kamerada kırpmanın içinde olan her yüz hareketli kamerada da içinde mi. */
export function facesHold(cam: StageCam, view: View, crop: Crop, faces: readonly Keep[]): boolean {
  const base = baseView(cam);
  const inside = (v: View, p: Vec3) => {
    const at = project(cam, v, p);
    if (!at) return false;
    const [x, y] = toScreen(crop, at[0], at[1]);
    return x >= 0 && x <= STAGE.width && y >= 0 && y <= STAGE.height;
  };
  return faces.every((face) => !face.every((p) => inside(base, p)) || face.every((p) => inside(view, p)));
}

/** Ayakta duranın bacağı: ayak tabanı ve baş tepesi (dünya m, kendi derinliğinde). */
export interface Leg {
  feet: Vec3;
  top: Vec3;
}

/**
 * Ayakta duranın 2D eklem kuralı (Vector.tsx jointSafe, CROP): ayaklar kadrajda (alt kenara kare boyunun feet'i pay) ya da
 * kesim en az uyluk ortasında (boyunun alttan thigh'ı); arası (bilek, baldır, diz) kesilmez.
 */
export const LEG = { feet: 0.01, thigh: 0.27 } as const;

/**
 * Taban kamerada eklem kuralına uyan her ayakta duran hareketli kamerada da uyuyor mu (yandan kadraj dışındakine bakılmaz).
 * 29 Kas, Ay'a iniş bölümünün nihai incelemesi (s6-sh3): düz karede botları kadrajda olan Armstrong'u yaklaşan 3D kamera
 * bileğinden kesti, "botlar alt kenarda kesik"; hareket yalnız yüzleri tutuyordu.
 */
export function legsHold(cam: StageCam, view: View, crop: Crop, legs: readonly Leg[]): boolean {
  const base = baseView(cam);
  const fine = (v: View, leg: Leg): boolean => {
    const feet = project(cam, v, leg.feet);
    const top = project(cam, v, leg.top);
    if (!feet || !top) return false;
    const [x, fy] = toScreen(crop, feet[0], feet[1]);
    if (x < 0 || x > STAGE.width) return true;
    const ty = toScreen(crop, top[0], top[1])[1];
    return fy + LEG.feet * STAGE.height <= STAGE.height || fy - STAGE.height >= LEG.thigh * (fy - ty);
  };
  return legs.every((leg) => !fine(base, leg) || fine(view, leg));
}

/** Ayakta duranın bacağı: kutunun alt ortası ve tepesi, kendi derinliğinde. */
export function legKeep(cam: StageCam, pl: PlacedLayer, d: number): Leg {
  return { feet: unproject(cam, pl.x, pl.y, d), top: unproject(cam, pl.x, pl.y - pl.height, d) };
}

/**
 * Çekimin kamera hareketi: türü ve yönü shotMove'dan (yönetmen ya da çekimin içeriği); iki uçta (k 0 ve 1, her iki kırpmayla) oda boyası,
 * yüzler ve ayakta duranların eklem kuralı (legsHold) tutmalı. Tam genlik tutmazsa önce 2D kareden başlayan ileri yaklaşma denenir, sonra ikisi yarı genlikle;
 * hiçbiri tutmazsa kamera durur (2D'nin kendi zoom'u kalır). 28 Kas: 2452 çekimin 739'unda kamera duruyordu, geniş
 * çekimlerin 463'ünden 391'inde: oda boyası yalnız kareyi kaplar, her ortadan geçen hareket kenarını gösteriyordu.
 */
export function moveFor(cam: StageCam, want: WantedMove, pivot: Vec3, crops: readonly [Crop, Crop], faces: readonly Keep[], legs: readonly Leg[] = []): WorldMove {
  const { kind, sign } = want;
  const holds = (move: WorldMove) =>
    ([0, 1] as const).every((k) => {
      const view = viewAt(cam, move, k);
      return roomHolds(cam, view, crops[k]) && facesHold(cam, view, crops[k], faces) && legsHold(cam, view, crops[k], legs);
    });
  for (let n = 0, f = 1; n < MOVE.tries; n++, f /= 2) {
    const chosen: WorldMove = { kind, amount: MOVE[kind] * sign * f, pivot };
    if (holds(chosen)) return chosen;
    const forward: WorldMove = { kind: "push", amount: MOVE.push * f, pivot, from: true };
    if (holds(forward)) return forward;
    // Yaklaşma ve vinç ayakta duranı alttan kesiyorsa yana kayma (dikey kadrajı değiştirmez), sonra yörünge.
    for (const alt of MOVE.fallback) {
      if (alt === kind) continue;
      const other: WorldMove = { kind: alt, amount: MOVE[alt] * sign * f, pivot };
      if (holds(other)) return other;
    }
  }
  return { kind: "none", amount: 0, pivot };
}

/**
 * Bir sahne noktasının (taban kamerada, D uzaklığında) hareketli kameradaki kayması (sahne px): kafaya bağlı etiket ve
 * balon kişiyle birlikte kayar.
 */
export function shiftOf(cam: StageCam, view: View, sx: number, sy: number, d: number): [number, number] {
  const at = project(cam, view, unproject(cam, sx, sy, d));
  return at ? [at[0] - sx, at[1] - sy] : [0, 0];
}

/** Katmanın o karedeki kutusu (alt orta, boy, genişlik; sahne px) ve dönüşümü. */
export interface WorldBox {
  x: number;
  y: number;
  width: number;
  height: number;
  rotate: number;
  opacity: number;
  flip: boolean;
}

/** Levhaya basılacak çizim (o anın SVG'si) ve piksel boyu; anahtar değişince yeniden rasterlanır. */
export interface Raster {
  svg: string;
  px: [number, number];
  /** Alan derinliği: dokunun bulanıklığı (doku px'i; yoksa net). */
  blur?: number;
}

/** Levhanın önbellek anahtarı: çizim ve bulanıklığı (bulanıklık değişince yeniden rasterlanır). */
export const rasterKey = (raster: Raster): string => (raster.blur ? `${raster.blur}|${raster.svg}` : raster.svg);

/** Kod mobilyasının ve figürün ortak alanları: dünya konumu (önün alt ortası), saydamlık. */
interface ItemBase {
  index: number;
  pos: Vec3;
  opacity: number;
}

export type WorldItem =
  | (ItemBase & { kind: "figure"; height: number; flip: boolean; sitting?: { seat: number } })
  | (ItemBase & { kind: "card"; w: number; h: number; flip: boolean; rotate: number; raster: Raster })
  | (ItemBase & { kind: "table"; w: number; top: number; depth: number; colour: string })
  | (ItemBase & { kind: "seat"; w: number; seat: number; back: number; depth: number; colour: string })
  | (ItemBase & { kind: "laptop"; w: number; colour: string; raster?: Raster; uv?: [number, number, number, number]; away?: boolean })
  | (ItemBase & { kind: "keyboard"; w: number; colour: string });

/** Çizimin ana rengi (yoksa koyu gri) ve levha çizimi: Vector.tsx'ten (katmanın o anki işaretlemesi). */
export interface WorldPaint {
  colour: (index: number) => string;
  raster: (index: number) => Raster | undefined;
  /** Ekranlı nesnenin ekranı (çizim kutusunda 0–1 sol, üst, sağ, alt). */
  screen: (index: number) => [number, number, number, number] | undefined;
}

/**
 * Karenin 3D öğeleri: her katman rolüne göre (worldLayers) o karedeki 2D kutusundan dünyaya taşınır. Yerdeki kişi ve
 * levha ayak noktasından (taban kamerada 2D kareyle aynı yere düşer), yüzeydeki nesne tablanın üstüne, oturan kişi
 * oturağın üstüne (kalçası render'da oturak yüksekliğine oturtulur).
 */
export function worldItems(model: Roles, cam: StageCam, layers: Map<number, WorldLayer>, boxes: Map<number, WorldBox>, paint: WorldPaint): WorldItem[] {
  const out: WorldItem[] = [];
  for (const pl of model.placed) {
    const w = layers.get(pl.index);
    const box = boxes.get(pl.index);
    if (!w || !box) continue;
    const m = w.d / cam.f;
    const width = box.width * m;
    const height = box.height * m;
    const foot = unproject(cam, box.x, box.y, w.d);
    // Yüzeydeki nesnenin yeri: yatayda 2D kutusundan, düşeyde ve derinlikte tablanın üstünden.
    const pos: Vec3 = w.rest ? [((box.x - cam.cx) * w.rest.d) / cam.f, w.rest.y, -w.rest.d] : foot;
    const base = { index: pl.index, pos, opacity: box.opacity };
    if (w.role === "figure") {
      const seat = pl.sitting && pl.on !== undefined ? layers.get(pl.on) : undefined;
      const seatTop = seat && seat.role === "seat" ? seatHeight(model, cam, pl.on!, seat) : undefined;
      out.push({ ...base, pos: [foot[0], Math.max(0, foot[1]), foot[2]], kind: "figure", height, flip: box.flip, ...(seatTop !== undefined ? { sitting: { seat: seatTop } } : {}) });
    } else if (w.role === "table") {
      const asset = model.safe[model.spec.layers[pl.index]!.asset]!;
      out.push({ ...base, kind: "table", w: width, top: height * tableTop(asset.meta)!, depth: w.depth!, colour: paint.colour(pl.index) });
    } else if (w.role === "seat") {
      const asset = model.safe[model.spec.layers[pl.index]!.asset]!;
      out.push({ ...base, kind: "seat", w: width * WORLD.seat.width, seat: height * asset.meta.surface!, back: height, depth: w.depth!, colour: paint.colour(pl.index) });
    } else if (w.role === "laptop") {
      const raster = paint.raster(pl.index);
      const uv = paint.screen(pl.index);
      // Arkasında yazan biri varsa ekranı ona döner (klavye onun önünde, ekran kameradan görünmez); yoksa kameraya.
      const away = typistBehind(model, layers, pl);
      out.push({ ...base, kind: "laptop", w: width, colour: paint.colour(pl.index), ...(raster && !away ? { raster } : {}), ...(uv && !away ? { uv } : {}), ...(away ? { away } : {}) });
    } else if (w.role === "keyboard") out.push({ ...base, kind: "keyboard", w: width, colour: paint.colour(pl.index) });
    else {
      const raster = paint.raster(pl.index);
      if (raster) out.push({ ...base, kind: "card", w: width, h: height, flip: box.flip, rotate: box.rotate, raster });
    }
  }
  return out;
}

/** Cihazın arkasında (daha uzakta), yatayda onunla çakışan ve yazan (typing) bir karakter var mı. */
function typistBehind(model: Roles, layers: Map<number, WorldLayer>, device: PlacedLayer): boolean {
  const d = layers.get(device.index)!.d;
  return model.placed.some((o) => {
    const layer = model.spec.layers[o.index]!;
    const w = layers.get(o.index);
    return model.safe[layer.asset]!.kind === "character" && w !== undefined && w.d > d && Math.abs(o.x - device.x) < (o.width + device.width) / 2 && layer.anims.some((a) => a.type === "typing");
  });
}

/** Kod oturağının üst yüzü (m): çizimin oturak kesri (verilen değer) × boyu. */
function seatHeight(model: Roles, cam: StageCam, index: number, seat: WorldLayer): number {
  const pl = model.placed.find((p) => p.index === index)!;
  const asset = model.safe[model.spec.layers[index]!.asset]!;
  return ((pl.height * seat.d) / cam.f) * asset.meta.surface!;
}

/** Karakterin yüzü (kadrajda tutulacak köşeler): kutunun üst %25'inin orta yarısı, kendi derinliğinde. */
export function faceKeep(cam: StageCam, pl: PlacedLayer, d: number): Keep {
  const top = pl.y - pl.height;
  const q = pl.height * 0.25;
  const half = pl.width * 0.25;
  return [unproject(cam, pl.x - half, top, d), unproject(cam, pl.x + half, top, d), unproject(cam, pl.x - half, top + q, d), unproject(cam, pl.x + half, top + q, d)];
}
