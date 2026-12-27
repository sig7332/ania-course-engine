"""What every program that runs ON the rented machine shares. Standard library only, Python 3.8 or later, any system.

The machine's working folder is $FARM_ROOT (default /farm); the controller and the provider adapter decide it, nothing here
knows a drive letter. Layout under it:
    hb                    touched by every call from the controller: the dead-man switch reads its age
    jobs/<key>/           an unpacked job (cy/ and render.py)
    out/<key>/            frames traced there
    t/<task id>/          one task: log, pid, stats.tsv, files.txt, DONE or FAIL
    watchdog.alive        written by the watchdog every poll: "silent idle seconds-since-controller seconds-since-work"
    self_delete.json      what the watchdog runs to delete this machine (written by the provider adapter's setup)
"""
import json, os, subprocess, sys, time


def root():
    return os.path.abspath(os.environ.get('FARM_ROOT') or '/farm')


def touch(path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'a'):
        pass
    os.utime(path, None)


def read_json(path, default=None):
    try:
        with open(path, encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def alive(pid):
    """True when a process with this id is running (and is not a zombie)."""
    if not pid or pid <= 0:
        return False
    if os.name == 'nt':
        import ctypes
        k = ctypes.windll.kernel32
        h = k.OpenProcess(0x1000, False, pid)          # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            return False
        code = ctypes.c_ulong()
        ok = k.GetExitCodeProcess(h, ctypes.byref(code))
        k.CloseHandle(h)
        return bool(ok) and code.value == 259          # STILL_ACTIVE
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    try:
        with open('/proc/%d/stat' % pid) as f:
            return f.read().rsplit(')', 1)[1].split()[0] != 'Z'
    except (OSError, IndexError):
        return True


def kill_tree(pid):
    if not pid:
        return
    if os.name == 'nt':
        subprocess.run(['taskkill', '/F', '/T', '/PID', str(pid)], capture_output=True)
        return
    import signal
    for sig in (signal.SIGTERM, signal.SIGKILL):
        try:
            os.killpg(pid, sig)
        except (ProcessLookupError, PermissionError, OSError):
            try:
                os.kill(pid, sig)
            except OSError:
                pass
        time.sleep(0.3)


def task_pids(r=None):
    """Process ids of the tasks that are running: from the pid files, and on Linux also every process whose command line holds
    farmtask= (so a Blender that lost its pid file still counts as work). The pid files are exact; they cannot match the
    shell that asks, which is what the series' `pgrep -f` start line did (8 Dec 2026)."""
    r = r or root()
    found = set()
    tdir = os.path.join(r, 't')
    for name in (os.listdir(tdir) if os.path.isdir(tdir) else []):
        try:
            pid = int(open(os.path.join(tdir, name, 'pid')).read().strip())
        except (OSError, ValueError):
            continue
        if alive(pid):
            found.add(pid)
    if os.path.isdir('/proc'):
        me = os.getpid()
        mine = b'farmtask=' + os.path.join(r, 't').encode() + os.sep.encode()       # tasks of THIS root only: a PC may hold several fake machines
        for d in os.listdir('/proc'):
            if d.isdigit() and int(d) != me:
                try:
                    cmd = open('/proc/%s/cmdline' % d, 'rb').read().replace(b'\0', b' ')
                except OSError:
                    continue
                if mine in cmd and b'watchdog' not in cmd and b'agent.py' not in cmd and alive(int(d)):
                    found.add(int(d))
    return sorted(found)


def say(*a):
    print(*a, flush=True)
