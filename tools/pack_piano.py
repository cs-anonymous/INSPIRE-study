"""Pack the 48 kHz five- or eight-second SF2 into individually addressable stereo FLAC pairs."""
import struct, subprocess, sys
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import numpy as np

def pack(path, dest, mixed=False):
    raw = np.memmap(path, mode='r', dtype='u1')
    start = bytes(raw[:4096]).index(b'smpl') + 8
    end = start + struct.unpack_from('<I', raw, start-4)[0]
    headers = list(struct.iter_unpack('<20sIIIIIBbHH',raw[-44206:]))[:-1]
    assert len(headers)==960 and bytes(raw[end:end+4])==b'LIST'
    dest.mkdir(exist_ok=True,parents=True)
    (dest/'layout.bin').write_bytes(bytes(raw[:start])+bytes(raw[end:]))
    def encode(i):
        pair = headers[2*i:2*i+2]
        assert [h[-1] for h in pair]==[4,2]
        assert all(h[5]==48000 and h[2]-h[1]<=384000 for h in pair)
        pcm = np.stack([np.frombuffer(raw,'<i2',h[2]-h[1],start+h[1]*2) for h in pair],axis=1)
        if mixed:
            from scipy.signal import resample_poly
            assert 100800 <= len(pcm) <= 240000
            tail = resample_poly(pcm[96000:].astype(float),1,2,axis=0)
            parts = [('-0',48000,pcm[:100800]),('-1',24000,np.clip(np.rint(tail),-32768,32767).astype('<i2'))]
        else:
            parts = [('',48000,pcm)]
        for suffix, rate, samples in parts:
            subprocess.run(['ffmpeg','-loglevel','error','-y','-f','s16le','-ar',str(rate),'-ac','2','-i','-',
                            '-compression_level','8','-metadata_header_padding','0',str(dest/f'{i}{suffix}.flac')],
                           input=samples.tobytes(),check=True)
    with ThreadPoolExecutor(6) as pool:
        list(pool.map(encode,range(480)))
if __name__=='__main__':
    pack(sys.argv[1],Path(sys.argv[2]), '--mixed' in sys.argv)
