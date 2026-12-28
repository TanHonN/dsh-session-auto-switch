# 会话自动切换插件架构设计

## 设计状态

本文记录会话自动/手动切换的架构，依据 [requirements.md](requirements.md) 中已确认的需求。Client 接口已对照本机 DSH `0.4.0-rc.1` 的随附源码核对；manifest 声明的范围为 `>=0.4.0-rc.1 <0.5.0-0`。公开包名和 Loader entry ID 均为 `dsh-session-auto-switch`。

## 目标与边界

设计承接自动和手动两种交互：优先切到正在等待用户处理的会话，其次切到已完成且未读的会话。自动入口只在当前主视图会话运行且不等待用户处理时触发；手动入口不受该条件限制。两种方式共用候选规则和目标排序。插件只读取 Client 状态、判断目标并请求主视图导航；会话执行、未读判定、请求处理和会话身份仍由 DSH 负责。

插件不从 DOM 或 URL 推断会话身份，不轮询，不直接访问 Host reading stream，不写入阅读标记，不保留候选队列或跨页状态，也不控制 Agent 执行。已确认的主视图、未读语义、候选过滤和排序策略以需求文档为准。

## 架构单元

### DSH Client 服务（外部依赖）

- `sessions.list`：提供 Session 目录快照、候选行元数据、列表准备阶段，以及通过 `retainedBy.mainView > 0` 表示的主视图 Session。
- `uiSession.sessionStatus`：提供每个 Session 的 `running`、`pendingInteraction`、`completionUnread` 状态及 `readingReady`。插件复用统一状态表，不订阅其私有 Host reading stream。
- `workspaces.list`：提供独立于会话目录和状态表的归档快照。仅在 `phase === 'ready'` 且 `state === 'idle'` 时使用 `archivedSessionIds`；重连时不能使用保留的旧列表来判定目标。
- `uiWorkspace.openSession(target)`：同步执行主视图导航并回到 Conversation；插件只在策略选择后调用它。
- `shortcuts`：注册窗口级命令 `sessionAutoSwitch.manual` 和 `sessionAutoSwitch.togglePause`，提供有效绑定与固定键目录、修订校验写入和桌面录制桥接。快捷键配置由 DSH 存储，不同步到 Host 插件 Config。
- Host `Config`：持久配置 `showButton`、`autoJump`、`pauseControlEnabled`、`showSwitchCue`、`switchSpeed`、`targetOrder`，均为 `.volatile()`。暂停控件默认启用；`switchSpeed` 取 `fast`/`slow`，默认 `slow`。
- `plugins.bundle.config`：按 bundle package name 注册；owner 只提供 `view`，不提供单一配置表单。组件通过 DSH `configForms.get('dsh-session-auto-switch')` 取得由本插件 Host Config schema 驱动的共享 `ConfigForm`，用 slot hook 订阅其快照，并通过 `mutate(ops, revision)` 显式保存。
- `conversation.input.right`：Session scope 的 composer 紧凑工具栏插槽，承载手动切换与暂停按钮组，不创建目标标签。DSH 的活动控件展开时会暂时隐藏这个标准工具栏；插件不覆盖宿主显隐。
- `conversation.input.overlay` 和 `sidebar.session.row.trailing`：两个公开插槽均只挂载不占布局空间的状态标记。输入区用 `:has()` 在普通输入卡片 `[data-composer-card]` 上绘制完整轮廓；被提问或审批接管时不将光效转移到业务卡片。侧栏没有整行装饰插槽，使用 `:has()` 匹配带该标记的 `[role="treeitem"][data-row-key^="session:"]`，利用行自身的圆角绘制阴影。已对照 DSH `0.4.0-rc.1` 核对两处宿主标记，但它们不是公开扩展契约；宿主改变结构时，相应位置可能不再显示提示，不影响导航。不读取布局尺寸、不修改宿主 DOM、不展开或滚动侧栏。

插件 Client 的服务依赖显式包含 `sessions`、`workspaces`、`uiSession`、`uiSession:sessionStatus`、`uiWorkspace`、`slots`、`locale`、`configForms` 和 `shortcuts`。DSH 0.4 的 Cordis 关联服务键使用冒号，JavaScript 属性访问仍为 `ctx.uiSession.sessionStatus`。包的 `dsh.client.inject` 纳入对应 DSH Client 包。这两个注入层分别表达 Cordis 服务依赖与 bundle 插件依赖。

### 候选策略（纯逻辑）

