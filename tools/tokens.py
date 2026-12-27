"""The meter: where a Claude Code project's model tokens went, and which threads broke a rule (RULES.md, "Measuring").

It reads the session transcripts Claude Code keeps for a project (read only), counts every model call once, and reports
by day and in total. It needs nothing but Python's standard library, so the file can be copied anywhere and used on any
project.

    python tokens.py                                   the project the current folder belongs to
    python tokens.py --transcripts=<folder>            any folder of transcripts, or a name shown by --list
    python tokens.py --since=2026-12-01 --until=2026-12-08     local dates, both included
    python tokens.py --json=out.json                   write everything: days, totals, every thread, the audit
    python tokens.py --audit [--top=30]                list the threads that broke a rule, the costliest first
    python tokens.py --list                            the project folders that exist, with their sizes
    python tokens.py --quiet                           no tables, only the one line of JSON
    python tokens.py --cache=<file>                    where to keep the cache (--no-cache: do without one)
    python tokens.py --policy=<agents/policy.json>     the tiers to judge rule 5 by (--policy=none: the table below)

Result: one line of JSON on stdout. The tables a person reads go to stderr. Exit code 0 ok, 1 failed.
In that line `unreadable` counts the transcript files that could not be opened (held by another program, say): they
are named on stderr and their calls are missing from the count. What the caller got wrong (a date, an output file
that cannot be written, a policy file that is not one) fails at once, before anything is read.

What is counted. A model call is one assistant message with the usage the API reported for it. A transcript writes a
message on several lines (one per content block) and a forked or resumed session repeats the lines of the session it
came from, so calls are counted by message id: once, with the largest output reported, in the first file that holds
them. Weighted units make the four kinds of token comparable: input 1, cache write 1.25, cache read 0.1, output 5.
A thread is one transcript file: a main session or one agent. Days are local days of this machine. A line that is
not what Claude Code writes (no JSON, an id that is no text, a time no calendar holds) is skipped; it never stops
the run. Only files named *.jsonl are read.

The audit. Rules 1, 2 and 4 are counted. Rule 5 needs the kind of work a thread was started for: an agent started
from a brief of tools/brief.cjs is of the kind its brief file is named after; any other agent is judged by the words
in the first 100 characters of its prompt, and one with no such word is not judged. Main threads are never judged.
Nothing of a prompt beyond those 100 characters is kept or shown.

The cache. A full read of a large project takes minutes, so what was read is kept in a cache file: beside the --json
output when there is one (<name>.cache.json), otherwise in the system's temporary folder. A file whose size and
modification time are unchanged is not opened again, and a file that only grew is read from where the last run stopped.
A cache that is damaged, or made by another version, is ignored and written again. The cache and the --json output
are written whole or not at all, so runs at the same time, or a run that is killed, leave no half file.
"""
import argparse
import datetime
import hashlib
import json
import os
import re
import sys
import tempfile
import time

# ---- The price of a token, relative to one input token.
WEIGHT_INPUT = 1.0
WEIGHT_CACHE_WRITE = 1.25
WEIGHT_CACHE_READ = 0.1
WEIGHT_OUTPUT = 5.0

# ---- The audit's thresholds (RULES.md, "Measuring"). A thread breaks a rule when:
SHELL_THREAD_CALLS_OVER = 60        # rule 1: it made more calls than this ...
SHELL_SHARE_OVER = 0.5              #         ... and over this share of them ran a shell command
MEAN_CONTEXT_OVER = 150_000         # rule 2: its mean context (input + cache write + cache read) is over this
REWRITES_OVER = 2                   # rule 1: its context was written again after the cache expired more often than this
IMAGES_OVER = 40                    # rule 4: it was shown more images than this
AUDIT_TOP = 30                      # how many rule breakers --audit prints

# A call rewrote an expired cache when it wrote more than REWRITE_MIN_TOKENS to the cache, that was over
# REWRITE_MIN_SHARE of its whole context, and the call before it in the same thread already had that much cached.
REWRITE_MIN_TOKENS = 60_000
REWRITE_MIN_SHARE = 0.6

# The tools that run a shell command.
SHELL_TOOLS = ('Bash', 'PowerShell', 'BashOutput', 'KillShell', 'KillBash')

# How much of a thread's first prompt is kept and shown. Nothing beyond it is stored or printed anywhere.
PROMPT_CHARS = 100
# What Claude Code puts in front of a prompt's own words: skipped before those characters are taken. A workflow's
# agent is first handed the request that started the whole workflow (not its own job: skipped whole), then its task.
PROMPT_FRAMES = (
    re.compile(r'\s*<system-reminder>.*?</system-reminder>', re.S),
    re.compile(r'\s*\[Workflow harness[^\]]*user request\].*', re.S),
    re.compile(r'\s*\[Workflow harness.*?The computed task text follows:', re.S),
)
# A thread whose first lines hold no prompt at all gets none: this many lines handed to the model are looked at.
PROMPT_LOOK_LINES = 20
# A model's name is kept this long at most: it is printed in the tables.
MODEL_CHARS = 40

