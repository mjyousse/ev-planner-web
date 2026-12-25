// Joins house-number blocks into straight stretches. See README.md.
// in: sorted blocks (binary, 40 bytes): int32 cy,cx,sid,lo,hi ; float lat1,lon1,lat2,lon2 ; int32 pad. Out: per street segments, varints. 
#include <cstdio>
#include <vector>
#include <cstdint>
#include <cmath>
#include <map>
using namespace std; struct B{int cy,cx,sid,lo,hi;float a1,o1,a2,o2;int pad;};
struct S{int lo,hi;double a1,o1,a2,o2;};
static void uv(vector<uint8_t>&o,uint32_t v){while(v>127){o.push_back(v&127|128);v>>=7;}o.push_back(v);}
static void sv(vector<uint8_t>&o,int v){uv(o,((uint32_t)v<<1)^(v>>31));}
int main(int c,char**v){FILE*f=fopen(v[1],"rb"),*g=fopen(v[2],"wb");vector<B> r;B b;while(fread(&b,sizeof b,1,f)==1)r.push_back(b);
 size_t i=0,segs=0;while(i<r.size()){size_t j=i;while(j<r.size()&&r[j].cy==r[i].cy&&r[j].cx==r[i].cx&&r[j].sid==r[i].sid)j++;
  vector<S> s;size_t k=i;double cl=cos(r[i].a1*M_PI/180);
  while(k<j){size_t m=k;for(size_t n=k+1;n<j;n++){if(r[n].lo-r[n-1].hi>210)break;double L=r[k].lo,H=r[n].hi,w=max(1.0,H-L);bool ok=1;
     auto off=[&](double num,double a,double o){double t=(num-L)/w;double da=(r[k].a1+t*(r[n].a2-r[k].a1)-a)*111320,d=(r[k].o1+t*(r[n].o2-r[k].o1)-o)*111320*cl;return da*da+d*d<75*75;};
     for(size_t q=k;q<=n&&ok;q++)ok=off(r[q].lo,r[q].a1,r[q].o1)&&off(r[q].hi,r[q].a2,r[q].o2);if(!ok)break;m=n;}
   s.push_back({r[k].lo,r[m].hi,r[k].a1,r[k].o1,r[m].a2,r[m].o2});k=m+1;}
  segs+=s.size();vector<uint8_t> o;uv(o,s.size());int P=0,A=0,O=0;double ba=r[i].cy*.25,bo=r[i].cx*.25;
  for(auto&x:s){auto q=[&](double y,double z){return (int)lround((y-z)*5000);};int a=q(x.a1,ba),d=q(x.o1,bo);uv(o,x.lo-P);uv(o,x.hi-x.lo);sv(o,a-A);sv(o,d-O);A=a;O=d;if(x.hi>x.lo){a=q(x.a2,ba);d=q(x.o2,bo);sv(o,a-A);sv(o,d-O);A=a;O=d;}P=x.hi;}
  int h[4]={r[i].cy,r[i].cx,r[i].sid,(int)o.size()};fwrite(h,16,1,g);fwrite(o.data(),1,o.size(),g);i=j;}
 fprintf(stderr,"%zu blocks %zu segments\n",r.size(),segs);}
