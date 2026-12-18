# INSPIRE 演奏对比与用户评估

## 快速部署

在安装了 Bash、Python 3.10+ 和 venv 的 Linux 服务器上运行以下命令。首次启动需要联网安装 Python 依赖。

```bash
git clone https://github.com/cs-anonymous/INSPIRE-study.git
cd INSPIRE-study
./start.sh
```

脚本自动创建 `.venv`，默认监听 `0.0.0.0:8002`。安装了 tmux 时后台运行，日志写入 `data/server-8002.log`。用 `tmux attach -t inspire-study-8002` 查看会话，按 Ctrl+C 停止服务。未安装 tmux 时在前台运行。使用进程管理器时可显式指定 `./start.sh --foreground`。

可通过 `HOST`、`PORT`、`INSPIRE_STUDY_DATA_DIR` 指定监听地址、端口和持久化目录，首次创建环境时可用 `PYTHON` 选择解释器。启动及重启均保留评分数据。评分入口为 `/case-study.html`。结果页和导出 API 默认没有访问认证，公网部署时请用反向代理限制 `/results.html`、`/api/results`、`/api/export.csv` 和 `/api/export.json` 的访问。

## 研究目标

正式评价包含 6 首作品（PC50 五首，ASAP23 一首），每首 6 段演奏，共 36 段。每段分别评价节奏自然度和表现力。两首练习不计分。全部正式录音各播放一次约需 17 分 16 秒，不含加载、评分和重听时间。

## 选段与指标

为展示 INSPIRE 的优势，先按乐句边界和 Human 约 30 秒（20–40 秒）的时长挑选候选段，再比较五种合成方法。仅保留 INSPIRE 的 tempo r 和 vel r **各自都排前二**的片段。这里的名次只反映选段内的相对表现，不能据此推断在全测试集上的优势。听众评分没有参与筛选。六题版和旧八题版的曲目、区间不同，分析时请按会话的 total_questions 和片段范围区分。

| 曲目 | 小节 | 选择依据 | tempo r（排名） | vel r（排名） | 有效拍数（速度 / 力度） |
|---|---:|---|---:|---:|---:|
| Chopin · Fantaisie-Impromptu | 1–16 | 序奏与第一主题 | 0.7928（1） | 0.7747（1） | 63 / 57 |
| Liszt · Liebesträume No. 3 | 1–13 | 从弱起到开头主题的收束 | 0.5506（2） | 0.5065（1） | 72 / 73 |
| Mozart · Twelve Variations in C, K. 265 | 146–177 | 完整变奏六与变奏七首句 | 0.7218（1） | 0.4878（2） | 62 / 63 |
| Rimsky-Korsakov · Flight of the Bumblebee | 9–54 | 从第 9 小节轻奏主题至第 54 小节声部交接 | 0.1790（2） | 0.5318（1） | 91 / 92 |
| Grieg · Lyric Pieces, Book 3, Op. 43 No. 1, Butterfly | 27–41 | 从 Allegro grazioso 回归到曲终 | 0.7140（1） | 0.7382（1） | 59 / 58 |
| Maurice Ravel · Miroirs, No. 3, Une barque sur l’océan | 1–10 | 开头琶音至双小节线 | 0.1564（2） | 0.7446（1） | 19 / 20 |

在项目目录运行 `python scripts/phrase_metrics.py`（需 NumPy 和 mido）可复算。按片段对齐文件定位音符，并从最终导出的 MIDI 读取起音、核对力度，以当题唯一的 Human 演奏为参照，仅取六个版本都对齐的谱面音符。以片段起点为零，每个四分音符为一拍。同一谱面起点取最早演奏起音，线性插值到整拍边界，不向两端外推。tempo r 是各拍 BPM（60 除以相邻边界间秒数）与 Human 的 Pearson 相关，排除任一版本没有支持或时长非正的拍。vel r 是每拍共同起音的平均 MIDI 力度与 Human 的 Pearson 相关，跳过空拍。按未四舍五入的值分别降序排名。这里的片段指标与全曲页面的多参考指标分开报告。

