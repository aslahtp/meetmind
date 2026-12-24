// macOS: CoreGraphics' screen-capture access calls, via koffi (loaded lazily). Used by the
// permissions card and by meeting detection. `preflight` never shows a prompt; `request` shows the
// system one once, after which the user has to use System Settings.

import logger from './logger';
import { errorMessage } from './errors';

export const CORE_GRAPHICS = '/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics';

interface ScreenCaptureAccess {
  preflight: () => boolean;
  request: () => boolean;
}

let access: ScreenCaptureAccess | false | null = null;

/** The two calls, or false where they can't be loaded. */
export function screenCaptureAccess(): ScreenCaptureAccess | false {
  if (access !== null) return access;
  try {
    const koffi = require('koffi');
    const lib = koffi.load(CORE_GRAPHICS);
    access = {
      preflight: lib.func('bool CGPreflightScreenCaptureAccess()'),
      request: lib.func('bool CGRequestScreenCaptureAccess()'),
    };
  } catch (err) {
    logger.warn('CoreGraphics screen-capture API unavailable', { error: errorMessage(err) });
    access = false;
  }
  return access;
}
