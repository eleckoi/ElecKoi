# Desktop 产品数据库

本文记录当前 ElecKoi SQLite 基线及其所有权。DSH 已有正式存储合同的领域不在该数据库维护第二份数据：模型与联网搜索配置使用 settings/profile/credentials，聊天正文与运行轨迹使用 Session 日志，bundle 选择使用 profile。

## 所有者与位置

- 唯一所有者：DSH Host 插件 `@eleckoi/dsh-product-data`。
- 数据库文件：Electron `userData/eleckoi-common.sqlite3`，路径由桌面壳作为 Host 启动参数传入。
- SQLite 打开、迁移、恢复和所有 Repository 写入均位于 `packages/host/product-data/src`。Electron Main、Client 和 Renderer 不打开数据库。
- 公共 SQL：`apps/desktop/resources/database/eleckoi-common-schema-v1.sql`。
- 当前 `PRAGMA user_version`：`20`。
- 当前结构：51 张业务表、2 个视图。数据库物理结构版本只使用 SQLite `PRAGMA user_version`。

角色卡原作者信息复用 `character_text_contents`：`author_name` 保存作者名字，`author_avatar` 保存本地媒体引用；头像使用现有 `character/<id>` 所有者的 `author-avatar` 槽。未填写的旧卡读为空，不推断为本地玩家资料。更新遗漏作者字段时保留原值，明确空值可清除；媒体随同一事务提交或回退，删除角色沿原所有权清理。此功能不改变物理结构，不新增迁移或提升 schema；当前未发布的 v18 迁移仍只有角色列表活动记录这一步。

角色自定义聊天背景的保留配置存放在现有 `character_text_contents` 的 `chat-background-custom` 内容中，保存图片引用、透明度、模糊与遮罩。`characters.chatBackground` 继续表示当前生效的模式或图片；切到纯色、立绘或共享背景不会丢弃自定义配置。图片只使用原角色的 `chat-background` 媒体槽，不复制另一份文件；更换图片在事务提交后清理旧文件，失败回退，删除角色按原外键及媒体归属清理。已有自定义背景在读取／下一次保存时兼容，不增加物理结构或迁移。角色卡导入导出仍不携带本地背景偏好。

应用版本与 schema 之间没有代码关联：`CURRENT_SCHEMA_VERSION` 变了必须同时提升 `package.json` 的 `version`，否则同一版本号会发出两份不同的库结构——装过新库的用户回退到旧包时，旧程序会拒绝启动（`eleckoi/db/schema-mismatch`）。发版前按实际打出去的 schema 核对一次版本号（PR 模板里有这条勾选）。

应用 `0.2.21` 的数据库基线为 v17，增加变量来源身份的原子升级。v15→v16 只整理创作预设提示词的 JSON 语义，不新增表或视图；旧库沿现有连续链升级，不清库。

当前创作预设只支持文字正文、指定位置的常驻提示词和从自有虚拟目录获取的 AI 选读。v15→v16 在同一事务内将旧关键词选读转为普通选读，旧 EJS 正文与引用转为停用的文字条目，保留源码和版本关系。该历史步骤保留当时的必读策略，独立的「默认位置」转换会在预设初始化或旧文件导入时将其改成常驻系统指令。角色扮演预设、角色及全局设定库和聊天 Session 不参与这些转换。

预设导出格式为 `eleckoi.agent-preset` v3。旧 v1/v2 预设文件的关键词与 EJS 转换只在导入边界处理，包含全部保存版本。旧的「默认位置」也曾由 v3 导出，按条目字段识别。当前创作预设写入仍禁止 EJS 和关键词配置。

`pnpm db:generate` 从固定 SQL 生成内嵌迁移 SQL与 Drizzle 查询映射；`pnpm check:database-schema` 校验生成内容。SQL 是公共结构权威，Drizzle 映射不反向生成迁移。

公开数据库 v11 到 v12 的迁移统一建立显示模板、完整编辑器版本、正则整体启停与聊天历史状态存储，并原子整理已移除的快捷命令正则目标：混合目标保留其他目标；仅有该目标的规则停用，保留原始名称、表达式与替换文本。当前全局、角色、预设规则及预设历史版本使用同一正式目标集合。无效的回复规则快照列删除，当前显示规则仍即时作用于 Session 正文。

推理正则的显示结果只保存在 Client/Host 显示投影中，原始思考文本来自 Session。提示词规则仅处理本轮后续模型请求中的推理文本副本，历史推理沿 DSH 原生消息回放。无选定目标的旧规则不自动归入 AI 回复。携带不透明模型回放数据的推理发生提示词替换时明确失败，显示正则仍可使用。

本批未发布改动统一并入 v12→v13：角色的多开场白迁到 `character_openings`，每个角色只有一份开场白列表、默认开场白编号和整体启停。每条开场白保存标题、正文和变量绑定，不存在独立开场白版本。当前默认开场白保持，原设定库各快照中的不同开场白并入同一列表；同编号但正文或绑定不同的条目分配新编号完整保留。迁移后删除设定库中的开场白内容及关联、`character_text_contents` 中的旧开场正文和 `characters.showOpening` 冗余列。聊天中已选开场白、聊天变量和 Session 日志不修改。

开场白提取由 [`characterOpenings.ts`](../packages/host/product-data/src/storage/sqlite/migrations/characterOpenings.ts) 在 v12→v13 的同一事务执行，不增加 v14 迁移支线。只有正式停止支持 v12 及更早数据库直接升级后，才可连同 0013 调用和旧库回归删除；单台设备完成整理不构成清理条件。开发库直接整理到此 v13 基线，正常运行只维护当前多开场白列表结构。

## 数据边界

全局设定库独立保存在 `global_setting_libraries`，每个库拥有自己的内容、文件夹、启停和删除状态；`global_setting_library_state` 只记录并发修改标识，不是命名版本。角色设定库的管理、版本切换、导出、复制与删除不会改动全局库。当前未发布结构仍并入 v12→v13，开发库通过备份后的单次原子补齐保留所有已有记录，不增加启动兼容支线。

启用的全局库以明确的库编号映射到聊天运行时，通过 `全局设定库/库名/条目` 虚拟路径沿用现有设定读取、关键词与 EJS 规则。聊天只读这些共享资源；角色分支设定不会保存全局内容，全局库通过导入已有角色设定或转换本地世界书获得，界面提供整库启停、删除，并通过共用设定编辑器修改导入库的条目、文件夹与 EJS 配置；编辑不会回写来源角色，内容使用独立 Remote 保存入口。

| 数据 | 权威存储 |
| --- | --- |
| 角色、角色卡文本、用户资料 | SQLite；媒体字段保存 `eleckoi-media://` 引用，文件位于产品媒体目录 |
| 角色多开场白 | SQLite `character_openings`；一份列表及默认选择，与设定库版本无关联。开场白可保存长篇正文，或保存按顺序排列的封面和登场角色正文。角色段落引用本卡的登场角色 ID。新聊天把姓名和头像引用随开场白选项写入 `agent_openings.payloadJson` |
| 设定库、变量配置与状态、正则、Agent 预设 | SQLite |
| 全局、角色、预设脚本的归属、列表、启停与设置 | SQLite；源码仅保存为 `author-scripts` 目录内的 `.js` 文件，库中只记录文件引用与修改标识 |
| 聊天目录、角色快照、关系索引、说话者、轮次与最终回复关系 | SQLite |
| 聊天正文、推理、工具调用、工具结果与 Provider replay state | DSH Session 日志 |
| 用户输入、工具结果和生图消息中的图片引用 | DSH Session 正式附件字段；文件由附件存储管理，回复表不保存图片 |
| 当前聊天变量、聊天内设定差异 | SQLite `chat_session_variable_states`、`conversation_setting_changes` |
| 每轮生成前／成功完成后的变量和聊天设定差异 | SQLite `conversation_state_snapshots`，按聊天、分支、Session、边界类型与阶段标识 |
| 模型提供商、模型 profile、API Key | DSH settings/profile/credentials |
| Tavily 设置与 API Key | DSH settings/credentials |
| 创作项目 | 用户工作区目录；SQLite 只保存当前需要的产品索引 |
| 显示偏好与聊天选择 | DSH settings；旧 `desktop_preferences` 在 v6 直接删除，不迁移 |

正文、代码、终端的字体与字号统一由官方主题 settings 保存，正文默认 14px；聊天显示的产品 schema 不再声明 `message_font_size` 和 `message_font_weight`，展示也不读取这些旧局部值。已有偏好 JSON 中的额外字段不参与字体计算，不自动搬到官方设置、不增加迁移或兼容分支；已保存的官方主题配置保持。行距、字距和消息间距仍使用原有产品显示偏好，不改数据库版本或 Session。

## 与 DSH Storage 的关系

当前产品数据库没有挂载 `@deepseek-ai/dsh-storage-sqlite`。该官方包是 Host 侧文档型 KV 后端，每个键对应一行 JSON；`@deepseek-ai/dsh-storage-domain` 在其上提供 schema 校验、写入串行化和 `domain/changed` 事件。它适合简单、独立、按键读写的领域状态。

