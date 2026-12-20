# Android 开发入口

本工程提供 Android 原生壳及移动界面。标准版使用系统 WebView，兼容版随包内置 GeckoView，两版装载同一锁定版本的 DSH Web Client，复用当前产品业务合同。

## 所有权

- `apps/android`：浏览器接入、本地 Host 服务与运行时生命周期、系统文件选择与导出、TTS、通知和本地媒体协议的 Android 载体。`src/main` 共用平台操作，`src/standard` 与 `src/compat` 分别映射内核 API；不复制前端或 Host 业务代码。
- `apps/android-host`：独立 Node 组合根，装配同一锁定版本的 DSH Web profile 与当前产品 Host/Client bundle。
- `packages/host` 与 `packages/client/features`：现有产品合同、业务与持久化。共享 Client 页面的资源地址改为使用 Host 注入的真实来源；产品业务与数据实现保持原状。
- `packages/client/mobile` 与 `apps/web/src/mobile`：移动窗口、官方侧边抽屉、独立详情导航及窄屏呈现。
- `native/android-runtime`：有固定来源及哈希的 Android glibc 启动与执行适配层。
- `scripts/android-runtime`：离线资产准备、校验与 Host 探测。

Android 使用 `noBackupFilesDir/unified-runtime` 内的独立数据库、Session、home、媒体和 workspace，安装内容按清单身份放在 `installations`。旧 Room 数据不参与启动或导入。数据由当前 `dsh-product-data` 管理；PC 数据目录和桌面启动入口不变。

平台 facade 为真实 Android 页面补充 `interactive-widget=resizes-content`，保留已有 viewport 的其他选项；原生容器继续处理系统栏和键盘 insets。兼容版文件选择通过 ContentResolver 读取授权的 `content://` 流，保留文件显示名称并暂存到浏览器私有缓存，浏览器关闭后清理；标准版继续将授权 URI 交给 WebView。兼容版由内置扩展显式标记 `data-eleckoi-browser=compat`，移动样式让官方 TextShimmer 文字层固定，只移动遮罩，避免 Gecko 双重变换绘制造成重影；标准版保留官方动画。

应用的原生选项列表使用 `NativeChoiceDialog`，提供取消按钮并遵循页面传入的明暗主题。兼容版通过 `PromptDelegate.onChoicePrompt` 处理 Gecko 发起的选择请求，使用 Gecko 的选项 ID、更新和撤销回调。标准版只在应用主文档接管 HTML 选择框，以实际 `option` 元素的稳定 ID 回传选择，保留禁用项、分组和多选。确认后仅在实际选中项变化时派发 `input/change`，取消与返回保留原选择，选项更新和控件移除按当前 DOM 处理。作者脚本面板、独立前端和富消息等嵌入文档由系统 WebView 处理原生选择及网页事件。

兼容版通过 `PromptDelegate.onColorPrompt` 打开 HTML 颜色输入的原生弹窗，使用页面当前的 RGB 色值和建议色值。可选取色样、输入六位颜色代码，或点「自定义颜色」拖动色相、饱和度和亮度滑杆。滑杆、色号和预览实时联动。确认后由 Gecko 回传颜色，取消或 Gecko 撤销请求时保留原值。标准版使用系统 WebView 提供的选色框。

兼容版用独立队列读取普通文件，平台设置和其他网页请求可以同时响应。Gecko 撤销选择时终止结果交付并清理本次暂存。文件夹选择使用 Android 的文档树选择器和 Gecko 的目录确认，保留网页需要的相对路径。文件读取、系统保存失败走操作提示，文件选择取消保留当前页面。原生下载的失败会显示在应用内。

兼容版接入网页的 JavaScript 提示、确认、文本输入和离开页面确认，以及 HTML 日期和时间控件。网页分享调用 Android 系统分享面板并将结果交回 Gecko。进入网页全屏时隐藏系统栏，系统返回先退出全屏。本机 Host 的媒体自动播放按 Gecko 的权限回调放行。

设置 → 应用 → 系统权限集中显示麦克风、通知和悬浮窗的系统授权状态，点开进入对应的 Android 管理入口。返回页面后重读实时状态。语音输入首次请求麦克风时，由 Android 弹窗决定是否允许。标准版 WebView 和兼容版 GeckoView 仅给当前应用来源放行麦克风，识别设置仍由原语音插件管理。

