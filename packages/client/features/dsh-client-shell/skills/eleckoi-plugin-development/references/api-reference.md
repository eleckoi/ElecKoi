<!-- Generated from docs/plugins/api-reference.md; run pnpm generate:plugin-docs. -->

<!-- 此文件由 scripts/generate-plugin-developer-docs.mjs 生成，请勿手工编辑。 -->

# ElecKoi 插件开发接口总表

本表从桌面运行清单与各 bundle 的 `package.json.eleckoi.developerInterfaces` 生成。DSH 基准为 `0.4.0-alpha.1`，提交 `e018ed8b99eca2bef24dcd5299146e4e9ab002c4`。

当前共 **17 个 bundle、142 个开发接口**：90 个界面插槽、24 个服务、0 个事件、6 个贡献点、22 个 Remote 合同。

接口标题和说明用于插件中心展示；真实调用合同以对应类型导出和实现为准。完整参数、返回值和数据字段见 [Client 参考](api-client.md)、[Host 参考](api-host.md) 与 [Remote 调用声明](api-remote.md)。使用方法见 [界面插槽](ui-slots.md)、[服务接口](services.md) 与 [能力贡献](contributions.md)。

## 汇总

| Bundle | 界面插槽 | 服务 | 事件 | 贡献点 | Remote | 合计 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `@eleckoi/dsh-client-characters` | 24 | 1 | 0 | 0 | 0 | 25 |
| `@eleckoi/dsh-client-character-configuration` | 0 | 6 | 0 | 0 | 0 | 6 |
| `@eleckoi/dsh-client-conversations` | 1 | 1 | 0 | 0 | 0 | 2 |
| `@eleckoi/dsh-client-creator-studio` | 2 | 1 | 0 | 0 | 0 | 3 |
| `@eleckoi/dsh-client-display-preferences` | 0 | 1 | 0 | 0 | 0 | 1 |
| `@eleckoi/dsh-client-models` | 1 | 1 | 0 | 0 | 0 | 2 |
| `@eleckoi/dsh-client-persona` | 1 | 1 | 0 | 0 | 0 | 2 |
| `@eleckoi/dsh-client-presets` | 16 | 1 | 0 | 0 | 0 | 17 |
| `@eleckoi/dsh-client-web-search` | 0 | 1 | 0 | 0 | 0 | 1 |
| `@eleckoi/dsh-client-shell` | 12 | 1 | 0 | 4 | 0 | 17 |
| `@eleckoi/dsh-client-roleplay` | 33 | 4 | 0 | 0 | 0 | 37 |
| `@eleckoi/dsh-auto-illustration` | 0 | 1 | 0 | 0 | 0 | 1 |
| `@eleckoi/dsh-client-author` | 0 | 2 | 0 | 0 | 0 | 2 |
| `@eleckoi/dsh-client-html-resources` | 0 | 1 | 0 | 1 | 0 | 2 |
| `@eleckoi/dsh-product-api` | 0 | 0 | 0 | 0 | 22 | 22 |
| `@eleckoi/dsh-runtime` | 0 | 1 | 0 | 0 | 0 | 1 |
| `@eleckoi/dsh-web-search-tavily` | 0 | 0 | 0 | 1 | 0 | 1 |

## `@eleckoi/dsh-client-characters`

展示角色列表和资料，提供角色操作入口。

来源：`packages/client/features/dsh-client-characters/package.json`

