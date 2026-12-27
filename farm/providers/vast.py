"""Vast.ai, through the vastai command line program (machine.json "vastai"). The calls and the offer rules are the series'
(the farm of the course series this engine comes from), unchanged in behaviour.

UNTESTED against the real service in this repository (the tests use only the fake provider). The series ran 161 Vast machines
from 7 to 20 Dec 2026; its self-destroy with the instance's own key was never proved on a real machine before the series ended.

Offers: one GPU, verified, reliability at least 0.98, direct ssh, a driver for CUDA 12.8 or later (Blender 5.2 OptiX), the disk and a
line fast enough; a datacenter host, or reliability 0.99 or more; not in a country listed in GEO_OUT. Vast answers at most 64
offers a search and spreads them over models, so it searches model by model. Every Vast host proves itself with a reference frame
(Provider.trusted is False). Machines are labelled <prefix>-<request>-<random> so one request's stop never touches another's.
The vastai program uses the key it holds (`vastai set api-key`) unless VAST_API_KEY or machine.json key_files.vast gives one; the key
is then handed over in the program's environment, never on its command line.
"""
import json, os, subprocess, sys, time
from providers import SshProvider, Refused, Unknown, cli_command, redact, public_key, norm, SPEED, POD
import settings

IMAGE = 'nvidia/cuda:12.8.1-runtime-ubuntu22.04'
DISK = 40
QUERY = 'num_gpus=1 verified=true rentable=true reliability>=0.98 direct_port_count>=1 cuda_vers>=12.8 disk_space>=%d inet_down>=200 inet_up>=100 gpu_name=%s'
MODELS = ['RTX 4090', 'RTX 5090', 'RTX 4080S', 'RTX 4080', 'RTX 5080', 'L40S', 'RTX 6000Ada']
GEO_OUT = ['CN']
GB_FRAME = 0.0006        # an EXR frame and its stamp, in GB (the bandwidth Vast may charge)
GB_SETUP = 0.45          # Blender and a job pack, in GB, once per machine
# A plain CUDA image has no Python: the farm's files are Python. Over ssh, before anything else:
SETUP0 = ('touch ~/.no_auto_tmux; mkdir -p /farm; command -v curl >/dev/null && command -v python3 >/dev/null && command -v xz >/dev/null || '
          '{ export DEBIAN_FRONTEND=noninteractive; apt-get update -qq >/dev/null 2>&1; apt-get install -y -qq --no-install-recommends curl ca-certificates procps xz-utils python3-minimal >/dev/null 2>&1; }; '
          'command -v curl >/dev/null && command -v python3 >/dev/null && echo FARM_BASE_OK')


