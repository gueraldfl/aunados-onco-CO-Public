# Genera un único archivo oncontigo.html con CSS y JS integrados (para abrir con doble clic).
import re
d=open('index.html',encoding='utf-8').read()
css=open('styles.css',encoding='utf-8').read(); eng=open('engine.js',encoding='utf-8').read(); sim=open('simulator.js',encoding='utf-8').read(); app=open('app.js',encoding='utf-8').read()
import urllib.parse
svg=open('favicon.svg',encoding='utf-8').read().strip()
d=d.replace('href="favicon.svg"','href="data:image/svg+xml,'+urllib.parse.quote(svg)+'"')
d=d.replace('<link rel="stylesheet" href="styles.css">','<style>\n'+css+'\n</style>')
d=d.replace('<script src="engine.js"></script>','<script>\n'+eng.replace('</script>','<\\/script>')+'\n</script>')
d=d.replace('<script src="simulator.js"></script>','<script>\n'+sim.replace('</script>','<\\/script>')+'\n</script>')
d=d.replace('<script src="app.js"></script>','<script>\n'+app.replace('</script>','<\\/script>')+'\n</script>')
open('oncontigo.html','w',encoding='utf-8').write(d)
print('oncontigo.html', len(d)//1024, 'KB')
