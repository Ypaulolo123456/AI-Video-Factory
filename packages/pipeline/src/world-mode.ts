import { stylePackOf, type FigureSpec } from "@ys/core";
import type { EpisodeState } from "./state.ts";

/**
 * İnsan olmayan karakter (robot, maskot, hayvan): figür tarifi yalnız insan kurar (FigureSpec), 3D sahnede bunlar kendi
 * çizimleriyle (her karede rasterlanan kukla levhası) kalır.
 */
export const NOT_HUMAN = /\b(robots?|androids?|cyborgs?|mascots?|creatures?|animals?|dogs?|cats?|horses?|birds?)\b/i;

/** Figür tarifinin yüzeyi: paketin figürü, yoksa 3D sahnede mat; ikisi de yoksa figür yok (2D bölüm). */
export function figureFinishOf(state: Pick<EpisodeState, "style" | "input">): FigureSpec["finish"] | undefined {
  return stylePackOf(state.style?.pack)?.figure ?? (state.input.world ? "matte" : undefined);
}