| ID | 名称 | 类型 | 关系 | 模式 | 作用域 | 说明 | 公开成员/所属合同 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `eleckoi.character.editor.assets` | 角色素材库 | 界面插槽 | 提供 | `replace` | `root` | 包装或替换角色卡内的素材库。 | — |
| `eleckoi.character.editor.navigation` | 角色编辑器导航 | 界面插槽 | 提供 | `replace` | `root` | 包装或替换角色编辑器的分区导航。 | — |
| `eleckoi.character.editor.toolbar` | 角色编辑器工具栏 | 界面插槽 | 提供 | `replace` | `root` | 包装或替换角色编辑器顶部工具栏。 | — |
| `eleckoi.character.library.list` | 安卓角色库列表 | 界面插槽 | 提供 | `replace` | `root` | 包装或替换安卓角色库的瀑布流。 | — |
| `eleckoi.character.library.item` | 单张角色卡 | 界面插槽 | 提供 | `replace` | `root` | 包装或替换列表中的角色行或卡片。 | — |
| `eleckoi.character.library.search` | 角色搜索控件 | 界面插槽 | 提供 | `replace` | `root` | 扩展角色列表或管理器的搜索控件。 | — |
| `eleckoi.character.library.sort` | 角色排序控件 | 界面插槽 | 提供 | `replace` | `root` | 扩展原有角色排序菜单及触发按钮。 | — |
| `eleckoi.character.library.groups` | 角色分组 | 界面插槽 | 提供 | `replace` | `root` | 扩展角色列表及管理器的分组控件。 | — |
| `eleckoi.character.library.selection` | 角色批量工具栏 | 界面插槽 | 提供 | `replace` | `root` | 扩展选中多张角色卡时的操作控件。 | — |
| `eleckoi.character.library.menu.actions` | 角色库操作菜单 | 界面插槽 | 提供 | `append` | `root` | 向角色库的新建、导入、排序或批量操作菜单追加菜单项。 | — |
| `eleckoi.character.library.item.menu.actions` | 单张角色卡菜单 | 界面插槽 | 提供 | `append` | `root` | 向当前角色的操作菜单追加菜单项。 | — |
| `eleckoi.character.library.group.menu.actions` | 角色分组菜单 | 界面插槽 | 提供 | `append` | `root` | 向角色分组右键菜单追加菜单项。 | — |
| `eleckoiCharacters` | 角色目录服务 | 服务 | 提供 | `call` | `client` | 读取并维护角色目录，支持角色复制、分组、导入与导出操作。 | `getSnapshot`、`subscribe`、`refresh`、`create`、`duplicate`、`update`、`select`、`saveGroups`、`delete`、`prepareImport`、`commitImport`、`discardImport`、`exportCharacters` |
| `eleckoi.character.page.list` | 角色列表区域 | 界面插槽 | 提供 | `replace` | `root` | 包装或替换角色列表。 | — |
| `eleckoi.character.page.profile` | 角色资料区域 | 界面插槽 | 提供 | `replace` | `root` | 包装或替换角色资料展示。 | — |
| `eleckoi.character.editor.card` | 角色基础资料编辑 | 界面插槽 | 提供 | `replace` | `root` | 扩展角色名称、头像和基础资料编辑。 | — |
| `eleckoi.character.editor.cast` | 登场角色编辑 | 界面插槽 | 提供 | `replace` | `root` | 包装或替换角色卡的登场角色编辑区。 | — |
| `eleckoi.character.editor.openings` | 角色开场白编辑 | 界面插槽 | 提供 | `replace` | `root` | 扩展主开场白、备用开场白和变量版本绑定编辑。 | — |
| `eleckoi.character.editor.lore` | 设定库编辑 | 界面插槽 | 提供 | `replace` | `root` | 扩展角色设定库编辑。 | — |
| `eleckoi.character.editor.variables` | 变量编辑 | 界面插槽 | 提供 | `replace` | `root` | 扩展角色变量编辑。 | — |
| `eleckoi.character.editor.regex` | 正则编辑 | 界面插槽 | 提供 | `replace` | `root` | 扩展角色正则规则编辑。 | — |
| `eleckoi.character.editor.scripts` | 脚本库编辑 | 界面插槽 | 提供 | `replace` | `root` | 扩展角色配置中的全局、角色和当前预设脚本编辑。 | — |
| `eleckoi.character.editor.frontend` | 角色前端编辑 | 界面插槽 | 提供 | `replace` | `root` | 扩展角色配置中的前端文件项目导入、编辑、预览和启用。 | — |
| `eleckoi.character.editor.dynamic` | 分支设定编辑 | 界面插槽 | 提供 | `replace` | `root` | 扩展分支设定编辑。 | — |
| `eleckoi.character.manager` | 角色卡管理器 | 界面插槽 | 提供 | `replace` | `root` | 包装或替换角色卡导入、导出和批量管理界面。 | — |

## `@eleckoi/dsh-client-character-configuration`

读取、保存并更新设定库、变量、正则和分支设定。

来源：`packages/client/features/dsh-client-character-configuration/package.json`

| ID | 名称 | 类型 | 关系 | 模式 | 作用域 | 说明 | 公开成员/所属合同 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `eleckoiCharacterOpenings` | 角色开场白服务 | 服务 | 提供 | `call` | `client` | 读取、保存和订阅角色的多个独立开场白。 | `getSnapshot`、`subscribe`、`read`、`save` |
| `eleckoiGlobalSettingLibraries` | 全局设定库服务 | 服务 | 提供 | `call` | `client` | 独立读取、保存、启停和删除全局设定库，不参与角色版本。 | `getSnapshot`、`subscribe`、`read`、`save` |
| `eleckoiSettingLibraries` | 设定库服务 | 服务 | 提供 | `call` | `client` | 读取、保存和订阅角色设定库及对话设定。 | `getSnapshot`、`subscribe`、`read`、`readUntracked`、`save`、`saveViewState`、`getConversationSnapshot`、`readConversations`、`saveConversation`、`resetConversation`、`saveConversationVersion` |
| `eleckoiVariables` | 角色变量服务 | 服务 | 提供 | `call` | `client` | 读取、保存和订阅角色变量配置。 | `getSnapshot`、`subscribe`、`read`、`readUntracked`、`save`、`saveViewState` |
| `eleckoiScriptLibraries` | 脚本库服务 | 服务 | 提供 | `call-and-listen` | `client` | 按全局、角色和当前预设归属读取、保存与订阅正式脚本库。 | `getSnapshot`、`read`、`save`、`saveAll`、`subscribe`、`subscribeChanges`、`activePreset`、`canOpenDirectory`、`openDirectory` |
| `eleckoiRegexRules` | 角色正则服务 | 服务 | 提供 | `call` | `client` | 读取聊天运行组合，并通过明确归属的编辑服务只修改全局和当前角色或预设。 | `getSnapshot`、`subscribe`、`read`、`readUntracked`、`save`、`import`、`export`、`test`、`editor` |

## `@eleckoi/dsh-client-conversations`

管理聊天列表、历史消息和当前聊天状态。

来源：`packages/client/features/dsh-client-conversations/package.json`