class Vast(SshProvider):
    name = 'vast'

    def __init__(self, ctx):
        super().__init__(ctx)
        self.cat = dict(at=0, rows=[])

    def cli(self, *args, timeout=180):
        """(data, error): data is the parsed --raw answer; error is Vast's message when the call was refused or failed."""
        cmd, env = cli_command('vast', 'vastai', 'VAST_API_KEY', tuple(str(a) for a in args) + ('--raw',))
        for i in range(3):
            try:
                r = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=timeout, env=env, stdin=subprocess.DEVNULL)
            except subprocess.TimeoutExpired:
                return None, 'timeout'
            if r.returncode:
                return None, 'CLI failed'
            out = r.stdout.strip() or r.stderr.strip()
            k = min([x for x in (out.find('{'), out.find('[')) if x >= 0] or [-1])
            try:
                d = json.loads(out[k:]) if k >= 0 else None
            except ValueError:
                d = None
            if isinstance(d, dict) and (d.get('error') or d.get('success') is False):
                msg = str(d.get('msg') or d.get('error'))
                if '429' in str(d.get('status_code')) or 'too frequent' in msg:
                    time.sleep(3 + 3 * i)
                    continue
                return None, redact(msg)
            if d is None:
                return None, redact((r.stderr or out)[-300:].strip()) or 'no answer'
            return d, None
        return None, 'rate limited'

    def _instances(self):
        d, err = self.cli('show', 'instances')
        if err:
            return None
        rows = d.get('instances', d) if isinstance(d, dict) else d
        if not isinstance(rows, list) or any(not isinstance(r, dict) or not isinstance(r.get('id'), int) or 'label' not in r for r in rows):
            return None
        return rows

    # ---- offers
    def offers(self):
        if time.time() - self.cat['at'] > 300:
            raw, failed = [], 0
            for m in MODELS:
                a, err = self.cli('search', 'offers', QUERY % (DISK, m.replace(' ', '_')), '-o', 'dph_total', '--storage', DISK, '--limit', 64, timeout=120)
                if err:
                    failed += 1
                    self.log('offer search for', m, 'failed:', err[:160])
                raw += a or []
                time.sleep(1)
            if failed < len(MODELS):
                seen, rows = set(), []
                for o in raw:
                    if norm(o.get('gpu_name') or '') not in SPEED or o['id'] in seen or o.get('num_gpus') != 1 or not o.get('rentable', True) or o.get('rented'):
                        continue
                    dc = o.get('hosting_type') == 1
                    if not dc and (o.get('reliability') or 0) < .99:
                        continue
                    if (o.get('geolocation') or '')[-2:] in GEO_OUT:
                        continue
                    seen.add(o['id'])
                    rows.append(dict(provider='vast', id=o['id'], gpu=o['gpu_name'], tier='vast', price=o['dph_total'], stock=True, kind=o['gpu_name'] + ' [vast]',
                                     machine=str(o.get('machine_id')), geo=o.get('geolocation') or '', dc=dc, bw_up=o.get('inet_up_cost') or 0, bw_down=o.get('inet_down_cost') or 0,
                                     extra_cost_per_frame=GB_FRAME * max(o.get('inet_up_cost') or 0, o.get('inet_down_cost') or 0)))
                self.cat.update(at=time.time(), rows=rows)
        return list(self.cat['rows'])

    def rent(self, offer, label, spec):
        try:
            pub = public_key()
            oid = offer['id']
        except Exception as e:
            raise Refused('cannot prepare create: %s' % redact(e)) from e
        try:
            d, err = self.cli('create', 'instance', oid, '--image', IMAGE, '--disk', DISK, '--ssh', '--direct', '--label', label, '--cancel-unavail', timeout=300)
        except (FileNotFoundError, PermissionError) as e:
            raise Refused('cannot start create: %s' % redact(e)) from e
        iid = (d or {}).get('new_contract')
        if not iid:
            rows = self._instances()                       # a create that timed out may still have left its instance behind
            for row in rows or []:
                if row.get('label') == label:
                    iid = row['id']
                    break
            if not iid:
                text = (err or str(d)).lower()
                if rows is not None and any(x in text for x in ('no_such_ask', 'is not available', 'not rentable')):
                    raise Refused('the offer is gone: ' + text[:200])
                raise Unknown('create gave no instance: ' + text[:200])
        self.cli('attach', 'ssh', iid, pub)                # the account key is registered too; this makes sure of it for this machine
        return dict(id='vast-%d' % iid, iid=iid, price=float(offer['price']), dc='%s m%s%s' % (offer['geo'][-2:], offer['machine'], ' dc' if offer['dc'] else ''), machine=offer['machine'],
                    bw_up=offer['bw_up'], bw_down=offer['bw_down'])

    def status(self, mid):
        iid = int(str(mid).split('-')[-1])
        rows = self._instances()
        if rows is None:
            raise ConnectionError('cannot read the instance list')
        row = next((x for x in rows if x.get('id') == iid), None)
        if not row:
            return dict(state='gone')
        if row.get('actual_status') in ('exited', 'offline') or row.get('intended_status') == 'stopped':
            return dict(state='gone', why=(row.get('status_msg') or '')[:150])
        p22 = (row.get('ports') or {}).get('22/tcp')
        price = float(row.get('dph_total') or 0) or None
        if row.get('actual_status') == 'running' and p22 and row.get('public_ipaddr'):
            return dict(state='running', host=row['public_ipaddr'], port=int(p22[0]['HostPort']), price=price)
        return dict(state='starting', price=price)

    def list_ours(self, prefix):
        rows = self._instances()
        if rows is None:
            return None
        return [dict(id='vast-%d' % r['id'], iid=r['id'], label=r.get('label'), price=float(r.get('dph_total') or 0)) for r in rows if (r.get('label') or '').startswith(prefix)]

    def delete(self, mid):
        iid = int(str(mid).split('-')[-1])
        for i in range(8):
            try:
                self.cli('destroy', 'instance', iid, '-y')
            except Exception:
                pass
            rows = self._instances()
            if rows is not None and not any(r.get('id') == iid for r in rows):
                return True
            time.sleep(10 if not self.ctx.get('fast') else 0.1)
        return False

    def billed(self, machines):
        """Vast's own charges for these machines (the controller's estimate is price x time), read at most every 15 minutes. Each
        tick is a new process, so when it was read and what it said are kept in the request's folder (vast_charges.json).
        A machine's start is the controller's clock in seconds (the books) or a date as text."""
        if not machines:
            return None
        keep = os.path.join(self.rdir, 'vast_charges.json')
        if not hasattr(self, '_charges_at'):
            try:
                old = json.load(open(keep, encoding='utf-8'))
                self._charges_at, self._charged = float(old['at']), old.get('charged')
            except (OSError, ValueError, KeyError, TypeError):
                self._charges_at, self._charged = 0, None
        if time.time() - self._charges_at < 900:
            return self._charged
        self._charges_at = time.time()

        def day(v):
            return v[:10] if isinstance(v, str) else time.strftime('%Y-%m-%d', time.gmtime(v))
        since = min(day(m['start']) for m in machines)
        d, err = self.cli('show', 'invoices-v1', '--charges', '-ct', 'i', '-s', since, '-l', 100)
        if err:
            self.log('charges not readable:', err[:160])
            self._keep_charges(keep)
            return self._charged
        ids = {m.get('iid') for m in machines}
        total, seen = [0.0], [0]

        def walk(x):
            if isinstance(x, dict):
                ref = x.get('instance_id', x.get('contract_id', x.get('id')))
                amt = next((x[k] for k in ('amount', 'total', 'cost') if isinstance(x.get(k), (int, float))), None)
                if ref in ids and amt is not None:
                    total[0] += abs(float(amt))
                    seen[0] += 1
                    return
                for v in x.values():
                    walk(v)
            elif isinstance(x, list):
                for v in x:
                    walk(v)
        walk(d)
        self._charged = round(total[0], 4) if seen[0] else None
        self._keep_charges(keep)
        return self._charged

    def _keep_charges(self, keep):
        try:
            with open(keep + '.tmp', 'w', encoding='utf-8') as f:
                json.dump(dict(at=self._charges_at, charged=self._charged), f)
            os.replace(keep + '.tmp', keep)
        except OSError:
            pass

    # ---- the machine
    def prepare(self, m):
        # SETUP0 is a shell line sent as one command: the agent (Python) is not there yet
        for i in range(2):                              # as the series did: once more when the connection broke
            rc, out, err = self.run(m, ['sh', '-c', SETUP0], timeout=600)
            if rc != self.retry_rc:
                break
        return 'FARM_BASE_OK' in out

    def self_delete_conf(self, m):
        return dict(check=['bash', '/farm/self_delete_vast.sh', 'check'], delete=['bash', '/farm/self_delete_vast.sh', 'delete'], fallback=['bash', '/farm/self_delete_vast.sh', 'stop'], wipe=True)

    def pod_files(self, m):
        return super().pod_files(m) + [(os.path.join(POD, 'self_delete_vast.sh'), 'self_delete_vast.sh')]
