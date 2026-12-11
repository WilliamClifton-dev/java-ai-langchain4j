# HBTI Coach 微信小程序 · 任务 09–17

独立的原生 WXML / WXSS / TypeScript 工程，不依赖 React Web、Taro 或 uni-app。`src/` 是开发者工具的 `miniprogramRoot`，只打包小程序运行代码。

- `src/app.{json,ts,wxss}`：页面注册、应用生命周期和基础样式。
- `src/pages/{login,bind,profile,home,meal,training,daily,review}/`：登录选择、账号绑定、个人档案与健康风险筛查、每日记录、餐次编辑、训练录入、身体指标与全天营养录入、每周复盘。
- `src/pages/coach/`、`src/coach/`：AI 教练页面、场景与标准 REST 契约。
- `src/pages/legal/`：登录前后可查看的隐私说明与用户协议。
- `src/review/`：当前方案和每周复盘请求、响应解析与展示文案。
- `src/nutrition/`：档案、筛查与饮食契约、业务请求、食品搜索分页与创建幂等尝试。
- `src/training/`：训练表单校验和训练记录解析。
- `src/tracking/`：每日记录窗口、身体指标和全天手动营养契约、日汇总与内存幂等重试。
- `src/api/`：认证契约、受限业务请求和 `wx.cloud.callContainer` / `wx.request` / `wx.login` 适配。
- `src/auth/`：内存会话、单飞刷新、重放、导航和错误文案。
- `tests/`：Node 单元测试与模拟微信运行时的页面流程测试。

## 安装与验证

期末审核准备、配置核对与截图建议见 [C17 发布准备](../docs/wechat-c17-release.md)。

在 `miniprogram/` 中运行（推荐 Node.js 22 或更新版本；Windows PowerShell 可使用 `npm.cmd`）：

```sh
npm ci
npm run typecheck
npm test
```

类型检查执行 `tsc --noEmit`。测试编译到忽略的 `.test-build/`，用模拟的网络响应，不访问微信或后端、不需要真实凭证。页面流程测试不会编译或渲染 WXML，也不替代开发者工具或真机测试。

## 微信开发者工具与真机联调

1. 用微信开发者工具导入 `miniprogram/`，联调时把 `project.config.json` 的占位 AppID `touristappid` 换为有权限的测试小程序 AppID。项目开启内置 TypeScript 编译；无运行时 npm 依赖，无需「构建 npm」。真机验收用 iOS / Android 微信客户端（基础库至少 3.2.2）；不以桌面微信代替。
2. 在 `src/config.ts` 显式选择一种传输模式（不会因请求失败自动切换）：
   - **`cloud`（默认）**：到该 AppID 对应的微信云托管控制台，复制**环境 ID**到 `CLOUD_ENV_ID`、复制**服务列表里的服务名称**到 `CLOUD_SERVICE_NAME`。不要把一个「服务 ID」同时填进两项。小程序以 `wx.cloud.callContainer` 调用同 AppID 已可访问的服务，不需要 `API_ORIGIN` 或 `request` 合法域名，不打开本地免校验。当前两个字段为空占位，未配置不会发请求。
   - **`origin`**：配置 `API_ORIGIN` 为测试 HTTPS origin（只填协议和域名，可带端口，不带尾部斜杠、路径或凭证）。真机使用的 HTTPS 主机需加入该 AppID 的 `request` 合法域名，使用支持手动拦截 `wx.request` 重定向的客户端，且保持域名校验开启。只在开发者工具本地调试时，可临时填 `http://127.0.0.1:8080`（或 `http://localhost:8080`）并在工具里勾选「不校验合法域名」；HTTP 仅在开发者工具的回环地址可用，不能用于真机。`.invalid` 占位值不会发送请求。
3. 两种模式的后端登录契约相同：`wx.login` 换码与应用自己的 Bearer 会话不变，不信任云网关注入的身份头来代替业务认证。入口不得重定向或注入 Web Cookie。后端配置同一 `WECHAT_APP_ID`、对应 `WECHAT_APP_SECRET`、可用 Redis，并允许访问微信换码服务。**AppSecret 仅在后端密钥管理中配置**，不放进小程序、聊天或版本库。联调只用测试账号，不复制或记录 DevTools 网络面板里的凭证。
4. 先用有原 Web 历史数据的测试微信账号走「绑定已有 Web 账号」；进绑定页不应发认证请求，提交后应只有一次 `/bind`，并保留原账号身份。另用未绑定微信分别验证 `/login` 自动开户、档案补录，以及已绑定微信再次一键登录。不用同一微信先试开户再试绑定：后端不支持合并或换绑。
5. 验证表单输入与错误提示、首页/补录分流、前后台切换、杀进程后的重新选择登录。用可控短 TTL 的测试环境触发并发 401，确认仅一次 `/refresh`、每个请求只重放一次。确认在线退出返回 204 且当前会话被撤销，断网退出则返回登录页并提示服务端撤销未确认。核对认证请求无 `Cookie`、无 Web CSRF Header，未访问 Web `/auth/session` 或管理路径。

