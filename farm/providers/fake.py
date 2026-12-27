"""A local stand-in for a provider, for tests and for a builder's first dry run. It rents nothing and costs nothing.

A "machine" is a folder under <request folder>/fake/<id>/ whose farm/ subfolder is the machine's working folder. Everything the
farm does to a real machine is done to it the same way: the same agent.py verbs (run as child processes of this PC with
FARM_ROOT set), the same watchdog, the same setup.py and task files. What differs: no ssh, and with the request's
"fake": {"stub": true} the task is stub_task.py (small real OpenEXR files, no Blender) instead of Blender.

The request may carry   "fake": {"stub": bool, "offers": [{"gpu", "price", "tier", "stock", "machine"}], "price_per_hour": n}.
Faults for tests are read from <request folder>/fake_faults.json, keyed by the number of the machine rented (1, 2, ...) or "*":
    {"1": {"die_after": 2}, "2": {"black": [3], "truncate": [4]}, "*": {...}}
the keys of stub_task.py, plus   no_internet (setup finds no route to blender.org: it asks for the file from the controller),
old_driver (nvidia-smi says driver 535), no_gpu (Blender lists no device), wrong_blender (another version), no_watchdog (the
watchdog cannot delete: its check fails), slow_boot (the machine is "starting" for that many status calls), unreachable (the
machine is "running" but does not answer for that many asks, as a real machine whose ssh is not up yet), setup_drops (that many
runs of setup.py lose their connection, as ssh does with return code 255), delete_fails (that many deletes cannot be confirmed:
the machine stays, as when a provider's list still shows it), stats_drops (that many asks for a finished task's stats.tsv lose their
connection: a fetch asks three times, so 3 breaks one whole fetch), cut_done (that many answers DONE to a poll arrive cut short).
For the test of a pass that is killed: "fake": {"die_after_start": [1, 2]} ends the controller's own process (exit 70, nothing more
written) right after the first and the second task of the request were started on a machine, as a power cut at that moment would.
A machine of the fake provider is the controller's own PC: it is "trusted" unless the request says "fake": {"trusted": false}.
Not cloud: the only thing a real provider can prove that this cannot is listed in farm/README.md.
"""
import json, os, shutil, subprocess, sys, time, uuid
from providers import Provider, Refused, Unknown, POD
import settings

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'pod'))
import podlib


def local_blender():
    """This PC's own Blender (machine.json), which a fake machine uses as its Blender."""
    import request
    return request.blender()


