import { resolveLayout, STAGE, VectorShot, type PlacedLayer, type VectorAsset } from "@ys/core";
import { describe, expect, it } from "vitest";
import {
  baseView,
  facesHold,
  legKeep,
  legsHold,
  faceKeep,
  frustum,
  MOVE,
  moveFor,
  CAMERA_MOVES,
  shotMove,
  project,
  roleOf,
  builtWorld,
  roomEdges,
  seamOf,
  roomHolds,
  shiftOf,
  stageCam,
  toScreen,
  unproject,
  viewAt,
  WORLD,
  worldItems,
  worldLayers,
  type WorldBox,
  type WorldMove,
} from "../src/world.ts";

const FIG = { skin: "#e8b796", hair: { style: "short", color: "#3b2a20" }, beard: "none", glasses: false, top: { style: "shirt", color: "#4a78b8" }, bottom: { style: "trousers", color: "#2f3542" }, shoes: "#222222", build: "average", finish: "matte" } as const;
const asset = (id: string, kind: VectorAsset["kind"], meta: VectorAsset["meta"] = {}, w = 400, h = 400): VectorAsset => ({ id, kind, svg: "<svg/>", width: w, height: h, meta });
const assets: Record<string, VectorAsset> = {
  ann: asset("ann", "character", { figure: FIG }, 400, 800),
  bob: asset("bob", "character", { figure: FIG }, 400, 800),
  robo: asset("robo", "character", {}, 400, 800),
  desk: asset("desk", "prop", { realHeight: 0.75, surface: 0.9, grounded: true }, 1000, 500),
  chair: asset("chair", "prop", { realHeight: 0.9, surface: 0.5, grounded: true }, 400, 700),
  sofa: asset("sofa", "prop", { realHeight: 0.9, surface: 0.45, grounded: true }, 1000, 500),
  laptop: asset("laptop", "prop", { realHeight: 0.25 }, 400, 300),
  keyboard: asset("keyboard", "prop", { realHeight: 0.04 }, 400, 100),
  typewriter: asset("typewriter-desk", "prop", { realHeight: 0.8, surface: 0.9, grounded: true }, 600, 500),
  cup: asset("cup", "prop", { realHeight: 0.12 }, 200, 300),
  clock: asset("clock", "prop", { realHeight: 0.4, grounded: false }, 400, 400),
  lamp: asset("lamp", "prop", { realHeight: 1.6, grounded: true }, 200, 800),
  book: asset("book", "prop", { realHeight: 0.25 }, 200, 300),
  room: asset("room", "background", { floorY: 700 }, 1920, 1080),
  counter: asset("counter", "prop", { realHeight: 1.1, surface: 0.95, grounded: true }, 1200, 500),
  throne: asset("throne", "prop", { realHeight: 1.4, surface: 0.4, grounded: true }, 500, 800),
};
const shot = (layers: unknown[], extra: Record<string, unknown> = {}) => VectorShot.parse({ background: "room", layers, ...extra });
const model = (layers: unknown[]) => {
  const spec = shot(layers);
  return { spec, safe: assets, placed: resolveLayout(spec, assets) };
};
const cam = stageCam(700);
const close = (a: readonly number[], b: readonly number[], digits = 6) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, digits));

describe("3D sahne kamerası (stageCam)", () => {
  it("2D sahneyle aynı iğne deliği: floorY 700'de ufuk 390, göz 1,65 m, derinlik 0 4,28 m", () => {
    expect(cam.cy).toBeCloseTo(390, 6);
    expect(cam.h).toBeCloseTo(1.65, 6);
    expect(cam.d0).toBeCloseTo(WORLD.f / STAGE.pxPerMeter, 6);
    expect(cam.back).toBeCloseTo(cam.d0 * 2 + WORLD.back, 6);
    // Derinlik 0 ve 1'in ayak çizgisi 2D'deki yere düşer.
    close(project(cam, baseView(cam), unproject(cam, 700, STAGE.floorNear, cam.d0))!, [700, STAGE.floorNear, cam.d0]);
    expect(unproject(cam, 960, STAGE.floorNear, cam.d0)[1]).toBeCloseTo(0, 6);
    expect(unproject(cam, 960, 720, cam.d0 * 2)[1]).toBeCloseTo(0, 6);
  });

  it("kameranın arkasındaki nokta izdüşmez; dönen kamerada yön doğru", () => {
    expect(project(cam, baseView(cam), [0, 1, 1])).toBeUndefined();
    // Sağa (artı yaw sola bakar) dönen kamerada önündeki nokta sağa kayar.
    const p = unproject(cam, 960, 540, 5);
    expect(project(cam, { pos: [0, cam.h, 0], yaw: 0.1 }, p)![0]).toBeGreaterThan(960);
  });

  it("kırpma: kesik piramit ve ekran noktası", () => {
    expect(frustum(cam, { x: 0, y: 0, scale: 1 }, WORLD.f)).toEqual([-960, 960, 390, 390 - 1080]);
    expect(frustum(cam, { x: 480, y: 270, scale: 2 }, WORLD.f)).toEqual([-480, 480, 120, 120 - 540]);
    expect(toScreen({ x: 480, y: 270, scale: 2 }, 960, 540)).toEqual([960, 540]);
  });
});