# ---- Rule 5: the cheapest model that can do the job. Edit these two tables to suit a project.
# What a model costs, by a word in its name: 1 small, 2 standard, 3 the costliest. A model not listed is not judged.
MODEL_COST = (
    ('haiku', 1),
    ('sonnet', 2),
    ('opus', 3),
    ('fable', 3),
)
# The tiers of agents/policy.json and the cost each one allows.
TIER_COST = {'small': 1, 'standard': 2, 'lead': 3}
# The kind of work. An agent started from a brief of tools/brief.cjs says it itself: its prompt points at the file
# <work>/briefs/<kind>-..., and that kind is taken as it stands (BRIEF_FILE finds it, in the prompt's first
# PROMPT_CHARS * PROMPT_SEARCH characters; only the kind is kept). Any other thread is judged from the first
# PROMPT_CHARS characters of its first prompt: the first row with a word found in it (lower case) wins. Columns: the
# kind as agents/policy.json names it, the tier it belongs to when no policy file says otherwise, the words that
# give it away.
WORK_KINDS = (
    ('decide', 'lead', ('decide', 'technical director', 'plan the', 'choose the', 'approve')),
    ('watch', 'small', ('wait for', 'wait until', 'watch the', 'monitor', 'poll ', 'keep checking', 'stuck check')),
    ('check', 'small', ('run the checks', 'run the tests', 'check whether', 'check that', 'verify that')),
    ('summarise', 'small', ('summarise', 'summarize', 'summary of', 'list the', 'inventory', 'extract the')),
    ('text', 'standard', ('translate', 'translation', 'rewrite the script', 'copy edit', 'proofread')),
    ('fix', 'standard', ('fix ', 'apply the findings', 'apply the listed', 'correct the')),
    ('review_cold', 'standard', ('review', 'contact sheet')),
    ('write', 'standard', ('assemble', 'assembling', 'builder', 'build ', 'write the', 'implement', 'improving')),
)
# The tier of the kinds of brief that the table above has no words for, when no policy file says otherwise.
BRIEF_TIERS = {'review_still': 'standard'}
BRIEF_FILE = re.compile(r'briefs[\\/]([a-z][a-z_]{0,29})-')
PROMPT_SEARCH = 20

# The rules a thread can break: id, rule number, what it means.
BREAKS = (
    ('shell', 1, 'more than %d calls, over half of them shell commands' % SHELL_THREAD_CALLS_OVER),
    ('context', 2, 'mean context over {:,} tokens'.format(MEAN_CONTEXT_OVER)),
    ('model', 5, 'a costly model on work the policy gives to a cheaper one'),
    ('expired', 1, 'context written again after the cache expired, more than %d times' % REWRITES_OVER),
    ('images', 4, 'more than %d images in one thread' % IMAGES_OVER),
)

CACHE_VERSION = 2
READ_BUFFER = 1 << 20
TAIL_BYTES = 4096
TABLE_WIDTH = 120
# Writing a file whole: how often the last step is tried again while another run holds the file, and how long a
# part file left by a run that was killed may lie about before the next run removes it.
REPLACE_TRIES = 10
REPLACE_WAIT = 0.2
STALE_PART_SECONDS = 3600

# The fields of a call as the cache keeps them: a list in this order.
TS, MODEL, INP, CW, CR, OUT, TOOLS, SHELL = range(8)


class Failed(Exception):
    """Something the caller must fix: printed as {"error": ...}, exit code 1."""


def say(text=''):
    """Text for a person goes to stderr; stdout carries only the one line of JSON."""
    sys.stderr.write(text + '\n')


# ---------------------------------------------------------------------------------------------- finding the transcripts

def projects_dir():
    """Where Claude Code keeps the transcripts of every project."""
    base = os.environ.get('CLAUDE_CONFIG_DIR') or os.path.join(os.path.expanduser('~'), '.claude')
    return os.path.join(base, 'projects')


def folder_name(path):
    """Claude Code's name for a project: every character of the absolute path that is not a letter or digit is '-'."""
    return re.sub(r'[^A-Za-z0-9]', '-', os.path.abspath(path))


def existing_projects():
    """{lower case name: real name} of the project folders that exist."""
    root = projects_dir()
    if not os.path.isdir(root):
        return {}
    names = {}
    for name in os.listdir(root):
        if os.path.isdir(os.path.join(root, name)):
            names[name.lower()] = name
    return names


def find_transcripts(given):
    """The folder to read: the one given, or the one of the project the current folder belongs to."""
    root = projects_dir()
    if given:
        if os.path.isdir(given):
            return os.path.abspath(given)
        by_name = os.path.join(root, given)
        if os.path.isdir(by_name):
            return by_name
        raise Failed('no such transcripts folder: ' + given)
    names = existing_projects()
    here = os.path.abspath(os.getcwd())
    folder = here
    while True:
        name = names.get(folder_name(folder).lower())
        if name:
            return os.path.join(root, name)
        parent = os.path.dirname(folder)
        if parent == folder:
            break
        folder = parent
    raise Failed('no transcripts found for ' + here + ' or a folder above it under ' + root
                 + ': name the folder with --transcripts=<folder>, or see what exists with --list')


def transcript_files(root):
    """Every .jsonl file under the folder, as (path relative to it with forward slashes, full path), sorted."""
    found = []
    for folder, _, names in os.walk(root):
        for name in names:
            if name.endswith('.jsonl'):
                full = os.path.join(folder, name)
                found.append((os.path.relpath(full, root).replace('\\', '/'), full))
    found.sort()
    return found


def thread_kind(rel):
    """A transcript is a main session, an agent started by a session, or an agent started by a workflow."""
    path = '/' + rel
    if '/workflows/' in path:
        return 'workflow_agent'
    if '/subagents/' in path:
        return 'subagent'
    return 'main'


def list_projects(quiet):
    """--list: the project folders that exist, the largest first."""
    root = projects_dir()
    names = existing_projects()
    mine = None
    try:
        mine = os.path.basename(find_transcripts(None))
    except Failed:
        pass
    rows = []
    for name in names.values():
        count = 0
        size = 0
        last = 0.0
        for _, full in transcript_files(os.path.join(root, name)):
            try:
                st = os.stat(full)
            except OSError:
                continue
            count += 1
            size += st.st_size
            last = max(last, st.st_mtime)
        rows.append({'name': name, 'files': count, 'bytes': size, 'last': local_day(last) if count else None,
                     'current': name == mine})
    rows.sort(key=lambda r: (-r['bytes'], r['name']))
    if quiet:
        return {'dir': root, 'projects': rows}
    say('Claude Code projects under ' + root)
    say('')
    say('%12s %7s  %-10s  %s' % ('size', 'files', 'last used', 'folder (* the current folder belongs to it)'))
    for r in rows:
        mark = '* ' if r['current'] else '  '
        say('%12s %7s  %-10s  %s%s' % (size_text(r['bytes']), '{:,}'.format(r['files']), r['last'] or '', mark,
                                       r['name']))
    if not rows:
        say('  (none)')
    return {'dir': root, 'projects': rows}


