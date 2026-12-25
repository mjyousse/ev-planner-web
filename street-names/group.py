"""Turns one state's addresses into streets with their house number stretches: python3 group.py TX"""
import duckdb,sys,os,numpy as np,subprocess,json,gzip,struct,collections,time
from names import tidy,town
st=sys.argv[1]; t0=time.time(); src='work/raw/*.parquet'
c=duckdb.connect(); c.execute("set threads=2; set memory_limit='5GB'; set temp_directory='work/tmp'")
c.sql(f"""create temp table a as select street,case when regexp_matches(number,'^\\d+-\\d+$') then replace(number,'-','') else regexp_extract(number,'^\\d+') end num,left(zip,5) zip,upper(trim(coalesce(city,lv[2].value))) city,lon,lat
 from read_parquet('{src}') where l1='{st}' and street is not null and ds not in ('us/mi/kent','us/mi/muskegon','us/mi/allegan','us/nv/carson_city')""")
d=c.sql("select street,count(*) n from a group by 1").fetchall()
m=[(s,)+t for s,n in d if (t:=tidy(s))]
import pyarrow as pa
mt=pa.table({'street':[x[0] for x in m],'name':[x[1] for x in m],'k':[x[2] for x in m]})
c.register('mt',mt)
c.sql("""create temp table b as select floor(lat*4)::int cy,floor(lon*4)::int cx,k,name,case when regexp_matches(zip,'^\\d{5}$') then zip else '' end zip,coalesce(city,'') city,try_cast(num as int) num,lat::float lat,lon::float lon from a join mt using(street) where length(num) between 1 and 7""")
# a street is its name in one ZIP (or town, where the ZIP is missing) in one square
c.sql("create temp table b2 as select *,case when zip='' then city else zip end g from b where num>0")
c.sql("create temp table s as select row_number() over(order by cy,cx,name,g)::int sid,* from (select cy,cx,k,g,mode(name) as name,max(zip) zip,coalesce(mode(city) filter(city<>''),'') city,count(*) n from b2 group by all)")
r=c.sql("""select cy,cx,sid,num//100 bl,min(num)::int lo,max(num)::int hi,arg_min(lat,num) a1,arg_min(lon,num) o1,arg_max(lat,num) a2,arg_max(lon,num) o2,0::int pad from b2 join s using(cy,cx,k,g) group by 1,2,3,4 order by cy,cx,sid,lo""").fetchnumpy()
dt=np.dtype([('cy','<i4'),('cx','<i4'),('sid','<i4'),('lo','<i4'),('hi','<i4'),('a1','<f4'),('o1','<f4'),('a2','<f4'),('o2','<f4'),('pad','<i4')])
o=np.zeros(len(r['cy']),dt)
for k in dt.names:o[k]=r[k]
o.tofile(f'work/tmp/{st}.in'); subprocess.run(['work/squeeze',f'work/tmp/{st}.in',f'work/tmp/{st}.out'],check=True)
S=c.sql("select sid,name,zip,city from s order by sid").fetchall()
seg={}; b=open(f'work/tmp/{st}.out','rb').read(); p=0; cells=collections.defaultdict(list)
while p<len(b):
    cy,cx,sid,n=struct.unpack_from('<4i',b,p); p+=16; cells[cy,cx].append((sid,b[p:p+n])); p+=n
import pickle
out={}
for key,l in cells.items():
    out[key]=[(S[sid-1][1],town(S[sid-1][3]),st,S[sid-1][2],x) for sid,x in l]
pickle.dump(out,open(f'work/cells/{st}.pkl','wb'))
print(st,'streets',len(S),'cells',len(out),round(time.time()-t0),'s',flush=True)
