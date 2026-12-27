"""Delivers finished films, and keeps the one record of what was delivered.

    python tools/deliver.py record <ep> <lang> --stage=<encode|music|check|...> --files=<a>,<b> [--from='<json>'] [--project=..]
        Every finishing stage calls this for the files it wrote: size and sha256 go into the manifest with the stage
        and what the file was built from.
    python tools/deliver.py deliver <ep> <lang> [--to=<folder>] [--project=..]
        Copies the film's gated files to the project's deliver folder (project.json finish.deliver, default
        <work>/deliver/<lang>) and verifies each copy with an UNCACHED read. Refused (exit 2) without a passing full gate.
    python tools/deliver.py verify <file> (--sha256=<hex> | --against=<file>)
        Reads the file past the system's cache and compares. Exit 1 when it differs. No project needed.
    python tools/deliver.py hash <file>          the uncached sha256 of a file. No project needed.
    python tools/deliver.py list [--project=..]  the films in the manifest and where each stands.

Each prints ONE line of JSON on stdout; what a person reads goes to stderr. Exit 0 ok, 1 failed, 2 refused by a rule.

THE MANIFEST, <work>/deliverables.json, one per project:
    {"version": 1, "films": {"<ep>/<lang>": {"files": {"<file name>": {
        "file": full path, "size": bytes, "sha256": hex, "stage": which stage wrote it last, "built_from": {...}, "at": when,
        "delivered": {"to": full path, "at": when, "sha256": hex, "read": how the copy was read back}}}}}}
The course's delivery records were kept by hand in several places and drifted from the files (lab/understand/finish.json):
here every stage that changes a finished file writes the same record, and nothing else is the record.

WHY AN UNCACHED READ. On 24 Dec 2026 a copied file had one flipped bit and the hash check after the copy PASSED: the check
read the copy back from the system's cache, which still held the bytes as they were sent, not the bytes on the disk. So the
copy is flushed to the disk and then read back past the cache:
    Windows   CreateFile with FILE_FLAG_NO_BUFFERING, read into page-aligned memory
    Linux     open with O_DIRECT into page-aligned memory                                            (untested here)
    macOS     fcntl F_NOCACHE on the descriptor                                                        (untested here)
The source is read twice as well, once through the cache and once past it: two readings of one file that differ mean a
sick computer (memory or disk), not a bad copy, and the delivery stops with that message.

WHY THE GATE. A file is delivered only when <work>/<ep>/<lang>/gate.full.json, which tools/pipeline.cjs writes after a
full gate that it validated, names that very file with that very sha256, the gate result it speaks of is still the one
on disk, and the build was of the whole film (a --window build is a test). A file changed after its gate is refused.

The copy is made under a temporary name, verified, and only then given its name (a file already there is kept as
<name>.<id>.previous). If any file of a film fails, the ones already put in place are taken back. A file that is already
in the deliver folder with the very bytes of the gated one (read past the cache) is left as it is and listed under
"already_there": delivering a film twice sets nothing aside.
"""
import errno, hashlib, json, mmap, os, subprocess, sys, time, uuid

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import settings

CHUNK = 1 << 20          # a megabyte: a multiple of every sector size
pos, opt = settings.pos, settings.opt


def say(*a): print(*a, file=sys.stderr)


def done(obj, code=0):
    print(json.dumps(obj)); sys.exit(code)


def refuse(why, **extra):
    say('refused: ' + why); done(dict(refused=why, **extra), 2)


def now(): return time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())


