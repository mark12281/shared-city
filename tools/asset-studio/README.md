# 共享城市 · 素材工坊

在**开发用的这台电脑**上跑一个本机网站，经「世界观档案馆」已经在用的那套中转站，调用内网 48G GPU 上的 ComfyUI。默认按官方清单**自动写提示词 → 文生图 → 图生 3D**，一个做完自动做下一个；随时可以中途打断。成品会下载回本机目录。

不必自己准备参考图，也不必自己想第一批要哪些素材。清单写在 `catalog/official-v1.json` 里，是按游戏里四种官方摊位模板的货架位和横幅整理出来的。

## 这个项目需要哪些素材？提示词从哪来？

游戏 v1 的摊位 3D 本身已经用 Kenney 的 CC0 模型搭好了，不需要重新生成摊位外壳。缺的是让货架看起来有货的**展品图**，以及以后可以把展品从「一张图」升级成「一个小模型」的 **3D**。

第一批官方清单包含：

- 四种摊位（小吃 / 杂货 / 书 / 手作）各 4 件货架展品：先出一张干净背景的产品图，再用同一张图走 Hunyuan3D 生成 GLB。
- 4 张横幅底图：只出图，不生成 3D（横幅是一块扁布，不适合做模型）。
- **招牌和说明牌不生成**：游戏会直接把摊位标题、说明画上去，避免模型把字写乱。

提示词写在清单里，并带统一的风格约束（单个物体、工作室光线、浅色背景、无商标无文字无人）。页面上可以改提示词，改完会记在本机 `catalog/overrides.json`（不进 git）。不是每次临时让模型现编提示词，这样官方素材更稳定，也不容易冒出商标。

## 调用关系

```text
本机浏览器 / 脚本
  → 素材工坊  http://127.0.0.1:8787
       → 公网中转站  http://47.108.145.73:8080
            POST /api/jobs/json   文生图（DreamShaper XL Turbo，可改检查点）
            POST /api/jobs        图生 3D（Hunyuan3D 2.1，带参考图）
            Worker gpu-48g 从内网主动连出来接任务
            → GPU 本机 ComfyUI :8188
       ← 轮询 /api/jobs/{id}，下载 outputs
  → 保存到  D:\游戏\shared-city-assets\official-v1\<条目id>\
```

内网的 GPU 电脑仍然不能被外网直接访问。还是 Worker 出站连中转站，和上一个项目完全同一套，不用新开端口，也不用改中转站部署。

中转口令只从本机 `D:\github\comfy-relay-bundle\RELAY_TOKEN.txt` 读取（也可设环境变量 `RELAY_TOKEN`），**不要写进这个目录，也不要提交到 git**。页面里不会显示口令。

## 本机怎么用

1. GPU 电脑上的 ComfyUI 和 `comfy-relay-worker` 保持运行，Worker 应显示为 `gpu-48g`。
2. 在这台电脑上双击 `start.ps1` 或 `start.bat`，或在本目录执行：

```powershell
python server.py
```

3. 浏览器打开 [http://127.0.0.1:8787/](http://127.0.0.1:8787/)，**先停掉旧进程再启动**，否则还是上一版「必须先导入图片」的页面。
4. 看到中转站在线、Worker 可接任务后，直接点「按清单自动生成图片和 3D」。如果想先看图，点「只生成图片」。已完成的条目默认会跳过，中断后再点一次会从缺的那一步接着做。
5. 需要停下时点「中途打断」：还没开始的条目会立刻取消；正在跑的那一条会经中转站向 ComfyUI 发送 `/interrupt`。若中断接口没能立刻生效，当前这一条可能还会跑完，但后面的不会再提交。
6. 完成后到 `D:\游戏\shared-city-assets\official-v1` 取 PNG 和 GLB。

文生图默认使用 GPU 上已有的 `DreamShaperXL_Turbo_v2_1.safetensors`（步数少、出图快）。3D 仍用 `hunyuan_3d_v2.1.safetensors`。检查点名称可在页面上改。第一批 16 件 3D 可能要跑较长时间，建议先出图确认效果，再生成 3D。

自定义参考图入口还保留：只想用自己的图生成 3D 时再用，官方清单不需要这一步。

修改默认参数：复制 `config.example.json` 为 `config.local.json`（已被忽略，不会进 git）。

服务只监听 `127.0.0.1`，外网访问不到这个工坊。

## 给其他程序自动调用

工坊跑起来之后，共享城市或脚本可以按需调用，不必打开页面：

```powershell
# 按官方清单开始自动生成（图片 + 3D）
curl -X POST http://127.0.0.1:8787/api/catalog/start -H "Content-Type: application/json" -d "{"mode":"image_then_3d","autoStart":true}"

# 只生成图片
curl -X POST http://127.0.0.1:8787/api/catalog/start -H "Content-Type: application/json" -d "{"mode":"image","autoStart":true}"

# 查看清单和已有成品
curl http://127.0.0.1:8787/api/catalog

# 入队一张自定义图，立刻开始生成 3D
curl -F "files=@stall.png" http://127.0.0.1:8787/api/generate

# 中途打断整条队列（含当前任务）
curl -X POST http://127.0.0.1:8787/api/queue/cancel
```

同一时间只会向中转站提交一条任务，避免和上一个项目的视频/3D 忙碌锁打架。

## 和游戏项目怎么接

官方清单生成的文件按 `official-v1/<条目id>/` 存放，文件名带中文条目名。以后可以把对应 PNG 填进模板的 `item-1` 到 `item-4`、`banner` 槽位；GLB 作为展品从「图片」升级到「模型」时使用。游戏服务器若跑在别的机器上，不要把这个本机端口暴露到公网，应继续只让这台电脑访问中转站。
