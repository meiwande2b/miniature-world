"""Cache CC0 surfaces by Poly Haven asset id. All files are checked against official checksums."""
from pathlib import Path
import urllib.request, hashlib, json, concurrent.futures
folder=Path(__file__).parent
def fetch(url):
  req=urllib.request.Request(url,headers={'User-Agent':'DioramaFilm/1.0 (independent animation project)'})
  with urllib.request.urlopen(req,timeout=32) as r:return r.read()
def cache(pair):
  name,k=pair
  try:
    info=json.loads(fetch('https://api.polyhaven.com/files/'+name))
    for slot in ['Diffuse','nor_gl','Rough']:
      ix=info.get(slot,{}).get(k,{}).get('jpg')
      if not ix:continue
      file=folder/(name+'_'+slot+'.jpg')
      if file.is_file() and hashlib.md5(file.read_bytes()).hexdigest()==ix['md5']:continue
      data=fetch(ix['url'])
      assert hashlib.md5(data).hexdigest()==ix['md5']
      file.write_bytes(data)
      print(file.name,len(data),flush=True)
  except Exception as e:
    print(name,e,flush=True)
if __name__=='__main__':
  with concurrent.futures.ThreadPoolExecutor(3) as pool:
    list(pool.map(cache,[(name,'2k' if name in ['asphalt_02','concrete_pavement_03','concrete_tile_facade'] else '1k') for name in ['asphalt_02','concrete_pavement_03','concrete_tile_facade','brick_wall_003','corrugated_iron_03','plaster_grey_04','worn_asphalt','bark_platanus','rusty_corrugated_iron']]))
