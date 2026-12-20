"""Packs what make-sky.mjs wrote into public/sky-picture.js: python make-sky.py <in.rgba>"""
import base64, io, sys
from pathlib import Path
from PIL import Image

data = Path(sys.argv[1]).read_bytes()
height = round((len(data) / 16) ** .5)
out = io.BytesIO()
Image.frombytes('RGBA', (height * 4, height), data).save(out, 'WEBP', quality=82, alpha_quality=85, method=6, exact=True)
to = Path(__file__).parent.parent / 'public' / 'sky-picture.js'
if len(sys.argv) > 2: to = Path(sys.argv[2])
to.write_text('// Made by tools/make-sky.mjs and make-sky.py: the clouds all around, from the horizon (bottom) to straight up (top).\n'
              f"export default 'data:image/webp;base64,{base64.b64encode(out.getvalue()).decode()}';\n", encoding='utf8', newline='\n')
print(f'{height * 4} by {height}, {len(out.getvalue()) // 1024} KB')
