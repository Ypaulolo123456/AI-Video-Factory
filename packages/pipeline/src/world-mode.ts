import { stylePackOf, type FigureSpec } from "@ys/core";
import type { EpisodeState } from "./state.ts";

/**
 * İnsan olmayan karakter (robot, maskot, hayvan): figür tarifi yalnız insan kurar (FigureSpec), 3D sahnede bunlar kendi
 * çizimleriyle (her karede rasterlanan kukla levhası) kalır.
 */
export const NOT_HUMAN = /\b(robots?|androids?|cyborgs?|mascots?|creatures?|animals?|dogs?|cats?|horses?|birds?)\b/i;

/**
 * Figür tarifinin yüzeyi: yalnız 3D görünümlü paketin figürü (soft-3d, clay, vinyl, low-poly). Çizimli pakette 3D sahne
 * de karakterleri kendi çizimleriyle kurar (28 Kas, kullanıcı: "sahnedeki her şey 2D iken önde karakterleri alakasız
 * bir stille 3D yaptık, olmadı"; vintage-engraving bölümünde mat oyuncak figürler gravür çizimlerin önünde duruyordu).
 */
export function figureFinishOf(state: Pick<EpisodeState, "style">): FigureSpec["finish"] | undefined {
  return stylePackOf(state.style?.pack)?.figure;
}
