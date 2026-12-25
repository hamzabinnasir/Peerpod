#!/usr/bin/env python3
"""Builds the website's Safety & security page from shared/safety-facts.json
(the same list the app shows), so the site and the app always agree.

    python3 website/build-safety.py            -> website/safety.html
    python3 website/build-safety.py --dc OUT   -> a Design-canvas artboard (used for the online design)
"""
import html, json, pathlib, sys

SITE_DIR = pathlib.Path(__file__).resolve().parent
PROJECT_ROOT = SITE_DIR.parent
if not (PROJECT_ROOT / 'shared' / 'safety-facts.json').exists():
    PROJECT_ROOT = PROJECT_ROOT / '01-source' / 'peerpod'
facts = json.loads((PROJECT_ROOT / 'shared' / 'safety-facts.json').read_text())
e = html.escape

def body(logo: str, home: str) -> str:
    tabs = ''.join(
        f'<a href="#{a["id"]}" style="text-decoration: none; font-weight: 800; padding: 10px 18px; border-radius: 999px; background: #E4F0FE; color: #0866C6; min-height: 44px; box-sizing: border-box; display: inline-flex; align-items: center">{e(a["title"])}</a>'
        for a in facts['audiences']
    )
    sections = []
    for i, a in enumerate(facts['audiences']):
        built = sum(1 for it in a['items'] if it['status'] == 'built')
        cards = ''.join(
            f'''<div style="flex: 1 1 300px; min-width: 0; background: #FFFFFF; border: 1px solid #E3E6EF; border-radius: 18px; padding: 22px; display: flex; flex-direction: column; gap: 8px">
<div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 10px">
<h3 style="margin: 0; font-size: 18px; font-weight: 800">{e(it["title"])}</h3>
{'<span style="flex-shrink: 0; font-size: 13px; font-weight: 800; padding: 4px 10px; border-radius: 999px; background: #E3F5EB; color: #15703F">✓ In the app</span>' if it["status"] == "built" else '<span style="flex-shrink: 0; font-size: 13px; font-weight: 800; padding: 4px 10px; border-radius: 999px; background: #FFF3DC; color: #8A5300">Before launch</span>'}
</div>
<p style="margin: 0; color: #3B4466">{e(it["text"])}</p>
</div>'''
            for it in a['items']
        )
        bg = '#F7F8FC' if i % 2 == 0 else '#FFFFFF'
        sections.append(f'''<section id="{a["id"]}" style="background: {bg}">
<div style="max-width: 1200px; margin: 0 auto; padding: 72px 24px; display: flex; flex-direction: column; gap: 28px">
<div style="display: flex; flex-direction: column; gap: 10px; max-width: 760px">
<h2 style="margin: 0; font-size: clamp(28px, 3.4vw, 40px); line-height: 1.15; font-weight: 900">{e(a["title"])}</h2>
<p style="margin: 0; font-size: 19px; color: #3B4466">{e(a["intro"])}</p>
<p style="margin: 0; font-size: 15px; color: #5B6482">{built} of {len(a["items"])} in the app today. The rest are scheduled for completion before launch.</p>
</div>
<div style="display: flex; flex-wrap: wrap; gap: 18px">{cards}</div>
</div>
</section>''')
    contacts = ''.join(f'<p style="margin: 0"><strong style="color: #FFFFFF">{e(c["label"])}:</strong> {e(c["value"])}</p>' for c in facts['contacts'])
    return f'''<div style="font-family: 'Nunito', system-ui, sans-serif; color: #0E1A45; background: #FFFFFF; line-height: 1.55; font-size: 17px">
<header style="border-bottom: 1px solid #E3E6EF; background: #FFFFFF">
<div style="max-width: 1200px; margin: 0 auto; padding: 12px 24px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px">
<a href="{home}" aria-label="Peerpod home" style="display: flex; align-items: center"><img src="{logo}" alt="Peerpod" style="width: 168px; height: 52px; object-fit: contain; display: block"></a>
<nav aria-label="Main" style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px 24px; font-weight: 700; font-size: 16px">
<a href="{home}" style="color: #0E1A45; text-decoration: none">Home</a>
<a href="#parents" style="color: #0E1A45; text-decoration: none">Parents</a>
<a href="#schools" style="color: #0E1A45; text-decoration: none">Schools</a>
<a href="#authorities" style="color: #0E1A45; text-decoration: none">Regulators</a>
<a href="{home}#app-downloads" style="color: #0E1A45; text-decoration: none">Get the app</a>
<a href="{home}#waitlist" style="background: #0866C6; color: #FFFFFF; text-decoration: none; padding: 12px 20px; border-radius: 999px; min-height: 44px; box-sizing: border-box; display: inline-flex; align-items: center">Join the waitlist</a>
</nav>
</div>
</header>
<section style="background: #0E1A45; color: #FFFFFF">
<div style="max-width: 1200px; margin: 0 auto; padding: 72px 24px 56px; display: flex; flex-direction: column; gap: 18px">
<p style="margin: 0; color: #FBC02D; font-weight: 800; font-size: 15px">Safety &amp; security</p>
<h1 style="margin: 0; font-size: clamp(34px, 4.6vw, 54px); line-height: 1.1; font-weight: 900; max-width: 860px">Every protection in Peerpod, in plain English</h1>
<p style="margin: 0; font-size: 19px; color: #C9CFE4; max-width: 760px">For parents, schools and teachers, and government and regulators. Each item shows whether it is in the app today or will be completed before launch, so you know exactly where things stand.</p>
<div style="display: flex; flex-wrap: wrap; gap: 10px; margin-top: 6px">{tabs}</div>
<p style="margin: 0; font-size: 14px; color: #C9CFE4">Updated {e(facts["updated"])}</p>
</div>
</section>
{''.join(sections)}
<footer style="background: #0E1A45; color: #C9CFE4">
<div style="max-width: 1200px; margin: 0 auto; padding: 48px 24px; display: flex; flex-direction: column; gap: 10px">
<p style="margin: 0; color: #FFFFFF; font-weight: 900; font-size: 22px">Contact</p>
{contacts}
<p style="margin: 8px 0 0; color: #FFFFFF; font-weight: 700">Need help now? Kids Helpline 1800 55 1800 · Emergency 000</p>
<p style="margin: 0; font-size: 14px">Also read our <a href="{home}#terms" style="color: #C9CFE4">Terms</a>, <a href="{home}#privacy" style="color: #C9CFE4">Privacy Policy</a>, <a href="{home}#child-safe" style="color: #C9CFE4">Child Safe Policy</a> and <a href="support.html" style="color: #C9CFE4">Support</a>.</p>
<p style="margin: 0; font-size: 14px">Get Peerpod: <a href="{home}#app-downloads" style="color: #C9CFE4">App Store (coming soon)</a> · <a href="{home}#app-downloads" style="color: #C9CFE4">Google Play (coming soon)</a>.</p>
</div>
</footer>
</div>'''

