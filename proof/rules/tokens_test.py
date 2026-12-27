"""Proof of tools/tokens.py, the meter (RULES.md, "Measuring").

    python proof/rules/tokens_test.py            the small synthetic transcripts in fixtures/tokens: a few seconds
    python proof/rules/tokens_test.py --real     also this machine's own project (12 GB, read only): the totals by day
                                                 against lab/tokens/usage.json, the cache's speed, the known offenders
    python proof/rules/tokens_test.py --write    only write the fixtures again from the description below

Exit code 0 only if every case passes. The fixtures are written from the description in this file (and written again
when they differ from it), so the numbers the cases expect and the files on disk cannot drift apart. Every case that
changes a file works on a copy in a temporary folder whose name has a space in it. The tool is given a temporary
folder of its own for the cache it keeps when no place is named, so a cache left in the system's temporary folder by
any other run cannot change what a case sees, and a case that fails leaves nothing there for the next run.
"""
import datetime
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ENGINE = os.path.dirname(os.path.dirname(HERE))
TOOL = os.path.join(ENGINE, 'tools', 'tokens.py')
FIXTURES = os.path.join(HERE, 'fixtures', 'tokens')
CONFIG = os.path.join(FIXTURES, 'claude')
PROJECT = os.path.join(CONFIG, 'projects', 'C--demo-film')
OTHER = os.path.join(CONFIG, 'projects', 'C--other-project')
POLICY = os.path.join(FIXTURES, 'policy.json')

# the transcripts of a real project, named in the environment (ENGINE_TRANSCRIPTS); without it the real audit is skipped
REAL = os.environ.get('ENGINE_TRANSCRIPTS') or ''
LAB = os.path.join(ENGINE, 'lab', 'tokens', 'usage.json')
REAL_OUT = os.path.join(ENGINE, 'proof', 'work', 'tokens', 'tokens.json')

FABLE = 'claude-fable-5-2'
OPUS = 'claude-opus-5-5-20261101'
SONNET = 'claude-sonnet-5-5'
HAIKU = 'claude-haiku-5-5'

SECRET = 'SECRET-TAIL-MARKER'
MAIN_PROMPT = 'Fix the film about the harbour at dawn, one shot for each line of the script.'.ljust(100, '.')
assert len(MAIN_PROMPT) == 100


# ------------------------------------------------------------------------------------------------- the fixtures

def stamp(day, minutes=0, hour=18):
    """A transcript timestamp on a day of December 2026, in UTC."""
    moment = datetime.datetime(2026, 12, day, hour, 0, tzinfo=datetime.timezone.utc) + datetime.timedelta(minutes=minutes)
    return moment.strftime('%Y-%m-%dT%H:%M:%S.000Z')


def local_day(text):
    """The local date of a timestamp, worked out here and not by the tool."""
    moment = datetime.datetime.fromisoformat(text.replace('Z', '+00:00'))
    return moment.astimezone().strftime('%Y-%m-%d')


class Fixture:
    """The transcripts as lines to write, and beside them what a correct meter must count."""

    def __init__(self):
        self.files = {}          # path relative to the project folder -> (lines, compact)
        self.expect = []         # one per model call that counts: thread, when, model, inp, cw, cr, out, shell
        self.images = []         # (thread, when, images)
        self.prompts = {}        # thread -> the first 100 characters of its prompt
        self.serial = 0

    def uuid(self):
        self.serial += 1
        return 'uuid-%05d' % self.serial

    def assistant(self, mid, when, model, inp, cw, cr, out, tools=(), block='text'):
        content = [{'type': 'tool_use', 'id': 'toolu_%s_%d' % (mid, i), 'name': name, 'input': {'command': 'x'}}
                   for i, name in enumerate(tools)]
        if not content and block == 'thinking':
            content = [{'type': 'thinking', 'thinking': '', 'signature': 'sig'}]
        if not content:
            content = [{'type': 'text', 'text': 'Done.'}]
        usage = {'input_tokens': inp, 'cache_creation_input_tokens': cw, 'cache_read_input_tokens': cr,
                 'output_tokens': out, 'service_tier': 'standard'}
        return {'parentUuid': 'p', 'isSidechain': False,
                'message': {'model': model, 'id': mid, 'type': 'message', 'role': 'assistant', 'content': content,
                            'stop_reason': 'tool_use' if tools else 'end_turn', 'usage': usage},
                'requestId': 'req_' + mid, 'type': 'assistant', 'uuid': self.uuid(), 'timestamp': when}

    def prompt(self, text, when):
        return {'parentUuid': None, 'isSidechain': False, 'type': 'user', 'message': {'role': 'user', 'content': text},
                'uuid': self.uuid(), 'timestamp': when}

    def result(self, when, images=0, text='ok'):
        inner = text
        if images:
            inner = [{'type': 'text', 'text': text}]
            inner += [{'type': 'image', 'source': {'type': 'base64', 'media_type': 'image/jpeg', 'data': 'AAAA'}}
                      for _ in range(images)]
        return {'parentUuid': 'p', 'isSidechain': False, 'type': 'user',
                'message': {'role': 'user', 'content': [{'tool_use_id': 'toolu_x', 'type': 'tool_result', 'content': inner}]},
                'uuid': self.uuid(), 'timestamp': when}

    def pasted(self, when):
        content = [{'type': 'text', 'text': 'Look at this frame.'},
                   {'type': 'image', 'source': {'type': 'base64', 'media_type': 'image/png', 'data': 'BBBB'}}]
        return {'parentUuid': 'p', 'isSidechain': False, 'type': 'user', 'message': {'role': 'user', 'content': content},
                'uuid': self.uuid(), 'timestamp': when}

    def counts(self, thread, when, model, inp, cw, cr, out, shell=0):
        self.expect.append({'thread': thread, 'when': when, 'model': model, 'inp': inp, 'cw': cw, 'cr': cr, 'out': out,
                            'shell': shell})

    def agent(self, name, prompt, model, calls, extra=()):
        """An agent's transcript: its prompt, then one line per call (when, inp, cw, cr, out, tools), then `extra`."""
        thread = 'a-session/subagents/' + name + '.jsonl'
        lines = [self.prompt(prompt, calls[0][0])]
        for index, (when, inp, cw, cr, out, tools) in enumerate(calls):
            lines.append(self.assistant('msg_%s_%d' % (name, index), when, model, inp, cw, cr, out, tools))
            lines.append(self.result(when))
            self.counts(thread, when, model, inp, cw, cr, out, 1 if 'Bash' in tools or 'PowerShell' in tools else 0)
        lines.extend(extra)
        self.files[thread] = (lines, True)
        self.prompts[thread] = ' '.join(prompt.split())[:100]
        return thread


