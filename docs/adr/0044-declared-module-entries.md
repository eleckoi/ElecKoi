# ADR 0044：以声明的入口约束模块依赖

## 状态

已采纳，2026-12-04。补充 [ADR 0012](0012-dsh-official-client-baseline.md) 与 [ADR 0030](0030-package-responsibility-groups.md)。

## 背景

仓库曾根据文件名识别跨模块入口，并要求 Main、产品数据领域和 Renderer 的每个业务目录各有一个 `index.ts` 或 `index.js`。该规则把目录组织和模块依赖绑在一起，内部辅助代码也需要一个转发文件。

锁定的 DSH 按包声明对外入口。官方会话包在 `package.json` 中声明包根与 `./client` 等入口，内部源码直接引用有职责名称的文件。DSH 的工作区检查读取包清单与项目引用，同时核对 Host 和 Client 的编译边界。 [官方会话包清单](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/client/ui-conversation/package.json) · [官方工作区检查](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/scripts/check-workspace-constraints.ts)

## 决定

1. 包对外的入口以 `package.json#exports` 为准。启动入口和 DSH 插件入口按各自的构建与 DSH 装配声明识别。源码内部文件按职责命名。
2. Main、Host 产品数据领域和 Renderer 现有的包内模块边界继续检查。确实供其他模块引用的文件在所属包的 `package.json#imports` 中声明，已有的相对和源码别名引用可继续指向这些文件。单个模块可以有多个入口，也可以只供自己使用。`index` 文件和其他文件一样按声明取得入口身份。
3. 架构检查解析包内声明和实际引用，检查跨模块访问与循环依赖。Host 和 Client 通过正式 DSH Remote 通信，产品数据库的写入权及表归属沿用 [ADR 0017](0017-dsh-remote-replaces-desktop-gateway.md) 与 [ADR 0018](0018-dsh-host-owns-product-data.md)。
