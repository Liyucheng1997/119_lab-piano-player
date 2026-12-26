# 金色大厅

写下今天的心情，Claude 为你写一首钢琴曲，由一双手坐在维也纳金色大厅的三角钢琴前弹给你听。

在线体验：https://piano.liyucheng.me（有账号，记录跟着账号走）

静态版：https://liyucheng1997.github.io/119_lab-piano-player/（没有账号，记录存在浏览器里）

## 怎么玩

- **写一首**：进门就是琴前，谱架上放着一张空白谱纸。写下心情、一件事，或一句没说出口的话，Claude Opus 5.6 把它写成一首原创钢琴独奏曲，附上写给你的话、节目单和逐段赏析。写作时墨点会在纸上一点点长出来。
- **我的曲子**：写好的曲子自动保存在本机浏览器里，封面是曲子自己的墨点谱；可以重听、「改一改」（按你的想法重写成新的一首）、导出 MusicXML、删除。
- **边听边赏**：示范曲自带赏析；其他任何乐谱点「请 Claude 讲讲这首」，读完整份谱后写出随段落切换的讲解，存在本机，不重复花钱。
- **乐谱柜**：69 首钢琴名曲、502 首流行旋律、入门小曲，也可以上传 `.musicxml` / `.mxl`。
- **自己弹**：点 3D 琴键或用电脑键盘弹，演奏者的手会跟过去按。

播放时：空格暂停，点谱纸上的音符从那里开始，点进度条跳转，Esc 回到谱纸。镜头按钮轮换六个机位，默认是「音符落下」：接下来几秒的音符化作金箔光条落向琴键，触键时亮起灯花、扬起金粉（自己弹时，弹出的音会从琴键升上去）；鼠标静止 3.5 秒，界面全部退场，只留赏析。

## Claude 密钥