ElecKoi 当前 49 张产品表需要关系、外键、排序、搜索、跨表事务和从 v1 连续迁移到当前版本。锁定版本的 DSH Storage 不提供二级索引、跨表事务或自动迁移，因此不替代这套关系型产品库。两者遵守同一所有权边界：只在 DSH Host 打开，Client 通过正式 Remote 调用；新增简单 KV 领域时先评估 `ctx.storageDomain`，新增关系型领域则进入本产品库并维护迁移链。聊天正文与轨迹仍由 DSH Session 持久化，查询索引由官方 `dsh-session-query-sqlite` 负责。

角色扮演的模型请求直接复用 DSH Session 表层消息，包括推理、工具调用、工具结果和 Provider replay state。手动编辑及显式 AI 回复提示词规则作为附加文字进入请求，原始调用参数可继续回放。官方摘要会替换模型后续使用的历史范围，原始轨迹继续保留。编辑、删除、回退和重新生成保持同一聊天与 Session ID。

角色聊天的生成归属按会话区分，切换角色、打开其他历史或新建聊天不会停止原会话。Client 中每个进行中的发送／重新生成独立持有官方 Session 引用，准备、执行与保存结束后释放；当前页面引用只控制显示。后台结果按发起会话读取，不重新选中它或覆盖当前页面的消息、草稿和生成状态，停止只指向当前会话的请求。并发状态仅存在于运行内存，不增加数据库字段、历史副本或迁移。

子代理使用独立 Session；普通派发从独立上下文开始，fork 只在建立时继承已完成历史。删除主聊天先停止运行中的后代，再按正式 `parentSession` 关系递归删除会话目录、对应角色运行配置快照与工具结果。历史子代理唤醒回复的原输入关联由现有投影从正式派发和消息事件重建，不改写会话历史或增加数据库迁移。

## 迁移链

迁移由 `packages/host/product-data/src/storage/sqlite/installSchema.ts` 在 Host 启动时原子执行：

1. v1：公共 SQL 基线。
2. v2：运行期结构整理。
3. v3：设定条目与版本引用整理。
4. v4：DSH Session/turn 绑定。
5. v5：删除废弃消息高度字段。
6. v6：删除已由 DSH 正式存储接管的模型与搜索配置表，并删除不再使用的 `generation_attempts`、`cleanup_operations`、`desktop_preferences` 与旧结构登记表 `desktop_schema`；旧设置不迁移，当前版本只以 `PRAGMA user_version` 标识。
7. v7：原子移除当前预设及其历史版本中的子 Agent 模型选择字段，并更新预设工具配置版本；子 Agent 模型授权只由 DSH Host 设置负责。
8. v8：原子删除 `chat_sessions.historyUserMessageCount` 冗余列，保留其他列、聊天标识、快照及全部有效产品关系；运行时不再写入该计数。开场白切换和编辑权限以 DSH Session 的真实用户输入、待处理输入与运行状态为准，不另存第二份用户历史判断。
9. v9：聊天保存所选开场白的变量版本编号，变量工具按该版本加载完整配置；从 v8 直接升级，旧聊天固定升级时的当前版本，保留初始值、当前值及消息。
10. v10：新增正式脚本库管理关系，保存全局、角色和预设的分组、按钮、设置、启停、源码文件引用与修改版本。角色和预设归属通过外键约束，源码正文不进入 SQLite；文件与管理关系一起提交，失败恢复原文件。
11. v11：预设和分组保存正式用途，角色扮演与创作分别保存全局选择。现有预设、分组及启用选择归为角色扮演，原编号、内容、历史版本和脚本归属不变；新增默认创作预设，仅启用创作能力。

12. v12：一次增加共享全局、角色与预设的独立 EJS显示模板库、`editor_library_versions`、`regex_libraries` 和 `conversation_state_snapshots`。正则整体启停按归属独立保存；旧库及旧正则命名版本的整体状态默认启用，原条目启停不变，已有未发布 v12 原子补齐。编辑器配置和当前版本原子保存，脚本源码版本仅持有不可变归档摘要引用。聊天变量与设定历史按正式边界统一入库，删除回复里的变量、正则快照列及旧设定历史表。归属和恢复规则见 [ADR 0037](adr/0037-editor-collections-and-versions.md)、[ADR 0038](adr/0038-conversation-runtime-state.md)。本批未发布结构统一收在 v11→v12 单步升级。
13. v13：提取独立开场白、增加全局设定库并删除独立显示模板，保留有效正文和关联。
14. v14：完整替换固定 ID 的默认创作预设及其保存版本，合并官方创作模式与产品创作能力。已超过该版本的安装通过同一个一次性入口补齐。
15. v15：移除开场白独立初值，变量初值由正式配置统一生成；已有聊天状态不回写。
16. v16：创作预设提示词改为文字常驻、必读和选读；转换当前与历史版本，旧 EJS 停用保留正文。
17. v17：变量值与来源身份一同保存、快照和回退；升级按会话关联版本建立一次来源基线，其他旧字段作为运行时项保留。
18. v18：为角色目录增加录入时间与最近编辑时间。
19. v19：转换旧 EJS 引用设定和其状态快照，保留有效正文。
20. v20：独立保存登场角色，为旧卡补一个角色。已有本地头像复制到卡片资产库，保留旧聊天使用的媒体引用。同一事务更新旧角色预设默认计划、提示词元数据和工具配置。

「隐藏工具调用过程」正文由 Host 从数据库同目录的 `hidden-tool-timeline.txt` 读取，同一本地资料中的角色预设共用。该条目固定启用。`hidden-tool-timeline-settings.json` 按预设及其版本保存位置，预设导入导出继续携带各自的位置。读取时忽略历史关闭值。数据库打开阶段的一次性搬迁先落盘位置，再从当前预设和保存版本的数据库记录中删除正文、开关、位置及位置引用字段。随包模板变动时，Host 直接替换本机文本。随包默认位置变动时，Host 更新该条目及其专用插入位置，当前默认位于最新用户输入下方。默认位置相同的版本保留手动选择。后续修改模板或位置都无需提升数据库版本。

`character_cast_members` 保存角色顺序、名字、图片资产编号和圆形取景。头像原图在角色卡资产库 `character-assets/characters/<卡片编号的 SHA-256>/blobs/<图片的 SHA-256>`。同卡相同图片共用文件。圆形头像从同一张图取景，旧卡原来就有独立圆形或方形图时保留该图。角色卡封面仍由资料页的媒体槽管理。PNG 和 ZIP 的原生角色卡内容升级到 v4，携带名册、取景和所需图片。

资料页媒体的桌面缩略图缓存在对应媒体槽的 `.thumbnails-v1/<原图文件名>/`。登场角色画廊按需加载资产库原图，浏览器用保存的取景参数显示圆形头像。

## 聊天状态与归档

新生成和聊天导入都使用 `conversation_state_snapshots`。生成前保存变量与聊天设定差异的 `before`；成功结束后，当前变量与 `after` 在同一数据库事务提交。一轮可以有多个模型请求和助手事件，完成历史仍只有一个轮次边界；工具工作文件不承担历史存储。

回退恢复该轮次开始前的变量和聊天内设定差异，删除该轮完成后的状态及后续轮次状态。重新生成失败会恢复操作前的 Session、产品状态和历史。角色卡基础设定、预设、正则和脚本的作者配置不跟随聊天回退。

`agent_responses` 仅保留旧消息的九个关系字段：`id`、`conversationId`、`turnId`、`responseIndex`、`speakerId`、`status`、`createdAt`、`runtimeThreadId`、`dshTurn`。新聊天及新导入不写回复账本；正文、执行轨迹和图片引用都属于 Session。`agent_turns.variableStateJson` 仍用于产品开场白及旧输入元数据，不用它推算新轮次历史。

数据库升级保留旧账本能明确关联轮次的状态。按用户决定丢弃缺少绑定或存在多份候选的旧回复历史，保留正文和回复关系；缺失楼层显示“无历史状态”，不阻断正常聊天。旧检查点文件退出支持，没有转存或自动删除代码。

聊天导出仍是一个 JSON 文件，内部包含产品关系、当前设定差异、状态历史和正式 Session 日志；导入时统一重映射聊天、分支和 Session 标识。归档版本为 2，与物理数据库版本 12 是不同概念。已知未发布 v12/v13/v14 的旧开发结构先精确校验，再原子整理到 v12 后进入 v13，正式升级链为 v11→v12→v13。

聊天归档导入的目标是当前选中的现存角色，不要求目标角色编号等于导出时编号。归档内部的会话归属、关系和状态仍须一致；创建新聊天时仅重绑角色归属及对应角色发言身份，不覆盖目标角色卡、作者配置或历史正文与变量值。旧角色不存在也不阻断导入，变量版本缺失继续沿既有软关联合同处理。

