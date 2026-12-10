"""Build the Windows DSH bundle from the same agent sources as the Mac release."""
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'agent-plugin'
WINDOWS = ROOT / 'windows'


def digest(data):
    return hashlib.sha256(data).hexdigest()


def windows_text(text, *, bom=False):
    return text.replace('\r\n', '\n').replace('\n', '\r\n').encode('utf-8-sig' if bom else 'utf-8')


def build():
    manifest = json.loads((SOURCE / 'package.json').read_text(encoding='utf-8'))
    version = manifest['version']
    archive = f'colinap-dsh-scene-flow-agent-{version}.tgz'
    title = f'流程梳理智能体-Windows-x64-{version}'
    output = ROOT / 'release' / version / 'windows'
    output.mkdir(parents=True, exist_ok=True)
    subprocess.run(['node', str(SOURCE / 'scripts/build-client.mjs'), '--check'], check=True)
    guide = (WINDOWS / '使用说明.txt').read_text(encoding='utf-8').replace('@ARCHIVE@', archive).replace('@VERSION@', version)
    with TemporaryDirectory(dir=output) as folder:
        stage = Path(folder)
        package = stage / 'package'
        for pattern in manifest['files']:
            for src in SOURCE.glob(pattern):
                dst = package / src.relative_to(SOURCE)
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(src, dst)
        shutil.copyfile(WINDOWS / 'pdf-renderer.mjs', package / 'server/pdf-renderer.mjs')
        shutil.copytree(WINDOWS / 'pdf-runtime', package / 'server/pdf-runtime')
        manifest['dsh']['bundle']['platforms'] = ['win32']
        manifest['files'].append('server/pdf-runtime/*')
        (package / 'package.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        (package / 'README.md').write_text(guide, encoding='utf-8')

        npm = shutil.which('npm.cmd' if os.name == 'nt' else 'npm')
        subprocess.run([npm, 'pack', '--silent', '--offline', '--ignore-scripts', '--pack-destination', str(stage)],
                       cwd=package, check=True)
        packed = (stage / archive).read_bytes()
        files = {p.relative_to(package).as_posix(): digest(p.read_bytes()) for p in sorted(package.rglob('*')) if p.is_file()}
        with tarfile.open(fileobj=io.BytesIO(packed), mode='r:gz') as tar:
            assert {m.name.removeprefix('package/'): digest(tar.extractfile(m).read()) for m in tar if m.isfile()} == files
        metadata = {'name': manifest['name'], 'version': version, 'archive': archive, 'sha256': digest(packed), 'files': files}
        script = (WINDOWS / 'install-flow.cjs').read_text(encoding='utf-8').replace('__FLOW_RELEASE_METADATA__', json.dumps(metadata, indent=2))
        zipname = title + '.zip'
        entries = {archive: packed, '安装或更新.cmd': windows_text((WINDOWS / 'install.cmd').read_text(encoding='utf-8')),
                   'install-flow.cjs': windows_text(script), '使用说明.txt': windows_text(guide, bom=True),
                   'LICENSE.txt': (package / 'LICENSE').read_bytes(), 'NOTICE.txt': (package / 'NOTICE').read_bytes(),
                   'THIRD-PARTY-NOTICES.txt': (WINDOWS / 'pdf-runtime/THIRD-PARTY-NOTICES.txt').read_bytes(),
                   'Adobe-Core-14-AFM-README.txt': (WINDOWS / 'pdf-runtime/Adobe-Core-14-AFM-README.txt').read_bytes()}
        with ZipFile(stage / zipname, 'w') as bundle:
            for name, content in entries.items():
                info = ZipInfo(title + '/' + name, date_time=(1985, 10, 26, 8, 15, 0))
                info.external_attr = 0o100644 << 16
                bundle.writestr(info, content, compress_type=ZIP_DEFLATED)
        with ZipFile(stage / zipname) as bundle:
            assert bundle.testzip() is None and bundle.read(title + '/' + archive) == packed
        (stage / 'SHA256.txt').write_text(''.join(digest((stage / name).read_bytes()) + '  ' + name + '\n'
                                                   for name in (archive, zipname)), encoding='utf-8')
        for name in (archive, zipname, 'SHA256.txt'):
            (stage / name).replace(output / name)
    print(output / zipname)


if __name__ == '__main__':
    build()
