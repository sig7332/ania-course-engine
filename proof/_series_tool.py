"""Runs one of the series' own tools as it is, with the one file it would write in the project sent to another folder.
    python proof/_series_tool.py <tool.py> <file name it writes> <folder to write it in> <the tool's arguments...>"""
import builtins, os, runpy, sys
tool, name, out = sys.argv[1:4]; sys.argv = [tool] + sys.argv[4:]; _open = builtins.open
def op(f, mode='r', *a, **k):
    if 'w' in mode and os.path.basename(str(f)) == name: os.makedirs(out, exist_ok=True); f = os.path.join(out, name)
    return _open(f, mode, *a, **k)
builtins.open = op; runpy.run_path(tool, run_name='__main__')
