# 食物目录 API

食物目录是共享基础数据，与个人每日摄入汇总 `nutrition_log` 无关联。V18 创建 `food`；V19 为既有 `user_account` 增加 `is_admin`，新旧账号均默认 `false`。迁移不导入食物，不自动授权任何账号。

## 字段、单位与校验

| 数据库字段 | API 字段 | 含义及范围 |
| --- | --- | --- |
| `id` | `id` | 服务器生成的 UUID |
| `name` | `name` | 必填名称，非空白，最长 160 字符 |
| `brand`, `category` | `brand`, `category` | 可空，最长分别为 120、80 字符 |
| `basis_quantity`, `basis_unit` | `basisQuantity`, `basisUnit` | 写入时必填，数量只能是 `100`，单位只能是 `G` 或 `ML` |
| `calories_kcal` | `caloriesKcal` | 必填热量，`DECIMAL(7,3)`，0–2000 kcal |
| `protein_g`, `carbohydrate_g`, `fat_g` | `proteinG`, `carbohydrateG`, `fatG` | 必填，`DECIMAL(6,3)`，每项 0–200 g |
| `fiber_g` | `fiberG` | 可空，`DECIMAL(6,3)`，0–200 g |
| `sodium_mg` | `sodiumMg` | 可空，`DECIMAL(9,3)`，0–100000 mg |
| `source`, `notes` | `source`, `notes` | 可空，最长分别为 255、1000 字符 |
| `is_active` | `active` | 启用状态，新建默认 `true`，仅通过状态接口修改 |
| `created_at`, `updated_at` | `createdAt`, `updatedAt` | 服务器管理的 UTC 时间（ISO 8601） |

一行的**全部**营养值都对应同一个基准：每 100 g 或每 100 ml。这些上限用于拒绝异常输入，不是饮食目标。营养值最多三位小数；可空营养值的 `null` 表示未知，不等于零。改变单位时须提交新基准下的完整营养值；服务不在质量和体积之间自动换算。编辑采用整条替换，省略可空字段会清空它们，但不会改变状态。没有硬删除接口。

索引为 `(name, id)` 和 `(is_active, name, id)`，用于排序和状态过滤。首版使用参数绑定的子串匹配，索引不能直接定位任意名称子串。`food` 不引用账号，删除账号不会删除食品。

## 会话和错误

六个接口均要求已登录，沿用 [认证 API](authentication.md)。管理接口每次以已验证的 JWT 主体查库确认账号仍为 `ACTIVE` 且 `is_admin = true`。所有管理写请求都需要 `GET /api/v1/auth/csrf` 返回的 `XSRF-TOKEN` Cookie 和配套 header（按响应中的 `headerName`、`token` 发送），并携带会话 Cookie。

- `400 INVALID_REQUEST`：无效查询参数、UUID 格式或 JSON；`400 VALIDATION_ERROR`：请求体字段不符合校验。
- `401 UNAUTHENTICATED`：未登录或访问令牌无效。
- `403 FORBIDDEN`：已登录但不是管理员；`403 INVALID_CSRF_TOKEN`：管理写入缺失或提供了无效的 CSRF 凭证。
- `404 FOOD_NOT_FOUND`：记录不存在，或普通详情接口查询了停用记录。

例如：`{"error":{"code":"FOOD_NOT_FOUND","message":"Food was not found","details":{}}}`。

## 接口请求及响应示例

下文使用虚构的示例记录，不代表导入数据。`{id}` 示例为 `0f515e84-cf31-4150-9b02-ab78cc023551`。

### 1. `GET /api/v1/foods?keyword=燕麦&page=0&pageSize=20&active=true`

仅返回启用记录；`active` 可省略或为 `true`，传 `false` 返回 `400`。`keyword` 可选，最长 160 字符，按名称进行大小写不敏感的子串匹配，`%`、`_` 按普通字符处理。`page` 从 0 开始，默认 0、最大 1000000；`pageSize` 默认 20，范围 1–100。按 `name ASC, id ASC` 排序，同名用 ID 打破并列。

响应 `200 OK`（`items` 中每条记录的形状见下方详情示例）：

```json
{"items": [], "page": 0, "pageSize": 20, "totalItems": 0}
```

`totalItems` 为该过滤条件下总数，不是当前页长度；超出最后一页仍返回 `200` 和空数组。

### 2. `GET /api/v1/foods/0f515e84-cf31-4150-9b02-ab78cc023551`

响应 `200 OK`：

