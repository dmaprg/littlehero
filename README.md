# Little Hero

给监护人使用的桌面短片工作台。提供孩子的正面照片（侧面、斜侧面可选）和一段故事，软件先做安全检查和分镜，再把每个场景交给本地或云端视频模型。Windows 与 macOS（Apple 芯片）使用同一套 Electron 代码。

## 开发

```bash
npm install
npm test
npm run dev
```

打包：

```bash
npm run package:win
npm run package:mac:arm64
```

macOS 安装包需要在 Mac 上构建。

## 模型

- **本地策划模型**：设置里可以下载 Ollama 运行时和 `qwen2.5:3b`。它只负责把长故事分成场景，不接收照片。已在运行的本机 Ollama 会被优先使用。
- **本地视频服务**：默认 `http://127.0.0.1:8788/v1`，也可以填写局域网地址。软件向 `{地址}/videos` 提交镜头，并在需要时轮询 `{地址}/videos/{id}`。
- **云端 API**：必须是 HTTPS 公网地址。使用前要确认供应商不把上传内容用于训练，并已签署 DPA。密钥保存在操作系统密钥库里。

视频请求体：

```json
{
  "prompt": "经过安全改写的镜头",
  "width": 1280,
  "height": 720,
  "seconds": 6,
  "noTrain": true,
  "label": "AI 合成 · 监护人授权",
  "references": [{ "role": "front", "dataUrl": "data:image/jpeg;base64,..." }]
}
```

服务可以直接返回视频，也可以返回 `{ "id": "...", "status": "queued" }`，完成时给出 `videoUrl`。没有视频服务时，通过检查的分镜仍会保存在本机。

## 不能关闭的限制

监护人确认之后才能创作。提示词在离开这台电脑之前就会被检查：裸体、泳装、暴力、束缚、年龄变化和换脸会被拒绝；超人、米老鼠这类可识别商业角色会被改写成原创形象。这些规则在主进程里执行，界面上没有开关。
