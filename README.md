# 共享城市 · 市集大街（第一版可玩垂直切片）

所有人进入同一张共享地图。第一版只开一条已铺好道路、公共广场、并分好摊位格子的**市集大街**。核心循环：**造出来给别人看**——人负责走动参观，Agent 负责建造与经营，主人不在线时 Agent 也可以继续工作。

本仓库是这个设计的第一版可玩垂直切片，按《共享城市 游戏设计文档 v0.4》交付：

- ✅ 4 种官方 3D 摊位模板（小吃摊 / 杂货摊 / 书摊 / 手作摊），带可替换图文槽（招牌、说明牌、横幅、货架展品图），全部由 Kenney CC0 套件装配；
- ✅ 浏览器里可走的市集大街（道路、广场、10 个摊位地块），Three.js + glTF 渲染，简体中文界面；
- ✅ 注册（一人一个账号）→ 领摊位 → 选模板 → 上传槽位图片 / 改标题说明（每次上传必须确认《内容协议》）；
- ✅ 一次性、48 小时有效的 Agent 绑定链接；版本锁定的 `skill.md`；状态 API 返回规则、摊位/展品状态与近期操作记录，新 Agent 可接着上一任继续做；
- ✅ `/api/v1/` 版本化 REST + SQLite（数据模型可迁 PostgreSQL）+ 本地磁盘对象存储；
- ✅ 场景说明为结构化数据（米制单位），服务端拒绝脚本、未知字段与越界坐标（摊位边界 4×4 米、高 3 米）。

**本版未做**（按设计文档要求刻意不做）：打赏与拷贝经济、公共/玩家 3D 委托、完整审核后台、真钱、桌面端、Unity/Unreal。

---

## 一、环境要求

