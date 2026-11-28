// The product's own drawing and contrast arithmetic, the study's colour rules and the sample entry, bundled into page.html by build.ts.
import { contrastRatio } from '../../../packages/content/src/branding.ts';
import { DITHERS, lightnessOf, markColor, paint, resizeGray, rgbOf } from '../../../packages/content/src/treatments.ts';
import { RULES, adjust, counterpartOf, deriveGround, fillFor, groundFromColour, onFill, shadesFor, toOklch } from './colour.ts';
import { SAMPLE } from './sample.ts';

(globalThis as unknown as { MP: unknown }).MP = {
  contrastRatio, DITHERS, lightnessOf, markColor, paint, resizeGray, rgbOf,
  RULES, adjust, counterpartOf, deriveGround, fillFor, groundFromColour, onFill, shadesFor, toOklch, SAMPLE,
};
