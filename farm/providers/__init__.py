"""Providers: where rented GPUs come from, behind one small interface. The farm (farm/farm.py) never knows which one it talks to.

    get(name, ctx)  ->  a Provider      names: runpod, vast, fake      (ctx: see Provider.__init__)

A provider can:
    offers()                 what can be rented now: [{provider, id, kind, gpu, tier, price, stock, ...}] (price in US$ an hour)
    rent(offer, label, spec) rents one machine: {id, host, port, price}.  Raises Refused (nothing was rented: out of stock, not
                             rentable) or Unknown (it may have been rented: the controller looks the label up and deletes it)
    status(id)               {state: starting | running | gone, host, port, price}
    list_ours(prefix)        every machine of ours whose label starts with prefix, or None when the provider's list cannot be trusted
    delete(id)               True only when the machine is confirmed gone from the provider's own list
    billed(machines)         what the provider says was charged, when it says (None otherwise)
    run / popen / put_file   run an agent.py verb on the machine; stream a verb's output; send a file (all through agent.py)
and says how a machine deletes itself (self_delete_conf), which files it needs (pod_files) and what must be there before setup
(prepare). Every call of the farm to a machine is an agent.py verb (farm/pod/agent.py): the same on a real machine over ssh and
as a child process for the fake one.

Keys. A provider key is read from the environment (RUNPOD_API_KEY, VAST_API_KEY) or from the file machine.json names under
"key_files": {"runpod": "<path>", "vast": "<path>"}. It is passed to the provider's command line program in that program's own
environment, never on a command line, never logged (redact() removes it from any text that is). Nothing else is read from a key file.

Other machine.json keys read here:  runpod, vastai (the programs; a bare name is looked up on PATH), ssh, ssh_key (the PRIVATE key's
path, only handed to ssh; the public half is read from <ssh_key>.pub or FARM_SSH_PUBKEY), farm_python3 (the machines' interpreter).

SPEED is the small table of relative Cycles speed (RTX 4090 = 1.0) the farm starts from. farm.py keeps what it measures in
<work>/farm/speeds.json and prefers that.
"""
import os, re, shlex, shutil, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
FARMDIR = os.path.dirname(HERE)
POD = os.path.join(FARMDIR, 'pod')
sys.path[:0] = [os.path.join(os.path.dirname(FARMDIR), 'tools')]
import settings


class Refused(Exception):
    """The provider said no and nothing was rented."""


class Unknown(Exception):
    """The answer is lost (timeout, no id): the machine may exist."""


def norm(name):
    return re.sub(r'(nvidia|geforce|generation|serveredition|server edition)', '', (name or '').lower()).replace('super', 's').replace(' ', '').replace('-', '').replace('_', '')


# Relative Cycles (OptiX) speed, RTX 4090 = 1.0. Sources: Blender Open Data medians (lab/understand/research.json, option 6: 4090
# 10790, 5090 15906, 6000 Ada 10655, L40S 8605, A6000 4641, 2080 Ti 2748) and, for the others, the series' measured wall seconds a
# frame against the 4090's 1.98 s (GASTO.md, "Measured"). A guess is only a start: farm.py replaces it by what it measures.
SPEED = {
    'rtx4090': 1.00, 'rtx5090': 1.47, 'rtx6000ada': 0.99, 'l40s': 0.85, 'l40': 0.80, 'rtxa6000': 0.43, 'a40': 0.45,
    'rtx3090': 0.72, 'rtx3090ti': 0.78, 'rtx3080ti': 0.73, 'rtx5080': 0.88, 'rtx4080': 0.80, 'rtx4080s': 0.82, 'rtx4070ti': 0.60,
    'rtxpro4000blackwell': 0.68, 'rtxpro4500blackwell': 0.71, 'rtxpro5000blackwell': 0.95, 'rtx4000ada': 0.50, 'rtx2000ada': 0.35,
    'rtx5000ada': 0.75, 'rtxa5000': 0.55, 'rtxa4500': 0.48, 'rtxa4000': 0.40, 'rtx2080ti': 0.26,
}
FIXED, VAR = 0.6, 1.4          # seconds a frame on a 4090 at 64 samples and 1920x1080: Blender's start and the transfer, and the trace


def speed(gpu):
    return SPEED.get(norm(gpu))


