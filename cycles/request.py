"""Shared by the plate tools: where a film's path-traced plates live, the farm queue marker, and the export's identity
(digest(): set.json, every shot's hashes and slots, the textures and the materials' pictures).

Everything that is the project's comes from project.json (see tools/lib.cjs for its keys), everything that is this
computer's from machine.json. This file reads two keys beyond those:
  plates        where the plates of a film are                    default: {work}/{ep}/{lang}/plates
  plates_store  a folder on another disk. When it is given, a film's plates folder is a directory junction (a link) to
                <plates_store>/<marker>, made on first use. Used where plates are too big for the system disk.
  main_lang     the language whose markers carry no suffix        default: en  (the other languages' markers are <ep>_<lang>)
The marker is the film's queue folder beside its sources: <episodes>/<ep> for the main language, <episodes>/<ep>_<lang> for the others.
Importable by the other plate tools and runnable as  python cycles/request.py <ep> <lang> submit|verify <run id>."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import uuid

sys.path[:0] = [str(Path(__file__).resolve().parent), str(Path(__file__).resolve().parents[1] / 'tools')]
import settings
import tiers


def fill(P, s, ep, lang):
    """The same filling of a path template as tools/lib.cjs does: {work} {root} {ep} {lang}, relative to project.json."""
    return os.path.normpath(os.path.join(P.here, s.replace('{work}', P.work).replace('{root}', P.root).replace('{ep}', ep).replace('{lang}', lang)))


def plates_dir(P, ep, lang):
    return Path(fill(P, P.cfg.get('plates') or '{work}/{ep}/{lang}/plates', ep, lang))


def assets_dir(P):
    return Path(os.path.normpath(os.path.join(P.here, P.cfg['assets']))) if P.cfg.get('assets') else Path(P.root) / 'assets'


def cy_dir(P, ep, lang, out=None):
    """The export's folder. out redirects it (what is exported lands there instead of in the project's work folder)."""
    return Path(out) / ep / lang / 'cy' if out else Path(P.work) / ep / lang / 'cy'


def paths(P, base, lang):
    # A wrong or missing language or an unknown film must stop here: a plate written for the wrong film is traced for nothing.
    # A film is a folder with its own page (episode.js) and the language is one of the film's own folders. A queue marker's
    # folder (<ep>_<lang>, beside the films) is neither: given as the film it is refused before a marker of a marker is made.
    if not re.fullmatch(r'[a-z]{2,}', str(lang or '')) or not os.path.isfile(P.ep(base, 'episode.js')) or not os.path.isdir(P.ep(base, lang)):
        raise ValueError('Expected base episode and explicit language')
    suffix = '' if lang == P.cfg.get('main_lang', 'en') else '_' + lang
    return Path(P.episodes) / (base + suffix), cy_dir(P, base, lang)


def junction(P, base, lang):
    """Makes the plates folder a link to the plates store, when the project has one. Refuses a folder that is something else."""
    store = P.cfg.get('plates_store')
    if not store:
        plates_dir(P, base, lang).mkdir(parents=True, exist_ok=True); return
    marker, _ = paths(P, base, lang)
    link = plates_dir(P, base, lang)
    target = Path(os.path.normpath(os.path.join(P.here, store))) / marker.name
    if os.name != 'nt' or not target.parent.is_dir():
        raise RuntimeError('the plates store %s is required' % target.parent)
    if not os.path.lexists(link):
        target.mkdir(parents=True, exist_ok=True)
        link.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(['cmd', '/c', 'mklink', '/J', str(link), str(target)], check=True)
    # a plates folder that is a real folder with plates in it, not the link, would split a film's frames over two disks
    if not os.path.isjunction(link) or not link.is_dir() or link.resolve() != target.absolute():
        raise RuntimeError('Expected junction %s to %s. Preserve any local plates for verified migration.' % (link, target))


def blender(opt=None):
    """Blender's program: --blender=<path> first, then machine.json ("blender"; a bare name is looked up on PATH). Nowhere
    else: a program found at a place this file guessed (a folder under somebody's home) would be a Blender nobody chose."""
    import shutil
    want = (opt or {}).get('blender') or settings.machine().get('blender') or 'blender'
    if isinstance(want, str) and (os.path.isfile(want) or shutil.which(want)): return want
    raise RuntimeError('Blender not found (%s): set "blender" in machine.json to the program or to a name on PATH (tools/doctor.cjs --write finds it), or pass --blender=<path>' % want)


BIG = 4 << 20            # a file over this size is hashed once and remembered by its size and time
SETTLE = 3 * 10 ** 9     # nanoseconds: a file changed less than this long ago is hashed again the next time (see _file_sha256)


def _file_sha256(f, cache):
    """sha256 of a file's bytes. A big file (a shot's .bin can be 100 MB) is remembered in `cache` by its folder, name,
    size and time. Not while the file is younger than SETTLE: a re-export writes a shot's slots at the same size, and on a
    disk that keeps times to two seconds (FAT, exFAT, some shares) a second write inside that time would look unchanged.
    What the cache holds is used only when it is a sha256 in hex; anything else in that file is passed over."""
    st = f.stat()
    key = '%s/%s|%d|%d' % (f.parent.name, f.name, st.st_size, st.st_mtime_ns)
    was = cache['old'].get(key) if st.st_size > BIG and cache is not None else None
    if isinstance(was, str) and re.fullmatch(r'[0-9a-f]{64}', was):
        cache['new'][key] = was
        return bytes.fromhex(was)
    with f.open('rb') as stream:
        d = hashlib.file_digest(stream, 'sha256').digest()
    if st.st_size > BIG and cache is not None and time.time_ns() - st.st_mtime_ns > SETTLE:      # a time in the future is not older than SETTLE either
        cache['new'][key] = d.hex(); cache['changed'] = True
    return d


def digest(cy):
    """The export's identity: everything a trace reads. set.json, every shot's hashes (.json) AND its slots (.bin: where
    the camera, the lights and every mesh are in each frame), the marked textures (tex/) and the pictures the materials use
    (assets/). Two exports with the same digest give the same frames. A shot whose .bin is not there is part of the digest as
such (the shot cannot be traced, and the digest changes when its slots arrive). The hashes of big files are remembered in
    <cy>/digest.cache.json (by size and time), so asking again costs a look at the folder, not a read of a gigabyte; where
    that file cannot be written (an export that must not be touched) nothing is remembered and nothing fails."""
    cy = Path(cy)
    # by the names as they are written, the same order on every system: sorted() of paths folds upper and lower case on
    # Windows and not elsewhere, and one export would have two digests
    shots = sorted((cy / 'shots').glob('*.json'), key=lambda p: p.name)
    if not shots:
        raise ValueError('Empty export')
    cfile = cy / 'digest.cache.json'
    try: old = json.loads(cfile.read_text(encoding='utf8'))
    except (OSError, ValueError): old = {}
    cache = dict(old=old if isinstance(old, dict) else {}, new={}, changed=False)
    h = hashlib.sha256()
    h.update(b'export 2\0')
    files = [cy / 'set.json', *shots]
    for s in shots:
        b = s.with_suffix('.bin')
        if b.is_file():
            files.append(b)
        else:                                   # an export cut down to some shots (a test, a pack) keeps the other shots' hashes
            h.update(('shots/' + b.name + ' is not there').encode() + b'\0')      # only: said in the digest, so putting the slots back changes it
    for sub in ('tex', 'assets'):
        files += sorted((p for p in (cy / sub).glob('*') if p.is_file()), key=lambda p: p.name) if (cy / sub).is_dir() else []
    for f in files:
        h.update((f.parent.name + '/' + f.name if f.parent != cy else f.name).encode())
        h.update(b'\0')
        h.update(_file_sha256(f, cache))
    if cache['changed'] or set(cache['new']) != set(cache['old']):
        try: write(cfile, json.dumps(cache['new']))
        except OSError: pass
    return h.hexdigest()


def marker_digest(cy):
    """The digest the course series' queue markers carry (READY_FOR_FARM, PLATES_DONE): set.json and the shots' hashes
    only, as the series computed it. Kept for request() below, so a film the series delivered still verifies. New code
    asks digest(), which also covers the slots and the textures."""
    cy = Path(cy)
    files = sorted((cy / 'shots').glob('*.json'))
    if not files:
        raise ValueError('Empty export')
    h = hashlib.sha256()
    for f in [cy / 'set.json', *files]:
        h.update(f.name.encode())
        with f.open('rb') as stream:
            h.update(hashlib.file_digest(stream, 'sha256').digest())
    return h.hexdigest()


def write(path, text):
    # written whole under another name and then renamed, so a reader (the page, the farm) never meets half a file
    tmp = path.with_name(path.name + '.' + uuid.uuid4().hex + '.tmp')
    try:
        tmp.write_text(text, encoding='utf8')
        tmp.replace(path)
    except OSError:                             # the file could not take its place (held by another reader, a folder of
        try: tmp.unlink()                       # that name, a disk that is full): the other name is not left behind
        except OSError: pass
        raise


def request(P, base, lang, mode, run):
    marker, cy = paths(P, base, lang)
    if P.cfg.get('plates_store') and lang != P.cfg.get('main_lang', 'en'):
        junction(P, base, lang)
    marker.mkdir(exist_ok=True)
    ready = marker / 'READY_FOR_FARM'
    raw = ready.read_text(encoding='utf-8-sig').strip() if ready.exists() else ''
    cfg = json.loads(raw) if raw.startswith('{') else {}
    job = (cy.relative_to(P.root) if cy.is_relative_to(P.root) else cy).as_posix()      # as the project's own folder sees it; a folder outside it is given whole
    export = marker_digest(cy)      # the series' own marker protocol keeps the series' digest
    if mode == 'submit':
        cfg.update(base=base, lang=lang, job=job, request=run, export=export)
        # the tier 'standard' of cycles/tiers.json: 48 samples, from the film series' sample test (PSNR 44 to 52 dB against 64, no visible artifacts); samples are not hashed, so plates stay valid
        cfg.setdefault('samples', int(os.environ.get('FILM_SAMPLES') or tiers.resolve('standard')['samples']))
        cfg.pop('plates', None)
        write(ready, json.dumps(cfg, indent=2)+'\n')
    elif mode == 'verify':
        done = (marker / 'PLATES_DONE').read_text(encoding='utf8').splitlines()
        for k, v in dict(request=run, export=export, job=job, lang=lang, base=base).items():
            if cfg.get(k) != v or k+' '+v not in done:
                raise RuntimeError('Stale farm completion: '+k)
    else:
        raise ValueError(mode)


if __name__ == '__main__':
    request(settings.project(), *settings.pos[:4])