def describe():
    f = Fixture()
    big = 999999
    usage_noise = {'input_tokens': big, 'cache_creation_input_tokens': big, 'cache_read_input_tokens': big,
                   'output_tokens': big}

    # The main session. msg_m1 is written on three lines, its output growing; msg_m4 is cut short here (output 1).
    main = 'a-session.jsonl'
    late = stamp(2, 30, hour=3)                                  # 03:30 UTC: the evening before in the Americas
    image_line = f.result(stamp(1, 3), images=2)
    pasted_line = f.pasted(stamp(1, 5))
    lines = [
        f.prompt(MAIN_PROMPT + SECRET + ' never shown', stamp(1, 0)),
        f.assistant('msg_m1', stamp(1, 1), FABLE, 100, 1000, 0, 10, block='thinking'),
        f.assistant('msg_m1', stamp(1, 1), FABLE, 100, 1000, 0, 10),
        f.assistant('msg_m1', stamp(1, 2), FABLE, 100, 1000, 0, 200, tools=['Bash']),
        image_line,
        f.assistant('msg_m2', stamp(1, 4), FABLE, 10, 0, 2000, 100, tools=['Read']),
        pasted_line,
        {'type': 'api-request-blob', 'sessionId': 's', 'hash': 'h',
         'message': {'role': 'assistant', 'id': 'msg_blob', 'content': [], 'usage': usage_noise}},
        {'parentUuid': 'p', 'type': 'progress', 'timestamp': stamp(1, 6),
         'data': {'message': {'type': 'assistant', 'message': {'id': 'msg_progress', 'usage': usage_noise}}}},
        'this line is not JSON {"type":"assistant","message":{"id":"msg_broken"',
        {'type': 'summary', 'summary': 'The harbour film', 'leafUuid': 'x'},
        f.assistant('msg_m3', late, FABLE, 0, 400, 1000, 20),
        {'parentUuid': 'p', 'type': 'assistant', 'uuid': f.uuid(), 'timestamp': stamp(3, 0),
         'message': {'model': FABLE, 'id': 'msg_no_usage', 'role': 'assistant', 'content': []}},
        {'parentUuid': 'p', 'type': 'assistant', 'uuid': f.uuid(),
         'message': {'model': FABLE, 'id': 'msg_no_time', 'role': 'assistant', 'content': [], 'usage': usage_noise}},
        f.assistant('msg_syn', stamp(3, 1), '<synthetic>', 0, 0, 0, 0),
        f.assistant('msg_m4', stamp(3, 2), FABLE, 5, 0, 0, 1),
    ]
    f.files[main] = (lines, True)
    f.prompts[main] = MAIN_PROMPT
    f.counts(main, stamp(1, 2), FABLE, 100, 1000, 0, 200, 1)
    f.counts(main, stamp(1, 4), FABLE, 10, 0, 2000, 100)
    f.counts(main, late, FABLE, 0, 400, 1000, 20)
    f.counts(main, stamp(3, 1), '<synthetic>', 0, 0, 0, 0)
    f.counts(main, stamp(3, 2), FABLE, 5, 0, 0, 3)                # the fork below holds the whole message: output 3
    f.images.append((main, stamp(1, 3), 2))
    f.images.append((main, stamp(1, 5), 1))

    # A fork of it: the same lines again (same ids), the whole msg_m4, and one call of its own. Written with spaces
    # after the commas and colons, as another writer of JSON would, and opening with a frame before the prompt.
    fork = 'b-fork.jsonl'
    whole_m4 = dict(lines[-1])
    whole_m4['message'] = json.loads(json.dumps(whole_m4['message']))
    whole_m4['message']['usage']['output_tokens'] = 3
    fork_lines = [f.prompt('<system-reminder>\nLinked sessions: none.\n</system-reminder>', stamp(1, 0))]
    fork_lines += lines[:-1]
    fork_lines += [whole_m4, f.assistant('msg_f1', stamp(3, 3), FABLE, 0, 0, 10000, 200, tools=['Edit'])]
    f.files[fork] = (fork_lines, False)
    f.prompts[fork] = MAIN_PROMPT
    f.counts(fork, stamp(3, 3), FABLE, 0, 0, 10000, 200)

    # Rule 1, shell: 70 calls, 50 of them a shell command. The twin has exactly 60 calls, all shell: not over 60.
    calls = [(stamp(1, i), 1, 0, 1000, 10, ('Bash',) if i < 50 else ('Read',)) for i in range(70)]
    f.agent('agent-shell', 'Wait for the render to finish, then report the result.', SONNET, calls)
    calls = [(stamp(1, i), 1, 0, 0, 1, ('Bash',)) for i in range(60)]
    f.agent('agent-shell-ok', 'Run the checks on episode e01 and report what failed.', HAIKU, calls)

    # Rule 2, context, and rule 5, model: four calls that carry 400,000 tokens, on the costliest model, to fix.
    calls = [(stamp(2, 0), 3, 400000, 0, 100, ('Read',))]
    calls += [(stamp(2, i), 3, 2000, 400000, 100, ('Edit',)) for i in (1, 2, 3)]
    f.agent('agent-big', 'Fix the review findings for episode e01.\n\nWork folder: C:/films/harbour', OPUS, calls)

    # Rule 1, expired: the context written again three times after the cache expired. The twin: twice.
    def expiring(day, rewrites):
        made = [(stamp(day, 0), 0, 100000, 0, 10, ())]
        for i in range(rewrites):
            made.append((stamp(day, 10 + 120 * i), 0, 500, 100000 + 500 * i, 10, ()))
            made.append((stamp(day, 90 + 120 * i), 0, 100500 + 500 * i, 0, 10, ()))
        return made
    f.agent('agent-expired', 'Translate the script of episode e02 into Spanish.', SONNET, expiring(2, 3))
    f.agent('agent-expired-twice', 'Translate the script of episode e03 into Spanish.', SONNET, expiring(3, 2))

    # Rule 4, images: 41 images shown. The twin: exactly 40.
    calls = [(stamp(3, i), 10, 0, 1000, 10, ('Read',)) for i in range(3)]
    extra = [f.result(stamp(3, 4), images=20), f.result(stamp(3, 5), images=20), f.pasted(stamp(3, 6))]
    thread = f.agent('agent-images', 'You are the cold reviewer of the finished film.', SONNET, calls, extra)
    f.images += [(thread, stamp(3, 4), 20), (thread, stamp(3, 5), 20), (thread, stamp(3, 6), 1)]
    extra = [f.result(stamp(3, 4), images=20), f.result(stamp(3, 5), images=20)]
    thread = f.agent('agent-images-ok', 'You are the cold reviewer of the second film.', SONNET, calls, extra)
    f.images += [(thread, stamp(3, 4), 20), (thread, stamp(3, 5), 20)]

    # Nothing wrong: a small job on the small model, and a decision on the costliest one.
    calls = [(stamp(3, i), 5, 0, 500, 20, ()) for i in range(2)]
    f.agent('agent-good', 'Summarise the notes of the last meeting in five lines.', HAIKU, calls)
    f.agent('agent-lead', 'Decide the scope of the next round of fixes.', OPUS, [(stamp(3, 9), 5, 0, 500, 20, ())])

    # A workflow's agent: first the request that started the workflow, which is not its prompt, then its own task
    # inside the harness's frame. And the workflow's journal, which is no transcript.
    relayed = ('[Workflow harness: user request] The harness relays, indented below, the user request that triggered '
               'this workflow run. Where the computed task conflicts with this request, this request wins:\n  '
               + SECRET + ' be ambitious')
    framed = ('[Workflow harness: computed task] The task text below was computed at runtime by a workflow script. '
              'The computed task text follows:\n  Assemble episode e03 from its script.')
    thread = f.agent('workflows/wf_1/agent-w', framed, SONNET, [(stamp(4, i), 2, 100, 900, 30, ('Write',)) for i in range(2)])
    f.files[thread][0].insert(0, f.prompt(relayed, stamp(4)))
    f.prompts[thread] = 'Assemble episode e03 from its script.'
    journal = [{'type': 'launched'}, {'type': 'started', 'key': 'k'}]
    f.files['a-session/subagents/workflows/wf_1/journal.jsonl'] = (journal, True)
    return f


def fixture_text(lines, compact):
    out = []
    for line in lines:
        if isinstance(line, str):
            out.append(line)
        elif compact:
            out.append(json.dumps(line, separators=(',', ':')))
        else:
            out.append(json.dumps(line))
    return '\n'.join(out) + '\n'


def write_if_different(path, text):
    data = text.encode('utf-8')
    try:
        with open(path, 'rb') as handle:
            if handle.read() == data:
                return False
    except OSError:
        pass
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'wb') as handle:
        handle.write(data)
    return True


def write_fixtures(f):
    written = 0
    for rel, (lines, compact) in f.files.items():
        written += write_if_different(os.path.join(PROJECT, *rel.split('/')), fixture_text(lines, compact))
    other = Fixture()
    lines = [other.prompt('Another project.', stamp(5)), other.assistant('msg_other', stamp(5), HAIKU, 1, 0, 0, 1)]
    written += write_if_different(os.path.join(OTHER, 'c-session.jsonl'), fixture_text(lines, True))
    policy = {'tiers': {'lead': None, 'standard': 'sonnet', 'small': 'haiku'},
              'kinds': {'fix': {'tier': 'lead', 'why': 'in this test a fix may use the lead model'},
                        'watch': {'script_only': True}}}
    written += write_if_different(POLICY, json.dumps(policy, indent=1) + '\n')
    return written


# --------------------------------------------------------------------------------------------- what is expected

def units(call):
    return call['inp'] + 1.25 * call['cw'] + 0.1 * call['cr'] + 5 * call['out']


def short(model):
    return re.sub(r'-\d{8}$', '', model).replace('claude-', '')


def expected_days(f, since=None, until=None):
    days = {}
    for call in f.expect:
        day = local_day(call['when'])
        if (since and day < since) or (until and day > until):
            continue
        total = days.setdefault(day, {'calls': 0, 'units': 0.0, 'main': 0.0, 'agents': 0.0, 'images': 0})
        total['calls'] += 1
        total['units'] += units(call)
        total['main' if '/' not in call['thread'] else 'agents'] += units(call)
    for thread, when, count in f.images:
        day = local_day(when)
        if (since and day < since) or (until and day > until):
            continue
        days.setdefault(day, {'calls': 0, 'units': 0.0, 'main': 0.0, 'agents': 0.0, 'images': 0})['images'] += count
    return days


# ------------------------------------------------------------------------------------------------ running the tool