describe("katmanların rolü ve uzaklığı (worldLayers)", () => {
  it("kişi figür, figürsüz kişi kukla, yüzeyli eşya masa ya da oturak, dizüstü ve klavye kod, duvardaki duvar", () => {
    const m = model([
      { asset: "desk", x: 960, depth: 0.2 },
      { asset: "laptop", x: 960, on: 0 },
      { asset: "keyboard", x: 1100, on: 0 },
      { asset: "ann", x: 960, depth: 0.5 },
      { asset: "robo", x: 400, depth: 0.3 },
      { asset: "clock", x: 1500, y: 300 },
      { asset: "sofa", x: 1500, depth: 0.3 },
      { asset: "typewriter", x: 300, depth: 0.1 },
      { asset: "lamp", x: 1800, depth: 0.1 },
      { asset: "cup", x: 300, on: 7 },
    ]);
    const role = (i: number) => roleOf(m, m.placed.find((p) => p.index === i)!);
    // Kimsenin oturmadığı kanepe levha (çizimiyle).
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8].map(role)).toEqual(["table", "laptop", "keyboard", "figure", "puppet", "wall", "card", "card", "card"]);
    // Yüzeydeki sıradan nesne levha.
    expect(role(9)).toBe("card");
  });

  it("figürsüz (çizimli paketteki) bölümde kişiler kukla, eşyanın hepsi çizimiyle levha; duvardaki yine duvar", () => {
    const drawn = Object.fromEntries(Object.entries(assets).map(([k, a]) => [k, a.kind === "character" ? { ...a, meta: {} } : a]));
    expect(builtWorld(drawn)).toBe(false);
    expect(builtWorld(drawn)).toBe(false);
    expect(builtWorld(assets)).toBe(true);
    const spec = shot([
      { asset: "desk", x: 960, depth: 0.2 },
      { asset: "laptop", x: 960, on: 0 },
      { asset: "keyboard", x: 1100, on: 0 },
      { asset: "ann", x: 960, depth: 0.5, anims: [{ type: "typing", start: 0, end: 1 }] },
      { asset: "chair", x: 400, depth: 0.3 },
      { asset: "bob", x: 400, on: 4 },
      { asset: "clock", x: 1500, y: 300 },
    ]);
    const m = { spec, safe: drawn, placed: resolveLayout(spec, drawn) };
    const roles = m.placed.sort((a, b) => a.index - b.index).map((pl) => roleOf(m, pl));
    expect(roles).toEqual(["card", "card", "card", "puppet", "card", "puppet", "wall"]);
    // Levhalar 2D çizim sırasıyla ayrılır: dizüstü masanın, yazan masanın arkasında.
    const l = worldLayers(m, cam);
    expect(l.get(1)!.d).toBeLessThan(l.get(0)!.d + 1e-9);
    expect(l.get(3)!.d).toBeGreaterThan(l.get(0)!.d);
  });

  it("kod mobilyası yalnız sıradan masa (üstünde bir şey ya da başında yazan) ve üstünde oturulan sıradan oturak", () => {
    const roles = (layers: unknown[]) => {
      const m = model(layers);
      return m.placed.sort((a, b) => a.index - b.index).map((pl) => roleOf(m, pl));
    };
    // Boş masa levha; başında yazan varsa masa.
    expect(roles([{ asset: "desk", x: 960, depth: 0.2 }])).toEqual(["card"]);
    expect(roles([{ asset: "desk", x: 960, depth: 0.2 }, { asset: "ann", x: 960, depth: 0.45, anims: [{ type: "writing", start: 0, end: 1 }] }])).toEqual(["table", "figure"]);
    // Adı masa olmayan yüzeyli eşya (tezgâh, dolap) üstünde bir şey olsa da levha.
    expect(roles([{ asset: "counter", x: 960, depth: 0.2 }, { asset: "cup", x: 960, on: 0 }])).toEqual(["card", "card"]);
    // Taht: üstünde oturulsa da levha; oturan levhanın önünde.
    const throne = model([{ asset: "throne", x: 960, depth: 0.4 }, { asset: "ann", x: 960, on: 0 }]);
    const l = worldLayers(throne, cam);
    expect(l.get(0)!.role).toBe("card");
    expect(l.get(1)!.d).toBeCloseTo(l.get(0)!.d - WORLD.perch, 6);
  });

  it("üstünde oturan varsa yüzeyli eşya oturaktır; oturan oturağın ortasında, nesne tablanın üstünde", () => {
    const m = model([
      { asset: "sofa", x: 960, depth: 0.4 },
      { asset: "ann", x: 960, on: 0 },
      { asset: "desk", x: 960, depth: 0.1 },
      { asset: "cup", x: 900, on: 2 },
    ]);
    const layers = worldLayers(m, cam);
    expect(roleOf(m, m.placed.find((p) => p.index === 0)!)).toBe("seat");
    const sofa = layers.get(0)!;
    expect(sofa.depth).toBe(WORLD.seat.depth);
    expect(layers.get(1)!.d).toBeCloseTo(sofa.d + WORLD.seat.depth / 2, 6);
    // Masanın arkasında ona değen kişi yok (oturan, kanepeyle ilişkili ama masayla değil): derinliği yine kişiye kadar.
    const desk = layers.get(2)!;
    expect(desk.depth).toBeGreaterThanOrEqual(WORLD.desk.min);
    expect(desk.depth).toBeLessThanOrEqual(WORLD.desk.depth);
    const cup = layers.get(3)!;
    const placedDesk = m.placed.find((p) => p.index === 2)!;
    expect(cup.rest!.y).toBeCloseTo(((placedDesk.height * desk.d) / cam.f) * 0.9, 6);
    expect(cup.d).toBeCloseTo(desk.d + desk.depth! / 2, 6);
  });

  it("arkasında kimse yoksa masa none derinliğinde; elde tutulan tutanın önünde; duvardaki arka duvarda", () => {
    const m = model([
      { asset: "desk", x: 400, depth: 0.2 },
      { asset: "ann", x: 1400, depth: 0.3 },
      { asset: "book", x: 1400, heldBy: 1 },
      { asset: "clock", x: 960, y: 300 },
      { asset: "cup", x: 400, on: 0 },
      { asset: "clock", x: 990, y: 310 },
    ]);
    const layers = worldLayers(m, cam);
    expect(layers.get(0)!.depth).toBe(WORLD.desk.none);
    expect(layers.get(2)!.d).toBeCloseTo(layers.get(1)!.d - WORLD.held, 6);
    expect(layers.get(3)!.d).toBeCloseTo(cam.back - WORLD.wall, 6);
    // Üst üste binen iki duvar levhası çizim sırasıyla stack kadar ayrılır.
    expect(layers.get(5)!.d).toBeCloseTo(cam.back - WORLD.wall - WORLD.stack, 6);
  });

  it("figürle üst üste binen ve sonra çizilen levha en az apart önüne alınır; ilişkililer ayrılmaz", () => {
    const m = model([
      { asset: "ann", x: 960, depth: 0.3 },
      { asset: "lamp", x: 1000, depth: 0.3 },
      { asset: "lamp", x: 1700, depth: 0.3 },
    ]);
    const layers = worldLayers(m, cam);
    expect(layers.get(1)!.d).toBeCloseTo(layers.get(0)!.d - WORLD.apart, 6);
    // Çakışmayan uzaktaki lamba yerinde kalır.
    expect(layers.get(2)!.d).toBeCloseTo(cam.d0 / m.placed.find((p) => p.index === 2)!.scale, 6);
  });

  it("öne alınan masanın üstündeki nesne masayla birlikte kayar", () => {
    const m = model([
      { asset: "ann", x: 960, depth: 0.25 },
      { asset: "desk", x: 960, depth: 0.25, z: 90 },
      { asset: "cup", x: 960, on: 1 },
    ]);
    const layers = worldLayers(m, cam);
    const desk = layers.get(1)!;
    // Önde duran masanın arkası da figürün önünde kalır.
    expect(desk.d).toBeCloseTo(layers.get(0)!.d - desk.depth! - WORLD.desk.gap, 6);
    expect(layers.get(2)!.rest!.d).toBeCloseTo(desk.d + desk.depth! / 2, 6);
  });

  it("figürden önce çizilip ona binen levhanın da üstündeki ayrılır (rest kayar); tabanı düşen bağlı katman kendi ölçeğinde", () => {
    const m = model([
      { asset: "cup", x: 960, on: 1 },
      { asset: "lamp", x: 960, depth: 0.3 },
      { asset: "ann", x: 960, depth: 0.3, z: 95 },
    ]);
    const layers = worldLayers(m, cam);
    expect(layers.get(2)!.d).toBeCloseTo(layers.get(1)!.d - WORLD.apart, 6);
    // Elle verilmiş bozuk bağ: tabanı olmayan katman.
    const lone = { spec: m.spec, safe: assets, placed: [{ index: 0, x: 960, y: 900, width: 100, height: 100, scale: 0.8, z: 1, sitting: false, grounded: true, on: 7, fixes: [] } as PlacedLayer] };
    expect(worldLayers(lone, cam).get(0)!.d).toBeCloseTo(cam.d0 / 0.8, 6);
  });

  it("levhanın üstündeki (kod mobilyası olmayan) nesne tabanının hemen önünde; rest yok", () => {
    const m = model([
      { asset: "typewriter", x: 960, depth: 0.2 },
      { asset: "cup", x: 960, on: 0 },
    ]);
    const layers = worldLayers(m, cam);
    expect(layers.get(1)!.d).toBeCloseTo(layers.get(0)!.d - WORLD.stack, 6);
    expect(layers.get(1)!.rest).toBeUndefined();
  });
});

