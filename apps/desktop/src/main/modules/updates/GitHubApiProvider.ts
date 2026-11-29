import { z } from 'zod'
import { gt, valid } from 'semver'
import type { AppUpdater, ResolvedUpdateFileInfo, UpdateInfo } from 'electron-updater'
import {
  Provider, getFileList, parseUpdateInfo, type ProviderRuntimeOptions
} from 'electron-updater/out/providers/Provider'
import { ELECKOI_FAILURE_CODES } from '@shared/contracts/errors/codes'
import { DesktopError } from '@shared/foundation/DesktopError'

const API = 'https://api.github.com/repos/eleckoi/ElecKoi'
const REPOSITORY = 'https://github.com/eleckoi/ElecKoi'
const API_HEADERS = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }
const ASSET_HEADERS = { ...API_HEADERS, Accept: 'application/octet-stream' }
const DEBIAN_METADATA = 'latest-linux.yml'
const releaseSchema = z.object({
  tag_name: z.string().min(1), html_url: z.string().url(),
  draft: z.boolean(), prerelease: z.boolean(),
  name: z.string().nullable(), body: z.string().nullable(), published_at: z.string(),
  assets: z.array(z.object({
    id: z.number().int().positive().safe(), name: z.string().min(1),
    state: z.string(), url: z.string().url(), browser_download_url: z.string().url()
  }))
})
type Release = z.infer<typeof releaseSchema>

/** Resolves public releases and their exact assets through GitHub's REST API. */
export class GitHubApiProvider extends Provider<UpdateInfo> {
  private release: Release | null = null
  private readonly debian: boolean

  constructor(_options: unknown, private readonly updater: AppUpdater, runtime: ProviderRuntimeOptions) {
    super({ ...runtime, isUseMultipleRangeRequest: false })
    this.debian = runtime.platform === 'linux'
  }

  get fileExtraDownloadHeaders(): typeof ASSET_HEADERS { return ASSET_HEADERS }

  async getLatestVersion(): Promise<UpdateInfo> {
    const release = this.debian ? await this.latestDebianRelease() : await this.readRelease(`${API}/releases/latest`)
    if (!release) {
      this.release = null
      return { version: this.updater.currentVersion.version, files: [], path: '', sha512: '', releaseDate: '' }
    }
    const info = await this.readUpdateInfo(release)
    this.release = release
    return {
      ...info,
      releaseName: info.releaseName ?? release.name ?? release.tag_name,
      releaseNotes: info.releaseNotes ?? release.body,
      releaseDate: info.releaseDate ?? release.published_at
    }
  }

  resolveFiles(info: UpdateInfo): ResolvedUpdateFileInfo[] {
    const release = this.release
    if (!release || release.tag_name !== `v${info.version}`) {
      throw new DesktopError(ELECKOI_FAILURE_CODES.stateMismatch, '更新信息与发布版本不一致。', { what: '更新版本' })
    }
    const file = this.installer(info)
    return [{ url: this.assetUrl(release, file.url), info: file }]
  }

  async getBlockMapFiles(url: URL, oldVersion: string, newVersion: string): Promise<URL[]> {
    const release = this.release
    if (!release || release.tag_name !== `v${newVersion}`) {
      throw new DesktopError(ELECKOI_FAILURE_CODES.stateMismatch, '增量更新与发布版本不一致。', { what: '增量更新版本' })
    }
    const matching = release.assets.filter(asset => asset.url === url.href)
    const asset = matching[0]
    if (matching.length !== 1 || !asset) {
      throw new DesktopError(ELECKOI_FAILURE_CODES.contractInvalidResponse, '无法唯一确定增量更新的安装包。', {
        issues: [{ path: 'assets', message: '发布附件里必须恰好有一个匹配的安装包' }]
      })
    }
    const newMap = this.assetUrl(release, `${asset.name}.blockmap`)
    const oldRelease = await this.readRelease(`${API}/releases/tags/${encodeURIComponent(`v${oldVersion}`)}`)
    const oldInfo = await this.readUpdateInfo(oldRelease)
    if (oldInfo.version !== oldVersion) {
      throw new DesktopError(ELECKOI_FAILURE_CODES.stateMismatch, '旧版本增量更新信息不一致。', { what: '旧版本更新信息' })
    }
    return [this.assetUrl(oldRelease, `${this.installer(oldInfo).url}.blockmap`), newMap]
  }

  private async readRelease(url: string): Promise<Release> {
    return this.publicRelease(releaseSchema.parse(await this.readReleaseData(url)))
  }