系统返回优先交给当前网页。网页端口尚未连接时使用浏览器已有的返回历史与 Activity 返回行为。已经发出但结果未知的请求会提示再次按键。端口重新连接后重发键盘和三键导航状态。

## 准备与构建

两种浏览器变体共用本地 Host 服务与 CPU 唤醒锁，不启动常驻前台服务或发布运行状态通知。系统访问状态继续进入平台诊断，网络断开或访问被限制不重启 Host、不取消会话或重新提交消息；网络切换忽略旧连接的延迟回调。Activity 恢复时重新读取系统设置，聊天连接继续沿用锁定 DSH 的恢复机制。

兼容版的单个 Gecko 页面在 Activity 恢复时使用公开 `PRIORITY_HIGH` 提示并设为活跃，退到后台只撤销输入焦点，不再由 Activity 主动停用页面；绘制表面的可见性仍由 Gecko 管理，页面随原有浏览器销毁流程关闭。高优先级提示用于表面不可见时继续表达当前页面的重要性，不保证阻止系统低内存或强制终止；已退出页面仍由原有重试入口恢复，不自动重发消息或重启 Host。

源码编译和单元回归不代表后台真机验收。切到其他应用、锁屏、系统省电及系统清理须分别核对；系统强行停止进程后的任务中断不能按普通退后台处理。

设置 → 应用 → 后台运行只保留电池优化豁免、悬浮窗保活开关和悬浮窗权限。未豁免时可以申请，已豁免后显示静态状态，不再打开全机管理列表；不从豁免标记推断厂商省电策略。悬浮窗沿用既有开关值与权限：开启并授权后，应用退到后台或锁屏时挂载透明、不可触摸的小型窗口，回到前台或停止服务后移除；不依赖生成开始或结束。开关立即保存，系统权限始终由用户授权。未开启或未授权时不承诺持续后台运行；厂商冻结策略仍须真机验证。

回复完成通知由原生服务读取认证的官方 Remote 事件与 Session control/follow/page 接口，独立于 WebView。生成中状态直接使用官方 `api-session/status` 和 Session 列表的 `running` 字段；会话释放时取消旧日志订阅，重建后读取新日志，不把重新生成复用的记录编号当作旧完成结果。官方状态转为空闲后，只提醒已成功结束且有正文的轮次。后台或锁屏时显示角色头像、名字和完整文本；前台使用、取消、失败和启动前旧历史不提醒。设置 → 应用 → 回复完成通知可关闭提醒或打开系统通知设置。

只有回复完成通知参与消息分组，摘要显示最新回复；没有后台服务通知参与分组。通知是否展开以及系统的进一步聚合由 Android 管理。

原生与真实 Host 的通知接入回归可在标准开发测试类编译后运行：

```powershell
& apps/android/gradlew.bat -p apps/android :app:writeReplyMonitorProbeClasspath --console=plain --no-daemon --max-workers=2
node scripts/android-runtime/probe-reply-notifications.mjs apps/android/app/build/reply-monitor-classpath.txt
```

先完成 `pnpm build:android-host`，并设置 `JAVA_HOME`。若本机 SQLite 绑定当前 Electron ABI，使用该 Electron 的 Node 模式执行同一个脚本，不重建或替换用户正在使用的绑定。此探针只使用临时 Host、合成提供方和临时数据，不连接手机或真实模型；它检验公开协议与 Java 监听，不能代替安卓通知栏和系统后台行为验收。

本机需要锁定工作区依赖、Python 3.9 及以上版本、Java 17 和 Android SDK 37.2。在 SDK Manager 中安装 NDK 27.2.12479018 和 CMake 3.22.1，设置 `ANDROID_HOME`；应用 targetSdk 仍为 35。Gradle Wrapper 已固定版本。兼容版依赖锁定在 `geckoview.lock.json`：Mozilla stable ARM64 AAR `158.0.20261007201254`，构建前核对完整 SHA-256，打包后逐项核对原生库摘要。标准包不包含该内核。

