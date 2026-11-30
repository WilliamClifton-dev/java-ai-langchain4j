# 微信小程序认证 API（任务 08）

基路径：`/api/v1/auth/wechat`。本接口与 Web Cookie 会话分离，部署必须通过 HTTPS。请求/响应中的示例凭证均为占位值。

## 登录、绑定和会话

| 方法和路径 | 凭证与请求 | 成功结果 |
|---|---|---|
| `POST /login` | 无 Authorization/Cookie；`{"code":"<wx.login 临时码>"}` | `200` 小程序会话。已绑定则复用原账号；未绑定会自动开户。 |
| `POST /bind` | 无 Authorization/Cookie；`{"code":"<新的临时码>","email":"me@example.test","password":"<原 Web 密码>"}` | `200` 同一个 Web 账号的小程序会话，不改原档案或业务数据。 |
| `POST /refresh` | 无 Authorization/Cookie；`{"refreshToken":"<当前小程序 refresh>"}` | `200` 同一 `sessionId`，新的 access/refresh；旧 refresh 不能再用。 |
| `GET /me` | 小程序 `Authorization: Bearer <accessToken>`，不要带认证 Cookie | `200` 当前账户 ID、状态、档案初始化状态及会话信息。 |
| `POST /logout` | 小程序 Bearer，无请求体 | `204`。撤销当前 `sessionId` 的 access 和 refresh，不解绑，不影响其他小程序会话或 Web Cookie。已过期的 access 需先用当前 refresh 换新；已撤销的 access 返回 `401`。 |

登录、绑定、刷新成功响应：

```json
{
  "userId": "6b6b74f1-9d62-42b2-af3b-3e5c2a5fb92b",
  "sessionId": "10162f56-cfd7-43ea-a7fb-66c7542396a1",
  "accessToken": "<signed JWT>",
  "refreshToken": "<opaque refresh token>",
  "accessExpiresAt": "2026-11-22T08:15:00Z",
  "refreshExpiresAt": "2026-12-22T08:00:00Z",
  "profileInitializationRequired": true
}
```

`GET /me` 示例（不会重发 Token）：

```json
{
  "userId": "6b6b74f1-9d62-42b2-af3b-3e5c2a5fb92b",
  "sessionId": "10162f56-cfd7-43ea-a7fb-66c7542396a1",
  "accountStatus": "ACTIVE",
  "accessExpiresAt": "2026-11-22T08:15:00Z",
  "profileInitializationRequired": false
}
```

**客户端先选路径，再调用 `wx.login()`。** 有旧账号的用户应从登录页选择「绑定已有账号」，直接调用 `/bind`，**不能先调用 `/login` 检查**：未绑定的 `/login` 会开户。如果已经为该微信自动开户，绑定接口会拒绝关联其他账号；本任务不提供解绑、换绑或合并。未知/过期/已用的 code 一律申请新码，不重试旧 code。后端不信任任何客户端 OpenID、UnionID 或业务用户 ID，不把 `session_key` 下发给客户端。

**令牌客户端约束。** 默认 access 15 分钟、session/refresh 绝对期限 30 天（复用现有 TTL 配置），刷新不会延长本会话总期限。只接受一次当前 refresh；旧 refresh、Web refresh、已撤销或过期会话得到 `401`。旧 refresh 的重试不会把刚轮换成功的会话撤掉；若网络丢失新 refresh，重新取微信 code 登录。刷新要单飞；退出时清除会话恢复意图和本地缓存，不允许迟到的轮换响应复活登录。离线时不能保证服务端已经撤销。凭证不放在 URL 或日志中；建议仅保存在内存，冷启动按用户恢复意图用新 code 换会话。普通请求只用 `Authorization: Bearer …`，不要带 Web Cookie/CSRF，不访问 `/api/v1/auth/session` 或 `/api/v1/admin/**`。

## 档案初始化

登录会话已可用但 `profileInitializationRequired=true` 时，复用 `PUT /api/v1/profile`。服务器取 JWT `sub` 做账号归属，不使用请求中的 `userId`。第一次写建立档案，后续合法的 `PUT` 更新同一档案，既有校验、创建时间和筛查版本语义不变。随后调用 `GET /me` 获取最新初始化状态；已有完整档案的 Web 用户绑定后不需要重填。

