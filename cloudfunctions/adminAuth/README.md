# adminAuth

中国社超上海赛区赛事平台网页后台的单管理员认证与赛事管理云函数。D02 本地实现及测试已通过，真实云端验证状态见 `docs/DEVELOPMENT_LOG.md`。

## 数据与认证

集合 `adminAccounts` 必须禁止所有客户端直接读写：`{"read":false,"write":false}`。首期固定文档 `primary`，其中存放账号、失败计数及最多 5 个会话摘要。无需额外 `adminSessions` 集合；单文档事务用于并发登录、失败计数和退出撤销。

文档字段：`schemaVersion`、`username`、`displayName`、`password`、`credentialVersion`、`status`、`sessions`、`failedAttempts`、`failureWindowAt`、`lockedUntil`、`attemptWindowAt`、`attemptCount`、`createdAt`、`updatedAt`。时间戳为毫秒；会话含 `digest/createdAt/expiresAt`。`_id` 固定为 `primary`。

- 密码使用 PBKDF2-HMAC-SHA256、600,000 次迭代、32 字节随机盐及 32 字节哈希；不存明文。
- 令牌为 32 字节随机值，数据库只存 SHA-256 摘要；有效期固定 8 小时。第 6 次有效登录移除最早会话。
- 15 分钟内错误密码 5 次锁定 15 分钟；账号每分钟最多预留 20 次登录尝试，先限流再进行密码派生。首期为账号级限流，公开入口上线时仍需结合平台流量限制配置。
- 账号不存在时返回 `NOT_CONFIGURED`；禁用、令牌伪造、过期、被撤销或凭据版本改变后拒绝访问。
- 微信 `userInfo`、`tcbContext` 不授予管理员权限；用户集合中的角色不能替代独立后台会话。
- 服务日志只记录通用失败信息，不记录密码、令牌或 SDK 异常数据。

## 操作契约

直接云函数调用的输入如下；输出统一包含 `ok`，失败时含 `error.code/message`。

| action | 输入 | 成功结果 |
| --- | --- | --- |
| login | username、password | token、admin（username/displayName/role）、expiresAt |
| session | token | admin、expiresAt |
| overview | token | admin、expiresAt、availableModules=['account']、serverTime |
| logout | token | ok=true；已撤销的令牌再次退出仍成功 |

`overview` 是受保护的账号工作台接口，不提供虚构赛事统计。后续管理接口须复用同等服务端会话验证，不能仅检查网页登录状态。

HTTP 访问使用 POST JSON；除 `login` 及明确列入白名单的赛事公开查询外，令牌放在 `Authorization: Bearer <token>`，不放 JSON 或 URL。支持 OPTIONS 预检；校验来源、内容类型和请求大小，返回 `Cache-Control: no-store`。仅允许明确来源，不使用通配跨域或 Cookie。公网 HTTP 访问配置说明见 `docs/ADMIN_DEVELOPMENT.md`。

## 部署与测试

依赖 `wx-server-sdk@3.0.4`，Node.js >=16；部署选择云端安装依赖。函数使用当前云环境，不从客户端接受环境或账号 ID。入口 `index.js` 连接真实数据库；`service.js` 与 `http.js` 可在隔离存储下运行行为测试。

从仓库根目录运行 `npm test`、`npm run test:admin:browser`。本地测试覆盖并发失败限流、密码更换竞态、会话上限与撤销、HTTP及客户端异常。开发环境已完成真实数据库、8项直接云函数调用及7项浏览器经公网HTTP网关的验证；报告见 `artifacts/admin/`，正式托管和后续业务接口权限随计划继续验证。

## D03 赛事接口

赛事逻辑位于 `competitions.js`，共用已配置的HTTP网关和管理员会话；不新增HTTP路由。写接口全部调用服务端会话校验。公开调用仅白名单 `competitions.listPublic`、`competitions.getPublic`，不需要管理员令牌，且必须遵守展示开关。

| action | 输入（HTTP令牌通过Bearer头） | 结果 |
| --- | --- | --- |
| competitions.listPublic | cursor可选 | 已展示赛事，最多20条、nextCursor |
| competitions.getPublic | id | 已展示赛事；隐藏与不存在均NOT_FOUND |
| competitions.listAdmin | token、cursor可选 | 全部赛事、版本与开关；按创建时间倒序，同刻按ID倒序 |
| competitions.create | token、requestId、form | 赛事默认隐藏、报名关闭；相同请求幂等 |
| competitions.update | token、id、expectedVersion、form | 编辑资料，版本递增；冲突不覆盖 |
| competitions.visibility | token、id、expectedVersion、enabled | 独立展示开关 |
| competitions.registration | token、id、expectedVersion、enabled | 独立报名开关；开启前须设置完整时间 |