输入为会话列表、状态快照、reading baseline 就绪标记、归档会话 ID 集合、目标顺序，以及仅用于自动路径的已打开请求集合。输出包含当前会话 ID、目标会话 ID 和可选的待交互请求键；没有合格目标时返回空。该单元不订阅服务、不导航，也不写状态。

策略顺序：

1. Session 列表必须达到 `phase === 'ready'`，状态表必须达到 `readingReady === true`；未准备完成时失败关闭，等待下一次订阅通知。
2. 在 `byId` 中找到 `retainedBy.mainView > 0` 的主视图会话；无该行时不切换。自动入口还要求当前会话 `running === true`，且没有待交互请求或尚未就绪的交互状态。
3. 只从 `sessions.list.ids` 枚举候选，再按 ID 读取 `byId` 中对应的行。`byId` 还可包含 retained-subagent fallback 行，不能把所有 `byId` 值都当普通目录候选。
4. 排除主视图自身、已归档会话、空白会话、`origin` 为 `subagent` 或 `side` 的会话，以及没有有效 `updatedAt` 的会话。其余会话按状态分类：有效待交互进入优先组；无待交互且 `running === false`、`completionUnread === true` 的会话进入完成未读组；尚不能判定的待交互状态不入选。自动路径跳过已因同一请求自动打开过的会话，且不把它降为完成未读候选。
5. 待交互组优先。组内按 `updatedAt` 排序：`recent` 降序，`oldest` 升序；时间相同按会话 ID 稳定排序。“最远”指最久未更新，不指创建或完成时间。

审批以 `answerable === true` 为准；问题和计划评审需为非回看卡片，且快照显示请求仍处于 `open`、具有 `waterfall` 回答通道并未关闭。尚未建立活动通道的卡片暂不作为目标；任务已继续、可补答的 `continued` 卡片不作为待交互。

### 切换协调器

在插件 `apply(ctx, config)` 生命周期内订阅 `sessions.list`、`workspaces.list`、`sessionStatus`、`readingReady` 和同步配置。统一状态表按引用比较交互对象，同一个问题卡片接上或失去回答通道时可能不发布新表，因此协调器也订阅当前投影的问题卡片快照。完成订阅后立即评估现有状态，会话状态、主视图、自动开关、速度或排序变化后重新评估。目录、reading baseline 和归档列表同时就绪后才能安排切换。计时到期时直接读取最新归档快照。

协调器用 `manualTarget` 快照更新按钮可用状态。按钮携带所在插槽的会话 ID，快捷键由协调器从 Client 快照取得当前主视图；两者都通过 `resolveManualSwitch` 捕获来源、目标与请求身份，并在执行时验证。快捷键对终端、弹窗和无候选情况不发起切换。`autoJump` 关闭只禁用自动导航。自动打开待交互会话前按“会话 ID、交互类型、请求键”记录该请求，以处理导航引发的同步重入，并避免请求隐藏再显示或用户离开后重复跳回。导航抛错时撤回该记录；卸载时清空记录并解除订阅。不保存候选队列，也不把记录写入磁盘。每次自动导航都要经过独立等待，不会在一次导航调用中直接级联打开下一个目标；用户将主视图切到新的运行中来源时，协调器会重新评估并为该来源安排新的等待。淡出只是已完成导航的视觉效果，淡出期间的状态变化仍立即按自动规则评估；若新自动目标成立，新预览立即替换旧淡出，否则原淡出继续。

协调器保存来源、目标、请求身份和本次时序，并独立安排导航。`switchSpeed` 默认 `slow`。自动、按钮和快捷键都按 `fast` 的 300 毫秒或 `slow` 的 700 毫秒等待，计时到期再从最新快照复核并打开目标。等待期间切档或手动接管会采用新计划重新计时。最佳候选变化时，自动切换为新目标重新计时，手动切换取消原计划。旧自动计划因用户把主视图切到新的运行中来源而失效时，协调器会用新来源重新选择并安排自动计划；手动计划只取消，不会被自动入口接管。

`showSwitchCue` 默认开启，运行环境明确未启用「减少动态效果」时才播放光效。视觉组件沿用导航计划的时序。快档渐亮 300 毫秒，切换后以 ease-out 淡出 550 毫秒。慢档渐亮 400 毫秒、停留 300 毫秒，切换后以 ease-in-out 淡出 900 毫秒。光效开关和媒体查询只更新视觉帧。等待中重新显示时，CSS 从已等待的位置继续。淡出仅在 DSH 确认目标已成为主视图后开始，由视觉模块独立计时清理。

