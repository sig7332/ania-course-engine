"""Prepares a rented machine for the farm. Idempotent. Runs ON the machine (any system with Python; Linux in practice).

    python3 setup.py --version 5.2.4 --sha256 <hex> [--device auto|OPTIX|CUDA] [--min-driver 575]

Blender comes only from blender.org's release server (or, when the machine cannot reach it, the same verified file from the
controller, which puts it at <root>/blender.tar.xz) and must match the sha256 the controller passes. The version is the request's:
the machine refuses to go on with any other. Prints, one per line:
    FARM_NEED_BLENDER          this machine cannot download Blender; send blender.tar.xz and run this again   (exit 3)
    FARM_GPU name, driver, memory
    FARM_DEV OPTIX|CUDA <names>
    FARM_NOTE ...              the driver is too old for OptiX: CUDA is used (never the CPU)
    FARM_DEVICE <OPTIX|CUDA>   the device the farm will trace with
    FARM_SETUP_OK
Exit codes: 3 need Blender, 4 checksum wrong, 5 other Blender version, 6 no GPU device (the farm never renders on the CPU).
Test hooks (environment): FARM_NVIDIA_SMI, FARM_DEVICE_PROBE and FARM_BLENDER_VERSION_CMD hold a JSON argv that stands in for
nvidia-smi, Blender's device listing and `blender --version`; FARM_NO_APT=1 skips the system libraries; FARM_BLENDER_URL replaces the download address.
"""
import argparse, hashlib, json, os, re, shutil, subprocess, sys, tarfile, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import podlib

PROBE = ("import bpy\np = bpy.context.preferences.addons['cycles'].preferences\n"
         "for t in ('OPTIX', 'CUDA'):\n    try:\n        p.compute_device_type = t; p.get_devices()\n"
         "        print('FARM_DEV', t, '|'.join(d.name for d in p.devices if d.type == t))\n"
         "    except Exception as e: print('FARM_DEV', t, '')\n")


def sh(argv, timeout=300):
    r = subprocess.run(argv, capture_output=True, text=True, timeout=timeout)
    return (r.stdout or '') + (r.stderr or '')


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''):
            h.update(b)
    return h.hexdigest()