def prior_secs(gpu, quality, table=None):
    """Estimated wall seconds a frame on this GPU at this quality, or None for a GPU the farm does not know."""
    rel = (table or SPEED).get(norm(gpu)) if table else speed(gpu)
    if not rel:
        return None
    return (FIXED + VAR * (quality['samples'] / 64.0) * (quality['scale'] / 100.0) ** 2) / rel


_SECRETS = set()


def secret(provider, env_name):
    """The provider's key: from the environment, else from the file machine.json names. None when there is none (the program's own
    stored login may still work)."""
    v = os.environ.get(env_name)
    if not v:
        f = (settings.machine().get('key_files') or {}).get(provider)
        if f and os.path.isfile(os.path.expanduser(f)):
            v = open(os.path.expanduser(f), encoding='utf-8').read().strip()
    if v:
        _SECRETS.add(v)
    return v or None


def redact(text):
    text = str(text)
    for s in _SECRETS:
        if s and len(s) > 3:
            text = text.replace(s, '***')
    return text


def program(key, default):
    """A command line program from machine.json: a path or a bare name, or a list [program, argument, ...] (e.g. ["python", "-m", "runpod"])."""
    v = settings.machine().get(key) or default
    return [str(x) for x in v] if isinstance(v, list) else [str(v)]


def cli_command(provider, name, env_name, args):
    """Local preparation can fail before the provider has even been asked to create anything."""
    try:
        env = dict(os.environ, PYTHONUTF8='1', PYTHONIOENCODING='utf-8')
        key = secret(provider, env_name)
        if key:
            env[env_name] = key
        return program(name, name) + list(args), env
    except Exception as e:
        if args[:1] == ('create',) or args[:2] == ('pod', 'create'):
            raise Refused('cannot prepare create: %s' % redact(e)) from e
        raise


def ssh_program():
    """ssh: machine.json "ssh" (a path or a name), else the ssh on PATH. Nothing is looked for at a fixed place."""
    want = settings.machine().get('ssh')
    for c in (want, shutil.which('ssh') or ''):
        if c and (os.path.exists(c) or shutil.which(c)):
            return c
    return 'ssh'


def public_key():
    if os.environ.get('FARM_SSH_PUBKEY'):
        return os.environ['FARM_SSH_PUBKEY'].strip()
    k = settings.machine().get('ssh_key')
    if k and os.path.isfile(os.path.expanduser(k) + '.pub'):
        return open(os.path.expanduser(k) + '.pub', encoding='utf-8').read().strip()
    raise RuntimeError('no ssh public key: set "ssh_key" in machine.json (the private key\'s path; <path>.pub is read) or FARM_SSH_PUBKEY')


