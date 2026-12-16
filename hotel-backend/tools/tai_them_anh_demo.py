"""Download additional Pexels illustrations and expand the local image map.
No database connection, no API key, no deletion/overwriting of valid old images.
Run from project root or hotel-backend/tools via BAT.
"""
import hashlib, json, os, time, urllib.request
from pathlib import Path
from datetime import datetime

GROUPS = {'hotel_city': [14012107, 17619969, 35000092, 16239259, 29000090, 18435555], 'hotel_resort': [12389373, 29000034, 14036436, 14024018, 19879690, 14024012], 'lobby': [17001826, 28999492, 14036249, 20382222, 14262704, 19947936], 'pool': [14024966, 29000010, 14024947, 12389384, 14024797, 14036451], 'standard': [28011238, 35213047, 33753444, 14025037, 14917463, 15456203], 'deluxe': [14022458, 6876822, 14025024, 6876834, 32764943, 33636637], 'suite': [14917460, 19425327, 36916382, 14645130, 14036241, 35831703]}
ROOT = Path(__file__).resolve().parents[2]
PUBLIC = ROOT / "hotel-frontend" / "public" / "demo-hotels"
MAP = ROOT / "hotel-backend" / "data" / "imports" / "vietnam" / "prepared" / "VOYNESTA_DEMO_IMAGE_MAP.json"
def valid(data):
    return 15000 <= len(data) <= 12000000 and data[:3] == b'\xff\xd8\xff' and data[-2:] == b'\xff\xd9'
def good(path):
    try:
        return path.is_file() and valid(path.read_bytes())
    except OSError:
        return False
def download(i):
    path = PUBLIC / f"pexels-{i}.jpg"
    if good(path):
        print(f"[CO SAN] {path.name}")
        return True
    url = f"https://images.pexels.com/photos/{i}/pexels-photo-{i}.jpeg?auto=compress&cs=tinysrgb&w=1280"
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent":"Mozilla/5.0", "Accept":"image/jpeg"})
            with urllib.request.urlopen(req,timeout=30) as res:
                data=res.read(12000001)
            if not valid(data):
                raise ValueError("Not a valid complete JPEG")
            tmp=path.with_suffix(".jpg.part")
            tmp.write_bytes(data)
            tmp.replace(path)
            print(f"[OK] {path.name}: {len(data)//1024} KB")
            return True
        except Exception as e:
            print(f"[LOI {attempt+1}/3] {i}: {e}")
            if attempt<2: time.sleep(2*(attempt+1))
    return False
def pick(group, key):
    pool=GROUPS[group]
    return pool[int.from_bytes(hashlib.sha256((key+group).encode()).digest()[:4],"big") % len(pool)]
def main():
    data=json.loads(MAP.read_text(encoding="utf-8-sig"))
    if data.get("data_type")!="VOYNESTA_HOTEL_DEMO_IMAGE_MAPPING" or not isinstance(data.get("records"),list):
        raise ValueError("Invalid existing map")
    for record in data["records"]:
        if not isinstance(record.get("images"),list):
            raise ValueError("Invalid images array")
    PUBLIC.mkdir(parents=True,exist_ok=True)
    failures=[]
    for i in sorted({i for group in GROUPS.values() for i in group}):
        if not download(i): failures.append(i)
    if failures:
        print("Failed IDs:", failures)
        print("No image map changed. Run again to retry; existing files are retained.")
        return 1
    # Keep the original first three images and append two distinct images.
    for record in data["records"]:
        key=record["city_key"]+"/"+record["osm_key"]
        coastal=record["city_key"] in {"danang","nhatrang","phuquoc","hoian"}
        group="hotel_resort" if coastal else "hotel_city"
        secondary="pool" if coastal else "lobby"
        existing=record["images"]
        urls={x.get("url") for x in existing}
        for i in [pick(group,key),pick(secondary,key)]:
            url=f"/demo-hotels/pexels-{i}.jpg"
            if url in urls: continue
            existing.append({"url":url,"source_url":f"https://www.pexels.com/photo/{i}/",
              "license":"Pexels License","photo_id":i,"is_illustration":True,
              "alt_text":"Ảnh minh họa đồ án; không phải ảnh xác thực của "+record["name"]})
            urls.add(url)
    data["unique_photo_count"]=len({x["url"] for r in data["records"] for x in r["images"]})
    data["hotel_count"]=len(data["records"])
    backup=MAP.with_name(MAP.name+".backup-"+datetime.now().strftime("%Y%m%d-%H%M%S-%f"))
    backup.write_bytes(MAP.read_bytes())
    tmp=MAP.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    tmp.replace(MAP)
    print(f"[OK] {sum(len(x) for x in GROUPS.values())} additional photos ready.")
    print("[OK] Updated local map. Database untouched. Backup:",backup.name)
    return 0
if __name__=="__main__":
    try: raise SystemExit(main())
    except Exception as e:
        print("[STOP]",e)
        raise SystemExit(1)
