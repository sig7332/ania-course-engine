"""What a fake machine runs to delete itself: it writes the marker the fake provider reads as "this machine is gone".
    python self_delete_fake.py check|delete <machine folder>"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import podlib

verb, folder = sys.argv[1], sys.argv[2]
if verb == 'check':
    podlib.say('FARM_WATCHDOG ok' if os.path.isdir(folder) else 'FARM_WATCHDOG missing')
else:
    with open(os.path.join(folder, 'DELETED'), 'w') as f:
        f.write('deleted by its own watchdog\n')
    podlib.say('deleted')