DSH 没有把多服务快照与导航合并为原子操作的 API。协调器合并同步通知，在已收到更新时重新读取快照，并且不在 `openSession` 执行期间发起第二次导航，避免把中间的主视图状态当成新的切换意图。

### 插槽组件与配置页

- 输入框按钮组高 28 CSS 像素，两个按钮同时出现时总宽 56 CSS 像素：各自点击区域宽 26.5 像素，中间分隔线宽 1 像素，胶囊外边框各 1 像素；两个图标同为 16 CSS 像素。共享胶囊外框，仅一个按钮出现时不显示分隔线。`showButton` 控制手动按钮，`pauseControlEnabled` 控制暂停按钮。`manualTarget` 提供手动候选；无目标时仍占位但禁用，并用可访问名称说明原因。暂停键由协调器的状态快照驱动，以会话气泡内居中的闪电标识自动切换功能；暂停时用贯穿气泡的斜杠表达失效状态，并以选中样式、`aria-pressed` 和对应提示区分运行状态。
- 设置页注册到 `plugins.bundle.config`，key 为 bundle package name，只在 `view === 'page'` 渲染。Client 插件从 `configForms.get('dsh-session-auto-switch')` 取得本 Host entry 的共享 form。表单在 Host 已接受的值上叠加本页更改，未编辑字段跟随 Host。速度选项为 `fast`/`slow` 单选；旧配置未携带速度时以慢档为接受值。首次保存提交有差异的字段与开始编辑时的 revision；失败保留草稿并提示，只有用户再次保存才以当前可见 revision 重试。不重复提交进行中的保存请求。加载中与不可用状态分别提示。
- 快捷键行由 DSH 的 `catalog` 投影有效键帽，并结合 `fixedCatalog` 命名冲突来源。Desktop macOS/Windows 默认物理 `Ctrl+J`（macOS 用 Control，不是 Command）；Web macOS/Windows 继续分别用 `⌥⇧⌘J`、`Ctrl+Alt+Shift+J`；Linux 无默认。若注册时同一配置档已有命令声明同一默认键，则只略去本命令该档默认键；DSH 在注册时检查碰撞，没有对未来加载的默认值自动让位的机制。有效绑定因既有用户覆盖或固定操作产生冲突时，设置行显示「未设置」。
- 两条快捷键行各绑定自己的命令 ID，互为冲突候选，只从冲突报告排除当前正在编辑的命令。暂停命令在任何平台都不预设组合键。关闭暂停控件时保留已配置键位，但命令不再执行。
- 录制仅处理行内焦点的按键，按物理键和修饰键提交；Web 录制单个普通键，macOS/Windows Desktop 支持两个重叠按下的普通键。Desktop 进入和退出录制时调用 `shortcuts.recording`，协调原生按键处理。录制先用 `describeBinding` 检查规则和现有绑定，再按开始录制时的 `config.revision` 调用 `edit`；清除和恢复默认使用菜单触发时的修订。行外失焦释放录制，即使写入尚在进行；不自动重试或覆盖原绑定。
- 英文与中文文案由 Client locale service 注册；光效使用 DSH 当前支持明暗配色的 `--dsw-alias-brand-primary`，缺少时回退到 `--dsw-alias-label-primary`。CSS 随 React slot 组件渲染，卸载 slot 时一并移除。
- 输入区和侧栏通过各自插槽的 `sessionId` 订阅对应的提示快照。输入区动画化 2px 轮廓的不透明度，峰值 0.92；侧栏动画化行本身的内外阴影，以 1.5px 内侧描边和较淡的外侧柔光提示整行，不改变布局、选中态背景或拖放用的伪元素。行尾区域因悬停、键盘焦点或菜单打开而被 CSS 隐藏时，只要标记仍在行内，整行柔光不受影响。两处均不会生成可聚焦或可点击的控件。
- 所有 slot、locale、状态与配置订阅均由 `ctx.effect` 管理。订阅或插槽中途安装失败时回滚该 effect 已取得的资源；单个 disposer 失败不会跳过其他资源的清理。导航仍仅调用 DSH `openSession`。

### 包装与加载