原生日志先通过同批官方 Session 格式目录校验，再用官方继承前缀和 seed 构造创建独立 Session，事件序号及历史投递回执保留，只有已知且在归档映射中的子会话关系随身份更新。投递回执属于原来获得接受的 Session，不能改成新编号冒充新会话已投递。所有日志写入后走官方只读打开与完整读取，成功后才提交产品聊天目录；失败沿原导入清理路径撤销本次创建，不修改原文件和已有聊天。此行为不改变归档版本或数据库结构。

聊天归档不携带本机 `session-snapshots` 运行配置。重新生成和删除消息按产品数据库中的聊天／Session 映射校验归属，读取已导入的历史状态；生成准备从当前角色、预设和会话模型建立运行配置。首次激活时尚无配置的 Agent，在本轮配置准备后补齐同一套请求与上下文装配，每个 Agent 只安装一次。导入的根会话允许编辑、删除和回退，关闭写句柄后按官方 seed 构造重建编辑后的继承边界，保留 Session ID 和旧回执原始归属，格式严格验证及失败回滚继续生效；实际子任务按 `origin: subagent` 区分，不用“有继承历史”代替子任务身份。

生成结果表的旧开发整理不占用正式迁移步骤。已运行过原开发 v9/v10 的数据库，启动时先核对全部结构，再原子删除该表并整理为当前结构；原开发 v9 补齐变量版本绑定，原开发 v10 保留已有绑定，不重新选择版本。未知结构拒绝修改，失败回滚，不清库。聊天保存只等待当前进程的工作，不保存或查询重启前的执行结果。


当前开发基线的全局与角色正则表使用 `optionsJson` 保存裁剪、深度范围和宏替换选项。缺少该字段的已知开发结构原子整理，保留已有规则，不新增业务表。独立扩展库及其读写服务已经撤除，不读取或搬运该库的数据，见 [ADR 0033](adr/0033-native-format-import-storage.md)。

脚本功能尚未实际使用，按用户确认直接采用当前文件结构，不保留旧脚本库转换或启动回退入口。现有 SQL 结构不变，不增加脚本源码迁移。角色卡导入仍把源码写入该角色的文件目录，自动保存归属。

脚本读取以实际 `.js` 文件为准。外部编辑造成源码变化时，读取更新修改标识，旧界面草稿不能覆盖已变更的源码。普通启停不重写未改变的源码。文件事务记录只用于当前操作失败和异常退出恢复，提交完成后释放，不是旧格式转换或另一份正常源码。数据库单文件备份不等于完整脚本备份，完整产品备份还须携带源码目录。

原生角色卡和预设的导出携带所属目录内的辅助模块及二进制资源；导入保留相对路径并自动关联新的所属对象，与脚本管理记录原子保存。入口正文不在附件里重复保存，辅助文件不进入 SQLite。角色或预设删除同样通过文件事务删除其所属文件；即使目录已编辑但尚未保存脚本管理记录，异常退出也按所属对象是否已提交删除恢复文件。全局脚本不随角色或预设删除。

较早开发构建创建的 v6 数据库在升级至 v7 前，先原子整理已废弃的执行、偏好与结构登记表，再执行 v6 → v7 迁移。仍有效的角色、预设、设定、变量与聊天索引数据保留，不要求清库。后续结构变化必须提升版本并追加连续迁移。

## 升级代码的清理条件

新聊天通过所选开场白的 `variableVersionId` 关联素材库中的变量版本；变量编辑器当前选中项只服务编辑，不切换已有聊天的关联。未关联、无有效开场白或关联版本缺失时，开局变量状态为 `{}`，不自动采用其他版本；缺失关联不阻断创建、继续聊天、切换开场白或聊天导入。已有聊天的初始值、当前值及历史保持，版本编号保留用于恢复同一配置，删除版本不要求先删除聊天或解除所有开场白关联。旧原稿字段和不一致初值仍由下述 v14→v15 迁移一次性修正，本轮不新增物理结构或迁移。

会话的变量关联可在「变量查看与管理」明确切换或取消，不依赖开场白存在，也不改变创作编辑器的选中版本。写入只更新原 `agent_conversations.variableVersionId`，校验目标属于本角色并核对原关联，拒绝过期操作；生成或排队期间不切换。当前值、来源身份、开局及全部历史快照不重写，新配置缺少当前值时继续使用原默认值读取与 insert 合同。同编号原配置切回后，未被后续实际写入覆盖的原值仍可按原身份读取。此入口没有新增表、字段、迁移或另一份配置存储。

聊天工具在每次使用时从变量库读取关联版本的最新目录、类型、默认值、说明、更新规则和校验；当前候选值单独属于本轮，成功后才写回聊天。运行合同中的 `defaultStateJson` 来自作者配置，不读取开局快照。新增定义可立即发现和读取默认值；尚未写入聊天的值以 `current_present: false` 明确返回，实际创建仍使用 `insert`，不会把曾被主动删除的值自动补回。默认值修改不重置已保存当前值，配置和状态在补丁异步处理期间变化会拒绝本次候选，供重新读取后再试。版本缺失时只读取已有聊天值，不虚构说明或校验规则；恢复相同编号的版本后继续读取最新配置。

变量版本中的定义默认值与 `initialStateJson` 在保存时由共享生成器同步。普通变量和静态分组按当前定义重建，只有动态键分组保留原快照中的具体条目及数据；不得因存在任意动态分组而保留整份旧初值。分组改名或移动通过原分组 ID 找回动态数据，停用及删除分组不带入新初值。导入时已求值的动态数据保留，现有聊天的初始、当前及轮次状态不随作者修改回写。

变量来源身份保存在 `chat_session_variable_states.identityJson`，和变量值在同一事务写入；历史边界使用 `conversation_state_snapshots.variableIdentityJson` 一同保存。身份记录只包含节点身份、父节点身份、来源及定义引用，不含规则、默认值或另一份变量值。作者定义引用当前关联版本和稳定条目编号；AI 给定义赋值仍属定义，配置以外新写入的项才属于 runtime。动态字典实例拥有运行时身份，其模板字段仍引用作者定义；删除容器后，不将其后代当成独立根变量。

工具目录为最新配置定义加明确归属的运行时项。同一条目改名保留身份和原值，新建同名条目具有不同编号，当前值明确缺失，只有显式创建后才写入新值；旧值在已有快照保留。作者删除、停用或改名不会清洗存档；运行时根据来源投影最新目录，旧字段不会因配置中缺席就被推断为动态变量。值与身份一起成功提交、并发校验和回退；作者 Zod 与脚本继续处理工具可见的当前状态。

v16→v17 在单个原子步骤中为两张原有表增加来源列，保留初始／当前值和全部快照的原始 JSON；升级只按会话已保存的关联版本建立一次基线：该版本中声明的字段归定义（包括停用项），其余旧字段统一作为 runtime 保留使用，不追查历史创建者。编辑器当前选中的其他版本不参与。初始值、当前值和历史快照原样保留，不套用新默认值、转换旧类型或清洗孤立字段；基线完成后，新写入和后续编辑按稳定身份处理。此前未发布的 removed_paths 内容随本步骤删除；编辑器及运行时不再维护它。迁移失败回滚结构与数据。迁移入口 `0017VariableIdentity.ts`、登记与旧结构验证分支须保留到停止支持 v16 及更早直接升级后一起退役。

聊天归档中的产品存档快照导出为 v3，外层聊天历史封装保持 v2；完整保留值、身份与历史。v1/v2 只在归档导入边界按同一简单基线转换来源，其他旧字段作为运行时项保留，正常运行只使用当前身份模型；停止支持这两种归档后删除导入转换，共用旧配置读取器等数据库迁移调用同时退役后删除。变量配置文件仍为现有格式，不携带聊天来源，也不再携带删除标记。

当前开场白合同、存储写入和导出不含独立初值字段。v14→v15 在升级事务中移除旧字段；文件导入只解析当前定义的字段，忽略其他字段，不设该字段的兼容运行分支。聊天历史中的已解析开局状态继续用于重开和历史恢复，与已退役的角色原稿字段不同。

### 统一待退役清单

- [消息页旧会话隐藏标记](../packages/host/product-data/src/domain/conversations/hiddenMessageEntries.ts) 在 Host 读取或保存 `eleckoi-display-preferences.ui` 时，把旧 `hidden_chat_ids` 按聊天目录里的角色 ID 转为 `hidden_message_character_ids`。找不到角色归属的标记直接丢弃，已有的新字段优先。下次界面偏好保存成功后，旧字段从 DSH settings 消失。只更新消息页角色入口的显示偏好。停止支持可能带该旧字段的安装直接升级与备份恢复后，删除转换函数、Product Data 方法、Display Preferences Remote 的读写调用和旧字段专项回归，保留按角色显隐的业务回归。