```json
{
  "id": "0f515e84-cf31-4150-9b02-ab78cc023551",
  "name": "示例燕麦", "brand": null, "category": "谷物",
  "basisQuantity": 100, "basisUnit": "G",
  "caloriesKcal": 370, "proteinG": 13, "carbohydrateG": 60, "fatG": 7,
  "fiberG": 9, "sodiumMg": null, "source": null, "notes": null,
  "active": true, "createdAt": "2026-11-20T08:00:00Z", "updatedAt": "2026-11-20T08:00:00Z"
}
```

### 3. `GET /api/v1/admin/foods?keyword=燕麦&page=0&pageSize=20&active=false`

参数及排序同普通列表。省略 `active` 返回启用及停用记录；`false` 仅返回停用记录，`true` 仅返回启用记录。无匹配时响应 `200 OK`：

```json
{"items": [], "page": 0, "pageSize": 20, "totalItems": 0}
```

### 4. `POST /api/v1/admin/foods`

请求 `Content-Type: application/json`（所有管理写请求同样需要会话和 CSRF 凭证）：

```json
{
  "name": "示例燕麦", "category": "谷物", "basisQuantity": 100, "basisUnit": "G",
  "caloriesKcal": 370, "proteinG": 13, "carbohydrateG": 60, "fatG": 7, "fiberG": 9
}
```

响应 `201 Created`，`Location: /api/v1/foods/0f515e84-cf31-4150-9b02-ab78cc023551`，响应体为详情示例所示的完整对象（`active` 为 `true`）。

### 5. `PUT /api/v1/admin/foods/0f515e84-cf31-4150-9b02-ab78cc023551`

```json
{
  "name": "示例燕麦（已核对）", "category": "谷物", "basisQuantity": 100, "basisUnit": "G",
  "caloriesKcal": 372.125, "proteinG": 13, "carbohydrateG": 60, "fatG": 7, "fiberG": 9
}
```

响应 `200 OK`，返回与详情相同结构的完整对象，其中 `name` 和 `caloriesKcal` 为新值，`updatedAt` 刷新，`createdAt` 和 `active` 不变。

### 6. `PUT /api/v1/admin/foods/0f515e84-cf31-4150-9b02-ab78cc023551/status`

停用：`{"active": false}`。恢复启用：`{"active": true}`。响应 `200 OK`，返回与详情相同结构的完整对象，`active` 为指定值，`updatedAt` 刷新。

## 管理员授予和撤销（仅限运维）

需要具有数据库管理权限的授权运维人员操作，在正确的环境中，通过受控连接按**已核对的账号 UUID**执行。不要给应用使用者或前端开放这条授权路径，也不要把真实账号写入迁移。先核对 `SELECT id, normalized_email, status, is_admin FROM user_account WHERE id = '<account-uuid>'` 的结果，然后执行对应操作并核对持久化状态：

```sql
-- 授予：仅活跃账号可获授权
UPDATE user_account SET is_admin = TRUE
WHERE id = '<account-uuid>' AND status = 'ACTIVE';

-- 撤销：无论账号当前状态如何均可撤权
UPDATE user_account SET is_admin = FALSE
WHERE id = '<account-uuid>';
```

提交撤权后，下一次管理请求即被拒绝，旧 JWT 和刷新后的会话也不能绕过；仍可按普通用户使用登录后的接口。授权或撤销 SQL 应由现有运维变更流程留痕。应用层新增、编辑、启用和停用分别记录 `FOOD_CREATED`、`FOOD_UPDATED`、`FOOD_ENABLED`、`FOOD_DISABLED` 到现有 `audit_event`，包括操作者账号和 `details.foodId`。审计沿用既有尽力写入机制，不记录食物请求体。

## 验证方式

```powershell
$env:AUTH_SIGNING_KEY = 'food-test-signing-key-at-least-32-bytes'
mvn '-Dtest=FoodMigrationTest,FoodApiTest,AuthenticationApiTest,OpenApiContractTest' test
mvn clean package
```

默认使用 H2。复跑 MySQL 8 时使用两个不同的、可丢弃的空库：`FoodMigrationTest` 使用 `FOOD_MIGRATION_TEST_URL`、`FOOD_MIGRATION_TEST_USER`、`FOOD_MIGRATION_TEST_PASSWORD`，先迁到 V17、插入历史账号再升到 V19；`FoodApiTest` 使用 `SPRING_DATASOURCE_URL`、`SPRING_DATASOURCE_DRIVER_CLASS_NAME=com.mysql.cj.jdbc.Driver`、`SPRING_DATASOURCE_USERNAME`、`SPRING_DATASOURCE_PASSWORD` 走应用启动和空库迁移。设好变量后运行 `mvn '-Dtest=FoodMigrationTest,FoodApiTest' test`。**切勿指向开发共享库或生产数据库。**
