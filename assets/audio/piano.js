import { waitForPiano } from './pianoLoader.js?v=standard-1'

// Blend phase-aligned signals with complementary weights across 2.0–2.1 seconds.
const blend = Float64Array.from({length:4800}, (_,i) => (1-Math.cos(Math.PI*i/4799))/2)
export async function pianoBank(notes, base, signal) {
  const {files,quality} = await waitForPiano(signal)
  const mixed = quality === 'standard'
  const layout = files[0].slice().buffer
  const view = new DataView(layout)
  const u32 = p => view.getUint32(p,true)
  const u16 = p => view.getUint16(p,true)
  const set = (p,v) => view.setUint32(p,v,true)
  const smpl = 12 + 8 + u32(16) + 20
  const offsets = {}
  for (let p = smpl + 12; p < layout.byteLength; p += 8 + u32(p+4)) {
    offsets[String.fromCharCode(...new Uint8Array(layout,p,4))] = p+8
  }
  const {ibag,igen,shdr} = offsets
  if (!shdr || !igen || !ibag) throw Error('Invalid piano layout')
  const keys = new Uint8Array(128*128)
  for (const {pitch,velocity} of notes) keys[pitch*128+velocity] = 1
  const used = new Set()
  for (let i=0; i<u32(ibag-4)/4-1; i++) {
    const zone = {}
    for(let j=u16(ibag+i*4); j<u16(ibag+i*4+4); j++) {
      const p=igen+4*j
      zone[u16(p)] = u16(p+2)
    }
    for(let k=zone[43]&255; k<=zone[43]>>8; k++)
      for(let v=zone[44]&255; v<=zone[44]>>8; v++)
        if(keys[k*128+v]) used.add(zone[53]>>1)
  }
  const samples = []
  let frames=0
  for(let id=0; id<u32(shdr-4)/46-1; id++) {
    const p=shdr+46*id+20
    const n=used.has(id>>1) ? u32(p+4)-u32(p) : 64
    samples.push({start:frames,n})
    set(p,frames)
    set(p+4,frames+n)
    set(p+8,frames+8)
    set(p+12,frames+n-8)
    frames+=n+46
  }
  set(4,layout.byteLength+frames*2-8)
  set(smpl-16,frames*2+12)
  set(smpl-4,frames*2)
  const bank=new Uint8Array(layout.byteLength+frames*2)
  bank.set(new Uint8Array(layout,0,smpl))
  bank.set(new Uint8Array(layout,smpl),smpl+frames*2)
  const pcm=new Int16Array(bank.buffer,smpl,frames)
  const decoder=new OfflineAudioContext(2,1,48000)
  const queue=[...used]
  async function decode() {
    while(queue.length) {
      const id=queue.pop()
      signal?.throwIfAborted()
      const index = 1 + id*(mixed ? 2 : 1)
      const audio = await decoder.decodeAudioData(files[index].slice().buffer)
      const tail = mixed ? await decoder.decodeAudioData(files[index+1].slice().buffer) : null
      for(let c=0;c<2;c++) {
        const {start,n}=samples[id*2+c]
        const data=audio.getChannelData(c)
        const end = tail?.getChannelData(c)
        if (mixed ? data.length !== 100800 || Math.abs(end.length+96000-n)>1 : data.length!==n)
          throw Error('Invalid piano sample length')
        for (let i=0;i<n;i++) {
          let x = data[i]
          if (mixed && i>=96000) {
            const j = i-96000
            x = j<blend.length ? x*(1-blend[j])+end[j]*blend[j] : end[j]
          }
          pcm[start+i]=Math.max(-32768,Math.min(32767,Math.round(x*32768)))
        }
      }
    }
  }
  await Promise.all(Array.from({length:6},decode))
  return bank.buffer
}