- [Linux `.deb` 安装结果适配](../apps/desktop/src/main/modules/updates/LinuxDebUpdater.ts) 在 Linux 用户确认安装后，用系统 APT 的事务结果判断成功，避免锁定的 `DebUpdater` 在安装失败后把依赖修复当成安装成功。适配只影响已校验安装包的系统交接，不转换应用数据。锁定上游可正确报告安装失败、授权取消和成功重启，并通过 Mint 覆盖更新及失败重试后，移除适配、更新插件中的选择、专项回归及本条登记。

- [Windows 完整安装包续传适配](../apps/desktop/src/main/modules/updates/full-installer-resume.ts) 在完整包下载中，把尚未下完的安装包和校验信息存到更新缓存根目录的 `resume/`，与 `pending/` 并列。完整包校验通过后交回更新器。确认目标已替换、切换渠道或已有可安装的更新时，清理续传缓存。锁定的上游 Windows 完整包下载能在中断和重启后续传，并通过替换目标、完整校验和清理回归后，先清理仍支持升级的安装中残留的旧 `resume/`，再移除此适配、下载和协调器接入、适配专用回归及本条登记。保留更新全流程回归。

- [角色聊天压缩计量适配](../packages/client/features/dsh-client-roleplay/src/host/conversation-context.mjs) 在角色会话发包前，按包含角色设定和提示词规则的最终请求估算自动压缩压力。范围和工具配对由 DSH 原生引擎决定。这段适配不转换持久历史。锁定的上游可以计量最终请求并在原生压缩后重建请求，且自动、手动、阈值和工具配对回归均通过时，将请求投影和预览移到官方入口，删除 Agent Loop、Compaction Basic、Token Meter 三个补丁中的对应段和登记，更新锁文件。

- [DSH 摘要请求超限恢复](../patches/@deepseek-ai__dsh-compaction-basic@0.2.2-rc.5.patch) 在自动压缩、模型拒绝聊天后的恢复或会话级手动压缩中，收到摘要请求的 `CONTEXT_WINDOW_EXCEEDED` 后改用原范围内更短、工具配对完整的前缀。仅成功摘要覆盖对应的请求历史，旧会话文件原始事件保持可读。上游在这些入口通过同样的超限、工具配对和冷读回归后，移除重试代码、启用参数及本项，刷新补丁锁定值；保留正常压缩和精确选区合同。
- [DSH 裁剪器的指定结果替换](../patches/@deepseek-ai__dsh-compaction-tool-result-pruner@0.2.2-rc.5.patch) 在角色聊天开始新回合时，为已有会话的旧工具结果生成可读回的占位，沿用官方结果配对与计量事件。上游提供按指定结果写入替换且保留配对、计量和原日志的公开接口，并通过同回合与跨回合回归后，移除补丁、依赖锁定补丁值和本项，切换同一调用点到上游接口，保留角色预设的回合规则与业务回归。

- [酒馆 V1 角色卡导入](../packages/host/product-data/src/domain/characterTransfer/characterCardFormats.ts) 在解析独立 JSON 或 PNG 内嵌角色卡时识别根层角色字段，以共用转换流程生成当前角色、设定和开场白。停止支持 SillyTavern V1 JSON 和 PNG 导入后，删除根层识别、V1 作者备注映射及专项回归。

- [Android 输入框退格补丁](../patches/@deepseek-ai__dsh-client-ui-conversation@0.2.2-rc.5.patch) 只修正会话输入框收到普通 Chromium Android 退格时的事件处理，不转换存档。锁定的官方输入组件可在文字中间和全角括号内各删除一字并保留正确光标后，移除对应补丁段、登记说明和专项回归，再刷新锁文件哈希。符号节点、选区与输入法组字仍沿官方路径。

- [PC 侧栏入口固定适配](../patches/@deepseek-ai__dsh-client-ui-sidebar@0.2.2-rc.5.patch) 在创作工作区的官方侧栏固定「自动化任务」。插件入口的固定状态只在当前侧栏生命周期内保留。锁定上游可指定固定项，并通过工作区入口及「更多」的操作回归后，移除 `fixedPanelIds` 适配、专项固定断言、补丁和锁文件登记。保留原生菜单操作回归。

- [插件页头测量适配](../patches/@deepseek-ai__dsh-client-ui-plugin-manager@0.2.2-rc.5.patch) 在插件页从隐藏恢复或官方样式到达时更新页头尺寸，避免工具栏因无效测量换行或裁切。只影响当前页面布局，不写入存档。锁定上游可在隐藏重开、样式延迟及窄屏回归中正确测量后，删除新增的尺寸检查、样式观察与登记，更新锁文件，保留页面回归。

- [会话关闭时的附件引用清理补丁](../patches/@deepseek-ai__dsh-file-reference-local@0.2.2-rc.5.patch) 在 Agent 释放时处理已经释放的提示词作用域，继续记录真实的清理异常，不改写会话日志。锁定上游能在同一 PC／Android profile 关闭回归中正常清理后，移除补丁及锁文件登记。

- [JSONL 并发刷盘和关闭补丁](../patches/@deepseek-ai__dsh-session-persistence-jsonl@0.2.2-rc.5.patch) 让正在刷盘的会话和全局保存等待同一写入句柄的关闭结果，保留真实的写入及关闭失败。缓存仍在会话日志写入后更新。上游通过并发关闭、关闭失败及两端 profile 回归后，移除这段适配及两个调用，删除针对适配的并发故障注入用例，并刷新锁文件哈希。保留两端关停缓存回归。写入租约导出沿其独立条件退役。

新增或修改一次性数据迁移、旧格式兼容或临时适配时，在同一变更登记入口、触发、数据影响、删除条件和连带范围，源代码入口同时保留 `RETIRE WHEN:`。调整旧版支持范围或升级依赖的人负责复查相关条目。清理依据是项目确认的安装升级、备份和导入支持边界。本机已升级只说明本机状态。

#### 正式 SQLite 升级链

现有 [19 步升级](../packages/host/product-data/src/storage/sqlite/installSchema.ts) 将 v1 连续升级到 v20，对应 `0002` 至 `0020`。删除任何一步之前，必须明确停止支持该步起点及更早数据库的直接升级。确认剩余链连续后，同步删除登记、旧结构验证和专项回归。关键步骤的额外依赖见下表。

#### 自动整理并写回的旧数据

每行按一组可追踪的退役事项登记。共用入口的独立转换也单列条件。例如旧「默认位置」转换与启动扫描共用调用链，还覆盖旧预设文件。