作曲和赏析从浏览器直接调用 Claude API（官方 `@anthropic-ai/sdk`，经 CDN 加载），没有中间服务器，所以 GitHub Pages 上也能用。密钥由使用者自己在页面右上角填写，只存在本机浏览器里。API 按用量计费，与 claude.ai 会员无关，每次生成后节目单上会显示这次的花费。建议在 [Claude Console](https://platform.claude.com/settings/keys) 给密钥设消费上限。Claude Opus 5.6 要求 30 天的数据保留。

## 账号与部署

设置了 `PUBLIC_URL` 时启用账号系统：游客可以听内置曲目（含 Claude 的三首示范）、自己弹；作曲、赏析、上传乐谱需要登录，并用自己的 Claude 密钥。曲子和赏析存进服务器的 SQLite，换台设备登录也在；密钥从不发给服务器。账号之间互相看不到对方的记录。

推送到 `main` 后，GitHub Actions 自动跑测试并更新服务器（`.github/workflows/deploy.yml`）；升级前自动备份数据库，新版起不来会自动退回旧版。

```bash
bash deploy/push.sh                              # 不经过 GitHub，直接从本机部署（应急用）

# 以下在服务器 /opt/apps/piano 里运行，先 export DATA_DIR=/opt/apps/piano/data
node server/admin.js list                        # 列出账号
node server/admin.js reset 名字                  # 忘记密码：生成临时密码
node server/admin.js delete 名字                 # 删除账号和全部记录
```

服务是 `app-piano`（127.0.0.1:4108），数据在 `data/piano.db`，每天自动备份到 `backups/`，留 14 份。想停止注册，在 `/opt/apps/piano/.env` 加一行 `REGISTRATION=closed` 再重启服务。

## 运行

```bash
node server.js   # http://localhost:5173，本机使用没有账号，记录存在浏览器里
node --test      # 测试
```

运行时零依赖，只需 Node 22.13 以上。three.js、Tone.js、OSMD、Claude SDK、钢琴音色和手部模型走 CDN，需联网。

## 代码结构

```
public/
  index.html, salon.css, app.js   # 界面与流程：谱纸 / 演奏 / 自己弹
  player.js                       # 音色、调度、强弱、踏板
  paper-score.js                  # 排版后把每行谱和光标时间交给 3D 谱纸
  score-writer.js                 # 小型记谱语言 → MusicXML（原创曲与 AI 作曲共用）
  sketch.js, records.js, zh.js    # 墨点谱、我的记录（浏览器或账号）、中文标点
  ai/claude.js                    # 密钥、SDK、错误说明
  ai/compose.js                   # 作曲：提示词、逐小节校验、请模型改错、就地修补
  ai/guide.js                     # 赏析：整份乐谱转文字、提示词、校正
  musicxml-worker.js              # 解析 .mxl / MusicXML：速度表、强弱、踏板、调号、和弦
  hall/                           # 3D：大厅、钢琴、谱纸、双手、指法、机位、漆面倒影、音符落下
  originals/                      # 三首示范曲，由 tools/generate_originals.js 从 tools/originals/ 生成
  guitar.html, guitar.js, guitar3d/  # 古典吉他厅
server.js, server/                # 静态文件与安全策略、账号、记录接口、站长工具
deploy/                           # nginx、systemd、部署脚本
```

**双手**：动作引擎和指法来自 [OpenPiano](https://github.com/qiao/openpiano) 与 [3d-synthesia](https://github.com/AabhasK/3d-synthesia)（MIT），手模是 Blender Studio 的 Hand - Realistic（CC0），按这架琴的尺寸重新标定后打包在 `public/vendor/pianist/`（`node tools/build_pianist.mjs <openpiano> <3d-synthesia>`）。引擎先算手腕走向，再让手指在关节活动范围内够到琴键，所以手型不会变形。3d-synthesia 里用 FürElise 数据训练的动作权重只许非商用，这里没有用。姿态是演奏时间的函数，暂停、跳转、变速都不会错位。

**AI 作曲**：模型用记谱语言逐小节写双手；本地校验每一行的时值、音高和音域，错得多就把错处列出来请它改，剩下的零星问题就地修补，保证交出来的谱子一定能排版、能弹。

## 吉他厅

**吉他谱图片 AI 识谱(可选功能,按需使用)**
- 吉他页「📷 图片识谱(AI)」:上传吉他谱照片(JPG/PNG,可多选,多页谱按文件名 1、2 数字排序合并为一首)
- 架构:AI 只负责"读谱"——各页**并行**调用本机 Claude Code CLI 无头模式(`claude -p`,走订阅无需 API key),从中文弹唱谱(和弦图 + 六线谱 TAB + 简谱 + 歌词)读出每小节的和弦名/简谱/歌词,输出紧凑 JSON;乐谱转换全部由本地确定性代码完成(`tools/jianpu_expander.js`:简谱→吉他品位、时值展开、小节校齐、按和弦生成分解/扫弦伴奏、\capo)
- 保障:流式进度显示、卡死检测(5 分钟无响应中止)、输出膨胀保护、解析失败重试、按图片哈希缓存(`data/guitar-ocr-cache/`,二次加载秒回);完成后可「下载 .gp」导出
- ⚠️ 注意:每次识别会消耗 Claude 订阅额度,且耗时以分钟计;不点「图片识谱」按钮则无任何开销
- 限制:AI 识谱是近似转写(和弦与旋律较准,伴奏为按谱面推断的编配),复杂谱可能有错音

**吉他播放器(已完成)**
- 上传 Guitar Pro 谱(gp3 / gp4 / gp5 / gpx / gp,也兼容 MusicXML / CapXML),alphaTab 自动识别格式
- 六线谱 + 五线谱渲染,播放光标实时跟随,点击谱面任意位置跳转播放
- 内置合成器(SONiVOX SoundFont)演奏,支持多音轨(可选择显示某一音轨,播放为全部音轨)
- 播放 / 暂停 / 停止、速度调节(40%~160%)、进度条点击跳转
- 节拍器、前置数拍、循环播放开关
- 自带 2 首示例(`.gp` 文件由 `tools/generate_guitar_samples.js` 从 alphaTex 生成)+ 2 首内置文本谱

**吉他 · 金色大厅古典吉他独奏会(1.5)**
- 吉他页改为与钢琴同一座 3D 金色大厅(共用 `public/hall/stage.js`):舞台中央一把斜靠在琴架上的古典吉他,旁边是演奏椅、脚踏和谱架
- 古典吉他程序化建模(`public/guitar3d/classical-guitar.js`):650 mm 弦长、真实品位间距的 19 个品丝、云杉面板 + 马赛克音孔花环、玫瑰木背侧板与包边、带系弦块的琴码、开槽式琴头与滚筒弦轴、尼龙/缠弦
- 发声与画面一一对应:哪根弦发声,哪根弦从"按弦品位 → 下弦枕"这段振动并泛金光,按弦处亮起金色指位点,上方浮出音名
- **声音重做**:不再用 alphaTab 自带的通用 MIDI 音色,改为真实吉他录音采样(尼龙弦古典吉他 / 钢弦民谣吉他可切换,`public/guitar/samples/`,来自 tonejs-instruments,CC BY 3.0);同一根弦的新音会截断旧音、其余音自然延音,和弦按弦序错开几毫秒、旋律最高音略突出,再加大厅混响
- alphaTab 改用"外部媒体"模式:只负责六线谱渲染与光标,光标跟着我们的音频时钟走;点击谱面跳转、暂停、停止都正确同步
- **曲库重做**:「琴谱柜」里 24 首古典吉他名曲——爱的罗曼史、阿尔罕布拉宫的回忆、阿德丽塔、阿拉伯风格随想曲、月光(塔雷加改编)、福雷西西里舞曲、巴赫布列舞曲/回旋加沃特/前奏曲、索尔 b 小调练习曲、平安夜等,按入门/进阶/演奏级分类,点卡片即放上谱架自动演奏
  - 来源:Mutopia Project 的刻谱源(公有领域 / CC 授权),`tools/build_guitar_library.js` 把 MIDI 自动编配成六线谱(动态规划分配弦与品位:控制把位跨度与换把距离、低音优先空弦、不切断仍在延音的低音),自动处理弱起小节、八度记谱、Drop D / 开放 G 调弦,并逐音回放比对——24 首全部 0 缺失
  - 转换后的曲谱沿用原授权(多为 CC BY-SA),出处与授权写在 `public/guitar/library/manifest.json`
- 自由弹奏:点 3D 琴弦拨弦(指板上点哪品弹哪品,音孔附近按当前和弦)、按住拖过琴弦扫弦;和弦面板 + 键盘(1~9 选和弦、A~H 拨弦、空格扫弦、J 回扫)
- 仍可上传 Guitar Pro / MusicXML、导出 .gp;图片 AI 识谱入口只在本地服务器下显示

## 曲库

当前已从以下本地库导入外部曲库:

```text
E:\音乐收藏库\04_乐器音乐\钢琴曲乐谱\OpenEWLD
E:\音乐收藏库\04_乐器音乐\钢琴曲乐谱\library
```

重新导入或更新曲库:

```bash
python tools/import_openewld.py "E:\音乐收藏库\04_乐器音乐\钢琴曲乐谱\OpenEWLD" --public-root public
python tools/import_musetrainer.py "E:\音乐收藏库\04_乐器音乐\钢琴曲乐谱\library" --public-root public
```

钢琴名曲的编目（中文名、感觉、作曲家、风格、体裁、快慢、一句听感）写在 `tools/catalog/*.txt`，改完运行 `node tools/build_library.mjs` 生成 `public/library/manifest.json`。其中 `public/classics/` 的 321 首是 Bernd Krueger 制作的演奏数据（[piano-midi.de](http://www.piano-midi.de)，CC BY-SA 3.0 DE，文件未改动，没有谱面），`public/imagined/` 的两首是 Claude 写的仿作（MIT）。

导入结果会分别写入 `public/openewld/manifest.json` 和 `public/musetrainer/manifest.json`,网页启动后会自动读取这些清单。OpenEWLD 的原始 SQLite 数据库也保留在 `public/openewld/OpenEWLD.db`,但浏览器播放使用的是静态 JSON 清单和 `.mxl` 文件。

## 下一步:接入 Audiveris

1. 装 Audiveris(Windows 安装包自带 JRE):https://github.com/Audiveris/audiveris/releases
2. 在 `server.js` 加上传接口 `POST /api/recognize`:
   - 接收图片 → 存临时文件
   - 调用 CLI:`audiveris -batch -export -output <dir> <image>`
   - 产物是 `.mxl`(压缩 MusicXML),用 unzip 取出里面的 `.xml`
   - 返回 MusicXML 文本给前端
3. 前端把「上传图片」的返回结果交给现有的后台解析和乐谱渲染流程即可复用整套播放逻辑。

> 注意:Audiveris 对清晰的印刷谱效果较好,复杂谱/手写谱会有错音,产品应设计成「识别 + 可人工修正」。
