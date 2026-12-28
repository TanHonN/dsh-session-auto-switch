<p align="center">
  <img src="assets/icon.svg" width="88" alt="会话自动切换图标">
</p>

<h1 align="center">DeepSeek Harness 会话自动切换</h1>

<p align="center">自动或手动切换到等待你回答或审批、或有未读完成内容的会话。</p>

<p align="center">
  <a href="README.md">简体中文</a> · <a href="README.en.md">English</a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/dsh-session-auto-switch"><img src="https://img.shields.io/npm/v/dsh-session-auto-switch?logo=npm&color=CB3837" alt="npm version"></a>
  <a href="https://github.com/TanHonN/dsh-session-auto-switch/releases"><img src="https://img.shields.io/github/v/release/TanHonN/dsh-session-auto-switch" alt="GitHub Release"></a>
  <a href="https://github.com/TanHonN/dsh-session-auto-switch/actions/workflows/ci.yml"><img src="https://github.com/TanHonN/dsh-session-auto-switch/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status"></a>
  <img src="https://img.shields.io/badge/DSH-0.3.x-188A78" alt="DSH 0.3 compatibility">
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/dsh-session-auto-switch">npm 包</a> ·
  <a href="https://github.com/TanHonN/dsh-session-auto-switch/releases/latest">下载最新安装包</a>
</p>

`dsh-session-auto-switch` 是一个 DeepSeek Harness Web 插件，可切换到等待你回答或审批的会话，以及已完成但尚未阅读的会话。

## 切换规则

- **自动切换**：只在主视图中的会话正在运行、且本身不等待你处理时触发。插件不会检查你是否正在输入框中编辑文字。
- **手动切换**：点击输入框工具栏中的切换图标，或按「手动切换会话」快捷键；当前会话空闲时也可使用。
- **暂时暂停自动切换**：点工具栏中手动切换旁的会话气泡闪电图标，取消正在等待的自动跳转和预亮提示；仍可手动切换。运行中图标保持完整，暂停后用贯穿气泡的斜杠表示自动切换已停用；再次点击即可重新选择目标并从头计时。暂停不会自行超时，刷新页面或重启应用会清除暂停。
- **目标优先级**：两种方式都优先选择等待回答或审批的会话，其次是已完成但未读的会话。同一优先级内，按最后更新时间（不是创建时间）排序：**最近**优先选最近更新的，**最远**优先选最久未更新的。
- **待处理请求**：只有仍在等待处理的 DSH 交互请求才算待处理。普通消息里的提问、只读回看和 Agent 已继续执行的请求都不算。插件每次加载后，同一个请求最多触发一次自动切换，仍可手动切回。

两种切换都排除已归档会话，并等会话列表、阅读状态和归档列表就绪后才可用。插件通过 DSH 的会话目录、统一会话状态和工作区导航服务切换视图；不会替你回答或审批、停止或恢复 Agent、发送消息、修改对话或标记已读。

## 切换光效

自动切换、手动按钮和快捷键共用「切换速度」。快档等待 **300 毫秒**，慢档（默认）等待 **700 毫秒**。计时结束后重新核对当前会话和目标，再执行切换。

**切换光效**默认开启。快档在等待期间渐亮，切换后用 **550 毫秒**淡出。慢档渐亮 **400 毫秒**、停留 **300 毫秒**，切换后用 **900 毫秒**淡出。柔光沿可见的普通输入卡片和目标侧栏整行的圆角边框显示，适配明暗主题。提问和审批卡片本身不显示柔光。淡出期间若有新的自动切换目标，新预览会替换旧淡出。

关闭光效、开启系统「减少动态效果」，或运行时无法检测该偏好时，跳转仍按所选速度等待。等待期间开关光效会立即更新显示，跳转仍在原先安排的时间执行。

## 安装与配置

插件 `0.1.3` 要求 DSH `>=0.4.0-rc.1 <0.5.0-0`：从 `0.4.0-rc.1` 起支持 0.4 系列，不含 0.5 的预发行版或稳定版。Client 接口已对照 DSH `0.4.0-rc.1` 的随附源码核对。仍使用 DSH 0.3 的用户可选择兼容的旧版插件 `0.1.2`。

1. 在 DSH 中打开 **插件 → 添加插件**，输入 npm 包名 `dsh-session-auto-switch`，或选择从 [GitHub Releases](https://github.com/TanHonN/dsh-session-auto-switch/releases) 下载的 `.tgz` 安装包。本地开发时也可以使用 `dist/` 中的安装包，或在构建后指定工作区目录。
2. 打开插件详情页，在 **会话切换** 中配置手动按钮、自动切换、暂停控制、切换光效、切换速度和目标顺序，然后点 **保存**。四个开关默认开启，切换速度为 **慢**，目标顺序为 **最近**。关闭暂停控制会隐藏暂停按钮、停用其快捷键并清除暂停状态，不改变「自动切换」设置。
3. 如需停用或卸载，使用插件管理器。

若设置保存失败（例如另一页面先保存了设置），当前修改会保留。核对设置后可以再次点击 **保存**；插件不会自动重试。

### 快捷键

在插件详情页 **会话切换 → 手动切换会话** 中，点 **更改** 或 **录制** 后按下并松开组合键，按 `Esc` 可退出。变更由 DSH 的本机快捷键设置保存，不用再点页面的 **保存**。若按键已被其他操作占用，这一行会显示冲突并保留原绑定。通过 **···** 可以清除绑定或恢复默认。

- macOS 和 Windows 桌面版默认均为物理 `Ctrl+J`（macOS 使用 Control 键，不是 Command 键）；网页版保留 macOS `⌥⇧⌘J`、Windows `Ctrl+Alt+Shift+J`，Linux 默认不绑定。遇到已有绑定冲突时不换键，显示「未设置」。系统或浏览器也可能拦截部分按键。
- 快捷键只在 DSH 窗口内可用，不在终端或弹窗中触发；隐藏按钮、关闭自动切换不影响快捷键。没有合格目标时不导航。
- **暂停或恢复自动切换**有独立的录制行，默认未绑定。启用暂停控制后可使用，和手动切换快捷键互不替代。

如果安装过 Session auto-jump 或本地预览包 `@local/dsh-session-auto-switch`，请先停用或卸载旧包，再启用正式版。在正式版详情页检查并按需重新设置。

## 构建与测试

安装 Node.js 后运行：

```sh
npm test
```

该命令从 `src/` 重新生成 `dist/client.js`，并使用 Node.js 内置测试运行器执行测试。插件的静态资源位于 `assets/`，安装所需的 Host 配置 schema 依赖由插件清单声明。

面向 `main` 的拉取请求和推送会触发 GitHub Actions，在 Node.js 22 和 26 上运行测试。流水线还会审计依赖、扫描密钥，并核对重新打包的内容与 `dist/` 中的安装包是否一致。推送与 `package.json` 版本匹配的标签（如 `v0.1.3`），验证通过后会创建 GitHub Release 并附上已验证的安装包；完成 npm Trusted Publisher 一次性配置后，流水线会在 Release 成功后把同一归档发布到 npm。
