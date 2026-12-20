/**
 * Allowed upload cleanup: flatten photos/gradients, remove the background,
 * and delete trademark marks. Does not redraw the words or the graphic.
 */

import { removeUploadedLogoBackground } from "@/lib/image-pipeline/background-mask";
import { simplifyUploadedLogoIfNeeded } from "@/lib/image-pipeline/flatten-logo";
import { removeTrademarkMarks } from "@/lib/image-pipeline/trademark-marks";

export type CleanUploadedLogoResult = {
  rgba: Uint8Array;
  simplified: boolean;
  backgroundRemoved: boolean;
  trademarksRemoved: boolean;
  trademarkCount: number;
  uniqueBefore: number;
  uniqueAfter: number;
};

export function cleanUploadedLogo(
  rgba: Uint8Array,
  width: number,
  height: number,
): CleanUploadedLogoResult {
  const simplified = simplifyUploadedLogoIfNeeded(rgba, width, height);
  const background = removeUploadedLogoBackground(
    simplified.rgba,
    width,
    height,
  );
  const cutout = background.ambiguous ? simplified.rgba : background.rgba;
  const trademarks = removeTrademarkMarks(cutout, width, height);
  return {
    rgba: trademarks.rgba,
    simplified: simplified.simplified,
    backgroundRemoved: !background.ambiguous && !background.hasTransparency
      ? background.opaqueAfter < background.opaqueBefore
      : false,
    trademarksRemoved: trademarks.removed,
    trademarkCount: trademarks.markCount,
    uniqueBefore: simplified.uniqueBefore,
    uniqueAfter: simplified.uniqueAfter,
  };
}