# ---------------------------------------------------------------------------------------------------- reading a file

def epoch(text):
    """A transcript's timestamp ("2026-12-07T15:04:05.123Z") as seconds since 1970, or None. A moment this machine
    cannot give a local day to (before 1970, or further ahead than its clock reaches) is no timestamp."""
    try:
        seconds = datetime.datetime.fromisoformat(text.replace('Z', '+00:00')).timestamp()
        if seconds <= 0:
            return None
        time.localtime(seconds)
    except (ValueError, AttributeError, TypeError, OverflowError, OSError):
        return None
    return seconds


def local_day(seconds):
    """The local date, in this machine's own time zone."""
    return time.strftime('%Y-%m-%d', time.localtime(seconds))


def prompt_head(text):
    """Two things from a prompt: the first PROMPT_CHARS characters of its own words, on one line, and the kind of
    brief it points at ('' when it points at none)."""
    framed = True
    while framed:
        framed = False
        for frame in PROMPT_FRAMES:
            found = frame.match(text)
            if found:
                text = text[found.end():]
                framed = True
    start = printable(text[:PROMPT_CHARS * PROMPT_SEARCH])
    brief = BRIEF_FILE.search(start)
    return ' '.join(start.split())[:PROMPT_CHARS], brief.group(1) if brief else ''


def printable(text):
    """The text with a space in place of every character a terminal would act on or a file could not hold: control
    characters, escape sequences, half of a surrogate pair. Transcripts hold whatever a tool printed."""
    return ''.join(letter if letter.isprintable() or letter.isspace() else ' ' for letter in text)


def worth_parsing(line, need_prompt):
    """Whether a line can hold a model call, the thread's first prompt or an image. Most of a transcript's bytes are
    tool results and request records that hold none of these, and a search of the raw line is far cheaper than
    parsing it. Quotes inside a JSON string are escaped, so these words only match where they are a key or a value."""
    if line.startswith(b'{"type":"') and not line.startswith((b'{"type":"assistant"', b'{"type":"user"')):
        return False
    if b'"assistant"' in line:
        return True
    if b'"user"' in line:
        return need_prompt or b'"image"' in line
    return False


def number(value):
    """A count of tokens as the API reports it: a whole number, never negative. Anything else counts as none."""
    return value if isinstance(value, int) and not isinstance(value, bool) and value > 0 else 0


def take_assistant(entry, obj, message):
    """One line of a model call. A call written on several lines keeps the usage of the line with the largest output."""
    usage = message.get('usage')
    mid = message.get('id')
    when = epoch(obj.get('timestamp'))
    if not mid or not isinstance(mid, str) or not isinstance(usage, dict) or not usage or when is None:
        return
    tools = 0
    shell = 0
    content = message.get('content')
    if isinstance(content, list):
        for block in content:
            if isinstance(block, dict) and block.get('type') == 'tool_use':
                tools += 1
                if block.get('name') in SHELL_TOOLS:
                    shell = 1
    out = number(usage.get('output_tokens'))
    have = entry['calls'].get(mid)
    if have is None:
        have = [when, '?', 0, 0, 0, 0, 0, 0]
        entry['calls'][mid] = have
    if out >= have[OUT]:
        have[TS] = when
        have[MODEL] = printable(str(message.get('model') or '?'))[:MODEL_CHARS]
        have[INP] = number(usage.get('input_tokens'))
        have[CW] = number(usage.get('cache_creation_input_tokens'))
        have[CR] = number(usage.get('cache_read_input_tokens'))
        have[OUT] = out
    have[TOOLS] += tools
    have[SHELL] |= shell


def take_user(entry, obj, message, fallback_key):
    """One line handed to the model: the thread's first prompt, and the images shown (pasted, or in a tool's result)."""
    content = message.get('content')
    texts = []
    shown = 0
    if isinstance(content, str):
        texts.append(content)
    elif isinstance(content, list):
        for block in content:
            if not isinstance(block, dict):
                continue
            kind = block.get('type')
            if kind == 'text' and isinstance(block.get('text'), str):
                texts.append(block['text'])
            elif kind == 'image':
                shown += 1
            elif kind == 'tool_result' and isinstance(block.get('content'), list):
                for part in block['content']:
                    if isinstance(part, dict) and part.get('type') == 'image':
                        shown += 1
    if entry['prompt'] is None:
        for text in texts:
            head, brief = prompt_head(text)
            if head:
                entry['prompt'] = head
                entry['brief'] = brief
                break
        entry['looked'] += 1
        if entry['prompt'] is None and entry['looked'] >= PROMPT_LOOK_LINES:
            entry['prompt'] = ''
    when = epoch(obj.get('timestamp'))
    if shown and when is not None:
        key = obj.get('uuid')
        entry['images'].append([key if key and isinstance(key, str) else fallback_key, when, shown])


def read_lines(full, rel, entry, progress):
    """Reads the file's complete lines from where the entry stopped, one line at a time, and adds what they hold."""
    offset = entry['offset']
    with open(full, 'rb', buffering=READ_BUFFER) as handle:
        handle.seek(offset)
        for line in handle:
            whole = line.endswith(b'\n')
            parsed = None
            if worth_parsing(line, entry['prompt'] is None):
                try:
                    parsed = json.loads(line)
                except (ValueError, RecursionError):        # not JSON, or nested deeper than Python follows
                    parsed = None
            if not whole and parsed is None:
                break                                   # a last line still being written: left for the next run
            line_at = offset
            offset += len(line)
            progress.add(len(line))
            if not isinstance(parsed, dict):
                continue
            message = parsed.get('message')
            if not isinstance(message, dict):
                continue
            if parsed.get('type') == 'assistant':
                take_assistant(entry, parsed, message)
            elif parsed.get('type') == 'user':
                take_user(entry, parsed, message, '%s@%d' % (rel, line_at))
    entry['offset'] = offset
    entry['tail'] = tail_hash(full, offset)