### 云托管后端部署与冒烟

- 在同 AppID 已开通且有权限的测试服务中，用仓库根目录的 `Dockerfile` 构建后端版本，容器服务端口设为 `8080`。使用已有的测试 MySQL / Redis 网络和后端环境变量：`MYSQL_URL`、`MYSQL_USERNAME`、`MYSQL_PASSWORD`、`REDIS_URL`、`AUTH_SIGNING_KEY`、`WECHAT_APP_ID`、`WECHAT_APP_SECRET`；任务 09–13 可用 `APP_PROFILE=offline`。本机 Compose 的 `mysql` / `redis` 服务地址不能直接作为云端地址。部署会让现有 Flyway 在目标数据库执行启动迁移，先确认指向专用测试库；不使用默认开发签名键。
- 检查新版本启动和 readiness（数据库、Redis），再从真机确认登录或绑定、带 Bearer 的档案读取、逐餐相关 `If-Match` / ETag、创建记录 `Idempotency-Key`、服务端 401 刷新和退出 204。Node 测试只验证传输适配，不代替云网关或真机。云调用不要求开启服务公网访问。
- 本地调试后复原工具的域名校验设置。离开联调配置时恢复 `API_TRANSPORT = 'cloud'`、空的 `CLOUD_ENV_ID` / `CLOUD_SERVICE_NAME`、`API_ORIGIN = 'https://api.example.invalid'`、`appid = touristappid`。

## 会话与记录接口

- 冷启动不自动获取微信 code；点击一键登录，或绑定表单通过校验并提交之后，才调用 `wx.login()`。每次重试重新获取 code，不重发旧码。
- 会话仅在进程内存中。小程序未被回收时后台返回可沿用当前会话；冷启动需用户重新选择登录，无自动开户或持久化恢复。退出立即清空内存会话并回登录页；仅在后台尝试撤销退出前捕获的会话，收到 `204` 才视为撤销成功。迟到的响应不会恢复会话或使用另一账号的令牌重放。
- 后续业务调用 `session.request({ path, method, data, query, ifMatch, idempotencyKey })`。`query` 只放非敏感过滤条件；响应头名统一小写（如 `headers.etag`）。并发 401 共用一次刷新，原业务请求各重放一次；网络失败、409、412 等不会被通用层自动重试。
- 首页「个人档案与健康风险筛查」通过 `GET /api/v1/profile` 回显已有档案；首次补录和更新均调用 `PUT /api/v1/profile`，成功后用 `session.me()` 同步；如果同步失败，重试按钮只调用 `/me`。返回首页时重新读取档案；时区改变时按新时区回到今天，重算今日至 90 天前的日期范围，并刷新逐餐和每日汇总。
- `GET /api/v1/profile/screenings/current` 返回当前筛查结果，`404 PROFILE_NOT_FOUND` 显示为尚未提交。结果不包含原答案；首次提交与更新都要重新完成五道是/否题。`POST /api/v1/profile/screenings` 每次成功追加一版，界面展示服务端状态、自动计划是否可用、原因与注意事项，不重新判断风险。提交未确认时先刷新当前结果，不自动重发。
- 首页的营养和餐次继续从逐餐日接口读取，服务端的 `NONE` 显示未记录、`MANUAL` 阻止添加逐餐、`MEALS` 显示已记录餐次。食品搜索只查普通目录。份量单位跟随食品或原快照，不在端内换算或计算营养。
- 餐次仅创建用 `Idempotency-Key`：无法确认结果时可在当前会话用原请求重试。重新启动或退出后不会保留尝试；若此前提交结果不明，请先核对首页，不要直接记同一餐。编辑与删除用最近读取的餐次版本作为 `If-Match`；冲突后读取当日数据，不自动把旧草稿应用到新版本。成功返回首页，由首页重新读取最新汇总和餐次。

- 首页并行读取 `/api/v1/tracking/days/{localDate}` 的身体指标、训练总时长与训练列表，训练保留服务端顺序。训练记录不受当天 `MANUAL` / `MEALS` / `NONE` 营养来源影响。
- `POST /api/v1/tracking/training` 每条新记录用独立幂等键。网络异常或未收到有效回执时，当前会话可从任一日期打开原提交重试；不会更改日期、类型、时长或强度。退出或冷启动后不保留未确认提交，应先查看历史再补记。