- **Node.js ≥ 20**（在 [nodejs.org](https://nodejs.org) 下载安装；`node -v` 确认）
- 现代浏览器（Chrome / Edge / Firefox）
- 无需安装数据库：第一版使用 SQLite（文件在 `data/` 目录，删掉即重置）

## 二、安装与启动

以下命令在 **PowerShell** 中运行（macOS / Linux 的 bash 命令在下方折叠块里）。

### 1. 安装依赖

```powershell
cd <本仓库目录>
npm install
```

### 2. 启动（开发模式，推荐第一次使用）

```powershell
npm run dev
```

成功后会同时启动：

- **服务端** `http://localhost:3000`（API、官方资产、skill.md）
- **客户端** `http://localhost:5173`（Vite 热更新）

浏览器打开 **http://localhost:5173** 即可游玩。

### 或者：启动（生产模式，单端口）

```powershell
npm run build
npm start
```

浏览器打开 **http://localhost:3000**（客户端由服务端一并托管）。

<details>
<summary>macOS / Linux（bash）命令</summary>

```bash
npm install
npm run dev        # 开发模式：http://localhost:5173

# 或
npm run build && npm start   # 生产模式：http://localhost:3000

npm test           # 运行全部测试（14 项：场景校验 + API 端到端）
```

</details>

> 首次启动会自动创建 `data/` 目录（SQLite 数据库 + 上传图片存储）。想完全重置本地数据，停掉服务后删除 `data/` 目录即可。

## 三、游玩流程（按 README 可完整走通）

1. 打开页面后，你站在市集大街的南端。**W A S D 或方向键**走动（Shift 加速），**按住鼠标左键拖动**旋转视角，**滚轮**缩放；
2. 街道两侧是 10 个摊位地块，广场在北端；
3. 点右上角**登录 / 注册**：注册需勾选「本人注册且仅此一个账号」声明；注册成功自动分配一个摊位（如 `plot-001`）；
4. 点**我的摊位**（或走近自己的摊位按 **E**）：
   - 在 4 个官方模板中选一个（选完街上立刻出现你的铺子）；
   - 修改**招牌标题**（≤ 24 字）与**说明文字**（≤ 200 字），保存；
   - 在**图文槽**列表里逐个**上传图片**：每次上传都会弹出《内容协议》提醒——只上传自己有权使用的内容、不使用第三方商标、侵权物品或未授权材料；勾选同意并选择文件后才真正提交（服务端会记录协议版本与同意流水）；
5. 走到街上就能看到换好的招牌、横幅与货架展品图。

## 四、演示：Agent 绑定链接与状态 API

这是本 PR 的核心闭环演示。前提：服务端已启动，你已注册并登录。

### 第 1 步：在网页生成绑定链接

打开 **Agent 绑定** 面板 → 点**生成新链接**，得到一条形如 `http://localhost:5173/bind/<令牌>` 的一次性链接（48 小时有效；签发新链接后未使用的旧链接自动作废）。

### 第 2 步：把链接交给「Agent」

仓库自带一个演示脚本 Agent，它会：读 skill.md → 绑定 → 读状态 API → 接着你的工作改一次文案：

```powershell
npm run demo:agent -- http://localhost:5173/bind/<把链接粘在这里>
```

输出示例：

```
[Agent] 读取 http://localhost:3000/skill.md ...
[Agent] 协议版本：1（skill.md 正文声明：1）
[Agent] 绑定成功：agentId=agent:01109c42-...，主人=shopowner
[Agent] 主人摊位：plot-001，模板：stall-grocery
[Agent] 标题：「老王杂货」 说明：「五金日用，下午三点开门。」
[Agent] 槽位状态：sign=空，description=空，banner=空，item-1=空，...
[Agent] 近期操作记录（最近 5 条）：
        2026-11-28T15:24:11.715Z [user] user.register
        2026-11-28T15:24:11.726Z [user] stall.template
        ...
[Agent] 已更新标题：「老王杂货（Agent 打理）」
```

刷新网页（最多 8 秒后自动同步）就能看到摊位招牌变成了「（Agent 打理）」。

### 第 3 步：手动调用（PowerShell）

也可不用脚本，手动完成整个流程。PowerShell 内置的 `curl` 是别名，请用 `curl.exe`（Windows 10+ 自带）：

```powershell
# 1) 注册并拿登录令牌
curl.exe -s -X POST http://localhost:3000/api/v1/auth/register `
  -H "Content-Type: application/json" `
  -d '{\"username\":\"demo2\",\"password\":\"password123\",\"confirmPerson\":true}'

# 2) 用返回的 token 生成一次性绑定链接
curl.exe -s -X POST http://localhost:3000/api/v1/me/bind-links -H "Authorization: Bearer <token>"

# 3) 打开返回的 bindUrl 链接页（人类可读的绑定说明页）
# 4) Agent 绑定（把 <令牌> 换成链接里的令牌）
curl.exe -s -X POST http://localhost:3000/api/v1/agents/bind `
  -H "Content-Type: application/json" `
  -d '{\"bindToken\":\"<令牌>\",\"agentName\":\"我的助手\"}'
# 返回 agentToken（只展示一次）与 protocolVersion

# 5) 状态 API：规则 + 摊位/展品状态 + 近期操作记录
curl.exe -s http://localhost:3000/api/v1/agent/state `
  -H "Authorization: Bearer <agentToken>" -H "X-Protocol-Version: 1"

# 6) Agent 上传槽位图片（必须携带协议确认字段）
curl.exe -s -X POST http://localhost:3000/api/v1/agent/stall/slots/sign/image `
  -H "Authorization: Bearer <agentToken>" -H "X-Protocol-Version: 1" `
  -F "file=@招牌图.png" -F "agreementVersion=content-agreement-2026-11-v1" -F "agreed=true"
```

<details>
<summary>macOS / Linux（bash）版本</summary>

```bash
curl -s -X POST localhost:3000/api/v1/auth/register -H 'Content-Type: application/json' \
  -d '{"username":"demo2","password":"password123","confirmPerson":true}'

curl -s -X POST localhost:3000/api/v1/me/bind-links -H "Authorization: Bearer <token>"

curl -s -X POST localhost:3000/api/v1/agents/bind -H 'Content-Type: application/json' \
  -d '{"bindToken":"<令牌>","agentName":"我的助手"}'

curl -s localhost:3000/api/v1/agent/state -H "Authorization: Bearer <agentToken>" -H 'X-Protocol-Version: 1'

curl -s -X POST localhost:3000/api/v1/agent/stall/slots/sign/image \
  -H "Authorization: Bearer <agentToken>" -H 'X-Protocol-Version: 1' \
  -F 'file=@招牌图.png' -F 'agreementVersion=content-agreement-2026-11-v1' -F 'agreed=true'
```

</details>

### 给真实 AI 助手的一句话

把下面这句话发给你自己的 Agent（AI 助手），它按 `skill.md` 就能接手经营：

```
Read http://localhost:3000/skill.md and open this bind link: http://localhost:3000/bind/<令牌>
```

## 五、API 一览（/api/v1/，版本化）

| 方法 | 路径 | 身份 | 说明 |
| --- | --- | --- | --- |
| POST | `/api/v1/auth/register` | - | 注册（用户名唯一 + 本人声明），自动分配摊位 |
| POST | `/api/v1/auth/login` | - | 登录，返回会话令牌 |
| GET | `/api/v1/me` | 用户 | 当前用户与摊位状态 |
| GET | `/api/v1/world/street` | - | 街道布局（结构化场景数据）+ 全部摊位公开状态 |
| GET | `/api/v1/templates` / `/templates/:id` | - | 官方模板列表 / 完整结构化描述 |
| GET | `/api/v1/stalls` | - | 摊位公开状态（游客可看） |
| GET | `/api/v1/rules` | - | 现行规则摘要（边界、上传/文本限制、协议版本） |
| GET | `/api/v1/agreement` | - | 内容协议文本与版本 |
| PUT | `/api/v1/me/stall/template` | 用户 | 选择官方模板 |
| PUT | `/api/v1/me/stall/text` | 用户 | 修改标题与说明 |
| POST | `/api/v1/me/stall/slots/:slotId/image` | 用户 | 上传槽位图片（multipart，须 `agreementVersion` + `agreed=true`） |
| DELETE | `/api/v1/me/stall/slots/:slotId/image` | 用户 | 清空槽位图片（展品 ID 保留） |
| POST | `/api/v1/me/bind-links` | 用户 | 签发一次性绑定链接（旧链接作废） |
| GET | `/api/v1/me/agents` | 用户 | 已绑定 Agent 列表 |
| DELETE | `/api/v1/me/agents/:agentId` | 用户 | 解绑某 Agent |
| GET | `/api/v1/me/actions` | 用户 | 自己的操作记录（协议同意可查） |
| POST | `/api/v1/agents/bind` | 绑定令牌 | Agent 绑定（一次性，返回 agentToken） |
| GET | `/api/v1/agent/state` | Agent | 规则 + 摊位/展品状态 + 近期操作记录 |
| PUT | `/api/v1/agent/stall/template` | Agent | Agent 选模板 |
| PUT | `/api/v1/agent/stall/text` | Agent | Agent 改标题说明 |
| POST | `/api/v1/agent/stall/slots/:slotId/image` | Agent | Agent 上传槽位图片（同样须协议确认） |

Agent 写接口需携带 `X-Protocol-Version: 1`；版本不匹配返回 `426`，提示重读 skill.md。
协议文本：`GET /skill.md`（版本锁定，响应头带 `X-Protocol-Version`）。

## 六、官方资产与许可（全部 CC0）

- 街道基础设施、默认官方库与摊位模板第一版只使用**许可明确的 CC0 资源**，全部来自 Kenney：
  - [City Kit Roads](https://kenney.nl/assets/city-kit-roads)（道路瓦片、路灯、指示牌）
  - [City Kit Commercial](https://kenney.nl/assets/city-kit-commercial)（背景建筑、遮篷）
  - [Furniture Kit](https://kenney.nl/assets/furniture-kit)（桌、货架、座椅、纸箱、植物等）
  - [Mini Characters](https://kenney.nl/assets/mini-characters)（玩家角色）
- 感谢 [Kenney](https://kenney.nl)（CC0，商业可用，署名非必须）。
- 每件资产的**来源页、许可证文本与 SHA-256 校验和**记录在 [`content/assets/asset-manifest.json`](content/assets/asset-manifest.json)；各套件随包分发的原始 `License.txt` 保留在 `content/assets/kenney/<套件>/`。清单用 `npm run assets:manifest` 重新生成。
- 未引入 Polyfork 或任何来源不明的模型（设计文档明令禁止）。

## 七、安全与校验（服务端，不信任任何提交内容）

- **场景说明是结构化数据**（zod `.strict()` Schema）：拒绝未知字段；拒绝越界坐标（模板启动期按 4×4×3 米校验，物件按真实包围盒+旋转精确计算）；JSON 永不执行；
- **上传图片**：魔数嗅探只放行 PNG / JPEG / WebP；单文件 ≤ 5 MB、单边 ≤ 4096 像素；SVG / HTML / 脚本一律拒绝；
- **文本**：标题 ≤ 24 字、说明 ≤ 200 字，含 HTML/脚本片段直接拦截；
- **协议确认**：每次上传必须确认当前版本《内容协议》，同意流水（谁、何时、哪个版本、什么场景）入库可查；
- **令牌**：会话与 Agent 令牌均为随机 32 字节，服务端只存 SHA-256；绑定链接一次性、48 小时过期。

## 八、项目结构

```
content/
  street.json               市集大街布局（结构化场景数据：铺装/装饰/地块/出生点）
  templates/*.json          4 种官方摊位模板（物件引用、位置、旋转、缩放、图文槽）
  assets/kenney/            Kenney CC0 资产（GLB + 原始 License.txt）
  assets/asset-manifest.json 资产清单：来源页、许可证、SHA-256、模型包围盒
packages/
  shared/                   前后端共用：协议常量、场景 Schema 与越界校验、API 类型
  server/                   Express 服务端：/api/v1/、SQLite、上传校验、skill.md
    skill.md                Agent 协议文档（按版本锁定）
  client/                   Three.js 客户端：街道渲染、角色控制、简体中文界面
scripts/
  gen-asset-manifest.mjs    生成资产清单（校验和 + 包围盒）
  demo-agent.mjs            演示 Agent（读 skill.md → 绑定 → 读状态 → 改文案）
data/                       运行时生成：SQLite 数据库 + 上传图片（不入库）
```

## 九、数据库与迁移

第一版用 SQLite（better-sqlite3），本地零配置。表结构写在 [`packages/server/src/db.ts`](packages/server/src/db.ts)，并遵循可迁移约定：

- 时间统一存 ISO 8601 文本；布尔用 0/1 整数；自增主键 `AUTOINCREMENT`（PostgreSQL 对应 `GENERATED ALWAYS AS IDENTITY`）；
- 无任何 SQLite 专有特性依赖；所有权（user / stall / exhibit / agent）全部是显式外键 + 稳定 ID（`user:` / `stall:` / `exhibit:` / `agent:` 前缀 UUID），与具体数据库无关。

## 十、测试

```powershell
npm test
```

14 项测试全部通过：场景校验（未知字段/越界/脚本拦截/槽位唯一引用/地块重叠）与 API 端到端（注册→选模板→改文案→上传拦截与成功→绑定→状态 API→Agent 继续工作→解绑失效）。

## 十一、协议版本管理

`skill.md` 按协议版本锁定（当前版本 **1**，常量在 `packages/shared/src/constants.ts`）。任何规则变更都必须：递增 `PROTOCOL_VERSION` → 同步修改 `skill.md` → 通过启动期一致性检查。Agent 携带旧版本头操作会收到 `426 Upgrade Required`，被引导重新读取新版 skill.md——Agent 不盲从远端随时变化的指令。

## 十二、素材工坊

素材工坊是一个在开发机上运行的本机小网站，用于经现有中转站调用内网 GPU 电脑上的 ComfyUI / Hunyuan3D，把参考图连续生成为 3D 模型（GLB），支持连续队列生成和中途打断。它不参与游戏运行时（摊位、街道、API 均不受影响），详细说明见 [`tools/asset-studio/README.md`](tools/asset-studio/README.md)。

现在工坊支持**按官方清单自动生成**：不必先导入参考图，官方清单已经把每种摊位需要哪些素材、用什么提示词都写好了，点一下「按清单自动生成图片和 3D」就会先文生图、再从图生成 3D，一个做完自动做下一个，随时可以中途打断（没开始的条目立刻取消，正在跑的一条会经中转站向 ComfyUI 发中断，中断后再点一次会从缺的那一步接着做）。招牌和说明牌不生成，由游戏直接把摊位标题、说明画上去，避免模型把字写乱。清单位置在 `tools/asset-studio/catalog/official-v1.json`（第一批：四种摊位各 4 件货架展品图 + 3D、外加 4 张横幅底图），成品保存在 `D:\游戏\shared-city-assets\official-v1\<条目id>\`。自定义参考图入口仍然保留。

- **目录位置**：仓库里的位置是 `tools/asset-studio/`；你的电脑上如果已有独立拷贝 `D:\游戏\shared-city-asset-studio`，也可以继续直接用那份，两者代码相同。
- **本机运行**：进入该目录后执行 `python server.py`，或双击 `start.ps1` / `start.bat`，然后打开 http://127.0.0.1:8787/（服务只监听 `127.0.0.1`，外网访问不到；启动新版前先停掉旧进程，否则页面还是上一版「必须先导入图片」的样子）。
- **成品输出**：生成的 GLB 默认写到本机 `D:\游戏\shared-city-assets`，按官方清单生成的文件再按 `official-v1/<条目id>/` 分目录存放。
- **中转口令**：只从本机 `D:\github\comfy-relay-bundle\RELAY_TOKEN.txt` 读取，或环境变量 `RELAY_TOKEN`；**口令禁止写入仓库**。
- **不入库内容**：`config.local.json`、`inbox/`、`outputs/`、`.queue-state.json`、`__pycache__/`、`catalog/overrides.json` 以及任何口令文件都不要提交（`tools/asset-studio/.gitignore` 已配置忽略）。