- `package.json`：声明 `dsh-session-auto-switch` bundle、Web Client 注入依赖、`immediately: true`、`engines.dsh` 兼容范围和文件导出。
- `cordis.patch.yml`：向 bundle 插入插件行。
- `src/candidate-policy.js`：导出无副作用的候选筛选与排序函数，只依赖显式快照输入。
- `src/coordinator.js`：负责订阅、候选评估、导航计划和到期复核，并向视觉模块发布当前计划。
- `src/ui.js`：导出 React composer 按钮和 bundle 设置页，包含无外部 UI 运行时依赖的主题化样式。
- `src/shortcuts.js` 与 `src/shortcut-settings.js`：分别负责 DSH 命令注册、冲突说明及快捷键设置行与录制交互，不参与候选排序或直接导航。
- `src/switch-cue.js`：定义快慢档时序、视觉帧和两个装饰组件，并在淡出结束后清理视觉帧。
- `src/resource-cleanup.js` 和 `src/snapshot-store.js`：分别负责清理与装配失败回滚、可订阅快照发布，不包含业务决策。
- `src/locales.js`：提供按钮与设置页使用的英文、中文 UI 字典。
- `index.js`：Host half 导出 `Config` schema，提供 volatile 配置字段的默认值；不承担导航或其它业务行为。
- `dist/client.js`：通过 `window.__ModuleLoader__.load` 注册 Client 插件工厂；它是由本地构建脚本将策略、协调器、UI、locale 和插件模块合入的单一浏览器入口，不依赖浏览器对相对路径的额外 import 支持。
- `scripts/build-client.mjs`：无第三方依赖的本地打包脚本；把源模块纳入入口并生成可直接交给 DSH Loader 的 `dist/client.js`，模块 ID 直接读取 package manifest。它不是运行时模块，也不改变 DSH profile。
- `assets/locale/` 与 `assets/icon.svg`：插件管理器展示元数据和图标，不参与切换逻辑；manifest 保持 `./locale/*.json` 和 `./icon` 作为稳定导出。
- `tests/client.test.js`：用 Node 内置测试运行器模拟 ModuleLoader/Cordis 服务与 React hooks，验证策略、配置、两个切换入口、表单提交、UI 插槽和生命周期。

源模块拆分是已确认的职责边界：策略模块可在 Node 测试中直接导入，协调器模块只依赖 DSH 服务形状，UI 和 locale 独立维护；入口构建将全部模块封装进 DSH 要求的 lazy factory。首版不引入第三方 bundler，避免把运行时依赖和安装步骤扩散到插件包；若未来需要 JSX、代码分割或 source map，再迁移到 DSH 部署提供的构建工具。

## 验证方案（首版）

以 Node.js 内置测试覆盖核心策略、配置/组件行为和 Client 生命周期，不连接真实 Host，也不操作用户 profile。测试既直接导入纯策略/React 组件，也通过假的 `window.__ModuleLoader__` 加载生成 bundle、注入可控快照与订阅源，并以 spy 检查 `openSession` 调用。

