# 餐食记录 API

本接口记录**个人**逐餐摄入，不写共享食物目录。所有路由要求已认证，归属取已验证 JWT 的主体，不接受用于授权的 `userId`。`date` 为 `YYYY-MM-DD`，按用户资料时区解释，接受资料时区的今天至过去 90 天（含两端）。历史餐次不能被移动到其他日期。

- Web Cookie 请求：先调用 `GET /api/v1/auth/csrf`，餐食写入时发送 `HBTI_ACCESS`、配套的 `XSRF-TOKEN` Cookie 和响应所指定的 `headerName`/`token`。缺少或错误凭证返回 `403 INVALID_CSRF_TOKEN`。只发送 `Authorization: Bearer …`、不携带访问 Cookie 的客户端沿用原 Bearer 流程。
- 同一天只有一种营养来源：`NONE`（无记录）、`MANUAL`（旧版全天汇总，包括 AI 教练）或 `MEALS`（由餐食快照汇总）。餐食日不能写旧全天汇总；已有全天汇总不能创建新餐次。
- 一餐即算一个有营养记录的日子，但**不代表完整记录了全天饮食**。七日回顾仍按有记录的日期计数。
- 每天最多 50 餐，每餐 1–50 项；允许同一天多次 `BREAKFAST`、`LUNCH`、`DINNER`、`SNACK` 或 `OTHER`。`localTime` 可空，格式 `HH:mm` 或 `HH:mm:ss`，不带时区和小数秒。餐次按本地时间、创建时间、ID 排序；未指定本地时间的记录排在指定时间的记录之后。餐项按请求顺序保存。
- `amount` 是 0.001–5000 之间的十进制数，最多三位小数。`unit` 是 `G` 或 `ML`，必须等于该项快照的基准单位。不换算质量与体积。服务端不采用请求中的食物名称或营养值。

以下使用虚构 UUID；以实际可记录日期及目录 ID 替换示例。

## 1. 新增餐次

`POST /api/v1/tracking/days/2026-11-20/meals`，要求 `Idempotency-Key`（非空且最多 128 UTF-8 字节）。新餐项必须提供当前启用的 `foodId`，不得提供 `itemId`。

```json
{
  "mealType": "BREAKFAST", "localTime": "08:00",
  "items": [{"foodId":"ff681e7c-6461-4c91-8c36-f0b819950001","amount":50,"unit":"G"}]
}
```

`201 Created`，响应带 `ETag: "1"`。`meal` 字段的完整形状与下方查询中的单餐对象相同。示例响应简写：

```json
{"mealId":"22a11c0d-12da-41b0-a461-835d665a0001","meal":{"id":"22a11c0d-12da-41b0-a461-835d665a0001","version":1},"replayed":false}
```

同一账号同键同规范化请求返回 `200` 和原 `mealId`，不再写入；`meal` 是该餐当前状态（如果之后编辑过，会返回编辑后的版本）。删除后重放仍返回原 ID，但 `meal` 为 `null`，不会重新创建。同键不同日期、字段或餐项内容返回 `409 TRACKING_IDEMPOTENCY_CONFLICT`；失败的首次请求不占用键。

## 2. 查询某日饮食明细

`GET /api/v1/tracking/days/2026-11-20/meals` → `200 OK`：

```json
{
  "localDate":"2026-11-20", "nutritionSource":"MEALS",
  "meals":[{
    "id":"22a11c0d-12da-41b0-a461-835d665a0001", "localDate":"2026-11-20",
    "mealType":"BREAKFAST", "localTime":"08:00:00", "version":1,
    "createdAt":"2026-11-20T08:00:00Z", "updatedAt":"2026-11-20T08:00:00Z",
    "items":[{
      "id":"bb792079-cba8-4fb0-88c4-b968d6800001", "foodId":"ff681e7c-6461-4c91-8c36-f0b819950001",
      "amount":50, "unit":"G",
      "snapshot":{"name":"示例燕麦","brand":null,"basisQuantity":100,"basisUnit":"G","caloriesKcal":370,"proteinG":13,"carbohydrateG":60,"fatG":7,"fiberG":9,"sodiumMg":null,"calculationVersion":1},
      "contribution":{"energyKcal":185,"proteinG":6.5,"carbohydrateG":30,"fatG":3.5,"fiberG":4.5,"sodiumMg":null}
    }],
    "subtotal":{"energyKcal":185,"proteinG":6.5,"carbohydrateG":30,"fatG":3.5,"fiberG":4.5,"sodiumMg":null}
  }],
  "nutrition":{"id":"84a025a9-af3e-4fa5-9a9d-663c75820001","localDate":"2026-11-20","energyKcal":185,"proteinG":6.5,"carbohydrateG":30.0,"fatG":3.5,"createdAt":"2026-11-20T08:00:00Z"},
  "mealTotals":{"energyKcal":185,"proteinG":6.5,"carbohydrateG":30,"fatG":3.5,"fiberG":4.5,"sodiumMg":null}
}
```

