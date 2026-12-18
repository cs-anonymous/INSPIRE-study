"""Build 5, 8 or 10 second Salamander V3+20200602 SF2 and its stereo FLAC sample stream."""
import struct
import subprocess
import sys
from pathlib import Path
import numpy as np

def build(source, dest, seconds=10):
    assert seconds in (5, 8, 10)
    raw = np.memmap(source, mode='r', dtype='u1')
    start = bytes(raw[:4096]).index(b'smpl') + 8
    fmt = '<20sIIIIIBbHH'
    assert bytes(raw[-44214:-44210]) == b'shdr'
    headers = list(struct.iter_unpack(fmt, raw[-44206:]))
    end = start + struct.unpack_from('<I', raw, start-4)[0]
    assert bytes(raw[end:end+4]) == b'LIST'
    fade = np.linspace(1, 0, 24000)
    count = 0
    with dest.with_suffix('.sf2').open('wb') as bank, dest.with_suffix('.pcm').open('wb') as stream:
        bank.write(raw[:start])
        for i in range(0, 960, 2):
            pair = headers[i:i+2]
            assert [h[-1] for h in pair] == [4, 2]
            channels = []
            for j,h in enumerate(pair):
                a,b = h[1:3]
                assert h[5] == 48000 and h[3:5] == (a+8,b-8)
                x = np.frombuffer(raw,'<i2',min(b-a,48000 * seconds),start+2*a).copy()
                if b-a > len(x):
                    x[-24000:] = np.rint(x[-24000:]*fade)
                    count += 1
                pos = (bank.tell()-start)//2
                headers[i+j] = (h[0],pos,pos+len(x),pos+8,pos+len(x)-8,*h[5:])
                bank.write(x)
                bank.write(bytes(92))
                channels.append(x)
            stream.write(np.stack(channels,axis=1).tobytes())
        delta = bank.tell()-end
        bank.write(raw[end:-44206])
        for h in headers:
            bank.write(struct.pack(fmt,*h))
        for p in (4,start-16,start-4):
            bank.seek(p)
            bank.write(struct.pack('<I',struct.unpack_from('<I',raw,p)[0]+delta))
    print(count//2, 'shortened pairs',flush=True)
    subprocess.run(['ffmpeg','-loglevel','error','-y','-f','s16le','-ar','48000','-ac','2','-i',str(dest.with_suffix('.pcm')),'-compression_level','8',str(dest.with_suffix('.flac'))], check=True)

if __name__ == '__main__':
    build(sys.argv[1],Path(sys.argv[2]), int(sys.argv[3]) if len(sys.argv) > 3 else 10)
