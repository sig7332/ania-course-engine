"""The controller's one way of talking to a rented machine. Every verb is a plain command line, so the same calls work over ssh
on a real machine and as a child process for the fake provider; nothing is parsed out of a shell line.

    python3 agent.py <verb> [options]            FARM_ROOT names the working folder (default /farm)

verbs:  ensure KEY            HAVE or NEED: is job KEY unpacked here
        unpack KEY            tar.xz of the job on stdin; unpacks it to jobs/KEY and checks render.py is there
        start  --key K --shot S --k0 a --k1 b --tid T --samples N --noise X --scale P --device D [--outkey K2] [--tier NAME] [--passes]
                              starts the task, once: an id whose process is running is not started a second time (the controller
                              may ask twice when an answer was lost, or after a pass of its own that ended early). Blender runs with
                              --python-exit-code 1, so a script that fails ends the process with an error and not with exit 0.
                              --tier: the name render.py writes into each frame's stamp; --passes: render.py --passes
        poll   TID            DONE <json> | FAIL <tail> | RUN <frames made> | DEAD <log tail> | NONE (no such task was ever started here).
                              DONE is only said with a report that reads as JSON (the task writes it whole, under another name first);
                              one that does not is asked once more after a second, then it is a FAIL with that reason.
                              A running task whose log already names a CPU as the denoising device is a FAIL at once, not at its end
        kill   TID            stops the task's process tree
        stats  TID            the task's stats.tsv
        tar    TID --key K [--passes]   the task's frames as a tar stream on stdout: each f_<k>.exr with the f_<k>.q render.py
                              wrote beside it and, with --passes, its f_<k>.passes.exr and the shot's passes.json
        clean  TID --key K    removes the task and the frames of its range with their .h, .q and .passes.exr (so a re-trace is
                              really traced again)
        gc     --keep K,K     removes jobs not in the list
        put    PATH           stdin to a file under the root        cat PATH   a file under the root to stdout
        reset                 stops every task and forgets them (after setup: a task the controller's books do not know must not
                              trace beside the next one; frames already traced stay in out/, render.py skips them)
Every call touches <root>/hb when it starts, and the long ones (unpack, put) again when they end: the dead-man switch counts from
the controller's last word, not from the start of a long upload. <root>/starts.log keeps one line per start asked for.
"""
import argparse, io, json, os, re, subprocess, sys, tarfile, shutil, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import podlib

R = podlib.root()


def inside(rel):
    p = os.path.abspath(os.path.join(R, rel))
    if p != R and not p.startswith(R + os.sep):
        raise SystemExit('path outside the working folder: ' + rel)
    return p


