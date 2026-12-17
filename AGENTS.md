# 项目指南

本工作区包含 `dsh-session-auto-switch`，这是一个 DeepSeek Harness 插件，可自动或手动打开等待用户回答或审批的会话，以及有未读完成内容的会话。

## 项目结构

- `docs/requirements.md`：记录已确认需求、实现假设和验收标准。
- `README.md`：插件行为和本地安装的简体中文默认指南；`README.en.md` 为英文版。
- `src/candidate-policy.js` 负责选择目标，`src/coordinator.js` 管理 DSH 订阅和导航，`src/switch-cue.js` 管理提示时序与装饰。`src/plugin.js`、`src/ui.js` 和 `src/locales.js` 负责连接 Client 插槽、设置和文案，并使用资源清理与快照辅助模块。`index.js` 声明 Host 配置默认值，`scripts/build-client.mjs` 与 `cordis.patch.yml` 配合生成 `dist/client.js`。
- `src/shortcuts.js` 向 DSH 注册手动切换命令；`src/shortcut-settings.js` 渲染行内快捷键录制器。DSH 快捷键设置独立于 Host 配置表单。
- `assets/` 存放图标和 locale 元数据等静态资源；`dist/` 存放生成的 bundle 产物，必须重新构建，不要手工编辑。
- `tests/` 存放使用 Node.js 内置测试运行器编写的 Client 模块测试。
- `.github/workflows/ci.yml` 是共享检查的入口；`.github/workflows/verify.yml` 运行测试、安全扫描和包校验；`.github/workflows/release.yml` 为版本标签创建 GitHub Release。
- `package-lock.json` 固定 CI 使用的 npm 依赖树；`node_modules/` 是可随时重建并已忽略的目录。
- 从 `.memory/MEMORY.md` 开始了解项目记忆，并按 `filetree-memory` skill 维护。`.memory/collaboration/` 存放本机协作记录，已由 Git 忽略。
- `.tmp/` 存放临时调查和生成材料，已由 Git 忽略。

## 工作规则

- 整理项目文件时遵循 `filetree-structure` skill：静态资源放在 `assets/`，生成的构建产物放在 `dist/`。
- 除非用户要求，不要在此工作区初始化 Git。
- 自动导航只负责选择会话；不得提交、停止或编辑 Agent 工作。
- 用户可从输入框或可配置的 DSH 快捷键手动切换；自动导航要求当前主视图会话正在运行且没有待处理的用户交互。
- 使用 DSH Client 服务获取当前选择、运行状态、未读状态并执行导航；不得从 DOM 或 URL 推断会话身份。
- 行为或 DSH API 假设发生变化时，更新 `docs/requirements.md` 和 `.memory/domain/dsh-session-navigation.md`。
- 导航规则变化后运行 `npm test`（Node.js 内置测试）。
- 发布标签使用 `v<package.json version>`；Release 工作流会附上已验证的安装包。npm 和 DSH 市场发布仍须由用户明确要求。
