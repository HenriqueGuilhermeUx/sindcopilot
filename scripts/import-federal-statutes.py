from lxml import html
import re,json,pathlib,hashlib
import sys
base=pathlib.Path(sys.argv[1])
sources=[
('cc','Código Civil (Lei 10.406/2002)','https://www2.camara.leg.br/legin/fed/lei/2002/lei-10406-10-janeiro-2002-432893-normaatualizada-pl.html',(1331,1358)),
('4591','Lei 4.591/1964 (Condomínios e incorporações)','https://www2.camara.leg.br/legin/fed/lei/1960-1969/lei-4591-16-dezembro-1964-368909-normaatualizada-pl.html',(1,70)),
('8245','Lei 8.245/1991 (Lei do Inquilinato)','https://www2.camara.leg.br/legin/fed/lei/1991/lei-8245-18-outubro-1991-322506-normaatualizada-pl.html',(1,90))]
pat=re.compile(r'^Art\.?\s*(\d+(?:\.\d{3})*)(?:\s*[-‐–]\s*([A-Z]{1,2}))?(?:[º°o.]|\s|$)(?=\s|\(|$)',re.I)
heading=re.compile(r'^(?:T[ÍI]TULO|CAP[ÍI]TULO|SUBSE[CÇ][ÃA]O|SE[CÇ][ÃA]O)\s+(?:[IVXLCDM]+|[ÚU]NICO)\b',re.I)
terminal=re.compile(r'^(?:Brasília,|Rio de Janeiro,|Este texto não substitui|HUMBERTO|FERNANDO|JOÃO)',re.I)
res=[]
for id,title,url,(low,high) in sources:
 raw=(base/(id+'.camara')).read_bytes()
 d=html.fromstring(raw)
 for e in d.xpath('//s|//strike|//del|//*[contains(translate(@style,"ABCDEFGHIJKLMNOPQRSTUVWXYZ","abcdefghijklmnopqrstuvwxyz"),"line-through")]'):
  if e.getparent() is not None: e.drop_tree()
 arts={}
 cur=None
 for p in d.xpath('//body/p'):
  t=' '.join(p.text_content().split())
  if not t:continue
  m=pat.match(t)
  if m:
   n=int(m[1].replace('.',''))
   if n>high and cur:break
   cur=None
   if low<=n<=high and not (id=='cc' and n==1358 and m[2]):
    a=(f"1.{n%1000:03d}" if id=="cc" else m[1]).rstrip('.')+('-'+m[2].upper() if m[2] else '')
    if a in arts: raise ValueError(f'duplicate {id} {a}')
    arts[a]=[t];cur=a
  elif cur:
   if heading.match(t) or terminal.match(t):cur=None;continue
   arts[cur].append(t)
 if id=='cc': assert all(f'1.{n%1000:03d}' in arts for n in range(1331,1359))
 if id=='4591': assert all(str(n) in arts for n in (1,9,10,12,22,32,43,67,70))
 if id=='8245': assert all(str(n) in arts for n in (1,4,22,23,27,37,59,90))
 assert not any('�' in '\n'.join(p) for p in arts.values())
 if id=='8245':assert '54-A' in arts['4'][0]
 print(id,len(arts),list(arts)[:6],list(arts)[-6:])
 res.append(dict(id=id,title=title,url=url,sha256=hashlib.sha256(raw).hexdigest(),articles=[dict(article=a,text='\n'.join(p)) for a,p in arts.items()]))
out=pathlib.Path('src/server/data');out.mkdir(exist_ok=True)
(out/'federal-statutes.json').write_text(json.dumps(dict(retrievedOn='2026-12-06',laws=res),ensure_ascii=False,indent=2)+'\n')