  private async latestDebianRelease(): Promise<Release | undefined> {
    // The latest GitHub release can be Windows-only while Linux packages are still building.
    let latest: Release | undefined
    for (let page = 1; ; page++) {
      const releases = z.array(releaseSchema).parse(await this.readReleaseData(`${API}/releases?per_page=100&page=${page}`))
      for (const release of releases) {
        if (release.draft || release.prerelease || !release.assets.some(asset => asset.name === DEBIAN_METADATA)) continue
        const version = valid(release.tag_name.slice(1))
        if (!version || version.includes('-') || release.tag_name !== `v${version}`) {
          throw new DesktopError(ELECKOI_FAILURE_CODES.stateMismatch, 'Linux 更新发布标签无效。', { what: 'Linux 更新版本' })
        }
        if (!latest || gt(version, latest.tag_name.slice(1))) latest = this.publicRelease(release)
      }
      if (releases.length < 100) return latest
    }
  }

  private async readReleaseData(url: string): Promise<unknown> {
    const raw = await this.httpRequest(new URL(url), API_HEADERS)
    if (raw === null) {
      throw new DesktopError(ELECKOI_FAILURE_CODES.contractInvalidResponse, 'GitHub 更新发布响应为空。', {
        issues: [{ path: '', message: 'GitHub 更新发布响应为空' }]
      })
    }
    return JSON.parse(raw)
  }

  private publicRelease(release: Release): Release {
    if (release.draft || release.prerelease || release.html_url !== `${REPOSITORY}/releases/tag/${encodeURIComponent(release.tag_name)}`) {
      throw new DesktopError(ELECKOI_FAILURE_CODES.stateMismatch, '更新发布不属于 ElecKoi 仓库。', { what: '更新发布所属仓库' })
    }
    return release
  }

  private async readUpdateInfo(release: Release): Promise<UpdateInfo> {
    const metadata = this.debian ? DEBIAN_METADATA : 'latest.yml'
    const url = this.assetUrl(release, metadata)
    const info = parseUpdateInfo(await this.httpRequest(url, ASSET_HEADERS), metadata, url)
    if (!info || typeof info.version !== 'string' || release.tag_name !== `v${info.version}`) {
      throw new DesktopError(ELECKOI_FAILURE_CODES.contractInvalidResponse, '更新描述与发布标签不一致。', {
        issues: [{ path: 'version', message: '更新描述与发布标签不一致' }]
      })
    }
    const file = this.installer(info)
    if (this.debian) this.assetUrl(release, file.url)
    return info
  }

  private installer(info: UpdateInfo): ReturnType<typeof getFileList>[number] {
    const files = getFileList(info)
    if (this.debian) {
      const file = files[0]
      if (files.length !== 1 || !file || file.url !== `eleckoi_${info.version}_amd64.deb`
        || !/^[A-Za-z0-9+/]{86}==$/.test(file.sha512) || typeof file.size !== 'number'
        || !Number.isSafeInteger(file.size) || file.size <= 0
        || ('packages' in info && info.packages != null)) {
        throw new DesktopError(ELECKOI_FAILURE_CODES.contractInvalidResponse, 'Linux 更新必须声明唯一的 amd64 安装包和有效校验和。', {
          issues: [{ path: 'files', message: 'Linux 更新安装包标识、大小或校验和无效' }]
        })
      }
      return file
    }
    if (files.length !== 1 || ('packages' in info && info.packages != null)) {
      throw new DesktopError(ELECKOI_FAILURE_CODES.contractInvalidResponse, 'Windows 更新必须声明唯一的完整安装包。', {
        issues: [{ path: 'files', message: 'Windows 更新必须声明唯一的完整安装包' }]
      })
    }
    const file = files[0]
    if (!file || typeof file.url !== 'string' || !/^[^/\\]+\.exe$/i.test(file.url) || !file.sha512) {
      throw new DesktopError(ELECKOI_FAILURE_CODES.contractInvalidResponse, 'Windows 更新安装包标识或校验和无效。', {
        issues: [{ path: 'files', message: 'Windows 更新安装包标识或校验和无效' }]
      })
    }
    return file
  }

  private assetUrl(release: Release, name: string): URL {
    const matches = release.assets.filter(asset => asset.name === name)
    const asset = matches[0]
    if (matches.length !== 1 || !asset) {
      throw new DesktopError(ELECKOI_FAILURE_CODES.contractInvalidResponse, `发布必须包含唯一的更新附件：${name}`, {
        issues: [{ path: 'assets', message: '发布必须包含唯一的更新附件' }]
      })
    }
    if (asset.state !== 'uploaded' || asset.url !== `${API}/releases/assets/${asset.id}`
      || asset.browser_download_url !== `${REPOSITORY}/releases/download/${encodeURIComponent(release.tag_name)}/${encodeURIComponent(name)}`) {
      throw new DesktopError(ELECKOI_FAILURE_CODES.contractInvalidResponse, `更新附件的状态或地址无效：${name}`, {
        issues: [{ path: 'assets', message: '更新附件的状态或地址无效' }]
      })
    }
    return new URL(asset.url)
  }
}

export function configureGitHubApiUpdates(updater: Pick<AppUpdater, 'setFeedURL'>): void {
  updater.setFeedURL({ provider: 'custom', updateProvider: GitHubApiProvider })
}