| 入口 | 何时可以清理 | 必须一起处理的范围 |
| --- | --- | --- |
| [创作预设旧「默认位置」转换](../packages/shared/src/contracts/presets/builtIns.ts) | 停止支持携带 `agent_tool`＋`required` 创作提示词的数据库、备份与预设文件。旧文件可以是 v3，须按条目字段核对 | 预设初始化、读写和导入共用此规则，将旧条目移到「系统指令」，保留正文和开关。删除自动换位、位置顺序计算与旧条目专项回归。启动扫描另见「旧预设缺少必需提示词的启动补齐」 |
| [正式角色预设升级](../packages/host/product-data/src/storage/sqlite/migrations/0020CharacterCast.ts)与[预设导入转换](../packages/host/product-data/src/domain/agentPresets/upgradeFinalRoleplayPreset.ts) | 正式停止支持 v19 及更早库直升后，移除数据库转换函数、调用和专项回归。受支持的预设导入也不再接受旧默认计划和位置后，移除共用转换器、导入调用和专项回归 | v19→v20 事务和旧预设导入更新默认标题、位置名称和默认计划。数据库升级补齐缺失的回复工具组，保留已关闭的选择。提示词正文从文件读取。 |
| [旧自动配图来源](../packages/client/features/dsh-client-roleplay/src/host/generated-image-result.mjs) | 支持的 Session 与导入中没有从 `ACTION_CALL` 文本指令生成的图片 | 旧图重新生成时从原助手事件读取分镜。退役时删除旧文本解析、无 `replyCallId` 的重生图分支和历史回归。保留通过原回复工具调用查找分镜。 |
| [单发言者回执](../packages/host/product-api/src/roleplayReplyText.ts)与[旧子代理发言](../packages/host/product-api/src/roleplayReplyMessages.ts) | 核对仍支持的 Session 历史与导入来源，确认回执统一使用 `speakers` 且已完成的子代理回复统一保存 `blocks` | 打开聊天、读取历史或编辑原有回复时，读取旧 `speaker` 及子代理单发言者正文，保留角色身份和原正文。届时同步移除 Host、[Client 投影](../packages/client/features/dsh-client-conversations/src/client.js)的旧字段读取及其专项覆盖，保留实时子代理正文与新分段编辑。 |
| [旧角色名参数读取](../packages/client/features/dsh-client-conversations/src/client.js)与[旧回执正文键](../packages/host/product-api/src/roleplayReplyText.ts) | 核对受支持的 Session、历史回放、恢复和导入来源，确认已无以角色名为外层键的回复，而且成功回执都有明确的正文键 | 读取旧主对话和子代理工具投影及编辑旧回复时，按原工具参数关联角色与正文。退役时一并移除旧流式分支、回执的角色名键回退、旧格式识别和相应的回放、编辑与混合历史覆盖。 |
| [开发 v2、v6 同版本整理](../packages/host/product-data/src/storage/sqlite/installSchema.ts) | 分别停止支持对应开发基线直接升级 | 对应整理函数、专用入口和 fixture；v2 共享整理函数仍被 `0002` 使用时继续保留 |
| [模型设置 schema v0/v1 → v2](../packages/client/features/dsh-client-models/src/index.js) | 支持的升级和 profile 恢复入口均已保存至少 schema v2 的设置 | 旧 schema 转换、专用常量与用例；函数和启动调用须等两段整理均退役，保留当前设置合同和插件装配 |
| [旧子 Agent 占位路由](../packages/client/features/dsh-client-models/src/index.js) | 停止支持 v0.2.3 之前版本直升，且支持的 profile 恢复入口不再携带该路由 | 占位路由过滤、专用常量与用例；与模型设置 schema 转换分别核对 |
| [旧实体化预设 ID](../packages/client/features/dsh-client-roleplay/src/host/agent-preset-bridge.mjs) | 支持恢复的 Session、快照、导入及历史回退入口均不会再选中实体化预设 ID，且对应旧版本直升已退役 | 启动、准备或关闭写入句柄后的转换用 DSH 已注册的消息规则读取完整历史，仅追加当前选择并更新预设快照。删除 `migrateStoredPreset`、`legacyPresetId`、扫描、相关调用和含图片移出的迁移回归。保留当前预设注册、重组和恢复服务 |
| [创作工作室旧散列预设 ID](../packages/client/features/dsh-client-creator-studio/src/host/runtime.mjs) | 停止支持会产生旧散列 ID 的版本直升，且受支持的恢复、导入及历史回退入口均不会再选中 `eleckoi-creator-<64位散列>` | 启动、打开和编辑回退时用 DSH 已注册的消息规则重建完整历史，追加当前选择及必要的工作室标记。删除转换、识别、扫描、相关调用、失败隔离、旧生成文件清理和含图片移出的迁移回归。保留当前预设注册、重组和正常恢复 |
| [profile 内置 bundle 登记](../apps/desktop-host/src/desktopPluginBundles.ts)、[Tavily 首次选择](../apps/desktop-host/src/desktopPluginHost.ts) | 支持的升级和 profile 恢复入口分别已完成 `bundles-v9`、`tavily-bundle-v1` 登记 | 各自的一次性函数、调用及旧 profile 用例；保留新 profile 初始化和用户启停选择 |
| [Android 前端 bundle 登记](../apps/android-host/src/androidPluginBundles.ts) | 受支持升级及 profile 恢复来源均已完成 `frontend-bundles-v2`、`frontend-bundles-v3`；不能以某台手机已升级为依据 | 删除 `registerAndroidFrontendBundles`、`frontendUpgrades`、启动调用和仅验证旧 profile 的用例；保留新 profile 初始化、用户选择及正常的 `registerAndroidMobileBundle` 平台必需项约束 |
| [旧 HTML 资源组合替换](../packages/client/features/dsh-client-html-resources/src/profile.ts) | 桌面及 Android 的受支持旧 profile、备份恢复均不再选择两个已移除的资源 bundle | 删除 `replaceHtmlResourceBundles`、`obsoleteBundles`、两端一次性登记中的调用和专用用例；保留当前资源 bundle、正常初始化及用户主动停用选择 |
| [旧请求投影缓存清理](../packages/client/features/dsh-client-roleplay/src/host/request-cache-retirement.mjs) | 停止支持携带 `eleckoiRequestContexts`／`eleckoiRequestInput` 缓存行的旧版本直升，且受支持恢复样本不再含这些行 | 删除 `retireRequestContextCache`、roleplay 启动调用与专用回归；保留官方投影缓存及其他检查点。此入口只删除旧派生行，不改 Session 日志和产品业务表 |
| [会话摘要缓存 → v5](../packages/client/features/dsh-client-roleplay/src/host/conversation-preview.mjs) | 受支持的直升和备份恢复样本均无 v5 之前的摘要行 | Host 启动时从原日志重算派生摘要，摘要取与选角调用同次提交的普通正文。删除 `rebuildConversationPreviewCache`、启动调用和专用缓存重算回归，保留正文摘要投影 |
| [自动插画配置 v4/v5 → v6](../packages/host/product-data/src/domain/agentPresets/autoIllustrationUpgrade.ts)、[数据库打开入口](../packages/host/product-data/src/domain/agentPresets/prepareAgentPresetStorage.ts)、[导入入口](../packages/host/product-data/src/domain/agentPresets/AgentPresetImportCodec.ts) | 受支持的存量预设、保存版本和导入文件均不再携带旧工具组自有的插画配置；存储升级与导入兼容分别确认 | 删除 `upgradeIllustrationConfiguration` 及启动调用、`illustrationFromPortable` 的旧分支、共用升级函数和各自专用回归；保留当前插件插画配置及其他预设读写 |
| [内置扮演预设旧名](../packages/host/product-data/src/domain/agentPresets/prepareAgentPresetStorage.ts) | 支持的安装和恢复来源都已改用当前默认名，或用户自行改过名 | 数据库打开时仅将固定 ID 下的旧默认名更新为「默认扮演预设」。删除旧名更新语句和专项测试，保留当前默认名称和用户自定义名称 |
| [旧预设必需提示词补齐](../packages/host/product-data/src/domain/agentPresets/prepareAgentPresetStorage.ts) | 所有受支持的数据库及备份都已有当前必需条目和位置，且无需再写回旧「默认位置」 | 数据库打开阶段使用同一份设置快照检查当前预设及保存版本。删除 `ensureRequiredEntries`、启动时传给扫描的读取函数及补齐专项测试，保留默认种子、当前校验与旧文件导入规则 |
| [隐藏工具调用过程搬迁](../packages/host/product-data/src/storage/sqlite/migrations/hiddenToolTimelineFiles.ts) | 正式停止支持仍在 SQLite 保存这条正文、开关或位置的安装及旧库恢复来源 | 设置文件尚未完成搬迁时，将每个角色预设及保存版本的位置转入文件，并清除库中旧字段。删除 `prepareHiddenToolTimelineFiles`、数据库打开阶段调用、向设置文件事务传入搬迁结果的参数及专项测试。改由设置文件读取启动快照，保留两个文件的正常读写及随包位置更新 |
| [旧开发 v9/v10、v12/v13/v14 整理与正则列补齐](../packages/host/product-data/src/storage/sqlite/installSchema.ts) | 分别停止支持带生成结果废表的开发 v9/v10、缺正则整体开关的开发 v12、带旧状态表的开发 v12/v13/v14，以及缺 `optionsJson` 列的结构；各来源独立判断 | 删除对应分支、专用旧 SQL／校验参数和用例。正则列补齐随其启动调用及缺列校验宽容分支一起删除；保留当前 SQL、当前完整性校验和仍受支持的正式升级链 |
| [默认创作预设一次性替换](../packages/host/product-data/src/domain/agentPresets/defaultCreatorPresetUpgrade.ts)、[v13→v14 入口](../packages/host/product-data/src/storage/sqlite/migrations/0014CreatorWorkspace.ts) | 后续版本正式停止支持未完成本次替换的安装与备份恢复；v13 入口另须等到停止支持 v13 及更早直接升级 | 删除替换函数、启动调用、完成标记及专用回归；按支持边界删除 0014 与登记，保留正常新建使用的默认内容工厂、自建预设和全局选择 |
| [旧 DeepSeek 扩展选择整理](../packages/client/features/dsh-client-web-search/src/profile.js) | 受支持 profile 和恢复入口均不再引用 `eleckoi-deepseek-api` | 删除 `retireDeepSeekExtensionSelection`、桌面／Android 启动调用和旧选择回归；保留用户凭据及未使用的配置。当前官方 Search／Fetch 选择与 Messages 模式不随之删除 |

#### 旧格式导入、读取及清理

旧聊天中先选角、再发普通正文的记录继续由 [Host 历史投影](../packages/host/product-api/src/roleplayReplyMessages.ts)、[Client 展示](../packages/client/features/dsh-client-conversations/src/client.js)和[会话摘要](../packages/client/features/dsh-client-roleplay/src/host/conversation-preview.mjs)读取。编辑时，[Host](../packages/host/runtime/src/sessionRoleplayReplyEdit.ts)根据原正文范围修改对应的助手消息。等正式支持的会话、备份和导入都不再包含该格式时，一起移除旧选角状态、正文分支、正文范围编辑和对应回归。新版只生成正文随工具调用提交的记录。

[扮演计划](../packages/shared/src/contracts/presets/roleplayPlan.ts)读取旧预设时更新精确匹配的旧默认收尾步骤，用户自定义步骤仍按原文使用。等支持的预设、保存版本和导入不再包含该旧默认步骤时，删掉替换分支与专项回归。