describe("oturanın dizleri ve masa", () => {
  const low = asset("low-table", "prop", { realHeight: 0.4, surface: 0.9, grounded: true }, 1000, 400);
  const extra = { ...assets, low, lowtable: low };
  const build = (layers: unknown[]) => {
    const spec = VectorShot.parse({ background: "room", layers });
    return { spec, safe: extra, placed: resolveLayout(spec, extra) };
  };

  it("alçak masanın ardında oturanın dizleri için masa kısalır; normal masada dizler tablanın altına girer", () => {
    const at = (table: string) => {
      const m = build([
        { asset: "chair", x: 960, depth: 0.45 },
        { asset: "ann", x: 960, on: 0, anims: [{ type: "writing", start: 0, end: 1 }] },
        { asset: table, x: 960, depth: 0.25 },
        { asset: "cup", x: 900, on: 2 },
      ]);
      return worldLayers(m, cam).get(2)!;
    };
    const lowT = at("lowtable");
    const desk = at("desk");
    expect(lowT.clear).toBeGreaterThan(0);
    expect(desk.clear).toBe(0);
    expect(lowT.depth!).toBeLessThanOrEqual(desk.depth!);
  });

  it("levha oturakta oturan masanın derinliğine sayılmaz; öndeki boş sandalye figürün önüne alınır", () => {
    const m = build([
      { asset: "throne", x: 960, depth: 0.45 },
      { asset: "ann", x: 960, on: 0 },
      { asset: "desk", x: 960, depth: 0.2 },
      { asset: "cup", x: 900, on: 2 },
    ]);
    expect(worldLayers(m, cam).get(2)!.depth).toBe(WORLD.desk.none);
    const chair = build([
      { asset: "ann", x: 960, depth: 0.3 },
      { asset: "chair", x: 960, depth: 0.3, z: 90 },
      { asset: "bob", x: 990, on: 1 },
    ]);
    const l = worldLayers(chair, cam);
    expect(l.get(1)!.d).toBeCloseTo(l.get(0)!.d - WORLD.seat.depth - WORLD.desk.gap, 6);
  });
});

