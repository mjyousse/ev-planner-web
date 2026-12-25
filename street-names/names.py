"""Street names as people write them, and a key that is the same for every spelling."""
import re
SUF={k:v for v,ks in {
'Alley':'aly ally','Annex':'anx','Arcade':'arc','Avenue':'ave av aven avenu avn','Bayou':'byu','Beach':'bch','Bend':'bnd','Bluff':'blf','Bluffs':'blfs','Boulevard':'blvd boul blv bvd','Branch':'br brnch','Bridge':'brg','Brook':'brk','Burg':'bg','Bypass':'byp','Camp':'cmp','Canyon':'cyn canyn','Cape':'cpe','Causeway':'cswy','Center':'ctr cntr','Circle':'cir circ crcl','Cliff':'clf','Cliffs':'clfs','Club':'clb','Common':'cmn','Commons':'cmns','Corner':'cor','Corners':'cors','Course':'crse','Court':'ct crt','Courts':'cts','Cove':'cv','Creek':'crk','Crescent':'cres cresc','Crest':'crst','Crossing':'xing crssng crsg','Crossroad':'xrd','Curve':'curv','Dale':'dl','Dam':'dm','Divide':'dv','Drive':'dr drv','Drives':'drs','Estate':'est','Estates':'ests','Expressway':'expy expwy exwy','Extension':'ext','Fall':'fall','Falls':'fls','Ferry':'fry','Field':'fld','Fields':'flds','Flat':'flt','Flats':'flts','Ford':'frd','Forest':'frst','Forge':'frg','Fork':'frk','Forks':'frks','Fort':'ft','Freeway':'fwy frwy','Garden':'gdn','Gardens':'gdns','Gateway':'gtwy','Glen':'gln','Green':'grn','Grove':'grv','Harbor':'hbr','Haven':'hvn','Heights':'hts','Highway':'hwy hiway hiwy','Hill':'hl','Hills':'hls','Hollow':'holw','Inlet':'inlt','Island':'is','Junction':'jct','Knoll':'knl','Knolls':'knls','Lake':'lk','Lakes':'lks','Landing':'lndg','Lane':'ln','Light':'lgt','Loaf':'lf','Lock':'lck','Lodge':'ldg','Manor':'mnr','Meadow':'mdw','Meadows':'mdws','Mill':'ml','Mills':'mls','Mission':'msn','Motorway':'mtwy','Mount':'mt','Mountain':'mtn','Neck':'nck','Orchard':'orch','Overpass':'opas','Parkway':'pkwy pky pkway pwky prkwy','Passage':'psge','Pine':'pne','Pines':'pnes','Place':'pl','Plain':'pln','Plains':'plns','Plaza':'plz','Point':'pt','Points':'pts','Port':'prt','Prairie':'pr','Ranch':'rnch','Rapid':'rpd','Rapids':'rpds','Rest':'rst','Ridge':'rdg','Ridges':'rdgs','River':'riv','Road':'rd','Roads':'rds','Route':'rte','Shoal':'shl','Shoals':'shls','Shore':'shr','Shores':'shrs','Skyway':'skwy','Spring':'spg','Springs':'spgs','Square':'sq','Station':'sta','Stravenue':'stra','Stream':'strm','Street':'st str strt','Streets':'sts','Summit':'smt','Terrace':'ter terr','Throughway':'trwy','Trace':'trce','Track':'trak','Trafficway':'trfy','Trail':'trl tr','Trails':'trls','Trailer':'trlr','Tunnel':'tunl','Turnpike':'tpke tpk turnpk','Underpass':'upas','Union':'un','Valley':'vly','Valleys':'vlys','Viaduct':'via','View':'vw','Views':'vws','Village':'vlg','Villages':'vlgs','Ville':'vl','Vista':'vis','Walk':'wlk','Way':'wy','Ways':'wys','Well':'wl','Wells':'wls'}.items() for k in ks.split()}
FULL={v.lower():k for k,v in reversed(list(SUF.items()))}
for w in 'loop pass path pike row run spur walk oval mall key keys land isle park circus mews ovl'.split(): FULL.setdefault(w,w)
DIR={'north':'n','south':'s','east':'e','west':'w','northeast':'ne','northwest':'nw','southeast':'se','southwest':'sw'}
DS=set(DIR.values()); UP=set('us fm rm sh cr sr ih nw ne sw se ii iii iv tx usa'.split())
def case(t,first):
    l=t.lower()
    if re.fullmatch(r"\d+(st|nd|rd|th)",l): return l
    if l in UP and not (l in('sh',) and not t.isupper()): return l.upper()
    if len(l)==1: return l.upper()
    if t.isupper() or t.islower():
        if l in('of','the','and','at','in') and not first: return l
        if not re.search('[a-z]',l): return t
        if re.search(r'\d',l): return t.upper()
        t='-'.join(p[:1].upper()+p[1:] for p in l.split('-'))
        t=re.sub(r"^(O|D|L)'([a-z])",lambda m:m[1]+"'"+m[2].upper(),t)
    return re.sub(r"^Mc([a-z])",lambda m:'Mc'+m[1].upper(),t)