def tail_hash(full, offset):
    """A hash of the bytes just before `offset`: the next run uses it to see that the file only grew."""
    start = max(0, offset - TAIL_BYTES)
    with open(full, 'rb') as handle:
        handle.seek(start)
        return hashlib.sha1(handle.read(offset - start)).hexdigest()


def new_entry(rel):
    return {'size': 0, 'mtime': 0, 'offset': 0, 'tail': '', 'kind': thread_kind(rel), 'prompt': None, 'brief': '',
            'looked': 0,
            'calls': {}, 'images': []}


class Progress:
    """Says how far the reading is, at most every few seconds, so a long first read is not silent."""

    def __init__(self, total_bytes, total_files, quiet):
        self.total_bytes = total_bytes
        self.total_files = total_files
        self.bytes = 0
        self.files = 0
        self.quiet = quiet
        self.started = time.time()
        self.last = self.started
        self.look_at = 0

    def add(self, count):
        self.bytes += count
        if self.bytes < self.look_at:
            return
        self.look_at = self.bytes + (32 << 20)          # look at the clock every 32 MB, not on every line
        now = time.time()
        if now - self.last >= 5 and not self.quiet:
            self.last = now
            say('  reading: %s of %s, file %d of %d, %d s' % (size_text(self.bytes), size_text(self.total_bytes),
                                                             self.files + 1, self.total_files, now - self.started))


def scan(root, cache, quiet):
    """Brings the cache up to date with the files on disk. Returns (entries by relative path, what was read)."""
    old = cache.get('files', {}) if cache else {}
    todo = []
    entries = {}
    total_bytes = 0
    for rel, full in transcript_files(root):
        try:
            st = os.stat(full)
        except OSError:
            continue
        total_bytes += st.st_size
        entry = old.get(rel)
        if entry and entry['size'] == st.st_size and entry['mtime'] == st.st_mtime_ns:
            entries[rel] = entry                                         # unchanged: not opened
            continue
        grew = bool(entry) and st.st_size > entry['size'] and st.st_size >= entry['offset']
        if grew:
            try:
                grew = tail_hash(full, entry['offset']) == entry['tail']
            except OSError:
                grew = False
        if not grew:
            entry = new_entry(rel)                                       # new, or rewritten: read from the start
        todo.append((rel, full, entry, st))
    progress = Progress(sum(st.st_size - entry['offset'] for _, _, entry, st in todo), len(todo), quiet)
    if todo and not quiet:
        say('reading %d of %d transcript files (%s of %s); the rest is in the cache'
            % (len(todo), len(entries) + len(todo), size_text(progress.total_bytes), size_text(total_bytes)))
    unreadable = 0
    for rel, full, entry, st in todo:
        try:
            read_lines(full, rel, entry, progress)
        except OSError as problem:
            say('cannot read ' + rel + ': ' + str(problem) + ': its calls are not counted')
            unreadable += 1
            continue
        entry['size'] = st.st_size
        entry['mtime'] = st.st_mtime_ns
        entries[rel] = entry
        progress.files += 1
    read = {'files': len(entries), 'bytes': total_bytes, 'read': progress.files, 'bytes_read': progress.bytes,
            'unreadable': unreadable}
    return entries, read


# ----------------------------------------------------------------------------------------------------------- the cache

def scan_settings():
    """What the cached numbers depend on besides the files: a change here makes the cache worthless."""
    frames = [frame.pattern for frame in PROMPT_FRAMES]
    text = json.dumps([CACHE_VERSION, sorted(SHELL_TOOLS), PROMPT_CHARS, PROMPT_LOOK_LINES, frames,
                       BRIEF_FILE.pattern, PROMPT_SEARCH, MODEL_CHARS])
    return hashlib.sha1(text.encode()).hexdigest()[:12]


def default_cache(root):
    return os.path.join(tempfile.gettempdir(), 'claude-tokens', os.path.basename(root) + '.cache.json')


def cache_path(root, args):
    """Beside the --json output when there is one, otherwise in the temporary folder; --cache names it outright."""
    if args.no_cache:
        return None
    if args.cache:
        return os.path.abspath(args.cache)
    if args.json:
        return os.path.splitext(os.path.abspath(args.json))[0] + '.cache.json'
    return default_cache(root)


def load_cache(path, root):
    """The cache, if the file is one of ours, for this folder, made with these settings. Anything else is ignored."""
    try:
        with open(path, 'r', encoding='utf-8') as handle:
            cache = json.load(handle)
    except (OSError, ValueError):
        return None
    if not isinstance(cache, dict) or not isinstance(cache.get('files'), dict):
        return None
    if cache.get('settings') != scan_settings() or cache.get('root') != os.path.normcase(root):
        return None
    for entry in cache['files'].values():
        if not sound_entry(entry):
            return None
    return cache


def whole_number(value):
    return isinstance(value, int) and not isinstance(value, bool) and value >= 0


def a_moment(value):
    """Seconds since 1970 that this machine can give a local day to."""
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not value > 0:
        return False
    try:
        time.localtime(value)
    except (OverflowError, OSError, ValueError):
        return False
    return True


def sound_entry(entry):
    """Whether a cache entry has the shape this tool writes. A cache damaged on disk, or edited by hand, must not
    stop every later run or put into the report what the reading would never have kept."""
    if not isinstance(entry, dict) or set(entry) != set(new_entry('')):
        return False
    if not all(whole_number(entry[key]) for key in ('size', 'mtime', 'offset', 'looked')):
        return False
    if not isinstance(entry['tail'], str) or entry['kind'] not in ('main', 'subagent', 'workflow_agent'):
        return False
    prompt = entry['prompt']
    if prompt is not None:
        if not isinstance(prompt, str) or len(prompt) > PROMPT_CHARS or prompt != printable(prompt):
            return False
    if not isinstance(entry['brief'], str) or not re.fullmatch(r'([a-z][a-z_]{0,29})?', entry['brief']):
        return False
    if not isinstance(entry['calls'], dict) or not isinstance(entry['images'], list):
        return False
    for rec in entry['calls'].values():
        if not isinstance(rec, list) or len(rec) != 8 or not a_moment(rec[TS]) or not isinstance(rec[MODEL], str):
            return False
        if len(rec[MODEL]) > MODEL_CHARS or rec[MODEL] != printable(rec[MODEL]):
            return False
        if not all(whole_number(value) for value in rec[INP:]):
            return False
    for shown in entry['images']:
        if not isinstance(shown, list) or len(shown) != 3 or not isinstance(shown[0], str):
            return False
        if not a_moment(shown[1]) or not whole_number(shown[2]):
            return False
    return True


