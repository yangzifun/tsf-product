---
description: "TSF 侧栏品牌与首页静态盾形星群装饰。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-brand-tsf

[English](README.md) | 中文

## 摘要

本包提供 TSF 产品品牌：盾形+网络节点的侧栏标志与名称，以及空白首页上的静态盾形星群。出厂的 TSF Web 组合默认加载本包，并在所有构建 profile 下注册。首页主标志保留其声明方回退。装饰为静态 SVG；不占用 canvas 资源，也不产生任何模型请求。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

出厂的 TSF Web 组合已挂载本插件。无需额外安装或启用；侧栏图案与首页装饰在所有构建 profile 下都会注册，因为产品自有其品牌。

### 挂载品牌

与上游官方品牌包不同，本包不设 `DSH_CLIENT_BUILD_PROFILE` 门控：TSF 标志、名称与首页帧层无条件注册。会话首页主标志槽位保留 `dsh-client-ui-conversation` 声明的回退。

### 首页装饰

显示空白首页时，一幅淡色盾形+网络节点星群绘制在会话内容下方。图案为静态内联 SVG，通过宿主墨色变量取主题色；不获取焦点、不接收指针事件、从不播放动画，因此无需对减弱动态偏好做特殊处理。离开空白首页即卸载图案。

### 更换品牌

自有身份的部署应排除本包，另行组合占用侧栏槽位与 `conversation.hero.frame` 层的包——以及本包保留回退的首页主标志槽位。占用槽位是唯一的组合途径；图案身份不可配置。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节——点击展开</summary>

两个侧栏占用者作为一组声明感知注册安装：嵌套的 `ctx.slots.inject()` 调用等待侧栏声明，因此无论本行先于还是后于声明方激活都能工作，声明收起时撤回两个占用者，HMR 期间不会留下 partial 品牌混搭。独立的 `conversation.hero.frame` 层通过 `ctx.slots.inject()` 等待其声明。`hero` 为 true 时以负 `z-index` 绘制静态 SVG，帧契约将其置于会话背景之上、全部会话内容之下。它从不改变输入框或会话状态。浏览器半部是 [`src/client/index.ts`](src/client/index.ts)；node 半部是空的 Loader 席位。浏览器标题是构建环境事项（`DSH_CLIENT_TITLE`），在槽位系统之外。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

品牌表面不够用时阅读这些页面。它们从本包占用的槽位走向渲染它们的壳。

- [ui-sidebar](../ui-sidebar/README.zh.md) — 声明 `sidebar.brand.mark` 与 `sidebar.brand.name` 并渲染其回退。
- [ui-conversation](../ui-conversation/README.zh.md) — 在首页声明 `conversation.hero.brand.mark` 与本包占用的 `conversation.hero.frame` 层。
- [Web 客户端架构](../../../docs/subsystems/web-client.zh.md) — 浏览器插件行如何加载并注册槽位。

-----

<a id="model-experience"></a>
## 模型体验

无，本包只贡献浏览器呈现；这里没有任何内容到达模型请求。

#### KV Cache 影响

无；本包既不组装也不发送 provider 请求。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>


这些限制界定品牌呈现的供给方式。它们是当前的包约束，不是品牌设计比较或任务 backlog。

- **单一占用者集** — 替代呈现属于占用相同槽位的另一个 Cordis 包。
- **仅静态图案** — 上游点击触发的鲸鱼播放被有意舍弃；首页装饰从不播放动画。
- **浏览器标题独立** — `DSH_CLIENT_TITLE` 在构建时选择标题文本，而非通过 UI 槽位。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