def peak_memory(process):
    """The most memory the finished child ever held, in bytes, or None where it cannot be asked."""
    if os.name == 'nt':
        import ctypes
        from ctypes import wintypes

        class Counters(ctypes.Structure):
            _fields_ = [('cb', wintypes.DWORD), ('PageFaultCount', wintypes.DWORD)] + [
                (name, ctypes.c_size_t) for name in (
                    'PeakWorkingSetSize', 'WorkingSetSize', 'QuotaPeakPagedPoolUsage', 'QuotaPagedPoolUsage',
                    'QuotaPeakNonPagedPoolUsage', 'QuotaNonPagedPoolUsage', 'PagefileUsage', 'PeakPagefileUsage')]

        counters = Counters()
        counters.cb = ctypes.sizeof(counters)
        psapi = ctypes.WinDLL('psapi')
        psapi.GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.POINTER(Counters), wintypes.DWORD]
        if psapi.GetProcessMemoryInfo(int(process._handle), ctypes.byref(counters), counters.cb):
            return counters.PeakWorkingSetSize
        return None
    import resource
    most = resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss
    return most if sys.platform == 'darwin' else most * 1024


TOOL_TEMP = None         # the tool's own temporary folder during this test: set when the test starts


class Run:
    def __init__(self, arguments, cwd=None, config=None):
        env = dict(os.environ)
        env.pop('CLAUDE_CONFIG_DIR', None)
        if config:
            env['CLAUDE_CONFIG_DIR'] = config
        if TOOL_TEMP:
            for name in ('TMPDIR', 'TEMP', 'TMP'):
                env[name] = TOOL_TEMP
        started = time.time()
        process = subprocess.Popen([sys.executable, '-I', '-X', 'utf8', TOOL] + list(arguments), cwd=cwd or ENGINE,
                                   env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        out, err = process.communicate()
        self.seconds = time.time() - started
        self.memory = peak_memory(process)
        self.code = process.returncode
        self.out = out.decode('utf-8')
        self.err = err.decode('utf-8')
        self.one_line = self.out.count('\n') == 1 and self.out.endswith('\n')
        try:
            self.result = json.loads(self.out)
        except ValueError:
            self.result = None


CASES = []
FAILED = []
NOTES = []


def case(function):
    CASES.append(function)
    return function


def check(condition, what):
    if not condition:
        NOTES.append(what)


def same(got, want, what):
    check(got == want, '%s: got %r, expected %r' % (what, got, want))


def read_json(path):
    with open(path, 'r', encoding='utf-8') as handle:
        return json.load(handle)


def temporary():
    return os.path.realpath(tempfile.mkdtemp(prefix='tokens test '))


def default_caches():
    """The names in the folder where the tool keeps a cache when it is given no place for one."""
    try:
        return sorted(os.listdir(os.path.join(tempfile.gettempdir(), 'claude-tokens')))
    except OSError:
        return []


def ok(run, what):
    check(run.code == 0, '%s: exit %s, stderr: %s' % (what, run.code, run.err[-400:]))
    check(run.one_line and isinstance(run.result, dict), what + ': stdout is not one line of JSON: ' + run.out[:200])
    return run.code == 0 and isinstance(run.result, dict)


# ---------------------------------------------------------------------------------------------------- the cases

F = describe()


@case
def totals_and_days():
    """Every call once, in the right local day, with the right weights."""
    folder = temporary()
    try:
        out = os.path.join(folder, 'out put.json')
        run = Run(['--transcripts=' + PROJECT, '--no-cache', '--policy=none', '--json=' + out])
        if not ok(run, 'plain run'):
            return
        data = read_json(out)
        want = expected_days(F)
        same(sorted(data['by_day']), sorted(want), 'the days')
        for day, total in want.items():
            got = data['by_day'].get(day, {})
            same(got.get('calls'), total['calls'], day + ' calls')
            same(got.get('units'), round(total['units']), day + ' units')
            same(got.get('units_main'), round(total['main']), day + ' main units')
            agents = got.get('units_subagent', 0) + got.get('units_workflow_agent', 0)
            same(agents, round(total['agents']), day + ' agent units')
            same(got.get('images'), total['images'], day + ' images')
        same(data['totals']['calls'], len(F.expect), 'total calls')
        same(data['totals']['units'], round(sum(units(c) for c in F.expect)), 'total units')
        same(run.result['calls'], len(F.expect), 'calls in the result line')
        same(run.result['units'], data['totals']['units'], 'units in the result line')
        same(data['totals']['images'], sum(count for _, _, count in F.images), 'total images')
        same(data['totals']['input'], sum(c['inp'] for c in F.expect), 'input tokens')
        same(data['totals']['cache_write'], sum(c['cw'] for c in F.expect), 'cache write tokens')
        same(data['totals']['cache_read'], sum(c['cr'] for c in F.expect), 'cache read tokens')
        same(data['totals']['output'], sum(c['out'] for c in F.expect), 'output tokens')
        models = {}
        for c in F.expect:
            models[short(c['model'])] = models.get(short(c['model']), 0) + units(c)
        same(data['totals']['models'], {name: round(value) for name, value in models.items()}, 'units by model')
        same(data['totals']['units_workflow_agent'], round(sum(units(c) for c in F.expect if '/workflows/' in c['thread'])),
             'workflow agents')
        same(data['totals']['rewrites'], 5, 'cache rewrites (3 in one thread, 2 in its twin)')
        # Numbers worked out by hand, so the test does not only agree with itself.
        first_day = data['by_day'][local_day(stamp(1, 2))]
        same(first_day['units_main'], 2350 + 710 + (700 if local_day(stamp(2, 30, hour=3)) == local_day(stamp(1)) else 0),
             'the main thread on the first day (msg_m1 2,350 and msg_m2 710 units)')
        same(data['timezone'][:3], 'UTC', 'the time zone is named')
        for line in run.err.splitlines():
            check(len(line) <= 120, 'a line of the table is wider than 120 columns: ' + line)
        check('total' in run.err and 'weighted units' in run.err, 'the table and the totals block are printed')
    finally:
        shutil.rmtree(folder, ignore_errors=True)


@case
def forks_and_split_messages():
    """A message on three lines is one call; a fork's copies are not counted again; the larger output wins."""
    out = os.path.join(SCRATCH, 'forks.json')
    run = Run(['--transcripts=' + PROJECT, '--no-cache', '--policy=none', '--quiet', '--json=' + out])
    if not ok(run, 'run'):
        return
    same(run.err, '', '--quiet prints nothing on stderr')
    threads = {t['file']: t for t in read_json(out)['threads']}
    main = threads.get('a-session.jsonl', {})
    same(main.get('calls'), 5, 'calls of the main session (msg_m1 once, the synthetic one included)')
    same(main.get('output'), 200 + 100 + 20 + 0 + 3, 'output tokens of the main session (msg_m4 whole: 3)')
    same(main.get('shell_calls'), 1, 'shell calls of the main session')
    same(main.get('images'), 3, 'images of the main session, the fork repeats them')
    fork = threads.get('b-fork.jsonl', {})
    same(fork.get('calls'), 1, 'calls of the fork: only its own')
    same(fork.get('units'), 2000, 'units of the fork')
    same(fork.get('prompt'), MAIN_PROMPT, 'the fork\'s prompt, after the frame')
    same(sorted(threads), sorted(set(c['thread'] for c in F.expect)), 'the threads (the journal is none)')
    for name, thread in threads.items():
        same(thread['prompt'], F.prompts[name], 'prompt of ' + name)
        same(thread['kind'], 'main' if '/' not in name else 'workflow_agent' if '/workflows/' in name else 'subagent',
             'kind of ' + name)


@case
def dates():
    """--since and --until are local dates, both included; a bad date fails."""
    day = local_day(stamp(2))
    run = Run(['--transcripts=' + PROJECT, '--no-cache', '--policy=none', '--since=' + day, '--until=' + day,
               '--json=' + os.path.join(SCRATCH, 'dates.json')])
    if ok(run, 'one day'):
        want = expected_days(F, day, day)
        data = read_json(os.path.join(SCRATCH, 'dates.json'))
        same(sorted(data['by_day']), sorted(want), 'the days of a one day window')
        same(data['totals']['calls'], sum(d['calls'] for d in want.values()), 'calls in the window')
        same(data['totals']['units'], round(sum(d['units'] for d in want.values())), 'units in the window')
        same(run.result['from'], day, 'from')
    run = Run(['--transcripts=' + PROJECT, '--no-cache', '--since=' + local_day(stamp(3))])
    if ok(run, 'since'):
        want = expected_days(F, local_day(stamp(3)))
        same(run.result['calls'], sum(d['calls'] for d in want.values()), 'calls since the third day')
    run = Run(['--transcripts=' + PROJECT, '--no-cache', '--since=2027-01-01'])
    if ok(run, 'an empty window'):
        same(run.result['calls'], 0, 'calls in an empty window')
    run = Run(['--transcripts=' + PROJECT, '--no-cache', '--since=12/01/2026'])
    same(run.code, 1, 'exit code for a bad date')
    check(run.one_line and run.result and 'error' in run.result, 'a bad date gives one line of JSON with an error')


@case
def audit():
    """Each rule's breaker is found, its twin just under the threshold is not, the costliest first."""
    out = os.path.join(SCRATCH, 'audit.json')
    run = Run(['--transcripts=' + PROJECT, '--no-cache', '--policy=none', '--audit', '--json=' + out])
    if not ok(run, 'audit'):
        return
    data = read_json(out)
    broke = {os.path.basename(t['file'])[:-6]: [b['id'] for b in t['broke']] for t in data['audit']}
    same(broke, {'agent-shell': ['shell', 'model'], 'agent-big': ['context', 'model'], 'agent-expired': ['expired'],
                 'agent-images': ['images']}, 'the rule breakers and what they broke')
    same([os.path.basename(t['file'])[:-6] for t in data['audit']],
         ['agent-big', 'agent-expired', 'agent-shell', 'agent-images'], 'sorted by cost')
    same(run.result['breakers'], 4, 'breakers in the result line')
    rows = {os.path.basename(t['file'])[:-6]: t for t in data['audit']}
    big = rows.get('agent-big', {})
    same(big.get('calls'), 4, 'calls of the big thread')
    same(big.get('units'), 629512, 'units of the big thread')
    same(big.get('mean_context'), 401503, 'mean context of the big thread')
    same(big.get('model'), 'opus-5-5', 'model of the big thread')
    same(big.get('day'), local_day(stamp(2)), 'day of the big thread')
    same(big.get('prompt'), 'Fix the review findings for episode e01. Work folder: C:/films/harbour', 'prompt on one line')
    same(rows.get('agent-shell', {}).get('shell_calls'), 50, 'shell calls')
    same(rows.get('agent-expired', {}).get('rewrites'), 3, 'cache rewrites')
    same(rows.get('agent-images', {}).get('images'), 41, 'images')
    same(data['thresholds'], {'shell_thread_calls_over': 60, 'shell_share_over': 0.5, 'mean_context_over': 150000,
                              'rewrites_over': 2, 'images_over': 40}, 'the thresholds of RULES.md')
    table = run.err[run.err.find('Threads that broke a rule'):]
    check('Threads that broke a rule: 4' in table, 'the audit table has its heading')
    for name in ('Fix the review findings', 'Wait for the render', 'Translate the script of episode e02', 'cold reviewer'):
        check(name in table, 'the audit table shows the prompt: ' + name)
    for line in run.err.splitlines():
        check(len(line) <= 120, 'a line of the audit is wider than 120 columns: ' + line)
    run = Run(['--transcripts=' + PROJECT, '--no-cache', '--policy=none', '--audit', '--top=2'])
    if ok(run, 'audit --top=2'):
        table = run.err[run.err.find('Threads that broke a rule'):]
        check('Fix the review findings' in table and 'Translate the script of episode e02' in table,
              'the two costliest are shown')
        check('Wait for the render' not in table and 'cold reviewer' not in table, '--top=2 shows only two')
        same(run.result['breakers'], 4, 'breakers with --top=2')
    run = Run(['--transcripts=' + PROJECT, '--no-cache', '--policy=none'])
    check('Threads that broke a rule' not in run.err, 'no audit table without --audit')


@case
def policy_file():
    """A policy file changes what rule 5 allows: here a fix may use the lead model."""
    out = os.path.join(SCRATCH, 'policy.json')
    run = Run(['--transcripts=' + PROJECT, '--no-cache', '--policy=' + POLICY, '--json=' + out])
    if ok(run, 'with a policy'):
        broke = {os.path.basename(t['file'])[:-6]: [b['id'] for b in t['broke']] for t in read_json(out)['audit']}
        same(broke.get('agent-big'), ['context'], 'the big thread under a policy that gives fixes the lead tier')
        same(broke.get('agent-shell'), ['shell', 'model'], 'the shell thread: the policy names no tier for watch')
    run = Run(['--transcripts=' + PROJECT, '--no-cache', '--policy=' + os.path.join(SCRATCH, 'no such policy.json')])
    same(run.code, 1, 'exit code for a policy file that is not there')
    # A project whose standard tier is the costliest model: then that model on a fix is no breach.
    generous = os.path.join(SCRATCH, 'generous policy.json')
    with open(generous, 'w', encoding='utf-8') as handle:
        json.dump({'tiers': {'lead': None, 'standard': 'opus', 'small': 'haiku'},
                   'kinds': {'fix': {'tier': 'standard'}}}, handle)
    out = os.path.join(SCRATCH, 'generous.json')
    run = Run(['--transcripts=' + PROJECT, '--no-cache', '--policy=' + generous, '--json=' + out])
    if ok(run, 'with a generous policy'):
        broke = {os.path.basename(t['file'])[:-6]: [b['id'] for b in t['broke']] for t in read_json(out)['audit']}
        same(broke.get('agent-big'), ['context'], 'the big thread when the standard tier is the costliest model')


@case
def agents_started_from_a_brief():
    """Rule 5 for the engine's own agents: a prompt that only points at a brief of tools/brief.cjs names no work in
    words, so the kind is taken from the brief's file name, wherever in the prompt it stands."""
    folder = temporary()
    try:
        fresh = Fixture()
        work = 'C:\\films\\harbour work\\briefs\\'
        far = 'Read the brief at C:/' + 'a folder with a long name/' * 5 + 'briefs/summarise-20261225-191530-a1b2.md'
        check('summarise' not in far[:100], 'the far brief names its kind past the 100th character')
        agents = (
            ('agent-fix-costly', 'Read the brief at ' + work + 'fix-e02_1.2-en-20261225-191530-a1b2.md and do it.', OPUS),
            ('agent-fix-right', 'Read the brief at ' + work + 'fix-e02_1.2-en-20261225-191531-c3d4.md and do it.', SONNET),
            ('agent-far', far, SONNET),
            ('agent-decide', 'Read the brief at ' + work + 'decide-20261225-191532-e5f6.md and do it.', OPUS),
            ('agent-still', 'Read the brief at ' + work + 'review_still-e02_1.2-en-20261225-191533-a7b8.md.', OPUS),
            ('agent-grade', 'Read the brief at ' + work + 'grade-e02_1.2-en-20261225-191534-c9d0.md and do it.', SONNET),
            ('agent-words', 'Translate the script; the old notes are in briefs/Notes-1.md.', OPUS),
        )
        for name, prompt, model in agents:
            fresh.agent(name, prompt, model, [(stamp(1), 5, 0, 500, 20, ())])
        for rel, (lines, compact) in fresh.files.items():
            write_if_different(os.path.join(folder, 'tran scripts', *rel.split('/')), fixture_text(lines, compact))

        def verdicts(policy, what):
            out = os.path.join(folder, 'out.json')
            run = Run(['--transcripts=' + os.path.join(folder, 'tran scripts'), '--quiet', '--policy=' + policy,
                       '--json=' + out])
            if not ok(run, what):
                return {}
            rows = read_json(out)['threads']
            for row in rows:
                check(len(row['prompt']) <= 100, 'a prompt longer than 100 characters: ' + row['file'])
            return {os.path.basename(row['file'])[:-6]: (row['work'], row['work_tier'], row['work_from'],
                                                          [b['id'] for b in row['broke']]) for row in rows}

        same(verdicts('none', 'the table in tokens.py'), {
            'agent-fix-costly': ('fix', 'standard', 'brief', ['model']),
            'agent-fix-right': ('fix', 'standard', 'brief', []),
            'agent-far': ('summarise', 'small', 'brief', ['model']),
            'agent-decide': ('decide', 'lead', 'brief', []),
            'agent-still': ('review_still', 'standard', 'brief', ['model']),
            'agent-grade': (None, None, None, []),
            'agent-words': ('text', 'standard', 'words', ['model']),
        }, 'the kind of work, its tier, how it is known and what was broken, by the table')
        # A policy file comes first: here a fix may use the lead model, and it knows a kind the table does not.
        policy = os.path.join(folder, 'policy.json')
        with open(policy, 'w', encoding='utf-8') as handle:
            json.dump({'tiers': {'lead': None, 'standard': 'sonnet', 'small': 'haiku'},
                       'kinds': {'fix': {'tier': 'lead'}, 'grade': {'tier': 'small'}}}, handle)
        got = verdicts(policy, 'a policy file')
        same(got.get('agent-fix-costly'), ('fix', 'lead', 'brief', []), 'a fix on the costliest model under that policy')
        same(got.get('agent-grade'), ('grade', 'small', 'brief', ['model']), 'a kind only the policy file knows')
    finally:
        shutil.rmtree(folder, ignore_errors=True)


@case
def prompt_stays_short():
    """Nothing past the first 100 characters of a prompt reaches the screen, the JSON or the cache."""
    folder = temporary()
    try:
        out = os.path.join(folder, 'out.json')
        run = Run(['--transcripts=' + PROJECT, '--audit', '--json=' + out])
        if not ok(run, 'run'):
            return
        cache = os.path.join(folder, 'out.cache.json')
        check(os.path.isfile(cache), 'the cache is written beside the output')
        for name, text in (('stdout', run.out), ('stderr', run.err), ('the JSON', open(out, encoding='utf-8').read()),
                           ('the cache', open(cache, encoding='utf-8').read() if os.path.isfile(cache) else '')):
            check(SECRET not in text, 'text past the first 100 characters of a prompt is in ' + name)
        for thread in read_json(out)['threads']:
            check(len(thread['prompt']) <= 100, 'a prompt longer than 100 characters: ' + thread['file'])
    finally:
        shutil.rmtree(folder, ignore_errors=True)


@case
def cache():
    """A second run opens nothing; a file that grew is read from where the last run stopped; a file that was
    rewritten is read again; a file that went away takes its calls with it; a broken cache is only ignored."""
    folder = temporary()
    name = 'tran scripts ' + os.path.basename(folder)[-8:]
    leftover = os.path.join(TOOL_TEMP, 'claude-tokens', name + '.cache.json')
    try:
        copy = os.path.join(folder, name)
        shutil.copytree(PROJECT, copy)
        out = os.path.join(folder, 'out put', 'usage.json')
        arguments = ['--transcripts=' + copy, '--policy=none', '--json=' + out]
        count = len(F.files)
        calls = len(F.expect)
        total = round(sum(units(c) for c in F.expect))

        first = Run(arguments)
        if not ok(first, 'first run'):
            return
        same(first.result['read'], count, 'files read by the first run')
        same(first.result['cache'], os.path.join(folder, 'out put', 'usage.cache.json'), 'where the cache is')
        check(os.path.isfile(first.result['cache']), 'the cache file exists')

        second = Run(arguments)
        ok(second, 'second run')
        same(second.result['read'], 0, 'files read by the second run')
        same(second.result['bytes_read'], 0, 'bytes read by the second run')
        same((second.result['calls'], second.result['units']), (calls, total), 'the second run\'s totals')
        same(read_json(out)['by_day'], json.loads(json.dumps(read_json(out)['by_day'])), 'the JSON is whole')

        # A file grows by one call and by the start of a line that is still being written.
        target = os.path.join(copy, 'a-session', 'subagents', 'agent-good.jsonl')
        fresh = Fixture()
        line = json.dumps(fresh.assistant('msg_new', stamp(4, 30), HAIKU, 7, 0, 0, 1), separators=(',', ':')) + '\n'
        unfinished = json.dumps(fresh.assistant('msg_later', stamp(4, 31), HAIKU, 0, 0, 0, 100), separators=(',', ':'))
        with open(target, 'ab') as handle:
            handle.write(line.encode() + unfinished[:60].encode())
        third = Run(arguments)
        ok(third, 'after one file grew')
        same(third.result['read'], 1, 'files read after one grew')
        same(third.result['bytes_read'], len(line), 'only the new whole line is read')
        same((third.result['calls'], third.result['units']), (calls + 1, total + 12), 'totals after one more call')

        # The unfinished line is finished.
        with open(target, 'ab') as handle:
            handle.write(unfinished[60:].encode() + b'\n')
        fourth = Run(arguments)
        ok(fourth, 'after the line was finished')
        same(fourth.result['bytes_read'], len(unfinished) + 1, 'the finished line is read, once')
        same((fourth.result['calls'], fourth.result['units']), (calls + 2, total + 12 + 500),
             'totals after the finished line')

        # A file is rewritten at the same size: one number inside it changes.
        target = os.path.join(copy, 'b-fork.jsonl')
        with open(target, 'rb') as handle:
            data = handle.read()
        changed = data.replace(b'"cache_read_input_tokens": 10000, "output_tokens": 200',
                               b'"cache_read_input_tokens": 10000, "output_tokens": 300')
        check(changed != data and len(changed) == len(data), 'the fixture has the line this case rewrites')
        with open(target, 'wb') as handle:
            handle.write(changed)
        os.utime(target, (time.time() + 5, time.time() + 5))
        fifth = Run(arguments)
        ok(fifth, 'after a rewrite')
        same(fifth.result['read'], 1, 'files read after a rewrite')
        same(fifth.result['bytes_read'], len(data), 'the rewritten file is read from its start')
        same((fifth.result['calls'], fifth.result['units']), (calls + 2, total + 12 + 500 + 500), 'totals after a rewrite')

        # A file goes away.
        os.remove(os.path.join(copy, 'a-session', 'subagents', 'agent-lead.jsonl'))
        sixth = Run(arguments)
        ok(sixth, 'after a file went away')
        same(sixth.result['read'], 0, 'files read after one went away')
        same((sixth.result['calls'], sixth.result['units']), (calls + 1, total + 12 + 500 + 500 - 155),
             'totals without that file')
        same(sixth.result['files'], count - 1, 'files after one went away')

        # --cache names any other place.
        named = os.path.join(folder, 'my cache.json')
        seventh = Run(['--transcripts=' + copy, '--cache=' + named])
        ok(seventh, 'with --cache')
        check(os.path.isfile(named), '--cache writes the cache where it says')
        eighth = Run(['--transcripts=' + copy, '--cache=' + named])
        same(eighth.result['read'], 0, 'files read with the named cache')

        # A cache that is not JSON, and one made for another folder, are ignored.
        with open(first.result['cache'], 'w') as handle:
            handle.write('{"files": {"a-session.jsonl": ')
        ninth = Run(arguments)
        ok(ninth, 'with a broken cache')
        same(ninth.result['read'], count - 1, 'files read with a broken cache: all of them')
        same((ninth.result['calls'], ninth.result['units']), (sixth.result['calls'], sixth.result['units']),
             'totals with a broken cache')
        elsewhere = Run(['--transcripts=' + PROJECT, '--policy=none', '--cache=' + first.result['cache']])
        ok(elsewhere, 'with another folder\'s cache')
        same(elsewhere.result['read'], count, 'another folder\'s cache is not used')
        same((elsewhere.result['calls'], elsewhere.result['units']), (calls, total), 'totals with another folder\'s cache')


        # Without --json the cache is kept in the temporary folder, and a first run with --json starts from it.
        plain = Run(['--transcripts=' + copy])
        ok(plain, 'without --json')
        same(plain.result['cache'], leftover, 'where the cache is without --json')
        again = Run(['--transcripts=' + copy])
        same(again.result['read'], 0, 'files read by a second run without --json')
        fresh_out = os.path.join(folder, 'another place', 'usage.json')
        seeded = Run(['--transcripts=' + copy, '--json=' + fresh_out])
        ok(seeded, 'a first run with --json after runs without')
        same(seeded.result['read'], 0, 'files read when the temporary folder already has a cache')
        check(os.path.isfile(os.path.join(folder, 'another place', 'usage.cache.json')), 'and its own cache is written')

        without = Run(['--transcripts=' + copy, '--no-cache'])
        same(without.result['cache'], None, '--no-cache keeps none')
    finally:
        shutil.rmtree(folder, ignore_errors=True)
        if os.path.isfile(leftover):
            os.remove(leftover)


@case
def finding_the_project():
    """Without --transcripts the folder comes from the current folder, by Claude Code's naming, or a folder above."""
    folder = temporary()
    try:
        project = os.path.join(folder, 'film project (v2)')
        deep = os.path.join(project, 'sub folder', 'deeper')
        os.makedirs(deep)
        config = os.path.join(folder, 'claude home')
        name = re.sub(r'[^A-Za-z0-9]', '-', project)
        transcripts = os.path.join(config, 'projects', name)
        os.makedirs(transcripts)
        shutil.copy(os.path.join(PROJECT, 'b-fork.jsonl'), transcripts)
        for cwd in (project, deep):
            run = Run(['--no-cache'], cwd=cwd, config=config)
            if ok(run, 'from ' + cwd):
                same(os.path.normcase(run.result['transcripts']), os.path.normcase(transcripts),
                     'the folder found from ' + cwd)
                same(run.result['calls'], 6, 'calls found from ' + cwd)
        run = Run(['--no-cache'], cwd=folder, config=config)
        same(run.code, 1, 'exit code where no project is')
        check(run.one_line and run.result and 'error' in run.result, 'no project: one line of JSON with an error')
        run = Run(['--no-cache', '--transcripts=' + name], cwd=folder, config=config)
        if ok(run, 'a name from --list'):
            same(run.result['calls'], 6, 'calls found by name')
    finally:
        shutil.rmtree(folder, ignore_errors=True)


@case
def listing():
    """--list shows the project folders that exist, with their sizes."""
    run = Run(['--list'], config=CONFIG)
    if not ok(run, '--list'):
        return
    rows = {row['name']: row for row in run.result['projects']}
    same(sorted(rows), ['C--demo-film', 'C--other-project'], 'the projects listed')
    size = 0
    for folder, _, names in os.walk(PROJECT):
        size += sum(os.path.getsize(os.path.join(folder, name)) for name in names if name.endswith('.jsonl'))
    same(rows['C--demo-film']['bytes'], size, 'size of the demo project')
    same(rows['C--demo-film']['files'], len(F.files), 'files of the demo project')
    same(rows['C--other-project']['files'], 1, 'files of the other project')
    same(run.result['projects'][0]['name'], 'C--demo-film', 'the largest first')
    check('C--demo-film' in run.err and 'C--other-project' in run.err, 'the list is printed for a person')
    run = Run(['--list'], config=os.path.join(SCRATCH, 'no such home'))
    if ok(run, '--list with no projects folder'):
        same(run.result['projects'], [], 'no projects')


@case
def failures():
    """What cannot be done fails with exit code 1 and one line of JSON, never with a stack trace alone."""
    for arguments, what in ((['--transcripts=' + os.path.join(SCRATCH, 'not there')], 'a folder that is not there'),
                            (['--transcripts=' + PROJECT, '--no-such-option'], 'an option that does not exist'),
                            (['--transcripts=' + PROJECT, '--top=0', '--no-cache'], '--top=0'),
                            (['--transcripts=' + PROJECT, '--top=many', '--no-cache'], '--top=many')):
        run = Run(arguments)
        same(run.code, 1, 'exit code for ' + what)
        check(run.one_line and isinstance(run.result, dict) and 'error' in run.result,
              what + ': one line of JSON with an error')
    empty = os.path.join(SCRATCH, 'empty folder')
    os.makedirs(empty, exist_ok=True)
    run = Run(['--transcripts=' + empty, '--no-cache'])
    if ok(run, 'an empty folder'):
        same((run.result['files'], run.result['calls']), (0, 0), 'an empty folder holds nothing')
    run = Run(['--help'])
    check(run.code == 0 and run.one_line and '--audit' in run.err, '--help prints the commands on stderr')


@case
def large_files_are_streamed():
    """A transcript far larger than the memory the tool may use, with lines of many megabytes."""
    folder = temporary()
    try:
        fresh = Fixture()
        path = os.path.join(folder, 'big.jsonl')
        filler = 'x' * (6 << 20)
        with open(path, 'wb') as handle:
            def put(obj):
                handle.write(json.dumps(obj, separators=(',', ':')).encode() + b'\n')
            put(fresh.prompt('Render every shot and paste the logs.', stamp(1)))
            for index in range(20):
                put(fresh.assistant('msg_big_%d' % index, stamp(1, index), SONNET, 1, 0, 1000, 10, tools=['Bash']))
                put(fresh.result(stamp(1, index), text=filler))
            picture = fresh.result(stamp(1, 30), images=1)
            picture['message']['content'][0]['content'][1]['source']['data'] = 'A' * (8 << 20)
            put(picture)
        size = os.path.getsize(path)
        check(size > 120 << 20, 'the big file is big')
        run = Run(['--transcripts=' + folder, '--no-cache', '--quiet'])
        if not ok(run, 'the big file'):
            return
        same(run.result['calls'], 20, 'calls in the big file')
        same(run.result['units'], 20 * 151, 'units in the big file')
        same(run.result['bytes_read'], size, 'bytes read of the big file')
        if run.memory is None:
            NOTES.append('the memory of the child could not be measured on this system')
        else:
            check(run.memory < 100 << 20, 'peak memory %d MB reading a %d MB file' % (run.memory >> 20, size >> 20))
        check(run.seconds < 20, 'the big file took %.1f s' % run.seconds)
    finally:
        shutil.rmtree(folder, ignore_errors=True)


def write_lines(path, lines):
    """Writes a transcript from objects and raw bytes, one per line."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'wb') as handle:
        for line in lines:
            if not isinstance(line, bytes):
                line = json.dumps(line, separators=(',', ':')).encode()
            handle.write(line + b'\n')


@case
def hostile_lines():
    """A line no transcript should hold costs that line, never the whole run, and nothing a terminal would act on
    or a file could not hold reaches the screen or the JSON."""
    folder = temporary()
    try:
        fresh = Fixture()
        escape = chr(27)
        nasty = 'Fix' + escape + '[31m the' + chr(0) + ' film ' + chr(0xD83D) + ' now'

        def call(mid, when=stamp(1, 1), **message):
            line = fresh.assistant('msg_x', when, SONNET, 1, 0, 0, 9)
            line['message']['id'] = mid
            line['message'].update(message)
            return line

        def usage(inp, cw, cr, out):
            return {'input_tokens': inp, 'cache_creation_input_tokens': cw, 'cache_read_input_tokens': cr,
                    'output_tokens': out}

        not_text = fresh.prompt('x', stamp(1))
        not_text['message']['content'] = [{'type': 'text', 'text': 5}, {'type': 'text'}]
        odd_key = fresh.result(stamp(1, 2), images=2)
        odd_key['uuid'] = ['not', 'a', 'string']
        late_number = call('msg_number_time')
        late_number['timestamp'] = 1764612000
        deep = (b'{"type":"assistant","x":' + b'[' * 200000 + b']' * 200000 + b',"message":{"id":"msg_deep","usage":'
                b'{"output_tokens":9}},"timestamp":"' + stamp(1).encode() + b'"}')
        broken_text = (b'{"type":"assistant","message":{"id":"msg_\xff\xfe","usage":{"output_tokens":9}},"timestamp":"'
                       + stamp(1).encode() + b'"}')
        lines = [
            not_text,
            fresh.prompt(nasty, stamp(1)),
            call('msg_good'),
            call(['a', 'list']),
            call({'a': 'dict'}),
            call(5),
            call('msg_year_9999', when='9999-12-31T23:59:59.000Z'),
            call('msg_year_3500', when='3500-01-01T00:00:00.000Z'),
            late_number,
            call('msg_negative', usage=usage(-1000, -1, -5, 7)),
            call('msg_not_numbers', usage=usage(True, 1.5, '7', 2)),
            call('msg_long_model', model='claude-' + escape + '[2J' + 'x' * 500),
            call('msg_odd_blocks', content=[1, None, 'x', {'type': 'tool_use', 'name': ['Bash']}]),
            call('msg_split', usage=usage(1, 0, 0, 200)),
            call('msg_split', usage=usage(1, 0, 0, 10)),
            deep,
            broken_text,
            b'null',
            b'[]',
            b'"assistant"',
            b'\x00\x00\x00',
            b'',
            odd_key,
            fresh.result(stamp(1, 3), images=41),
        ]
        write_lines(os.path.join(folder, 'tran scripts', 'odd.jsonl'), lines)
        # Files that are not transcripts sit in the same folders and hold lines that look like calls.
        elsewhere = [call('msg_elsewhere', usage=usage(0, 0, 0, 1000))]
        write_lines(os.path.join(folder, 'tran scripts', 'notes.json'), elsewhere)
        write_lines(os.path.join(folder, 'tran scripts', 'odd', 'tool-results', 'out.txt'), elsewhere)
        counted = [(1, 9), (0, 7), (0, 2), (1, 9), (1, 9), (1, 200)]              # input and output of each call
        total = sum(inp + 5 * out for inp, out in counted)
        out = os.path.join(folder, 'out.json')
        arguments = ['--transcripts=' + os.path.join(folder, 'tran scripts'), '--policy=none', '--audit', '--json=' + out]
        run = Run(arguments)
        if not ok(run, 'odd lines'):
            return
        same((run.result['files'], run.result['calls'], run.result['units']), (1, len(counted), total),
             'files, calls and units: only the calls a transcript can hold, in the .jsonl file only')
        with open(out, 'rb') as handle:
            data = handle.read()
        try:
            text = data.decode('utf-8')
        except ValueError:
            text = ''
        check(text, 'the JSON is not UTF-8')
        thread = json.loads(text)['threads'][0] if text else {}
        same(thread.get('prompt'), 'Fix [31m the film now', 'the prompt without what is not printable')
        same(thread.get('output'), sum(out for _, out in counted), 'output tokens (the split message: 200, not 10)')
        same(thread.get('input'), sum(inp for inp, _ in counted), 'input tokens (a negative count is none)')
        same(thread.get('images'), 43, 'images (a line whose uuid is no string still counts once)')
        same(thread.get('shell_calls'), 0, 'shell calls (a tool whose name is no string is none)')
        for name in json.loads(text)['totals']['models'] if text else []:
            check(len(name) <= 40 and name.isprintable(), 'a model name too long or not printable: %r' % name[:60])
        for name, shown in (('stdout', run.out), ('stderr', run.err), ('the JSON', text)):
            check(escape not in shown and chr(0) not in shown, 'an escape or a NUL character is in ' + name)
        check('Fix [31m the film now' in run.err, 'the audit shows the cleaned prompt')
        again = Run(arguments)
        if ok(again, 'odd lines again'):
            same((again.result['read'], again.result['calls'], again.result['units']), (0, len(counted), total),
                 'the second run, from the cache')
    finally:
        shutil.rmtree(folder, ignore_errors=True)


@case
def damaged_cache():
    """A cache that is JSON but not what this tool writes is ignored whole: it must not stop every later run, and
    nothing in it reaches the report."""
    folder = temporary()
    try:
        out = os.path.join(folder, 'usage.json')
        cache = os.path.join(folder, 'usage.cache.json')
        arguments = ['--transcripts=' + PROJECT, '--policy=none', '--quiet', '--json=' + out]
        first = Run(arguments)
        if not ok(first, 'first run'):
            return
        sound = read_json(cache)
        want = (len(F.files), len(F.expect), round(sum(units(c) for c in F.expect)))

        def record(entry):
            return entry['calls']['msg_m2']

        damages = (
            ('calls are null', lambda e: e.update(calls=None)),
            ('a call cut short', lambda e: e['calls'].update(msg_m2=[1, 2])),
            ('a call at no time', lambda e: record(e).__setitem__(0, 'yesterday')),
            ('a call in the year 30 million', lambda e: record(e).__setitem__(0, 1e15)),
            ('a call with negative tokens', lambda e: record(e).__setitem__(5, -1000000)),
            ('a call with a model a page long', lambda e: record(e).__setitem__(1, 'm' * 5000)),
            ('a call with an escape sequence for a model', lambda e: record(e).__setitem__(1, 'm' + chr(27) + '[2J')),
            ('images cut short', lambda e: e.update(images=[[1]])),
            ('an image with a list for a key', lambda e: e['images'][0].__setitem__(0, ['x'])),
            ('an offset in words', lambda e: e.update(offset='x', size=1)),
            ('a negative size', lambda e: e.update(size=-1)),
            ('a kind of thread that does not exist', lambda e: e.update(kind='boss')),
            ('a prompt of 5,000 characters', lambda e: e.update(prompt=SECRET * 300)),
            ('a prompt with an escape sequence', lambda e: e.update(prompt='Fix ' + chr(27) + '[2J')),
            ('a kind of brief that is a sentence', lambda e: e.update(brief=SECRET + ' and more')),
            ('a kind of brief that is a number', lambda e: e.update(brief=5)),
            ('a field too many', lambda e: e.update(extra=1)),
            ('a field missing', lambda e: e.pop('tail')),
        )
        for what, damage in damages:
            changed = json.loads(json.dumps(sound))
            damage(changed['files']['a-session.jsonl'])
            with open(cache, 'w', encoding='utf-8') as handle:
                json.dump(changed, handle)
            run = Run(arguments)
            if not ok(run, 'a cache with ' + what):
                continue
            same((run.result['read'], run.result['calls'], run.result['units']), want,
                 'files read, calls and units with ' + what + ' in the cache')
            with open(out, encoding='utf-8') as handle:
                text = handle.read()
            check(SECRET not in text and chr(27) not in text and 'mmmmm' not in text,
                  'the report holds what was put into the cache: ' + what)
        again = Run(arguments)
        same(again.result['read'] if again.result else None, 0, 'the cache is whole again after the last run')
    finally:
        shutil.rmtree(folder, ignore_errors=True)


@case
def careless_caller():
    """What a caller got wrong is said at once, before any reading, and leaves nothing behind."""
    folder = temporary()
    try:
        a_file = os.path.join(folder, 'a file.txt')
        with open(a_file, 'w') as handle:
            handle.write('x')
        both = os.path.join(folder, 'both.json')
        refusals = (
            (['--since=2026-12-05', '--until=2026-12-01'], '--since after --until', 'after'),
            (['--json=' + folder], '--json that names a folder', 'cannot write'),
            (['--json=' + os.path.join(a_file, 'out.json')], '--json under a file', 'cannot write'),
            (['--json=' + both, '--cache=' + both], '--json and --cache the same file', 'same file'),
        )
        for arguments, what, word in refusals:
            run = Run(['--transcripts=' + PROJECT] + arguments)
            same(run.code, 1, 'exit code for ' + what)
            check(run.one_line and isinstance(run.result, dict) and word in run.result.get('error', ''),
                  '%s: one line of JSON with an error that says so: %s' % (what, run.out[:200]))
            check('reading' not in run.err and 'Traceback' not in run.err,
                  what + ' is refused before any reading, without a stack trace: ' + run.err[-200:])
        same(sorted(os.listdir(folder)), ['a file.txt'], 'what the refused runs left behind')
        os.chmod(a_file, stat.S_IREAD)
        run = Run(['--transcripts=' + PROJECT, '--no-cache', '--json=' + a_file])
        os.chmod(a_file, stat.S_IREAD | stat.S_IWRITE)
        same(run.code, 1, 'exit code for --json over a read only file')
        check(run.one_line and 'reading' not in run.err and 'Traceback' not in run.err,
              '--json over a read only file is refused before any reading: ' + run.err[-200:])
        with open(a_file) as handle:
            same(handle.read(), 'x', 'the read only file after the refused run')
        # A policy whose tiers are not words: those kinds keep the tier of the table, the run goes on.
        odd = os.path.join(folder, 'odd policy.json')
        with open(odd, 'w', encoding='utf-8') as handle:
            json.dump({'tiers': {'standard': 5, 'small': {'a': 1}}, 'kinds': {'fix': {'tier': ['lead']}, 'write': 7}},
                      handle)
        run = Run(['--transcripts=' + PROJECT, '--no-cache', '--quiet', '--policy=' + odd])
        if ok(run, 'a policy whose tiers are not words'):
            same(run.result['breakers'], 4, 'breakers under a policy whose tiers are not words')
        with open(odd, 'w', encoding='utf-8') as handle:
            handle.write('{"kinds": {"fix": ')
        run = Run(['--transcripts=' + PROJECT, '--no-cache', '--quiet', '--policy=' + odd])
        same(run.code, 1, 'exit code for a policy file cut short')
        check(run.one_line and 'Traceback' not in run.err, 'a policy file cut short: one line, no stack trace')
        run = Run(['--list', '--quiet'], config=CONFIG)
        if ok(run, '--list --quiet'):
            same(run.err, '', '--list --quiet prints nothing on stderr')
            same(len(run.result['projects']), 2, 'projects listed with --quiet')
    finally:
        shutil.rmtree(folder, ignore_errors=True)


@case
def many_at_once():
    """Eight runs at once on the same output and the same cache all succeed, the files they leave are whole, and a
    part file left by a run that was killed long ago is removed."""
    folder = temporary()
    try:
        out = os.path.join(folder, 'out put', 'usage.json')
        cache = os.path.join(folder, 'out put', 'usage.cache.json')
        os.makedirs(os.path.dirname(out))
        stale = [out + '.99999.part', cache + '.99998.part']
        fresh = cache + '.99997.part'
        for name in stale + [fresh]:
            with open(name, 'w') as handle:
                handle.write('{"cut sho')
        long_ago = time.time() - 7200
        for name in stale:
            os.utime(name, (long_ago, long_ago))
        command = [sys.executable, '-I', '-X', 'utf8', TOOL, '--transcripts=' + PROJECT, '--policy=none', '--quiet',
                   '--json=' + out]
        running = [subprocess.Popen(command, cwd=ENGINE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                   for _ in range(8)]
        for index, process in enumerate(running):
            printed, complaints = process.communicate()
            try:
                result = json.loads(printed)
            except ValueError:
                result = {}
            check(process.returncode == 0 and result.get('calls') == len(F.expect) and printed.count(b'\n') == 1,
                  'run %d of 8 at once: exit %s, %r %r' % (index + 1, process.returncode, printed[:120], complaints[-200:]))
        same(read_json(out)['totals']['calls'], len(F.expect), 'the output after eight runs at once')
        same(len(read_json(cache)['files']), len(F.files), 'the cache after eight runs at once')
        same(sorted(os.listdir(os.path.dirname(out))), sorted(['usage.json', 'usage.cache.json', os.path.basename(fresh)]),
             'the files left: no part file but the one a run could still be writing')
    finally:
        shutil.rmtree(folder, ignore_errors=True)


@case
def a_file_that_cannot_be_read():
    """A transcript another program holds locked is said, counted in the result line and left out; the run goes on."""
    if os.name != 'nt':
        return                                              # the lock below is the Windows one
    import msvcrt
    folder = temporary()
    try:
        copy = os.path.join(folder, 'tran scripts')
        shutil.copytree(PROJECT, copy)
        target = os.path.join(copy, 'a-session', 'subagents', 'agent-lead.jsonl')
        with open(target, 'rb+') as holder:
            msvcrt.locking(holder.fileno(), msvcrt.LK_NBLCK, os.path.getsize(target))
            run = Run(['--transcripts=' + copy, '--policy=none', '--no-cache', '--quiet'])
            holder.seek(0)
            msvcrt.locking(holder.fileno(), msvcrt.LK_UNLCK, os.path.getsize(target))
        if not ok(run, 'with a locked file'):
            return
        same(run.result['unreadable'], 1, 'unreadable files in the result line')
        same(run.result['files'], len(F.files) - 1, 'files that were read')
        same((run.result['calls'], run.result['units']), (len(F.expect) - 1, round(sum(units(c) for c in F.expect)) - 155),
             'calls and units without the locked file')
        check('agent-lead.jsonl' in run.err, 'the file that could not be read is named, also with --quiet')
        run = Run(['--transcripts=' + copy, '--policy=none', '--no-cache', '--quiet'])
        if ok(run, 'after the lock is gone'):
            same((run.result['unreadable'], run.result['calls']), (0, len(F.expect)), 'unreadable files and calls')
    finally:
        shutil.rmtree(folder, ignore_errors=True)


@case
def nothing_written_beside_the_transcripts():
    """The fixtures are as this file describes them after every case above: the tool wrote nothing there."""
    seen = []
    for folder, _, names in os.walk(FIXTURES):
        for name in names:
            seen.append(os.path.relpath(os.path.join(folder, name), FIXTURES).replace('\\', '/'))
    want = ['claude/projects/C--demo-film/' + rel for rel in F.files]
    want += ['claude/projects/C--other-project/c-session.jsonl', 'policy.json']
    same(sorted(seen), sorted(want), 'the files under fixtures/tokens')
    same(write_fixtures(F), 0, 'fixture files that changed during the test')


@case
def nothing_written_in_the_system_temporary_folder():
    """The cache the tool keeps when no place is named went to the folder this test gave it, nowhere else."""
    same(default_caches(), CACHES_BEFORE, 'the caches in the system\'s temporary folder, before and after')
    check(os.path.isdir(os.path.join(TOOL_TEMP, 'claude-tokens')), 'the tool kept its unnamed caches in the folder given')


@case
def source_is_plain():
    """No long dashes, no fixed time zone, and the audit's thresholds are named constants at the top."""
    source = open(TOOL, encoding='utf-8').read()
    for name in (TOOL, os.path.abspath(__file__)):
        text = open(name, encoding='utf-8').read()
        check(chr(0x2014) not in text and chr(0x2013) not in text, 'a long dash in ' + os.path.basename(name))
    check('timedelta(hours' not in source and 'timezone(' not in source, 'a fixed time zone in tokens.py')
    head = source[:source.find('\ndef ')]
    for name, value in (('SHELL_THREAD_CALLS_OVER', '60'), ('SHELL_SHARE_OVER', '0.5'), ('MEAN_CONTEXT_OVER', '150_000'),
                        ('REWRITES_OVER', '2'), ('IMAGES_OVER', '40'), ('AUDIT_TOP', '30'), ('PROMPT_CHARS', '100')):
        check(re.search(r'^%s = %s\b' % (name, value), head, re.M),
              'the constant %s = %s at the top of tokens.py' % (name, value))
    check('WORK_KINDS' in head and 'MODEL_COST' in head, 'the keyword table is at the top of tokens.py')


def real_data():
    """This machine's own project: the days up to 24 December against the lab's count, the cache, the offenders."""
    if not os.path.isdir(REAL) or not os.path.isfile(LAB):
        NOTES.append('the real transcripts or lab/tokens/usage.json are not on this machine')
        return
    arguments = ['--transcripts=' + REAL, '--audit', '--json=' + REAL_OUT]
    first = Run(arguments)
    if not ok(first, 'the real project'):
        return
    print('  first run: %.1f s, read %d of %d files (%.0f MB)' % (first.seconds, first.result['read'], first.result['files'],
                                                               first.result['bytes_read'] / 1e6))
    second = Run(arguments)
    ok(second, 'the real project again')
    print('  second run: %.1f s, read %d files (%.0f MB)' % (second.seconds, second.result['read'],
                                                             second.result['bytes_read'] / 1e6))
    check(second.seconds < 30, 'the second run took %.1f s, over 30' % second.seconds)
    check(second.result['bytes_read'] < 200e6, 'the second run read %.0f MB again' % (second.result['bytes_read'] / 1e6))
    data = read_json(REAL_OUT)
    same(data['timezone'], 'UTC-06:00', 'the lab counted days at UTC-6; this machine\'s zone')
    lab = read_json(LAB)['by_day']
    worst = 0.0
    lab_total = 0
    my_total = 0
    for key, theirs in sorted(lab.items()):
        if key > '12-24':
            continue
        mine = data['by_day'].get('2026-' + key)
        if mine is None:
            NOTES.append('day 2026-%s is missing' % key)
            continue
        off = abs(mine['units'] - theirs['weighted']) / theirs['weighted']
        worst = max(worst, off)
        lab_total += theirs['weighted']
        my_total += mine['units']
        check(off <= 0.005, '2026-%s: %d units against the lab\'s %d (%.2f%% apart)'
              % (key, mine['units'], theirs['weighted'], 100 * off))
        check(abs(mine['calls'] - theirs['calls']) <= 0.005 * theirs['calls'],
              '2026-%s: %d calls against the lab\'s %d' % (key, mine['calls'], theirs['calls']))
    print('  days up to 12-24: %d units against the lab\'s %d, the worst day %.3f%% apart'
          % (my_total, lab_total, 100 * worst))
    # The known offenders: agents that began on 6 to 8 December, 300 to 560 calls each, contexts near 500,000 tokens.
    shown = data['audit'][:30]
    known = [t for t in shown
             if '2026-12-06' <= t['day'] <= '2026-12-08' and t['kind'] != 'main' and 290 <= t['calls'] <= 560]
    heavy = [t for t in known if t['mean_context'] > 350000]
    print('  offenders of 6 to 8 December among the 30 costliest: %d, mean context %s' % (
        len(heavy), ', '.join('%dk' % round(t['mean_context'] / 1000) for t in heavy)))
    check(len(heavy) >= 12, 'only %d of the known offenders are among the 30 costliest rule breakers' % len(heavy))
    for thread in heavy:
        ids = [b['id'] for b in thread['broke']]
        check('context' in ids and 'shell' in ids,
              'an offender is not flagged for context and shell: %s %s' % (thread['file'], ids))
    table = first.err[first.err.find('Threads that broke a rule'):]
    check(table.count('Read the brief at') >= 5 and 'Assemble episode 2.1 part 1' in table,
          'the offenders are in the printed audit')
    for line in first.err.splitlines():
        check(len(line) <= 120, 'a line is wider than 120 columns: ' + line)
    for thread in data['threads']:
        check(len(thread['prompt']) <= 100, 'a prompt longer than 100 characters: ' + thread['file'])


if __name__ == '__main__':
    if write_fixtures(F) and '--write' not in sys.argv:
        print('fixtures written again from the description in this file')
    if '--write' in sys.argv:
        print('fixtures are in ' + FIXTURES)
        sys.exit(0)
    SCRATCH = temporary()
    TOOL_TEMP = os.path.join(SCRATCH, 'temp folder')
    os.makedirs(TOOL_TEMP)
    CACHES_BEFORE = default_caches()
    todo = list(CASES)
    if '--real' in sys.argv:
        todo.append(real_data)
    try:
        for function in todo:
            NOTES.clear()
            began = time.time()
            try:
                function()
            except Exception as problem:
                NOTES.append('the case itself broke: %s: %s' % (type(problem).__name__, problem))
            print('%-4s %s (%.1f s)' % ('ok' if not NOTES else 'FAIL', function.__name__, time.time() - began))
            for note in NOTES:
                print('     ' + note)
            if NOTES:
                FAILED.append(function.__name__)
    finally:
        shutil.rmtree(SCRATCH, ignore_errors=True)
    print('%d of %d cases passed' % (len(todo) - len(FAILED), len(todo)))
    sys.exit(1 if FAILED else 0)
