# Little Hero

Little Hero 是给监护人使用的 Electron 短片工作台。主窗口参考 ImageKey：浅色工具栏、可拖动的两栏／三栏、各区独立滚动；资产、分镜预览、故事与输出可在同一窗口操作。AI 接入、输出默认值和隐私说明在独立的偏好设置窗口。

## 开始创作

1. 选择使用地区，确认监护权、照片授权及内容限制。
2. 在「照片素材」导入一张正面 JPEG 或 PNG。还可添加两张侧面照、左右各一张斜侧照和一张角色参考。角色参考只在本机提取粗略色彩，模型不接收该参考原图。
3. 输入故事、宽高和每镜时长，生成场景。长故事自动分镜；也可以输入 `第1幕：…` 或用段落标出镜头。未连通视频引擎时仍能保存本地分镜，接通后可重试未完成的镜头。
4. 在中央预览逐镜审核成片，再导出 MP4。默认导出名包含 AI 合成标识，并不是烧录水印。

## 本地和云端

- **本地 AI**：先安装并运行新版 [ComfyUI](https://docs.comfy.org/installation/install_comfyui)，让它仅监听回环地址（默认 `http://127.0.0.1:8188`）。在 AI 设置里选择 ComfyUI 实际使用的 `models` 文件夹，可下载并校验约 18 GB 的 [Wan 2.2 TI2V 5B](https://docs.comfy.org/tutorials/video/wan/wan2_2) 权重。使用正面照，较高输出尺寸可以在生成后缩放。先试 640×480／4 秒；速度和兼容性取决于硬件、PyTorch 与 ComfyUI。ComfyUI 的临时目录或历史可能保留照片和视频，清理方式由该实例配置决定。
- **高级本地**：接入由你管理、仅绑定本机的兼容服务，可接收其他角度的参考照片。
- **云端**：保存多个独立的 HTTPS 视频 API 方案，每次选择一个。API 密钥经操作系统安全存储加密，并绑定该方案的地址。可选填写同一 API 地址的 OpenAI Chat 兼容策划模型，它仅接收处理后的文字。若无策划模型或策划失败，则在本机分镜。
- **GitHub Copilot 订阅（仅分镜）**：应用附带官方 Copilot CLI。首次使用，在 AI 设置点「复制登录命令」，在 PowerShell 或 macOS 终端运行，再输入 `/login` 并按提示授权。然后回到 AI 设置检查账号、选择模型（或使用自动选择），勾选并保存。Little Hero 使用本机 CLI 登录凭据，不要求填写 GitHub Token。仅发送通过检查的故事文字，不发送照片、项目名或文件；故事中不要写入个人信息。启用时优先使用 Copilot 策划，连接或校验失败则由本机规则分镜，不会改投其他线上策划服务。视频引擎仍独立选择。

兼容服务的协议（API 地址可以带 `/v1` 前缀）：

- `GET /models` 返回 `2xx` 表示服务就绪。
- `POST /videos` 接收 `{model, prompt, width, height, seconds, noTrain, label, references}`；`references` 是 `{role, dataUrl}` 数组。角色为 `front`（正面）、`side`（侧面 1）、`side-2`（侧面 2）、`angle`（左斜侧或旧草稿未标注方向的斜侧）、`angle-right`（右斜侧）。未导入的角度不发送；旧适配器使用新增照位前需支持新增角色。云端请求使用 `Authorization: Bearer <key>`。
- 服务可直接返回 MP4（建议 H.264），或返回包含同源 `videoUrl` 的 JSON。异步服务可返回 `{id, status:"queued"}`，之后由 `GET /videos/<id>` 返回状态和 MP4 或同源 `videoUrl`。第三方接口不匹配时需适配器。

## 隐私与发布

云端上传前必须确认具体服务及模型允许处理获授权的未成年人照片、上传内容不用于训练，并已签署覆盖本用途的 DPA。应用只能记录用户确认，无法核实服务商履约。提示词过滤和常见版权角色改写不等于全面的图像／视频审核；不要导入裸体、泳装或未授权照片，逐镜复核后再分享。

草稿、照片和项目保存在应用的 `workbench-v2` 数据目录。旧版数据不迁移、不覆盖。删除项目仅清理本应用管理的成片及无其他引用的照片；远端或导出的副本须另行管理。公开发布前，还需按地区评估 COPPA、GDPR、中国个人信息保护法和应用商店规则，自声明勾选并不等于可验证的监护人同意。

## 开发和打包

```bash
npm ci
npm run dev
npm run build
npm run test:desktop      # 先构建，用合成素材和模拟服务验证桌面流程
npm run run:win            # pc：Windows x64 的 Run/LittleHero.exe 及依赖
npm run portable:mac:arm64 # mc：在 Apple 芯片 Mac 上构建 release/mac-arm64/Little Hero.app
```

`Run/` 已被 Git 忽略，下次 Windows 构建会替换该目录中的生成内容。免安装版不包含 AI 引擎和模型。公开分发请另行配置平台签名和公证。
