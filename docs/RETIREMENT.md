# 过渡代码待退役清单

这里登记仍在运行的一次性整理、旧历史与文件兼容、临时适配。SQLite 按 `user_version` 执行的正式步骤见[数据库迁移链](DATABASE.md#迁移链)，其移除条件见[数据库升级代码的清理条件](DATABASE.md#升级代码的清理条件)。

新增或修改条目时，同时在源码入口写明 `RETIRE WHEN:`。调整旧版支持范围或升级依赖时按条核对。能否删除取决于仍支持的升级、备份恢复、导入或回退路径。本机已经升到当前版本只说明本机状态。

- [启动、打开或保存时的一次性整理](#启动打开或保存时的一次性整理)
- [读取旧会话时的兼容](#读取旧会话时的兼容)
- [旧文件导入和其他读取兼容](#旧文件导入和其他读取兼容)
- [临时接口与平台适配](#临时接口与平台适配)
- [依赖补丁](#依赖补丁)

## 启动、打开或保存时的一次性整理

### 安卓凭据空锁

- [安卓 Host 启动入口](../apps/android-host/src/androidCredentialLock.ts) 在加载插件前独占应用私有 home。DSH 0.4.0-rc.2 独占创建锁后、写入进程号前中断会留下空文件，官方接管要求完整的进程号。只移除复查仍是同一份的零字节普通单链接锁，不读取凭据，不改有内容的锁。
- **退役条件**　锁定的 DSH 可直接恢复旧空锁，并通过并发写入保护及中断后冷启动回归。一起删除本模块、nodePluginHost 调用、android-credential-lock 专项测试和 probe-host 冷启动空锁夹具。

### 数据库打开时的额外整理

- **[开发 v2、v6 同版本整理](../packages/host/product-data/src/storage/sqlite/installSchema.ts)**
  - **退役条件**　分别停止支持对应开发基线直接升级。
  - **清理范围**　对应整理函数、专用入口和 fixture；v2 共享整理函数仍被 `0002` 使用时继续保留。

- **[旧开发 v9/v10、v12/v13/v14 整理与正则列补齐](../packages/host/product-data/src/storage/sqlite/installSchema.ts)**
  - **退役条件**　分别停止支持带生成结果废表的开发 v9/v10、缺正则整体开关的开发 v12、带旧状态表的开发 v12/v13/v14，以及缺 `optionsJson` 列的结构；各来源独立判断。
  - **清理范围**　删除对应分支、专用旧 SQL／校验参数和用例。正则列补齐随其启动调用及缺列校验宽容分支一起删除；保留当前 SQL、当前完整性校验和仍受支持的正式升级链。

- **[自动插画配置 v4/v5 → v6](../packages/host/product-data/src/domain/agentPresets/autoIllustrationUpgrade.ts)、[数据库打开入口](../packages/host/product-data/src/domain/agentPresets/prepareAgentPresetStorage.ts)、[导入入口](../packages/host/product-data/src/domain/agentPresets/AgentPresetImportCodec.ts)**
  - **退役条件**　受支持的存量预设、保存版本和导入文件均不再携带旧工具组自有的插画配置；存储升级与导入兼容分别确认。
  - **清理范围**　删除 `upgradeIllustrationConfiguration` 及启动调用、`illustrationFromPortable` 的旧分支、共用升级函数和各自专用回归；保留当前插件插画配置及其他预设读写。

- **[内置扮演预设旧名](../packages/host/product-data/src/domain/agentPresets/prepareAgentPresetStorage.ts)**
  - **退役条件**　支持的安装和恢复来源都已改用当前默认名，或用户自行改过名。
  - **清理范围**　数据库打开时仅将固定 ID 下的旧默认名更新为「默认扮演预设」。删除旧名更新语句和专项测试，保留当前默认名称和用户自定义名称。

- **[旧预设必需提示词补齐](../packages/host/product-data/src/domain/agentPresets/prepareAgentPresetStorage.ts)**
  - 打开数据库时，使用同一份设置快照检查当前预设及保存版本。
  - **退役条件**　所有受支持的数据库及备份都已有当前必需条目和位置，且无需再写回旧「默认位置」。
  - **清理范围**　删除 `ensureRequiredEntries`、启动时传给扫描的读取函数及补齐专项测试，保留默认种子、当前校验与旧文件导入规则。

- **[隐藏工具调用过程搬迁](../packages/host/product-data/src/storage/sqlite/migrations/hiddenToolTimelineFiles.ts)**
  - **退役条件**　正式停止支持仍在 SQLite 保存这条正文、开关或位置的安装及旧库恢复来源。
  - **清理范围**　设置文件尚未完成搬迁时，将每个角色预设及保存版本的位置转入文件，并清除库中旧字段。删除 `prepareHiddenToolTimelineFiles`、数据库打开阶段调用、向设置文件事务传入搬迁结果的参数及专项测试。改由设置文件读取启动快照，保留两个文件的正常读写及随包位置更新。

- **[默认创作预设的启动补替换](../packages/host/product-data/src/domain/agentPresets/defaultCreatorPresetUpgrade.ts)**
  - 数据库已跑过旧 v14 升级，但固定 ID 的默认创作预设尚未完成替换时，打开数据库会补做。完成标记 `builtin_creator_workspace_upgrade=1` 与替换在同一事务提交，失败可重试，成功后不会再次覆盖用户编辑。标记不随预设导出。脚本和正则的独立命名配置同步清除，磁盘源码和头像文件保留。
  - **退役条件**　停止支持仍未完成替换的安装直升和备份恢复。
  - **清理范围**　删除启动调用、完成标记、专用的替换代码和专项回归。正常新建使用的默认内容工厂继续使用。与 SQLite 的 0014 共用的逻辑保留到[正式升级步骤](DATABASE.md#v13-到-v14默认创作能力)也退役。

- **[旧名册头像补迁移](../packages/host/product-data/src/domain/personas/legacyCharacterCast.ts)**
  - Host 打开库后为仍待整理的旧名册按摘要复制头像，续跑不会重复创建资产。旧聊天和封面媒体继续按各自的合同保留。
  - **退役条件**　停止支持 v19 及更早库直接升级，且所有仍支持的数据库中 `pendingLegacyMedia` 均为 0。
  - **清理范围**　和 [0020 数据库升级](DATABASE.md#升级代码的清理条件)协调删除 Host 补迁移调用、v19 专项回归，并通过后续 schema 版本移除标记列。共用头像辅助须等旧卡导入也退役。

### 设置与插件配置

- **[消息页旧会话隐藏标记](../packages/host/product-data/src/domain/conversations/hiddenMessageEntries.ts)**
  - 在 Host 读取或保存 `eleckoi-display-preferences.ui` 时，把旧 `hidden_chat_ids` 按聊天目录里的角色 ID 转为 `hidden_message_character_ids`。找不到角色归属的标记直接丢弃，已有的新字段优先。下次界面偏好保存成功后，旧字段从 DSH settings 消失。只更新消息页角色入口的显示偏好。
  - **退役条件**　停止支持可能带该旧字段的安装直接升级与备份恢复后。
  - **清理范围**　删除转换函数、Product Data 方法、Display Preferences Remote 的读写调用和旧字段专项回归，保留按角色显隐的业务回归。

- **[模型设置 schema v0/v1 → v2](../packages/client/features/dsh-client-models/src/index.js)**
  - **退役条件**　支持的升级和 profile 恢复入口均已保存至少 schema v2 的设置。
  - **清理范围**　旧 schema 转换、专用常量与用例；函数和启动调用须等两段整理均退役，保留当前设置合同和插件装配。

- **[旧子 Agent 占位路由](../packages/client/features/dsh-client-models/src/index.js)**
  - **退役条件**　停止支持 v0.2.3 之前版本直升，且支持的 profile 恢复入口不再携带该路由。
  - **清理范围**　占位路由过滤、专用常量与用例；与模型设置 schema 转换分别核对。

- **[profile 内置 bundle 登记](../apps/desktop-host/src/desktopPluginBundles.ts)、[Tavily 首次选择](../apps/desktop-host/src/desktopPluginHost.ts)**
  - **退役条件**　支持的升级和 profile 恢复入口分别已完成 `bundles-v9`、`tavily-bundle-v1` 登记。
  - **清理范围**　各自的一次性函数、调用及旧 profile 用例；保留新 profile 初始化和用户启停选择。

- **[Android 前端 bundle 登记](../apps/android-host/src/androidPluginBundles.ts)**
  - **退役条件**　受支持升级及 profile 恢复来源均已完成 `frontend-bundles-v2`、`frontend-bundles-v3`；不能以某台手机已升级为依据。
  - **清理范围**　删除 `registerAndroidFrontendBundles`、`frontendUpgrades`、启动调用和仅验证旧 profile 的用例；保留新 profile 初始化、用户选择及正常的 `registerAndroidMobileBundle` 平台必需项约束。

- **[旧 HTML 资源组合替换](../packages/client/features/dsh-client-html-resources/src/profile.ts)**
  - **退役条件**　桌面及 Android 的受支持旧 profile、备份恢复均不再选择两个已移除的资源 bundle。
  - **清理范围**　删除 `replaceHtmlResourceBundles`、`obsoleteBundles`、两端一次性登记中的调用和专用用例；保留当前资源 bundle、正常初始化及用户主动停用选择。

- **[旧 DeepSeek 扩展选择整理](../packages/client/features/dsh-client-web-search/src/profile.js)**
  - **退役条件**　受支持 profile 和恢复入口均不再引用 `eleckoi-deepseek-api`。
  - **清理范围**　删除 `retireDeepSeekExtensionSelection`、桌面／Android 启动调用和旧选择回归；保留用户凭据及未使用的配置。当前官方 Search／Fetch 选择与 Messages 模式不随之删除。

### 会话及派生缓存

- **[旧实体化预设 ID](../packages/client/features/dsh-client-roleplay/src/host/agent-preset-bridge.mjs)**
  - **退役条件**　支持恢复的 Session、快照、导入及历史回退入口均不会再选中实体化预设 ID，且对应旧版本直升已退役。
  - **清理范围**　启动、准备或关闭写入句柄后的转换用 DSH 已注册的消息规则读取完整历史，仅追加当前选择并更新预设快照。删除 `migrateStoredPreset`、`legacyPresetId`、扫描、相关调用和含图片移出的迁移回归。保留当前预设注册、重组和恢复服务。

- **[创作工作室旧散列预设 ID](../packages/client/features/dsh-client-creator-studio/src/host/runtime.mjs)**
  - **退役条件**　停止支持会产生旧散列 ID 的版本直升，且受支持的恢复、导入及历史回退入口均不会再选中 `eleckoi-creator-<64位散列>`。
  - **清理范围**　启动、打开和编辑回退时用 DSH 已注册的消息规则重建完整历史，追加当前选择及必要的工作室标记。删除转换、识别、扫描、相关调用、失败隔离、旧生成文件清理和含图片移出的迁移回归。保留当前预设注册、重组和正常恢复。

- **[请求投影后保留工具结果](../patches/@deepseek-ai__dsh-spill-policy@0.4.0-rc.2.patch)**
  - **触发与影响**　角色模型读取 EJS 设定时，先保留结构化工具结果原稿。发送前脚本和 EJS 执行结束后，再用同一个 DSH 保留策略生成溢出回执和可续读全文。
  - **退役条件**　锁定版 DSH 提供按请求投影后内容执行正式保留策略的入口，并通过角色工具读取、溢出续读、会话权限和真实发送顺序回归。
  - **清理范围**　移除补丁中的暂缓与投影接口及角色读取和请求投影处相应调用。保留正式结果续读和角色设定模板执行。

- **[旧请求投影缓存清理](../packages/client/features/dsh-client-roleplay/src/host/request-cache-retirement.mjs)**
  - **退役条件**　停止支持携带 `eleckoiRequestContexts`／`eleckoiRequestInput` 缓存行的旧版本直升，且受支持恢复样本不再含这些行。
  - **清理范围**　删除 `retireRequestContextCache`、roleplay 启动调用与专用回归；保留官方投影缓存及其他检查点。此入口只删除旧派生行，不改 Session 日志和产品业务表。

- **[会话摘要缓存 → v5](../packages/client/features/dsh-client-roleplay/src/host/conversation-preview.mjs)**
  - **退役条件**　受支持的直升和备份恢复样本均无 v5 之前的摘要行。
  - **清理范围**　Host 启动时从原日志重算派生摘要，摘要取与选角调用同次提交的普通正文。删除 `rebuildConversationPreviewCache`、启动调用和专用缓存重算回归，保留正文摘要投影。

<details>
<summary>旧会话预设转换的触发边界</summary>

Host 启动不再逐个修复旧请求上下文标记、补写旧角色聊天输入或重放这些聊天的全部投影。正式 Session 格式迁移随官方打开入口执行，已经转换的聊天继续按正式消息和统计投影读取。残留的不受支持日志保留原文件，打开对应会话时沿正式 Session 读取入口返回错误。消息改写后仍刷新目标会话的投影，异常退出后的响应状态仍由 [启动恢复](../packages/host/product-data/src/storage/sqlite/recoverInterruptedState.ts) 处理。

角色对话只生成、注册固定的 `eleckoi-active`，切换全局预设、模型和工具配置时更新同一个生成文件。Host 启动按正式会话头识别旧实体化预设，恢复前通过官方 Session Persistence 追加当前全局预设选择，并将仍引用旧 ID 的运行快照切到当前 ID；不注册旧声明或别名，不读取、删除历史生成文件，也不新增数据库迁移。打开准备和关闭写入句柄后的编辑边界复用同一入口，覆盖首轮删除、重新生成或失败回滚重新暴露旧头部选择的情况；转换不会删除或替换原消息、会话身份及产品数据。不支持或损坏的单个历史日志明确记录转换失败，不阻断其他会话启动；后续访问仍报告原错误。

创作工作室旧散列预设整理在 Host 启动发现旧生成目录时执行；打开或编辑回退到旧预设选择的会话也调用同一转换。通过官方 Session Persistence 追加当前预设选择，保留原 Session ID、消息、标题和编辑目标；确认转换成功后，只删除对应的生成 `preset.json` 与空目录。第一轮删除或重新生成可能回退掉全部事件，只允许使用本次编辑前已校验的工作室状态补回标记，并在恢复 Agent 前持久追加当前预设选择；普通打开与启动转换仍要求存在工作室标记，不依据旧预设名称猜测编辑目标。没有产品数据库结构变更，不删除用户创作预设或聊天。历史回退仍可能重新暴露旧选择，因此本机完成一次整理不能单独作为移除代码的依据；本次补回随同上面的转换入口一起退役。

角色对话与创作工作室的旧预设转换通过 DSH 的 Session 数据层构造脱离运行中 Agent 的日志副本。通过旧日志打开、首轮编辑和重新生成确认受支持的旧选择不会重现后，连同启动与激活前调用和专项回归一起删除。

</details>

## 读取旧会话时的兼容

### 旧请求提示词过滤

- **[旧请求提示词过滤（isProjectionEnvelope）](../packages/client/features/dsh-client-roleplay/src/host/conversation-context.mjs#L414)**
  - 旧版曾把设定提示词写进 Session 历史，标成 `user` 消息，来源为 `plugin:eleckoi-request-projection`。继续聊天、压缩历史或读取轨迹时跳过这类消息，原日志保留。
  - **退役条件**　核对仍支持的升级、恢复和导入日志，确认都不再含有来源为 `plugin:eleckoi-request-projection` 的旧消息。
  - **清理范围**　删除识别函数、普通请求和[历史压缩](../packages/client/features/dsh-client-roleplay/src/host/request-config.mjs#L67)里的过滤调用、[轨迹过滤](../packages/host/runtime/src/trajectory.ts#L533)以及专项回归。保留当前的提示词组装和轨迹展示。

### 旧回复、轨迹及配置

- **[旧聊天先选角再发正文](../packages/host/product-api/src/roleplayReplyMessages.ts)**
  - 打开旧会话时，Host、[Client 展示](../packages/client/features/dsh-client-conversations/src/client.js)和[会话摘要](../packages/client/features/dsh-client-roleplay/src/host/conversation-preview.mjs)读取旧记录。[编辑入口](../packages/host/runtime/src/sessionRoleplayReplyEdit.ts)按原正文范围修改对应的助手消息。
  - **退役条件**　仍支持的会话、备份和导入都不再含先选角再发普通正文的记录。
  - **清理范围**　删除旧选角状态、正文分支、正文范围编辑和专项回归。保留正文随工具调用提交的新版路径。

- **[旧自动配图来源](../packages/client/features/dsh-client-roleplay/src/host/generated-image-result.mjs)**
  - **退役条件**　支持的 Session 与导入中没有从 `ACTION_CALL` 文本指令生成的图片。
  - **清理范围**　旧图重新生成时从原助手事件读取分镜。退役时删除旧文本解析、无 `replyCallId` 的重生图分支和历史回归。保留通过原回复工具调用查找分镜。

- **[单发言者回执](../packages/host/product-api/src/roleplayReplyText.ts)与[旧子代理发言](../packages/host/product-api/src/roleplayReplyMessages.ts)**
  - **退役条件**　核对仍支持的 Session 历史与导入来源，确认回执统一使用 `speakers` 且已完成的子代理回复统一保存 `blocks`。
  - **清理范围**　打开聊天、读取历史或编辑原有回复时，读取旧 `speaker` 及子代理单发言者正文，保留角色身份和原正文。届时同步移除 Host、[Client 投影](../packages/client/features/dsh-client-conversations/src/client.js)的旧字段读取及其专项覆盖，保留实时子代理正文与新分段编辑。

- **[旧角色名参数读取](../packages/client/features/dsh-client-conversations/src/client.js)与[旧回执正文键](../packages/host/product-api/src/roleplayReplyText.ts)**
  - **退役条件**　核对受支持的 Session、历史回放、恢复和导入来源，确认已无以角色名为外层键的回复，而且成功回执都有明确的正文键。
  - **清理范围**　读取旧主对话和子代理工具投影及编辑旧回复时，按原工具参数关联角色与正文。退役时一并移除旧流式分支、回执的角色名键回退、旧格式识别和相应的回放、编辑与混合历史覆盖。

- **[生成预设的旧插件标识](../packages/client/features/dsh-client-roleplay/src/host/preset-definition.mjs)**
  - 加载生成预设时，在内存中把旧插件标识换成当前包名。原历史声明和数据库保留。
  - **退役条件**　全部受支持的生成预设已重新生成并使用当前包名，旧标识恢复回归确认不再需要 `eleckoi:agent-preset/*` 转换。
  - **清理范围**　`resolveRuntimePlugin` 中的旧标识转换分支及专用旧标识用例；保留当前包名、嵌套组合遍历、语言资源及正常加载校验。

- **[旧预设的工具结果中段裁剪插件](../packages/client/features/dsh-client-roleplay/src/host/preset-definition.mjs)**
  - **退役条件**　全部受支持的持久运行预设已重新生成且不含旧裁剪插件，旧会话升级恢复回归证明无需过滤仍能正常加载。
  - **清理范围**　`currentPlugins` 中针对旧裁剪插件的过滤、`retiredPruner`、`retiredPrunerUrl` 及专用用例；另一项旧插件过滤仍保留时继续保留共用函数和调用，正常摘要压缩保留。

- **[旧预设挂载的图像生成处理器](../packages/client/features/dsh-client-roleplay/src/host/preset-definition.mjs)**
  - **退役条件**　全部受支持的 Session 预设已重新生成且不含原预设级图像处理器。
  - **清理范围**　删除 `oldImage`、对应过滤及专用用例。最后一个旧插件过滤退役后再删除 `currentPlugins` 和调用。

- **[旧上传文件工具的组合适配](../packages/client/features/dsh-client-roleplay/src/host/preset-definition.mjs)**
  - **退役条件**　升级、恢复与回退能接触到的生成预设都带原生 `dsh-tool-fs`，且已无 `uploaded-file-tools`。
  - **清理范围**　加载生成预设时过滤旧插件并补入原生读取器。一起删除过滤条件、补入分支及专项回归，保留当前正式组合。

- **[Session 配置废字段过滤](../packages/client/features/dsh-client-roleplay/src/host/session-snapshot.mjs)**
  - **退役条件**　受支持升级、备份及恢复来源均已重新生成不含旧文件中转字段的配置快照。
  - **清理范围**　删除 `retiredRuntimeFields`、`configuration`、读写中的过滤调用和专用回归；保留当前快照读写、原子提交、子会话继承及每轮模型配置。字段清理不能作为恢复旧正文或旧文件的入口。

- **[旧待提交输入的附件引用](../packages/host/product-data/src/domain/conversations/MessageRepository.ts)、[生图删除保护](../packages/host/runtime/src/generatedImageCleanup.ts)**
  - **退役条件**　受支持的旧库及备份中有效附件引用均已能从正式 Session 取得，且迁移后仍通过删除保护回归。
  - **清理范围**　生图删除前仍会查询 `agent_pending_inputs`。随版本化清理移除旧表、`listInputImageReferences` 和公共 Host 合同，保留 Session 附件保护。

- **[已补回聊天的统计标记](../packages/client/features/dsh-client-roleplay/src/host/history-stats-projection.mjs)、[历史回退读取](../packages/host/runtime/src/sessionRewind.ts)**
  - **退役条件**　支持恢复的已迁移日志完成等价统计及回退转换，旧标记重放结果保持正确。
  - **清理范围**　删除旧标记分支、专用状态、回退读取和旧日志用例，保留当前保留输入的续接和统计。

- **[历史 Session 只读轨迹解码](../packages/host/runtime/src/trajectory.ts)**
  - **退役条件**　停止支持须转换的历史日志、归档预览及子会话事实来源。
  - **清理范围**　删除 `collectHistoricalChildren`、历史格式读取分支及专项回归，保留当前格式、损坏检测和尾部恢复。

## 旧文件导入和其他读取兼容

- **[旧角色预设的默认计划与位置](../packages/host/product-data/src/domain/agentPresets/upgradeFinalRoleplayPreset.ts)**
  - 导入旧预设时更新默认标题、位置名称和默认计划。
  - **退役条件**　受支持的预设导入已不再接受旧默认计划和位置。
  - **清理范围**　删除导入调用和专项回归。[v19 → v20 的数据库调用](DATABASE.md#升级代码的清理条件)按 SQLite 支持下限退役，两侧都退役后再删共用转换器。

- **[旧卡导入补登场角色](../packages/host/product-data/src/domain/characterTransfer/CharacterTransferService.ts)**
  - 导入无名册的旧卡时创建一个登场角色。
  - **退役条件**　停止支持无名册的旧 PNG、ZIP 和酒馆卡导入。
  - **清理范围**　删除导入补齐和旧卡回归。共用旧头像整理代码须等 [0020 数据库升级](DATABASE.md#升级代码的清理条件)也退役后删除。

- **[旧默认扮演计划收尾步骤](../packages/shared/src/contracts/presets/roleplayPlan.ts)**
  - 读取旧预设时只替换精确匹配的旧默认步骤，用户自定义步骤按原文使用。
  - **退役条件**　仍支持的预设、保存版本和导入都不再含该旧默认步骤。
  - **清理范围**　删除替换分支与专项回归。

- **[Agent 聊天旧默认尺寸](../packages/shared/src/contracts/settings/schemas.ts)**
  - 读取未登记版本且完整匹配旧默认样式的 Agent 配置时，将旧 48px 头像、16px 名字改为当前默认。独立保存的气泡开关继续有效，版本标记在下一次正常保存时落盘。
  - **退役条件**　停止支持可能携带未标记旧默认配置的安装与备份。
  - **清理范围**　删除旧默认对象、读取分支、版本标记和专项回归。

- **[酒馆 V1 角色卡导入](../packages/host/product-data/src/domain/characterTransfer/characterCardFormats.ts)**
  - 在解析独立 JSON 或 PNG 内嵌角色卡时识别根层角色字段，以共用转换流程生成当前角色、设定和开场白。
  - **退役条件**　停止支持 SillyTavern V1 JSON 和 PNG 导入后。
  - **清理范围**　删除根层识别、V1 作者备注映射及专项回归。

- **[创作预设旧「默认位置」转换](../packages/shared/src/contracts/presets/builtIns.ts)**
  - **退役条件**　停止支持携带 `agent_tool`＋`required` 创作提示词的数据库、备份与预设文件。旧文件可以是 v3，须按条目字段核对。
  - **清理范围**　预设初始化、读写和导入共用此规则，将旧条目移到「系统指令」，保留正文和开关。删除自动换位、位置顺序计算与旧条目专项回归。启动扫描另见「旧预设缺少必需提示词的启动补齐」。

- **[旧 EJS 引用设定文件导入](../packages/shared/src/foundation/legacySettingReferences.ts)、[聊天设定状态解码](../packages/host/product-data/src/domain/settingLibraries/legacySettingState.ts)**
  - **退役条件**　停止支持含旧动态模式字段的角色卡、设定库、预设及聊天归档导入。
  - **清理范围**　导入时去掉旧标记、关闭原引用条目的触发规则并保留正文。删除各导入边界的转换和专项回归。聊天状态解码器等 v18→v19 升级和聊天归档导入均退役后，再连同公开导出一起删。共享标记转换器等最后一个旧格式调用退役后删除。

- **[创作预设 v1/v2 文件提示词转换](../packages/host/product-data/src/domain/agentPresets/AgentPresetImportCodec.ts)、[共用转换器](../packages/shared/src/foundation/legacyCreatorPrompts.ts)**
  - **退役条件**　停止支持 ElecKoi 预设 v1/v2 文件导入；共用转换器还须等待 v15 及更早数据库升级退役。
  - **清理范围**　删除旧文件版本登记、legacyCreator 参数／转换分支及专用回归；最后一个调用退役后删除共用转换器，保留当前 v3、创作格式校验、普通保存与角色扮演能力。

- **[聊天归档 v1 状态转换](../packages/host/product-data/src/domain/conversations/ConversationArchiveRepository.ts)、[共用旧账本解码](../packages/host/product-data/src/domain/conversations/legacyConversationStates.ts)**
  - **退役条件**　停止导入旧版内部存档快照 v1；共用解码器还须等待 v11 及更早数据库及相关开发库升级来源退役。
  - **清理范围**　删除 v1 白名单、转换及旧设定状态分支和专项回归。共用解码器与 [0012 状态转换](../packages/host/product-data/src/storage/sqlite/migrations/conversationStateStorage.ts) 的最后调用一起清理。

- **[聊天归档中 v1/v2 快照的变量来源转换](../packages/host/product-data/src/domain/conversations/ConversationArchiveRepository.ts)**
  - **退役条件**　停止导入 v1/v2 内部快照，归档只接收带来源身份的 v3 快照。
  - **清理范围**　删除旧快照白名单和变量／开场白来源补齐分支及专项回归。共用读取器等 v16→v17 数据库步骤退役后一起删除。外层聊天归档版本另行维护。

- **[ElecKoi 预设 v1 导入](../packages/host/product-data/src/domain/agentPresets/AgentPresetImportCodec.ts)**
  - **退役条件**　正式停止支持 ElecKoi 预设 v1 文件导入；该条件与模型配置 schema v1、插画配置 v4/v5 相互独立。
  - **清理范围**　删除白名单中的 v1、无需 `purpose` 的旧文件分支及专用回归；v2/v3 必须校验用途，其他受支持的外部预设格式保留；共用创作转换按上行等待最后调用退役。

- **[角色卡 v1 开场白提取](../packages/host/product-data/src/domain/characterTransfer/legacyOpeningSnapshot.ts)、[导入调用](../packages/host/product-data/src/domain/characterTransfer/CharacterTransferService.ts)、[共用旧条目解码](../packages/shared/src/foundation/legacySettingOpenings.ts)**
  - **退役条件**　停止导入不含独立开场白的 v1 角色卡；共用条目解码还须等待 schema v12 及更早升级来源退役。
  - **清理范围**　删除 v1 卡的开场白转换及专用回归；共用解码器和 [0013 开场白提取](../packages/host/product-data/src/storage/sqlite/migrations/characterOpenings.ts) 的最后调用一起清理，保留当前独立开场白配置。

- **[早期 v2 角色卡开场白版本结构](../packages/shared/src/foundation/characterOpenings.ts)、[导入分支](../packages/host/product-data/src/domain/characterTransfer/CharacterTransferService.ts)**
  - **退役条件**　正式停止支持含开场白 `versions` 的早期未发布 v2 角色卡。
  - **清理范围**　删除旧结构 schema、`decodeLegacyCharacterOpeningVersions`、导入识别及专用回归；保留当前消息合并与独立开场白列表。

- **[v3 设定库内嵌开场白导入](../apps/web/src/modules/settingLibraries/model/settingLibraryTransfer.js)、[Client 分流](../packages/client/features/dsh-client-character-configuration/src/client.js)、[Remote](../packages/host/product-api/src/index.ts)、[Host](../packages/host/product-data/src/index.ts)**
  - **退役条件**　正式停止支持含固定开场白条目的 v3 设定库文件导入。
  - **清理范围**　一起删除旧条目解码、`openingImport`、追加分支、`importSettingLibrary` Remote 和 Host 方法及专用用例；保留普通设定库文件导入及当前独立开场白读写。

- **[角色自定义背景的旧字段兼容](../packages/shared/src/contracts/characters/chatBackground.ts)、[角色保存](../packages/host/product-data/src/domain/personas/CharacterRepository.ts)**
  - **退役条件**　受支持旧库和备份已有独立的自定义背景数据，现有写入统一保存自定义模式标识。
  - **清理范围**　读取时兼容 `chatBackground` 直接存图片的角色，保存时写出独立背景数据。删除旧字段解析及专项回归，保留当前模式、用户图片和显示参数。

## 临时接口与平台适配

- **[DSH 桌面远程连接适配](../patches/@deepseek-ai__dsh-client-remote-connection@0.4.0-rc.2.patch)**。rc.2 在桌面跳过远程连接入口，登录地址只取启动配置。仅在 ElecKoi 桌面端启用原生二维码区，分享开启时使用当前加密监听地址，禁用长期登录链接。上游能够在桌面按需切换受信地址、定制扫码载荷并仅签发一次性二维码后，同时删除补丁、工作区登记及专项钩子检查，改用公开入口。保留扫码、关闭和资源隔离回归。

- **[安卓 `rg` 与 Bash 适配](../scripts/android-runtime/package-runtime.py)**
  - 安卓 Host 启动时选择 `eleckoi-android` 导出。`glob` 和 `grep` 共用 APK 原生目录的 `rg`。Bash 在准备模型请求时按会话权限限制可见性，并在实际调用前再次校验权限。共用的归档仍保留 AIRP 取用的默认入口和原始可执行文件。
  - **退役条件**　DSH 支持利用从 APK 安装的 `rg` 后，验证两种 Android 内核的应用进程均能执行 `glob` 和 `grep`，移除 `rg` 路径替换。DSH 能根据 Android 沙箱可用性及会话权限决定 Bash 是否入模和运行后，分别验证受限模式和完全权限，再移除会话工具限制及执行校验。两项分别验收，最后一项移除时一并移除 Node 条件、打包校验和专项回归。

- **[角色聊天虚拟滚动插件](../packages/client/features/dsh-client-roleplay-window/src/client.js)、[角色聊天接入](../packages/client/features/dsh-client-roleplay/src/client.js)**
  - 已测过的富消息重新进入窗口时，沿用整行高度，直到模板和卡片完成加载。上游接管前要验证双向滚动中卡片可卸载、重载期间下方文字不移位。退役时一起移除 `data-roleplay-reserved` 样式、`data-rich-pending` 标记和 `rich-message-settling` 中的插件回归。楼层手动暂停仍需独立保留卡片尺寸。
  - PC 和安卓默认随角色聊天启用。插件在已加载的历史中挂载屏幕内和上下各约一屏的正文，屏外用占位保留原顺序和锚点。停用后恢复当前 DSH 的正文渲染。聊天记录、分页和发送仍沿官方路径。
  - 窗口边界按 DSH 轮次补齐用户、正文和过程分组。分组占位保留官方组、成员及轮次锚点。重新生成保持开场白和仍可见的正文实例，回看历史时，由原生正文组件在最新一轮放置运行状态和待发输入。
  - **退役条件**　锁定的 DSH `ChatFlow` 在 ElecKoi 角色聊天路径提供正文窗口化，并通过安卓标准版与兼容版的长历史翻页、轮次跳转、流式输出及倒序回看验证。需覆盖从长回复顶部查看过程，以及关闭过程弹窗后带焦点上翻查看用户消息。
  - **清理范围**　移除该插件包、角色组合中的插件行及依赖、角色正文接入、锁文件关联项和专项回归（角色客户端与 PC 包启动校验）。早期自行安装独立版的用户可在插件中心停用或卸载独立版。

- **[轨迹工具树投影补丁](../patches/@deepseek-ai__dsh-client-ui-trajectory@0.4.0-rc.2.patch)**
  - 在轨迹 Client 把工具事件投影为展示节点时沿 `state.tree.children` 读取子调用，使用迭代遍历保留已完成的子树，不修改会话日志。
  - **退役条件**　锁定 DSH 源码能增量展示和重开含嵌套调用的轨迹，且连续流式片段不会反复重建先前轨迹。移除工具树投影修改、对应锁文件补丁登记及嵌套流式专项回归，保留该包其他独立补丁。

- **[Linux `.deb` 安装结果适配](../apps/desktop/src/main/modules/updates/LinuxDebUpdater.ts)**
  - 在 Linux 用户确认安装后，用系统 APT 的事务结果判断成功，避免锁定的 `DebUpdater` 在安装失败后把依赖修复当成安装成功。适配只影响已校验安装包的系统交接，不转换应用数据。
  - **退役条件**　锁定上游可正确报告安装失败、授权取消和成功重启，并通过 Mint 覆盖更新及失败重试后。
  - **清理范围**　移除适配、更新插件中的选择、专项回归及本条登记。

- **[Windows 完整安装包续传适配](../apps/desktop/src/main/modules/updates/full-installer-resume.ts)**
  - 在完整包下载中，把尚未下完的安装包和校验信息存到更新缓存根目录的 `resume/`，与 `pending/` 并列。完整包校验通过后交回更新器。确认目标已替换、切换渠道或已有可安装的更新时，清理续传缓存。
  - **退役条件**　锁定的上游 Windows 完整包下载能在中断和重启后续传，并通过替换目标、完整校验和清理回归后。
  - **清理范围**　先清理仍支持升级的安装中残留的旧 `resume/`，再移除此适配、下载和协调器接入、适配专用回归及本条登记。保留更新全流程回归。

- **[桌面旧 Host Cookie 清理](../apps/desktop/src/main/platform/electron/dshClientDocument.ts)、[认证后的入口](../apps/desktop/src/main/platform/electron/mainWindowPlugin.ts)**
  - **退役条件**　锁定官方桌面实现移除旧 `dsh-auth-*` Cookie 清理，升级认证回归通过。
  - **清理范围**　删除认证后的后台旧 Cookie 清理、两处调用及专项回归，保留当前 Host 认证和失败记录。

- **[六个旧产品错误码](../packages/shared/src/foundation/DesktopError.ts)、[错误转换](../packages/shared/src/foundation/failure.ts)**
  - **退役条件**　[创作项目 Repository](../packages/host/product-data/src/domain/creatorStudio/CreatorProjectRepository.ts) 等剩余生产抛出点已改用对应契约码，并通过边界和错误呈现回归。
  - **清理范围**　删除旧码、`DesktopErrorCode`、联合类型旧分支、转换及专项回归，保留当前产品错误合同。

- **[Android 文件发布适配](../native/android-runtime/README.md)**
  - **退役条件**　锁定官方 JSONL 和附件实现在 Android 沙箱内通过独占发布、冲突、失败恢复及持久化验收，能够使用官方发布路径。
  - **清理范围**　分别删除对应归档替换与锁。两条引用都退役时删除共用发布模块与原生入口。

- **[编辑器请求主窗口打开插件设置](adr/0043-editor-main-window-plugin-navigation.md)**
  - **退役条件**　官方桌面支持跨窗口定位插件设置，且编辑器草稿、焦点与导航权限回归通过。
  - **清理范围**　一起移除 [Main](../apps/desktop/src/main/platform/electron/mainPluginNavigation.ts)、[Preload](../apps/desktop/src/preload/pluginNavigation.ts)、[Renderer](../apps/web/src/app/services/pluginNavigation.js) 的兼容桥及专项回归，调用改用官方入口。

- **[挂载会话的标题栏信息投影](../packages/client/features/dsh-client-shell/src/client.js)**
  - **退役条件**　官方 Session 窗口组件能独立识别已挂载的 Conversation，并通过角色聊天和工作室切换回归。
  - **清理范围**　移除为产品 Conversation 增加的面板信息注册和订阅，保留当前导航及会话挂载。

- **[Android 侧栏抽屉开关与样式](../packages/client/features/dsh-client-shell/src/client.js)、[抽屉样式](../apps/web/src/mobile/mobile-drawer-presentation.css)**
  - **退役条件**　官方布局分别支持 Android 显式抽屉选项和等价展示合同，并通过手机／平板抽屉验收。
  - **清理范围**　按上游能力分别移除 `setSidebarDrawer` 的产品接入、对应依赖补丁及样式适配，保留当前导航结构。

- **[Agent 工厂句柄与写入协调](../packages/client/features/dsh-client-roleplay/src/host/agent-preset-bridge.mjs)**
  - **退役条件**　官方工厂在获得写入句柄前提供等价接管，并返回已归属的句柄。已分配数据的分支创建也必须能交接句柄，恢复、分支后删除、编辑和回退回归通过。
  - **清理范围**　删除 `installAgentHandleTracking` 适配、相关依赖补丁和专项回归，保留正式 Session 生命周期。

## 依赖补丁

- **DSH 账号入口**。PC 和 Android 在用户资料页复用 `ui-settings-account` 的登录与退出确认。补丁让未登录状态也能显示入口，按当前授权尝试打开系统浏览器，停用桌面首次设置向导和账号资料读取，不加载外部头像。登录后按凭据变化和资料页挂载读取官方余额，在外部用量、充值页返回时刷新。上游提供独立登录入口、余额组件、浏览器交接和资料隔离后，用两端 `--account-auxiliary-check` 确认取消、重试、回调、余额刷新和退出均通过，再删除 account 补丁、登记和锁文件哈希。
- **辅助模型独立设置**。两端启用 `ui-settings-models`。补丁只挂载全局辅助偏好和官方插件任务设置，沿用 EK 的提供商管理，不注册另一套首次配置。上游可以独立挂载这些设置并通过两端保存、重进和恢复自动回归后，删除 models 补丁、登记及锁文件哈希。两项均保留产品入口和功能回归。

[pnpm-workspace.yaml](../pnpm-workspace.yaml) 是补丁的精确登记源，包含产品补丁及按 DSH 锁定版本继承的补丁。[旧 Session v3→v4 系统开头修复](adr/0026-legacy-session-system-head-migration.md) 专用于旧日志，在官方迁移通过同一批历史样本后退役。其他补丁按各自依赖版本和运行证据逐项核对。

升级依赖时按登记核对各段。移除已退役的段后更新锁文件。补丁全部退役后移除补丁文件及其登记。仍验证产品功能的回归继续使用。构建器依赖收集修正来自 [electron-builder 官方修复 #10323](https://github.com/electron-userland/electron-builder/pull/10323)。

- **[插件目录解析复用](../patches/@deepseek-ai__dsh-app-boot@0.4.0-rc.2.patch)**　在一次解析表有效期内，同一个插件包的图标和多语言文件共用导入目录。重新发布解析表时丢弃目录映射。上游能在同一代只解析一次目录、重载后能读取新目录时，移除补丁、锁定登记及 `probe-dsh-plugin-reload.mjs` 中的路径计数专项检查。
- **[PC 本地 Host 连接保护](../patches/@deepseek-ai__dsh-host-webserver@0.4.0-rc.2.patch)**　Electron 回环 HTTP 服务在同步重载期间可能先处理过期计时器，误关已有请求排队的连接。仅将服务端内部空闲缓冲调为 30 秒，客户端仍收到原有的空闲时间。上游能在 6.7 秒阻塞后原连接仅接收一次排队的 POST，并通过插件启停及冷启动检查时，移除补丁、锁定登记及对应阻塞测试。两项都退役后移除专项脚本和 `check-electron-dsh-runtime.mjs` 中的调用，保留插件页面断连检查。

- **[Responses 工具可选字段](../patches/@deepseek-ai__dsh-llm-pi-ai@0.4.0-rc.2.patch)**
  - 组装 `openai-responses` 模型兼容配置时，若端点、模型和同协议目录都未声明 `supportsStrictMode`，允许 pi-ai 给普通工具发送 `strict: false`。避免服务端按严格模式把普通参数和续读参数一起变为必填。
  - **退役条件**　锁定的上游默认发送 `strict: false`，且显式禁用该字段的路由仍省略它。用 `tool-result-recovery.test.js` 的实际请求验证两种情况。
  - **清理范围**　移除 `resolveModelCompat` 中的默认值补丁、工作区对应注释和仅针对该默认值的专项断言，更新锁文件。保留其他协议、业务纠错回归及独立的 topP 和模型分页补丁。

- **[模型参数子页接入](../patches/@deepseek-ai__dsh-client-ui-model-selection@0.4.0-rc.2.patch)**
  - 打开模型菜单时，补丁向参数入口和官方详情子页提供当前选中的模型、进入子页及带草稿检查的返回操作。只影响菜单内的导航与焦点。
  - **退役条件**　锁定的官方模型菜单可直接传递当前模型并在返回或关闭前检查草稿。验证保存、取消、Escape 与焦点回到参数行后改接官方接口。
  - **清理范围**　移除参数入口的专用 Slot、详情 owner 扩展和对应补丁段，更新锁文件及测试装配。保留会话参数编辑与回归。

- **[产品首屏启动交接](../patches/@deepseek-ai__dsh-client-ui-renderer@0.4.0-rc.2.patch)**
  - 桌面和 Android 主页面进入 ElecKoi 时，在首屏实际提交前保留同一个 DSH 启动节点。壁纸开机动画以该节点消失为退场信号。
  - **退役条件**　锁定版本提供等价的首屏提交接口，并通过两端资源延迟与壁纸动画交接回归。
  - **清理范围**　切换到官方接口，删除临时首屏信号、补丁、工作区登记和锁哈希。保留启动结果和插件交接回归。

原始错误记录补丁 `@deepseek-ai__dsh-api-gateway@0.4.0-rc.2.patch` 不修改 Session、数据库或 Remote 协议，只将折叠前的调用／流失败送入官方 Logger。上游提供原始异常与 endpoint 的等价记录、两种正式 profile 诊断回归通过后，删除该补丁、`pnpm-workspace.yaml` 登记及锁哈希；共用 Host exporter 和两端已有持久诊断仍保留。

- **[角色聊天压缩计量适配](../packages/client/features/dsh-client-roleplay/src/host/conversation-context.mjs)**
  - 在角色会话发包前，按包含角色设定和提示词规则的最终请求估算自动压缩压力。范围和工具配对由 DSH 原生引擎决定。这段适配不转换持久历史。
  - **退役条件**　锁定的上游可以计量最终请求并在原生压缩后重建请求，且自动、手动、阈值和工具配对回归均通过时。
  - **清理范围**　将请求投影和预览移到官方入口，删除 Agent Loop、Compaction Basic、Token Meter 三个补丁中的对应段和登记，更新锁文件。

- **[DSH 角色请求计量与超长摘要重试](../patches/@deepseek-ai__dsh-compaction-basic@0.4.0-rc.2.patch)**
  - 发出请求前用角色设定、历史和工具结果组装后的真实输入判断是否需要压缩。推理档位和失效模型回退由 DSH 负责。服务商拒绝过长摘要时，EK 缩小摘要范围，只替换成功处理的部分，保留其余对话和完整工具配对。
  - **退役条件**　官方支持按实际请求计量并在压缩后重新组装时移除计量适配。官方支持超长摘要缩小范围重试且保留完整工具配对时移除重试适配。分别核对自动、手动与请求失败恢复的长历史回归。
  - **清理范围**　同步移除本补丁和 Agent Loop 的计量接入，保留角色请求组装及预览。

- **[DSH 裁剪器的指定结果替换](../patches/@deepseek-ai__dsh-compaction-tool-result-pruner@0.4.0-rc.2.patch)**
  - 在角色聊天开始新回合时，为已有会话的旧工具结果生成可读回的占位，沿用官方结果配对与计量事件。
  - **退役条件**　上游提供按指定结果写入替换且保留配对、计量和原日志的公开接口，并通过同回合与跨回合回归后。
  - **清理范围**　移除补丁、依赖锁定补丁值和本项，切换同一调用点到上游接口，保留角色预设的回合规则与业务回归。

- **[Android 输入框退格补丁](../patches/@deepseek-ai__dsh-client-ui-conversation@0.4.0-rc.2.patch)**
  - 只修正会话输入框收到普通 Chromium Android 退格时的事件处理，不转换存档。
  - **退役条件**　锁定的官方输入组件可在文字中间和全角括号内各删除一字并保留正确光标后。
  - **清理范围**　移除对应补丁段、登记说明和专项回归，再刷新锁文件哈希。符号节点、选区与输入法组字仍沿官方路径。

- **[PC 侧栏入口固定适配](../patches/@deepseek-ai__dsh-client-ui-sidebar@0.4.0-rc.2.patch)**
  - 在创作工作区的官方侧栏固定「自动化任务」。插件入口的固定状态只在当前侧栏生命周期内保留。
  - **退役条件**　锁定上游可指定固定项，并通过工作区入口及「更多」的操作回归后。
  - **清理范围**　移除 `fixedPanelIds` 适配、专项固定断言、补丁和锁文件登记。保留原生菜单操作回归。

- **[客户端状态库运行依赖](../pnpm-workspace.yaml)**
  - DSH 0.4.0-rc.2 的客户端状态库运行时导入 immer 和 zustand，两者仅列在开发依赖里。安装时用 packageExtensions 补齐。
  - **退役条件**　上游将两者列入运行依赖，全新冻结安装后桌面和安卓均可加载状态库。
  - **清理范围**　删除对应 packageExtensions 配置，更新锁文件，保留两端启动检查。

- **[角色和工作室预设整段替换](../patches/@deepseek-ai__dsh-system-prompt@0.4.0-rc.2.patch)**
  - 当 EK 预设变化或旧会话切换到完整提示词时，使用官方重建路径替换系统消息，避免旧指令继续参与请求。相同预设不重复写入。
  - **退役条件**　上游原生支持整段替换，角色和工作室改预设、冷启动及压缩后请求均只包含生效指令。
  - **清理范围**　移除登记和补丁，保留预设顺序与冷启动测试。

- **[会话关闭时的附件引用清理补丁](../patches/@deepseek-ai__dsh-file-reference-local@0.4.0-rc.2.patch)**
  - 在 Agent 释放时处理已经释放的提示词作用域，继续记录真实的清理异常，不改写会话日志。
  - **退役条件**　锁定上游能在同一 PC／Android profile 关闭回归中正常清理后。
  - **清理范围**　移除补丁及锁文件登记。

- **[JSONL 并发刷盘和关闭补丁](../patches/@deepseek-ai__dsh-session-persistence-jsonl@0.4.0-rc.2.patch)**
  - 让正在刷盘的会话和全局保存等待同一写入句柄的关闭结果，保留真实的写入及关闭失败。缓存仍在会话日志写入后更新。
  - **退役条件**　上游通过并发关闭、关闭失败及两端 profile 回归后。
  - **清理范围**　移除这段适配及两个调用，删除针对适配的并发故障注入用例，并刷新锁文件哈希。保留两端关停缓存回归。写入租约导出沿其独立条件退役。

<details>
<summary>历次升级与清理记录</summary>

DSH rc.3 不新增产品 SQL 迁移。产品子代理归属、名称和派发索引及其旧参数读取已删除，不再重建这套历史关联；重新生成所需的输入身份投影通过官方缓存版本机制重算，不改写 Session 日志。桌面沿同版本官方代码在认证后后台清理旧 `dsh-auth-*` Cookie，失败只记日志，不阻挡启动；该清理随官方实现维护和退役，不自建旧版本支持策略。聊天事件和账号凭据保持。

0.2.2-rc.1 升级没有新增产品 SQL 迁移步骤，仍为 v15。模型选择与工具执行器的变化已直接按新版公开合同改装当前源码；产品不再使用旧 `tools.mode` 或 `DSH_TOOLS_MODE`，没有增加运行时猜测旧配置并自动改写的兼容层。用户自建组合里的旧执行配置应按同版官方指南改成显式执行器插件，不能据此删除仍支持的产品数据升级入口。

已退役的旧架构残余包括未装配的 Electron 目录／文件适配器、旧网页作者会话／输入桥及事件接收端、旧作者运行库内联加载器与构建插件、闲置聊天等待／拖入组件及鲸鱼资源、闲置轨迹标题和独立行组件、未使用的预设模型绑定与旧预设投影模块、未使用的消息媒体拆分模块；相应只覆盖孤立实现的测试和样式同步删除。脚本资源调用链现只抛契约错误码，已删除接口中孤立的旧 `CONFLICT` 判断。当前作者 SDK、HTML 静态资源、外部格式兼容、官方输入与轨迹组件保留。旧 `SqliteDatabase` 自主管理实现没有生产消费者，已移至 `tests/helpers/SqliteDatabase.ts`，27 个回归的构造入口随之更新；生产目录只保留 DSH Host Repository 使用的存储类型合同。

聊天 Hook 的旧双订阅兜底已退役：正式服务及主窗口、独立聊天入口都已提供 `getChatSnapshot`／`subscribeChat`，故移除 `getLegacyChatSnapshot`、`createLegacyChatSubscription` 及选择旧接口的分支；既有流式、取消、删除、重新生成与会话隔离回归改用当前接口继续保留。服务的独立详情／流快照仍有作者运行时等正式消费者，不随这项 Hook 兜底一起删除。

</details>