`form`含name(1–80)、description(1–1000)、format、formatDescription(1–1000)、startDate/endDate、venue(1–120)、registrationRequirements(1–1000)、registrationStartAt/EndAt。长度按Unicode码点，拒绝控制字符和未知字段。日期为有效的YYYY-MM-DD、2020–2100；报名时间为成对null或标准UTC ISO毫秒时间，截止须晚于开始。format为group_knockout、round_robin、knockout或other；赛制说明由运营填写，本阶段不计算积分或晋级。

`requestId`为32位十六进制随机值，赛事ID为`c_`加requestId；创建指纹由云端计算。相同请求再次提交返回原记录，变更资料复用同一创建请求返回CONFLICT。编辑和开关须提供当前expectedVersion，事务内比较并递增。时间由服务端维护；报名状态依次为disabled/upcoming/open/closed，开始时开放、截止时关闭。

`competitions`集合客户端直接读写必须为`{"read":false,"write":false}`，仅通过云函数读取。公开响应投影白名单字段，不返回创建指纹、版本和内部身份。公开列表按 `_id` 升序游标分页，同时过滤 `displayEnabled=true`，建议索引为 `displayEnabled` 升序＋`_id` 升序。后台列表按 `createdAt` 降序、`_id` 降序分页，建议对应组合索引；创建时间使用服务端写入值，编辑不会重排。`cursor`／`nextCursor` 仍为赛事 ID，服务端读取其创建时间作为翻页边界，游标失效返回 `CONFLICT` 并提示刷新。2026-12-08 此排序增量已完成本地验证，客户环境部署与索引核验仍待执行，详见[赛事开发说明](../../docs/COMPETITIONS_DEVELOPMENT.md)。

D03已完成云端部署、集合私有权限验证、真实HTTPS网页4组与小程序模拟器8项检查；完整记录见开发日志。运行 `npm run test:competitions:browser` 可验证真实Vue页面、HTTPS处理器和隔离事务存储，不替代云数据库验证。

## D04球队档案

新增 `teams.listAdmin`（可选cursor，20条分页）和 `teams.getAdmin`（id）只读接口，全部要求有效管理员会话；不是公开接口。读取私有teams及领队昵称，返回安全投影。后台新增“球队档案”页，原HTTP路径不变。领队写入由独立teamManagement处理，完整契约见[球队开发说明](../../docs/TEAMS_DEVELOPMENT.md)。

## D05扩展

registrations.*报名查询/审核/下载全部复用管理员会话，不是公开接口。新增赛事报名配置与事务计数。材料临时链接默认关闭，启用条件见../../docs/REGISTRATIONS_DEVELOPMENT.md。

## D10 平台设置

新增私有集合 `platformSettings`（客户端规则 `{"read":false,"write":false}`），固定文档 `primary`。`settings.getPublic` 是明确允许的匿名公开读；仅返回版本、时间及校验后的外观表单。`settings.getAdmin` 和 `settings.update` 必须使用有效后台会话。

更新接受 `expectedVersion`、32位小写十六进制 `requestId` 和完整 `form`，单文档事务比较版本并整体保存；相同请求/内容重试不重复写入，冲突返回CONFLICT。表单限定标题副标题、8主题/自选色、明暗圆角及六个站内导航名称/图标/顺序，不接受任意CSS、URL或站外目标。新增两份设置文件与入口必须一并部署；既有网关和20秒超时保留。详见[设置开发与验收](../../docs/PLATFORM_SETTINGS_DEVELOPMENT.md)。

## D11 比赛图文直播（客户云端非空闭环技术通过）

新增 `match-live.js`、`match-live-images.js`，共用 `content-store.js`、`news-images.js` 和 `news-image-model.js` 的独立图片实例。`live.listPublic` 是唯一匿名直播读；`live.listAdmin/publish/correct/delete` 与 `live.images.*` 均要求管理员会话，沿用现有HTTP网关和20秒超时。

2026-11-19已部署完整27文件包，下载源码与冻结包SHA-256全部一致，Active／20秒／Nodejs16.13；两个直播集合已创建。用户保存配置后，matchLiveEntries、matchLiveImages客户端直接读写4项均拒绝-502003，LIVE_IMAGE_UPLOADS_ENABLED=true及64KiB分片已回读，10类匿名管理401。真实文字/PNG/JPG发布、更正、25条分页、可见性、确认删除及引用保护通过；16个到期临时分片已清理，8张最终图仍在24小时保留期。31条验收直播软删除、原业务基线一致、全部会话撤销。推荐matchId升序＋_id升序索引尚未核验，25条查询成功不扩大为规模验收。本段README为部署后说明；27文件一致指冻结部署包。原生图片URL校验仅客户端修复，无需云函数重部署；真机/原生预览点击、物理生命周期及最终图到期删除继续单列。

文本最多1000字，每条最多4图，分钟可空或0–150；稳定请求ID、事务版本及图片归属防止重复/跨内容引用。公开图片动态签名，独立存储路径 `match-live/`；脱离引用保留24小时，后台按页预览/确认清理。每页20条、每场扫描上限2000（含软删除），超限拒绝。详见[开发、部署与验收清单](../../docs/MATCH_LIVE_DEVELOPMENT.md)。