def write_whole(path, write):
    """Writes a file whole or not at all: `write(handle)` fills a part file beside it, which then takes its place.
    Another run may hold the file at that moment (two runs at once, on Windows), so the last step is tried again
    for a moment. Part files a killed run left behind are removed. Raises OSError when it cannot be done."""
    partial = '%s.%d.part' % (path, os.getpid())
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(partial, 'w', encoding='utf-8', errors='replace') as handle:
            write(handle)
        for attempt in range(REPLACE_TRIES):
            try:
                os.replace(partial, path)
                break
            except PermissionError:
                if attempt == REPLACE_TRIES - 1:
                    raise
                time.sleep(REPLACE_WAIT)
    except OSError:
        try:
            os.remove(partial)
        except OSError:
            pass
        raise
    remove_stale_parts(path)


def remove_stale_parts(path):
    """Removes the part files of `path` that are older than STALE_PART_SECONDS: no run is still writing those."""
    folder = os.path.dirname(path)
    pattern = re.compile(re.escape(os.path.basename(path)) + r'\.\d+\.part$')
    try:
        for name in os.listdir(folder):
            full = os.path.join(folder, name)
            if pattern.match(name) and time.time() - os.stat(full).st_mtime > STALE_PART_SECONDS:
                os.remove(full)
    except OSError:
        pass


def writable(path, what):
    """Fails now, before minutes of reading, when `path` cannot be written. Leaves nothing behind but its folder."""
    probe = '%s.%d.part' % (path, os.getpid())
    try:
        if os.path.isdir(path):
            raise OSError('it is a folder')
        if os.path.exists(path) and not os.access(path, os.W_OK):
            raise OSError('the file there is read only')
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(probe, 'w', encoding='utf-8'):
            pass
        os.remove(probe)
    except OSError as problem:
        raise Failed('cannot write %s %s: %s' % (what, path, problem))


def save_cache(path, root, entries):
    """Writes the cache whole or not at all. A cache that cannot be written costs the next run its time, no more."""
    cache = {'cache': 'tokens.py', 'settings': scan_settings(), 'root': os.path.normcase(root), 'files': entries}
    try:
        write_whole(path, lambda handle: json.dump(cache, handle, separators=(',', ':')))
    except OSError as problem:
        say('the cache was not written (' + str(problem) + '): the next run reads everything again')


# ---------------------------------------------------------------------------------------------------------- adding up

def units(tokens):
    """The weighted units of [input, cache write, cache read, output] tokens."""
    return (WEIGHT_INPUT * tokens[0] + WEIGHT_CACHE_WRITE * tokens[1] + WEIGHT_CACHE_READ * tokens[2]
            + WEIGHT_OUTPUT * tokens[3])


def short_model(name):
    """claude-opus-5-5-20261101 -> opus-5-5"""
    name = re.sub(r'-\d{8}$', '', name)
    return name[7:] if name.startswith('claude-') else name


def merge_calls(entries):
    """Every call once. Files are taken in the order of their paths; a call seen again keeps its first file and takes
    the usage of the copy with the largest output. Returns a list of calls, each a dict."""
    by_id = {}
    for rel in sorted(entries):
        for mid, rec in entries[rel]['calls'].items():
            have = by_id.get(mid)
            if have is None:
                by_id[mid] = {'thread': rel, 'rec': rec, 'shell': rec[SHELL]}
            else:
                if rec[OUT] >= have['rec'][OUT]:
                    have['rec'] = rec
                have['shell'] |= rec[SHELL]
    calls = []
    for have in by_id.values():
        rec = have['rec']
        context = rec[INP] + rec[CW] + rec[CR]
        calls.append({'thread': have['thread'], 'ts': rec[TS], 'day': local_day(rec[TS]),
                      'model': short_model(rec[MODEL]), 'inp': rec[INP], 'cw': rec[CW], 'cr': rec[CR], 'out': rec[OUT],
                      'context': context, 'shell': have['shell'], 'rewrite': False})
    calls.sort(key=lambda c: (c['thread'], c['ts']))
    before = None
    for call in calls:
        if (before is not None and before['thread'] == call['thread'] and call['cw'] > REWRITE_MIN_TOKENS
                and call['cw'] > REWRITE_MIN_SHARE * call['context']
                and before['cr'] + before['cw'] > REWRITE_MIN_TOKENS):
            call['rewrite'] = True                      # most of a large context written again: the cache had expired
        before = call
    return calls


def merge_images(entries):
    """Every line with images once, in its first file: (thread, day, images)."""
    seen = set()
    shown = []
    for rel in sorted(entries):
        for key, when, count in entries[rel]['images']:
            if key in seen:
                continue
            seen.add(key)
            shown.append((rel, local_day(when), count))
    return shown


def new_sum():
    """An empty sum. Tokens are added up as whole numbers: [input, cache write, cache read, output], for everything,
    for each kind of thread and for each model. The units are worked out once, at the end, from these."""
    return {'calls': 0, 'tokens': [0, 0, 0, 0], 'kinds': {}, 'models': {}, 'images': 0, 'rewrites': 0,
            'rewrite_tokens': 0, 'big_context_calls': 0}