# ---------------------------------------------------------------- reading a file, through the cache and past it
def sha256_cached(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for block in iter(lambda: f.read(CHUNK), b''): h.update(block)
    return h.hexdigest()


def _windows(path):
    import ctypes
    from ctypes import wintypes
    k = ctypes.WinDLL('kernel32', use_last_error=True)
    k.CreateFileW.restype = wintypes.HANDLE
    k.CreateFileW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE]
    k.ReadFile.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD), ctypes.c_void_p]
    k.CloseHandle.argtypes = [wintypes.HANDLE]
    GENERIC_READ, SHARE_READ, OPEN_EXISTING = 0x80000000, 0x1, 3
    NO_BUFFERING, SEQUENTIAL = 0x20000000, 0x08000000
    full = os.path.abspath(path)
    handle = k.CreateFileW('\\\\?\\' + full if not full.startswith('\\\\') else full, GENERIC_READ, SHARE_READ, None, OPEN_EXISTING, NO_BUFFERING | SEQUENTIAL, None)
    if handle == wintypes.HANDLE(-1).value or handle is None: raise OSError(ctypes.get_last_error(), 'cannot open %s without buffering' % path)
    h = hashlib.sha256(); mem = mmap.mmap(-1, CHUNK); buf = (ctypes.c_char * CHUNK).from_buffer(mem); got = wintypes.DWORD(0)
    try:
        remaining = os.path.getsize(path)
        while remaining:
            if not k.ReadFile(handle, buf, CHUNK, ctypes.byref(got), None):
                err = ctypes.get_last_error()
                raise OSError(err, 'unbuffered read of %s failed' % path)
            if got.value != min(remaining, CHUNK): raise OSError(errno.EIO, 'short unbuffered read of ' + path)
            h.update(mem[:got.value]); remaining -= got.value
    finally:
        k.CloseHandle(handle); del buf; mem.close()
    return h.hexdigest(), 'unbuffered read (Windows FILE_FLAG_NO_BUFFERING)'


def _linux(path):
    h = hashlib.sha256()
    fd = os.open(path, os.O_RDONLY | os.O_DIRECT)
    try:
        with mmap.mmap(-1, CHUNK) as mem:
            remaining = os.fstat(fd).st_size
            while remaining:
                n = os.readv(fd, [mem])
                if n != min(remaining, CHUNK): raise OSError(errno.EIO, 'short direct read of ' + path)
                h.update(mem[:n]); remaining -= n
    finally:
        os.close(fd)
    return h.hexdigest(), 'direct read (Linux O_DIRECT)'


def _mac(path):
    import fcntl
    h = hashlib.sha256(); fd = os.open(path, os.O_RDONLY)
    try:
        fcntl.fcntl(fd, 48, 1)                           # F_NOCACHE
        while True:
            block = os.read(fd, CHUNK)
            if not block: break
            h.update(block)
    finally:
        os.close(fd)
    return h.hexdigest(), 'uncached read (macOS F_NOCACHE)'


def sha256_uncached(path):
    """A cached hash cannot verify the disk, even after a request to drop cached pages."""
    try:
        if os.name == 'nt': return _windows(path)
        if sys.platform == 'darwin': return _mac(path)
        if sys.platform.startswith('linux'): return _linux(path)
        raise OSError(errno.ENOSYS, sys.platform)
    except (AttributeError, ImportError, OSError) as e:
        unsupported = not isinstance(e, OSError) or e.errno in (getattr(errno, 'ENOTSUP', -1), errno.ENOSYS, errno.EINVAL)
        raise RuntimeError('uncached read %s for %s: %s' % ('unsupported' if unsupported else 'failed', path, e)) from e


def copy_flushed(src, dst):
    """Copies src to a NEW file dst and pushes it to the disk before returning."""
    with open(src, 'rb') as a, open(dst, 'xb') as b:
        for block in iter(lambda: a.read(CHUNK), b''): b.write(block)
        b.flush(); os.fsync(b.fileno())


# ---------------------------------------------------------------- the manifest
def manifest_file(P): return os.path.join(P.work, 'deliverables.json')


def read_manifest(P):
    f = manifest_file(P)
    if not os.path.exists(f): return dict(version=1, films={})
    try:
        m = json.load(open(f, encoding='utf-8'))
        if not isinstance(m, dict) or not isinstance(m.get('films'), dict): raise ValueError('it holds no "films"')
        return m
    except ValueError as e:
        say('FAILED: the deliverables manifest cannot be read (%s): %s. Nothing was changed; repair or move it aside.' % (f, e)); done(dict(error='the deliverables manifest cannot be read: ' + f), 1)