- `POST /api/v1/tracking/daily-metrics` 至少填写一项，未填写的指标不发送，已填写的 `0` 会记录。`POST /api/v1/tracking/nutrition` 写入 `MANUAL`，仅当逐餐日接口返回 `NONE` 时开放新建。两类记录每天各只能新建一笔；日期冲突时返回首页刷新受影响的日期，不覆盖已有记录。
- 两个全天表单与训练共用按接口隔离的内存幂等机制。某笔提交未确认时，首页显示独立的「重试上次…提交」入口；即使所选日期已有记录，也可原样重试，不会开启一笔新建。

- 小程序可以创建、校验、确认并启用体重管理方案。档案、健康筛查和 HBTI 测评都是后端强制前置条件；缺测评的用户可从方案页直接进入 HBTI 测评，完成后返回原方案继续。方案数值、校验结果和安全限制均由后端返回。草稿和启用重试复用幂等键；校验和确认遇到不确定结果时先读取同一版本的服务端状态。
- 首页独立读取 `GET /api/v1/plans/active`，展示生效方案的目标、热量与体重变化区间及基础估算。方案的空状态或读取错误不影响每日记录。暂无生效方案时可在首页进入方案页，每周复盘返回前置条件错误时也提供入口。
- 「每周复盘」按档案时区选择完整 7 天窗口，结束日期可选今天至 84 天前。`POST /api/v1/tracking/weekly-reviews` 在服务端生成（201）或重放（200），结果页可按 ID 重新读取已保存的详情。已登录且档案完整时，也可用 `pages/review/index?reviewId=…` 打开已保存的详情。所有调整值来自服务端，系统不会自动应用方案变更。
- 首页可进入 HBTI 测评、查看当前结果或重测。题库、计分和类型由后端提供；未完成答案只保留在当前页面，退出后不保存。提交结果未确认时，重试复用原答案与幂等键。

- 首页「AI 教练」先读取 `GET /api/v1/coach/capabilities`，模型可用时才允许发送 `POST /api/v1/coach/messages`；不走流式接口。需要登录和完整档案，若服务端返回 `PROFILE_REQUIRED` 则转到档案补录。页面只保留近期已确认的对话与当前草稿，离开或退出时清空；失败不会自动重发（401 由现有会话层刷新并重放一次）。后端当前没有历史会话读取接口，因此不提供跨页面或跨次登录的历史。

任务 10 联调建议：使用准备好 `G` / `ML` 两类食品及一笔历史 `MANUAL` 汇总的测试环境，验证档案同步、日期选择、搜索分页、逐餐增删改和删到 `NONE`。并行用 Web 和小程序编辑同一餐触发 412，或在小程序打开新建页后从 Web 写全天汇总再触发 409。确认界面不覆盖旧汇总，也不自动覆盖他端修改。最后验证登录和饮食数据在 iOS / Android 真机上的实际行为。

任务 11 联调建议：在真机核对资料时区与设备时区不同、今日和 90 天前的边界、同日多条训练与逐餐共存；模拟提交已写入但响应中断，确认同键重试只生成一条，且切日重试与退出后再登录不显示旧数据。

任务 12 联调建议：在 iOS / Android 真机核对指标留空和显式填 0、营养必填项和小数键盘、选日与返回首页刷新；用第二个入口并发写同日指标或餐次，验证 409 不覆盖且首页展示最新记录。模拟首次响应中断或超时后，验证同键只写入一笔，退出后不保留重试入口。

任务 13 联调建议：在 iOS / Android 上用新账号确认补录后仍自动进首页，用已有档案确认回显和保存；跨本地日期边界切换时区，返回首页后核对日期窗口及两组记录。核对未筛查、已有筛查、重新答题更新，以及断网提交后先刷新再决定是否补交。

参考：[微信云托管小程序调用](https://developers.weixin.qq.com/miniprogram/dev/wxcloudservice/wxcloudrun/src/development/call/mini.html)、[微信云托管部署发布](https://developers.weixin.qq.com/miniprogram/dev/wxcloudservice/wxcloudrun/src/guide/service/online.html)、[仓库档案与筛查契约](../docs/api/profile-and-safety.md)、[仓库微信认证契约](../docs/api/wechat-authentication.md)、[微信开发者工具原生 TypeScript](https://developers.weixin.qq.com/miniprogram/dev/devtools/compilets.html)、[wx.request](https://developers.weixin.qq.com/miniprogram/dev/api/network/request/wx.request.html)、[小程序登录](https://developers.weixin.qq.com/miniprogram/dev/framework/open-ability/login.html)。