def add_call(total, call, kind):
    total['calls'] += 1
    by_kind = total['kinds'].setdefault(kind, [0, 0, 0, 0])
    by_model = total['models'].setdefault(call['model'], [0, 0, 0, 0])
    for tokens in (total['tokens'], by_kind, by_model):
        tokens[0] += call['inp']
        tokens[1] += call['cw']
        tokens[2] += call['cr']
        tokens[3] += call['out']
    if call['rewrite']:
        total['rewrites'] += 1
        total['rewrite_tokens'] += call['cw']
    if call['context'] > MEAN_CONTEXT_OVER:
        total['big_context_calls'] += 1


def finish_sum(total):
    """The sum as it is written out: the tokens, the units of each kind of token, of each kind of thread and of each
    model (the costliest first)."""
    tokens = total['tokens']
    none = [0, 0, 0, 0]
    models = {name: round(units(count)) for name, count in total['models'].items()}
    return {
        'calls': total['calls'],
        'units': round(units(tokens)),
        'input': tokens[0],
        'cache_write': tokens[1],
        'cache_read': tokens[2],
        'output': tokens[3],
        'units_input': round(WEIGHT_INPUT * tokens[0]),
        'units_cache_write': round(WEIGHT_CACHE_WRITE * tokens[1]),
        'units_cache_read': round(WEIGHT_CACHE_READ * tokens[2]),
        'units_output': round(WEIGHT_OUTPUT * tokens[3]),
        'units_main': round(units(total['kinds'].get('main', none))),
        'units_subagent': round(units(total['kinds'].get('subagent', none))),
        'units_workflow_agent': round(units(total['kinds'].get('workflow_agent', none))),
        'models': dict(sorted(models.items(), key=lambda item: (-item[1], item[0]))),
        'images': total['images'],
        'rewrites': total['rewrites'],
        'rewrite_tokens': total['rewrite_tokens'],
        'big_context_calls': total['big_context_calls'],
    }


def work_kind(prompt, brief, tiers):
    """(kind, tier, how it is known) of the work a thread was started for: 'brief' when its prompt points at a
    brief of that kind, 'words' when a word of the table is in the prompt, else (None, None, None). `tiers` is what
    the policy file says, which comes before the table."""
    known = dict(BRIEF_TIERS)
    for kind, tier, _ in WORK_KINDS:
        known[kind] = tier
    known.update(tiers)
    if brief in known:
        return brief, known[brief], 'brief'
    text = (prompt or '').lower()
    for kind, tier, words in WORK_KINDS:
        for word in words:
            if word in text:
                return kind, tiers.get(kind, tier), 'words'
    return None, None, None


def model_cost(model):
    for word, cost in MODEL_COST:
        if word in model.lower():
            return cost
    return None


def read_policy(path):
    """From an agents/policy.json: {kind: tier} for the kinds whose tier this tool knows, and {tier: cost}, where a
    tier that names a model costs what that model costs."""
    try:
        with open(path, 'r', encoding='utf-8') as handle:
            policy = json.load(handle)
        kinds = policy.get('kinds') or {}
        models = policy.get('tiers') or {}
        kinds.items()
        models.items()
    except (OSError, ValueError, AttributeError, RecursionError):
        raise Failed('cannot read the policy file ' + path)
    costs = dict(TIER_COST)
    for tier, model in models.items():
        cost = model_cost(model) if isinstance(model, str) else None
        if tier in costs and cost is not None:
            costs[tier] = cost
    tiers = {}
    for kind, rule in kinds.items():
        tier = rule.get('tier') if isinstance(rule, dict) else None
        if isinstance(tier, str) and tier in costs:
            tiers[kind] = tier
    return tiers, costs


def find_policy(given):
    """The policy to judge rule 5 by: the file given, else the engine's own when this tool sits in its tools folder."""
    if given and given.lower() == 'none':
        return None
    if given:
        return os.path.abspath(given)
    beside = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'agents', 'policy.json')
    return os.path.normpath(beside) if os.path.isfile(beside) else None


def broken_rules(thread, costs):
    """The rules a thread broke, each with the numbers that show it. `costs` is what each tier allows."""
    broke = []
    calls = thread['calls']
    if calls > SHELL_THREAD_CALLS_OVER and thread['shell_calls'] > SHELL_SHARE_OVER * calls:
        broke.append({'id': 'shell', 'rule': 1,
                      'why': '%d of %d calls ran a shell command' % (thread['shell_calls'], calls)})
    if thread['mean_context'] > MEAN_CONTEXT_OVER:
        broke.append({'id': 'context', 'rule': 2, 'why': 'mean context {:,} tokens'.format(thread['mean_context'])})
    cost = model_cost(thread['model'])
    allowed = costs.get(thread['work_tier'])
    if thread['kind'] != 'main' and cost is not None and allowed is not None and cost > allowed:
        broke.append({'id': 'model', 'rule': 5,
                      'why': '%s on %s work (%s tier)' % (thread['model'], thread['work'], thread['work_tier'])})
    if thread['rewrites'] > REWRITES_OVER:
        broke.append({'id': 'expired', 'rule': 1,
                      'why': 'context written again %d times after the cache expired' % thread['rewrites']})
    if thread['images'] > IMAGES_OVER:
        broke.append({'id': 'images', 'rule': 4, 'why': '%d images shown' % thread['images']})
    return broke