Agent 聊天显示的旧默认尺寸由 [DSH 显示偏好读取](../packages/shared/src/contracts/settings/schemas.ts)识别。当未登记版本的 Agent 配置仍匹配旧 48px 头像、16px 名字及其余默认参数时，仅更新这两个尺寸，独立保存的气泡开关继续有效。读取只生成规范快照，下一次正常保存带上该版本标记。停止支持仍可能携带未标记旧配置的安装和备份后，同步删除旧默认对象、读取分支、版本标记和专项回归。SQLite 结构不变。

| 入口 | 何时可以清理 | 必须一起处理的范围 |
| --- | --- | --- |
| [旧 EJS 引用设定文件导入](../packages/shared/src/foundation/legacySettingReferences.ts)、[聊天设定状态解码](../packages/host/product-data/src/domain/settingLibraries/legacySettingState.ts) | 停止支持含旧动态模式字段的角色卡、设定库、预设及聊天归档导入 | 导入时去掉旧标记、关闭原引用条目的触发规则并保留正文。删除各导入边界的转换和专项回归。聊天状态解码器等 v18→v19 升级和聊天归档导入均退役后，再连同公开导出一起删。共享标记转换器等最后一个旧格式调用退役后删除 |
| [创作预设 v1/v2 文件提示词转换](../packages/host/product-data/src/domain/agentPresets/AgentPresetImportCodec.ts)、[共用转换器](../packages/shared/src/foundation/legacyCreatorPrompts.ts) | 停止支持 ElecKoi 预设 v1/v2 文件导入；共用转换器还须等待 v15 及更早数据库升级退役 | 删除旧文件版本登记、legacyCreator 参数／转换分支及专用回归；最后一个调用退役后删除共用转换器，保留当前 v3、创作格式校验、普通保存与角色扮演能力 |
| [生成预设的旧插件标识](../packages/client/features/dsh-client-roleplay/src/host/preset-definition.mjs) | 全部受支持的生成预设已重新生成并使用当前包名，旧标识恢复回归确认不再需要 `eleckoi:agent-preset/*` 转换 | `resolveRuntimePlugin` 中的旧标识转换分支及专用旧标识用例；保留当前包名、嵌套组合遍历、语言资源及正常加载校验 |
| [旧预设的工具结果中段裁剪插件](../packages/client/features/dsh-client-roleplay/src/host/preset-definition.mjs) | 全部受支持的持久运行预设已重新生成且不含旧裁剪插件，旧会话升级恢复回归证明无需过滤仍能正常加载 | `currentPlugins` 中针对旧裁剪插件的过滤、`retiredPruner`、`retiredPrunerUrl` 及专用用例；另一项旧插件过滤仍保留时继续保留共用函数和调用，正常摘要压缩保留 |
| [旧预设挂载的图像生成处理器](../packages/client/features/dsh-client-roleplay/src/host/preset-definition.mjs) | 全部受支持的 Session 预设已重新生成且不含原预设级图像处理器 | 删除 `oldImage`、对应过滤及专用用例。最后一个旧插件过滤退役后再删除 `currentPlugins` 和调用 |
| [旧上传文件工具的组合适配](../packages/client/features/dsh-client-roleplay/src/host/preset-definition.mjs) | 升级、恢复与回退能接触到的生成预设都带原生 `dsh-tool-fs`，且已无 `uploaded-file-tools` | 加载生成预设时过滤旧插件并补入原生读取器。一起删除过滤条件、补入分支及专项回归，保留当前正式组合 |
| [Session 配置废字段过滤](../packages/client/features/dsh-client-roleplay/src/host/session-snapshot.mjs) | 受支持升级、备份及恢复来源均已重新生成不含旧文件中转字段的配置快照 | 删除 `retiredRuntimeFields`、`configuration`、读写中的过滤调用和专用回归；保留当前快照读写、原子提交、子会话继承及每轮模型配置。字段清理不能作为恢复旧正文或旧文件的入口 |
| [聊天归档 v1 状态转换](../packages/host/product-data/src/domain/conversations/ConversationArchiveRepository.ts)、[共用旧账本解码](../packages/host/product-data/src/domain/conversations/legacyConversationStates.ts) | 停止导入旧版内部存档快照 v1；共用解码器还须等待 v11 及更早数据库及相关开发库升级来源退役 | 删除 v1 白名单、转换及旧设定状态分支和专项回归。共用解码器与 [0012 状态转换](../packages/host/product-data/src/storage/sqlite/migrations/conversationStateStorage.ts) 的最后调用一起清理 |
| [聊天归档中 v1/v2 快照的变量来源转换](../packages/host/product-data/src/domain/conversations/ConversationArchiveRepository.ts) | 停止导入 v1/v2 内部快照，归档只接收带来源身份的 v3 快照 | 删除旧快照白名单和变量／开场白来源补齐分支及专项回归。共用读取器等 v16→v17 数据库步骤退役后一起删除。外层聊天归档版本另行维护 |
| [ElecKoi 预设 v1 导入](../packages/host/product-data/src/domain/agentPresets/AgentPresetImportCodec.ts) | 正式停止支持 ElecKoi 预设 v1 文件导入；该条件与模型配置 schema v1、插画配置 v4/v5 相互独立 | 删除白名单中的 v1、无需 `purpose` 的旧文件分支及专用回归；v2/v3 必须校验用途，其他受支持的外部预设格式保留；共用创作转换按上行等待最后调用退役 |
| [角色卡 v1 开场白提取](../packages/host/product-data/src/domain/characterTransfer/legacyOpeningSnapshot.ts)、[导入调用](../packages/host/product-data/src/domain/characterTransfer/CharacterTransferService.ts)、[共用旧条目解码](../packages/shared/src/foundation/legacySettingOpenings.ts) | 停止导入不含独立开场白的 v1 角色卡；共用条目解码还须等待 schema v12 及更早升级来源退役 | 删除 v1 卡的开场白转换及专用回归；共用解码器和 [0013 开场白提取](../packages/host/product-data/src/storage/sqlite/migrations/characterOpenings.ts) 的最后调用一起清理，保留当前独立开场白配置 |
| [早期 v2 角色卡开场白版本结构](../packages/shared/src/foundation/characterOpenings.ts)、[导入分支](../packages/host/product-data/src/domain/characterTransfer/CharacterTransferService.ts) | 正式停止支持含开场白 `versions` 的早期未发布 v2 角色卡 | 删除旧结构 schema、`decodeLegacyCharacterOpeningVersions`、导入识别及专用回归；保留当前消息合并与独立开场白列表 |
| [v3 设定库内嵌开场白导入](../apps/web/src/modules/settingLibraries/model/settingLibraryTransfer.js)、[Client 分流](../packages/client/features/dsh-client-character-configuration/src/client.js)、[Remote](../packages/host/product-api/src/index.ts)、[Host](../packages/host/product-data/src/index.ts) | 正式停止支持含固定开场白条目的 v3 设定库文件导入 | 一起删除旧条目解码、`openingImport`、追加分支、`importSettingLibrary` Remote 和 Host 方法及专用用例；保留普通设定库文件导入及当前独立开场白读写 |
| [旧待提交输入的附件引用](../packages/host/product-data/src/domain/conversations/MessageRepository.ts)、[生图删除保护](../packages/host/runtime/src/generatedImageCleanup.ts) | 受支持的旧库及备份中有效附件引用均已能从正式 Session 取得，且迁移后仍通过删除保护回归 | 生图删除前仍会查询 `agent_pending_inputs`。随版本化清理移除旧表、`listInputImageReferences` 和公共 Host 合同，保留 Session 附件保护 |
| [角色自定义背景的旧字段兼容](../packages/shared/src/contracts/characters/chatBackground.ts)、[角色保存](../packages/host/product-data/src/domain/personas/CharacterRepository.ts) | 受支持旧库和备份已有独立的自定义背景数据，现有写入统一保存自定义模式标识 | 读取时兼容 `chatBackground` 直接存图片的角色，保存时写出独立背景数据。删除旧字段解析及专项回归，保留当前模式、用户图片和显示参数 |
| [已补回聊天的统计标记](../packages/client/features/dsh-client-roleplay/src/host/history-stats-projection.mjs)、[历史回退读取](../packages/host/runtime/src/sessionRewind.ts) | 支持恢复的已迁移日志完成等价统计及回退转换，旧标记重放结果保持正确 | 删除旧标记分支、专用状态、回退读取和旧日志用例，保留当前保留输入的续接和统计 |
| [旧请求投影信封过滤](../packages/client/features/dsh-client-roleplay/src/host/conversation-context.mjs)、[轨迹过滤](../packages/host/runtime/src/trajectory.ts) | 支持恢复和导入的旧日志均已不含该插件消息 | 删除按正式来源过滤旧信封的分支及专项回归，保留当前内存请求装配和轨迹投影 |
| [历史 Session 只读轨迹解码](../packages/host/runtime/src/trajectory.ts) | 停止支持须转换的历史日志、归档预览及子会话事实来源 | 删除 `collectHistoricalChildren`、历史格式读取分支及专项回归，保留当前格式、损坏检测和尾部恢复 |
| [桌面旧 Host Cookie 清理](../apps/desktop/src/main/platform/electron/dshClientDocument.ts)、[认证后的入口](../apps/desktop/src/main/platform/electron/mainWindowPlugin.ts) | 锁定官方桌面实现移除旧 `dsh-auth-*` Cookie 清理，升级认证回归通过 | 删除认证后的后台旧 Cookie 清理、两处调用及专项回归，保留当前 Host 认证和失败记录 |

