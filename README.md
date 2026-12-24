# INSPIRE · Piano performance comparison

[Comparison](https://cs-anonymous.github.io/INSPIRE-study/) · [Listening test](https://cs-anonymous.github.io/INSPIRE-study/case-study.html)

This branch contains the static GitHub Pages site. English is the default. Choose 中文 in either header to switch both pages to Chinese. The browser remembers the language preference.

* **Comparison** offers 50 PC50 and 23 ASAP23 works with synchronized notation, eight versions per work, and six objective metrics. Select a work and use the playback controls beside each version.
* **Listening test** provides two practice excerpts followed by six randomized questions. Rate all six clips for rhythm and expression in each question. After the last question, the page reveals the identities, your averages and a breakdown by excerpt. Your ratings stay in page memory. Reloading clears them. There is no submission endpoint or shared results page.

The browser loads scores, MIDI files and piano samples as static assets. The first visit downloads approximately 63 MB of piano samples. Browsers with Cache Storage can reuse them. See [third-party notices](THIRD_PARTY_NOTICES.md).

## Hosting

In GitHub Settings → Pages, select **Deploy from a branch**, **gh-pages**, **/ (root)** and save. No build step or application server is required. For a local preview run `python3 -m http.server 8080 --bind 127.0.0.1` from this branch and open http://127.0.0.1:8080/.

## 中文说明

本站默认英文，点击右上角的“中文”即可切换语言。完整对比页可浏览 73 首作品的谱面和不同演奏。匿名听评包括两个示例与六道题。完成后可查看个人均分、逐曲评分与演奏来源。评分仅保留在当前页面，刷新后清除。网站不会上传评分。
