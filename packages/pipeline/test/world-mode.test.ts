import { describe, expect, it } from "vitest";
import { figureFinishOf, NOT_HUMAN } from "../src/world-mode.ts";

describe("3D sahne (world) modu: figür tarifi", () => {
  it("paketin figürü, yoksa 3D sahnede mat; ikisi de yoksa figür yok", () => {
    expect(figureFinishOf({ style: { pack: "clay" } as never, input: {} as never })).toBe("clay");
    expect(figureFinishOf({ style: { pack: "clay" } as never, input: { world: true } as never })).toBe("clay");
    expect(figureFinishOf({ style: { pack: "flat-explainer" } as never, input: { world: true } as never })).toBe("matte");
    expect(figureFinishOf({ style: undefined, input: {} as never })).toBeUndefined();
  });

  it("insan olmayan karakterler (robot, maskot, hayvan) figür almaz", () => {
    for (const d of ["a small robot", "Android with antennae", "the team mascot", "a brown dog", "two cats"]) expect(NOT_HUMAN.test(d)).toBe(true);
    for (const d of ["a young engineer", "Robotics professor", "a catering worker"]) expect(NOT_HUMAN.test(d)).toBe(false);
  });
});