| ID | 名称 | 类型 | 关系 | 模式 | 作用域 | 说明 | 公开成员/所属合同 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `eleckoiConversations` | 聊天记录服务 | 服务 | 提供 | `call` | `client` | 读取聊天列表、消息、轨迹和当前生成状态。 | `getSnapshot`、`subscribe`、`getDetailsSnapshot`、`getSessionReference`、`subscribeDetails`、`getStatsSnapshot`、`subscribeStats`、`getChatSnapshot`、`subscribeChat`、`getTimelineSnapshot`、`subscribeTimeline`、`getStreamSnapshot`、`readImage`、`peekImage`、`regenerateImage`、`subscribeStream`、`subscribeGeneration`、`getGenerationReply`、`refresh`、`create`、`open`、`pageOlder`、`observeRequestPreviews`、`readRequestPreview`、`openTimeline`、`closeTimeline`、`uploadFile`、`readInputDraft`、`writeInputDraft`、`submitInput`、`prepareNativeInput`、`send`、`regenerate`、`regenerateFromMessage`、`cancelRequest`、`cancelGeneration`、`readSelection`、`saveSelection`、`readModelSelection`、`readTrajectory`、`exportArchive`、`importArchive`、`revealFile`、`selectModel`、`readVariableConfiguration`、`selectVariableVersion`、`selectOpening`、`updateOpening`、`rememberSession`、`preferredSession`、`forgetSession`、`readAuthorState`、`replaceAuthorVariableState`、`editMessage`、`deleteMessagesFrom`、`delete`、`fork`、`getModelSelectionSnapshot`、`subscribeModelSelection` |
| `eleckoi.conversation.list` | 聊天列表 | 界面插槽 | 提供 | `replace` | `root` | 包装或替换聊天列表。 | — |

## `@eleckoi/dsh-client-creator-studio`

提供 AI 创作工作室会话、角色编辑能力与项目目录。

来源：`packages/client/features/dsh-client-creator-studio/package.json`

| ID | 名称 | 类型 | 关系 | 模式 | 作用域 | 说明 | 公开成员/所属合同 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `eleckoiCreatorStudio` | 创作项目服务 | 服务 | 提供 | `call` | `client` | 读取、创建、删除创作项目并订阅项目列表变化。 | `getSnapshot`、`subscribe`、`refresh`、`create`、`delete`、`selectDirectory` |
| `eleckoi.creator-studio.chat.user-actions` | 创作工作室用户消息操作 | 界面插槽 | 提供 | `extend` | `session` | 在用户消息复制按钮后补充操作，owner 携带正式用户消息和事件位置。 | — |
| `eleckoi.creator-studio.model.label` | 创作工作室模型标签 | 界面插槽 | 提供 | `replace` | `session` | 在工作室模型入口、当前模型及选项中复用官方模型名称与标签扩展。 | — |

## `@eleckoi/dsh-client-display-preferences`

通过 DSH Settings 保存 ElecKoi 的显示偏好。

来源：`packages/client/features/dsh-client-display-preferences/package.json`

| ID | 名称 | 类型 | 关系 | 模式 | 作用域 | 说明 | 公开成员/所属合同 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `eleckoiDisplayPreferences` | 显示偏好服务 | 服务 | 提供 | `call` | `client` | 读取和更新侧栏、会话列表与聊天显示偏好。 | `getSnapshot`、`subscribe`、`refresh`、`updateUi`、`setChatDisplay` |

## `@eleckoi/dsh-client-models`

通过 DSH Settings、Credentials 和 Remote 管理模型配置并提供模型选择。

来源：`packages/client/features/dsh-client-models/package.json`

| ID | 名称 | 类型 | 关系 | 模式 | 作用域 | 说明 | 公开成员/所属合同 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `eleckoi.model.page.list` | 模型配置列表 | 界面插槽 | 提供 | `replace` | `root` | 包装或替换模型配置页的目录，使用现有搜索、新建、选择和删除确认操作。 | — |
| `eleckoiModels` | 模型目录服务 | 服务 | 提供 | `call` | `client` | 读取模型目录、管理独立提供商配置和密钥，以及读取模型。 | `getSnapshot`、`subscribe`、`refresh`、`save`、`saveModelParameters`、`deleteConfig`、`discover`、`revealApiKey`、`sessionParameters`、`readSessionModelParameters`、`saveSessionModelParameters` |

## `@eleckoi/dsh-client-persona`

管理用户名称、头像和角色扮演身份。

来源：`packages/client/features/dsh-client-persona/package.json`

| ID | 名称 | 类型 | 关系 | 模式 | 作用域 | 说明 | 公开成员/所属合同 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `eleckoiPersona` | 用户资料服务 | 服务 | 提供 | `call` | `client` | 读取用户资料、订阅变化并主动刷新。 | `getSnapshot`、`subscribe`、`refresh`、`save` |
| `eleckoi.persona.editor` | 用户资料编辑 | 界面插槽 | 提供 | `replace` | `root` | 包装或替换用户资料编辑器。 | — |

## `@eleckoi/dsh-client-presets`

管理预设内容、提示词、工具策略和正则。

来源：`packages/client/features/dsh-client-presets/package.json`