def change_manifest(P, change):
    """Reads, changes and writes the manifest whole, one writer at a time (a short lock file beside it)."""
    f = manifest_file(P); os.makedirs(P.work, exist_ok=True); lock = f + '.writing'
    for attempt in range(300):
        try:
            fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY); os.write(fd, str(os.getpid()).encode()); os.close(fd); break
        except FileExistsError:
            time.sleep(0.1)
    else:
        say('FAILED: %s has been there for 30 s: another deliver.py is writing the manifest, or one died. Look, then remove that file.' % lock); done(dict(error='the manifest is held: ' + lock), 1)
    try:
        m = read_manifest(P); change(m)
        tmp = f + '.%d.tmp' % os.getpid()
        with open(tmp, 'w', encoding='utf-8', newline='\n') as out:
            json.dump(m, out, indent=1, ensure_ascii=False); out.flush(); os.fsync(out.fileno())
        os.replace(tmp, f)
        return m
    finally:
        os.remove(lock)


def film_of(m, ep, lang): return m['films'].setdefault(ep + '/' + lang, dict(files={}))


# ---------------------------------------------------------------- the commands
def cmd_record(P, ep, lang):
    files = [x for x in str(opt.get('files') or '').split(',') if x]; stage = opt.get('stage')
    if not files or not stage or stage is True: done(dict(error='record needs --stage=<name> and --files=<a>,<b>'), 1)
    try: built = json.loads(opt['from']) if isinstance(opt.get('from'), str) else {}
    except ValueError: done(dict(error='--from is not JSON'), 1)
    entries = {}
    for f in files:
        f = os.path.abspath(f)
        if not os.path.isfile(f) or not os.path.getsize(f): done(dict(error='not a file, or empty: ' + f), 1)
        name = os.path.basename(f)
        for folder in ('stage', 'stage_window'):
            base = P.out(ep, lang, folder)
            if os.path.normcase(f).startswith(os.path.normcase(base + os.sep)):
                name = os.path.relpath(f, base).replace(os.sep, '_')
                break
        entries[name] = dict(file=f, size=os.path.getsize(f), sha256=sha256_cached(f), stage=stage, built_from=built, at=now())

    def change(m):
        have = film_of(m, ep, lang)['files']
        for name, e in entries.items():
            old = have.get(name) or {}
            if old.get('delivered') and old.get('sha256') == e['sha256']: e['delivered'] = old['delivered']      # the same bytes: still the delivered file
            have[name] = e
    change_manifest(P, change)
    done(dict(ep=ep, lang=lang, stage=stage, recorded=sorted(entries), manifest=manifest_file(P)))


def current_gate(P, ep, lang, G):
    # Ask the gate's own code, including the bundle and the resolved theme, without opening a page.
    script = """
const [project, work, ep, lang] = process.argv.slice(1);
const rules = require('./rules.cjs');
rules.run(async () => {
  const r = await rules.gateOk(require('./lib.cjs').project({ project, work }), ep, lang);
  rules.out1(r.ok ? { ok: true, input_hash: r.gate.input_hash, standard_hash: r.gate.standard_hash } : r);
});
"""
    project = opt.get('project') or os.environ.get('FILM_PROJECT') or os.getcwd()
    r = subprocess.run(['node', '-e', script, '--', os.path.abspath(project), P.work, ep, lang],
                       cwd=os.path.dirname(os.path.abspath(__file__)), capture_output=True, encoding='utf-8')
    try: result = json.loads(r.stdout)
    except ValueError: refuse('cannot validate the current gate: ' + r.stderr[:300])
    if r.returncode or not result.get('ok'): refuse(result.get('why') or result.get('error') or 'cannot validate the current gate')
    if any(result[k] != G.get(k) for k in ('input_hash', 'standard_hash')):
        refuse('the full gate was made for other inputs or another standard')


