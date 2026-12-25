"""Downloads the US address records from an Overture Maps release: python3 pull.py 2026-12-16.0"""
import os, sys, time, collections, concurrent.futures as cf, multiprocessing as mp
from urllib.parse import urlparse
import pyarrow as pa, pyarrow.compute as pc, pyarrow.fs as fs, pyarrow.parquet as pq

BASE = 'overturemaps-us-west-2/release/%s/theme=addresses/type=address/'
def store():
    more, p = {}, urlparse(os.environ.get('HTTPS_PROXY', ''))
    if p.hostname: more['proxy_options'] = {'scheme': p.scheme, 'host': p.hostname, 'port': p.port, **({'username': p.username, 'password': p.password} if p.username else {})}
    if os.environ.get('SSL_CERT_FILE'): more['tls_ca_file_path'] = os.environ['SSL_CERT_FILE']
    return fs.S3FileSystem(anonymous=True, region='us-west-2', **more)

def american(path):
    md = pq.ParquetFile(store().open_input_file(path)).metadata
    col = [md.schema.column(i).path for i in range(md.num_columns)].index('country')
    st = [md.row_group(g).column(col).statistics for g in range(md.num_row_groups)]
    return [(path, g) for g, s in enumerate(st) if s.min <= 'US' <= s.max]

def fetch(job):
    path, groups = job
    out = f"work/raw/{path.split('part-')[1][:5]}-{groups[0]:03d}.parquet"
    if os.path.exists(out): return 0
    t = pq.ParquetFile(store().open_input_file(path), pre_buffer=True).read_row_groups(groups, use_threads=False, columns=['country', 'street', 'number', 'postcode', 'postal_city', 'address_levels', 'bbox.xmin', 'bbox.ymin', 'sources.list.element.dataset', 'sources.list.element.license'])
    t = t.filter(pc.equal(t['country'], 'US'))
    if not len(t): return 0
    box, first = t['bbox'].combine_chunks(), lambda c, k: pc.struct_field(pc.list_element(t[c], 0), k)
    pq.write_table(pa.table({'street': t['street'], 'number': t['number'], 'zip': t['postcode'], 'city': t['postal_city'], 'lon': pc.struct_field(box, 'xmin'), 'lat': pc.struct_field(box, 'ymin'), 'l1': first('address_levels', 'value'), 'lv': t['address_levels'], 'ds': first('sources', 'dataset'), 'lic': first('sources', 'license')}), out + '.part', compression='zstd')
    os.rename(out + '.part', out)
    return len(t)

if __name__ == '__main__':
    for d in ('raw', 'cells', 'tmp'): os.makedirs('work/' + d, exist_ok=True)
    files = [f.path for f in store().get_file_info(fs.FileSelector(BASE % sys.argv[1]))]
    by = collections.defaultdict(list)
    with cf.ThreadPoolExecutor(16) as ex:
        for l in ex.map(american, files):
            for p, g in l: by[p].append(g)
    jobs = [(p, gs[i:i + 40]) for p, gs in by.items() for i in range(0, len(gs), 40)]
    with cf.ProcessPoolExecutor(6, mp_context=mp.get_context('spawn')) as ex: print(sum(ex.map(fetch, jobs)), 'addresses')