《野蜂飞舞》从第 17 小节提前到第 9 小节，保留原终点，Human 从 24.8 秒延长至 29.7 秒。原李斯特第 39–51 小节的 tempo r 排第 3，原格里格第 16–26 小节的 vel r 排第 3，因此更换这两段。拉威尔改用开头，舒曼与贝多芬退出正式评价。拉威尔和《野蜂飞舞》的速度相关较低，即使排在前二，也不代表高度相关。

<details>
<summary>展开查看五种方法逐段结果</summary>

| 方法 | 片段 | tempo r | vel r |
|---|---|---:|---:|
| ScorePerformer | PC50 01 | 0.3748 | -0.0116 |
| VirtuosoNet | PC50 01 | 0.3549 | 0.0733 |
| PianoTransformer | PC50 01 | 0.5041 | 0.4968 |
| PianoFlow | PC50 01 | 0.7791 | 0.7584 |
| INSPIRE | PC50 01 | 0.7928 | 0.7747 |
| ScorePerformer | PC50 02 | 0.1652 | 0.0291 |
| VirtuosoNet | PC50 02 | -0.0194 | 0.2377 |
| PianoTransformer | PC50 02 | 0.5276 | 0.2794 |
| PianoFlow | PC50 02 | 0.6269 | 0.3357 |
| INSPIRE | PC50 02 | 0.5506 | 0.5065 |
| ScorePerformer | PC50 14 | -0.1025 | 0.1165 |
| VirtuosoNet | PC50 14 | -0.1956 | 0.4429 |
| PianoTransformer | PC50 14 | 0.3883 | 0.3383 |
| PianoFlow | PC50 14 | 0.4161 | 0.4970 |
| INSPIRE | PC50 14 | 0.7218 | 0.4878 |
| ScorePerformer | PC50 24 | 0.2777 | 0.3043 |
| VirtuosoNet | PC50 24 | -0.0298 | -0.3094 |
| PianoTransformer | PC50 24 | -0.0080 | 0.0426 |
| PianoFlow | PC50 24 | -0.0082 | -0.4683 |
| INSPIRE | PC50 24 | 0.1790 | 0.5318 |
| ScorePerformer | PC50 12 | 0.4005 | 0.2152 |
| VirtuosoNet | PC50 12 | 0.2197 | -0.0958 |
| PianoTransformer | PC50 12 | 0.1292 | 0.3909 |
| PianoFlow | PC50 12 | 0.5777 | 0.6444 |
| INSPIRE | PC50 12 | 0.7140 | 0.7382 |
| ScorePerformer | ASAP23 22 | -0.1327 | 0.2750 |
| VirtuosoNet | ASAP23 22 | 0.4159 | -0.5741 |
| PianoTransformer | ASAP23 22 | 0.0815 | 0.3135 |
| PianoFlow | ASAP23 22 | 0.1087 | 0.2984 |
| INSPIRE | ASAP23 22 | 0.1564 | 0.7446 |

</details>

## 对比方法

每首曲目展示 6 个评分音频：Human、ScorePerformer、VirtuosoNet、PianoTransformer、PianoFlow 和 INSPIRE。音频使用随机生成的编号，例如 A–F；听众在评分过程中看不到方法名称，也不会获知哪个编号对应 Human。完成评分后可告知参与者方法组成。

Score MIDI 作为默认的乐谱参考显示，不进入音频评分。DExter 不纳入本轮评分，以控制每个片段的试听数量。每个片段的起止位置按同一 score beat 范围映射到每种演奏，音频采用同一钢琴音源和响度处理，不做会改变演奏速度的时间拉伸。听众听到的各方法时长会因演奏速度而不同。

## 评分任务

听众逐条试听匿名音频，并对两个维度分别使用 5 级量表评分。量表使用清晰的文字锚点，不显示方法名称。

| 维度 | 1 分 | 3 分 | 5 分 |
| --- | --- | --- | --- |
| 节奏自然度 | 速度或节奏明显生硬、不自然 | 有些自然，也能听到明显不连贯处 | 速度变化自然，节奏处理可信 |
| 表现力 | 力度和乐句处理平淡或不合适 | 有一定表现变化，但不够连贯或明确 | 力度、乐句和发音处理清楚且有说服力 |