def find_blender(root):
    f = os.path.join(root, 'blender_path')
    for c in (os.environ.get('FARM_BLENDER'), open(f).read().strip() if os.path.exists(f) else None, '/opt/blender/blender'):
        if c and os.path.exists(c):
            return c
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--version', required=True)
    ap.add_argument('--sha256', required=True)
    ap.add_argument('--device', default='auto')
    ap.add_argument('--min-driver', type=int, default=575)
    a = ap.parse_args()
    R = podlib.root()
    for d in ('jobs', 'out', 't'):
        os.makedirs(os.path.join(R, d), exist_ok=True)
    hb = lambda: podlib.touch(os.path.join(R, 'hb'))     # the controller is here while its setup runs: a slow download must not look like silence
    hb()
    blender = find_blender(R)
    if not blender:
        arc = os.path.join(R, 'blender.tar.xz')
        if not os.path.exists(arc):
            major = '.'.join(a.version.split('.')[:2])
            url = os.environ.get('FARM_BLENDER_URL') or 'https://download.blender.org/release/Blender%s/blender-%s-linux-x64.tar.xz' % (major, a.version)
            try:
                with urllib.request.urlopen(url, timeout=60) as r, open(arc + '.part', 'wb') as f:
                    shutil.copyfileobj(r, f)
                os.replace(arc + '.part', arc)
            except Exception:
                for p in (arc, arc + '.part'):
                    if os.path.exists(p):
                        os.remove(p)
                podlib.say('FARM_NEED_BLENDER')       # a host that cannot reach blender.org: the controller sends the same verified file
                sys.exit(3)
        hb()
        if sha256(arc) != a.sha256.lower():
            os.remove(arc)
            podlib.say('FARM_BAD_CHECKSUM')
            sys.exit(4)
        dest = '/opt/blender' if os.name != 'nt' and os.access('/opt', os.W_OK) else os.path.join(R, 'blender')
        shutil.rmtree(dest, ignore_errors=True)
        os.makedirs(dest)
        with tarfile.open(arc) as tf:
            for m in tf:
                parts = m.name.split('/', 1)                    # strip the top folder
                if len(parts) < 2 or not parts[1] or '..' in parts[1].split('/') or parts[1].startswith('/'):
                    continue
                m.name = parts[1]
                tf.extract(m, dest)
        os.remove(arc)
        blender = os.path.join(dest, 'blender')
        with open(os.path.join(R, 'blender_path'), 'w') as f:
            f.write(blender)
    if os.name == 'posix' and sys.platform.startswith('linux') and os.geteuid() == 0 and not os.environ.get('FARM_NO_APT'):
        libs = sh(['ldconfig', '-p'])
        if not all(x in libs for x in ('libXi.so.6', 'libxkbcommon.so.0', 'libSM.so.6', 'libGL.so.1')):
            env = dict(os.environ, DEBIAN_FRONTEND='noninteractive')
            subprocess.run(['apt-get', 'update', '-qq'], env=env, capture_output=True)
            subprocess.run(['apt-get', 'install', '-y', '-qq', '--no-install-recommends', 'libx11-6', 'libxi6', 'libxxf86vm1', 'libxfixes3', 'libxrender1', 'libgl1', 'libegl1', 'libxkbcommon0', 'libsm6', 'libice6', 'xz-utils'], env=env, capture_output=True)
    hb()
    vcmd = json.loads(os.environ['FARM_BLENDER_VERSION_CMD']) if os.environ.get('FARM_BLENDER_VERSION_CMD') else [blender, '--version']
    first = (sh(vcmd).strip().splitlines() or [''])[0]
    podlib.say(first)
    if ('Blender ' + a.version) not in first:
        podlib.say('FARM_WRONG_VERSION wanted %s, this machine has: %s' % (a.version, first))
        sys.exit(5)
    smi = json.loads(os.environ['FARM_NVIDIA_SMI']) if os.environ.get('FARM_NVIDIA_SMI') else ['nvidia-smi', '--query-gpu=name,driver_version,memory.total', '--format=csv,noheader']
    try:
        gpu = (sh(smi).strip().splitlines() or [''])[0]
    except OSError:
        gpu = ''
    podlib.say('FARM_GPU ' + gpu)
    m = re.search(r',\s*(\d+)\.[\d.]+\s*,', gpu)
    driver = int(m.group(1)) if m else 0
    probe = json.loads(os.environ['FARM_DEVICE_PROBE']) if os.environ.get('FARM_DEVICE_PROBE') else [blender, '-b', '--factory-startup', '--python-expr', PROBE]
    devs = {}
    for line in sh(probe).splitlines():
        if line.startswith('FARM_DEV'):
            parts = line.split(None, 2)
            devs[parts[1]] = parts[2] if len(parts) > 2 else ''
            podlib.say(line)
    want = a.device.upper()
    choice = None
    if want in ('AUTO', 'OPTIX') and devs.get('OPTIX') and driver >= a.min_driver:
        choice = 'OPTIX'
    elif want in ('AUTO', 'OPTIX', 'CUDA') and devs.get('CUDA'):
        choice = 'CUDA'
        if want in ('AUTO', 'OPTIX'):
            why = ('driver %d is older than the %d OptiX needs' % (driver, a.min_driver)) if driver < a.min_driver else 'Blender lists no OptiX device'
            podlib.say('FARM_NOTE %s: CUDA is used, the same picture (never the CPU)' % why)
    if not choice:
        podlib.say('FARM_NO_GPU_DEVICE this machine has no OptiX or CUDA device Blender can use (driver %d)' % driver)
        sys.exit(6)
    hb()
    podlib.say('FARM_DEVICE ' + choice)
    podlib.say('FARM_SETUP_OK')


if __name__ == '__main__':
    main()