def blender_path():
    for c in (os.environ.get('FARM_BLENDER'), (open(inside('blender_path')).read().strip() if os.path.exists(inside('blender_path')) else None), '/opt/blender/blender'):
        if c and os.path.exists(c):
            return c
    raise SystemExit('no Blender on this machine (setup has not run)')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('verb')
    ap.add_argument('arg', nargs='?')
    for o in ('key', 'shot', 'tid', 'noise', 'device', 'outkey', 'keep', 'tier'):
        ap.add_argument('--' + o)
    ap.add_argument('--passes', action='store_true')
    for o in ('k0', 'k1', 'samples', 'scale'):
        ap.add_argument('--' + o, type=int)
    a = ap.parse_args()
    podlib.touch(inside('hb'))
    v = a.verb
    if v == 'ensure':
        ok = os.path.isfile(inside('jobs/%s/render.py' % a.arg)) and os.path.isdir(inside('jobs/%s/cy/shots' % a.arg))
        podlib.say('HAVE' if ok else 'NEED')
    elif v == 'unpack':
        d = inside('jobs/' + a.arg)
        shutil.rmtree(d, ignore_errors=True)
        os.makedirs(d)
        os.makedirs(inside('out/' + a.arg), exist_ok=True)
        with tarfile.open(fileobj=sys.stdin.buffer, mode='r|xz') as tf:
            for m in tf:
                if m.name.startswith('/') or '..' in m.name.split('/'):
                    raise SystemExit('unsafe name in the pack: ' + m.name)
                tf.extract(m, d)
        if not os.path.isfile(os.path.join(d, 'render.py')):
            raise SystemExit('the pack has no render.py')
        podlib.touch(inside('hb'))
        podlib.say('UNPACKED')
    elif v == 'start':
        T = inside('t/' + a.tid)
        os.makedirs(T, exist_ok=True)

        def note(what):
            with open(inside('starts.log'), 'a') as f:
                f.write('%s\t%s\t%s\n' % (time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), a.tid, what))
        try:
            old = int(open(os.path.join(T, 'pid')).read())
        except (OSError, ValueError):
            old = 0
        if podlib.alive(old) or os.path.exists(os.path.join(T, 'DONE')):      # asked twice: the task that runs (or has ended well) is the task
            note('again: not started a second time (pid %d)' % old)
            podlib.say('started', old, '(already)')
            return
        for f in ('DONE', 'FAIL', 'pid'):
            if os.path.exists(os.path.join(T, f)):
                os.remove(os.path.join(T, f))
        out = inside('out/' + (a.outkey or a.key))
        os.makedirs(out, exist_ok=True)
        cy = inside('jobs/%s/cy' % a.key)
        args = [cy, out, a.shot, '--frames=%d:%d' % (a.k0, a.k1), '--samples=%d' % a.samples, '--noise=%s' % a.noise, '--scale=%d' % a.scale, '--device=' + a.device, '--farmtask=' + T]
        args += (['--tier=' + a.tier] if a.tier else []) + (['--passes'] if a.passes else [])
        here = os.path.dirname(os.path.abspath(__file__))
        if os.path.exists(inside('stub')):               # the fake provider's test mode: the same task, no Blender
            cmd = [sys.executable, os.path.join(here, 'stub_task.py')] + args
        else:
            # --python-exit-code 1 (before -P): a script that raises ends Blender with an error; without it Blender prints the traceback and exits 0
            cmd = [blender_path(), '-b', '--python-exit-code', '1', '--log', 'cycles', '--log-level', 'info', '-P', os.path.join(here, 'task.py'), '--'] + args
        kw = dict(stdout=open(os.path.join(T, 'log'), 'wb'), stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, cwd=R)
        if os.name == 'nt':
            kw['creationflags'] = 0x00000008 | 0x00000200   # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
        else:
            kw['start_new_session'] = True
        p = subprocess.Popen(cmd, **kw)
        open(os.path.join(T, 'pid'), 'w').write(str(p.pid))
        open(os.path.join(T, 'cmd'), 'w', encoding='utf-8').write('\n'.join(cmd) + '\n')
        note('started pid %d\t%s' % (p.pid, ' '.join(cmd[:cmd.index('--') + 1] if '--' in cmd else cmd[:2])))      # what was started, up to the task's own arguments
        podlib.say('started', p.pid)
    elif v == 'poll':
        T = inside('t/' + a.arg)
        def tail(f, n=600):
            try:
                return open(f, 'rb').read()[-n:].decode('utf-8', 'replace')
            except OSError:
                return ''
        def done():
            """The task's report, as one line, or the FAIL that says it cannot be read. Never half a report: the controller reads what
            follows DONE as JSON, and one cut short ended the machine on an error (and lost its whole range)."""
            text = ''
            for again in (True, False):
                try:
                    text = open(T + '/DONE', encoding='utf-8').read()
                    if isinstance(json.loads(text), dict):
                        return 'DONE ' + text.strip()
                except (OSError, ValueError):
                    pass
                if again:
                    time.sleep(1)
            return 'FAIL the report of the task (DONE, %d bytes) cannot be read: its range is traced again' % len(text)
        if os.path.exists(T + '/DONE'):
            podlib.say(done())
        elif os.path.exists(T + '/FAIL'):
            podlib.say('FAIL ' + tail(T + '/FAIL', 400).replace('\n', ' | '))
        elif not os.path.exists(T + '/pid'):
            podlib.say('NONE')                             # never started here (or wiped): not a task that died
        else:
            try:
                pid = int(open(T + '/pid').read())
            except (OSError, ValueError):
                pid = 0
            if podlib.alive(pid):
                n, cpu = 0, None
                for line in open(T + '/log', encoding='utf-8', errors='replace'):
                    if ' s (' in line:
                        n += 1
                    elif 'Denoising on: ' in line:
                        dn = re.search(r'Denoising on: (.*?) \[', line)
                        if dn and re.search(r'\bCPU\b', dn.group(1), re.I):
                            cpu = dn.group(1)
                if cpu:                                    # the same rule as task.py's, seen while the range still runs: 5.6 s a frame is not waited out
                    podlib.say('FAIL the denoiser ran on the CPU (%s): seen in the log of the running task' % cpu)
                else:
                    podlib.say('RUN %d' % n)
            else:
                time.sleep(1)                              # it may have finished just now
                if os.path.exists(T + '/DONE'):
                    podlib.say(done())
                else:
                    podlib.say('DEAD ' + tail(T + '/log', 500).replace('\n', ' | '))
    elif v == 'kill':
        T = inside('t/' + a.arg)
        try:
            podlib.kill_tree(int(open(T + '/pid').read()))
        except (OSError, ValueError):
            pass
        podlib.say('killed')
    elif v == 'stats':
        sys.stdout.write(open(inside('t/%s/stats.tsv' % a.arg)).read())
    elif v == 'tar':
        T = inside('t/' + a.arg)
        out = inside('out/' + (a.key))
        names = [x for x in open(T + '/files.txt').read().split('\n') if x]
        with tarfile.open(fileobj=sys.stdout.buffer, mode='w|') as tf:
            if a.passes and names:                          # the shot's record of what its passes were traced with, first
                pj = os.path.dirname(names[0]) + '/passes.json'
                if os.path.isfile(os.path.join(out, pj)):
                    tf.add(os.path.join(out, pj), pj)
            for n in names:
                for ext in ('.q', '.exr') + (('.passes.exr',) if a.passes else ()):      # the stamp before its picture
                    p = os.path.join(out, n[:-4] + ext)
                    if os.path.isfile(p):
                        tf.add(p, n[:-4] + ext)
    elif v == 'clean':
        T = inside('t/' + a.arg)
        out = inside('out/' + a.key)
        try:
            for n in [x for x in open(T + '/files.txt').read().split('\n') if x]:
                for ext in ('.exr', '.h', '.q', '.passes.exr'):      # render.py writes a stamp (.q) on the machine too, and with --passes the passes
                    q = os.path.join(out, n[:-4] + ext)
                    if os.path.exists(q):
                        os.remove(q)
        except OSError:
            pass
        shutil.rmtree(T, ignore_errors=True)
        podlib.say('cleaned')
    elif v == 'gc':
        keep = set((a.keep or '').split(','))
        for sub in ('jobs', 'out'):
            d = inside(sub)
            for n in (os.listdir(d) if os.path.isdir(d) else []):
                if n not in keep:
                    shutil.rmtree(os.path.join(d, n), ignore_errors=True)
        podlib.say('gc ok')
    elif v == 'put':
        p = inside(a.arg)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p + '.part', 'wb') as f:
            shutil.copyfileobj(sys.stdin.buffer, f)
        os.replace(p + '.part', p)
        podlib.touch(inside('hb'))
        podlib.say('put %d' % os.path.getsize(p))
    elif v == 'reset':
        pids = podlib.task_pids(R)
        for pid in pids:
            podlib.kill_tree(pid)
        shutil.rmtree(inside('t'), ignore_errors=True)
        os.makedirs(inside('t'), exist_ok=True)
        podlib.say('reset %d' % len(pids))
    elif v == 'cat':
        with open(inside(a.arg), 'rb') as f:
            shutil.copyfileobj(f, sys.stdout.buffer)
    else:
        raise SystemExit('unknown verb ' + v)


if __name__ == '__main__':
    main()
