# 开发指南

使用 Node.js 22.17 以上和 Python 3.10 以上。无需安装第三方依赖。源码位于 `extensions/hakimi-scrapbook/`。

| 文件 | 职责 |
| --- | --- |
| `index.mjs` | 装配面板和沙箱入口 |
| `plugin.mjs` | 组合主人验证、回调、短期上下文与面板动作 |
| `consent.mjs` | 身份核对、首次说明、授权与撤回 |
| `book.mjs` | 可信署名、折角、追评、关联和撤销 |
| `prompts.mjs` | 按单页权限和当下情境筛选资料 |
| `pages.mjs` | 本地语句解析、作品定位、检索和抽签 |
| `storage.mjs` | 数据校验、冲突防护、原子替换、限频与快照 |
| `panel.*`、本地 SVG | 仅经宿主消息桥调用本插件动作的内嵌面板 |
| `story.*` | 内嵌与独立试阅共享的纯虚构故事，不能加入消息桥或外部资源 |

## 测试与打包

```sh
npm test
npm run preview
npm run package
```

预览只监听回环地址，使用虚构数据。输入 stop 后按回车退出。可检查 `/narrow`、`/medium`、`/zoom`（520 CSS 像素放大两倍）和 `/offline`。预览服务与测试工具均不进入安装包。

如果已在本机检出可信的宿主源码，可另外执行下列命令。将示例里的路径替换为自己的源码根目录。

```sh
node scripts/host-smoke.mjs /path/to/agy-hakimipara
node /path/to/agy-hakimipara/scripts/market-check.mjs --dir extensions/hakimi-scrapbook
```

第一项使用上游真实加载器和新临时目录，模拟身份、回忆与整包替换，不启动聊天桥。尾部可追加可信的旧版插件解包目录，先运行旧代码写入虚构册页再切换版本。还会用第二个虚构扩展和宿主原有提示过滤器检查组合效果，禁用提示的上层判断由脚本模拟。第二项是市场的能力与格式审计。测试成功不意味着任何账号已接通。

## 合并前

1. 为新行为添加通过公开入口运行的用例。特别覆盖群聊、副管理员、无明确意愿、同名版本和数据损坏。
2. 用窄屏和宽屏核对输入、保存、刷新、归档、还原。面板处于只允许脚本的沙箱，不依赖原生表单提交。
3. 不提交聊天记录、个人工程、真实账号或运行目录。示例自行虚构，新增文件需明确列入打包清单。
4. 新权限、存储格式及数据流变动须写明用途、回退方法和隐私影响。
5. 提交上游时遵循[官方作者指南](https://github.com/LeisureLake/agy-hakimipara/blob/main/docs/guides/EXTENSION_AUTHORING.md)，仅提交扩展目录源码。仓库不自动投稿。
