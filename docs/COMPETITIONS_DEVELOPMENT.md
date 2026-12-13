# 赛事创建与发布（D03）

项目：中国社超上海赛区赛事平台。更新：2026-11-05。对应原表#1、#2、#16、#25。

后台“赛事管理”支持新建、编辑、赛制类型与说明、比赛日期地点、参赛要求、报名时间以及独立展示/报名开关。新赛事默认隐藏且报名关闭。小程序首页和赛事页读取真实公开列表，进入独立赛事详情；隐藏赛事的直达详情同样拒绝访问。已有赛程、比分、球队和新闻仍是明确标识的示例内容。

本阶段提供报名状态，球队提交报名在D05实现；真实分组、积分、晋级及平局处理在D08落实。赛制说明可先填写客户实际规则，不推定尚未确认的业务参数。

## 2026-12-08 后台赛事按创建时间倒序

后台 `competitions.listAdmin` 改为 `createdAt` 降序，同一创建时刻按 `_id` 降序固定顺序。新建赛事后重新读取第一页，最新赛事排在最前；编辑、展示及报名开关只更新 `updatedAt`，不改变创建时间和列表位置。所有调用此管理接口的后台赛事选择列表也沿用此顺序。

每页仍返回最多 20 条，`nextCursor` 保持赛事 ID 字符串，兼容原有客户端解析。服务端从游标记录读取创建时间，后续读取“同一时刻且 ID 更小”及“创建时间更早”的两个有界范围；单次数据库查询最多 21 条，不使用偏移翻页或全量读取后排序。游标记录不存在或创建时间无效时要求刷新列表，不静默重回第一页。公开 `competitions.listPublic` 保留 `_id` 升序分页及展示开关过滤。

本地验证已通过：全量 **485 项自动测试**（含 7 项新增服务／数据库适配器排序与分页检查）、后台类型检查、后台构建、**10 组隔离浏览器回归**。浏览器覆盖三页及同刻创建记录跨页、翻页期间另一管理员新建、新建后刷新置顶、编辑旧赛事位置不变、隐藏记录不进入公开列表，以及 390/320px 页面无横向溢出。测试服务使用隔离模拟数据，浏览器请求限制为本机地址，报告及截图在 `artifacts/competitions/`。

**代码与本地验证已完成。** 2026 年 12 月 14 日客户环境已建立 `createdAt DESC, _id DESC` 与 `displayEnabled ASC, _id ASC` 两条索引；`adminAuth` 部署、后台刷新及真实列表/翻页验收仍待完成。客户数据库操作记录见[S2-10 云端数据库准备记录](../artifacts/S2-10-客户云环境数据库准备-20261214.md)。

1. 完整部署 `adminAuth`，包含新增的 `competition-store.js` 及修改的 `index.js`、`competitions.js`，不能只替换页面文件。
2. 上述两条 `competitions` 索引已在客户环境创建并回读确认；无需重复创建。不新增环境变量或放宽集合权限。
3. 更新后台构建产物，刷新赛事管理页面，再验真实创建时间顺序和加载更多；确认新建置顶、编辑不改变位置及公开范围。此功能无需重新上传小程序。

## 运行与环境

当前只使用客户环境 `cloud1-d6gzg20x709d7f6c1`、AppID `wx3230f06c755cef3a`。环境信息统一保存在 `config/cloud-environment.json`，小程序、后台及 H5 构建均校验目标环境。换机运行 `npm run cloud:setup`，不要复制旧网关地址。

取得客户环境真实 `/admin-auth` 地址后执行：

```bash
npm run cloud:setup -- --admin-url <客户环境HTTPS地址>
npm run cloud:check
```

脚本会验证公开赛事查询及跨域，再统一生成 `.env.local` 和 `.env.admin.local`。修改后重启后台/H5。后台启动 `npm run dev:admin`，H5 启动 `npm run dev:h5`。

2026-11-09 核验：客户环境 `competitions` 已创建、客户端私有读取规则已生效，云函数公开列表返回空数组；旧环境的“测试足球赛事”没有迁入客户环境。客户后台 HTTP 网关和管理员仍待完成，接入后在新环境创建赛事再验证小程序展示。历史 D03 开发和联调记录保留，但不自动视为客户环境验收。

## 验证与核对

```bash
npm test
npm run typecheck
npm run typecheck:admin
npm run test:admin:browser
npm run test:competitions:browser
CHOKIDAR_USEPOLLING=true npm run build:mp-weixin
CHOKIDAR_USEPOLLING=true npm run build:h5
npm run build:admin
npm run test:e2e
```

本地业务验证覆盖权限、重复创建、并发版本、隐藏直达、独立开关、时间边界、输入校验、分页和存储异常。浏览器联动使用隔离事务存储和真实HTTP处理器。报告与截图位于 `artifacts/competitions/`，不纳入Git。

云端需复验：集合客户端直读写均被拒绝；真实后台新建隐藏赛事；小程序列表和直达详情不可见；开启展示后两端内容一致；报名开关与时间状态独立；编辑和隐藏后刷新同步；无效管理员令牌拒绝写入。联调赛事应明确命名“联调测试”，完成后保持隐藏。iPhone实际操作、Android和客户效果核对另行记录。

接口与字段契约见 [adminAuth说明](../cloudfunctions/adminAuth/README.md)。

## 2026-11-05验证结果

97项本地测试、10项后台登录回归、19项原小程序UI回归、8条赛事浏览器联动、两端类型检查和三个构建均通过。隔离存储报告为 `artifacts/competitions/report.json`。

真实云端验证完成：competitions客户端读取、写入均返回-502003；浏览器创建/发布/编辑/独立开关/隐藏及版本冲突共4组流程通过；小程序真实云调用与页面共8项检查通过，重新进入页面按最新状态读取，隐藏详情显示不可访问、返回首页移除旧赛事。报告为 `artifacts/competitions/cloud-browser-report.json` 和 `simulator-cloud-report.json`，截图同目录。

唯一联调赛事ID `c_689d083373328a920c4bdc632f34e2d2`，最终隐藏、报名关闭，不是真实赛事；测试会话已退出。模拟器旧编译缓存曾导致onShow导出不一致，清编译缓存并重新打开项目后消失；最终控制台未匹配error。客户核对、iPhone/Android及后续报名提交仍分别跟踪。
