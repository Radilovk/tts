# Every shell script in the workflows parses (bash -n): a quote broken by an apostrophe in a comment
# inside `node -e '…'` failed a paid run before it began (Make video, 9.12).
#   python3 scripts/video/test/workflows-check.py
import glob, re, subprocess, sys, yaml

bad = 0
for f in sorted(glob.glob('.github/workflows/*.yml')):
    for jn, j in (yaml.safe_load(open(f)).get('jobs') or {}).items():
        for st in j.get('steps', []):
            if not st.get('run'):
                continue
            r = re.sub(r'\$\{\{[^}]*\}\}', 'X', st['run'])
            p = subprocess.run(['bash', '-n'], input=r, text=True, capture_output=True)
            if p.returncode:
                bad += 1
                print(f'{f} · {jn} · {st.get("name")}: {p.stderr.strip()[:300]}')
print('workflows: ' + ('ok' if not bad else f'{bad} broken'))
sys.exit(1 if bad else 0)
