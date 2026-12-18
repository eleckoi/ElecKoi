import type { CharacterOpenings } from '@shared/contracts/characterOpenings/schemas'
import type { CharacterCastMember } from '@shared/contracts/characters/cast'
import type { RegexRule } from '@shared/contracts/regex/schemas'
import type { SettingLibrary } from '@shared/contracts/settingLibrary/schemas'
import type { VariableConfig } from '@shared/contracts/variables/schemas'
import type { PortableScriptLibrary } from '@product-data/domain/scripts'
import type { CardFile } from '@product-data/storage/archive/CardFile'
import type { CharacterAsset, CharacterAssetFolder } from '@shared/contracts/characterAssets'
import type { PortableFrontendWorkspace } from '@product-data/domain/frontends'

export interface PortableCharacter {
  name: string
  authorName?: string
  frontendBeautyEnabled: boolean
  profileAge: string
  profileSex: string
  profileHeight: string
  profileBirthday: string
  profileLike: string
  imagePrompt: string
  opening: string
  showOpening: boolean
}

export interface PortableAsset {
  key: string
  mediaType: string
  bytes: Uint8Array
}

export interface PortableCharacterPackage {
  character: PortableCharacter
  cast?: CharacterCastMember[]
  assets: PortableAsset[]
  characterOpeningsJson?: string
  settingLibraryJson: string
  variableConfigJson: string
  regexRules: RegexRule[]
  regexEnabled?: boolean
  scriptLibrary?: PortableScriptLibrary
  libraryAssets?: (CharacterAsset & { data: string | CardFile })[]
  libraryFolders?: CharacterAssetFolder[]
  frontends?: PortableFrontendWorkspace<string | CardFile | Uint8Array> | undefined
}

export interface DecodedCharacterCard {
  packageData: PortableCharacterPackage
  sourceImage?: Uint8Array
  complete: boolean
  summary: string
  warnings?: string[]
  openings?: CharacterOpenings
  settingLibrary?: SettingLibrary
  variableConfig?: VariableConfig
  regexRules: RegexRule[]
}