#### 临时接口与平台适配

| 入口 | 何时可以清理 | 必须一起处理的范围 |
| --- | --- | --- |
| [六个旧产品错误码](../packages/shared/src/foundation/DesktopError.ts)、[错误转换](../packages/shared/src/foundation/failure.ts) | [创作项目 Repository](../packages/host/product-data/src/domain/creatorStudio/CreatorProjectRepository.ts) 等剩余生产抛出点已改用对应契约码，并通过边界和错误呈现回归 | 删除旧码、`DesktopErrorCode`、联合类型旧分支、转换及专项回归，保留当前产品错误合同 |
| [Android 文件发布适配](../native/android-runtime/README.md) | 锁定官方 JSONL 和附件实现在 Android 沙箱内通过独占发布、冲突、失败恢复及持久化验收，能够使用官方发布路径 | 分别删除对应归档替换与锁。两条引用都退役时删除共用发布模块与原生入口 |
| [编辑器请求主窗口打开插件设置](adr/0043-editor-main-window-plugin-navigation.md) | 官方桌面支持跨窗口定位插件设置，且编辑器草稿、焦点与导航权限回归通过 | 一起移除 [Main](../apps/desktop/src/main/platform/electron/mainPluginNavigation.ts)、[Preload](../apps/desktop/src/preload/pluginNavigation.ts)、[Renderer](../apps/web/src/app/services/pluginNavigation.js) 的兼容桥及专项回归，调用改用官方入口 |
| [挂载会话的标题栏信息投影](../packages/client/features/dsh-client-shell/src/client.js) | 官方 Session 窗口组件能独立识别已挂载的 Conversation，并通过角色聊天和工作室切换回归 | 移除为产品 Conversation 增加的面板信息注册和订阅，保留当前导航及会话挂载 |
| [Android 侧栏抽屉开关与样式](../packages/client/features/dsh-client-shell/src/client.js)、[抽屉样式](../apps/web/src/mobile/mobile-drawer-presentation.css) | 官方布局分别支持 Android 显式抽屉选项和等价展示合同，并通过手机／平板抽屉验收 | 按上游能力分别移除 `setSidebarDrawer` 的产品接入、对应依赖补丁及样式适配，保留当前导航结构 |
| [Agent 工厂句柄与写入协调](../packages/client/features/dsh-client-roleplay/src/host/agent-preset-bridge.mjs) | 官方工厂在获得写入句柄前提供等价接管，并返回已归属的句柄，恢复、编辑和回退回归通过 | 删除 `installAgentHandleTracking` 适配、相关依赖补丁和专项回归，保留正式 Session 生命周期 |

#### 随正式数据库迁移一起维护的依赖

- [0004](../packages/host/product-data/src/storage/sqlite/migrations/0004DshTurnBinding.ts) 与 [旧设定格式辅助](../packages/host/product-data/src/storage/sqlite/migrations/settingEntryFormat.ts) 一起清理。
- [0012](../packages/host/product-data/src/storage/sqlite/migrations/0012EditorConfiguration.ts) 和相关开发库入口共享 [旧会话状态](../packages/host/product-data/src/storage/sqlite/migrations/conversationStateStorage.ts)、[旧正则目标](../packages/host/product-data/src/storage/sqlite/migrations/removedRegexTargets.ts) 和 [正则整体开关](../packages/host/product-data/src/storage/sqlite/migrations/regexLibraryEnablement.ts) 辅助。最后一个调用退役后再删共用模块。
- [0013](../packages/host/product-data/src/storage/sqlite/migrations/0013RemoveDisplayTemplates.ts) 与 [旧开场白抽取入口](../packages/host/product-data/src/storage/sqlite/migrations/characterOpenings.ts) 一起清理。旧角色卡解码器仍按文件导入的支持范围保留。
- [0014](../packages/host/product-data/src/storage/sqlite/migrations/0014CreatorWorkspace.ts) 有独立的默认创作预设启动替换，分别按表中条件退役。[0015](../packages/host/product-data/src/storage/sqlite/migrations/0015OpeningVariableState.ts) 随步骤移除旧开场白和变量初值升级的专项回归。
- [0016](../packages/host/product-data/src/storage/sqlite/migrations/0016CreatorPrompts.ts) 和 [0017](../packages/host/product-data/src/storage/sqlite/migrations/0017VariableIdentity.ts) 分别与旧创作预设、聊天快照共享解码。数据库和文件侧均退役后再移除共用辅助。
- [0019](../packages/host/product-data/src/storage/sqlite/migrations/0019SettingReferences.ts) 在 v18→v19 升级时转换旧引用条目及聊天快照，正文保留，遇损坏数据整步回滚。停止支持 v18 及更早版本直接升级后，删此步骤、注册及 `conversation-state-storage.test.ts` 的升级和回滚断言。聊天归档导入仍受支持时保留共用解码和导入断言。
- [0020](../packages/host/product-data/src/storage/sqlite/migrations/0020CharacterCast.ts) 在 v19→v20 升级时补一位登场角色。缺少正式建表语句时用数据库结构不符的失败码中止升级。[媒体补迁移](../packages/host/product-data/src/domain/personas/legacyCharacterCast.ts) 在 Host 打开时按摘要复制旧图，续跑不会重复创建资产。支持范围排除 v19 及更早版本，且受支持数据库的 `pendingLegacyMedia` 皆为 0 后，删 SQL 步骤、注册、旧表校验分支、Host 补手续与 v19 升级专项回归。用后续 schema 版本移除标记列。聊天和旧封面媒体仍各自按当前合同保留。
- [旧卡导入补登场角色](../packages/host/product-data/src/domain/characterTransfer/CharacterTransferService.ts) 为无名册的 PNG、ZIP 或酒馆卡创建一个登场角色。停止支持这些旧格式后，再删该入口及旧卡导入回归。数据库迁移和旧格式导入都退役后，删除共用的旧头像整理代码。
- [0018](../packages/host/product-data/src/storage/sqlite/migrations/0018CharacterCatalogActivity.ts) 与 `installSchema` 对 v17 及更早结构的角色目录时间检查一起清理。

#### 锁定依赖补丁

[pnpm-workspace.yaml](../pnpm-workspace.yaml) 是补丁的精确登记源，当前 40 项，含产品补丁及按 DSH 锁定版本继承的补丁。其中 [旧 Session v3→v4 系统开头修复](adr/0026-legacy-session-system-head-migration.md) 专用于旧日志，在官方迁移通过同一批历史样本后退役。其他补丁按各自依赖版本和运行证据逐项核对。

DSH rc.3 不新增产品 SQL 迁移。产品子代理归属、名称和派发索引及其旧参数读取已删除，不再重建这套历史关联；重新生成所需的输入身份投影通过官方缓存版本机制重算，不改写 Session 日志。桌面沿同版本官方代码在认证后后台清理旧 `dsh-auth-*` Cookie，失败只记日志，不阻挡启动；该清理随官方实现维护和退役，不自建旧版本支持策略。聊天事件和账号凭据保持。

原始错误记录补丁 `@deepseek-ai__dsh-api-gateway@0.2.2-rc.5.patch` 不修改 Session、数据库或 Remote 协议，只将折叠前的调用／流失败送入官方 Logger。上游提供原始异常与 endpoint 的等价记录、两种正式 profile 诊断回归通过后，删除该补丁、`pnpm-workspace.yaml` 登记及锁哈希；共用 Host exporter 和两端已有持久诊断仍保留。

