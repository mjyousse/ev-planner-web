"""Downloads the named US roads from an Overture Maps release: python3 roads.py 2026-12-16.0"""
import os, sys, collections, concurrent.futures as cf, multiprocessing as mp
import duckdb, pyarrow as pa, pyarrow.compute as pc, pyarrow.fs as fs, pyarrow.parquet as pq
from pull import store

BASE = 'overturemaps-us-west-2/release/%s/theme=transportation/type=segment/'
# The lower 48, Alaska and Hawaii: west, south, east, north. Parts of Canada and Mexico drop out when the squares are packed.
BOXES = [(-125, 24.3, -66.8, 49.5), (-170, 51, -129.9, 71.5), (-160.5, 18.8, -154.6, 22.3)]
CLASSES = pa.array(['trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street', 'service', 'unknown', 'pedestrian', 'track'])

def american(path):
    md = pq.ParquetFile(store().open_input_file(path)).metadata
    names = [md.schema.column(i).path for i in range(md.num_columns)]
    out = []
    for g in range(md.num_row_groups):
        lo = lambda k: md.row_group(g).column(names.index('bbox.' + k)).statistics
        if any(lo('xmin').min < b[2] and lo('xmax').max > b[0] and lo('ymin').min < b[3] and lo('ymax').max > b[1] for b in BOXES): out.append((path, g))
    return out

def fetch(job):
    i, path, groups = job
    t = pq.ParquetFile(store().open_input_file(path), pre_buffer=True).read_row_groups(groups, use_threads=False, columns=['names.primary', 'class', 'subtype', 'bbox'])
    t = t.filter(pc.and_(pc.equal(t['subtype'], 'road'), pc.is_valid(pc.struct_field(t['names'], 'primary'))))
    t = t.filter(pc.is_in(t['class'], CLASSES))
    if not len(t): return 0
    box = t['bbox'].combine_chunks()
    middle = lambda a, b: pc.divide(pc.add(pc.cast(pc.struct_field(box, a), 'double'), pc.cast(pc.struct_field(box, b), 'double')), 2.0)
    pq.write_table(pa.table({'name': pc.struct_field(t['names'], 'primary'), 'lat': middle('ymin', 'ymax'), 'lon': middle('xmin', 'xmax')}), f'work/roads/{i:04d}.parquet')
    return len(t)

if __name__ == '__main__':
    os.makedirs('work/roads', exist_ok=True)
    files = [f.path for f in store().get_file_info(fs.FileSelector(BASE % sys.argv[1]))]
    by = collections.defaultdict(list)
    with cf.ThreadPoolExecutor(16) as ex:
        for l in ex.map(american, files):
            for p, g in l: by[p].append(g)
    parts = [(p, gs[i:i + 24]) for p, gs in sorted(by.items()) for i in range(0, len(gs), 24)]
    with cf.ProcessPoolExecutor(8, mp_context=mp.get_context('spawn')) as ex: print(sum(ex.map(fetch, [(i, *x) for i, x in enumerate(parts)])), 'named pieces of road')
    # One line a street in each square, with the 1/500 degree boxes it passes through.
    duckdb.sql("""copy (select row, col, name, string_agg(y || ',' || x, ' ' order by y, x) from (
        select distinct floor(lat * 4)::int as row, (-floor(lon * 4))::int as col, trim(regexp_replace(name, '[\\t\\n|"]', ' ', 'g')) as name, floor(lat * 500)::int as y, floor(lon * 500)::int as x
        from 'work/roads/*.parquet' where length(name) < 80) group by row, col, name order by row, col, name) to 'work/roads.tsv' (delimiter '\\t', header false, quote '')""")