describe("kamera hareketi", () => {
  const pivot = unproject(cam, 960, 600, 5);
  const crop = { x: 0, y: 0, scale: 1 };
  const close2 = { x: 480, y: 270, scale: 2 };

  it("her hareket çekimin ortasında taban kameradır; uçlarda genliğin yarısı", () => {
    for (const kind of ["arc", "push", "truck", "crane", "none"] as const) {
      const move: WorldMove = { kind, amount: kind === "arc" ? 0.2 : 0.3, pivot };
      close([...viewAt(cam, move, 0.5).pos, viewAt(cam, move, 0.5).yaw], [0, cam.h, 0, 0]);
    }
    expect(viewAt(cam, { kind: "arc", amount: 0.2, pivot }, 1).yaw).toBeCloseTo(0.1, 9);
    expect(viewAt(cam, { kind: "push", amount: 0.2, pivot }, 1).pos[2]).toBeCloseTo(pivot[2] * 0.1, 9);
    expect(viewAt(cam, { kind: "truck", amount: 0.4, pivot }, 0).pos[0]).toBeCloseTo(-0.2, 9);
    expect(viewAt(cam, { kind: "crane", amount: 0.4, pivot }, 1).pos[1]).toBeCloseTo(cam.h + 0.2, 9);
    // Yörüngede özne ekranda yerinde kalır.
    const at = (k: number) => project(cam, viewAt(cam, { kind: "arc", amount: 0.3, pivot }, k), pivot)!;
    close(at(0).slice(0, 2), at(1).slice(0, 2), 6);
  });

  it("oda boyası: taban kamerada tutar, büyük yörüngede ve geriye bakışta tutmaz", () => {
    expect(roomHolds(cam, baseView(cam), crop)).toBe(true);
    expect(roomHolds(cam, viewAt(cam, { kind: "arc", amount: 0.6, pivot }, 1), crop)).toBe(false);
    // Yakın çekimde kırpma küçük: aynı yörünge tutar.
    expect(roomHolds(cam, viewAt(cam, { kind: "arc", amount: 0.2, pivot }, 1), close2)).toBe(true);
    // Arkaya bakan kamera ne duvara ne zemine değer (üst köşeler).
    expect(roomHolds(cam, { pos: [0, cam.h, 0], yaw: Math.PI }, crop)).toBe(false);
  });

  it("yüzler: tabanda kadrajda olan yüz hareketli kamerada da kadrajda kalmalı; tabanda dışarıdaki sayılmaz", () => {
    const m = model([{ asset: "ann", x: 1700, depth: 0.1 }]);
    const pl = m.placed[0]!;
    const face = faceKeep(cam, pl, cam.d0 / pl.scale);
    expect(facesHold(cam, baseView(cam), crop, [face])).toBe(true);
    expect(facesHold(cam, viewAt(cam, { kind: "truck", amount: -1.6, pivot }, 1), crop, [face])).toBe(false);
    // Yakın çekimde kırpmanın dışındaki yüz denetlenmez.
    expect(facesHold(cam, viewAt(cam, { kind: "truck", amount: -1.6, pivot }, 1), close2, [face])).toBe(true);
    // Kameranın arkasına düşen nokta kadrajda sayılmaz.
    expect(facesHold(cam, { pos: [0, cam.h, -20], yaw: 0 }, crop, [face])).toBe(false);
  });

  it("istenen hareket tam genlikte; tutmazsa ileri yaklaşma, sonra yarı genlik; hiçbiri tutmazsa kamera durur", () => {
    for (const want of Object.values(CAMERA_MOVES)) {
      const m = moveFor(cam, want, pivot, [close2, close2], []);
      expect(m).toEqual({ kind: want.kind, amount: MOVE[want.kind] * want.sign, pivot });
    }
    // Kırpmanın üstü odanın görülebilir sınırında: yükselen vinç üstünü aşar; ileri yaklaşma tutar.
    const high = { x: 0, y: -0.079 * STAGE.height, scale: 1 };
    expect(moveFor(cam, CAMERA_MOVES.rise, pivot, [high, high], [])).toEqual({ kind: "push", amount: MOVE.push, pivot, from: true });
    // İleri yaklaşma çekimin başında 2D karedir, sonunda özneye yaklaşmıştır.
    const fwd = { kind: "push" as const, amount: MOVE.push, pivot, from: true as const };
    close([...viewAt(cam, fwd, 0).pos], [0, cam.h, 0]);
    expect(viewAt(cam, fwd, 1).pos[2]).toBeCloseTo(pivot[2] * MOVE.push, 9);
    expect(roomHolds(cam, viewAt(cam, fwd, 1), crop)).toBe(true);
    // Tam yörünge yüzü kadrajdan çıkarır, yarısı tutar.
    const near = [[unproject(cam, 1380, 539, 2), unproject(cam, 1380, 540, 2)]];
    const half = moveFor(cam, CAMERA_MOVES.slide_left, pivot, [close2, close2], near);
    expect(half.kind === "truck" && Math.abs(half.amount) < MOVE.truck).toBe(true);
    // Kırpmanın iki kenarına dayanmış yakın yüzler: her hareket birini dışarı iter, kamera durur.
    const edges = [
      [unproject(cam, 1439.5, 539, 1), unproject(cam, 1439.5, 540, 1)],
      [unproject(cam, 480.5, 539, 1), unproject(cam, 480.5, 540, 1)],
      [unproject(cam, 960, 270.5, 1), unproject(cam, 960, 809.5, 1)],
    ];
    expect(moveFor(cam, CAMERA_MOVES.orbit_left, pivot, [close2, close2], edges)).toEqual({ kind: "none", amount: 0, pivot });
  });

  it("ayakta duranın eklem kuralı: ayakları kadrajda olanı yaklaşma bilekten kesmez, kamera yana kayar", () => {
    // Ayakları odanın görülebilir sınırı içinde kalan bir kırpmanın alt kenarına yakın duran kişi.
    const pl = { ...model([{ asset: "ann", x: 960, depth: 0.9 }]).placed[0]!, y: 1000 };
    const d = cam.d0 / pl.scale;
    const leg = legKeep(cam, pl, d);
    close([...project(cam, baseView(cam), leg.feet)!.slice(0, 2)], [pl.x, pl.y], 6);
    close([...project(cam, baseView(cam), leg.top)!.slice(0, 2)], [pl.x, pl.y - pl.height], 6);
    // Ayakları alt kenara yakın: taban kamerada kural tutar, yaklaşma ayakları dışarı (bilek-baldır) iter.
    const low = { x: 0, y: pl.y + 0.02 * STAGE.height - STAGE.height, scale: 1 };
    expect(legsHold(cam, baseView(cam), low, [leg])).toBe(true);
    const push: WorldMove = { kind: "push", amount: MOVE.push, pivot: leg.top };
    expect(legsHold(cam, viewAt(cam, push, 1), low, [leg])).toBe(false);
    // Yana kayma dikey kadrajı değiştirmez.
    expect(legsHold(cam, viewAt(cam, { kind: "truck", amount: MOVE.truck, pivot }, 1), low, [leg])).toBe(true);
    expect(moveFor(cam, CAMERA_MOVES.push_in, leg.top, [low, low], [], [leg])).toEqual({ kind: "truck", amount: MOVE.truck, pivot: leg.top });
    // Bacaksız aynı istek yaklaşır.
    expect(moveFor(cam, CAMERA_MOVES.push_in, leg.top, [low, low], []).kind).toBe("push");
    // Taban kamerada zaten uyluktan kesik olan, uyluktan kesik kalırsa sorun değil; kural tutmuyorsa denetlenmez.
    const thigh = { x: 0, y: pl.y - 0.4 * pl.height - STAGE.height, scale: 1 };
    expect(legsHold(cam, viewAt(cam, push, 1), thigh, [leg])).toBe(true);
    const shin = { x: 0, y: pl.y - 0.1 * pl.height - STAGE.height, scale: 1 };
    expect(legsHold(cam, baseView(cam), shin, [leg])).toBe(true);
    expect(legsHold(cam, viewAt(cam, push, 1), shin, [leg])).toBe(true);
    // Yandan kadraj dışındaki kişiye bakılmaz; kameranın arkasına düşen ayak kesik sayılır.
    const aside = { x: 1400, y: low.y, scale: 2 };
    expect(legsHold(cam, viewAt(cam, push, 1), aside, [leg])).toBe(true);
    expect(legsHold(cam, { pos: [0, cam.h, -20], yaw: 0 }, low, [leg])).toBe(false);
  });

  it("hareket anlatımdan: yönetmenin seçimi, yürüyenin yönü, yakın çekimde yaklaşma, iki kişide yörünge, kişisizde vinç", () => {
    const base = { zoom: [1, 1.06] as const, people: 1, shotId: "s1-sh1" };
    // Yönetmen: yönü kameranın gidişi; yaklaşma/uzaklaşmada zoom'un yönü kazanır.
    expect(shotMove({ ...base, move: "orbit_left" })).toEqual({ kind: "arc", sign: -1 });
    expect(shotMove({ ...base, move: "slide_right" })).toEqual({ kind: "truck", sign: 1 });
    expect(shotMove({ ...base, move: "pull_out" })).toEqual({ kind: "push", sign: 1 });
    expect(shotMove({ ...base, zoom: [1.8, 1.2], move: "push_in" })).toEqual({ kind: "push", sign: -1 });
    expect(shotMove({ ...base, zoom: [1.2, 1.2], move: "pull_out" })).toEqual({ kind: "push", sign: -1 });
    // Yürüyenin yönünde kayma; yakın çekimde yaklaşma (zoom çıkıyorsa uzaklaşma); iki kişide yörünge; kişisizde vinç.
    expect(shotMove({ ...base, walk: -300 })).toEqual({ kind: "truck", sign: -1 });
    expect(shotMove({ ...base, walk: 300, people: 2 })).toEqual({ kind: "truck", sign: 1 });
    expect(shotMove({ ...base, zoom: [1.6, 2], detail: true })).toEqual({ kind: "push", sign: 1 });
    expect(shotMove({ ...base, zoom: [2, 2], people: 0 })).toEqual({ kind: "push", sign: 1 });
    expect(shotMove({ ...base, zoom: [2.2, 1.7], detail: true })).toEqual({ kind: "push", sign: -1 });
    // Kişiye yakın çekim: yüzün çevresinde yörünge.
    expect(shotMove({ ...base, zoom: [1.6, 2] }).kind).toBe("arc");
    expect(shotMove({ ...base, people: 2 }).kind).toBe("arc");
    expect(shotMove({ ...base, people: 0 })).toEqual({ kind: "crane", sign: 1 });
    // Tek kişi, geniş: tohumlu (aynı çekim aynı hareket); yaklaşma seçilirse zoom yönünde.
    const kinds = new Set<string>();
    for (let i = 0; i < 60; i++) {
      const m = shotMove({ ...base, shotId: `s${i}-sh1` });
      expect(shotMove({ ...base, shotId: `s${i}-sh1` })).toEqual(m);
      kinds.add(m.kind);
      if (m.kind === "push") expect(m.sign).toBe(1);
    }
    expect([...kinds].sort()).toEqual(["arc", "crane", "push", "truck"]);
    const still = Array.from({ length: 60 }, (_, i) => shotMove({ ...base, zoom: [1.1, 1.1], shotId: `s${i}-sh1` })).find((m) => m.kind === "push")!;
    expect(Math.abs(still.sign)).toBe(1);
  });

  it("kafaya bağlı yazının kayması: tabanda sıfır, yörüngede kişiyle birlikte; kameranın arkasında sıfır", () => {
    expect(shiftOf(cam, baseView(cam), 960, 400, 5)).toEqual([0, 0]);
    const [dx] = shiftOf(cam, viewAt(cam, { kind: "truck", amount: 0.4, pivot }, 1), 960, 400, 5);
    expect(dx).toBeCloseTo((-0.2 * WORLD.f) / 5, 6);
    expect(shiftOf(cam, { pos: [0, cam.h, 0], yaw: Math.PI }, 960, 400, 5)).toEqual([0, 0]);
  });
});