| ID | 名称 | 类型 | 关系 | 模式 | 作用域 | 说明 | 公开成员/所属合同 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `eleckoi.preset.page.list` | 预设列表 | 界面插槽 | 提供 | `replace` | `root` | 包装或替换主预设页的列表或安卓预设库的卡片区。 | — |
| `eleckoi.preset.page.preview` | 预设预览 | 界面插槽 | 提供 | `replace` | `root` | 包装或替换 PC 主预设页的预设预览。 | — |
| `eleckoi.preset.library.item` | 单项预设卡 | 界面插槽 | 提供 | `replace` | `root` | 包装或替换列表中的预设行或卡片。 | — |
| `eleckoi.preset.library.search` | 预设搜索控件 | 界面插槽 | 提供 | `replace` | `root` | 扩展主预设页或管理器的搜索控件。 | — |
| `eleckoi.preset.library.groups` | 预设分组 | 界面插槽 | 提供 | `replace` | `root` | 扩展预设列表及管理器的分组控件。 | — |
| `eleckoi.preset.library.selection` | 预设批量工具栏 | 界面插槽 | 提供 | `replace` | `root` | 扩展选中多项预设时的操作控件。 | — |
| `eleckoi.preset.library.menu.actions` | 预设库操作菜单 | 界面插槽 | 提供 | `append` | `root` | 向新建、导入、导出或批量操作菜单追加菜单项。 | — |
| `eleckoi.preset.library.item.menu.actions` | 单项预设菜单 | 界面插槽 | 提供 | `append` | `root` | 向当前预设的操作菜单追加菜单项。 | — |
| `eleckoi.preset.library.group.menu.actions` | 预设分组菜单 | 界面插槽 | 提供 | `append` | `root` | 向预设管理器的分组菜单追加菜单项。 | — |
| `eleckoiPresets` | Agent 预设服务 | 服务 | 提供 | `call` | `client` | 读取预设目录与详情，并通过正式数据入口保存预设。 | `getSnapshot`、`subscribe`、`getDetailSnapshot`、`subscribeDetail`、`read`、`save`、`create`、`duplicate`、`import`、`export`、`setActive`、`createGroup`、`renameGroup`、`reorderGroups`、`assignGroup`、`assignGroups`、`deleteGroup`、`delete`、`refresh` |
| `eleckoi.preset.editor.profile` | 预设基础资料 | 界面插槽 | 提供 | `replace` | `root` | 扩展预设名称、分组和基础资料编辑。 | — |
| `eleckoi.preset.editor.introduction` | 预设说明 | 界面插槽 | 提供 | `replace` | `root` | 扩展预设说明和开场内容编辑。 | — |
| `eleckoi.preset.editor.prompts` | 提示词编辑 | 界面插槽 | 提供 | `replace` | `root` | 扩展预设提示词编辑。 | — |
| `eleckoi.preset.editor.tools` | 工具配置 | 界面插槽 | 提供 | `replace` | `root` | 扩展预设工具策略编辑。 | — |
| `eleckoi.preset.editor.regex` | 预设正则 | 界面插槽 | 提供 | `replace` | `root` | 扩展预设正则规则编辑。 | — |
| `eleckoi.preset.manager` | 预设管理器 | 界面插槽 | 提供 | `replace` | `root` | 包装或替换预设导入、导出和批量管理界面。 | — |
| `eleckoi.preset.editor.scripts` | 预设原生脚本编辑区 | 界面插槽 | 提供 | `replace` | `root` | 替换或扩展独立配置入口。 | — |

## `@eleckoi/dsh-client-web-search`

通过 DSH Settings、Credentials 与 Remote 管理联网搜索配置。

来源：`packages/client/features/dsh-client-web-search/package.json`

| ID | 名称 | 类型 | 关系 | 模式 | 作用域 | 说明 | 公开成员/所属合同 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `eleckoiWebSearch` | 联网搜索设置服务 | 服务 | 提供 | `call` | `client` | 选择官方搜索与抓取方式，跳转官方网页搜索插件设置，并管理 Tavily 配置和凭据。 | `getSnapshot`、`subscribe`、`refresh`、`update`、`saveAndTest`、`test`、`removeKey`、`openPluginSettings` |

## `@eleckoi/dsh-client-shell`

提供主窗口、导航、设置和插件中心。

来源：`packages/client/features/dsh-client-shell/package.json`

| ID | 名称 | 类型 | 关系 | 模式 | 作用域 | 说明 | 公开成员/所属合同 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `eleckoi.plugin.page.list` | 插件列表 | 界面插槽 | 提供 | `replace` | `root` | 包装或替换 PC 插件中心的左侧目录，使用现有搜索、打开详情和添加插件操作。 | — |
| `eleckoi.shell.window` | 窗口呈现 | 界面插槽 | 提供 | `replace` | `root` | 按运行平台呈现产品页面；owner.nativeFrame 保留官方布局根、控制器及原有插槽。 | — |
| `eleckoi.shell.plugin-window` | 插件独立窗口 | 界面插槽 | 提供 | `register` | `root` | 和同一插件的 sidebar.panellist 同 ID 注册，显示在桌面最左栏，点击打开由插件提供内容的独立窗口。 | — |
| `layout` | 桌面布局服务 | 服务 | 提供 | `call` | `client` | 通过同版本官方 LayoutController 切换主面板、导航及侧栏，不提供平行布局服务。 | `selectPanel`、`beginNavigation`、`toggleSidebar`、`openRightbar`、`closeRightbar` |
| `sidebar.brand.mark` | 品牌图标 | 贡献点 | 接入 | `replace` | `root` | 向官方侧边栏提供品牌图标。 | 所属：`@deepseek-ai/dsh-client-ui-sidebar` |
| `sidebar.brand.name` | 品牌名称 | 贡献点 | 接入 | `replace` | `root` | 向官方侧边栏提供品牌名称。 | 所属：`@deepseek-ai/dsh-client-ui-sidebar` |
| `sidebar.panellist` | 导航入口 | 贡献点 | 接入 | `append` | `root` | 向侧边栏增加主导航入口。 | 所属：`@deepseek-ai/dsh-client-ui-sidebar` |
| `sidebar.panellist.actions` | 侧栏更多菜单 | 贡献点 | 接入 | `append` | `root` | 向侧栏更多菜单贡献操作，使用菜单提供的面板列表、打开和固定回调。 | 所属：`@deepseek-ai/dsh-client-ui-sidebar` |
| `sidebar` | 侧边栏 | 界面插槽 | 提供 | `replace` | `root` | 替换桌面侧边栏。 | — |
| `main` | 主面板 | 界面插槽 | 提供 | `register` | `root` | 按面板键注册桌面主页面。 | — |
| `rightbar` | 右侧面板 | 界面插槽 | 提供 | `replace` | `root` | 提供桌面右侧面板。 | — |
| `shell.bottom` | 窗口底部区域 | 界面插槽 | 提供 | `append` | `root` | 由官方 AppFrame 承载窗口底部内容，保留原始插槽作用域和生命周期。 | — |
| `shell.overlay` | 全局浮层 | 界面插槽 | 提供 | `append` | `root` | 在桌面界面上方增加浮层。 | — |
| `shell.leading` | 窗口前置区域 | 界面插槽 | 提供 | `replace` | `root` | 提供桌面窗口前置内容。 | — |
| `settings.section` | 设置分区 | 界面插槽 | 提供 | `append` | `root` | 向设置页增加分区。 | — |
| `eleckoi.roleplay` | 角色聊天页面 | 界面插槽 | 提供 | `replace` | `root` | 包装或替换角色聊天页面。 | — |
| `eleckoi.creator-studio.conversation` | AI 创作工作室对话 | 界面插槽 | 提供 | `replace` | `root` | 以独立工作室会话呈现官方对话和工具流程。 | — |

