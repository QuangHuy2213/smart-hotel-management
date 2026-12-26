"""Install targeted changes only. Run from project root with python V3Admin/install.py"""
from pathlib import Path
from datetime import datetime
import difflib,sys
base=Path(__file__).resolve().parent
root=base.parent
if not all((root/n).is_dir() for n in ['hotel-ml','hotel-backend','hotel-frontend']):
    sys.exit('Place V3Admin directly beside hotel-ml, hotel-frontend and hotel-backend.')
plan={}
for src in (base/'files').rglob('*'):
    if not src.is_file() or src.suffix not in ('.tsx','.ts','.css','.py'):continue
    rel=src.relative_to(base/'files')
    dst=root/rel
    old=base/'original'/rel
    if not dst.resolve().is_relative_to(root) or dst.is_symlink():sys.exit('Unsafe destination: '+str(rel))
    new=src.read_text(encoding='utf-8')
    if dst.exists() and dst.read_text(encoding='utf-8')==new:continue
    if not old.exists():
        if dst.exists():sys.exit('Existing custom file: '+str(rel))
        plan[dst]=src.read_bytes()
        continue
    raw=dst.read_bytes()
    actual=dst.read_text(encoding='utf-8')
    original=old.read_text(encoding='utf-8')
    if actual!=original:
        if rel.name=='cloud_service.py':
            if '/demo-v3' in actual or 'def demo_v3(' in actual:sys.exit('Check existing /demo-v3 in cloud_service.py')
            new=actual.rstrip()+'\n\n'+new[new.index('# Separate from /jobs.'):]
        elif rel.name=='ml-dashboard.controller.ts':
            if "simulateV3(" in actual or '@Roles(UserRole.ADMIN)' not in actual or '@UseGuards(JwtAuthGuard, RolesGuard)' not in actual or actual.count("  @Get('management')")!=1:sys.exit('Check controller version.')
            new=new.splitlines()[0]+'\n'+actual.replace("  @Get('management')",new[new.index("  @Post('demo-v3')"):new.index("  @Get('management')")]+"  @Get('management')")
        else:
            if 'MlDemoV3' in actual:sys.exit('Check previous demo installation.')
            lines=original.splitlines(True);patched=new.splitlines(True)
            for tag,a,b,c,d in difflib.SequenceMatcher(None,lines,patched,autojunk=False).get_opcodes():
                if tag=='equal':continue
                before=''.join(lines[a:b]);after=''.join(patched[c:d])
                if not before and a==0:actual=after+actual;continue
                if not before:before=lines[a];after+=before
                if actual.count(before)!=1:sys.exit('Dashboard version mismatch. No changes written.')
                actual=actual.replace(before,after,1)
            new=actual
    plan[dst]=new.replace('\n','\r\n' if b'\r\n' in raw else '\n').encode()
if not plan:print('Already installed.');sys.exit(0)
backup=base/('backup-'+datetime.now().strftime('%Y%m%d-%H%M%S%f'))
for dst in plan:
    if dst.exists():
        path=backup/dst.relative_to(root);path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(dst.read_bytes())
for dst,content in plan.items():
    print(dst.relative_to(root));dst.write_bytes(content)
print('Installed. Existing files backed up in',backup)