标准开发版日常真机更新使用 `pnpm android:dev:install`。多台设备时在命令末尾填写序列号。首次通过该入口安装、设备上的 APK 换过、Host／依赖／原生代码变化时，会生成标准开发 APK、覆盖安装并核对 SHA-256。明确要生成一份新的离线 APK 时使用 `pnpm android:dev:install --full`。

基础输入和已验证的手机 APK 匹配时，只构建和传输网页。APK 仍自带完整离线运行环境。新网页在开发版缓存内先校验再启用，随后停止应用，手动打开即可查看。网页缓存失效时使用随包网页，重新运行日常更新即可补上。只有标准 Debug 使用这个入口。

完整构建两种 Debug 变体可用以下命令。

```powershell
pnpm prepare:android-runtime
& apps/android/gradlew.bat -p apps/android :app:clean :app:assembleStandardDebug :app:assembleCompatDebug --console=plain --no-daemon '-PunifiedRuntimeAssetsDir=../../build/android-runtime/assets'
python scripts/android-runtime/check-apk.py apps/android/app/build/outputs/apk/standard/debug/app-standard-debug.apk --variant standard
```

APK 分别位于 `app/build/outputs/apk/standard/debug/` 和 `app/build/outputs/apk/compat/debug/`。两版 Debug 包名均为 `com.eleckoi.app.dev`，名称「ElecKoi 开发版」，与正式应用并排安装，数据库、Session 与资源目录隔离。两版 Release 包名保持 `com.eleckoi.app`，共用正式签名及版本链，切换内核时覆盖安装保留数据。Activity 类名固定为 `com.eleckoi.app.MainActivity`。启动图标使用当前 PC 的 `apps/desktop/resources/icons/eleckoi-app-icon.png`；校验器检查图像文件一致性。

修改大体积离线资产后先清理 Android 应用构建输出，防止增量 APK 留下失效的 ZIP 数据块；各变体 assemble 自动校验实际 APK，Release 通过后才生成更新描述，Debug 不生成正式更新描述，校验器拒绝有效条目外超过 1 MiB 的包。校验需要 Python 3、Pillow，以及通过 `ANDROID_HOME`、`ANDROID_SDK_ROOT` 或 PATH 提供的 AAPT2。手机首次准备新运行时前检查解压峰值空间，只有新 Host 完成健康和页面握手后才清理旧安装目录；数据库、Session、home、媒体与 workspace 不参与清理。

生产依赖快照在替换前检查工作区包声明的运行入口，缺少编译文件时直接失败并保留上一份快照。资源归档和最终 APK 还会再次检查实际打入的 `main`、`module`、`bin` 与运行时 `exports` 文件，不能用摘要一致代替模块完整性。正式包交付前必须验证手机上的 Host ready、HTTP 页面握手和界面启动；开发包的通过结果不替代正式包。

首次安装与日常启动共用原生 `StartupScreen`。七个品牌字母依次显现，像素鲸鱼娘坐在末尾的 i 右侧。等待时只切换睁眼、双眼闭合两帧。启动页采用最近的应用明暗设置，首次打开及跟随系统时读取手机当前模式。系统关闭动画时直接显示完整字标、睁眼形象与进度，进入后台停止绘制动效。

底部阶段文字和 24 格像素进度由运行环境、Host 就绪和 Client 首次绘制事件驱动。每份资源的复制和解压各占一单元，随后是环境校验、Host 就绪和 Client 绘制。复制按压缩包字节数显示进度，解压按清单中以 4 KiB 为单位估算的落盘量显示进度。资源已安装则跳过复制和解压。Client 绘制完成后亮满并淡出，失败显示原有错误和重试入口。

资产准备从当前工作区锁文件生成生产依赖闭包，固定并校验 Ubuntu、Node 与 Linux ARM64 SQLite，按锁文件完整性下载平台原生依赖。Windows 使用 NDK 交叉编译原生组件，不执行 ARM64 二进制，也不启动 Docker、WSL 或模拟器。日常 APK 构建直接复用准备好的 Ubuntu、Node、Git 和 Host 四份归档。

Android 依赖闭包排除 LibreOffice 和桌面电脑操控的 Windows、macOS 提供程序。Windows 提供程序的 npm 平台声明也允许 Linux，暂存与产物校验以官方 Web 层的实际启用条件为准。

