# dsh-scratch

给 DeepSeek Harness 加一个用完即弃的「临时」工作区:随手问的问题、一次性脚本都放在这里,宿主下次启动时连会话带文件一起清空,不留在真实项目里。

## 为什么需要它

DSH 里每条会话都是持久记录,绑定一个工作目录,日志写在 `$DSH_HOME/sessions/` 下;产品没有"临时会话"模式,宿主也没有删除会话的接口。归档只是列表过滤器,工作区删除只删注册记录。所以想"问完就没了",只能自己腾一块可丢弃的目录,并定期把它清掉。

这个插件把这件事自动化:它维护一个专用目录,并保证这个目录里的会话与文件在每次宿主启动时消失。

## 用法

1. 在侧栏找到「临时」工作区(默认标题,可用配置改)。
2. 在它下面点「新会话」,照常提问。
3. 脚本、草稿直接让 agent 写在这个目录里。
4. 下次启动 DSH,上一次的临时会话和文件都不在了。

临时目录默认是 `$DSH_HOME/scratch`(Windows 上通常是 `C:\Users\<你>\.dsh\scratch`)。插件会在里面放一个 `AGENTS.md`,告诉 agent 这里是可丢弃目录、不要把交付物放进来。

## 清理规则

宿主每次**启动**时执行,顺序是:

1. 找出 header 里 cwd 落在临时目录内的所有会话,删除它们的日志目录(正在被本进程持有的会话跳过),并清理它们的归档、置顶记录。
2. 删除临时目录下的所有内容,只保留插件自己的标记文件。
3. 重新写入 `AGENTS.md`。

清理只在启动时做,是因为进程活着时删日志,宿主随时可能去读一个已经不存在的文件,那会是一次未捕获错误,整个宿主进程会退出。

## 配置

在 profile 的 `cordis.patch.yml` 里覆盖 `dsh-scratch` 行的 `config`:

```yaml
- id: dsh-scratch
  config:
    title: 临时
    root: D:\scratch
    wipeFilesOnStart: true
    wipeSessionsOnStart: true
    seedInstructions: true
    allowUnmarkedRoot: false
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `title` | `临时` | 侧栏显示的工作区名;仅在第一次创建时生效 |
| `root` | `$DSH_HOME/scratch` | 临时目录;必须是绝对路径 |
| `wipeFilesOnStart` | `true` | 启动时清空目录内容 |
| `wipeSessionsOnStart` | `true` | 启动时删除 cwd 落在该目录的会话日志 |
| `seedInstructions` | `true` | 往目录里写 `AGENTS.md` 说明 |
| `allowUnmarkedRoot` | `false` | 允许接管一个已存在、但不是本插件创建的目录 |

## 安全边界

递归删除是最危险的动作,所以插件在动手前会拒绝这些 `root`:

- 文件系统根(如 `C:\`、`/`);
- 路径层级少于两段;
- 包含 DSH 主目录或用户主目录的任何祖先路径;
- 已存在、非空、且没有插件标记文件的目录(除非显式打开 `allowUnmarkedRoot`)。

会话日志的删除目标取自持久化快照里的 `location.path`,并且要求它位于 `$DSH_HOME/sessions` 之下、是该会话自己的目录,不会按目录名猜路径。

## 限制

- **清理只在宿主启动时发生。** 宿主长期不重启时,临时会话与文件会一直累积。
- **会话在下次启动前仍然写在磁盘上。** "不持久化"在这里的含义是"下次启动即消失",不是"从不写盘"。
- **归档不等于删除。** 本插件不改变归档语义;它删的是日志本身。
- **关闭插件后不再清理。** 目录与记录都会保留。
- **首次使用默认工作区不受影响的前提**:插件在工作区注册表为空时不会创建临时工作区(避免抢占 DSH 首次使用时创建默认工作区的资格);等你添加过工作区后,下次启动就会建好。

## 安装

本地目录安装:DSH 的「插件」→「添加插件」→ 选择本目录。或者用 `plugin_manager` 的 `install_bundle`,目标指向这个目录。

从 npm 安装(尚未发布;发布后可用):

```sh
dsh plugin add dsh-scratch
```

发布:`dsh-scratch` 尚未发布到 npm。`package.json` 里的 `publishConfig` 已设为公开;在本目录执行 `npm publish` 即可,之后按上面的命令安装。

## 实现

- `index.js` — 插件入口。等 `workspaceRegistry` 与 `sessionPersistence` 就绪,建/复用工作区,然后按上面的规则清理。
- `cordis.patch.yml` — 把插件插进 profile 的层栈。
- `test/` — 路径守卫与清理目标的单元测试(`node --test test/*.test.js`)。

没有 client 端代码,不需要重新构建前端。插件在 DSH 0.2.2-rc.5 上开发。

临时会话的写权限范围就是这个目录:agent 在会话里能直接写的只有临时目录,想动真实项目仍需审批,所以一次性脚本天然落在清理覆盖的地方。

## 许可证

MIT
