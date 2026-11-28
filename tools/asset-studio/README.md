# 共享城市 · 素材工坊

在**开发用的这台电脑**上跑一个本机网站，经「世界观档案馆」已经在用的那套中转站，调用内网 GPU 电脑上的 ComfyUI / Hunyuan3D。一个模型生成完，自动开始下一个；随时可以中途打断。成品 GLB 会下载回本机目录。

共享城市的游戏仓库仍在单独开发，本工具先独立放在这台电脑上，避免两边抢同一份代码。等原型稳定后，游戏这边只要访问本机接口，就能按需生成并取回模型。

## 调用关系

```text
本机浏览器 / 脚本
  → 素材工坊  http://127.0.0.1:8787
       → 公网中转站  http://47.108.145.73:8080
            POST /api/jobs  （口令走 Authorization）
            Worker gpu-48g 从内网主动连出来接任务
            → GPU 本机 ComfyUI :8188（Hunyuan3D 图生 3D）
       ← 轮询 /api/jobs/{id}，下载 outputs
  → 保存到  D:\游戏\shared-city-assets\<条目id>\
```

内网的 GPU 电脑仍然不能被外网直接访问。还是 Worker 出站连中转站，和上一个项目完全同一套，不用新开端口，也不用改中转站部署。

中转口令只从本机 `D:\github\comfy-relay-bundle\RELAY_TOKEN.txt` 读取（也可设环境变量 `RELAY_TOKEN`），**不要写进这个目录，也不要提交到 git**。页面里不会显示口令。

## 本机怎么用

1. GPU 电脑上的 ComfyUI 和 `comfy-relay-worker` 保持运行，Worker 应显示为 `gpu-48g`。
2. 在这台电脑上双击 `start.ps1` 或 `start.bat`，或在本目录执行：

```powershell
python server.py
```

3. 浏览器打开 [http://127.0.0.1:8787/](http://127.0.0.1:8787/)
4. 看到中转站在线、Worker 可接任务后，一次选多张参考图，点「加入并开始连续生成」。
5. 需要停下时点「中途打断」：还没开始的条目会立刻取消；正在跑的那一条会经中转站向 ComfyUI 发送 `/interrupt`。若中断接口没能立刻生效，当前这一条可能还会跑完，但后面的不会再提交。
6. 完成后到 `D:\游戏\shared-city-assets` 取 GLB。

当前工作流与上一个项目的门户相同：图生 3D（Hunyuan3D 2.1，`hunyuan_3d_v2.1.safetensors`）。文生 3D 或摊位贴图批次可以之后再加，接口已经按队列设计。

修改默认参数：复制 `config.example.json` 为 `config.local.json`（已被忽略，不会进 git）。

服务只监听 `127.0.0.1`，外网访问不到这个工坊。

## 给其他程序自动调用

工坊跑起来之后，共享城市或脚本可以按需调用，不必打开页面：

```powershell
# 入队一张图，立刻开始生成，马上返回条目 id（稍后再查）
curl -F "files=@stall.png" http://127.0.0.1:8787/api/generate

# 等这条生成结束再返回（适合流水线）
curl -F "files=@stall.png" -F "wait=1" http://127.0.0.1:8787/api/generate

# 查看状态
curl http://127.0.0.1:8787/api/items/<id>

# 中途打断整条队列（含当前任务）
curl -X POST http://127.0.0.1:8787/api/queue/cancel
```

连续多张时，把图都 `POST /api/queue/add`（可带 `autoStart=1`）。同一时间只会向中转站提交一条任务，避免和上一个项目的视频/3D 忙碌锁打架。

## 和游戏项目怎么接

以后官方目录、摊位模板或审核通过的委托，都可以把「需要一张参考图生成 GLB」发到本机 `http://127.0.0.1:8787/api/generate`，生成完把 `outputs[].path` 里的文件拷进游戏资源目录。游戏服务器若跑在别的机器上，不要把这个本机端口暴露到公网，应继续只让这台电脑访问中转站。
