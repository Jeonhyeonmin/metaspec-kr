import json,sys,urllib.request
KEY="915af56833b540cab273b81b6f5b89db"
if "--dry-run" in sys.argv:
    print(json.dumps({"host":"metaspecdaily.com","key":KEY,"keyLocation":f"https://metaspecdaily.com/{KEY}.txt","urlList":["https://metaspecdaily.com/rss.xml"]}))
    raise SystemExit
try:
    data=json.dumps({"host":"metaspecdaily.com","key":KEY,"keyLocation":f"https://metaspecdaily.com/{KEY}.txt","urlList":["https://metaspecdaily.com/","https://metaspecdaily.com/rss.xml"]}).encode()
    req=urllib.request.Request("https://api.indexnow.org/indexnow",data=data,headers={"content-type":"application/json"})
    print(urllib.request.urlopen(req,timeout=10).status)
except Exception as e:
    print("IndexNow ping skipped:",e)