## `@eleckoi/dsh-client-roleplay`

提供角色聊天界面，并将角色配置接入 DSH 对话运行。

来源：`packages/client/features/dsh-client-roleplay/package.json`

| ID | 名称 | 类型 | 关系 | 模式 | 作用域 | 说明 | 公开成员/所属合同 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `eleckoi.roleplay.background` | 角色对话背景 | 界面插槽 | 提供 | `replace` | `session` | 在原生会话内部贡献背景显示，不替换布局、滚动或输入。 | — |
| `eleckoi.roleplay.header.menu` | 角色对话操作菜单 | 界面插槽 | 提供 | `append` | `session` | 在底部三横线菜单第二层「更多」中追加操作。 | — |
| `eleckoi.roleplay.conversation.input.menu.actions` | 角色对话底部主菜单 | 界面插槽 | 提供 | `append` | `session` | 在底部三横线菜单第一层的「更多」之前添加操作。 | — |
| `eleckoi.roleplay.chat` | 角色对话视图 | 界面插槽 | 提供 | `replace` | `session` | 以官方 ChatView 承接角色消息座位、历史分页、导航与阅读位置。 | — |
| `eleckoi.roleplay.chat.node` | 角色对话节点 | 界面插槽 | 提供 | `replace` | `session` | 按正式 ChatNodeKind 替换角色对话的节点呈现。 | — |
| `eleckoi.roleplay.chat.images` | 角色对话图片 | 界面插槽 | 提供 | `replace` | `session` | 呈现角色对话中使用正式授权加载器读取的消息图片。 | — |
| `eleckoi.roleplay.chat.before` | 角色对话开场区域 | 界面插槽 | 提供 | `replace` | `session` | 呈现 Session 消息之前的产品开场内容，不创建 Session 事件。 | — |
| `eleckoi.roleplay.chat.pending-input` | 角色对话发送回显 | 界面插槽 | 提供 | `replace` | `session` | 呈现官方等待正式 Session 消息接替的输入回显。 | — |
| `eleckoi.roleplay.message.content` | 消息正文 | 界面插槽 | 提供 | `replace` | `session` | 包装或替换角色聊天消息正文。 | — |
| `eleckoi.roleplay.message.editor` | 消息编辑器 | 界面插槽 | 提供 | `replace` | `session` | 替换点击铅笔打开的角色消息编辑区，使用现有草稿、保存与取消操作。 | — |
| `eleckoi.roleplay.message.actions` | 消息操作 | 界面插槽 | 提供 | `append` | `session` | 在消息旁增加操作。 | — |
| `eleckoi.roleplay.message.after` | 消息下方 | 界面插槽 | 提供 | `append` | `session` | 在消息下方增加内容。 | — |
| `eleckoi.roleplay.conversation.header.corner` | 对话标题栏角落 | 界面插槽 | 提供 | `replace` | `session` | 在新建对话按钮右侧承接官方会话标题栏角落控件。 | — |
| `eleckoi.roleplay.conversation.composer.bar` | 整体输入框 | 界面插槽 | 提供 | `replace` | `session-maybe` | 替换当前官方输入框，可读取扮演菜单、模型选择器和统计区的装配参数。 | — |
| `eleckoi.roleplay.conversation.composer` | 输入区临时接管 | 界面插槽 | 提供 | `replace` | `session` | 按当前会话的审批或计划等状态临时接管输入区，释放后恢复原输入框。 | — |
| `eleckoi.roleplay.conversation.input.left` | 输入框左侧 | 界面插槽 | 提供 | `append` | `session` | 在当前官方输入框的左侧工具区追加控件。 | — |
| `eleckoi.roleplay.conversation.input.right` | 输入框右侧 | 界面插槽 | 提供 | `append` | `session` | 在当前官方输入框的模型选择器附近追加控件。 | — |
| `eleckoi.roleplay.conversation.input.overlay` | 输入框浮层 | 界面插槽 | 提供 | `append` | `session` | 在当前官方输入框内追加浮层。 | — |
| `eleckoi.roleplay.conversation.input.dock` | 输入框上方 | 界面插槽 | 提供 | `append` | `session` | 在输入框上方追加内容，并读取当前会话和输入状态。 | — |
| `eleckoi.roleplay.conversation.input.attachments` | 附件展示 | 界面插槽 | 提供 | `replace` | `session-maybe` | 替换原生文件和图片附件的展示，继续使用官方添加、移除和上传重试操作。 | — |
| `eleckoi.roleplay.conversation.input.permission` | 权限控件 | 界面插槽 | 提供 | `replace` | `session` | 替换输入框中的权限控件。 | — |
| `eleckoi.roleplay.conversation.input.plan` | 计划控件 | 界面插槽 | 提供 | `replace` | `session` | 替换输入框中的计划模式控件。 | — |
| `eleckoi.roleplay.conversation.input.model` | 输入框皮肤模型位 | 界面插槽 | 提供 | `replace` | `session` | 供输入框皮肤调用的模型控件位置；默认输入框使用 ElecKoi 模型选择器。 | — |
| `eleckoi.roleplay.conversation.input.model.label` | 模型名称与标签 | 界面插槽 | 提供 | `replace` | `session` | 在模型入口、当前模型及选项中复用官方模型名称扩展，只显示名称与标签。 | — |
| `eleckoi.roleplay.conversation.input.activity` | 输入框活动区 | 界面插槽 | 提供 | `replace` | `session` | 替换输入框右侧活动区，展开时占用工具栏空间。 | — |
| `eleckoi.roleplay.conversation.composer.dock` | 输入框下方 | 界面插槽 | 提供 | `append` | `session` | 在输入框下方的产品统计区域追加内容；默认官方统计不重复显示。 | — |
| `eleckoi.roleplay.conversation.approval.detail` | 审批详情 | 界面插槽 | 提供 | `replace` | `session` | 在输入区被审批组件接管时替换审批详情。 | — |
| `eleckoi.roleplay.conversation.plan-review.actions` | 计划审核操作 | 界面插槽 | 提供 | `append` | `session` | 在输入区被计划审核组件接管时追加操作。 | — |
| `eleckoi.roleplay.trajectory.images` | 轨迹图片预览 | 界面插槽 | 提供 | `replace` | `session` | 提供轨迹详情中的图片预览。 | — |
| `eleckoi.roleplay.trajectory` | 角色聊天轨迹 | 界面插槽 | 提供 | `replace` | `session` | 替换角色聊天轨迹视图，读取正式 Session 轨迹。 | — |
| `eleckoi.roleplay.chat.frontend` | 角色聊天前端 | 界面插槽 | 提供 | `replace` | `session` | 包装角色前端或默认聊天内容区，不替换现有输入框和会话操作。 | — |
| `eleckoiModelRequestTransforms` | 角色请求消息处理 | 服务 | 提供 | `register` | `host` | 注册有序的 Host 消息处理器，接收即将发送的主 Agent 与子 Agent 的完整消息列表。 | `register` |
| `eleckoiSettingSelectionTransforms` | 角色设定候选筛选 | 服务 | 提供 | `register` | `host` | 注册按顺序处理的设定筛选，直插、必读、关键词和工具读取共用结果。 | `register` |
| `eleckoiRoleplayReplyTransforms` | 角色回复保存前处理 | 服务 | 提供 | `register` | `host` | 注册按顺序处理的角色正文处理器，在会话保存前处理原生回复和回复工具正文。 | `register` |
| `eleckoiRequestPreviews` | 运行期间请求预览 | 服务 | 提供 | `call` | `host` | 在实际发送位置捕获请求，运行期间共用未变化的消息内容；不写入日志、数据库或投影缓存。 | `capture`、`list`、`read`、`stream`、`forget`、`close` |
| `eleckoi.roleplay.chat.flow` | 角色聊天正文流程 | 界面插槽 | 提供 | `replace` | `session` | 角色聊天正文流程，复用官方会话渲染入口。 | — |
| `eleckoi.roleplay.chat.user.images` | 角色聊天用户图片 | 界面插槽 | 提供 | `replace` | `session` | 角色聊天用户图片，复用官方会话渲染入口。 | — |

