import { join } from 'node:path'
import { PROFILE_TEMPLATES } from '@deepseek-ai/dsh-official-bundles'
import { recoverPluginProfile } from '@eleckoi/dsh-runtime/profile-recovery'
import { ELECKOI_ANDROID_BUNDLES } from './androidPluginBundles'
import { ELECKOI_FAILURE_CODES } from '@shared/contracts/errors/codes'
import { DesktopError } from '@shared/foundation/DesktopError'

const webProfile = PROFILE_TEMPLATES.web
if (webProfile === undefined) {
  throw new DesktopError(ELECKOI_FAILURE_CODES.internal, 'DSH web profile template is unavailable', { what: 'DSH web profile 模板' })
}
export const ELECKOI_ANDROID_RECOVERY_BUNDLES = Object.freeze([
  ...webProfile.bundles, ...ELECKOI_ANDROID_BUNDLES
])

/** Called by the new Host process only after the Android owner has stopped its predecessor. */
export function disableAndroidUserPlugins(homeRoot: string): Promise<string | undefined> {
  const profile = join(homeRoot, 'profiles', 'android')
  return recoverPluginProfile(profile, ELECKOI_ANDROID_RECOVERY_BUNDLES)
}
