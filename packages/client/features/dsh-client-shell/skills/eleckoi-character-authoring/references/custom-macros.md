<!-- Generated from docs/plugins/custom-macros.md; run pnpm generate:plugin-docs. -->

# 用原生脚本写自定义宏

自定义宏是作者约定的一段占位文字。比如在设定里写「你掷出 `{{story:dice}}` 点」，由原生脚本在模型收到消息前把它换成点数。宏的名字、匹配范围和替换逻辑都写在「脚本」里。建议用 `{{作品名:用途}}` 这样的名字，避免撞到其他脚本。系统自带的 `{{user}}` 和 `{{char}}` 继续由系统按各字段的规则解析。

## 可直接使用的六面骰

把下面的完整源码保存为一个角色原生脚本，启用该脚本及所属脚本库。

```js
export default ({ api }) => api.prompt.registerTransform({
  id: 'story-dice',
  run({ messages, signal }) {
    const marker = '{{story:dice}}';
    let points;
    for (const message of messages) {
      signal.throwIfAborted();
      for (const block of message.content) {
        if (block.type !== 'text' || typeof block.text !== 'string' || !block.text.includes(marker)) continue;
        points ??= String(1 + Math.floor(Math.random() * 6));
        block.text = block.text.replaceAll(marker, points);
      }
    }
  },
});
```

`export default` 是启动函数。它注册回调，并把取消注册函数交回运行器，在脚本停用时清理。回调通过 `messages` 修改本次请求，结束时直接返回。这个例子遍历完整消息列表，只修改文字块。它按字面匹配，占位符出现几次都用同一个点数。需要带参数的宏时可在同一个回调里用 JavaScript 正则和替换函数，捕获值先校验再使用。

点数按**每次模型请求**生成。同一轮如果先询问模型、再因工具回执发起下一次请求，两次点数可能不同。剧情需要同一个点数时，请先在按钮或剧情工具里把点数保存为聊天变量，再在支持 EJS 的正文用 `getvar("dice")` 读，或在脚本回调用 `await api.variables.getState()` 读取同一个已保存的值。发送回调可能因请求重组再跑，适合改这次请求里的文字。

## 占位符放在哪里

| 放置位置 | 何时生效 |
| --- | --- |
| 玩家输入或请求中的普通文字 | 这段文字进入模型请求时替换。聊天记录和编辑器仍显示原稿。 |
| 常驻设定 · 指定插入位置 | 设定进入请求后，脚本能替换其中的占位符。 |
| AI 选读、关键词命中或每轮必读的设定 | 模型实际用工具读到正文后，正文随工具回执进入后续模型请求，此时才替换。 |
| 普通 EJS 设定正文 | 先替换已经写在模板源码里的占位符，再运行 EJS。比如 `<%= Number("{{story:dice}}") * 2 %>` 会用替换后的点数计算。 |

如果模板会在执行时才生成占位符，并希望脚本处理它，用下面的提前渲染标记。普通 EJS 的输出发生在脚本处理已经完成之后。

工具回执可能用文字块包装 JSON。上例只填数字，可以直接替换占位符。替换任意文字时，按已知工具格式解析并改正文，再序列化回去，保留原工具调用和回执的配对。写进 JavaScript 字符串的宏也要按字符串上下文处理引号与换行。需要一段内容同时兼容多处时，优先让 EJS 直接读聊天变量。

## 第一行写提前渲染标记

如果希望某条设定的 EJS 在消息组装前先算，在一个**已启用、正文模式为 EJS 的普通设定**第一行独立写 `<%# eleckoi:prepare %>`。下面是完整的设定正文示例。

```ejs
<%# eleckoi:prepare %>
<% if (getvar("场景", { defaults: "酒馆" }) === "酒馆") { %>
你在酒馆掷出 {{story:dice}} 点。
<% } %>
```

标记写在原有设定正文里，属于合法 EJS 注释。提前渲染在每轮使用起始变量与历史计算正文，常驻位置和工具读取仍按本条规则决定是否交付。例子中先判断场景，保留下来的骰子占位符在实际发送时才由脚本展开。需要 EJS **拿到脚本填的点数再计算**时，使用上表的普通 EJS 写法，省略第一行标记。完整阶段见[角色对话的处理顺序](../../eleckoi-plugin-development/references/roleplay-pipeline.md)。

## 创作工作室怎样保存与验证

1. 用 `eleckoi_describe_toolset` 查看 `scripts` 的 `list`、`read`、`create`、`update` 和 `configure`，再用 `eleckoi_call_capability` 执行。先 `scripts.list` 取同一范围的 `revision`。角色宏默认放到目标角色。只有需要共享全局时才传 `target: { scope: "global" }`。
2. 新建用 `scripts.create`，传名称、完整模块源码和 `expectedRevision`。已有脚本先 `scripts.read` 读完整源码，把注册逻辑加到原有启动函数，合并清理逻辑，再用 `scripts.update` 提交 `changes.content`。
3. 需要实际生效时，用 `scripts.update` 把脚本 `changes.enabled` 设为 `true`。库总开关关闭时，用 `scripts.configure` 的 `changes.enabled` 启用目标库。已有文件夹内的脚本也需要所在文件夹处于启用状态。每次写入用上一次同范围读取或保存返回的最新修订。
4. 把占位符放进用户指定的正文，用角色聊天的请求记录核对模型收到的文字。选读设定要检查**读工具返回后的那次请求**。创作工作室的 `settings.read` 读到的是原稿，脚本保存成功只确认写入完成。

脚本已启动且成功连接到当前会话时才能参与发送。尚未启动或连接中断时，对话照常发送，宏可能仍显示为占位符。接入和失败细节见[作者 SDK](author-sdk.md#发送前处理提示词)。