依赖补丁退役时同步移除对应补丁文件、登记及锁文件引用，保留仍验证当前产品功能的回归。构建器依赖收集修正来自 [electron-builder 官方修复 #10323](https://github.com/electron-userland/electron-builder/pull/10323)。

0.2.2-rc.1 升级没有新增产品 SQL 迁移步骤，仍为 v15。模型选择与工具执行器的变化已直接按新版公开合同改装当前源码；产品不再使用旧 `tools.mode` 或 `DSH_TOOLS_MODE`，没有增加运行时猜测旧配置并自动改写的兼容层。用户自建组合里的旧执行配置应按同版官方指南改成显式执行器插件，不能据此删除仍支持的产品数据升级入口。

本次审计已退役的旧架构残余包括未装配的 Electron 目录／文件适配器、旧网页作者会话／输入桥及事件接收端、旧作者运行库内联加载器与构建插件、闲置聊天等待／拖入组件及鲸鱼资源、闲置轨迹标题和独立行组件、未使用的预设模型绑定与旧预设投影模块、未使用的消息媒体拆分模块；相应只覆盖孤立实现的测试和样式同步删除。脚本资源调用链现只抛契约错误码，已删除接口中孤立的旧 `CONFLICT` 判断。当前作者 SDK、HTML 静态资源、外部格式兼容、官方输入与轨迹组件保留。旧 `SqliteDatabase` 自主管理实现没有生产消费者，已移至 `tests/helpers/SqliteDatabase.ts`，27 个回归的构造入口随之更新；生产目录只保留 DSH Host Repository 使用的存储类型合同。

本次审计还退役聊天 Hook 的旧双订阅兜底：正式服务及主窗口、独立聊天入口都已提供 `getChatSnapshot`／`subscribeChat`，故移除 `getLegacyChatSnapshot`、`createLegacyChatSubscription` 及选择旧接口的分支；既有流式、取消、删除、重新生成与会话隔离回归改用当前接口继续保留。服务的独立详情／流快照仍有作者运行时等正式消费者，不随这项 Hook 兜底一起删除。

Host 启动不再逐个修复旧请求上下文标记、补写旧角色聊天输入或重放这些聊天的全部投影。正式 Session 格式迁移随官方打开入口执行，已经转换的聊天继续按正式消息和统计投影读取。残留的不受支持日志保留原文件，打开对应会话时沿正式 Session 读取入口返回错误。消息改写后仍刷新目标会话的投影，异常退出后的响应状态仍由 [启动恢复](../packages/host/product-data/src/storage/sqlite/recoverInterruptedState.ts) 处理。

删除恢复或迁移入口时只移除其专用用例；新建、重开、备份、完整性、当前模型请求、预设重组和重新生成等正常路径的验证继续保留。

角色对话只生成、注册固定的 `eleckoi-active`，切换全局预设、模型和工具配置时更新同一个生成文件。Host 启动按正式会话头识别旧实体化预设，恢复前通过官方 Session Persistence 追加当前全局预设选择，并将仍引用旧 ID 的运行快照切到当前 ID；不注册旧声明或别名，不读取、删除历史生成文件，也不新增数据库迁移。打开准备和关闭写入句柄后的编辑边界复用同一入口，覆盖首轮删除、重新生成或失败回滚重新暴露旧头部选择的情况；转换不会删除或替换原消息、会话身份及产品数据。不支持或损坏的单个历史日志明确记录转换失败，不阻断其他会话启动；后续访问仍报告原错误。

创作工作室旧散列预设整理在 Host 启动发现旧生成目录时执行；打开或编辑回退到旧预设选择的会话也调用同一转换。通过官方 Session Persistence 追加当前预设选择，保留原 Session ID、消息、标题和编辑目标；确认转换成功后，只删除对应的生成 `preset.json` 与空目录。第一轮删除或重新生成可能回退掉全部事件，只允许使用本次编辑前已校验的工作室状态补回标记，并在恢复 Agent 前持久追加当前预设选择；普通打开与启动转换仍要求存在工作室标记，不依据旧预设名称猜测编辑目标。没有产品数据库结构变更，不删除用户创作预设或聊天。历史回退仍可能重新暴露旧选择，因此本机完成一次整理不能单独作为移除代码的依据；本次补回随同表中该转换入口一起退役。

生成预设中的旧 `eleckoi:agent-preset/*` 标识由 [preset-definition.mjs](../packages/client/features/dsh-client-roleplay/src/host/preset-definition.mjs) 在内存中转换为当前包名，不修改产品数据库或历史声明。全部受支持生成文件重新生成、旧标识恢复回归确认不再需要转换后，删除该分支及对应旧标识用例；当前包名及语言资源校验继续保留。

## 删除与文件

- 删除角色时级联删除其产品关系和聊天索引。
- 删除聊天或清空记录时，产品索引与对应 DSH Session 使用同一聊天标识处理，不创建分叉会话。
- 工作室的工作区会话删除通过现有 Host 编辑服务处理：一并删除关联子会话、日志及投影目录、运行快照与工具结果，解除官方工作区成员、置顶和归档记录；共享图片仍有其他引用时保留，项目目录文件不删除。清理失败保留日志供重试，并向调用方报告失败。
- 媒体文件由 Host 的 `LocalMediaStore` 写入；数据库只保存稳定媒体引用。Electron 的媒体协议只负责只读响应。
- 不再使用数据库清理任务表。DSH Session 文件生命周期交给正式 Session API，产品媒体删除由拥有该文件的 Host 操作在业务事务边界内执行。

## 验证

- `pnpm check:database-schema`：51 张公共表、2 个视图与生成文件一致。
- `pnpm test`：覆盖 v1 至 v20 迁移、未发布开发库整理、失败回滚、外键、重启持久化、角色与媒体、设定、变量、正则、预设、脚本库、聊天索引和 Remote 写入。
- `pnpm rebuild:electron && pnpm check:electron-sqlite`：使用 Electron 的真实原生 SQLite ABI 创建公共结构，核对 51 张业务表、2 个视图、`user_version = 20`、冗余列缺失、外键和完整性。

架构决策见 [ADR 0018](adr/0018-dsh-host-owns-product-data.md)。

数据库 v12→v13 删除独立显示模板表及其编辑器版本，并将角色多开场白提取为独立存储；正则与脚本版本逐行保留。旧模板不转换为正则，运行时不提供旧配置读写入口。历史升级步骤保留以支持受支持数据库连续升级。

## v13 到 v14：默认创作能力

`0014CreatorWorkspace` 与数据库打开入口共用 `upgradeDefaultCreatorPreset`，通过固定 ID `agent-preset-creator` 识别内置默认预设，不匹配名称、旧指引或旧工具组合。按本次用户要求，即使该默认预设已被自行编辑，也在同一事务中完整替换资料、提示词、目录、插入位置、工具及配置、正则和脚本配置；所有已保存的预设版本同步替换，保留预设与版本编号。默认工具包含创作能力、本地工作区、任务与工作流、多代理协作、联网搜索和插件发现。独立创建或导入的创作预设、角色扮演预设、全局选择与已有会话保持。

已运行旧 v14 升级的数据库也在首次初始化时补做同一替换，无需再次提升数据库版本或清库。完成标记 `builtin_creator_workspace_upgrade=1` 只存在固定内置预设的当前 contents 中，不随预设导出；写入与完整替换同一事务提交，失败回滚并可重试，后续启动不重复覆盖用户的新编辑。脚本与正则的独立命名配置一并清除，避免切换后恢复旧配置；不执行脚本，也不直接删除原磁盘源码或头像文件。物理结构仍为 v17、49 表、2 视图。

这是本轮一次性升级，不建立长期默认预设同步机制。后续版本正式停止支持尚未完成该替换的安装及备份恢复时，删除替换函数、启动调用、完成标记和专项回归，正常新建用的默认内容工厂保留；历史 `0014` 及其调用仍须遵守受支持连续迁移链的删除边界。

## v14 到 v15：开场白与变量初值

[`0015OpeningVariableState`](../packages/host/product-data/src/storage/sqlite/migrations/0015OpeningVariableState.ts) 仅在升级事务执行一次：移除角色开场白及设定／预设原稿中已退役的独立初值字段；根据保存的变量定义重建各版本静态初值，同时保留动态字典的具体条目，修复“默认值已改、开局仍读旧值”的存量配置。变量版本编号、开场白绑定、其他原稿和现有聊天的绑定、初始／当前／轮次状态不重写。失败整步回滚，重启不会重复整理；表数与视图数保持不变。该步骤保留用于受支持旧数据库的连续升级，不属于正常读写的兼容分支。

## v17 到 v18：角色目录时间

`0018CharacterCatalogActivity` 新建 `character_catalog_activity`，每张角色卡最多一行，按角色外键级联删除。`addedAtEpochMs` 记录本机新建、导入或复制到目录的时刻，`editedAtEpochMs` 记录作者修改卡片资料及专属配置、脚本、正则、资产或前端的时刻；排序直接读取 Host 返回的这两个数值。打开卡片、切换分组、移动成员、调整目录顺序和聊天运行不更新作者编辑时间。没有其他写入时间的读取操作不补造历史，外部脚本文件的明确源码变更沿既有扫描流程记录。

旧安装的角色行不回填推测时间，目录返回 0 表示未知；按时间排序时有记录的卡片在前，未知时间及同一时刻保持原目录相对顺序。最近／最早导入以本机加入目录的时间为准，导出文件不能指定本安装的时间。迁移不改写角色正文、分组、选择、配置或聊天，不新建事件流水。

此版本化迁移保留到正式停止支持 v17 及更早版本直接升级，届时一并移除步骤、登记、旧结构校验分支及对应升级／回滚用例；新表和当前读写保留。入口 `RETIRE WHEN` 与此条件一致。安卓和 PC 共用同一 Host 数据合同，PC 界面未增加排序控件。安卓排序偏好由现有 DSH 显示偏好中的 `mobile_character_sort` 保存，不改变默认角色顺序。
