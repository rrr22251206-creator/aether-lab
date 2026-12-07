# AetherLab — Interactive 2D Physics & PDE Sandbox

<p align="center">
  <strong>实时 2D 流体动力学 · Barnes-Hut N 体引力 · 粒子生命演化 · 波动干涉实验室</strong>
</p>

<p align="center">
  <a href="https://rrr22251206-creator.github.io/aether-lab/"><strong>🚀 Live Demo (GitHub Pages)</strong></a>
  &nbsp;·&nbsp;
  Zero Runtime Dependencies · Pure TypeScript + Typed Arrays + HTML5 Canvas + WebAudio
</p>

---

## ✨ Highlights 核心亮点

**AetherLab** 是一个零第三方运行时依赖的实时 2D 物理与偏微分方程（PDE）交互沙盒，使用 TypeScript 与 Structure-of-Arrays（SoA）类型化数组编写，力求在浏览器中达到丝滑 60 FPS 与工程级数值稳定性：

1. **流体动力学（Navier-Stokes Eulerian Solver）**
   - 基于 Jos Stam *Stable Fluids* 算法实现 2D 不可压缩 Navier-Stokes 求解器：半拉格朗日回溯平流（Semi-Lagrangian Advection）+ 高斯-赛德尔压力投影（强制散度 $\nabla \cdot \mathbf{u} = 0$）+ **Fedkiw 涡度增强（Vorticity Confinement）**。
   - 支持自由手绘**实体障碍墙**实时观察**卡门涡街（von Kármán Vortex Street）**，以及按 `D` 开启实时速度矢量场透视。
2. **N 体天体引力（Barnes-Hut $O(N \log N)$ + Velocity Verlet）**
   - 自研 **Barnes-Hut 四叉树**将星体引力计算从 $O(N^2)$ 降至 $O(N \log N)$，搭配**辛积分 Velocity Verlet** 保持长期轨道能量与角动量守恒。
   - 内置**双螺旋星系碰撞、双恒星系统、开普勒星盘、星团坍缩**预设；支持鼠标拖拽**引力弹弓发射恒星**与放置超大质量黑洞；按 `D` 可实时透视动态剖分的四叉树网格！
3. **粒子生命 / 人工化学（Particle Life + Zero-Alloc Spatial Hash）**
   - 基于无 GC 侵入式链表实现的**二维空间哈希网格（Spatial Hash Grid）**，$O(N)$ 邻域查询驱动 1,400–2,200 粒子实时演化。
   - 面板内置 **6×6 物种作用力矩阵编辑器**，点击任意格子实时改写物种间吸引/排斥法则，见证滑翔机、细胞膜与捕食漩涡的涌现。
4. **波动与干涉水槽（2D Shallow-Water Wave PDE）**
   - 采用 **9 点各向同性拉普拉斯算子**求解二维波动方程 $\frac{\partial^2 u}{\partial t^2} = c^2 \nabla^2 u - \gamma \frac{\partial u}{\partial t}$，消除传统五点差分网格的方形各向异性畸变。
   - 内置**杨氏双缝干涉、相干波源、椭圆聚波反射腔、雨落微澜**预设，支持手绘反射挡板。
5. **现代交互体验与工程细节**
   - 4 套科学可视化配色方案（霓虹等离子、深海荧光、日冕耀斑、鎏金玄墨）+ 实时 FPS / 步长耗时折线遥测卡片。
   - 零外部音频资源的 **WebAudio 程序化五声音阶合成器**（声场随模拟动能动态调制）。
   - 一键导出高清 PNG 快照、全键盘快捷键、Vitest 数值物理单元测试 + GitHub Actions 自动构建部署 GitHub Pages。

---

## 🏗️ Architecture 架构概览

```text
aether-lab/
├── src/
│   ├── math/
│   │   ├── quadtree.ts           # Barnes-Hut 2D 四叉树 O(N log N) 引力近似
│   │   └── spatialHash.ts        # 零分配扁平 Int32Array 空间哈希网格
│   ├── engines/
│   │   ├── fluidEngine.ts        # Navier-Stokes 流体求解器 + 涡度增强 + 障碍物
│   │   ├── gravityEngine.ts      # Velocity Verlet 辛积分 N 体引力引擎
│   │   ├── particleLifeEngine.ts # 6 物种非对称人工化学涌现引擎
│   │   └── waveEngine.ts         # 9 点各向同性 2D 波动方程 PDE 求解器
│   ├── audio/
│   │   └── ambientSynth.ts       # WebAudio 五声音阶环境交互合成器
│   ├── ui/
│   │   ├── palettes.ts           # 4 套渐变色板与 256 级快速查找表 (LUT)
│   │   └── telemetry.ts          # 实时帧耗时 Sparkline 折线图
│   ├── styles/main.css           # 深色毛玻璃 Studio HUD 样式
│   ├── types.ts                  # 统一引擎接口与参数元数据类型
│   └── main.ts                   # 主循环、HiDPI 画布、键鼠交互与控制面板
├── tests/
│   └── physics.test.ts           # Vitest 物理守恒性、散度与算法精度测试
└── .github/workflows/deploy.yml  # CI 类型检查 + 单元测试 + GitHub Pages 自动部署
```

---

## ⌨️ Keyboard Shortcuts 快捷键

| 按键 | 功能 |
| :--- | :--- |
| `1` / `2` / `3` / `4` | 切换 流体动力学 / N 体引力 / 粒子生命 / 波纹干涉 |
| `Space` | 暂停 / 继续物理模拟 |
| `D` | 开启 / 关闭底层算法透视（速度场 / Barnes-Hut 四叉树 / 空间哈希网格 / 波节线） |
| `R` | 重置当前预设场景 |
| `C` | 清空画布 |
| `M` | 开启 / 关闭 WebAudio 交互合成音 |
| `S` | 导出当前画布为高清 PNG 图片 |
| `H` | 隐藏 / 显示全部 UI（沉浸式全屏展示） |

---

## 🚀 Quick Start 本地运行

环境要求：Node.js 18+

```bash
# 1. 安装依赖
npm install

# 2. 启动开发服务器
npm run dev

# 3. 运行类型检查与物理单元测试
npm run typecheck
npm test

# 4. 生产构建
npm run build
```

---

## 📄 License

[MIT](./LICENSE) © 2026 [rrr22251206-creator](https://github.com/rrr22251206-creator)
