"""Pure model validation shared with the existing registry contract."""
import hashlib, json, math, re, uuid
VERSION=re.compile(r'hybrid-svd-v[13]-[a-f0-9]{12}')
def finite(x): return type(x) in (int,float) and math.isfinite(x)
def validate_model(model):
    v=model.get('version',''); schema=model.get('schemaVersion'); dim=model.get('dimensions'); items=model.get('items')
    if not isinstance(v,str) or not VERSION.fullmatch(v) or schema not in (1,3) or model.get('source')!='database' or model.get('algorithm')!='implicit-svd': raise ValueError('Invalid database model')
    if type(dim)!=int or not 2<=dim<=64 or not isinstance(items,dict) or not 3<=len(items)<=100000: raise ValueError('Invalid dimensions/items')
    for key,vec in items.items():
        uuid.UUID(key)
        if not isinstance(vec,list) or len(vec)!=dim or any(not finite(x) or abs(x)>1.000001 for x in vec) or abs(math.sqrt(sum(x*x for x in vec))-1)>=.001: raise ValueError('Invalid vector')
    if schema==3:
        a=model.get('alpha'); c=model.get('catalog')
        if not finite(a) or not 0<=a<=1 or not isinstance(c,dict) or not 3<=len(c)<=300: raise ValueError('Invalid catalog')
        for key,h in c.items():
            uuid.UUID(key)
            if not isinstance(h,dict) or not isinstance(h.get('province'),str) or not h['province'] or not finite(h.get('price')) or h['price']<0 or not isinstance(h.get('amenities'),list) or not all(isinstance(x,str) for x in h['amenities']): raise ValueError('Invalid hotel features')
        payload={k:x for k,x in model.items() if k not in ('version','trainedAt')}
    else: payload=items
    expected='hybrid-svd-v'+str(schema)+'-'+hashlib.sha256(json.dumps(payload,sort_keys=True).encode()).hexdigest()[:12]
    if v!=expected: raise ValueError('Version digest mismatch')
    return v