Android 停用 DSH 的 Office 转换服务和内置 Office 技能，保留通用附件和 PDF 预览。标准版与兼容版共用 Android 依赖策略，排除整个 LibreOfficeKit 包族，包括 ARM64 原生引擎和 WASM 引擎。归档准备与 APK 验证都会拒绝误入的办公引擎。

Android 平台辅助程序使用锁定的 NDK 在 Windows 交叉编译，具体流程见 `native/android-runtime/README.md`；DSH 或 ARM64 业务依赖需要源码编译时才安排原生 ARM64 Runner，没有已验证资产时必须明确失败。当前基础版本和校验和见 `scripts/android-runtime/runtime-base-lock.json`。

`build/android-runtime/assets/runtime/manifest.json` 由脚本生成，声明协议版本、Node 路径、Host 入口及每份归档的 SHA-256 与字节数。Gradle 和手机安装器都拒绝缺失或不匹配的资源。归档用 `.archive` 后缀避免 AAPT2 解压改写 gzip 资产；Ubuntu 硬链接转换为内容相同的普通文件，其余内容、权限、属主和符号链接由校验器逐项核对。

标准版和兼容版共用内置 libarchive 解压器。每包先校验长度和 SHA-256，再逐块解压，文件归应用所有。保留普通权限、目录粘滞位和安全的符号链接，去掉 setuid 和 setgid。Ubuntu 里的绝对链接改为指向私有 rootfs 内同一位置的相对链接。拒绝越界路径、沿链接写入、硬链接和特殊文件。失败时报告归档和可识别的出错条目，清理本次未完成的安装。进程被强制终止后，下次安装同一版本会先清理缺少完成标记的目录。

准备好资源后，在 Windows 上用 `python apps/android/tests/runtime-archive/probe.py --serial 设备序列号` 在 ARM64 设备的独立临时目录验证安装器。探针使用 Python 3.11 及以上版本、SDK Build Tools 37.0.0、`JAVA_HOME` 和 adb，不安装 APK。

工作区依赖版本变化后，旧闭包不能猜测重用。准备脚本会报告需要重新生成的依赖；删除经过确认的 `build/android-runtime/closure` 构建目录后重新准备即可。运行时目录、下载缓存、编译后的 `jniLibs` 和 APK 不属于版本控制内容；源码、来源锁定及许可证记录保留在仓库。

## 插件启动恢复

连接器随安卓安装包提供，用户可在「插件」中按需开启。升级时保留已有的启停选择，服务连接器由用户按需安装和授权。安卓打包会按锁定 DSH 的官方可选清单核对插件页所需的直接依赖，防止文件已经入包而插件卡片缺失。

Host 或客户端插件启动失败时，原生错误页面提供「停用用户插件并重启」。安卓壳确认旧 Host 已停止后，新 Host 在加载插件前等待共享的 `recoverPluginProfile` 完成。它用 DSH 的 `sanitizeProfile` 备份当前 profile 的 `cordis.patch.yml`，启用官方 Web 基础组合和 `ELECKOI_ANDROID_BUNDLES`，并保留已选中的官方 `OPTIONAL_BUNDLES`。只恢复可读取的内置模型设置及密钥引用，其他插件设置保存在备份里。无法解析的文件保留完整备份并记录警告。此过程不改密钥文件、已安装的包与依赖声明、产品数据库或会话文件。标准版和兼容版共用此入口。

## 运行诊断

错误页的「查看错误」与应用菜单的「运行诊断」共用持久记录；查看、复制、导出和分享均包含 Host 的 stdout／stderr、错误堆栈、协议失败、启动阶段和退出码。每次启动有独立编号，并带实际运行资源版本与已就绪的 Host 进程号，重试和应用重开不会清空仍在保留范围内的前次记录。进程退出时先收完两路输出，再发布退出事件，保留没有末尾换行的最后一行。

