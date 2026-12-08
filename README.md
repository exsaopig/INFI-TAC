# INFI-TAC · Infinity N5.3 + ITS Season 18 暗表与实战陪练

[![License: MIT](https://img.shields.io/badge/License-MIT-cyan.svg)](./LICENSE)
[![Latest Release](https://img.shields.io/github/v/release/exsaopig/INFI-TAC?label=Android%20APK)](https://github.com/exsaopig/INFI-TAC/releases/latest)

面向桌面实战的手机端 **Infinity（无限 N5.3 + ITS Season 18: Overheat）** 信息核查、暗表推演与 BYOK DeepSeek Harness（支持 **离线 Android APK** 与 **纯静态 PWA** 双形态）。

核心原则：**不做 AI 宏大战术说教，只把最费脑、最易漏的暗表算账、尉官排查、前布/渗透迷彩穷举与「额外可能性（地雷/诱饵/全息/冒充/隐藏部署/空降）」用确定性 N5.3 单位库秒级算准，决策留给活人。**

---

## 📥 下载与安装

### Android 独立离线版（推荐）
- 前往 [**GitHub Releases**](https://github.com/exsaopig/INFI-TAC/releases/latest) 下载最新的 `INFI-TAC-N5.3.apk` 安装。
- 内置离线 ML Kit 中英文 OCR、PDF 解析、`pdf.js` 以及全阵营 N5.3 + ITS18 数据底座，**断网可独立运行**。
- **内置自动更新提醒（v1.5.0+）**：打开 App 自动检测最新 Release，支持 **国内镜像加速自动切换**、SHA-256 完整性校验与一键覆盖安装（保留本机 API Key 与设置）。

### iPhone / 浏览器 PWA 版
- 将本项目静态部署至 Cloudflare Pages / GitHub Pages / Vercel 后，在 Safari 或 Chrome 中「添加到主屏幕」即可离线使用。

---

## ⚡ 核心能力

1. **多格式军表导入（支持纯离线解析 + DeepSeek 视觉/PDF 精校）**
   - **PDF / 截图直接导入**：内置离线 `pdf.js` + Android 原生 ML Kit OCR；对中文汉化 PDF 使用 **属性指纹 (`MOV|CC|BS|PH|WIP|ARM|BTS|W|S`) + PTS/SWC + 双语术语表** 锁定官方 N5.3 单位。
   - **官方 Army Code**：完整支持 Corvus Belli N5 二进制 Army Code 解码。
   - **文本 / 暗表 / 手打简写**：支持明表、Courtesy List 与随手输入。
2. **零延迟暗表情报面板（无需消耗 API）**
   - 自动估算敌方 **剩余隐藏 PTS / SWC** 与 **战斗组令数缺口**。
   - **尉官排查**：明面候选（0 SWC / 壳子游戏 Shell Game / 预算约束）+ 暗面迷彩/全息尉官 + 指挥预警（Chain of Command / HoloMask / Counterintelligence / NCO）。
   - **己方军表自检**：一键模拟对手视角，检查自己军表的尉官是否容易穿帮。
   - **战中翻牌记录**：翻出迷彩/空降后一键记录，实时扣减对手剩余预算与 AVA。
3. **桌边单手快筛 + DeepSeek Harness 自由提问**
   - 单手点选部署区（`常规DZ` / `前布+4"` / `前布+8"` / `渗透` / `过线渗透` / `空降`）+ 标记类型 + 剪影 + 聚集数量，秒出合法候选、距离边界提醒、额外可能性（Minelayer / Decoy / Holoprojector / Impersonation / HD / AD）与我方反隐工具。
   - 填入个人 **DeepSeek API Key**（仅存手机本地 `localStorage`，直连 `api.deepseek.com`）后解锁口语快问、工具调用闭环与内置红队对抗审查。
4. **内置离线 N5.3 & ITS Season 18 速查**
   - 收录全量 N5.3 可用阵营/分队数据（含 Shadowcrow 补丁）与 **ITS Season 18 (Overheat) 全部 20 个任务**。

---

## 🛠️ 本地开发与构建

### 1. 运行测试与本地预览
```powershell
# 运行全部自动化单元测试
node --test tests/*.test.mjs

# 启动局域网静态服务（手机连同一 Wi-Fi 访问 http://<电脑IP>:8080/）
python -m http.server 8080 --bind 0.0.0.0
```

### 2. 从源码构建 Android APK
需要本地安装 **JDK 17/21** 与 **Android SDK**（`compileSdk 35`）：

```powershell
# 调试/自测签名构建（无需配置私钥）
python scripts/build_apk.py --allow-debug

# 正式发布签名构建：先复制模板并填入自己的签名证书信息
copy android\keystore.properties.example android\keystore.properties
python scripts/build_apk.py
```

### 3. 维护者一键发版（本地打包 + 更新镜像清单 + 发布 GitHub Release）
```powershell
python scripts/release.py 1.5.1 --notes "- 修复 xxx\n- 优化 yyy"
```
脚本会自动同步全部版本号、跑通全量单元测试、使用本地私钥编译并校验 APK、更新供国内 CDN 读取的 `version.json`，并推送 Tag 与创建 GitHub Release。

---

## 📄 开源协议、联系与免责声明

- 本项目源码基于 [**MIT License**](./LICENSE) 开源。
- **作者与联系邮箱**：森田 · `1531349142@qq.com`
- **非官方社区工具声明**：Infinity、Infinity N5、Corvus Belli 及相关单位/规则名称与数据版权归 **Corvus Belli S.L.** 所有。本项目为免费、非商业的桌游社区辅助工具，与 Corvus Belli 无官方隶属关系。
