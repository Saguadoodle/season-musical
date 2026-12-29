# 上海电力大学 · 校四季音乐剧团数字矩阵（Season Musical）

统一收纳校四季音乐剧团官网与历届展演电子场刊、年度音乐报告的单仓多项目（Monorepo）仓库。

## 项目目录与线上域名

| 子项目路径 | 项目名称 | 线上域名 |
| --- | --- | --- |
| `apps/portal` | 校四季音乐剧团官网（规划中） | `https://season-musical.com.cn` |
| `apps/second-life-theatre` | 《第二人生剧场》音乐剧专场电子场刊（2026.12.24） | `https://musical.season-musical.com.cn` |
| `apps/weightless-soundwave-paradise` | 《声浪失重乐园》流行唱组电子场刊（2026.12.17） | `https://pop.season-musical.com.cn` |
| `apps/2026-annual-report` | 2026 年度音乐报告（无水印独立版） | `https://2026report.season-musical.com.cn` |

## 部署说明

各子项目均通过腾讯云 EdgeOne Makers 独立部署，共用本仓库并在各自构建设置中指定对应根目录（Root Directory）。