HEAD_FONTS = '<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Nunito:wght@400;600;700;800;900&amp;display=swap" rel="stylesheet">'

if len(sys.argv) > 2 and sys.argv[1] == '--dc':
    logo = sys.argv[3] if len(sys.argv) > 3 else 'logo-horizontal.png'
    out = f'''<!doctype html>
<html lang="en-AU">
<head>
<meta charset="utf-8">
<title>Peerpod – Safety &amp; security</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
{HEAD_FONTS}
<style>
body{{margin:0;background:#FFFFFF}}
a{{color:#0866C6}}a:hover{{color:#0E1A45}}
</style>
</helmet>
{body(logo, 'Main.dc.html')}
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{{"$preview":{{"width":1280,"height":4200}}}}'>
class Component extends DCLogic {{
renderVals() {{ return {{}}; }}
}}
</script>
</body>
</html>
'''
    pathlib.Path(sys.argv[2]).write_text(out, encoding='utf-8')
else:
    out = f'''<!doctype html><html lang="en-AU"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Peerpod – Safety &amp; security</title><link rel="icon" href="favicon.png">{HEAD_FONTS}<style>body{{margin:0;background:#FFFFFF}}a{{color:#0866C6}}a:hover{{color:#0E1A45}}html{{scroll-behavior:smooth;scroll-padding-top:16px}}</style></head><body>{body('logo-horizontal.png', 'index.html')}</body></html>
'''
    (SITE_DIR / 'safety.html').write_text(out, encoding='utf-8')
print('built')