def cmd_deliver(P, ep, lang):
    gate_record = P.out(ep, lang, 'gate.full.json')
    if not os.path.exists(gate_record): refuse('%s %s has no passing full gate (%s is missing): run tools/pipeline.cjs next %s --lang=%s until the full gate passes' % (ep, lang, gate_record, ep, lang))
    try: G = json.load(open(gate_record, encoding='utf-8'))
    except ValueError: refuse('the full gate record cannot be read (%s): run the full gate again' % gate_record)
    if not isinstance(G, dict) or G.get('pass') is not True or G.get('ep') != ep or G.get('lang') != lang or not isinstance(G.get('files'), dict) or not G['files']:
        refuse('the full gate record of %s %s is not a pass of this film with its files (%s)' % (ep, lang, gate_record))
    if G.get('window'): refuse('the build of %s %s was of a stretch of the film (%s s): a window build is a test and is never delivered' % (ep, lang, G['window']))
    gate_json = P.out(ep, lang, 'gate.json')
    try: live = json.load(open(gate_json, encoding='utf-8'))
    except (OSError, ValueError): refuse('the gate result %s is missing or cannot be read: run the full gate again' % gate_json)
    if not isinstance(live, dict) or live.get('pass') is not True or sha256_cached(gate_json) != G.get('gate_sha256'):
        refuse('the gate result changed since the full gate was recorded (%s): run the full gate again' % gate_json)

    to = os.path.abspath(opt['to']) if isinstance(opt.get('to'), str) else P.deliver(lang)
    run = uuid.uuid4().hex[:8]; plan = []
    for name, rec in sorted(G['files'].items()):
        src = rec.get('file')
        if os.path.basename(name) != name or not src or not os.path.isfile(src): refuse('the gated file %s is not there any more (%s)' % (name, src))
        cached = sha256_cached(src)
        if cached != rec.get('sha256'): refuse('%s changed after its full gate (it was %s, it is %s): run the full gate again' % (src, str(rec.get('sha256'))[:12], cached[:12]))
        direct, how = sha256_uncached(src)
        if direct != cached:
            say('FAILED: two readings of %s differ (through the cache %s, past it %s). The file on the disk is not what the computer believes: suspect its memory or its disk, and deliver nothing from it.' % (src, cached[:12], direct[:12]))
            done(dict(error='two readings of the source differ: ' + src, cached=cached, uncached=direct), 1)
        plan.append(dict(name=name, src=src, sha=cached, size=os.path.getsize(src)))

    current_gate(P, ep, lang, G)
    os.makedirs(to, exist_ok=True)
    lock = os.path.join(to, '.deliver.writing')
    try:
        with open(lock, 'x') as owner: owner.write(run)
    except FileExistsError: done(dict(error='delivery folder is held: ' + lock + ' (another delivery is running; if none is, one was cut short: delete that file)'), 1)
    try:
        if sha256_cached(gate_json) != G['gate_sha256']: refuse('the gate result changed during validation')
        install(P, ep, lang, G, to, plan, run)
    finally:
        with open(lock) as owner: ours = owner.read() == run
        if ours: os.remove(lock)


def install(P, ep, lang, G, to, plan, run):
    moved = []; method = None; kept = []

    def change(m):
        have = film_of(m, ep, lang)['files']
        for p in plan:
            e = have.get(p['name']) or {}
            if e.get('file') != p['src'] or e.get('sha256') != p['sha']:
                e = dict(file=p['src'], stage='deliver', built_from={}, at=stamp)
            e.update(size=p['size'], sha256=p['sha'], delivered=dict(to=p['to'], at=stamp, sha256=p['sha'], read=method))
            have[p['name']] = e
        film_of(m, ep, lang)['gate'] = dict(at=G.get('at'), input_hash=G.get('input_hash'), standard_hash=G.get('standard_hash'), gate_sha256=G.get('gate_sha256'))

    try:
        for p in plan:
            target = os.path.join(to, p['name']); tmp = target + '.' + run + '.tmp'; prev = target + '.' + run + '.previous'
            if os.path.isfile(target) and os.path.getsize(target) == p['size']:
                there, method = sha256_uncached(target)
                if there == p['sha']:                    # the very file is already there, as the disk holds it: nothing to copy, nothing set aside
                    p['to'] = target; p['previous'] = None; kept.append(p['name']); continue
            copy_flushed(p['src'], tmp)
            got, method = sha256_uncached(tmp)
            if got != p['sha']:
                os.replace(tmp, target + '.' + run + '.failed')
                raise RuntimeError('the copy of %s does not read back as its source (%s, read back %s; %s): kept as %s.%s.failed' % (p['name'], p['sha'][:12], got[:12], method, p['name'], run))
            identity = os.stat(tmp)
            had = os.path.exists(target)
            if had: os.replace(target, prev)
            moved.append(dict(target=target, prev=prev, had=had, identity=identity))
            os.replace(tmp, target)
            moved[-1]['identity'] = os.stat(target)          # some drives (FAT, exFAT) give a renamed file another number
            p['to'] = target; p['previous'] = prev if had else None
        stamp = now()
        change_manifest(P, change)
    except (OSError, RuntimeError, SystemExit) as e:
        for m in reversed(moved):                        # take back what was put in place: a film is delivered whole or not at all
            if os.path.exists(m['target']):
                if not os.path.samestat(os.stat(m['target']), m['identity']): continue
                os.replace(m['target'], m['target'] + '.' + run + '.failed')
            if m['had']: os.replace(m['prev'], m['target'])
        if isinstance(e, SystemExit): raise
        say('FAILED: ' + str(e)); done(dict(error=str(e), delivered=[]), 1)
    say('delivered %d files of %s %s to %s, each read back: %s' % (len(plan), ep, lang, to, method))
    done(dict(ep=ep, lang=lang, to=to, delivered=[p['name'] for p in plan], bytes=sum(p['size'] for p in plan), read=method,
              previous=[p['previous'] for p in plan if p['previous']], already_there=kept, manifest=manifest_file(P)))


