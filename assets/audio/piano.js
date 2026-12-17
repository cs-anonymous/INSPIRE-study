// Rebuild a sparse SF2 for FluidSynth using only the required note/velocity pairs.
export async function pianoBank(notes, base, signal) {
  async function read(file) {
    const response = await fetch(new URL('piano/' + file, base), {signal})
    if (!response.ok) throw Error('Cannot load Salamander ' + file)
    return response.arrayBuffer()
  }
  const layout = await read('layout.bin')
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
      const audio=await decoder.decodeAudioData(await read(id+'.flac'))
      for(let c=0;c<2;c++) {
        const {start,n}=samples[id*2+c]
        const data=audio.getChannelData(c)
        if(data.length!==n) throw Error('Invalid piano sample length')
        for(let i=0;i<n;i++) pcm[start+i]=Math.min(32767,Math.round(data[i]*32768))
      }
    }
  }
  await Promise.all(Array.from({length:6},decode))
  return bank.buffer
}