`contribution`、`subtotal` 和 `mealTotals` 使用十进制定点计算，先精确求和；`nutrition` 是兼容旧 API 的日汇总（热量整数、三大营养素一位小数，均为 `HALF_UP`）。某项可选营养素有一项未知时，对应餐/日小计也是 `null`。`MANUAL` 日有 `nutrition`、空 `meals`，且 `mealTotals` 为 `null`；`NONE` 日两种总量均为 `null`，不是 0 kcal。

## 3. 编辑餐次

`PUT /api/v1/tracking/days/2026-11-20/meals/22a11c0d-12da-41b0-a461-835d665a0001`，发送 `If-Match: "1"`。使用 GET 响应中相应餐次的 `version`，不是整个日期的版本。

```json
{
  "mealType":"BREAKFAST", "localTime":"08:15",
  "items":[{"itemId":"bb792079-cba8-4fb0-88c4-b968d6800001","amount":75,"unit":"G"}]
}
```

`200 OK`，`ETag: "2"`，响应是更新后的单餐对象，包含新的 `version`、原快照和重算小计（示例为 277.5 kcal）。此接口整餐替换：省略已有餐项即移除，不能提交空餐。已有餐项用本餐的 `itemId`；`foodId` 省略或不变则保留原历史快照，即使目录已停用或改单位；传不同的、当前启用的 `foodId` 才生成新快照。新行不传 `itemId`，必须传 `foodId`。编辑按同一个事务重算当日汇总。

## 4. 删除餐次

`DELETE /api/v1/tracking/days/2026-11-20/meals/22a11c0d-12da-41b0-a461-835d665a0001`，发送 `If-Match: "2"`。

`204 No Content`，无响应体。删除最后一餐会删除该日的 `MEALS` 汇总，当日恢复 `NONE`，允许重新选择写入来源；原创建幂等回执仍保留至账号删除。

## 稳定错误

| HTTP | code | 原因 |
|---:|---|---|
| 400 | `INVALID_REQUEST` / `VALIDATION_ERROR` | JSON 结构无效，或字段不符合校验 |
| 400 | `INVALID_TRACKING_REQUEST` | 日期、资料或幂等键无效 |
| 400 | `INVALID_MEAL_REQUEST` | 单位不匹配、餐项 ID 不属于本餐、版本格式无效等 |
| 400 | `MEAL_LIMIT_EXCEEDED` | 已达每日餐次数限制，或精确日总量超出 10,000 kcal / 单项 1,000 g；事务整体回滚 |
| 401 | `UNAUTHENTICATED` | 未登录或凭证无效 |
| 403 | `INVALID_CSRF_TOKEN` | Cookie 写入未通过 CSRF 检查 |
| 404 | `MEAL_NOT_FOUND` | 日期和 ID 下没有本账号的该餐次 |
| 409 | `MEAL_NUTRITION_SOURCE_CONFLICT` | 当日已有旧版全天汇总 |
| 409 | `MEAL_FOOD_UNAVAILABLE` | 所选食品已停用或不存在 |
| 409 | `TRACKING_IDEMPOTENCY_CONFLICT` | 同键用于不同餐次请求 |
| 412 | `MEAL_VERSION_CONFLICT` | `If-Match` 与当前版本不符 |
| 428 | `MEAL_VERSION_REQUIRED` | 编辑或删除缺少 `If-Match` |

账号导出保留 `nutritionLogs` 并增加 `meals`，包含上述餐次和餐项快照；上限是 1,000 餐和 10,000 项，超限按现有导出错误处理，不静默截断。账号删除清除个人餐食、汇总和回执，不删除共享食品。

## 开发验证

默认 `mvn test` 使用 H2 快测。MySQL 8 专项使用三套**独立测试库**，`MEAL_MYSQL_FRESH_URL` 和 `MEAL_MYSQL_UPGRADE_URL` 必须是空库，`MEAL_MYSQL_TEST_URL` 是并发测试专用库。设置 `MEAL_MYSQL_USER` / `MEAL_MYSQL_PASSWORD`；测试账号需能迁移这些库，并可查看 `performance_schema.data_locks` / `data_lock_waits` 以确认真实锁等待。执行：

```text
mvn -Dtest=MealMigrationTest,MealMysqlConcurrencyTest test
```