记录仍使用应用私有 `runtime-diagnostics/` 的四段轮转文件，每段最多 1,000,000 字节，写满淘汰最旧段；应用内手动报告最多 500,000 字节并覆盖同一临时文件，不随重试无限增加。报告取最近事件，超出保留范围的历史不能恢复；用户另存到下载目录的副本由用户管理。Host 输出先清理明确凭据和 URL 查询，再按原字段大小分段保存，长行有行号及分段编号，避免直接截断堆栈。ready 协议的认证 URL 等传输字段不落盘；不主动读取聊天、模型请求或产品数据库。磁盘不可写时报告明确显示诊断存储失败。

这项改动需要包含新原生代码的 APK 才生效，不能补回旧版本已经遗漏的日志。原生单元回归使用真实合成子进程验证代码 1 退出与双流收尾，并覆盖重试、重开、长行、凭据清理、并发写入／导出及实际轮转上限；不代替手机验收。

## Release 签名

Release 构建复用环境变量或 Gradle 用户属性中的 `ELECKOI_RELEASE_STORE_FILE`、`ELECKOI_RELEASE_STORE_PASSWORD`、`ELECKOI_RELEASE_KEY_ALIAS`、`ELECKOI_RELEASE_KEY_PASSWORD`。密钥保存在仓库外；缺少参数或密钥文件时构建明确失败，不生成未签名发布包。运行 `:app:assembleStandardRelease :app:assembleCompatRelease` 后，APK 和更新描述分别位于 `app/build/outputs/apk/standard/release/` 与 `app/build/outputs/apk/compat/release/`，该目录由 Git 忽略。

两版 Release 使用同一正式证书，显式同时生成 V1、V2、V3 签名，兼容仍依赖 V1 签名文件的安装器。构建后的 APK 检查会实际验证三种签名，任一种缺失或校验失败都阻止生成更新描述；不会只凭签名配置判断产物合格。手动检查 Release APK 时，为 `check-apk.py` 添加 `--release`。

运行 `node scripts/android-runtime/archive-release.mjs` 会核对两版实际 APK 的版本、变体、摘要和更新描述，归档到 `build/releases/android-<版本>-dual/`；文件名分别带 `standard` 和 `compat`。归档时同步更新描述中的 `apkAsset`，不能只改 APK 文件名后直接上传旧描述。该命令不发布到 GitHub。

