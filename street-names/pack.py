"""Writes one small file per quarter-degree square: python3 pack.py ../streets"""
import pickle,glob,collections,json,zlib,gzip,struct,os,sys,shutil
import multiprocessing as mp
OUT=sys.argv[1]
def one(a):
    key,l=a; l.sort(key=lambda x:(x[0],x[3],x[1]))
    cs=[c for c,_ in collections.Counter((x[1]+'|'+x[2]) for x in l).most_common()]; zs=[c for c,_ in collections.Counter(x[3] for x in l).most_common()]
    ci={c:i for i,c in enumerate(cs)}; zi={z:i for i,z in enumerate(zs)}
    names=[]; 
    for x in l: names.append(x[0] if not names or x[0]!=last else ''); last=x[0]
    h=json.dumps({'t':cs,'z':zs,'n':'\n'.join(names),'a':[ci[x[1]+'|'+x[2]] for x in l],'b':[zi[x[3]] for x in l]},ensure_ascii=False,separators=(',',':')).encode()
    b=struct.pack('<I',len(h))+h+b''.join(x[4] for x in l)
    g=gzip.compress(b,9,mtime=0)
    d=f"{OUT}/{key[0]}"; os.makedirs(d,exist_ok=True); open(f"{d}/{-key[1]}.bin",'wb').write(g)
    return len(g),len(h),sum(len(x[4]) for x in l),len(l),key
if __name__=='__main__':
    C=collections.defaultdict(list)
    for f in glob.glob('work/cells/*.pkl'):
        for k,v in pickle.load(open(f,'rb')).items():
            if 60<k[0]<290 and k[1]<0: C[k]+=v
    os.makedirs(OUT,exist_ok=True)
    with mp.Pool(4) as p: r=p.map(one,C.items(),chunksize=50)
    r.sort(); print(len(r),'files',sum(x[0] for x in r)/1e6,'MB; streets',sum(x[3] for x in r)/1e6,'median',r[len(r)//2][0],'max',r[-3:])