本轮不另设整体自然度或偏好排序，以减少每条音频的判断数量。听众可以在试听后直接评分，也可以继续听或重播。每道题记录首播时长、总播放时长、是否听完、重播次数和打开至提交的作答时长。首播时长表示从第一次播放到首次暂停或提交的累计秒数；总播放时长包含重播。暂停期间不计入播放时长。

## 盲听呈现与顺序

每位听众的曲目顺序和同一曲目内的音频顺序均随机化。一个听众对同一曲目听到的所有音频使用相同谱面片段。页面不显示音频来源、文件名或可推断来源的元数据。

所有方法采用相同的片段边界、钢琴音源和响度流程。Human 条件也以 MIDI 演奏数据使用该音源渲染，避免录音音色直接暴露来源。片段边界以共同的乐谱位置为准，不按每个音频单独选取有利的时间范围。

## 参与者与时长

计划招募 30–40 位听众，记录其钢琴学习年限、总体音乐训练经历和自评熟悉程度。参与者覆盖不同音乐背景，不要求达到专业演奏水平。正式招募前可用少量参与者检查评分说明、音量和任务时长。

正式部分共 6 道题，每题包含 6 条评分音频。选段主要以 Human 的 20–40 秒乐句为准，允许根据乐句完整性调整。对应的其他方法通过对齐映射到同一谱面范围，少数片段会明显更长或更短。听众可以试听后直接提交，不要求听完整段。实际完整作答时长以页面记录为准，不用估算值代替。

每位参与者记录整场问卷的开始时间、完成时间、总用时，以及离开和返回页面的时间。每道题汇总六段音频的播放时间和片段时长，保存题目显示和提交时间以及各方法的两项评分。整场有效作答时长可结合页面可见事件，区分墙钟时长和离开页面的时间。浏览器页面关闭或网络中断时保留已提交题目，并在 JSON 会话事件中记录中断。

### 片段试听定位

小节序号以全曲谱面为准，表中末小节包含在试听片段内。每道题独立排版选定的小节，并从同一谱面范围导出六条 MIDI，统一用浏览器钢琴音源播放。片段保留各自源文件的演奏时序，评分页没有额外做 score-span 时间缩放。全曲指标计算时会把预测和 Human 参考的起音跨度统一缩放到 Score MIDI 的起音跨度。

| 曲目 | 小节 | 原始 Score MIDI 拍范围 | Human 原文件位置与片段时长 | 六种 MIDI 时长范围 |
| --- | ---: | ---: | ---: | ---: |
| PC50 01 Chopin | 1–16 | 0–64 | 0.00–26.43 秒（片段 26.4 秒） | 23.0–27.5 秒 |
| PC50 02 Liszt | 1–13 | 5–78 | 4.46–38.55 秒（片段 34.1 秒） | 19.7–51.5 秒 |
| PC50 14 Mozart | 146–177 | 288–352 | 132.54–161.04 秒（片段 28.5 秒） | 15.2–31.4 秒 |
| PC50 24 Rimsky-Korsakov | 9–54 | 16–108 | 4.18–33.85 秒（片段 29.7 秒） | 26.3–50.5 秒 |
| PC50 12 Grieg | 27–41 | 128–188 | 74.56–111.72 秒（片段 37.2 秒） | 20.6–48.2 秒 |
| ASAP23 22 Maurice Ravel | 1–10 | 0–20 | 0.52–26.92 秒（片段 26.4 秒） | 6.1–29.8 秒 |

## 记录与分析

每道题保存一条记录，包括参与者编号、题号、曲目、片段范围、六种方法的十二个评分以及该题汇总时长。

分别对节奏自然度和表现力进行方法间比较。报告各方法的均值、中位数、参与者层面的 95% bootstrap 置信区间，以及逐曲结果。重复测量的总体差异使用 Friedman 检验，事后配对比较使用 Wilcoxon signed-rank 检验并进行 Holm 校正。音乐训练背景分组分析作为探索结果单独标注。

每首曲目每种方法只使用一个预先固定的生成样本，因此听测结果也会受到该次生成样本影响。样本应在试听前确定，不根据听测者的评分挑选或替换。结果用于补充客观指标与案例展示，不单独作为普遍感知优势的证据。

