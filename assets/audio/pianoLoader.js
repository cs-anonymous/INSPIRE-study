let current
let dialog
let base
let quality = 'standard'
const preference = 'scoreviewer.pianoQuality'
const english = () => document.documentElement.lang.startsWith('en')

export function initPiano(url, selectable = false) {
  if (current) return
  base = url
  if (selectable) {
    try { if (localStorage.getItem(preference) === 'high') quality = 'high' } catch {}
  }
  start()
}

export function pianoQuality() { return quality }

export function setPianoQuality(next) {
  if (!['standard','high'].includes(next) || quality === next) return
  quality = next
  try { localStorage.setItem(preference, quality) } catch {}
  current?.controller.abort()
  dialog?.close()
  start()
  window.dispatchEvent(new Event('pianoqualitychange'))
}

function update() {
  if (!dialog?.open) return
  const { loaded, total, failed, ready } = current
  if (ready) return dialog.close()
  const en = english()
  dialog.querySelector('strong').textContent = failed
    ? (en ? 'Could not load the piano' : '音源加载失败，请检查网络')
    : (en ? 'Loading piano, please wait…' : '正在加载音源，请稍后…')
  const ratio = total ? Math.min(0.999, loaded / total) : 0
  dialog.querySelector('progress').value = ratio
  dialog.querySelector('p').textContent = total
    ? Math.floor(100 * ratio) + '% · ' + (loaded/1e6).toFixed(1) + ' / ' + (total/1e6).toFixed(1) + ' MB'
    : 'Salamander Grand Piano'
  dialog.querySelector('button').hidden = !failed
}

function show() {
  if (!dialog) {
    dialog = document.createElement('dialog')
    dialog.setAttribute('aria-labelledby','piano-message')
    dialog.style.cssText = 'width:min(360px,88vw);padding:24px;border:0;border-radius:18px;background:#fff;color:#182737;box-shadow:0 15px 60px #10233b38;text-align:center;font:16px/1.5 system-ui'
    dialog.innerHTML = '<strong id="piano-message" role="status"></strong><progress aria-labelledby="piano-message" style="display:block;width:100%;accent-color:#246ab7;margin:18px 0 6px"></progress><p style="margin:0 0 18px;color:#506477;font-size:14px"></p><button type="button"></button> <button type="button"></button>'
    document.body.append(dialog)
  }
  const [retry, cancel] = dialog.querySelectorAll('button')
  for (const button of [retry,cancel]) button.style.cssText = 'border:0;border-radius:8px;background:#e7eff9;color:#1d548a;padding:8px 16px;cursor:pointer'
  retry.textContent = english() ? 'Retry' : '重试'
  cancel.textContent = english() ? 'Cancel playback' : '取消播放'
  retry.onclick = start
  cancel.onclick = () => dialog.close()
  if (!dialog.open) dialog.showModal()
  update()
}

async function download(state) {
  const root = new URL(state.quality + '-v1/',base)
  const signal = state.controller.signal
  const response = await fetch(new URL('index.json',root),{signal})
  if (!response.ok) throw Error('Piano index unavailable')
  const chunks = await response.json()
  state.total = chunks.reduce((sum,c) => sum+c.size,0)
  const cache = await window.caches?.open('salamander-v1').catch(() => null)
  const queue = chunks.map((chunk,i) => ({...chunk,i}))
  async function worker() {
    while (queue.length) {
      signal.throwIfAborted()
      const {i,name,size,lengths} = queue.shift()
      const url = new URL(name,root)
      const hit = await cache?.match(url).catch(() => null)
      const res = hit || await fetch(url,{signal})
      if (!res.ok) throw Error('Piano download failed')
      const block = new Uint8Array(size)
      const reader = res.body.getReader()
      let pos = 0
      for (;;) {
        const {done,value} = await reader.read()
        if (done) break
        block.set(value,pos)
        pos += value.length
        state.loaded += value.length
        if (current === state) update()
      }
      if (pos !== size || String.fromCharCode(...block.subarray(0,4)) !== (i ? 'fLaC' : 'RIFF')) {
        await cache?.delete(url)
        throw Error('Incomplete piano data')
      }
      if (cache && !hit) await cache.put(url,new Response(block)).catch(() => {})
      let offset = 0
      state.parts[i] = lengths.map(length => {
        const part = block.subarray(offset,offset+length)
        offset += length
        return part
      })
    }
  }
  await Promise.all(Array.from({length:3},worker))
  state.files = state.parts.flat()
  state.ready = true
}

function start() {
  const state = current = {controller:new AbortController(),quality,parts:[],loaded:0,total:0}
  update()
  download(state).catch(error => {
    if (state !== current) return
    state.failed = true
    state.controller.abort()
    console.warn('Salamander',error)
  }).finally(() => { if (state === current) update() })
}

export async function waitForPiano(signal) {
  signal?.throwIfAborted()
  if (!current.ready) {
    show()
    await new Promise(resolve => {
      const close = () => dialog.close()
      signal?.addEventListener('abort',close,{once:true})
      dialog.addEventListener('close',() => {
        signal?.removeEventListener('abort',close)
        resolve()
      },{once:true})
    })
    signal?.throwIfAborted()
    if (!current.ready) throw new DOMException('Playback cancelled','AbortError')
  }
  return current
}