def tidy(s):
    """(name as people write it, key for matching) or None"""
    s=re.sub(r"[^\w\s'/&#-]",' ',(s or '').replace('’',"'").replace('.',' ' if False else '')).strip()
    w=s.split()
    if not w or len(s)>60 or not re.search('[A-Za-z0-9]',s): return None
    low=[x.lower() for x in w]; n=len(w)
    e=n-1
    while e>1 and (low[e] in DS or low[e] in DIR): e-=1
    out=[case(x,i==0) for i,x in enumerate(w)]
    if e>=1 and low[e] in SUF and not (low[e] in('cr','pr','tr','is','un','via') and (e<1 or e!=n-1 or n<2)):
        out[e]=SUF[low[e]]
    if n>=2 and low[0] in('ave','av') : out[0]='Avenue'
    for i in range(n):
        if low[i]=='hwy': out[i]='Highway'
        if i and low[i]=='rd' and low[i-1] in('county','co','state','ranch','farm','cnty') and i<n-1: out[i]='Road'
        if low[i] in('co','cnty') and i+1<n and low[i+1] in('rd','road'): out[i]='County'
        if low[i] in('rte','rt') and i+1<n and re.match(r'\d',low[i+1]): out[i]='Route'
    for i in range(1,n):
        if re.fullmatch(r'([a-z])\1',low[i]) and low[i-1] in('county','cty','co','highway','hwy','road','rd'): out[i]=low[i].upper()
    if e>1 and low[e-1] in SUF and SUF[low[e-1]]==out[e]: del out[e-1]
    name=' '.join(out)
    k=re.sub(r"['#]",'',name.lower()).split()
    a,b=0,len(k)
    if b>2 and k[0] in DIR: k[0]=DIR[k[0]]
    e=b-1
    while e>1 and (k[e] in DS or k[e] in DIR): k[e]=DIR.get(k[e],k[e]); e-=1
    if e>=1 and k[e] in FULL: k[e]=FULL[k[e]]
    return name,' '.join(k)
def town(c):
    """'VILLAGE OF SUAMICO' and 'WEST BEND, WI' are Suamico and West Bend"""
    c=re.sub(r',.*$','',c.strip()); c=re.sub(r'^(town|city|village|township|borough) of ','',c,flags=re.I); c=re.sub(r' (twp|cdp|township|borough|census designated place|\(.*\))$','',c,flags=re.I)
    return ' '.join(case(w,i==0) for i,w in enumerate(c.split()))
if __name__=='__main__':
    for x in ["LUGANO CIR","HICKORY BRANCH Lane","South HOPI Drive","F ST","E ST","W 26TH AVE","COUNTY RD 4571","HIGHWAY 412","2ND ST NW","ST JAMES AVE","N ST JOHNS AVE","MCNEIL DR","O'CONNOR BLVD","Cross 7090","E 6th St","North 6TH Street","MARTIN LUTHER KING JR BLVD","FM 973","US HWY 290 E","AVE D","BLUE MT TRL","EAST AVE","Mcneil Drive","MARLOW ST","VIA DEL MAR","CAMINO REAL","South 500 East","PASEO DEL NORTE","W AVENUE J8","AVE OF THE STARS","EL PRADO","GRAND CR","Texas Plume Rd.","Holly Ln Lane","COUNTY HWY JJ"]: print(x,'=>',tidy(x))
