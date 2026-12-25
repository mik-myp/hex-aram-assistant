#!/bin/bash
set -euo pipefail
umask 0002
if (( EUID == 0 )); then
  echo 'Refusing to run as root.' >&2
  exit 77
fi

command_string=${SSH_ORIGINAL_COMMAND:-}
if [[ "$command_string" == *$'\n'* || "$command_string" == *$'\r'* ]]; then
  echo 'Rejected multiline deployment command.' >&2
  exit 64
fi
read -r action run_id mode extra <<< "$command_string"
if [[ ! "$run_id" =~ ^[0-9]{1,20}-[0-9]{1,5}$ || -n "${extra:-}" ]]; then
  echo 'Rejected deployment command.' >&2
  exit 64
fi

stage_root=/var/tmp/hexbuddy-cn-stats-deploy
stage="$stage_root/$run_id"

case "$action" in
  prepare)
    [[ -z "${mode:-}" ]] || { echo 'Unexpected deployment arguments.' >&2; exit 64; }
    mkdir -m 0700 -- "$stage"
    ;;
  upload)
    [[ -z "${mode:-}" && -d "$stage" && ! -L "$stage" ]] || { echo 'Invalid deployment upload.' >&2; exit 64; }
    python3 /dev/fd/3 "$stage/payload.tar.gz" 3<<'PY'
import os
import sys

destination = sys.argv[1]
descriptor = os.open(destination, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
total = 0
try:
    with os.fdopen(descriptor, 'wb') as output:
        while chunk := sys.stdin.buffer.read(1024 * 1024):
            total += len(chunk)
            if total > 32 * 1024 * 1024:
                raise SystemExit('Deployment archive exceeds 32 MiB.')
            output.write(chunk)
        output.flush()
        os.fsync(output.fileno())
except BaseException:
    try:
        os.unlink(destination)
    except FileNotFoundError:
        pass
    raise
PY
    ;;
  deploy)
    [[ "${mode:-}" == systemd && -d "$stage" && ! -L "$stage" && -f "$stage/payload.tar.gz" && ! -L "$stage/payload.tar.gz" ]] || { echo 'Invalid systemd deployment.' >&2; exit 64; }
    exec 9>/run/lock/hexbuddy-cn-stats-deploy.lock
    flock -n 9 || { echo 'Another statistics deployment is in progress.' >&2; exit 75; }
    exec 8</tmp/.hexbuddy-site-deploy.lock
    flock -x -w 120 8 || { echo 'Another website deployment is in progress.' >&2; exit 75; }
    trap 'rm -rf -- "$stage"' EXIT
    python3 - "$stage/payload.tar.gz" "$stage/extracted" <<'PY'
import os
import re
import shutil
import subprocess
import stat
import sys
import tarfile

archive_path, extraction_root = sys.argv[1:]
maximum_members = 256
maximum_unpacked_size = 64 * 1024 * 1024
allowed_files = {
    'server/cn-stats/scripts/build.mjs',
    'server/cn-stats/data/item-catalog.json',
    'site/index.html',
    'site/styles.css',
    'site/app.js',
    'site/favicon.png',
    'site/screenshots/hud-fountain.png',
    'site/screenshots/hud-3pick.png',
    'site/screenshots/hud-bench.png',
    'site/screenshots/main-guide.png',
    'site/screenshots/qq-group-qr.png',
    'admin/dist/index.html',
}
allowed_directories = {
    'server/cn-stats/src',
    'server/cn-stats/scripts',
    'server/cn-stats/data',
    'site/screenshots',
    'admin/dist',
    'admin/dist/assets',
}
allowed_prefixes = ('server/cn-stats/src/',)
screenshot_prefix = 'site/screenshots/'
admin_asset_prefix = 'admin/dist/assets/'
required_files = allowed_files | {'server/cn-stats/src/server.ts'}
for directory in ('/opt/hexbuddy-cn-stats', '/srv/hexbuddy/site', '/srv/hexbuddy/site/screenshots'):
    if not stat.S_ISDIR(os.lstat(directory).st_mode):
        raise SystemExit('Refusing to deploy through a non-directory destination.')
for name in ('src', 'scripts', 'data', 'dist'):
    if not stat.S_ISDIR(os.lstat(os.path.join('/opt/hexbuddy-cn-stats', name)).st_mode):
        raise SystemExit('Refusing to deploy through a non-directory service path.')
if os.path.exists(extraction_root) or os.path.islink(extraction_root):
    raise SystemExit('Refusing to reuse a deployment extraction directory.')