def report(entries, since, until, tiers, costs):
    """Days, totals and threads for the calls between the two local dates (both included)."""
    def wanted(day):
        return (not since or day >= since) and (not until or day <= until)

    days = {}
    total = new_sum()
    threads = {}
    for call in merge_calls(entries):
        if not wanted(call['day']):
            continue
        rel = call['thread']
        kind = entries[rel]['kind']
        add_call(days.setdefault(call['day'], new_sum()), call, kind)
        add_call(total, call, kind)
        thread = threads.get(rel)
        if thread is None:
            thread = {'file': rel, 'kind': kind, 'day': call['day'], 'prompt': entries[rel]['prompt'] or '',
                      'sum': new_sum(), 'shell_calls': 0, 'context_sum': 0, 'context_calls': 0, 'max_context': 0}
            threads[rel] = thread
        add_call(thread['sum'], call, kind)
        thread['shell_calls'] += call['shell']
        if call['context'] > 0:
            thread['context_sum'] += call['context']
            thread['context_calls'] += 1
            thread['max_context'] = max(thread['max_context'], call['context'])
    for rel, day, count in merge_images(entries):
        if not wanted(day):
            continue
        days.setdefault(day, new_sum())['images'] += count
        total['images'] += count
        if rel in threads:
            threads[rel]['sum']['images'] += count
    rows = []
    for thread in threads.values():
        done = finish_sum(thread.pop('sum'))
        kind, tier, how = work_kind(thread['prompt'], entries[thread['file']]['brief'], tiers)
        row = {'file': thread['file'], 'kind': thread['kind'], 'day': thread['day'],
               'model': next(iter(done['models']), '?'), 'calls': done['calls'], 'units': done['units'],
               'input': done['input'], 'cache_write': done['cache_write'], 'cache_read': done['cache_read'],
               'output': done['output'],
               'mean_context': round(thread['context_sum'] / thread['context_calls']) if thread['context_calls'] else 0,
               'max_context': thread['max_context'], 'shell_calls': thread['shell_calls'],
               'rewrites': done['rewrites'], 'images': done['images'], 'work': kind, 'work_tier': tier,
               'work_from': how,
               'prompt': thread['prompt']}
        row['broke'] = broken_rules(row, costs)
        rows.append(row)
    rows.sort(key=lambda r: (-r['units'], r['file']))
    by_day = {day: finish_sum(days[day]) for day in sorted(days)}
    return by_day, finish_sum(total), rows


# ------------------------------------------------------------------------------------------------------------ printing

def size_text(count):
    if count >= 1e9:
        return '%.1f GB' % (count / 1e9)
    if count >= 1e6:
        return '%.1f MB' % (count / 1e6)
    return '%.0f KB' % (count / 1e3)


def millions(value):
    return '{:,.1f}'.format(value / 1e6)


def share(part, whole):
    return '%.1f%%' % (100.0 * part / whole) if whole else '-'


def models_text(models, whole, room):
    """The models by share, as many as fit in `room` characters."""
    text = ''
    for name, value in models.items():
        if not value:
            continue
        piece = ('' if not text else ', ') + '%s %.0f%%' % (name, 100.0 * value / whole)
        if len(text) + len(piece) > room:
            break
        text += piece
    return text