class Provider:
    name = 'base'
    trusted = False          # a machine of a trusted provider needs no reference frame
    retry_rc = None          # the return code that means "the connection broke, try again" (ssh: 255)

    def __init__(self, ctx):
        """ctx: dict(rdir=<the request's folder>, request=<the request>, log=<function(*text)>, sleep=<function(seconds)>)"""
        self.ctx = ctx
        self.rdir = ctx['rdir']
        self.log = ctx.get('log') or (lambda *a: None)

    # ---- what a provider must say
    def offers(self):
        raise NotImplementedError

    def rent(self, offer, label, spec):
        raise NotImplementedError

    def status(self, mid):
        raise NotImplementedError

    def list_ours(self, prefix):
        raise NotImplementedError

    def delete(self, mid):
        raise NotImplementedError

    def billed(self, machines):
        return None

    # ---- how a machine is reached
    def pod_root(self, m):
        return '/farm'

    def pod_python(self, m):
        return settings.machine().get('farm_python3') or 'python3'

    def command(self, m, argv):
        """The local command that runs argv on the machine."""
        raise NotImplementedError

    def env(self, m):
        return None

    def self_delete_conf(self, m):
        raise NotImplementedError

    def pod_files(self, m):
        """[(local path, name under the machine's root)] sent before setup."""
        return [(os.path.join(POD, n), n) for n in ('podlib.py', 'agent.py', 'watchdog.py', 'setup.py', 'task.py')]

    def prepare(self, m):
        """Anything the machine needs before Python files can run (a plain image may lack python3). Returns True when ready."""
        return True

    def reachable(self, m):
        """True when the machine answers a command. The provider's "running" comes before its ssh does."""
        return True

    # ---- built on those
    def agent_argv(self, m, verb, *args):
        r = self.pod_root(m)
        return [self.pod_python(m), r.rstrip('/') + '/agent.py', verb] + [str(a) for a in args]

    def _run(self, m, argv, data=None, stdin_path=None, timeout=180):
        kw = dict(capture_output=True, timeout=timeout, env=self.env(m))
        if stdin_path:
            with open(stdin_path, 'rb') as f:
                r = subprocess.run(self.command(m, argv), stdin=f, **kw)
        elif data is not None:
            r = subprocess.run(self.command(m, argv), input=data, **kw)
        else:
            r = subprocess.run(self.command(m, argv), stdin=subprocess.DEVNULL, **kw)
        return r.returncode, r.stdout.decode('utf-8', 'replace'), r.stderr.decode('utf-8', 'replace')

    def run(self, m, argv, data=None, stdin_path=None, timeout=180):
        try:
            return self._run(m, argv, data, stdin_path, timeout)
        except subprocess.TimeoutExpired:
            return 255, '', 'timeout'

    def run_ok(self, m, argv, data=None, stdin_path=None, timeout=180, tries=3):
        """For commands that are safe to repeat: a broken connection is tried again, any other failure is an error."""
        err = ''
        for i in range(tries):
            rc, out, err = self.run(m, argv, data, stdin_path, timeout)
            if rc == 0:
                return out
            if self.retry_rc is None or rc != self.retry_rc:
                raise RuntimeError('machine command failed (%d): %s | %s' % (rc, redact(' '.join(map(str, argv)))[:90], redact(err or out)[-300:]))
            time.sleep(self.ctx.get('retry_wait', 6) * (1 + i))
        raise ConnectionError('the machine %s is not reachable: %s' % (m['id'], redact(err)[-200:]))

    def agent(self, m, verb, *args, data=None, stdin_path=None, timeout=180, tries=3):
        return self.run_ok(m, self.agent_argv(m, verb, *args), data, stdin_path, timeout, tries)

    def popen(self, m, argv):
        return subprocess.Popen(self.command(m, argv), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL, env=self.env(m))

    def send(self, m, local, name):
        self.agent(m, 'put', name, stdin_path=local, timeout=2400, tries=2)


class SshProvider(Provider):
    """A machine reached over ssh with the controller's private key. The host key is pinned on first contact, per machine."""
    retry_rc = 255

    def sshargs(self, m):
        key = os.path.expanduser(settings.machine().get('ssh_key') or '~/.ssh/id_ed25519')
        ssh = ssh_program()
        kh = os.path.join(self.rdir, 'kh', re.sub(r'[^\w.-]', '_', str(m['id'])))
        os.makedirs(os.path.dirname(kh), exist_ok=True)

        def posix(p):                                   # Git for Windows' ssh wants /c/Users/... paths
            p = os.path.abspath(p).replace('\\', '/')
            return '/' + p[0].lower() + p[2:] if 'Git' in ssh and p[1:2] == ':' else p
        return [ssh, '-i', posix(key), '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new',
                '-o', 'UserKnownHostsFile=' + posix(kh), '-o', 'ConnectTimeout=20', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=4',
                '-o', 'LogLevel=ERROR', '-p', str(m['port']), 'root@' + m['host']]

    def command(self, m, argv):
        return self.sshargs(m) + ['FARM_ROOT=%s ' % self.pod_root(m) + ' '.join(shlex.quote(str(a)) for a in argv)]

    def reachable(self, m):
        for i in range(3):                              # a few tries in this pass; the next pass asks again (the series: 20 tries, 8 s apart)
            rc, out, err = self.run(m, ['echo', 'up'], timeout=40)
            if rc == 0:
                return True
            time.sleep(self.ctx.get('retry_wait', 6))
        return False


def get(name, ctx):
    if name == 'runpod':
        from providers import runpod
        return runpod.Runpod(ctx)
    if name == 'vast':
        from providers import vast
        return vast.Vast(ctx)
    if name == 'fake':
        from providers import fake
        return fake.Fake(ctx)
    raise ValueError('no such provider: %r (runpod, vast, fake)' % name)