describe("karenin 3D öğeleri (worldItems)", () => {
  const paint = {
    colour: (i: number) => `#00000${i}`,
    raster: (i: number) => (i === 99 ? undefined : { svg: `<svg id="${i}"/>`, px: [10, 10] as [number, number] }),
    screen: (i: number): [number, number, number, number] | undefined => (i === 1 ? [0.1, 0.1, 0.9, 0.6] : undefined),
  };
  const boxesOf = (placed: PlacedLayer[], over: Record<number, Partial<WorldBox>> = {}) =>
    new Map(placed.map((pl) => [pl.index, { x: pl.x, y: pl.y, width: pl.width, height: pl.height, rotate: 0, opacity: 1, flip: false, ...over[pl.index] }]));

  it("figür yerde, masa tablası çizimin tablasında, dizüstü ekranıyla, klavye, levha ve duvar levhası", () => {
    const m = model([
      { asset: "desk", x: 960, depth: 0.2 },
      { asset: "laptop", x: 960, on: 0 },
      { asset: "keyboard", x: 1100, on: 0 },
      { asset: "bob", x: 500, depth: 0.5, flip: true },
      { asset: "clock", x: 1500, y: 300 },
      { asset: "lamp", x: 1700, depth: 0.1 },
    ]);
    const layers = worldLayers(m, cam);
    const items = worldItems(m, cam, layers, boxesOf(m.placed, { 3: { flip: true }, 5: { rotate: 12, opacity: 0.5 } }), paint);
    const by = (i: number) => items.find((it) => it.index === i)!;
    const desk = by(0);
    const pd = m.placed.find((p) => p.index === 0)!;
    expect(desk).toMatchObject({ kind: "table", colour: "#000000", depth: layers.get(0)!.depth });
    if (desk.kind === "table") expect(desk.top).toBeCloseTo(((pd.height * layers.get(0)!.d) / cam.f) * 0.9, 6);
    expect(by(1)).toMatchObject({ kind: "laptop", uv: [0.1, 0.1, 0.9, 0.6], raster: { svg: '<svg id="1"/>' } });
    expect(by(1).pos[1]).toBeCloseTo((desk as { top: number }).top, 6);
    expect(by(2)).toMatchObject({ kind: "keyboard", colour: "#000002" });
    expect(by(3)).toMatchObject({ kind: "figure", flip: true });
    expect(by(3).pos[1]).toBeCloseTo(0, 6);
    expect(by(4)).toMatchObject({ kind: "card", rotate: 0 });
    expect(by(5)).toMatchObject({ kind: "card", rotate: 12, opacity: 0.5 });
  });

  it("dizüstünün arkasında yazan varsa ekranı ona döner (ekran dokusu yok); dokusu olmayan levha çizilmez", () => {
    const m = model([
      { asset: "desk", x: 960, depth: 0.2 },
      { asset: "laptop", x: 960, on: 0 },
      { asset: "ann", x: 960, depth: 0.45, anims: [{ type: "typing", start: 0, end: 1 }] },
      { asset: "ann", x: 300, depth: 0.45 },
    ]);
    const layers = worldLayers(m, cam);
    const items = worldItems(m, cam, layers, boxesOf(m.placed), paint);
    const lap = items.find((it) => it.index === 1)!;
    expect(lap).toMatchObject({ kind: "laptop", away: true });
    expect("raster" in lap).toBe(false);
    // Karesi olmayan katman (çizilmeyen) atlanır.
    const missing = new Map(boxesOf(m.placed));
    missing.delete(0);
    expect(worldItems(m, cam, layers, missing, paint).some((it) => it.index === 0)).toBe(false);
    // Dokusu çıkmayan levha.
    const lamp = model([{ asset: "lamp", x: 300, depth: 0.1 }]);
    const p99 = { ...paint, raster: () => undefined };
    expect(worldItems(lamp, cam, worldLayers(lamp, cam), boxesOf(lamp.placed), p99)).toEqual([]);
    // Ekranı ve dokusu olmayan dizüstü.
    const bare = worldItems(m, cam, layers, boxesOf(m.placed), { ...paint, raster: () => undefined, screen: () => undefined }).find((it) => it.index === 1)!;
    expect(bare).toMatchObject({ kind: "laptop", away: true });
  });

  it("oturan figür oturağın yüksekliğini taşır; kod oturağı arkalığıyla", () => {
    const m = model([
      { asset: "chair", x: 960, depth: 0.4 },
      { asset: "ann", x: 960, on: 0 },
    ]);
    const layers = worldLayers(m, cam);
    const items = worldItems(m, cam, layers, boxesOf(m.placed), paint);
    const chair = items.find((it) => it.index === 0)!;
    const pc = m.placed.find((p) => p.index === 0)!;
    const h = (pc.height * layers.get(0)!.d) / cam.f;
    expect(chair).toMatchObject({ kind: "seat", depth: WORLD.seat.depth });
    if (chair.kind === "seat") {
      expect(chair.seat).toBeCloseTo(h * 0.5, 6);
      expect(chair.back).toBeCloseTo(h, 6);
    }
    const sitter = items.find((it) => it.index === 1)!;
    expect(sitter.kind === "figure" && sitter.sitting!.seat).toBeCloseTo(h * 0.5, 6);
    // Levha olarak duran oturakta (daktilo masası gibi) oturan yükseklik taşımaz.
    const odd = model([
      { asset: "typewriter", x: 960, depth: 0.4 },
      { asset: "ann", x: 960, on: 0 },
    ]);
    const fig = worldItems(odd, cam, worldLayers(odd, cam), boxesOf(odd.placed), paint).find((it) => it.index === 1)!;
    expect(fig.kind === "figure" && fig.sitting).toBeUndefined();
  });
});