def zone_text():
    offset = -time.timezone if not time.localtime().tm_isdst else -time.altzone
    sign = '+' if offset >= 0 else '-'
    return 'UTC%s%02d:%02d' % (sign, abs(offset) // 3600, abs(offset) % 3600 // 60)


DAY_ROW = '%-10s %7s %8s %6s %6s %6s %6s %6s %6s %6s %7s  %s'


def day_row(label, s):
    whole = s['units']
    agents = s['units_subagent'] + s['units_workflow_agent']
    left = DAY_ROW % (label, '{:,}'.format(s['calls']), millions(whole), share(s['units_input'], whole),
                      share(s['units_cache_write'], whole), share(s['units_cache_read'], whole),
                      share(s['units_output'], whole), share(s['units_main'], whole), share(agents, whole),
                      '{:,}'.format(s['images']), '{:,}'.format(s['rewrites']), '')
    return left + models_text(s['models'], whole, TABLE_WIDTH - len(left))


def print_days(name, by_day, total):
    say('Model tokens by day: ' + name)
    say('Local days (%s). Units are millions of weighted tokens: input %g, cache write %g, cache read %g, output %g.'
        % (zone_text(), WEIGHT_INPUT, WEIGHT_CACHE_WRITE, WEIGHT_CACHE_READ, WEIGHT_OUTPUT))
    say('')
    say(DAY_ROW % ('day', 'calls', 'units M', 'input', 'write', 'read', 'output', 'main', 'agents', 'images',
                   'expired', 'models'))
    for day, s in by_day.items():
        say(day_row(day, s))
    say(day_row('total', total))


def print_totals(by_day, total, rows, read):
    whole = total['units']
    days = list(by_day)
    agents = total['units_subagent'] + total['units_workflow_agent']
    say('')
    say('Totals' + (', %s to %s' % (days[0], days[-1]) if days else ': no model calls in these dates'))
    say('  transcript files   %s (%s), %s threads with calls' % ('{:,}'.format(read['files']), size_text(read['bytes']),
                                                              '{:,}'.format(len(rows))))
    say('  model calls        {:,}'.format(total['calls']))
    say('  weighted units     %s M' % millions(whole))
    for label, key, tokens in (('input', 'units_input', 'input'), ('cache write', 'units_cache_write', 'cache_write'),
                               ('cache read', 'units_cache_read', 'cache_read'), ('output', 'units_output', 'output')):
        say('    %-14s %10s M %7s   (%s M tokens)' % (label, millions(total[key]), share(total[key], whole),
                                                   millions(total[tokens])))
    say('  main thread        %10s M %7s' % (millions(total['units_main']), share(total['units_main'], whole)))
    say('  agents             %10s M %7s   (started by a session %s M, by a workflow %s M)'
        % (millions(agents), share(agents, whole), millions(total['units_subagent']),
           millions(total['units_workflow_agent'])))
    for name, value in total['models'].items():
        if value:
            say('  %-18s %10s M %7s' % (name, millions(value), share(value, whole)))
    say('  images shown       {:,}'.format(total['images']))
    say('  cache expired and context written again   {:,} times ({} M tokens)'.format(
        total['rewrites'], millions(total['rewrite_tokens'])))
    say('  calls with a context over {:,} tokens   {:,}'.format(MEAN_CONTEXT_OVER, total['big_context_calls']))


def print_audit(breakers, top):
    say('')
    say('Threads that broke a rule: {:,}'.format(len(breakers))
        + (' (the %d costliest shown)' % top if len(breakers) > top else ''))
    for ident, rule, meaning in BREAKS:
        count = sum(1 for row in breakers if any(b['id'] == ident for b in row['broke']))
        say('  %-8s rule %d: %-70s %6s threads' % (ident, rule, meaning, '{:,}'.format(count)))
    if not breakers:
        return
    line = '%3s  %-10s %-8s %-11s %6s %8s %7s %6s %7s %6s  %s'
    say('')
    say(line % ('#', 'day', 'thread', 'model', 'calls', 'units M', 'context', 'shell', 'expired', 'images', 'broke'))
    for index, row in enumerate(breakers[:top]):
        kind = {'main': 'main', 'subagent': 'agent', 'workflow_agent': 'workflow'}[row['kind']]
        say(line % (index + 1, row['day'], kind, row['model'][:11], '{:,}'.format(row['calls']), millions(row['units']),
                    '{:,}k'.format(round(row['mean_context'] / 1000)),
                    '%.0f%%' % (100.0 * row['shell_calls'] / row['calls']),
                    row['rewrites'], row['images'], ' '.join(b['id'] for b in row['broke'])))
        say('     ' + row['prompt'])


# ---------------------------------------------------------------------------------------------------------------- main

class Arguments(argparse.ArgumentParser):
    def error(self, message):
        raise Failed(message)


def a_date(text):
    try:
        return datetime.date.fromisoformat(text).isoformat()
    except ValueError:
        raise Failed('not a date (use 2026-12-01): ' + text)


def read_arguments(argv):
    parser = Arguments(prog='tokens.py', add_help=False, allow_abbrev=False)
    parser.add_argument('--help', '-h', action='store_true')
    parser.add_argument('--transcripts')
    parser.add_argument('--since')
    parser.add_argument('--until')
    parser.add_argument('--json')
    parser.add_argument('--audit', action='store_true')
    parser.add_argument('--top', type=int, default=AUDIT_TOP)
    parser.add_argument('--list', action='store_true')
    parser.add_argument('--quiet', action='store_true')
    parser.add_argument('--cache')
    parser.add_argument('--no-cache', action='store_true')
    parser.add_argument('--policy')
    args = parser.parse_args(argv)
    args.since = a_date(args.since) if args.since else None
    args.until = a_date(args.until) if args.until else None
    if args.since and args.until and args.since > args.until:
        raise Failed('--since=%s is after --until=%s: no day is in between' % (args.since, args.until))
    if args.top < 1:
        raise Failed('--top must be 1 or more')
    return args


def main(argv):
    started = time.time()
    args = read_arguments(argv)
    if args.help:
        say(__doc__)
        return {'help': 'printed on stderr'}
    if args.list:
        return list_projects(args.quiet)
    root = find_transcripts(args.transcripts)
    policy = find_policy(args.policy)
    tiers = {}
    costs = dict(TIER_COST)
    if policy:
        try:
            tiers, costs = read_policy(policy)
        except Failed as problem:
            if args.policy:
                raise
            say(str(problem) + ': rule 5 is judged by the table in tokens.py')
            policy = None
    where = cache_path(root, args)
    out = os.path.abspath(args.json) if args.json else None
    if out:
        if where and os.path.normcase(where) == os.path.normcase(out):
            raise Failed('--json and --cache name the same file: ' + out)
        writable(out, 'the --json file')
    cache = None
    if where:
        cache = load_cache(where, root) or load_cache(default_cache(root), root)
    entries, read = scan(root, cache, args.quiet)
    if where and (read['read'] or cache is None or len(cache['files']) != len(entries) or not os.path.isfile(where)):
        save_cache(where, root, entries)
    by_day, total, rows = report(entries, args.since, args.until, tiers, costs)
    breakers = [row for row in rows if row['broke']]
    if not args.quiet:
        print_days(os.path.basename(root), by_day, total)
        print_totals(by_day, total, rows, read)
        if args.audit:
            print_audit(breakers, args.top)
    days = list(by_day)
    result = {'transcripts': root, 'files': read['files'], 'read': read['read'], 'bytes_read': read['bytes_read'],
              'unreadable': read['unreadable'], 'calls': total['calls'], 'units': total['units'], 'days': len(days),
              'from': days[0] if days else None, 'to': days[-1] if days else None, 'threads': len(rows),
              'breakers': len(breakers), 'cache': where, 'seconds': round(time.time() - started, 1)}
    if out:
        everything = {
            'tool': 'tokens.py', 'made': time.strftime('%Y-%m-%dT%H:%M:%S'), 'transcripts': root,
            'timezone': zone_text(), 'since': args.since, 'until': args.until, 'policy': policy,
            'weights': {'input': WEIGHT_INPUT, 'cache_write': WEIGHT_CACHE_WRITE, 'cache_read': WEIGHT_CACHE_READ,
                        'output': WEIGHT_OUTPUT},
            'thresholds': {'shell_thread_calls_over': SHELL_THREAD_CALLS_OVER, 'shell_share_over': SHELL_SHARE_OVER,
                           'mean_context_over': MEAN_CONTEXT_OVER, 'rewrites_over': REWRITES_OVER,
                           'images_over': IMAGES_OVER},
            'files': read['files'], 'bytes': read['bytes'], 'totals': total, 'by_day': by_day,
            'audit': breakers, 'threads': rows,
        }
        try:
            write_whole(out, lambda handle: json.dump(everything, handle, indent=1, ensure_ascii=False))
        except OSError as problem:
            raise Failed('cannot write the --json file %s: %s' % (out, problem))
        result['json'] = out
    return result


if __name__ == '__main__':
    try:
        sys.stderr.reconfigure(errors='replace')
    except (AttributeError, ValueError):
        pass
    try:
        outcome = main(sys.argv[1:])
        code = 0
    except Failed as problem:
        say('tokens.py: ' + str(problem))
        outcome = {'error': str(problem)}
        code = 1
    except Exception as problem:                        # anything unforeseen is still one line of JSON and exit 1
        import traceback
        traceback.print_exc()
        outcome = {'error': '%s: %s' % (type(problem).__name__, problem)}
        code = 1
    sys.stdout.write(json.dumps(outcome) + '\n')
    sys.exit(code)