class Fake(Provider):
    name = 'fake'

    def __init__(self, ctx):
        super().__init__(ctx)
        self.cfg = (ctx['request'].get('fake') or {})
        self.base = self.cfg.get('base') or os.path.join(self.rdir, 'fake')      # "base" lets two controllers share one fake cloud (the pick-up test)
        self.trusted = self.cfg.get('trusted', True)
        self.boot = {}
        self.retry_rc = 255                                   # what a broken ssh connection answers; only the faults below ever give it here

    def _count(self, m, name):
        """How often this was asked of the machine, kept in its folder (each tick is a new process)."""
        f = os.path.join(self.folder(m['id']), name + '.count')
        try:
            n = int(open(f).read())
        except (OSError, ValueError):
            n = 0
        open(f, 'w').write(str(n + 1))
        return n

    def _faults(self, m):
        try:
            return json.load(open(os.path.join(self.pod_root(m), 'faults.json')))
        except (OSError, ValueError):
            return {}

    def reachable(self, m):
        return self._count(m, 'asked') >= int(self._faults(m).get('unreachable', 0))

    def agent(self, m, verb, *args, **kw):
        out = super().agent(m, verb, *args, **kw)
        if verb == 'poll' and out.startswith('DONE ') and '--outkey' not in args and self._count(m, 'done_answers') < int(self._faults(m).get('cut_done', 0)):
            return out[:len(out) // 2]                          # the answer broke on its way: half a report
        if verb == 'start' and self.cfg.get('die_after_start') and '--outkey' not in args:
            f = os.path.join(self.rdir, 'fake_starts.count')
            try:
                n = int(open(f).read()) + 1
            except (OSError, ValueError):
                n = 1
            open(f, 'w').write(str(n))
            if n in self.cfg['die_after_start']:
                os._exit(70)                                     # the controller dies here: the machine was told, the books were not written again
        return out

    def run(self, m, argv, data=None, stdin_path=None, timeout=180):
        if any(str(a).endswith('setup.py') for a in argv) and self._count(m, 'setup') < int(self._faults(m).get('setup_drops', 0)):
            return 255, '', 'connection lost (fake)'
        if len(argv) > 2 and str(argv[1]).endswith('agent.py') and str(argv[2]) == 'stats' and self._count(m, 'stats') < int(self._faults(m).get('stats_drops', 0)):
            return 255, '', 'connection lost (fake)'
        return super().run(m, argv, data, stdin_path, timeout)

    def folder(self, mid):
        return os.path.join(self.base, mid)

    def faults_for(self, n):
        try:
            allf = json.load(open(os.path.join(self.rdir, 'fake_faults.json')))
        except (OSError, ValueError):
            return {}
        return dict(allf.get('*', {}), **allf.get(str(n), {}))

    def counter(self):
        os.makedirs(self.base, exist_ok=True)
        return len([d for d in os.listdir(self.base) if d.startswith('fake-')])

    # ---- the provider's face
    def offers(self):
        rows = self.cfg.get('offers') or [dict(gpu='NVIDIA GeForce RTX 4090', price=self.cfg.get('price_per_hour', 0.40), tier='fake', stock=True)]
        return [dict(provider='fake', id='offer-%d' % i, gpu=o['gpu'], tier=o.get('tier', 'fake'), price=float(o['price']), stock=o.get('stock', True), kind=o['gpu'] + ' [fake]',
                     **({'machine': o['machine']} if o.get('machine') else {})) for i, o in enumerate(rows)]      # "machine": the host's id, as Vast's offers carry it

    def rent(self, offer, label, spec):
        if self.cfg.get('refuse_rent'):
            raise Refused('out of stock (fake)')
        n = self.counter() + 1
        mid = 'fake-%d' % n
        d = self.folder(mid)
        root = os.path.join(d, 'farm')
        os.makedirs(root)
        json.dump(dict(id=mid, label=label, price=offer['price'], gpu=offer['gpu'], started=time.time()), open(os.path.join(d, 'meta.json'), 'w'))
        faults = self.faults_for(n)
        json.dump(faults, open(os.path.join(root, 'faults.json'), 'w'))
        if self.cfg.get('stub'):
            open(os.path.join(root, 'stub'), 'w').write('1')
        if not faults.get('no_internet'):
            open(os.path.join(root, 'blender_path'), 'w').write(local_blender())
        self.boot[mid] = int(faults.get('slow_boot', 0))
        return dict(id=mid, price=offer['price'], dc='local')

    def status(self, mid):
        d = self.folder(mid)
        if not os.path.isdir(d) or os.path.exists(os.path.join(d, 'DELETED')):
            self.reap(mid)                                       # what ran on a machine that is gone is gone with it
            return dict(state='gone')
        if self.boot.get(mid, 0) > 0:
            self.boot[mid] -= 1
            return dict(state='starting')
        return dict(state='running', host='local', port=0)

    def list_ours(self, prefix):
        out = []
        for n in sorted(os.listdir(self.base) if os.path.isdir(self.base) else []):
            f = os.path.join(self.base, n, 'meta.json')
            if os.path.exists(f) and not os.path.exists(os.path.join(self.base, n, 'DELETED')):
                meta = json.load(open(f))
                if meta['label'].startswith(prefix):
                    out.append(dict(id=meta['id'], label=meta['label'], price=meta['price']))
        return out

    def reap(self, mid):
        root = os.path.join(self.folder(mid), 'farm')
        for pid in podlib.task_pids(root):
            podlib.kill_tree(pid)
        try:
            pid = int(open(os.path.join(root, 'watchdog.pid')).read())
            if pid != os.getpid():
                podlib.kill_tree(pid)
        except (OSError, ValueError):
            pass

    def delete(self, mid):
        d = self.folder(mid)
        if not os.path.isdir(d):
            return True
        m = dict(id=mid)
        if self._count(m, 'delete') < int(self._faults(m).get('delete_fails', 0)):
            return False                                         # the provider's list still shows it: not confirmed, and it goes on running
        self.reap(mid)
        open(os.path.join(d, 'DELETED'), 'w').write('deleted by the controller\n')
        return True

    # ---- the machine
    def pod_root(self, m):
        return os.path.join(self.folder(m['id']), 'farm')

    def pod_python(self, m):
        return sys.executable

    def put_bytes(self, m, name, data):
        p = os.path.join(self.pod_root(m), name)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, 'wb') as f:
            f.write(data)

    def command(self, m, argv):
        return [str(a) for a in argv]

    def env(self, m):
        e = dict(os.environ, FARM_ROOT=self.pod_root(m), PYTHONUTF8='1')
        f = json.load(open(os.path.join(self.pod_root(m), 'faults.json')))
        if f.get('no_internet'):
            e['FARM_BLENDER_URL'] = 'file:///nonexistent-no-route-to-blender.org'
        e['FARM_NO_APT'] = '1'
        e['FARM_WD_RETRY'] = str(self.cfg.get('watchdog_retry', 1))
        e['FARM_STUB_SECONDS'] = str(self.cfg.get('stub_seconds', 0.2))
        # the setup's stand-ins for nvidia-smi, Blender's device listing and `blender --version`: a fake machine has this PC's own GPU
        driver = '535.00' if f.get('old_driver') else '616.56'
        e['FARM_NVIDIA_SMI'] = json.dumps([sys.executable, '-c', 'print("Fake GPU, %s, 11264 MiB")' % driver])
        if f.get('no_gpu'):
            lines = ['FARM_DEV OPTIX ', 'FARM_DEV CUDA ']
        else:
            lines = ([] if f.get('no_optix') else ['FARM_DEV OPTIX Fake GPU']) + ['FARM_DEV CUDA Fake GPU']
        e['FARM_DEVICE_PROBE'] = json.dumps([sys.executable, '-c', 'print(%r)' % '\n'.join(lines)])
        ver = 'Blender 4.0.0' if f.get('wrong_blender') else 'Blender %s LTS' % self.ctx['request'].get('blender', '5.2.4')
        e['FARM_BLENDER_VERSION_CMD'] = json.dumps([sys.executable, '-c', 'print(%r)' % ver])
        return e

    def self_delete_conf(self, m):
        d = self.folder(m['id'])
        script = os.path.join(POD, 'self_delete_fake.py')
        c = dict(check=[sys.executable, script, 'check', d], delete=[sys.executable, script, 'delete', d], fallback=None, wipe=False)
        f = json.load(open(os.path.join(self.pod_root(m), 'faults.json')))
        if f.get('no_watchdog'):
            c['check'] = [sys.executable, '-c', 'print("FARM_WATCHDOG missing")']
        return c

    def pod_files(self, m):
        extra = [(os.path.join(POD, 'stub_task.py'), 'stub_task.py')] if self.cfg.get('stub') else []
        return super().pod_files(m) + extra
