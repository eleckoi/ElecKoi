# Windows 发布必读

每次处理 PC 打包、出包、Release、重新打包或跟进云端构建，必须先读本文件，再执行命令。开发和公开工作树均适用。

## 固定顺序

1. 准备实际发布源码及必要构建输入，按既有要求完成依赖、源码编译和运行资源检查。
   跨端依赖可以同时安装，但入包必须按目标系统／CPU 筛选；内含多平台 prebuild 的包还须按其正式加载路径保留目标目录。`verify:packaged-dsh` 检查实际 ASAR 的所有依赖声明、原生二进制与编译残留，报告保存在 `build/windows-package-content.json`。不能通过删除必要的 Windows 功能、许可证或 WebAssembly 资源来缩包。
   依赖中的 JavaScript、TypeScript 和 CSS 调试映射沿锁定 DSH 桌面壳的规则排除，减少主进程启动时持有的 ASAR 文件索引。普通 `.map` 数据资源照常入包，开发工作区保留调试映射。
2. 新版默认并行发布 Windows、Linux 和 Android。推送经过验证的标签后，先用该版更新说明创建 GitHub 预发布页，确认三个工作流都能读取该页面。
3. 从 `main` 同时触发三个工作流，传入同一 `tag` 和标签对应的完整提交 `source_ref`。Windows 使用 `prerelease=true` 和 `replace_windows_assets=true` 将附件写入已有页面，Linux 使用 `publish_to_release=true`，Android 一次签名发布标准版和兼容版。分别跟进上传结果，Windows 出包后独立检查功能和界面。重试前先核对已有任务和附件，避免重复上传。
4. 对应安装包出现在 GitHub Release 的 Assets 后，更新[公开仓库的双语下载徽章](#公开仓库的双语下载徽章)。发布收尾时确认首页显示正确版本。

测试文件、旧断言和交互探针不进入安装包。它们的失败不能成为等待打包、停止打包或反复重打包的理由；不得先修这些测试再让用户等包。确认是正式运行代码缺陷时，按实际产品影响处理，不把测试误判说成安装包故障。

## 工作流必须保留的边界

- `.github/workflows/release-windows.yml` 的 `release` 任务负责构建、包内资源、安装启动及发布。
- 不入包的更新 UI 探针在独立 `update_ui_check` 任务中运行；它依赖 `release`，所以发布先完成，检查随后开始。
- 完整回归在独立 `functional_check` 任务中运行，同样依赖 `release` 且不阻塞发布。
- `pnpm build` 检查正式源码和公开类型合同，独立回归任务使用 `pnpm typecheck` 一并检查测试源码。
- Electron 构建生成主进程与预加载脚本。桌面页面由 DSH Host 提供，产品网页由 `build:dsh-renderer` 生成。
- 发布构建用 `pnpm check:electron-dsh --startup-only` 校验 Electron Host 握手。包内 Host 和实际安装启动仍按各平台工作流验证。完整导入、会话和作者能力由独立回归中的 `pnpm check:electron-dsh` 检查。
- `release` 不得依赖任何功能或 UI 测试任务，也不得把此类探针重新放回发布步骤。
- 独立检查失败时，GitHub 任务须显示失败，日志和摘要须保留原因。安装包在检查开始前已发布。
- 已发布的包不因测试脚本修正而重新打包。正式代码发生必要修正后，才按用户授权重新出包。

## 公开仓库的双语下载徽章

- 在公开工作树同时检查 `README.md` 和 `README.en.md` 的 Windows x64、Linux amd64、安卓标准版和安卓兼容版下载徽章。每个平台一并更新徽章所显示的版本号、下载链接中的标签和安装包文件名。
- 根据 GitHub Release 实际上传完成的资产逐个平台更新。未上传的平台继续提供上一个可下载的安装包。安卓标准版和兼容版分别核对实际 APK 与各自的更新描述。
- 核对中英文两份徽章都指向相同的对应资产，将 README 修改提交并推送到公开仓库的 `main`，最后检查 GitHub 首页的版本与链接。

## 执行前必须确认

- 本次工作是出包，还是修代码／测试；用户叫停上传或打包后，不得自行重启。
- 用实际发布工作树的源码和构建结果，不拿另一工作树的结果代替。
- 本地只编译和检查源码；Windows 安装包由 GitHub Release 工作流生成。
- 报告分别说明“安装包状态”和“独立测试状态”，不能把测试失败笼统说成打包失败。

详细测试范围见 [测试说明](TESTING.md)。

目标平台筛选沿 electron-builder 的[官方实现](https://github.com/electron-userland/electron-builder/blob/cecf43a601fe4a3c769398fdc7bc278c57292515/packages/app-builder-lib/src/node-module-collector/nodeModulesCollector.ts)及[架构约束语义](https://github.com/electron-userland/electron-builder/blob/cecf43a601fe4a3c769398fdc7bc278c57292515/packages/app-builder-lib/src/util/archCompatibility.ts)回补到当前锁定版本；退役条件登记在 `pnpm-workspace.yaml`，升级构建器时核对后移除对应补丁。
