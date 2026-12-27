"""The same three-way split as tools/lib.cjs, for the Python tools: the ENGINE (this repository), a PROJECT (project.json,
given with --project=<file or folder> or FILM_PROJECT, default the current folder) and the MACHINE (machine.json beside the
engine; machine.example.json shows it). See lib.cjs for project.json's keys. For the script and voice tools it also reads:
  scripts  {"base": "<folder>", "<lang>": "<path under base, with {ep} {nn} {id}>"}   where each film's script is written
  voices   {"<lang>": {"id": "<voice id>", "lang": "<language hint or null>", "speed": 1.0}}
Options are --name=value; everything else on the command line is positional.

The plate tools and the finishing tools share these lookups (one copy, here; cycles/request.py carried its own):
  fill(P, template, ep, lang)   a path template of project.json with {work} {root} {ep} {lang} filled in, as tools/lib.cjs fills it
  plates_dir(P, ep, lang)       where the film's path-traced plates are     (project.json "plates", default {work}/{ep}/{lang}/plates)
  assets_dir(P)                 textures, fonts, HDRIs                        (project.json "assets", default <root>/assets)
  cy_dir(P, ep, lang, out=None) the export for the path tracer               (<work>/<ep>/<lang>/cy, or <out>/<ep>/<lang>/cy)
  deliver_dir(P, lang)          where finished films are delivered           (project.json finish.deliver, default <work>/deliver/<lang>)
  theme_file(P), theme(P, ep)   the film's look, found and laid as tools/lib.cjs does (which also checks it; this only reads):
                                --theme=<name or path>, else project.json "theme", else <root>/theme.json, else the engine's
                                default (themes/ania.json). A name is themes/<name>.json; a path is a file or a folder that
                                holds theme.json. theme() lays the file over what it "extends" and over the default, and an
                                episode's own theme.json (its page tier) over that.
  blender(opt=None)             Blender's program: --blender=<path>, then machine.json "blender", then PATH
They are also methods of the project: P.plates(ep, lang), P.assets, P.cy(ep, lang), P.deliver(lang), P.theme_file(), P.theme(ep)."""
import json, os, re, sys
ENGINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
pos = [a for a in sys.argv[1:] if not a.startswith('--')]
opt = {a[2:].split('=', 1)[0]: (a[2:].split('=', 1)[1] if '=' in a else True) for a in sys.argv[1:] if a.startswith('--')}
def _read(f): return json.load(open(f, encoding='utf-8-sig'))      # utf-8-sig: a byte order mark, which some Windows editors write first, is passed over (as tools/lib.cjs does for themes)
def system_defaults(platform=None):
    """What machine.example.json says for Windows and another system needs otherwise (the same as tools/lib.cjs systemDefaults)."""
    platform = platform or sys.platform
    if platform.startswith('win'): return {}
    return {'python': 'python3', 'browser_args': ['--use-angle=metal'] if platform == 'darwin' else []}
def machine():
    m = _read(os.path.join(ENGINE, 'machine.example.json')); f = os.path.join(ENGINE, 'machine.json'); m.update(system_defaults())
    if os.path.exists(f): m.update(_read(f))
    return m
class Project:
    def __init__(self):
        p = os.path.abspath(opt.get('project') or os.environ.get('FILM_PROJECT') or os.getcwd())
        if os.path.isdir(p): p = os.path.join(p, 'project.json')
        self.cfg = c = _read(p) if os.path.exists(p) else {}; self.here = h = os.path.dirname(p); ab = lambda v, d: os.path.normpath(os.path.join(h, d if v is None else v))
        self.root = ab(c.get('root'), '.'); self.work = os.path.abspath(opt['work']) if opt.get('work') else (ab(c['work'], '') if c.get('work') else os.path.join(self.root, 'out'))
        self.episodes = ab(c['episodes'], '') if c.get('episodes') else os.path.join(self.root, 'episodes')
        if not os.path.isdir(self.episodes): sys.exit('no episodes folder at %s (give --project=<project.json or its folder>)' % self.episodes)
    def main_lang(self): return main_lang(self)      # the language a tool works in when none is given (lib.cjs mainLang)
    def ep(self, ep, *r): return os.path.join(self.episodes, ep, *r)
    def out(self, ep, *r): return os.path.join(self.work, ep, *r)
    def script(self, ep, lang):
        """(the script's file, its name as the film records it)"""
        s = self.cfg.get('scripts') or {}; m = re.match(r'e(\d+)_(.+)', ep)
        if lang not in s: sys.exit('project.json gives no script for language %r' % lang)
        rel = s[lang].replace('{ep}', ep).replace('{nn}', m.group(1) if m else '').replace('{id}', m.group(2) if m else ep)
        return os.path.normpath(os.path.join(self.here, s.get('base', '.'), rel)), rel.replace('\\', '/')
    def voice(self, lang):
        v = (self.cfg.get('voices') or {}).get(lang)
        if not v: sys.exit('project.json gives no voice for language %r' % lang)
        return v
    # the lookups the plate tools and the finishing tools share (see the head of this file)
    @property
    def assets(self): return assets_dir(self)
    def plates(self, ep, lang): return plates_dir(self, ep, lang)
    def cy(self, ep, lang, out=None): return cy_dir(self, ep, lang, out)
    def deliver(self, lang): return deliver_dir(self, lang)
    def theme_file(self): return theme_file(self)
    def theme(self, ep=None): return theme(self, ep)