| 场景 | 输入条件 | 主要断言 |
|---|---|---|
| 自动当前会话门控 | 无主视图、当前空闲、running 未知或正在等待用户处理 | 自动路径不调用 `openSession` |
| baseline 门控 | 会话列表仍 pending、`readingReady` 为 false 或归档列表未就绪 | 不导航；对应 observable 更新后重新评估 |
| 待交互优先 | 当前运行且不等待处理；其他会话有活动提问、待审批或未读完成 | 先选待交互；不要求候选停止或未读 |
| 最近排序 | 多个候选均合格且 `updatedAt` 不同；时间相同再比较 ID | 选择更新时间最新者；并列按稳定 ID 顺序选定一项 |
| 最远排序 | 多个候选均合格且更新时间不同 | 选择 `updatedAt` 最小的一项；与自动/手动入口共用 |
| 配置控制 | 更改后保存；编辑期间有并发更新或 Host 拒绝；旧配置缺速度字段 | 仅提交变更字段；首次保存固定编辑起始 revision，失败保留草稿；光效默认开启、速度默认慢且关闭光效即时生效 |
| 手动入口 | 当前会话空闲、有候选；或者主视图在点击前改变 | 点击当前 composer 按钮打开按设置排序的候选；不满足则不导航 |
| 手动快捷键 | 按钮隐藏、自动关闭；有候选、无候选、弹窗或终端 | 复用手动入口和光效；后几种不可用条件不导航；卸载时注销命令 |
| 临时暂停 | 自动等待中暂停、暂停期间目标变化、恢复、正在手动等待、停用控件或重新加载 | 取消自动计划而非手动计划；恢复按现状重新计时；暂停状态不持久化 |
| 快捷键录制 | 录制、Esc、清除、恢复默认、已有冲突、并发修订、保存期间失焦 | 从目录展示键帽；保留冲突前绑定；带当前操作的已审阅修订写入；不抢焦点 |
| 切换时序与柔光 | 自动或手动入口、快慢档、等待期间切档、光效开关、减少动态效果、目标或来源变化 | 按快慢档等待并复核目标，切档重新计时。光效变化只更新输入轮廓和侧栏提示，沿用原定跳转时间 |
| 候选排除 | 空白、内部会话、回看或任务已继续的卡片，以及未建立活动通道的卡片 | 不作为待交互候选；回看或任务已继续时仅可按完成未读规则选择 |
| 归档过滤 | 待交互或未读目标已归档，或提示期间被归档 | 两种入口排除该目标；自动可开始新的预览，手动不代开其他目标 |
| 状态重评估 | 统一状态引用不变，已有问题卡接上活动通道 | 由卡片订阅触发评估，新主视图待交互时阻止级联切换 |
| 请求去重 | 自动打开后用户离开；同一请求重新发布或同会话出现新请求 | 同一请求仅可手动再打开；新请求仍可自动打开 |
| 生命周期清理 | 插件卸载后源继续更新 | 状态、配置和卡片订阅均解除，插槽和字典清理，不再导航 |
| 部分装配失败 | 后续订阅或插槽装配抛错，此前已有资源 | 释放此前取得的资源，并保留原错误；清理异常不影响其他 disposer 执行 |
| bundle 入口 | 加载 `dist/client.js` 并解析 `package.json` | ModuleLoader 注册预期模块；manifest 可解析并声明当前 DSH 兼容范围 |

并列时实现固定采用 Session ID 字典序升序，以保证可重复；验收重点是稳定选择同一候选。模拟测试证明插件自身策略和生命周期，不代表真实 DSH 界面、权限或图标渲染已验证。

## 核心交互

```plantuml
@startuml
left to right direction
skinparam componentStyle rectangle

package "DSH Web Client" {
  component "Session catalog\nctx.sessions.list" as Catalog
  component "Session status\nctx.uiSession.sessionStatus" as Status
  component "Workspace state\nctx.workspaces.list" as WorkspaceState
  component "Workspace navigation\nctx.uiWorkspace" as Workspace
  component "Volatile plugin config" as Config
  component "Composer switch and pause controls" as Button
  component "Bundle configuration page" as Settings
}

package "dsh-session-auto-switch Client bundle" {
  component "Switch coordinator\nsubscribe / reconcile / cleanup" as Coordinator
  component "Candidate policy\ngates / filter / sort" as Policy
}

component "Plugin Manager bundle row\npackage + locales + icon" as Bundle

Catalog --> Coordinator : list snapshot + mainView
Status --> Coordinator : status snapshot + readingReady
WorkspaceState --> Coordinator : archive snapshot
Coordinator --> Policy : current + candidates + status + archived IDs
Policy --> Coordinator : candidate id or none
Coordinator --> Workspace : openSession(candidate id)
Config --> Coordinator : autoJump / pauseControlEnabled / showSwitchCue / switchSpeed / targetOrder
Config --> Button : showButton / pauseControlEnabled
Coordinator --> Button : manual target + paused state
Button --> Coordinator : manual switch / toggle pause
Config --> Settings : configForms snapshot
Settings --> Config : configForms.mutate(ops, revision)
Bundle ..> Coordinator : load immediately
@enduml
```

```plantuml
@startuml
actor "DSH Client" as Client
participant "Switch coordinator" as Coordinator
participant "Candidate policy" as Policy
participant "Workspace navigation" as Workspace

Client -> Coordinator : apply(ctx, config)
Coordinator -> Client : subscribe(catalog, archives, status, readiness, config)
loop initial evaluation and each observable notification
  Coordinator -> Client : observe projected question cards
  Coordinator -> Policy : evaluate(current, candidates, opened request keys)
  alt enabled and not paused; current running and not waiting; eligible target
    Policy --> Coordinator : highest-ranked target + optional request key
    opt motion allowed
      Coordinator -> Client : publish before cue
    end
    Coordinator -> Policy : after configured delay, revalidate the plan
    opt target awaits an answer or approval
      Coordinator -> Coordinator : remember request key before opening
    end
    Coordinator -> Workspace : openSession(candidate ID)
    Workspace -> Client : replace mainView
    Client --> Coordinator : list/status notification
    opt motion allowed and target selected
       Coordinator -> Client : publish after cue; clear after configured fade
    end
  else automatic switching does not apply
    Coordinator -> Coordinator : wait for next observable change
  end
end
Client -> Coordinator : manual button click(sessionId) / shortcut
Coordinator -> Policy : evaluate current snapshot (no automatic restrictions)
Policy --> Coordinator : target or none
opt target valid and slot Session remains mainView
  opt motion allowed
    Coordinator -> Client : publish before cue
  end
  Coordinator -> Policy : after configured delay, revalidate source, target, request
  Coordinator -> Workspace : openSession(target ID)
  opt motion allowed and target selected
     Coordinator -> Client : publish after cue; clear after configured fade
  end
end
Client -> Coordinator : plugin disposed
Coordinator -> Client : clear timers and unsubscribe all sources
@enduml
```