os.mkdir(extraction_root, 0o700)
with tarfile.open(archive_path, 'r:gz') as archive:
    seen = set()
    total_size = 0
    validated = []
    for member in archive:
        if len(validated) >= maximum_members:
            raise SystemExit('Deployment archive has too many members.')
        name = member.name.rstrip('/')
        parts = name.split('/')
        if not name or any(part in ('', '.', '..') for part in parts) or name in seen:
            raise SystemExit('Deployment archive has an unsafe or duplicate path.')
        seen.add(name)
        if member.isdir():
            if name not in allowed_directories:
                raise SystemExit('Deployment archive contains an unexpected directory.')
        elif member.isfile():
            allowed = (
                name in allowed_files
                or any(name.startswith(prefix) and re.fullmatch(r'[A-Za-z0-9_.-]+\.ts', name[len(prefix):]) for prefix in allowed_prefixes)
                or (name.startswith(screenshot_prefix) and re.fullmatch(r'[a-z0-9-]+\.png', name[len(screenshot_prefix):]))
                or (name.startswith(admin_asset_prefix) and re.fullmatch(r'[A-Za-z0-9_.-]+\.(?:js|css|svg|png)', name[len(admin_asset_prefix):]))
            )
            if not allowed:
                raise SystemExit('Deployment archive contains an unexpected file.')
            total_size += member.size
            if member.size > maximum_unpacked_size or total_size > maximum_unpacked_size:
                raise SystemExit('Deployment archive expands beyond its size limit.')
        else:
            raise SystemExit('Deployment archive contains a link or special file.')
        validated.append((member, name))
    if not required_files.issubset({name for member, name in validated if member.isfile()}):
        raise SystemExit('Deployment archive is missing required files.')
    for member, name in validated:
        destination = os.path.join(extraction_root, *name.split('/'))
        if member.isdir():
            os.makedirs(destination, mode=0o755, exist_ok=True)
            continue
        os.makedirs(os.path.dirname(destination), mode=0o755, exist_ok=True)
        source = archive.extractfile(member)
        if source is None:
            raise SystemExit('Unable to read a deployment archive member.')
        descriptor = os.open(destination, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        with source, os.fdopen(descriptor, 'wb') as output:
            copied = 0
            while chunk := source.read(1024 * 1024):
                copied += len(chunk)
                if copied > member.size:
                    raise SystemExit('Deployment archive member exceeds its declared size.')
                output.write(chunk)
            output.flush()
            os.fsync(output.fileno())
        if os.stat(destination, follow_symlinks=False).st_size != member.size:
            raise SystemExit('Deployment archive member has an invalid size.')
        os.chmod(destination, 0o664)

subprocess.run([
    '/usr/local/bin/node',
    os.path.join(extraction_root, 'server/cn-stats/scripts/build.mjs'),
], cwd=os.path.join(extraction_root, 'server/cn-stats'), check=True)
compiled_directory = os.path.join(extraction_root, 'server/cn-stats/dist')
compiled_files = os.listdir(compiled_directory)
if not compiled_files or len(compiled_files) > 64:
    raise SystemExit('The standalone service build produced an invalid number of modules.')
for name in compiled_files:
    compiled_source = os.path.join(compiled_directory, name)
    if re.fullmatch(r'[A-Za-z0-9_.-]+\.js', name) is None or not stat.S_ISREG(os.lstat(compiled_source).st_mode):
        raise SystemExit('The standalone service build produced an unexpected entry.')

def install_file(source, destination):
    if os.path.lexists(destination):
        current = os.lstat(destination)
        if not stat.S_ISREG(current.st_mode):
            raise SystemExit('Refusing to replace a non-regular destination file.')
    temporary = os.path.join(os.path.dirname(destination), f'.hexbuddy-deploy-{os.getpid()}-{os.path.basename(destination)}')
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o664)
    try:
        with open(source, 'rb') as input_file, os.fdopen(descriptor, 'wb') as output:
            shutil.copyfileobj(input_file, output, 1024 * 1024)
            output.flush()
            os.fsync(output.fileno())
        os.chmod(temporary, 0o664)
        os.replace(temporary, destination)
    finally:
        if os.path.lexists(temporary):
            os.unlink(temporary)

base = os.path.join(extraction_root, 'server/cn-stats')
for directory in ('src', 'scripts', 'data'):
    source_directory = os.path.join(base, directory)
    if os.path.isdir(source_directory):
        for name in os.listdir(source_directory):
            if directory == 'src' and not name.endswith('.ts'):
                continue
            if directory == 'scripts' and name != 'build.mjs':
                continue
            if directory == 'data' and name != 'item-catalog.json':
                continue
            install_file(os.path.join(source_directory, name), os.path.join('/opt/hexbuddy-cn-stats', directory, name))
for name in compiled_files:
    install_file(os.path.join(compiled_directory, name), os.path.join('/opt/hexbuddy-cn-stats/dist', name))

website = os.path.join(extraction_root, 'site')
for name in ('styles.css', 'app.js', 'favicon.png'):
    install_file(os.path.join(website, name), os.path.join('/srv/hexbuddy/site', name))
screenshots = os.path.join(website, 'screenshots')
for name in os.listdir(screenshots):
    if name.endswith('.png'):
        install_file(os.path.join(screenshots, name), os.path.join('/srv/hexbuddy/site/screenshots', name))
install_file(os.path.join(website, 'index.html'), '/srv/hexbuddy/site/index.html')

admin_dist = os.path.join(extraction_root, 'admin/dist')
admin_target = '/srv/hexbuddy/site/admin'
admin_assets_target = os.path.join(admin_target, 'assets')
os.makedirs(admin_assets_target, mode=0o755, exist_ok=True)
new_assets = set()
admin_assets_source = os.path.join(admin_dist, 'assets')
if os.path.isdir(admin_assets_source):
    for name in os.listdir(admin_assets_source):
        if re.fullmatch(r'[A-Za-z0-9_.-]+\.(?:js|css|svg|png)', name):
            install_file(os.path.join(admin_assets_source, name), os.path.join(admin_assets_target, name))
            new_assets.add(name)
for existing in os.listdir(admin_assets_target):
    if existing not in new_assets and not existing.startswith('.hexbuddy-deploy-'):
        stale_path = os.path.join(admin_assets_target, existing)
        if stat.S_ISREG(os.lstat(stale_path).st_mode):
            os.unlink(stale_path)
install_file(os.path.join(admin_dist, 'index.html'), os.path.join(admin_target, 'index.html'))
PY
    sudo -n /usr/bin/systemctl restart hexbuddy-cn-stats
    echo 'CN stats service and site assets deployed.'
    ;;
  *)
    echo 'Rejected deployment action.' >&2
    exit 64
    ;;
esac