```json
{
  "dateOfBirth": "1992-04-20",
  "calculationSex": "MALE",
  "heightCm": 178,
  "currentWeightKg": 82,
  "targetWeightKg": 74,
  "activityLevel": "LIGHT",
  "timeZone": "Asia/Hong_Kong"
}
```

对小程序，`/api/v1/tracking/**`、`/api/v1/plans/**`、`/api/v1/coach/messages/**` 在无档案时返回 `409 PROFILE_REQUIRED`；认证、档案补录、普通食物目录和账号生命周期不被初始化门禁阻断。启用已有规划能力时仍需满足原安全筛查、年龄和其他业务条件。任务 05/06 的食品及餐次契约保持不变：见 [食物](foods.md)、[餐次](meals.md)、[每日记录](daily-tracking.md)。

## 错误

统一使用 `{"error":{"code":"…","message":"…","details":{}}}`。

| HTTP | 代码 | 处理 |
|---|---|---|
| `400` | `VALIDATION_ERROR` / `INVALID_REQUEST` | 校验必填 JSON 字段。 |
| `401` | `WECHAT_CODE_INVALID` / `WECHAT_CODE_REPLAYED` | 获取新微信 code 后按原路径操作。 |
| `401` | `INVALID_CREDENTIALS` | 通用提示，不区分邮箱不存在、密码错误或原账号禁用。 |
| `401` | `INVALID_REFRESH_TOKEN` / `UNAUTHENTICATED` | 清除/刷新/重登；检查是否误带旧 Cookie 或其他渠道 JWT。 |
| `403` | `WECHAT_ACCOUNT_INACTIVE` / `WECHAT_LOGIN_BLOCKED` | 不允许该登录；不新建替代账号。 |
| `409` | `WECHAT_ALREADY_BOUND` | 登录已绑定账号；不自动合并或迁移。 |
| `409` | `PROFILE_REQUIRED` | 补录完整档案后重试。 |
| `429` | `WECHAT_LOGIN_RATE_LIMITED` / `LOGIN_RATE_LIMITED` | 等待后重试；分别对应微信入口限频/上游配额及现有账号密码限流。 |
| `502` / `504` | `WECHAT_UPSTREAM_ERROR` / `WECHAT_UPSTREAM_TIMEOUT` | 当次 code 不再使用；后续申请新码。原始上游错误与 URL 不返回。 |
| `503` | `WECHAT_AUTH_UNAVAILABLE` | 检查服务端 AppID/AppSecret、Redis 状态及部署设置。 |

## 部署与联调

- 后端使用 `WECHAT_APP_ID` 和 `WECHAT_APP_SECRET`；同时为空时只关闭换码入口，不影响 Web，也不会自动撤销此前有效的小程序会话；只填一项时启动失败。真正换码两项都需要，Mock 测试不需要。AppSecret 只从密钥管理配置，不给前端、不进 Git；生产需关闭认证载荷及出站完整 URL 的诊断采集。
- 后端需能访问微信固定 HTTPS 换码服务并连到现有 Redis。每 AppID、来源地址默认每分钟 30 次；绑定另走现有密码失败限流。网关上线前应确认来源 IP 的可信传递与入口限流，不依赖客户端伪造的转发头。
- 真实联调准备测试小程序 AppID、开发/体验成员、可扫码微信账号、已添加到 `request` 合法列表的 HTTPS API 域名，以及有历史数据的 Web 测试账号。从已有账号绑定开始测试，避免先访问自动开户路径占用测试微信。
- 自动化真实数据库测试需要三个独立可丢弃的 MySQL 8.0 schema（`WECHAT_MYSQL_TEST_URL`、`WECHAT_MYSQL_FRESH_URL`、`WECHAT_MYSQL_UPGRADE_URL`，均用 `WECHAT_MYSQL_USER` / `WECHAT_MYSQL_PASSWORD`），并用 `WECHAT_REDIS_TEST_URL` 指向独立测试 Redis 库。迁移安装/升级测试必须使用空 schema。默认 `mvn test` 用 H2 / 内存临时状态，不访问真正微信。

官方参考：[微信登录流程](https://developers.weixin.qq.com/miniprogram/dev/framework/open-ability/login.html)、[小程序登录凭证校验](https://developers.weixin.qq.com/miniprogram/dev/server/API/user-login/api_code2session.html)、[网络请求域名](https://developers.weixin.qq.com/miniprogram/dev/framework/ability/network.html)。