## 状态归属与失败边界

- DSH 持有 Session 列表、当前主视图、运行状态、未读记录、待交互状态和归档状态；插件只读取快照。
- Host Config 持有切换行为配置。Client 订阅 volatile refs。`autoJump` 控制自动入口，`showButton` 控制手动按钮显示，`pauseControlEnabled` 控制暂停按钮和命令是否可用，`showSwitchCue` 控制柔光显示，`switchSpeed` 控制导航等待和柔光时序。DSH Client 快捷键服务单独持有本机键位配置。
- 协调器持有当前 Client 实例的 `automaticPaused` 快照，按钮和暂停快捷键共用切换入口，不写 Host。进入暂停时取消尚未执行的自动导航和预亮，不影响手动计划或已完成导航的淡出；恢复时重新评估当前快照。停用暂停控件或卸载时清除此状态，不清除用户键位、不改 `autoJump`。
- 导航后的阅读确认由 DSH status 插件在其可见/聚焦/内容加载条件满足时自然完成。插件不会调用 `mark()`，所以切换本身不保证即时清除未读。
- 自动路径遇到当前会话 `running` 未知、待交互、任一所需快照未就绪、主视图缺失时一律不导航；手动路径绕过当前会话运行和交互门控，但仍要求快照就绪和主视图身份有效。
- `openSession` 对目标 Session 不存在等边界的最终处理由 DSH Workspace 服务承担；插件不自行恢复、创建或重试 Session。
- 插件卸载时清除导航等待和淡出计时器，并解除所有订阅（包括减少动态效果的媒体查询监听）。

## 设计取舍与风险

- **复用 DSH status 表，而非读 Host stream**：避免重复实现 reading model，并尊重 DSH 已统一的手动未读、完成未读和可见主视图确认语义。
- **准备完成后再选择**：同时等待目录、reading baseline 与归档列表，避免在状态未完整时选中次优或不可打开的 Session。
- **自动与手动共享候选规则**：两个入口共用优先级和类别内排序。只有自动路径要求当前会话正在运行且不等待处理，并跳过已自动打开过的请求。
- **按钮无候选时禁用**：将 unavailable 状态直接表达在控件上，不让点击成为空操作；由可访问名称说明无候选状态。
- **开关 off 状态对比**：滑块以 DSH border token 与轨道区分，避免未选中状态下两者融为一体。
- **按通知即时评估**：不引入轮询、队列和冷却状态。去重记录只在当前插件实例内有效；刷新、重载或其他标签页之间不共享记录。
- **多标签页不协调**：多个 Client 页面各自监听并导航时可能各自选择目标；需求明确将跨标签页抢占协调排除在首版之外。
- **Web profile 与读取权限依赖**：需要标准 Web bundle 中存在 Session status 与 Workspace Client 服务；LiveShare 等没有 `sessionStatus/follow` 读取权限的 Client 会保持 `readingReady === false`，按失败关闭策略不执行自动或手动切换。
- **不检测 composer 编辑状态**：自动切换保护当前会话的 DSH 待交互，但不识别用户是否正在编辑普通草稿。

## 已确认的架构取舍

1. 策略与协调器拆分为独立源模块；UI 与 locale 也保持独立；`dist/client.js` 只是最终的 DSH Loader 入口和 bundle 产物。
2. 启动补检和后续自动/手动候选评估都必须等待 Session 列表、reading baseline 与归档列表就绪；读取权限不足时保持失败关闭。
3. 手动切换不受当前会话运行与待交互状态限制，但点击时重新校验主视图身份；自动切换还保护当前待交互并对目标请求去重。
