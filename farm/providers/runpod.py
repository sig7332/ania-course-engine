"""Runpod, through its own command line program (machine.json "runpod": a path, a bare name on PATH, or a list [program, argument, ...]). The calls are the
series' own (the farm of the course series this engine comes from), unchanged in behaviour; only where they come from changed.

    runpod catalog --cloud secure|community --json          prices and stock
    runpod pod create <name> --gpu <id> --cloud <tier> --cuda >=12.8 --image <image> --disk 40 -p 22/tcp -e K=V --json
    runpod pod get <id> --json        runpod pod list --json        runpod pod delete <id> -y

UNTESTED against the real service in this repository (the tests use only the fake provider). What was proved in the series, on
real pods, 7 to 20 Dec 2026: create, ssh, Blender setup, the pod's self-delete with the pod's own key, delete confirmed by list.
Pods are tagged by name: <prefix>-<request>-<random>, so one request's stop never touches another's.
"""
import json, os, subprocess, sys, time
from providers import SshProvider, Refused, Unknown, cli_command, redact, public_key, norm, SPEED, POD
import settings

IMAGE = 'runpod/pytorch:2.4.0-py3.11-cuda12.4.1-devel-ubuntu22.04'      # a public Runpod image: Ubuntu 22.04, sshd started from PUBLIC_KEY
STOCK_WORDS = ('out of stock', 'no available', 'concurrent', 'no longer any instances', 'no secure stock', 'instances available')


class Runpod(SshProvider):
    name = 'runpod'

    def __init__(self, ctx):
        super().__init__(ctx)
        self.cat = dict(at=0, rows=[])

    # ---- the program
    def cli(self, *args, timeout=900):
        cmd, env = cli_command('runpod', 'runpod', 'RUNPOD_API_KEY', args)
        r = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=timeout, env=env, stdin=subprocess.DEVNULL)
        return r.returncode, r.stdout, redact(r.stderr)

    def cli_json(self, *args, timeout=900):
        rc, out, err = self.cli(*args, timeout=timeout)
        i = min([x for x in (out.find('{'), out.find('[')) if x >= 0] or [-1])
        try:
            return rc, (json.loads(out[i:]) if i >= 0 else None), err
        except ValueError:
            return rc or 1, None, err + redact(out[-300:])

    # ---- offers
    def offers(self):
        if time.time() - self.cat['at'] > 120:
            rows = []
            for tier in self.ctx['request'].get('tiers', ['secure', 'community']):
                rc, got, err = self.cli_json('catalog', '--cloud', tier, '--json', timeout=120)
                if rc or not isinstance(got, list):
                    return []
                for g in got:
                    if g.get(tier) and (g.get('price') or {}).get(tier) and norm(g['id']) in SPEED:
                        stock = (g.get('availability') or 'NONE').upper() not in ('NONE', 'UNAVAILABLE', '')
                        rows.append(dict(provider='runpod', id=g['id'], gpu=g['id'], tier=tier, price=float(g['price'][tier]), stock=stock,
                                         kind=g['id'] + (' [community]' if tier == 'community' else '')))
            self.cat.update(at=time.time(), rows=rows)
        return list(self.cat['rows'])

    def rent(self, offer, label, spec):
        try:
            comm = offer['tier'] == 'community'
            args = ['pod', 'create', label, '--gpu', offer['gpu'], '--cloud', 'community' if comm else 'secure', '--cuda', '>=12.8', '--image', IMAGE,
                    '--disk', '40', '-p', '22/tcp', '-e', 'NVIDIA_DRIVER_CAPABILITIES=all', '-e', 'PUBLIC_KEY=' + public_key(), '--json']
        except Exception as e:
            raise Refused('cannot prepare create: %s' % redact(e)) from e
        try:
            rc, d, err = self.cli_json(*args, timeout=900)
        except (FileNotFoundError, PermissionError) as e:
            raise Refused('cannot start create: %s' % redact(e)) from e
        except (subprocess.TimeoutExpired, OSError) as e:
            raise Unknown('create timed out: %r' % e)
        if not isinstance(d, dict) or not d.get('id'):
            # never the command line in a log: it carries the public key
            if rc and any(x in (err or '').lower() for x in STOCK_WORDS):
                raise Refused('out of stock: ' + (err or '')[-200:])
            raise Unknown('create returned no id (rc %s): %s' % (rc, (err or '')[-300:]))
        if (d.get('cloud') or 'SECURE').upper() != ('COMMUNITY' if comm else 'SECURE'):
            raise RuntimeError('pod %s is not on the tier that was asked for' % d['id'])      # the controller deletes it (it is on the books)
        return dict(id=d['id'], price=float(d.get('cost') or offer['price']), dc=d.get('dataCenterId', ''), created=d.get('createdAt'), raw=d)

    def _address(self, d):
        direct = ((d.get('ssh') or {}).get('direct') or {})
        return (direct.get('host'), direct.get('port')) if direct.get('host') and direct.get('port') else (None, None)

    def status(self, mid):
        rc, d, err = self.cli_json('pod', 'get', mid, '--json', timeout=120)
        if rc or not isinstance(d, dict) or d.get('id') != mid:
            lst = self.list_ours('')
            if lst is not None and not any(x['id'] == mid for x in lst):
                return dict(state='gone')
            raise ConnectionError('cannot read pod %s: %s' % (mid, err[-150:]))
        host, port = self._address(d)
        st = (d.get('status') or '').upper()
        if st == 'TERMINATED':
            return dict(state='gone')
        return dict(state='running' if st == 'RUNNING' and host else 'starting', host=host, port=port, price=float(d.get('cost') or 0) or None)

    def _list(self):
        rc, pods, _ = self.cli_json('pod', 'list', '--json', timeout=120)
        if rc or not isinstance(pods, list) or any(not isinstance(p, dict) or not p.get('id') or 'name' not in p for p in pods):
            return None
        if len({p['id'] for p in pods}) != len(pods):
            return None
        return [p for p in pods if (p.get('status') or '').upper() != 'TERMINATED']

    def list_ours(self, prefix):
        pods = self._list()
        if pods is None:
            return None
        return [dict(id=p['id'], label=p['name'], price=float(p.get('cost') or 0), created=p.get('createdAt')) for p in pods if (p.get('name') or '').startswith(prefix)]

    def delete(self, mid):
        for i in range(8):
            try:
                self.cli('pod', 'delete', mid, '-y', timeout=120)
            except Exception:
                pass
            pods = self._list()
            if pods is not None and not any(p['id'] == mid for p in pods):
                return True
            time.sleep(min(30, 2 ** i) if not self.ctx.get('fast') else 0.1)
        return False

    # ---- the machine
    def self_delete_conf(self, m):
        return dict(check=['bash', '/farm/self_delete_runpod.sh', 'check'], delete=['bash', '/farm/self_delete_runpod.sh', 'delete'], fallback=None, wipe=False)

    def pod_files(self, m):
        return super().pod_files(m) + [(os.path.join(POD, 'self_delete_runpod.sh'), 'self_delete_runpod.sh')]