## `@eleckoi/dsh-auto-illustration`

通过回复中的分镜指令自动生成剧情配图，不向 Agent 注册工具。

来源：`packages/client/features/dsh-auto-illustration/package.json`

| ID | 名称 | 类型 | 关系 | 模式 | 作用域 | 说明 | 公开成员/所属合同 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `eleckoiAutoIllustration` | 角色自动配图 | 服务 | 提供 | `call` | `host` | 由独立插件贡献配图提示词并处理分镜生成与重画，不注册 AI 工具。 | `instructions`、`regenerateImage` |

## `@eleckoi/dsh-client-author`

来源：`packages/client/features/dsh-client-author/package.json`

| ID | 名称 | 类型 | 关系 | 模式 | 作用域 | 说明 | 公开成员/所属合同 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `eleckoiAuthorRuntime` | 原生作者运行环境 | 服务 | 提供 | `call` | `client` | 启动正式脚本库中的原生程序，执行变量规则和发送前消息处理，并绑定当前聊天的作者页面与输入框。 | `getSnapshot`、`subscribe`、`getUiSnapshot`、`subscribeUi`、`invokeButton`、`dismissPanel`、`mountScriptPanelDocument`、`registerChatUi`、`mountDocument`、`mountProjectDocument` |
| `eleckoiFrontendProjects` | 原生前端项目 | 服务 | 提供 | `call` | `client` | 通过正式 Remote 管理应用和角色文件项目及角色资产，按明确归属订阅目录，不缓存媒体正文。 | `watch`、`watchAssets` |

## `@eleckoi/dsh-client-html-resources`

ElecKoi HTML 页面使用的同源浏览器库和静态资源。

来源：`packages/client/features/dsh-client-html-resources/package.json`