describe("uzatılmış oda: çizimin kenar renkleri", () => {
  it("duvar ve zemin bantlarının ortalaması; zemin yoksa duvarın rengi", () => {
    const w = 100;
    const h = 100;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const [r, g, b] = y >= 60 ? [10, 20, 30] : x < 50 ? [200, 0, 0] : [0, 0, 200];
        data.set([r, g, b, 255], i);
      }
    const e = roomEdges(data, w, h, 60);
    expect(e.wall).toEqual({ l: "#c80000", r: "#0000c8", t: expect.stringMatching(/^#[0-9a-f]{6}$/) });
    expect(e.floor).toEqual({ l: "#0a141e", r: "#0a141e", b: "#0a141e" });
    // Çizgi görselin altında: zemin bandı yok, duvar renkleri.
    const none = roomEdges(data, w, h, 500);
    expect(none.floor).toEqual({ l: none.wall.l, r: none.wall.r, b: none.wall.t });
    // Boş görsel: gri.
    expect(roomEdges(new Uint8ClampedArray(0), 0, 0, 0).wall.l).toBe("#808080");
  });

  it("duvar–zemin çizgisi derinlik 1'in ayak çizgisi (floorY + 20)", () => {
    expect(seamOf(stageCam(700))).toBeCloseTo(720, 6);
    expect(seamOf(stageCam(500))).toBeCloseTo(520, 6);
  });
});
