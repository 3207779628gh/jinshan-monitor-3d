# 珠海金山软件园数字孪生交互系统（静态版）

从 WPS Comate 应用页 `https://comate.wpsgo.com/s/xa1WSY3LOGyO/` 复制下来的前端构建产物，可脱离平台独立运行。

- 3D 场景为程序化生成（Three.js），不依赖模型文件和后端接口。
- 已移除平台注入脚本（`inject.js` 水印 / “由 WPS Comate 生成” 角标）和未使用的 `open-sdk`。
- 这是 Vite 打包后的压缩代码，原始源码（`client/`、`server/`）不在此处。
- `/artwork/*.jpg` 三张图片在原站上同样是 404，页面不受影响。

## 本地运行

需要通过 HTTP 访问（直接双击 `index.html` 会因 ES module 跨域限制而白屏）：

```bash
node serve.js . 8766
# 然后打开 http://localhost:8766/
```

也可以直接部署到 GitHub Pages / 任意静态服务器。