| ID | 名称 | 类型 | 关系 | 模式 | 作用域 | 说明 | 公开成员/所属合同 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `eleckoiHtmlResources` | HTML 显示资源 | 服务 | 提供 | `call-and-listen` | `client` | 提供应用内 HTML 浏览器库的资源地址和就绪状态。 | `getSnapshot`、`subscribe` |
| `eleckoiHtmlAssets` | HTML 静态资源 | 贡献点 | 接入 | `serve-assets` | `host` | 通过正式 Web Server 注册同源浏览器库、字体、样式和文档解析资源。 | 所属：`webServer` |

## `@eleckoi/dsh-product-api`

ElecKoi 产品能力的 DSH Host Remote 接口。

来源：`packages/host/product-api/package.json`

| ID | 名称 | 类型 | 关系 | 模式 | 作用域 | 说明 | 公开成员/所属合同 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `eleckoiCharacterAssets` | 角色资产库 | Remote 合同 | 提供 | `call-and-listen` | `host` | 按明确角色上传和管理图片、视频、音频及模型，订阅目录修订；二进制文件由当前 Host 资源路由读取。 | `list`、`canReveal`、`reveal`、`beginUpload`、`appendUpload`、`finishUpload`、`cancelUpload`、`rename`、`duplicate`、`delete`、`createFolder`、`renameFolder`、`move`、`changes` |
| `eleckoiAuthorFrontends` | 原生作者前端项目 | Remote 合同 | 提供 | `call-and-listen` | `host` | 按明确应用或角色归属管理文件项目、资源、选择与清单，监听不含源码正文的修改通知。 | `workspace`、`importProject`、`select`、`delete`、`readFile`、`writeFile`、`exportProject`、`setMessageRenderer`、`updateProject`、`replaceFiles`、`restoreDefault`、`changes` |
| `eleckoiAuthorScripts` | 原生作者脚本运行 | Remote 合同 | 提供 | `call-and-listen` | `host` | 读取当前聊天启用的原生脚本，通过运行页面的双向流执行变量规则和发送前消息处理。 | `read`、`connect`、`getSettings`、`setSettings` |
| `eleckoiAuthorVariables` | 原生作者变量 | Remote 合同 | 提供 | `call` | `host` | 读取原生聊天变量与配置，将 SDK 修改交给同一作者规则处理流程，并在成功后保存和发布消息变更。 | `getState`、`getConfig`、`setState`、`merge`、`applyPatch`、`reset` |
| `eleckoiSystem` | 桌面运行状态 | Remote 合同 | 提供 | `call` | `host` | 读取当前 ElecKoi DSH Host 的架构版本与 Remote 协议状态。 | `status`、`localConnection` |
| `eleckoiCharactersRemote` | 角色数据 | Remote 合同 | 提供 | `call` | `host` | 通过 DSH Host 读取和维护角色、分组及角色卡复制、导入导出。 | `list`、`create`、`duplicate`、`update`、`select`、`saveGroups`、`delete`、`export`、`prepareImport`、`commitImport`、`discardImport` |
| `eleckoiCharacterChangesRemote` | 角色数据变更通知 | Remote 合同 | 提供 | `listen` | `host` | 通过 DSH Remote stream 通知角色、分组和当前角色发生变化。 | `changes` |
| `eleckoiPersonaRemote` | 用户资料数据 | Remote 合同 | 提供 | `call` | `host` | 通过 DSH Host 读取并保存用户名称与头像资料。 | `read`、`save` |
| `eleckoiPersonaChangesRemote` | 用户资料变更通知 | Remote 合同 | 提供 | `listen` | `host` | 通过 DSH Remote stream 通知用户资料发生变化。 | `changes` |
| `eleckoiCharacterConfiguration` | 角色配置数据 | Remote 合同 | 提供 | `call` | `host` | 通过 DSH Host 读取和保存设定库、变量、正则、脚本库。 | `readCharacterOpenings`、`saveCharacterOpenings`、`readSettingLibrary`、`replaceSettingLibraryContent`、`updateSettingLibraryEntries`、`importSettingLibrary`、`saveSettingLibrary`、`saveSettingLibraryViewState`、`readConversationSettingLibraries`、`saveConversationSettingLibrary`、`resetConversationSettingLibrary`、`saveConversationSettingLibraryVersion`、`readVariableConfig`、`saveVariableConfig`、`saveVariableConfigViewState`、`readRegexRules`、`saveRegexRules`、`importRegexRules`、`exportRegexRules`、`testRegexRule`、`readScriptLibrary`、`readScriptWorkspace`、`canOpenScriptDirectory`、`openScriptDirectory`、`saveScriptLibrary`、`saveScriptLibraries`、`readRegexEditor`、`saveRegexEditor`、`importRegexEditor`、`exportRegexEditor`、`readEditorLibraryVersions`、`saveEditorLibraries`、`readGlobalSettingLibraries`、`saveGlobalSettingLibraries` |
| `eleckoiCharacterConfigurationChanges` | 角色配置变更通知 | Remote 合同 | 提供 | `listen` | `host` | 通过 DSH Remote stream 通知设定库、变量、正则、脚本库和 Agent 预设变化。 | `changes` |
| `eleckoiAgentPresetsRemote` | Agent 预设数据 | Remote 合同 | 提供 | `call` | `host` | 通过 DSH Host 管理 Agent 预设、分组及导入导出。 | `catalog`、`read`、`save`、`updateEntries`、`create`、`duplicate`、`import`、`export`、`setActive`、`createGroup`、`renameGroup`、`reorderGroups`、`assignGroup`、`assignGroups`、`deleteGroup`、`delete` |
| `eleckoiCreatorStudioRemote` | 创作项目数据 | Remote 合同 | 提供 | `call` | `host` | 通过 DSH Host 读取、创建和删除创作工作室项目。 | `list`、`create`、`delete` |
| `eleckoiCreatorStudioChangesRemote` | 创作项目变更通知 | Remote 合同 | 提供 | `listen` | `host` | 通过 DSH Remote stream 通知创作项目目录发生变化。 | `changes` |
| `eleckoiDisplayPreferencesRemote` | 显示偏好配置 | Remote 合同 | 提供 | `call` | `host` | 通过 DSH Host 读取和保存显示偏好，并将本地壁纸写入媒体库。 | `read`、`updateUi`、`setChatDisplay` |
| `eleckoiConversationModelsRemote` | 会话模型与参数 | Remote 合同 | 提供 | `call` | `host` | 读取和选择当前会话模型，并保存会话生成参数；空聊天编号只读取或设置新会话默认模型。 | `current`、`select`、`parameters`、`saveParameters` |
| `eleckoiConversationsRemote` | 聊天记录目录 | Remote 合同 | 提供 | `call` | `host` | 通过 DSH Host 读取聊天目录与角色关联元数据；消息正文、分页和运行状态由 DSH Session 协议提供。 | `list`、`details`、`requestPreview`、`projectDisplay`、`readGeneratedImage`、`regenerateImage`、`variableTimeline`、`variableConfiguration`、`selectVariableVersion`、`authorState`、`replaceVariableState`、`exportArchive`、`importArchive`、`revealFile`、`create`、`delete`、`rename`、`fork`、`preparePrompt`、`waitForGeneration`、`editMessage`、`deleteMessagesFrom`、`regenerateMessage`、`selectOpening`、`updateOpening`、`startRegeneration` |
| `eleckoiConversationChangesRemote` | 聊天变更通知 | Remote 合同 | 提供 | `listen` | `host` | 通过 DSH Remote stream 通知聊天目录和消息投影发生变化；消息正文仍由 DSH Session 协议读取。 | `changes` |
| `eleckoiRequestPreviewsRemote` | 运行期间请求目录 | Remote 合同 | 提供 | `listen` | `host` | 订阅本次 Host 运行期间实际发起的请求；目录不含请求正文，关闭后不恢复。 | `requestPreviews` |
| `eleckoiWebSearchRemote` | 联网搜索配置 | Remote 合同 | 提供 | `call` | `host` | 通过 DSH Host 选择官方搜索与网页抓取提供商，测试 Tavily；DeepSeek 配置由官方插件页面管理。 | `selection`、`select`、`testTavily`、`fetchSelection`、`selectFetch` |
| `eleckoiModelsRemote` | 模型目录与密钥 | Remote 合同 | 提供 | `call` | `host` | 读取官方模型目录和用户主动查看的密钥，不创建聊天或 Session。 | `discoverModels`、`revealApiKey` |
| `eleckoiCreatorStudioSessionsRemote` | AI 创作工作室会话 | Remote 合同 | 提供 | `call` | `host` | 创建、恢复工作室对话并选择角色编辑目标。Android Host 还装配了当前会话的工作区文件操作。 | `list`、`create`、`open`、`selectCharacter`、`rename`、`pin`、`delete`、`messages`、`deleteMessagesFrom`、`editUserMessage`、`regenerate`、`listWorkspaceFiles`、`editWorkspaceFiles`、`importWorkspaceFile`、`exportWorkspaceFiles` |

