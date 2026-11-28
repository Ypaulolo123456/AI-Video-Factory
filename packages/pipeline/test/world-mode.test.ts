import { describe, expect, it } from "vitest";
import { figureFinishOf, NOT_HUMAN } from "../src/world-mode.ts";

describe("3D sahne (world) modu: figür tarifi", () => {
  it("yalnız 3D görünümlü paketin figürü; çizimli pakette 3D sahnede de figür yok", () => {
    expect(figureFinishOf({ style: { pack: "clay" } as never })).toBe("clay");
    expect(figureFinishOf({ style: { pack: "flat-explainer" } as never })).toBeUndefined();
    expect(figureFinishOf({ style: undefined })).toBeUndefined();
  });

  it("insan olmayan karakterler (robot, maskot, hayvan) figür almaz", () => {
    for (const d of ["a small robot", "Android with antennae", "the team mascot", "a brown dog", "two cats"]) expect(NOT_HUMAN.test(d)).toBe(true);
    for (const d of ["a young engineer", "Robotics professor", "a catering worker"]) expect(NOT_HUMAN.test(d)).toBe(false);
  });
});
