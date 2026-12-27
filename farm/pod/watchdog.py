"""The dead-man switch of a rented machine. Runs ON the machine; deletes the machine when the controller has gone quiet.

    python3 watchdog.py check            says FARM_WATCHDOG ok when this machine can delete itself, FARM_WATCHDOG missing otherwise
    python3 watchdog.py start S I [POLL] (re)starts the loop and proves it runs: prints "FARM_WATCHDOG running S I"
    python3 watchdog.py status S I POLL  checks the process and its last heartbeat
    python3 watchdog.py loop S I [POLL]  the loop itself (started by `start`)

The machine deletes itself
  (a) when the controller has not spoken to it for S seconds: every call of agent.py touches <root>/hb;
  (b) when it has had no task to run for I seconds even while the controller still talks to it. A task counts as work while its
      process is alive (pid file, and on Linux any process with farmtask= in its command line).
A power cut at the controller once left eight machines billing for six hours (8 Dec 2026) because the series' watchdog never ran:
its start line found its own calling shell. So `start` here proves the loop is alive (pid file, live process, alive file written)
and the controller reads that back before it gives the machine any work; and this file is what the tests of the farm run.
What "delete" means comes from <root>/self_delete.json, written by the provider adapter:
    {"check": [argv], "delete": [argv], "fallback": [argv] or null, "wipe": true|false}
After a delete command it waits RETRY seconds (default 60) and tries again, three times, then runs the fallback (stop the container).
"""
import json, os, subprocess, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import podlib

R = podlib.root()
F = lambda n: os.path.join(R, n)


def conf():
    return podlib.read_json(F('self_delete.json'), {})


def log(text):
    try:
        with open(F('watchdog.log'), 'a') as f:
            f.write(time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()) + ' ' + text + '\n')
    except OSError:
        pass


def run_argv(argv, timeout=60):
    try:
        r = subprocess.run(argv, capture_output=True, text=True, timeout=timeout, cwd=R)
        return r.returncode, (r.stdout or '') + (r.stderr or '')
    except (OSError, subprocess.TimeoutExpired) as e:
        return 255, repr(e)


def check():
    c = conf()
    if not c.get('delete'):
        return False, 'no self_delete.json'
    if c.get('check'):
        rc, out = run_argv(c['check'])
        return 'FARM_WATCHDOG ok' in out, out.strip()[-200:]
    return True, ''


def loop(S, I, poll):
    last_work = time.time()
    try:
        with open(F('watchdog.pid'), 'w') as f:
            f.write(str(os.getpid()))
        podlib.touch(F('hb'))
    except OSError:
        pass
    log('watchdog %d starts: silent %d s, idle %d s, poll %s s' % (os.getpid(), S, I, poll))
    while True:
        t = time.time()
        if podlib.task_pids(R):
            last_work = t
        try:
            hb = os.stat(F('hb')).st_mtime
        except OSError:
            hb = 0
        silent, idle = t - hb, t - last_work
        try:
            with open(F('watchdog.alive.part'), 'w') as f:
                f.write('%d %d %d %d' % (S, I, silent, idle))
            os.replace(F('watchdog.alive.part'), F('watchdog.alive'))
        except OSError:
            pass
        why = ('the controller has been silent for %d s' % silent) if silent > S else ('no task to run for %d s' % idle) if idle > I else ''
        if why:
            log(why + ': this machine deletes itself')
            c = conf()
            for pid in podlib.task_pids(R):
                podlib.kill_tree(pid)
            if c.get('wipe'):
                import shutil
                for d in ('jobs', 'out', 't', 'ref'):
                    shutil.rmtree(F(d), ignore_errors=True)
            for attempt in range(3):
                rc, out = run_argv(c.get('delete') or ['false'])
                log('delete command answered %d: %s' % (rc, out.strip()[-160:]))
                time.sleep(float(os.environ.get('FARM_WD_RETRY', '60')))
            if c.get('fallback'):
                log('still here: the fallback runs')
                run_argv(c['fallback'])
            return
        time.sleep(poll)


def start(S, I, poll):
    try:
        old = int(open(F('watchdog.pid')).read())
        if old != os.getpid():
            podlib.kill_tree(old)
    except (OSError, ValueError):
        pass
    for n in ('watchdog.alive',):
        if os.path.exists(F(n)):
            os.remove(F(n))
    cmd = [sys.executable, os.path.abspath(__file__), 'loop', str(S), str(I), str(poll)]
    kw = dict(stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, cwd=R)
    if os.name == 'nt':
        kw['creationflags'] = 0x00000008 | 0x00000200
    else:
        kw['start_new_session'] = True
    p = subprocess.Popen(cmd, **kw)
    for _ in range(40):
        time.sleep(0.5)
        if os.path.exists(F('watchdog.alive')):
            break
    return status(S, I, poll, p.pid)


def status(S, I, poll, expected=None):
    try:
        pid = int(open(F('watchdog.pid')).read())
        age = time.time() - os.path.getmtime(F('watchdog.alive'))
        limits = open(F('watchdog.alive')).read().split()[:2]
        if (expected is None or pid == expected) and podlib.alive(pid) and age <= 3 * poll and limits == [str(S), str(I)]:
            return 'FARM_WATCHDOG running %d %d' % (S, I)
    except (OSError, ValueError):
        pass
    return 'FARM_WATCHDOG not running'


if __name__ == '__main__':
    a = sys.argv[1:]
    if not a:
        raise SystemExit(__doc__)
    if a[0] == 'check':
        ok, why = check()
        podlib.say('FARM_WATCHDOG ok' if ok else 'FARM_WATCHDOG missing ' + why)
    elif a[0] in ('start', 'loop', 'status'):
        S, I = int(a[1]), int(a[2])
        poll = float(a[3]) if len(a) > 3 else 20
        if a[0] == 'start':
            podlib.say(start(S, I, poll))
        elif a[0] == 'status':
            podlib.say(status(S, I, poll))
        else:
            loop(S, I, poll)
    else:
        raise SystemExit(__doc__)