## `@eleckoi/dsh-runtime`

通过正式会话日志修改消息、回退轮次和重新生成。

来源：`packages/host/runtime/package.json`

| ID | 名称 | 类型 | 关系 | 模式 | 作用域 | 说明 | 公开成员/所属合同 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `eleckoiSessionEditor` | 消息编辑服务 | 服务 | 提供 | `call` | `host` | 通过正式 DSH 会话日志修改消息并回退轮次。 | `editMessage`、`deleteMessagesFrom`、`rewind`、`importTranscript` |

## `@eleckoi/dsh-web-search-tavily`

ElecKoi Tavily search provider for the DSH web capability

来源：`packages/host/web-search-tavily/package.json`

| ID | 名称 | 类型 | 关系 | 模式 | 作用域 | 说明 | 公开成员/所属合同 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `dsh.web.search-provider:tavily` | Tavily 搜索提供器 | 贡献点 | 接入 | `register` | `host` | 向 DSH Web 注册 Tavily 联网搜索实现。 | `registerSearchProvider` |

## Android 专用装配

Android 组合清单为 `apps/android-host/src/androidPluginBundleManifest.json`。共享 bundle 使用上述相同合同，下列专用 bundle 不进入桌面运行组合。

| Bundle | ID | 类型 | 关系 | 所属合同 |
| --- | --- | --- | --- | --- |
| `@eleckoi/dsh-client-mobile` | `plugins.header.leading` | 界面插槽 | 接入 | `@deepseek-ai/dsh-client-ui-plugin-manager` |
| `@eleckoi/dsh-client-mobile` | `eleckoi.shell.window` | 界面插槽 | 接入 | `@eleckoi/dsh-client-shell` |
| `@eleckoi/dsh-client-mobile` | `main` | 界面插槽 | 接入 | `@eleckoi/dsh-client-shell` |
| `@eleckoi/dsh-client-mobile` | `conversation.header.leading` | 界面插槽 | 接入 | `@deepseek-ai/dsh-client-ui-conversation` |

## 完整性规则

- 桌面清单中的每个 ElecKoi bundle 必须声明 `eleckoi.developerInterfaces`。
- 接口 ID 在整个桌面组合内必须唯一。
- manifest 变化后必须运行 `pnpm generate:plugin-docs` 更新本表。
- `pnpm check:plugin-docs` 与 `pnpm build` 会拒绝过期或不完整的总表。
