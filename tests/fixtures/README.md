# OCR 冒烟样图

`ocr-hello-world.png` 为本项目生成的合成图：900×180 RGB 白底，黑色 Arial 64px 文本 `HELLO WORLD`，绘制位置 `(20, 30)`。SHA-256：`0a13203fae607dc8c0c43b36034dfdd0fb56f2400b5e58510fbb780fe6914a13`。

图中没有真实玩家或游戏信息。样图由 Pillow 的 `Image.new('RGB', (900, 180), 'white')` 和 `ImageDraw.text` 生成；日常测试直接读取固定 PNG，无需 Pillow 或字体依赖。固定像素用于检查 Windows WinRT OCR 的生产适配器，不再在测试时创建 Chromium 窗口生成样图，以免首帧／合成表面时序掩盖 OCR 检查结果。

生产 HUD 的页面截图、卡片布局及透明窗口检查仍由原生冒烟单独执行。合成文字识别通过不代表真实游戏中文卡片或 DPI／多屏识别已经验收。