两版 APK 和更新描述上传完成后，按[公开仓库的双语下载徽章](../../docs/WINDOWS_RELEASE.md#公开仓库的双语下载徽章)更新中英文 README 的安卓入口。

本地上传不稳定时，可在公开仓库的 Actions 手动触发「ElecKoi Android Release」。从 `main` 选择已经发布的标签，工作流检出该标签的源码，构建并校验正式双包，再把 APK 和对应的更新描述附到该版本。签名步骤使用 `android-release` 环境，签名证书的 SHA-256 必须与该环境登记的正式证书指纹一致。

已发布标签需要补打时，可通过 `source_ref` 指定 `main` 上的完整提交 SHA。该提交须继承原标签并保留相同版本号，工作流在上传前还会核对标签指向的提交。

## 更新检查

更新源为 `https://github.com/eleckoi/ElecKoi`。启动检查成功后间隔至少一小时，后台每天由 Android JobScheduler 在网络可用时检查，关于页支持手动检查。系统可能根据省电状态推迟后台任务。更新通知使用独立的「版本更新」渠道，用户可以在系统通知设置中关闭；相同 versionCode 成功通知后不重复提醒。

Windows-only Release 不触发 Android 更新。标准版按唯一 `android-update.json` 匹配更新，兼容版按唯一 `android-update-compat.json` 匹配更新，描述的 `variant` 必须匹配当前包。发布时带对应描述及其中精确指定的 APK。Release assemble 在 APK 输出目录自动生成描述，从实际 Gradle 输出读取包名、版本与文件名并计算 APK SHA-256；发布时连同 APK 一起上传。格式为：

```json
{
  "schemaVersion": 1,
  "platform": "android",
  "variant": "standard",
  "applicationId": "com.eleckoi.app",
  "versionCode": 12,
  "versionName": "0.2.17",
  "apkAsset": "app-standard-release.apk",
  "sha256": "<实际 APK 的 64 位小写 SHA-256>"
}
```

点击「下载更新」把选中的 APK 交给系统 DownloadManager。下载进度固定在弹窗标题下方，更新说明独立滚动。下载中可随时点「重新下载」，包括进度为 0%、等待网络和系统重试期间。新任务创建成功后移除旧任务，从头下载。校验和安装时不能重复发起下载。

隐藏弹窗或切到后台后，系统继续传输。允许「版本更新」通知时，ElecKoi 在同一条通知中显示下载进度，点通知或从「关于 ElecKoi」可重新打开弹窗。应用无法接管通知时沿用系统下载通知，能否显示取决于系统设置。进程被回收后，百分比可能暂停刷新，系统下载完成广播会唤起应用核对任务。回到 App 后，更新服务核对清单中的 SHA-256、APK 大小、包名及版本号，再调用系统安装器。系统核对签名并要求用户确认，首次安装可能需要先允许 ElecKoi 安装应用。取消安装后可以用本次已校验的文件重试。

Debug 不进行正式版本更新检查，手动检查时说明需要安装新开发包。更新描述里的 versionCode 必须与 APK 一致且逐次递增。只发 Android 时不将该 Release 设为 GitHub latest，避免旧 Windows 客户端在该发布中寻找 `latest.yml`。公开仓库没有 Android 描述时显示暂无已发布更新。

## 验证边界

```powershell
pnpm rebuild:node
node scripts/android-runtime/probe-host.mjs
pnpm rebuild:electron
pnpm check:android-runtime
```

Host 探测使用临时合成数据和本地合成模型服务，核对认证、当前 Remote、空数据基线、发送、停止、关闭及重启恢复。它只证明独立 Node 入口与共享业务合同，不能证明手机内的 ARM64 运行。

真机连接后还要核对首次安装、手机内 glibc/Node、WebView、发送、停止与重启恢复。手机尚未完成这些检查前，不能宣称 Android 已验收。移动界面采用现有 Android 导航和尺寸，深浅颜色使用 DSH 正式主题；侧边抽屉和对话输入保留官方组件及插件槽位。

真机验收入口如下；多设备连接时必须指定 `--serial`，已有 APK 时可以省略 `--install`：

```powershell
node scripts/android-runtime/probe-device.mjs --adb "$env:ANDROID_SDK_ROOT/platform-tools/adb.exe" --install apps/android/app/build/outputs/apk/standard/debug/app-standard-debug.apk
```

默认探测 `com.eleckoi.app.dev` 标准开发包，使用系统 WebView 调试协议；GeckoView 需独立核对浏览器接入与真实页面。脚本只启动指定 Android 应用、读取其私有运行状态，并经 adb forward 核对认证、Linux ARM64 进程和当前产品 Remote。`--business-probe` 仅允许在聊天列表为空时运行：它建立独立的合成模型与对话，测试发送、取消、应用进程停止后的重启恢复，随后恢复原模型选择并清理自身测试项。测试期间请勿手动修改模型选择。电脑只通过 adb reverse 提供合成模型响应；Node、SQLite、Session 和业务 Host 必须在手机内运行。它不启动电脑 Host、不删除已有数据，也不清空应用。

开发包的选择框交互回归可用 `node scripts/android-runtime/probe-choice-prompts.mjs --serial <设备序列号> --variant standard`，兼容版改为 `--variant compat`。设备需解锁并保持亮屏；脚本使用开发包的本机预览入口加载独立合成页面，不启动产品 Host、不读取或改写聊天与配置。它检查网页选择请求、原生列表、返回的实际值、取消、禁用项、明暗主题、选项更新及页面撤销；结束后关闭开发包并清理自身端口与临时界面文件。结果保存在忽略的 `build/android-runtime/choice-probe/`。`--expect-missing` 用于确认未接入选择回调时的原始缺陷。

结果写在忽略的 `build/android-runtime/device-probe/`。设备缺失、状态不匹配、测试失败或清理失败都明确报错；尚未运行此脚本不能算作真机通过。WebView 的实际显示、触摸操作与启动图标仍须在手机上检查。

实际 APK 可用 `python scripts/android-runtime/check-apk.py apps/android/app/build/outputs/apk/standard/debug/app-standard-debug.apk --variant standard` 检查归档和原生库是否与当前清单一致，以及打包后的图像像素是否仍与 PC 一致；图像检查需要 Pillow。