## 页面与素材

- `test.html` 是完整对比页面，提供 PC50 和 ASAP23 的全曲列表、指标、乐谱和 8 种方法的试听。
- `case-study.html` 先展示研究说明并收集参与者的钢琴演奏熟悉度，再提供 Chopin Scherzo No. 2 和 Glinka The Lark 两个评分示例。示例与正式评价共用乐谱查看器，音符高亮和播放光标随试听进度同步。正式评价包含六道题，每题对应一首作品和六段匿名音频。六段音频的十二项星级评分暂存在浏览器中，点击“下一题”时整题一次提交。正式乐谱显示试听片段对应的小节。
- `results.html` 显示服务器收到的会话与逐题评分，提供 CSV 和 JSON 下载。
- 页面使用 FastAPI 提供同源 API。会话和评分保存在 SQLite 数据库 `data/responses.sqlite3`，由 `INSPIRE_STUDY_DATA_DIR` 环境变量指定的目录持久化。只有至少完成一道题的会话会写入数据库。每道评分在提交时立即写入数据库，重复提交相同参与者和题号时更新原记录。
- 页面地址为 `/test.html`、`/case-study.html` 和 `/results.html`。在本目录运行 `./start.sh`，然后访问 `http://<服务器地址>:8002/`。SQLite 数据库保存在 `data/responses.sqlite3`，部署时应将 `data/` 放在可持久化、当前服务用户可写的目录。
- `server.py` 实现页面路由、评分 API、SQLite 存储和 CSV/JSON 导出。
- `study-data.json` 保存逐曲与汇总指标，以及对应乐谱、MIDI、音频和对齐文件的路径。
- `PC50/` 与 `ASAP23/` 保存全曲乐谱、MIDI 和播放对齐 sidecar。
- `case-study/cases.json` 保存评分曲目、固定谱面范围、匿名 MIDI 文件名及方法映射。
- `scripts/prepare_case_study_clips.py` 用于重建旧版 MP3 试听片段，需要系统安装 FFmpeg。
- `scripts/prepare_alignments.py` 用于生成播放对齐 sidecar。两个页面共用 `scoreViewer.js` 渲染乐谱与跟随播放高亮，并共用 `performanceTimeline.js` 和 `scoreNoteAlignment.js` 计算对齐。
- `assets/audio/` 保存浏览器 MIDI 合成器和 SoundFont。`vendor/verovio/` 保存 Humdrum 乐谱渲染所需的 Verovio WebAssembly 文件。
- `case-study/listening-examples/` 保存由对应 MusicXML 片段转换而来的 Chopin 和 Glinka `.krn` 乐谱及示例音频。
- `assets/inspire-mark.svg` 是页面标题栏和浏览器标签使用的 INSPIRE 图标。
- `backup/` 保存旧的三样本音频和 MIDI 资源，不作为本案例评分素材。

评估结果页只显示简要记录列表，完整数据可下载为 CSV 或 JSON。备份数据库时建议使用 SQLite 的在线备份接口，或先停止服务后复制 `data/responses.sqlite3`。

第三方组件和音源许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 网页钢琴音源

完整对比、练习和正式评估统一使用 Salamander Grand Piano V3。浏览器后台加载约 63 MB 的 FLAC 音源，支持 Cache Storage 时复用已下载的分片。播放时按当前 MIDI 选择采样并重建 SF2。保留 16 层力度和立体声，前 2 秒使用 48 kHz，随后用 100 ms 交叉淡化过渡到 24 kHz，单音最长 5 秒。出处与许可见 THIRD_PARTY_NOTICES.md。

重新生成需要 FreePats V3+20200602 SF2、Python、NumPy、SciPy 和 FFmpeg。

```sh
python tools/salamander_b.py /path/to/SalamanderGrandPiano-V3+20200602.sf2 /tmp/five 5
python tools/pack_piano.py /tmp/five.sf2 /tmp/standard --mixed
python tools/bundle_piano.py /tmp/standard/layout.bin /tmp/standard assets/audio/standard-v1 --mixed
```
