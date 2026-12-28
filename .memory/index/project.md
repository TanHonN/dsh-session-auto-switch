# 项目索引

## 项目用途

`dsh-session-auto-switch` 是 DSH Web Client 插件：优先切换到等待回答或审批的会话，其次切换到有未读完成内容的会话。当前主视图会话正在运行且没有待处理交互时，可以自动切换；用户也可从输入框或可配置快捷键手动切换。

## 关键文件

- `docs/requirements.md`：行为、假设、排除范围和验收标准。
- `docs/design.md`：已确认架构、模块边界、交互图和测试设计。
- [README.md](../../README.md)：默认简体中文的插件行为与本地安装指南；[README.en.md](../../README.en.md) 为英文版。
- `package.json`：DSH 插件元数据与支持的运行时版本。
- `package-lock.json`：固定 npm 依赖树，供 CI 可重复安装。
- `.github/workflows/ci.yml`：拉取请求和推送到 `main` 时的 CI 入口。
- `.github/workflows/verify.yml`：可复用的 Node.js 矩阵、依赖与安全扫描、包内容校验。
- `.github/workflows/release.yml`：版本标签工作流，使用已验证归档创建 GitHub Release。
- `cordis.patch.yml`：本地 bundle 组合方式。
- `src/candidate-policy.js`：纯函数形式的候选资格、过滤和排序规则。
- `src/coordinator.js`：订阅 DSH observable、管理当前窗口的暂停状态并执行导航。
- `src/plugin.js`：Client 服务注入与插件组装。
- `src/ui.js`：输入框手动切换与暂停按钮组，以及插件管理器 bundle 详情页设置。
- `src/shortcuts.js`、`src/shortcut-settings.js`：DSH 快捷键命令注册、默认键与冲突处理、行内设置和录制。
- `src/switch-cue.js`：自动和手动导航共用的提示时序及主题化插槽组件。
- `src/resource-cleanup.js`、`src/snapshot-store.js`：effect 资源释放/回滚与 Client 快照发布辅助模块。
- `src/locales.js`：英文和中文界面文案。
- `scripts/build-client.mjs`：将源模块构建到 `dist/client.js`。
- `dist/client.js`：生成的 DSH Client bundle 入口；用 `npm run build` 或 `npm test` 重建。
- `dist/dsh-session-auto-switch-0.1.3.tgz`：当前版本的本地安装归档。
- `index.js`：Host volatile Config 默认值，包括按钮显示、自动切换、暂停控制、切换提示、速度和目标顺序。
- `assets/locale/en.json`、`assets/locale/zh.json`：插件管理器元数据翻译，并从 `./locale/*.json` 导出。
- `assets/icon.svg`：插件管理器图标，从 `./icon` 导出。
- `screenshots.json`：dshmarket 展示素材索引；指向 `assets/screenshots/` 中不打入安装包的动画示例。
- `assets/screenshots/`：自动导航到待回答问题、手动导航到未读完成会话的动画示例。
- `tests/client.test.js`：使用 Node.js 内置测试运行器验证插件行为。
- `.memory/domain/dsh-session-navigation.md`：已核实的运行时 API 契约。

本机协作约定和待办计划保存在由 Git 忽略的 `.memory/collaboration/` 中，不在此列出。临时调查材料保存在 `.tmp/`。

## 当前状态

Git `main` 分支跟踪 GitHub 仓库。静态资源放在 `assets/`，生成的 Client bundle 与发布归档放在 `dist/`。公开 npm 包名与 Loader entry ID 均为 `dsh-session-auto-switch`。bundle 设置通过 `configForms` 管理。