project = Project


def main_lang(P):
    """The project's main language (project.json "main_lang"), else en: what a tool takes when no language is given, as tools/lib.cjs mainLang does."""
    m = P.cfg.get('main_lang') if getattr(P, 'cfg', None) else None
    return m.strip() if isinstance(m, str) and m.strip() else 'en'


def fill(P, s, ep='', lang=''):
    """A path template of project.json, filled as tools/lib.cjs does: {work} {root} {ep} {lang}, relative to project.json."""
    return os.path.normpath(os.path.join(P.here, s.replace('{work}', P.work).replace('{root}', P.root).replace('{ep}', ep).replace('{lang}', lang)))


def plates_dir(P, ep, lang):
    from pathlib import Path
    return Path(fill(P, P.cfg.get('plates') or '{work}/{ep}/{lang}/plates', ep, lang))


def assets_dir(P):
    from pathlib import Path
    return Path(os.path.normpath(os.path.join(P.here, P.cfg['assets']))) if P.cfg.get('assets') else Path(P.root) / 'assets'


def cy_dir(P, ep, lang, out=None):
    """The export's folder. out redirects it (what is exported lands there instead of in the project's work folder)."""
    from pathlib import Path
    return Path(out) / ep / lang / 'cy' if out else Path(P.work) / ep / lang / 'cy'


def deliver_dir(P, lang):
    """Where finished films are delivered: the project's finish.deliver, else <work>/deliver/<lang>. Nothing is made."""
    t = (P.cfg.get('finish') or {}).get('deliver')
    return fill(P, t, '', lang) if t else os.path.join(P.work, 'deliver', lang)


THEMES = os.path.join(ENGINE, 'themes'); DEFAULT_THEME = 'ania'; PAGE_TIER = ('palette', 'type', 'grade', 'furniture')


def _find_theme(name, start):
    """A theme by name or by path, in the order of tools/lib.cjs: themes/<name>.json, a file or a folder with theme.json beside `start`, the same in themes/."""
    if os.name != 'nt': name = name.replace('\\', '/')
    tries = ([os.path.join(THEMES, name + '.json')] if re.fullmatch(r'[\w-]+', name) else []) + [
        os.path.normpath(os.path.join(start, name)), os.path.join(os.path.normpath(os.path.join(start, name)), 'theme.json'), os.path.join(THEMES, name), os.path.join(THEMES, name, 'theme.json')]
    for c in tries:
        if os.path.isfile(c): return c
    sys.exit('no theme %r: not a name in %s and no file %s' % (name, THEMES, os.path.normpath(os.path.join(start, name))))


def theme_file(P):
    """The theme file of the project: --theme, project.json "theme", <root>/theme.json, or the engine's default."""
    t = opt.get('theme') if isinstance(opt.get('theme'), str) else P.cfg.get('theme')
    if isinstance(t, str) and t: return _find_theme(t, os.getcwd() if isinstance(opt.get('theme'), str) else P.here)
    own = os.path.join(P.root, 'theme.json')
    return own if os.path.isfile(own) else os.path.join(THEMES, DEFAULT_THEME + '.json')


def theme(P, ep=None):
    """The resolved theme: the default, what the project's theme extends, the project's theme, the episode's page tier. Notes (keys that start with _) are left out."""
    def plain(v):
        if isinstance(v, list): return [plain(x) for x in v]
        if isinstance(v, dict): return {k: plain(x) for k, x in v.items() if not k.startswith('_')}
        return v
    def lay(base, over):
        for k, v in over.items():
            if isinstance(v, dict) and isinstance(base.get(k), dict): lay(base[k], v)
            else: base[k] = plain(v)
        return base
    def read(file, chain=()):
        if file in chain: sys.exit('theme %s extends itself' % file)
        own = _read(file)
        if not isinstance(own, dict): sys.exit('theme %s must hold one JSON object, not %s' % (file, type(own).__name__))
        own = plain(own); ext = own.pop('extends', None)
        base = read(_find_theme(ext, os.path.dirname(file)), chain + (file,)) if ext else plain(_read(os.path.join(THEMES, DEFAULT_THEME + '.json')))
        return lay(base, own)
    out = read(theme_file(P))
    mine = P.ep(ep, 'theme.json') if ep else None
    if mine and os.path.isfile(mine): lay(out, {k: v for k, v in plain(_read(mine)).items() if k in PAGE_TIER})
    return out


def blender(o=None):
    """Blender's program: --blender=<path> first, then machine.json, then PATH. A bare name is looked up on PATH."""
    import shutil
    want = (o if o is not None else opt).get('blender') or machine().get('blender') or 'blender'
    if isinstance(want, str) and (os.path.isfile(want) or shutil.which(want)): return want
    raise RuntimeError('Blender not found: set "blender" in machine.json (or pass --blender=<path>)')
