from pathlib import Path
from datetime import datetime
import sys,shutil
pkg=Path(__file__).resolve().parent
root=pkg.parent
def stop(msg):sys.exit(msg)
def norm(b):return b.replace(b'\r\n',b'\n')
paths=[f.relative_to(pkg/'files') for f in (pkg/'files').rglob('*') if f.is_file() and f.suffix in ('.jpg','.tsx','.ts','.css','.py')]
if len(paths)!=20:stop('Extract the full package first.')
changes={}
for path in paths:
    dest=root/path
    if dest.resolve()!=dest or dest.is_symlink():stop('Unsafe path: '+str(path))
    value=(pkg/'files'/path).read_bytes()
    orig=pkg/'base'/path
    before=dest.read_bytes() if dest.exists() else None
    if before==value:continue
    if orig.exists():
        if before is None:stop('Install over Admin107. Missing: '+str(path))
        if norm(before)==norm(value):continue
        if norm(before)!=norm(orig.read_bytes()):
            stop('Local modifications detected. Nothing written. Compare with files/: '+str(path))
        value=norm(value).replace(b'\n',b'\r\n' if b'\r\n' in before else b'\n')
    elif before is not None:stop('Existing file differs. Nothing written: '+str(path))
    changes[dest]=(before,value)
if not changes:print('Already installed.');stop(0)
if '--check' in sys.argv:
    print('Ready:',len(changes));sys.exit(0)
backup=pkg/('backup-'+datetime.now().strftime('%Y%m%d-%H%M%S%f'))
backup.mkdir()
for dest,(before,_) in changes.items():
    if before is not None:
        out=backup/dest.relative_to(root)
        out.parent.mkdir(parents=True,exist_ok=True)
        shutil.copy2(dest,out)
done=[]
try:
    for dest,(before,value) in changes.items():
        dest.parent.mkdir(parents=True,exist_ok=True)
        if (dest.read_bytes() if dest.exists() else None)!=before:stop('File changed: '+str(dest))
        done.append(dest)
        dest.write_bytes(value)
except BaseException:
    for dest in reversed(done):
        before=changes[dest][0]
        if before is None:dest.unlink(missing_ok=True)
        else:dest.write_bytes(before)
    raise
print('Installed',len(done),'files. Backup:',backup)