def cmd_verify(path):
    if not os.path.isfile(path): done(dict(error='no such file: ' + path), 1)
    want = opt.get('sha256') if isinstance(opt.get('sha256'), str) else None
    if isinstance(opt.get('against'), str):
        if not os.path.isfile(opt['against']): done(dict(error='no such file: ' + opt['against']), 1)
        want = sha256_uncached(opt['against'])[0]
    if not want: done(dict(error='verify needs --sha256=<hex> or --against=<file>'), 1)
    got, how = sha256_uncached(path); ok = got == want.lower()
    say('%s: %s (%s)' % (path, 'the same' if ok else 'DIFFERENT: %s, expected %s' % (got[:16], want[:16]), how))
    done(dict(ok=ok, file=os.path.abspath(path), sha256=got, expected=want.lower(), read=how), 0 if ok else 1)


def cmd_list(P):
    m = read_manifest(P); films = {}
    for key, film in sorted(m['films'].items()):
        files = film.get('files') or {}
        films[key] = dict(files=len(files), delivered=sum(1 for e in files.values() if e.get('delivered')), stages=sorted({e.get('stage') for e in files.values() if e.get('stage')}))
        say('%-22s %d files, %d delivered' % (key, films[key]['files'], films[key]['delivered']))
    done(dict(manifest=manifest_file(P), films=films))


def main():
    KNOWN = dict(record=['project', 'work', 'stage', 'files', 'from'], deliver=['project', 'work', 'to'], verify=['sha256', 'against'], hash=[], list=['project', 'work'])
    verb = pos[0] if pos else None
    if verb not in KNOWN: say(__doc__); done(dict(error='which command? record, deliver, verify, hash or list'), 1)
    for k, v in opt.items():
        if k not in KNOWN[verb] or v is True: done(dict(error='no such option for %s, or an option without its value: --%s' % (verb, k)), 1)
    if verb in ('verify', 'hash'):
        if len(pos) != 2: done(dict(error='usage: deliver.py %s <file>' % verb), 1)
        if verb == 'verify': cmd_verify(pos[1])
        if not os.path.isfile(pos[1]): done(dict(error='no such file: ' + pos[1]), 1)
        h, how = sha256_uncached(pos[1]); done(dict(file=os.path.abspath(pos[1]), sha256=h, read=how))
    P = settings.project()
    if verb == 'list': cmd_list(P)
    if len(pos) != 3: done(dict(error='usage: deliver.py %s <ep> <lang>' % verb), 1)
    (cmd_record if verb == 'record' else cmd_deliver)(P, pos[1], pos[2])


if __name__ == '__main__':
    try: main()
    except (OSError, RuntimeError) as e: done(dict(error=str(e)), 1)
