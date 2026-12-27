"""A tiny scheduler for people who have none: runs `farm.py tick <request>` again and again until the request is finished.
Works on Windows, Linux and macOS (it replaces the series' watch.sh, which needed bash, tasklist and a fixed Python path).

    python farm/watch.py <request id> [--every=30] [--project=<project.json>] [--max-ticks=0] [--stop-on-exit]

Each tick is a separate process, so a crash of one never takes the loop down and nothing stays in memory between passes. The loop
ends (exit 0) when the request is done, stopped or has reached its ceiling, and (exit 2) when a tick is refused (the export changed) or the
request ended as blocked (nothing could be rented under its cap or ceiling for the request's no_rent_passes passes); a tick that fails (exit 1) is repeated after a growing wait
(30 s, 60 s, ... at most 30 min, as the series' watcher learned on 17 Dec 2026). After MAX_FAILS failures in a row it runs `stop`
itself, so machines are not left to run. Ctrl-C leaves the machines as they are: they delete themselves when the controller has been
silent for the request's `silent` seconds (default 600), or run `farm.py stop <request>`; --stop-on-exit does that for you.
It prints the tick's own JSON line when something changed (phase, frames in place, machines, what blocks) and, for tools/job.cjs,
a line `@progress {"done": n, "total": m}`; the last line is always the last tick's (or the stop's) JSON line.
Exit codes: 0 finished, 1 failed or cleanup unconfirmed, 2 refused or blocked for good, 3 --max-ticks used up with the request still running,
130 interrupted. Start it as a job (tools/job.cjs), never from a model's own loop.
"""
import json, os, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
MAX_FAILS = 6
END = ('done', 'done_with_left', 'stopped', 'budget_stop')
BLOCKED = 'blocked'            # ended by a rule: the export changed, or nothing could be rented for no_rent_passes passes in a row


def farm(cmd, rid, extra):
    r = subprocess.run([sys.executable, '-I', '-X', 'utf8', os.path.join(HERE, 'farm.py'), cmd, rid] + extra, capture_output=True, text=True)
    line = (r.stdout.strip().splitlines() or ['{}'])[-1]
    try:
        return r.returncode, json.loads(line), r.stderr
    except ValueError:
        return 1, {'error': 'no JSON answer'}, r.stderr + r.stdout


def main(argv):
    pos = [a for a in argv if not a.startswith('--')]
    opt = {a[2:].split('=', 1)[0]: (a[2:].split('=', 1) + [True])[1] for a in argv if a.startswith('--')}
    bad = set(opt) - {'every', 'project', 'work', 'max-ticks', 'stop-on-exit'}
    if len(pos) != 1 or bad:
        print(json.dumps(dict(error='usage: watch.py <request id> [--every=30] [--project=<project.json>] [--max-ticks=0] [--stop-on-exit]', unknown=sorted(bad))))
        return 1
    every = float(opt.get('every', 30))
    extra = ['--%s=%s' % (k, opt[k]) for k in ('project', 'work') if k in opt]
    fails, n, wait = 0, 0, every
    shown, res = None, {}

    def show(rc, res, force=False):
        """One line when something changed (phase, frames in place, machines, what blocks), not one a pass: a long request is thousands
        of passes. Progress goes out as the line tools/job.cjs reads (@progress), also only when it moved."""
        nonlocal shown
        fr, ma = res.get('frames') or {}, res.get('machines') or {}
        sig = (rc, res.get('phase'), fr.get('in_place'), ma.get('live'), res.get('blocked'), res.get('error'), res.get('refused'), res.get('left'), res.get('pending'))
        if sig == shown and not force:
            return
        if fr.get('total') and (shown is None or shown[2] != sig[2]):
            print('@progress ' + json.dumps(dict(done=fr.get('in_place') or 0, total=fr['total'])), flush=True)
        shown = sig
        print(json.dumps(res), flush=True)
    try:
        while True:
            n += 1
            rc, res, err = farm('tick', pos[0], extra)
            show(rc, res)
            if rc == 2 or (rc == 0 and res.get('phase') in END + (BLOCKED,)):
                result = 2 if rc == 2 or res.get('phase') == BLOCKED else 0
                if res.get('left') or res.get('pending') or (res.get('machines') or {}).get('live'):
                    # A budget stop can still be billing. Only retry deletion, never resume work.
                    left = res.get('left') or res.get('pending') or []
                    for attempt in range(MAX_FAILS):
                        if attempt:
                            time.sleep(every)
                        rc, res, _ = farm('stop', pos[0], extra)
                        show(rc, res)
                        if rc == 0 and not (res.get('left') or res.get('pending') or (res.get('machines') or {}).get('live')):
                            return result
                        left = res.get('left') or res.get('pending') or left
                    show(1, dict(res, left=left, error='Rentals may still be billing. Run farm.py stop %s and check the provider' % pos[0]), force=True)
                    return 1
                return result
            if rc == 1:
                fails += 1
                wait = min(1800, every * 2 ** fails)
                sys.stderr.write('tick failed (%d in a row): %s\n' % (fails, err[-300:]))
                if fails >= MAX_FAILS:
                    rc, res, _ = farm('stop', pos[0], extra)
                    show(rc, res, force=True)
                    return 1
            else:
                fails, wait = 0, every
            if opt.get('max-ticks') and n >= int(opt['max-ticks']):
                show(rc, res, force=True)
                return 3                                       # still running: the passes asked for are used up, the request is not finished
            time.sleep(wait)
    except KeyboardInterrupt:
        if opt.get('stop-on-exit'):
            rc, res, _ = farm('stop', pos[0], extra)
            print(json.dumps(res))
        else:
            sys.stderr.write('interrupted: the machines stay until they delete themselves or `farm.py stop %s` is run\n' % pos[0])
        return 130


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
