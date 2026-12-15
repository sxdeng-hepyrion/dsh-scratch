# 上架 dsh-market 的检查清单

dsh-market 的插件列表来自 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 这个 curated 仓库,安装源也只接受目录里的条目。上架 = 向那个仓库提一个 PR,加一行。

## 收录要求(来自对方 README)

装得上(`dsh plugin add`)、描述与行为一致、分类正确、持续维护;评审会对着源码核对描述里的每一句。

本仓库:

- [x] `package.json` 声明 `dsh.bundle.patch`,可 `dsh plugin add` 安装
- [x] `engines.dsh: >=0.2.0-0`
- [x] `keywords` 含 `dsh` / `dsh-plugin` / `deepseek-harness`
- [x] 双语 README、图标、MIT
- [x] `locale/*.json` 提供 `meta.title` / `meta.description`
- [ ] 发布到 npm
- [x] 建 GitHub 仓库(`sxdeng-hepyrion/dsh-scratch`)
- [x] 向上游目录提 PR(awesome-dsh-plugin#23401)

## 建议条目

分类:`Sessions & Messages`(它改的是会话与工作区的生命周期,不是纯外观)。

```markdown
- [sxdeng-hepyrion/dsh-scratch](https://github.com/sxdeng-hepyrion/dsh-scratch) - A disposable Scratch workspace: one dedicated directory whose session logs and files are removed at every Host start, so casual questions and one-off scripts never accumulate in real projects. Cleanup runs only at start; archiving is not involved.
```

描述里点明了"只在启动时清理"和"不涉及归档",这两条是实际行为,也是最容易被误读成"实时删除"的地方。

## 发布步骤

```sh
npm login
npm publish --access public
```

之后 `dsh plugin add dsh-scratch` 可用,再提 PR。

## 备注

- 插件会递归删除自己管理的目录,市场评审可能关注这一点;README 的"安全边界"一节列出了拒绝的根路径与标记文件机制,提交时把该节一起留在仓库里。
- 目录只收有 npm 版本号的包,本地目录安装仅用于自测。
